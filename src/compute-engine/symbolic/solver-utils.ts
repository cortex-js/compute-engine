import { isFunction, isSymbol } from '../boxed-expression/type-guards.js';
import { isValueDef } from '../boxed-expression/utils.js';
import { isQualifiedName } from '../library-shadowing.js';
import type { Expression } from '../global-types.js';
import {
  recordIntegrationConstant,
  reservedIntegrationNames,
} from '../boxed-expression/arbitrary-constants.js';

export function collectSymbols(
  expr: Expression,
  symbols = new Set<string>()
): Set<string> {
  if (isSymbol(expr)) symbols.add(expr.symbol);
  if (isFunction(expr)) {
    for (const op of expr.ops) collectSymbols(op, symbols);
  }
  return symbols;
}

export function freshSymbolName(
  prefix: string,
  usedSymbols: Set<string>
): string {
  for (let i = 0; ; i++) {
    const name = i === 0 ? prefix : `${prefix}_${i}`;
    if (!usedSymbols.has(name)) return name;
  }
}

/** True when the library defines `name` as a constant (`ExponentialE`, `Pi`).
 * `Nothing`, which an integral with no variable has in the place of the
 * variable, is not one. */
export function isLibraryConstantName(
  ce: Expression['engine'],
  name: string
): boolean {
  if (name === 'Nothing') return false;
  const def = ce._evalContextStack[0]?.lexicalScope.bindings.get(name);
  return isValueDef(def) && def.value.isConstant === true;
}

/** True when `expr` holds a library constant named `name` that is a qualified
 * name (`isQualifiedName()`), such as the base that `Exp` makes. */
export function holdsQualifiedName(expr: Expression, name: string): boolean {
  if (isSymbol(expr, name)) return isQualifiedName(expr);
  return (
    isFunction(expr) &&
    expr.has(name) &&
    expr.ops.some((op) => holdsQualifiedName(op, name))
  );
}

/**
 * `f(body, variable)`, with a new name in place of `variable` in both
 * arguments, and `variable` again in the result. The new name is not a name of
 * `body` or of `other`, an expression that `f` also reads (the point of a limit
 * or of a series). The value is `undefined` when the result binds the new name,
 * so that it cannot be replaced.
 *
 * The code that calls this finds the variable of `body` by its name. When the
 * variable has the name of a library constant (`isLibraryConstantName()`), the
 * body can hold the constant too, and the name does not tell them apart: in
 * `(ExponentialE) |-> Exp(ExponentialE) - Exp(1)`, `Exp` makes the constant
 * (`isQualifiedName()`), which `subs()` does not replace.
 */
export function withVariableRenamed(
  body: Expression,
  variable: string,
  f: (body: Expression, variable: string) => Expression | undefined,
  other?: Expression
): Expression | undefined {
  const ce = body.engine;
  const name = freshSymbolName(
    `${variable}_1`,
    new Set([...body.symbols, ...(other?.symbols ?? [])])
  );
  let result: Expression | undefined;
  ce.pushScope();
  try {
    ce.declare(name, 'unknown');
    result = f(body.subs({ [variable]: ce.symbol(name) }), name);
  } finally {
    ce.popScope();
  }
  result = result?.subs({ [name]: ce.symbol(variable) });
  return result?.has(name) ? undefined : result;
}

/**
 * `count` symbols `c_1`, `c_2`, … for the constants of integration of a
 * `DSolve` or an `RSolve`. A name of `equation` or of an operand of the
 * running operation is skipped, and so is a name that the user declared: its
 * type or its value would reach the constant inside the solver. The name
 * does not choose the index of the constant in the result.
 *
 * The constants are symbols inside the operation, so that the code of the
 * initial conditions can solve for them. The operation replaces each one
 * that is left in its result by an `ArbitraryConstant` call
 * (`withIntegrationConstants()`). The names given are recorded:
 * `integrationConstantNames()` tells them apart from a parameter of the user
 * with the same spelling.
 */
export function integrationConstants(
  equation: Expression,
  count: number
): Expression[] {
  const ce = equation.engine;
  const usedSymbols = collectSymbols(equation);
  const reserved = reservedIntegrationNames(ce);
  const result: Expression[] = [];

  for (let i = 1; result.length < count; i++) {
    const name = `c_${i}`;
    if (usedSymbols.has(name) || reserved?.has(name)) continue;
    if (ce.lookupDefinition(name) !== undefined) continue;
    usedSymbols.add(name);
    recordIntegrationConstant(ce, name);
    result.push(ce.symbol(name));
  }

  return result;
}

export function characteristicPolynomial(
  coefficients: Map<number, Expression>,
  variable: string,
  ce: Expression['engine']
): Expression {
  const root = ce.symbol(variable);
  const terms: Expression[] = [];

  for (const [degree, coefficient] of coefficients) {
    const c = coefficient.simplify();
    if (c.isSame(0)) continue;
    if (degree === 0) terms.push(c);
    else if (degree === 1) terms.push(c.mul(root).simplify());
    else terms.push(c.mul(root.pow(degree)).simplify());
  }

  return terms.length === 0 ? ce.Zero : ce.function('Add', terms).simplify();
}

function isZeroAtRoot(
  expr: Expression,
  variable: string,
  root: Expression
): boolean {
  const value = expr.subs({ [variable]: root }).simplify();
  if (value.isSame(0)) return true;
  const numeric = value.N();
  return Math.hypot(numeric.re, numeric.im) < 1e-8;
}

export function rootMultiplicity(
  polynomial: Expression,
  variable: string,
  root: Expression,
  maxMultiplicity: number
): number {
  const ce = polynomial.engine;
  let multiplicity = 0;
  let derivative = polynomial;

  while (
    multiplicity < maxMultiplicity &&
    isZeroAtRoot(derivative, variable, root)
  ) {
    multiplicity += 1;
    derivative = ce
      .function('D', [derivative, ce.symbol(variable)])
      .evaluate()
      .simplify();
  }

  return multiplicity;
}

export function appendDistinctRoot(
  roots: Expression[],
  root: Expression,
  tolerance = 1e-8
): void {
  const rootValue = root.N();
  if (
    roots.some((other) => {
      if (root.isSame(other)) return true;
      const otherValue = other.N();
      return (
        Math.hypot(rootValue.re - otherValue.re, rootValue.im - otherValue.im) <
        tolerance
      );
    })
  )
    return;

  roots.push(root);
}

export function solutionRecord(
  result:
    | null
    | ReadonlyArray<Expression>
    | Record<string, Expression>
    | Array<Record<string, Expression>>
): Record<string, Expression> | undefined {
  if (!result) return undefined;
  if (!Array.isArray(result)) return result as Record<string, Expression>;
  const [first] = result;
  if (!first || 'operator' in first) return undefined;
  return first as Record<string, Expression>;
}

/**
 * Numeric magnitude `|z|` of an `Expression` via `.N()`.
 *
 * Deliberately ungated — do NOT funnel through
 * `numericValueOf`/`complexValueOf` (`boxed-expression/numerics.ts`). Two
 * reasons: (a) this is a numeric probe of a possibly-symbolic expression
 * (partial numericization resolves identities `simplify()` cannot — see the
 * caveat on `numberLiteralOf`); (b) both callers spell their reject as
 * `numericMagnitude(...) > tolerance`, which `NaN` silently *passes*, so
 * declining would make `solveLinearSystem`'s pivot test and
 * `recurrences.ts`'s over-determined consistency check more permissive, not
 * more conservative.
 */
export function numericMagnitude(x: Expression): number {
  const v = x.N();
  return Math.hypot(v.re, v.im ?? 0);
}

/**
 * Solve the `L × L` linear system `M·x = b` over `Expression` entries by
 * Gauss–Jordan elimination with exact arithmetic (pivots chosen by numeric
 * magnitude for stability; nonzero tested numerically). Returns the solution
 * vector, or `null` if singular. Radical coefficients (e.g. Binet/√5 for
 * Fibonacci) are kept exact throughout, which the generic `.solve()` cannot
 * handle.
 */
export function solveLinearSystem(
  ce: Expression['engine'],
  M: Expression[][],
  b: Expression[]
): Expression[] | null {
  const L = b.length;
  const A: Expression[][] = M.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < L; col++) {
    let pivot = -1;
    for (let r = col; r < L; r++) {
      if (numericMagnitude(A[r][col]) > 1e-9) {
        pivot = r;
        break;
      }
    }
    if (pivot < 0) return null;
    [A[col], A[pivot]] = [A[pivot], A[col]];
    const pv = A[col][col];
    for (let r = 0; r < L; r++) {
      if (r === col) continue;
      const factor = ce.function('Divide', [A[r][col], pv]).simplify();
      for (let cc = col; cc <= L; cc++)
        A[r][cc] = ce
          .function('Subtract', [
            A[r][cc],
            ce.function('Multiply', [factor, A[col][cc]]),
          ])
          .simplify();
    }
  }
  return A.map((row, i) => ce.function('Divide', [row[L], row[i]]).simplify());
}
