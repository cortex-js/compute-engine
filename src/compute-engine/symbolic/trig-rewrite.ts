import type { Expression } from '../global-types.js';
import type { NumericValue } from '../numeric-value/types.js';

import {
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import {
  asExactSmallInteger,
  asSmallInteger,
} from '../boxed-expression/numerics.js';
import { isValueDef } from '../boxed-expression/utils.js';
import { expand, expandAll } from '../boxed-expression/expand.js';
import { mul, mulFactored } from '../boxed-expression/arithmetic-mul-div.js';
import { add } from '../boxed-expression/arithmetic-add.js';
import { isMergeable } from '../boxed-expression/effects-of.js';
import { isSpreadArithmetic } from '../boxed-expression/spread-argument.js';
import {
  mayBeMatrixPowerBase,
  mayBeTensorProductOperand,
} from '../boxed-expression/matrix-operand.js';
import { angularChainFactor } from './angular-unit.js';
import { isLibraryConstant } from '../library-shadowing.js';

//
// This module implements three symbolic trigonometric rewrite verbs, modeled
// on the Mathematica operators of the same name:
//
// - `trigExpand`  — expand trig/hyperbolic functions of sums and integer
//                   multiples of angles (`sin(a+b) → sin a cos b + cos a sin b`,
//                   `sin(2x) → 2 sin x cos x`, ...).
// - `trigToExp`   — rewrite trig/hyperbolic functions in terms of the complex
//                   exponential, exactly (`sin x → -(i/2) e^{ix} + (i/2) e^{-ix}`).
// - `trigReduce`  — the inverse of `trigExpand`: rewrite products and integer
//                   powers of trig/hyperbolic functions as a linear combination
//                   of trig/hyperbolic of multiple angles
//                   (`sin²x → (1 - cos 2x)/2`).
//
// None of these functions call `.simplify()`, so they are safe to compose but
// are intended to be reached only from the top-level operator handlers (not
// from inside simplification rules).
//

/** Circular trig functions handled by the rewrite verbs. */
const TRIG = new Set(['Sin', 'Cos', 'Tan', 'Sec', 'Csc', 'Cot']);

/** Hyperbolic functions handled by the rewrite verbs. */
const HYP = new Set(['Sinh', 'Cosh', 'Tanh', 'Sech', 'Csch', 'Coth']);

//
// ─────────────────────────────────────────────────────────────────────────
//  TrigToExp
// ─────────────────────────────────────────────────────────────────────────
//

/**
 * Rewrite a single trig/hyperbolic function `op(u)` in terms of the complex
 * exponential. Returns `null` if `op` is not a supported function.
 *
 * The coefficients are exact (Gaussian) rationals, so the result contains no
 * floating-point literals and preserves the exactness contract. The angle of a
 * circular function is multiplied by `unit`, the size in radians of the angular
 * unit of the engine.
 */
function toExp(op: string, u: Expression, unit: Expression): Expression | null {
  const ce = u.engine;
  const I = ce.I;

  // Build `e^{exponent}` as a *structural* Power so a purely-imaginary numeric
  // exponent (e.g. `e^{i}` for `sin(1)`) is not re-expanded into `cos + i·sin`
  // by canonicalization. The exponential form is what we want to expose.
  const exp = (exponent: Expression): Expression =>
    ce.function('Power', [ce.E, exponent], { form: 'structural' });

  if (TRIG.has(op)) {
    if (!unit.isSame(1)) u = mul(unit, u);
    const eiu = exp(I.mul(u)); // e^{iu}
    const emiu = exp(I.neg().mul(u)); // e^{-iu}
    switch (op) {
      case 'Sin':
        // (e^{iu} - e^{-iu})/(2i) = -(i/2) e^{iu} + (i/2) e^{-iu}
        return ce.function('Add', [
          ce.function('Multiply', [I.div(2).neg(), eiu]),
          ce.function('Multiply', [I.div(2), emiu]),
        ]);
      case 'Cos':
        // (e^{iu} + e^{-iu})/2
        return ce.function('Multiply', [
          ce.Half,
          ce.function('Add', [eiu, emiu]),
        ]);
      case 'Tan':
        // -i (e^{iu} - e^{-iu})/(e^{iu} + e^{-iu})
        return ce.function('Multiply', [
          I.neg(),
          ce.function('Divide', [
            ce.function('Add', [eiu, emiu.neg()]),
            ce.function('Add', [eiu, emiu]),
          ]),
        ]);
      case 'Cot':
        // i (e^{iu} + e^{-iu})/(e^{iu} - e^{-iu})
        return ce.function('Multiply', [
          I,
          ce.function('Divide', [
            ce.function('Add', [eiu, emiu]),
            ce.function('Add', [eiu, emiu.neg()]),
          ]),
        ]);
      case 'Sec':
        // 2/(e^{iu} + e^{-iu})
        return ce.function('Divide', [
          ce.number(2),
          ce.function('Add', [eiu, emiu]),
        ]);
      case 'Csc':
        // 2i/(e^{iu} - e^{-iu})
        return ce.function('Divide', [
          I.mul(2),
          ce.function('Add', [eiu, emiu.neg()]),
        ]);
    }
  }

  if (HYP.has(op)) {
    const eu = exp(u); // e^{u}
    const emu = exp(u.neg()); // e^{-u}
    switch (op) {
      case 'Sinh':
        // (e^{u} - e^{-u})/2
        return ce.function('Multiply', [
          ce.Half,
          ce.function('Add', [eu, emu.neg()]),
        ]);
      case 'Cosh':
        // (e^{u} + e^{-u})/2
        return ce.function('Multiply', [
          ce.Half,
          ce.function('Add', [eu, emu]),
        ]);
      case 'Tanh':
        // (e^{u} - e^{-u})/(e^{u} + e^{-u})
        return ce.function('Divide', [
          ce.function('Add', [eu, emu.neg()]),
          ce.function('Add', [eu, emu]),
        ]);
      case 'Coth':
        // (e^{u} + e^{-u})/(e^{u} - e^{-u})
        return ce.function('Divide', [
          ce.function('Add', [eu, emu]),
          ce.function('Add', [eu, emu.neg()]),
        ]);
      case 'Sech':
        // 2/(e^{u} + e^{-u})
        return ce.function('Divide', [
          ce.number(2),
          ce.function('Add', [eu, emu]),
        ]);
      case 'Csch':
        // 2/(e^{u} - e^{-u})
        return ce.function('Divide', [
          ce.number(2),
          ce.function('Add', [eu, emu.neg()]),
        ]);
    }
  }

  return null;
}

function trigToExpRec(expr: Expression): Expression {
  if (typeof expr.operator !== 'string' || !isFunction(expr)) return expr;

  const op = expr.operator;
  const ops = expr.ops.map(trigToExpRec);

  // The exponential form has two copies of the angle. An angle that draws a
  // random number (see `isMergeable()`) is one value, so its call is kept.
  if (
    (TRIG.has(op) || HYP.has(op)) &&
    ops.length === 1 &&
    isMergeable(ops[0])
  ) {
    const r = toExp(op, ops[0], angularChainFactor(expr.engine));
    if (r) return r;
  }

  return expr.engine.function(op, ops);
}

/**
 * Rewrite every trig and hyperbolic function in `expr` in terms of the complex
 * exponential. The result is exact for exact input.
 */
export function trigToExp(expr: Expression): Expression {
  return trigToExpRec(expr.canonical);
}

//
// ─────────────────────────────────────────────────────────────────────────
//  TrigExpand
// ─────────────────────────────────────────────────────────────────────────
//

/**
 * A "unit atom" of an angle: a single angle `base`, optionally negated (`neg`).
 * An angle that is an integer multiple `n·base` is represented by `n` copies of
 * the atom (with `neg` set when `n < 0`).
 */
type Atom = { base: Expression; neg: boolean };

/**
 * Decompose the angle `arg` into a flat list of unit atoms. Sums are split,
 * rational multiples of sums are distributed (`(a+b)/2 → a/2 + b/2`), and an
 * integer multiple `n·base` becomes `|n|` copies of `base` (negated when
 * `n < 0`). A sum or a product with a spread argument (`Add(...xs)`) is one
 * atom.
 */
function argAtoms(arg: Expression): Atom[] {
  const ce = arg.engine;
  const e = expand(arg); // distribute sums and rational-multiples-of-sums
  const terms = isFunction(e, 'Add') && !isSpreadArithmetic(e) ? e.ops : [e];

  const atoms: Atom[] = [];
  for (const t of terms) {
    let coeff = 1;
    let base: Expression = t;

    if (isFunction(base, 'Negate')) {
      coeff = -1;
      base = base.op1;
    }

    // Extract a leading integer literal factor (e.g. `2` in `2·x·y`). A
    // non-integer numeric factor (`1/2`, `√2`) is left as part of the base so
    // that `sin(x/2)` stays a single atom.
    if (
      isFunction(base, 'Multiply') &&
      isNumber(base.op1) &&
      !isSpreadArithmetic(base)
    ) {
      const k = asSmallInteger(base.op1);
      if (k !== null) {
        coeff *= k;
        const rest = base.ops.slice(1);
        base = rest.length === 1 ? rest[0] : ce.function('Multiply', rest);
      }
    }

    if (coeff === 0) continue;
    const m = Math.abs(coeff);
    const neg = coeff < 0;
    for (let i = 0; i < m; i++) atoms.push({ base, neg });
  }

  return atoms;
}

/**
 * `op(base)` for one atom of an expanded angle. A base built only from
 * numbers and library constants is evaluated, so a special value folds
 * (`cos(π/2)` is `0`, `sin(π)` is `0`) and `trigExpand(sin(x + π/2))` is
 * `cos(x)`, not `sin(x)·cos(π/2) + sin(π/2)·cos(x)`. Evaluation keeps an
 * exact non-special value symbolic (`sin(1)` stays `sin(1)`).
 *
 * A base with a variable is never evaluated, even when the variable has an
 * assigned value: `TrigExpand` is a structural rewrite (the operator is
 * lazy), and evaluating would substitute the value (`y := 5` made
 * `trigExpand(sin(x + y))` read `sin(5)·cos(x) + …`). `unknowns` does not
 * list an assigned symbol, so it cannot be the test.
 */
function trigAt(op: string, base: Expression): Expression {
  const node = base.engine.function(op, [base]);
  return isConstantAngle(base) ? node.evaluate() : node;
}

/** True if `angle` is built only from numbers and library constants. */
function isConstantAngle(angle: Expression): boolean {
  return angle.symbols.every((name) => {
    const def = angle.engine.lookupDefinition(name);
    return isValueDef(def) && def.value.isConstant;
  });
}

/**
 * Fold the atoms into the expanded `(sin, cos)` of their sum using the angle
 * addition identities. The products are multiplied out (via `mul`/`add`).
 */
function sinCosOfAtoms(atoms: Atom[]): { S: Expression; C: Expression } {
  const ce = atoms[0].base.engine;
  let S: Expression = ce.Zero;
  let C: Expression = ce.One;
  for (const { base, neg } of atoms) {
    const sinB = trigAt('Sin', base);
    const s = neg ? sinB.neg() : sinB; // sin is odd
    const c = trigAt('Cos', base); // cos is even
    // sin(A+u) = sin A cos u + cos A sin u
    // cos(A+u) = cos A cos u - sin A sin u
    const newS = add(mul(S, c), mul(C, s));
    const newC = add(mul(C, c), mul(S, s).neg());
    S = newS;
    C = newC;
  }
  return { S, C };
}

/** Fold the atoms into the expanded `(sinh, cosh)` of their sum. */
function sinhCoshOfAtoms(atoms: Atom[]): { Sh: Expression; Ch: Expression } {
  const ce = atoms[0].base.engine;
  let Sh: Expression = ce.Zero;
  let Ch: Expression = ce.One;
  for (const { base, neg } of atoms) {
    const sinhB = trigAt('Sinh', base);
    const s = neg ? sinhB.neg() : sinhB; // sinh is odd
    const c = trigAt('Cosh', base); // cosh is even
    // sinh(A+u) = sinh A cosh u + cosh A sinh u
    // cosh(A+u) = cosh A cosh u + sinh A sinh u
    const newSh = add(mul(Sh, c), mul(Ch, s));
    const newCh = add(mul(Ch, c), mul(Sh, s));
    Sh = newSh;
    Ch = newCh;
  }
  return { Sh, Ch };
}

/** Fold the atoms into `tan` of their sum using the tangent addition law. */
function tanOfAtoms(atoms: Atom[]): Expression {
  const ce = atoms[0].base.engine;
  let T: Expression | null = null;
  for (const { base, neg } of atoms) {
    const tanB = trigAt('Tan', base);
    // A pole (`tan(π/2)` is `~oo`) cannot enter the addition law: expand
    // the tangent as sin/cos of the whole sum instead, so
    // `trigExpand(tan(x + π/2))` is `−cos(x)/sin(x)`.
    if (tanB.isFinite === false) {
      const { S, C } = sinCosOfAtoms(atoms);
      return ce.function('Divide', [S, C]);
    }
    const t = neg ? tanB.neg() : tanB;
    if (T === null) {
      T = t;
      continue;
    }
    // tan(A+u) = (tan A + tan u)/(1 - tan A tan u)
    T = ce.function('Divide', [
      ce.function('Add', [T, t]),
      ce.function('Add', [ce.One, mul(T, t).neg()]),
    ]);
  }
  return T ?? ce.Zero;
}

/** Fold the atoms into `tanh` of their sum using the tangent addition law. */
function tanhOfAtoms(atoms: Atom[]): Expression {
  const ce = atoms[0].base.engine;
  let T: Expression | null = null;
  for (const { base, neg } of atoms) {
    const tanhB = trigAt('Tanh', base);
    const t = neg ? tanhB.neg() : tanhB;
    if (T === null) {
      T = t;
      continue;
    }
    // tanh(A+u) = (tanh A + tanh u)/(1 + tanh A tanh u)
    T = ce.function('Divide', [
      ce.function('Add', [T, t]),
      ce.function('Add', [ce.One, mul(T, t)]),
    ]);
  }
  return T ?? ce.Zero;
}

/**
 * Expand a single trig/hyperbolic function `op(arg)`. Returns `null` when there
 * is nothing to expand (the argument is a single atomic angle), so the caller
 * can leave the function unchanged.
 *
 * `sec`/`csc`/`cot` (and their hyperbolic analogs) are expanded as reciprocals
 * of the expanded `cos`/`sin` (respectively `cosh`/`sinh`) — but only when the
 * argument actually decomposes, so `sec(x)` stays `sec(x)`.
 *
 * The addition identities write each atom several times. An angle that draws a
 * random number (see `isMergeable()`) is one value, so it is not expanded.
 */
function expandTrigOf(op: string, arg: Expression): Expression | null {
  if (!isMergeable(arg)) return null;

  const atoms = argAtoms(arg);
  if (atoms.length === 0) return null;

  // Nothing to expand: a single, non-negated, atomic angle.
  if (atoms.length === 1 && !atoms[0].neg && atoms[0].base.isSame(arg))
    return null;

  const ce = arg.engine;

  switch (op) {
    case 'Sin':
      return sinCosOfAtoms(atoms).S;
    case 'Cos':
      return sinCosOfAtoms(atoms).C;
    case 'Tan':
      return tanOfAtoms(atoms);
    case 'Sec': {
      const { C } = sinCosOfAtoms(atoms);
      return ce.function('Divide', [ce.One, C]);
    }
    case 'Csc': {
      const { S } = sinCosOfAtoms(atoms);
      return ce.function('Divide', [ce.One, S]);
    }
    case 'Cot': {
      const { S, C } = sinCosOfAtoms(atoms);
      return ce.function('Divide', [C, S]);
    }
    case 'Sinh':
      return sinhCoshOfAtoms(atoms).Sh;
    case 'Cosh':
      return sinhCoshOfAtoms(atoms).Ch;
    case 'Tanh':
      return tanhOfAtoms(atoms);
    case 'Sech': {
      const { Ch } = sinhCoshOfAtoms(atoms);
      return ce.function('Divide', [ce.One, Ch]);
    }
    case 'Csch': {
      const { Sh } = sinhCoshOfAtoms(atoms);
      return ce.function('Divide', [ce.One, Sh]);
    }
    case 'Coth': {
      const { Sh, Ch } = sinhCoshOfAtoms(atoms);
      return ce.function('Divide', [Ch, Sh]);
    }
  }

  return null;
}

function trigExpandRec(expr: Expression): Expression {
  if (typeof expr.operator !== 'string' || !isFunction(expr)) return expr;

  const op = expr.operator;

  if ((TRIG.has(op) || HYP.has(op)) && expr.ops.length === 1) {
    const arg = trigExpandRec(expr.ops[0]);
    const r = expandTrigOf(op, arg);
    if (r) return r;
    return expr.engine.function(op, [arg]);
  }

  const ce = expr.engine;
  const ops = expr.ops.map(trigExpandRec);

  // Multiply distributes over the sums produced by trig expansion (`mul` is the
  // distributing helper). Add stays flat. The factors of `Multiply(...xs)` are
  // not known, so it stays a call.
  if (isSpreadArithmetic(expr)) return ce.function(op, ops);
  if (op === 'Multiply') return mul(...ops);
  if (op === 'Add') return add(...ops);

  // Only expand a Power when its base was rewritten into a sum by trig
  // expansion — leave a plain polynomial power like `(x+1)²` untouched.
  if (op === 'Power') {
    const base = ops[0];
    const e = asSmallInteger(ops[1]);
    if (
      !expr.ops[0].isSame(base) &&
      isFunction(base, 'Add') &&
      e !== null &&
      e >= 2
    )
      return expand(ce.function('Power', [base, ops[1]]));
    return ce.function('Power', ops);
  }

  return ce.function(op, ops);
}

/**
 * Expand trig and hyperbolic functions of sums and integer multiples of angles.
 * Non-trig structure is preserved; products generated by the expansion are
 * multiplied out.
 */
export function trigExpand(expr: Expression): Expression {
  return trigExpandRec(expr.canonical);
}

//
// ─────────────────────────────────────────────────────────────────────────
//  TrigReduce
// ─────────────────────────────────────────────────────────────────────────
//

/** True if `expr` contains a number literal with a non-zero imaginary part. */
function containsImaginary(expr: Expression): boolean {
  if (isNumber(expr)) return expr.isComplex;
  if (isFunction(expr)) return expr.ops.some(containsImaginary);
  return false;
}

/** True if the exponentials of the circular functions of `expr` can be replaced
 * by a special value (`e^{iπ}` is -1), or if an imaginary number can come from
 * a root (`√(-2)·x` is `√2·i·x`). */
function hasSpecialAngleOrRoot(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  const op = expr.operator;
  if (TRIG.has(op) && (expr.op1.has('Pi') || isConstantAngle(expr.op1)))
    return true;
  if (op === 'Sqrt' || op === 'Root') return true;
  if (
    op === 'Power' &&
    !isLibraryConstant(expr.op1, 'ExponentialE') &&
    asSmallInteger(expr.op2) === null
  )
    return true;
  return expr.ops.some(hasSpecialAngleOrRoot);
}

/** True if `expr` contains a power of `e` with an imaginary exponent. */
function containsImaginaryExp(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (
    isFunction(expr, 'Power') &&
    isLibraryConstant(expr.op1, 'ExponentialE') &&
    containsImaginary(expr.op2)
  )
    return true;
  return expr.ops.some(containsImaginaryExp);
}

/** Flatten a (possibly nested) product into a flat list of factors. */
function collectFactors(e: Expression, out: Expression[]): void {
  if (isSpreadArithmetic(e)) {
    out.push(e);
  } else if (isFunction(e, 'Multiply')) {
    for (const op of e.ops) collectFactors(op, out);
  } else if (isFunction(e, 'Negate')) {
    out.push(e.engine.NegativeOne);
    collectFactors(e.op1, out);
  } else if (
    isFunction(e, 'Divide') &&
    !e.op1.isSame(1) &&
    // A division by a matrix is element-wise, not a product by its inverse.
    !mayBeTensorProductOperand(e.op2)
  ) {
    collectFactors(e.op1, out);
    out.push(e.op2.inv());
  } else {
    out.push(e);
  }
}

/** The exponent `θ` when `expr` is `e^θ`, or `null`. */
function exponentOfE(expr: Expression): Expression | null {
  if (isLibraryConstant(expr, 'ExponentialE')) return expr.engine.One;
  if (isFunction(expr, 'Power') && isLibraryConstant(expr.op1, 'ExponentialE'))
    return expr.op2;
  return null;
}

/** Write the factor `factor` as `rest / (e^θ₁·e^θ₂·…)`. The list of exponents is
 * empty, and `rest` is `factor`, when `factor` is not a quotient `1/d` where `d`
 * has a power of `e`. */
function splitInverse(
  factor: Expression
): [exponents: Expression[], rest: Expression] {
  if (
    !isFunction(factor, 'Divide') ||
    !factor.op1.isSame(1) ||
    mayBeTensorProductOperand(factor.op2)
  )
    return [[], factor];
  const denominator: Expression[] = [];
  collectFactors(factor.op2, denominator);
  const exponents: Expression[] = [];
  const others: Expression[] = [];
  for (const f of denominator) {
    const exponent = exponentOfE(f);
    if (exponent === null) others.push(f);
    else exponents.push(exponent);
  }
  if (exponents.length === 0) return [[], factor];
  return [exponents, others.length === 0 ? factor.op1 : mul(...others).inv()];
}

/** Heuristic: does this angle "read" as negative (so we prefer its negation)? */
function isNegativeLeaning(e: Expression): boolean {
  if (isFunction(e, 'Negate')) return true;
  if (isFunction(e, 'List')) return e.nops > 0 && isNegativeLeaning(e.op1);
  if (isFunction(e, 'Divide')) return isNegativeLeaning(e.op1);
  if (isNumber(e)) return e.re < 0;
  if (isFunction(e, 'Multiply') && isNumber(e.op1)) return e.op1.re < 0;
  return false;
}

/** Remove a coefficient 1 or -1 written as a decimal number (`1.0·x`, `-1.0·x`)
 * and a zero term (`x + 0.0·y`), so that equal angles get the same key. */
function normalizeAngle(angle: Expression): Expression {
  if (isSpreadArithmetic(angle)) return angle;
  if (isFunction(angle, 'List')) return mapOperands(angle, normalizeAngle);
  if (isFunction(angle, 'Negate')) {
    const op = normalizeAngle(angle.op1);
    return op === angle.op1 ? angle : op.neg();
  }
  if (isFunction(angle, 'Add')) {
    // The terms `x(1 - √2)` and `-x(√2 - 1)` are equal.
    const sum = mapOperands(angle, (term) => {
      const x = normalizeAngle(term);
      const r = chooseRepOfProduct(x);
      if (r === null) return x;
      return r.positive ? r.rep : r.rep.neg();
    });
    if (!isFunction(sum, 'Add')) return sum;
    const terms = sum.ops.filter((x) => !x.isSame(0));
    if (terms.length === 0) return angle.engine.Zero;
    return terms.length === sum.nops ? sum : add(...terms);
  }
  if (!isFunction(angle, 'Multiply')) return angle;
  // The product of 0 and a list is a list.
  if (angle.op1.isSame(0) && angle.type.matches('number'))
    return angle.engine.Zero;
  if (angle.op1.isSame(-1) && angle.nops > 1)
    return mul(...angle.ops.slice(1)).neg();
  // `neg()` of `-1.0·x` is a product with one operand (CE-4126).
  const ops = angle.op1.isSame(1) ? angle.ops.slice(1) : angle.ops;
  if (ops.length === 1) return ops[0];
  return ops === angle.ops ? angle : mul(...ops);
}

/** True if the value of `expr` is a constant that is negative. */
function isNegativeConstant(expr: Expression): boolean {
  return isConstantAngle(expr) && isMergeable(expr) && expr.N().re < 0;
}

/**
 * `chooseRep()` for an angle with a factor that is a constant sum, or `null`
 * for another angle. The sums `1 - √2` and `√2 - 1` are opposite, but the
 * negation of `3(1 - √2)` is `-3(1 - √2)`, not `3(√2 - 1)`. The representative
 * has the positive sum, and no negative coefficient.
 */
function chooseRepOfProduct(
  phi: Expression
): { rep: Expression; positive: boolean } | null {
  if (isFunction(phi, 'Negate')) {
    const r = chooseRepOfProduct(phi.op1);
    return r && { rep: r.rep, positive: !r.positive };
  }
  if (isFunction(phi, 'Divide')) {
    const r = chooseRepOfProduct(phi.op1);
    return r && { rep: r.rep.div(phi.op2), positive: r.positive };
  }
  if (!isFunction(phi, 'Multiply') || !phi.type.matches('number')) return null;
  if (!phi.ops.some((x) => isFunction(x, 'Add') && isConstantAngle(x)))
    return null;

  let positive = true;
  const factors = phi.ops.map((x) => {
    const isNegative = isFunction(x, 'Add')
      ? isNegativeConstant(x)
      : isNumber(x) && (x.re < 0 || (x.re === 0 && x.im < 0));
    if (!isNegative) return x;
    positive = !positive;
    return expand(x.neg());
  });
  if (positive && factors.every((x, i) => x === phi.ops[i]))
    return { rep: phi, positive };
  // `mul()` would distribute the coefficient over the sum.
  const rest = factors.filter((x) => !x.isSame(1));
  return {
    rep: rest.length === 1 ? rest[0] : phi.engine.function('Multiply', rest),
    positive,
  };
}

/**
 * Write the constant sum `sum` as `scale * rest`. Two sums whose quotient is a
 * rational number, or a rational number times `i`, have the same `rest`: the
 * expansion of a product can give `1 - √5` in one term, and `√5 - 1` or
 * `-i/2 + √5/2·i` in another. (The exception is a multiple of `1 + i`, whose two
 * parts have the same magnitude.)
 */
function splitConstantSum(
  sum: Expression
): [scale: Expression, rest: Expression] {
  const ce = sum.engine;
  const { re, im } = sum.N();
  if (!Number.isFinite(re) || !Number.isFinite(im)) return [ce.One, sum];

  let scale: Expression = ce.One;
  let rest = sum;
  let balance = 0;
  for (const x of isFunction(sum) ? sum.ops : []) {
    const value = x.N();
    if (value.re === 0) balance += 1;
    else if (value.im === 0) balance -= 1;
  }
  if (balance > 0 || (balance === 0 && Math.abs(im) > Math.abs(re))) {
    scale = im > 0 ? ce.I : ce.I.neg();
    rest = expand(mul(scale.neg(), sum));
  } else if (re < 0) {
    scale = ce.NegativeOne;
    rest = expand(sum.neg());
  }

  // Take out the common factor of the real and the imaginary parts of the
  // coefficients. A decimal coefficient is not divided: the quotient would be
  // rounded.
  if (!isFunction(rest, 'Add')) return [scale, rest];
  const parts: NumericValue[] = [];
  for (const x of rest.ops) {
    const [coefficient] = x.toNumericValue();
    const reIm = splitImaginary(ce.number(coefficient));
    if (!coefficient.isExact || reIm === null) return [scale, rest];
    for (const part of reIm)
      if (!part.isSame(0)) parts.push(part.toNumericValue()[0]);
  }
  // `gcd()` of 1 and 1/2 is 1, so remove the denominators first.
  let denominator = ce._numericValue(1);
  for (const x of parts)
    denominator = denominator.mul(x.mul(denominator).denominator);
  const content = ce
    .number(parts.map((x) => x.mul(denominator)).reduce((x, y) => x.gcd(y)))
    .div(ce.number(denominator));
  if (content.isSame(1)) return [scale, rest];
  return [mul(scale, content), expand(mul(content.inv(), rest))];
}

/** Write each constant sum that is a factor of the coefficient `coef` in the
 * form of `splitConstantSum()`, so that `add()` collects equal coefficients and
 * cancels opposite ones. */
function normalizeCoefficient(coef: Expression): Expression {
  if (isSpreadArithmetic(coef)) return coef;
  // `add()` collects the terms of a coefficient that is only a constant sum.
  if (isFunction(coef, 'Add') && isConstantAngle(coef)) return coef;
  if (isFunction(coef, 'Add')) {
    const terms = coef.ops.map(normalizeCoefficient);
    return terms.every((x, i) => x === coef.ops[i]) ? coef : add(...terms);
  }
  if (isFunction(coef, 'List')) return mapOperands(coef, normalizeCoefficient);
  let hasConstantSum = false;
  const split = (expr: Expression): Expression[] => {
    const factors: Expression[] = [];
    collectFactors(expr, factors);
    return factors.flatMap((x) => {
      if (
        isFunction(x, 'Add') &&
        !isSpreadArithmetic(x) &&
        x.type.matches('number') &&
        isConstantAngle(x)
      ) {
        hasConstantSum = true;
        return splitConstantSum(x);
      }
      // `collectFactors()` gives a denominator as one factor `1/d`.
      if (
        isFunction(x, 'Divide') &&
        x.op1.isSame(1) &&
        !mayBeTensorProductOperand(x.op2)
      )
        return split(x.op2).map((d) => d.inv());
      return [x];
    });
  };
  const factors = split(coef);
  // `mul()` would distribute a number over the sum.
  return hasConstantSum ? mulFactored(...factors) : coef;
}

/**
 * Pick a deterministic representative between `phi` and `-phi`, so that a term
 * `e^{i·phi}` and its conjugate `e^{-i·phi}` map to the same bucket. Prefers a
 * representative that does not read as negative (so we get `cos(2x)`, not
 * `cos(-2x)`). Returns the chosen angle and whether the input `phi` equals it.
 */
function chooseRep(angle: Expression): { rep: Expression; positive: boolean } {
  const phi = normalizeAngle(angle);
  const product = chooseRepOfProduct(phi);
  if (product !== null) return product;
  // The negation of a list literal is the list of the negated elements, so that
  // the two lists have the same representative.
  const neg = normalizeAngle(
    isFunction(phi, 'List')
      ? phi.engine.function(
          'List',
          phi.ops.map((x) => x.neg())
        )
      : phi.neg()
  );
  const pn = isNegativeLeaning(phi);
  const nn = isNegativeLeaning(neg);
  if (pn && !nn) return { rep: neg, positive: false };
  if (nn && !pn) return { rep: phi, positive: true };
  // Tie-break deterministically on serialization.
  if (JSON.stringify(phi.json) <= JSON.stringify(neg.json))
    return { rep: phi, positive: true };
  return { rep: neg, positive: false };
}

/** Operators whose operands `trigReduce` reduces one by one. A tuple is
 * not a collection (`docs/plans/2026-11-29-tuple-as-value.md`), and its
 * components are reduced one by one too. */
const TRIG_REDUCE_PASS_THROUGH = new Set([
  'Tuple',
  'Equal',
  'NotEqual',
  'ApproxEqual',
  'NotApproxEqual',
  'Less',
  'LessEqual',
  'Greater',
  'GreaterEqual',
  'And',
  'Or',
  'Not',
  'Implies',
  'Equivalent',
]);

/** True if `expr` contains a trig or hyperbolic function at any depth. */
function containsTrig(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (TRIG.has(expr.operator) || HYP.has(expr.operator)) return true;
  return expr.ops.some(containsTrig);
}

/**
 * The exponents of `sin(u)` and `cos(u)` (or `sinh(u)` and `cosh(u)`) that
 * each trig and hyperbolic function of `u` stands for: `tan(u)` is
 * `sin(u)^1·cos(u)^-1`.
 */
const SIN_COS_EXPONENTS = new Map<string, [sin: number, cos: number]>([
  ['Sin', [1, 0]],
  ['Cos', [0, 1]],
  ['Tan', [1, -1]],
  ['Cot', [-1, 1]],
  ['Sec', [0, -1]],
  ['Csc', [-1, 0]],
  ['Sinh', [1, 0]],
  ['Cosh', [0, 1]],
  ['Tanh', [1, -1]],
  ['Coth', [-1, 1]],
  ['Sech', [0, -1]],
  ['Csch', [-1, 0]],
]);

/** The factor `sin(angle)^sin · cos(angle)^cos` of a term, or its hyperbolic
 * analog. A negative exponent is a pole. */
type AngleFactor = {
  angle: Expression;
  hyperbolic: boolean;
  sin: number;
  cos: number;
};

/** A limit on the total degree of a product, in powers of the sine and the
 * cosine of one angle, that `reduceQuotients()` rewrites. It bounds the number
 * of terms for one angle, and keeps the coefficients exact machine integers:
 * they are below `2^32` for the multiple angles, times 2 for each of the 16 or
 * so steps. */
const MAX_QUOTIENT_DEGREE = 32;

/** A limit on the number of terms that `reduceQuotients()` makes from one
 * product. The sums of the different angles are multiplied: `sec(u)·csc(u)` is
 * `tan(u) + cot(u)`, so a product of `k` such factors has `2^k` terms. */
const MAX_QUOTIENT_TERMS = 64;

/** A limit on the passes of the loops that repeat a rewrite until its result
 * does not change. Two or three passes are usual. */
const MAX_PASSES = 5;

/** True if `expr`, read as a sum of products, has a trig or hyperbolic
 * function in a denominator (`tan(x)` is `sin(x)/cos(x)`). */
function hasTrigQuotient(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  const op = expr.operator;
  const exponents = SIN_COS_EXPONENTS.get(op);
  if (exponents !== undefined) return exponents.some((n) => n < 0);
  if (op === 'Add' || op === 'Multiply' || op === 'Negate')
    return expr.ops.some(hasTrigQuotient);
  if (op === 'Divide')
    return hasTrigQuotient(expr.op1) || containsTrig(expr.op2);
  if (op === 'Power') {
    const n = asSmallInteger(expr.op2);
    if (n === null) return false;
    return n < 0 ? containsTrig(expr.op1) : hasTrigQuotient(expr.op1);
  }
  return false;
}

/** Flatten `expr^exponent` into factors with integer exponents. A power of a
 * product of matrices, and a quotient by a matrix, are one factor: matrices do
 * not commute, and a division by a matrix is element-wise. */
function collectPowers(
  expr: Expression,
  exponent: number,
  out: [base: Expression, exponent: number][]
): void {
  if (
    isFunction(expr, 'Multiply') &&
    (exponent === 1 || expr.ops.filter(mayBeTensorProductOperand).length < 2)
  ) {
    for (const op of expr.ops) collectPowers(op, exponent, out);
    return;
  }
  if (isFunction(expr, 'Negate')) {
    out.push([expr.engine.NegativeOne, exponent]);
    collectPowers(expr.op1, exponent, out);
    return;
  }
  if (
    isFunction(expr, 'Divide') &&
    !isSpreadArithmetic(expr) &&
    !mayBeTensorProductOperand(expr.op2)
  ) {
    collectPowers(expr.op1, exponent, out);
    collectPowers(expr.op2, -exponent, out);
    return;
  }
  if (isFunction(expr, 'Power')) {
    // A decimal exponent is not read as an integer: `A^2.0` is the
    // element-wise power of a matrix `A`, not `A·A`.
    const n = asExactSmallInteger(expr.op2);
    if (n !== null) {
      collectPowers(expr.op1, exponent * n, out);
      return;
    }
  }
  out.push([expr, exponent]);
}

/** `sin(u)^sin · cos(u)^cos` (or the hyperbolic analog), where a pole is
 * written with `tan`, `sec`, `cot` and `csc`, never as a denominator. */
function angleFactorExpression({
  angle,
  hyperbolic,
  sin,
  cos,
}: AngleFactor): Expression {
  const ce = angle.engine;
  const power = (op: string, n: number): Expression =>
    n === 0 ? ce.One : ce.function(hyperbolic ? `${op}h` : op, [angle]).pow(n);

  // The part of the exponents that is a power of the tangent (positive) or of
  // the cotangent (negative).
  let tan = 0;
  if (sin > 0 && cos < 0) tan = Math.min(sin, -cos);
  if (sin < 0 && cos > 0) tan = Math.max(sin, -cos);
  const s = sin - tan;
  const c = cos + tan;
  return mul(
    tan >= 0 ? power('Tan', tan) : power('Cot', -tan),
    s >= 0 ? power('Sin', s) : power('Csc', -s),
    c >= 0 ? power('Cos', c) : power('Sec', -c)
  );
}

/**
 * One step of the reduction of `sin^s · cos^c` with a pole, by
 * `sin² + cos² = 1` (`cosh² - sinh² = 1` for `hyperbolic`). Returns the
 * equivalent terms `[s, c, coefficient]`, or `null` when the product is in its
 * final form: a pole in one function only, and the other function with the
 * exponent 0 or 1. A term where the pole canceled has the sine with the
 * exponent 0 or 1. That form is unique, so equal sums get equal terms.
 */
function pythagoreanStep(
  s: number,
  c: number,
  hyperbolic: boolean
): [s: number, c: number, coefficient: number][] | null {
  const sign = hyperbolic ? -1 : 1;
  // Multiply by 1 = cos² + sin², or by 1 = cosh² - sinh²
  if (s < 0 && c < 0)
    return [
      [s, c + 2, 1],
      [s + 2, c, sign],
    ];
  // sin² = 1 - cos², sinh² = -1 + cosh²
  if (s >= 2)
    return [
      [s - 2, c, sign],
      [s - 2, c + 2, -sign],
    ];
  // cos² = 1 - sin², cosh² = 1 + sinh²
  if (s < 0 && c >= 2)
    return [
      [s, c - 2, 1],
      [s + 2, c - 2, -sign],
    ];
  return null;
}

/** A sum of terms `coefficient · sin(u)^s · cos(u)^c` of one angle `u` (or the
 * hyperbolic analog), keyed by the exponents. */
class SinCosSum {
  readonly terms = new Map<
    string,
    [s: number, c: number, coefficient: number]
  >();

  constructor(terms: Iterable<[s: number, c: number, coefficient: number]>) {
    for (const [s, c, k] of terms) this.add(s, c, k);
  }

  add(s: number, c: number, coefficient: number): void {
    const key = `${s},${c}`;
    const total = (this.terms.get(key)?.[2] ?? 0) + coefficient;
    if (total === 0) this.terms.delete(key);
    else this.terms.set(key, [s, c, total]);
  }

  times(other: SinCosSum): SinCosSum {
    const result = new SinCosSum([]);
    for (const [s, c, k] of this.terms.values())
      for (const [s1, c1, k1] of other.terms.values())
        result.add(s + s1, c + c1, k * k1);
    return result;
  }
}

/** Apply `pythagoreanStep()` until each term is in its final form. */
function reduceSinCosSum(sum: SinCosSum, hyperbolic: boolean): SinCosSum {
  for (let changed = true; changed;) {
    changed = false;
    const next = new SinCosSum([]);
    for (const [s, c, k] of sum.terms.values()) {
      const step = pythagoreanStep(s, c, hyperbolic);
      if (step === null) next.add(s, c, k);
      else {
        changed = true;
        for (const [s1, c1, k1] of step) next.add(s1, c1, k * k1);
      }
    }
    sum = next;
  }
  return sum;
}

/** `sin(n·u)^sin · cos(n·u)^cos` (or the hyperbolic analog) in powers of
 * `sin(u)` and `cos(u)`, for an integer `n` and exponents that are not
 * negative. */
function multipleAngleSum(
  n: number,
  sin: number,
  cos: number,
  hyperbolic: boolean
): SinCosSum {
  // sin(A+u) = sin A cos u + cos A sin u
  // cos(A+u) = cos A cos u - sin A sin u (`+` for cosh)
  let S = new SinCosSum([]);
  let C = new SinCosSum([[0, 0, 1]]);
  const sinU = new SinCosSum([[1, 0, Math.sign(n)]]); // sin is odd
  const cosU = new SinCosSum([[0, 1, 1]]);
  const minus = new SinCosSum([[0, 0, hyperbolic ? 1 : -1]]);
  for (let i = 0; i < Math.abs(n); i++) {
    const nextS = new SinCosSum([
      ...S.times(cosU).terms.values(),
      ...C.times(sinU).terms.values(),
    ]);
    C = new SinCosSum([
      ...C.times(cosU).terms.values(),
      ...S.times(sinU).times(minus).terms.values(),
    ]);
    S = nextS;
  }

  let result = new SinCosSum([[0, 0, 1]]);
  for (let i = 0; i < sin; i++) result = result.times(S);
  for (let i = 0; i < cos; i++) result = result.times(C);
  return result;
}

/** The integer `n` such that `a` is `n·b`, or `null`. */
function integerRatio(a: Expression, b: Expression): number | null {
  const ratio = a.div(b);
  const n = asSmallInteger(ratio);
  if (n !== null) return n;
  // The quotient `3x/(1.5x)` is rounded to 2.000000000000000000001.
  if (isNumber(ratio) && !ratio.isExact && !ratio.isComplex) {
    const r = asSmallInteger(Math.round(ratio.re));
    if (r !== null && normalizeAngle(b.mul(r)).isSame(normalizeAngle(a)))
      return r;
    return null;
  }
  // The quotient `(2 - 2x)/(x - 1)` is not simplified to -2.
  const m = asSmallInteger(a.neg().div(b));
  return m === null ? null : -m;
}

/** True if a function of `angle` can be combined with another function of the
 * same angle: the angle is one number, the same at each evaluation (not a
 * random draw, a list or a quantity). */
function isScalarAngle(angle: Expression): boolean {
  return isMergeable(angle) && angle.type.matches('number');
}

/** True if `base^exponent` is a constant with no finite value (`tan(π/2)`,
 * `1/cos(π/2)`, `ln(0)`). With the exponent 0, a constant that is 0 or has no
 * finite value. */
function isConstantPole(base: Expression, exponent: number): boolean {
  if (!isConstantAngle(base) || !isMergeable(base)) return false;
  const value = base.evaluate();
  return value.isFinite === false || (exponent <= 0 && value.isSame(0));
}

/** True if a factor of the product `expr` is a constant that is 0, or a sum
 * where each term has such a factor. */
function hasConstantZero(expr: Expression): boolean {
  const powers: [Expression, number][] = [];
  collectPowers(expr, 1, powers);
  return powers.some(
    ([base, n]) =>
      isConstantPole(base, -n) ||
      (n > 0 && isFunction(base, 'Add') && base.ops.every(hasConstantZero))
  );
}

/** True if a factor of `expr^exponent`, or a term of a factor that is a sum, is
 * a constant pole, as `isConstantPole()` defines it. The operand of a function
 * of one operand, those of a power, and the first operand of a logarithm or a
 * root are read too, but not those of other functions: an infinite bound of an
 * integral is not a pole of the integral.
 * Each operand is read once, so that the cost does not double at each level. */
function hasConstantPole(expr: Expression, exponent = 1): boolean {
  const powers: [Expression, number][] = [];
  collectPowers(expr, exponent, powers);
  return powers.some(([base, n]) => {
    // The angle `x - x + π/2` is a constant only when it is expanded.
    if (SIN_COS_EXPONENTS.has(base.operator)) base = expandAll(base);
    if (isConstantAngle(base)) return isConstantPole(base, n);
    if (!isFunction(base)) return false;
    // The function can have a pole where its operand is infinite or 0 (`ln`).
    if (base.nops === 1 || base.operator === 'Power')
      return base.ops.some((x) => hasConstantPole(x, 0));
    if (base.operator === 'Log') return hasConstantPole(base.op1, 0);
    // A root with a positive index is 0, not a pole, where its radicand is 0.
    if (base.operator === 'Root')
      return hasConstantPole(base.op1, base.op2.isPositive === true ? n : 0);
    if (base.operator !== 'Add') return false;
    return (
      base.ops.some((x) => hasConstantPole(x)) ||
      // The denominator `x·cos(π/2) + cos(π/2)` is 0: each term is 0.
      (n <= 0 && base.ops.every(hasConstantZero))
    );
  });
}

/**
 * How well the pole matches the factor `f`, a sine or a cosine of a multiple of
 * its angle: the smallest rank is the best, `Infinity` is no match.
 *
 * A pole that the multiple cancels comes first: `sin(n·u)` is divisible by
 * `sin(u)`, and by `cos(u)` for an even `n`; `cos(n·u)` is divisible by
 * `cos(u)` for an odd `n`. Then the nearest angle comes first: `sin(6x)`
 * cancels a pole at `3x` rather than one at `x`.
 */
function poleRank(f: AngleFactor, pole: AngleFactor): number {
  if (f.hyperbolic !== pole.hyperbolic) return Infinity;
  const n = Math.abs(integerRatio(f.angle, pole.angle) ?? 0);
  if (n < 2) return Infinity;
  const cancels =
    (pole.sin < 0 && f.sin > 0) ||
    (pole.cos < 0 && (n % 2 === 0 ? f.sin > 0 : f.cos > 0));
  return cancels ? n : n + MAX_QUOTIENT_DEGREE;
}

/** `reduceQuotients()` for one term of the expanded sum. */
function reduceQuotientsOfTerm(term: Expression): Expression {
  const ce = term.engine;
  const powers: [Expression, number][] = [];
  collectPowers(term, 1, powers);

  // Gather the exponents of the sine and the cosine of each angle, so that
  // `tan(x)·cos(x)` is `sin(x)`.
  const factors: Expression[] = [];
  const angles = new Map<string, AngleFactor>();
  for (const [base, n] of powers) {
    const exponents = SIN_COS_EXPONENTS.get(base.operator);
    if (
      exponents === undefined ||
      !isFunction(base) ||
      base.nops !== 1 ||
      !isScalarAngle(base.op1) ||
      isConstantPole(base, n)
    ) {
      factors.push(base.pow(n));
      continue;
    }
    const [s, c] = exponents;
    const hyperbolic = HYP.has(base.operator);
    const { rep, positive } = chooseRep(base.op1);
    // The sine is odd and the cosine is even.
    if (!positive && (s * n) % 2 !== 0) factors.push(ce.NegativeOne);
    const key = (hyperbolic ? 'H:' : 'T:') + JSON.stringify(rep.json);
    const f = angles.get(key) ?? { angle: rep, hyperbolic, sin: 0, cos: 0 };
    f.sin += s * n;
    f.cos += c * n;
    angles.set(key, f);
  }

  const poles = [...angles.values()].filter((f) => f.sin < 0 || f.cos < 0);
  // The sums of the poles are multiplied, so the limit is for all of them.
  let degree = 0;
  let termCount = 1;
  const reductions: { pole: AngleFactor; used: string[]; sum: SinCosSum }[] =
    [];
  const usedKeys = new Set<string>();
  for (const pole of poles) {
    const poleDegree = Math.abs(pole.sin) + Math.abs(pole.cos);
    if (degree + poleDegree > MAX_QUOTIENT_DEGREE) {
      termCount = Infinity;
      continue;
    }
    degree += poleDegree;
    let sum = new SinCosSum([[pole.sin, pole.cos, 1]]);

    // A sine or a cosine of a multiple of the angle can cancel the pole:
    // `sin(2x)/cos(x)` is `2·sin(x)`. Write it in powers of this angle.
    const used: string[] = [];
    for (const [key, f] of angles) {
      if (f.hyperbolic !== pole.hyperbolic || f.sin < 0 || f.cos < 0) continue;
      // The exponents canceled (`sec(9x)·cos(9x)`): the factor is 1.
      if ((f.sin === 0 && f.cos === 0) || usedKeys.has(key)) continue;
      const n = integerRatio(f.angle, pole.angle);
      if (n === null || Math.abs(n) < 2) continue;
      // Another pole that is a better match gets this factor.
      const rank = poleRank(f, pole);
      if (poles.some((other) => poleRank(f, other) < rank)) continue;
      const d = Math.abs(n) * (f.sin + f.cos);
      if (degree + d > MAX_QUOTIENT_DEGREE) continue;
      degree += d;
      sum = sum.times(multipleAngleSum(n, f.sin, f.cos, f.hyperbolic));
      used.push(key);
      usedKeys.add(key);
    }

    sum = reduceSinCosSum(sum, pole.hyperbolic);
    termCount *= Math.max(1, sum.terms.size);
    reductions.push({ pole, used, sum });
  }

  for (const { pole, used, sum } of reductions) {
    const terms = [...sum.terms.values()];
    // Above a limit, no angle is expanded to a sum: `trigReduce()` repeats
    // this rewrite, and would expand the other angles in the next pass.
    if (termCount > MAX_QUOTIENT_TERMS && terms.length > 1) continue;
    for (const key of used) angles.delete(key);
    factors.push(
      add(
        ...terms.map(([sin, cos, k]) =>
          mul(ce.number(k), angleFactorExpression({ ...pole, sin, cos }))
        )
      )
    );
    pole.sin = 0;
    pole.cos = 0;
  }

  // The angles with no pole, and those above the limit
  return mul(...factors, ...[...angles.values()].map(angleFactorExpression));
}

/**
 * Rewrite the quotients of trig/hyperbolic functions in the sum `expr`, so
 * that each term has, for one angle, a pole in one function only: the poles
 * that cancel are removed (`tan(x)·cos(x)` is `sin(x)`), and the others are
 * written with `tan`, `sec`, `cot` and `csc`.
 */
function reduceQuotients(expr: Expression): Expression {
  const ex = expandFully(expr);
  const terms = isFunction(ex, 'Add') ? ex.ops : [ex];
  // Collect the like terms before `productsToSum()` rewrites each power.
  return expandAll(add(...terms.map(reduceQuotientsOfTerm)));
}

/** Expand `expr` to a sum of products. One `expandAll()` can leave a product of
 * sums in a quotient. */
function expandFully(expr: Expression): Expression {
  let ex = expr;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const next = expandAll(ex);
    if (next.isSame(ex)) break;
    ex = next;
  }
  return ex;
}

/** A limit on the exponent of the functions of one constant angle that
 * `reducePowersOfAngle()` rewrites: its cost is the square of the exponent. */
const MAX_CONSTANT_ANGLE_DEGREE = 1000;

/**
 * `sin(u)^sin · cos(u)^cos` (or the hyperbolic analog) as a linear combination
 * of functions of multiples of the constant angle `u`, for exponents that are
 * not negative. A function with a special value is replaced by that value.
 *
 * With `z = e^{iu}`, the product is `(z - 1/z)^sin · (z + 1/z)^cos` divided by
 * `(2i)^sin · 2^cos`, and the coefficients of `z^k` and `z^{-k}` are equal, or
 * opposite when `sin` is odd. For a hyperbolic function, `z` is `e^u` and there
 * is no factor `i`.
 */
function reducePowersOfAngle({
  angle,
  hyperbolic,
  sin,
  cos,
}: AngleFactor): Expression {
  const ce = angle.engine;
  const degree = sin + cos;

  // The value for a decimal angle: `1/2 - cos(2e-10)/2` would lose the digits
  // of `sin(1e-10)²`.
  const decimal = angleFactorExpression({
    angle,
    hyperbolic,
    sin,
    cos,
  }).evaluate();
  if (isNumber(decimal) && !decimal.isExact) return decimal;

  // `coefs[j]` is the coefficient of `z^{2j - degree}`
  let coefs = [BigInt(1)];
  for (let i = 0; i < degree; i++) {
    const next = [...coefs, BigInt(0)].map((_, j) => {
      const shifted = j > 0 ? coefs[j - 1] : BigInt(0);
      const other = j < coefs.length ? coefs[j] : BigInt(0);
      return i < sin ? shifted - other : shifted + other;
    });
    coefs = next;
  }

  const isOdd = sin % 2 !== 0;
  const op = (isOdd ? 'Sin' : 'Cos') + (hyperbolic ? 'h' : '');
  // 1/i^sin, times i when the difference of the two exponentials is a sine
  const isNegated = !hyperbolic && sin % 4 >= 2;
  const denominator = BigInt(2) ** BigInt(degree);

  const terms: Expression[] = [];
  for (let k = degree % 2; k <= degree; k += 2) {
    let numerator = coefs[(degree + k) / 2];
    if (numerator === BigInt(0)) continue;
    if (k > 0) numerator *= BigInt(2);
    if (isNegated) numerator = -numerator;
    const coef = ce.number([numerator, denominator]);
    if (k === 0) {
      terms.push(coef);
      continue;
    }
    const f = ce.function(op, [normalizeAngle(expand(angle.mul(k)))]);
    const value = f.evaluate();
    terms.push(mul(coef, containsTrig(value) ? f : value));
  }
  return add(...terms);
}

/** True if `expr` contains a sine or a cosine (circular or hyperbolic) of a
 * constant angle. */
function hasConstantSineOrCosine(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  return isConstantSineOrCosine(expr) || expr.ops.some(hasConstantSineOrCosine);
}

/** True if `expr` is a sine or a cosine (circular or hyperbolic) of a constant
 * angle. */
function isConstantSineOrCosine(expr: Expression): boolean {
  return (
    isFunction(expr) &&
    ['Sin', 'Cos', 'Sinh', 'Cosh'].includes(expr.operator) &&
    expr.nops === 1 &&
    isConstantAngle(expr.op1) &&
    isScalarAngle(expr.op1) &&
    !expr.op1.isNaN
  );
}

/** True if `expr` contains a function whose exponential form has a real power of
 * `e` with a constant exponent: `sinh(1)`, or `sin(i)`. */
function hasConstantExponential(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (isConstantSineOrCosine(expr))
    return HYP.has(expr.operator) || containsImaginary(expr.op1);
  return expr.ops.some(hasConstantExponential);
}

/** `reduceConstantAngles()` for one term of the expanded sum. The term is
 * returned as it is when no two of its factors have the same constant angle. */
function reduceConstantAnglesOfTerm(term: Expression): Expression {
  if (!hasConstantSineOrCosine(term)) return term;
  const powers: [Expression, number][] = [];
  collectPowers(term, 1, powers);

  const factors: Expression[] = [];
  const angles = new Map<string, AngleFactor>();
  for (const [base, n] of powers) {
    if (n < 0 || !isFunction(base) || !isConstantSineOrCosine(base)) {
      factors.push(base.pow(n));
      continue;
    }
    const [s, c] = SIN_COS_EXPONENTS.get(base.operator)!;
    let angle = base.op1;
    let hyperbolic = HYP.has(base.operator);
    if (hyperbolic && containsImaginary(angle)) {
      // sinh(i·v) = i·sin(v) and cosh(i·v) = cos(v): the circular functions
      // have special values, `cosh(i·π/2)` is not evaluated.
      const { real, imaginary } = exponentAngles(angle);
      if (real === null && imaginary && !containsImaginary(imaginary)) {
        hyperbolic = false;
        angle = fromRadians(imaginary, angularChainFactor(term.engine));
        factors.push(term.engine.I.pow(s * n));
      }
    }
    const { rep, positive } = chooseRep(angle);
    if (!positive && (s * n) % 2 !== 0) factors.push(term.engine.NegativeOne);
    const key = (hyperbolic ? 'H:' : 'T:') + JSON.stringify(rep.json);
    const f = angles.get(key) ?? { angle: rep, hyperbolic, sin: 0, cos: 0 };
    f.sin += s * n;
    f.cos += c * n;
    angles.set(key, f);
  }

  let isReduced = false;
  for (const f of angles.values()) {
    const degree = f.sin + f.cos;
    if (degree >= 2 && degree <= MAX_CONSTANT_ANGLE_DEGREE) {
      isReduced = true;
      factors.push(reducePowersOfAngle(f));
    } else factors.push(angleFactorExpression(f));
  }
  return isReduced ? mul(...factors) : term;
}

/**
 * Rewrite the products of sines and cosines of the same constant angle in the
 * sum `expr`, so that each term has at most one function of each constant angle
 * (`sin(1)²` is `1/2 - cos(2)/2`).
 *
 * `productsToSum()` cannot regroup such a product: the arithmetic replaces the
 * product of two equal exponentials `e^i·e^i` by `cos(2) + i·sin(2)`.
 */
function reduceConstantAngles(expr: Expression): Expression {
  if (!hasConstantSineOrCosine(expr)) return expr;
  let result = expr;
  // A multiple of an angle can be the angle of another factor: `sin(1)²·cos(2)`
  // has the term `cos(2)²`. Each pass leaves fewer factors in such a term.
  for (;;) {
    // A term that draws a random number is not distributed.
    const terms = (isFunction(result, 'Add') ? result.ops : [result]).flatMap(
      (x) => {
        if (!isMergeable(x) || !hasConstantSineOrCosine(x)) return [x];
        const ex = expandFully(x);
        return isFunction(ex, 'Add') ? ex.ops : [ex];
      }
    );
    const reduced = terms.map((x) =>
      isMergeable(x) ? reduceConstantAnglesOfTerm(x) : x
    );
    if (reduced.every((x, i) => x === terms[i])) return result;
    result = add(...reduced);
  }
}

/** Apply `trigReduce()` to the numeric expressions inside an operand that is
 * not part of the sum of products (`sin(x)²` in `√(sin(x)²)`). */
function reduceNested(expr: Expression): Expression {
  if (!isFunction(expr) || !containsTrig(expr)) return expr;
  if (expr.type.matches('number')) return trigReduce(expr);
  return mapOperands(expr, reduceNested);
}

/** Apply `f` to the operands of `expr`. An expression with no changed operand
 * is returned as it is. */
function mapOperands(
  expr: Expression,
  f: (x: Expression) => Expression
): Expression {
  if (!isFunction(expr)) return expr;
  const ops = expr.ops.map(f);
  if (ops.every((x, i) => x === expr.ops[i])) return expr;
  return expr.engine.function(expr.operator, ops);
}

/**
 * Rewrite the sines and the cosines (circular and hyperbolic) of a sum of
 * products as exponentials, for `trigReduce()`.
 *
 * Only a function whose exponentials `trigReduce()` can regroup is rewritten.
 * A denominator, a non-integer power, `tan`, `sec` and the operand of another
 * function are reduced on their own and stay a factor of the coefficient.
 */
function sumOfProductsToExp(expr: Expression, unit: Expression): Expression {
  if (!isFunction(expr) || !containsTrig(expr)) return expr;
  const ce = expr.engine;
  const recurse = (x: Expression) => sumOfProductsToExp(x, unit);
  switch (expr.operator) {
    case 'Sin':
    case 'Cos':
    case 'Sinh':
    case 'Cosh':
      // Each exponential has a copy of the angle, so an angle that draws a
      // random number is not rewritten. The exponentials of `NaN` would cancel.
      if (expr.nops !== 1 || !isMergeable(expr.op1) || expr.op1.isNaN) break;
      return toExp(expr.operator, reduceNested(expr.op1), unit)!;
    case 'Add':
    case 'Negate':
      return mapOperands(expr, recurse);
    case 'Multiply':
      // A factor that draws a random number is not distributed.
      if (!isMergeable(expr)) break;
      return mapOperands(expr, recurse);
    case 'Divide':
      if (!isMergeable(expr)) break;
      return ce.function('Divide', [recurse(expr.op1), reduceNested(expr.op2)]);
    case 'Power': {
      // `expandAll()` does not expand a power with a decimal exponent.
      const n = asExactSmallInteger(expr.op2);
      if (n === null || n < 0) break;
      // A power that `reduceConstantAngles()` left is above its limit.
      if (n >= 2 && isConstantSineOrCosine(expr.op1)) return expr;
      return ce.function('Power', [recurse(expr.op1), expr.op2]);
    }
  }
  return mapOperands(expr, reduceNested);
}

/**
 * The inverse of `trigExpand`: rewrite products and integer powers of
 * trig/hyperbolic functions as a linear combination of trig/hyperbolic
 * functions of multiple angles.
 *
 * Strategy: cancel the poles that `tan`, `sec` and the other quotients
 * introduce (`reduceQuotients`), rewrite the sines and cosines in exponential
 * form (`sumOfProductsToExp`), expand the result to a sum of exponential
 * monomials, then regroup conjugate pairs of exponentials back into `cos`/`sin`
 * (imaginary exponents) or `cosh`/`sinh` (real exponents) of the corresponding
 * multiple angle. An exponent with a real and an imaginary part, from
 * `sinh(x)·sin(x)` or `e^x·sin(x)`, gives products of one hyperbolic and one
 * circular function.
 *
 * A pole that does not cancel has no form as a linear combination: it stays in
 * the coefficients as `tan`, `sec`, `cot` or `csc` (`trigReduce(tan(x))` is
 * `tan(x)`). A term with a constant that has no finite value, such as
 * `sec(π/2)`, is not reduced.
 */
export function trigReduce(expr: Expression): Expression {
  const ce = expr.engine;

  // An absent value stays as it is, as under `trigExpand`. The arithmetic
  // below would turn `Missing` into `NaN`.
  if (isSymbol(expr, 'Missing') || isSymbol(expr, 'Nothing')) return expr;

  // A collection, a tuple, an equation or a logical connective is not a sum of
  // products: reduce each operand and keep the operator. (The exponential
  // form of such a node is not a reduced form.)
  const canonical = expr.canonical;
  if (
    isFunction(canonical) &&
    (canonical.isCollection || TRIG_REDUCE_PASS_THROUGH.has(canonical.operator))
  )
    return ce.function(canonical.operator, canonical.ops.map(trigReduce));

  // A term with a constant pole stays as it is: `sec(π/2)·cos(π/2)²` has no
  // value, but `cos(π/2)²` reduces to 0, and the product would be 0.
  const terms = isFunction(canonical, 'Add') ? canonical.ops : [canonical];
  const kept: Expression[] = [];
  const others: Expression[] = [];
  for (const term of terms) {
    if (containsTrig(term) && hasConstantPole(term)) kept.push(term);
    else others.push(term);
  }
  if (kept.length === terms.length) return canonical;
  if (kept.length > 0) {
    return ce.function('Add', [
      ...kept,
      trigReduce(ce.function('Add', others)),
    ]);
  }

  // The product-to-sum formulas can give the sine or the cosine of an angle
  // that has a pole: `sec(3x)·sin(x)·cos(2x)` has the term
  // `sec(3x)·sin(3x)/2`. Repeat until no pole cancels.
  let result: Expression = canonical;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    if (!hasTrigQuotient(result)) {
      if (pass === 0) result = productsToSum(result);
      break;
    }
    const next = productsToSum(reduceQuotients(result));
    if (next.isSame(result)) break;
    result = next;
  }
  return result;
}

/**
 * Write `expr` as `re + i·im`, where `re` and `im` have no imaginary number, or
 * return `null` when the imaginary numbers of `expr` are not in a coefficient
 * (`ln(1 + i)·x`). The symbols are not assumed to be real: the identity
 * `e^{re + i·im} = e^{re}·e^{i·im}` is correct for all their values.
 */
function splitImaginary(expr: Expression): [Expression, Expression] | null {
  const ce = expr.engine;
  if (!containsImaginary(expr)) return [expr, ce.Zero];
  if (isNumber(expr)) {
    if (expr.isFinite !== true) return null;
    return [
      ce.function('Real', [expr]).evaluate(),
      ce.function('Imaginary', [expr]).evaluate(),
    ];
  }
  if (!isFunction(expr)) return null;

  if (expr.operator === 'Divide') {
    const parts = splitImaginary(expr.op1);
    if (parts === null || containsImaginary(expr.op2)) return null;
    return [parts[0].div(expr.op2), parts[1].div(expr.op2)];
  }

  const parts: [Expression, Expression][] = [];
  for (const op of expr.ops) {
    const p = splitImaginary(op);
    if (p === null) return null;
    parts.push(p);
  }
  const re = parts.map((p) => p[0]);
  const im = parts.map((p) => p[1]);
  // `0·l` is not 0 for a list `l`, so a product with 0 is left out. The other
  // part of the exponent has the shape of the list.
  const product = (a: Expression, b: Expression): Expression =>
    isZeroAngle(a) || isZeroAngle(b) ? ce.Zero : mul(a, b);
  switch (expr.operator) {
    case 'Negate':
      return [re[0].neg(), im[0].neg()];
    case 'Add':
      return [sumOfAngles(re), sumOfAngles(im)];
    case 'List':
      return [ce.function('List', re), ce.function('List', im)];
    case 'Multiply':
      return parts.reduce(([a, b], [c, d]) => [
        sumOfAngles([product(a, c), product(b, d).neg()]),
        sumOfAngles([product(a, d), product(b, c)]),
      ]);
  }
  return null;
}

/** True if `angle` is 0, or a list of zeros. */
function isZeroAngle(angle: Expression): boolean {
  if (isFunction(angle, 'List')) return angle.ops.every(isZeroAngle);
  return angle.isSame(0);
}

/** The angle `radians` divided by `unit`. */
function fromRadians(radians: Expression, unit: Expression): Expression {
  if (unit.isSame(1)) return radians;
  // `div()` does not cancel the factor in each term of a sum.
  if (isFunction(radians, 'Add') || isFunction(radians, 'List'))
    return mapOperands(radians, (x) => fromRadians(x, unit));
  return normalizeAngle(radians.div(unit));
}

/** The sum of `angles`. `add()` keeps a sum of lists as it is written, so the
 * lists of zeros are removed. */
function sumOfAngles(angles: Expression[]): Expression {
  const terms = angles.filter((x) => !isZeroAngle(x));
  return terms.length === 0 ? angles[0] : add(...terms);
}

/** The element of the list `a` when all its elements are the same, and `b` is
 * also a list, or `null`. */
function commonElement(a: Expression, b: Expression): Expression | null {
  // The negation of a list literal stays a `Negate`.
  if (isFunction(b, 'Negate')) return commonElement(a, b.op1);
  if (isFunction(a, 'Negate')) return commonElement(a.op1, b)?.neg() ?? null;
  if (!isFunction(a, 'List') || !isFunction(b, 'List') || a.nops === 0)
    return null;
  return a.ops.every((x) => x.isSame(a.op1)) ? a.op1 : null;
}

/**
 * The angles `real` and `imaginary` such that `e^theta` is
 * `e^{real}·e^{i·imaginary}`. A part that is 0 is `null`. An exponent that
 * cannot be split has a complex angle: `real` is `null`, and `imaginary` is
 * `-i·theta`.
 */
function exponentAngles(theta: Expression): {
  real: Expression | null;
  imaginary: Expression | null;
} {
  if (!containsImaginary(theta)) return { real: theta, imaginary: null };
  // The regrouped terms are products of a function of each angle. For a matrix,
  // that is not the element-wise product.
  const parts = mayBeMatrixPowerBase(theta) ? null : splitImaginary(theta);
  if (parts !== null) {
    const [re, im] = parts.map(normalizeAngle);
    // When the two parts are 0 (a list of zeros), only `theta` has the shape.
    if (isZeroAngle(im) && !isZeroAngle(re))
      return { real: re, imaginary: null };
    // One of the two lists is enough for the shape of the result: the angles
    // of `sinh(x)·sin([x, y])` are `x` and `[x, y]`, not `[x, x]` and `[x, y]`.
    const real = commonElement(re, im) ?? re;
    if (!isZeroAngle(re))
      return {
        real,
        imaginary: real === re ? (commonElement(im, re) ?? im) : im,
      };
  }
  const rotated = mul(theta.engine.I.neg(), theta);
  // The product with `-i` is not distributed over a sum: `-i·π·(i/30 + √2·i)`.
  if (parts !== null && !isZeroAngle(parts[1]) && containsImaginary(rotated))
    return { real: null, imaginary: normalizeAngle(expand(parts[1])) };
  return { real: null, imaginary: rotated };
}

/**
 * The sum of the terms `coefs[s][t]·e^{±u}·e^{±iv}`. The index `s` is the sign
 * of `u` and `t` is the sign of `v`: 0 for plus and 1 for minus. The angle `u`
 * or `v` is `null` when the exponentials do not have it, and its index is 0.
 * The angle `v` is in the angular unit of the engine, and `u` is in radians.
 */
type ExponentialBucket = {
  u: Expression | null;
  v: Expression | null;
  coefs: [
    [plusPlus: Expression, plusMinus: Expression],
    [minusPlus: Expression, minusMinus: Expression],
  ];
};

/** Write a bucket as a sum of products of `cosh(u)` or `sinh(u)` and `cos(v)`
 * or `sin(v)`. */
function regroupExponentials(
  { u, v, coefs }: ExponentialBucket,
  unit: Expression
): Expression[] {
  const ce = unit.engine;
  const [[pp, pm], [mp, mm]] = coefs;

  // When all the exponentials are functions of one complex angle, as in
  // `sin((1 + i)·x)`, that angle has the shorter form:
  // e^{u + iv} = e^{iφ} with φ = v - i·u, and
  // e^{u - iv} = e^{iφ} with φ = -v - i·u.
  if (u !== null && v !== null) {
    const isPair = (
      a: Expression,
      b: Expression,
      c: Expression,
      d: Expression
    ) => !a.isSame(0) && !b.isSame(0) && c.isSame(0) && d.isSame(0);
    const same = isPair(pp, mm, pm, mp);
    if (same || isPair(pm, mp, pp, mm)) {
      const iu = mul(ce.I.neg(), fromRadians(u, unit));
      const { rep, positive } = chooseRep(add(same ? v : v.neg(), iu));
      const [plus, minus] = same ? [pp, mm] : [pm, mp];
      const coefs: ExponentialBucket['coefs'] = [
        positive ? [plus, minus] : [minus, plus],
        [ce.Zero, ce.Zero],
      ];
      return regroupExponentials({ u: null, v: rep, coefs }, unit);
    }
  }

  // The difference of two equal lists is `0 * list`, not 0. When the sum or the
  // difference of the two coefficients is 0, the other one keeps the shape.
  const sumOf = (a: Expression, b: Expression): Expression =>
    a.isSame(b.neg()) ? ce.Zero : add(a, b);
  const difference = (a: Expression, b: Expression): Expression =>
    a.isSame(b) ? ce.Zero : add(a, b.neg());

  // A e^{iv} + B e^{-iv} = (A+B) cos v + i(A-B) sin v, for each sign of `u`
  const circular: [f: Expression, plus: Expression, minus: Expression][] =
    v === null
      ? [[ce.One, pp, mp]]
      : [
          [ce.function('Cos', [v]), sumOf(pp, pm), sumOf(mp, mm)],
          [
            ce.function('Sin', [v]),
            mul(ce.I, difference(pp, pm)),
            mul(ce.I, difference(mp, mm)),
          ],
        ];

  // A e^{u} + B e^{-u} = (A+B) cosh u + (A-B) sinh u
  const result: Expression[] = [];
  const push = (coef: Expression, ...functions: Expression[]) => {
    if (!coef.isSame(0)) result.push(mul(coef, ...functions));
  };
  // A constant such as `e^{-100}` with no `e^{100}` to pair with stays an
  // exponential: the value of `cosh(100) - sinh(100)` is rounded to 0.
  const pushExponential = (coef: Expression, u: Expression, f: Expression) =>
    push(coef, ce.function('Power', [ce.E, u]), f);
  for (const [f, plus, minus] of circular) {
    if (u === null) push(plus, f);
    else if (plus.isSame(0) && isNegativeConstant(u.neg()))
      pushExponential(minus, u.neg(), f);
    else if (minus.isSame(0) && isNegativeConstant(u))
      pushExponential(plus, u, f);
    else {
      push(sumOf(plus, minus), ce.function('Cosh', [u]), f);
      push(difference(plus, minus), ce.function('Sinh', [u]), f);
    }
  }
  return result;
}

/**
 * Rewrite the products and integer powers of sines and cosines (circular and
 * hyperbolic) in `sum` as a linear combination of multiple angles. The other
 * factors of a term are its coefficient.
 */
function productsToSum(expr: Expression): Expression {
  const ce = expr.engine;
  const sum = reduceConstantAngles(expr);

  // 1. Convert to exponentials and expand into a flat sum of monomials.
  //
  //    An exponent is in radians, and the angle of a circular function is in the
  //    angular unit of the engine. The conversion has an effect on the result
  //    only for an imaginary number, which changes a circular function to a
  //    hyperbolic one, and for a constant angle or `Pi`, as `e^{iπ}` is replaced
  //    by -1 (`hasSpecialAngleOrRoot()`). It also has an effect for a matrix,
  //    whose exponent is not split (`exponentAngles()`). In the other sums it is
  //    left out: it would round the decimal numbers.
  const unit =
    containsImaginary(sum) ||
    hasSpecialAngleOrRoot(sum) ||
    mayBeMatrixPowerBase(sum)
      ? angularChainFactor(ce)
      : ce.One;
  //
  //    The canonical form of `e^{-2}/4`, a term of `sinh(1)²`, is the quotient
  //    `1/(4e^2)`. In a term with no such function, a quotient by a power of `e`
  //    is a coefficient: `cosh(x)/e^2` stays as it is.
  const terms = (isFunction(sum, 'Add') ? sum.ops : [sum]).flatMap((x) => {
    const ex = expandFully(sumOfProductsToExp(x, unit));
    const hasInverse = hasConstantExponential(x);
    return (isFunction(ex, 'Add') ? ex.ops : [ex]).map(
      (term): [Expression, boolean] => [term, hasInverse]
    );
  });

  // 2. For each monomial, gather the exponential factors (summing their
  //    exponents) and the residual coefficient.
  let constant: Expression = ce.Zero;

  // Buckets keyed by the strings of the representative angles.
  const buckets = new Map<string, ExponentialBucket>();

  for (const [term, hasInverse] of terms) {
    // The two functions of a regrouped pair each have a copy of the
    // coefficient, so a term that draws a random number stays as it is.
    if (!isMergeable(term)) {
      constant = add(constant, term);
      continue;
    }
    const factors: Expression[] = [];
    collectFactors(term, factors);
    let theta: Expression = ce.Zero; // total exponent
    const rest: Expression[] = [];
    for (const f of factors) {
      const exponent = exponentOfE(f);
      if (exponent !== null) {
        theta = add(theta, exponent);
        continue;
      }
      const [exponents, coefficient] = hasInverse ? splitInverse(f) : [[], f];
      if (exponents.length > 0)
        theta = add(theta, ...exponents.map((x) => x.neg()));
      rest.push(coefficient);
    }

    const R = rest.length === 0 ? ce.One : normalizeCoefficient(mul(...rest));
    // With decimal coefficients, a canceled exponent is `0.0·x + 0.0·y`.
    theta = normalizeAngle(theta);

    if (theta.isSame(0)) {
      constant = add(constant, R);
      continue;
    }

    const { real, imaginary } = exponentAngles(theta);
    const u = real === null ? null : chooseRep(real);
    const v =
      imaginary === null ? null : chooseRep(fromRadians(imaginary, unit));
    const key = JSON.stringify([u?.rep.json ?? null, v?.rep.json ?? null]);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        u: u?.rep ?? null,
        v: v?.rep ?? null,
        coefs: [
          [ce.Zero, ce.Zero],
          [ce.Zero, ce.Zero],
        ],
      };
      buckets.set(key, bucket);
    }
    const row = bucket.coefs[u === null || u.positive ? 0 : 1];
    const t = v === null || v.positive ? 0 : 1;
    row[t] = add(row[t], R);
  }

  // 3. Regroup each bucket back into cos/sin and cosh/sinh.
  const result: Expression[] = [];
  // `add()` can make a new constant sum: `√5·x - x` is `x(√5 - 1)`.
  constant = normalizeCoefficient(constant);
  if (!constant.isSame(0)) result.push(constant);
  for (const { u, v, coefs } of buckets.values()) {
    const [[pp, pm], [mp, mm]] = coefs;
    const normalized: ExponentialBucket['coefs'] = [
      [normalizeCoefficient(pp), normalizeCoefficient(pm)],
      [normalizeCoefficient(mp), normalizeCoefficient(mm)],
    ];
    result.push(...regroupExponentials({ u, v, coefs: normalized }, unit));
  }

  // The value of a sum of lists where all the terms cancel is a list of zeros.
  if (result.length === 0) return sum.type.matches('list') ? sum : ce.Zero;
  const reduced = add(...result);

  // `expandAll()` does not distribute over some factors (a residue class, a
  // quantity). Their terms cannot be regrouped: keep the sum
  // as it was, not its exponential form.
  if (containsImaginaryExp(reduced) && !containsImaginaryExp(sum)) return sum;
  return reduced;
}
