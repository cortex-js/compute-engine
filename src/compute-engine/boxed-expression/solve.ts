import {
  matchAnyRules,
  matchAnyRulesWithSteps,
  sourceOfBoxedRule,
} from './rules.js';
import { foldZeroProducts } from './maybe-zero.js';
import { expand } from './expand.js';
import { eqWithinTolerance, exactConstantValue } from './compare.js';
import type {
  Expression,
  BoxedSubstitution,
  IComputeEngine as ComputeEngine,
  Rule,
  RuleSteps,
} from '../global-types.js';
import {
  isNumber,
  isFunction,
  isSymbol,
  numericValue,
  sym,
  hasInferredType,
} from './type-guards.js';
import { isLibraryConstant, isLibraryOperator } from '../library-shadowing.js';
import { typeWithFacts } from './constraint-subject.js';
import { conditionalValue, restrictionParts } from './conditional-value.js';
import {
  hasArbitraryConstant,
  replaceArbitraryConstants,
} from './arbitrary-constants.js';
import {
  polynomialDegree,
  leadingCoefficient,
  getPolynomialCoefficients,
  fromCoefficients,
  polynomialDivide,
  polynomialGCD,
} from './polynomials.js';
import { asExactSmallInteger, asRational, asSmallInteger } from './numerics.js';
import type { Complex } from 'complex.js';
import {
  aberthRoots,
  durandKernerRoots,
  realPolynomialRoots,
} from '../numerics/polynomial-roots.js';
import { halfTurnAngle } from './trigonometry.js';
import { isHiddenCoefficient } from './hidden-values.js';
import { noteUninitializedRead } from './uninitialized-read.js';
import { rebuildCall } from './utils.js';
import { readsNoChangingValue } from './transitive-purity.js';
import { parseType } from '../../common/type/parse.js';
import type { NumericType, Type } from '../../common/type/types.js';
import { resolveTypeAlias } from '../../common/type/utils.js';

// The two types `isRealWhereNumber` tests a root against, parsed once when
// the module loads.
const REAL_OR_NON_FINITE_TYPE = parseType('real | infinity | nan');
const NON_FINITE_TYPE = parseType('infinity | nan');

function numericApproximation(value: unknown): number | undefined {
  if (typeof value === 'number') return value;
  if (value === null || value === undefined || typeof value !== 'object')
    return undefined;

  if (
    'decimal' in value &&
    value.decimal !== null &&
    value.decimal !== undefined &&
    typeof value.decimal === 'object' &&
    'toNumber' in value.decimal &&
    typeof value.decimal.toNumber === 'function'
  ) {
    return value.decimal.toNumber();
  }

  if ('re' in value && typeof value.re === 'number') return value.re;

  return undefined;
}

//
// Solve Rules
//

// https://en.wikipedia.org/wiki/Equation_solving

//
// A collection of rules that find the roots of various expressions.
//
// `x` is the variable we are solving for.
// It is assumed that none of the matching wildcards contain `x`.
//
// @todo: MOAR RULES
// \sin x..., n \cos x + a
// a \sqrt{x} + b
// a \ln x + b
// polynomials...

function filter(sub: BoxedSubstitution): boolean {
  for (const [k, v] of Object.entries(sub)) {
    if (k !== 'x' && k !== '_x' && v.has('_x')) return false;
  }
  return true;
}

/**
 * For the condition of the template `a·x^n + b = 0 → (-b/a)^(1/n)`: `true`
 * when the principal value `k^(1/n)`, with `k = -b/a`, is a root of
 * `x^n = k`. A number literal `n` is left to the template and to the check of
 * the roots, which substitutes them. The same holds for an `n` that evaluates
 * to a number, such as the fraction `-1/3`, which is boxed as `Divide`. For
 * another `n` (a parameter, or a constant such as `π`), `(k^(1/n))^n = k`
 * holds for every real `n` when `k` is positive, and for any `k` when
 * `|n| ≥ 1`: the root is kept when `n` is real and one of these is proved, the
 * rule that `solveByPowerSubstitution()` applies. At `n = 1/2`, `k = -1` would
 * give `x = 1`, which is not a root.
 */
function principalRootHolds(sub: BoxedSubstitution): boolean {
  const n = sub._n;
  if (isNumber(n) || isNumber(n.evaluate())) return true;
  if (isRealForSolve(n) !== true) return false;
  if (isAbsAtLeastOne(n)) return true;
  const ce = n.engine;
  const k = ce.function('Divide', [ce.function('Negate', [sub.__b]), sub._a]);
  return k.isPositive === true;
}

/**
 * For the condition of a root template: `true` when the unknown `_x` takes
 * only real values, that is, its declared type does not admit a value that
 * is not real (see `isComplexUnknown()`).
 */
function hasRealUnknown(sub: BoxedSubstitution): boolean {
  const ce = Object.values(sub)[0]?.engine;
  return ce !== undefined && !isComplexUnknown(ce, '_x');
}

/**
 * Producer-side chokepoint for a validity-guarded root (conditional-values
 * design, decision 7). Resolves a *decidable* guard against evaluation + the
 * assumption store:
 *   - guard evaluates to `True`  → the bare `root` (guard discharged);
 *   - guard evaluates to `False` → `null` (the caller drops the root — the
 *     solution-set pruning contract, decision 8);
 *   - otherwise (undecidable)    → `If(guard, root)`, retained until the
 *     guard becomes decidable.
 *
 * A numeric ratio always gives a decidable guard: an in-range ratio collapses
 * to the bare root, an out-of-range ratio drops the root.
 *
 * Thin alias over the shared `conditionalValue` chokepoint
 * (`boxed-expression/conditional-value.ts`), which Sum/Integrate now also use.
 */
function conditionalRoot(
  ce: ComputeEngine,
  root: Expression,
  guard: Expression
): Expression | null {
  return conditionalValue(ce, root, guard);
}

//
// ── Solve trace ─────────────────────────────────────────────────────
//
// `expr.explain('solve')` threads an optional `RuleSteps` accumulator
// through `findUnivariateRoots` and its helpers. The trace is a pure
// observation channel: every recording is guarded on the accumulator being
// present, and recording never affects control flow or results — the plain
// `solve()` path passes no accumulator and allocates nothing.
//
// Step values are *equations*: the state of the equation after the step
// (`Equal(f, 0)` while solving, `Equal(x, root)` for candidate roots), so a
// student reads `2x+1=5` → `2x-4=0` → `x=2`.
//

/** Record one narrative step. `value` is the equation state after the step. */
function traceStep(
  trace: RuleSteps | undefined,
  because: string,
  value: Expression
): void {
  trace?.push({ value, because });
}

/** The equation `f = 0`, with any internal `_x` unknown displayed as `x`. */
function asEquation(f: Expression, x: string): Expression {
  const ce = f.engine;
  if (f.has('_x')) f = f.subs({ _x: ce.symbol(x) });
  return ce.function('Equal', [f, ce.Zero]);
}

/** The candidate roots as equations: `x = r` for a single root, a `List` of
 * `x = rᵢ` equations otherwise.
 * @internal exported for `expr.explain('solve')` (explain.ts) */
export function rootsAsEquations(
  ce: ComputeEngine,
  x: string,
  roots: ReadonlyArray<Expression>
): Expression {
  const eqs = roots.map((r) =>
    ce.function('Equal', [
      ce.symbol(x),
      r.has('_x') ? r.subs({ _x: ce.symbol(x) }) : r,
    ])
  );
  return eqs.length === 1 ? eqs[0] : ce.function('List', eqs);
}

/**
 * The statistics of a call of `findUnivariateRoots()`. See the comment of
 * that function for the meaning of each flag.
 */
type RootStats = {
  candidates: boolean;
  undecided: boolean;
  partial?: boolean;
  userRule?: boolean;
  complexRootRemoved?: boolean;
};

/** New statistics for a recursive call of `findUnivariateRoots()`. */
function childStats(): Required<RootStats> {
  return {
    candidates: false,
    undecided: false,
    partial: false,
    userRule: false,
    complexRootRemoved: false,
  };
}

/**
 * Copy the `partial`, `undecided` and `userRule` flags of a recursive call of
 * `findUnivariateRoots()` to the statistics `stats` of the caller. A
 * strategy calls this function only when it returns roots that it made from
 * the roots of that recursive call: when those roots are only a part of the
 * roots, can miss a root that a check did not decide, or come from a root
 * template that the host added, the roots of the strategy are the same. For
 * example, `ln((x - 2)(x + e^x) + e) = 1` becomes `(x - 2)(x + e^x) = 0`,
 * whose roots are only a part of the roots.
 */
function adoptChildStats(stats: RootStats | undefined, child: RootStats): void {
  if (stats === undefined) return;
  if (child.partial) stats.partial = true;
  if (child.undecided) stats.undecided = true;
  if (child.userRule) stats.userRule = true;
  if (child.complexRootRemoved) stats.complexRootRemoved = true;
}

/**
 * The name of the temporary unknown of a substitution (`u = g(x)`): the first
 * name of `names` that is not `x` and is not in `expr`. A name that is in
 * `expr` captures: with `u := 1/2`, `sin(2x) + u = 0` becomes
 * `sin(u) + u = 0`, which is a different equation. `expr.unknowns` is not
 * sufficient for this test, because it does not include a symbol that has a
 * value.
 *
 * A name that is not in `expr` can still have a value or a type in the
 * current scope (`t := 3`, or `u: integer`). Thus the caller declares the
 * name in a new scope (`ce.pushScope()`) and makes the symbol in that scope,
 * so that the outer value or type does not apply to the temporary unknown.
 */
export function temporaryUnknownName(
  expr: Expression,
  x: string,
  names: ReadonlyArray<string> = ['u', 't', 'w', 's', 'v', 'y', 'z']
): string | undefined {
  return names.find((n) => n !== x && !expr.has(n));
}

/**
 * The second root of `sin(x) = c` in one turn: `x = H − arcsin(c)`, where `H`
 * is a half turn in the angular unit of the engine (π rad, 180 deg, 200 grad
 * or 1/2 turn). `Arcsin` gives its result in that unit, thus a root written
 * with the constant π is not a root in degree mode. The root exists only when
 * `|c| ≤ 1`, thus it is an `If(|c| ≤ 1, root)`, as the other trig roots are.
 *
 * A rule cannot write `H` in its MathJSON template: the template is the same
 * for each angular unit. Thus the rules that use this function have a
 * `replace` function.
 */
function sineSecondRoot(ce: ComputeEngine, c: Expression): Expression {
  return ce.function('If', [
    ce.function('LessEqual', [ce.function('Abs', [c]), ce.One]),
    ce.function('Subtract', [halfTurnAngle(ce), ce.function('Arcsin', [c])]),
  ]);
}

export const UNIVARIATE_ROOTS: Rule[] = [
  // ax = 0
  {
    match: ['Multiply', '_x', '__a'],
    replace: 0,
    id: 'solve.linear-monomial',
    condition: filter,
  },

  // a/x + b = 0
  {
    match: ['Add', ['Divide', '_a', '_x'], '__b'],
    replace: Infinity,
    id: 'solve.reciprocal',
    useVariations: true, // Handle a/x = 0
    condition: filter,
  },

  // ax + b = 0
  {
    match: ['Add', ['Multiply', '_x', '__a'], '__b'],
    replace: ['Divide', ['Negate', '__b'], '__a'],
    id: 'solve.linear',
    useVariations: true, // Handle ax = 0
    condition: filter,
  },

  // -ax + b = 0  =>  x = b/a
  // This handles cases where the coefficient is negative and represented as Negate(Multiply(...))
  {
    match: ['Add', ['Negate', ['Multiply', '_x', '__a']], '__b'],
    replace: ['Divide', '__b', '__a'],
    id: 'solve.linear-negated',
    useVariations: true,
    condition: filter,
  },

  // ax^n + b = 0
  {
    match: ['Add', ['Multiply', '_a', ['Power', '_x', '_n']], '__b'],
    replace: [
      'Power',
      ['Divide', ['Negate', '__b'], '_a'],
      ['Divide', 1, '_n'],
    ],
    id: 'solve.power',
    useVariations: true,
    condition: (sub) =>
      filter(sub) && !sub._n.isSame(0) && principalRootHolds(sub),
  },

  {
    match: ['Add', ['Multiply', '_a', ['Power', '_x', '_n']], '__b'],
    replace: [
      'Negate',
      ['Power', ['Divide', ['Negate', '__b'], '_a'], ['Divide', 1, '_n']],
    ],
    id: 'solve.power-negative-root',
    useVariations: true,
    // `x^n` takes the same value at `x` and `-x` when `n` is an even integer,
    // or a fraction `p/q` with `p` even and `q` odd: the engine gives the
    // real value `(-8)^(2/3) = 4`. Thus `x^(2/3) = 4` has the roots `8` and
    // `-8`. A float exponent with an even integer value, such as `2.0`, is
    // even too (`isEven`): `x^{2.0} = 4` has the roots `2.0` and `-2.0`.
    condition: (sub: BoxedSubstitution) =>
      filter(sub) &&
      !sub._n.isSame(0) &&
      ((sub._n.isEven ?? false) || hasEvenNumeratorOddDenominator(sub._n)),
  },

  //
  // Quadratic without constant: ax^2 + bx = 0
  // Factor: x(ax + b) = 0 → x = 0 or x = -b/a
  //
  {
    match: [
      'Add',
      ['Multiply', '__a', ['Power', '_x', 2]],
      ['Multiply', '__b', '_x'],
    ],
    replace: 0,
    id: 'solve.quadratic-no-constant-zero',
    useVariations: true,
    condition: filter,
  },
  {
    match: [
      'Add',
      ['Multiply', '__a', ['Power', '_x', 2]],
      ['Multiply', '__b', '_x'],
    ],
    replace: ['Divide', ['Negate', '__b'], '__a'],
    id: 'solve.quadratic-no-constant',
    useVariations: true,
    condition: filter,
  },

  //
  // Quadratic formula
  // ax^2 + bx + c = 0
  //

  {
    match: [
      'Add',
      ['Multiply', '__a', ['Power', '_x', 2]],
      ['Multiply', '__b', '_x'],
      '__c',
    ],
    replace: [
      'Divide',
      [
        'Add',
        ['Negate', '__b'],
        [
          'Sqrt',
          ['Subtract', ['Square', '__b'], ['Multiply', 4, '__a', '__c']],
        ],
      ],
      ['Multiply', 2, '__a'],
    ],
    id: 'solve.quadratic-formula-positive',
    useVariations: true,
    condition: filter,
  },

  {
    match: [
      'Add',
      ['Multiply', '__a', ['Power', '_x', 2]],
      ['Multiply', '__b', '_x'],
      '__c',
    ],
    replace: [
      'Divide',
      [
        'Subtract',
        ['Negate', '__b'],
        [
          'Sqrt',
          ['Subtract', ['Square', '__b'], ['Multiply', 4, '__a', '__c']],
        ],
      ],
      ['Multiply', 2, '__a'],
    ],
    id: 'solve.quadratic-formula-negative',
    useVariations: true,
    condition: filter,
  },

  // An exponential with a positive base takes only positive values: each rule
  // below emits its root as `If(guard, root)`, where the guard requires the
  // value of the exponential to be positive. The rule fires when the sign of
  // that value is known either way. When it is negative or zero (`eˣ = -1`,
  // `eˣ = 0`), the guard drops the root, and the solver knows that the
  // equation has no real root. When the sign is unknown (`eˣ = c`), the rule
  // does not fire.
  // The exponential is positive only for a real exponent: the unknown must be
  // real (`hasRealUnknown()`), and a coefficient `b` of the unknown in the
  // exponent must be real. `e^(i·x) = -1` has the root `π`, and over the
  // complex numbers `eˣ = -1` has the roots `(2k + 1)·π·i`.

  // a^x + b = 0
  {
    match: ['Add', ['Power', '_a', '_x'], '__b'],
    replace: ['If', ['Less', '__b', 0], ['Ln', ['Negate', '__b'], '_a']],
    id: 'solve.exponential',
    useVariations: true,
    condition: (sub) =>
      filter(sub) &&
      hasRealUnknown(sub) &&
      (sub._a.isPositive ?? false) &&
      sub.__b.isNegative !== undefined,
  },

  // a * e^(bx) + c = 0
  {
    match: [
      'Add',
      ['Multiply', '__a', ['Exp', ['Multiply', '__b', '_x']]],
      '__c',
    ],
    replace: [
      'If',
      ['Less', ['Divide', '__c', '__a'], 0],
      ['Divide', ['Ln', ['Negate', ['Divide', '__c', '__a']]], '__b'],
    ],
    id: 'solve.exponential-natural',
    useVariations: true,
    condition: (sub) =>
      filter(sub) &&
      isRealForRealUnknown(sub.__b, '_x') &&
      !sub.__a.isSame(0) &&
      // Captures of multiple operands are raw (unbound): canonicalize
      // before arithmetic, which asserts on non-canonical expressions
      sub.__c.canonical.div(sub.__a.canonical).isNegative !== undefined,
  },

  // a * e^(x) + c = 0
  {
    match: ['Add', ['Multiply', '__a', ['Exp', '_x']], '__c'],
    replace: [
      'If',
      ['Less', ['Divide', '__c', '__a'], 0],
      ['Ln', ['Negate', ['Divide', '__c', '__a']]],
    ],
    id: 'solve.exponential-natural-unit-exponent',
    useVariations: true,
    condition: (sub) =>
      filter(sub) &&
      hasRealUnknown(sub) &&
      !sub.__a.isSame(0) &&
      sub.__c.canonical.div(sub.__a.canonical).isNegative !== undefined &&
      !sub.__a.has('_x') &&
      !sub.__c.has('_x'),
  },

  // e^(x) + c = 0
  {
    match: ['Add', ['Exp', '_x'], '__c'],
    replace: ['If', ['Less', '__c', 0], ['Ln', ['Negate', '__c']]],
    id: 'solve.exponential-natural-simple',
    useVariations: true,
    condition: (sub) =>
      filter(sub) && hasRealUnknown(sub) && sub.__c.isNegative !== undefined,
  },

  // e^(bx) + c = 0
  {
    match: ['Add', ['Exp', ['Multiply', '__b', '_x']], '__c'],
    replace: [
      'If',
      ['Less', '__c', 0],
      ['Divide', ['Ln', ['Negate', '__c']], '__b'],
    ],
    id: 'solve.exponential-natural-unit-coefficient',
    useVariations: true,
    condition: (sub) =>
      filter(sub) &&
      isRealForRealUnknown(sub.__b, '_x') &&
      sub.__c.isNegative !== undefined,
  },

  // a * log_b(x) + c = 0
  {
    match: ['Add', ['Multiply', '__a', ['Log', '_x', '__b']], '__c'],
    replace: ['Power', '__b', ['Negate', ['Divide', '__c', '__a']]],
    id: 'solve.logarithm-base',
    useVariations: true,
    condition: (sub) =>
      (filter(sub) && !sub.__a.isSame(0) && sub.__b.isPositive) ?? false,
  },

  // a * log_b(x) = 0  =>  log_b(x) = 0  =>  x = 1. (The pattern has no
  // constant term: a replacement that names a wildcard `__c` of the rule
  // above gives a root with an unbound wildcard.)
  {
    match: ['Multiply', '__a', ['Log', '_x', '__b']],
    replace: 1,
    id: 'solve.logarithm-base-no-constant',
    useVariations: true,
    condition: (sub) =>
      (filter(sub) && !sub.__a.isSame(0) && sub.__b.isPositive) ?? false,
  },

  // |ax + b| + c = 0  ⟹  |ax+b| = -c  ⟹  ax+b = c  or  ax+b = -c
  // ⟹  x = (c-b)/a  or  x = -(b+c)/a   (validateRoots drops the spurious
  // branch when -c < 0 and |ax+b| = -c has no solution).
  // The split is valid only when `ax + b` is real for a real `x`, thus `a`
  // and `b` must be real: for `|x + i| = 1` it gives `1 - i` and `-1 - i`,
  // and the real root `0` is lost (see `isRealForRealUnknown()`).
  {
    match: ['Add', ['Abs', ['Add', ['Multiply', '__a', '_x'], '__b']], '__c'],
    replace: ['Divide', ['Subtract', '__c', '__b'], '__a'],
    id: 'solve.absolute-value-positive',
    condition: (sub) =>
      filter(sub) &&
      isRealForRealUnknown(sub.__a, '_x') &&
      isRealForRealUnknown(sub.__b, '_x'),
  },
  {
    match: ['Add', ['Abs', ['Add', ['Multiply', '__a', '_x'], '__b']], '__c'],
    replace: ['Divide', ['Negate', ['Add', '__b', '__c']], '__a'],
    id: 'solve.absolute-value-negative',
    condition: (sub) =>
      filter(sub) &&
      isRealForRealUnknown(sub.__a, '_x') &&
      isRealForRealUnknown(sub.__b, '_x'),
  },

  //
  // Square root equations: ax + b√x + c = 0
  // Using substitution u = √x, this becomes au² + bu + c = 0
  // Solving: u = (-b ± √(b² - 4ac)) / 2a
  // Then x = u² = ((-b ± √(b² - 4ac)) / 2a)²
  //

  // ax + b√x + c = 0 (plus root)
  {
    match: [
      'Add',
      ['Multiply', '_x', '__a'],
      ['Multiply', '__b', ['Sqrt', '_x']],
      '___c',
    ],
    replace: [
      'Power',
      [
        'Divide',
        [
          'Add',
          ['Negate', '__b'],
          [
            'Sqrt',
            ['Subtract', ['Square', '__b'], ['Multiply', 4, '__a', '___c']],
          ],
        ],
        ['Multiply', 2, '__a'],
      ],
      2,
    ],
    id: 'solve.quadratic-in-sqrt-positive',
    useVariations: true,
    condition: filter,
  },

  // ax + b√x + c = 0 (minus root)
  {
    match: [
      'Add',
      ['Multiply', '_x', '__a'],
      ['Multiply', '__b', ['Sqrt', '_x']],
      '___c',
    ],
    replace: [
      'Power',
      [
        'Divide',
        [
          'Subtract',
          ['Negate', '__b'],
          [
            'Sqrt',
            ['Subtract', ['Square', '__b'], ['Multiply', 4, '__a', '___c']],
          ],
        ],
        ['Multiply', 2, '__a'],
      ],
      2,
    ],
    id: 'solve.quadratic-in-sqrt-negative',
    useVariations: true,
    condition: filter,
  },

  // Handle negated coefficient: ax - b√x + c = 0
  // This handles the Negate(Multiply(...)) pattern
  {
    match: [
      'Add',
      ['Multiply', '_x', '__a'],
      ['Negate', ['Multiply', '__b', ['Sqrt', '_x']]],
      '___c',
    ],
    replace: [
      'Power',
      [
        'Divide',
        [
          'Add',
          '__b',
          ['Sqrt', ['Add', ['Square', '__b'], ['Multiply', 4, '__a', '___c']]],
        ],
        ['Multiply', 2, '__a'],
      ],
      2,
    ],
    id: 'solve.quadratic-in-sqrt-negated-positive',
    useVariations: true,
    condition: filter,
  },

  // ax - b√x + c = 0 (minus root)
  {
    match: [
      'Add',
      ['Multiply', '_x', '__a'],
      ['Negate', ['Multiply', '__b', ['Sqrt', '_x']]],
      '___c',
    ],
    replace: [
      'Power',
      [
        'Divide',
        [
          'Subtract',
          '__b',
          ['Sqrt', ['Add', ['Square', '__b'], ['Multiply', 4, '__a', '___c']]],
        ],
        ['Multiply', 2, '__a'],
      ],
      2,
    ],
    id: 'solve.quadratic-in-sqrt-negated-negative',
    useVariations: true,
    condition: filter,
  },

  //
  // Additional solve rules
  //

  // a√x + b = 0  =>  x = (b/a)² (only valid when -b/a ≥ 0)
  {
    match: ['Add', ['Multiply', '__a', ['Sqrt', '_x']], '__b'],
    replace: ['Square', ['Divide', ['Negate', '__b'], '__a']],
    id: 'solve.radical',
    useVariations: true,
    condition: (sub) => {
      if (!filter(sub)) return false;
      // Check that -b/a >= 0 for the solution to be valid
      const a = sub.__a;
      const b = sub.__b;
      if (!a || !b) return false;
      const ratio = b.canonical.div(a.canonical);
      return ratio.isNonPositive ?? true; // Allow if we can't determine sign
    },
  },

  // a·ln(x) + b = 0  =>  x = e^(-b/a)
  {
    match: ['Add', ['Multiply', '__a', ['Ln', '_x']], '__b'],
    replace: ['Exp', ['Divide', ['Negate', '__b'], '__a']],
    id: 'solve.logarithm-natural-scaled',
    useVariations: true,
    condition: filter,
  },

  // ln(x) + b = 0  =>  x = e^(-b)
  {
    match: ['Add', ['Ln', '_x'], '__b'],
    replace: ['Exp', ['Negate', '__b']],
    id: 'solve.logarithm-natural',
    useVariations: true,
    condition: filter,
  },

  //
  // Trigonometric equations
  //
  // Note: These return principal values only. For general solutions,
  // add 2πn for sin/cos or πn for tan (where n ∈ ℤ).
  //
  // A rule whose inverse function has a restricted real domain (arcsin and
  // arccos on [-1, 1], arcosh on [1, ∞), artanh on (-1, 1)) emits its root as
  // `If(guard, root)`. The rule condition does not test the range: a root
  // whose guard is false is dropped later (`conditionalRoot()`), and the solver
  // then knows that a candidate root existed and was rejected. An empty
  // solution list is then a decision for a real unknown (`sin x = 2` has no
  // real root), not a failure to find a root. For an unknown that is not
  // declared real, the dropped root is a complex root
  // (`stats.complexRootRemoved`), and the empty list is not a decision.
  //

  // a·sin(x) + b = 0  =>  x = arcsin(-b/a)
  // Valid when -1 ≤ -b/a ≤ 1
  {
    match: ['Add', ['Multiply', '__a', ['Sin', '_x']], '__b'],
    replace: [
      'If',
      ['LessEqual', ['Abs', ['Divide', ['Negate', '__b'], '__a']], 1],
      ['Arcsin', ['Divide', ['Negate', '__b'], '__a']],
    ],
    id: 'solve.sine',
    useVariations: true,
    condition: (sub) => filter(sub) && !sub.__a.isSame(0),
  },

  // Second solution for sin: x = π - arcsin(-b/a), with π the half turn in
  // the angular unit of the engine (see `sineSecondRoot()`)
  {
    match: ['Add', ['Multiply', '__a', ['Sin', '_x']], '__b'],
    replace: (expr: Expression, sub: BoxedSubstitution) => {
      const ce = expr.engine;
      return sineSecondRoot(
        ce,
        ce.function('Divide', [ce.function('Negate', [sub.__b]), sub.__a])
      );
    },
    id: 'solve.sine-second-branch',
    useVariations: true,
    condition: (sub) => filter(sub) && !sub.__a.isSame(0),
  },

  // sin(x) + b = 0  =>  x = arcsin(-b)  (when a = 1)
  {
    match: ['Add', ['Sin', '_x'], '__b'],
    replace: [
      'If',
      ['LessEqual', ['Abs', ['Negate', '__b']], 1],
      ['Arcsin', ['Negate', '__b']],
    ],
    id: 'solve.sine-unit',
    useVariations: true,
    condition: filter,
  },

  // Second solution for sin(x) + b = 0: x = π - arcsin(-b), with π the half
  // turn in the angular unit of the engine (see `sineSecondRoot()`)
  {
    match: ['Add', ['Sin', '_x'], '__b'],
    replace: (expr: Expression, sub: BoxedSubstitution) => {
      const ce = expr.engine;
      return sineSecondRoot(ce, ce.function('Negate', [sub.__b]));
    },
    id: 'solve.sine-unit-second-branch',
    useVariations: true,
    condition: filter,
  },

  // a·cos(x) + b = 0  =>  x = arccos(-b/a)
  // Valid when -1 ≤ -b/a ≤ 1
  {
    match: ['Add', ['Multiply', '__a', ['Cos', '_x']], '__b'],
    replace: [
      'If',
      ['LessEqual', ['Abs', ['Divide', ['Negate', '__b'], '__a']], 1],
      ['Arccos', ['Divide', ['Negate', '__b'], '__a']],
    ],
    id: 'solve.cosine',
    useVariations: true,
    condition: (sub) => filter(sub) && !sub.__a.isSame(0),
  },

  // Second solution for cos: x = -arccos(-b/a)  (since cos(-x) = cos(x))
  {
    match: ['Add', ['Multiply', '__a', ['Cos', '_x']], '__b'],
    replace: [
      'If',
      ['LessEqual', ['Abs', ['Divide', ['Negate', '__b'], '__a']], 1],
      ['Negate', ['Arccos', ['Divide', ['Negate', '__b'], '__a']]],
    ],
    id: 'solve.cosine-negative-branch',
    useVariations: true,
    condition: (sub) => filter(sub) && !sub.__a.isSame(0),
  },

  // cos(x) + b = 0  =>  x = arccos(-b)  (when a = 1)
  {
    match: ['Add', ['Cos', '_x'], '__b'],
    replace: [
      'If',
      ['LessEqual', ['Abs', ['Negate', '__b']], 1],
      ['Arccos', ['Negate', '__b']],
    ],
    id: 'solve.cosine-unit',
    useVariations: true,
    condition: filter,
  },

  // Second solution for cos(x) + b = 0: x = -arccos(-b)
  {
    match: ['Add', ['Cos', '_x'], '__b'],
    replace: [
      'If',
      ['LessEqual', ['Abs', ['Negate', '__b']], 1],
      ['Negate', ['Arccos', ['Negate', '__b']]],
    ],
    id: 'solve.cosine-unit-negative-branch',
    useVariations: true,
    condition: filter,
  },

  // a·tan(x) + b = 0  =>  x = arctan(-b/a)
  // Tan has no domain restriction for the ratio
  {
    match: ['Add', ['Multiply', '__a', ['Tan', '_x']], '__b'],
    replace: ['Arctan', ['Divide', ['Negate', '__b'], '__a']],
    id: 'solve.tangent',
    useVariations: true,
    condition: (sub) => {
      if (!filter(sub)) return false;
      return !sub.__a.isSame(0);
    },
  },

  // tan(x) + b = 0  =>  x = arctan(-b)  (when a = 1)
  {
    match: ['Add', ['Tan', '_x'], '__b'],
    replace: ['Arctan', ['Negate', '__b']],
    id: 'solve.tangent-unit',
    useVariations: true,
    condition: filter,
  },

  // a·cot(x) + b = 0  =>  x = arccot(-b/a)
  {
    match: ['Add', ['Multiply', '__a', ['Cot', '_x']], '__b'],
    replace: ['Arccot', ['Divide', ['Negate', '__b'], '__a']],
    id: 'solve.cotangent',
    useVariations: true,
    condition: (sub) => {
      if (!filter(sub)) return false;
      return !sub.__a.isSame(0);
    },
  },

  // cot(x) + b = 0  =>  x = arccot(-b)
  {
    match: ['Add', ['Cot', '_x'], '__b'],
    replace: ['Arccot', ['Negate', '__b']],
    id: 'solve.cotangent-unit',
    useVariations: true,
    condition: filter,
  },

  //
  // Inverse trigonometric equations
  //
  // arcsin, arccos and arctan are injective on their domains, so there is a
  // single solution branch (no π-companion). Any candidate outside the target
  // function's range is dropped by `validateRoots` against the original
  // equation. The scaled shapes are needed because `clearDenominators` rewrites
  // e.g. `arcsin x − 1/3 = 0` into `3·arcsin x − 1 = 0` before matching.
  //

  // a·arcsin(x) + b = 0  =>  x = sin(-b/a)
  {
    match: ['Add', ['Multiply', '__a', ['Arcsin', '_x']], '__b'],
    replace: ['Sin', ['Divide', ['Negate', '__b'], '__a']],
    id: 'solve.arcsine',
    useVariations: true,
    condition: (sub) => filter(sub) && !sub.__a.isSame(0),
  },

  // arcsin(x) + b = 0  =>  x = sin(-b)
  {
    match: ['Add', ['Arcsin', '_x'], '__b'],
    replace: ['Sin', ['Negate', '__b']],
    id: 'solve.arcsine-unit',
    useVariations: true,
    condition: filter,
  },

  // a·arccos(x) + b = 0  =>  x = cos(-b/a)
  {
    match: ['Add', ['Multiply', '__a', ['Arccos', '_x']], '__b'],
    replace: ['Cos', ['Divide', ['Negate', '__b'], '__a']],
    id: 'solve.arccosine',
    useVariations: true,
    condition: (sub) => filter(sub) && !sub.__a.isSame(0),
  },

  // arccos(x) + b = 0  =>  x = cos(-b)
  {
    match: ['Add', ['Arccos', '_x'], '__b'],
    replace: ['Cos', ['Negate', '__b']],
    id: 'solve.arccosine-unit',
    useVariations: true,
    condition: filter,
  },

  // a·arctan(x) + b = 0  =>  x = tan(-b/a)
  {
    match: ['Add', ['Multiply', '__a', ['Arctan', '_x']], '__b'],
    replace: ['Tan', ['Divide', ['Negate', '__b'], '__a']],
    id: 'solve.arctangent',
    useVariations: true,
    condition: (sub) => filter(sub) && !sub.__a.isSame(0),
  },

  // arctan(x) + b = 0  =>  x = tan(-b)
  {
    match: ['Add', ['Arctan', '_x'], '__b'],
    replace: ['Tan', ['Negate', '__b']],
    id: 'solve.arctangent-unit',
    useVariations: true,
    condition: filter,
  },

  //
  // Hyperbolic equations
  //
  // sinh and tanh are bijective (tanh onto (−1, 1); out-of-range candidates
  // are dropped by `validateRoots`), so a single branch each. cosh is even, so
  // it needs both ±arcosh branches for a complete finite solution set.
  // This holds for a real unknown only (`hasRealUnknown()`): over the complex
  // numbers, sinh and cosh have the period `2πi` and tanh the period `πi`,
  // thus `sinh(x) = 0` has the roots `iπk` for each integer `k`, not only `0`.
  //

  // a·sinh(x) + b = 0  =>  x = arsinh(-b/a)
  {
    match: ['Add', ['Multiply', '__a', ['Sinh', '_x']], '__b'],
    replace: ['Arsinh', ['Divide', ['Negate', '__b'], '__a']],
    id: 'solve.hyperbolic-sine',
    useVariations: true,
    condition: (sub) =>
      filter(sub) && hasRealUnknown(sub) && !sub.__a.isSame(0),
  },

  // sinh(x) + b = 0  =>  x = arsinh(-b)
  {
    match: ['Add', ['Sinh', '_x'], '__b'],
    replace: ['Arsinh', ['Negate', '__b']],
    id: 'solve.hyperbolic-sine-unit',
    useVariations: true,
    condition: (sub) => filter(sub) && hasRealUnknown(sub),
  },

  // a·cosh(x) + b = 0  =>  x = arcosh(-b/a)  (positive branch)
  // Valid when -b/a ≥ 1 (the range of cosh over the reals)
  {
    match: ['Add', ['Multiply', '__a', ['Cosh', '_x']], '__b'],
    replace: [
      'If',
      ['GreaterEqual', ['Divide', ['Negate', '__b'], '__a'], 1],
      ['Arcosh', ['Divide', ['Negate', '__b'], '__a']],
    ],
    id: 'solve.hyperbolic-cosine',
    useVariations: true,
    condition: (sub) =>
      filter(sub) && hasRealUnknown(sub) && !sub.__a.isSame(0),
  },

  // Second solution for cosh: x = -arcosh(-b/a)  (since cosh(-x) = cosh(x))
  {
    match: ['Add', ['Multiply', '__a', ['Cosh', '_x']], '__b'],
    replace: [
      'If',
      ['GreaterEqual', ['Divide', ['Negate', '__b'], '__a'], 1],
      ['Negate', ['Arcosh', ['Divide', ['Negate', '__b'], '__a']]],
    ],
    id: 'solve.hyperbolic-cosine-negative-branch',
    useVariations: true,
    condition: (sub) =>
      filter(sub) && hasRealUnknown(sub) && !sub.__a.isSame(0),
  },

  // cosh(x) + b = 0  =>  x = arcosh(-b)  (positive branch)
  // Valid when -b ≥ 1 (the range of cosh over the reals)
  {
    match: ['Add', ['Cosh', '_x'], '__b'],
    replace: [
      'If',
      ['GreaterEqual', ['Negate', '__b'], 1],
      ['Arcosh', ['Negate', '__b']],
    ],
    id: 'solve.hyperbolic-cosine-unit',
    useVariations: true,
    condition: (sub) => filter(sub) && hasRealUnknown(sub),
  },

  // Second solution for cosh(x) + b = 0: x = -arcosh(-b)
  {
    match: ['Add', ['Cosh', '_x'], '__b'],
    replace: [
      'If',
      ['GreaterEqual', ['Negate', '__b'], 1],
      ['Negate', ['Arcosh', ['Negate', '__b']]],
    ],
    id: 'solve.hyperbolic-cosine-unit-negative-branch',
    useVariations: true,
    condition: (sub) => filter(sub) && hasRealUnknown(sub),
  },

  // a·tanh(x) + b = 0  =>  x = artanh(-b/a)
  // Valid when -1 < -b/a < 1 (the range of tanh over the reals; at ±1 the
  // "root" would be the ±∞ pole, not a solution)
  {
    match: ['Add', ['Multiply', '__a', ['Tanh', '_x']], '__b'],
    replace: [
      'If',
      ['Less', ['Abs', ['Divide', ['Negate', '__b'], '__a']], 1],
      ['Artanh', ['Divide', ['Negate', '__b'], '__a']],
    ],
    id: 'solve.hyperbolic-tangent',
    useVariations: true,
    condition: (sub) =>
      filter(sub) && hasRealUnknown(sub) && !sub.__a.isSame(0),
  },

  // tanh(x) + b = 0  =>  x = artanh(-b)
  {
    match: ['Add', ['Tanh', '_x'], '__b'],
    replace: [
      'If',
      ['Less', ['Abs', ['Negate', '__b']], 1],
      ['Artanh', ['Negate', '__b']],
    ],
    id: 'solve.hyperbolic-tangent-unit',
    useVariations: true,
    condition: (sub) => filter(sub) && hasRealUnknown(sub),
  },

  // a·sin(x) + b·cos(x) = 0  =>  tan(x) = -b/a  =>  x = arctan(-b/a)
  // Handles e.g. sin(x) = cos(x) (a = 1, b = -1 → arctan(1) = π/4). The two
  // standalone sin/cos rules above don't fire here because their constant term
  // `__b` would capture the other trig term, which contains `_x` (rejected by
  // `filter`).
  {
    match: [
      'Add',
      ['Multiply', '__a', ['Sin', '_x']],
      ['Multiply', '__b', ['Cos', '_x']],
    ],
    replace: ['Arctan', ['Divide', ['Negate', '__b'], '__a']],
    id: 'solve.sine-cosine-linear-combination',
    useVariations: true,
    condition: (sub) => filter(sub) && !sub.__a.isSame(0),
  },

  // Second root of a·sin(x) + b·cos(x) = 0: x = arctan(-b/a) + H, with H the
  // half turn in the angular unit of the engine. The roots of `tan(x) = -b/a`
  // are a half turn apart, but the period of the equation is a full turn:
  // `sin(x) = cos(x)` has the roots `π/4` and `5π/4` in one turn.
  {
    match: [
      'Add',
      ['Multiply', '__a', ['Sin', '_x']],
      ['Multiply', '__b', ['Cos', '_x']],
    ],
    replace: (expr: Expression, sub: BoxedSubstitution) => {
      const ce = expr.engine;
      return ce.function('Add', [
        ce.function('Arctan', [
          ce.function('Divide', [ce.function('Negate', [sub.__b]), sub.__a]),
        ]),
        halfTurnAngle(ce),
      ]);
    },
    id: 'solve.sine-cosine-linear-combination-second-branch',
    useVariations: true,
    condition: (sub) => filter(sub) && !sub.__a.isSame(0),
  },
];

// The built-in root templates above, by object identity. A matched template
// that is not one of these objects is a rule that the host added to
// `ce.solveRules`: its roots are the host's claim of a solution (see
// `stats.userRule` in `findUnivariateRoots()`). The identity of the object is
// used, not its id: a host can replace a built-in template with a copy that
// keeps the id (`{ ...rule, replace: … }`), and that copy can be wrong.
const BUILT_IN_SOLVE_RULES = new WeakSet<object>(
  UNIVARIATE_ROOTS.filter(
    (rule): rule is Exclude<Rule, string> => typeof rule !== 'string'
  )
);

// The ids of the built-in root templates. They are used only for a boxed
// rule whose source rule is not known (`hostSolveRules()`).
const BUILT_IN_SOLVE_RULE_IDS = new Set(
  UNIVARIATE_ROOTS.map((rule) =>
    typeof rule === 'object' && 'id' in rule ? rule.id : undefined
  ).filter((id): id is string => typeof id === 'string')
);

type SolveRuleSet = NonNullable<ReturnType<ComputeEngine['getRuleSet']>>;

// The built-in rules and the host rules of a boxed `solve-univariate` rule
// set, for each boxed rule set (see `hostSolveRules()`).
const SOLVE_RULE_PARTS = new WeakMap<
  SolveRuleSet,
  { builtIn: SolveRuleSet; host: SolveRuleSet }
>();

/**
 * Whether the host added root templates to `ce.solveRules`
 * (`hostSolveRules()`).
 */
export function hasHostSolveRules(ce: ComputeEngine): boolean {
  const rules = ce.getRuleSet('solve-univariate');
  return rules !== undefined && hostSolveRules(rules).host.rules.length > 0;
}

/**
 * The rules of the boxed rule set `rules` (the boxed `ce.solveRules`), in
 * two parts: the built-in root templates (`BUILT_IN_SOLVE_RULES`), and the
 * rules that the host added.
 *
 * A boxed rule is built in when the rule it was made from
 * (`sourceOfBoxedRule()`) is one of the built-in template objects. When that
 * rule is not known (a boxed rule that `boxRules()` did not make), the id
 * decides: a rule whose id is not the id of a built-in template is a host
 * rule. The result is kept for each boxed rule set: the engine makes a new
 * boxed rule set when `ce.solveRules` changes.
 */
function hostSolveRules(rules: SolveRuleSet): {
  builtIn: SolveRuleSet;
  host: SolveRuleSet;
} {
  let parts = SOLVE_RULE_PARTS.get(rules);
  if (parts !== undefined) return parts;
  const builtInRules: Array<SolveRuleSet['rules'][number]> = [];
  const hostRules: Array<SolveRuleSet['rules'][number]> = [];
  for (const rule of rules.rules) {
    const source = sourceOfBoxedRule(rule);
    const isBuiltIn =
      source !== undefined
        ? typeof source !== 'string' && BUILT_IN_SOLVE_RULES.has(source)
        : rule.id !== undefined && BUILT_IN_SOLVE_RULE_IDS.has(rule.id);
    (isBuiltIn ? builtInRules : hostRules).push(rule);
  }
  parts = { builtIn: { rules: builtInRules }, host: { rules: hostRules } };
  SOLVE_RULE_PARTS.set(rules, parts);
  return parts;
}

/**
 * The ids of the built-in root templates that read the exponent of a power
 * of the unknown as an integer degree: the quadratic templates match the
 * literal `Power(_x, 2)`. These templates are left out when the equation has
 * a float power of the unknown (`hasFloatPowerOfUnknown`).
 *
 * `solve.power-negative-root` is not in this list. It reads only the parity
 * of the exponent, and an integer-valued float exponent has a parity:
 * `(-2.0)^{100.0}` evaluates to `2^{100}`, thus `x^{100.0} = 2^{100}` has
 * the roots `2.0` and `-2.0`, as `x^2 = 4` has the roots `2` and `-2`.
 */
const DEGREE_TEMPLATE_IDS: ReadonlySet<string> = new Set([
  'solve.quadratic-no-constant-zero',
  'solve.quadratic-no-constant',
  'solve.quadratic-formula-positive',
  'solve.quadratic-formula-negative',
]);

/** The rule set `rules` without the templates whose ids are in `ids`. */
const WITHOUT_TEMPLATES = new WeakMap<
  ReadonlySet<string>,
  WeakMap<SolveRuleSet, SolveRuleSet>
>();
function withoutTemplates(
  rules: SolveRuleSet,
  ids: ReadonlySet<string>
): SolveRuleSet {
  let byRules = WITHOUT_TEMPLATES.get(ids);
  if (byRules === undefined) {
    byRules = new WeakMap();
    WITHOUT_TEMPLATES.set(ids, byRules);
  }
  let result = byRules.get(rules);
  if (result === undefined) {
    result = {
      rules: rules.rules.filter(
        (rule) => rule.id === undefined || !ids.has(rule.id)
      ),
    };
    byRules.set(rules, result);
  }
  return result;
}

/**
 * Whether `expr` has a power whose base contains the unknown `_x` and whose
 * exponent is a float, such as `x^{2.0}`, `x^{2.5}` or `(x + 1)^{2.0}`.
 *
 * An integer-valued float exponent of the equation as it was given is
 * changed to an integer before the templates are matched
 * (`withExactIntegerExponents()`): `x^{2.0} + 3x + 2 = 0` is solved as
 * `x^2 + 3x + 2 = 0`, and its roots are changed to floats. Such an exponent
 * can still come from a step of the solver (clearing the denominator of
 * `x^{-0.5}` gives `x^{0.0}`), or be larger than `MAX_FLOAT_DEGREE` in an
 * equation that is not a pure power of the unknown. The
 * pattern matcher compares number literals by value: without this test, the
 * literal `2` of the quadratic templates matches the float `2.0`, and the
 * templates give exact roots for an equation that has a float.
 * The general power template `solve.power` does not read a degree and is
 * kept: its root `(-b/a)^(1/n)` is a float for a float `n`. The template
 * `solve.power-negative-root` is kept too: it reads only the parity of `n`.
 */
function hasFloatPowerOfUnknown(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (
    expr.operator === 'Power' &&
    expr.op1.has('_x') &&
    isNumber(expr.op2) &&
    !expr.op2.isExact
  )
    return true;
  return expr.ops.some((op) => hasFloatPowerOfUnknown(op));
}

/**
 * The largest degree of a polynomial whose roots are found numerically
 * (`numericPolynomialRoots()`), when it has no closed form. The Aberth
 * iteration takes about 25 ms at the degree 1000, but the check of each root
 * against the equation and the comparison of each pair of roots take a time
 * that grows as the square of the degree: `x^{1000} + x = 2` takes about
 * 0.8 s, `x^{2000} + x = 2` about 2.7 s.
 */
const MAX_NUMERIC_DEGREE = 1000;

/**
 * The largest product of the degree and the number of terms of a polynomial
 * whose roots are found numerically. The check of each root evaluates each
 * term of the equation: a polynomial of degree 100 with 101 terms takes
 * about 0.6 s, of degree 200 with 201 terms about 2.7 s, of degree 1000 with
 * 10 terms about 1.3 s.
 */
const MAX_NUMERIC_ROOT_WORK = 10000;

/**
 * The largest absolute value of an integer-valued float exponent that
 * `withExactIntegerExponents()` changes to an integer, by default: the
 * largest degree of the numeric polynomial root finder. A larger float
 * exponent is left to the float-exponent strategies, which give no answer
 * for such a polynomial (`x^{1001.0} + x = 2`).
 */
const MAX_FLOAT_DEGREE = MAX_NUMERIC_DEGREE;

/**
 * The largest degree `n` of a pure power of the unknown, `k·xⁿ + c = 0`,
 * whose `n` roots are given (`nthRoots()`). The direct formula takes about
 * 0.45 ms for each root: `x^{10000} = 2` takes about 4.5 s, and
 * `x^{100000} = 2` took about one minute before this limit. Above it, the
 * equation is not solved, except for an unknown declared real, which has at
 * most two real roots whatever the degree.
 */
const MAX_POWER_DEGREE = 10000;

/**
 * `expr` with each power whose base contains the unknown `x` and whose
 * exponent is an integer-valued float (`x^{2.0}`, `(x + 1)^{-3.0}`) written
 * with the exact integer exponent (`x^2`, `(x + 1)^{-3}`). Returns `null`
 * when `expr` has no such power.
 *
 * The two equations have the same roots: for an integer `n`, the principal
 * value of `z^{n.0}` is `z^n` for each complex `z`. Thus the polynomial
 * steps and the root templates read `2.0` as the degree `2`:
 * `x^{2.0} + 3x + 2 = 0` is the quadratic `x^2 + 3x + 2 = 0`. A float
 * exponent that is not an integer (`x^{2.5}`) is not changed, and an
 * exponent larger than `maxDegree` is not changed. The exponent
 * `0.0` is not changed: `x^{0.0}` is the float `1` for a finite `x` only,
 * and the power keeps that condition.
 * @internal exported for the polynomial test of `Solve` over a domain
 * (`solve-domain.ts`).
 */
export function withExactIntegerExponents(
  expr: Expression,
  x: string,
  maxDegree = MAX_FLOAT_DEGREE
): Expression | null {
  if (!isFunction(expr) || !expr.has(x)) return null;
  const ce = expr.engine;
  let changed = false;
  const ops = expr.ops.map((op) => {
    const result = withExactIntegerExponents(op, x, maxDegree);
    if (result === null) return op;
    changed = true;
    return result;
  });
  if (expr.operator === 'Power' && ops[0].has(x)) {
    const n = ops[1];
    if (
      isNumber(n) &&
      !n.isExact &&
      n.im === 0 &&
      Number.isInteger(n.re) &&
      n.re !== 0 &&
      Math.abs(n.re) <= maxDegree &&
      n.isInteger === true
    ) {
      ops[1] = ce.number(n.re);
      changed = true;
    }
  }
  return changed ? ce.function(expr.operator, ops) : null;
}

/**
 * The root `root` as a float. The roots of an equation that has a float
 * exponent are floats (`x^{2.0} + 3x + 2 = 0` gives `-1.0` and `-2.0`), as
 * the float operands of an operation give a float result. `.N()` keeps an
 * exact integer exact (`2` stays `2`), thus such a value is changed to the
 * float with the same value. A root that has a parameter keeps it, with
 * float coefficients.
 */
function floatRoot(root: Expression): Expression {
  const ce = root.engine;
  const restriction = restrictionParts(root);
  if (restriction !== undefined)
    return ce.function('If', [
      restriction.condition,
      floatRoot(restriction.value),
    ]);
  const value = root.N();
  if (!isNumber(value) || !value.isExact) return value;
  const re = value.bignumRe ?? value.re;
  if (value.im === 0) return ce.number(ce._inexactNumericValue(re));
  return ce.number(
    ce._inexactNumericValue({ re, im: value.bignumIm ?? value.im })
  );
}

/**
 * Clear *symbolic* denominators from an Add expression by multiplying through
 * by the LCM of those denominators. For example, `F - 3x/h` becomes `F*h - 3x`.
 *
 * This transformation preserves the roots of the equation (assuming denominators
 * are non-zero) and allows the solve rules to match expressions that would
 * otherwise have nested Divide operators.
 *
 * Also handles the case where the variable is in the denominator (e.g., `a/x - b`
 * becomes `a - bx` after multiplying by x).
 *
 * Exact **numeric-literal** denominators (integer/rational constants, e.g. the
 * `10` in `1/10`) are deliberately NOT cleared: rational coefficients are
 * already handled natively by the solve templates (leading-coefficient
 * wildcards + `useVariations`) and the polynomial machinery, so rescaling by a
 * pure number buys nothing — and it would flatten the product-inner LambertW
 * shape `Add(Multiply(_x, Exp(_x)), __b)` (scaling `x·eˣ + 1/10` to
 * `10·x·eˣ + 1` collapses the two products into one commutative Multiply the
 * matcher can't invert). Symbolic denominators (`h`, `x+2`, `x`, …) keep the
 * original behavior exactly.
 */
function clearDenominators(expr: Expression, x: string): Expression {
  if (!isFunction(expr, 'Add')) return expr;

  // The numerator and the denominator of a term. `numeratorDenominator` does
  // not split the quotient `1/x^2` when `x` is declared `any`, because its
  // value can be a matrix. The unknown of an equation is a number, so a
  // quotient by an expression of the unknown is split here.
  const split = (term: Expression): [Expression, Expression] => {
    if (isFunction(term, 'Negate')) {
      const [num, denom] = split(term.op1);
      return [num.neg(), denom];
    }
    if (
      isFunction(term, 'Divide') &&
      isLibraryOperator(term, 'Divide') &&
      term.op2.has(x)
    )
      return [term.op1, term.op2];
    return term.numeratorDenominator;
  };

  const ops = expr.ops;
  if (ops.length === 0) return expr;

  // Collect all non-trivial denominators. A denominator of the form `1^a`
  // is trivially 1 (e.g. `.denominator` of `e^x` is `1^x`): multiplying
  // through by it would needlessly mangle the expression (e.g. `e^x - 5`
  // would become `1^x e^x - 5·1^x`, which no root template matches).
  // Exact numeric-literal denominators are skipped (see the doc comment).
  const denominators = ops
    .map((op) => split(op)[1])
    .filter(
      (d) =>
        !d.isSame(1) &&
        !(isFunction(d, 'Power') && d.op1.isSame(1)) &&
        !(isNumber(d) && d.isExact)
    );

  if (denominators.length === 0) return expr;

  // Build LCM by collecting unique denominator factors
  // This avoids multiplying by the same factor twice
  const lcmFactors: Expression[] = [];

  for (const denom of denominators) {
    // Check if this denominator (or an equivalent) is already in our factors
    let isDuplicate = false;
    for (const existing of lcmFactors) {
      // Check if they're the same expression
      if (denom.isSame(existing)) {
        isDuplicate = true;
        break;
      }
      // Check if one is a symbol and the other contains it (partial match)
      // This handles cases like h and h appearing multiple times
      if (
        isSymbol(denom) &&
        isSymbol(existing) &&
        denom.symbol === existing.symbol
      ) {
        isDuplicate = true;
        break;
      }
    }

    if (!isDuplicate) {
      lcmFactors.push(denom);
    }
  }

  // Compute the LCM as the product of unique factors
  let lcm = lcmFactors[0];
  for (let i = 1; i < lcmFactors.length; i++) {
    lcm = lcm.mul(lcmFactors[i]);
  }

  // Multiply each term by the LCM individually and simplify. Multiplying the
  // whole Add at once distributes the LCM into each term and expands the
  // numerator (e.g. `2x·(x+2)` → `2x²+4x`), which then fails to cancel against
  // the denominator during simplify. Per-term multiplication lets each
  // `p(x)/q(x) · lcm` cancel cleanly (e.g. `2x/(x+2) − 1` → `x − 2`).
  // The product of `1/x^2` and `x^2` does not cancel when `x` is declared
  // `any`: such a term is its numerator times the other factors of the LCM.
  const clearedOps = ops.map((op) => {
    const [num, denom] = split(op);
    if (denom.isSame(op.denominator)) return op.mul(lcm).simplify();
    return lcmFactors
      .filter((factor) => !factor.isSame(denom))
      .reduce((product, factor) => product.mul(factor), num)
      .simplify();
  });
  return expr.engine.function('Add', clearedOps).simplify();
}

/**
 * Transform sqrt equations of the form √(f(x)) = g(x) into polynomial form.
 *
 * Pattern 2: √(ax+b) = cx+d
 * - Squaring both sides: ax+b = (cx+d)²
 * - Expanding: ax+b = c²x² + 2cdx + d²
 * - Rearranging: c²x² + (2cd-a)x + (d²-b) = 0
 *
 * This handles equations like:
 * - √(x+1) = x        → x² - x - 1 = 0
 * - √(2x+3) = x - 1   → x² - 4x - 2 = 0
 * - √x = x - 2        → x² - 5x + 4 = 0
 *
 * Returns the transformed expression if a sqrt-linear pattern is found,
 * otherwise returns the original expression unchanged.
 *
 * Note: Squaring can introduce extraneous roots. The caller should validate
 * roots against the original equation using validateRoots().
 */
function transformSqrtLinearEquation(
  expr: Expression,
  variable: string
): Expression {
  if (!isFunction(expr, 'Add')) return expr;

  const ce = expr.engine;
  const ops = expr.ops;
  if (ops.length === 0) return expr;

  // Find the sqrt term(s) in the expression
  let sqrtTerm: Expression | null = null;
  let sqrtIndex = -1;

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    // Check for Sqrt(...)
    if (op.operator === 'Sqrt') {
      sqrtTerm = op;
      sqrtIndex = i;
      break;
    }
    // Check for coefficient * Sqrt(...) like 2*sqrt(x)
    if (isFunction(op, 'Multiply')) {
      for (const factor of op.ops) {
        if (factor.operator === 'Sqrt') {
          // This is a more complex case (a*√f(x) + g(x) = 0)
          // For now, only handle the simple case √f(x) + g(x) = 0
          // The coefficient case is already handled by existing rules
          break;
        }
      }
    }
  }

  // No sqrt term found
  if (!sqrtTerm || sqrtIndex < 0) return expr;

  // Get the argument inside the sqrt
  if (!isFunction(sqrtTerm)) return expr;
  const sqrtArg = sqrtTerm.op1;
  if (!sqrtArg) return expr;

  // Check if the sqrt argument contains the variable
  if (!sqrtArg.has(variable)) return expr;

  // Collect all non-sqrt terms: these form g(x) where √f(x) + g(x) = 0
  // So √f(x) = -g(x), and we square to get f(x) = g(x)²
  const nonSqrtTerms = ops.filter((_, i) => i !== sqrtIndex);

  if (nonSqrtTerms.length === 0) return expr;

  // g(x) = -(sum of non-sqrt terms), since √f(x) + g(x) = 0 means √f(x) = -g(x)
  let gExpr: Expression;
  if (nonSqrtTerms.length === 1) {
    gExpr = nonSqrtTerms[0].neg();
  } else {
    gExpr = ce.function('Add', nonSqrtTerms).neg();
  }

  // Check that g(x) is linear or polynomial in the variable
  // (We want to avoid cases where g(x) itself contains sqrt terms)
  if (gExpr.has('Sqrt')) return expr;

  // Transform: √f(x) = -g(x) becomes f(x) = g(x)²
  // So the new equation is: f(x) - g(x)² = 0
  const gSquared = gExpr.mul(gExpr);
  const transformed = sqrtArg.sub(gSquared).simplify();

  return transformed;
}

/**
 * Eliminate a single square root with an arbitrary (possibly non-constant)
 * coefficient. Writes the equation `expr = 0` as `A(x)·√R(x) + B(x) = 0` — where
 * `√R` is the unique x-dependent square root — and squares the isolated radical
 * to the sqrt-free equation `A(x)²·R(x) − B(x)² = 0`.
 *
 * This generalizes `transformSqrtLinearEquation` (which only handles a bare
 * `√f + g`) to forms like `x·√(x²+1) − 1 = 0 → x²(x²+1) − 1 = 0`. Squaring can
 * introduce extraneous roots; those are removed by `validateRoots()` against the
 * original equation.
 *
 * Returns the roots of the resulting sqrt-free equation (to be validated by the
 * caller against the original), or `null` when `expr` does not contain exactly
 * one distinct x-dependent square root, contains another radical of x, or is not
 * a polynomial in that root.
 */
function solveSingleSqrtEquation(
  expr: Expression,
  variable: string,
  trace?: RuleSteps,
  stats?: RootStats
): ReadonlyArray<Expression> | null {
  const ce = expr.engine;

  // Collect the distinct x-dependent radicals. Bail on anything other than a
  // single `Sqrt` (a second sqrt is the two-sqrt case; `Root` is unhandled).
  const sqrtKeys = new Set<string>();
  let sqrtTerm: Expression | undefined;
  let radicand: Expression | undefined;
  let otherRadical = false;
  const scan = (node: Expression): void => {
    if (!node.has(variable)) return;
    if (isFunction(node, 'Sqrt')) {
      const key = node.toString();
      if (!sqrtKeys.has(key)) {
        sqrtKeys.add(key);
        sqrtTerm = node;
        radicand = node.op1;
      }
      return; // the radicand's inner variable is fine — don't recurse
    }
    if (isFunction(node, 'Root')) {
      otherRadical = true;
      return;
    }
    if (isFunction(node)) for (const op of node.ops!) scan(op);
  };
  scan(expr);
  if (
    otherRadical ||
    sqrtKeys.size !== 1 ||
    sqrtTerm === undefined ||
    radicand === undefined
  )
    return null;

  // Substitute a fresh symbol t for √R, then read off the polynomial in t.
  // `t` is declared in a new scope (see `temporaryUnknownName()`).
  const tName = temporaryUnknownName(expr, variable, [
    't',
    'u',
    'w',
    's',
    'v',
    'y',
    'z',
  ]);
  if (tName === undefined) return null;
  const sqrtTermNode: Expression = sqrtTerm;
  let coeffs: Expression[] | null;
  ce.pushScope();
  try {
    ce.declare(tName, 'unknown');
    const t = ce.symbol(tName);
    const substitute = (node: Expression): Expression => {
      if (node.isSame(sqrtTermNode)) return t;
      if (isFunction(node)) {
        const ops = node.ops.map(substitute);
        // Nothing below this node was substituted: reuse it rather than
        // re-canonicalizing an unchanged subtree.
        if (ops.every((x, i) => x === node.ops![i])) return node;
        return ce.function(node.operator, ops);
      }
      return node;
    };
    coeffs = getPolynomialCoefficients(substitute(expr), tName);
  } finally {
    ce.popScope();
  }
  if (coeffs === null) return null;

  // Split into the part multiplying √R (odd powers of t) and the rest (even
  // powers), reducing t² → R: A = Σ c_{2k+1}·Rᵏ, B = Σ c_{2k}·Rᵏ.
  let a: Expression = ce.Zero;
  let b: Expression = ce.Zero;
  let rPow: Expression = ce.One; // Rᵏ
  for (let k = 0; 2 * k < coeffs.length; k++) {
    b = b.add(coeffs[2 * k].mul(rPow));
    if (2 * k + 1 < coeffs.length) a = a.add(coeffs[2 * k + 1].mul(rPow));
    rPow = rPow.mul(radicand);
  }

  // A·√R + B = 0  ⟹  A²·R = B²  ⟹  A²·R − B² = 0
  const squared = a.mul(a).mul(radicand).sub(b.mul(b));
  if (squared.has(tName)) return null; // safety: substitution incomplete
  if (squared.has(variable) === false) return null;
  // Solve the sqrt-free polynomial; extraneous roots from squaring are removed
  // by the caller's validation against the original equation.
  const sqrtFree = squared.simplify();
  traceStep(trace, 'solve.square-both-sides', asEquation(sqrtFree, variable));
  const child = childStats();
  const roots = realRootsOfSquaredEquation(
    ce,
    variable,
    stepUnivariateRoots(sqrtFree, variable, 0, undefined, child)
  );
  if (roots.length > 0) adoptChildStats(stats, child);
  return roots;
}

/**
 * The roots of a polynomial that squaring gave, without the roots that are
 * decided not real. A polynomial equation gives all its roots, the complex
 * ones included; every other equation gives its real solutions only (see
 * `cortexjs.io/docs/compute-engine/85-reference-core.md`, `Solve`). `x·√(x² + 1) = 1` is squared into
 * `x⁴ + x² − 1 = 0`, whose root `−√((−1 − √5)/2)` is a root of the original
 * equation over the complex numbers (`−1.27i·0.79i = 1`), but not a real
 * solution: the check against the original equation keeps it, thus it is
 * removed here. A root whose realness is not decided (`isRealRoot()`) is
 * kept. When the unknown can take a value that is not real
 * (`isComplexUnknown()`), every root is kept.
 */
function realRootsOfSquaredEquation(
  ce: ComputeEngine,
  x: string,
  roots: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  if (isComplexUnknown(ce, x)) return roots;
  return roots.filter(
    (root) => isRealRoot(restrictionParts(root)?.value ?? root) !== false
  );
}

/**
 * For a single-sqrt equation `A·√R(x) + B = 0` whose coefficients `A`, `B` are
 * free of `x` (A ≠ 0) — the `√(u(x)) = rhs` and `k·√u = rhs` shapes with an
 * x-free RHS — return the non-negativity guard `0 ≤ −B/A`. Isolating gives
 * `√R = −B/A`, and a square root is non-negative, so a real root exists only
 * where `−B/A ≥ 0`. The caller wraps each squared-equation root in this guard
 * through `conditionalValue`: a *numeric* RHS is decidable (the guard collapses
 * to the bare root or prunes it — today's behavior byte-for-byte), a symbolic
 * RHS yields `If(0 ≤ −B/A, root)`.
 *
 * Returns null for any other shape (x-dependent coefficient — the two-sqrt and
 * `A(x)·√R` cases — multiple or other radicals, or no radical), so the guard is
 * attached only for this scoped case.
 */
function sqrtEquationRhsGuard(
  expr: Expression,
  variable: string
): Expression | null {
  const ce = expr.engine;

  // Exactly one distinct x-dependent `Sqrt`, and no other radical of x.
  const sqrtKeys = new Set<string>();
  let sqrtTerm: Expression | undefined;
  let otherRadical = false;
  const scan = (node: Expression): void => {
    if (!node.has(variable)) return;
    if (isFunction(node, 'Sqrt')) {
      const key = node.toString();
      if (!sqrtKeys.has(key)) {
        sqrtKeys.add(key);
        sqrtTerm = node;
      }
      return; // the radicand's inner variable is fine — don't recurse
    }
    if (isFunction(node, 'Root')) {
      otherRadical = true;
      return;
    }
    if (isFunction(node)) for (const op of node.ops!) scan(op);
  };
  scan(expr);
  if (otherRadical || sqrtKeys.size !== 1 || sqrtTerm === undefined)
    return null;

  // Substitute a fresh symbol t for √R and require the linear-in-√R shape
  // `A·t + B` (the radical appears to the first power only). `t` is declared
  // in a new scope (see `temporaryUnknownName()`).
  const tName = temporaryUnknownName(expr, variable, [
    't',
    'u',
    'w',
    's',
    'v',
    'y',
    'z',
  ]);
  if (tName === undefined) return null;
  const sqrtTermNode: Expression = sqrtTerm;
  let coeffs: Expression[] | null;
  ce.pushScope();
  try {
    ce.declare(tName, 'unknown');
    const t = ce.symbol(tName);
    const substitute = (node: Expression): Expression => {
      if (node.isSame(sqrtTermNode)) return t;
      if (isFunction(node)) {
        const ops = node.ops.map(substitute);
        // Nothing below this node was substituted: reuse it rather than
        // re-canonicalizing an unchanged subtree.
        if (ops.every((x, i) => x === node.ops![i])) return node;
        return ce.function(node.operator, ops);
      }
      return node;
    };
    coeffs = getPolynomialCoefficients(substitute(expr), tName);
  } finally {
    ce.popScope();
  }
  if (coeffs === null || coeffs.length !== 2) return null;
  const b = coeffs[0];
  const a = coeffs[1];
  if (a.isSame(0) || a.has(variable) || b.has(variable)) return null;

  // √R = −B/A must be non-negative for a real root.
  const rhs = b.neg().div(a).simplify();

  // For a constant `rhs` that is not real (`√x = i`), `0 ≤ rhs` is not a
  // comparison of two real numbers, and it is never decided. Decide it from
  // the range of the principal square root instead: the values with a
  // positive real part, and the values `i·t` with a real `t ≥ 0`. Thus
  // `√x = i` has the root `-1` (`√(-1) = i`), and `√x = -i` has no root.
  if (rhs.isExtendedReal === false && rhs.unknowns.length === 0) {
    const re = ce.function('Real', [rhs]).evaluate();
    const im = ce.function('Imaginary', [rhs]).evaluate();
    const reIsZero = isNumber(re) && re.isSame(0);
    if (re.isPositive === true || (reIsZero && im.isNonNegative === true))
      return ce.True;
    if (re.isNegative === true || (reIsZero && im.isNegative === true))
      return ce.False;
  }
  return ce.function('LessEqual', [ce.Zero, rhs]);
}

/**
 * Detect and solve equations with two sqrt terms: √(f(x)) + √(g(x)) = e
 *
 * Pattern 3: √(ax + b) + √(cx + d) = e
 * Algorithm (double squaring):
 * 1. Isolate one sqrt: √(f(x)) = e - √(g(x))
 * 2. Square: f(x) = e² - 2e√(g(x)) + g(x)
 * 3. Isolate remaining sqrt: f(x) - e² - g(x) = -2e√(g(x))
 * 4. Square again: (f(x) - e² - g(x))² = 4e²·g(x)
 * 5. Expand: polynomial equation in x
 * 6. Solve and validate roots against original equation
 *
 * Returns solutions for x, or null if pattern not detected.
 */
function solveTwoSqrtEquation(
  expr: Expression,
  variable: string,
  trace?: RuleSteps,
  stats?: RootStats
): Expression[] | null {
  if (!isFunction(expr, 'Add')) return null;

  const ce = expr.engine;
  const ops = expr.ops;
  if (ops.length < 2) return null;

  // Find all sqrt terms in the expression
  const sqrtTerms: {
    term: Expression;
    arg: Expression;
    index: number;
  }[] = [];

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];

    // Check for Sqrt(...)
    if (isFunction(op, 'Sqrt') && op.op1) {
      sqrtTerms.push({ term: op, arg: op.op1, index: i });
      continue;
    }

    // Check for Negate(Sqrt(...))
    if (
      isFunction(op, 'Negate') &&
      isFunction(op.op1) &&
      op.op1.operator === 'Sqrt' &&
      isFunction(op.op1) &&
      op.op1.op1
    ) {
      sqrtTerms.push({ term: op, arg: op.op1.op1, index: i });
      continue;
    }

    // Check for coefficient * Sqrt(...)
    if (isFunction(op, 'Multiply')) {
      for (const factor of op.ops) {
        if (isFunction(factor, 'Sqrt') && factor.op1) {
          sqrtTerms.push({ term: op, arg: factor.op1, index: i });
          break;
        }
      }
    }
  }

  // Need exactly 2 sqrt terms for this pattern
  if (sqrtTerms.length !== 2) return null;

  // Both sqrt args must contain the variable
  if (!sqrtTerms[0].arg.has(variable) || !sqrtTerms[1].arg.has(variable)) {
    return null;
  }

  // Collect non-sqrt terms (the constant e, possibly negated)
  const sqrtIndices = new Set(sqrtTerms.map((s) => s.index));
  const nonSqrtTerms = ops.filter((_, i) => !sqrtIndices.has(i));

  // The constant term e (from √f + √g + (-e) = 0, so e = -(non-sqrt terms))
  let eExpr: Expression;
  if (nonSqrtTerms.length === 0) {
    // √f + √g = 0 case - only works if both are 0
    return null;
  } else if (nonSqrtTerms.length === 1) {
    eExpr = nonSqrtTerms[0].neg();
  } else {
    eExpr = ce.function('Add', nonSqrtTerms).neg();
  }

  // e should be a constant (not contain the variable)
  if (eExpr.has(variable)) return null;

  // Get f(x) and g(x) from the sqrt arguments
  const fExpr = sqrtTerms[0].arg;
  const gExpr = sqrtTerms[1].arg;

  // Check that the sqrt terms are simple (coefficient 1 or -1)
  // For now, handle: √f + √g = e or √f - √g = e or -√f + √g = e
  // The sign of a term `±√u`, or `undefined` when its coefficient is not known
  // to be 1 or -1: the squared equation is then not that of this equation.
  const signOf = (term: Expression): 1 | -1 | undefined => {
    if (!isFunction(term, 'Multiply'))
      return term.operator === 'Negate' ? -1 : 1;
    const root = term.ops.findIndex((o) => isFunction(o, 'Sqrt'));
    const coef = withConstantValues(
      ce.function(
        'Multiply',
        term.ops.filter((_, i) => i !== root)
      )
    );
    if (!isDecisiveCheck(coef)) return undefined;
    const value = coef.N();
    if (value.isSame(1)) return 1;
    return value.isSame(-1) ? -1 : undefined;
  };
  const fSign = signOf(sqrtTerms[0].term);
  const gSign = signOf(sqrtTerms[1].term);
  if (fSign === undefined || gSign === undefined) return null;

  // We have: fSign·√f + gSign·√g = e
  // Rearrange to isolate one sqrt: fSign·√f = e - gSign·√g
  // For simplicity, assume fSign = 1: √f = e - gSign·√g

  if (fSign !== 1) {
    // Swap f and g to get the positive one on the left
    if (gSign === 1) {
      // Use g on the left: √g = e - fSign·√f
      // For now, just swap the variables
      return solveTwoSqrtEquationCore(
        ce,
        gExpr,
        fExpr,
        eExpr,
        fSign,
        variable,
        trace,
        stats
      );
    }
    // Both negative: -√f - √g = e, i.e., √f + √g = -e
    // This only has solutions if -e ≥ 0 and both sqrts can equal parts of it
    return null;
  }

  return solveTwoSqrtEquationCore(
    ce,
    fExpr,
    gExpr,
    eExpr,
    gSign,
    variable,
    trace,
    stats
  );
}

/**
 * The condition for a root of the twice-squared equation of
 * `√f + s·√g = e` (`s` is `sign`, 1 or -1) to be a real root of that
 * equation. `f` and `g` are the values of the radicands at the root.
 *
 * The squared equation is also `(e² - f - g)² = 4·f·g`, thus
 * `e² - f - g = ±2·√f·√g`, and the sign must be `s`:
 * - `s = 1`: `f + g ≤ e²`. Then `√f + √g = ±e`, and `e` is not negative.
 * - `s = -1`: `e² ≤ f + g`. Then `√f - √g = ±e`, and `f - g` has the sign of
 *   `e`.
 *
 * For `s = 1`, `e = 0` satisfies the two conditions when `f = g` is negative,
 * and `√f + √g` is then not 0. Thus `e` can be 0 only when `f + g` is then 0:
 * its value there is read when `e` is a symbol. When it is not known, `f + g`
 * must also be non-negative.
 *
 * The conditions do not divide by `e`: `√x - √(1 - x) = c` has the root `1/2`
 * when `c` is 0.
 */
function twoSqrtRootGuard(
  f: Expression,
  g: Expression,
  e: Expression,
  sign: 1 | -1
): Expression {
  const ce = f.engine;
  const sum = f.add(g).simplify();
  const excess = e.mul(e).sub(sum).simplify();
  if (sign === 1) {
    let order = 'LessEqual';
    const conditions: Expression[] = [];
    if (e.isPositive !== true && sum.isNonNegative !== true) {
      const sumAtZero = isSymbol(e)
        ? sum.subs({ [e.symbol]: 0 }).canonical.evaluate()
        : sum;
      if (!isNumber(sumAtZero))
        conditions.push(ce.function('LessEqual', [ce.Zero, sum]));
      else if (!sumAtZero.isSame(0)) order = 'Less';
    }
    return ce.function('And', [
      ce.function(order, [ce.Zero, e]),
      ...conditions,
      ce.function('LessEqual', [ce.Zero, excess]),
    ]);
  }

  let difference = f.sub(g);
  if (e.isNegative === true) difference = difference.neg();
  else if (e.isPositive !== true) difference = difference.mul(e);
  return ce.function('And', [
    ce.function('LessEqual', [ce.Zero, excess.neg().simplify()]),
    ce.function('LessEqual', [ce.Zero, difference.simplify()]),
  ]);
}

/**
 * Core solver for √f = e - sign·√g (after isolating one sqrt)
 */
function solveTwoSqrtEquationCore(
  ce: ComputeEngine,
  fExpr: Expression,
  gExpr: Expression,
  eExpr: Expression,
  gSign: 1 | -1,
  variable: string,
  trace?: RuleSteps,
  stats?: RootStats
): Expression[] | null {
  // We have: √f = e - gSign·√g
  // Square both sides: f = e² - 2·e·gSign·√g + g
  // Rearrange: f - e² - g = -2·e·gSign·√g
  // Square again: (f - e² - g)² = 4·e²·g

  const eSquared = eExpr.mul(eExpr);

  // Left side after first squaring and rearranging: f - e² - g
  const leftSide = fExpr.sub(eSquared).sub(gExpr).simplify();

  // Right side: 4·e²·g
  const four = ce.number(4);
  const rightSide = four.mul(eSquared).mul(gExpr).simplify();

  // Square the left side: (f - e² - g)²
  const leftSquared = leftSide.mul(leftSide).simplify();

  // Final equation: (f - e² - g)² - 4·e²·g = 0
  const finalEquation = leftSquared.sub(rightSide).simplify();
  traceStep(
    trace,
    'solve.square-both-sides',
    asEquation(finalEquation, variable)
  );

  // Solve the polynomial equation
  const child = childStats();
  const solutions = stepUnivariateRoots(
    finalEquation,
    variable,
    0,
    undefined,
    child
  );

  if (solutions.length === 0) return null;
  traceStep(
    trace,
    'solve.candidates',
    rootsAsEquations(ce, variable, solutions)
  );

  // Validate solutions against original constraints:
  // 1. f(x) ≥ 0 (for √f to be real)
  // 2. g(x) ≥ 0 (for √g to be real)
  // 3. e - gSign·√g ≥ 0 (for √f = e - gSign·√g, the RHS must be non-negative)
  // 4. The actual equation √f + gSign·√g = e holds
  // When the difference of the two sides is not a number (the equation has a
  // parameter), the root is given with the condition of `twoSqrtRootGuard()`.

  const validSolutions: Expression[] = [];
  const rejected: Expression[] = [];

  for (const sol of solutions) {
    // Substitute into f and g. A candidate can have a condition of its own.
    const restriction = restrictionParts(sol);
    const root = restriction?.value ?? sol;
    const at = { [variable]: withConstantValues(root) };
    const fAt = withConstantValues(fExpr).subs(at).canonical;
    const gAt = withConstantValues(gExpr).subs(at).canonical;
    const eAt = withConstantValues(eExpr);
    if (![fAt, gAt, eAt].every((e) => isDecisiveCheck(e))) {
      rejected.push(sol);
      child.undecided = true;
      continue;
    }
    const fVal = fAt.N();
    const gVal = gAt.N();

    // Check f ≥ 0 and g ≥ 0
    if (fVal.isNegative || gVal.isNegative) {
      rejected.push(sol);
      continue;
    }

    // Check the original equation: √f + gSign·√g = e
    const sqrtF = fVal.sqrt();
    const sqrtG = gVal.sqrt();
    const lhs = gSign === 1 ? sqrtF.add(sqrtG) : sqrtF.sub(sqrtG);

    // Check if lhs ≈ e
    const diff = lhs.sub(eAt.N()).abs().N();
    const diffReal = numericApproximation(numericValue(diff));
    if (diffReal !== undefined) {
      if (diffReal < 1e-9) validSolutions.push(sol);
      else rejected.push(sol);
      continue;
    }

    // The condition orders real numbers: it does not apply to an `e` that is
    // known not to be real.
    if (eAt.isExtendedReal === false) {
      rejected.push(sol);
      child.undecided = true;
      continue;
    }

    let guard = twoSqrtRootGuard(fAt, gAt, eAt, gSign);
    if (restriction !== undefined)
      guard = ce.function('And', [restriction.condition, guard]);
    const guarded = conditionalRoot(ce, root, guard);
    if (guarded !== null) validSolutions.push(guarded);
    else rejected.push(sol);
  }

  if (trace && rejected.length > 0) {
    traceStep(
      trace,
      'solve.validate-roots',
      rootsAsEquations(ce, variable, rejected)
    );
  }

  if (validSolutions.length === 0) return null;
  adoptChildStats(stats, child);
  return validSolutions;
}

/**
 * Detect and solve nested sqrt equations of the form √(f(x, √x)) = a.
 *
 * Pattern 4: √(x + √x) = a (or similar with √x inside outer sqrt)
 * - Use substitution u = √x, so x = u²
 * - √(u² + u) = a becomes u² + u = a² (after squaring)
 * - Solve quadratic for u, then x = u² for valid u ≥ 0
 *
 * Returns the solutions for x, or null if pattern not detected.
 */
function solveNestedSqrtEquation(
  expr: Expression,
  variable: string,
  trace?: RuleSteps,
  stats?: RootStats
): Expression[] | null {
  if (!isFunction(expr, 'Add')) return null;

  const ce = expr.engine;
  const ops = expr.ops;
  if (ops.length === 0) return null;

  // Find the outer sqrt term
  let outerSqrt: Expression | null = null;
  let sqrtIndex = -1;

  for (let i = 0; i < ops.length; i++) {
    if (ops[i].operator === 'Sqrt') {
      outerSqrt = ops[i];
      sqrtIndex = i;
      break;
    }
  }

  if (!outerSqrt || sqrtIndex < 0 || !isFunction(outerSqrt)) return null;

  // Get the argument of the outer sqrt
  const outerArg = outerSqrt.op1;
  if (!outerArg) return null;

  // Check if the outer sqrt argument contains an inner √x (Sqrt of just the variable)
  // Pattern: √(... + √x + ...) or √(... + a*√x + ...)
  // Note: we only need to detect the presence of √x — the coefficient is handled
  // implicitly by the replace+subs substitution below.
  let hasInnerSqrtX = false;

  if (isFunction(outerArg, 'Add')) {
    for (const term of outerArg.ops) {
      // Check for √x directly
      if (isFunction(term, 'Sqrt') && isSymbol(term.op1, variable)) {
        hasInnerSqrtX = true;
        break;
      }
      // Check for Negate(Sqrt(x))
      if (
        isFunction(term, 'Negate') &&
        isFunction(term.op1, 'Sqrt') &&
        isSymbol(term.op1.op1, variable)
      ) {
        hasInnerSqrtX = true;
        break;
      }
      // Check for coefficient * √x
      if (isFunction(term, 'Multiply')) {
        if (
          term.ops.some(
            (f) => isFunction(f, 'Sqrt') && isSymbol(f.op1, variable)
          )
        ) {
          hasInnerSqrtX = true;
          break;
        }
      }
    }
  }

  if (!hasInnerSqrtX) return null;

  // We have √(f(x, √x)) = a pattern
  // Collect the constant terms (non-sqrt parts of the Add expression)
  const nonSqrtTerms = ops.filter((_, i) => i !== sqrtIndex);
  if (nonSqrtTerms.length === 0) return null;

  // a = -(sum of non-sqrt terms)
  let aExpr: Expression;
  if (nonSqrtTerms.length === 1) {
    aExpr = nonSqrtTerms[0].neg();
  } else {
    aExpr = ce.function('Add', nonSqrtTerms).neg();
  }

  // The constant should not contain the variable
  if (aExpr.has(variable)) return null;

  // Now we have: √(f(x, √x)) = a
  // Substitute u = √x, so x = u², √x = u
  // The outer arg f(x, √x) becomes f(u², u)

  // Create a unique internal symbol for u (avoiding wildcard prefix _)
  // Use __internalU to avoid collision with user symbols
  const uSymbolName = '__internalU';
  const uSymbol = ce.symbol(uSymbolName);

  // Substitute √x → u and x → u² in the outer sqrt argument
  // IMPORTANT: Must replace √x first, THEN x, otherwise √x becomes √(u²)
  const step1 = outerArg.replace(
    { match: ['Sqrt', { sym: variable }], replace: uSymbol },
    { recursive: true }
  );
  const substitutedArg = step1?.subs({
    [variable]: ce.expr(['Power', uSymbolName, 2]),
  });

  if (!substitutedArg) return null;

  // Now we have √(g(u)) = a where g(u) = substitutedArg
  // Square both sides: g(u) = a²
  // So g(u) - a² = 0

  const aSquared = aExpr.mul(aExpr);
  const uEquation = substitutedArg.sub(aSquared).simplify();

  if (trace) {
    // Display the internal substitution symbol under a readable name
    const uDisplay = ['u', 't', 'w', 's', 'v'].find((n) => n !== variable)!;
    traceStep(
      trace,
      'solve.substitute',
      ce.function('Equal', [
        ce.symbol(uDisplay),
        ce.function('Sqrt', [ce.symbol(variable)]),
      ])
    );
    traceStep(
      trace,
      'solve.substituted-equation',
      asEquation(
        uEquation.subs({ [uSymbolName]: ce.symbol(uDisplay) }),
        uDisplay
      )
    );
  }

  // Solve for u
  ce.pushScope();
  ce.declare(uSymbolName, { type: 'real' });

  let uSolutions: ReadonlyArray<Expression>;
  const child = childStats();
  try {
    uSolutions = stepUnivariateRoots(
      uEquation,
      uSymbolName,
      0,
      undefined,
      child
    );
  } finally {
    ce.popScope();
  }

  if (uSolutions.length === 0) return null;

  // Convert u solutions back to x = u²
  // Only keep solutions where u ≥ 0 (since u = √x ≥ 0)
  const xSolutions: Expression[] = [];

  for (const uVal of uSolutions) {
    // Check if u is real and non-negative (since u = √x ≥ 0)
    const uNumeric = uVal.N();

    // Use the expression's isNegative property for reliable checking
    if (uNumeric.isNegative) continue; // Skip negative u values

    // Also check numericValue for cases where isNegative might not be set
    const uNum = numericValue(uNumeric);
    if (uNum !== undefined) {
      const uReal = numericApproximation(uNum);
      if (uReal !== undefined && uReal < -1e-10) continue; // Skip negative u values
    }

    // x = u²
    const xVal = uVal.mul(uVal).simplify();
    xSolutions.push(xVal);
  }

  if (xSolutions.length > 0)
    traceStep(
      trace,
      'solve.back-substitute',
      rootsAsEquations(ce, variable, xSolutions)
    );

  if (xSolutions.length === 0) return null;
  adoptChildStats(stats, child);
  return xSolutions;
}

/**
 * Unary operators that are injective (one-to-one) on their real domain.
 * For these, `f(u) = f(v) ⟺ u = v` (on the domain of `f`), so the wrapper
 * can be peeled from both sides of an equation, e.g. `ln(x) = ln(3) → x = 3`.
 * Candidates that fall outside the domain of `f` are extraneous and get
 * rejected by `validateRoots()` against the original equation.
 */
const INJECTIVE_UNARY_OPERATORS = new Set([
  'Ln',
  'Exp',
  'Sqrt',
  'Sinh',
  'Arsinh',
  'Tanh',
  'Artanh',
  'Arcsin',
  'Arccos',
  'Arctan',
]);

function gcd2(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

function lcm2(a: number, b: number): number {
  return (a / gcd2(a, b)) * b;
}

/** If `e` is a rational constant, return it as `[numerator, denominator]`
 * (denominator > 0); otherwise `null`. A float such as `2.0` is not a
 * rational constant: `x^{2.0}` is not a polynomial term in `x`. */
function rationalExponent(e: Expression): [number, number] | null {
  // `isRational` is true for a float with an integer value, so the
  // exactness is tested before both readings.
  if (!isNumber(e) || !e.isExact) return null;
  const k = asExactSmallInteger(e);
  if (k !== null) return [k, 1];
  if (e.isNumber && e.isRational) {
    const p = asSmallInteger(e.numerator);
    const q = asSmallInteger(e.denominator);
    if (p !== null && q !== null && q > 0) return [p, q];
  }
  return null;
}

/** `true` when `e` is a rational constant `p/q` (in lowest terms) with an
 * even `p` and an odd `q`. For a real `x`, `x^(p/q)` and `(-x)^(p/q)` then
 * have the same real value. */
function hasEvenNumeratorOddDenominator(e: Expression): boolean {
  const r = rationalExponent(e);
  return r !== null && r[0] % 2 === 0 && r[1] % 2 === 1;
}

/**
 * Solve an equation that is a polynomial in `x^{1/d}` (d > 1) by the
 * substitution `u = x^{1/d}` — i.e. equations mixing several rational powers
 * (roots) of the unknown. For example `2√x + 3·⁴√x − 2 = 0` becomes
 * `2u² + 3u − 2 = 0` with `u = ⁴√x`; its roots `u = ½, −2` give `x = u⁴`, and
 * the extraneous `x = 16` (from `u = −2`, while `⁴√x ≥ 0`) is removed by the
 * caller's root validation against the original equation.
 *
 * This is the "homogenization" heuristic: replace a function of the unknown by
 * a new variable, solve, then invert. Returns `null` when `x` occurs outside a
 * rational power `x^{p/q}` (so it does not apply to `√(x²+1)`, `sin x`, …), or
 * when every power is already an integer (a plain polynomial, handled by the
 * polynomial fallback).
 */
function solveByRationalPowerSubstitution(
  expr: Expression,
  x: string,
  trace?: RuleSteps,
  stats?: RootStats
): ReadonlyArray<Expression> | null {
  const ce = expr.engine;

  // First pass: collect the denominators of every rational exponent of x,
  // failing if x appears in any non-rational-power context.
  const dens = new Set<number>();
  const collect = (node: Expression): boolean => {
    if (isSymbol(node, x)) {
      dens.add(1);
      return true;
    }
    if (!node.has(x)) return true; // x-free subtree
    if (isFunction(node, 'Sqrt') && isSymbol(node.op1, x)) {
      dens.add(2);
      return true;
    }
    if (isFunction(node, 'Root') && isSymbol(node.op1, x)) {
      const n = asSmallInteger(node.op2);
      if (n === null || n <= 0) return false;
      dens.add(n);
      return true;
    }
    if (isFunction(node, 'Power') && isSymbol(node.op1, x)) {
      const r = rationalExponent(node.op2);
      if (r === null) return false;
      dens.add(r[1]);
      return true;
    }
    if (
      isFunction(node, 'Add') ||
      isFunction(node, 'Multiply') ||
      isFunction(node, 'Negate')
    )
      return node.ops!.every(collect);
    return false; // any other head containing x: not a rational-power polynomial
  };
  if (!collect(expr) || dens.size === 0) return null;

  let d = 1;
  for (const q of dens) d = lcm2(d, q);
  if (d <= 1) return null; // already a plain polynomial in x

  // Pick a fresh substitution variable not used in the expression. It is
  // declared in a new scope (see `temporaryUnknownName()`).
  const uName = temporaryUnknownName(expr, x);
  if (uName === undefined) return null;
  const child = childStats();
  let uRoots: ReadonlyArray<Expression>;
  ce.pushScope();
  try {
    ce.declare(uName, 'unknown');
    const u = ce.symbol(uName);

    // Second pass: rewrite each x^{p/q} as u^{p·d/q} (an integer power of u,
    // since d is a multiple of every denominator).
    const rewrite = (node: Expression): Expression => {
      if (isSymbol(node, x)) return u.pow(d);
      if (!node.has(x)) return node;
      if (isFunction(node, 'Sqrt') && isSymbol(node.op1, x))
        return u.pow(d / 2);
      if (isFunction(node, 'Root') && isSymbol(node.op1, x))
        return u.pow(d / asSmallInteger(node.op2)!);
      if (isFunction(node, 'Power') && isSymbol(node.op1, x)) {
        const [p, q] = rationalExponent(node.op2)!;
        return u.pow((p * d) / q);
      }
      if (isFunction(node, 'Negate')) return rewrite(node.op1).neg();
      if (isFunction(node, 'Add'))
        return ce.function('Add', node.ops!.map(rewrite));
      if (isFunction(node, 'Multiply'))
        return ce.function('Multiply', node.ops!.map(rewrite));
      return node;
    };

    const uExpr = rewrite(expr);
    if (trace) {
      traceStep(
        trace,
        'solve.substitute',
        ce.function('Equal', [
          u,
          ce.symbol(x).pow(ce.number(1).div(ce.number(d))),
        ])
      );
      traceStep(trace, 'solve.substituted-equation', asEquation(uExpr, uName));
    }
    uRoots = stepUnivariateRoots(uExpr, uName, 0, undefined, child);
  } finally {
    ce.popScope();
  }
  if (uRoots.length === 0) return null;

  // The unknown is `x = uᵈ`, and a root `u` that is not real gives a value
  // of `x` that is not real: `√x = x² + 1` becomes `u = u⁴ + 1`, whose four
  // roots are all complex, and the equation has no real solution. The check
  // against the original equation keeps such a value of `x`, because the
  // principal root of `uᵈ` is `u` again. Thus, when the unknown cannot take
  // a value that is not real, a root `u` that is decided not real is removed
  // (`isRealRoot()`); a root whose realness is not decided is kept.
  const realURoots = isComplexUnknown(ce, x)
    ? uRoots
    : uRoots.filter((ur) => isRealRoot(ur) !== false);
  if (realURoots.length === 0) return null;

  // Back-substitute x = uᵈ; extraneous roots are dropped by the caller's
  // validation against the original equation.
  const xRoots = realURoots.map((ur) => ur.pow(d));
  traceStep(trace, 'solve.back-substitute', rootsAsEquations(ce, x, xRoots));
  adoptChildStats(stats, child);
  return xRoots;
}

/** A term `coef · x^exp` of an equation, `coef` and `exp` free of `x`. */
type PowerTerm = { coef: Expression; exp: Expression };

/**
 * The terms `c · x^e` of `expr` (a sum), with `c` and `e` free of the unknown
 * `x`; terms with the same exponent are added. `null` when `x` occurs in any
 * other way (`sin(x)`, `x^a · ln(x)`, a power whose base is not `x`).
 */
function powerTerms(expr: Expression, x: string): PowerTerm[] | null {
  const ce = expr.engine;
  const terms: PowerTerm[] = [];
  const add = (coef: Expression, exp: Expression): void => {
    const same = terms.find((t) => t.exp.isSame(exp));
    if (same) same.coef = same.coef.add(coef);
    else terms.push({ coef, exp });
  };
  const power = (node: Expression): Expression | null => {
    if (isSymbol(node, x)) return ce.One;
    if (isFunction(node, 'Sqrt') && isSymbol(node.op1, x))
      return ce.number([1, 2]);
    if (isFunction(node, 'Root') && isSymbol(node.op1, x) && !node.op2.has(x))
      return ce.One.div(node.op2);
    if (isFunction(node, 'Power') && isSymbol(node.op1, x) && !node.op2.has(x))
      return node.op2;
    return null;
  };
  const term = (node: Expression, sign: Expression): boolean => {
    if (!node.has(x)) {
      add(sign.mul(node), ce.Zero);
      return true;
    }
    if (isFunction(node, 'Negate')) return term(node.op1, sign.neg());
    const exp = power(node);
    if (exp !== null) {
      add(sign, exp);
      return true;
    }
    if (!isFunction(node, 'Multiply')) return false;
    const withX = node.ops.filter((o) => o.has(x));
    if (withX.length !== 1) return false;
    const e = power(withX[0]);
    if (e === null) return false;
    add(
      sign.mul(
        ce.function(
          'Multiply',
          node.ops.filter((o) => !o.has(x))
        )
      ),
      e
    );
    return true;
  };
  const addends = isFunction(expr, 'Add') ? expr.ops : [expr];
  for (const a of addends) if (!term(a, ce.One)) return null;
  return terms;
}

/**
 * Solve an equation that is a polynomial in `u = x^s`, with an exponent `s`
 * that is not a rational number: a symbol (`x^{2a} + 2x^a + 1 = 0`) or an
 * exact constant (`x^{2π} = x^π + 1`). Every exponent of `x` must be a
 * rational multiple of one exponent `e`; with `D` the common denominator of
 * the multiples and `g` the gcd of their numerators, `s = e·g/D`, and the
 * equation is a polynomial in `u`. Its roots `u` give `x = u^{1/s}`, the
 * principal value of the power: for an exponent that is not rational (a
 * symbol, or a constant such as `π`), the other complex roots of `x^s = u`
 * (`u^{1/s}·e^{2πik/s}`) are not given.
 *
 * The principal value of `(u^{1/s})^s` is `u` for a real `s` when `u` is
 * positive, or when `|s| ≥ 1`: with `s = 1/2` and `u = -1`, `x = (-1)^2 = 1`
 * is not a root of `x^{1/2} + 1`. So `s` must be real (a parameter with no
 * declared type is real), and a root `u` that is not decided positive is
 * kept only when `|s| ≥ 1` is proved from the type or the assumptions of
 * the parameters (`isAbsAtLeastOne()`).
 *
 * Declines (`null`) when an exponent is not a rational multiple of the
 * others, when the constant term is missing and every exponent is positive
 * (`x = 0` can be a root), when `s` is not decided real, when a root `u` is
 * not decided positive and `|s| ≥ 1` is not proved, when no check value of
 * the parameters gives `|s| ≥ 1`, or when a root does not satisfy the
 * equation at the check values.
 *
 * Exponents that are all rational are solved by the other strategies.
 */
function solveByPowerSubstitution(
  expr: Expression,
  x: string,
  trace?: RuleSteps,
  stats?: RootStats
): ReadonlyArray<Expression> | null {
  const ce = expr.engine;
  const terms = powerTerms(expr, x);
  if (terms === null) return null;

  // The exponent that is the reference of the others
  const reference = terms.find((t) => rationalExponent(t.exp) === null);
  if (reference === undefined) return null;
  const e0 = reference.exp;

  // Each exponent as a rational multiple p/q of the reference
  const ratios: [number, number][] = [];
  let d = 1;
  for (const t of terms) {
    if (t.exp.isSame(0)) {
      ratios.push([0, 1]);
      continue;
    }
    const r = rationalExponent(t.exp.div(e0).simplify());
    if (r === null) return null;
    ratios.push(r);
    d = lcm2(d, r[1]);
  }
  const multiples = ratios.map(([p, q]) => (p * d) / q);
  let g = 0;
  for (const k of multiples) g = gcd2(g, k);
  if (g === 0) return null;
  const degrees = multiples.map((k) => k / g);

  const hasConstant = terms.some((t) => t.exp.isSame(0));
  const lowest = Math.min(...degrees);
  if (!hasConstant && lowest > 0) return null;
  const shift = Math.min(0, lowest);
  const top = Math.max(...degrees) - shift;
  if (top > MAX_POWER_DEGREE) return null;

  // The exponent of x in u: `u = x^s`
  const s = e0.mul(ce.number([g, d])).simplify();

  const uName = temporaryUnknownName(expr, x);
  if (uName === undefined) return null;
  const coefficients: Expression[] = [];
  for (let i = 0; i <= top; i++) coefficients.push(ce.Zero);
  terms.forEach((t, i) => {
    const k = degrees[i] - shift;
    coefficients[k] = coefficients[k].add(t.coef);
  });

  const child = childStats();
  let uRoots: ReadonlyArray<Expression>;
  let uExpr: Expression;
  ce.pushScope();
  try {
    ce.declare(uName, 'unknown');
    uExpr = fromCoefficients(coefficients, uName);
    uRoots = stepUnivariateRoots(uExpr, uName, 0, undefined, child);
  } finally {
    ce.popScope();
  }
  if (uRoots.length === 0) return null;

  // For an unknown that is not complex, a root `u` decided not real gives an
  // `x` that is not real
  const realOnly = !isComplexUnknown(ce, x);
  const inverse = ce.One.div(s);
  // `(u^{1/s})^s = u` for each `u` when `s` is real and `|s| ≥ 1`, and for a
  // positive `u` when `s` is real: with `s = 1/2`, `u = -1` gives `x = 1`,
  // which is not a root of `x + 2x^{1/2} + 1`
  if (isRealForSolve(s) !== true) return null;
  const anyRoot = isAbsAtLeastOne(s);
  const xRoots: Expression[] = [];
  for (const ur of uRoots) {
    if (restrictionParts(ur) !== undefined) return null;
    if (!anyRoot && ur.isPositive !== true) return null;
    const root = ur.pow(inverse);
    if (realOnly && isRealRoot(root) === false) continue;
    xRoots.push(root);
  }
  if (xRoots.length === 0) return null;

  const parameters = [...expr.unknowns].filter((n) => n !== x);
  if (!powerRootsHold(terms, s, xRoots, parameters)) return null;

  if (trace) {
    traceStep(
      trace,
      'solve.substitute',
      ce.function('Equal', [ce.symbol(uName), ce.symbol(x).pow(s)])
    );
    traceStep(trace, 'solve.substituted-equation', asEquation(uExpr, uName));
    traceStep(trace, 'solve.back-substitute', rootsAsEquations(ce, x, xRoots));
  }
  adoptChildStats(stats, child);
  return xRoots;
}

/**
 * Return `true` when `|s| ≥ 1` is proved from the value of `s`, or from the
 * type or the assumptions of its symbols: `s = c·r`, with `c` a number, and
 * `r ≥ 1/|c|` or `r ≤ -1/|c|` (`2a` with `a` declared `real<1..>`).
 */
function isAbsAtLeastOne(s: Expression): boolean {
  const ce = s.engine;
  const [c, rest] = s.toNumericValue();
  if (c.im !== 0 || c.re === 0 || !Number.isFinite(c.re)) return false;
  const bound = ce.One.div(ce.number(c.abs()));
  if (rest.isSame(1)) return bound.isLessEqual(1) === true;
  return (
    rest.isGreaterEqual(bound) === true ||
    rest.isLessEqual(bound.neg()) === true
  );
}

/**
 * Check, numerically, that each root `x` of `solveByPowerSubstitution()`
 * gives a residual of 0 in `Σ coef·x^exp`, at values of the parameters (the
 * free symbols of the equation). The exponent `s` must have `|s| ≥ 1` at the
 * values, where the principal value of `(u^{1/s})^s` is `u`; values with
 * `|s| < 1` are skipped, and `false` is returned when no value is left.
 */
function powerRootsHold(
  terms: ReadonlyArray<PowerTerm>,
  s: Expression,
  roots: ReadonlyArray<Expression>,
  parameters: ReadonlyArray<string>
): boolean {
  if (terms.length === 0) return false;
  const ce = terms[0].coef.engine;
  // The symbols of the exponent take the first value, the others the
  // values after it, so that different symbols have different values
  const trials = [
    [2, 3, 5, 7, 11, 13],
    [3, 2, 7, 5, 13, 11],
  ];
  let checked = 0;
  for (const values of trials) {
    const sub: Record<string, Expression> = {};
    parameters.forEach((name, i) => {
      sub[name] = ce.number(
        s.has(name) ? values[0] : values[1 + (i % (values.length - 1))]
      );
    });
    const sValue = s.subs(sub).N();
    if (!isNumber(sValue) || !Number.isFinite(sValue.re)) continue;
    if (Math.hypot(sValue.re, sValue.im) < 1) continue;
    checked++;
    for (const root of roots) {
      let sum = ce.Zero;
      let scale = 0;
      for (const t of terms) {
        const value = t.coef.subs(sub).mul(root.subs(sub).pow(t.exp.subs(sub)));
        const n = value.N();
        if (!isNumber(n) || !Number.isFinite(n.re) || !Number.isFinite(n.im))
          return false;
        scale += Math.hypot(n.re, n.im);
        sum = sum.add(n);
      }
      const total = sum.N();
      if (!isNumber(total)) return false;
      if (Math.hypot(total.re, total.im) > ce.tolerance * Math.max(scale, 1))
        return false;
    }
  }
  return checked > 0;
}

/**
 * Exact reduction of a "sparse" polynomial whose x-exponents share a common
 * factor g > 1 — e.g. a biquadratic `x⁴ + bx² + c` (g = 2) — via the
 * substitution `u = xᵍ`. Solves the reduced polynomial (degree maxExp/g)
 * exactly, then gives the `g` roots of `xᵍ = u` for each root `u`
 * (`nthRoots()`), the complex ones included, yielding exact radical roots
 * where the numeric fallback only approximates:
 * `x⁴ + x² − 1 → ±√((√5−1)/2), ±√((−√5−1)/2)`.
 *
 * Only fires when the reduced degree is ≥ 2, so it never recurses on a pure
 * power `xᵍ − c` (solved by `nthRoots()`). Returns `null` when `expr` is not
 * a polynomial in x, or the exponent gcd is 1, or the reduced polynomial
 * gives no root.
 */
function solveByPowerGcdSubstitution(
  expr: Expression,
  x: string,
  stats?: RootStats
): ReadonlyArray<Expression> | null {
  const ce = expr.engine;
  const coeffs = getPolynomialCoefficients(expr, x); // ascending [c₀, c₁, …]
  if (coeffs === null) return null;

  const g = exponentGcd(coeffs);
  if (g <= 1) return null;

  const maxExp = coeffs.length - 1;
  if (maxExp / g < 2) return null; // reduced degree < 2 → pure power; skip

  // Reduced polynomial Q(u) with Q[k] = coeffs[k·g] (u = xᵍ). `u` is declared
  // in a new scope (see `temporaryUnknownName()`).
  const uName = temporaryUnknownName(expr, x);
  if (uName === undefined) return null;
  const reduced: Expression[] = [];
  for (let k = 0; k * g < coeffs.length; k++) reduced.push(coeffs[k * g]);

  const child = childStats();
  let uRoots: ReadonlyArray<Expression>;
  ce.pushScope();
  try {
    ce.declare(uName, 'unknown');
    uRoots = stepUnivariateRoots(
      fromCoefficients(reduced, uName),
      uName,
      0,
      undefined,
      child
    );
  } finally {
    ce.popScope();
  }
  if (uRoots.length === 0) return null;

  const xRoots: Expression[] = [];
  // Each root `u` of the reduced polynomial gives the `g` roots of `xᵍ = u`,
  // the complex ones included: a list of roots is an answer only when it
  // holds every root (see `solvePolynomialByCoefficients()`). For an unknown
  // declared real, only the real roots of `xᵍ = u` are given when `u` is
  // real (`nthRoots()`).
  const realOnly = isRealUnknown(ce, x);
  for (const uRoot of uRoots)
    xRoots.push(...nthRoots(ce, uRoot, g, realOnly, stats));
  adoptChildStats(stats, child);
  return xRoots;
}

/**
 * The greatest common divisor of the exponents of the terms with a nonzero
 * coefficient, the constant term excluded (`coeffs` ascending): 2 for a
 * biquadratic `x⁴ + bx² + c`, 1 for a dense polynomial, 0 for a constant.
 */
function exponentGcd(coeffs: ReadonlyArray<Expression>): number {
  let g = 0;
  for (let i = 1; i < coeffs.length; i++)
    if (!coeffs[i].isSame(0)) g = gcd2(g, i);
  return g;
}

/** Parse a term as ±cᵉ: returns `[sign, base, exp]` when the term is a power,
 * optionally negated or carrying a ±1 coefficient; otherwise `null`. */
function asSignedPower(
  term: Expression
): [number, Expression, Expression] | null {
  if (isFunction(term, 'Power')) return [1, term.op1, term.op2];
  if (isFunction(term, 'Negate')) {
    const inner = asSignedPower(term.op1);
    return inner ? [-inner[0], inner[1], inner[2]] : null;
  }
  if (isFunction(term, 'Multiply')) {
    let sign = 1;
    let base: Expression | undefined;
    let exp: Expression | undefined;
    for (const f of term.ops!) {
      if (isFunction(f, 'Power') && base === undefined) {
        base = f.op1;
        exp = f.op2;
      } else if (f.isSame(-1)) sign = -sign;
      else if (f.isSame(1)) {
        /* unit coefficient: ignore */
      } else return null; // a non-±1 coefficient or extra factor
    }
    return base !== undefined && exp !== undefined ? [sign, base, exp] : null;
  }
  return null;
}

/**
 * Reduce a same-base power difference `cᵃ − cᵇ = 0` to `a − b = 0`: the
 * exponents must be equal because `x ↦ cˣ` is injective for a positive constant
 * base `c ≠ 1`. This complements the `Equal`-form peeling for the `f = 0` input
 * form the `Solve` operator / audit path produces (e.g. `e^{2−x²} − e^{−x}`,
 * an `Add` rather than an `Equal`).
 *
 * Returns the reduced expression, or `null` if `expr` is not a two-term
 * difference of powers of the same valid base.
 */
function reduceSameBasePower(
  expr: Expression,
  variable: string
): Expression | null {
  if (!isFunction(expr, 'Add') || expr.nops !== 2) return null;
  const p0 = asSignedPower(expr.op1);
  const p1 = asSignedPower(expr.op2);
  if (p0 === null || p1 === null) return null;
  const [s0, c0, e0] = p0;
  const [s1, c1, e1] = p1;
  if (s0 === s1) return null; // need a genuine difference cᵃ − cᵇ
  if (!c0.isSame(c1)) return null;
  if (c0.has(variable) || c0.isPositive !== true || c0.isSame(1)) return null;
  const [plusExp, minusExp] = s0 > 0 ? [e0, e1] : [e1, e0];
  return plusExp.sub(minusExp);
}

/** Substitute the fresh symbol `u` for the generator `g` throughout `node`.
 *
 * Besides exact structural matches (`g → u`), an *exponential* generator
 * `g = bᵉ⁰` (constant base `b`) also absorbs every nonzero integer power
 * sharing that base: `bᵏ·ᵉ⁰ → uᵏ` (so `e^{2x}` becomes `u²` and `e^{-x}`
 * becomes `u⁻¹` when `u = e^x`). This is done
 * directly — materializing `(eˣ)²` would be canonicalized straight back to
 * `e^{2x}`, undoing the substitution. */
function substituteGenerator(
  node: Expression,
  g: Expression,
  u: Expression
): Expression {
  const ce = node.engine;
  if (node.isSame(g)) return u;
  if (
    isFunction(g, 'Power') &&
    isFunction(node, 'Power') &&
    node.op1.isSame(g.op1)
  ) {
    const k = asExactSmallInteger(node.op2.div(g.op2).simplify());
    if (k !== null && k !== 0) return ce.function('Power', [u, ce.number(k)]);
  }
  if (isFunction(node))
    return ce.function(
      node.operator,
      node.ops!.map((o) => substituteGenerator(o, g, u))
    );
  return node;
}

/**
 * "PowerExpand" for logarithms, restricted to the solver: rewrite
 * `ln(fᶜ) → c·ln f` and `ln(√f) → ½·ln f` (likewise `log_b(fᶜ) → c·log_b f`),
 * so an equation mixing `ln f` and `ln(fᶜ)` becomes a polynomial in the single
 * generator `ln f` — e.g. `√(ln x) − ln√x` becomes `√(ln x) − ½·ln x`.
 *
 * Valid on the principal (positive) domain. Because every candidate root is
 * validated by `validateRoots()` against the *untransformed* equation, this
 * rewrite never adds a root, but it can drop the roots where `f < 0`. Such
 * a root exists when `fᶜ` is real and positive for a negative `f`: `c` is a
 * fraction `p/q` with an even `p` and an odd `q` (`ln(x²) = 2` has the root
 * `-e`). When `exact` is `true`, the rewrite of such a power is
 * `ln(fᶜ) → c·ln|f|`, which drops no root. When `exact` is `false`, it is
 * `c·ln f`, which can drop roots: the caller then knows that its roots are
 * only a part of the roots.
 */
function expandLogPowers(node: Expression, exact = true): Expression {
  if (!isFunction(node)) return node;
  const ce = node.engine;
  const ops = node.ops.map((op) => expandLogPowers(op, exact));
  // Nothing below this node was rewritten: reuse it instead of
  // re-canonicalizing an unchanged subtree.
  const rebuilt = ops.every((x, i) => x === node.ops[i])
    ? node
    : ce.function(node.operator, ops);
  // The argument of the logarithm in the rewrite of `ln(a)`, for a power
  // `a`, or `undefined` when there is no exact rewrite: the exponent is not
  // a number, and it can be a fraction with an even numerator.
  const base = (a: Expression): Expression | undefined => {
    if (!isFunction(a)) return undefined;
    if (!exact) return a.op1;
    if (hasEvenNumeratorOddDenominator(a.op2))
      return ce.function('Abs', [a.op1]);
    return isNumber(a.op2) ? a.op1 : undefined;
  };
  if (isFunction(rebuilt, 'Ln')) {
    const a = rebuilt.op1;
    if (isFunction(a, 'Power') && base(a) !== undefined)
      return ce.function('Multiply', [a.op2, ce.function('Ln', [base(a)!])]);
    if (isFunction(a, 'Sqrt'))
      return ce.function('Multiply', [ce.Half, ce.function('Ln', [a.op1])]);
  }
  if (isFunction(rebuilt, 'Log') && rebuilt.nops === 2) {
    const a = rebuilt.op1;
    const b = rebuilt.op2;
    if (isFunction(a, 'Power') && base(a) !== undefined)
      return ce.function('Multiply', [
        a.op2,
        ce.function('Log', [base(a)!, b]),
      ]);
    if (isFunction(a, 'Sqrt'))
      return ce.function('Multiply', [ce.Half, ce.function('Log', [a.op1, b])]);
  }
  return rebuilt;
}

/** Operators that, applied to the unknown, form a candidate "generator" `g(x)`
 * for substitution solving (a power `bˣ` with a constant base is also one). */
const GENERATOR_OPERATORS = new Set([
  'Ln',
  'Log',
  'Exp',
  'Sin',
  'Cos',
  'Tan',
  'Cot',
  'Sec',
  'Csc',
  'Sinh',
  'Cosh',
  'Tanh',
  'Coth',
  'Sech',
  'Csch',
  'Arcsin',
  'Arccos',
  'Arctan',
  'Arccot',
  'Arsinh',
  'Arcosh',
  'Artanh',
  'Sqrt',
]);

/** A linear exponent must have a nonzero rate before the substitution:
 * the ratio of `-k·x` to `k·x` simplifies to `-1` even when `k` can be zero.
 * At zero the generator is constant and its inverse can be every `x`. */
function usableExponent(exponent: Expression, x: string): boolean {
  if (polynomialDegree(exponent, x) !== 1) return true;
  const rate = getPolynomialCoefficients(exponent, x)?.[1];
  return rate !== undefined && nonzeroRate(rate);
}

function nonzeroRate(rate: Expression): boolean {
  return (
    rate.isEqual(0) === false ||
    rate.isPositive === true ||
    rate.isNegative === true
  );
}

/** Collect the distinct candidate generators `g(x)` occurring in `expr`,
 * innermost (shortest) first — so `ln x` is tried before `√(ln x)`. */
function collectGenerators(expr: Expression, x: string): Expression[] {
  const found = new Map<string, Expression>();
  const walk = (node: Expression): void => {
    if (!isFunction(node) || !node.has(x)) return;
    const isGen =
      GENERATOR_OPERATORS.has(node.operator) ||
      (node.operator === 'Power' &&
        !node.op1.has(x) &&
        node.op2.has(x) &&
        usableExponent(node.op2, x));
    if (isGen) found.set(node.toString(), node);
    for (const o of node.ops!) walk(o);
  };
  walk(expr);
  const sorted = [...found.values()].sort(
    (a, b) => a.toString().length - b.toString().length
  );
  const common = commonExponentialGenerator(expr, x);
  if (common !== undefined && !found.has(common.toString()))
    sorted.push(common);
  return sorted;
}

/** The largest common denominator of the ratios of the coefficients of the
 * unknown in `commonExponentialGenerator()`. */
const MAX_COMMON_EXPONENT_DENOMINATOR = 64;

/**
 * The generator `b^(s·x)` of which each power `b^(aᵢ·x)` of `expr` is an
 * integer power, when the powers of `expr` whose exponent holds `x` all have
 * the same constant base `b` and an exponent `aᵢ·x` with no constant term,
 * and the ratios `aᵢ/a₀` are exact rational numbers. With `L` the least
 * common denominator of the ratios, `nᵢ` the integers `L·aᵢ/a₀` and `G` the
 * greatest common divisor of their magnitudes, `s = a₀·G/L`, and
 * `b^(aᵢ·x) = (b^(s·x))^(nᵢ/G)` (`substituteGenerator()`). `e^(-t/2)` and
 * `e^(-t/5)` give `e^(-t/10)`: they are its 5th and 2nd powers. `e^(2t)`
 * and `e^(-3t)` give `e^t`.
 *
 * Returns `undefined` when `expr` has another form, when there is one such
 * power only, or when `L` or a `|nᵢ|/G` is larger than
 * `MAX_COMMON_EXPONENT_DENOMINATOR`: each power of `u` is then at most that
 * bound in magnitude, and the equation in `u`, with its denominator cleared,
 * is a polynomial of a degree of at most twice that bound. A ratio that is
 * a float (`e^(-0.5t)` and `e^(-0.2t)`) gives `undefined`.
 */
function commonExponentialGenerator(
  expr: Expression,
  x: string
): Expression | undefined {
  const powers: { base: Expression; a: Expression }[] = [];
  let valid = true;
  const walk = (node: Expression): void => {
    if (!valid || !isFunction(node) || !node.has(x)) return;
    if (node.operator === 'Power' && node.op2.has(x)) {
      if (node.op1.has(x)) {
        valid = false;
        return;
      }
      // The degree first: `getPolynomialCoefficients()` makes an array of
      // the size of the degree (`(t^65536 + 1)^65536`).
      const coeffs =
        polynomialDegree(node.op2, x) === 1
          ? getPolynomialCoefficients(node.op2, x)
          : null;
      if (coeffs === null || coeffs.length !== 2 || !coeffs[0].is(0)) {
        valid = false;
        return;
      }
      powers.push({ base: node.op1, a: coeffs[1] });
      return;
    }
    for (const o of node.ops) walk(o);
  };
  walk(expr);
  if (!valid || powers.length < 2) return undefined;
  const ce = expr.engine;
  const { base, a: a0 } = powers[0];
  if (!powers.every((p) => p.base.isSame(base))) return undefined;
  if (!nonzeroRate(a0)) return undefined;
  const ratios: [number, number][] = [];
  for (const { a } of powers) {
    const ratio = a.div(a0).evaluate();
    if (!isNumber(ratio) || !ratio.isExact) return undefined;
    const r = asRational(ratio);
    if (r === undefined) return undefined;
    const [num, den] = [Number(r[0]), Number(r[1])];
    if (
      !Number.isSafeInteger(num) ||
      !Number.isSafeInteger(den) ||
      den <= 0 ||
      num === 0
    )
      return undefined;
    ratios.push([Math.abs(num), den]);
  }
  const gcd = (p: number, q: number): number => (q === 0 ? p : gcd(q, p % q));
  let lcd = 1;
  // The bound is checked at each step: the product of many denominators
  // would not be a safe integer, and `gcd()` would then not end.
  for (const [, den] of ratios) {
    if (den > MAX_COMMON_EXPONENT_DENOMINATOR) return undefined;
    lcd = (lcd * den) / gcd(lcd, den);
    if (lcd > MAX_COMMON_EXPONENT_DENOMINATOR) return undefined;
  }
  const ns = ratios.map(([num, den]) => (num * lcd) / den);
  const g = ns.reduce((p, q) => gcd(p, q));
  if (ns.some((n) => n / g > MAX_COMMON_EXPONENT_DENOMINATOR)) return undefined;
  return ce.function('Power', [
    base,
    a0.mul(ce.number([g, lcd])).mul(ce.symbol(x)),
  ]);
}

/**
 * Return `true` when the generator `g` takes only values in `[-1, 1]` for a
 * real unknown `x`: `g` is `sin(f(x))` or `cos(f(x))`, and `f(x)` is real
 * for each real `x` (`isRealForRealUnknown()`). For an unknown that can
 * take a value that is not real, `sin(x)` is not bounded.
 */
function isBoundedGenerator(g: Expression, x: string): boolean {
  if (!isFunction(g, 'Sin') && !isFunction(g, 'Cos')) return false;
  if (g.nops !== 1) return false;
  return isRealForRealUnknown(g.op1, x);
}

/**
 * The maximum number of roots that `rootsInUnitRange()` adds, for all the
 * roots of the list together. Above it, the list is not changed.
 */
const MAX_UNIT_RANGE_SHIFTS = 16;

/**
 * The roots of `exprU = 0` in `u` (the name `uName`) that can be the value of
 * a generator in `[-1, 1]` (`isBoundedGenerator()`), from the roots `uRoots`
 * of the root finder.
 *
 * The root finder solves a trig function of a linear argument `a·u + b` for
 * one turn of that argument only (`solveLinearTrigArgument()`): for
 * `sin(4u) = 0` it gives `u = 0` and `u = π/4`. But a root of the
 * generator equation `g(x) = u` exists for each `u` in `[-1, 1]`, and the
 * roots `u = -π/4` (and `u = ±π/2`, which are outside `[-1, 1]`) are lost:
 * `sin(4·sin(x)) = 0` has the roots of `sin(x) = -π/4`.
 *
 * When each occurrence of `u` in `exprU` is in a trig function of the same
 * linear argument `a·u + b`, the equation repeats with the period
 * `P = (one turn)/|a|` in `u` (one half turn when each trig function is
 * `tan` or `cot`). Each root `r` of the list then gives the roots
 * `r + k·P` for each integer `k` such that `r + k·P` is in `[-1, 1]` (with a
 * small margin: the caller checks each root against the equation). The
 * roots of the list are kept as they are. A root `If(guard, r)` gives
 * `If(guard, r + k·P)`.
 *
 * Returns `uRoots` when `exprU` does not have this form, or when it would add
 * more than `MAX_UNIT_RANGE_SHIFTS` roots.
 */
function rootsInUnitRange(
  exprU: Expression,
  uName: string,
  uRoots: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  if (uRoots.length === 0) return uRoots;
  const ce = exprU.engine;
  // The common linear coefficient `a` of the trig functions of `u`, or
  // `null` when `u` is also outside such a function, or when two
  // coefficients are not the same.
  let a: Expression | undefined;
  // `true` while each trig function of `u` found is `tan` or `cot`.
  let onlyTanCot = true;
  const scan = (node: Expression): boolean => {
    if (!node.has(uName)) return true;
    if (!isFunction(node)) return false; // `u` itself, outside a trig function
    if (LINEAR_TRIG_OPERATORS.has(node.operator)) {
      if (node.nops !== 1) return false;
      const coeffs = getPolynomialCoefficients(node.op1, uName);
      if (coeffs === null || coeffs.length !== 2) return false;
      if (node.operator !== 'Tan' && node.operator !== 'Cot')
        onlyTanCot = false;
      if (a === undefined) a = coeffs[1];
      return coeffs[1].isSame(a);
    }
    return node.ops.every(scan);
  };
  if (!scan(exprU) || a === undefined) return uRoots;
  const aNum = a.N().re;
  // A coefficient with a free parameter has no numeric value: keep the list.
  if (!Number.isFinite(aNum) || aNum === 0 || a.unknowns.length > 0)
    return uRoots;
  // The root finder solves `tan` and `cot` for one half turn of their
  // argument, and the other trig functions for one full turn. When the
  // equation also has a trig function with a period of one full turn, the
  // period of the equation is one full turn.
  const turn = onlyTanCot
    ? halfTurnAngle(ce)
    : ce.function('Multiply', [ce.number(2), halfTurnAngle(ce)]);
  const period = ce
    .function('Divide', [turn, ce.function('Abs', [a])])
    .evaluate();
  const periodNum = period.N().re;
  if (!Number.isFinite(periodNum) || periodNum <= 0) return uRoots;

  // The range of the shift index `k` for each root of the list.
  const margin = 1e-9;
  const ranges: Array<{ root: Expression; kmin: number; kmax: number }> = [];
  let count = 0;
  for (const root of uRoots) {
    const value = restrictionParts(root)?.value ?? root;
    const v = value.N();
    if (!Number.isFinite(v.re) || v.im !== 0) continue;
    const kmin = Math.ceil((-1 - margin - v.re) / periodNum);
    const kmax = Math.floor((1 + margin - v.re) / periodNum);
    // Above 2^53, `k + 1` is not always a different float: the loop below
    // would not end (`sin(sin(x) + 10^18) = 0`). Keep the list as it is (the
    // callers then find it incomplete).
    if (!Number.isSafeInteger(kmin) || !Number.isSafeInteger(kmax))
      return uRoots;
    if (kmax < kmin) continue;
    ranges.push({ root, kmin, kmax });
    count += kmax - kmin + 1 - (kmin <= 0 && kmax >= 0 ? 1 : 0);
  }
  // Each new root of `u` costs one inversion `g(x) = u` and the checks of its
  // roots: about 50 ms for each new root, and about 100 ms for `Solve` over
  // a bounded domain (measured on `sin(27·sin(x)) = 1/3` and
  // `x·sin(26·sin(x)) = 0`, which add 15 roots and take up to 2 s). With a
  // period much smaller than the range there are many new roots: keep the
  // list as it is (the callers then find it incomplete, as for
  // `sin(200·sin(x)) = 1/3`, which would add about 125 roots).
  if (count > MAX_UNIT_RANGE_SHIFTS) return uRoots;

  const out: Expression[] = [...uRoots];
  for (const { root, kmin, kmax } of ranges) {
    const value = restrictionParts(root)?.value ?? root;
    for (let k = kmin; k <= kmax; k++) {
      if (k === 0) continue;
      const shifted = ce
        .function('Add', [
          value,
          ce.function('Multiply', [ce.number(k), period]),
        ])
        .evaluate();
      const condition = restrictionParts(root)?.condition;
      const member =
        condition !== undefined
          ? ce.function('If', [condition, shifted])
          : shifted;
      if (!out.some((r) => r.isSame(member))) out.push(member);
    }
  }
  return out;
}

/**
 * Solve an equation that is a polynomial in a single nonlinear *generator*
 * `g(x)` — a logarithm, exponential, trig function, radical, or a nested
 * combination — by the substitution `u = g(x)`. After normalizing (so
 * `ln(√x)`/`e^{2x}`-style forms share a generator), each candidate generator
 * is replaced by a fresh `u`; if that removes every occurrence of `x`, the
 * equation in `u` is solved recursively, and each `u`-root is inverted by
 * solving `g(x) = u` for `x`. Extraneous roots from the substitution are
 * dropped by the caller's validation against the original equation.
 *
 * Examples: `(ln x)² − 4 → ln x = ±2 → {e², e⁻²}`,
 * `√(ln x) = ln√x → {1, e⁴}`, `e^{2x} − 3e^x + 2 → {0, ln 2}`.
 *
 * Returns `null` when no single generator captures every occurrence of `x`
 * (e.g. `sin x − tan x`, which has two independent generators), or when the
 * reduced equation has no roots.
 *
 * The normalized form keeps all the roots (`expandLogPowers()` with `exact`).
 * When no generator solves it, the rewrite that can drop roots
 * (`ln(x²) → 2·ln x`) is tried: its roots are then only a part of the roots,
 * and `stats.partial` is set. `stats.partial` is also set when the roots of
 * the equation in `u`, or of an inversion `g(x) = u`, are only a part of the
 * roots, and when an inversion gives no root and is not shown to have none
 * (`factorHasNoRoot()`).
 */
function solveByGeneratorSubstitution(
  expr: Expression,
  x: string,
  depth: number,
  trace?: RuleSteps,
  stats?: RootStats
): ReadonlyArray<Expression> | null {
  if (depth >= 3) return null; // recursion backstop
  const ce = expr.engine;

  const exactForm = expandLogPowers(expr);
  const lossyForm = expandLogPowers(expr, false);
  const forms = lossyForm.isSame(exactForm)
    ? [exactForm]
    : [exactForm, lossyForm];
  const generators = forms.flatMap((normalized) =>
    collectGenerators(normalized, x).map((g) => ({ normalized, g }))
  );
  for (const { normalized, g } of generators) {
    const uName = temporaryUnknownName(normalized, x);
    if (uName === undefined) continue;

    // `u` is declared in a new scope (see `temporaryUnknownName()`).
    ce.pushScope();
    let u: Expression;
    let exprU: Expression;
    let uRoots: ReadonlyArray<Expression> = [];
    // The flags of the recursive calls, combined.
    const combined = childStats();
    try {
      // Over the complex numbers, the generator takes values that are not
      // real (`sin(x) = 2πi` for a complex `x`), and the equation in `u`
      // must give all of its complex roots: `e^{sin(x)} = 1` is `e^u = 1`,
      // whose roots are `2πik` for each integer `k`, not only `0`. Thus `u`
      // has the type of the unknown there (see `isComplexUnknown()`).
      ce.declare(uName, isComplexUnknown(ce, x) ? 'complex' : 'real');
      u = ce.symbol(uName);
      // The generator must capture *every* occurrence of x for the
      // substitution to yield an equation purely in u.
      exprU = substituteGenerator(normalized, g, u);
      if (exprU.has(x) || !exprU.has(uName) || exprU.isSame(u)) continue;
      const child = childStats();
      uRoots = stepUnivariateRoots(exprU, uName, depth + 1, undefined, child);
      adoptChildStats(combined, child);
      if (isBoundedGenerator(g, x))
        uRoots = rootsInUnitRange(exprU, uName, uRoots);
    } finally {
      ce.popScope();
    }
    if (uRoots.length === 0) continue;

    // Invert: for each u-root, solve g(x) = u for x.
    const xRoots: Expression[] = [];
    for (const ur of uRoots) {
      const inverse = g.sub(ur);
      const child = childStats();
      const roots = stepUnivariateRoots(
        inverse,
        x,
        depth + 1,
        undefined,
        child
      );
      adoptChildStats(combined, child);
      if (roots.length === 0 && !factorHasNoRoot(inverse, x, child))
        combined.partial = true;
      xRoots.push(...roots);
    }

    if (xRoots.length > 0) {
      if (normalized !== exactForm) combined.partial = true;
      adoptChildStats(stats, combined);
      if (trace) {
        traceStep(trace, 'solve.substitute', ce.function('Equal', [u, g]));
        traceStep(
          trace,
          'solve.substituted-equation',
          asEquation(exprU, uName)
        );
        traceStep(
          trace,
          'solve.back-substitute',
          rootsAsEquations(ce, x, xRoots)
        );
      }
      return xRoots;
    }
  }
  return null;
}

/**
 * The value of `e` when it has no free symbol and its numeric value is a
 * finite real number, else `undefined`.
 */
function realConstant(e: Expression): number | undefined {
  if (e.unknowns.length > 0) return undefined;
  const v = e.N();
  if (!isNumber(v) || !Number.isFinite(v.re) || !Number.isFinite(v.im))
    return undefined;
  if (Math.abs(v.im) > 1e-12 * Math.max(1, Math.abs(v.re))) return undefined;
  return v.re;
}

/**
 * The Lambert form of `expr = 0`: `α·x^m · b^(γ·x^n + δ) = c` (`b > 0`,
 * `b ≠ 1`, `n ≥ 1`, `m ≥ 1` and `m` a divisor of `n`), or
 * `(α·x + β) · b^(γ·x + δ) = c`, with `α`, `β`, `γ`, `δ`, `c` and `b` free of
 * the unknown `x`. With `j = n/m`, `s = β/α` for a linear `p` (else 0),
 * `B = ln b` and `r = c·b^(γs − δ)/α`, the equation is `t^m·e^(Bγ·t^n) = r`
 * for `t = x + s`. Raised to the power `j`, with `w = t^n`, it is
 * `w·e^(jBγ·w) = r^j`, thus `w = W_k(z)/scale`, with `z = jBγ·r^j` and
 * `scale = jBγ`, and `x = w^(1/n) − s`.
 *
 * `null` when the equation has another form: a second exponential, a
 * polynomial `p` that is not a monomial (but for a linear `q`), a `q` with a
 * middle term, `c = 0`, a coefficient that is not a real number when it
 * has no free symbol, a divisor (`α`, `γ`, a constant factor of the term)
 * not known to be nonzero, or a symbolic base `b` not known to be positive
 * and not 1. `symbolic` is `true` when a coefficient has a free symbol.
 */
export function lambertWForm(
  expr: Expression,
  x: string
): {
  z: Expression;
  scale: Expression;
  shift: Expression;
  n: number;
  j: number;
  symbolic: boolean;
} | null {
  const ce = expr.engine;

  // Exactly one term holds the unknown: `T + R = 0`, `T = -R`
  const terms = isFunction(expr, 'Add') ? expr.ops : [expr];
  const withX = terms.filter((t) => t.has(x));
  if (withX.length !== 1) return null;
  const others = terms.filter((t) => !t.has(x));
  const rest = others.length === 0 ? ce.Zero : ce.function('Add', others);
  let term = withX[0];
  let c = ce.function('Negate', [rest]);
  if (isFunction(term, 'Negate')) {
    term = term.op1;
    c = rest;
  }

  // `term` = constant · polynomial · b^q, with one exponential
  const factors = isFunction(term, 'Multiply') ? term.ops : [term];
  const constants: Expression[] = [];
  const polynomial: Expression[] = [];
  let base: Expression | undefined;
  let exponent: Expression | undefined;
  for (const f of factors) {
    if (!f.has(x)) constants.push(f);
    else if (isFunction(f, 'Power') && !f.op1.has(x) && f.op2.has(x)) {
      if (base !== undefined) return null;
      base = f.op1;
      exponent = f.op2;
    } else if (isFunction(f, 'Exp') && f.op1.has(x)) {
      if (base !== undefined) return null;
      base = ce.E;
      exponent = f.op1;
    } else polynomial.push(f);
  }
  if (base === undefined || exponent === undefined || polynomial.length === 0)
    return null;

  const bValue = base.unknowns.length > 0 ? 2 : realConstant(base);
  if (bValue === undefined || bValue <= 0 || base.isSame(1)) return null;
  // `ln b` divides: a symbolic base must be positive and not 1
  if (
    base.unknowns.length > 0 &&
    (base.isPositive !== true ||
      (base.isEqual(1) !== false &&
        base.isGreater(1) !== true &&
        base.isLess(1) !== true))
  )
    return null;
  const logBase = base.isSame(ce.E) ? ce.One : ce.function('Ln', [base]);

  // q = γ·x^n + δ
  const q = getPolynomialCoefficients(exponent, x);
  if (q === null) return null;
  const n = q.length - 1;
  if (n < 1 || n > MAX_POWER_DEGREE) return null;
  if (!q.slice(1, n).every((k) => k.isSame(0))) return null;
  const gamma = q[n];
  const delta = q[0];

  // p = α·x^m, or α·x + β for a linear q
  const p = getPolynomialCoefficients(
    polynomial.length === 1
      ? polynomial[0]
      : ce.function('Multiply', polynomial),
    x
  );
  if (p === null) return null;
  const m = p.length - 1;
  if (m < 1) return null;
  const alpha = p[m];
  let shift: Expression = ce.Zero;
  if (n === 1 && m === 1) shift = ce.function('Divide', [p[0], p[1]]);
  else if (n % m !== 0 || !p.slice(0, m).every((k) => k.isSame(0))) return null;
  const j = n / m;

  const cOverK = ce.function('Divide', [c, ce.function('Multiply', constants)]);
  if (cOverK.isSame(0)) return null;

  const symbolic = [alpha, gamma, delta, shift, cOverK, base].some(
    (e) => e.unknowns.length > 0
  );
  if (
    !symbolic &&
    [alpha, gamma, delta, shift, cOverK].some(
      (e) => realConstant(e) === undefined
    )
  )
    return null;
  // `α`, `γ` and the constant factors divide: each must be known to be
  // nonzero (`x·e^(ax) = 2` at `a = 0` is `x = 2`)
  const nonzero = (e: Expression): boolean =>
    e.isEqual(0) === false || e.isPositive === true || e.isNegative === true;
  if (![alpha, gamma, ...constants].every(nonzero)) return null;

  const scale = ce.function('Multiply', [ce.number(j), logBase, gamma]);
  // The factor `b^(γ·s − δ)`, left out when its exponent is 0
  const offset = shift.isSame(0)
    ? ce.function('Negate', [delta])
    : ce
        .function('Subtract', [ce.function('Multiply', [gamma, shift]), delta])
        .simplify();
  const r = ce.function('Divide', [
    offset.isSame(0)
      ? cOverK
      : ce.function('Multiply', [cOverK, ce.function('Power', [base, offset])]),
    alpha,
  ]);
  const z = ce.function('Multiply', [
    scale,
    ce.function('Power', [r, ce.number(j)]),
  ]);
  // A float in the equation gives float coefficients
  if (!isExactTree(expr))
    return {
      z: z.N(),
      scale: scale.N(),
      shift: shift.N(),
      n,
      j,
      symbolic,
    };
  return { z, scale, shift, n, j, symbolic };
}

/**
 * Within this distance of the branch point `-1/e` of `LambertW`, the number
 * of real branches (one or two) is not decided from the float value of `z`.
 */
const LAMBERT_BRANCH_MARGIN = 1e-9;

/**
 * The real roots of a Lambert form (`lambertWForm()`): `x e^x = 2` is
 * `W₀(2)`, and `5 = x·2^{x²}` is `√(W₀(50 ln 2)/(2 ln 2))`. The real
 * branches of `W` are `W₀` for `z ≥ -1/e` and `W₋₁` for `-1/e ≤ z < 0`: they
 * give the two real values of `w` when `-1/e < z < 0`, and no real value when
 * `z < -1/e` (the list is then empty). For `n > 1`, the real roots of
 * `x^n = w` follow. Raising to the power `j > 1` can add roots of
 * `p·b^q = -c`, so the caller checks the roots against the equation
 * (`checked`).
 *
 * Declines (`null`) when the unknown is complex (the other branches `W_k` give
 * roots that are not real: `exponentialRootFamilies()` in `solve-domain.ts`), when the equation has another
 * form, when a parameter is in it (the number of real roots depends on its
 * value), or when `z` is too close to `-1/e` to tell the number of real
 * branches.
 */
function solveByLambertW(
  expr: Expression,
  x: string,
  trace?: RuleSteps
): { roots: Expression[]; checked: boolean } | null {
  const ce = expr.engine;
  if (isComplexUnknown(ce, x)) return null;
  const form = lambertWForm(expr, x);
  if (form === null || form.symbolic) return null;
  const { z, scale, shift, n, j } = form;

  const zValue = realConstant(z);
  if (zValue === undefined || zValue === 0) return null;
  let branches = [0];
  if (!ce.function('Multiply', [z, ce.E]).simplify().isSame(-1)) {
    const d = zValue * Math.E + 1;
    if (Math.abs(d) < LAMBERT_BRANCH_MARGIN) return null;
    if (d < 0) return { roots: [], checked: true };
    if (zValue < 0) branches = [0, -1];
  }

  const roots: Expression[] = [];
  for (const k of branches) {
    const w = ce.function('Divide', [
      k === 0
        ? ce.function('LambertW', [z])
        : ce.function('LambertW', [z, ce.number(k)]),
      scale,
    ]);
    if (n === 1) {
      roots.push(ce.function('Subtract', [w, shift]));
      continue;
    }
    // The real roots of x^n = w
    const wValue = realConstant(w);
    if (wValue === undefined || wValue === 0) return null;
    const odd = n % 2 === 1;
    const inverse = ce.number([1, n]);
    if (wValue > 0) {
      const root = ce.function('Power', [w, inverse]);
      roots.push(root);
      if (!odd) roots.push(ce.function('Negate', [root]));
    } else if (odd) {
      roots.push(
        ce.function('Negate', [
          ce.function('Power', [ce.function('Negate', [w]), inverse]),
        ])
      );
    }
  }

  traceStep(trace, 'solve.lambert-w', rootsAsEquations(ce, x, roots));
  return { roots, checked: j > 1 };
}

/**
 * Zero-product solving: the real roots of a product are the union of the roots
 * of its factors (a product is zero iff one factor is). Handles equations that
 * factor into several x-containing factors — e.g. `ln(x)·(x − 1) = 0` or the
 * already-factored `(x + 1)·(sin²x + 1)²·cos³(3x) = 0`. A factor `fⁿ` (n a
 * positive constant) contributes the roots of `f`; constant and x-free factors
 * contribute none.
 *
 * Operates on the product form directly — CE's polynomial `Factor` does not
 * factor transcendental products — so it complements the polynomial paths.
 * The factors are the x-containing operands of a `Multiply`, or `expr` itself
 * when it is a `Power` containing x. Returns `null` unless there are at least
 * `minFactors` of them (2 by default: a single factor is solved by the caller).
 *
 * The roots are all the roots of the product only when each factor gives all
 * its roots. A factor that gives no root can have roots that the root finder
 * does not find: `(x - 2)(x + e^x) = 0` gives only `2`, but `x + e^x = 0` has
 * the root `-W(1) ≈ -0.567`. When a factor gives no root and
 * `factorHasNoRoot()` cannot show that it has no root, or a factor gives a
 * part of its roots, `stats.partial` is set to `true`. An empty list (no real
 * root) is returned only when all the factors are decided; otherwise `null`.
 */
function solveByZeroProduct(
  expr: Expression,
  x: string,
  depth: number,
  trace?: RuleSteps,
  stats?: {
    partial?: boolean;
    undecided?: boolean;
    userRule?: boolean;
    complexRootRemoved?: boolean;
  },
  minFactors = 2
): ReadonlyArray<Expression> | null {
  if (depth >= 3) return null; // recursion backstop
  const factors = isFunction(expr, 'Multiply')
    ? expr.ops!.filter((f) => f.has(x))
    : isFunction(expr, 'Power') && expr.has(x)
      ? [expr]
      : [];
  if (factors.length < minFactors) return null;

  let partial = false;
  // A root of a factor was removed by a check that was not decided
  let undecided = false;
  // A factor was solved by a template that the host added to `ce.solveRules`
  let userRule = false;
  // A strategy removed a root of a factor because it is not real
  let complexRootRemoved = false;
  // The factor bases whose roots are collected (a factor `fⁿ`, n > 0,
  // contributes the roots of `f`; n ≤ 0 contributes none).
  const bases: Expression[] = [];
  for (const f of factors) {
    let base = f;
    if (isFunction(f, 'Power') && f.op1.has(x) && !f.op2.has(x)) {
      if (f.op2.isPositive !== true) {
        // fⁿ with n ≤ 0: no extra roots. With an exponent of unknown sign,
        // the roots of `f` can be roots of the product.
        if (f.op2.isNonPositive !== true) partial = true;
        continue;
      }
      base = f.op1;
    }
    bases.push(base);
  }

  if (trace && bases.length > 0) {
    const ce = expr.engine;
    traceStep(
      trace,
      'solve.factor-zero-product',
      ce.function(
        'List',
        bases.map((b) => asEquation(b, x))
      )
    );
  }

  const roots: Expression[] = [];
  for (const base of bases) {
    const factorStats = {
      candidates: false,
      undecided: false,
      partial: false,
      userRule: false,
      complexRootRemoved: false,
    };
    const factorRoots = stepUnivariateRoots(
      base,
      x,
      depth + 1,
      undefined,
      factorStats
    );
    if (factorStats.partial) partial = true;
    if (factorStats.undecided) undecided = true;
    if (factorStats.userRule) userRule = true;
    if (factorStats.complexRootRemoved) complexRootRemoved = true;
    if (factorRoots.length === 0 && !factorHasNoRoot(base, x, factorStats))
      partial = true;
    roots.push(...factorRoots);
  }
  // No root: the empty list (no real root) is given only when every factor
  // was decided, for an unknown that is real.
  if (
    roots.length === 0 &&
    (partial ||
      undecided ||
      userRule ||
      bases.length === 0 ||
      !isRealUnknown(expr.engine, x))
  )
    return null;
  if (partial && stats) stats.partial = true;
  if (undecided && stats) stats.undecided = true;
  if (userRule && stats) stats.userRule = true;
  if (complexRootRemoved && stats) stats.complexRootRemoved = true;
  return roots;
}

/**
 * True when `expr` has a `Sin` or a `Cos` of `n·x`, for an integer `n` with
 * `|n| ≥ 2`.
 */
function hasMultipleAngleTrig(expr: Expression, x: string): boolean {
  if (!isFunction(expr)) return false;
  if (
    (expr.operator === 'Sin' || expr.operator === 'Cos') &&
    isFunction(expr.op1, 'Multiply') &&
    expr.op1.nops === 2
  ) {
    const [a, b] = expr.op1.ops;
    const n = isSymbol(b, x)
      ? asExactSmallInteger(a)
      : isSymbol(a, x)
        ? asExactSmallInteger(b)
        : null;
    if (n !== null && Math.abs(n) >= 2) return true;
  }
  return expr.ops.some((op) => hasMultipleAngleTrig(op, x));
}

/**
 * The roots of an equation with a sine or a cosine of a multiple of the
 * unknown, `sin(x) + sin(2x) = 0` or `cos(2x) + cos(x) = 0`.
 *
 * The multiple angles are expanded (`TrigExpand`), which gives a polynomial
 * in `s = sin(x)` and `c = cos(x)`. The common power of `s` and of `c` is
 * taken out of it, and when the remaining factor has only even powers of
 * `s`, they are written with `s² = 1 − c²`, which gives a polynomial in `c`.
 * Then the factors are solved as a zero product: `sin(x)·(1 + 2cos(x))`, or
 * `(2cos(x) − 1)·(cos(x) + 1)`. Returns `null` when the equation has no
 * multiple angle, or has no such form. A candidate root is checked against the
 * original equation by the caller.
 */
function solveByMultipleAngleTrig(
  expr: Expression,
  x: string,
  depth: number,
  trace?: RuleSteps,
  stats?: {
    partial?: boolean;
    undecided?: boolean;
    userRule?: boolean;
    complexRootRemoved?: boolean;
  }
): ReadonlyArray<Expression> | null {
  if (depth >= 3) return null;
  if (!hasMultipleAngleTrig(expr, x)) return null;
  const ce = expr.engine;
  const expanded = ce.function('TrigExpand', [expr]).evaluate();
  if (hasMultipleAngleTrig(expanded, x)) return null;

  const isTrigOfX = (f: Expression, op: string): boolean =>
    isFunction(f, op) && isSymbol(f.op1, x);
  // One term as its power of `s`, its power of `c`, and the other factors.
  // `undefined` for a term with another use of `sin(x)` or `cos(x)`.
  const split = (
    term: Expression
  ): { s: number; c: number; rest: Expression[] } | undefined => {
    const out = { s: 0, c: 0, rest: [] as Expression[] };
    if (isFunction(term, 'Negate')) {
      out.rest.push(ce.NegativeOne);
      term = term.op1;
    }
    for (const f of isFunction(term, 'Multiply') ? term.ops : [term]) {
      if (isTrigOfX(f, 'Sin')) out.s += 1;
      else if (isTrigOfX(f, 'Cos')) out.c += 1;
      else if (
        isFunction(f, 'Power') &&
        (isTrigOfX(f.op1, 'Sin') || isTrigOfX(f.op1, 'Cos'))
      ) {
        const n = asExactSmallInteger(f.op2);
        if (n === null || n < 1) return undefined;
        if (isTrigOfX(f.op1, 'Sin')) out.s += n;
        else out.c += n;
      } else if (f.has(x)) return undefined;
      else out.rest.push(f);
    }
    return out;
  };
  const parts = (isFunction(expanded, 'Add') ? expanded.ops : [expanded]).map(
    split
  );
  if (parts.some((p) => p === undefined)) return null;
  const terms = parts as { s: number; c: number; rest: Expression[] }[];
  const s = Math.min(...terms.map((t) => t.s));
  const c = Math.min(...terms.map((t) => t.c));
  const sinX = ce.function('Sin', [ce.symbol(x)]);
  const cosX = ce.function('Cos', [ce.symbol(x)]);
  const evenS = terms.every((t) => (t.s - s) % 2 === 0);
  const quotient: Expression[] = terms.map((t) =>
    ce.function('Multiply', [
      ...t.rest,
      ce.function('Power', [cosX, ce.number(t.c - c)]),
      evenS
        ? ce.function('Power', [
            ce.function('Subtract', [ce.One, ce.function('Square', [cosX])]),
            ce.number((t.s - s) / 2),
          ])
        : ce.function('Power', [sinX, ce.number(t.s - s)]),
    ])
  );
  const rest: Expression = expand(ce.function('Add', quotient));
  const bases: Expression[] = [];
  if (s > 0) bases.push(sinX);
  if (c > 0) bases.push(cosX);
  if (rest.has(x)) bases.push(rest);
  else if (rest.is(0)) return null;
  if (bases.length === 0) return null;

  if (trace)
    traceStep(
      trace,
      'solve.factor-zero-product',
      ce.function(
        'List',
        bases.map((b) => asEquation(b, x))
      )
    );
  if (bases.length >= 2)
    return solveByZeroProduct(
      ce.function('Multiply', bases),
      x,
      depth,
      undefined,
      stats
    );
  const factorStats = {
    candidates: false,
    undecided: false,
    partial: false,
    userRule: false,
    complexRootRemoved: false,
  };
  const roots = stepUnivariateRoots(
    bases[0],
    x,
    depth + 1,
    undefined,
    factorStats
  );
  if (stats) {
    if (factorStats.partial) stats.partial = true;
    if (factorStats.undecided) stats.undecided = true;
    if (factorStats.userRule) stats.userRule = true;
    if (factorStats.complexRootRemoved) stats.complexRootRemoved = true;
    if (roots.length === 0 && !factorHasNoRoot(bases[0], x, factorStats))
      stats.partial = true;
  }
  return roots.length === 0 ? null : roots;
}

/**
 * Return `true` when the root finder can show that the factor `f` of a
 * product has no real root, after it gave no root for `f`:
 * - it found candidate roots, and it rejected each one by a decided check
 *   (`stats`, see `findUnivariateRoots()`). This is not a proof when a
 *   candidate came from a root template that the host added to
 *   `ce.solveRules` (`stats.userRule`): the template can be wrong, as
 *   `emptyRootsAnswer()` also states. With the template `J₀(x) → 0`, the
 *   candidate `0` of `J₀(x) = 0` is rejected, but `J₀` has real roots;
 * - `f` is a polynomial in `x` with numeric coefficients, and its numeric
 *   real roots (`realPolynomialRoots()`) are an empty list (`x^4 + 1`). A
 *   polynomial with a symbolic coefficient can have a root that the root
 *   finder does not give: `x^3 + a·x + 1` gives no root, but a real cubic
 *   always has a real root;
 * - `f` is `b^g(x)` with a constant base `b` that is not 0 (`e^x`);
 * - `f` is positive, or negative, for each real `x` (`e^x + 1`).
 */
function factorHasNoRoot(
  f: Expression,
  x: string,
  stats: { candidates: boolean; undecided: boolean; userRule?: boolean }
): boolean {
  if (stats.candidates && !stats.undecided && !stats.userRule) return true;
  const coeffs = getPolynomialCoefficients(f, x);
  if (coeffs !== null) {
    const values: number[] = [];
    for (const c of coeffs) {
      const v = c.N();
      if (!Number.isFinite(v.re) || v.im !== 0) return false;
      values.push(v.re);
    }
    const roots = realPolynomialRoots(values, f.engine._deadline);
    return roots !== null && roots.length === 0;
  }
  if (
    isFunction(f, 'Power') &&
    !f.op1.has(x) &&
    f.op1.unknowns.length === 0 &&
    !hasArbitraryConstant(f.op1) &&
    f.op1.is(0) === false
  )
    return true;
  // The sign of `f` for a real `x`: replace `x` with a symbol declared real.
  const ce = f.engine;
  ce.pushScope();
  try {
    const name = '_zero_product_x';
    ce.declare(name, 'real');
    const g = f.subs({ [x]: ce.symbol(name) });
    return g.isPositive === true || g.isNegative === true;
  } finally {
    ce.popScope();
  }
}

/**
 * `true` when `f` is `c/p(x)`, with `c` free of the unknown `x` and not zero,
 * and `p(x)` a polynomial of degree 1 or more (`1/(x² + 1)`,
 * `(x - 1)^(-2)`, `3/(x(x + 1))`). Then `f = 0` has no root: a polynomial
 * has a finite value at each `x`, real or complex, thus `c/p(x)` is not zero,
 * and the roots of `p` are not in the domain of `f`. A numerator with a
 * parameter (`a/(x² + 1)`) is read as nonzero, as for `a·x = 0`, which gives
 * `[0]`. The zero test has no tolerance: `sin(10^{-20})` is not zero. The
 * denominator must be a polynomial: `1/tan(x)` is zero at `π/2`.
 */
function isNonzeroOverPolynomial(f: Expression, x: string): boolean {
  if (f.numerator.has(x) || hasArbitraryConstant(f.numerator)) return false;
  // The numerator is reduced first: `(a + 1)² - a² - 2a - 1` is zero for each
  // `a`, and the equation then holds for each `x`.
  const numerator = expand(f.numerator).simplify();
  const zero = numerator.isEqual(0);
  if (zero === true) return false;
  if (numerator.unknowns.length === 0 && zero !== false) return false;
  return polynomialDegree(f.denominator, x) >= 1;
}

/**
 * `tan(f(arg))` as an algebraic expression in `arg`, for a real-principal-branch
 * inverse-trig function `f`; `null` for anything else. Used to clear two
 * *different* inverse-trig functions from an equation `g(x) = h(x)` by applying
 * `tan` to both sides (ROADMAP B9).
 */
function tanOfInverseTrig(op: string, arg: Expression): Expression | null {
  const ce = arg.engine;
  const sqrt1mSq = () => ce.function('Sqrt', [ce.One.sub(arg.pow(2))]);
  switch (op) {
    case 'Arctan':
      return arg; // tan(arctan x) = x
    case 'Arcsin':
      return arg.div(sqrt1mSq()); // tan(arcsin x) = x / √(1−x²)
    case 'Arccos':
      return sqrt1mSq().div(arg); // tan(arccos x) = √(1−x²) / x
    default:
      return null;
  }
}

/**
 * Solve `g(x) = h(x)` where `g` and `h` are two *different* inverse-trig
 * functions of the unknown (e.g. `arcsin x = arctan x`, `arccos x = arctan x`),
 * by applying `tan` to both sides to clear the inverse functions, then solving
 * the resulting algebraic equation. SymPy errors on these; CE returned nothing.
 *
 * `tan` is periodic, so this can introduce roots where the two angles differ by
 * a multiple of π — the caller validates every candidate against the original
 * equation, which removes them. Returns `null` when the pattern does not apply.
 */
function solveInverseTrigEquation(
  lhs: Expression,
  rhs: Expression,
  x: string,
  depth: number,
  trace?: RuleSteps,
  stats?: RootStats
): Expression[] | null {
  if (depth >= 3) return null; // recursion backstop
  if (!isFunction(lhs) || !isFunction(rhs)) return null;
  if (lhs.nops !== 1 || rhs.nops !== 1) return null;
  // The same-function case `f(u) = f(v)` is already handled by the injective
  // peel; this strategy is for two *different* inverse-trig heads.
  if (lhs.operator === rhs.operator) return null;
  if (!lhs.op1.has(x) || !rhs.op1.has(x)) return null;

  const tanL = tanOfInverseTrig(lhs.operator, lhs.op1);
  const tanR = tanOfInverseTrig(rhs.operator, rhs.op1);
  if (tanL === null || tanR === null) return null;

  const ce = lhs.engine;
  traceStep(trace, 'solve.apply-tangent', ce.function('Equal', [tanL, tanR]));
  const child = childStats();
  const roots = stepUnivariateRoots(
    ce.function('Equal', [tanL, tanR]),
    x,
    depth + 1,
    undefined,
    child
  );
  if (roots.length === 0) return null;
  adoptChildStats(stats, child);
  return [...roots];
}

/**
 * The candidate roots of `expr = 0` when exactly one term of `expr` contains
 * the unknown `x` and that term is a logarithm times a constant `k`:
 * `ln(u) + c = 0` gives `u = e^(-c)`, `-ln(u) + c = 0` gives `u = e^c`,
 * `k·ln(u) + c = 0` gives `u = e^(-c/k)`, and `log_b(u) + c = 0` gives
 * `u = b^(-c)`. The equation for `u` is solved by `findUnivariateRoots()`,
 * thus `2·ln|x| - 2 = 0` (the simplified form of `ln(x²) = 2`) gives both
 * roots `e` and `-e`, and `ln(2x + 1) = 1` gives `(e - 1)/2`. `null` when
 * `expr` does not have this form, or when the recursion is too deep. The
 * roots are candidates: the caller checks them against the original
 * equation. `stats.partial`, `stats.undecided` and `stats.userRule` are set
 * from the solution of the equation for `u`. When the base is not known to
 * be positive and different from 1, each root is checked against
 * `original` (the equation as it was given, `expr` by default) and then
 * guarded by that condition.
 *
 * Two forms are left to the root templates and the harmonization rules,
 * which a host can replace (`ce.solveRules`): a natural logarithm of the
 * unknown itself (`ln(x) + c = 0`, `solve.logarithm-natural`), a logarithm
 * of the unknown itself with an explicit positive base and `c ≠ 0`
 * (`log_2(x) = 3`, `solve.logarithm-base`), and `ln(u) = 0` (the
 * harmonization rule `ln(f(x)) → f(x) - 1`). No template or rule matches the
 * other forms, thus this function solves them: `log(x) = 2` (base 10),
 * `log_2(x) = 0`, `log(x² - 3) = 0`.
 */
function solveSingleLogarithm(
  expr: Expression,
  x: string,
  depth: number,
  stats?: RootStats,
  original: Expression = expr
): ReadonlyArray<Expression> | null {
  if (depth > 2) return null;
  const ce = expr.engine;
  const terms = isFunction(expr, 'Add') ? expr.ops : [expr];
  const withX = terms.filter((t) => t.has(x));
  if (withX.length !== 1) return null;
  const term = withX[0];
  const negated = isFunction(term, 'Negate');
  let log = isFunction(term, 'Negate') ? term.op1 : term;
  // The constant `k` of a term `k·log(u)`, when it is not 1 or -1
  let k: Expression | undefined;
  if (isFunction(log, 'Multiply')) {
    const factors = log.ops.filter((f) => f.has(x));
    if (factors.length !== 1) return null;
    k = ce.function(
      'Multiply',
      log.ops.filter((f) => !f.has(x))
    );
    if (negated) k = k.neg();
    log = factors[0];
  }
  if (!isFunction(log)) return null;
  let base: Expression | undefined;
  // A logarithm with an explicit base (`log_2(x)`, not `log(x)`)
  let explicitBase = false;
  if (log.operator === 'Ln') base = ce.E;
  else if (log.operator === 'Log') {
    const b = log.op2;
    explicitBase = b !== undefined && !isSymbol(b, 'Nothing');
    base = explicitBase ? b! : ce.number(10);
    if (base.has(x)) return null;
  } else return null;
  const argument = log.op1;
  const rest = terms.filter((t) => !t.has(x));
  const c =
    rest.length === 0
      ? ce.Zero
      : rest.length === 1
        ? rest[0]
        : ce.function('Add', rest);
  // Leave to the root templates and the harmonization rules the forms that
  // they solve (see the comment of this function).
  if (log.operator === 'Ln' && (isSymbol(argument, x) || c.isSame(0)))
    return null;
  if (
    explicitBase &&
    isSymbol(argument, x) &&
    !c.isSame(0) &&
    base.isPositive === true
  )
    return null;
  // ln(u) = -c, or ln(u) = c when the logarithm term is negated, or
  // ln(u) = -c/k.
  const exponent =
    k !== undefined
      ? ce.function('Divide', [c.neg(), k])
      : negated
        ? c
        : c.neg();
  const value = powerOfBase(base, exponent);
  const child = childStats();
  const roots = stepUnivariateRoots(
    ce.function('Equal', [argument, value]),
    x,
    depth + 1,
    undefined,
    child
  );
  if (roots.length === 0) return null;
  adoptChildStats(stats, child);
  // `log_b` is defined only for a base `b > 0` with `b ≠ 1`: `log_a(x) = 3`
  // has the root `a^3` only for such an `a`. When this is not known, each
  // root is guarded (`If(0 < b ∧ b ≠ 1, root)`), and a guard that is
  // false removes the root (`conditionalRoot()`). The caller checks a
  // guarded root less strictly than a bare root (a check that is not
  // decided keeps it), thus the roots are checked here first against the
  // original equation `original`, while they are bare: the root
  // `-√(a + 1) - 1` of the combined form of `log_a(x) + log_a(x + 2) = 1`
  // is not kept.
  if (base.isPositive === true && base.isEqual(1) === false) return roots;
  // A base with a constant part that is not real (`1 + i`, `i`, `a + i`)
  // is not a real base, and `0 < b` is `False` for it, since a value that
  // is not real has no order. The logarithm of such a base is defined for
  // `b ≠ 0` and `b ≠ 1` (`log_b(u) = ln(u)/ln(b)`): `log_{1+i}(x) = 2` has
  // the root `(1 + i)² = 2i`. The positivity guard is kept for a real base.
  const hasNonRealConstantPart = (e: Expression): boolean => {
    if (e.unknowns.length === 0) return !e.type.matches('real');
    return isFunction(e) && e.ops.some(hasNonRealConstantPart);
  };
  const guard = ce.function('And', [
    hasNonRealConstantPart(base)
      ? ce.function('NotEqual', [base, ce.Zero])
      : ce.function('Less', [ce.Zero, base]),
    ce.function('NotEqual', [base, ce.One]),
  ]);
  return validateRoots(original, x, roots, undefined, stats).flatMap((root) => {
    const guarded = conditionalRoot(ce, root, guard);
    return guarded === null ? [] : [guarded];
  });
}

/**
 * Return `true` when the declared type of the unknown `x` lets it take a
 * value that is not real (`complex`, `imaginary`). Over the complex numbers,
 * `|u(x)| = r` and `b^g(x) = r` have a curve or an infinite number of roots:
 * the strategies that split `|u|` into `±u`, or that take the logarithm of
 * both sides, find only some of them.
 */
function isComplexUnknown(ce: ComputeEngine, x: string): boolean {
  const type = unknownType(ce, x);
  return type.matches('complex') && !type.matches('real');
}

/**
 * Return `true` when the numeric value of `root` is a finite number, real or
 * complex: `arcsin(2)` and `ln(-1)` are, `ln(0)` is not.
 */
function isFiniteNumericValue(root: Expression): boolean {
  const n = withConstantValues(root).N();
  return isNumber(n) && Number.isFinite(n.re) && Number.isFinite(n.im);
}

/**
 * The type of the unknown `x` that the solver reads: its declared type, or
 * `unknown` when its type was inferred from the value assigned to it.
 *
 * An assignment infers the type of a symbol from the value (`x := 5` gives
 * `x` the type `integer`). That type states what the value is, not what an
 * unknown of an equation can be: with the inferred type, the solver kept
 * the integer roots only, and `Solve(2x = 1, x)` was `[]`, which states that
 * there is no solution. A type inferred from the uses of a symbol with no
 * value (`n` in `k(n)`) is kept.
 */
export function unknownType(ce: ComputeEngine, x: string): Expression['type'] {
  const symbol = ce.symbol(x);
  // The value itself is hidden while the operator runs.
  if (
    isSymbol(symbol) &&
    hasInferredType(symbol) &&
    (symbol.value !== undefined ||
      (symbol.valueDefinition as { _presentValue?: Expression } | undefined)
        ?._presentValue !== undefined)
  )
    return ce.type('unknown');
  return typeWithFacts(symbol);
}

/**
 * Return `true` when `expr` is real for each real value of the unknown `x`
 * (`isRealForSolve()`): `x + i` is not real, `x + a` is real for a
 * parameter `a` whose type is not declared, and `x + c` is not known to be
 * real for a `c` declared `complex`. The result is `false` when this is not
 * known, and when the unknown can take a value that is not real
 * (`isComplexUnknown()`).
 */
function isRealForRealUnknown(expr: Expression, x: string): boolean {
  if (isComplexUnknown(expr.engine, x)) return false;
  return isRealForSolve(expr, x) === true;
}

/**
 * Return `true` when the symbol `name` is a parameter that the solver reads
 * as a real number (see `isRealForSolve()`): it has no value, and its type
 * was not declared, only inferred from its uses. An inferred type that
 * excludes the reals (`imaginary`) is kept.
 */
function isGenericRealParameter(ce: ComputeEngine, name: string): boolean {
  const symbol = ce.symbol(name);
  if (!isSymbol(symbol) || symbol.value !== undefined) return false;
  // A free name (`binding-unit.ts`) has an inferred type
  // (`hasInferredType()`).
  if (!hasInferredType(symbol)) return false;
  const type = typeWithFacts(symbol);
  return type.isUnknown || ce.type('real').matches(type);
}

/**
 * Whether `expr` is real, by its type, under the rules of the solver for its
 * symbols. `true` or `false` when this is decided, `undefined` otherwise.
 *
 * - The unknown `unknown`, when it is given, is replaced by a symbol
 *   declared real: the result is "real for each real value of the unknown".
 * - A parameter (a symbol other than the unknown, with no value) whose type
 *   was not declared is real, as `simplify()` reads an undeclared symbol
 *   (`docs/SIMPLIFY.md`, generic real policy). Its type is only inferred
 *   from its uses (`unknown` or `number`): `|x - a| = 2` gives `a - 2` and
 *   `a + 2`. A parameter with a declared type keeps its type: a parameter
 *   declared `complex` can be complex, and `|x - c| = 2` has no answer.
 *
 * Each such symbol is replaced by a symbol declared `real` in a new scope,
 * and the result is the extended-real membership of the type of `expr`
 * (`isExtendedReal`), or `true` when each number that `expr` can be is real
 * (`isRealWhereNumber()`).
 */
function isRealForSolve(
  expr: Expression,
  unknown?: string
): boolean | undefined {
  const ce = expr.engine;
  const names = expr.unknowns.filter(
    (name) => name === unknown || isGenericRealParameter(ce, name)
  );
  // An arbitrary constant is read as a symbol with no type: a generic real
  // parameter (user decision, 2026-11-12).
  const constants = hasArbitraryConstant(expr);
  if (names.length === 0 && !constants) return isRealWhereNumber(expr);
  ce.pushScope();
  try {
    const substitution: Record<string, Expression> = {};
    let i = 0;
    const scratchSymbol = (): Expression => {
      let scratch: string;
      do scratch = `_real_solve_${i++}`;
      while (expr.has(scratch));
      ce.declare(scratch, 'real');
      return ce.symbol(scratch);
    };
    for (const name of names) substitution[name] = scratchSymbol();
    let real = expr.subs(substitution);
    if (constants) {
      const scratch = new Map<number, Expression>();
      real = replaceArbitraryConstants(real, (operator, k) => {
        if (operator !== 'ArbitraryConstant') return undefined;
        if (!scratch.has(k)) scratch.set(k, scratchSymbol());
        return scratch.get(k);
      });
    }
    return isRealWhereNumber(real);
  } finally {
    ce.popScope();
  }
}

/**
 * The extended-real membership of the type of `expr` (`isExtendedReal`),
 * or `true` when the type admits a real number and no number that is not
 * real, and its other values are infinite or `NaN`.
 *
 * The type of `1/x` for a real `x` is `infinity | nan | real`: at `x = 0`
 * the quotient is the pole `~oo`, which is not on the extended real line,
 * so `isExtendedReal` does not decide. But each finite value of `1/x` is
 * real. A root is a number: where a parametric root is infinite or `NaN`,
 * the equation has no root of that form, and the substitution of the root
 * into the equation does not give zero. So `1/x` is a real root of
 * `t·x = 1` for a real `t`, as `1/x` is when `t` has no declared type.
 */
function isRealWhereNumber(expr: Expression): boolean | undefined {
  const real = expr.isExtendedReal;
  if (real !== undefined) return real;
  const type = typeWithFacts(expr);
  if (type.matches(REAL_OR_NON_FINITE_TYPE) && !type.matches(NON_FINITE_TYPE))
    return true;
  return undefined;
}

/**
 * Whether the root `root` is real: `true` or `false` when this is decided,
 * `undefined` otherwise. The type of the root decides it when it can, with
 * the rules of `isRealForSolve()` (a parameter whose type is not declared is
 * real: `ln(2) - a` is real). A root
 * with no free symbol whose numeric value has an imaginary part that is much
 * larger than the rounding error is not real (`√(-ln 2)`).
 */
function isRealRoot(root: Expression): boolean | undefined {
  const byType = isRealForSolve(root);
  if (byType !== undefined) return byType;
  if (root.unknowns.length > 0) return undefined;
  const v = root.N();
  if (!Number.isFinite(v.re) || !Number.isFinite(v.im)) return undefined;
  if (Math.abs(v.im) > 1e-9 * Math.max(1, Math.abs(v.re))) return false;
  // The type of `arcsin(arccos(9/10))` is `complex`, because the type of an
  // inverse trig function does not use the value of its argument. Its
  // structure can show that it is real (`isRealConstant()`).
  if (isRealConstant(root)) return true;
  return undefined;
}

/**
 * A condition on the parameters of `root` that holds exactly where `root` is
 * real, or `undefined` when no such condition is found. The root must be
 * `p + q·√r`, with one radicand `r`, where `p`, `q` and `r` are real
 * (`isRealForSolve()`: a parameter whose type is not declared is real) and
 * `q` is a number that is not 0. The condition is then `0 ≤ r`: for `r < 0`
 * the imaginary part of the root is `q·√(-r)`, which is not 0. For
 * `x² = a`, the roots `√a` and `-√a` are real where `0 ≤ a`, and the roots
 * `-1/2 ± √(4a + 1)/2` of `x² + x = a` where `0 ≤ 4a + 1`.
 *
 * For another form (two radicands, a coefficient `q` with a parameter, which
 * can be 0, a logarithm), the result is `undefined`.
 */
export function realRootGuard(root: Expression): Expression | undefined {
  const ce = root.engine;
  const radicals = root.getSubexpressions('Sqrt');
  if (radicals.length === 0 || !isFunction(radicals[0])) return undefined;
  const r = radicals[0].op1;
  if (!radicals.every((s) => isFunction(s) && s.nops === 1 && s.op1.isSame(r)))
    return undefined;
  if (r.unknowns.length === 0 || isRealForSolve(r) !== true) return undefined;
  ce.pushScope();
  try {
    let name: string;
    let i = 0;
    do name = `_sqrt_${i++}`;
    while (root.has(name));
    const t = ce.symbol(name);
    // `root` with each `√r` replaced by `t`.
    const replace = (e: Expression): Expression => {
      if (!isFunction(e)) return e;
      if (e.operator === 'Sqrt' && e.op1.isSame(r)) return t;
      return ce.function(e.operator, e.ops.map(replace));
    };
    const coefficients = getPolynomialCoefficients(replace(root), name);
    if (coefficients?.length !== 2) return undefined;
    const [p, q] = coefficients;
    if (q.unknowns.length > 0 || isRealRoot(q) !== true) return undefined;
    const qValue = q.N().re;
    if (!Number.isFinite(qValue) || Math.abs(qValue) < 1e-9) return undefined;
    if (isRealForSolve(p) !== true) return undefined;
  } finally {
    ce.popScope();
  }
  return ce.function('LessEqual', [ce.Zero, r]);
}

/**
 * Return `true` when `expr`, an expression with no free symbol, is a real
 * number by its structure: a real literal or constant, or a sum, product,
 * quotient or real function of such expressions. An `arcsin` or `arccos` is
 * real when its argument is real and in `[-1, 1]`, a square root or a
 * logarithm when its argument is real and positive, and a power when its
 * base is real and its exponent an integer, or its base positive and its
 * exponent real. The tests of a sign or of `[-1, 1]` use the numeric value
 * of the argument, with a margin much larger than its rounding error: a
 * value near a bound (`arcsin(1 - 10^-15)`) is not decided, and the result
 * is then `false`.
 *
 * The caller also checks that the numeric value is finite: a quotient by 0
 * is not a real number.
 */
function isRealConstant(expr: Expression): boolean {
  if (expr.unknowns.length > 0) return false;
  if (expr.isExtendedReal === true) return true;
  if (!isFunction(expr)) return false;
  // The numeric value of `x` when `x` is real, or `NaN`.
  const value = (x: Expression): number => {
    if (!isRealConstant(x)) return NaN;
    const v = x.N().re;
    return Number.isFinite(v) ? v : NaN;
  };
  const margin = (v: number): number => 1e-9 * Math.max(1, Math.abs(v));
  const ops = expr.ops;
  switch (expr.operator) {
    case 'Add':
    case 'Subtract':
    case 'Negate':
    case 'Multiply':
    case 'Divide':
    case 'Square':
    case 'Sin':
    case 'Cos':
    case 'Arctan':
    case 'Exp':
    case 'Sinh':
    case 'Cosh':
    case 'Tanh':
    case 'Arsinh':
      return ops.every((op) => isRealConstant(op));
    case 'Arcsin':
    case 'Arccos': {
      if (ops.length !== 1) return false;
      const v = value(ops[0]);
      return Math.abs(v) <= 1 - margin(1);
    }
    case 'Sqrt':
    case 'Ln': {
      if (ops.length !== 1) return false;
      const v = value(ops[0]);
      return v > margin(v);
    }
    case 'Power': {
      if (ops.length !== 2 || !isRealConstant(ops[1])) return false;
      if (ops[1].isInteger === true) return isRealConstant(ops[0]);
      const base = value(ops[0]);
      return base > margin(base);
    }
    case 'LambertW': {
      // `W₀` is real from `-1/e`, and `W₋₁` from `-1/e` to 0 (the margin
      // leaves out the branch point, where the real kernels give `NaN`)
      const k = ops.length === 2 ? asSmallInteger(ops[1]) : 0;
      if (ops.length < 1 || ops.length > 2 || (k !== 0 && k !== -1))
        return false;
      const v = value(ops[0]);
      if (!(v + 1 / Math.E > margin(v))) return false;
      return k === 0 || v < -margin(v);
    }
  }
  return false;
}

/**
 * The real roots of `roots`: a root that is not real is removed. Returns
 * `null` when it is not known whether a root is real.
 */
function realRootsOnly(roots: ReadonlyArray<Expression>): Expression[] | null {
  const result: Expression[] = [];
  for (const root of roots) {
    const real = isRealRoot(restrictionParts(root)?.value ?? root);
    if (real === undefined) return null;
    if (real) result.push(root);
  }
  return result;
}

/**
 * `b^e`, with `b^(log_b(v))` written as `v`: the root of
 * `log_2(x + 1) = log_2(3) + 1` is `-1 + 2·3`, not `-1 + 2^(1 + log_2(3))`.
 * The identity holds for each `v ≠ 0`, also for a complex `v`:
 * `b^(log_b(v)) = e^(ln(b)·ln(v)/ln(b)) = e^(ln(v)) = v`. A sum in the
 * exponent is split (`b^(p + q) = b^p·b^q`) only when a term is such a
 * logarithm.
 */
function powerOfBase(base: Expression, exponent: Expression): Expression {
  const ce = base.engine;
  // `v` when `e` is `log_b(v)` with the base `base`, otherwise `undefined`.
  const logArgument = (e: Expression): Expression | undefined => {
    if (isFunction(e, 'Ln') && isLibraryConstant(base, 'ExponentialE'))
      return e.op1;
    if (!isFunction(e, 'Log')) return undefined;
    const b = e.op2;
    const logBase = b === undefined || isSymbol(b, 'Nothing') ? 10 : b;
    if (typeof logBase === 'number') return base.isSame(10) ? e.op1 : undefined;
    return logBase.isSame(base) ? e.op1 : undefined;
  };
  const terms = isFunction(exponent, 'Add') ? exponent.ops : [exponent];
  const factors: Expression[] = [];
  const others: Expression[] = [];
  for (const t of terms) {
    const v = logArgument(t);
    if (v !== undefined) factors.push(v);
    else others.push(t);
  }
  if (factors.length === 0) return ce.function('Power', [base, exponent]);
  if (others.length > 0)
    factors.push(
      ce.function('Power', [
        base,
        others.length === 1 ? others[0] : ce.function('Add', others),
      ])
    );
  return factors.length === 1 ? factors[0] : ce.function('Multiply', factors);
}

/**
 * Write `expr` as `k·f + c`, where `f` is the only factor with the unknown
 * `x` of the only term with `x`, and `k` and `c` are free of `x`:
 * `-2·|x - 1| + 4` gives `k = -2`, `f = |x - 1|` and `c = 4`. Returns `null`
 * when `expr` does not have this form.
 */
function splitScaledTerm(
  expr: Expression,
  x: string
): { k: Expression; f: Expression; c: Expression } | null {
  const ce = expr.engine;
  const terms = isFunction(expr, 'Add') ? expr.ops : [expr];
  const withX = terms.filter((t) => t.has(x));
  if (withX.length !== 1) return null;
  let f = withX[0];
  const negated = isFunction(f, 'Negate');
  if (isFunction(f, 'Negate')) f = f.op1;
  let k: Expression = ce.One;
  if (isFunction(f, 'Multiply')) {
    const factors = f.ops.filter((op) => op.has(x));
    if (factors.length !== 1) return null;
    k = ce.function(
      'Multiply',
      f.ops.filter((op) => !op.has(x))
    );
    f = factors[0];
  }
  if (negated) k = ce.function('Negate', [k]);
  const rest = terms.filter((t) => !t.has(x));
  const c =
    rest.length === 0
      ? ce.Zero
      : rest.length === 1
        ? rest[0]
        : ce.function('Add', rest);
  return { k, f, c };
}

/**
 * The candidate roots of `expr = 0` when exactly one term of `expr` contains
 * the unknown `x` and that term is an exponential with a constant positive
 * base `b` times a constant `k`: `k·b^g(x) + c = 0`. When `g(x)` is real for
 * each real `x`, `b^g(x)` is positive, and the equation has a real root only
 * when `-c/k > 0`. Then it is the same as `g(x) = log_b(-c/k)`, which
 * `findUnivariateRoots()` solves: `e^(x + 1) = 2` gives `ln(2) - 1`, and
 * `10^(x + 1) = 5` gives `log_10(5) - 1`. The roots of that equation that
 * are not real are removed: `e^(x²) = 1/2` gives `x² = -ln(2)`, whose roots
 * `±i·√(ln 2)` are not real, thus the equation has no real root.
 *
 * Returns an empty list when `-c/k ≤ 0` (`e^(x + 1) = -2`), or when no root
 * of the equation for `g(x)` is real and that list holds all its roots: the
 * equation has no real root, and the caller counts this as a decision. For
 * `-c/k < 0` and for roots that are not real, the equation has a complex
 * root (`e^(x + 1) = -2` has the roots `ln(2) - 1 + (2k + 1)·π·i`), thus
 * the empty list sets `stats.complexRootRemoved`. `b^w` is never 0, thus
 * `-c/k = 0` does not.
 * Returns `null` when `expr` does not have this form, when `g(x)` is not
 * known to be real for each real `x` (`e^(i·x + 1) = -e` has the root `π`),
 * when the sign of `-c/k` is not known, when the equation for `g(x)` gives
 * no root, or when it is not known whether one of its roots is real. Also
 * returns `null` when the unknown can take a value that is not real
 * (`isComplexUnknown()`): over the complex numbers, `e^x = 2` has the roots
 * `ln(2) + 2πik` for each integer `k`. `stats.partial`, `stats.undecided` and
 * `stats.userRule` are set from the solution of the equation for `g(x)`.
 */
function solveSingleExponential(
  expr: Expression,
  x: string,
  depth: number,
  stats?: RootStats
): ReadonlyArray<Expression> | null {
  if (depth > 2) return null;
  const ce = expr.engine;
  const split = splitScaledTerm(expr, x);
  if (split === null) return null;
  const { k, f, c } = split;
  if (!isFunction(f, 'Power')) return null;
  const base = f.op1;
  if (
    base.has(x) ||
    !f.op2.has(x) ||
    base.isPositive !== true ||
    base.isSame(1)
  )
    return null;
  // `b^g(x)` is positive for each real `x` only when `g(x)` is real. This
  // test is also `false` for an unknown that can be complex.
  if (!isRealForRealUnknown(f.op2, x)) return null;
  // The sign tests below are decided only for a real `-c/k`.
  const ratio = ce.function('Divide', [ce.function('Negate', [c]), k]);
  if (ratio.isNegative === true && stats) stats.complexRootRemoved = true;
  if (ratio.isNonPositive === true) return [];
  if (ratio.isPositive !== true) return null;
  const value = isLibraryConstant(base, 'ExponentialE')
    ? ce.function('Ln', [ratio])
    : ce.function('Log', [ratio, base]);
  const child = childStats();
  const roots = stepUnivariateRoots(
    ce.function('Equal', [f.op2, value]),
    x,
    depth + 1,
    undefined,
    child
  );
  if (roots.length === 0) return null;
  const real = realRootsOnly(roots);
  if (real === null) return null;
  // No real root: this is a decision only when the list of the equation for
  // `g(x)` holds all its roots.
  if (real.length === 0 && (child.partial || child.undecided || child.userRule))
    return null;
  adoptChildStats(stats, child);
  if (real.length === 0 && stats) stats.complexRootRemoved = true;
  return real;
}

/**
 * The largest absolute value of a non-integer exponent `n` for which
 * `rootsOfRealPower()` gives the roots of `w^n = r`. The equation has about
 * `|n|` roots, and each one is computed and checked.
 */
const MAX_REAL_POWER_ROOTS = 64;

/**
 * The roots `w` of `w^n = r`, where `n` is a real number literal that is not
 * an integer (`5/2`, `2.5`, `-0.5`) and `r` is a constant without unknowns.
 * The engine reads `w^n` as the principal value
 * `|w|^n·e^{i·n·Arg(w)}`, with `Arg(w)` in `(-π, π]`, except for a negative
 * real `w` and an exponent that is a rational `p/q` with an odd `q`: then it
 * takes the real root, `(-8)^{2/3} = 4`.
 *
 * Write `m = |n|`, `R = r` when `n > 0` and `R = 1/r` when `n < 0`, and
 * `R = |R|·e^{iπa}` with `a = 0` for `R > 0` and `a = 1` for `R < 0`. As
 * `w^{-m} = 1/w^m`, the roots of `w^n = r` are the roots of `w^m = R`. A
 * root `w = ρ·e^{iθ}` with `θ` in `(-π, π)` is not a negative real number,
 * thus `w^m = ρ^m·e^{imθ}`: it is a root when `ρ = |R|^{1/m}` and
 * `mθ = π·s` for an integer `s` with the parity of `a`. The condition
 * `-π < θ < π` is `|s| < m`. Thus these roots are
 * `|R|^{1/m}·e^{iπs/m}` for each such `s`: about `m` roots, the same list
 * that the `p` candidates `|R|^{q/p}·e^{iπ(a + 2k)q/p}` give after the check
 * of the principal value. The one other candidate is the negative real
 * number `-|R|^{1/m}`. The value of `w^n` there depends on the branch rule
 * of the engine, thus `w^n` is evaluated with `.N()` and compared with `r`.
 *
 * When `R` is not real, `R = |R|·e^{iα}` with `α = Arg(R)`, and the same
 * reasoning gives the roots `|R|^{1/m}·e^{i(α + 2πj)/m}` for each integer
 * `j` with `|α + 2πj| < π·m`, and the negative real candidate.
 *
 * For `w^{5/2} = -4`: `m = 5/2`, `a = 1`, `s = ±1`, and the roots are
 * `4^{2/5}·e^{±2πi/5}`; at `-4^{2/5}`, `w^{5/2}` is `4i`, which is not a
 * root. For `w^{2/3} = 4`: `s = 0` gives `8`, and `(-8)^{2/3}` is `4`, thus
 * `-8` is a root too.
 *
 * The roots are exact for an exact `n` (they are evaluated), and floats for
 * a float `n`. An empty list states that there is no root, also for a
 * complex unknown (`w^{-0.5} = -4`). Returns `undefined` when the list
 * cannot be given: the numeric value of `r` is not finite, `r` is real but
 * its sign is not known, `r` is not known to be real and its numeric value
 * is real,
 * `m > MAX_REAL_POWER_ROOTS`, or `m` is so close to an integer that the
 * numeric check of `-|R|^{1/m}` cannot decide. Returns `null` when `n` is
 * negative and `r` can be `0`: the caller then uses another strategy.
 */
function rootsOfRealPower(
  n: Expression,
  r: Expression
): Expression[] | null | undefined {
  const ce = n.engine;
  if (!isNumber(n) || n.im !== 0 || !Number.isFinite(n.re)) return undefined;
  const negative = n.re < 0;
  const mValue = Math.abs(n.re);
  if (
    Number.isInteger(mValue) ||
    mValue > MAX_REAL_POWER_ROOTS ||
    Math.abs(Math.sin(Math.PI * mValue)) < 1e-6
  )
    return undefined;
  // The exact exponent `±p/q` in lowest terms, or `null` for a float.
  const exact = rationalExponent(n);
  if (n.isExact && exact === null) return undefined;

  if (isNumber(r) && r.isSame(0)) {
    // `w^n = 0` has the root `0` for `n > 0`, and no root for `n < 0`. The
    // caller handles a negative exponent with a right side that is `0`.
    return negative ? null : [ce.Zero];
  }
  // `r` has no unknowns, but `isFinite` is not known for a constant that is
  // not a number literal, such as `-π` or `π − 4`: then the numeric value of
  // `r` decides.
  if (r.isFinite !== true) {
    const value = r.N();
    if (
      !isNumber(value) ||
      !Number.isFinite(value.re) ||
      !Number.isFinite(value.im)
    )
      return undefined;
  }
  const m = negative ? n.neg() : n;
  const R = negative ? ce.function('Divide', [ce.One, r]) : r;

  // The angles `θ` of the roots that are not negative real numbers, in the
  // order `0`, `θ₁`, `-θ₁`, `θ₂`, `-θ₂`…, and the modulus `|R|`.
  const angles: Expression[] = [];
  let absR: Expression;
  if (r.isExtendedReal === true) {
    // A real `R = |R|·e^{iπa}`: `θ = π·s/m` for each integer `s` with the
    // parity of `a` and `|s| < m`. For an exact `m = p/q`, `|s| < m` is the
    // exact test `|s|·q < p`, and `s/m` is the exact rational `s·q/p`.
    const a = r.isPositive === true ? 0 : r.isNegative === true ? 1 : undefined;
    if (a === undefined) return undefined;
    absR = a === 0 ? R : ce.function('Negate', [R]);
    const below = (s: number): boolean =>
      exact !== null ? s * exact[1] < Math.abs(exact[0]) : s < mValue;
    for (let s = a; below(s); s += 2) {
      if (s === 0) {
        angles.push(ce.Zero);
        continue;
      }
      for (const sign of [1, -1]) {
        const t =
          exact !== null
            ? ce.number([sign * s * exact[1], Math.abs(exact[0])])
            : ce.function('Divide', [ce.number(sign * s), m]);
        angles.push(ce.function('Multiply', [t, ce.Pi]));
      }
    }
  } else {
    // A complex `R = |R|·e^{iα}`, with `α = Arg(R)` in `(-π, π]`:
    // `θ = (α + 2πj)/m` for each integer `j` with `|α + 2πj| < π·m`. The
    // test reads the numeric value of `α`. An angle within `1e-9` of `±π`
    // is left out: that root is the negative real candidate below.
    const value = R.N();
    if (!isNumber(value)) return undefined;
    if (!(Math.abs(value.im) > 1e-12 * Math.abs(value.re))) return undefined;
    const alpha = Math.atan2(value.im, value.re);
    absR = ce.function('Abs', [R]);
    // `Arg` gives an angle in the angular unit of the engine (`90` for
    // `Arg(i)` in degrees), and `e^{iθ}` reads `θ` in radians: the angle is
    // changed to radians.
    const arg =
      ce.angularUnit === 'rad'
        ? ce.function('Arg', [R])
        : ce.function('Divide', [
            ce.function('Multiply', [ce.function('Arg', [R]), ce.Pi]),
            halfTurnAngle(ce),
          ]);
    const limit = Math.PI * mValue - 1e-9;
    const js: number[] = [];
    for (let j = 0; Math.abs(alpha + 2 * Math.PI * j) < limit; j++) js.push(j);
    for (let j = -1; Math.abs(alpha + 2 * Math.PI * j) < limit; j--) js.push(j);
    js.sort((u, v) => Math.abs(u) - Math.abs(v) || v - u);
    for (const j of js)
      angles.push(
        ce.function('Divide', [
          j === 0
            ? arg
            : ce.function('Add', [
                arg,
                ce.function('Multiply', [ce.number(2 * j), ce.Pi]),
              ]),
          m,
        ])
      );
  }

  const rho = ce.function('Power', [absR, ce.function('Divide', [ce.One, m])]);
  // An exact root is evaluated to its exact value, and simplified as the
  // root finder simplifies the roots of the root templates. A root of a
  // float exponent is a float.
  const value = (w: Expression): Expression =>
    n.isExact ? w.evaluate().simplify() : w.N();
  const roots = angles.map((theta) =>
    value(
      theta.isSame(0)
        ? rho
        : ce.function('Multiply', [
            rho,
            ce.function('Power', [
              ce.E,
              ce.function('Multiply', [theta, ce.I]),
            ]),
          ])
    )
  );

  // The negative real candidate `-|R|^{1/m}`: compare `w^n` with `r`. It
  // is listed after the positive real root, before the roots that are not
  // real.
  const w = value(ce.function('Negate', [rho]));
  const lhs = ce.function('Power', [w, n]).N();
  const rhs = r.N();
  if (!isNumber(lhs) || !isNumber(rhs)) return undefined;
  // The test is relative to `|r|`, which is not `0` here: with an absolute
  // tolerance, `w^{-0.5} = 10^{-30}` took `-10^{60}` as a root, where
  // `w^{-0.5}` is `-10^{-30}·i`.
  const scale = Math.hypot(rhs.re, rhs.im);
  if (Math.hypot(lhs.re - rhs.re, lhs.im - rhs.im) <= 1e-9 * scale) {
    const positive = roots.length > 0 && angles[0].isSame(0) ? 1 : 0;
    roots.splice(positive, 0, w);
  }
  return roots;
}

/**
 * The roots of `expr = 0` when exactly one term of `expr` contains the
 * unknown `x` and that term is a power with a real exponent that is not an
 * integer, times a constant `k`: `k·B(x)^n + c = 0`, where `n` is an exact
 * rational such as `5/2` or a float such as `2.5` or `-0.5`, and `-c/k` is
 * a constant. The roots of `u^n = -c/k` are given by
 * `rootsOfRealPower()`: all of them, not only the root that the root
 * template `solve.power` gives. Before, `x^{5/2} = -4` gave an empty list,
 * although `4^{2/5}·e^{±2πi/5}` are roots, and `x^{2.5} = 4` gave only the
 * real root `4^{0.4}`, although `4^{0.4}·e^{±0.8πi}` are roots too.
 *
 * - When `B` is `x`, the roots of `u^n = -c/k` are the roots.
 * - When `B` is not `x`, each root `u₀` gives the equation `B(x) = u₀`,
 *   which `findUnivariateRoots()` solves: `(x + 1)^{5/2} = -4` gives
 *   `x = 4^{2/5}·e^{±2πi/5} - 1`. `stats.partial`, `stats.undecided` and
 *   `stats.userRule` are set from these equations; `stats.partial` is also
 *   set when one of them gives no root and it is not shown to have none
 *   (`factorHasNoRoot()`).
 *
 * The caller checks the roots against the original equation, and removes
 * the roots that the type of `x` does not allow (the roots that are not
 * real, for a real `x`). An empty list states that there is no root.
 * Returns `undefined` when the equation has this form but the list of its
 * roots cannot be given (see `rootsOfRealPower()`): the caller then does
 * not count an empty list as a proof. Returns `null` when `expr` does not
 * have this form, or when `-c/k` has an unknown (`x^{5/2} = a`): the other
 * strategies then apply.
 */
function solveScaledRealPower(
  expr: Expression,
  x: string,
  depth: number,
  stats?: RootStats
): ReadonlyArray<Expression> | null | undefined {
  if (depth > 2) return null;
  const ce = expr.engine;
  const split = splitScaledTerm(expr, x);
  if (split === null) return null;
  const { k, f, c } = split;
  if (!isFunction(f, 'Power')) return null;
  const base = f.op1;
  const n = f.op2;
  if (!base.has(x) || !isNumber(n) || n.im !== 0 || Number.isInteger(n.re))
    return null;
  const r = ce.function('Divide', [ce.function('Negate', [c]), k]);
  // With a hidden constant in `r`, the root templates give one root only.
  if (r.unknowns.length > 0)
    return withConstantValues(r).unknowns.length === 0 ? undefined : null;
  const uRoots = rootsOfRealPower(n, r);
  if (uRoots === null || uRoots === undefined) return uRoots;
  if (isSymbol(base, x)) return uRoots;

  const combined = childStats();
  const roots: Expression[] = [];
  for (const u0 of uRoots) {
    const inverse = base.sub(u0);
    const child = childStats();
    const xRoots = stepUnivariateRoots(inverse, x, depth + 1, undefined, child);
    adoptChildStats(combined, child);
    if (xRoots.length === 0 && !factorHasNoRoot(inverse, x, child))
      combined.partial = true;
    roots.push(...xRoots);
  }
  adoptChildStats(stats, combined);
  return roots;
}

/**
 * The candidate roots of `expr = 0` when exactly one term of `expr` contains
 * the unknown `x` and that term is a power with a float exponent times a
 * constant `k`: `k·B(x)^n + c = 0`, where `n` is a float such as `2.5`,
 * `-0.5` or `-2.5`. The root templates match only a power of `x` itself with
 * a positive exponent, and the polynomial steps do not read a float exponent
 * as a degree: before, `x^{-0.5} = 4` and `(x + 1)^{2.5} = 4` gave no root.
 * An integer-valued float exponent such as `2.0` is changed to an integer
 * before this strategy (`withExactIntegerExponents()`), except when it is
 * larger than `MAX_FLOAT_DEGREE`. A float exponent that is not an integer,
 * with a constant `-c/k`, is solved before this strategy by
 * `solveScaledRealPower()`, which gives all the roots. Thus this strategy
 * applies to such an exponent only when `-c/k` has an unknown.
 *
 * - A negative exponent `n` is changed to the positive exponent `m = -n`:
 *   `B^n = -c/k` is the same as `B^m = -k/c`, because `B^n = 1/B^m` and
 *   `B^n` is never `0`. Thus `x^{-0.5} = 4` gives `x^{0.5} = 1/4`. When
 *   `c` is `0`, the strategy does not apply.
 * - When `B` is `x`, `x^m = r` is solved by the root templates.
 * - When `B` is not `x`, the base is replaced by a new unknown `u`:
 *   `u^m = r` is solved by the root templates, then each root `u₀` gives
 *   the equation `B(x) = u₀`. `(x + 1)^{2.5} = 4` gives `u = 4^{0.4}`,
 *   then `x = 4^{0.4} - 1`, about `0.741`.
 *
 * The candidate roots are checked against the original equation by the
 * caller. Returns an empty list when `n` is `0.5` or `-0.5` and `r` is a
 * negative real number: the principal square root is never a negative real
 * number, thus the equation has no root (`x^{-0.5} = -4`), also for a
 * complex unknown. Returns `null` when `expr` does not have this form, or
 * when no candidate root is found. `stats.partial`, `stats.undecided` and
 * `stats.userRule` are set from the solution of the equations in `u` and in
 * `x`; `stats.partial` is also set when an equation `B(x) = u₀` gives no root
 * and it is not shown to have none (`factorHasNoRoot()`).
 */
function solveScaledFloatPower(
  expr: Expression,
  x: string,
  depth: number,
  stats?: RootStats
): ReadonlyArray<Expression> | null {
  if (depth > 2) return null;
  const ce = expr.engine;
  const split = splitScaledTerm(expr, x);
  if (split === null) return null;
  const { k, f, c } = split;
  if (!isFunction(f, 'Power')) return null;
  const base = f.op1;
  const n = f.op2;
  if (!base.has(x) || !isNumber(n) || n.isExact || n.isSame(0)) return null;
  const negative = n.isNegative === true;
  // A power of `x` itself with a positive exponent is solved by the root
  // templates.
  if (isSymbol(base, x) && !negative) return null;
  // The test that `c` is 0 is exact: `.is(0)` compares an exact number with
  // 0 within the engine tolerance, and refused `x^{-0.5} = 10^{-30}`, whose
  // root is `10^{60}`. A number literal is compared with `isSame()`. Another
  // constant is not 0 when its sign is known (`π/10^{40}` is positive);
  // otherwise `.is(0)` is the test.
  if (negative) {
    const s = c.sgn;
    const mayBeZero = isNumber(c)
      ? c.isSame(0)
      : s !== 'positive' &&
        s !== 'negative' &&
        s !== 'not-zero' &&
        c.is(0) !== false;
    if (mayBeZero) return null;
  }
  const m = negative ? n.neg() : n;
  const value = negative
    ? ce.function('Divide', [ce.function('Negate', [k]), c])
    : ce.function('Divide', [ce.function('Negate', [c]), k]);
  // The principal square root `B^{0.5}` has a real part that is not
  // negative, for each complex `B`: it is never a negative real number.
  // Thus `B^{0.5} = r` and `B^{-0.5} = 1/r` have no root when `r` is a
  // negative real number, also for a complex unknown: `x^{-0.5} = -4` has no
  // root.
  if (n.im === 0 && Math.abs(n.re) === 0.5 && value.isNegative === true)
    return [];

  const combined = childStats();
  let roots: Expression[] = [];
  if (isSymbol(base, x)) {
    const child = childStats();
    roots = [
      ...stepUnivariateRoots(
        ce.function('Equal', [ce.function('Power', [base, m]), value]),
        x,
        depth + 1,
        undefined,
        child
      ),
    ];
    adoptChildStats(combined, child);
  } else {
    // `u` is declared in a new scope (see `temporaryUnknownName()`). It is
    // declared `number`, not `real`: a root `u₀` that is not real can give
    // a real root of `B(x) = u₀`, and the roots of the equations in `x` are
    // filtered by the type of `x`.
    const uName = temporaryUnknownName(expr, x);
    if (uName === undefined) return null;
    let uRoots: ReadonlyArray<Expression>;
    ce.pushScope();
    try {
      ce.declare(uName, 'number');
      const child = childStats();
      uRoots = stepUnivariateRoots(
        ce.function('Equal', [
          ce.function('Power', [ce.symbol(uName), m]),
          value,
        ]),
        uName,
        depth + 1,
        undefined,
        child
      );
      adoptChildStats(combined, child);
    } finally {
      ce.popScope();
    }
    for (const u0 of uRoots) {
      const inverse = base.sub(u0);
      const child = childStats();
      const xRoots = stepUnivariateRoots(
        inverse,
        x,
        depth + 1,
        undefined,
        child
      );
      adoptChildStats(combined, child);
      if (xRoots.length === 0 && !factorHasNoRoot(inverse, x, child))
        combined.partial = true;
      roots.push(...xRoots);
    }
  }
  if (roots.length === 0) return null;
  adoptChildStats(stats, combined);
  return roots;
}

/**
 * The candidate roots of `expr = 0` when exactly one term of `expr` contains
 * the unknown `x` and that term is an absolute value times a constant `k`:
 * `k·|u(x)| + c = 0`. As `|u(x)| ≥ 0`, the equation has a real root only
 * when `-c/k ≥ 0`. Then it is the same as `u(x) = -c/k` or `u(x) = c/k`,
 * which `findUnivariateRoots()` solves: `2|x| = 1` gives `1/2` and `-1/2`.
 * The harmonization rules split only `|u(x)| + c` (`k = 1`).
 *
 * The split into `u(x) = ±(-c/k)` is valid only for a real `u(x)`: for
 * `|x + i| = 1`, it gives `1 - i` and `-1 - i`, and the real root `0` is
 * lost. Thus the strategy applies only when `u(x)` is real for each real
 * `x` (`isRealForRealUnknown()`), and the roots of the equations for `u(x)`
 * that are not real are removed: `2|x² + 1| = 1` gives `x² = -1/2` and
 * `x² = -3/2`, whose roots are not real.
 *
 * Returns an empty list when `-c/k < 0` (`2|x| + 1 = 0`), or when the root
 * finder shows that the two equations for `u(x)` have no real root
 * (`factorHasNoRoot()`, or each root is not real and the lists hold all the
 * roots): the equation has no real root, and the caller counts this as a
 * decision. Returns `null` when `expr` does not have this form, when `u(x)`
 * is not known to be real for each real `x`, when the unknown can take a
 * value that is not real (`isComplexUnknown()`), when the sign of `-c/k` is
 * not known, when it is not known whether a root is real, or when an
 * equation for `u(x)` gives no root and it is not shown to have none.
 * `stats.partial`, `stats.undecided` and `stats.userRule` are set from the
 * solution of the equations for `u(x)`; `stats.partial` is also set when
 * one of them gives no root and it is not shown to have none.
 */
function solveScaledAbsoluteValue(
  expr: Expression,
  x: string,
  depth: number,
  stats?: RootStats
): ReadonlyArray<Expression> | null {
  if (depth > 2) return null;
  const ce = expr.engine;
  const split = splitScaledTerm(expr, x);
  if (split === null) return null;
  const { k, f, c } = split;
  if (!isFunction(f, 'Abs')) return null;
  // `|u| = r` is `u = ±r` only for a real `u`. This test is also `false`
  // for an unknown that can be complex.
  if (!isRealForRealUnknown(f.op1, x)) return null;
  const ratio = ce.function('Divide', [ce.function('Negate', [c]), k]);
  if (ratio.isNegative === true) return [];
  if (ratio.isNonNegative !== true) return null;
  const values = ratio.isSame(0)
    ? [ratio]
    : [ratio, ce.function('Negate', [ratio])];
  // The flags of the recursive calls, combined.
  const combined = childStats();
  const roots: Expression[] = [];
  let noRoot = true;
  for (const value of values) {
    const equation = ce.function('Subtract', [f.op1, value]);
    const child = childStats();
    const allRoots = stepUnivariateRoots(
      equation,
      x,
      depth + 1,
      undefined,
      child
    );
    adoptChildStats(combined, child);
    const branchRoots = realRootsOnly(allRoots);
    if (branchRoots === null) return null;
    if (allRoots.length === 0) {
      if (!factorHasNoRoot(equation, x, child)) {
        combined.partial = true;
        noRoot = false;
      }
    } else if (
      branchRoots.length > 0 ||
      child.partial ||
      child.undecided ||
      child.userRule
    )
      noRoot = false;
    for (const r of branchRoots)
      if (!roots.some((other) => other.isSame(r))) roots.push(r);
  }
  if (roots.length === 0) return noRoot ? [] : null;
  adoptChildStats(stats, combined);
  return roots;
}

/**
 * Combine the logarithms of a sum when one of them contains the unknown `x`:
 * `ln(u) + ln(v) - ln(w) + c` becomes `ln(u·v/w) + c`. A constant logarithm
 * is combined too: `ln(x) + ln(x + 2) - ln(3)` becomes `ln(x(x + 2)/3)`.
 * Logarithms `log_b` with the same base `b` are combined the same way
 * (`log_e` counts as `ln`).
 *
 * `simplify()` combines logarithms only when every argument is provably
 * non-negative, because elsewhere the two forms can differ by a multiple of
 * 2πi: `ln(u) + ln(v) - ln(w) = ln(u·v/w) + 2πik`. The solver combines
 * them for any argument, but only when the terms outside the group (the
 * other terms of the sum and the logarithms of another base) do not
 * contain `x`. Then the equation is `ln(u·v/w) + 2πik = c` with `c` free
 * of `x`, and its roots are roots of `u·v/w = e^c` for each `k`: the
 * combination can only add roots (a point where `u·v/w` is valid but `u`
 * or `v` is not), and `findUnivariateRoots()` checks every root against the
 * original equation, which rejects such a root. So
 * `ln(x + 1) + ln(x - 1) = 0` is solved as `ln(x² - 1) = 0`, and the root
 * `-√2` is rejected. When a term outside the group contains `x`, the term
 * 2πik is not absorbed and roots can be lost: `ln(x) - ln(-x) + iπx = 0`
 * has the roots `1` and `-1`, but `ln(x/(-x)) + iπx = iπ + iπx = 0` has
 * only `-1`. Such a group is not combined.
 */
function combineLogarithmsOfUnknown(expr: Expression, x: string): Expression {
  if (!isFunction(expr, 'Add')) return expr;
  const ce = expr.engine;

  // The logarithm of a term, as its base key (`''` for the natural
  // logarithm), its base and its argument.
  const logOf = (
    term: Expression
  ): { key: string; base?: Expression; arg: Expression } | undefined => {
    if (isFunction(term, 'Ln')) return { key: '', arg: term.op1 };
    if (isFunction(term, 'Log')) {
      const base = term.op2;
      if (base === undefined || isSymbol(base, 'Nothing'))
        return { key: '10', base: ce.number(10), arg: term.op1 };
      if (isLibraryConstant(base, 'ExponentialE'))
        return { key: '', arg: term.op1 };
      return { key: JSON.stringify(base.json), base, arg: term.op1 };
    }
    return undefined;
  };

  const groups = new Map<
    string,
    { base?: Expression; numerator: Expression[]; denominator: Expression[] }
  >();
  const rest: Expression[] = [];
  for (const term of expr.ops) {
    const negated = isFunction(term, 'Negate');
    const log = logOf(negated ? term.op1 : term);
    if (log === undefined) {
      rest.push(term);
      continue;
    }
    let group = groups.get(log.key);
    if (group === undefined) {
      group = { base: log.base, numerator: [], denominator: [] };
      groups.set(log.key, group);
    }
    (negated ? group.denominator : group.numerator).push(log.arg);
  }

  let changed = false;
  const terms: Expression[] = [];
  const product = (xs: Expression[]): Expression =>
    xs.length === 0
      ? ce.One
      : xs.length === 1
        ? xs[0]
        : ce.function('Multiply', xs);
  for (const group of groups.values()) {
    const args = [...group.numerator, ...group.denominator];
    const makeLog = (arg: Expression): Expression =>
      group.base === undefined
        ? ce.function('Ln', [arg])
        : ce.function('Log', [arg, group.base]);
    // The terms outside this group: the other terms of the sum, and the
    // logarithms of the other groups.
    const outsideHasX =
      rest.some((term) => term.has(x)) ||
      [...groups.values()].some(
        (other) =>
          other !== group &&
          [...other.numerator, ...other.denominator].some((arg) => arg.has(x))
      );
    if (args.length < 2 || !args.some((arg) => arg.has(x)) || outsideHasX) {
      for (const arg of group.numerator) terms.push(makeLog(arg));
      for (const arg of group.denominator)
        terms.push(ce.function('Negate', [makeLog(arg)]));
      continue;
    }
    changed = true;
    terms.push(
      makeLog(
        group.denominator.length === 0
          ? product(group.numerator)
          : ce.function('Divide', [
              product(group.numerator),
              product(group.denominator),
            ])
      )
    );
  }
  if (!changed) return expr;
  return ce.function('Add', [...terms, ...rest]);
}

/** The trig functions whose argument `solveLinearTrigArgument()` replaces. */
const LINEAR_TRIG_OPERATORS = new Set([
  'Sin',
  'Cos',
  'Tan',
  'Cot',
  'Sec',
  'Csc',
]);

/**
 * Solve `expr = 0` when the unknown `x` is only in trig functions, and all
 * these functions have the same argument `a·x + b` that is linear in `x`
 * and is not `x` itself: `sin(2x) = 0`, `cos(x + 1) = 1/2`,
 * `sin(2x) = cos(2x)`.
 *
 * The root templates match only a trig function of `x` itself. The equation
 * in `u = a·x + b` is solved by `findUnivariateRoots()`, which gives the
 * principal roots of `u` for a full turn (both branches of the inverse, such
 * as `arcsin(c)` and `π - arcsin(c)`). Each root `u₀` maps to
 * `x = (u₀ - b)/a`, and the period of the equation in `x` is the period in
 * `u` divided by `|a|`. Thus the result is the principal roots of the
 * equation in `x`: `sin(2x) = 0` gives `0` and `π/2`, with the period `π`.
 *
 * Returns `null` when `expr` does not have this form, or when the equation
 * in `u` gives no root and no candidate root (the other strategies of the
 * root finder then apply). Returns an empty list when each candidate root in
 * `u` was rejected (`sin(2x) = 2`). `stats` gets the statistics of the
 * equation in `u`.
 */
function solveLinearTrigArgument(
  expr: Expression,
  x: string,
  depth: number,
  trace: RuleSteps | undefined,
  stats: Required<RootStats>
): Expression[] | null {
  if (depth >= 3) return null; // recursion backstop
  const ce = expr.engine;
  // The unknown `u` of the substitution is declared real. For an unknown
  // that can take a value that is not real, the roots of the equation in a
  // real `u` are only a part of the roots.
  if (isComplexUnknown(ce, x)) return null;

  // The common argument of the trig functions of `x`, or `null` when `x` is
  // also outside such a function, or when two arguments are different.
  let arg: Expression | undefined;
  const scan = (node: Expression): boolean => {
    if (!node.has(x)) return true;
    if (isFunction(node) && LINEAR_TRIG_OPERATORS.has(node.operator)) {
      if (node.nops !== 1) return false;
      if (arg === undefined) arg = node.op1;
      return node.op1.isSame(arg);
    }
    if (!isFunction(node)) return false; // the unknown itself
    return node.ops.every(scan);
  };
  if (!scan(expr) || arg === undefined || isSymbol(arg, x)) return null;
  const coeffs = getPolynomialCoefficients(arg, x);
  if (coeffs === null || coeffs.length !== 2 || coeffs[1].isSame(0))
    return null;
  const [b, a] = coeffs;

  // `u` is declared in a new scope (see `temporaryUnknownName()`).
  const uName = temporaryUnknownName(expr, x);
  if (uName === undefined) return null;
  const commonArg = arg;
  let u: Expression;
  let exprU: Expression;
  ce.pushScope();
  let uRoots: ReadonlyArray<Expression>;
  try {
    ce.declare(uName, 'real');
    u = ce.symbol(uName);
    const replaceArg = (node: Expression): Expression => {
      if (!node.has(x) || !isFunction(node)) return node;
      if (
        LINEAR_TRIG_OPERATORS.has(node.operator) &&
        node.op1.isSame(commonArg)
      )
        return ce.function(node.operator, [u]);
      return ce.function(node.operator, node.ops.map(replaceArg));
    };
    exprU = replaceArg(expr);
    if (exprU.has(x)) return null;
    uRoots = stepUnivariateRoots(exprU, uName, depth + 1, undefined, stats);
  } finally {
    ce.popScope();
  }
  if (uRoots.length === 0 && !stats.candidates) return null;

  // x = (u₀ - b)/a. A root `If(guard, u₀)` keeps its guard.
  const back = (u0: Expression): Expression =>
    ce.function('Divide', [ce.function('Subtract', [u0, b]), a]).evaluate();
  const roots = uRoots.map((u0) => {
    const restriction = restrictionParts(u0);
    return restriction !== undefined
      ? ce.function('If', [restriction.condition, back(restriction.value)])
      : back(u0);
  });
  if (trace) {
    traceStep(trace, 'solve.substitute', ce.function('Equal', [u, commonArg]));
    traceStep(trace, 'solve.substituted-equation', asEquation(exprU, uName));
    if (roots.length > 0)
      traceStep(trace, 'solve.back-substitute', rootsAsEquations(ce, x, roots));
  }
  return roots;
}

/**
 * The roots of a chain of equalities `Equal(a, b, c, …)` in the unknown `x`:
 * the values of `x` for which each pair of adjacent operands is equal.
 *
 * The candidates are the roots of the first pair whose roots are a complete
 * list: both sides are polynomials in `x`, the root finder gave at least one
 * root, and it did not mark the list as partial or a check as undecided. A
 * candidate is kept when every other pair, with `x` replaced by the
 * candidate, evaluates to `True`. It is removed when a pair evaluates to
 * `False`. When a pair evaluates to neither, the candidate is removed and
 * `stats.undecided` is set.
 *
 * When no polynomial pair gives such a list, the roots of the first pair
 * that gives roots are used, filtered in the same way, and `stats.partial`
 * is set: the principal roots of a periodic pair (`sin(x) = 0` gives
 * `0` and `π`) are not all its roots, and a common root can be outside
 * them. When no pair gives a root, the answer is an empty list; it states
 * nothing when a pair is not a polynomial (`stats.partial` is set), and
 * the caller tests a chain of polynomials for an identity or a
 * contradiction (`emptyRootsAnswer()` in `solve-domain.ts`).
 */
function chainedEqualityRoots(
  expr: Expression,
  x: string,
  depth: number,
  stats:
    | {
        candidates: boolean;
        undecided: boolean;
        partial?: boolean;
        userRule?: boolean;
      }
    | undefined
): ReadonlyArray<Expression> {
  const ce = expr.engine;
  const ops = isFunction(expr) ? expr.ops : [];
  const pairs: Expression[] = [];
  for (let i = 0; i + 1 < ops.length; i++)
    pairs.push(ce.function('Equal', [ops[i], ops[i + 1]]));
  const isPolynomialPair = (pair: Expression) =>
    isFunction(pair, 'Equal') &&
    polynomialDegree(pair.op1, x) >= 0 &&
    polynomialDegree(pair.op2, x) >= 0;

  let source: Expression | undefined;
  let candidates: ReadonlyArray<Expression> = [];
  let sourceStats: typeof stats = undefined;
  let complete = false;
  for (const pair of pairs) {
    const child: NonNullable<typeof stats> = {
      candidates: false,
      undecided: false,
    };
    // The steps of the pairs are not recorded: the roots of a pair that is
    // not the source are not candidates of the chain.
    const roots = stepUnivariateRoots(pair, x, depth + 1, undefined, child);
    if (roots.length === 0) continue;
    const isComplete =
      isPolynomialPair(pair) && !child.partial && !child.undecided;
    if (source === undefined || (isComplete && !complete)) {
      source = pair;
      candidates = roots;
      sourceStats = child;
      complete = isComplete;
    }
    if (complete) break;
  }

  if (stats && !pairs.every(isPolynomialPair) && !complete)
    stats.partial = true;
  if (source === undefined) return [];
  if (stats) {
    stats.candidates = true;
    if (sourceStats?.userRule) stats.userRule = true;
    if (sourceStats?.undecided) stats.undecided = true;
  }

  const kept: Expression[] = [];
  for (const root of candidates) {
    let keep = true;
    for (const pair of pairs) {
      if (pair === source) continue;
      const value = sym(pair.subs({ [x]: root }).evaluate());
      if (value === 'True') continue;
      if (value !== 'False' && stats) stats.undecided = true;
      keep = false;
      break;
    }
    if (keep) kept.push(root);
  }
  return kept;
}

/**
 * MathJsonExpression is a function of a single variable (`x`) or an Equality
 *
 * Return the roots of that variable
 *
 * An empty result has two meanings: a strategy found candidate roots and all
 * of them were rejected (by validation against the original equation, by a
 * validity guard, or by the declared type of the unknown), or no strategy
 * applied at all. Only the first one can be a proof that there is no root,
 * and only when every rejection was decided. When `stats` is given,
 * `stats.candidates` is set to `true` when a strategy found candidate roots,
 * and `stats.undecided` to `true` when a candidate was dropped although the
 * check against the original equation did not decide that it is wrong (a
 * residual with a free parameter that cannot be proved zero, such as the
 * root of `√(x + a) = -x`). `stats.partial` is set to `true` when the result
 * is known to be only a part of the roots: a factor of a product gave no
 * root, and it is not shown to have no root (`solveByZeroProduct()`), or a
 * rewrite that can drop roots was used (`solveByGeneratorSubstitution()`),
 * or a polynomial of degree 3 or more has a root that the root finder
 * cannot give (`rootsOfPolynomialFactor()`).
 * A strategy that solves another equation with a recursive call (a
 * substitution, an inversion, squaring) copies this flag from that call
 * (`adoptChildStats()`).
 * `stats.userRule` is set to `true` when a root template that the host added
 * to `ce.solveRules` matched (also for a factor of a product): the caller
 * then accepts the roots of that template for a function that the root
 * finder cannot invert.
 * `stats.complexRootRemoved` is set to `true` when a strategy removed a
 * root because it is not real, and the value of that root is a finite
 * complex number: `arcsin(2)` for `sin(x) = 2`, `ln(-1)` for `e^x = -1`.
 * The equation then has a complex root, and an empty result is not a
 * decision for an unknown that is not declared real
 * (`emptyRootsAnswer()`). A value that is not finite (`ln(0)` for
 * `e^x = 0`) is not a root and does not set the flag.
 *
 * An equation that draws a random number (`isDecisiveCheck()`) has no roots
 * here, and sets `stats.undecided`.
 *
 */
export function findUnivariateRoots(
  expr: Expression,
  x: string,
  depth = 0,
  trace?: RuleSteps,
  stats?: {
    candidates: boolean;
    undecided: boolean;
    partial?: boolean;
    userRule?: boolean;
  }
): ReadonlyArray<Expression> {
  // The coefficients of an equation that draws a random number are different
  // at each read: the roots would mix the numbers of several equations. The
  // `Solve` operator hides the value of a constant, so the roots of `x^2 = c`
  // are `√c` and `-√c` there.
  if (!isDecisiveCheck(expr, [x])) {
    if (stats)
      Object.assign(stats, {
        candidates: false,
        undecided: true,
        partial: false,
        userRule: false,
        complexRootRemoved: false,
      });
    return [];
  }
  // A call from outside this module is a new solve: the state of a solve
  // that is active (a host callback that solves another equation, or a
  // solve of another engine) does not apply to it.
  const outer = solvingInexactEquation;
  if (depth === 0) expr = foldZeroProducts(expr, [x]);
  solvingInexactEquation = !isExactTree(expr);
  try {
    return univariateRoots(expr, x, depth, trace, stats);
  } finally {
    solvingInexactEquation = outer;
  }
}

/**
 * The roots of an equation that a step of `findUnivariateRoots()` made from
 * the equation that it solves (a substitution, an inversion, a factor). The
 * equation is solved as a part of the same solve: when the solve is of an
 * equation that holds a float, `solvingInexactEquation` stays `true`.
 */
function stepUnivariateRoots(
  expr: Expression,
  x: string,
  depth = 0,
  trace?: RuleSteps,
  stats?: {
    candidates: boolean;
    undecided: boolean;
    partial?: boolean;
    userRule?: boolean;
  }
): ReadonlyArray<Expression> {
  const outer = solvingInexactEquation;
  solvingInexactEquation = outer || !isExactTree(expr);
  try {
    return univariateRoots(expr, x, depth, trace, stats);
  } finally {
    solvingInexactEquation = outer;
  }
}

/**
 * `true` while a solve of an equation that holds a float is active, also
 * while it solves an equation that a step made from it
 * (`stepUnivariateRoots()`). A step can remove the float:
 * `n^{1.0} = 20000000000001/10^{13}` becomes the exact
 * `n = 20000000000001/10^{13}` (`withExactIntegerExponents()`), but the
 * evaluation of the original equation is `True` at `n = 2`, because
 * `2^{1.0}` is a float and the comparison uses the tolerance. Thus the type
 * filter of the roots (`filterRootsByType()`) reads this flag, not the
 * equation that it receives.
 *
 * Each call of `findUnivariateRoots()` sets the flag from its own equation,
 * and each call restores the previous value when it returns. Thus a solve
 * that starts inside an active solve (from a host callback, or in another
 * engine) does not get the flag of the active solve. The solve is
 * synchronous, thus no other code runs between the set and the restore.
 */
let solvingInexactEquation = false;

/**
 * True when `expr` evaluates to 0 for any value of `x`, with the values that
 * are assigned in the current scope. `x` is replaced by a fresh unknown with
 * no value (declared in a new scope, see `temporaryUnknownName()`), so that
 * an assigned value of `x` does not apply.
 */
function isZeroForEveryValue(expr: Expression, x: string): boolean {
  const ce = expr.engine;
  const name = temporaryUnknownName(expr, x);
  if (name === undefined) return false;
  ce.pushScope();
  try {
    ce.declare(name, 'unknown');
    const value = expr.subs({ [x]: ce.symbol(name) }).evaluate();
    // `.is(0)` reads a small exact value as 0 within the tolerance (`π/10^{40}`,
    // `10^{-12}`), so the test is exact.
    return value.isSame(0) === true;
  } finally {
    ce.popScope();
  }
}

/**
 * The polynomial `expr` in `x` without its leading terms whose coefficient has
 * the value 0, with the values that are assigned in the current scope:
 * `(a-1)x^2 + x - 2` with `a := 1` is `x - 2`. Returns `null` when no term is
 * removed, or when no term with `x` is left. The other coefficients keep the
 * names of the parameters.
 */
function withoutZeroLeadingTerms(
  expr: Expression,
  x: string
): Expression | null {
  if (polynomialDegree(expr, x) < 1) return null;
  const isZero = (c: Expression): boolean =>
    c.isPure && c.symbols.length > 0 && c.evaluate().isSame(0);
  // Read with no expansion: most polynomials stop here.
  if (!isZero(leadingCoefficient(expr, x))) return null;
  const coeffs = getPolynomialCoefficients(expr, x);
  if (coeffs === null) return null;
  let n = coeffs.length;
  while (n > 0 && (coeffs[n - 1].isSame(0) || isZero(coeffs[n - 1]))) n -= 1;
  if (n < 2 || n === coeffs.length) return null;
  return fromCoefficients(coeffs.slice(0, n), x);
}

/** The roots of `expr` for `x`: see `findUnivariateRoots()`. */
function univariateRoots(
  expr: Expression,
  x: string,
  depth: number,
  trace?: RuleSteps,
  stats?: {
    candidates: boolean;
    undecided: boolean;
    partial?: boolean;
    userRule?: boolean;
    complexRootRemoved?: boolean;
  }
): ReadonlyArray<Expression> {
  const ce = expr.engine;
  if (stats) {
    stats.candidates = false;
    stats.undecided = false;
    stats.partial = false;
    stats.userRule = false;
    stats.complexRootRemoved = false;
  }

  // `BaseForm` is an inert display wrapper (`BaseForm(value, base)`); its value
  // slot may be a polynomial in the unknown (symbolic-base numerals such as
  // `161_b` → `BaseForm(b² + 6b + 1, b)`). Strip the wrappers so the underlying
  // polynomial equation is visible to the solver. This is a structural rewrite
  // — do not evaluate — so exact coefficients are preserved.
  if (expr.has('BaseForm')) {
    const stripBaseForm = (node: Expression): Expression => {
      if (isFunction(node, 'BaseForm')) return stripBaseForm(node.op1);
      if (isFunction(node)) {
        const ops = node.ops.map(stripBaseForm);
        if (ops.every((x, i) => x === node.ops![i])) return node;
        return ce.function(node.operator, ops);
      }
      return node;
    };
    expr = stripBaseForm(expr);
  }

  // Whether the equation, or the equation that it was made from, holds a
  // float (`solvingInexactEquation`): the list of roots of an unknown of an
  // `integer` or `rational` type is then not complete (`filterRootsByType()`).
  const inexact = solvingInexactEquation;

  // Save the expression to solve BEFORE peeling, clearing denominators and
  // other transformations. This is crucial for validating roots: those
  // transformations can introduce extraneous roots that satisfy the
  // transformed equation but not the original. For example, sqrt equations
  // using quadratic substitution (u = √x → au² + bu + c = 0 → x = u²) may
  // produce extraneous roots.
  let originalExpr: Expression;

  // A chain of equalities `a = b = c` holds when each pair of adjacent
  // operands is equal. The steps below read only the first two operands.
  if (isFunction(expr, 'Equal') && expr.nops > 2)
    return chainedEqualityRoots(expr, x, depth, stats);

  // An equation that the assigned values make true for every `x` (`a(x-1)=0`
  // with `a := 0`) has no finite set of roots: the answer is null, not `[]`.
  // The difference is evaluated with a fresh unknown in place of `x`, so that
  // an assigned value of `x` is not read. The test is skipped when the
  // difference has no `x` (`x = x` is an identity with an arbitrary root),
  // when no other symbol has an assigned value, and when the evaluation has an
  // effect.
  if (depth === 0) {
    const difference = isFunction(expr, 'Equal')
      ? expr.op1.sub(expr.op2)
      : expr;
    if (
      difference.has(x) &&
      difference.isPure &&
      difference.symbols.some(
        (name) =>
          name !== x &&
          expr.engine.symbol(name).valueDefinition?.storedValue !== undefined
      ) &&
      isZeroForEveryValue(difference, x)
    ) {
      if (stats) stats.undecided = true;
      return [];
    }
  }

  // A leading coefficient whose value is 0 lowers the degree, and the formula
  // with its name divides by it: `(a-1)x^2 + x - 2 = 0` with `a := 1` is
  // `x - 2 = 0`.
  const lowered = withoutZeroLeadingTerms(
    isFunction(expr, 'Equal') ? expr.op1.sub(expr.op2) : expr,
    x
  );
  if (lowered !== null) return univariateRoots(lowered, x, depth, trace, stats);

  // An integer-valued float exponent is a degree: `x^{2.0} + 3x + 2 = 0` is
  // solved as `x^2 + 3x + 2 = 0`, which has the same roots (see
  // `withExactIntegerExponents()`). The roots are floats, because the
  // equation has a float: `-1.0` and `-2.0`. The recursive call checks the
  // roots against the equation with the integer exponents, and sets `stats`.
  // The canonical form of the new equation must not have such an exponent
  // again, else the recursive call does not end.
  // A pure power `k·x^{n.0} + c = 0` has a direct formula for its `n` roots
  // (`rootsOfScaledIntegerPower()`), thus each integer-valued float exponent
  // is a degree there: `x^{2000.0} = 2` has 2000 roots. Above
  // `MAX_POWER_DEGREE`, the roots are not given (`nthRoots()`), except for
  // an unknown declared real.
  {
    const anyDegree = withExactIntegerExponents(expr, x, Infinity);
    const exact =
      anyDegree !== null &&
      scaledIntegerPower(
        isFunction(anyDegree, 'Equal')
          ? anyDegree.op1.sub(anyDegree.op2)
          : anyDegree,
        x
      ) !== null
        ? anyDegree
        : withExactIntegerExponents(expr, x);
    if (exact !== null && withExactIntegerExponents(exact, x) === null) {
      traceStep(
        trace,
        'solve.harmonize',
        isFunction(exact, 'Equal') ? exact : asEquation(exact, x)
      );
      return stepUnivariateRoots(exact, x, depth, trace, stats).map((root) =>
        floatRoot(root)
      );
    }
  }

  // A pure power of the unknown, `k·x^n + c = 0` with a constant `-c/k`
  // that is not zero and an integer `n ≥ 3`, has the `n` roots of
  // `x^n = -c/k` (`nthRoots()`). These roots are correct by their
  // construction, thus they are not checked against the equation: the check
  // and the comparison of each pair of roots take a time that grows faster
  // than `n` (about 15 s for `x^{256} = 2`).
  {
    const f = isFunction(expr, 'Equal') ? expr.op1.sub(expr.op2) : expr;
    const roots = rootsOfScaledIntegerPower(f, x, stats);
    if (roots !== null) {
      if (isFunction(expr, 'Equal'))
        traceStep(trace, 'solve.move-terms', asEquation(f, x));
      traceStep(
        trace,
        'solve.polynomial-roots',
        rootsAsEquations(ce, x, roots)
      );
      if (stats) stats.candidates = true;
      return filterRootsByType(
        ce,
        x,
        roots.map((root) => {
          // A cosine or a sine that the evaluation did not change to an
          // exact value (`cos(π/500)`) has no simpler form: `simplify()`
          // does not change such a root, and it takes most of the time.
          const value = root.evaluate();
          return value.has('Cos') || value.has('Sin')
            ? value
            : value.simplify();
        }),
        trace,
        stats,
        inexact
      );
    }
  }

  if (isFunction(expr, 'Equal')) {
    const lhs0 = expr.op1;
    const rhs0 = expr.op2;

    // Peel identical injective unary functions from both sides:
    // f(u) = f(v) ⟺ u = v. This preserves exactness, e.g.
    // `ln(x) = ln(3)` becomes `x = 3` instead of `x = e^{ln 3}` (which
    // simplification would otherwise degrade to a numeric approximation).
    let lhs = lhs0;
    let rhs = rhs0;
    while (
      isFunction(lhs) &&
      isFunction(rhs) &&
      lhs.operator === rhs.operator &&
      lhs.nops === 1 &&
      rhs.nops === 1 &&
      INJECTIVE_UNARY_OPERATORS.has(lhs.operator)
    ) {
      lhs = lhs.op1;
      rhs = rhs.op1;
      traceStep(trace, 'solve.apply-inverse', ce.function('Equal', [lhs, rhs]));
    }

    // Same-base power equality: cᵃ = cᵇ ⟺ a = b when x ↦ cˣ is injective,
    // i.e. the base c is a positive constant ≠ 1 not involving the unknown.
    // (`eᵃ` is represented as `Power(ExponentialE, a)`, so this also covers
    // `eᵃ = eᵇ`.)
    if (
      isFunction(lhs, 'Power') &&
      isFunction(rhs, 'Power') &&
      lhs.op1.isSame(rhs.op1) &&
      !lhs.op1.has(x) &&
      lhs.op1.isPositive === true &&
      !lhs.op1.isSame(1)
    ) {
      lhs = lhs.op2;
      rhs = rhs.op2;
      traceStep(
        trace,
        'solve.equate-exponents',
        ce.function('Equal', [lhs, rhs])
      );
    }

    // Two *different* inverse-trig functions of the unknown (e.g.
    // `arcsin x = arctan x`): clear them by applying `tan` to both sides, solve
    // the algebraic result, and validate against the original (B9).
    // Record this strategy's steps provisionally: they only join the trace
    // if the strategy actually produces the answer.
    const invTrigTrace: RuleSteps | undefined = trace ? [] : undefined;
    const invTrigStats = childStats();
    const invTrigRoots = solveInverseTrigEquation(
      lhs,
      rhs,
      x,
      depth,
      invTrigTrace,
      invTrigStats
    );
    if (invTrigRoots !== null) {
      traceStep(
        invTrigTrace,
        'solve.candidates',
        rootsAsEquations(ce, x, invTrigRoots)
      );
      const validated = validateRoots(
        lhs0.sub(rhs0),
        x,
        invTrigRoots,
        invTrigTrace
      );
      if (validated.length > 0) {
        trace?.push(...invTrigTrace!);
        if (stats) stats.candidates = true;
        adoptChildStats(stats, invTrigStats);
        return validated;
      }
    }

    expr = combineLogarithmsOfUnknown(
      expand(lhs).sub(expand(rhs)).simplify(),
      x
    );

    // Validate against the ORIGINAL (unpeeled, unsimplified) equation:
    // transformations may assume principal domains (e.g.
    // `ln(a) + ln(b) → ln(ab)`), which would make extraneous roots
    // introduced by the transformations below appear valid.
    originalExpr = lhs0.sub(rhs0);
    traceStep(trace, 'solve.move-terms', asEquation(expr, x));
  } else {
    originalExpr = expr;
    expr = combineLogarithmsOfUnknown(expand(expr).simplify(), x);
    if (trace && !expr.isSame(originalExpr))
      traceStep(trace, 'solve.simplify', asEquation(expr, x));
  }

  // A nonzero constant over a polynomial of the unknown (`1/(x² + 1)`,
  // `(x - 1)^(-2)`) is never zero (`isNonzeroOverPolynomial()`). This is
  // read before the denominators are cleared, and used when no strategy
  // gave a candidate.
  const nonzeroQuotient =
    isNonzeroOverPolynomial(originalExpr, x) ||
    isNonzeroOverPolynomial(expr, x);

  // Same-base power difference cᵃ − cᵇ = 0 ⟹ a − b = 0 (handles the f = 0 input
  // form, complementing the Equal-form peeling above).
  {
    const reduced = reduceSameBasePower(expr, x);
    if (reduced !== null && reduced !== undefined) {
      expr = reduced;
      traceStep(trace, 'solve.equate-exponents', asEquation(expr, x));
    }
  }

  // Clear denominators to enable matching of expressions like F - 3x/h = 0
  {
    const cleared = clearDenominators(expr, x);
    if (trace && !cleared.isSame(expr))
      traceStep(trace, 'solve.clear-denominators', asEquation(cleared, x));
    expr = cleared;
  }

  // Try to solve equations with two sqrt terms: √(f(x)) + √(g(x)) = e
  // Pattern 3: Uses double squaring to eliminate both sqrts
  // (Strategy steps are recorded provisionally and only join the trace when
  // the strategy produces the answer.)
  const twoSqrtTrace: RuleSteps | undefined = trace ? [] : undefined;
  const twoSqrtSolutions = solveTwoSqrtEquation(expr, x, twoSqrtTrace, stats);
  if (twoSqrtSolutions !== null) {
    // Solutions are already validated inside the function. That validation
    // does not report whether a rejection was decided, so an empty list from
    // it is not counted as a decision.
    trace?.push(...twoSqrtTrace!);
    if (stats && twoSqrtSolutions.length > 0) stats.candidates = true;
    return twoSqrtSolutions;
  }

  // Try to solve nested sqrt equations: √(f(x, √x)) = a
  // This uses substitution u = √x, solves for u, then converts back to x = u²
  const nestedTrace: RuleSteps | undefined = trace ? [] : undefined;
  const nestedSqrtSolutions = solveNestedSqrtEquation(
    expr,
    x,
    nestedTrace,
    stats
  );
  if (nestedSqrtSolutions !== null) {
    // Validate and return the solutions
    trace?.push(...nestedTrace!);
    if (stats) stats.candidates = true;
    return validateRoots(originalExpr, x, nestedSqrtSolutions, trace, stats);
  }

  // Transform sqrt-linear equations: √(f(x)) = g(x) → f(x) - g(x)² = 0
  // This handles Pattern 2: √(ax+b) = cx+d by squaring both sides.
  // Must be done before pattern matching so quadratic formula can match.
  // Note: This can introduce extraneous roots, which are filtered by validateRoots().
  let squared = false;
  {
    const transformed = transformSqrtLinearEquation(expr, x);
    if (!transformed.isSame(expr)) {
      squared = true;
      traceStep(trace, 'solve.square-both-sides', asEquation(transformed, x));
    }
    expr = transformed;
  }

  // The unknown is only in trig functions of one linear argument `a·x + b`
  // (`sin(2x) = 0`, `cos(x + 1) = 1/2`): solve for `u = a·x + b`, then map
  // each root back (see `solveLinearTrigArgument()`).
  {
    const subTrace: RuleSteps | undefined = trace ? [] : undefined;
    const trigStats = childStats();
    const trigRoots = solveLinearTrigArgument(
      originalExpr,
      x,
      depth,
      subTrace,
      trigStats
    );
    if (trigRoots !== null) {
      trace?.push(...subTrace!);
      if (stats) {
        if (trigStats.candidates) stats.candidates = true;
        if (trigStats.undecided) stats.undecided = true;
        adoptChildStats(stats, trigStats);
      }
      const validated = validateRoots(originalExpr, x, trigRoots, trace, stats);
      return filterRootsByType(ce, x, validated, trace, stats, inexact);
    }
  }

  // A single logarithm of the unknown in the equation as it was given:
  // `ln(u(x)) + c = 0` → `u(x) = e^(-c)` (see `solveSingleLogarithm()`).
  // This must run before the strategies below, which use the simplified
  // equation. `simplify()` rewrites `ln(x^n)` as `n·ln(x)` when `n` is not an
  // even integer, which is not real for a negative `x`: `ln(x^(2/3)) = 2`
  // becomes `(2/3)·ln(x) = 2`, which gives only `e^3`. Solved as it was
  // given, it is `x^(2/3) = e^2`, which gives `e^3` and `-e^3`.
  {
    const logStats = childStats();
    const logRoots = solveSingleLogarithm(originalExpr, x, depth, logStats);
    if (logRoots !== null) {
      if (stats) {
        stats.candidates = true;
        adoptChildStats(stats, logStats);
      }
      const validated = validateRoots(originalExpr, x, logRoots, trace, stats);
      return filterRootsByType(
        ce,
        x,
        realRootsOfAbsEquation(originalExpr, x, validated, trace, stats),
        trace,
        stats,
        inexact
      );
    }
  }

  // An absolute value and other terms with the unknown:
  // `k·|u(x)| + c(x) = 0` → `k·u(x) + c(x) = 0` or `-k·u(x) + c(x) = 0`
  // (see `solveAbsoluteValueSplit()`). This runs before the root templates:
  // the harmonization rules make the same split, but a root template can
  // match one of the two equations only, and the roots of the other one are
  // then lost (`|x - 1| = x^5 + x`).
  {
    const absStats = childStats();
    const absRoots = solveAbsoluteValueSplit(expr, x, depth, absStats);
    if (absRoots !== null) {
      if (stats) {
        stats.candidates = true;
        adoptChildStats(stats, absStats);
      }
      const validated = validateRoots(originalExpr, x, absRoots, trace, stats);
      return filterRootsByType(ce, x, validated, trace, stats, inexact);
    }
  }

  // A single power of the unknown with a real exponent that is not an
  // integer, times a constant: `k·B(x)^n + c = 0` (`x^{5/2} = -4`,
  // `(x + 1)^{2.5} = 4`). All the roots of `u^n = -c/k` are given (see
  // `solveScaledRealPower()`). This runs before the root templates:
  // `solve.power` gives only one root, and when that root is not a root of
  // the equation, the empty list was read as a proof that there is no root.
  // When the list of the roots cannot be given, an empty list from the other
  // strategies is not a proof (`stats.undecided`).
  {
    const powerStats = childStats();
    const powerRoots = solveScaledRealPower(originalExpr, x, depth, powerStats);
    if (powerRoots === undefined) {
      if (stats) stats.undecided = true;
    } else if (powerRoots !== null) {
      traceStep(trace, 'solve.power', rootsAsEquations(ce, x, powerRoots));
      if (stats) {
        stats.candidates = true;
        adoptChildStats(stats, powerStats);
      }
      const validated = validateRoots(
        originalExpr,
        x,
        powerRoots,
        trace,
        stats
      );
      return filterRootsByType(ce, x, validated, trace, stats, inexact);
    }
  }

  const rules = ce.getRuleSet('solve-univariate')!;

  // Make the unknown '_x' so that we can match against it
  const exprs = [expr.subs({ [x]: '_x' }, { canonical: false })];

  // Create a lexical scope for the unknown
  ce.pushScope();

  let result: Expression[] = [];
  // `result` holds the roots that the closed-form formulas gave for the
  // original equation itself (`solvePolynomialByCoefficients()`).
  let formulaRoots = false;
  // A strategy showed that the equation has no real root (an empty list from
  // `solveSingleExponential()` or `solveScaledAbsoluteValue()`), or no root
  // (an empty list from `solveScaledFloatPower()`).
  let noRoot = false;
  try {
    // Use the declared type of the variable, if any, otherwise assume
    // 'number'. The marker type `missing` (the type of the symbol `Missing`,
    // read as the unknown of the link `1 = Missing` of an assumption) may
    // not be declared (`Missing` is a result only, `docs/ERROR-MODEL.md`),
    // and an unknown of that type has no root: assume 'number' instead.
    // A range is read as its base type (`integer<0..>` as `integer`).
    const varType = filteredUnknownType(ce, x);
    const baseType =
      typeof varType === 'object' ? varType.type : (varType ?? 'number');
    ce.declare('_x', baseType !== 'missing' ? baseType : 'number');

    // Match the root templates against an expression in which the unknown is
    // the literal `_x` symbol. The substitution pre-binds the `_x` wildcard
    // to that same symbol, in EVERY pass: the harmonized forms produced by
    // `harmonize()` also contain the literal `_x` symbol, so binding `_x` to
    // the original unknown post-harmonization would make every pattern rule
    // fail to match.
    // The built-in templates and the templates that the host added are
    // matched in two parts, each rule once (a host rule can have a condition
    // or a replacement with side effects). When a host template matched,
    // `stats.userRule` is set (see `hostSolveRules()`). A root that a host
    // template gives and that a built-in template also gives is listed once.
    const ruleParts = hostSolveRules(rules);
    // The built-in templates for `expr`: without the ones that read an
    // integer degree when `expr` has a float power of the unknown.
    const builtInTemplatesFor = (expr: Expression): SolveRuleSet =>
      hasFloatPowerOfUnknown(expr)
        ? withoutTemplates(ruleParts.builtIn, DEGREE_TEMPLATE_IDS)
        : ruleParts.builtIn;
    const matchRootsSteps = (expr: Expression): RuleSteps => {
      const matchOptions = {
        useVariations: true,
        form: 'canonical',
      } as const;
      const matches = matchAnyRulesWithSteps(
        expr,
        builtInTemplatesFor(expr),
        { _x: ce.symbol('_x') },
        matchOptions
      );
      if (ruleParts.host.rules.length === 0) return matches;
      const hostMatches = matchAnyRulesWithSteps(
        expr,
        ruleParts.host,
        { _x: ce.symbol('_x') },
        matchOptions
      );
      if (stats && hostMatches.length > 0) stats.userRule = true;
      for (const m of hostMatches)
        if (!matches.some((other) => other.value.isSame(m.value)))
          matches.push(m);
      return matches;
    };

    // Record the candidates produced by matched root templates, each under
    // its template's id (`solve.linear`, `solve.quadratic-formula-positive`,
    // …). `via`, when present, is a step recording the equivalent form
    // (harmonized/expanded) the templates matched against.
    const traceMatches = (
      matches: RuleSteps,
      via?: { because: string; form: Expression }
    ): void => {
      if (!trace || matches.length === 0) return;
      if (via) traceStep(trace, via.because, asEquation(via.form, x));
      for (const m of matches) {
        // A validity-guarded candidate `If(guard, root)` (Phase 2): resolve a
        // decidable guard for the narrative (a numeric ratio collapses to the
        // bare root, matching the pre-Phase-2 trace; a False guard drops the
        // step). An undecidable guard is displayed as the restriction.
        let value: Expression | null = m.value;
        const restriction = restrictionParts(value);
        if (restriction !== undefined)
          value = conditionalRoot(ce, restriction.value, restriction.condition);
        if (value === null) continue;
        traceStep(
          trace,
          m.because !== '' ? m.because : 'solve.template',
          rootsAsEquations(ce, x, [value])
        );
      }
    };

    // FAST PATH: a univariate polynomial of degree ≥ 2 is solved directly from
    // its coefficients (quadratic formula / rational-root + numeric), skipping
    // the commutative pattern-matcher whose operand-permutation search dominates
    // polynomial solving (P1-2). Non-polynomial shapes — and linear equations,
    // whose rule is already cheap — fall through to the rule templates below.
    // `originalExpr` is preferred (clean); when radical-clearing turned a
    // non-polynomial original into a sqrt-free polynomial (`√(1−x²) = x²` →
    // `1 − x² − x⁴`), the transformed `expr` is used and `validateRoots` drops
    // any roots the squaring introduced.
    const polyExpr =
      polynomialDegree(originalExpr, x) >= 0
        ? originalExpr
        : polynomialDegree(expr, x) >= 0
          ? expr
          : null;
    // A polynomial that is a product of factors, with a coefficient that is
    // not a number (`(x - 1)(x - a)`): each factor is solved alone. This
    // gives the roots `1` and `a`. The quadratic formula gives
    // `(a + 1 ± √((a + 1)² - 4a))/2`, whose type is not known to be real,
    // thus these roots are removed for an unknown declared `real`.
    if (
      polyExpr === originalExpr &&
      isFunction(originalExpr, 'Multiply') &&
      getPolynomialCoefficients(originalExpr, x)?.some(
        (c) => c.unknowns.length > 0 || hasArbitraryConstant(c)
      )
    ) {
      const subTrace: RuleSteps | undefined = trace ? [] : undefined;
      const productRoots = solveByZeroProduct(
        originalExpr,
        x,
        depth,
        subTrace,
        stats
      );
      if (productRoots) {
        trace?.push(...subTrace!);
        result = [...productRoots];
      }
    }
    // When the polynomial route cannot give all the roots (`stats.partial`:
    // a degree above the limits of the numeric root finder, a symbolic
    // coefficient with no closed form), the root templates are not matched.
    // They have no template for a degree of 3 or more other than a pure
    // power, which the polynomial route solves, thus they cannot give all
    // the roots either.
    let polynomialDeclined = false;
    // The polynomial route gave some roots only, or none: the zero-product
    // route below also runs.
    let polynomialPartial = false;
    let polynomialIncomplete = false;
    if (
      result.length === 0 &&
      polyExpr !== null &&
      polynomialDegree(polyExpr, x) >= 2
    ) {
      const polyStats = stats ?? childStats();
      const partialBefore = polyStats.partial === true;
      const provenance = { closedForm: false };
      // Its steps are kept apart: the square-free route below replaces them.
      const polyTrace: RuleSteps | undefined = trace ? [] : undefined;
      result = solvePolynomialByCoefficients(
        polyExpr,
        x,
        polyTrace,
        polyStats,
        provenance
      );
      // A factored product with repeated factors that the route gave up: its
      // square-free part has the same roots, each once.
      const squareFree =
        !partialBefore &&
        polyStats.partial === true &&
        polyExpr === originalExpr
          ? solveSquareFreePart(polyExpr, x, depth)
          : null;
      if (squareFree) {
        polyStats.partial = false;
        adoptChildStats(stats, squareFree.stats);
        if (stats && squareFree.stats.candidates) stats.candidates = true;
        trace?.push(...squareFree.trace);
        return filterRootsByType(
          ce,
          x,
          squareFree.roots,
          trace,
          stats,
          inexact
        );
      }
      trace?.push(...polyTrace!);
      polynomialPartial = !partialBefore && polyStats.partial === true;
      polynomialDeclined = result.length === 0 && polynomialPartial;
      polynomialIncomplete = result.length === 0 || polynomialPartial;
      // Roots of the original equation itself, all given by closed-form
      // formulas: they are exact by construction (see `validateRoots()`).
      formulaRoots =
        result.length > 0 && polyExpr === originalExpr && provenance.closedForm;
      // For a real unknown, the closed forms leave out the roots that are not
      // real. An empty list then proves that there is no root when the
      // coefficients are exact numbers and no root was given up.
      if (
        result.length === 0 &&
        !polynomialPartial &&
        polyStats.undecided !== true &&
        polyExpr === originalExpr &&
        isRealUnknown(ce, x) &&
        getPolynomialCoefficients(polyExpr, x)?.every(
          (c) => isNumber(c) && c.isExact
        )
      )
        noRoot = true;
    }
    // The polynomial came from squaring a square-root equation: its
    // complex roots are not solutions of the original equation.
    if (squared && polyExpr !== originalExpr)
      result = [...realRootsOfSquaredEquation(ce, x, result)];

    if (result.length === 0 && !polynomialDeclined && !noRoot) {
      for (const e of exprs) {
        const matches = matchRootsSteps(e);
        traceMatches(matches);
        result.push(...matches.map((s) => s.value));
      }
    }

    // If we didn't find a solution yet, try modifying the expression
    //expr.
    // Note: @todo we can try different heuristics here:
    // Collection: reduce the numbers of occurrences of the unknown
    // Attraction: bring the occurrences of the unknown closer together
    // Function Swapping: replacing function with ones easier to solve
    //    - square roots: square both sides
    //    - logs: exponentiate both sides
    //    - trig functions: use inverse trig functions
    // Homogenization: replace a function of the unknown by a new variable,
    // e.g. exp(x) -> y, then solve for y

    let harmonized: Expression[] = [];
    if (result.length === 0 && !polynomialDeclined) {
      harmonized = exprs.flatMap((expr) => harmonize(expr));
      for (const h of harmonized) {
        const matches = matchRootsSteps(h);
        traceMatches(matches, { because: 'solve.harmonize', form: h });
        result.push(...matches.map((s) => s.value));
      }
    }

    if (result.length === 0 && !polynomialDeclined) {
      // Expand the original and harmonized forms (harmonization may produce
      // factored forms like `x(x+2) - 1` whose roots only match once
      // expanded), then harmonize once more
      const expanded = [...exprs, ...harmonized]
        .map((expr) => expand(expr.canonical))
        .filter((expr) => expr !== null);
      const forms = [
        ...expanded,
        ...expanded.flatMap((expr) => harmonize(expr)),
      ];
      forms.forEach((form, i) => {
        const matches = matchRootsSteps(form);
        traceMatches(matches, {
          because: i < expanded.length ? 'solve.expand' : 'solve.harmonize',
          form,
        });
        result.push(...matches.map((s) => s.value));
      });
    }

    // A linear equation whose coefficient of the unknown is a sum
    // (`x - a·x + a = 0`, `π·x + x = 1`): the linear template matches only
    // `a·x + b`, so solve it from its coefficients, `x = -c₀/c₁`. A single
    // coefficient (`5x - 10`) is left to the linear template, which a host
    // can replace (`ce.solveRules`).
    // The root is a root by construction wherever `c₁ ≠ 0`, thus for the
    // original equation it is not substituted back (`formulaRoots`): with
    // a `c₁` that has a parameter, the check samples the residual at a pole
    // of `c₁` (`s = -1` for `(s² + 3s + 2)·u - s - 3 = 0`), where the
    // residual is `~∞` and not `0`, and the root would be removed. A `c₁`
    // that can be zero for each value of its parameters is found below
    // (`mayDivideByZero()`).
    if (result.length === 0 && polyExpr !== null) {
      const coeffs =
        polynomialDegree(polyExpr, x) === 1
          ? getPolynomialCoefficients(polyExpr, x)
          : null;
      if (coeffs !== null && isFunction(coeffs[1], 'Add')) {
        const root = coeffs[0].neg().div(coeffs[1]);
        traceStep(trace, 'solve.linear', rootsAsEquations(ce, x, [root]));
        result = [root];
        formulaRoots = polyExpr === originalExpr;
      }
    }

    // (The polynomial coefficient solve that used to live here as a
    // post-matcher fallback now runs as a fast path *before* the matcher — see
    // `solvePolynomialByCoefficients` above.)

    // A product with a square root: the factors are simpler than the equation
    // that the elimination of the root makes from the whole product
    // (`(√x − 2)·x·(∛x + 2) = 0`). Used only when they give all the roots.
    if (
      result.length === 0 &&
      isFunction(originalExpr, 'Multiply') &&
      originalExpr.has('Sqrt')
    ) {
      const subTrace: RuleSteps | undefined = trace ? [] : undefined;
      const factorStats = childStats();
      const productRoots = solveByZeroProduct(
        originalExpr,
        x,
        depth,
        subTrace,
        factorStats
      );
      if (productRoots && !factorStats.partial && !factorStats.undecided) {
        trace?.push(...subTrace!);
        adoptChildStats(stats, factorStats);
        result = sortRoots([...productRoots]);
      }
    }

    // Single-sqrt elimination: A(x)·√R(x) + B(x) = 0 → A²R - B² = 0 (a √ term
    // with a non-constant coefficient, e.g. x·√(x²+1) = 1), which the
    // sqrt-linear transform above intentionally skips.
    if (result.length === 0) {
      const subTrace: RuleSteps | undefined = trace ? [] : undefined;
      const sqrtRoots = solveSingleSqrtEquation(expr, x, subTrace, stats);
      if (sqrtRoots) {
        trace?.push(...subTrace!);
        result = [...sqrtRoots];
      }
    }

    // Homogenization: equations that are polynomials in a rational power of the
    // unknown (e.g. 2√x + 3·⁴√x = 2) — substitute u = x^{1/d}, solve, invert.
    if (result.length === 0) {
      const subTrace: RuleSteps | undefined = trace ? [] : undefined;
      const substRoots = solveByRationalPowerSubstitution(
        originalExpr,
        x,
        subTrace,
        stats
      );
      if (substRoots) {
        trace?.push(...subTrace!);
        result = [...substRoots];
      }
    }

    // A polynomial in `x^s` for an exponent `s` that is not rational
    // (`x^{2a} + 2x^a + 1`): u = x^s, solve, `x = u^{1/s}`.
    if (result.length === 0) {
      const subTrace: RuleSteps | undefined = trace ? [] : undefined;
      const powerRoots = solveByPowerSubstitution(
        originalExpr,
        x,
        subTrace,
        stats
      );
      if (powerRoots) {
        trace?.push(...subTrace!);
        result = [...powerRoots];
        // Checked at values of the parameters (`powerRootsHold()`): the
        // substitution back with a symbolic exponent is not decided
        // (`((-1)^{1/a})^a` is not simplified to `-1`).
        formulaRoots = true;
      }
    }

    // Zero-product: a product of x-containing factors is zero iff one factor is
    // (e.g. `ln(x)·(x − 1) = 0`, or an already-factored `(x+1)·cos³(3x) = 0`).
    // It also runs when the polynomial route gave only some of the roots: the
    // roots of the factors then replace them.
    if (result.length === 0 || polynomialPartial) {
      const subTrace: RuleSteps | undefined = trace ? [] : undefined;
      // `stats.partial` set by the polynomial route is about its roots only
      if (polynomialPartial && stats) stats.partial = false;
      const productRoots = solveByZeroProduct(
        originalExpr,
        x,
        depth,
        subTrace,
        stats,
        polynomialIncomplete ? 1 : 2
      );
      if (productRoots) {
        trace?.push(...subTrace!);
        if (productRoots.length === 0) noRoot = true;
        result = polynomialPartial
          ? sortRoots([...productRoots])
          : [...productRoots];
      } else if (polynomialPartial && stats) {
        stats.partial = true;
      }
    }

    // Multiple angles: `sin(x) + sin(2x) = 0` is `sin(x)·(1 + 2cos(x)) = 0`.
    if (result.length === 0) {
      const subTrace: RuleSteps | undefined = trace ? [] : undefined;
      const angleRoots = solveByMultipleAngleTrig(
        originalExpr,
        x,
        depth,
        subTrace,
        stats
      );
      if (angleRoots) {
        trace?.push(...subTrace!);
        result = [...angleRoots];
      }
    }

    // A single logarithm of the unknown: `ln(u(x)) + c = 0` → `u(x) = e^(-c)`
    // (and `log_b(u(x)) + c = 0` → `u(x) = b^(-c)`), for an argument `u` that
    // the root templates do not invert (`ln(x² + 2x) = 3`, or the combined
    // form of `log_2(x) + log_2(x + 2) = 3`). This runs before the generator
    // substitution: it solves `u(x) = e^(-c)` as it is, thus it keeps the
    // root `-e` of `ln(x²) = 2`.
    if (result.length === 0) {
      const logRoots = solveSingleLogarithm(
        expr,
        x,
        depth,
        stats,
        originalExpr
      );
      if (logRoots) result = [...logRoots];
    }

    // A single exponential or absolute value of the unknown, times a
    // constant: `k·b^g(x) + c = 0` → `g(x) = log_b(-c/k)` (`e^(x + 1) = 2`),
    // and `k·|u(x)| + c = 0` → `u(x) = ±(-c/k)` (`2|x| = 1`). An empty list
    // states that there is no real root (`e^(x + 1) = -2`, `2|x| + 1 = 0`).
    if (result.length === 0) {
      const roots =
        solveSingleExponential(expr, x, depth, stats) ??
        solveScaledAbsoluteValue(expr, x, depth, stats);
      if (roots !== null) {
        if (roots.length === 0) noRoot = true;
        result = [...roots];
      }
    }

    // A single power of the unknown with a float exponent, times a constant:
    // `k·B(x)^n + c = 0` with a negative `n` or a base `B` that is not `x`
    // (`x^{-0.5} = 4`, `(x + 1)^{2.0} = 4`). The equation as it was given is
    // used: clearing the denominator of `x^{-0.5}` gives `-4x^{0.5} + x^{0.0}`,
    // where the float power `x^{0.0}` is not changed to `1`.
    if (result.length === 0 && !noRoot) {
      const roots = solveScaledFloatPower(originalExpr, x, depth, stats);
      if (roots !== null) {
        if (roots.length === 0) noRoot = true;
        result = [...roots];
      }
    }

    // A nonzero constant over a polynomial of the unknown has no root.
    if (result.length === 0 && nonzeroQuotient) noRoot = true;

    // Generator substitution: an equation that is a polynomial in a single
    // nonlinear generator g(x) — `(ln x)² − 4`, `√(ln x) = ln√x`,
    // `e^{2x} − 3e^x + 2` — via u = g(x), solve, invert.
    if (result.length === 0 && !noRoot) {
      const subTrace: RuleSteps | undefined = trace ? [] : undefined;
      const genRoots = solveByGeneratorSubstitution(
        originalExpr,
        x,
        depth,
        subTrace,
        stats
      );
      if (genRoots) {
        trace?.push(...subTrace!);
        result = [...genRoots];
      }
    }

    // The Lambert forms `p(x)·b^q(x) = c`: `x·e^x = 2`, `x·2^{x²} = 5`.
    if (result.length === 0 && !noRoot) {
      const subTrace: RuleSteps | undefined = trace ? [] : undefined;
      const lambert = solveByLambertW(originalExpr, x, subTrace);
      if (lambert) {
        trace?.push(...subTrace!);
        if (lambert.roots.length === 0) noRoot = true;
        result = [...lambert.roots];
        formulaRoots = !lambert.checked;
      }
    }

    // A root may reference the `_x` wildcard symbol (e.g. when produced by a
    // functional root rule): rewrite it in terms of the original unknown.
    // (Roots still containing the unknown are then rejected by
    // `validateRoots()`.)
    result = result.map((root) =>
      root.has('_x') ? root.subs({ _x: ce.symbol(x) }) : root
    );
  } finally {
    ce.popScope();
  }

  if (stats && (result.length > 0 || noRoot)) stats.candidates = true;

  // Each strategy divides by a coefficient of the equation. When a
  // coefficient can be zero for each value of its parameters
  // (`|a|² - a²`), its roots are not roots, and the substitution into the
  // equation does not show it, because it cancels `c₁/c₁`. The equation is
  // then not decided: `(|a|² - a²)·u + 1 = 0` has no root, but
  // `(|a|² - a²)·u² + u + 1 = 0` has the root `-1`. The test is done before
  // the simplification of the roots, which can change the zero denominator
  // to the number 0 and the root to `~∞`.
  if (mayDivideByZero(result)) {
    if (stats) stats.undecided = true;
    return [];
  }

  // Evaluate/simplify each candidate root, resolving any validity guard a
  // trig rule attached (`If(guard, root)`) through the single chokepoint:
  // a decidable-True guard collapses to the bare root (numeric ratios keep
  // today's behavior), a decidable-False guard drops the root (pruning
  // contract, decision 8), and an undecidable guard is retained as a restriction
  // whose *value* is verified below.
  // A single-sqrt equation with an x-free RHS — `√(u(x)) = rhs` and its
  // `k·√u = rhs` variants — needs `rhs ≥ 0` (a square root is non-negative).
  // The squared-equation roots reach here bare; wrap each in that guard through
  // the conditional-value chokepoint. Numeric RHS is decidable and keeps
  // today's behavior exactly; a symbolic RHS emits `If(0 ≤ rhs, root)`.
  const sqrtGuard = sqrtEquationRhsGuard(originalExpr, x);

  // The validity guards of the root templates state when a root is REAL
  // (`|c| ≤ 1` for `arcsin(c)`). When the unknown can take a value that is
  // not real (`isComplexUnknown()`), a root that such a guard removes can be
  // a complex root (`sin(x) = 2` has the roots `π/2 ± i·ln(2 + √3)`): its
  // removal is not a decision. The guard `0 ≤ r` of `√u = r` is different:
  // the principal square root is never a negative real number, thus its
  // removal is a decision when `r` is real. For a complex `r`, it is not
  // (`√x = i` has the root `-1`). For an unknown that is not declared real
  // (no domain), a removed root whose value is a finite complex number sets
  // `stats.complexRootRemoved` (see `findUnivariateRoots()`).
  const complexUnknown = isComplexUnknown(ce, x);
  const sqrtGuardDecides =
    sqrtGuard === null ||
    !complexUnknown ||
    isSymbol(sqrtGuard, 'False') ||
    (isFunction(sqrtGuard) && sqrtGuard.op2.isExtendedReal === true);
  const resolved: Expression[] = [];
  for (const r of result) {
    const restriction = restrictionParts(r);
    if (restriction !== undefined) {
      const root = conditionalRoot(
        ce,
        restriction.value.evaluate().simplify(),
        restriction.condition
      );
      if (root !== null) resolved.push(root);
      else if (stats) {
        if (complexUnknown) stats.undecided = true;
        if (isFiniteNumericValue(restriction.value))
          stats.complexRootRemoved = true;
      }
    } else if (sqrtGuard !== null) {
      const root = conditionalRoot(ce, r.evaluate().simplify(), sqrtGuard);
      if (root !== null) resolved.push(root);
      else if (!sqrtGuardDecides && stats) stats.undecided = true;
    } else {
      resolved.push(r.evaluate().simplify());
    }
  }

  // Validate the roots against the ORIGINAL expression (before clearing
  // denominators and harmonization). This filters out extraneous roots that
  // may have been introduced by algebraic transformations.
  const validatedRoots = validateRoots(
    originalExpr,
    x,
    resolved,
    trace,
    stats,
    formulaRoots
  );

  // Filter solutions by the declared type of the variable
  return filterRootsByType(
    ce,
    x,
    realRootsOfAbsEquation(originalExpr, x, validatedRoots, trace, stats),
    trace,
    stats,
    inexact
  );
}

/**
 * The candidate roots of `expr = 0` when `expr` is a sum with exactly one
 * term `k·|u(x)|` (`k` free of the unknown `x`), and the other terms `c(x)`
 * hold `x` but no absolute value of `x`: `|x - 1| - x^5 - x`. For a real
 * `u(x)`, `k·|u| + c = 0` holds when `k·u + c = 0` or `-k·u + c = 0`, and
 * `findUnivariateRoots()` solves each of the two equations. The roots of
 * each equation that are not real are removed (`isRealRoot()`). A
 * candidate can be a root of one equation that does not have the sign that
 * the equation supposes: the caller checks each candidate against the
 * original equation.
 *
 * `stats.partial` is set when one of the two equations gives no root and is
 * not shown to have none (`factorHasNoRoot()`): a root of that equation can
 * be a root of `expr`. `stats.partial` and `stats.undecided` are set when it
 * is not known whether a root is real. An equation without the unknown that
 * is not shown to be different from 0 (`|x| = x` gives `x - x = 0`) has an
 * interval of roots: the result is then an empty list with `stats.partial` and
 * `stats.undecided` set, which is not an answer. Returns an empty list when
 * the two equations have no real root. Returns `null` only when `expr` does
 * not have this form (the other strategies of the root finder then apply),
 * or when `u(x)` is not known to be real for each real `x`.
 */
function solveAbsoluteValueSplit(
  expr: Expression,
  x: string,
  depth: number,
  stats: RootStats
): Expression[] | null {
  if (!isFunction(expr, 'Add')) return null;
  const ce = expr.engine;
  let absTerm: { k: Expression; u: Expression } | undefined;
  const rest: Expression[] = [];
  for (const term of expr.ops) {
    if (!hasAbsOfUnknown(term, x)) {
      rest.push(term);
      continue;
    }
    if (absTerm !== undefined) return null;
    let t = term;
    let k: Expression = ce.One;
    if (isFunction(t, 'Negate')) {
      k = ce.NegativeOne;
      t = t.op1;
    }
    if (isFunction(t, 'Multiply')) {
      const withX = t.ops.filter((op) => op.has(x));
      if (withX.length !== 1) return null;
      k = ce.function('Multiply', [k, ...t.ops.filter((op) => !op.has(x))]);
      t = withX[0];
    }
    if (!isFunction(t, 'Abs')) return null;
    absTerm = { k, u: t.op1 };
  }
  if (absTerm === undefined || !rest.some((t) => t.has(x))) return null;
  const { k, u } = absTerm;
  if (!isRealForRealUnknown(u, x) || !isRealForRealUnknown(k, x)) return null;
  // From here, the equation has the form of this strategy. The other
  // strategies split `|u|` too, with root templates that can solve only one
  // of the two cases, and their list would be taken as complete. Thus when a
  // case is not solved, the result is the list found so far with
  // `stats.partial` set, which is not an answer, and never `null`.
  if (depth > 2) {
    stats.partial = true;
    return [];
  }
  const c = rest.length === 1 ? rest[0] : ce.function('Add', rest);
  const ku = ce.function('Multiply', [k, u]);
  const combined = childStats();
  const roots: Expression[] = [];
  for (const branch of [
    ce.function('Add', [ku, c]),
    ce.function('Add', [ce.function('Negate', [ku]), c]),
  ]) {
    // An equation without the unknown: each `x` is a root when it is 0
    // (`|x| = x` holds for each `x ≥ 0`), and none when it is not 0.
    const constant = expand(branch);
    if (!constant.has(x)) {
      const value = withConstantValues(constant);
      if (isDecisiveCheck(value) && value.isEqual(0) === false) continue;
      // The roots are an interval, or this is not known: the list is not
      // an answer, also when it is empty.
      stats.partial = true;
      stats.undecided = true;
      return [];
    }
    const child = childStats();
    const allRoots = stepUnivariateRoots(
      branch,
      x,
      depth + 1,
      undefined,
      child
    );
    adoptChildStats(combined, child);
    if (allRoots.length === 0 && !factorHasNoRoot(branch, x, child))
      combined.partial = true;
    for (const r of allRoots) {
      const real = isRealRoot(restrictionParts(r)?.value ?? r);
      // A root that can be real is not removed as a decision
      if (real === undefined) {
        combined.partial = true;
        combined.undecided = true;
      }
      if (real === true && !roots.some((other) => other.isSame(r)))
        roots.push(r);
    }
  }
  adoptChildStats(stats, combined);
  return roots;
}

/** Return `true` when the unknown `x` is in an operand of `Abs` in `expr`. */
function hasAbsOfUnknown(expr: Expression, x: string): boolean {
  if (!isFunction(expr) || !expr.has(x)) return false;
  if (expr.operator === 'Abs') return true;
  return expr.ops.some((op) => hasAbsOfUnknown(op, x));
}

/**
 * The roots of `roots` that are real, when the unknown `x` is in an operand
 * of `Abs` in `expr`. Otherwise `roots`.
 *
 * The strategies for `|u(x)|` split it into `u(x)` and `-u(x)`, which is
 * valid only for a real `x`. Over the complex numbers, the roots of such an
 * equation are not a finite set: `|x² + 1| = 1/2` holds for each `x` on a
 * curve of the complex plane, and the split gives only four points of it
 * (`±i·√2/2`, `±i·√6/2`). Thus a root that is not real is removed. A root
 * for which this is not known is removed too, and `stats.undecided` is set
 * (see `findUnivariateRoots()`). When the unknown can take a value that is
 * not real (`isComplexUnknown()`), the real roots are only a part of the
 * roots: `stats.partial` and `stats.undecided` are set.
 */
function realRootsOfAbsEquation(
  expr: Expression,
  x: string,
  roots: ReadonlyArray<Expression>,
  trace?: RuleSteps,
  stats?: RootStats
): ReadonlyArray<Expression> {
  if (!hasAbsOfUnknown(expr, x)) return roots;
  const ce = expr.engine;
  if (isComplexUnknown(ce, x)) {
    if (stats) {
      stats.partial = true;
      stats.undecided = true;
    }
    return roots;
  }
  const kept = roots.filter((root) => {
    const real = isRealRoot(restrictionParts(root)?.value ?? root);
    if (real === undefined && stats) stats.undecided = true;
    return real === true;
  });
  if (trace && kept.length < roots.length)
    traceStep(
      trace,
      'solve.filter-domain',
      rootsAsEquations(
        ce,
        x,
        roots.filter((r) => !kept.includes(r))
      )
    );
  return kept;
}

function bigGcd(a: bigint, b: bigint): bigint {
  while (b !== BigInt(0)) [a, b] = [b, a % b];
  return a;
}

/**
 * The product `expr` with each factor `b^n` replaced by `b`, for an integer
 * `n ≥ 2` and a base with `x`. The roots for `x` are the same. Constant
 * factors stay, because the value of one can be 0. Returns `expr` itself when
 * no exponent is removed.
 */
function withoutFactorExponents(expr: Expression, x: string): Expression {
  if (!isFunction(expr) || !expr.has(x)) return expr;
  if (expr.operator === 'Power') {
    const n = asSmallInteger(expr.op2);
    return n !== null && n >= 2 ? withoutFactorExponents(expr.op1, x) : expr;
  }
  if (!['Multiply', 'Divide', 'Negate'].includes(expr.operator)) return expr;
  const ops = expr.ops.map((op) => withoutFactorExponents(op, x));
  if (ops.every((op, i) => op === expr.ops[i])) return expr;
  return expr.engine.function(expr.operator, ops);
}

/** The largest degree for the exact polynomial GCD of `solveSquareFreePart()`:
 * the coefficients of the remainders grow fast with the degree. */
const MAX_SQUARE_FREE_DEGREE = 20;

/**
 * The roots of a polynomial with exact rational coefficients that has a
 * repeated factor, from its square-free part `q = p / gcd(p, p')`, where `p`
 * is the polynomial without the exponents of its factors. `q` has each
 * distinct root once and no other root. `q` is scaled to primitive integer
 * coefficients and solved alone; no root is substituted back. Returns `null`
 * when the polynomial has no repeated factor, when the degree of `p` is above
 * `MAX_SQUARE_FREE_DEGREE`, or when the roots of `q` are not all given.
 */
function solveSquareFreePart(
  polyExpr: Expression,
  x: string,
  depth: number
): {
  roots: ReadonlyArray<Expression>;
  stats: Required<RootStats>;
  trace: RuleSteps;
} | null {
  if (depth >= 3) return null; // recursion backstop
  const ce = polyExpr.engine;
  // The coefficients with the values assigned to the parameters
  const reduced = withoutFactorExponents(polyExpr, x);
  if (polynomialDegree(reduced, x) > MAX_SQUARE_FREE_DEGREE) return null;
  const raw = getPolynomialCoefficients(reduced, x);
  if (raw === null) return null;
  const coeffs = raw.map((c) => c.evaluate());
  while (coeffs.length > 0 && coeffs[coeffs.length - 1].is(0)) coeffs.pop();
  if (coeffs.length < 2) return null;
  if (
    !coeffs.every(
      (c) => isNumber(c) && c.isExact && asRational(c) !== undefined
    )
  )
    return null;

  const p = fromCoefficients(coeffs, x);
  const derivative = fromCoefficients(
    coeffs.slice(1).map((c, i) => c.mul(ce.number(i + 1))),
    x
  );
  const division = polynomialDivide(p, polynomialGCD(p, derivative, x), x);
  if (division === null || !division[1].is(0)) return null;
  const q = division[0];
  if (reduced === polyExpr && polynomialDegree(q, x) >= coeffs.length - 1)
    return null;

  // Primitive integer coefficients: multiply by the lcm of the denominators,
  // then divide by the gcd of the numerators.
  const qc = getPolynomialCoefficients(q, x);
  if (qc === null) return null;
  const nums: bigint[] = [];
  const dens: bigint[] = [];
  for (const c of qc) {
    const r = asRational(c);
    if (r === undefined) return null;
    nums.push(BigInt(r[0]));
    dens.push(BigInt(r[1]));
  }
  let lcm = BigInt(1);
  for (const d of dens) lcm = (lcm / bigGcd(lcm, d)) * d;
  const ints = nums.map((n, i) => n * (lcm / dens[i]));
  let g = BigInt(0);
  for (const n of ints) g = bigGcd(g, n < BigInt(0) ? -n : n);
  const scaled = ints.map((n) => ce.number(n / g));

  const trace: RuleSteps = [];
  const stats = childStats();
  const roots = stepUnivariateRoots(
    fromCoefficients(scaled, x),
    x,
    depth + 1,
    trace,
    stats
  );
  if (stats.partial || stats.undecided) return null;
  // No root, and no proof that there is none: the other routes can decide.
  if (roots.length === 0 && !stats.candidates) return null;
  return { roots, stats, trace };
}

/**
 * The roots of a univariate polynomial (degree ≥ 2) from its coefficients,
 * bypassing the commutative pattern-matcher. Degree 2 uses the quadratic
 * formula (exact: radicals preserved via canonical `Add`/`Multiply`). Degree
 * ≥ 3 gives every root, the complex ones included, in this order: the root
 * `0` is divided out; a pure power `a·xⁿ + b` or a polynomial in `xᵍ` is
 * solved whole (`rootsOfPolynomialFactor()`); otherwise each rational root
 * (rational-root theorem) is divided out, and the quotient is solved by
 * `rootsOfPolynomialFactor()`: exactly when it has a closed form, else all
 * its complex roots numerically, with the exact quadratic factors recovered.
 * The result holds every root, or `stats.partial` is set (a root that cannot
 * be given: a symbolic coefficient with no closed form, a degree above the
 * limits of `numericPolynomialRoots()`).
 * The roots are sorted (`sortRoots()`). Extracted from the former
 * post-matcher fallback so it can run as a fast path *before* the matcher.
 */
function solvePolynomialByCoefficients(
  polyExpr: Expression,
  x: string,
  trace?: RuleSteps,
  stats?: RootStats,
  provenance?: { closedForm: boolean }
): Expression[] {
  const ce = polyExpr.engine;
  const deg = polynomialDegree(polyExpr, x);
  if (provenance) provenance.closedForm = false;
  if (deg === 2) {
    if (provenance) provenance.closedForm = true;
    // The quadratic rules match the surface form `Multiply(__b, _x)` for the
    // middle term, but a negated symbolic/unit coefficient canonicalizes to
    // `Negate(Multiply(b, x))` (or `Negate(x)`), which that pattern misses — so
    // e.g. `x^2 - a x + 1 = 0` found no roots. Coefficient extraction handles
    // every sign form uniformly (#300).
    const roots = [...solveQuadraticByCoefficients(polyExpr, x)];
    if (trace && roots.length > 0)
      traceStep(
        trace,
        'solve.quadratic-formula',
        rootsAsEquations(ce, x, roots)
      );
    return roots;
  }
  if (deg >= 3) {
    let coeffs = getPolynomialCoefficients(polyExpr, x);
    if (coeffs === null) return [];
    const realOnly = isRealUnknown(ce, x);
    const result: Expression[] = [];

    // The root `0` is divided out first: a zero constant term (and the zero
    // coefficients above it) is the factor `xᵏ`. The rational-root theorem
    // does not see this root, and the numeric root finder gives it as
    // rounding noise (`2.9e-42`) when a float coefficient keeps it from being
    // divided out exactly: `x³ − 3x² + 1.5x = 0` has the exact root `0`.
    if (coeffs[0].isSame(0)) {
      result.push(ce.Zero);
      while (coeffs.length > 1 && coeffs[0].isSame(0)) coeffs = coeffs.slice(1);
    }
    const degree = coeffs.length - 1;

    // A pure power `a·xⁿ + b` and a polynomial in `xᵍ` have exact closed
    // forms for every root (`rootsOfPolynomialFactor()`): they are solved
    // whole, before a rational root is divided out, so that `x⁷ = 1` gives
    // `cos(2kπ/7) + i·sin(2kπ/7)` and not six floats. A quotient of degree 2
    // or less after the root `0` is solved the same way.
    if (
      degree <= 2 ||
      coeffs.slice(1, degree).every((c) => c.isSame(0)) ||
      exponentGcd(coeffs) > 1
    ) {
      if (provenance) provenance.closedForm = closedFormRoots(coeffs);
      const roots = sortRoots([
        ...result,
        ...rootsOfPolynomialFactor(coeffs, x, stats, realOnly),
      ]);
      if (trace && roots.length > 0)
        traceStep(
          trace,
          'solve.polynomial-roots',
          rootsAsEquations(ce, x, roots)
        );
      return roots;
    }

    // The rational roots (rational-root theorem) come first. Each is divided
    // out, with its multiplicity, so that the other roots are the roots of a
    // polynomial of lower degree: `x³ − 2x + 1` has the rational root `1`,
    // and the quotient `x² + x − 1` gives the exact roots `(−1 ± √5)/2`.
    const rationalRoots = findRationalRoots(fromCoefficients(coeffs, x), x, ce);
    if (trace && rationalRoots.length > 0)
      traceStep(
        trace,
        'solve.rational-roots',
        rootsAsEquations(ce, x, rationalRoots)
      );
    let rest: ReadonlyArray<Expression> = coeffs;
    for (const r of rationalRoots) {
      result.push(r);
      while (rest.length > 1) {
        const [quotient, remainder] = divideCoefficients(ce, rest, [
          r.neg(),
          ce.One,
        ]);
        if (!isZeroCoefficient(remainder[0])) break;
        rest = quotient;
      }
    }

    // The quotient by the rational roots can have more terms than the
    // polynomial (`(xⁿ + x − 2)/(x − 1)` has `n` terms), but the check of
    // each numeric root evaluates the terms of the equation: the limit of
    // `numericPolynomialRoots()` reads the number of terms of the polynomial.
    const added = rootsOfPolynomialFactor(
      rest,
      x,
      stats,
      realOnly,
      coeffs.filter((c) => !c.isSame(0)).length
    );
    for (const root of added) {
      // A root found twice is listed once: a rational root that a float
      // coefficient did not let divide out exactly comes back from the
      // numeric root finder as a float, near the rational root. Only such an
      // inexact root is matched numerically. An exact root is a duplicate
      // only when it is the same expression: two exact roots can be nearer
      // than any tolerance and still be different (`1` and `1 ± 10⁻⁷i`).
      const v = root.N();
      const duplicate =
        isNumber(root) && !root.isExact
          ? result.some((r) => {
              const w = r.N();
              return (
                Math.abs(w.re - v.re) + Math.abs(w.im - v.im) <=
                1e-7 * (1 + Math.abs(v.re) + Math.abs(v.im))
              );
            })
          : result.some((r) => r.isSame(root));
      if (!duplicate) result.push(root);
    }
    if (trace && added.length > 0)
      traceStep(
        trace,
        'solve.polynomial-roots',
        rootsAsEquations(ce, x, added)
      );
    return sortRoots(result);
  }
  return [];
}

/**
 * Whether `rootsOfPolynomialFactor()` gives every root of the polynomial with
 * the coefficients `coeffs` (constant term first) by a closed form: a degree
 * of 2 or less, a pure power `a·xⁿ + b`, or a polynomial in `xᵍ` whose
 * reduced polynomial has closed-form roots. The roots are then exact by
 * construction. The rational-root search and the numeric root finder are not
 * closed forms: the first tests its candidates numerically, and the second
 * boxes an integral float as an exact integer, so their roots are checked
 * (`validateRoots()`).
 */
function closedFormRoots(
  coeffs: ReadonlyArray<Expression>,
  depth = 0
): boolean {
  const m = coeffs.length - 1;
  if (m <= 2) return true;
  if (coeffs.slice(1, m).every((c) => c.isSame(0))) return true;
  const g = exponentGcd(coeffs);
  if (g <= 1 || depth > 4) return false;
  return closedFormRoots(
    coeffs.filter((_, i) => i % g === 0),
    depth + 1
  );
}

/**
 * The roots in a stable order: the real roots in ascending order, then the
 * other roots by ascending real part and descending imaginary part (a
 * conjugate pair has the root with the positive imaginary part first):
 * `x³ − 2x + 1 = 0` gives `(−1 − √5)/2, (−1 + √5)/2, 1`, and `x³ = 8` gives
 * `2, −1 + i√3, −1 − i√3`. The order is unchanged when a root has no finite
 * numeric value (a root with a symbolic coefficient).
 */
function sortRoots(roots: Expression[]): Expression[] {
  const keyed = roots.map((root) => {
    const value = root.N();
    return { root, re: value.re, im: value.im };
  });
  if (keyed.some((k) => !Number.isFinite(k.re) || !Number.isFinite(k.im)))
    return roots;
  const isReal = (k: { re: number; im: number }): boolean =>
    Math.abs(k.im) <= 1e-12 * (1 + Math.abs(k.re));
  // Two real parts that differ by rounding error only (the two roots of a
  // conjugate pair, computed by different routes) count as equal, so that
  // the pair is ordered by its imaginary parts.
  const sameRe = (a: { re: number }, b: { re: number }): boolean =>
    Math.abs(a.re - b.re) <= 1e-12 * (1 + Math.abs(a.re));
  keyed.sort((a, b) => {
    const realA = isReal(a);
    const realB = isReal(b);
    if (realA !== realB) return realA ? -1 : 1;
    if (!sameRe(a, b)) return a.re - b.re;
    return b.im - a.im;
  });
  return keyed.map((k) => k.root);
}

/**
 * Whether the unknown `x` is declared with a type that admits real values
 * only (`real`, `integer`, `rational`, …): the roots that are not real are
 * then removed by `filterRootsByType()`. An unknown with no declared type is
 * not such an unknown: it gets the complex roots too.
 */
function isRealUnknown(ce: ComputeEngine, x: string): boolean {
  if (filteredUnknownType(ce, x) === undefined) return false;
  return unknownType(ce, x).matches('real');
}

/**
 * The roots of the polynomial with the coefficients `coeffs` (ascending:
 * `coeffs[k]` is the coefficient of `xᵏ`), after its rational roots were
 * divided out. The roots are exact when the polynomial has a closed form
 * that the root finder knows:
 * - degree 1 or 2: the linear root, the quadratic formula;
 * - a pure power `a·xⁿ + b`: the `n` roots `ⁿ√(−b/a)·e^(2πik/n)`
 *   (`nthRoots()`);
 * - a polynomial in `xᵍ` with `g > 1`: the reduced polynomial is solved,
 *   then the `g` roots of each `xᵍ = u` (`solveByPowerGcdSubstitution()`);
 * - otherwise, with numeric coefficients, all the complex roots are found
 *   numerically, and a pair of them that is the root set of a quadratic
 *   factor with rational coefficients is replaced by the exact roots of that
 *   factor (`numericPolynomialRoots()`): `x⁵ + x + 1` is
 *   `(x² + x + 1)(x³ − x² + 1)`, and the roots `(−1 ± i√3)/2` are exact
 *   while the three roots of the cubic are floats.
 *
 * A list of roots is an answer only when it holds every root, thus
 * `stats.partial` is set when a root cannot be given: a polynomial of degree
 * 3 or more with a symbolic coefficient and no closed form above
 * (`x³ + a·x + 1`), a degree above the limits of `numericPolynomialRoots()`
 * (which reads `terms`, the number of terms of the polynomial whose roots
 * are checked, when it is given), or a numeric root finder that does not
 * converge.
 */
function rootsOfPolynomialFactor(
  coeffs: ReadonlyArray<Expression>,
  x: string,
  stats?: RootStats,
  realOnly = false,
  terms?: number
): Expression[] {
  const m = coeffs.length - 1;
  if (m <= 0) return [];
  const ce = coeffs[0].engine;
  if (m === 1) return [ce.function('Divide', [coeffs[0].neg(), coeffs[1]])];
  if (m === 2)
    return solveQuadraticByCoefficients(fromCoefficients([...coeffs], x), x);
  if (coeffs.slice(1, m).every((c) => c.isSame(0)))
    return nthRoots(
      ce,
      ce.function('Divide', [coeffs[0].neg(), coeffs[m]]),
      m,
      realOnly,
      stats
    );
  const byGcd = solveByPowerGcdSubstitution(
    fromCoefficients([...coeffs], x),
    x,
    stats
  );
  if (byGcd !== null) return [...byGcd];
  return numericPolynomialRoots(coeffs, x, stats, terms);
}

/**
 * The `n` roots of `expr = 0`, in the order of `sortRoots()`, when exactly
 * one term of `expr` contains the unknown `x` and that term is `k·xⁿ`, with
 * an exact integer `n ≥ 3`: `k·xⁿ + c = 0` is `xⁿ = -c/k`, and `nthRoots()`
 * gives its roots. `-c/k` must be a constant with a finite value that is not
 * `0`: then the `n` roots are different. For an unknown declared real, a constant `-c/k` that
 * the solver reads as real gives only the real roots (see `nthRoots()`).
 * Returns `null` for another form (a degree of 2 or less is left to the
 * quadratic formula).
 */
function rootsOfScaledIntegerPower(
  expr: Expression,
  x: string,
  stats?: RootStats
): Expression[] | null {
  const power = scaledIntegerPower(expr, x);
  if (power === null) return null;
  const ce = expr.engine;
  return sortRoots(nthRoots(ce, power.r, power.n, isRealUnknown(ce, x), stats));
}

/**
 * The degree `n` and the constant `r = -c/k` when `expr` is
 * `k·xⁿ + c` as `rootsOfScaledIntegerPower()` states, else `null`.
 */
function scaledIntegerPower(
  expr: Expression,
  x: string
): { n: number; r: Expression } | null {
  const split = splitScaledTerm(expr, x);
  if (split === null) return null;
  const { k, f, c } = split;
  if (!isFunction(f, 'Power') || !isSymbol(f.op1, x)) return null;
  const n = asExactSmallInteger(f.op2);
  if (n === null || n < 3) return null;
  if (c.isSame(0)) return null;
  const ce = expr.engine;
  const r = ce.function('Divide', [ce.function('Negate', [c]), k]);
  if (r.unknowns.length > 0 || r.has(x) || r.isSame(0)) return null;
  // The roots are not checked against the equation, so `r` must have a
  // finite value that is not 0. With no unknowns, `r` can still be a symbol
  // with an assigned value, such as `a` after `a ≔ 0`: then the `n` roots
  // were `n` copies of 0. A constant that is 0, NaN or infinite is left to
  // the usual solution, which checks each root and removes the duplicates.
  const value = r.N();
  if (!isNumber(value) || value.isFinite !== true || value.is(0)) return null;
  // The rounding error of a constant `k` that is zero
  // (`√(5 + 2√6) - √2 - √3`) can give `r` a finite value.
  if (mayBeZero(k)) return null;
  return { n, r };
}

/**
 * The `n` roots of `xⁿ = c` for an integer `n ≥ 1`: `r·(cos θₖ + i·sin θₖ)`
 * with `r` an n-th root of `c` and `θₖ` one of `n` angles one n-th of a turn
 * apart. The angles are written with a half turn in the angular unit of the
 * engine (`halfTurnAngle()`: π in radians, 180 in degrees), so that the
 * cosine and the sine have their exact values in every unit. The real roots
 * come first.
 *
 * For a real number `c`, `r` is the positive real root `ⁿ√|c|`, and the
 * angles are `2kπ/n` for `c > 0`, `(2k + 1)π/n` for `c < 0`: `x³ = −8` gives
 * `−2, 1 ± i√3`. For a symbolic or a complex `c`, `r` is `Root(c, n)`, which
 * the engine evaluates to one n-th root of `c` (the real one for a real
 * `c`), and the angles are `2kπ/n`: `x³ = a` gives `∛a` and
 * `∛a·(−1/2 ± (√3/2)i)`, which are the three roots for each sign of a real
 * `a`.
 *
 * With `realOnly`, for an unknown declared real, a symbolic `c` that the
 * solver reads as real (`isRealForSolve()`) gives the real roots only:
 * `ⁿ√c` for an odd `n`, `±ⁿ√c` for an even `n`. The other branches are not
 * real for `c ≠ 0`, and are `0`, the same as `ⁿ√c`, for `c = 0`; their type
 * does not decide this (a free parameter), and a root removed by a check
 * that does not decide makes the list no answer (`filterRootsByType()`):
 * `x³ = a` with a real `x` has the answer `∛a`. (For an even `n` and a
 * negative `c`, `Root(c, n)` is not real, and the type filter decides it.)
 * With `realOnly` and a number `c`, only the real roots are built: `ⁿ√c`
 * for an odd `n`, `±ⁿ√|c|` for an even `n` and `c > 0`, none for an even `n`
 * and `c < 0`, and none for a `c` that is not real. The other roots are not
 * real, and building them takes a time that grows as `n`.
 *
 * Above the degree `MAX_POWER_DEGREE`, when the roots are not only the real
 * roots above, they are not built: the list is empty and `stats.partial`
 * is set (the list is not an answer).
 */
function nthRoots(
  ce: ComputeEngine,
  c: Expression,
  n: number,
  realOnly = false,
  stats?: RootStats
): Expression[] {
  if (n === 1) return [c];
  if (c.isSame(0)) return [ce.Zero];
  const nExpr = ce.number(n);
  if (realOnly && !isNumber(c) && isRealForSolve(c) === true) {
    const r = ce.function('Root', [c, nExpr]);
    return n % 2 === 0 ? [r, r.neg()] : [r];
  }
  if (realOnly && isNumber(c)) {
    if (c.im !== 0) return [];
    const negative = c.isNegative === true;
    if (negative && n % 2 === 0) return [];
    const r = ce.function('Root', [negative ? c.neg() : c, nExpr]);
    if (negative) return [r.neg()];
    return n % 2 === 0 ? [r, r.neg()] : [r];
  }
  if (n > MAX_POWER_DEGREE) {
    if (stats) stats.partial = true;
    return [];
  }
  const halfTurn = halfTurnAngle(ce);
  // The root at the angle `turns` half turns divided by `n`.
  const rootAt = (r: Expression, turns: number): Expression => {
    if (turns === 0) return r;
    if (turns === n) return r.neg();
    const theta = ce.function('Divide', [
      ce.function('Multiply', [ce.number(turns), halfTurn]),
      nExpr,
    ]);
    return ce.function('Multiply', [
      r,
      ce.function('Add', [
        ce.function('Cos', [theta]),
        ce.function('Multiply', [ce.I, ce.function('Sin', [theta])]),
      ]),
    ]);
  };
  const realRoots: Expression[] = [];
  const otherRoots: Expression[] = [];
  if (isNumber(c) && c.im === 0) {
    const negative = c.isNegative === true;
    const r = ce.function('Root', [negative ? c.neg() : c, nExpr]);
    for (let k = 0; k < n; k++) {
      const turns = 2 * k + (negative ? 1 : 0);
      (turns === 0 || turns === n ? realRoots : otherRoots).push(
        rootAt(r, turns)
      );
    }
    return [...realRoots, ...otherRoots];
  }
  const r = ce.function('Root', [c, nExpr]);
  const roots: Expression[] = [];
  for (let k = 0; k < n; k++) roots.push(rootAt(r, 2 * k));
  return roots;
}

/**
 * Long division of the polynomial `dividend` by the polynomial `divisor`,
 * both given by their coefficients in ascending order. Returns the quotient
 * and the remainder, whose degree is less than the degree of the divisor.
 * The coefficients are combined with the canonical `Subtract`, `Multiply`
 * and `Divide`, which fold exact numbers exactly: the quotient of an
 * integer polynomial by `x − r` with a rational root `r` has exact
 * rational coefficients.
 */
function divideCoefficients(
  ce: ComputeEngine,
  dividend: ReadonlyArray<Expression>,
  divisor: ReadonlyArray<Expression>
): [Expression[], Expression[]] {
  const d = divisor.length - 1;
  const lead = divisor[d];
  const r = [...dividend];
  const q: Expression[] = [];
  for (let k = r.length - 1; k >= d; k--) {
    const t = ce.function('Divide', [r[k], lead]);
    q[k - d] = t;
    for (let j = 0; j <= d; j++)
      r[k - d + j] = ce.function('Subtract', [
        r[k - d + j],
        ce.function('Multiply', [t, divisor[j]]),
      ]);
  }
  if (q.length === 0) q.push(ce.Zero);
  return [q, r.slice(0, d)];
}

/** Whether the coefficient `c` is 0: as it is, or after simplification
 * (a symbolic coefficient `a − a` that canonicalization did not fold). */
function isZeroCoefficient(c: Expression): boolean {
  return c.isSame(0) || c.simplify().isSame(0);
}

/**
 * All the roots of a polynomial of degree 3 to `MAX_NUMERIC_DEGREE` with
 * numeric coefficients (`coeffs`, ascending), found with the Durand–Kerner
 * iteration (`durandKernerRoots()`) up to the degree 12 and with the Aberth
 * iteration (`aberthRoots()`) above it. The roots are floats (`ce.number()`,
 * real when the imaginary part is only rounding error), except when two of
 * them are the root set of a quadratic factor with rational coefficients:
 * that factor is then divided out exactly and its roots come from the quadratic
 * formula. By Gauss's lemma, a monic quadratic factor over the rationals of
 * a polynomial with integer coefficients has coefficients whose
 * denominators divide the leading coefficient `aₙ`: the candidate factor
 * `x² − (z₁ + z₂)x + z₁z₂` is read as `x² + (P/aₙ)x + Q/aₙ` with `P`, `Q`
 * the nearest integers, and it is accepted only when the exact division
 * leaves no remainder. This is what makes the roots of `x² + x + 1` exact in
 * `x⁵ + x + 1 = (x² + x + 1)(x³ − x² + 1)`.
 *
 * `stats.partial` is set, and the list is empty, when a coefficient is not a
 * finite real number, when the degree is above `MAX_NUMERIC_DEGREE`, when
 * the degree times `terms` (the number of terms of the polynomial whose
 * roots are checked, by default the number of the coefficients that are not
 * 0) is above `MAX_NUMERIC_ROOT_WORK`, or when the iteration
 * does not converge: the roots cannot all be given.
 */
function numericPolynomialRoots(
  coeffs: ReadonlyArray<Expression>,
  x: string,
  stats?: RootStats,
  terms = coeffs.filter((c) => !c.isSame(0)).length
): Expression[] {
  const ce = coeffs[0].engine;
  const partial = (): Expression[] => {
    if (stats) stats.partial = true;
    return [];
  };
  const degree = coeffs.length - 1;
  if (degree > MAX_NUMERIC_DEGREE || degree * terms > MAX_NUMERIC_ROOT_WORK)
    return partial();
  const nums: number[] = [];
  for (const c of coeffs) {
    const v = c.N();
    if (!Number.isFinite(v.re) || v.im !== 0) return partial();
    nums.push(v.re);
  }
  // The Durand–Kerner iteration is kept for the degrees up to 12, which it
  // solved before the Aberth iteration was added: the order of the roots
  // it gives is kept. It does not converge at a high degree.
  const numeric =
    degree <= 12
      ? durandKernerRoots(nums, ce._deadline)
      : aberthRoots(nums, ce._deadline);
  if (numeric === null) return partial();

  const result: Expression[] = [];
  let remaining: Complex[] = numeric;
  let rest = coeffs;
  // The leading coefficient of `rest` scaled to an integer polynomial, or
  // `null` when a coefficient is not a rational with small numerator and
  // denominator.
  const integerLead = (cs: ReadonlyArray<Expression>): number | null => {
    let lcm = 1;
    for (const c of cs) {
      if (!isNumber(c) || c.isRational !== true) return null;
      const den = asSmallInteger(c.numeratorDenominator[1]);
      if (den === null || den === 0) return null;
      lcm = lcm2(lcm, den);
      if (!Number.isSafeInteger(lcm)) return null;
    }
    const lead = Math.round(cs[cs.length - 1].re * lcm);
    return Number.isSafeInteger(lead) && lead !== 0 ? lead : null;
  };
  const near = (value: number, integer: number): boolean =>
    Math.abs(value - integer) <= 1e-6 * (1 + Math.abs(integer));
  pairs: while (remaining.length >= 2 && rest.length > 3) {
    const lead = integerLead(rest);
    if (lead === null) break;
    for (let i = 0; i < remaining.length; i++) {
      for (let j = i + 1; j < remaining.length; j++) {
        const sum = remaining[i].add(remaining[j]);
        const product = remaining[i].mul(remaining[j]);
        if (!near(sum.im, 0) || !near(product.im, 0)) continue;
        const P = Math.round(-sum.re * lead);
        const Q = Math.round(product.re * lead);
        if (!near(-sum.re * lead, P) || !near(product.re * lead, Q)) continue;
        if (!Number.isSafeInteger(P) || !Number.isSafeInteger(Q)) continue;
        const factor = [ce.number([Q, lead]), ce.number([P, lead]), ce.One];
        const [quotient, remainder] = divideCoefficients(ce, rest, factor);
        if (!remainder.every((c) => isZeroCoefficient(c))) continue;
        result.push(
          ...solveQuadraticByCoefficients(fromCoefficients(factor, x), x)
        );
        rest = quotient;
        remaining = remaining.filter((_, k) => k !== i && k !== j);
        continue pairs;
      }
    }
    break;
  }
  // The quotient left after the exact factors were divided out can have a
  // closed form of its own (a quadratic, a pure power): `(x² + x + 1)(x² − 2)`
  // leaves `x² − 2`, whose roots `±√2` are exact.
  if (rest !== coeffs)
    return [
      ...result,
      ...rootsOfPolynomialFactor(rest, x, stats, false, terms),
    ];
  // A numeric root is a float, also when its value is an integer: boxed as a
  // number, an integral double is an exact integer, and the exact check of
  // `validateRoots()` then rejects it when it only approximates a root. The
  // largest root of `x³ − 10¹²x² + 10¹² = 0` is `10¹² − 10⁻¹²`, the double
  // `10¹²`, and the list lost that root. A decimal string with a point
  // (`"1000000000000.0"`) boxes as an inexact value.
  const inexact = (v: number): Expression =>
    Number.isInteger(v) ? ce.number(`${BigInt(v)}.0`) : ce.number(v);
  for (const z of remaining)
    result.push(
      Math.abs(z.im) <= 1e-8 * (1 + Math.abs(z.re))
        ? inexact(z.re)
        : ce.number(z)
    );
  return result;
}

/** Harmonization rules transform an expr into one or more equivalent
 * expressions that are easier to solve */
export const HARMONIZATION_RULES: Rule[] = [
  // |f(x)| + c -> f(x)+c, -f(x)+c.  A case-split: a branch root that isn't a
  // genuine solution (|f| = -c when -c < 0) is dropped by `validateRoots`. The
  // single `_f` capture handles any inner form uniformly — bare `x` (`|x| = 2`),
  // unit coefficients (`|x-1| = 2`), and `|ax+b|` alike.
  // The split is valid only when `f(x)` is real for each real `x`
  // (`isRealForRealUnknown()`): for `|x + i| = 1`, it gives `1 - i` and
  // `-1 - i`, and the real root `0` is lost. The same condition applies to
  // the three rules below.
  {
    match: ['Add', ['Abs', '_f'], '__c'],
    replace: ['Add', '_f', '__c'],
    condition: ({ _f }) => _f.has('_x') && isRealForRealUnknown(_f, '_x'),
  },
  {
    match: ['Add', ['Abs', '_f'], '__c'],
    replace: ['Add', ['Negate', '_f'], '__c'],
    condition: ({ _f }) => _f.has('_x') && isRealForRealUnknown(_f, '_x'),
  },
  // |f(x)| = |g(x)|  (i.e. |f| - |g| = 0)  ->  f² - g² = 0.  Exact for a real
  // `f` and `g`: |f| = |g| iff f² = g², so squaring introduces no extraneous
  // roots here.
  {
    match: ['Add', ['Abs', '_f'], ['Negate', ['Abs', '_g']]],
    replace: ['Subtract', ['Square', '_f'], ['Square', '_g']],
    condition: ({ _f, _g }) =>
      ((_f?.has('_x') && _g?.has('_x')) ?? false) &&
      isRealForRealUnknown(_f, '_x') &&
      isRealForRealUnknown(_g, '_x'),
  },
  // a·|f(x)| + b·|g(x)| = 0  ->  a²f² - b²g² = 0.  Squaring a|f| = -b|g| gives
  // a²f² = b²g² — a *necessary* condition (candidate-generating, not an
  // equivalence: same-sign coefficients have no root unless f = g = 0), so
  // `validateRoots` against the original equation filters the extraneous
  // candidates. `useVariations` lets a bare `|g|` match as `1·|g|` and a
  // `Negate(|g|)` as `-1·|g|`, so `|x+3| − 2|x−3|` and `2|x| − |x−1|` both fire.
  {
    match: [
      'Add',
      ['Multiply', '__a', ['Abs', '_f']],
      ['Multiply', '__b', ['Abs', '_g']],
    ],
    replace: [
      'Subtract',
      ['Multiply', ['Square', '__a'], ['Square', '_f']],
      ['Multiply', ['Square', '__b'], ['Square', '_g']],
    ],
    useVariations: true,
    condition: ({ __a, __b, _f, _g }) =>
      !__a.has('_x') &&
      !__b.has('_x') &&
      (_f?.has('_x') ?? false) &&
      (_g?.has('_x') ?? false) &&
      isRealForRealUnknown(__a, '_x') &&
      isRealForRealUnknown(__b, '_x') &&
      isRealForRealUnknown(_f, '_x') &&
      isRealForRealUnknown(_g, '_x'),
  },
  // a(b^n) -> a
  {
    match: ['Multiply', '__a', ['Power', '_b', '_n']],
    replace: (_x: Expression, sub: BoxedSubstitution) => sub._b,
    condition: ({ __a, _b, _n }) =>
      !__a.has('_x') && _b.has('_x') && !_n.isSame(0) && !_n.has('_x'),
  },
  // a√b(x)  -> a^2 b(x)
  {
    match: ['Multiply', '__a', ['Sqrt', '_b']],
    replace: ['Multiply', ['Square', '__a'], '_b'],
    condition: ({ _b }) => _b.has('_x'),
  },
  // a(x)/b -> a(x)
  {
    match: ['Divide', '_a', '_b'],
    replace: (_x: Expression, sub: BoxedSubstitution) => sub._a,
    // @todo: check _b after the substitution
    condition: ({ _a, _b }) => _a.has('_x') && !_b.isSame(0),
  },
  // ab(x) -> b(x)
  // The solution for a product are the solutions for each term,
  {
    match: ['Multiply', '__a', '_b'],
    replace: (_x: Expression, sub: BoxedSubstitution) => sub._b,
    condition: ({ __a, _b }) => !__a.has('_x') && _b.has('_x'),
  },
  // ln(a(x))+ln(b(x))+c -> ln(a(x)b(x)) + c
  {
    match: ['Add', ['Ln', '_a'], ['Ln', '_b'], '___c'],
    replace: ['Add', ['Ln', ['Multiply', '_a', '_b']], '___c'],
  },
  // e^a * e^b * c -> e^(a+b) * c
  {
    match: ['Multiply', ['Exp', '_a'], ['Exp', '_b'], '___c'],
    replace: ['Multiply', ['Exp', ['Add', '_a', '_b']], '___c'],
  },
  // e^f + e^-f (+ c) -> 2·cosh(f) (+ c). `e^{-f}` canonicalizes to
  // `Power(ExponentialE, Negate(f))`, so match that shape directly. The Cosh
  // solve template then produces both ±arcosh roots (e.g. `e^x + e^-x = 4`).
  {
    match: [
      'Add',
      ['Power', 'ExponentialE', '_f'],
      ['Power', 'ExponentialE', ['Negate', '_f']],
      '___c',
    ],
    replace: ['Add', ['Multiply', 2, ['Cosh', '_f']], '___c'],
    condition: ({ _f }) => _f.has('_x'),
  },
  // e^f - e^-f (+ c) -> 2·sinh(f) (+ c).
  {
    match: [
      'Add',
      ['Power', 'ExponentialE', '_f'],
      ['Negate', ['Power', 'ExponentialE', ['Negate', '_f']]],
      '___c',
    ],
    replace: ['Add', ['Multiply', 2, ['Sinh', '_f']], '___c'],
    condition: ({ _f }) => _f.has('_x'),
  },
  // ln(f(x)) -> f(x) - 1
  {
    match: ['Ln', '_a'],
    replace: ['Subtract', '_a', 1],
    // @todo: additional condition, f(x) > 0
    condition: ({ _a }) => _a.has('_x'),
  },
  // There is no rule `sin(f(x)) = 0 → f(x) = 0` (or `cos(f(x)) = 0 →
  // f(x) = π/2`): such a rule gives one branch of the inverse only, thus a
  // part of the roots (`sin(2x) = 0` has the roots `0` and `π/2` in one
  // period). A trig function of a linear argument is solved by
  // `solveLinearTrigArgument()`, which gives all the branches. A trig
  // function of an argument that is not linear (`sin(x²) = 0`) is not
  // periodic in `x`, and `Solve` gives no answer for it
  // (`partialRootListReason()` in `solve-domain.ts`).
  // sin(a) + cos(a) -> 1
  {
    match: ['Add', ['Sin', '_a'], ['Cos', '_a']],
    replace: 1,
    condition: ({ _a }) => _a.has('_x'),
  },
  // sin^2(a) - cos^2(a) -> sin(x) +/- √(2)/2 (the two branch values)
  {
    match: ['Subtract', ['Square', ['Sin', '_a']], ['Square', ['Cos', '_a']]],
    replace: [
      'List',
      ['Subtract', ['Sin', '_a'], ['Divide', ['Sqrt', 2], 2]],
      ['Add', ['Sin', '_a'], ['Divide', ['Sqrt', 2], 2]],
    ],
    condition: ({ _a }) => _a.has('_x'),
  },
];

/** Maximum number of chained harmonization rewrites applied to a single
 * expression (a harmonization rule may apply to the result of another one,
 * e.g. `ln(a)+ln(b) → ln(ab)` then `ln(f(x)) → f(x) - 1`). */
const MAX_HARMONIZATION_DEPTH = 4;

/** Transform expr into one or more equivalent expressions (with the same
 * root set) that are easier to solve.
 *
 * The unknown in `expr` is the literal `_x` symbol; the substitution
 * pre-binds the `_x` wildcard to it so that the harmonization rule patterns
 * (which use `_x` for the unknown) match it, and so that other wildcards may
 * capture subexpressions containing the unknown (their rule conditions, e.g.
 * `_a.has('_x')`, decide whether the capture is acceptable).
 *
 * Rules are chained (breadth-first, up to `MAX_HARMONIZATION_DEPTH`): every
 * intermediate form is returned, least-rewritten first.
 */
function harmonize(expr: Expression): Expression[] {
  const ce = expr.engine;
  const rules = ce.getRuleSet('harmonization')!;
  const sub = { _x: ce.symbol('_x') };

  const results: Expression[] = [];
  let frontier: Expression[] = [expr];
  for (
    let depth = 0;
    depth < MAX_HARMONIZATION_DEPTH && frontier.length > 0;
    depth++
  ) {
    const next: Expression[] = [];
    for (const e of frontier) {
      for (const h of matchAnyRules(e, rules, sub)) {
        if (h.isSame(expr) || results.some((r) => r.isSame(h))) continue;
        results.push(h);
        next.push(h);
      }
    }
    frontier = next;
  }
  return results;
}

/**
 * The size of the quantities that the value of `expr` is computed from, when
 * the unknown `x` is `root`. `validateRoots()` compares a float residual with
 * this size: a float residual is zero when it is small relative to it.
 *
 * The size of a sum is the largest size of its terms, the size of a product
 * is the product of the sizes of its factors, and the size of a quotient is
 * the size of the numerator divided by the absolute value of the
 * denominator. The size of a power with a positive constant exponent `n` is
 * the size of the base to the power `n`, and so is the size of a square
 * root (`n = 1/2`) or of an n-th root (`1/n`). The size of a sum, product or
 * power is about the rounding error of its value divided by the machine
 * epsilon.
 *
 * For a function `f(u)` of one argument, that error is `|f'(u)|` times the
 * error of `u`. So the size of `ln(u)` is the size of `u` divided by `|u|`:
 * for `ln(x - 10^{-30})` at `x = 1`, the value is about `-10^{-30}`, but it
 * is computed from `x = 1`, whose rounding error is much larger. The size of
 * `exp(u)` is `|exp(u)|` times the size of `u`. The size of `|u|` is the size
 * of `u`. For `sin`, `cos`, `arctan` and `tanh`, whose derivative is at most
 * 1, the size is the largest of the absolute value and the size of `u`. The
 * size of a number, or of a symbol, is its absolute value.
 *
 * Returns `undefined` when a value is not a finite number, and for another
 * function. The largest of the sizes of the arguments is not a safe size
 * for a function whose derivative is small: for `√x = -10^{-20}·x - 1`,
 * squaring gives the candidate `10^{40}`, where `√x` is `10^{20}`; the size
 * `10^{40}` of the argument accepted the residual `2·10^{20}`, but the
 * equation has no root. The caller then checks the residual as before.
 */
function residualScale(
  expr: Expression,
  x: string,
  root: Expression
): number | undefined {
  const size = (node: Expression): number | undefined => {
    const value = node.has(x)
      ? node.subs({ [x]: root }).canonical.N()
      : node.N();
    if (!isNumber(value)) return undefined;
    const result = Math.hypot(value.re, value.im);
    return Number.isFinite(result) ? result : undefined;
  };
  const scale = (node: Expression): number | undefined => {
    if (!isFunction(node) || !node.has(x)) return size(node);
    const ops: number[] = [];
    const opScales = (): boolean => {
      for (const op of node.ops) {
        const s = scale(op);
        if (s === undefined) return false;
        ops.push(s);
      }
      return true;
    };
    switch (node.operator) {
      case 'Add':
        return opScales() ? Math.max(...ops) : undefined;
      case 'Multiply':
        return opScales() ? ops.reduce((a, b) => a * b, 1) : undefined;
      case 'Negate':
        return scale(node.op1);
      case 'Divide': {
        const numerator = scale(node.op1);
        const denominator = size(node.op2);
        if (numerator === undefined || denominator === undefined)
          return undefined;
        return denominator === 0 ? undefined : numerator / denominator;
      }
      case 'Power': {
        const n = node.op2;
        if (!n.has(x) && isNumber(n) && n.im === 0 && n.re > 0) {
          const base = scale(node.op1);
          return base === undefined ? undefined : base ** n.re;
        }
        return size(node);
      }
      case 'Sqrt': {
        const base = scale(node.op1);
        return base === undefined ? undefined : Math.sqrt(base);
      }
      case 'Root': {
        const n = node.op2;
        if (n.has(x) || !isNumber(n) || n.im !== 0 || !(n.re > 0))
          return undefined;
        const base = scale(node.op1);
        return base === undefined ? undefined : base ** (1 / n.re);
      }
      case 'Ln':
      case 'Log': {
        if (node.nops > 1 && node.op2.has(x)) return undefined;
        const arg = scale(node.op1);
        const magnitude = size(node.op1);
        if (arg === undefined || magnitude === undefined || magnitude === 0)
          return undefined;
        return arg / magnitude;
      }
      case 'Exp': {
        const value = size(node);
        const arg = scale(node.op1);
        if (value === undefined || arg === undefined) return undefined;
        return value * Math.max(1, arg);
      }
      case 'Abs':
        return scale(node.op1);
      case 'Sin':
      case 'Cos':
      case 'Arctan':
      case 'Tanh': {
        const value = size(node);
        const arg = scale(node.op1);
        if (value === undefined || arg === undefined) return undefined;
        return Math.max(value, arg);
      }
    }
    return undefined;
  };
  const result = scale(expr);
  return result !== undefined && Number.isFinite(result) ? result : undefined;
}

/**
 * `expr` with the value of each constant whose value is hidden
 * (`isHiddenCoefficient()`), to check a root.
 *
 * `Solve` hides the values of the coefficients, so that a root is written with
 * their names: `c·x + c = 1` has the root `1/c - 1`. The value of a constant
 * does not change, so a root is checked with it, as for an equation written
 * with the number: `√(x + c) = x` with `c = 2` has the root `2`, and the
 * candidate `-1` is not a root. A variable is not replaced: its value can
 * change. Nor is a constant whose value is not a number or has a free symbol.
 * @internal exported for the domains and the conditions (solve-domain.ts)
 */
export function withConstantValues(expr: Expression): Expression {
  const values: Record<string, Expression> = {};
  for (const name of expr.unknowns) {
    const def = expr.engine.symbol(name).valueDefinition;
    if (!def?.isConstant || !isHiddenCoefficient(def)) continue;
    const value = def.storedValue;
    if (value?.type.matches('number') && value.unknowns.length === 0)
      values[name] = value;
  }
  return Object.keys(values).length === 0 ? expr : expr.subs(values).canonical;
}

/**
 * Whether the evaluation of `check`, an equation or a condition in which the
 * unknown is replaced by a candidate, decides if the candidate is a solution.
 *
 * It does not when an expression that it reads draws a random number: with a
 * constant `c` whose value is the expression `2 + Random()`, each read of
 * `c` in `(9 - c) + c = 9` is another number, so the result is `False` by
 * chance. The value of a coefficient that `Solve` hides is not read, nor is
 * the value of a symbol named in `unknowns`: it does not apply to the unknown.
 * @internal exported for the domains and the conditions (solve-domain.ts)
 */
export function isDecisiveCheck(
  check: Expression,
  unknowns: ReadonlyArray<string> = []
): boolean {
  const isUnknown = (e: Expression) =>
    isSymbol(e) && unknowns.includes(e.symbol);
  return isUnknown(check) || readsNoChangingValue(check, isUnknown);
}

/**
 * `expr` with the value of each exponent that is computed from constants of
 * the program, when the base of the power contains one of the `unknowns`:
 * with `const c = 2`, `x^c = 9` is `x^2 = 9`, and `x^(c + 1)` is `x^3`. The
 * index of a `Root` is read in the same way.
 *
 * The solver reads the degree of an equation from its number literals: it
 * gives the two roots of `x^2 = 9`, and only the principal root `9^(1/n)` of
 * a power with an exponent `n` that is not a literal. The value of a constant
 * does not change, thus the roots are those of the equation written with the
 * number. A constant that is not in such an exponent keeps its name in the
 * roots (`withConstantValues()`), and so does an exponent whose value is not a
 * finite rational or float literal (`const c = Pi`, `const c = √2`): it has no
 * degree to read. A variable is not read: its value can change.
 */
export function withConstantExponents(
  expr: Expression,
  unknowns: ReadonlyArray<string>
): Expression {
  if (!isFunction(expr) || expr._numericStore !== undefined) return expr;
  if (!unknowns.some((name) => expr.has(name))) return expr;
  const ops = expr.ops.map((op) => withConstantExponents(op, unknowns));
  if (
    (isLibraryOperator(expr, 'Power') || isLibraryOperator(expr, 'Root')) &&
    ops.length === 2 &&
    unknowns.some((name) => ops[0].has(name)) &&
    // A constant with the name of an unknown is the unknown.
    !unknowns.some((name) => ops[1].has(name))
  )
    ops[1] = constantExponentValue(ops[1]) ?? ops[1];
  if (ops.every((op, i) => op === expr.ops[i])) return expr;
  return rebuildCall(expr, ops);
}

/**
 * The value of the exponent `n` when each of its symbols is a constant of the
 * program and the value is a finite rational or float literal, `undefined`
 * otherwise, also for an exponent that is a literal already.
 */
function constantExponentValue(n: Expression): Expression | undefined {
  if (isNumber(n) || !n.isPure) return undefined;
  const values: Record<string, Expression> = {};
  // The definition is read from each symbol, not by name: the index of a sum
  // in the exponent can have the name of a constant.
  const readSymbols = (e: Expression): boolean => {
    if (isSymbol(e)) {
      const def = e.valueDefinition;
      // The engine keeps the name of `Pi` and of the other constants with
      // `holdUntil: 'N'` in an exact result.
      if (!def?.isConstant || def.holdUntil === 'N') return false;
      const value = def.storedValue;
      if (
        !value?.type.matches('number') ||
        !value.isPure ||
        value.unknowns.length > 0
      )
        return false;
      values[e.symbol] = value;
      return true;
    }
    return isNumber(e) || (isFunction(e) && e.ops.every(readSymbols));
  };
  if (!readSymbols(n)) return undefined;
  const value = n.subs(values).canonical.evaluate();
  if (!isNumber(value) || value.im !== 0 || !Number.isFinite(value.re))
    return undefined;
  return value.isExact && value.isRational !== true ? undefined : value;
}

/**
 * The roots that satisfy `expr` (or `expr = 0`), deduplicated. When `stats`
 * is given, `stats.undecided` is set to `true` when a root is dropped without
 * a decided check: its residual still has the unknown, it has a free
 * parameter or a call of an undeclared function and cannot be proved zero, or
 * it draws a random number (`isDecisiveCheck()`).
 *
 * With `formulaRoots`, the roots are those that the closed-form formulas of a
 * polynomial gave for `expr` itself (`solvePolynomialByCoefficients()`), not
 * for an equation transformed by squaring or a change of variable. An exact
 * such root is a root by construction and is not substituted back: the
 * substitution leaves an exact constant such as
 * `(-1/2 + √5/2)^2 + (-1/2 + √5/2) - 1`, and its proof of zero refines the
 * constant at increasing precision (two exact numbers are compared exactly),
 * which took about 60% of the time of `x^4 + x^2 - 1 = 0`. A root that holds
 * a float (from the numeric root finder) is still checked, at the engine
 * precision (user decisions 2026-10-23: a check in machine precision would be
 * faster, but could decide a borderline root differently).
 */
function validateRoots(
  expr: Expression,
  x: string,
  roots: ReadonlyArray<Expression>,
  trace?: RuleSteps,
  stats?: { undecided: boolean },
  formulaRoots = false
): Expression[] {
  const ce = expr.engine;
  const checked = withConstantValues(expr);
  const validRoots = roots.filter((root) => {
    // A validity-guarded root `If(guard, v)` is verified by its *value* `v`
    // (the guard already restricts the domain, decision 8): substituting the
    // restriction itself threads a guard-wrapped residual that never compares
    // equal to 0. The restriction (guard carried) is what stays in the
    // solution list.
    const guarded = restrictionParts(root)?.value;
    const isRestricted = guarded !== undefined;
    const probe = guarded ?? root;
    // An infinite value is never a root: `sin(1/x) = 0` gives the candidate
    // `+∞` (from `1/x = 0`), and `sin(1/∞)` evaluates to `0`.
    if (probe.isInfinity === true) return false;
    if (formulaRoots && !isRestricted && probe.isValid && isExactTree(probe))
      return probe.isNaN !== true;
    // Evaluate the expression at the root
    const checkedRoot = withConstantValues(probe);
    // The root divides by a constant whose value is 0: the equation is then
    // another one, which can hold for each `x` (`sin(c·x) = c`).
    if (checkedRoot !== probe) {
      const n = checkedRoot.N();
      if (n.isNaN === true || n.isInfinity === true) {
        if (stats) stats.undecided = true;
        return false;
      }
    }
    const residual = checked.subs({ [x]: checkedRoot }).canonical;
    if (!isDecisiveCheck(residual)) {
      if (stats) stats.undecided = true;
      return false;
    }
    const value = residual.evaluate();
    if (value === null) return false;
    if (!value.isValid) {
      noteUninitializedRead(value, { [x]: probe });
      // The name of a constant can also be the unknown of a nested `Solve`,
      // where its value is an error: the root is not decided.
      if (checked !== expr && stats) stats.undecided = true;
      return false;
    }
    if (value.isNaN) return false;
    if (value.has(x)) {
      if (stats) stats.undecided = true;
      return false;
    }

    // A float residual is compared with the size of the quantities of the
    // equation at the candidate (`residualScale()`), not with an absolute
    // tolerance. With an absolute tolerance, a residual of `10^{-30}` is zero
    // whatever the size of the terms: squaring
    // `1.0·10^{-30}·√x = 1.0·10^{-30}·(x - 2)` gives the candidates `1` and
    // `4`, and the residual `2·10^{-30}` of the extraneous candidate `1` was
    // read as zero.
    if (isNumber(value) && !value.isExact) {
      const scale = residualScale(checked, x, checkedRoot);
      if (scale !== undefined)
        return Math.hypot(value.re, value.im) <= ce.tolerance * scale;
    }

    // Important: we want the prover tier, within the engine tolerance
    // (`eqWithinTolerance()`): the residual at a computed root is a float
    // that is not 0, and `isIdenticallyEqual(0)` compares a float exactly. A
    // parametric root substituted back leaves free variables, so the residual
    // vanishing is an identity question that needs the free-variable
    // machinery. Cheap `isEqual()` degrades to `undefined` there.
    const isZero = eqWithinTolerance(value, 0, true);
    if (isZero === true) return true;

    // For a value with no unknowns left, do NOT fall back to symbolic
    // simplification, which may wrongly accept an extraneous root (e.g.
    // simplification rules like `ln(a) + ln(b) → ln(ab)` assume principal
    // domains and can collapse a non-zero constant to 0). The test gives no
    // answer when the value is not a number: `unknowns` does not hold the name
    // of a function, and `-g(2) + g(2)` is not 0 for an undeclared `g`, whose
    // value can be a list. A restricted root is then kept, as below.
    if (value.unknowns.length === 0 && !hasArbitraryConstant(value)) {
      if (isZero === false) return false;
      if (!isRestricted && stats) stats.undecided = true;
      return isRestricted;
    }

    // A root with a symbolic (parametric) coefficient — e.g. the quadratic
    // formula for `x^2 - a x + 1 = 0` — substituted back into the equation
    // produces an expression that is zero, but only recognizably so after
    // symbolic simplification. An unsimplified `evaluate()` leaves it as a
    // non-zero-looking expression, so without this the valid root would be
    // discarded (issue #300).
    const zero = eqWithinTolerance(value.simplify(), 0, true);

    // Three-valued discipline (undefined ≠ false): only a *decidably* extraneous
    // root is pruned. For a guarded (restricted) root the substitute-back check can be
    // undecidable — e.g. `√(x+3) = a` at `x = a²−3` gives `|a| − a`, whose
    // vanishing is unknown for free `a` — and the guard (`0 ≤ a`) already carves
    // out the domain, so keep it. A bare root keeps today's strict behavior
    // (undecidable ⇒ dropped), avoiding domain-collapsing false positives.
    if (!isRestricted && zero === undefined && stats) stats.undecided = true;
    return isRestricted ? zero !== false : zero === true;
  });

  // Record the extraneous candidates rejected by substitution into the
  // original equation (dropped duplicates below are not "rejected").
  if (trace && validRoots.length < roots.length) {
    const rejected = roots.filter((r) => !validRoots.some((v) => v.isSame(r)));
    traceStep(
      trace,
      'solve.validate-roots',
      rootsAsEquations(expr.engine, x, rejected)
    );
  }

  // Deduplicate roots (e.g., arccos(1) and -arccos(1) both equal 0)
  const uniqueRoots: Expression[] = [];
  for (const root of validRoots) {
    const isDuplicate = uniqueRoots.some(
      // Roots may be parametric (free variables left), so recognizing a
      // duplicate is an identity question: prover tier, not cheap `isEqual()`.
      // Two computed roots within the engine tolerance are one root.
      // Closed-form roots (`formulaRoots`) that are equal are the same
      // expression (a zero discriminant gives `-b/(2a)` twice), and two
      // different expressions are different roots, so `isSame()` decides:
      // the prover refines two exact constants at increasing precision.
      (existing) =>
        existing.isSame(root) ||
        (!formulaRoots && eqWithinTolerance(existing, root, true) === true)
    );
    if (!isDuplicate) uniqueRoots.push(root);
  }

  return uniqueRoots;
}

/** Whether one of `roots` has a denominator that `mayBeZero()`.
 * @internal exported for the linear systems (solve-linear-system.ts) */
export function mayDivideByZero(roots: ReadonlyArray<Expression>): boolean {
  // The roots of one equation often have the same denominator.
  const nonzero: Expression[] = [];
  const isZeroDenominator = (d: Expression): boolean => {
    if (!d.has('Add') || nonzero.some((e) => e.isSame(d))) return false;
    if (mayBeZero(d)) return true;
    nonzero.push(d);
    return false;
  };
  const visit = (e: Expression): boolean => {
    if (!isFunction(e) || !e.has('Add')) return false;
    if (isFunction(e, 'Divide') && isZeroDenominator(e.op2)) return true;
    if (
      isFunction(e, 'Power') &&
      e.op2.isNegative === true &&
      isZeroDenominator(e.op1)
    )
      return true;
    return e.ops.some(visit);
  };
  return roots.some(visit);
}

/**
 * Whether `c` can be zero for each value of its free variables: a factor of
 * `c` that holds a sum is zero at each sample point (`isZeroAtSamples()`).
 * The answer is `true` also for some sums that are not zero, such as a sum
 * with a float that is very small relative to its terms. The caller then
 * gives no answer, which is correct in both cases.
 */
function mayBeZero(c: Expression): boolean {
  if (!isFunction(c) || !c.has('Add')) return false;
  switch (c.operator) {
    case 'Multiply':
      return c.ops.some(mayBeZero);
    case 'Negate':
    case 'Divide':
    case 'Sqrt':
    case 'Root':
      return mayBeZero(c.op1);
    case 'Power':
      if (c.op2.isPositive === true) return mayBeZero(c.op1);
  }
  return isZeroAtSamples(c);
}

/**
 * The values, in ten-thousandths, that `isZeroAtSamples()` gives to the free
 * variables. The variable `k` has the value `k + i` at the point `i`, thus
 * two variables have different values. No value is a usual pole (an integer,
 * a simple fraction).
 */
const COEFFICIENT_SAMPLES = [
  13719, -27183, 4271, 36127, -8391, 52347, -41713, 22093,
];

/**
 * More values, for a coefficient that is zero only up to a threshold
 * (`max(a, 100) - 100`). They are used only when the coefficient has no other
 * operator than `THRESHOLD_OPERATORS`: a sum with a bound of `10^{12}`, or a
 * user function that loops, does not end in a reasonable time.
 */
const LARGE_COEFFICIENT_SAMPLES = [
  373219, -412973, 12346177, -12347891, 10000037001, 12345678901234567,
];

const THRESHOLD_OPERATORS = new Set([
  ...['Add', 'Multiply', 'Negate', 'Divide', 'Sqrt'],
  ...['Abs', 'Max', 'Min', 'Floor', 'Ceil', 'Round', 'If', 'Which'],
  ...['Less', 'LessEqual', 'Greater', 'GreaterEqual'],
]);

/** Whether each operator of `e` is in `THRESHOLD_OPERATORS`, or is a power
 * with a number as exponent. */
function hasOnlyThresholdOperators(e: Expression): boolean {
  if (!isFunction(e)) return true;
  return (
    (e.operator === 'Power'
      ? isNumber(e.op2)
      : THRESHOLD_OPERATORS.has(e.operator)) &&
    e.ops.every(hasOnlyThresholdOperators)
  );
}

/**
 * Whether the sum `c` is zero at each sample point where its terms are finite
 * numbers, with at least one such point.
 *
 * The sum of the values of the terms is first compared with the largest of
 * them, not with the tolerance of the engine: `10^{-30}·s² + 10^{-30}` is not
 * zero, and the value of `10^{20}·(cos(2a) - cos²(a) + sin²(a))` is a
 * rounding error. A sum that is small relative to its terms can still be
 * different from zero (`1/√(1 - v²/299792458²) - 1`): the sample values are
 * exact, so its sign is found from enclosures at a raised precision
 * (`exactConstantValue()`). Without an enclosure (`c` holds a float, or its
 * value is not real), it is read as zero.
 */
function isZeroAtSamples(c: Expression): boolean {
  const ce = c.engine;
  const terms = isFunction(c, 'Add') ? c.ops : [c];
  const unknowns = c.unknowns;
  const samples = hasOnlyThresholdOperators(c)
    ? [...COEFFICIENT_SAMPLES, ...LARGE_COEFFICIENT_SAMPLES]
    : COEFFICIENT_SAMPLES;
  // The values of each variable that are in its type: a coefficient can be
  // zero only for these (`Σ_{k=1}^{n} k - n(n+1)/2` for a positive `n`).
  const variables = unknowns.map((name) => {
    const type = unknownType(ce, name);
    const integer = type.matches('integer');
    const all = samples.map((s) =>
      integer ? ce.number(Math.ceil(s / 10000)) : ce.number([s, 10000])
    );
    const inType = all.filter((v) => type.isUnknown || v.type.matches(type));
    return {
      name,
      values: inType.length > 0 ? inType : all,
      // A parameter declared `complex`: `|a|² - a²` is zero for a real `a`
      // only
      complex: !type.matches('real') && !isGenericRealParameter(ce, name),
    };
  });
  let informative = false;
  const n = unknowns.length === 0 ? 1 : samples.length;
  for (let i = 0; i < n; i++) {
    const point: Record<string, Expression> = {};
    variables.forEach(({ name, values, complex }, k) => {
      const value = values[(i + k) % values.length];
      point[name] =
        complex && i % 2 === 0
          ? value.add(ce.I.mul(values[(i + k + 1) % values.length]))
          : value;
    });
    const at = (e: Expression): Expression =>
      unknowns.length === 0 ? e : e.subs(point).canonical;
    const values = terms.map((term) => at(term).N());
    if (!values.every((v) => isNumber(v) && v.isFinite === true)) continue;
    const sum = ce.function('Add', values).N();
    if (!isNumber(sum)) continue;
    // Infinite for a term above the range of the machine floats
    const size = Math.max(...values.map((v) => Math.hypot(v.re, v.im)));
    if (size < Infinity && Math.hypot(sum.re, sum.im) > 1e-10 * size)
      return false;
    const exact = exactConstantValue(at(c));
    if (exact !== undefined && !exact.isZero()) return false;
    if (exact !== undefined || size < Infinity) informative = true;
  }
  return informative;
}

/** Whether every number literal in `e` is exact: `e` holds no float. */
function isExactTree(e: Expression): boolean {
  return isNumber(e) ? e.isExact : !isFunction(e) || e.ops.every(isExactTree);
}

/** Filter solutions by the declared type of the variable.
 * For example, if the variable is declared as integer, discard non-integer roots.
 *
 * A root is removed when the test of its type is decided false, and also
 * when the test is not decided: the root of `x = c` for a real `x` is `c`,
 * and a `c` declared `complex` can be real or not. (A parameter whose type is
 * not declared is real, see `isRealForSolve()`: `x = a` gives `a`.) Such a
 * root is not kept, because it can be a
 * value that the variable cannot hold. But the list without it is not known
 * to hold all the roots, thus `stats.undecided` is set to `true` (see
 * `findUnivariateRoots()`): the empty or reduced list is then not an answer.
 *
 * A type with a range (`real<0..>`, `integer<1..10>`, declared or made by
 * an assumption) is tested as its base type here. The bounds of a declared
 * range are tested with the assumptions on the unknown
 * (`filterPeriodicRootsByAssumptions()`): a bound that removes the root `0`
 * of `cos(x) = 1` for `x: real<0<..>` gives no answer, because the family
 * `2πk` of that root has members inside the bounds.
 *
 * `inexact` is `true` when the equation holds a float. Then for an
 * `integer` or `rational` type, `stats.undecided` is set, see below.
 */
export function filterRootsByType(
  ce: ComputeEngine,
  x: string,
  roots: ReadonlyArray<Expression>,
  trace?: RuleSteps,
  stats?: { undecided: boolean },
  inexact = false
): ReadonlyArray<Expression> {
  const varTypeObj = unknownType(ce, x);
  // Only filter for specific numeric subtypes
  if (filteredUnknownType(ce, x) === undefined) return roots;

  // Keep a root whose test is true. Remove a root whose test is false or
  // not decided, and record a test that is not decided.
  const keep = (test: boolean | undefined): boolean => {
    if (test === undefined && stats) stats.undecided = true;
    return test === true;
  };
  const filtered = roots.filter((root) => {
    const val = root.evaluate();
    if (varTypeObj.matches('integer')) return keep(val.isInteger);
    if (varTypeObj.matches('rational')) return keep(val.isRational);
    // `isExtendedReal` is membership of the extended real line — a finite
    // real OR one of the signed infinities — but the type name `real` denotes
    // the FINITE reals, so that test alone kept `±oo` as a root of a variable
    // that cannot hold it. Reject a root that is provably infinite; a root
    // whose finiteness is undecided is treated as before.
    if (varTypeObj.matches('real')) {
      const guarded = restrictionParts(root)?.value;
      if (guarded !== undefined) {
        // A root `If(guard, v)` of a root template: the guard states when
        // `v` is a real root (`|c| ≤ 1` for `arcsin(c)`). When the type of
        // `v` does not decide, and each symbol of `v` is real (by its
        // declared type, or a parameter that the solver reads as real), the
        // guard decides: the root is kept.
        const v = guarded.evaluate();
        if (v.isInfinity === true) return false;
        const real = isRealForSolve(v);
        if (real !== undefined) return keep(real);
        return keep(
          v.unknowns.every(
            (name) =>
              isGenericRealParameter(ce, name) ||
              ce.symbol(name).isExtendedReal === true
          )
            ? true
            : undefined
        );
      }
      // The type of a complex root written as a product, such as
      // `(-1/2 + (√3/2)i)·∛2`, is `complex`, which does not decide whether
      // the value is real: the numeric value then decides it (`isRealRoot()`).
      return val.isInfinity === true ? false : keep(isRealRoot(val));
    }
    // A variable declared `complex` (or `imaginary`) had no arm at all, so
    // `±oo`, `~oo` and `NaN` all passed into it unchecked. Those names, too,
    // denote FINITE values. Every finite number is a complex one, so the only
    // thing this arm can decide is non-finiteness: reject a root that is
    // provably infinite or NaN, and keep every undecided root, as this filter
    // did before the arm existed.
    if (varTypeObj.matches('complex'))
      return val.isInfinity !== true && val.isNaN !== true;
    return true;
  });

  if (trace && filtered.length < roots.length) {
    const dropped = roots.filter((r) => !filtered.includes(r));
    traceStep(trace, 'solve.filter-domain', rootsAsEquations(ce, x, dropped));
  }

  // The evaluation of an equation with a float compares the two sides within
  // the tolerance of the engine: `2 = 2.0000000000001` is `True`. Thus a value
  // of an `integer` or `rational` type that is not a root can satisfy the
  // equation: `x = 2.0000000000001` for an integer `x` has the root
  // `2.0000000000001`, which is not an integer, but the equation is `True` at
  // `x = 2`. A list of the roots is then not known to hold all the
  // solutions, also when the filter keeps each root.
  // The integers near a root are not a test: the tolerance applies to the
  // values of the two sides, not to the value of the unknown. The root of
  // `10^{-12}·x = 5·10^{-13}` (with floats) is `0.5`, and the equation is
  // `True` at each integer from `-99` to `100`. Thus `x = 2.5` and
  // `x² = -4.0000000001` for an integer `x` give no answer.
  // For a `real` type, the roots are the values of the list, and the values
  // within the tolerance of a root are not listed: the list is complete.
  if (
    inexact &&
    roots.length > 0 &&
    (varTypeObj.matches('integer') || varTypeObj.matches('rational')) &&
    stats
  )
    stats.undecided = true;

  return filtered;
}

/**
 * The declared type of the unknown `x` when it is a range over the reals
 * (`real<0..>`, `integer<..<3>`), else `undefined`. A range of `complex`
 * (when the parser admits one) has no order. The type with the assumptions
 * (`unknownType()`) is not read: an assumption is applied as an assumption
 * (`filterRootsByAssumptions()`).
 */
export function declaredRange(
  ce: ComputeEngine,
  x: string
): NumericType | undefined {
  const declared = ce.symbol(x).type;
  const t = narrowType(declared.type);
  return typeof t === 'object' && declared.matches('real') ? t : undefined;
}

/**
 * The type of the unknown `x` (`unknownType()`) when the type filter of the
 * roots tests it (`narrowType()`), else `undefined`.
 *
 * A range that only an assumption makes is not tested: for an `x` with no
 * declared type, `assume(x > 0)` gives the type `real<0<..>`, and the roots
 * of such an unknown are the roots for `number` that the assumption keeps
 * (`filterRootsByAssumptions()`). With a declared type narrower than
 * `number` (`n: integer` and `assume(n > 0)`), the range is tested as its
 * base type.
 */
export function filteredUnknownType(
  ce: ComputeEngine,
  x: string
): string | NumericType | undefined {
  const t = narrowType(unknownType(ce, x).type);
  if (typeof t !== 'object') return t;
  return narrowType(ce.symbol(x).type.type) !== undefined ? t : undefined;
}

/**
 * The type `t`, with its transparent aliases unfolded
 * (`type alias Positive = real<0..>`), when it is a numeric type narrower
 * than `number` (`integer`, `real`, `complex`) or a range (`real<0..>`).
 * Else `undefined`: `number`, `unknown`, and a type that is not numeric. A
 * type name that is not numeric (`string`) is returned as it is.
 */
function narrowType(t: Type): string | NumericType | undefined {
  const resolved = resolveTypeAlias(t);
  if (typeof resolved === 'string')
    return resolved === 'number' || resolved === 'unknown'
      ? undefined
      : resolved;
  return resolved.kind === 'numeric' ? resolved : undefined;
}

/**
 * Solve a quadratic `a·x² + b·x + c = 0` by extracting its coefficients and
 * applying the quadratic formula.
 *
 * This is more robust than surface pattern matching: `getPolynomialCoefficients`
 * normalizes every sign and coefficient form (numeric, symbolic, negated), so a
 * negated middle term such as `Negate(Multiply(a, x))` — which the rule pattern
 * `Multiply(__b, _x)` does not match — is handled correctly.
 *
 * Returns the two roots (which may coincide), or `[]` if `expr` is not a degree-2
 * polynomial in `variable`. The caller is responsible for validating and
 * deduplicating the returned roots.
 */
function solveQuadraticByCoefficients(
  expr: Expression,
  variable: string
): Expression[] {
  const ce = expr.engine;
  const coeffs = getPolynomialCoefficients(expr, variable);
  // Coefficients are in ascending order: [c, b, a] for a·x² + b·x + c.
  if (!coeffs || coeffs.length !== 3) return [];
  const [c, b, a] = coeffs;
  if (a.isSame(0)) return [];

  // Pure quadratic (b = 0): x² = −c/a → x = ±√(−c/a), computed directly. The
  // general formula's discriminant is −4ac here, and √(−4ac) fails to factor out
  // its perfect-square 4 when c is itself a radical (e.g. √(2√5−2) arising from
  // the power-gcd substitution x² = u), numericizing the root — √(−c/a) stays
  // exact and matches the pure-power rule's output.
  if (b.isSame(0)) {
    const root = ce.function('Divide', [c.neg(), a]).sqrt();
    return [root, root.neg()];
  }

  // discriminant = b² − 4ac, built with canonical `Multiply`/`Subtract`
  // (`ce.function`), which fold exact operands EXACTLY; the `.mul()`/`.sub()`
  // methods fold two number literals to a float, numericizing irrational roots.
  const discriminant = ce.function('Subtract', [
    ce.function('Multiply', [b, b]),
    ce.function('Multiply', [ce.number(4), a, c]),
  ]);
  const sqrtDiscriminant = discriminant.sqrt();
  const twoA = ce.function('Multiply', [a, ce.number(2)]);
  const negB = b.neg();

  // x = (-b ± √(b² - 4ac)) / (2a). Build the numerator with a canonical `Add`
  // (`ce.function`), which folds exact operands EXACTLY (e.g. `-1 + √5`); the
  // `.add()`/`.sub()` methods instead fold two number literals to a float, which
  // would numericize every irrational root (a latent bug uncovered when the
  // polynomial fast path routed all quadratics through here — P1-2).
  return [
    ce.function('Add', [negB, sqrtDiscriminant]).div(twoA),
    ce.function('Subtract', [negB, sqrtDiscriminant]).div(twoA),
  ];
}

/**
 * Use the rational root theorem to find rational roots of a polynomial.
 *
 * Given polynomial a_n*x^n + ... + a_1*x + a_0, the possible rational roots
 * are +/- (divisors of a_0) / (divisors of a_n).
 *
 * Each candidate is an exact rational, and it is validated by an exact
 * substitution into the original expression: the polynomial is evaluated at
 * the candidate with exact arithmetic, and the candidate is a root only when
 * the value is exactly 0. A test of the value at the working precision
 * (`.N()`, 21 digits) took a candidate for a root when the terms were large:
 * `x³ − 10¹²x² + 10¹² = 0` gave the root `10¹²`, whose value is `10¹²`, and
 * the true root next to it was then removed as its duplicate.
 */
function findRationalRoots(
  expr: Expression,
  variable: string,
  ce: ComputeEngine
): Expression[] {
  const coeffs = getPolynomialCoefficients(expr, variable);
  if (!coeffs) return [];

  const degree = coeffs.length - 1;
  if (degree < 1) return [];

  // coeffs are in ascending order: [a_0, a_1, ..., a_n]
  const constantInt = asSmallInteger(coeffs[0]);
  const leadingInt = asSmallInteger(coeffs[degree]);
  if (leadingInt === null || constantInt === null) return [];
  if (leadingInt === 0 || constantInt === 0) return [];

  const divisors = (n: number): number[] => {
    n = Math.abs(n);
    const result: number[] = [];
    for (let i = 1; i * i <= n; i++) {
      if (n % i === 0) {
        result.push(i);
        if (i !== n / i) result.push(n / i);
      }
    }
    return result;
  };

  const pDivisors = divisors(constantInt);
  const qDivisors = divisors(leadingInt);
  // Each candidate is a reduced fraction `[numerator, denominator]`.
  const candidates: [number, number][] = [];
  const seen = new Set<string>();
  for (const p of pDivisors) {
    for (const q of qDivisors) {
      for (const sign of [1, -1]) {
        const g = gcd2(p, q);
        const num = (sign * p) / g;
        const den = q / g;
        const key = `${num}/${den}`;
        if (!seen.has(key)) {
          seen.add(key);
          candidates.push([num, den]);
        }
      }
    }
  }

  // Safety limit: don't test too many candidates
  if (candidates.length > 100) return [];

  const roots: Expression[] = [];
  for (const [num, den] of candidates) {
    const root = den === 1 ? ce.number(num) : ce.number([num, den]);
    const value = expr.subs({ [variable]: root }).evaluate();
    if (value.isSame(0)) roots.push(root);
  }
  return roots;
}
