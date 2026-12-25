/**
 * The head `Enclosure`, the constructor of the values of the VALUE KIND
 * `enclosure` (`docs/plans/2026-10-26-value-kinds.md`, section 4.9.2). The
 * arithmetic of the kind (`ENCLOSURE_ARITHMETIC`) is in
 * `enclosure-arithmetic.ts`.
 *
 * `Enclosure(lo, hi)` is a closed, connected enclosure of one real number:
 * the real is somewhere in `[lo, hi]`. It is not the SET `Interval(lo, hi)`,
 * whose `Abs` is its cardinality: the enclosure stands for one number, and
 * `Abs(Enclosure(-1, 2))` is `Enclosure(0, 2)`.
 *
 * The canonical form:
 * - orders the endpoints when the order is decided: `Enclosure(2, 1)` is
 *   `Enclosure(1, 2)`; a pair whose order is not decided
 *   (`Enclosure(Sin(10^600), 0)`) stays as written;
 * - reads one operand as a point: `Enclosure(3)` is `Enclosure(3, 3)`;
 * - converts a set `Interval(a, b)` (open bounds taken as closed) when its
 *   bounds are decided: `Enclosure(Interval(0, 1))` is `Enclosure(0, 1)`,
 *   and an empty set (`Interval(2, 1)`, `Interval(Open(1), Open(1))`) is
 *   the indeterminate value;
 * - refuses with `incompatible-type` an endpoint that is not an extended
 *   real (`i`, `~oo`, a string), an endpoint that is a value of a kind (a
 *   measurement, a quantity, an enclosure: the admission of the kinds is not
 *   subtyping, and would admit them), and a set beside a second operand.
 *
 * The evaluation evaluates the endpoints, checks them again (a symbol whose
 * value is a measurement is refused then), orders them again, and gives the
 * indeterminate value for a `NaN` endpoint, for the same infinity twice
 * (`Enclosure(+oo, +oo)` holds no real) and for an empty set. Under `.N()`
 * the endpoints are converted to doubles OUTWARD:
 * `Enclosure(0, Pi).N()` is `Enclosure(0, 3.1415926535897936)`.
 */

import type {
  Expression,
  IComputeEngine as ComputeEngine,
  OperatorDefinition,
  SymbolDefinitions,
} from '../global-types.js';
import { isFunction, isNumber } from '../boxed-expression/type-guards.js';
import {
  mapToValues,
  recordPendingValues,
} from '../boxed-expression/pending-values.js';
import { isKindValue } from '../boxed-expression/kind-compare.js';
import { provablyDisjoint } from '../../common/type/subtype.js';
import type { Type } from '../../common/type/types.js';
import { HELD_ROLE, everyOperand } from './operand-roles.js';
import {
  ACCESSOR_OPERAND_TYPE as OPERAND_TYPE,
  ENCLOSURE_ARITHMETIC,
  enclosureCombine,
  enclosureEndpoint,
  enclosureEndpointClass,
  enclosureEndpointOrder,
  enclosureEq,
  enclosureMidpoint,
  enclosureWidth,
  numericEnclosure,
} from './enclosure-arithmetic.js';

/** True when an operand of the type `t` may give the indeterminate value
 * (`NaN`, or an infinite number, which is not a point enclosure). */
function mayBeIndeterminate(
  ce: Pick<ComputeEngine, 'type'>,
  t: Readonly<Type>
): boolean {
  return !provablyDisjoint(t, ce.type('nan | signed_infinity').type);
}

/**
 * The handlers of an accessor, of the hull and of the intersection. The
 * operands are held, and evaluated once each, EXACTLY (also under `.N()`,
 * as the operands of `Enclosure` are): a scalar operand keeps its exact
 * value until the outward conversion, so `EnclosureUpper(Pi).N()` is the
 * double above π, as `EnclosureUpper(Enclosure(Pi)).N()` is. The
 * asynchronous route awaits each operand, with the caller's options. When
 * `compute` does not decide (an operand is a symbol with no value), the
 * result is the call over the evaluated operands, so that a later
 * evaluation of the result does not evaluate an operand again.
 */
function heldOperandHandlers(
  operator: string,
  compute: (
    ce: ComputeEngine,
    xs: ReadonlyArray<Expression>,
    numericApproximation: boolean
  ) => Expression | undefined
): Pick<OperatorDefinition, 'operands' | 'evaluate' | 'evaluateAsync'> {
  const finish = (
    ce: ComputeEngine,
    xs: ReadonlyArray<Expression>,
    numericApproximation: boolean | undefined
  ): Expression =>
    compute(ce, xs, numericApproximation === true) ?? ce._fn(operator, [...xs]);
  return {
    operands: everyOperand(HELD_ROLE),
    evaluate: (ops, options) => {
      const { engine: ce, numericApproximation, ...rest } = options;
      return finish(
        ce,
        mapToValues(ce, ops, (x) => x.evaluate(rest)),
        numericApproximation
      );
    },
    evaluateAsync: async (ops, options) => {
      const { engine: ce, numericApproximation, ...rest } = options;
      const xs: Expression[] = [];
      const endRecord = recordPendingValues(ce, xs, {
        stack: options._contextStack,
      });
      try {
        for (const x of ops) xs.push(await x.evaluateAsync(rest));
      } finally {
        endRecord?.();
      }
      return finish(ce, xs, numericApproximation);
    },
  };
}

/** The parameter of an accessor. */
const ACCESSOR_PARAMETER = {
  description:
    'The enclosure; a real number is the point enclosure `[x, x]`. A symbol with no value leaves the call unevaluated.',
  sample: 'enclosure(1/3, 2)',
};

/** The types an endpoint may have: an extended real, or `NaN`. */
const ENDPOINT_TYPE = 'real | signed_infinity | nan';

/**
 * The `incompatible-type` error for the endpoint `x` when it is refused: a
 * value of a kind, a set, or a value whose type is provably not an
 * extended real (`i`, `~oo`, a string, a list). `undefined` when `x` is
 * accepted (a real, an infinity, `NaN`, or a value not known yet: a symbol
 * typed `number` is checked again at evaluation).
 */
function refusedEndpoint(
  ce: ComputeEngine,
  x: Expression
): Expression | undefined {
  if (isFunction(x, 'Error')) return undefined;
  const type = ce.type(ENDPOINT_TYPE);
  if (isKindValue(x) || isFunction(x, 'Interval'))
    return ce.typeError(ce.type(ENDPOINT_TYPE).type, x.type, x);
  if (isNumber(x)) {
    // A complex number, and the complex infinity, are not on the real line.
    if (x.isComplex && x.isNaN !== true)
      return ce.typeError(ce.type(ENDPOINT_TYPE).type, x.type, x);
    return undefined;
  }
  if (provablyDisjoint(x.type.type, type.type))
    return ce.typeError(ce.type(ENDPOINT_TYPE).type, x.type, x);
  return undefined;
}

/** The bound `x` of a set `Interval` and whether it is open. */
function setBound(x: Expression): [Expression, boolean] {
  if (isFunction(x, 'Open')) return [x.op1, true];
  if (isFunction(x, 'Closed')) return [x.op1, false];
  return [x, false];
}

/** True when `a` and `b` are the same infinity. */
function sameInfinity(a: Expression, b: Expression): boolean {
  return (
    isNumber(a) &&
    isNumber(b) &&
    a.isFinite === false &&
    b.isFinite === false &&
    !a.isComplex &&
    !b.isComplex &&
    a.isNaN !== true &&
    b.isNaN !== true &&
    Math.sign(a.re) === Math.sign(b.re)
  );
}

/**
 * The enclosure of the endpoints `a` and `b`: ordered when their order is
 * decided, the indeterminate value for a `NaN` endpoint or the same infinity
 * twice, converted outward to doubles under `.N()`.
 */
function enclosureOf(
  ce: ComputeEngine,
  a: Expression,
  b: Expression,
  numericApproximation: boolean
): Expression {
  if (a.isNaN === true || b.isNaN === true || sameInfinity(a, b)) return ce.NaN;
  const o = enclosureEndpointOrder(a, b);
  const [lo, hi] = o !== undefined && o > 0 ? [b, a] : [a, b];
  if (numericApproximation) {
    const numeric = numericEnclosure(ce, lo, hi);
    if (numeric !== undefined) return numeric;
  }
  return ce._fn('Enclosure', [lo, hi]);
}

/**
 * The enclosure of the set `Interval(lo, hi)`, when both bounds are of class
 * 1 or 2 and their order is decided; open bounds are taken as closed. An
 * empty set (`lo > hi`, or `lo = hi` with an open side) is the
 * indeterminate value. `undefined` when the conversion is not decided yet.
 */
function enclosureOfSet(
  ce: ComputeEngine,
  set: Expression,
  numericApproximation: boolean
): Expression | undefined {
  if (!isFunction(set, 'Interval') || set.nops !== 2) return undefined;
  const [lo, loOpen] = setBound(set.op1);
  const [hi, hiOpen] = setBound(set.op2);
  if (enclosureEndpointClass(lo) === 3 || enclosureEndpointClass(hi) === 3)
    return undefined;
  const o = enclosureEndpointOrder(lo, hi);
  if (o === undefined) return undefined;
  if (o > 0 || (o === 0 && (loOpen || hiOpen))) return ce.NaN;
  return enclosureOf(ce, lo, hi, numericApproximation);
}

/**
 * The value of `Enclosure(...ops)` after its operands are evaluated: the
 * checks of the canonical form again (an endpoint whose value is a value of
 * a kind or not a real is `incompatible-type`), then the order, the
 * indeterminate value, and the conversion of a set.
 */
function evaluateEnclosure(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean
): Expression | undefined {
  // The set `Interval` is lazy: its evaluation does not replace a symbol
  // by its value, so its bounds are evaluated here, keeping `Open` and
  // `Closed` (`Enclosure(Interval(a, 2))` with `a := 3` is the empty set).
  const xs = ops.map((x) =>
    isFunction(x, 'Interval')
      ? ce._fn(
          'Interval',
          x.ops.map((b) =>
            isFunction(b, 'Open') || isFunction(b, 'Closed')
              ? ce._fn(b.operator, [b.op1.evaluate()])
              : b.evaluate()
          )
        )
      : x.evaluate()
  );
  if (xs.length === 1) {
    const [x] = xs;
    if (isFunction(x, 'Interval'))
      return (
        enclosureOfSet(ce, x, numericApproximation) ?? ce._fn('Enclosure', [x])
      );
    const refused = refusedEndpoint(ce, x);
    if (refused !== undefined) return refused;
    return enclosureOf(ce, x, x, numericApproximation);
  }
  if (xs.length !== 2) return undefined;
  for (const x of xs) {
    const refused = refusedEndpoint(ce, x);
    if (refused !== undefined) return refused;
  }
  return enclosureOf(ce, xs[0], xs[1], numericApproximation);
}

export const ENCLOSURE_LIBRARY: SymbolDefinitions = {
  Enclosure: {
    description:
      'A closed interval [lo, hi] that encloses one real number, with interval arithmetic.',
    complexity: 1200,
    lazy: true,
    // An enclosure is a value of the VALUE KIND `enclosure`
    // (`ENCLOSURE_ARITHMETIC`): an opaque type, admitted where a real is
    // admitted, with its own arithmetic, order and image of a function.
    // The result can be `NaN` for an empty set or a `NaN` endpoint.
    signature:
      '(real | signed_infinity | nan | set<real>, (real | signed_infinity | nan)?) -> enclosure | nan',
    parameters: [
      {
        description:
          'The lower endpoint, or an `Interval` to enclose; a number alone gives the enclosure of that point.',
        sample: '0',
      },
      {
        description:
          'The upper endpoint; two endpoints in the wrong order are swapped.',
        sample: '1',
      },
    ],
    // An enclosure with two endpoints that are not `NaN` is a value; a set
    // operand or an endpoint that may be `NaN` can give the indeterminate
    // value.
    type: (ops, { engine }) => {
      const nan = engine.type('nan').type;
      if (
        ops.length === 2 &&
        ops.every((op) => provablyDisjoint(op.type, nan)) &&
        !ops.every(
          (op) =>
            !provablyDisjoint(op.type, engine.type('signed_infinity').type)
        )
      )
        return engine.type('enclosure');
      return engine.type('enclosure | nan');
    },
    // Its compiled form is the interval of the `interval-js` target
    // (`compilation/ir/lower-enclosure.ts`); every other target declines it.
    arithmetic: ENCLOSURE_ARITHMETIC,
    // The same point, or two disjoint enclosures, decide `Equal`; two
    // enclosures that overlap may hold the same real, and `Equal` stays
    // unevaluated (`enclosureEq()`).
    eq: (a, b) => enclosureEq(a, b),
    examples: [
      'Enclosure(0, 1) + Enclosure(1/3, 2)',
      'Sin(Enclosure(0, Pi))',
      'N(Enclosure(0, Pi))',
    ],
    canonical: (args, { engine: ce }) => {
      if (args.length < 1 || args.length > 2)
        return ce.error('incompatible-type');
      const ops = args.map((x) => x.canonical);
      if (ops.length === 1) {
        const [x] = ops;
        if (isFunction(x, 'Interval'))
          return enclosureOfSet(ce, x, false) ?? ce._fn('Enclosure', [x]);
        // Another set (a `Set` literal) is not an enclosure of a real. A
        // symbol typed as a set is kept and read at evaluation, when its
        // value may be an `Interval`.
        if (x.type.matches('set') && !x.type.isUnknown)
          return ce._fn('Enclosure', [
            isFunction(x)
              ? ce.typeError(ce.type(ENDPOINT_TYPE).type, x.type, x)
              : x,
          ]);
        const refused = refusedEndpoint(ce, x);
        if (refused !== undefined) return ce._fn('Enclosure', [refused]);
        return ce._fn('Enclosure', [x, x]);
      }
      const checked = ops.map((x) => refusedEndpoint(ce, x) ?? x);
      if (checked.some((x, i) => x !== ops[i]))
        return ce._fn('Enclosure', checked);
      const [a, b] = ops;
      const o = enclosureEndpointOrder(a, b);
      return ce._fn('Enclosure', o !== undefined && o > 0 ? [b, a] : [a, b]);
    },
    // Every operand is evaluated, and nothing else is read of it: the bounds
    // of a set operand are evaluated again, which gives the same value when
    // the asynchronous route has evaluated the set first.
    evaluatesOperands: true,
    evaluate: (ops, { numericApproximation, engine: ce }) =>
      evaluateEnclosure(ce, ops, numericApproximation === true),
  },

  // The accessors, the hull and the intersection (`enclosure-arithmetic.ts`,
  // `enclosureEndpoint()`, `enclosureWidth()`, `enclosureMidpoint()`,
  // `enclosureCombine()`), with the handlers of `heldOperandHandlers()`.
  // They are not compiled: every target declines them.
  EnclosureLower: {
    description:
      'The lower endpoint of an enclosure, as it is stored: exact when the endpoint is exact. Under `N`, the endpoint of the enclosure rounded outward, as `N(enclosure(...))` gives it.',
    complexity: 1200,
    signature: `(${OPERAND_TYPE}) -> real | signed_infinity | nan`,
    parameters: [ACCESSOR_PARAMETER],
    type: ([x], { engine: ce }) =>
      ce.type(
        mayBeIndeterminate(ce, x.type)
          ? 'real | signed_infinity | nan'
          : 'real | signed_infinity'
      ),
    examples: [
      'EnclosureLower(Enclosure(2, 1))',
      'EnclosureLower(Enclosure(-oo, 3))',
      'EnclosureLower(N(Enclosure(0, Pi)))',
    ],
    ...heldOperandHandlers('EnclosureLower', (ce, [x], n) =>
      enclosureEndpoint(ce, 'lower', x, n)
    ),
  },

  EnclosureUpper: {
    description:
      'The upper endpoint of an enclosure, as it is stored: exact when the endpoint is exact. Under `N`, the endpoint of the enclosure rounded outward, as `N(enclosure(...))` gives it.',
    complexity: 1200,
    signature: `(${OPERAND_TYPE}) -> real | signed_infinity | nan`,
    parameters: [ACCESSOR_PARAMETER],
    type: ([x], { engine: ce }) =>
      ce.type(
        mayBeIndeterminate(ce, x.type)
          ? 'real | signed_infinity | nan'
          : 'real | signed_infinity'
      ),
    examples: [
      'EnclosureUpper(Enclosure(1/3, 2))',
      'EnclosureUpper(Pi)',
      'EnclosureUpper(N(Enclosure(0, Pi)))',
    ],
    ...heldOperandHandlers('EnclosureUpper', (ce, [x], n) =>
      enclosureEndpoint(ce, 'upper', x, n)
    ),
  },

  EnclosureWidth: {
    description:
      'The width `hi - lo` of an enclosure: exact when the endpoints are exact. When an endpoint is a float, the width is rounded upward, so that it is an upper bound of the width. The width of an unbounded enclosure, or of one whose width exceeds the largest double, is `+oo`.',
    complexity: 1200,
    signature: `(${OPERAND_TYPE}) -> real<0..> | +oo | nan`,
    parameters: [ACCESSOR_PARAMETER],
    type: ([x], { engine: ce }) =>
      ce.type(
        mayBeIndeterminate(ce, x.type)
          ? 'real<0..> | +oo | nan'
          : 'real<0..> | +oo'
      ),
    examples: [
      'EnclosureWidth(Enclosure(1/3, 2))',
      'EnclosureWidth(3)',
      'EnclosureWidth(N(Enclosure(1/10)))',
    ],
    ...heldOperandHandlers('EnclosureWidth', (ce, [x], n) =>
      enclosureWidth(ce, x, n)
    ),
  },

  EnclosureMidpoint: {
    description:
      'The midpoint `(lo + hi) / 2` of an enclosure: exact when the endpoints are exact. When an endpoint is a float, the double nearest to the midpoint, or the lower endpoint when that double is not known to be inside the enclosure. The midpoint of an unbounded enclosure is a point inside it, as in IEEE 1788: `0` for `Enclosure(-oo, +oo)`, the largest double for `Enclosure(a, +oo)`, and its negative for `Enclosure(-oo, b)`.',
    complexity: 1200,
    signature: `(${OPERAND_TYPE}) -> real | nan`,
    parameters: [ACCESSOR_PARAMETER],
    type: ([x], { engine: ce }) =>
      ce.type(mayBeIndeterminate(ce, x.type) ? 'real | nan' : 'real'),
    examples: [
      'EnclosureMidpoint(Enclosure(1, 2))',
      'EnclosureMidpoint(Enclosure(0, Pi))',
      'EnclosureMidpoint(Enclosure(-oo, +oo))',
    ],
    ...heldOperandHandlers('EnclosureMidpoint', (ce, [x], n) =>
      enclosureMidpoint(ce, x, n)
    ),
  },

  EnclosureHull: {
    description:
      'The smallest enclosure that contains every operand. The endpoints are taken from the operands, so the result is exact when they are. Under `N`, the result is rounded outward, as `N(enclosure(...))` is.',
    complexity: 1200,
    signature: `(${OPERAND_TYPE}, ${OPERAND_TYPE}*) -> enclosure | nan`,
    parameters: [
      {
        description:
          'An enclosure; a real number is the point enclosure `[x, x]`.',
        sample: 'enclosure(0, 1)',
      },
      {
        description: 'More enclosures or real numbers.',
        sample: 'enclosure(3, 4)',
      },
    ],
    type: (ops, { engine: ce }) =>
      ce.type(
        ops.some((x) => mayBeIndeterminate(ce, x.type))
          ? 'enclosure | nan'
          : 'enclosure'
      ),
    examples: [
      'EnclosureHull(Enclosure(0, 1), Enclosure(3, 4))',
      'EnclosureHull(1, 3)',
    ],
    ...heldOperandHandlers('EnclosureHull', (ce, xs, n) =>
      enclosureCombine(ce, 'hull', xs, n)
    ),
  },

  EnclosureIntersection: {
    description:
      'The enclosure of the points common to every operand. Two operands that touch at one point give the point enclosure; operands with no common point give the indeterminate value `NaN`, since there is no empty enclosure.',
    complexity: 1200,
    signature: `(${OPERAND_TYPE}, ${OPERAND_TYPE}*) -> enclosure | nan`,
    parameters: [
      {
        description:
          'An enclosure; a real number is the point enclosure `[x, x]`.',
        sample: 'enclosure(0, 2)',
      },
      {
        description: 'More enclosures or real numbers.',
        sample: 'enclosure(1, 3)',
      },
    ],
    examples: [
      'EnclosureIntersection(Enclosure(0, 2), Enclosure(1, 3))',
      'EnclosureIntersection(Enclosure(0, 1), Enclosure(1, 2))',
      'EnclosureIntersection(Enclosure(0, 1), Enclosure(2, 3))',
    ],
    ...heldOperandHandlers('EnclosureIntersection', (ce, xs, n) =>
      enclosureCombine(ce, 'intersection', xs, n)
    ),
  },
};
