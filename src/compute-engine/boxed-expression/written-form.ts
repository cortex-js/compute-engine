import type { Expression } from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';
import { factorExpression } from './factor.js';
import { exactRationalExponent } from './numerics.js';
import { isFunction, isNumber, isString, sym } from './type-guards.js';

//
// Tests of the written form of an expression: `IsCollected`, `IsExpanded`,
// `IsFactored` and `IsLowestTerms`.
//
// Each test reads the expression as written: an operand of `Hold`, parsed
// with `form: "raw"` or boxed with `form: "raw"`, as well as a canonical
// expression. A raw expression has the nodes of the parser: `Delimiter` for
// parentheses, `InvisibleOperator` for an implicit product, `Subtract`,
// `Negate` and `Divide`; a canonical expression has `Multiply`, `Add`,
// `Negate`, `Divide` and `Power`, and rational literals. Each test accepts
// both.
//
// The walks visit only the arithmetic operators. Another function (`Sin`,
// `Sqrt` of a sum) is one opaque factor, and its operands are not read,
// except by `IsLowestTerms`, which looks for a fraction anywhere.
//

/** The operator of a call of a library operator, or `undefined`. */
function head(expr: Expression): string | undefined {
  if (!isFunction(expr) || !isLibraryOperator(expr)) return undefined;
  // A juxtaposition can be a call, `f(x + x)` with an undeclared `f`: its
  // operands are then opaque.
  if (expr.operator === 'InvisibleOperator' && isCall(expr)) return undefined;
  return expr.operator;
}

const CALLS = new WeakMap<Expression, boolean>();

/** True if the canonical form of a juxtaposition is a call of a function
 * that is not an arithmetic operator. */
function isCall(expr: Expression): boolean {
  let result = CALLS.get(expr);
  if (result === undefined) {
    const canonical = expr.canonical;
    result =
      isFunction(canonical) &&
      !['Multiply', 'Negate', 'Divide', 'Power', 'Add'].includes(
        canonical.operator
      );
    CALLS.set(expr, result);
  }
  return result;
}

/** The expression inside parentheses: `Delimiter(x)` is `x`. A delimiter
 * that holds several operands (a tuple) is kept. */
function strip(expr: Expression): Expression {
  while (isFunction(expr) && head(expr) === 'Delimiter') {
    const [body, ...rest] = expr.ops;
    if (body === undefined || rest.some((op) => !isString(op))) return expr;
    if (head(body) === 'Sequence') {
      if (!isFunction(body) || body.nops !== 1) return expr;
      expr = body.ops[0];
    } else expr = body;
  }
  return expr;
}

const PRODUCTS = new Set(['Multiply', 'InvisibleOperator']);
const SUMS = new Set(['Add', 'Subtract']);

/** True if the expression (without its parentheses) is a sum of two or more
 * terms, possibly negated: `x + 1`, `a - b`, `-(x + 1)`. */
function isSum(expr: Expression): boolean {
  expr = strip(expr);
  const h = head(expr);
  if (h === 'Negate' && isFunction(expr)) return isSum(expr.ops[0]);
  return h !== undefined && SUMS.has(h) && terms(expr).length > 1;
}

/** The terms of a sum, through `Subtract`, `Negate` of a sum and nested
 * sums. The sign of a term is not kept: no test reads it. */
function terms(expr: Expression): Expression[] {
  expr = strip(expr);
  const h = head(expr);
  if (!isFunction(expr)) return [expr];
  if (h === 'Add' || h === 'Subtract') return expr.ops.flatMap(terms);
  // The same test as `isSum()`, so that `terms(-(-(x + 1)))` reaches the sum
  if (h === 'Negate' && expr.nops === 1 && isSum(expr.ops[0]))
    return terms(expr.ops[0]);
  return [expr];
}

/** The exact rational value of a number literal, of `Negate`, `Divide` or
 * `Rational` of number literals, or `undefined`. */
function literal(expr: Expression): [bigint, bigint] | undefined {
  expr = strip(expr);
  if (isNumber(expr)) {
    const r = exactRationalExponent(expr);
    return r === undefined ? undefined : [BigInt(r[0]), BigInt(r[1])];
  }
  const h = head(expr);
  if (!isFunction(expr)) return undefined;
  if (h === 'Negate' && expr.nops === 1) {
    const r = literal(expr.ops[0]);
    return r === undefined ? undefined : [-r[0], r[1]];
  }
  if ((h === 'Divide' || h === 'Rational') && expr.nops === 2) {
    const n = literal(expr.ops[0]);
    const d = literal(expr.ops[1]);
    if (n === undefined || d === undefined || d[0] === 0n) return undefined;
    return [n[0] * d[1], n[1] * d[0]];
  }
  return undefined;
}

function isLiteral(expr: Expression, value: bigint): boolean {
  const r = literal(expr);
  return r !== undefined && r[0] === value * r[1];
}

/** One factor of a term: a base and an exact exponent. */
type Factor = { base: Expression; exponent: [bigint, bigint] };

/** The factors of a term, through products, quotients, `Negate`, and powers
 * with an integer exponent: `-3x^2/y` is `3`, `x^2`, `y^-1`. A power with
 * another exponent (`x^n`, `(x + 1)^{1/2}`) and a root (`Sqrt(x + 1)`) are
 * one opaque base, whose operands are not read. */
function factorsOf(
  expr: Expression,
  exponent: [bigint, bigint] = [1n, 1n]
): Factor[] {
  expr = strip(expr);
  const h = head(expr);
  if (!isFunction(expr) || h === undefined) return [{ base: expr, exponent }];
  const scaled = (r: [bigint, bigint]): [bigint, bigint] => [
    exponent[0] * r[0],
    exponent[1] * r[1],
  ];
  if (PRODUCTS.has(h)) return expr.ops.flatMap((op) => factorsOf(op, exponent));
  if (h === 'Negate' && expr.nops === 1 && !isSum(expr.ops[0]))
    return factorsOf(expr.ops[0], exponent);
  if (h === 'Divide' && expr.nops === 2)
    return [
      ...factorsOf(expr.ops[0], exponent),
      ...factorsOf(expr.ops[1], [-exponent[0], exponent[1]]),
    ];
  if (h === 'Power' && expr.nops === 2) {
    const r = integerLiteral(expr.ops[1]);
    if (r === undefined) return [{ base: expr, exponent }];
    return factorsOf(expr.ops[0], scaled(r));
  }
  if (h === 'Square' && expr.nops === 1)
    return factorsOf(expr.ops[0], scaled([2n, 1n]));
  return [{ base: expr, exponent }];
}

/** The value of an integer literal, as an exponent, or `undefined`. */
function integerLiteral(expr: Expression): [bigint, bigint] | undefined {
  const r = literal(expr);
  if (r === undefined || r[0] % r[1] !== 0n) return undefined;
  return [r[0] / r[1], 1n];
}

/** A number factor: a number literal, exact or decimal, raised to an integer
 * power. `√2` is not a number factor: `√2·x` and `x` are not like terms. */
function isNumberFactor(f: Factor): boolean {
  if (literal(f.base) !== undefined) return true;
  // A decimal literal, not an exact radical such as the canonical `√2`
  const base = strip(f.base);
  return isNumber(base) && !(base.numericValue instanceof ExactNumericValue);
}

/** A key for the base of a factor: equal for `x + 1` and `1 + x`. */
function baseKey(base: Expression): string {
  const name = sym(base);
  if (name !== undefined) return name;
  const canonical = base.canonical;
  return JSON.stringify(canonical.json);
}

function exponentKey(r: [bigint, bigint]): string {
  const g = gcd(r[0], r[1]) || 1n;
  const sign = r[1] < 0n ? -1n : 1n;
  return `${(sign * r[0]) / g}/${(sign * r[1]) / g}`;
}

function gcd(a: bigint, b: bigint): bigint {
  if (a < 0n) a = -a;
  if (b < 0n) b = -b;
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

/**
 * The monomial part of a term, as a key, or `null` when the term itself is
 * not collected: a base that occurs twice (`x·x`, `x·x^2`), a number
 * factor `0`, or two number factors in the numerator or in the denominator
 * (`2·3x`). `2x^2y` and `-x^2y/3` have the same key.
 */
function monomialKey(term: Expression): string | null {
  const parts = new Map<string, string>();
  let numerators = 0;
  let denominators = 0;
  const factors = factorsOf(term);
  for (const f of factors) {
    if (isNumberFactor(f)) {
      // `0x` is not collected; the expression `0` is
      if (isLiteral(f.base, 0n)) {
        if (factors.length > 1) return null;
        continue;
      }
      // The numerator `1` of a reciprocal (`2·1/x`) is not a coefficient
      if (isLiteral(f.base, 1n)) continue;
      if (f.exponent[0] > 0n) numerators += 1;
      else denominators += 1;
      if (numerators > 1 || denominators > 1) return null;
      continue;
    }
    const key = baseKey(f.base);
    if (parts.has(key)) return null;
    parts.set(key, exponentKey(f.exponent));
  }
  return [...parts]
    .map(([k, e]) => `${k}^${e}`)
    .sort()
    .join('*');
}

/** True if an arithmetic node of the expression has a part that a collected
 * form leaves out: an exponent `1`, a factor `1` or `-1` of a product, a
 * division by `1`, or a term `0` of a sum. */
function hasTrivialPart(expr: Expression): boolean {
  expr = strip(expr);
  const h = head(expr);
  if (!isFunction(expr) || h === undefined) return false;
  if (h === 'Power' && expr.nops === 2 && isLiteral(expr.ops[1], 1n))
    return true;
  // A power with another exponent is opaque, as in `factorsOf()`
  if (h === 'Power' && (expr.nops !== 2 || !integerLiteral(expr.ops[1])))
    return false;
  if (
    PRODUCTS.has(h) &&
    expr.ops.some((op) => isLiteral(op, 1n) || isLiteral(op, -1n))
  )
    return true;
  if (h === 'Divide' && expr.nops === 2 && isLiteral(expr.ops[1], 1n))
    return true;
  if (SUMS.has(h) && terms(expr).some((t) => isLiteral(t, 0n))) return true;
  if (!isArithmetic(h)) return false;
  return expr.ops.some(hasTrivialPart);
}

function isArithmetic(h: string): boolean {
  return (
    SUMS.has(h) ||
    PRODUCTS.has(h) ||
    h === 'Negate' ||
    h === 'Divide' ||
    h === 'Power' ||
    h === 'Square' ||
    h === 'Delimiter'
  );
}

/** The sums of the arithmetic nodes of the expression, the expression
 * first when it is a sum. */
function sums(expr: Expression, result: Expression[] = []): Expression[] {
  expr = strip(expr);
  const h = head(expr);
  if (!isFunction(expr) || h === undefined || !isArithmetic(h)) return result;
  if (h === 'Power' && (expr.nops !== 2 || !integerLiteral(expr.ops[1])))
    return result;
  if (isSum(expr)) {
    result.push(expr);
    for (const t of terms(expr)) sums(t, result);
    return result;
  }
  for (const op of expr.ops) sums(op, result);
  return result;
}

/** The terms of the expression that are not sums, through every arithmetic
 * node: the products whose factors a collected form must not repeat. */
function products(expr: Expression): Expression[] {
  const result: Expression[] = [];
  const visit = (e: Expression) => {
    e = strip(e);
    if (isSum(e)) return terms(e).forEach(visit);
    result.push(e);
    for (const f of factorsOf(e)) if (isSum(f.base)) visit(f.base);
  };
  visit(expr);
  return result;
}

/**
 * True if the expression, as written, has no like terms to collect: no two
 * terms of a sum with the same monomial part (`2x + 3x`, `ab + ba`), no term
 * that repeats a factor (`x·x`) or has two number factors (`2·3x`), and no
 * term `0`, factor `1` or exponent `1`.
 * The sums inside a power or a product (`(x + x)^2`) are read too; the
 * operands of another function are not.
 */
export function isCollected(expr: Expression): boolean {
  if (hasTrivialPart(expr)) return false;
  for (const term of products(expr))
    if (monomialKey(term) === null) return false;
  for (const sum of sums(expr)) {
    const keys = new Set<string>();
    for (const term of terms(sum)) {
      const key = monomialKey(term);
      if (key === null || keys.has(key)) return false;
      keys.add(key);
    }
  }
  return true;
}

/** True if an arithmetic node of the expression is a product or a power
 * that `Expand` would multiply out. */
function hasExpandable(expr: Expression): boolean {
  expr = strip(expr);
  const h = head(expr);
  if (!isFunction(expr) || h === undefined) return false;
  // A sum that is subtracted, `x - (y + 1)`, is multiplied by -1
  if (SUMS.has(h))
    return expr.ops.some(
      (op, i) =>
        (h === 'Subtract' && (i > 0 || expr.nops === 1) && isSum(op)) ||
        hasExpandable(op)
    );
  if (h === 'Negate' && expr.nops === 1)
    return isSum(expr.ops[0]) || hasExpandable(expr.ops[0]);
  if (PRODUCTS.has(h))
    return expr.ops.some((op) => isSum(op) || hasExpandable(op));
  if (h === 'Divide' && expr.nops === 2)
    return (
      isSum(expr.ops[0]) ||
      hasExpandable(expr.ops[0]) ||
      hasExpandable(expr.ops[1])
    );
  if ((h === 'Power' || h === 'Square') && expr.nops >= 1) {
    const n = h === 'Square' ? ([2n, 1n] as [bigint, bigint]) : undefined;
    const r = n ?? (expr.nops === 2 ? literal(expr.ops[1]) : undefined);
    // Another power (`(2(x + 1))^{1/2}`) is opaque, as `Expand` leaves it
    if (r === undefined || r[0] % r[1] !== 0n) return false;
    if (isSum(expr.ops[0]) && r[0] !== -r[1]) return true;
    return hasExpandable(expr.ops[0]);
  }
  return false;
}

/**
 * True if the expression, as written, is a collected sum of terms in which
 * no product has a sum as a factor and no sum is raised to an integer power
 * other than `-1`: `a^2 + 2ab + b^2`, not `(a + b)^2`, `2(x + 1)` or
 * `(x + 1)/2`. A denominator may be a sum (`1/(x + 1)`), as `Expand` leaves
 * it. The operands of another function (`Sin((x + 1)^2)`) are not read.
 */
export function isExpanded(expr: Expression): boolean {
  return !hasExpandable(expr) && isCollected(expr);
}

/** A number with the prime factors of the integer content of a written
 * expression (the gcd of the integer coefficients of its terms), `1` when a
 * coefficient is not an integer. Only the prime factors matter to
 * `isLowestTerms()`, so `3^{65}` counts as `3`. */
function content(expr: Expression): bigint {
  expr = strip(expr);
  const r = literal(expr);
  if (r !== undefined) return r[1] === 1n ? (r[0] < 0n ? -r[0] : r[0]) : 1n;
  const h = head(expr);
  if (!isFunction(expr) || h === undefined) return 1n;
  if (isSum(expr))
    return terms(expr).reduce<bigint>((g, t) => gcd(g, content(t)), 0n);
  if (h === 'Negate' && expr.nops === 1) return content(expr.ops[0]);
  if (PRODUCTS.has(h))
    return expr.ops.reduce<bigint>((c, op) => c * content(op), 1n);
  if (h === 'Square' && expr.nops === 1) return content(expr.ops[0]);
  if (h === 'Power' && expr.nops === 2) {
    const k = integerLiteral(expr.ops[1]);
    return k !== undefined && k[0] >= 1n ? content(expr.ops[0]) : 1n;
  }
  return 1n;
}

/**
 * True if no fraction in the expression, as written, has a numerator and a
 * denominator whose integer coefficients have a common factor: `2/4`,
 * `2x/4`, `(2x + 4)/6` are not in lowest terms. Every subexpression is read,
 * also the operands of a function. A common factor that is not a number
 * (`(x^2 - 1)/(x - 1)`) is not looked for.
 */
export function isLowestTerms(expr: Expression): boolean {
  const h = head(expr);
  if (isFunction(expr) && (h === 'Divide' || h === 'Rational')) {
    if (expr.nops === 2 && gcd(content(expr.ops[0]), content(expr.ops[1])) > 1n)
      return false;
  }
  if (isNumber(expr)) {
    const r = exactRationalExponent(expr);
    if (r !== undefined && gcd(BigInt(r[0]), BigInt(r[1])) > 1n) return false;
  }
  return !isFunction(expr) || expr.ops.every(isLowestTerms);
}

/**
 * The verdict of `Factor` on one written factor: `true` if it is
 * irreducible over the rationals and has no integer content greater than 1
 * (`6x + 4` is `2(3x + 2)`; `x + 1/2` is `(2x + 1)/2`, and its content `1/2`
 * is allowed).
 */
function isIrreducible(factor: Expression): boolean {
  const factored = factorExpression(factor.canonical);
  let count = 0;
  let ok = true;
  const visit = (f: Expression) => {
    const h = head(f);
    if (isFunction(f) && (h === 'Multiply' || h === 'Negate'))
      return f.ops.forEach(visit);
    if (isFunction(f) && h === 'Divide' && f.nops === 2) {
      visit(f.ops[0]);
      if (f.ops[1].unknowns.length > 0) ok = false;
      return;
    }
    if (f.unknowns.length === 0) {
      // A number factor `p/q` with `|p| > 1` is a content to take out.
      const r = literal(f);
      if (r !== undefined) {
        const g = gcd(r[0], r[1]) || 1n;
        if (r[0] / g > 1n || r[0] / g < -1n) ok = false;
      }
      return;
    }
    if (isFunction(f) && h === 'Power') {
      const k = literal(f.ops[1]);
      if (k === undefined || k[0] !== k[1]) ok = false;
    }
    count += 1;
  };
  visit(factored);
  return ok && count === 1;
}

/** True if two irreducible factors are equal up to a number: `x + 1` and
 * `-x - 1`, `sin(x) + 1` and `-sin(x) - 1`. `Factor` of their product is
 * then a number times the square of one base. A product that `Factor` leaves
 * unfactored (`(x + y + 1)(x + y + 2)`, expanded) has no square: its factors
 * are not like. */
function areLike(a: Expression, b: Expression): boolean {
  if (a.isSame(b)) return true;
  const bases: Expression[] = [];
  let square = false;
  const visit = (f: Expression) => {
    const h = head(f);
    if (isFunction(f) && (h === 'Multiply' || h === 'Negate'))
      return f.ops.forEach(visit);
    if (f.unknowns.length === 0) return;
    if (isFunction(f) && h === 'Power' && isLiteral(f.ops[1], 2n)) {
      square = true;
      f = f.ops[0];
    }
    if (!bases.some((base) => base.isSame(f))) bases.push(f);
  };
  visit(factorExpression(a.mul(b)));
  return square && bases.length === 1;
}

/**
 * True if the expression, as written, is a product of factors that are
 * irreducible over the rationals, with like factors written as one power:
 * `(x - 1)(x + 1)`, `2(3x + 2)`, `x^2 + 1`; not `x^2 - 1`, `6x + 4`,
 * `(x + 1)(x + 1)` or `(2x + 2)(x - 1)`. A number factor is allowed. A
 * factor of a quotient is read the same way. The irreducibility is the one
 * of `Factor`, within its work limits.
 */
export function isFactored(expr: Expression): boolean {
  const bases: Expression[] = [];
  for (const f of factorsOf(expr)) {
    let canonical = f.base.canonical;
    if (!canonical.isValid) return false;
    if (canonical.unknowns.length === 0) continue;
    const h = head(canonical);
    if (h === 'Sqrt' || h === 'Root') {
      // `Sqrt(x + 1)`: a factor that is not a polynomial
      bases.push(canonical);
      continue;
    }
    if (
      isFunction(canonical) &&
      h === 'Power' &&
      integerLiteral(canonical.ops[1]) === undefined
    ) {
      // `(x + 1)^n`: the base is the factor. `e^x`, `2^x`, `x^{1/2}`: the
      // power is an opaque factor.
      const base = canonical.ops[0];
      if (
        literal(canonical.ops[1]) !== undefined ||
        base.unknowns.length === 0
      ) {
        bases.push(canonical);
        continue;
      }
      canonical = base;
    }
    if (!isIrreducible(canonical)) return false;
    bases.push(canonical);
  }
  for (let i = 0; i < bases.length; i++)
    for (let j = i + 1; j < bases.length; j++)
      if (areLike(bases[i], bases[j])) return false;
  return true;
}
