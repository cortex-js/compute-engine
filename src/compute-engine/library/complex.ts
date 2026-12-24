import { registerNumericServices } from './machine-alternatives.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import type { MathJsonExpression } from '../../math-json/types.js';
// complex-cartesian (constructor) = re + i * im
// complex-polar = abs * exp(i * arg)

import type {
  Expression,
  OperandDescriptor,
  OperatorTypeHandlerOnTypes,
  Sign,
  SymbolDefinitions,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { isOnExtendedRealLine } from '../boxed-expression/operand-facts.js';
import { shouldNumericize } from '../boxed-expression/apply.js';
import { exactOrder } from '../boxed-expression/compare.js';
import { complexParts } from './complex-parts.js';
import {
  infinitePoint,
  type InfinitePoint,
} from '../boxed-expression/infinite-point.js';
import { groundEnumerationOperand } from '../collection-utils.js';
import {
  type SubjectPart,
  factsAreAbout,
  hasAssumptions,
  signFromBounds,
} from '../boxed-expression/constraint-subject.js';
import { getInequalityBoundsFromAssumptions } from '../boxed-expression/inequality-bounds.js';
import type { Type } from '../../common/type/types.js';
import {
  INDEXED_COLLECTION_SHAPE_TYPE,
  SIGNED_INFINITY_TYPE,
} from '../../common/type/primitive.js';
import { isSubtype } from '../../common/type/subtype.js';
import {
  broadcastCellType,
  resolveTypeAlias,
} from '../../common/type/utils.js';
import { reduceType } from '../../common/type/reduce.js';
import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';
import { neg } from '../numerics/rationals.js';
import { halfTurnAngle } from '../boxed-expression/trigonometry.js';
import { shadowsLibraryName } from '../library-shadowing.js';
import {
  functionLiteralParameterName,
  isRestParameter,
} from '../boxed-expression/function-literal.js';
import { checkNumericArgs } from '../boxed-expression/validate.js';

/**
 * The most roots `ComplexRoots(z, n)` materializes: one element per root, so
 * the work scales with the VALUE of `n`; a larger order stays symbolic.
 * A dedicated per-file constant, as for the other value-scaled caps.
 */
const MAX_COMPLEX_ROOTS = 10_000;

/**
 * The angle of root `k` of `ComplexRoots(z, n)` for an exact real `z`:
 * `(2k + 1)/n` half turns when `z < 0` (the argument of `z` is a half turn),
 * `2k/n` half turns otherwise. `halfTurn` is the half turn in the engine's
 * angular unit (`halfTurnAngle`), because `Cos`/`Sin` read their argument in
 * that unit.
 */
function exactRootAngle(
  ce: ComputeEngine,
  negative: boolean,
  n: number,
  k: number,
  halfTurn: Expression
): Expression {
  return ce
    .function('Multiply', [
      ce.number([(negative ? 1 : 0) + 2 * k, n]),
      halfTurn,
    ])
    .evaluate();
}

/**
 * True when an exact root of `ComplexRoots(z, n)`, for an exact real `z`,
 * holds the symbol `Pi`. This occurs when the cosine or the sine of the
 * angle of a root has no closed form (`cos(2π/7)`). The angles hold `Pi`
 * only in radians: in the other units the half turn is a number (`180` in
 * degrees). When `z` is 0, every root is 0 and holds no `Pi`.
 *
 * The `ComplexRoots` evaluate handler declines such roots when a user binding
 * gives `Pi` another value, and its `canEnumerate` handler uses this test to
 * give the same answer. The loop stops at the first root that holds `Pi`:
 * for most orders `n`, this is the root at `k = 1`.
 */
function exactRootsHoldPi(
  ce: ComputeEngine,
  z: Expression,
  n: number
): boolean {
  const halfTurn = halfTurnAngle(ce);
  if (!halfTurn.has('Pi') || z.isSame(0)) return false;
  for (let k = 0; k < n; k++) {
    const theta = exactRootAngle(ce, z.re < 0, n, k, halfTurn);
    if (ce.function('Cos', [theta]).evaluate().has('Pi')) return true;
    if (ce.function('Sin', [theta]).evaluate().has('Pi')) return true;
  }
  return false;
}

/**
 * Assumption-based sign fallback for the part extractors
 * (`Real`, `Imaginary`, `Argument` — and `Abs` in the arithmetic library):
 * when the operand is a symbol with no value, look up assumed bounds for the
 * corresponding subject (e.g. `im:tau` after `assume(Im(tau) > 0)`) and
 * derive the sign from them (docs/fungrim/FUNGRIM-PLAN-3-ASSUMPTIONS.md §5.1b).
 *
 * Reads the fact index directly (never `ask()`), so it works inside
 * `verify()`. Returns `undefined` when the facts don't entail a sign.
 */
export function signFromAssumedPart(
  ce: ComputeEngine,
  op: Expression,
  part: SubjectPart
): Sign | undefined {
  if (!isSymbol(op) || op.value !== undefined) return undefined;
  // Fast gate: engines with no assumptions do no index work.
  if (!hasAssumptions(ce) || !factsAreAbout(op)) return undefined;
  return signFromBounds(
    getInequalityBoundsFromAssumptions(ce, { symbol: op.symbol, part })
  );
}

/**
 * The `type` handlers of the part extractors `Real`, `Imaginary` and
 * `Argument`, extracted so that their aliases `Re`, `Im` and `Arg` can share
 * them.
 *
 * An alias canonicalizes to its target, so on the canonical route the type of
 * `Re(z)` is whatever `Real(z)` claims. On the STRUCTURAL route the alias is
 * bound but NOT rewritten, and it answers for itself: with only the declared
 * `(number) -> real` signature to go on, `Re(NaN)` claimed `real`, which does
 * not admit NaN, while `Real(NaN)` correctly claimed `number`. Sharing the
 * handler keeps the two spellings of one function from making different
 * claims about the same value.
 */

// The values of the part extractors at the infinite points, shared by the
// type handlers and the evaluate handlers below. The carrier of every
// extractor is `complex | infinity`: each has a value at every finite
// complex number and at every infinity, and `NaN` propagates (explicit
// `nanBehavior`: the carrier is not below `complex`, so the policy derived
// from the signature alone would be `reject`).
//
// - A signed infinity is real: `Re(±∞) = ±∞`, `Im(±∞) = 0`, `Arg(+∞) = 0`,
//   `Arg(−∞) = π`.
// - `~oo` is the point at infinity of the Riemann sphere: it has a modulus
//   but no direction, so it has no real part, no imaginary part and no
//   phase angle. All three answer NaN, the numeric codomain marker for a
//   decided "no value" (`docs/ERROR-MODEL.md` §2 rule 4).
// - A complex literal whose REAL component is infinite and whose imaginary
//   component is finite (`∞ + i`) is boxed as the real infinity of the sign
//   of its real part, so `Re(∞ + i) = +∞`, `Im(∞ + i) = 0`,
//   `Arg(∞ + i) = 0` and `Arg(−∞ + i) = π`. A literal with an infinite
//   imaginary component boxes as `~oo`. (Until 2026-10-18 `∞ + i` was an
//   "anonymous" infinity whose parts were its components, `Im(∞ + i) = 1`;
//   the arms for it below are kept as a defensive answer.)
//
// Ruled as such 2026-09-02 (Arno); the batch record is in
// `docs/plans/2026-08-30-error-model-implementation.md`, batch 9.

// The scalar claim for a COLLECTION operand, which the framework lifts to
// the collection's shape (the broadcast route). The elements keep the
// generic finite-point convention (`Real([2, 3])` is `vector<real^2>`,
// list-broadcast-typing) — unless the element type admits `nan`, where a
// NaN cell propagates through the lift (`Imaginary([1, NaN])` is
// `[0, NaN]`) and no finite claim is honest: the top numeric type then. A
// type handler's answer is authoritative, so this is the one place the
// per-cell NaN is accounted for.
function collectionPartClaim(t: Type): 'real' | 'number' {
  const el = broadcastCellType(t);
  return isSubtype('nan', el) ? 'number' : 'real';
}

/**
 * Is the operand provably NaN, as far as an operand descriptor can tell?
 *
 * A descriptor reports NaN and complex infinity identically — both are not
 * finite and both have the sign `unsigned` — so the FACTS alone cannot
 * separate them. The TYPE can, whenever it carries the value: the `~oo`
 * singleton and the `infinity` tier are subtypes of `infinity` and the NaN
 * singleton is not, so the infinity test runs first and only what it
 * refuses is treated as NaN. What stays conflated is a wide-declared
 * SYMBOL holding `~oo` (`w: number := ~oo`), whose type carries nothing:
 * it is read as possibly-NaN here and the handler declines, which leaves
 * the declared `number` result standing — the same claim the operand's
 * type would have produced anyway.
 */
function provablyNaN(d: OperandDescriptor): boolean {
  return (
    d.facts.finite === false &&
    d.facts.sgn === 'unsigned' &&
    !isSubtype(d.type, 'infinity')
  );
}

/**
 * Which infinite point a number LITERAL operand is, read from its
 * value-carrying type: the descriptor twin of `infinitePoint`
 * (`boxed-expression/infinite-point.ts`).
 *
 * The literal gate is the twin of that function's `isNumber` gate: a
 * symbol or a compound expression answers `undefined` even when its type
 * proves it infinite, and the type-channel arms of the handlers below
 * decide for it instead. A literal at one of the three infinities carries
 * the matching singleton type, and no other infinite number literal exists
 * (see `infinitePoint`).
 */
function infinitePointOfDescriptor(
  d: OperandDescriptor
): InfinitePoint | undefined {
  if (d.structureOf?.()?.kind !== 'number') return undefined;
  const t = d.type;
  if (isSubtype(t, '~oo')) return '~oo';
  if (isSubtype(t, SIGNED_INFINITY_TYPE)) {
    return isSubtype(t, { kind: 'value', value: Infinity }) ? '+oo' : '-oo';
  }
  return undefined;
}

/**
 * The type of `Re`, `Im` or `Arg` of a scalar operand whose type is a union
 * of numeric members, read member by member; `undefined` when a member is
 * not numeric. Each numeric member gives:
 * - a finite complex number (`complex` and below): a finite real;
 * - a signed infinity `±∞`: `Re` is `±∞`, `Im` is 0, `Arg` is 0 or π;
 * - any other infinity (`~oo`, `∞ + i`): the real part is `±∞` or NaN, the
 *   imaginary part and the argument are finite or NaN (`~oo` has neither);
 * - `nan`: NaN;
 * - the wide `number`: every case above.
 *
 * So `Re(z)` for `z: complex | nan` is `real | nan`, where it used to be the
 * wide `number` (user decision 2026-09-26: CE gives a narrow type for what
 * it returns, and a host reads `number` as possibly complex).
 */
function partTypeByMember(
  t: Type,
  part: 're' | 'im' | 'arg'
): Type | undefined {
  const r = resolveTypeAlias(t);
  const members = typeof r === 'object' && r.kind === 'union' ? r.types : [r];
  const out: Type[] = [];
  for (const m of members) {
    if (isSubtype(m, 'complex')) out.push('real');
    else if (isSubtype(m, SIGNED_INFINITY_TYPE))
      out.push(part === 're' ? m : 'real');
    else if (isSubtype(m, 'nan')) out.push('nan');
    else if (isSubtype(m, 'infinity') || m === 'number') {
      out.push(part === 're' ? SIGNED_INFINITY_TYPE : 'real', 'nan');
      if (m === 'number') out.push('real');
    } else return undefined;
  }
  return reduceType({ kind: 'union', types: out });
}

// Re follows the operand's finiteness: a finite number has a finite real
// part, a signed or anonymous infinity has an infinite one, and `~oo` has
// none. A proven-NaN literal declines, so the framework's proven-NaN arm
// answers for it.
const realPartType: OperatorTypeHandlerOnTypes = ([z], context) => {
  if (!z) return BoxedType.forResult('number', context.engine._typeResolver);
  if (provablyNaN(z)) return undefined;
  const point = infinitePointOfDescriptor(z);
  if (point === '~oo')
    return BoxedType.forResult('nan', context.engine._typeResolver);
  if (point !== undefined)
    return BoxedType.forResult('+oo | -oo', context.engine._typeResolver);
  const t = z.type;
  if (isSubtype(t, 'complex'))
    return BoxedType.forResult('real', context.engine._typeResolver);
  if (isSubtype(t, SIGNED_INFINITY_TYPE))
    return BoxedType.forResult('+oo | -oo', context.engine._typeResolver);
  // Collection operand: scalar claim for the broadcast lift — elements
  // keep the generic finite-point convention (list-broadcast-typing).
  if (isSubtype(t, INDEXED_COLLECTION_SHAPE_TYPE))
    return BoxedType.forResult(
      collectionPartClaim(t),
      context.engine._typeResolver
    );
  // A real-typed operand is its own real part. The bare name `real` is
  // finite and excludes `~oo` and NaN, so this claim is exact; a
  // `number`-typed operand may be either of those and keeps the top type.
  if (isSubtype(t, 'real'))
    return BoxedType.forResult('real', context.engine._typeResolver);
  return BoxedType.forResult(
    partTypeByMember(t, 're') ?? 'number',
    context.engine._typeResolver
  );
};

// Im of a finite number is a finite real, a real ±∞ and an anonymous
// infinity have a finite imaginary part, and `~oo` has none.
const imaginaryPartType: OperatorTypeHandlerOnTypes = ([z], context) => {
  if (!z) return BoxedType.forResult('number', context.engine._typeResolver);
  if (provablyNaN(z)) return undefined;
  const point = infinitePointOfDescriptor(z);
  if (point === '~oo')
    return BoxedType.forResult('nan', context.engine._typeResolver);
  if (point !== undefined)
    return BoxedType.forResult('real', context.engine._typeResolver);
  const t = z.type;
  if (isSubtype(t, 'complex') || isSubtype(t, SIGNED_INFINITY_TYPE))
    return BoxedType.forResult('real', context.engine._typeResolver);
  if (isSubtype(t, INDEXED_COLLECTION_SHAPE_TYPE))
    return BoxedType.forResult(
      collectionPartClaim(t),
      context.engine._typeResolver
    );
  // A real-typed operand has Im = 0. The bare name `real` is finite and
  // excludes `~oo` and NaN; a `number`-typed operand may be either, and
  // their imaginary part is not a finite real.
  if (isSubtype(t, 'real'))
    return BoxedType.forResult('real', context.engine._typeResolver);
  return BoxedType.forResult(
    partTypeByMember(t, 'im') ?? 'number',
    context.engine._typeResolver
  );
};

// Arg of a finite number, of a real ±∞ (0 or π) or of an anonymous
// infinity (0 or π as well) is a finite real; `~oo` has no phase angle.
const argumentType: OperatorTypeHandlerOnTypes = ([z], context) => {
  if (!z) return BoxedType.forResult('number', context.engine._typeResolver);
  if (provablyNaN(z)) return undefined;
  const point = infinitePointOfDescriptor(z);
  if (point === '~oo')
    return BoxedType.forResult('nan', context.engine._typeResolver);
  if (point !== undefined)
    return BoxedType.forResult('real', context.engine._typeResolver);
  const t = z.type;
  if (isSubtype(t, 'complex') || isSubtype(t, SIGNED_INFINITY_TYPE))
    return BoxedType.forResult('real', context.engine._typeResolver);
  if (isSubtype(t, INDEXED_COLLECTION_SHAPE_TYPE))
    return BoxedType.forResult(
      collectionPartClaim(t),
      context.engine._typeResolver
    );
  // A real-typed operand has Arg ∈ {0, π}. The bare name `real` is finite
  // and excludes `~oo` and NaN; a `number`-typed operand may be either,
  // where Arg is NaN.
  if (isSubtype(t, 'real'))
    return BoxedType.forResult('real', context.engine._typeResolver);
  return BoxedType.forResult(
    partTypeByMember(t, 'arg') ?? 'number',
    context.engine._typeResolver
  );
};

// `AbsArg` builds the pair `(Abs(z), Argument(z))`, so its cells follow the
// two components: the modulus is a finite real or `+∞`, the angle a finite
// real — except at `~oo`, whose angle is NaN. Only that literal needs a
// claim sharper than the declared result.
const absArgType: OperatorTypeHandlerOnTypes = ([z], context) => {
  if (!z || provablyNaN(z)) return undefined;
  if (infinitePointOfDescriptor(z) === '~oo')
    return BoxedType.forResult('tuple<+oo, nan>', context.engine._typeResolver);
  return undefined;
};

/**
 * The conjugate of a constant expression that is not a number literal, or
 * `undefined` when it cannot be found exactly.
 *
 * The conjugate goes into the structure of the expression, because it is
 * linear and multiplicative: `conj(u + v) = conj(u) + conj(v)`, the same for
 * `Subtract` and `Negate`, `conj(u·v) = conj(u)·conj(v)`,
 * `conj(u/v) = conj(u)/conj(v)`, and `conj(bⁿ) = conj(b)ⁿ` for an integer
 * `n`. So `conj((1 + √2·i)^20)` is `(1 − √2·i)^20`, for any `n`, and
 * `conj(1/(π + √2·i))` is `1/(π − √2·i)`. At a leaf, a number literal takes
 * the literal branch of `Conjugate`, and a real constant (`π`, `sin(1)`) is
 * its own conjugate. Any other leaf is split into its parts
 * (`complexParts`), and its conjugate is `re − im·i`. When a leaf cannot be
 * split, the whole result is `undefined`.
 *
 * An operand with a free variable (`Conjugate(z + 1)`) is not rewritten, so
 * that the application stays unevaluated.
 */
function conjugateOfConstant(
  ce: ComputeEngine,
  z: Expression
): Expression | undefined {
  if (z.unknowns.length > 0) return undefined;
  const conj = (x: Expression): Expression | undefined => {
    if (isNumber(x)) {
      const result = ce.function('Conjugate', [x]).evaluate();
      return result.operator === 'Conjugate' ? undefined : result;
    }
    if (x.type.matches('real')) return x;
    if (isFunction(x)) {
      const op = x.operator;
      if (
        op === 'Add' ||
        op === 'Subtract' ||
        op === 'Negate' ||
        op === 'Multiply' ||
        op === 'Divide'
      ) {
        const ops: Expression[] = [];
        for (const operand of x.ops) {
          const c = conj(operand);
          if (c === undefined) return undefined;
          ops.push(c);
        }
        return ce.function(op, ops);
      }
      if (op === 'Power' && isNumber(x.op2) && x.op2.isInteger === true) {
        const base = conj(x.op1);
        return base === undefined
          ? undefined
          : ce.function('Power', [base, x.op2]);
      }
    }
    // A leaf that is not a number literal and not real: `re − im·i`, from
    // its parts. With a negative `im`, the conjugate is `re + |im|·i`, so
    // that it is not written with a double negation.
    const parts = complexParts(x);
    if (parts === undefined) return undefined;
    const re = parts[0].evaluate();
    const im = parts[1].evaluate();
    if (im.isSame(0)) return re;
    const imTerm =
      im.isNegative === true
        ? ce.function('Multiply', [im.neg(), ce.I])
        : ce.function('Negate', [ce.function('Multiply', [im, ce.I])]);
    return ce.function('Add', [re, imTerm]);
  };
  return conj(z)?.evaluate();
}

/**
 * The pointwise conjugate of a function-typed operand of `Conjugate`, as a
 * function literal: `Conjugate(chi)` is `(...args) ↦ Conjugate(chi(...args))`.
 *
 * `Conjugate`'s signature is generic over `number`, and the boxing seam
 * re-validates a same-head result against it, so a function operand cannot
 * stay as an inert `Conjugate(chi)` node: the canonical handler returns this
 * literal instead. It is exactly what the conjugate of a function IS, and it
 * applies (`Apply(Conjugate(chi), n)` is `Conjugate(chi(n))`) without a
 * dedicated composition operator.
 *
 * The parameter list mirrors the operand's: a `Function` literal keeps its
 * own parameters (which cannot capture a free variable of the body, since
 * the body already binds those names); a symbol or other function-typed
 * expression gets one parameter per REQUIRED argument of its signature,
 * named so as not to capture a free variable of the operand, plus a REST
 * parameter when the signature has optional or variadic arguments — the bare
 * `function` type is `(any*) -> any`, so a function declared without a
 * signature gets the rest parameter alone. The rest parameter is spread back
 * into the application, which passes the trailing arguments on unchanged.
 *
 * The literal is built from RAW MathJSON, so that its body canonicalizes
 * inside the literal's own scope, after the parameters are bound. Building
 * the `Apply` canonical first validated `f(x)` against whatever the
 * ENCLOSING scope held under the parameter's name — an outer `x: string`
 * embedded an `incompatible-type` error in the wrapper, and an undeclared
 * outer `x` was inferred `complex` by a call that never concerned it. The
 * application is `Apply`, whose canonical form is the ordinary call for a
 * symbol head (`chi(x)`).
 */
function pointwiseConjugate(ce: ComputeEngine, f: Expression): Expression {
  // The literal's parameters and the matching arguments of the application,
  // both as raw MathJSON.
  let params: MathJsonExpression[] | undefined;
  let args: MathJsonExpression[] | undefined;
  if (isFunction(f, 'Function')) {
    const own = f.ops.slice(1);
    if (own.every((p) => functionLiteralParameterName(p) !== '')) {
      params = own.map((p) => p.json);
      args = own.map((p) => {
        const name = functionLiteralParameterName(p);
        return isRestParameter(p) ? ['Spread', { sym: name }] : { sym: name };
      });
    }
  }
  if (params === undefined || args === undefined) {
    const t = f.type.type;
    let required = 0;
    let rest = true;
    if (typeof t !== 'string' && t.kind === 'signature') {
      required = t.args?.length ?? 0;
      rest = (t.optArgs?.length ?? 0) > 0 || t.variadicArg !== undefined;
    }
    // `x` for a single required argument, `x_1, x_2, …` otherwise, and
    // `args` for the rest parameter; a name the operand mentions free is
    // skipped so the literal cannot capture it.
    const taken = new Set<string>(f.unknowns);
    const fresh = (base: string): string => {
      let name = base;
      for (let k = 1; taken.has(name); k++) name = `${base}_${k}`;
      taken.add(name);
      return name;
    };
    params = [];
    args = [];
    for (let i = 1; i <= required; i++) {
      const name = fresh(required === 1 ? 'x' : `x_${i}`);
      params.push(name);
      args.push(name);
    }
    if (rest) {
      const name = fresh('args');
      params.push(['Spread', name]);
      args.push(['Spread', name]);
    }
  }
  return ce.box([
    'Function',
    ['Conjugate', ['Apply', f.json, ...args]],
    ...params,
  ]);
}

export const COMPLEX_LIBRARY: SymbolDefinitions[] = [
  {
    Real: {
      description: 'Real part of a complex number.',
      // @todo: could be extended to return an expression, i.e. ["Real", ["Add", "x", ["Complex", 0, 5]]] -> "x". Not for any operator, but at least for Add, Multiply, Negate, etc.
      complexity: 1200,
      // The declared result is the top numeric type because the type
      // handler legitimately claims `+oo | -oo` for an infinite operand and
      // `nan` for `~oo`, neither of which is below `real`; the handler
      // tightens the claim per call (the `Abs` arrangement).
      signature: '(broadcastable<complex | infinity>) -> number',
      examples: ['Real(3 + 4i)'],
      parameters: [
        {
          description: 'The number whose real part is taken.',
          sample: '3 + 4i',
        },
      ],
      nanBehavior: 'propagate',
      type: realPartType,
      sgn: ([op], { engine: ce }) => {
        // The values the evaluate handler answers NaN for have no sign: a
        // NaN operand, and `~oo` — whose machine projection `re` is `+∞`
        // and would otherwise read as `positive`.
        if (op.isNaN === true || infinitePoint(op) === '~oo') return 'unsigned';
        const re = op.re;
        // Symbol with no value: fall back to assumed bounds on `re:op`
        // (design §5.1b)
        if (isNaN(re)) return signFromAssumedPart(ce, op, 're');
        if (re === 0) return 'zero';
        return re > 0 ? 'positive' : 'negative';
      },
      evaluate: (ops, { engine: ce, numericApproximation }) => {
        if (!isNumber(ops[0])) {
          if (isOnExtendedRealLine(ops[0])) return ops[0];
          return complexParts(ops[0])?.[0].evaluate({
            numericApproximation,
          });
        }
        // `~oo` has no direction, so no real part (see the table above the
        // type handlers). A signed infinity is its own real part and an
        // anonymous infinity reads its infinite real component: both take
        // the ordinary arms below.
        if (infinitePoint(ops[0]) === '~oo') return ce.NaN;
        const op = ops[0].numericValue;
        // A real value is its own real part: return the operand unchanged so an
        // exact real (`1/2`, `√2`) stays exact instead of being rounded to a
        // float. Only a genuinely complex value extracts a real part.
        if (typeof op === 'number' || !op.isComplex) return ops[0];
        // An exact complex value carries its real part as an exact component
        // (a rational multiple of a square root): read that component rather
        // than the numeric projection, so `Re(1/3 + 2i/5)` is `1/3` and not a
        // 21-digit approximation of it.
        if (op instanceof ExactNumericValue)
          return ce.number(
            ce._numericValue({ rational: op.rational, radical: op.radical })
          );
        // A float complex value has a float real part, even when its value
        // is an integer: `Re(2.0 + 3i)` is the float `2`.
        return ce.number(ce._inexactNumericValue(op.bignumRe ?? op.re));
      },
    },
    Imaginary: {
      description: 'Imaginary part of a complex number.',
      complexity: 1200,
      // Top numeric result for the same reason as `Real`: the handler
      // claims `nan` for `~oo`.
      signature: '(broadcastable<complex | infinity>) -> number',
      examples: ['Imaginary(3 + 4i)'],
      parameters: [
        {
          description: 'The number whose imaginary part is taken.',
          sample: '3 + 4i',
        },
      ],
      nanBehavior: 'propagate',
      type: imaginaryPartType,
      sgn: ([op], { engine: ce }) => {
        // No sign where the value is NaN: a NaN operand (whose machine
        // projection `im` is `0` and would read as `zero`) and `~oo`.
        if (op.isNaN === true || infinitePoint(op) === '~oo') return 'unsigned';
        const im = op.im;
        // Symbol with no value: fall back to assumed bounds on `im:op`
        // (design §5.1b)
        if (isNaN(im)) return signFromAssumedPart(ce, op, 'im');
        if (im === 0) return 'zero';
        return im > 0 ? 'positive' : 'negative';
      },
      evaluate: (ops, { engine: ce, numericApproximation }) => {
        // See `Real`: an operand on the extended real line, and the
        // imaginary part of a constant sum (`1 + √2·i`).
        if (!isNumber(ops[0])) {
          if (isOnExtendedRealLine(ops[0])) return ce.Zero;
          return complexParts(ops[0])?.[1].evaluate({
            numericApproximation,
          });
        }
        // A NaN operand normally never reaches the handler (the NaN gate
        // propagates it); the arm keeps the handler honest on the routes
        // that call it directly. `~oo` has no imaginary part.
        if (ops[0].isNaN === true) return ce.NaN;
        if (infinitePoint(ops[0]) === '~oo') return ce.NaN;
        const op = ops[0].numericValue;
        if (typeof op === 'number' || !op.isComplex) return ce.Zero;
        // Exact operand: the imaginary part is an exact component too
        // (`Im(1/3 + 2i/5)` is `2/5`, `Im(√2·i)` is `√2`). `op.im` is the
        // machine projection of that component, so it must not be the source.
        if (op instanceof ExactNumericValue)
          return ce.number(
            ce._numericValue({ rational: op.imRational, radical: op.imRadical })
          );
        // A float complex value has a float imaginary part, even when its
        // value is an integer: `Im(2.0 + 3i)` is the float `3`.
        return ce.number(ce._inexactNumericValue(op.bignumIm ?? op.im));
      },
    },
    // The three aliases below (`Re`, `Im` and `Arg`) are canonical REWRITES to
    // their preferred spellings. Each builds its target with `ce.function()`,
    // not `ce._fn()`: `_fn()` skips signature validation, so `Re(1, 2)`
    // silently dropped the extra operand and answered `1` while `Real(1, 2)`
    // reported the unexpected argument. An alias must fail exactly where the
    // name it stands for fails. Each also shares its target's `type` handler,
    // so the narrow declared signature cannot leak on the structural route —
    // see the handlers above.
    Re: {
      description:
        '`Re` is an alias for `Real`, which is the preferred name. Returns the real part of a complex number.',
      complexity: 1200,
      signature: '(broadcastable<complex | infinity>) -> number',
      examples: ['Re(3 + 4i)'],
      parameters: [
        {
          description: 'The number whose real part is taken.',
          sample: '3 + 4i',
        },
      ],
      nanBehavior: 'propagate',
      type: realPartType,
      canonical: (ops, { engine: ce }) => ce.function('Real', ops),
    },

    Im: {
      description:
        '`Im` is an alias for `Imaginary`, which is the preferred name. Returns the imaginary part of a complex number.',
      complexity: 1200,
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description: 'The complex number; a real number gives 0.',
          sample: '3 + 4i',
        },
      ],
      examples: ['Im(3 + 4i)'],
      nanBehavior: 'propagate',
      type: imaginaryPartType,
      canonical: (ops, { engine: ce }) => ce.function('Imaginary', ops),
    },

    Argument: {
      description:
        "Complex argument (phase angle) of a number, in the engine's angular unit.",
      complexity: 1200,
      // Top numeric result for the same reason as `Real`: the handler
      // claims `nan` for `~oo`.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description:
            'The complex number; a negative real number gives π, and 0 gives 0.',
          sample: '1 + i',
        },
      ],
      examples: ['[Argument(1 + i), Argument(-1)]'],
      nanBehavior: 'propagate',
      type: argumentType,
      // Sign from assumed bounds on `arg:op` (design §5.1b); values are
      // handled by `evaluate`
      sgn: ([op], { engine: ce }) => signFromAssumedPart(ce, op, 'arg'),
      evaluate: (ops, { engine: ce, numericApproximation }) => {
        // The result is an angle in the engine's `angularUnit`, as for the
        // inverse trigonometric functions: `Argument(-1)` is `π` in radians,
        // `180` in degrees, `200` in grads and `1/2` in turns. The real-axis
        // branches use `halfTurnAngle` for the angle of a negative value, and
        // the other branches use `Arctan2`, which follows the unit. Internal
        // code that needs the angle in radians (`Ln`, `Sqrt` and
        // `ComplexRoots` of a complex value) does not call this operator.
        //
        // A constant sum (`1 + √2·i`) is split into its exact parts (see
        // `Real`), and its angle is `Arctan2(im, re)`.
        if (!isNumber(ops[0])) {
          const parts = complexParts(ops[0]);
          if (parts === undefined) return undefined;
          const im = parts[1].evaluate();
          const re = parts[0].evaluate();
          // A real value is on the real axis: its angle is `0` or `π`, from
          // the sign of the real part. `isPositive` and `isNegative` do not
          // know the sign of a constant sum such as `√2 − π`, so an exact
          // comparison with zero (`exactOrder`) is the fallback. When the
          // sign is not known, the application stays unevaluated.
          if (im.isSame(0)) {
            const sign =
              re.isPositive === true
                ? 1
                : re.isNegative === true
                  ? -1
                  : exactOrder(re, ce.Zero);
            if (sign === undefined || sign === 0) return undefined;
            const result = sign > 0 ? ce.Zero : halfTurnAngle(ce);
            if (numericApproximation) return result.N();
            // `ce.Pi` is bound to the library constant π, but its MathJSON
            // names `Pi`. When a user binding gives `Pi` another value
            // (`ce.declare('Pi', { value: 3 })`), the result boxed again
            // would have the user value, so the call stays symbolic. Only
            // the radian half turn holds `Pi`.
            if (result.has('Pi') && shadowsLibraryName(ce, 'Pi'))
              return undefined;
            return result;
          }
          return ce
            .function('Arctan2', [im, re])
            .evaluate({ numericApproximation });
        }
        // NaN has no phase angle. Without this guard the zero-imaginary-part
        // branch below asks `op >= 0`, which is false for NaN, and the
        // operand would be reported as if it were on the negative real axis
        // (`Argument(NaN)` → `π`).
        if (ops[0].isNaN) return ce.NaN;
        // `~oo` has no direction, so no phase angle: NaN. Its internal
        // representation is `(∞, ∞)`, which the `Arctan2` delegation below
        // would read as the direction π/4 (the IEEE diagonal corner of
        // `Arctan2(+∞, +∞)`). The signed infinities keep their axis
        // (`Argument(−∞) = π`) through the real branch, and an anonymous
        // infinity (`∞ + i`) keeps the direction of its vector through
        // `Arctan2` (0 or π).
        if (infinitePoint(ops[0]) === '~oo') return ce.NaN;
        const op = ops[0].numericValue;
        if (typeof op === 'number' || !op.isComplex) {
          const isNonNegative = typeof op === 'number' ? op >= 0 : op.re >= 0;
          const result = isNonNegative ? ce.Zero : halfTurnAngle(ce);
          // D2: an inexact (float) argument numericizes even under plain
          // evaluate() — `Argument(-5.1)` → 3.14159… (not the symbolic `Pi`).
          if (shouldNumericize(numericApproximation, ops[0])) return result.N();
          // With a user value of `Pi`, the exact `π` is not returned and the
          // call stays symbolic: the MathJSON of `ce.Pi` names `Pi`, and
          // boxed again it would have the user value. Only the radian half
          // turn holds `Pi`.
          if (result.has('Pi') && shadowsLibraryName(ce, 'Pi'))
            return undefined;
          return result;
        }
        // An exact operand passes its exact components (see `Real`): its
        // machine projections `op.im` and `op.re` made the angle of an exact
        // value such as `1 + √2·i` a float.
        if (op instanceof ExactNumericValue)
          return ce
            .function('Arctan2', [
              ce.number(
                ce._numericValue({
                  rational: op.imRational,
                  radical: op.imRadical,
                })
              ),
              ce.number(
                ce._numericValue({ rational: op.rational, radical: op.radical })
              ),
            ])
            .evaluate({ numericApproximation });
        // The bignum parts, when there are some, so that past a double's
        // digits the angle is the bignum `atan2(im, re)` that `Arctan2`
        // computes: `N(Argument(e + iπ), 25)` carries the parts at 25 digits,
        // and their doubles gave an angle wrong from the 17th.
        return ce
          .function('Arctan2', [
            ce.number(op.bignumIm ?? op.im),
            ce.number(op.bignumRe ?? op.re),
          ])
          .evaluate({ numericApproximation });
      },
    },

    Arg: {
      description:
        '`Arg` is an alias for `Argument`, which is the preferred name. Returns the complex argument (phase angle) of a number.',
      complexity: 1200,
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description:
            'The complex number; a negative real number gives π, and 0 gives 0.',
          sample: '1 + i',
        },
      ],
      examples: ['[Arg(i), Arg(1 + i)]'],
      nanBehavior: 'propagate',
      type: argumentType,
      canonical: (ops, { engine: ce }) => ce.function('Argument', ops),
    },

    // For Abs (magnitude) see src/compute-engine/library/processAbs

    AbsArg: {
      description: 'Tuple of magnitude and argument of a complex number.',
      keywords: ['polar form'],
      complexity: 1200,
      // The cells follow `Abs` and `Argument`: the modulus of an infinite
      // operand is `+∞`, and the angle of `~oo` is NaN (claimed by the
      // type handler for that literal). A NaN operand propagates to the
      // bare marker, not to a tuple of markers (ruled 2026-09-02; batch 9
      // of `docs/plans/2026-08-30-error-model-implementation.md`).
      signature:
        '(broadcastable<complex | infinity>) -> tuple<real | +oo, real>',
      parameters: [
        {
          description: 'The complex number to write in polar form.',
          sample: '1 + i',
        },
      ],
      examples: ['[AbsArg(1 + i), AbsArg(-2)]'],
      nanBehavior: 'propagate',
      type: absArgType,
      // Complete precondition: the evaluate guard (`isNumber`) on the ground
      // operand — the tuple is always built for a number literal, ±∞ and
      // `~oo` included (a NaN literal answers the NaN marker, which the
      // `nanBehavior` gate decides before this handler). A ground COLLECTION
      // operand takes the broadcast route instead, which this precondition
      // does not model.
      canEnumerate: (expr) => {
        if (!isFunction(expr)) return undefined;
        const z = groundEnumerationOperand(expr.op1);
        if (z === undefined) return undefined;
        if (z === null) return false;
        if (z.isCollection) return undefined;
        if (z.isNaN === true) return false;
        return isNumber(z);
      },
      evaluate: (ops, { engine: ce, numericApproximation }) => {
        if (!isNumber(ops[0])) return undefined;
        if (ops[0].isNaN === true) return ce.NaN;
        return ce.tuple(
          ce.function('Abs', ops).evaluate({ numericApproximation }),
          ce.function('Argument', ops).evaluate({ numericApproximation })
        );
      },
    },

    Conjugate: {
      description:
        'Complex conjugate of a number, or the pointwise conjugate of a function.',
      complexity: 1200,
      // Generic so that the result keeps the operand's own type (the
      // conjugate of an integer is an integer, the conjugate of a function
      // is a function with the same signature). The mathematical carrier is
      // every number but NaN — every finite complex number and every
      // infinity has a conjugate (`Conjugate(±∞) = ±∞`, `Conjugate(~oo) =
      // ~oo`, `Conjugate(∞ + i) = ∞ − i`) — so the only Contract B fact to
      // declare is the NaN policy, which is explicit here because the
      // `number` bound admits `nan` and would otherwise leave NaN to the
      // handler (inert). The bound is deliberately NOT the precise spelling
      // `complex | infinity`: a `number`-typed operand (`Conjugate(Sinc(z))`,
      // thirteen Fungrim identities) would only overlap that bound, so it
      // would be admitted provisionally (the overlap admission of a bound
      // in `validateArguments`) instead of by subtype, and a valueless
      // symbol would not be narrowed.
      //
      // A FUNCTION operand is admitted by the canonical handler, not by the
      // signature: widening the bound to `number | function` made every
      // valueless operand infer that union, and `Conjugate(u) + 1` then typed
      // `function | number` instead of narrowing `u` to a number. The handler
      // rewrites `Conjugate(f)` to the pointwise literal `(x) ↦ Conjugate(f(x))`
      // (`pointwiseConjugate`), which is what the conjugate Dirichlet
      // character `Conjugate(chi)` in `DirichletLambda(1 - s, Conjugate(chi))`
      // denotes (Fungrim entry `288207`). A number operand takes the numeric
      // path: the boxing seam re-validates a same-head result against the
      // declaration but never infers on it — a canonical-handler head types
      // its own operands, as `Sin(x)` gives `x` the `number` of its numeric
      // check — so `checkNumericArgs` supplies the arity check, the
      // threading over a collection operand and the `number` narrowing of a
      // valueless symbol that the handler-less path used to provide.
      signature: '(broadcastable<T>) -> T where T: number',
      parameters: [
        {
          description: 'The number, or a collection of numbers.',
          sample: '3 + 4i',
        },
      ],
      examples: ['Conjugate(3 + 4i)'],
      nanBehavior: 'propagate',
      canonical: (ops, { engine: ce }) => {
        const [f] = ops;
        if (ops.length === 1 && f !== undefined && f.type.matches('function'))
          return pointwiseConjugate(ce, f);
        // A value of a kind admitted as a number (a measurement) is an
        // operand, as at a ground `number` parameter (`carrier: true`).
        return ce._fn(
          'Conjugate',
          checkNumericArgs(ce, ops, { count: 1, carrier: true })
        );
      },
      sgn: ([z]) => z.sgn,
      evaluate: (ops, { engine: ce }) => {
        if (!isNumber(ops[0])) {
          if (isOnExtendedRealLine(ops[0])) return ops[0];
          return conjugateOfConstant(ce, ops[0]);
        }
        const op = ops[0].numericValue;
        if (typeof op === 'number' || !op.isComplex) return ops[0];
        // Negating the exact imaginary component keeps an exact operand exact
        // (`Conjugate(1/3 + 2i/5)` is `1/3 - 2i/5`), which is what makes
        // `z · Conjugate(z)` — the natural spelling of `|z|²` — answer with
        // the exact `61/225`. Going through `ce.complex(op.re, -op.im)` would
        // round both components to machine floats first.
        if (op instanceof ExactNumericValue)
          return ce.number(
            ce._numericValue({
              rational: op.rational,
              radical: op.radical,
              imRational: neg(op.imRational),
              imRadical: op.imRadical,
            })
          );
        // The conjugate of a float is a float, even when both its parts are
        // integers: `ce.complex()` would box such a value exact
        return ce.number(ce._inexactNumericValue({ re: op.re, im: -op.im }));
      },
    },

    ComplexRoots: {
      examples: ['ComplexRoots(1, 4)', 'ComplexRoots(8, 3)'],
      description: 'All n-th complex roots of a number.',
      complexity: 1200,
      // The radicand is a FINITE complex number: the root set of an
      // infinite radicand has no usable value (every root has infinite
      // modulus and no determinable direction), so an infinite radicand is
      // off-carrier — an `incompatible-type` error at boxing (ruled
      // 2026-09-02; batch 9 of
      // `docs/plans/2026-08-30-error-model-implementation.md`). A NaN
      // radicand propagates (explicit: the result is a list, not a number,
      // so the derived policy would be `reject`); a NaN root count is a
      // contract violation, the ordinary `reject`. The root count must be
      // a positive integer: `requires` decides it for a literal count and
      // leaves a symbolic count to the handler.
      signature: '(broadcastable<complex>, integer) -> list<number>',
      parameters: [
        { description: 'The number whose roots are returned.', sample: '8' },
        {
          description:
            'The number of roots, a positive integer; the list starts at the principal root and goes counterclockwise.',
          sample: '3',
        },
      ],
      nanBehavior: ['propagate', 'reject'],
      requires: ([, n]) => {
        if (n === undefined || !isNumber(n)) return undefined;
        return n.re >= 1;
      },
      // Complete precondition, mirroring both evaluate declines on the ground
      // operands: a non-NaN real part, and a positive integer root count. (A
      // ground collection operand broadcasts — not modelled here.)
      canEnumerate: (expr) => {
        if (!isFunction(expr)) return undefined;
        const z = groundEnumerationOperand(expr.ops[0]);
        if (z === undefined) return undefined;
        if (z === null) return false;
        if (z.isCollection) return undefined;
        if (isNaN(z.re)) return false;
        const nOp = groundEnumerationOperand(expr.ops[1]);
        if (nOp === undefined) return undefined;
        if (nOp === null) return false;
        if (nOp.isCollection) return undefined;
        const n = nOp.re;
        // The root-count cap is part of the evaluate guard: past it the
        // roots stay symbolic, so the promise must decline too.
        if (!Number.isInteger(n) || n <= 0 || n > MAX_COMPLEX_ROOTS)
          return false;
        // When a user binding gives `Pi` another value, the evaluate handler
        // declines exact roots that hold `Pi` and the call stays symbolic.
        // Then the promise must decline too.
        const ce = expr.engine;
        if (
          isNumber(z) &&
          z.isExact === true &&
          z.im === 0 &&
          shadowsLibraryName(ce, 'Pi') &&
          exactRootsHoldPi(ce, z, n)
        )
          return false;
        return true;
      },
      evaluate: (ops, { engine: ce, numericApproximation }) => {
        const re = ops[0].re;
        if (isNaN(re)) return undefined;
        const n = ops[1].re;
        if (!Number.isInteger(n) || n <= 0) return undefined;
        // The result has `n` elements, so the loop scales with the operand
        // VALUE: past the cap the roots stay symbolic.
        if (n > MAX_COMPLEX_ROOTS) return undefined;

        // An exact REAL radicand has exact roots: its argument is 0 or π, so
        // each root is ⁿ√|z|·(cos θ + i·sin θ) with θ = (arg + 2πk)/n a
        // rational multiple of π, whose cosine and sine evaluate exactly
        // (`complexRoots(1, 4)` is `[1, i, −1, −i]`, `complexRoots(8, 3)` is
        // `[2, −1 + √3·i, −1 − √3·i]`) or stay symbolic (`cos(2π/7)`).
        // The float route below gave rounding noise (`6.1e-17 + i`). Under
        // `.N()` the exact roots are numericized, so `N(complexRoots(1, 4))`
        // is `[1, i, −1, −i]` too.
        const z = ops[0];
        if (isNumber(z) && z.isExact === true && z.im === 0) {
          // The modulus is read off the exact value (`z.abs()`), not off the
          // double `re`: `1/8` stayed a float, and `10²⁰ + 1` lost its last
          // digit. The angle is a fraction of a half turn in the ENGINE's
          // angular unit (`halfTurnAngle`), because `Cos`/`Sin` read their
          // argument in that unit: `π` in degree mode is not half a turn.
          const modulusRoot = ce
            .function('Root', [z.abs(), ce.number(n)])
            .evaluate();
          const halfTurn = halfTurnAngle(ce);
          const exactRoots: Expression[] = [];
          for (let k = 0; k < n; k++) {
            const theta = exactRootAngle(ce, re < 0, n, k, halfTurn);
            const cos = ce.function('Cos', [theta]).evaluate();
            const sin = ce.function('Sin', [theta]).evaluate();
            const real = ce.function('Multiply', [modulusRoot, cos]).evaluate();
            const imag = ce.function('Multiply', [modulusRoot, sin]).evaluate();
            exactRoots.push(
              ce
                .function('Add', [real, ce.function('Multiply', [imag, ce.I])])
                .evaluate()
            );
          }
          const list = ce.function('List', exactRoots);
          if (numericApproximation) return list.N();
          // A root that is not a closed form holds the angle as a multiple of
          // `ce.Pi` (`cos(2π/7)`). `ce.Pi` is bound to the library constant
          // π, but its MathJSON names `Pi`: when a user binding gives `Pi`
          // another value, the list boxed again would have other roots. Then
          // the call stays symbolic. Roots with no π (`[1, i, −1, −i]`) are
          // returned.
          if (list.has('Pi') && shadowsLibraryName(ce, 'Pi')) return undefined;
          return list;
        }

        const roots: [number, number][] = [];

        const im = ops[0].im ?? 0;

        const arg = Math.atan2(im, re);
        const mod = Math.hypot(re, im);

        for (let k = 0; k < n; k++) {
          const theta = (arg + 2 * Math.PI * k) / n;
          const r = Math.pow(mod, 1 / n);
          roots.push([r * Math.cos(theta), r * Math.sin(theta)]);
        }

        return ce.function(
          'List',
          roots.map((r) =>
            // A root computed in doubles is a float, even when its value
            // (or each part of its value) is an integer
            ce.number(
              r[1] !== 0
                ? ce._inexactNumericValue({ re: r[0] + 0, im: r[1] + 0 })
                : ce._inexactNumericValue(r[0] + 0)
            )
          )
        );
      },
    },
  },
];

registerNumericServices(COMPLEX_LIBRARY, { Argument: [1, 1, 'complex'] });
