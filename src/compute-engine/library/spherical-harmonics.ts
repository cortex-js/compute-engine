/**
 * The evaluation of the associated Legendre function `LegendreP(n, m, x)`
 * and the definition of `SphericalHarmonicY(l, m, θ, φ)`. The conventions
 * and the kernels are in `numerics/associated-legendre.ts`.
 *
 * - A number argument that is a float, or any number under `N()`, gives the
 *   value of the recurrence: in doubles, in big decimals above machine
 *   precision, in complex doubles for a complex argument (and for
 *   `LegendreP` of a real x outside [−1, 1] of an odd order, whose value is
 *   imaginary).
 * - Any other argument gives the explicit expression of an integer literal
 *   degree and order: for `LegendreP`, a polynomial in x times
 *   (1 − x²)^(|m|/2); for `SphericalHarmonicY`, a constant times a
 *   polynomial in cos θ times sin^|m| θ times e^(imφ). Exact numbers fold.
 * - A degree or an order that is not an integer literal, a degree past
 *   `MAX_EXACT_DEGREE` on the exact route, and an order with no value here
 *   (`associatedLegendreOrders()`, `sphericalHarmonicOrders()`) leave the
 *   call unevaluated.
 */

import { BoxedType } from '../../common/type/boxed-type.js';
import type {
  EvaluateHandlerOptions,
  Expression,
  IComputeEngine,
  OperatorDefinition,
} from '../global-types.js';
import { applyN, shouldNumericize } from '../boxed-expression/apply.js';
import { floatIfFloatOperand } from '../boxed-expression/float-result.js';
import { asSmallInteger } from '../boxed-expression/numerics.js';
import { isNumber } from '../boxed-expression/type-guards.js';
import { bignumPreferred } from '../boxed-expression/utils.js';
import { guardDigitsN } from './exact-operands-under-n.js';
import { numericTypeHandler, operandIsEven } from './type-handlers.js';
import { MAX_EXACT_DEGREE } from '../numerics/orthogonal-polynomials.js';
import { angularChainFactor } from '../symbolic/angular-unit.js';
import {
  associatedLegendre,
  associatedLegendreCoefficients,
  associatedLegendreComplex,
  associatedLegendreOrders,
  bigAssociatedLegendre,
  bigSphericalHarmonic,
  sphericalHarmonic,
  sphericalHarmonicComplex,
  sphericalHarmonicOrders,
} from '../numerics/associated-legendre.js';
import { Complex } from 'complex.js';

/** The integer value of an integer literal, or `null`. */
function integerLiteral(e: Expression): number | null {
  return isNumber(e) ? asSmallInteger(e) : null;
}

/** The polynomial Σⱼ (numerators[j]/denominator) tʲ. A float in `operands`
 *  makes the coefficients floats. */
function polynomialIn(
  ce: IComputeEngine,
  t: Expression,
  numerators: readonly bigint[],
  denominator: bigint,
  operands: ReadonlyArray<Expression>
): Expression {
  const terms: Expression[] = [];
  numerators.forEach((c, j) => {
    if (c === 0n) return;
    const coefficient = floatIfFloatOperand(
      operands,
      ce.number([c, denominator])
    )!;
    if (j === 0) terms.push(coefficient);
    else
      terms.push(
        ce.function('Multiply', [
          coefficient,
          j === 1 ? t : ce.function('Power', [t, ce.number(j)]),
        ])
      );
  });
  return terms.length === 1 ? terms[0] : ce.function('Add', terms);
}

/**
 * The type of `LegendreP(n, m, x)`: the value is imaginary for a real x
 * outside [−1, 1] and an odd order, so it is real only when the order is an
 * even literal (and the operands are real).
 */
export const associatedLegendreType: NonNullable<OperatorDefinition['type']> =
  (ops, context) =>
    BoxedType.forResult(
      operandIsEven(ops[1]) === true ? numericTypeHandler(ops) : 'number',
      context.engine._typeResolver
    );

/** The `evaluate` handler of `LegendreP(n, m, x)`. */
export function evaluateAssociatedLegendre(
  ops: ReadonlyArray<Expression>,
  { numericApproximation, engine: ce }: EvaluateHandlerOptions
): Expression | undefined {
  const [n, m, x] = ops;
  // Pₙ⁰ = Pₙ, also for a degree that does not evaluate.
  if (isNumber(m) && m.isExact && m.isSame(0)) {
    const p = ce.function('LegendreP', [n, x]);
    return numericApproximation ? p.N() : p.evaluate();
  }
  const degree = integerLiteral(n);
  const order = integerLiteral(m);
  if (degree === null || order === null) return undefined;
  const orders = associatedLegendreOrders(degree, order);
  if (orders === undefined) return undefined;
  if (orders === 'zero') return floatIfFloatOperand([n, m, x], ce.Zero);

  if (isNumber(x) && shouldNumericize(numericApproximation, n, m, x))
    return applyN(
      [n, m, x],
      (n, m, x) => associatedLegendre(n, m, x),
      (n, m, x) =>
        bigAssociatedLegendre(n.toNumber(), m.toNumber(), x, ce.precision),
      (n, m, z) => associatedLegendreComplex(n.re, m.re, z)
    );

  if (orders.degree > MAX_EXACT_DEGREE) return undefined;
  const { numerators, denominator } = associatedLegendreCoefficients(
    orders.degree,
    orders.order
  );
  const q = polynomialIn(ce, x, numerators, denominator, [n, m]);
  const k = Math.abs(orders.order);
  // (1 − x²)^(k/2)
  const factor = ce.function('Power', [
    ce.function('Subtract', [ce.One, ce.function('Power', [x, ce.number(2)])]),
    ce.number([k, 2]),
  ]);
  const result = ce.function('Multiply', [q, factor]);
  if (numericApproximation) return result.N();
  return isNumber(x) ? result.evaluate() : result;
}

/** The `evaluate` handler of `SphericalHarmonicY(l, m, θ, φ)`. */
function evaluateSphericalHarmonic(
  ops: ReadonlyArray<Expression>,
  { numericApproximation, engine: ce }: EvaluateHandlerOptions
): Expression | undefined {
  const [l, m, theta, phi] = ops;
  const degree = integerLiteral(l);
  const order = integerLiteral(m);
  if (degree === null || order === null) return undefined;
  const kind = sphericalHarmonicOrders(degree, order);
  if (kind === undefined) return undefined;
  if (kind === 'zero') return floatIfFloatOperand(ops, ce.Zero);

  if (
    isNumber(theta) &&
    isNumber(phi) &&
    shouldNumericize(numericApproximation, ...ops)
  ) {
    if (bignumPreferred(ce) && !theta.isComplex && !phi.isComplex) {
      const v = bigSphericalHarmonic(
        degree,
        order,
        theta.bignumRe ?? ce.bignum(theta.re),
        phi.bignumRe ?? ce.bignum(phi.re),
        ce.precision
      );
      if (v === undefined) return undefined;
      const [re, im] = v;
      if (!re.isFinite() || !im.isFinite()) return undefined;
      return ce.number(ce._inexactNumericValue(im.isZero() ? re : { re, im }));
    }
    return applyN(
      ops,
      (l, m, t, p) => {
        const [re, im] = sphericalHarmonic(l, m, t, p);
        return im === 0 ? re : new Complex(re, im);
      },
      undefined,
      (l, m, t, p) => sphericalHarmonicComplex(l.re, m.re, t, p)
    );
  }

  if (degree > MAX_EXACT_DEGREE) return undefined;
  // √((2l+1)/(4π) · (l−m)!/(l+m)!) Q(cos θ) sin^|m| θ e^(imφ), where
  // Pₗᵐ(x) = Q(x) (1 − x²)^(|m|/2)
  const { numerators, denominator } = associatedLegendreCoefficients(
    degree,
    order
  );
  let num = BigInt(2 * degree + 1);
  let den = 4n;
  if (order >= 0)
    for (let j = degree - order + 1; j <= degree + order; j++)
      den *= BigInt(j);
  else
    for (let j = degree + order + 1; j <= degree - order; j++)
      num *= BigInt(j);
  // θ and φ are in radians in every angular unit, as in the numeric kernels
  // (and as the operand of `Sinc`): `Cos` and `Sin` read their operand in
  // `ce.angularUnit`, so θ is converted to that unit. `Exp` has no unit.
  const angle =
    ce.angularUnit === 'rad'
      ? theta
      : ce.function('Divide', [theta, angularChainFactor(ce)]);
  const factors: Expression[] = [
    ce.function('Sqrt', [
      ce.function('Divide', [
        floatIfFloatOperand([l, m], ce.number([num, den]))!,
        ce.Pi,
      ]),
    ]),
    polynomialIn(
      ce,
      ce.function('Cos', [angle]),
      numerators,
      denominator,
      [l, m]
    ),
  ];
  const k = Math.abs(order);
  if (k > 0)
    factors.push(
      ce.function('Power', [ce.function('Sin', [angle]), ce.number(k)])
    );
  if (order !== 0)
    factors.push(
      ce.function('Exp', [
        ce.function('Multiply', [ce.number(order), ce.I, phi]),
      ])
    );
  const result = ce.function('Multiply', factors);
  if (numericApproximation) return result.N();
  // An angle that is a number or an exact expression (`π/3`) folds its own
  // factors also when the other angle is a symbol; `evaluate()` keeps an
  // exact value exact and a symbol symbolic.
  return result.evaluate();
}

/**
 * The definition of `SphericalHarmonicY(l, m, θ, φ)`: the spherical
 * harmonic Yₗᵐ(θ, φ), θ the polar angle and φ the azimuth, as
 * Mathematica's `SphericalHarmonicY`.
 */
export const SPHERICAL_HARMONIC_Y: OperatorDefinition = {
  description:
    'Spherical harmonic Yₗᵐ(θ, φ) = √((2l+1)/(4π) · (l−m)!/(l+m)!) Pₗᵐ(cos θ) e^(imφ), ' +
    'with θ the polar angle, φ the azimuth and the Condon–Shortley phase of LegendreP(l, m, x). ' +
    'θ and φ are in radians in every angular unit. ' +
    'Yₗᵐ = 0 for |m| > l. A negative or non-integer degree, or a non-integer order, stays unevaluated.',
  complexity: 8000,
  signature:
    '(l: broadcastable<real>, m: broadcastable<real>, theta: broadcastable<complex>, phi: broadcastable<complex>) -> number',
  parameters: {
    l: {
      description: 'The degree l, an integer at least 0.',
      sample: '2',
    },
    m: {
      description: 'The order m, an integer; |m| > l gives 0.',
      sample: '1',
    },
    theta: { description: 'The polar angle θ.', sample: '1/2' },
    phi: { description: 'The azimuth φ.', sample: '0' },
  },
  examples: [
    'SphericalHarmonicY(1, 0, theta, phi)',
    'SphericalHarmonicY(2, 1, theta, phi)',
    'SphericalHarmonicY(1, 0, 0.5, 0)',
  ],
  // The result type is the declared `number`, also for the order 0, whose
  // value is real for a real θ: the compiled call is on the complex lane for
  // every order (`SphericalHarmonicY` in `compilation/ir/operators.ts`).
  nanBehavior: ['reject', 'reject', 'propagate', 'propagate'],
  evaluate: guardDigitsN(evaluateSphericalHarmonic),
};
