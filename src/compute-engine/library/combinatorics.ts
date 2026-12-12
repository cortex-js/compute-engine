import { BoxedType } from '../../common/type/boxed-type.js';
import {
  asRational,
  toBigint,
  toInteger,
  toIntegerOperand,
} from '../boxed-expression/numerics.js';
import { gcd } from '../numerics/numeric-bigint.js';
import {
  floatIfFloatOperand,
  floatResultIfFloatOperand,
} from '../boxed-expression/float-result.js';
import type {
  Expression,
  OperandDescriptor,
  SymbolDefinitions,
} from '../global-types.js';
import type { Type } from '../../common/type/types.js';
import {
  isFunction,
  isNumber,
  isString,
  isSymbol,
  isUnorderedSet,
} from '../boxed-expression/type-guards.js';
import { isSubtype } from '../../common/type/subtype.js';
import { sortSetElements } from '../boxed-expression/order.js';
import { negativeSign, nonNegativeSign } from '../boxed-expression/sgn.js';
import {
  broadcastOperandType,
  operandNonFiniteNumber,
  operandSgn,
} from './type-handlers.js';
import { describeType } from '../boxed-expression/operand-descriptor.js';
import { apply2, shouldNumericize } from '../boxed-expression/apply.js';
import { bignumPreferred } from '../boxed-expression/utils.js';
import {
  infinitePoint,
  isNegativeIntegerLiteral,
  isNonPositiveIntegerLiteral,
  isRealLiteral,
} from '../boxed-expression/infinite-point.js';
import {
  gamma,
  bigGamma,
  SPECIAL_FN_GUARD,
  withGuardDigits,
  bigBinomialLogForm,
  binomial as machineBinomial,
  estimatedFactorialDigits,
  estimatedBinomialDigits,
} from '../numerics/special-functions.js';
import { checkDeadline } from '../../common/interruptible.js';
import { kleeneEvery } from '../../common/kleene.js';
import { isMergeable } from '../boxed-expression/effects-of.js';
import { guardDigitsBinomialN } from './exact-operands-under-n.js';
import {
  collectionContains,
  enumerableFromAllSources,
  enumerableFromSource,
  isWalkableFiniteCollection,
  tupleComponents,
} from '../collection-utils.js';
import { innerRun, resolveTextSource } from './collections.js';
import {
  isFiniteCount,
  normalizeCount,
} from '../boxed-expression/collection-count.js';
import { isSameValue } from '../boxed-expression/same-value.js';

/**
 * Above this many decimal digits, an exact combinatorial result (Fibonacci,
 * Binomial, BellNumber, Subfactorial) is impractical to materialize as a
 * bigint — the loops below would grind for a very long time to build a
 * multi-hundred-thousand-digit number nobody can use. Stay symbolic instead
 * (mirrors `MAX_EXACT_POW_DIGITS` in boxed-expression/arithmetic-power.ts).
 * The loops also carry `checkDeadline` calls as a backstop for whatever
 * slips under this threshold on a slow host. See WP-2.11 / EX-14.
 */
const MAX_EXACT_COMBINATORICS_DIGITS = 1_000_000;

/**
 * Largest literal integer second argument for which `Binomial`/`Pochhammer`
 * with a *symbolic* first argument expand to their explicit product form
 * (Wester B13). The expansion has `k` factors, so keep the cap small to avoid
 * churning out large factored polynomials.
 */
const SYMBOLIC_EXPANSION_CAP = 20n;

/** log10(φ): F(n) has ≈ n·log10(φ) decimal digits (φ = golden ratio). */
const LOG10_PHI = Math.log10((1 + Math.sqrt(5)) / 2);

/**
 * Rough estimate of the decimal digit count of the Bell number B(n), via the
 * leading terms of the de Bruijn asymptotic: ln B(n) ≈ n·ln(n) − n·ln(ln(n)) − n.
 */
function estimatedBellDigits(n: number): number {
  if (!Number.isFinite(n) || n < 0) return Infinity;
  if (n < 3) return 1;
  const lnN = Math.log(n);
  const lnB = n * lnN - n * Math.log(lnN) - n;
  return lnB > 0 ? lnB / Math.LN10 : 1;
}

/**
 * Exact binomial coefficient for bigint n, k.
 *
 * - k < 0 → 0, because `1/Γ(k+1)` vanishes at a pole of `Γ` — UNLESS `Γ(n+1)`
 *   is a pole as well (`n` a negative integer), where the two poles cancel
 *   and the quotient is finite. On that both-negative diagonal the value is
 *   `(-1)^(n-k)·Binomial(-k-1, -n-1)` for n ≥ k (`C(-3,-3) = 1`,
 *   `C(-3,-4) = -3`, `C(-3,-5) = 6`) and 0 for n < k, where `Γ(n-k+1)` puts a
 *   second pole in the denominator (`C(-5,-3) = 0`). Verified against a
 *   high-precision reference over the whole -6..0 square. The `k < 0 → 0`
 *   short cut used to apply "regardless of n", so `Binomial(-3, -3)` answered
 *   0 while `simplify`'s own `C(n, n) → 1` rewrite answered 1.
 * - n ≥ 0 and k > n → 0 (standard convention).
 * - n < 0 and k ≥ 0 → the standard extension via Pascal's rule analytic
 *   continuation: Binomial(n, k) = (-1)^k · Binomial(k-n-1, k), e.g.
 *   Binomial(-2, 3) = (-1)³·Binomial(4, 3) = -4 (matches Mathematica/sympy).
 *
 * Returns `undefined` (stay symbolic) rather than an exact bigint when the
 * result would exceed MAX_EXACT_COMBINATORICS_DIGITS decimal digits — e.g.
 * `Binomial(2e9, 1e9)` has ~6×10⁸ digits, pathological to build.
 */
function binomialBigint(
  n: bigint,
  k: bigint,
  deadline?: number
): bigint | undefined {
  if (k < 0n) {
    // A pole of Γ(k+1) in the denominator, so 0 — unless Γ(n+1) is a pole
    // too and cancels it, and Γ(n−k+1) does not put a second pole back.
    if (n >= 0n || n < k) return 0n;
    const sign = (n - k) % 2n === 0n ? 1n : -1n;
    const inner = binomialBigint(-k - 1n, -n - 1n, deadline);
    return inner === undefined ? undefined : sign * inner;
  }
  if (n < 0n) {
    const sign = k % 2n === 0n ? 1n : -1n;
    const inner = binomialBigint(k - n - 1n, k, deadline);
    return inner === undefined ? undefined : sign * inner;
  }
  if (k > n) return 0n;
  // Use the smaller of k and n-k to minimize the number of iterations.
  const kk = k < n - k ? k : n - k;
  if (kk === 0n) return 1n;
  if (estimatedBinomialDigits(n, kk) > MAX_EXACT_COMBINATORICS_DIGITS)
    return undefined;
  let result = 1n;
  let steps = 0;
  for (let i = 1n; i <= kk; i++) {
    if ((++steps & 0xffff) === 0) checkDeadline(deadline);
    result = (result * (n - kk + i)) / i;
  }
  return result;
}

/**
 * Exact binomial coefficient for a rational `n = p/q` (`q > 1`, in lowest
 * terms) and an integer `k ≥ 0`: the falling factorial
 * `n(n−1)…(n−k+1)/k!` = `∏(p − i·q) / (q^k·k!)`, for `i` from 0 to `k − 1`.
 * `Binomial(1/2, 2) = −1/8`.
 *
 * No gcd of the two large products: write each `i` as `j·s`, with `s` the
 * part made of the primes of `q`. For a prime `ℓ` not in `q`, `t`
 * consecutive terms `p, p − q, …` of a progression whose step is prime to
 * `ℓ` hold at least `⌊t/ℓ^e⌋` multiples of `ℓ^e`, so after `t` steps the
 * product is divisible by the product of the `j`: each step divides exactly.
 * Each factor `p − i·q` is prime to `q`, so the numerator is prime to the
 * denominator `q^k·∏s`, and the result is in lowest terms. Each step costs
 * one product and one division by a small integer, as in `binomialBigint`.
 *
 * Returns `undefined` (stay symbolic) when the result could have more than
 * MAX_EXACT_COMBINATORICS_DIGITS decimal digits. The bound reads the size of
 * each factor: `|p − i·q| < |p| + k·q`, and `q^k·k! ≤ (q·k)^k`.
 */
function rationalBinomialBigint(
  p: bigint,
  q: bigint,
  k: bigint,
  deadline?: number
): [bigint, bigint] | undefined {
  const digits = (x: bigint) => (x < 0n ? -x : x).toString().length;
  const perFactor = Math.max(digits(p), digits(q) + digits(k)) + 1;
  if (Number(k) * perFactor > MAX_EXACT_COMBINATORICS_DIGITS) return undefined;
  let num = 1n;
  let den = 1n;
  for (let i = 1n; i <= k; i++) {
    if ((i & 0x3ffn) === 0n) checkDeadline(deadline);
    // `i = j·s`, with `s` made of the primes of `q` only.
    let j = i;
    for (let g = gcd(j, q); g > 1n; g = gcd(j, q)) j /= g;
    num = (num * (p - (i - 1n) * q)) / j;
    den *= q * (i / j);
  }
  return [num, den];
}

/**
 * The value of `Binomial(n, k)` = Γ(n+1)/(Γ(k+1)·Γ(n−k+1)) when at least one
 * operand is an infinite point, or `undefined` when both are finite (and for
 * the combinations below whose limit is not established). Each answer is
 * exact, so it is given on `evaluate()` and `.N()` alike. The limits were
 * verified against an independent high-precision computation at |n| or |k| =
 * 10², 10⁴ and 10⁶, and — for the direction-less `~oo` — along the
 * directions `R·e^{iθ}` for θ ∈ {0, π/3, π/2, 2π/3, π}:
 *
 * - A NEGATIVE INTEGER `k` makes `C(n, k)` the zero function: `1/Γ(k+1)` is
 *   `0` at every pole of `Γ`. The value is `0` at every `n`, infinite ones
 *   included.
 * - `C(n, k) ~ n^k/Γ(k+1)` as `n → +∞`, so `C(+∞, k)` is `+∞` for `k > 0`,
 *   `1` for `k = 0` (`C(10⁶, 0) = 1`) and `0` for `k < 0`
 *   (`C(10⁶, −2.5) = 4.2·10⁻¹⁶`).
 * - Towards `−∞` the poles of `Γ(n+1)` at the negative integers get in the
 *   way. For a non-negative INTEGER `k`, `C(n, k)` is the polynomial
 *   `n(n−1)⋯(n−k+1)/k!`, which has no poles: `C(−∞, k)` is `1` for `k = 0`
 *   and `(−1)^k·∞` for `k ≥ 1` (`C(−10⁶, 3) = −1.67·10¹⁷`). For a
 *   NON-INTEGER `k` the value oscillates in sign and modulus between
 *   consecutive poles without settling (`C(−10⁶−0.1, 0.5) = 3473`,
 *   `C(−10⁶−0.5, 0.5) = 0`, `C(−10⁶−0.9, 0.5) = −3473`), so there is no
 *   limit: `NaN`.
 * - `C(~oo, k)`: the polynomial arm again. `1` for `k = 0` and `~oo` for a
 *   positive integer `k` — the modulus diverges in every direction while the
 *   direction itself does not settle. For a non-integer `k` the negative
 *   real axis is again a line of poles, so there is no limit:
 *   `NaN`.
 * - `C(n, ±∞)` is decided by the same asymptotic read in `k`:
 *   `|C(n, k)| ~ |Γ(n+1)/π|·|sin(π(n−k+1))|·k^(−n−1)`. For a finite real
 *   `n > −1` the power wins and the value is `0` (`C(0.5, −10⁶) =
 *   2.8·10⁻¹⁰`); for `n ≤ −1` the power diverges while the sine oscillates,
 *   so there is no limit: `NaN`
 *   (`C(−2.5, 10⁶) = 7.5·10⁸` against `C(−2.5, 10⁶+0.5) = 0`).
 * - `C(n, ~oo)`: `NaN`. The modulus wanders between 0 and `+∞` with the
 *   direction (`C(5, 10⁶·e^{i}) = 10¹¹⁴⁸⁰⁴⁸` against
 *   `C(5, −10⁶) = 1.5·10⁻⁴⁴`).
 * - Two infinite operands: `NaN`.
 *
 * A finite operand that is not a real literal (a complex number, a symbol)
 * leaves the application symbolic: nothing here is proven for it.
 */
function binomialValueAtInfinity(
  n: Expression,
  k: Expression,
  ce: Expression['engine']
): Expression | undefined {
  const pn = infinitePoint(n);
  const pk = infinitePoint(k);
  if (pn === undefined && pk === undefined) return undefined;

  // The zero function: `C(n, k) = 0` for every negative integer `k`.
  if (pk === undefined && isNegativeIntegerLiteral(k)) return ce.Zero;

  if (pn !== undefined && pk !== undefined) return ce.NaN;

  if (pn !== undefined) {
    // `n` is infinite, `k` is finite.
    if (!isRealLiteral(k)) return undefined;
    if (k.isSame(0)) return ce.One;
    if (pn === '+oo')
      return k.isPositive === true ? ce.PositiveInfinity : ce.Zero;
    // `-oo` and `~oo`: only the polynomial (non-negative integer `k`) arm
    // has a limit; the negative-integer `k` is already answered above.
    if (k.isInteger !== true) return ce.NaN;
    if (pn === '~oo') return ce.ComplexInfinity;
    const ki = toBigint(k);
    if (ki === null) return undefined;
    return ki % 2n === 0n ? ce.PositiveInfinity : ce.NegativeInfinity;
  }

  // `k` is infinite, `n` is finite.
  if (pk === '~oo') return ce.NaN;
  if (!isRealLiteral(n)) return undefined;
  if (n.isGreater(-1) === true) return ce.Zero;
  if (n.isLessEqual(-1) === true) return ce.NaN;
  return undefined;
}

/**
 * The value of `Binomial(n, k)` at a finite real point where one of the three
 * `Γ` factors of `Γ(n+1)/(Γ(k+1)·Γ(n−k+1))` sits on a pole, or `undefined`
 * away from those points. Exact, so given on both routes.
 *
 * A pole in the DENOMINATOR makes the quotient `0`; a pole in the numerator
 * alone makes it the engine's spelling of an unsigned pole, `~oo` (the same
 * answer `Gamma(0)` and `Beta(−1, 2)` give). The naive Γ-ratio kernel
 * answered overflow garbage at all of these (`C(2.5, −2)` was
 * `−2.1·10⁻⁵¹` instead of `0`, `C(−3, 0.5)` was `−8.9·10⁴⁸` instead of
 * `~oo`) or `NaN` (`C(−2.5, −1.5)`, where `n − k + 1 = 0`, is `0`: the
 * limit `C(−2.5, −1.5±ε)` crosses zero, ±0.0067 at ε = 0.01).
 *
 * Only reached when `n` and `k` are not both integers — that case has its own
 * exact bigint route (`binomialBigint`), which is where a pole in the
 * numerator meets one in the denominator and the finite ratio decides.
 */
function binomialPoleValue(
  n: Expression,
  k: Expression,
  ce: Expression['engine']
): Expression | undefined {
  if (!isRealLiteral(n) || !isRealLiteral(k)) return undefined;
  // A negative-integer `n` AND a negative-integer `k` put a pole on both
  // sides of the quotient; the finite ratio is the exact bigint route's, so
  // decline rather than answer either pole's naive value.
  if (isNegativeIntegerLiteral(n) && isNegativeIntegerLiteral(k))
    return undefined;
  // `Γ(k+1)` on a pole: `k` a negative integer, with nothing to cancel it.
  if (isNegativeIntegerLiteral(k)) return ce.Zero;
  // `Γ(n−k+1)` on a pole: `n − k` a negative integer. With an integer `k`
  // and a non-integer `n`, `n − k` is not an integer, although the
  // subtraction of a machine `n` can round to one: C(−51.999999999999986, 87)
  // was 0, for −2.1e38.
  if (!(k.isInteger === true && n.isInteger === false)) {
    const nk = ce.function('Subtract', [n, k]).evaluate();
    if (isNegativeIntegerLiteral(nk)) return ce.Zero;
  }
  // `Γ(n+1)` on a pole and neither denominator factor on one.
  if (isNegativeIntegerLiteral(n)) return ce.ComplexInfinity;
  return undefined;
}

/**
 * The descriptor of ONE element of an operand of a broadcastable operator
 * (`Binomial`, `Choose`, `Pochhammer`).
 *
 * Over a collection operand, such an operator is applied element by element,
 * and the code that types the application wraps the shape of the collection
 * around the answer of the `type` handler. So the handler describes one
 * element, and its tests must read the element type: `list<integer>` is not
 * a subtype of `integer`. The facts are those of the element type, because
 * the facts of the operand describe the whole collection. A scalar operand is
 * returned unchanged.
 */
function broadcastElementOperand(
  d: OperandDescriptor | undefined
): OperandDescriptor | undefined {
  if (d === undefined) return undefined;
  const t = broadcastOperandType(d);
  return t === d.type ? d : describeType(t);
}

/**
 * The largest index of a Fibonacci or Bell polynomial that is expanded: the
 * polynomial has up to `n` terms with coefficients of about `n` digits, so a
 * larger index stays unevaluated.
 */
const MAX_POLYNOMIAL_INDEX = 1000;

/** The polynomial `Σ coefficients[i] · x^powers[i]` (zero terms omitted). */
function polynomialSum(
  x: Expression,
  terms: ReadonlyArray<readonly [bigint, number]>
): Expression {
  const ce = x.engine;
  return ce
    .function(
      'Add',
      terms
        .filter(([c]) => c !== 0n)
        .map(([c, e]) =>
          e === 0
            ? ce.number(c)
            : ce.function('Multiply', [
                ce.number(c),
                e === 1 ? x : ce.function('Power', [x, ce.number(e)]),
              ])
        )
    )
    .evaluate();
}

/**
 * The Fibonacci polynomial `F_n(x) = Σ_k C(n-1-k, k) x^(n-1-2k)`, which
 * satisfies `F_n = x F_{n-1} + F_{n-2}` with `F_0 = 0` and `F_1 = 1`, and
 * `F_{-n}(x) = (-1)^(n+1) F_n(x)`. `Fibonacci(10, x)` is
 * `x^9 + 8x^7 + 21x^5 + 20x^3 + 5x`; at `x = 1` it is the Fibonacci number.
 */
function fibonacciPolynomial(
  index: bigint,
  x: Expression,
  ce: Expression['engine']
): Expression | undefined {
  const n = index < 0n ? -index : index;
  if (n > BigInt(MAX_POLYNOMIAL_INDEX)) return undefined;
  const m = Number(n);
  if (m === 0) return ce.Zero;
  const terms: [bigint, number][] = [];
  for (let k = 0; 2 * k <= m - 1; k++) {
    const c = binomialBigint(BigInt(m - 1 - k), BigInt(k), ce._deadline);
    if (c === undefined) return undefined;
    terms.push([c, m - 1 - 2 * k]);
  }
  // F_{-n}(x) = (-1)^(n+1) F_n(x).
  const sign = index < 0n && m % 2 === 0 ? -1n : 1n;
  return polynomialSum(
    x,
    terms.map(([c, e]) => [sign * c, e])
  );
}

/**
 * The Bell (Touchard) polynomial `B_n(x) = Σ_k S(n, k) x^k`, with the Stirling
 * numbers of the second kind `S(n, k)`; `BellNumber(n, 1)` is the Bell number.
 */
function bellPolynomial(
  n: number,
  x: Expression,
  ce: Expression['engine']
): Expression | undefined {
  if (n > MAX_POLYNOMIAL_INDEX) return undefined;
  // Row n of S(i, j) = j S(i-1, j) + S(i-1, j-1).
  let row: bigint[] = [1n];
  for (let i = 1; i <= n; i++) {
    checkDeadline(ce._deadlineFrame);
    const next: bigint[] = new Array(i + 1).fill(0n);
    for (let j = 1; j <= i; j++)
      next[j] = BigInt(j) * (row[j] ?? 0n) + (row[j - 1] ?? 0n);
    row = next;
  }
  return polynomialSum(
    x,
    row.map((c, k) => [c, k] as const)
  );
}

/**
 * Shared evaluate logic for `Binomial` and `Choose` — the two names must
 * agree everywhere both are defined, so both handlers delegate here.
 *
 * - Exact integers (any sign of n): exact bigint result (see
 *   `binomialBigint`), regardless of `numericApproximation`.
 * - An exact non-integer `n` with an integer `k ≥ 0`: the falling factorial
 *   `n(n−1)…(n−k+1)/k!`, exact (`Binomial(1/2, 2) = −1/8`). A rational `n`
 *   takes any such `k` (see `rationalBinomialBigint`); a radical or a symbol
 *   takes `k ≤ SYMBOLIC_EXPANSION_CAP`.
 * - Other exact non-integers (a non-integer `k`, a larger `k`): no closed
 *   form, so stay symbolic under plain `evaluate()`; under `.N()`
 *   numericize via the Gamma form Γ(n+1)/(Γ(k+1)·Γ(n−k+1)).
 * - Inexact (float) operands numericize under both `evaluate()` and `.N()`,
 *   per the exactness contract (an inexact argument always numericizes).
 * - Complex or non-numeric (symbolic) operands: stay symbolic (no closed
 *   form implemented for complex args; symbolic args can't be evaluated).
 */
/**
 * Result type shared by `Binomial` and `Choose` (they share
 * `evaluateBinomial` and must agree). Integer n, k → an integer (also for
 * negative n, via the falling factorial). Real arguments go through the Γ
 * ratio: finite real unless the numerator Γ(n+1) sits on a pole (negative
 * integer n with a non-integer k) — there, and for non-finite or non-real
 * arguments, nothing narrower than `number` is sound (`Binomial(∞, 2)` is
 * NaN).
 */
// The `negativeSign` read below widens the claim to `number` on the Γ pole
// (negative integer `n`, non-integer `k`). On a compound operand that
// negative sign is an operator `sgn` handler's to prove (`Sign(p)`, a
// `Divide` whose sign recurses through its operands), and the descriptor's
// sign fact carries it (open item O7 of
// `docs/plans/2026-08-22-type-handlers-on-types.md`).
function binomialType(
  nOperand: OperandDescriptor | undefined,
  kOperand: OperandDescriptor | undefined
): Type | undefined {
  const n = broadcastElementOperand(nOperand);
  const k = broadcastElementOperand(kOperand);
  // A provably-NaN operand DECLINES: a handler answer is never widened, so
  // answering `number` here would suppress any sharper claim the framework
  // can derive. (What that buys today is recorded on `specialFunctionType`
  // in `library/arithmetic.ts`: for a head whose declared result is the wide
  // `number`, the derived claim stays `number`.)
  if ((n && isSubtype(n.type, 'nan')) || (k && isSubtype(k.type, 'nan')))
    return undefined;
  if (!n || !k) return 'number';
  if (operandNonFiniteNumber(n) || operandNonFiniteNumber(k)) return 'number';
  if (isSubtype(n.type, 'integer') && isSubtype(k.type, 'integer'))
    return 'integer';
  if (isSubtype(n.type, 'real') && isSubtype(k.type, 'real')) {
    if (isSubtype(n.type, 'integer') && negativeSign(operandSgn(n)) === true)
      return 'number';
    return 'real';
  }
  return 'number';
}

/**
 * The `evaluate` handler of `Binomial` and `Choose`. Its Gamma quotient
 * has a condition number that grows with the operands (`Binomial(n, n/2)`).
 */
const evaluateBinomialHandler = guardDigitsBinomialN(
  ([n, k], { numericApproximation, engine: ce, expression }) => {
    // Exact operands as written; a float operand keeps its own value.
    const written =
      expression !== undefined &&
      isFunction(expression) &&
      expression.nops === 2
        ? expression.ops.map((x, i) =>
            isNumber(x) && x.isExact ? x : [n, k][i]
          )
        : undefined;
    return floatIfFloatOperand(
      [n, k],
      evaluateBinomial(n, k, numericApproximation, ce, written)
    );
  }
);

function evaluateBinomial(
  nExpr: Expression,
  kExpr: Expression,
  numericApproximation: boolean | undefined,
  ce: Expression['engine'],
  exact?: ReadonlyArray<Expression>
): Expression | undefined {
  // The infinite points are exact, so they are answered on both routes and
  // BEFORE any numeric kernel sees an `Infinity` argument.
  const infinite = binomialValueAtInfinity(nExpr, kExpr, ce);
  if (infinite !== undefined) return infinite;

  // Exact integers: exact bigint arithmetic (handles negative n).
  if (
    isNumber(nExpr) &&
    isNumber(kExpr) &&
    !nExpr.isComplex &&
    !kExpr.isComplex &&
    nExpr.isInteger &&
    kExpr.isInteger
  ) {
    const n = toBigint(nExpr);
    const k = toBigint(kExpr);
    if (n !== null && k !== null) {
      const r = binomialBigint(n, k, ce._deadline);
      return r === undefined ? undefined : ce.number(r);
    }
  }

  // Complex operands: no closed form implemented here; stay symbolic.
  if (
    (isNumber(nExpr) && nExpr.isComplex) ||
    (isNumber(kExpr) && kExpr.isComplex)
  )
    return undefined;

  // A Γ factor on a pole. Exact, so answered on both routes, and before the
  // kernel — the Γ-ratio overflows to garbage there.
  // Under `.N()` the operands are floats (`n − k + 1 = −60 + 1e-29` is not a
  // pole), so the test reads the operands as written when they are exact.
  const pole = binomialPoleValue(exact?.[0] ?? nExpr, exact?.[1] ?? kExpr, ce);
  if (pole !== undefined) return pole;

  // An exact rational `n` that is not an integer, with an integer `k ≥ 0`:
  // the falling factorial, as an exact rational (`Binomial(1/2, 2) = −1/8`).
  // Under `.N()` the operands are floats, so the kernel below answers.
  if (
    isNumber(nExpr) &&
    nExpr.isExact &&
    isNumber(kExpr) &&
    kExpr.isExact &&
    kExpr.isInteger
  ) {
    const r = asRational(nExpr);
    const k = toBigint(kExpr);
    if (r !== undefined && k !== null && k >= 0n) {
      const v = rationalBinomialBigint(
        BigInt(r[0]),
        BigInt(r[1]),
        k,
        ce._deadline
      );
      return v === undefined ? undefined : ce.number(v);
    }
  }

  // A symbolic `n` with `k` equal to `n` or to `n - 1`, decided by value:
  // `Binomial(n, n) = 1` and `Binomial(n, n - 1) = n`. Both hold on every
  // route, so they are answered before the numeric kernel too.
  if (
    !isNumber(nExpr) &&
    !isNumber(kExpr) &&
    nExpr.isFinite !== false &&
    isMergeable(nExpr)
  ) {
    const gap = ce.function('Subtract', [nExpr, kExpr]).evaluate();
    if (gap.isSame(0)) return ce.One;
    if (gap.isSame(1)) return nExpr;
  }

  // Inexact (float) operands numericize even under plain evaluate(); exact
  // non-integer operands (rationals, radicals, π, ...) only numericize
  // under .N() — and otherwise stay symbolic (no closed form).
  const inexact =
    (isNumber(nExpr) && !nExpr.isExact) || (isNumber(kExpr) && !kExpr.isExact);
  if (numericApproximation || inexact) {
    // The machine route uses the kernel of the compiled JS target, so the two
    // agree. The big-number Γ quotient is `NaN` when a Γ value overflows
    // (from about `n = 10²⁰`); the log form gives the value there
    // (`Binomial(1e300, 0.5)` ≈ 1.128·10¹⁵⁰).
    const value = apply2(nExpr, kExpr, machineBinomial, (n, k, prec) => {
      // A negative non-integer `k`: the Γ quotient goes through the
      // reflection formula of `Γ(k+1)`, whose sine has no correct digits
      // for a large `|k|`. The log form reduces `k` exactly first.
      if (k.isNegative() && !k.isInteger()) {
        const v = bigBinomialLogForm(ce, n, k, prec);
        if (v !== undefined) return v;
      }
      // Three rounded Γ values and a division would end up to 2 units off.
      const r = withGuardDigits(prec, SPECIAL_FN_GUARD, (g) =>
        bigGamma(ce, n.add(1, g), g).div(
          bigGamma(ce, k.add(1, g), g).mul(
            bigGamma(ce, n.sub(k, g).add(1, g), g)
          ),
          g
        )
      );
      // A `0` that is not on a pole is a quotient whose numerator
      // underflowed (`Γ(n+1)` for `n` near `−10¹⁵`): the log form decides.
      if (r.isFinite() && !r.isZero()) return r;
      return bigBinomialLogForm(ce, n, k, prec) ?? r;
    });
    // Finite real operands whose coefficient is past the exponent range of a
    // big decimal give `NaN` from the kernels: stay unevaluated.
    return bignumPreferred(ce) &&
      isNumber(nExpr) &&
      isNumber(kExpr) &&
      !nExpr.isComplex &&
      !kExpr.isComplex &&
      value !== undefined &&
      isNumber(value) &&
      value.isNaN
      ? undefined
      : value;
  }

  // Symbolic first argument with a small nonnegative integer second argument:
  // expand to the explicit falling-factorial form n(n-1)…(n-k+1)/k! (Wester
  // B13). This is an exact closed form. It is built non-canonically so the
  // factored structure survives serialization — canonicalizing it would fold
  // the 1/k! into a leading rational coefficient and, on evaluation, distribute
  // into an expanded polynomial.
  if (
    (!isNumber(nExpr) || nExpr.isExact) &&
    isNumber(kExpr) &&
    !kExpr.isComplex &&
    kExpr.isInteger
  ) {
    const k = toBigint(kExpr);
    if (k !== null && k >= 0n && k <= SYMBOLIC_EXPANSION_CAP) {
      const kn = Number(k);
      if (kn === 0) return ce.One;
      if (kn === 1) return nExpr;
      // The form has `k` copies of `n`. When `n` draws (`r(t)`, with `r` a
      // function with the `random` effect), each copy would be an
      // independent value, so `Binomial(r(t), 2)` stays as it is.
      if (!isMergeable(nExpr)) return undefined;
      // An exact number `n` (a radical: the rationals are answered above)
      // gets the canonical product, evaluated, as `Pochhammer` does.
      const numeric = isNumber(nExpr);
      const form = numeric ? undefined : ({ form: 'structural' } as const);
      const factors: Expression[] = [nExpr];
      for (let i = 1; i < kn; i++)
        factors.push(ce.function('Subtract', [nExpr, ce.number(i)], form));
      let fact = 1n;
      for (let i = 2n; i <= k; i++) fact *= i;
      const result = ce.function(
        'Divide',
        [ce.function('Multiply', factors, form), ce.number(fact)],
        form
      );
      return numeric ? result.evaluate() : result;
    }
  }

  return undefined;
}

/**
 * The sign of `Γ(a)` for a NEGATIVE, NON-INTEGER real literal `a`: `Γ` is
 * negative on `(−1, 0)` and alternates across every pole, so the sign is
 * `−1` when `⌊−a⌋` is even and `+1` when it is odd (`Γ(−0.5) = −3.54`,
 * `Γ(−1.5) = +2.36`, `Γ(−2.5) = −0.95`, `Γ(−3.5) = +0.27`). The parity is
 * read through `Floor` on the engine so a magnitude beyond the double range
 * is still decided correctly. Returns `undefined` when the parity cannot be
 * settled.
 */
function negativeGammaSign(
  a: Expression,
  ce: Expression['engine']
): 1 | -1 | undefined {
  const f = ce.function('Floor', [ce.function('Negate', [a])]).evaluate();
  if (f.isEven === true) return -1;
  if (f.isOdd === true) return 1;
  return undefined;
}

/**
 * The value of `Pochhammer(a, k)` = Γ(a+k)/Γ(a) when at least one operand is
 * an infinite point, or `undefined` when both are finite (and where the limit
 * is not established). Exact, so given on `evaluate()` and `.N()` alike.
 * Every limit was verified against an independent high-precision computation
 * at 10², 10⁴ and 10⁶, and at three offsets between consecutive poles when
 * the approach is along the negative axis:
 *
 * - `(a)_k ~ a^k` as `|a| → ∞`, so `(+∞)_k` is `+∞` for `k > 0`, `1` for
 *   `k = 0` and `0` for `k < 0` (`(10⁶)_{−2.5} = 10⁻¹⁵`).
 * - `(−∞)_k` and `(~oo)_k` are decided by the polynomial arm: `1` for
 *   `k = 0`, `(−1)^k·∞` (respectively `~oo`) for a positive integer `k`
 *   (`(−10⁶−½)_3 = −10¹⁸`), and `0` for a negative integer `k` — there
 *   `(a)_k = 1/((a−1)⋯(a+k))`, which has no pole for large `|a|`
 *   (`(−10⁶−½)_{−2} = 10⁻¹²`). For a NON-INTEGER `k` the poles of `Γ(a+k)`
 *   sit between the zeros of `1/Γ(a)`, so the value alternates between `0`
 *   and an infinite value without settling: `NaN`
 *   (`(−10⁶−¼)_{0.5} = −1000`,
 *   `(−10⁶−½)_{0.5} = ∞`, `(−10⁶−¾)_{0.5} = +1000`).
 * - `(a)_{+∞}`: `0` when `a` is a non-positive integer (`1/Γ(a) = 0`), and
 *   otherwise `sign(Γ(a))·∞` — `+∞` for `a > 0`, and the alternating sign of
 *   `Γ` below zero (`(−2.5)_{10⁶}` is negative, `Γ(−2.5) = −0.95`).
 * - `(a)_{−∞}`: `0` when `a` is a non-positive integer, `NaN`
 *   otherwise.
 *   `Γ(a+k)` has a pole at every `k` with `a + k` a non-positive integer, so
 *   for any other `a` the value is unbounded arbitrarily far out
 *   (`(0.5)_{−10⁶} = 2·10⁻⁵⁵⁶⁵⁷⁰⁶` but `(0.5)_{−10⁶−½} = ∞`); the poles are
 *   cancelled by the pole of `Γ(a)` exactly when `a` is a non-positive
 *   integer.
 * - `(a)_{~oo}`: `NaN`. `|Γ(a+k)|` decays like `e^{−π|Im k|/2}` in the
 *   imaginary direction and diverges along the positive real axis, so the
 *   modulus has no limit.
 * - Two infinite operands: `NaN`.
 */
function pochhammerValueAtInfinity(
  a: Expression,
  k: Expression,
  ce: Expression['engine']
): Expression | undefined {
  const pa = infinitePoint(a);
  const pk = infinitePoint(k);
  if (pa === undefined && pk === undefined) return undefined;
  if (pa !== undefined && pk !== undefined) return ce.NaN;

  if (pa !== undefined) {
    // `a` is infinite, `k` is finite.
    if (!isRealLiteral(k)) return undefined;
    if (k.isSame(0)) return ce.One;
    if (pa === '+oo')
      return k.isPositive === true ? ce.PositiveInfinity : ce.Zero;
    if (k.isInteger !== true) return ce.NaN;
    if (k.isNegative === true) return ce.Zero;
    if (pa === '~oo') return ce.ComplexInfinity;
    const ki = toBigint(k);
    if (ki === null) return undefined;
    return ki % 2n === 0n ? ce.PositiveInfinity : ce.NegativeInfinity;
  }

  // `k` is infinite, `a` is finite.
  if (pk === '~oo') return ce.NaN;
  if (!isRealLiteral(a)) return undefined;
  if (isNonPositiveIntegerLiteral(a)) return ce.Zero;
  if (pk === '-oo') return ce.NaN;
  if (a.isPositive === true) return ce.PositiveInfinity;
  const sign = negativeGammaSign(a, ce);
  if (sign === undefined) return undefined;
  return sign > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
}

/**
 * Evaluate `Pochhammer(a, k)` — the rising factorial (a)_k = Γ(a+k)/Γ(a).
 *
 * - The infinite points are `pochhammerValueAtInfinity`'s, answered on both
 *   routes before any kernel sees an `Infinity` argument.
 * - A small integer `k` (Wester B13): the explicit finite product. For
 *   `k ≥ 0` that is the rising factorial `a(a+1)…(a+k-1)`; for `k < 0` it is
 *   the reciprocal falling form `1/((a−1)(a−2)…(a+k))`, so `(3)_{−2} = 1/2`.
 *   Both hold for a symbolic `a`, where the product is kept non-canonical so
 *   the factored structure survives serialization.
 * - Numeric `a`: fold to the numeric value (exact for integer/rational `a`,
 *   float for an inexact `a`).
 * - Otherwise the Γ ratio: a real `a` and a real `k` numericize under `.N()`
 *   (and under plain `evaluate()` when either is inexact). A `Γ` factor on a
 *   pole is answered exactly first — `1/Γ(a) = 0` where `a` is a non-positive
 *   integer, and `Γ(a+k)` on a pole makes the value the unsigned `~oo`.
 * - A complex `a` with a non-integer or large `k`, and a symbolic operand,
 *   stay symbolic: there is no complex kernel here.
 */
function evaluatePochhammer(
  aExpr: Expression,
  kExpr: Expression,
  ce: Expression['engine'],
  numericApproximation: boolean | undefined
): Expression | undefined {
  const infinite = pochhammerValueAtInfinity(aExpr, kExpr, ce);
  if (infinite !== undefined) return infinite;

  const k =
    isNumber(kExpr) && !kExpr.isComplex && kExpr.isInteger === true
      ? toBigint(kExpr)
      : null;
  if (k !== null && k >= -SYMBOLIC_EXPANSION_CAP && k <= SYMBOLIC_EXPANSION_CAP)
    return pochhammerProduct(aExpr, Number(k), ce);

  // The Γ ratio. Only real operands: `apply2` has no complex kernel here.
  if (!isRealLiteral(aExpr) || !isRealLiteral(kExpr)) return undefined;
  const aPole = isNonPositiveIntegerLiteral(aExpr);
  const sPole = isNonPositiveIntegerLiteral(
    ce.function('Add', [aExpr, kExpr]).evaluate()
  );
  // Both on a pole: `k` is then an integer past the expansion cap, and the
  // finite ratio of the two poles is what decides — a value this handler does
  // not build. Stay symbolic rather than let the kernel answer `NaN/NaN`.
  if (aPole && sPole) return undefined;
  if (aPole) return ce.Zero;
  if (sPole) return ce.ComplexInfinity;
  if (!shouldNumericize(numericApproximation, aExpr, kExpr)) return undefined;
  return apply2(
    aExpr,
    kExpr,
    (a, k) => gamma(a + k) / gamma(a),
    (a, k, prec) =>
      bigGamma(ce, a.add(k, prec), prec).div(bigGamma(ce, a, prec), prec)
  );
}

/**
 * `Pochhammer(a, k)` as an explicit product of `|k|` factors, for a literal
 * integer `k` inside `SYMBOLIC_EXPANSION_CAP`.
 *
 * The terms are built with `ce.function('Add', …)` rather than the `.add()`
 * METHOD: the method folds two exact literals to a machine float, so an exact
 * irrational `a` lost its exactness on the first term (`(√2)_2` →
 * 3.41421356… instead of `2 + √2`). For a numeric `a` the product is
 * evaluated (floats are excluded from canonical folding, so it must be
 * evaluated rather than merely constructed) and the trailing `.evaluate()`
 * still folds a float argument to a float, so both halves of the exact/`.N()`
 * contract hold. For a symbolic `a` the product is left non-canonical.
 */
function pochhammerProduct(
  aExpr: Expression,
  kn: number,
  ce: Expression['engine']
): Expression | undefined {
  if (kn === 0) return ce.One;
  if (kn === 1) return aExpr;
  const numeric = isNumber(aExpr);

  // (a)_k = a(a+1)…(a+k−1) for k > 0; (a)_k = 1/((a−1)(a−2)…(a+k)) for k < 0.
  const offsets: number[] = [];
  if (kn > 0) for (let i = 0; i < kn; i++) offsets.push(i);
  else for (let i = 1; i <= -kn; i++) offsets.push(-i);

  const form = numeric ? undefined : ({ form: 'structural' } as const);
  const factors = offsets.map((i) =>
    i === 0 ? aExpr : ce.function('Add', [aExpr, ce.number(i)], form)
  );
  const product = ce.function('Multiply', factors, form);
  if (kn > 0) return numeric ? product.evaluate() : product;
  const reciprocal = ce.function('Divide', [ce.One, product], form);
  return numeric ? reciprocal.evaluate() : reciprocal;
}

export const COMBINATORICS_LIBRARY: SymbolDefinitions[] = [
  {
    Choose: {
      description:
        'Binomial coefficient: number of ways to choose k items from n. Agrees with Binomial for all defined values.',
      examples: ['Choose(5, 2)', 'Choose(-3, 2)'],
      parameters: {
        n: {
          description:
            'The size of the pool; a negative or non-integer value extends the coefficient through the Gamma function.',
          sample: '5',
        },
        m: {
          description:
            'The number of items chosen; with a non-negative integer `n`, the result is 0 for a negative integer or an integer greater than `n`.',
          sample: '2',
        },
      },
      complexity: 1200,
      // The same carrier as `Binomial`: the two names share `evaluateBinomial`
      // and are documented to agree, so they must also admit the same
      // operands and infer the same type for a fresh symbol. See `Binomial`
      // for what the carrier and the explicit `nanBehavior` say.
      signature:
        '(n: broadcastable<complex | infinity>, m: broadcastable<complex | infinity>) -> number',
      nanBehavior: 'propagate',
      type: ([n, k], context) =>
        BoxedType.forResult(binomialType(n, k), context.engine._typeResolver),

      evaluate: evaluateBinomialHandler,
    },
  },

  {
    Fibonacci: {
      description:
        'Compute the nth Fibonacci number. With a second operand, `Fibonacci(n, x)` is the Fibonacci polynomial `F_n(x)`, with `F_n(1) = Fibonacci(n)`.',
      wikidata: 'Q47577',
      examples: ['Fibonacci(10)', 'Fibonacci(5, x)'],
      signature:
        '(n: broadcastable<integer>, x: broadcastable<number>?) -> number',
      parameters: {
        n: {
          description:
            'The index; `Fibonacci(0)` is 0, and a negative index follows `F_{-n} = (-1)^{n+1} F_n`.',
          sample: '10',
        },
        x: {
          description:
            'The variable of the Fibonacci polynomial; without it the result is the Fibonacci number.',
          sample: '2',
        },
      },
      // An integer without the polynomial argument.
      type: ([, x], context) =>
        BoxedType.forResult(
          x === undefined ? 'integer' : 'number',
          context.engine._typeResolver
        ),
      evaluate: floatResultIfFloatOperand(([n, x], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null) return undefined;
        // `Fibonacci(n, x)` is the Fibonacci polynomial.
        if (x !== undefined) return fibonacciPolynomial(k, x, ce);

        // Compute F(|k|); negative indices use the reflection formula below.
        const m = k < 0n ? -k : k;

        // F(m) has ~m·log10(φ) digits: for huge m (e.g. Fibonacci(1e9), a
        // ~2×10⁸-digit result) the loop below would grind for a very long
        // time to build an unusable number — stay symbolic instead.
        if (Number(m) * LOG10_PHI > MAX_EXACT_COMBINATORICS_DIGITS)
          return undefined;

        let result: bigint;
        if (m === 0n) result = 0n;
        else if (m === 1n) result = 1n;
        else {
          let a = 0n;
          let b = 1n;
          let steps = 0;
          for (let i = 2n; i <= m; i++) {
            if ((++steps & 0xffff) === 0) checkDeadline(ce._deadlineFrame);
            const next = a + b;
            a = b;
            b = next;
          }
          result = b;
        }

        // Reflection formula: F(−m) = (−1)^{m+1} F(m). The previous code built
        // a malformed `Negate(Fibonacci, m)` (two operands) → an Error.
        if (k < 0n && m % 2n === 0n) result = -result;
        return ce.number(result);
      }),
    },

    Binomial: {
      description:
        'Compute the binomial coefficient C(n, k) = n! / (k! (n-k)!). Agrees with Choose for all defined values.',
      keywords: ['choose', 'nCr', 'combination'],
      wikidata: 'Q209875',
      // Was `(integer, integer) -> integer`: too strict — it turned any
      // non-integer (rational, radical, symbolic n/k inferred as `number`)
      // into an Error() at canonicalization time, before `evaluate` ever
      // ran. Binomial is well-defined (via Gamma) for real n, k.
      //
      // Both slots now take the Γ-family carrier: every finite complex point
      // has a value (a Γ-pole, `~oo`, where `Γ(n+1)` is one and nothing
      // cancels it), and every infinity is in the carrier with the values
      // `binomialValueAtInfinity` gives, so a point with no limit answers
      // `NaN` rather than a boxing error. `NaN` propagates — stated
      // explicitly because the carrier is not a subtype of `complex`, so the
      // policy derived from the signature alone would be `reject`. The
      // declared result stays the wide `number`: the handler carries the
      // per-call sharpness. There is no `canonical` handler, so a proven
      // off-carrier operand is rejected at BOXING; with every numeric point
      // in the carrier, that seam only ever sees a non-number.
      signature:
        '(n: broadcastable<complex | infinity>, k: broadcastable<complex | infinity>) -> number',
      examples: ['Binomial(10, 3)', 'Binomial(n, 2)'],
      parameters: {
        n: {
          description:
            'The size of the pool; a negative or non-integer value extends the coefficient through the Gamma function.',
          sample: '10',
        },
        k: {
          description:
            'The number of items chosen; with a non-negative integer `n`, the result is 0 for a negative integer or an integer greater than `n`.',
          sample: '3',
        },
      },
      nanBehavior: 'propagate',
      type: ([n, k], context) =>
        BoxedType.forResult(binomialType(n, k), context.engine._typeResolver),
      evaluate: evaluateBinomialHandler,
    },
    Pochhammer: {
      description:
        'Rising factorial (Pochhammer symbol) (x)_n = x(x+1)…(x+n-1).',
      wikidata: 'Q2339261',
      examples: ['Pochhammer(3, 4)', 'Pochhammer(x, 3)'],
      parameters: {
        x: { description: 'The first factor of the product.', sample: '3' },
        n: {
          description:
            'The number of factors; 0 gives 1, and a negative or non-integer value extends the product through the Gamma function.',
          sample: '4',
        },
      },
      // Both slots take the Γ-family carrier, as `Binomial` does: every
      // finite complex point has a value (the poles of `Γ(a)` and `Γ(a+k)`
      // included) and every infinity is in the carrier with the values
      // `pochhammerValueAtInfinity` gives, so a point with no limit answers
      // `NaN` rather than a boxing error. `NaN` propagates (explicit: the
      // carrier is not a subtype of `complex`).
      signature:
        '(x: broadcastable<complex | infinity>, n: broadcastable<complex | infinity>) -> number',
      nanBehavior: 'propagate',
      // (a)_k with a provably non-negative integer k is a finite product of
      // k terms: integer for integer a, real for real a. Any other k reaches
      // the Γ-ratio continuation, which can hit poles (→ `~oo`) or complex
      // values. The `nonNegativeSign` gate can be proven by an operator
      // `sgn` handler on a compound operand — a proof the descriptor's sign
      // fact carries (open item O7 of
      // `docs/plans/2026-08-22-type-handlers-on-types.md`).
      type: ([aOperand, kOperand], context) => {
        const a = broadcastElementOperand(aOperand);
        const k = broadcastElementOperand(kOperand);
        // A provably-NaN operand declines, as `binomialType` does and for the
        // same reason: a handler answer is never widened.
        if ((a && isSubtype(a.type, 'nan')) || (k && isSubtype(k.type, 'nan')))
          return undefined;
        if (!a || !k)
          return BoxedType.forResult('number', context.engine._typeResolver);
        if (operandNonFiniteNumber(a) || operandNonFiniteNumber(k))
          return BoxedType.forResult('number', context.engine._typeResolver);
        if (
          isSubtype(k.type, 'integer') &&
          nonNegativeSign(operandSgn(k)) === true
        ) {
          if (isSubtype(a.type, 'integer'))
            return BoxedType.forResult('integer', context.engine._typeResolver);
          if (isSubtype(a.type, 'rational'))
            return BoxedType.forResult(
              'rational',
              context.engine._typeResolver
            );
          if (isSubtype(a.type, 'real'))
            return BoxedType.forResult('real', context.engine._typeResolver);
        }
        return BoxedType.forResult('number', context.engine._typeResolver);
      },
      evaluate: ([a, k], { numericApproximation, engine: ce }) =>
        floatIfFloatOperand(
          [a, k],
          evaluatePochhammer(a, k, ce, numericApproximation)
        ),
    },
    CartesianProduct: {
      description: 'Return the Cartesian product of input sets.',
      examples: ['Count(CartesianProduct(Set(1, 2), Set("a", "b", "c")))'],
      parameters: [
        {
          description:
            'A factor of the product; each element of the result is a tuple with one component from each factor.',
          sample: 'Set(1, 2)',
        },
      ],
      // Aka the product set, the set direct product or cross product
      // Notation: \times
      wikidata: 'Q173740',
      signature: '(set<any>+) -> set',
      collection: {
        isEnumerable: enumerableFromAllSources,
        contains: (expr, x) => {
          if (!isFunction(expr)) return false;
          const factors = expr.ops;
          // An element is a tuple, which is not a collection: its components
          // are read by position (`docs/plans/2026-11-29-tuple-as-value.md`).
          // A list literal of the same length is read the same way.
          const xOps =
            tupleComponents(x) ??
            (x.isCollection && isFunction(x) ? x.ops : undefined);
          if (xOps === undefined || xOps.length !== factors.length)
            return false;
          // Three-valued: a factor that cannot decide its component leaves the
          // tuple's membership undecided (`?? false` inside `every()` claimed a
          // definite "not a member" no factor had given).
          return kleeneEvery(factors, (factor, i) => factor.contains(xOps[i]));
        },
        // An element is a `Tuple` with one component per factor, and the
        // number of elements that are the same as a tuple is the product,
        // over the factors, of the number of elements of the factor that are
        // the same as its component. No walk of the product is necessary.
        countOf: (expr, target) => {
          if (!isFunction(expr)) return undefined;
          const factors = expr.ops;
          if (!isFunction(target, 'Tuple') || target.nops !== factors.length)
            return 0;
          let total = 1n;
          for (let i = 0; i < factors.length; i++) {
            const c = sameElementCount(factors[i], target.ops[i]);
            if (c === undefined) return undefined;
            total *= BigInt(c);
          }
          return normalizeCount(total);
        },
        count: (expr) => {
          if (!isFunction(expr)) return 0;
          const sizes = expr.ops.map((op) => op.count);
          if (sizes.includes(Infinity)) return Infinity;
          // A factor whose count is not known leaves the product unknown.
          // Without this check, the product of `undefined` was `NaN`. A
          // count that is not an integer (`NaN` for `Range(1, NaN)`) is not
          // known either, and `BigInt()` below would throw for it.
          if (
            sizes.some(
              (s) =>
                s === undefined ||
                (typeof s === 'number' && !Number.isInteger(s))
            )
          )
            return undefined;
          // The product is computed with `bigint`, so it is exact when it is
          // not a safe integer. `expr.count` converts a safe result to a
          // `number`.
          return (sizes as (number | bigint)[]).reduce<bigint>(
            (a, b) => a * BigInt(b),
            1n
          );
        },
        iterator: cartesianProductIterator,
      },
    },

    PowerSet: {
      description: 'Return the power set of a set (set of all subsets).',
      examples: ['Count(PowerSet(Set(1, 2, 3)))'],
      parameters: [
        {
          description:
            'The set whose subsets are listed; the power set of the empty set holds the empty set alone.',
          sample: 'Set(1, 2, 3)',
        },
      ],
      wikidata: 'Q205170',
      signature: '(set<any>) -> set',
      collection: {
        isEnumerable: enumerableFromSource,
        contains: (expr, x) => {
          if (!isFunction(expr)) return false;
          const base = expr.ops[0];
          if (!x.isCollection || !isFunction(x)) return false;
          // Three-valued: a candidate element the base set cannot judge leaves
          // the subset relation — and so the membership — undecided.
          return kleeneEvery(x.ops, (elem) => base.contains(elem));
        },
        // The iterator gives the empty subset as the symbol `EmptySet`, and
        // every other subset as a `Set` of its elements in the canonical
        // order (`powerSetBase`). `isSame` compares two set literals without regard to the
        // order of their elements, so a `Set` is the same as each subset
        // that holds the same elements in any order (`subsetSameCount`). A
        // two-element `Set` with an `Element` or `Condition` operand is the
        // exception, compared by position (`isUnorderedSet`): it is the
        // same as one subset for each way to find its elements, in the same
        // order, at increasing positions of that order (`embeddingCount`). No
        // walk of the 2ⁿ subsets is necessary.
        countOf: (expr, target) => {
          if (!isFunction(expr)) return undefined;
          const base = expr.ops[0];
          if (!isWalkableFiniteCollection(base)) return undefined;
          if (isSymbol(target, 'EmptySet')) return 1;
          if (!isFunction(target, 'Set') || target.nops === 0) return 0;
          const all = powerSetBase(base);
          return normalizeCount(
            isUnorderedSet('Set', target.ops)
              ? subsetSameCount(all, target.ops)
              : embeddingCount(all, target.ops)
          );
        },
        count: (expr) => {
          if (!isFunction(expr)) return 0;
          const xs = expr.ops[0];
          if (xs.isEmptyCollection) return 1; // Power set of empty set is {{}}
          if (xs.isFiniteCollection === false) return Infinity;
          const n = xs.count;
          // An unknown base count leaves the count unknown. Without this
          // check, `2 ** undefined` was `NaN`.
          if (n === undefined) return undefined;
          // `2^n` is not a safe integer for n ≥ 53: it is returned as an
          // exact `bigint`, however large, so the count of this finite
          // collection is never `Infinity`. Past `MAX_COUNT_BITS`
          // (and for a base count that is itself a `bigint`) the exact value
          // is too large to build, and the count is not known.
          if (typeof n === 'bigint' || n + 1 > MAX_COUNT_BITS) return undefined;
          if (n >= 53) return 1n << BigInt(n);
          return 2 ** n;
        },
        // Finiteness comes from the BASE collection, not from `count`: the
        // count of a finite power set can be unknown (too large to compute,
        // see `MAX_COUNT_BITS`), and the default reading of an
        // unknown count would not say the power set is finite. The power set
        // of a finite set is finite, and the power set of an infinite set is
        // infinite (the `count` handler answers `Infinity` for it).
        isFinite: (expr) => {
          if (!isFunction(expr)) return undefined;
          const xs = expr.ops[0];
          if (xs.isEmptyCollection) return true;
          return xs.isFiniteCollection;
        },
        iterator: powerSetIterator,
      },
    },

    Permutations: {
      description:
        'Return all permutations of length k (default full length) of a collection. `Permutations(n)` for a non-negative integer n is the permutations of `Range(1, n)`, as lists, and `Permutations(n, k)` its arrangements of length k.',
      keywords: ['nPr'],
      examples: ['Permutations([1, 2, 3])', 'Permutations(3, 2)'],
      parameters: {
        xs: {
          description:
            'The collection to arrange; the elements of a string are its characters, and each arrangement is a string.',
          sample: '[1, 2, 3]',
        },
        n: {
          description:
            'A non-negative integer that stands for the collection `Range(1, n)`.',
          sample: '3',
        },
        k: {
          description:
            'The length of each arrangement, the whole length by default; 0 gives one empty arrangement, and a length past the size of the collection none.',
          sample: '2',
        },
      },
      // The LEADING arm is the string rule: an arrangement of a string's own
      // characters is itself a string, so `Permutations("ab")` is
      // `["ab","ba"]` rather than `[["a","b"],["b","a"]]` (ruling D9(b),
      // 2026-08-16; see `innerRun` in `library/collections.ts`). Spelled as a
      // BOUNDED type variable (`S where S: string`), never the ground type
      // `string`: an `unknown`- or `any`-typed operand refutes no arm, so a
      // ground `string` parameter would win most-specific-wins on every
      // untyped operand.
      // The integer arm is the permutations of `Range(1, n)`; it is bounded
      // below by 0 so that a negative `n` stays a type error.
      signature:
        '((xs: S, k: integer?) -> list<string> where S: string) & ((n: integer<0..>, k: integer?) -> list<list<integer>>) & ((xs: collection, k: integer?) -> list<list>)',
      // A lazy indexed collection (like `CartesianProduct`/`PowerSet`): the
      // result has `P(n, k)` elements — factorially many — so it is NEVER
      // materialized up front. `.count` is the closed form `n·(n-1)···(n-k+1)`
      // (no walk); elements stream from `iterator`, and `at(i)` yields only the
      // first `i` ARRANGEMENTS (after reading the — typically small — base
      // collection once). Binding an unread `Permutations` is O(1).
      collection: {
        isEnumerable: (expr) =>
          isFunction(expr) && expr.op1.isInteger === true
            ? permutationBase(expr).isEnumerableCollection
            : enumerableFromSource(expr),
        isLazy: () => true,
        count: (expr) => permutationsCount(expr),
        isEmpty: (expr) => {
          const c = permutationsCount(expr);
          return c === undefined ? undefined : c === 0;
        },
        // Finiteness comes from the BASE collection, not `count`: a permutation
        // of a finite collection is finite even when the count is so large it
        // rounds to `Infinity` as a JS number. `k = 0` is the lone exception —
        // the single empty arrangement is finite even over an infinite base.
        // An infinite base with `k > 0` can't be enumerated, so report
        // `undefined` (unknown) rather than `false` — which would advertise an
        // infinite collection that yields nothing.
        isFinite: (expr) => {
          if (!isFunction(expr)) return undefined;
          const base = permutationBase(expr);
          const k = expr.ops[1] ? toIntegerOperand(expr.ops[1]) : base.count;
          if (k === 0) return true;
          const f = base.isFiniteCollection;
          return f === false ? undefined : f;
        },
        iterator: permutationsIterator,
        // The facets below compute an element from its position, and a
        // position from an element, with no walk: `Permutations(Range(1,
        // 25))` has 25! elements. Each one gives the answer of the walk of
        // `permutationsIterator`, in the same order. When a facet cannot
        // answer (a string source, see `arrangementParts`), `contains`
        // walks, and `IndexOf` and `Count` walk too.
        at: (expr, index) =>
          arrangementAt(
            expr,
            index,
            true,
            unrankPermutation,
            permutationsCount
          ),
        atBigint: (expr, index) =>
          arrangementAt(
            expr,
            index,
            true,
            unrankPermutation,
            permutationsCount
          ),
        indexOf: (expr, target) =>
          arrangementIndexOf(expr, target, true, permutationRank),
        contains: (expr, target) => {
          const i = arrangementIndexOf(expr, target, true, permutationRank);
          if (i === undefined) return collectionContains(expr, target);
          return i !== 0;
        },
        countOf: (expr, target) => {
          const src = arrangementSource(expr, true);
          if (src === undefined) return undefined;
          const parts = arrangementParts(src, target);
          if (parts === undefined) return undefined;
          if (parts === null) return 0;
          return normalizeCount(permutationSameCount(src.all, parts));
        },
      },
    },

    Combinations: {
      description: 'Return all k-element combinations of a collection.',
      wikidata: 'Q202805',
      examples: ['Combinations([1, 2, 3, 4], 2)', 'Combinations("abc", 2)'],
      parameters: {
        xs: {
          description:
            'The collection to choose from, in its order; the elements of a string are its characters, and each combination is a string.',
          sample: '[1, 2, 3, 4]',
        },
        k: {
          description:
            'The number of elements of each combination; 0 gives one empty combination, and a number past the size of the collection none.',
          sample: '2',
        },
      },
      // The LEADING arm is the string rule: a combination of a string's own
      // characters is itself a string, so `Combinations("abc", 2)` is
      // `["ab","ac","bc"]` (ruling D9(b), 2026-08-16; see `innerRun` in
      // `library/collections.ts`). Spelled as a BOUNDED type variable (`S
      // where S: string`), never the ground type `string`: an `unknown`- or
      // `any`-typed operand refutes no arm, so a ground `string` parameter
      // would win most-specific-wins on every untyped operand.
      signature:
        '((xs: S, k: integer) -> list<string> where S: string) & ((xs: collection, k: integer) -> list<list>)',
      // Lazy indexed collection: `C(n, k)` elements, never materialized up
      // front. `.count` is the closed form `P(n, k) / k!`; elements stream from
      // `iterator`, and `at(i)` yields only the first `i` combinations (after
      // reading the — typically small — base collection once).
      collection: {
        isEnumerable: enumerableFromSource,
        isLazy: () => true,
        count: (expr) => combinationsCount(expr),
        isEmpty: (expr) => {
          const c = combinationsCount(expr);
          return c === undefined ? undefined : c === 0;
        },
        // Finiteness comes from the BASE collection, not `count` (see
        // `Permutations`); `k = 0` is finite even over an infinite base, and an
        // infinite base with `k > 0` is `undefined` (unenumerable), not `false`.
        isFinite: (expr) => {
          if (!isFunction(expr)) return undefined;
          const k = expr.ops[1]
            ? toIntegerOperand(expr.ops[1])
            : expr.op1.count;
          if (k === 0) return true;
          const f = expr.op1.isFiniteCollection;
          return f === false ? undefined : f;
        },
        iterator: combinationsIterator,
        // The facets below compute an element from its position, and a
        // position from an element, with no walk (see `Permutations`). Each
        // one gives the answer of the walk of `combinationsIterator`, in the
        // same order.
        at: (expr, index) =>
          arrangementAt(
            expr,
            index,
            false,
            unrankCombination,
            combinationsCount
          ),
        atBigint: (expr, index) =>
          arrangementAt(
            expr,
            index,
            false,
            unrankCombination,
            combinationsCount
          ),
        indexOf: (expr, target) =>
          arrangementIndexOf(expr, target, false, combinationRank),
        contains: (expr, target) => {
          const i = arrangementIndexOf(expr, target, false, combinationRank);
          if (i === undefined) return collectionContains(expr, target);
          return i !== 0;
        },
        countOf: (expr, target) => {
          const src = arrangementSource(expr, false);
          if (src === undefined) return undefined;
          const parts = arrangementParts(src, target);
          if (parts === undefined) return undefined;
          if (parts === null) return 0;
          return normalizeCount(embeddingCount(src.all, parts));
        },
      },
    },

    IntegerPartitions: {
      description:
        'Return the partitions of n, each a list of its positive parts in non-increasing order, in reverse lexicographic order. The second operand limits the number of parts: `IntegerPartitions(n, k)` keeps those of at most k parts, a list `[k]` exactly k parts, and `[kmin, kmax]` or `[kmin, kmax, step]` a range of numbers of parts (kmax may be `Infinity`, and `All` is no limit). `IntegerPartitions(n, kspec, [s1, s2, ...])` draws the parts from the given positive integers, and a fourth operand m keeps the first m partitions. There is no partition of a negative n, and the only one of 0 is the empty list.',
      keywords: ['partition', 'partitions of an integer'],
      examples: [
        'IntegerPartitions(4)  // [[4],[3,1],[2,2],[2,1,1],[1,1,1,1]]',
        'IntegerPartitions(8, [3])  // exactly three parts',
        'Count(IntegerPartitions(100, 100, [1, 5, 10, 25, 50]))  // 292',
      ],
      signature:
        '(n: integer, k: (integer | +oo | list<integer | +oo> | symbol<All>)?, parts: list<integer>?, count: integer?) -> list<list<integer>>',
      parameters: {
        n: {
          description:
            'The integer to partition; a negative one has no partition, and 0 has one, the empty list.',
          sample: '4',
        },
        k: {
          description:
            'The number of parts: `k` keeps the partitions of at most k parts, `[k]` exactly k, `[kmin, kmax]` or `[kmin, kmax, step]` a range, and `All` sets no limit.',
          sample: '2',
        },
        parts: {
          description: 'The positive integers that the parts are drawn from.',
          sample: '[1, 5, 10]',
        },
        count: {
          description: 'The number of partitions kept, the first ones.',
          sample: '3',
        },
      },
      // A lazy indexed collection, like `Combinations`: it has `p(n)`
      // elements, so it is never materialized up front. The count is
      // `NPartition(n)` when the partitions are not restricted, and a
      // knapsack recurrence (bounded work) when they are; past the bound the
      // count is unknown. Elements stream from `iterator`, and `at(i)` reads
      // the position from a table of counts (when the table is small enough)
      // instead of walking `i` partitions.
      collection: {
        isEnumerable: (expr) =>
          partitionSpec(expr) === undefined ? undefined : true,
        isLazy: () => true,
        count: (expr) => integerPartitionsCount(expr),
        isEmpty: (expr) => {
          const c = integerPartitionsCount(expr);
          return c === undefined ? undefined : c === 0;
        },
        isFinite: (expr) =>
          partitionSpec(expr) === undefined ? undefined : true,
        iterator: integerPartitionsIterator,
        at: (expr, index) => integerPartitionsAt(expr, index),
        atBigint: (expr, index) => integerPartitionsAt(expr, index),
        // The position of a partition comes from the same table as `at`, in
        // the same order. A partition that is not one of the collection has
        // no position (0), and the partitions are distinct, so it occurs once.
        indexOf: (expr, target) => integerPartitionsIndexOf(expr, target),
        contains: (expr, target) => {
          const i = integerPartitionsIndexOf(expr, target);
          return i === undefined ? undefined : i !== 0;
        },
        countOf: (expr, target) => {
          const i = integerPartitionsIndexOf(expr, target);
          return i === undefined ? undefined : i === 0 ? 0 : 1;
        },
      },
    },

    Multinomial: {
      description: 'Compute the multinomial coefficient for multiple integers.',
      examples: ['Multinomial(2, 1, 1)'],
      parameters: [
        {
          description:
            'The size of one group; the result is `(k1 + k2 + ...)! / (k1! k2! ...)`, and it stays unevaluated when a size is negative.',
          sample: '2',
        },
      ],
      wikidata: 'Q20820114',
      signature: '(integer+) -> integer',
      evaluate: floatResultIfFloatOperand((ops, { engine: ce }) => {
        const ks = ops.map(toInteger);
        if (ks.some((k) => k === null || k < 0)) return undefined;
        const n = ks.reduce((a, b) => a! + (b ?? 0), 0)!;

        // n! dwarfs the individual k! factors, so its digit count bounds the
        // whole computation — stay symbolic rather than grind through an
        // unusably large exact factorial (same class of issue as
        // Subfactorial/Fibonacci/BellNumber, see WP-2.11 / EX-14).
        if (estimatedFactorialDigits(n) > MAX_EXACT_COMBINATORICS_DIGITS)
          return undefined;

        // Use exact bigint arithmetic — the float version overflowed past
        // n ≈ 170 and lost precision (`Multinomial(20,20)` → …820.00003).
        // n! / (k1! · k2! · …) is always an integer, so the divisions are exact.
        const factorial = (m: number): bigint => {
          let r = 1n;
          let steps = 0;
          for (let i = 2n; i <= BigInt(m); i++) {
            if ((++steps & 0xffff) === 0) checkDeadline(ce._deadlineFrame);
            r *= i;
          }
          return r;
        };
        let result = factorial(n);
        for (const k of ks) result /= factorial(k!);
        return ce.number(result);
      }),
    },

    Subfactorial: {
      description:
        'Compute the number of derangements (subfactorial) of n items.',
      wikidata: 'Q2361661',
      examples: ['Subfactorial(4)'],
      parameters: [
        {
          description:
            'The number of items; `Subfactorial(0)` is 1, and a negative integer stays unevaluated.',
          sample: '4',
        },
      ],
      signature: '(broadcastable<integer>) -> integer',
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        // Derangements are defined only for non-negative integers; stay
        // symbolic for anything else rather than rounding the argument.
        if (n.isInteger !== true) return undefined;
        const k = toInteger(n);
        if (k === null || k < 0) return undefined;
        // !n has the same order of magnitude as n! (!n = round(n!/e)): for
        // huge n (e.g. Subfactorial(1e6), a ~5.6×10⁶-digit result) the loop
        // below would grind for a very long time — stay symbolic instead.
        if (estimatedFactorialDigits(k) > MAX_EXACT_COMBINATORICS_DIGITS)
          return undefined;
        // Recurrence (exact, in bigint): !0 = 1, !m = m·!(m−1) + (−1)^m.
        // The previous float formula reduced to result·(i−1), which is 0 at
        // i = 1 and pinned every !n≥1 to 0.
        let result = 1n;
        let sign = 1n;
        let steps = 0;
        for (let i = 1; i <= k; i++) {
          if ((++steps & 0xffff) === 0) checkDeadline(ce._deadlineFrame);
          sign = -sign;
          result = BigInt(i) * result + sign;
        }
        return ce.number(result);
      }),
    },

    BellNumber: {
      description:
        'Compute the Bell number B(n), the number of partitions of a set of n elements. With a second operand, `BellNumber(n, x)` is the Bell (Touchard) polynomial `B_n(x)`, with `B_n(1) = BellNumber(n)`.',
      wikidata: 'Q816063',
      examples: ['BellNumber(5)', 'BellNumber(3, x)'],
      signature:
        '(n: broadcastable<integer>, x: broadcastable<number>?) -> number',
      parameters: {
        n: {
          description:
            'The number of elements of the set; `BellNumber(0)` is 1, and a negative integer stays unevaluated.',
          sample: '5',
        },
        x: {
          description:
            'The variable of the Bell polynomial; without it the result is the Bell number.',
          sample: '2',
        },
      },
      // An integer without the polynomial argument.
      type: ([, x], context) =>
        BoxedType.forResult(
          x === undefined ? 'integer' : 'number',
          context.engine._typeResolver
        ),
      evaluate: floatResultIfFloatOperand(([n, x], { engine: ce }) => {
        // Bell numbers count set partitions, defined only for non-negative
        // integers; stay symbolic rather than rounding the argument.
        if (n.isInteger !== true) return undefined;
        const k = toInteger(n);
        if (k === null || k < 0) return undefined;
        // `BellNumber(n, x)` is the Bell (Touchard) polynomial.
        if (x !== undefined) return bellPolynomial(k, x, ce);

        // B(n) grows faster than exponentially (ln B(n) ≈ n·ln(n) −
        // n·ln(ln(n)) − n, de Bruijn): for huge n (e.g. BellNumber(20000)
        // already has ~57000 digits, and the O(n²) triangle cost grows much
        // faster still) stay symbolic rather than grind. The `checkDeadline`
        // below is the primary guard in the range this estimate misses.
        if (estimatedBellDigits(k) > MAX_EXACT_COMBINATORICS_DIGITS)
          return undefined;

        // Bell triangle (Aitken's array) in exact bigint — the float
        // recurrence lost precision past n ≈ 25 (`BellNumber(25)` was
        // …9000 instead of …9353). B(n) is the first entry of row n.
        let row: bigint[] = [1n];
        let steps = 0;
        for (let i = 1; i <= k; i++) {
          const next: bigint[] = [row[row.length - 1]];
          for (let j = 0; j < row.length; j++) {
            if ((++steps & 0xffff) === 0) checkDeadline(ce._deadlineFrame);
            next.push(next[j] + row[j]);
          }
          row = next;
        }
        return ce.number(row[0]);
      }),
    },
  },
];

function* cartesianProductIterator(
  expr: Expression
): Generator<Expression, undefined, any> {
  if (!isFunction(expr)) return;
  const factors = expr.ops;
  const iterators = factors.map((f) => [...f.each()] as Expression[]);
  const lengths = iterators.map((it) => it.length);
  if (lengths.some((len) => len === 0)) return;

  const indices = Array(factors.length).fill(0);
  while (true) {
    const tuple = indices.map((i, j) => iterators[j][i]);
    yield expr.engine._fn('Tuple', tuple);

    // Increment indices
    let j = indices.length - 1;
    while (j >= 0) {
      indices[j]++;
      if (indices[j] < lengths[j]) break;
      indices[j] = 0;
      j--;
    }
    if (j < 0) break;
  }
}

/**
 * The elements of the base of a `PowerSet`, in the canonical order of a set
 * (`sortSetElements`). A subset lists the elements it takes in this order, so
 * each subset is stored as the canonical `Set` handler would store it, and
 * two power sets of `isSame` bases walk the same subsets in the same order.
 * The `countOf` facet reads the same order.
 */
function powerSetBase(base: Expression): Expression[] {
  return [...sortSetElements([...base.each()] as Expression[])];
}

function* powerSetIterator(
  expr: Expression
): Generator<Expression, undefined, any> {
  if (!isFunction(expr)) return;
  const elements = powerSetBase(expr.ops[0]);
  const n = elements.length;
  const ce = expr.engine;

  // The 2ⁿ subsets are listed in the order of a binary counter whose bit `i`
  // tells whether element `i` is in the subset. The counter is an array of
  // bits, not a number: the bit operators of JavaScript use 32 bits, so
  // `1 << n` wrapped for a set of 32 or more elements (`1 << 33` is `2`), and
  // the walk ended after the first subsets.
  const bits: boolean[] = new Array(n).fill(false);
  while (true) {
    const subset: Expression[] = [];
    for (let i = 0; i < n; i++) if (bits[i]) subset.push(elements[i]);
    yield subset.length === 0 ? ce.symbol('EmptySet') : ce._fn('Set', subset);
    // Add one to the counter. A carry past the last bit ends the walk.
    let i = 0;
    while (i < n && bits[i]) {
      bits[i] = false;
      i += 1;
    }
    if (i === n) return;
    bits[i] = true;
  }
}

// NOTE on precision: the products below are accumulated in `bigint`, so they
// are exact. A count that is not a safe integer is returned as a `bigint`
// (`normalizeCount()` converts a safe one to a `number`), however large it
// is: the count of a finite collection is never `Infinity`.
//
// Two limits apply, and past either one the count is `undefined` (not
// known): the expression stays unevaluated. A product of more than
// `MAX_COUNT_PRODUCT_STEPS` factors is not computed, and a count larger than
// `MAX_COUNT_BITS` bits is not computed.
// The cost of each step grows with the size of the running product, so the
// total cost grows faster than the number of steps: 10,000 steps (10000!,
// about 36,000 digits) take about 20 ms, and 100,000 steps (about 456,000
// digits) take about 3.5 s. A `count` read must stay cheap, because many
// facets read it (emptiness, indexing bounds, broadcast length checks).
// The `isFinite` handlers report finiteness from the BASE collection, not
// from `count`, so a finite collection with an unknown count is still finite.
const MAX_COUNT_PRODUCT_STEPS = 10_000;

// The largest size, in bits, of a count that `Permutations`, `Combinations`
// and `PowerSet` compute. The step limit above does not limit the size: the
// factors can be very large numbers themselves, and
// `Count(Permutations(Permutations(Range(1, 10000)), 10000))` multiplies
// 10,000 factors of about 118,000 bits each, a result of about 356 million
// digits. Each count function therefore estimates the size of the result
// from its factors (the sum of their base-2 logarithms) before it multiplies.
// At the limit, a product of 10,000 factors takes about 20 ms and the
// conversion of the result to a decimal string (about 60,000 digits) takes
// about 3 ms; at 1,000,000 bits these were about 140 ms and 28 ms. The limit
// admits `10000!` (about 118,000 bits) and `2^n` for `n` below 200,000.
const MAX_COUNT_BITS = 200_000;

/**
 * The base-2 logarithm of a positive `bigint`, accurate to about 15
 * significant digits.
 */
function log2Bigint(n: bigint): number {
  const bits = n.toString(16).length * 4;
  // Keep the 53 most significant bits (or fewer) so that `Number()` is
  // exact enough, and add back the bits that the shift removed.
  const shift = Math.max(0, bits - 53);
  return Math.log2(Number(n >> BigInt(shift))) + shift;
}

/**
 * The base-2 logarithm of the falling factorial `n·(n − 1)···(n − k + 1)`,
 * that is, the size in bits of that product. `k` is at most `n` and at most
 * `MAX_COUNT_PRODUCT_STEPS`, so the loop is short.
 */
function log2FallingFactorial(n: number | bigint, k: number): number {
  if (typeof n === 'bigint') {
    // `n` is larger than 2^53 and `k` is at most 10,000, so every factor has
    // the same logarithm as `n` to about 12 significant digits.
    return k * log2Bigint(n);
  }
  let bits = 0;
  for (let j = 0; j < k; j++) bits += Math.log2(n - j);
  return bits;
}

/**
 * The collection a `Permutations` arranges: its first operand, with a text
 * source resolved (see `resolveTextSource`), or `Range(1, n)` when that operand
 * is a non-negative integer literal `n` (`Permutations(3)` is
 * `Permutations(Range(1, 3))`). A `Combinations` keeps its operand.
 */
function permutationBase(expr: Expression): Expression {
  if (!isFunction(expr)) return expr;
  let base = expr.op1;
  // An integer-typed symbol (`m: integer`, assigned 3) reads its value.
  if (
    expr.operator === 'Permutations' &&
    isSymbol(base) &&
    base.isInteger === true
  )
    base = base.evaluate();
  if (
    expr.operator === 'Permutations' &&
    isNumber(base) &&
    base.isInteger === true
  ) {
    const n = toIntegerOperand(base);
    if (n !== null && n >= 0 && Number.isSafeInteger(n)) {
      const ce = expr.engine;
      // `Range(1, 0)` counts down, so zero is the empty list.
      return n === 0
        ? ce._fn('List', [])
        : ce._fn('Range', [ce.One, ce.number(n)]);
    }
  }
  return resolveTextSource(base);
}

/**
 * The number of length-`k` permutations of an `n`-element collection,
 * `P(n, k) = n·(n-1)···(n-k+1)`, WITHOUT enumerating them. `k` defaults to the
 * collection size. Returns `1` for `k = 0` (the empty arrangement); `undefined`
 * when the size is unknown, `k` is out of range, the base is infinite with
 * `k > 0` (which the iterator cannot enumerate), the product has more than
 * `MAX_COUNT_PRODUCT_STEPS` factors, or the result has more than
 * `MAX_COUNT_BITS` bits.
 */
function permutationsCount(expr: Expression): number | bigint | undefined {
  if (!isFunction(expr)) return undefined;
  const n = permutationBase(expr).count;
  if (n === undefined) return undefined;
  const kExpr = expr.ops[1];
  const k = kExpr ? toIntegerOperand(kExpr) : n;
  // Validate `k` BEFORE the infinite short-circuit: an out-of-range `k` is an
  // invalid expression, not an infinite collection.
  if (k === null || k < 0 || (isFiniteCount(n) && k > n)) return undefined;
  if (k === 0) return 1; // P(n, 0) = 1
  // A valid `k > 0` over an infinite base has infinitely many arrangements, but
  // the iterator can't enumerate them (it can't materialize the source): report
  // `undefined` (unsupported) rather than a count no consumer can back up.
  if (!isFiniteCount(n)) return undefined;
  // Too many factors to multiply in a `count` read (see
  // `MAX_COUNT_PRODUCT_STEPS`): the count is not known.
  if (k > MAX_COUNT_PRODUCT_STEPS) return undefined;
  // A result too large to build in a `count` read (see `MAX_COUNT_BITS`).
  if (log2FallingFactorial(n, Number(k)) > MAX_COUNT_BITS) return undefined;
  let p = 1n;
  const bn = BigInt(n);
  for (let j = 0n; j < BigInt(k); j++) p *= bn - j;
  return normalizeCount(p);
}

/**
 * The number of `k`-element combinations of an `n`-element collection,
 * `C(n, k) = P(n, k) / k!`, WITHOUT enumerating them. Returns `1` for `k = 0`;
 * `undefined` when the size is unknown, `k` is out of range, the base is
 * infinite with `k > 0`, the product has more than
 * `MAX_COUNT_PRODUCT_STEPS` factors, or the result has more than
 * `MAX_COUNT_BITS` bits.
 */
function combinationsCount(expr: Expression): number | bigint | undefined {
  if (!isFunction(expr)) return undefined;
  const n = expr.op1.count;
  if (n === undefined) return undefined;
  const k = toIntegerOperand(expr.ops[1]);
  if (k === null || k < 0 || (isFiniteCount(n) && k > n)) return undefined;
  if (k === 0) return 1; // C(n, 0) = 1
  if (!isFiniteCount(n)) return undefined; // see `permutationsCount`
  // Symmetry C(n,k) = C(n,n-k) keeps the running product smallest. Each step
  // `c·(n-j)/(j+1)` is an exact integer division because the product of `j+1`
  // consecutive integers is divisible by `(j+1)!`.
  const bn = BigInt(n);
  const bk = BigInt(k);
  const kk = bk < bn - bk ? bk : bn - bk;
  // Too many factors to multiply in a `count` read (see
  // `MAX_COUNT_PRODUCT_STEPS`): the count is not known.
  if (kk > BigInt(MAX_COUNT_PRODUCT_STEPS)) return undefined;
  // A result too large to build in a `count` read (see `MAX_COUNT_BITS`).
  // The size of C(n, k) is the size of P(n, kk) less the size of kk!.
  // The running product stays below the result times `n`.
  const steps = Number(kk);
  if (
    log2FallingFactorial(n, steps) - log2FallingFactorial(steps, steps) >
    MAX_COUNT_BITS
  )
    return undefined;
  let c = 1n;
  for (let j = 0n; j < kk; j++) c = (c * (bn - j)) / (j + 1n);
  return normalizeCount(c);
}

/** Stream the length-`k` permutations of a (finite) collection, in the same
 * lexicographic-by-removal order as the former eager evaluator. Each
 * arrangement is emitted through `innerRun`, so it is a `List` for a general
 * collection but a STRING over a string source (`Permutations("ab")` is
 * `["ab","ba"]`, ruling D9(b), 2026-08-16). Rejoining an arrangement's grapheme
 * clusters re-runs segmentation and two adjacent clusters can merge, but only
 * when the source itself contained a lone combining mark — the only way a
 * cluster can begin with a character that attaches to what precedes it
 * (`docs/STRING_ROADMAP.md`, design constraint 3). */
function* permutationsIterator(
  expr: Expression
): Generator<Expression, undefined, any> {
  if (!isFunction(expr)) return;
  // `Permutations` is lazy-only, so this iterator sees the RAW operand: a
  // symbol holding a string, or a string-valued application, is not a string
  // literal and `innerRun` would emit LISTS of characters. Resolve once, here
  // (see `resolveTextSource` in `library/collections.ts`).
  const xs = permutationBase(expr);
  const ce = expr.engine;
  const kExpr = expr.ops[1];
  // P(n, 0) = 1: the single empty arrangement — yield it without touching the
  // source (so it also works for an infinite source, which can't be
  // enumerated). A negative/invalid explicit `k` yields nothing.
  if (kExpr) {
    const k0 = toIntegerOperand(kExpr);
    if (k0 === null || k0 < 0) return;
    if (k0 === 0) {
      yield innerRun(ce, xs, []);
      return;
    }
  }
  if (!isWalkableFiniteCollection(xs)) return;
  const all = [...xs.each()] as Expression[];
  const k = kExpr ? toIntegerOperand(kExpr) : all.length;
  if (k === null || k < 0 || k > all.length) return;

  // The arrangements are listed in the order of the indices of their
  // elements in the source: `[1, 2, 3]`, `[1, 3, 2]`, `[2, 1, 3]`, …. The
  // walk is a loop over `idx`, the indices of the arrangement, and not a
  // recursion: a recursion of depth `k` exceeded the call stack for a long
  // arrangement (`First(Permutations(Range(1, 5000)))`).
  if (k === 0) {
    yield innerRun(ce, xs, []);
    return;
  }
  const n = all.length;
  const used: boolean[] = new Array(n).fill(false);
  // `idx[p]` is the index of the element at position `p`, or -1 when no
  // element is chosen there yet.
  const idx: number[] = new Array(k).fill(-1);
  let p = 0;
  while (p >= 0) {
    // Choose the next unused index after the current one at position `p`.
    if (idx[p] >= 0) used[idx[p]] = false;
    let j = idx[p] + 1;
    while (j < n && used[j]) j += 1;
    if (j >= n) {
      // No index is left at this position: go back one position.
      idx[p] = -1;
      p -= 1;
      continue;
    }
    idx[p] = j;
    used[j] = true;
    if (p === k - 1)
      yield innerRun(
        ce,
        xs,
        idx.map((i) => all[i])
      );
    else p += 1;
  }
}

/** Stream the `k`-element combinations of a (finite) collection, in
 * ascending-index order (same as the former eager evaluator). Each combination
 * is emitted through `innerRun`, so it is a `List` for a general collection but
 * a STRING over a string source (`Combinations("abc", 2)` is
 * `["ab","ac","bc"]`, ruling D9(b), 2026-08-16). Rejoining a combination's
 * grapheme clusters re-runs segmentation and two adjacent clusters can merge,
 * but only when the source itself contained a lone combining mark — the only
 * way a cluster can begin with a character that attaches to what precedes it
 * (`docs/STRING_ROADMAP.md`, design constraint 3). */
function* combinationsIterator(
  expr: Expression
): Generator<Expression, undefined, any> {
  if (!isFunction(expr)) return;
  // `Combinations` is lazy-only, so this iterator sees the RAW operand; resolve
  // it once so a `string`-holding symbol or a string-valued application emits
  // inner STRINGS (see `resolveTextSource` in `library/collections.ts`).
  const xs = resolveTextSource(expr.op1);
  const ce = expr.engine;
  const kExpr = expr.ops[1];
  // C(n, 0) = 1: the single empty combination — yield it without touching the
  // source (works for an infinite source too). Negative/invalid `k` → nothing.
  const k0 = kExpr ? toIntegerOperand(kExpr) : null;
  if (k0 === null || k0 < 0) return;
  if (k0 === 0) {
    yield innerRun(ce, xs, []);
    return;
  }
  if (!isWalkableFiniteCollection(xs)) return;
  const all = [...xs.each()] as Expression[];
  const k = k0;
  if (k > all.length) return;

  // The combinations are listed in the order of the indices of their
  // elements in the source: `[1, 2]`, `[1, 3]`, `[2, 3]`. The walk is a loop
  // over `idx`, the increasing indices of the combination, and not a
  // recursion: a recursion of depth `k` exceeded the call stack for a long
  // combination (`First(Combinations(Range(1, 5000), 5000))`).
  const n = all.length;
  const idx = Array.from({ length: k }, (_, i) => i);
  while (true) {
    yield innerRun(
      ce,
      xs,
      idx.map((i) => all[i])
    );
    // The last position whose index can still increase: the index at
    // position `i` is at most `n - k + i`.
    let i = k - 1;
    while (i >= 0 && idx[i] === n - k + i) i -= 1;
    if (i < 0) return;
    idx[i] += 1;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
}

// ---------------------------------------------------------------------------
// IntegerPartitions

/**
 * The reading of the operands of `IntegerPartitions(n, kspec, parts, m)`.
 *
 * `kmin`, `kmax` and `step` give the admitted numbers of parts: `kmin`,
 * `kmin + step`, … up to `kmax` (`Infinity` is unbounded). `parts` lists the
 * allowed sizes in descending order, or is `null` for every positive integer.
 * `limit` is the number of partitions to keep (`undefined` keeps them all).
 */
interface PartitionSpec {
  n: number;
  kmin: number;
  kmax: number;
  step: number;
  parts: number[] | null;
  limit: number | undefined;
}

// The largest number of table cells (a bigint addition each) that a count, or
// the table of an indexed read, may fill. About 0.25 s at the limit.
const MAX_PARTITION_WORK = 5_000_000;

// The furthest position that `at` reaches by a walk, when no table is built.
const MAX_PARTITION_WALK = 100_000;

// Up to this position `at` walks even when a table could be built.
const EARLY_PARTITION_POSITION = 64n;

function isPositiveInfinityOperand(x: Expression): boolean {
  return x.isInfinity === true && x.isPositive === true;
}

/**
 * The value of an operand that is an integer, or `null`. `toIntegerOperand`
 * alone rounds a non-integer (`2.5` would read as 3 parts).
 */
function integerValueOperand(x: Expression): number | null {
  const k = toIntegerOperand(x);
  if (k === null) return null;
  return (isNumber(x) ? x : x.evaluate()).isInteger === true ? k : null;
}

/** A non-negative integer, or `Infinity` for an unbounded operand. */
function partitionBound(x: Expression): number | null {
  if (isPositiveInfinityOperand(x)) return Infinity;
  const k = integerValueOperand(x);
  return k === null || k < 0 ? null : k;
}

/**
 * Read the operands of an `IntegerPartitions`. `undefined` when an operand is
 * not one of the supported forms (`n` or a bound that is not an integer, a
 * part that is not a positive integer): the collection is then not known, and
 * its count stays unknown.
 */
function partitionSpec(expr: Expression): PartitionSpec | undefined {
  if (!isFunction(expr)) return undefined;
  const [nExpr, kExpr, partsExpr, limitExpr] = expr.ops;
  const n = toIntegerOperand(nExpr);
  if (n === null || !Number.isSafeInteger(n)) return undefined;

  let kmin = 0;
  let kmax = Infinity;
  let step = 1;
  if (kExpr && !isSymbol(kExpr, 'All')) {
    if (isFunction(kExpr, 'List')) {
      // `{k}`, `{kmin, kmax}` and `{kmin, kmax, step}`
      const ks = kExpr.ops.map(partitionBound);
      if (ks.length < 1 || ks.length > 3 || ks.includes(null as any))
        return undefined;
      kmin = ks[0]!;
      kmax = ks.length === 1 ? kmin : ks[1]!;
      if (ks.length === 3) step = ks[2]!;
      if (kmin === Infinity || step === 0 || step === Infinity)
        return undefined;
    } else {
      const k = partitionBound(kExpr);
      if (k === null) return undefined;
      kmax = k; // at most k parts
    }
  }

  let parts: number[] | null = null;
  if (partsExpr) {
    if (!isFunction(partsExpr, 'List')) return undefined;
    const sizes = partsExpr.ops.map(integerValueOperand);
    if (sizes.some((s) => s === null || s < 1)) return undefined;
    parts = [...new Set(sizes as number[])].sort((a, b) => b - a);
  }

  let limit: number | undefined;
  if (limitExpr) {
    const m = toIntegerOperand(limitExpr);
    if (m === null || m < 0) return undefined;
    limit = m;
  }
  return { n, kmin, kmax, step, parts, limit };
}

/** Is `j` one of the admitted numbers of parts? */
function admitsPartCount(spec: PartitionSpec, j: number): boolean {
  return j >= spec.kmin && j <= spec.kmax && (j - spec.kmin) % spec.step === 0;
}

/**
 * Does some admitted number of parts lie in `[lo, hi]`? A cheap bound that
 * the walk uses to skip branches that cannot reach an admitted count.
 */
function admitsPartCountBetween(
  spec: PartitionSpec,
  lo: number,
  hi: number
): boolean {
  if (lo < spec.kmin) lo = spec.kmin;
  if (hi > spec.kmax) hi = spec.kmax;
  if (lo > hi) return false;
  const first = spec.kmin + Math.ceil((lo - spec.kmin) / spec.step) * spec.step;
  return first <= hi;
}

/** The largest allowed part size that is at most `x`, or 0. */
function largestPartAtMost(spec: PartitionSpec, x: number): number {
  if (x < 1) return 0;
  if (spec.parts === null) return x;
  // `parts` is in descending order
  let lo = 0;
  let hi = spec.parts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (spec.parts[mid] <= x) hi = mid;
    else lo = mid + 1;
  }
  return lo < spec.parts.length ? spec.parts[lo] : 0;
}

function smallestPart(spec: PartitionSpec): number {
  if (spec.parts === null) return 1;
  return spec.parts.length === 0 ? 0 : spec.parts[spec.parts.length - 1];
}

/**
 * The number of partitions of `n` into parts of the listed sizes, by the
 * knapsack recurrence over the sizes (`sizes` is `1..b` for parts of at most
 * `b`, which is the number of partitions into at most `b` parts, by
 * conjugation). `undefined` when the work is over `MAX_PARTITION_WORK`.
 */
function partitionsFromSizes(
  n: number,
  sizes: Iterable<number>,
  count: number,
  deadline: Expression['engine']['_deadlineFrame']
): bigint | undefined {
  if (n * count > MAX_PARTITION_WORK) return undefined;
  const ways: bigint[] = new Array(n + 1).fill(0n);
  ways[0] = 1n;
  let steps = 0;
  for (const s of sizes)
    for (let m = s; m <= n; m++) {
      if ((++steps & 0xffff) === 0) checkDeadline(deadline);
      ways[m] += ways[m - s];
    }
  return ways[n];
}

/**
 * The number of partitions of the operands of `spec`, with no walk, or
 * `undefined` when it is not known: the spec is not supported, or the work is
 * over `MAX_PARTITION_WORK` (a count read must stay cheap). The limit `m` of
 * the fourth operand is not applied.
 *
 * - The unrestricted count is `NPartition(n)`.
 * - At most `b` parts (`kmin <= 1`, no `step`) is, by conjugation, parts of at
 *   most `b`, and a range of counts is a difference of two of those.
 * - Parts from a given list with any number of parts is one knapsack.
 * - Otherwise a knapsack with the number of parts as a second dimension.
 */
function partitionCountBig(
  expr: Expression,
  spec: PartitionSpec
): bigint | undefined {
  const { n, kmin, step, parts } = spec;
  if (n < 0) return 0n;
  if (n === 0) return admitsPartCount(spec, 0) ? 1n : 0n;
  const ce = expr.engine;
  const deadline = ce._deadlineFrame;
  const smallest = smallestPart(spec);
  if (smallest === 0) return 0n; // no allowed part
  const kmax = Math.min(spec.kmax, Math.floor(n / smallest));
  if (kmin > kmax) return 0n;
  const anyNumber =
    step === 1 && kmin <= 1 && kmax === Math.floor(n / smallest);

  if (parts === null && anyNumber) {
    const p = ce._fn('NPartition', [ce.number(n)]).evaluate();
    return isNumber(p) ? (toBigint(p) ?? undefined) : undefined;
  }
  if (parts === null && step === 1) {
    const atMost = (b: number) =>
      b < 1
        ? 0n
        : partitionsFromSizes(
            n,
            Array.from({ length: Math.min(b, n) }, (_, i) => i + 1),
            Math.min(b, n),
            deadline
          );
    const upper = atMost(kmax);
    const lower = atMost(kmin - 1);
    if (upper === undefined || lower === undefined) return undefined;
    return upper - lower;
  }
  if (anyNumber) return partitionsFromSizes(n, parts!, parts!.length, deadline);

  // The number of parts as a second dimension: `ways[j][m]` is the number of
  // partitions of `m` into exactly `j` of the sizes met so far.
  const sizes = parts ?? Array.from({ length: n }, (_, i) => n - i);
  if (sizes.length * kmax * n > MAX_PARTITION_WORK) return undefined;
  const ways: bigint[][] = Array.from({ length: kmax + 1 }, () =>
    new Array(n + 1).fill(0n)
  );
  ways[0][0] = 1n;
  let steps = 0;
  for (const s of sizes)
    for (let j = 1; j <= kmax; j++)
      for (let m = s; m <= n; m++) {
        if ((++steps & 0xffff) === 0) checkDeadline(deadline);
        ways[j][m] += ways[j - 1][m - s];
      }
  let total = 0n;
  for (let j = kmin; j <= kmax; j += step) total += ways[j][n];
  return total;
}

/** The count of an `IntegerPartitions`, after the limit of the fourth operand. */
function integerPartitionsCount(expr: Expression): number | bigint | undefined {
  const spec = partitionSpec(expr);
  if (spec === undefined) return undefined;
  const total = partitionCountBig(expr, spec);
  if (total === undefined) return undefined;
  if (spec.limit !== undefined && total > BigInt(spec.limit)) return spec.limit;
  return normalizeCount(total);
}

/**
 * Stream the partitions in reverse lexicographic order, each with its parts in
 * non-increasing order: a depth-first walk that tries the largest part first.
 * It is a loop over `chosen`, not a recursion, so a partition of many parts
 * does not exceed the call stack (`First(IntegerPartitions(100000, 1))` is one
 * step, `IntegerPartitions(5000)` has partitions of 5000 parts).
 *
 * A branch is skipped when its remaining sum cannot be reached with an
 * admitted number of parts (`canFinish`). Over a list of sizes the bounds on
 * the number of parts do not decide whether the sum can be formed, so the
 * walk may enter a branch that has no partition, and then backs out of it.
 */
function* integerPartitionsIterator(
  expr: Expression
): Generator<Expression, undefined, any> {
  const spec = partitionSpec(expr);
  if (spec === undefined || spec.n < 0) return;
  const ce = expr.engine;
  const deadline = ce._deadlineFrame;
  const { n } = spec;
  let remainingLimit = spec.limit ?? Infinity;
  if (remainingLimit === 0) return;
  const emit = (parts: number[]) =>
    ce._fn(
      'List',
      parts.map((p) => ce.number(p))
    );
  if (n === 0) {
    if (admitsPartCount(spec, 0)) yield emit([]);
    return;
  }
  const smallest = smallestPart(spec);
  if (smallest === 0) return;

  // Can `r` be written with `more` further parts, each at most `cap`, after
  // `used` parts? At least `r / cap` parts are needed and at most
  // `r / smallest` fit.
  const canFinish = (r: number, cap: number, used: number): boolean => {
    if (r === 0) return admitsPartCount(spec, used);
    const largest = largestPartAtMost(spec, Math.min(cap, r));
    if (largest === 0) return false;
    return admitsPartCountBetween(
      spec,
      used + Math.ceil(r / largest),
      used + Math.floor(r / smallest)
    );
  };

  const chosen: number[] = [];
  const upper: number[] = [n]; // the largest part still to try at each depth
  let depth = 0;
  let r = n;
  let steps = 0;
  while (true) {
    if ((++steps & 0xfff) === 0) checkDeadline(deadline);
    let v = largestPartAtMost(spec, Math.min(upper[depth], r));
    while (v > 0 && !canFinish(r - v, v, depth + 1))
      v = largestPartAtMost(spec, v - 1);
    if (v === 0) {
      if (depth === 0) return;
      depth -= 1;
      r += chosen[depth];
      continue;
    }
    upper[depth] = v - 1;
    chosen[depth] = v;
    if (r === v) {
      yield emit(chosen.slice(0, depth + 1));
      if (--remainingLimit === 0) return;
      continue;
    }
    r -= v;
    depth += 1;
    upper[depth] = v;
  }
}

/**
 * The table of `IntegerPartitions` for the indexed reads: `cells[(i * C + c) *
 * (n + 1) + r]` is the number of ways to write `r` with sizes `sizes[i..]`
 * (the ones that are at most the last size taken) after `c` parts, so that the
 * final number of parts is admitted. `C` is 1 when every number of parts is
 * admitted, and `kmax + 1` otherwise.
 */
interface PartitionTable {
  spec: PartitionSpec;
  sizes: number[];
  tracked: boolean;
  width: number;
  cells: bigint[];
  total: bigint;
}

const partitionTables = new WeakMap<Expression, PartitionTable | null>();

function partitionTable(expr: Expression): PartitionTable | undefined {
  const cached = partitionTables.get(expr);
  if (cached !== undefined) return cached ?? undefined;
  const table = buildPartitionTable(expr);
  partitionTables.set(expr, table ?? null);
  return table;
}

function buildPartitionTable(expr: Expression): PartitionTable | undefined {
  const spec = partitionSpec(expr);
  if (spec === undefined || spec.n < 1) return undefined;
  const { n, kmin, kmax, step } = spec;
  const sizes = spec.parts ?? Array.from({ length: n }, (_, i) => n - i);
  const smallest = smallestPart(spec);
  if (smallest === 0) return undefined;
  const tracked = !(
    step === 1 &&
    kmin <= 1 &&
    kmax >= Math.floor(n / smallest)
  );
  const cmax = tracked ? Math.min(kmax, Math.floor(n / smallest)) : 0;
  const C = cmax + 1;
  if ((sizes.length + 1) * C * (n + 1) > MAX_PARTITION_WORK) return undefined;
  const deadline = expr.engine._deadlineFrame;
  const cells: bigint[] = new Array((sizes.length + 1) * C * (n + 1)).fill(0n);
  const at = (i: number, c: number, r: number) => (i * C + c) * (n + 1) + r;
  let steps = 0;
  for (let i = sizes.length; i >= 0; i--)
    for (let c = cmax; c >= 0; c--) {
      cells[at(i, c, 0)] = !tracked || admitsPartCount(spec, c) ? 1n : 0n;
      if (i === sizes.length) continue;
      const s = sizes[i];
      for (let r = 1; r <= n; r++) {
        if ((++steps & 0xffff) === 0) checkDeadline(deadline);
        let v = cells[at(i + 1, c, r)];
        // Taking `s` adds a part, which the tracked table counts in `c`.
        if (s <= r) {
          if (!tracked) v += cells[at(i, 0, r - s)];
          else if (c < cmax) v += cells[at(i, c + 1, r - s)];
        }
        cells[at(i, c, r)] = v;
      }
    }
  return { spec, sizes, tracked, width: C, cells, total: cells[at(0, 0, n)] };
}

/**
 * The partition at the 1-based `index` (negative counts from the end) of the
 * walk of `integerPartitionsIterator`, with no walk, from the table: at each
 * part the number of partitions that start with each candidate size is read
 * and skipped until the position falls inside one. `undefined` when the table
 * is too large (the read then walks) or the position is outside.
 */
function integerPartitionsAt(
  expr: Expression,
  index: number | string | bigint
): Expression | undefined {
  if (typeof index === 'string') return undefined;
  if (typeof index === 'number' && !Number.isSafeInteger(index))
    return undefined;
  const spec = partitionSpec(expr);
  if (spec === undefined || spec.n < 0) return undefined;
  const ce = expr.engine;
  const emit = (parts: number[]) =>
    ce._fn(
      'List',
      parts.map((p) => ce.number(p))
    );
  let position = BigInt(index);
  if (position === 0n) return undefined;
  if (position < 0n) {
    const c = integerPartitionsCount(expr);
    if (c === undefined || !isFiniteCount(c)) return undefined;
    position += BigInt(c) + 1n;
  }
  if (position < 1n) return undefined;
  // An early position is a short walk, cheaper than building the table.
  const table =
    spec.n > 0 && position > EARLY_PARTITION_POSITION
      ? partitionTable(expr)
      : undefined;
  if (table === undefined) {
    // No table (an early position, n is 0, or the table is too large): walk,
    // up to a bound.
    if (position > MAX_PARTITION_WALK) return undefined;
    let i = 1n;
    for (const p of integerPartitionsIterator(expr)) {
      if (i === position) return p;
      i += 1n;
    }
    return undefined;
  }
  if (position > table.total) return undefined;
  if (spec.limit !== undefined && position > BigInt(spec.limit))
    return undefined;

  const { sizes, width: C, cells, tracked } = table;
  const n = spec.n;
  const cell = (i: number, c: number, r: number) =>
    c >= C ? 0n : cells[(i * C + c) * (n + 1) + r];
  let rank = position - 1n;
  const parts: number[] = [];
  let r = n;
  let i = 0;
  let c = 0;
  while (r > 0) {
    let found = false;
    for (let j = i; j < sizes.length; j++) {
      const s = sizes[j];
      if (s > r) continue;
      const ways = cell(j, tracked ? c + 1 : 0, r - s);
      if (rank < ways) {
        parts.push(s);
        r -= s;
        i = j;
        c += 1;
        found = true;
        break;
      }
      rank -= ways;
    }
    if (!found) return undefined;
  }
  return emit(parts);
}

/**
 * The 1-based position of `target` in the walk of `integerPartitionsIterator`,
 * read from the table of `at` with no walk: at each part, the partitions that
 * start with a larger allowed size come first, so their number is added up.
 *
 * `0` when `target` is not one of the partitions: it is not a `List` of exact
 * integers, its parts are not allowed or do not fall in non-increasing order,
 * they do not sum to `n`, their number is not admitted, or it is past the
 * limit of the fourth operand. `undefined` when there is no table (the work is
 * over `MAX_PARTITION_WORK`).
 */
function integerPartitionsIndexOf(
  expr: Expression,
  target: Expression
): number | bigint | undefined {
  const spec = partitionSpec(expr);
  if (spec === undefined) return undefined;
  if (!isFunction(target, 'List')) return 0;
  const chosen: number[] = [];
  for (const x of target.ops) {
    if (!isNumber(x) || x.isInteger !== true) return 0;
    const v = toIntegerOperand(x);
    if (v === null || v < 1) return 0;
    chosen.push(v);
  }
  if (spec.n < 0) return 0;
  if (spec.n === 0) {
    if (chosen.length !== 0 || !admitsPartCount(spec, 0)) return 0;
    return spec.limit === 0 ? 0 : 1;
  }
  const table = partitionTable(expr);
  if (table === undefined) {
    // No table. Without an allowed part there is no partition at all.
    return smallestPart(spec) === 0 ? 0 : undefined;
  }
  const { sizes, width: C, cells, tracked } = table;
  const n = spec.n;
  const cell = (i: number, c: number, r: number) =>
    c >= C ? 0n : cells[(i * C + c) * (n + 1) + r];
  let rank = 0n;
  let r = n;
  let i = 0;
  let c = 0;
  for (const s of chosen) {
    if (s > r) return 0;
    let j = i;
    while (j < sizes.length && sizes[j] > s) {
      // Partitions that take the larger size `sizes[j]` here come first.
      if (sizes[j] <= r) rank += cell(j, tracked ? c + 1 : 0, r - sizes[j]);
      j += 1;
    }
    // `s` must be an allowed size, not used after a smaller one.
    if (j >= sizes.length || sizes[j] !== s) return 0;
    // No way to finish from here: the number of parts is not admitted.
    if (cell(j, tracked ? c + 1 : 0, r - s) === 0n) return 0;
    r -= s;
    i = j;
    c += 1;
  }
  if (r !== 0) return 0;
  const position = rank + 1n;
  if (spec.limit !== undefined && position > BigInt(spec.limit)) return 0;
  return normalizeCount(position);
}

/**
 * The source of a `Permutations` or a `Combinations`, read once by the facets
 * that compute an element from its position (`at`, `atBigint`) or a position
 * from an element (`indexOf`, `contains`, `countOf`).
 *
 * `xs` is the source, with a text source resolved to its string (see
 * `resolveTextSource`), `all` holds its elements in the order of its walk, and
 * `k` is the length of an arrangement.
 */
interface ArrangementSource {
  ce: Expression['engine'];
  xs: Expression;
  all: Expression[];
  k: number;
}

/**
 * Read the source of a `Permutations` (`defaultLength` is `true`: the length
 * of an arrangement is the length of the source when it is not given) or of a
 * `Combinations` (the length must be given).
 *
 * The rules are those of `permutationsIterator` and `combinationsIterator`, so
 * that a facet and the walk agree: a length of 0 gives the one empty
 * arrangement with no read of the source. The answer is `undefined` when the
 * walk gives no element: the length is not a non-negative integer, it is
 * larger than the source, or the source cannot be walked.
 */
function arrangementSource(
  expr: Expression,
  defaultLength: boolean
): ArrangementSource | undefined {
  if (!isFunction(expr)) return undefined;
  const xs = permutationBase(expr);
  const ce = expr.engine;
  const kExpr = expr.ops[1];
  let k: number | null = null;
  if (kExpr) {
    k = toIntegerOperand(kExpr);
    if (k === null || k < 0) return undefined;
    if (k === 0) return { ce, xs, all: [], k: 0 };
  } else if (!defaultLength) return undefined;
  if (!isWalkableFiniteCollection(xs)) return undefined;
  const all = [...xs.each()] as Expression[];
  k ??= all.length;
  if (k > all.length) return undefined;
  return { ce, xs, all, k };
}

/**
 * The elements of `target` when it can be the same as an arrangement of
 * `src`, `null` when it is the same as no arrangement, and `undefined` when
 * this is not known without a walk.
 *
 * Over a source that is not a string, an arrangement is a `List` of `k`
 * elements of the source (`innerRun`), and two lists are the same when their
 * elements are the same, one by one. Any other target is the same as no
 * arrangement.
 *
 * Over a string source, an arrangement is the string that joins its
 * characters. The join runs the segmentation into grapheme clusters again,
 * and two adjacent characters can then merge into one (when the source holds
 * a lone combining mark), so the characters of a target string do not tell
 * which characters of the source make it. The answer is then `undefined`.
 */
function arrangementParts(
  src: ArrangementSource,
  target: Expression
): ReadonlyArray<Expression> | null | undefined {
  if (isString(src.xs)) return undefined;
  if (!isFunction(target, 'List') || target.nops !== src.k) return null;
  return target.ops;
}

/**
 * The element at the 1-based position `index` (negative counts from the end)
 * of a `Permutations` or a `Combinations`, computed from the position by
 * `unrank` (which takes the 0-based position), with no walk. A position that
 * is not a safe integer comes as a `bigint` (the `atBigint` facet).
 *
 * A negative position needs the count, from `countFn`.
 */
function arrangementAt(
  expr: Expression,
  index: number | string | bigint,
  defaultLength: boolean,
  unrank: (src: ArrangementSource, rank: bigint) => Expression | undefined,
  countFn: (e: Expression) => number | bigint | undefined
): Expression | undefined {
  if (typeof index === 'string') return undefined;
  // A `number` that is not a safe integer is not exact: it is not used as a
  // position.
  if (typeof index === 'number' && !Number.isSafeInteger(index))
    return undefined;
  let position = BigInt(index);
  if (position === 0n) return undefined;
  if (position < 0n) {
    const c = countFn(expr);
    if (c === undefined || !isFiniteCount(c)) return undefined;
    position = BigInt(c) + position + 1n;
    if (position < 1n) return undefined;
  }
  const src = arrangementSource(expr, defaultLength);
  if (src === undefined) return undefined;
  return unrank(src, position - 1n);
}

/**
 * The 1-based position of the first element of a `Permutations` or a
 * `Combinations` that is the same value as `target` (`isSameValue()`), `0`
 * when no element is, and `undefined` when this is not known without a walk.
 * `rankOf` gives the 0-based position, or `null` when no element is the same.
 */
function arrangementIndexOf(
  expr: Expression,
  target: Expression,
  defaultLength: boolean,
  rankOf: (
    src: ArrangementSource,
    parts: ReadonlyArray<Expression>
  ) => bigint | null
): number | bigint | undefined {
  const src = arrangementSource(expr, defaultLength);
  if (src === undefined) return undefined;
  const parts = arrangementParts(src, target);
  if (parts === undefined) return undefined;
  if (parts === null) return 0;
  const rank = rankOf(src, parts);
  if (rank === null) return 0;
  return normalizeCount(rank + 1n);
}

/**
 * The arrangement at the 0-based position `rank` of the walk of
 * `permutationsIterator`, or `undefined` when the position is outside.
 *
 * The walk lists the arrangements in the lexicographic order of the indices
 * of their elements in the source. At position `p` of an arrangement, `n − p`
 * indices are not used yet, and each choice there is followed by
 * `(n − p − 1)·(n − p − 2)···(n − k + 1)` arrangements. The position is
 * therefore a number in a mixed radix: its digit `p`, of radix `n − p`, is the
 * rank of the chosen index among the indices that are not used yet. The
 * digits are read from the last one, of radix `n − k + 1`.
 */
function unrankPermutation(
  src: ArrangementSource,
  rank: bigint
): Expression | undefined {
  const { ce, xs, all, k } = src;
  const n = all.length;
  if (rank < 0n) return undefined;
  let r = rank;
  const digits: number[] = new Array(k);
  for (let p = k - 1; p >= 0; p--) {
    const radix = BigInt(n - p);
    digits[p] = Number(r % radix);
    r /= radix;
  }
  // A remainder is a position past the last arrangement.
  if (r !== 0n) return undefined;
  const unused = Array.from({ length: n }, (_, i) => i);
  return innerRun(
    ce,
    xs,
    digits.map((d) => all[unused.splice(d, 1)[0]])
  );
}

/**
 * The 0-based position in the walk of `permutationsIterator` of the first
 * arrangement whose elements are the same as `parts`, one by one, or `null`
 * when no arrangement is. This is the inverse of `unrankPermutation`.
 *
 * Elements of the source that are the same (`Permutations([1, 1, 2])`) give
 * arrangements that are the same: the first one uses, at each position, the
 * first index that is not used yet and whose element is the same as the part.
 */
function permutationRank(
  src: ArrangementSource,
  parts: ReadonlyArray<Expression>
): bigint | null {
  const { all, k } = src;
  const n = all.length;
  const used: boolean[] = new Array(n).fill(false);
  let rank = 0n;
  for (let p = 0; p < k; p++) {
    // `digit` is the number of unused indices before the chosen one.
    let digit = 0;
    let j = 0;
    for (; j < n; j++) {
      if (used[j]) continue;
      if (isSameValue(all[j], parts[p])) break;
      digit += 1;
    }
    if (j === n) return null;
    used[j] = true;
    rank = rank * BigInt(n - p) + BigInt(digit);
  }
  return rank;
}

/**
 * The number of arrangements of `all` whose elements are the same as `parts`,
 * one by one. For each group of parts that are the same as each other (`c`
 * parts), with `m` elements of the source that are the same as them, the
 * parts can take `m·(m − 1)···(m − c + 1)` choices of indices.
 */
function permutationSameCount(
  all: ReadonlyArray<Expression>,
  parts: ReadonlyArray<Expression>
): bigint {
  const done: boolean[] = new Array(parts.length).fill(false);
  let total = 1n;
  for (let p = 0; p < parts.length; p++) {
    if (done[p]) continue;
    let c = 0;
    for (let q = p; q < parts.length; q++) {
      if (!done[q] && isSameValue(parts[q], parts[p])) {
        done[q] = true;
        c += 1;
      }
    }
    let m = 0;
    for (const x of all) if (isSameValue(x, parts[p])) m += 1;
    if (m < c) return 0n;
    for (let i = 0; i < c; i++) total *= BigInt(m - i);
  }
  return total;
}

/**
 * The number of subsets in the walk of `powerSetIterator` over the elements
 * `all` that are the same as the set whose elements are `parts`.
 *
 * Each subset is a `Set` of the elements at some positions of `all`, and
 * `isSame` compares two set literals without regard to the order of their
 * elements, as multisets (see `isUnorderedSet`). For each group of parts that
 * are the same as each other (`c` parts), with `m` elements of `all` that are
 * the same as them, a matching subset takes `c` of these `m` positions:
 * `C(m, c)` choices. A part with no such element gives `0`.
 */
function subsetSameCount(
  all: ReadonlyArray<Expression>,
  parts: ReadonlyArray<Expression>
): bigint {
  const done: boolean[] = new Array(parts.length).fill(false);
  let total = 1n;
  for (let p = 0; p < parts.length; p++) {
    if (done[p]) continue;
    let c = 0;
    for (let q = p; q < parts.length; q++) {
      if (!done[q] && isSameValue(parts[q], parts[p])) {
        done[q] = true;
        c += 1;
      }
    }
    let m = 0;
    for (const x of all) if (isSameValue(x, parts[p])) m += 1;
    if (m < c) return 0n;
    total *= smallBinomial(m, c);
  }
  return total;
}

/** The binomial coefficient `C(m, t)`, exact. */
function smallBinomial(m: number, t: number): bigint {
  if (t < 0 || t > m) return 0n;
  const s = Math.min(t, m - t);
  let c = 1n;
  for (let i = 0; i < s; i++) c = (c * BigInt(m - i)) / BigInt(i + 1);
  return c;
}

/**
 * The combination at the 0-based position `rank` of the walk of
 * `combinationsIterator`, or `undefined` when the position is outside.
 *
 * The walk lists the combinations in the lexicographic order of the
 * (increasing) indices of their elements. With `t` positions left after
 * position `p`, the index `j` at position `p` is followed by `C(n − 1 − j, t)`
 * combinations. The index at each position is the first one whose block holds
 * the position, and the position is reduced by the blocks that come before.
 *
 * The binomial coefficients are updated from one to the next, not computed
 * again: `C(m − 1, t) = C(m, t)·(m − t)/m` for the next index at the same
 * position, and `C(m − 1, t − 1) = C(m, t)·t/m` for the next position. Both
 * divisions are exact.
 */
function unrankCombination(
  src: ArrangementSource,
  rank: bigint
): Expression | undefined {
  const { ce, xs, all, k } = src;
  const n = all.length;
  if (rank < 0n) return undefined;
  let r = rank;
  const idx: number[] = [];
  let j = 0;
  let m = n - 1;
  let t = k - 1;
  let block = smallBinomial(m, t);
  for (let p = 0; p < k; p++) {
    // The largest index at position `p`: `k − 1 − p` larger indices follow.
    const last = n - k + p;
    while (r >= block) {
      if (j >= last) return undefined;
      r -= block;
      block = (block * BigInt(m - t)) / BigInt(m);
      m -= 1;
      j += 1;
    }
    idx.push(j);
    if (p === k - 1) break;
    block = (block * BigInt(t)) / BigInt(m);
    m -= 1;
    t -= 1;
    j += 1;
  }
  // A remainder is a position past the last combination (with `k = 0`, the
  // one empty combination is at position 0).
  if (r !== 0n) return undefined;
  return innerRun(
    ce,
    xs,
    idx.map((i) => all[i])
  );
}

/**
 * The 0-based position in the walk of `combinationsIterator` of the first
 * combination whose elements are the same as `parts`, one by one, or `null`
 * when no combination is. This is the inverse of `unrankCombination`.
 *
 * The first such combination takes, at each position, the first index after
 * the previous one whose element is the same as the part.
 */
function combinationRank(
  src: ArrangementSource,
  parts: ReadonlyArray<Expression>
): bigint | null {
  const { all, k } = src;
  const n = all.length;
  const idx: number[] = [];
  let next = 0;
  for (let p = 0; p < k; p++) {
    while (next < n && !isSameValue(all[next], parts[p])) next += 1;
    if (next === n) return null;
    idx.push(next);
    next += 1;
  }
  // Add the blocks of the indices before the chosen one at each position
  // (see `unrankCombination`).
  let rank = 0n;
  let j = 0;
  let m = n - 1;
  let t = k - 1;
  let block = smallBinomial(m, t);
  for (let p = 0; p < k; p++) {
    while (j < idx[p]) {
      rank += block;
      block = (block * BigInt(m - t)) / BigInt(m);
      m -= 1;
      j += 1;
    }
    if (p === k - 1) break;
    block = (block * BigInt(t)) / BigInt(m);
    m -= 1;
    t -= 1;
    j += 1;
  }
  return rank;
}

/**
 * The number of ways to find the elements of `parts`, in the same order, at
 * increasing positions of `source`: the number of combinations (or of subsets
 * of a power set) whose elements are the same as `parts`, one by one.
 * `ways[j]` is the number of ways to find the first `j` parts in the elements
 * read so far.
 */
function embeddingCount(
  source: ReadonlyArray<Expression>,
  parts: ReadonlyArray<Expression>
): bigint {
  const k = parts.length;
  const ways: bigint[] = new Array(k + 1).fill(0n);
  ways[0] = 1n;
  for (const x of source)
    for (let j = k; j >= 1; j--)
      if (ways[j - 1] !== 0n && isSameValue(x, parts[j - 1]))
        ways[j] += ways[j - 1];
  return ways[k];
}

/**
 * The number of elements of the collection `xs` that are the same as
 * `target` (`isSameValue()`): from its `countOf` facet when it has one, or else
 * from a walk of a finite collection. `undefined` when neither applies.
 */
function sameElementCount(
  xs: Expression,
  target: Expression
): number | bigint | undefined {
  const countOf = xs.baseDefinition?.collection?.countOf;
  if (countOf !== undefined) {
    const c = countOf(xs, target);
    if (c !== undefined) return c;
  }
  if (!isWalkableFiniteCollection(xs)) return undefined;
  let n = 0;
  for (const x of xs.each()) if (isSameValue(x, target)) n += 1;
  return n;
}
