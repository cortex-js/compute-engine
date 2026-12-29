import { registerSymbolicServices } from './machine-alternatives.js';
import { foldZeroProducts } from '../boxed-expression/maybe-zero.js';
import { factorInMathScope } from '../boxed-expression/polynomial-value.js';
import {
  computedSymbol,
  isForcedOperand,
} from '../boxed-expression/operand-evaluation.js';
import {
  collectLikeTerms,
  factorExpression,
  factorPolynomial,
  togetherReduced,
  partialFraction,
} from '../boxed-expression/factor.js';
import { distribute } from '../symbolic/distribute.js';
import { isWalkableFiniteCollection } from '../collection-utils.js';
import { unlessWalkMissedElements } from '../boxed-expression/incomplete-walks.js';
import { checkArity, checkType } from '../boxed-expression/validate.js';
import {
  factorNumberFieldExpression,
  rootOfGeneratorList,
  validateAlgebraicGenerator,
} from '../polynomial/boxed-number-field.js';
import { expand, expandAll } from '../boxed-expression/expand.js';
import { piecewiseExpand } from '../boxed-expression/piecewise-expand.js';
import {
  polynomialDegree,
  reducedPolynomialCoefficients,
  reducedPolynomialDegree,
  polynomialDivide,
  polynomialGCDWithParameters,
  polynomialResultant,
  cancelCommonFactors,
  fromCoefficients,
} from '../boxed-expression/polynomials.js';
import type { Expression, SymbolDefinitions } from '../global-types.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isString,
  isSymbol,
  sym,
} from '../boxed-expression/type-guards.js';
import { isTensorValue } from '../boxed-expression/tensor-view.js';
import {
  absentTransformerOperandError,
  defaultUnknown,
  hasShieldableValue,
  holdsComputedName,
  namesReadByCalledFunctions,
  reduceTransformerOperand,
  resolveToList,
  withNumericResult,
  withValueShield,
} from '../boxed-expression/utils.js';
import {
  type MPoly,
  mpolyAndDenominatorFromExpanded,
  mpolyToBoxed,
} from '../boxed-expression/multivariate-poly.js';
import {
  CharacteristicNotPrimeError,
  groebnerBasis,
  type MonomialOrder,
} from '../polynomial/groebner.js';
import { isPrimeBigint } from '../numerics/primes.js';
import { isLibraryOperator } from '../library-shadowing.js';
import {
  nameCallParts,
  symbolOfNameCall,
} from '../boxed-expression/computed-name.js';
import { withCallableBinding } from '../boxed-expression/binders.js';
import { isComputedNameCall } from '../boxed-expression/operand-evaluation.js';
import {
  isCollected,
  isExpanded,
  isFactored,
  isLowestTerms,
} from '../boxed-expression/written-form.js';
import { CancellationError } from '../../common/interruptible.js';

/**
 * The operands of a polynomial operator, resolved for its algorithm, and the
 * variable the operator works in.
 *
 * The polynomial operators are lazy, so each operand arrives unevaluated. An
 * operand is resolved the way `Expand` resolves its operand
 * (`reduceTransformerOperand`): a symbol bound to a polynomial
 * (`let p = x^2 - 1`) stands for its value. The variable is never
 * substituted, even when it has a value: with `x := 5`,
 * `PolynomialDegree(x^2 + 1, x)` is a question about `x`, so the resolution
 * protects that name. When no variable is given, it is read from the
 * resolved operands; when resolving folds every symbol away (the only
 * unknown had a value), it is read from the stored value of a bound operand
 * instead (`p := x^2 - 1` names `x`), and the operands are resolved with that
 * name protected.
 *
 * A call of a host operator with no symbol in its operands stands for its
 * value (`reduceTransformerOperand()`): with `Out(2)` whose handler gives
 * `3x² − 2x − 4`, `PolynomialDegree(Out(2), x)` is `2`.
 *
 * `undefined` when a variable is given but is not a symbol, when no variable
 * can be found, or when the reduced operand still calls a user function whose
 * body reads the variable (`namesReadByCalledFunctions()`), for example a
 * function with an effect: the algorithms would take the call for a constant
 * in the variable. With `h := a ↦ {b := Random(); b·x − 2}`,
 * `PolynomialDegree(h(1)·x, x)` would be `1`, not `2`.
 *
 * A `Symbol` call that computes its name is its symbol (`computedNames()`):
 * in `[PolynomialDegree(Symbol("x{i}")^3, x1) for i in 1..2]`, the degrees
 * are `3` and `0`. `undefined` when such a call stays in an operand.
 *
 * An absent operand is refused, as `Expand` refuses it
 * (`absentTransformerOperandError()`): `refused` is the error of the first
 * reduced operand whose static type is `missing`, with `operator` and the
 * position of the operand. `PolynomialDegree(At(["a", "b"], 5), x)` is an
 * `incompatible-type` error, not `0`.
 */
function polynomialOperands(
  operator: string,
  varExpr: Expression | undefined,
  ...ops: Expression[]
):
  | { targets: Expression[]; variable: string }
  | { refused: Expression }
  | undefined {
  const { resolved, reduced, refused } = resolvePolynomialOperands(
    varExpr,
    ops
  );
  if (refused) return { refused };
  // When the resolution reduced nothing (a variable that is not a symbol),
  // the operands are not reduced for this test either: the call stays
  // unevaluated, and no producer in an operand runs.
  const targets = reduced ?? ops.map((op) => op.canonical);
  // The variable is a name, also when its value is absent, but its static
  // type stays `missing` and makes the type of each operand that holds it
  // `missing`. The type of such an operand cannot show an absent
  // coefficient (`x + At(["a"], 5)`), so the call stays unevaluated: with
  // `x := Missing`, `PolynomialDegree(x + 1, x)` is not evaluated.
  const variable = resolved?.variable;
  const absentVariable =
    variable !== undefined &&
    ops[0].engine.box({ sym: variable }).type.is('missing');
  let holdsAbsentVariable = false;
  for (const [i, target] of targets.entries()) {
    if (absentVariable && target.symbols.includes(variable)) {
      holdsAbsentVariable = true;
      continue;
    }
    const refused = absentTransformerOperandError(operator, i + 1, target);
    if (refused) return { refused };
  }
  return holdsAbsentVariable ? undefined : resolved;
}

/**
 * The result of `polynomialOperands()` as `resolved`, and the operands as
 * the resolution reduced them (`reduceTransformerOperand()`) as `reduced`.
 * When `resolved` is `undefined`, a caller that reads the operands anyway
 * (`Cancel`, `PartialFraction`) uses `reduced`, so the handler of a host call
 * in an operand does not run again. `reduced` is `undefined` when the
 * resolution reduced nothing (a variable that is not a symbol).
 */
function resolvePolynomialOperands(
  varExpr: Expression | undefined,
  ops: Expression[]
): {
  resolved?: { targets: Expression[]; variable: string };
  reduced?: Expression[];
  refused?: Expression;
} {
  if (varExpr && isForcedOperand(varExpr)) {
    varExpr = computedSymbol(varExpr);
    if (!isSymbol(varExpr)) return { refused: varExpr };
  }
  const written = ops.map((op) => op.canonical);
  const canonical = written.map((op) => computedNames(op));
  const failed = canonical.find(
    (op, i) => op !== written[i] && isFunction(op, 'Error')
  );
  if (failed) return { refused: failed };
  // The symbol can have a type that its operator refuses (a name declared
  // `string` with no value): the call stays unevaluated.
  if (canonical.some((op, i) => op !== written[i] && !op.isValid)) return {};
  let variable: string | undefined;
  let targets: Expression[] | undefined;
  if (varExpr) {
    const name = computedNames(varExpr.canonical);
    if (isFunction(name, 'Error')) return { refused: name };
    variable = sym(name);
    if (!variable) return {};
  } else {
    const reduced = canonical.map((op) => reduceTransformerOperand(op));
    variable = defaultUnknown(...reduced) ?? storedValueVariable(canonical);
    if (!variable) return { reduced };
    // A variable with no value gives the same reduction when it is
    // protected: the operands are not reduced again, so the handler of a
    // host call (`PolynomialDegree(Out(2))`) runs once.
    if (!hasShieldableValue(canonical[0].engine, [variable])) targets = reduced;
  }
  // The variable keeps no value while the operands are reduced
  // (`reduceTransformerOperand()`): a producer inside an operand
  // (`Expand((x + 1)^2)`) is evaluated, and it would replace `x` by its value.
  const protect = new Set([variable]);
  targets ??= canonical.map((op) => reduceTransformerOperand(op, protect));
  if (
    targets.some(
      (t) =>
        namesReadByCalledFunctions(t).has(variable) ||
        holdsComputedName(t, protect)
    )
  )
    return { reduced: targets };
  return {
    resolved: {
      targets: targets.map((t) => foldZeroProducts(t, [variable])),
      variable,
    },
    reduced: targets,
  };
}

/** The lazy operators that evaluate all their operands and bind no name. */
const READS_ALL_OPERANDS: ReadonlySet<string> = new Set([
  'Add',
  'Multiply',
  'Expand',
  'Factor',
  'Together',
  'Simplify',
]);

/**
 * `x` with each `Symbol` call that computes its name (`isComputedNameCall()`)
 * replaced by the symbol that it makes: the algorithms find the variable by
 * its name, and would read the call as a constant. The name is computed from
 * values of the caller, so only the operands of the library operators that
 * evaluate all their operands are read: a call that reads the index of a sum,
 * or in a branch of an `If`, stays. The result is an `Error` when a name cannot be
 * computed (`symbolOfNameCall()`).
 */
function computedNames(x: Expression): Expression {
  if (isComputedNameCall(x)) return symbolOfNameCall(nameCallParts(x)!);
  if (
    !isFunction(x) ||
    !isLibraryOperator(x) ||
    x.operatorDefinition?.scoped ||
    (x.operatorDefinition?.lazy && !READS_ALL_OPERANDS.has(x.operator))
  )
    return x;
  const ops = x.ops.map((op) => computedNames(op));
  if (ops.every((op, i) => op === x.ops[i])) return x;
  return (
    ops.find((op, i) => op !== x.ops[i] && isFunction(op, 'Error')) ??
    withCallableBinding(x, () => x.engine.function(x.operator, ops))
  );
}

/**
 * The variable named by the stored values of bound operands, for a polynomial
 * operator called without a variable when every unknown of the resolved
 * operands has a value: with `p := x^2 - 1` and `x := 3`, `PolynomialDegree(p)`
 * is about `x`. The names are the non-constant symbols of each operand's
 * stored value (`p.value` is `x^2 - 1`, read without evaluation); one name is
 * the variable, and `x` wins among several, as in `defaultUnknown`.
 */
function storedValueVariable(ops: Expression[]): string | undefined {
  const names = new Set<string>();
  for (const op of ops) {
    const value = isSymbol(op) ? op.value : undefined;
    const source = value !== undefined && !isSymbol(value) ? value : op;
    for (const name of source.symbols) {
      if (name === '_') continue;
      if (source.engine.box({ sym: name }).valueDefinition?.isConstant === true)
        continue;
      names.add(name);
    }
  }
  if (names.size === 1) return names.values().next().value;
  if (names.has('x')) return 'x';
  return undefined;
}

/**
 * The held coefficient operand `op` of `Polynomial(coefficients, variable)`,
 * read: `operand` is the operand as read, and `coeffs` its elements, or
 * `undefined` when it is not a finite collection whose elements are all
 * known.
 *
 * `Polynomial` holds its operands only to keep `variable` symbolic, so the
 * operand is read as `Expand` reads its operand
 * (`reduceTransformerOperand()`): a variable that holds the list
 * (`let c = [1, 2, 3]`) stands for its value. Any other call is evaluated,
 * as the operand of an operator that does not hold it is:
 * `Polynomial(CoefficientList(p, x), t)` and `Polynomial(Reverse(c), x)`.
 * `variable` keeps no value meanwhile (`withValueShield()`). A walk that
 * misses an element (a `Filter` whose test is not decided for one element)
 * gives no coefficients (`unlessWalkMissedElements()`).
 */
function coefficientsOperand(
  op: Expression,
  variable: string
): { operand: Expression; coeffs?: ReadonlyArray<Expression> } {
  const reduced = reduceTransformerOperand(op.canonical, new Set([variable]));
  if (isFunction(reduced, 'List'))
    return { operand: reduced, coeffs: reduced.ops };
  if (!isFunction(reduced)) return { operand: reduced };
  return withValueShield(reduced.engine, [variable], () => {
    const value = reduced.evaluate();
    if (isFunction(value, 'List')) return { operand: value, coeffs: value.ops };
    if (!isWalkableFiniteCollection(value)) return { operand: value };
    const coeffs = unlessWalkMissedElements(() => [...value.each()]);
    return { operand: value, coeffs };
  });
}

/**
 * The options of `GroebnerBasis`, from its optional dictionary operand.
 * `undefined` when the operand is not a dictionary, has another key, or has
 * a value that is not valid: an `order` other than `"lex"` or `"grevlex"`
 * (a string or a symbol), a `modulus` that is neither 0 nor a prime.
 */
function groebnerOptions(
  options: Expression | undefined
): { order: MonomialOrder; modulus: bigint } | undefined {
  const result: { order: MonomialOrder; modulus: bigint } = {
    order: 'grevlex',
    modulus: 0n,
  };
  if (options === undefined || isSymbol(options, 'Nothing')) return result;
  if (!isDictionary(options)) return undefined;
  for (const [key, value] of options.entries) {
    if (key === 'order') {
      const name = isString(value) ? value.string : sym(value);
      if (name !== 'lex' && name !== 'grevlex') return undefined;
      result.order = name;
    } else if (key === 'modulus') {
      if (!isNumber(value) || !value.isInteger || !value.isExact)
        return undefined;
      const p = BigInt(value.toString());
      if (p !== 0n && !isPrimeBigint(p)) return undefined;
      result.modulus = p;
    } else return undefined;
  }
  return result;
}

/**
 * Is `x` made of matrices and vectors (list literals) and the operators
 * that combine them, with at least one list literal?
 */
function isTensorExpression(x: Expression): boolean {
  if (isTensorValue(x)) return true;
  if (
    isFunction(x) &&
    (x.operator === 'Multiply' ||
      x.operator === 'Add' ||
      x.operator === 'Negate' ||
      x.operator === 'Power' ||
      x.operator === 'MatrixPower')
  )
    return x.ops.some(isTensorExpression);
  return false;
}

/**
 * Is `x` made only of list literals, numbers and the operators that combine
 * them (a sum, a product, a negation, a power), with at least one list literal?
 */
function isClosedTensorExpression(x: Expression): boolean {
  const closed = (y: Expression): boolean =>
    isTensorValue(y) ||
    isNumber(y) ||
    (isFunction(y) &&
      (y.operator === 'Multiply' ||
        y.operator === 'Add' ||
        y.operator === 'Negate' ||
        y.operator === 'Power' ||
        y.operator === 'MatrixPower') &&
      y.ops.every(closed));
  return closed(x) && isTensorExpression(x);
}

/**
 * The result of `Expand`, `Factor` or `Distribute` of an expression made of
 * matrices. A product of matrices is the matrix product (and a power of a
 * matrix its matrix power), so a result that is made only of list literals
 * and numbers is evaluated, not returned as an unevaluated product or sum:
 * `Expand(Q·M)` with two matrices is their matrix product. The operands
 * are the values of the symbols (`reduceTransformerOperand()`).
 */
function evaluateTensorProduct(x: Expression): Expression {
  return isClosedTensorExpression(x) ? x.evaluate() : x;
}

/**
 * The value of `PartialFraction(expr, variable)` and of its alias `Apart`
 * (`operator`). An absent `expr` is refused, as `Expand` refuses it
 * (`absentTransformerOperandError()`). `undefined` (the call stays
 * unevaluated) when no variable can be found.
 */
function evaluatePartialFraction(
  operator: string,
  expr: Expression | undefined,
  varExpr: Expression | undefined
): Expression | undefined {
  if (!expr) return undefined;
  const {
    resolved,
    reduced,
    refused: error,
  } = resolvePolynomialOperands(varExpr, [expr]);
  if (error) return error;
  const target = reduced?.[0] ?? reduceTransformerOperand(expr.canonical);
  const refused = absentTransformerOperandError(operator, 1, target);
  if (refused) return refused;
  if (!resolved) return undefined;
  return partialFraction(resolved.targets[0], resolved.variable);
}

export const POLYNOMIALS_LIBRARY: SymbolDefinitions[] = [
  {
    Expand: {
      description: [
        'Expand out products and positive integer powers.',
        'The arguments of other functions are left as they are: `ExpandAll` expands them too.',
      ],
      examples: ['Expand((x + 1) * (x - 2))', 'Expand((a + b)^3)'],
      parameters: [
        { description: 'The expression to expand.', sample: '(x + 1)^2' },
      ],
      lazy: true,
      // Transformers report on the expression they are given: an invalid
      // operand is rewritten in place (the embedded `Error` survives), it is
      // not consumed. `inspectsErrors` keeps the routes that hand over an
      // already-canonical operand (`("a" + 1) |> Expand`, `Apply(Expand, …)`)
      // running the handler instead of bubbling — see the design's §8a
      // route-divergence residue. Audited on invalid canonical operands: no
      // throw, result is the (still invalid) rewritten expression.
      inspectsErrors: true,
      signature: '(value)-> value',
      // An absent operand is refused, as the driver refuses it at a `value`
      // parameter of an operator that evaluates its operands
      // (`absentTransformerOperandError()`).
      evaluate: withNumericResult(([x]) => {
        const target = reduceTransformerOperand(x.canonical);
        return (
          absentTransformerOperandError('Expand', 1, target) ??
          evaluateTensorProduct(expand(target))
        );
      }),
    },

    ExpandAll: {
      description: [
        'Recursively expand out products and positive integer powers, including those in the arguments of other functions.',
      ],
      examples: ['ExpandAll(Sin((x + 1)^2))'],
      parameters: [
        {
          description: 'The expression to expand.',
          sample: 'sin((x + 1)^2)',
        },
      ],
      lazy: true,
      inspectsErrors: true, // see `Expand`
      signature: '(value)-> value',
      evaluate: withNumericResult(([x]) => {
        const target = reduceTransformerOperand(x.canonical);
        return (
          absentTransformerOperandError('ExpandAll', 1, target) ??
          evaluateTensorProduct(expandAll(target))
        );
      }),
    },

    PiecewiseExpand: {
      description:
        '`PiecewiseExpand(expr)` rewrites `Abs`, `Sign`, `Min`, `Max` and `Heaviside`, wherever they occur in `expr`, into a conditional value `Which(c1, v1, …, True, vd)`. `Abs` and `Sign` split only for an argument known to be real. Nested occurrences combine their conditions, and the assumptions set by `ce.assume()` decide what they can: with `x > 0` assumed, `Abs(x)` is `x`. An expression with none of these functions is returned unchanged.',
      examples: [
        'PiecewiseExpand(Max(x, y))',
        'PiecewiseExpand(Heaviside(x) + Max(x, 1))',
      ],
      parameters: [
        {
          description:
            'The expression whose absolute values, signs, minimums, maximums and Heaviside steps are rewritten.',
          sample: 'max(x, 0)',
        },
      ],
      lazy: true,
      inspectsErrors: true, // see `Expand`
      signature: '(value) -> value',
      evaluate: withNumericResult(([x]) => {
        const target = reduceTransformerOperand(x.canonical);
        return (
          absentTransformerOperandError('PiecewiseExpand', 1, target) ??
          piecewiseExpand(target)
        );
      }),
    },

    AlgebraicGenerator: {
      description:
        'Deprecated: `AlgebraicGenerator(List(c₀, …, cₙ))` is `PolynomialRoot(c₀ + c₁t + … + cₙtⁿ, t)`, the abstract root of an irreducible polynomial with no complex embedding selected.',
      examples: ['AlgebraicGenerator([-2, 0, 1])'],
      parameters: [
        {
          description:
            'The rational coefficients of an irreducible polynomial, from the constant term to the leading coefficient; a reducible polynomial is an error.',
          sample: '[-2, 0, 1]',
        },
      ],
      lazy: true,
      signature: '(list<number>) -> number',
      // The canonical list of coefficients is exact. It is also the form
      // without parse sugar: `AlgebraicGenerator([-2, 0, 1])` parses to
      // `AlgebraicGenerator(Delimiter(List(…)))`. A custom `canonical`
      // handler bypasses the signature check, so the arity and the list
      // operand are checked here: `AlgebraicGenerator(5)` is invalid at
      // once, not a valid-looking `number`. A list of rationals becomes the
      // `PolynomialRoot` it stands for; any other list stays, and its
      // `evaluate` reports it.
      canonical: (ops, { engine }) => {
        const generator = engine._fn('AlgebraicGenerator', [
          ...checkArity(
            engine,
            ops.map((op) => op.canonical),
            1
          ).map((op) => checkType(engine, op, 'list')),
        ]);
        return rootOfGeneratorList(generator) ?? generator;
      },
      evaluate: (ops, { engine: ce, expression }) => {
        const generator = expression ?? ce.function('AlgebraicGenerator', ops);
        return validateAlgebraicGenerator(generator) ?? generator;
      },
    },

    Factor: {
      description:
        'Factor a polynomial expression into a product of irreducible factors. ' +
        'Uses exact modular factorization for univariate rational polynomials within its work limits, with structural methods for other expressions. ' +
        'A rational polynomial in several unknowns is split into its content in each unknown and its square-free factors, and each square-free factor into irreducible factors by a Kronecker substitution: x^2y + 2xy + x + 2 gives (x + 2)(xy + 1), and x^2 + 2xy + y^2 + 3x + 3y + 2 gives (x + y + 1)(x + y + 2). A square-free factor whose substitution has a degree over 512, or needs more than the work limit, is kept as it is: the expanded form of (x^6 + y^6 + z^6 + xyz)(x^4y^4 - z^4 + 3) stays expanded. ' +
        'Without a variable, a factor common to every term of a sum is taken out, a term that is not a polynomial (such as sin(t)) is treated as a variable, and like terms are collected. ' +
        'An optional third argument selects the generator of an exact number field. ' +
        'With an explicit variable, numeric coefficients and no generator, the variable stays symbolic when you store or reuse the polynomial. Use `Evaluate` to read its current value.',
      examples: [
        'Factor(x^2 + 5x + 6)',
        'Factor(x^4 - 1, x)',
        'Factor(x^2 - 2, x, Sqrt(2))',
      ],
      parameters: {
        expr: {
          description: 'The expression to factor.',
          sample: 'x^2 + 5x + 6',
        },
        variable: {
          description:
            'The variable of the polynomial; without it, the expression is factored in all its unknowns.',
          sample: 'x',
        },
        generator: {
          description:
            'An algebraic number whose field the factors may use, such as `sqrt(2)` or `i`; it requires a variable, and without it the factors are over the rationals.',
          sample: 'sqrt(2)',
        },
      },
      lazy: true,
      inspectsErrors: true, // see `Expand`
      signature: '(expr: value, variable: symbol?, generator: value?) -> value',
      evaluate: withNumericResult(([x, varExpr, generator], { expression }) => {
        if (!x) return x;

        // Explicit-field factoring reads the original exact expression.
        if (generator && expression && isFunction(expression))
          [x, varExpr, generator] = expression.ops;
        if (varExpr && isForcedOperand(varExpr)) {
          varExpr = computedSymbol(varExpr);
          if (!isSymbol(varExpr)) return varExpr;
        }
        if (generator) {
          // A request that cannot be answered stays unevaluated. Its operands
          // are held, so on the parse route they still carry parse sugar
          // (`InvisibleOperator`, `Delimiter`): return their canonical forms.
          const unevaluated = () =>
            x.engine._fn('Factor', [
              x.canonical,
              varExpr.canonical,
              generator.canonical,
            ]);
          const variable = sym(varExpr.canonical);
          if (!variable) return unevaluated();
          const protect = new Set([variable]);
          const target = reduceTransformerOperand(x.canonical, protect);
          const field = reduceTransformerOperand(generator.canonical, protect);
          // An absent operand is refused (see `Expand`).
          return (
            absentTransformerOperandError('Factor', 1, target) ??
            absentTransformerOperandError('Factor', 3, field) ??
            factorNumberFieldExpression(
              foldZeroProducts(target, [variable]),
              variable,
              field
            ) ??
            unevaluated()
          );
        }

        // With a variable, factor in that variable. The variable is protected
        // from resolution: with `x := 5`, `Factor(x^2 - 1, x)` is a question
        // about `x`, not about `24`. The like terms are collected first, as
        // `evaluate()` of `Add` does (`collectLikeTerms()`).
        if (varExpr) {
          const variable = sym(varExpr.canonical);
          if (!variable) {
            const target = reduceTransformerOperand(x.canonical);
            return absentTransformerOperandError('Factor', 1, target) ?? target;
          }
          const target = reduceTransformerOperand(
            x.canonical,
            new Set([variable])
          );
          return (
            absentTransformerOperandError('Factor', 1, target) ??
            evaluateTensorProduct(
              factorInMathScope(target, variable, (x) =>
                factorPolynomial(
                  collectLikeTerms(foldZeroProducts(x, [variable])),
                  variable
                )
              )
            )
          );
        }

        // Otherwise, factor with no specific variable: the like terms are
        // collected, and a non-polynomial subexpression (`sin(t)`) can be
        // a variable (`factorExpression()`).
        const target = foldZeroProducts(reduceTransformerOperand(x.canonical));
        return (
          absentTransformerOperandError('Factor', 1, target) ??
          evaluateTensorProduct(
            factorInMathScope(target, undefined, factorExpression)
          )
        );
      }),
    },

    Together: {
      description: [
        'Combine rational expressions into a single fraction over a common denominator.',
      ],
      examples: ['Together(1 / x + 1 / (x + 1))'],
      parameters: [
        {
          description: 'The sum of fractions to combine.',
          sample: '1 / x + 1 / y',
        },
      ],
      lazy: true,
      inspectsErrors: true, // see `Expand`
      signature: '(value)-> value',
      evaluate: withNumericResult(([x]) => {
        const target = reduceTransformerOperand(x.canonical);
        // An INVALID target has no rational form to combine: `togetherReduced`
        // reads the embedded `Error` node as a missing operand and returns
        // `1 / Error("missing")`, dropping the real error. Stay inert, like
        // the sibling transformers.
        if (!target.isValid) return target;
        // An absent operand is refused (see `Expand`).
        const refused = absentTransformerOperandError('Together', 1, target);
        if (refused) return refused;
        // The canonical form of `Add` does not collect like terms, so a sum
        // with nothing to combine (`a + a`) is collected here, as
        // `evaluate()` of `Add` does: `Together(a + a)` is `2a`.
        return collectLikeTerms(togetherReduced(target));
      }),
    },

    Distribute: {
      description: [
        'Distribute multiplication over addition.',
        'Powers of sums are not expanded: `Expand` does that.',
      ],
      examples: ['Distribute((a + b) * (c + d))'],
      parameters: [
        {
          description: 'The product to distribute.',
          sample: 'x * (y + z)',
        },
      ],
      lazy: true,
      inspectsErrors: true, // see `Expand`
      signature: '(value)-> value',
      evaluate: withNumericResult(([x]) => {
        if (!x) return x;
        const target = reduceTransformerOperand(x.canonical);
        // An absent operand is refused (see `Expand`).
        return (
          absentTransformerOperandError('Distribute', 1, target) ??
          evaluateTensorProduct(distribute(target))
        );
      }),
    },

    PolynomialDegree: {
      description:
        'Return the degree of a polynomial with respect to a variable. ' +
        'A constant, `0` included, has degree 0; an expression that is not a polynomial in the variable stays unevaluated.',
      examples: [
        'PolynomialDegree(x^3 + 2x + 1, x)',
        'PolynomialDegree(x^2 * y^3, y)',
      ],
      parameters: {
        polynomial: {
          description: 'The polynomial.',
          sample: 'x^3 + 2x + 1',
        },
        variable: {
          description:
            'The variable of the polynomial; without it, the variable is the only unknown, or `x` among several.',
          sample: 'x',
        },
      },
      lazy: true,
      signature: '(polynomial: value, variable: symbol?) -> integer',
      evaluate: ([poly, varExpr]) => {
        if (!poly) return undefined;
        const resolved = polynomialOperands('PolynomialDegree', varExpr, poly);
        if (!resolved) return undefined;
        if ('refused' in resolved) return resolved.refused;
        const [target] = resolved.targets;
        const { variable } = resolved;
        const deg = reducedPolynomialDegree(target, variable);
        return deg === undefined ? undefined : poly.engine.number(deg);
      },
    },

    CoefficientList: {
      description:
        'Return the list of coefficients of a polynomial, from highest to lowest degree. ' +
        'A missing power has the coefficient 0, and the other unknowns go into the coefficients.',
      examples: [
        'CoefficientList(x^3 + 2x + 1, x)',
        'CoefficientList(x^2 * y + y, y)',
      ],
      parameters: {
        polynomial: {
          description: 'The polynomial.',
          sample: 'x^3 + 2x + 1',
        },
        variable: {
          description:
            'The variable of the polynomial; without it, the variable is the only unknown, or `x` among several.',
          sample: 'x',
        },
      },
      lazy: true,
      signature: '(polynomial: value, variable: symbol?) -> list<value>',
      evaluate: withNumericResult(([poly, varExpr]) => {
        if (!poly) return undefined;
        const resolved = polynomialOperands('CoefficientList', varExpr, poly);
        if (!resolved) return undefined;
        if ('refused' in resolved) return resolved.refused;
        const [target] = resolved.targets;
        const { variable } = resolved;
        const coeffs = reducedPolynomialCoefficients(target, variable);
        if (!coeffs) return undefined;
        return poly.engine.expr(['List', ...coeffs.reverse()]);
      }),
    },

    PolynomialQuotient: {
      description:
        'Return the quotient of polynomial division of dividend by divisor.',
      examples: ['PolynomialQuotient(x^3 - 1, x - 1, x)'],
      parameters: {
        dividend: {
          description: 'The polynomial to divide.',
          sample: 'x^3 - 1',
        },
        divisor: {
          description:
            'The polynomial to divide by; a zero divisor leaves the call unevaluated.',
          sample: 'x - 1',
        },
        variable: {
          description:
            'The variable of the polynomials; without it, the variable is the only unknown, or `x` among several.',
          sample: 'x',
        },
      },
      lazy: true,
      signature:
        '(dividend: value, divisor: value, variable: symbol?) -> value',
      evaluate: withNumericResult(([dividend, divisor, varExpr]) => {
        if (!dividend || !divisor) return undefined;
        const resolved = polynomialOperands(
          'PolynomialQuotient',
          varExpr,
          dividend,
          divisor
        );
        if (!resolved) return undefined;
        if ('refused' in resolved) return resolved.refused;
        const [left, right] = resolved.targets;
        const { variable } = resolved;
        const result = polynomialDivide(left, right, variable);
        return result?.[0];
      }),
    },

    PolynomialRemainder: {
      description:
        'Return the remainder of polynomial division of dividend by divisor.',
      examples: ['PolynomialRemainder(x^3 + 2x + 1, x + 1, x)'],
      parameters: {
        dividend: {
          description: 'The polynomial to divide.',
          sample: 'x^3 + 2x + 1',
        },
        divisor: {
          description:
            'The polynomial to divide by; a zero divisor leaves the call unevaluated.',
          sample: 'x + 1',
        },
        variable: {
          description:
            'The variable of the polynomials; without it, the variable is the only unknown, or `x` among several.',
          sample: 'x',
        },
      },
      lazy: true,
      signature:
        '(dividend: value, divisor: value, variable: symbol?) -> value',
      evaluate: withNumericResult(([dividend, divisor, varExpr]) => {
        if (!dividend || !divisor) return undefined;
        const resolved = polynomialOperands(
          'PolynomialRemainder',
          varExpr,
          dividend,
          divisor
        );
        if (!resolved) return undefined;
        if ('refused' in resolved) return resolved.refused;
        const [left, right] = resolved.targets;
        const { variable } = resolved;
        const result = polynomialDivide(left, right, variable);
        return result?.[1];
      }),
    },

    PolynomialGCD: {
      description:
        'Return the greatest common divisor of two polynomials, with leading coefficient 1. ' +
        'The call stays unevaluated when an operand is not a polynomial in the variable.',
      examples: ['PolynomialGCD(x^2 - 1, x^2 + 2x + 1, x)'],
      parameters: {
        a: { description: 'The first polynomial.', sample: 'x^2 - 1' },
        b: { description: 'The second polynomial.', sample: 'x^2 + 2x + 1' },
        variable: {
          description:
            'The variable of the polynomials; without it, the variable is the only unknown, or `x` among several.',
          sample: 'x',
        },
      },
      lazy: true,
      signature: '(a: value, b: value, variable: symbol?) -> value',
      evaluate: withNumericResult(([a, b, varExpr]) => {
        if (!a || !b) return undefined;
        const resolved = polynomialOperands('PolynomialGCD', varExpr, a, b);
        if (!resolved) return undefined;
        if ('refused' in resolved) return resolved.refused;
        const [left, right] = resolved.targets;
        const { variable } = resolved;
        // `polynomialGCDWithParameters()` gives `1` for an operand that is not
        // a polynomial in the variable: for its callers, `1` means that no
        // common factor is known. As the answer of this operator, `1` would
        // state that there is none, which is false for `x·sin(x)` and `x²+x`.
        if (resolved.targets.some((op) => polynomialDegree(op, variable) < 0))
          return undefined;
        // The variable keeps no value during the computation: the
        // multivariate pass expands with `Expand(…).evaluate()` and counts
        // the unknowns, and a value of `x` would make `x` a number there.
        return withValueShield(a.engine, [variable], () =>
          polynomialGCDWithParameters(left, right, variable)
        );
      }),
    },

    Resultant: {
      description:
        'Return the resultant of two polynomials with respect to a variable. ' +
        'It is zero iff the polynomials share a common factor.',
      examples: [
        'Resultant(x^2 - 1, x - 1, x)',
        'Resultant(x^2 + y, x - y, x)',
      ],
      parameters: {
        a: { description: 'The first polynomial.', sample: 'x^2 - 1' },
        b: { description: 'The second polynomial.', sample: 'x - 2' },
        variable: {
          description:
            'The variable of the polynomials; without it, the variable is the only unknown, or `x` among several.',
          sample: 'x',
        },
      },
      lazy: true,
      signature: '(a: value, b: value, variable: symbol?) -> value',
      evaluate: withNumericResult(([a, b, varExpr]) => {
        if (!a || !b) return undefined;
        const resolved = polynomialOperands('Resultant', varExpr, a, b);
        if (!resolved) return undefined;
        if ('refused' in resolved) return resolved.refused;
        const [left, right] = resolved.targets;
        const { variable } = resolved;
        return polynomialResultant(left, right, variable);
      }),
    },

    GroebnerBasis: {
      description: [
        'Return the reduced Gröbner basis of the ideal generated by a list of polynomials, as a list of polynomials sorted by decreasing leading monomial.',
        'Over the rationals each element is a polynomial with integer coefficients and a positive leading coefficient whose coefficients have no common factor; over the integers modulo a prime each element has leading coefficient 1 and coefficients from 0 to the prime minus 1.',
        'The basis of an inconsistent system is `[1]`, and the basis of the zero ideal is `[]`.',
        'The expression stays unevaluated when a polynomial is not a polynomial in the variables with rational coefficients, when an option is not valid, or when the computation exceeds its work limit.',
      ],
      examples: [
        'GroebnerBasis([x^2 + y^2 - 1, x - y], [x, y])',
        'GroebnerBasis([x^2 + y + z - 1, x + y^2 + z - 1, x + y + z^2 - 1], [x, y, z], {order: "lex"})',
        'GroebnerBasis([x^2 + 1, x*y - 1], [x, y], {modulus: 5})',
      ],
      parameters: {
        polynomials: {
          description: 'The generators of the ideal.',
          sample: '[x^2 + y^2 - 1, x - y]',
        },
        variables: {
          description:
            'The variables of the polynomials, from the largest to the smallest in the monomial order; any other symbol makes the expression stay unevaluated.',
          sample: '[x, y]',
        },
        options: {
          description:
            'A dictionary with the keys `order`, the monomial order `"grevlex"` (graded reverse lexicographic, the default) or `"lex"` (lexicographic), and `modulus`, `0` for the rationals (the default) or a prime `p` for the integers modulo `p`.',
          sample: '{order: "lex"}',
        },
      },
      lazy: true,
      signature:
        '(polynomials: value, variables: value, options: value?) -> list',
      evaluate: withNumericResult(([polysExpr, varsExpr, optionsExpr]) => {
        if (!polysExpr || !varsExpr) return undefined;
        const ce = polysExpr.engine;
        // An absent list is refused, as `Expand` refuses it, also when the
        // variables or the options are not valid. On those paths the operand
        // is not reduced, so no producer in it runs: an index read from a
        // symbol (`At(S, k)`) is not resolved there.
        const absentList = () =>
          absentTransformerOperandError(
            'GroebnerBasis',
            1,
            polysExpr.canonical
          );

        // The variables are names: they are not replaced by their values.
        const varList = resolveToList(varsExpr.canonical);
        if (!isFunction(varList, 'List')) return absentList();
        const vars: string[] = [];
        for (const v of varList.ops) {
          const name = sym(v);
          if (name === undefined || vars.includes(name)) return absentList();
          vars.push(name);
        }

        const optionsValue = optionsExpr?.canonical.evaluate();
        // After an operand is evaluated, giving up returns the node rebuilt
        // from the evaluated operands, not `undefined` (which would rebuild
        // it from the held operands).
        const unevaluated = (polysValue: Expression) =>
          ce._fn('GroebnerBasis', [
            polysValue,
            varList,
            ...(optionsValue ? [optionsValue] : []),
          ]);
        const options = groebnerOptions(optionsValue);
        if (options === undefined)
          return absentList() ?? unevaluated(polysExpr.canonical);

        // The variables keep no value while the operand is reduced and
        // expanded: the producers it holds (`Expand(x^2 - 1)`) are
        // evaluated with `x` a name.
        const [list, polys] = withValueShield(ce, vars, () => {
          const list = reduceTransformerOperand(
            polysExpr.canonical,
            new Set(vars)
          );
          if (!isFunction(list, 'List')) return [list, null] as const;
          const polys: MPoly[] = [];
          for (const p of list.ops) {
            const result = mpolyAndDenominatorFromExpanded(expand(p), vars);
            if (result === null) return [list, null] as const;
            // Over GF(p), a coefficient whose denominator is a multiple of
            // p has no value.
            if (
              options.modulus !== 0n &&
              result.denominator % options.modulus === 0n
            )
              return [list, null] as const;
            polys.push(result.poly);
          }
          return [list, polys] as const;
        });
        // An absent element of a present list is not a polynomial: the call
        // stays unevaluated.
        const refused = absentTransformerOperandError('GroebnerBasis', 1, list);
        if (refused) return refused;
        if (polys === null) return unevaluated(list);

        try {
          const basis = groebnerBasis(polys, vars, {
            order: options.order,
            characteristic: options.modulus,
            deadline: ce._deadlineFrame,
          });
          return ce.function(
            'List',
            basis.map((b) => mpolyToBoxed(ce, b))
          );
        } catch (e) {
          // The kernel refuses its characteristic when a modulus above
          // 3.19·10²³ passed the probable-prime test but has a zero divisor.
          // Any other error propagates, also V8's "Maximum BigInt size
          // exceeded": the budget is spent long before a coefficient nears
          // that size, unless an input coefficient already has hundreds of
          // millions of bits.
          if (
            (e instanceof CancellationError &&
              e.cause === 'iteration-limit-exceeded') ||
            e instanceof CharacteristicNotPrimeError
          )
            return unevaluated(list);
          throw e;
        }
      }),
    },

    Cancel: {
      description:
        'Cancel common polynomial factors in the numerator and denominator of a rational expression.',
      examples: ['Cancel((x^2 - 1) / (x - 1), x)'],
      parameters: {
        expr: {
          description: 'The rational expression.',
          sample: '(x^2 - 1) / (x - 1)',
        },
        variable: {
          description:
            'The variable of the polynomials; without it, the variable is the only unknown, or `x` among several.',
          sample: 'x',
        },
      },
      lazy: true,
      signature: '(expr: value, variable: symbol?) -> value',
      evaluate: withNumericResult(([expr, varExpr]) => {
        if (!expr) return undefined;
        const {
          resolved,
          reduced,
          refused: error,
        } = resolvePolynomialOperands(varExpr, [expr]);
        if (error) return error;
        // With no variable argument and no single unknown to cancel in
        // (`Cancel((a+b)(c+d) + (a+b)(c+d))`), there is no common factor to
        // look for, but the like terms of the operand are still collected,
        // as `Together` and `Factor` do.
        // An absent operand is refused (see `Expand`).
        if (!resolved) {
          const target =
            reduced?.[0] ?? reduceTransformerOperand(expr.canonical);
          return (
            absentTransformerOperandError('Cancel', 1, target) ??
            (varExpr === undefined ? collectLikeTerms(target) : undefined)
          );
        }
        const [target] = resolved.targets;
        const { variable } = resolved;
        const refused = absentTransformerOperandError('Cancel', 1, target);
        if (refused) return refused;
        // The like terms of the result are collected, as `evaluate()` of
        // `Add` does (see `Together`): `Cancel(1/a + 1/a)` is `2/a`.
        // The variable keeps no value during the computation: the GCD steps
        // read the unknowns and evaluate `Expand`, and a value of `x` would
        // make `x` a number there.
        return withValueShield(expr.engine, [variable], () =>
          collectLikeTerms(cancelCommonFactors(target, variable))
        );
      }),
    },

    PartialFraction: {
      description:
        'Decompose a rational expression into partial fractions. ' +
        'A denominator that does not factor over the rationals stays as it is.',
      examples: [
        'PartialFraction(1 / ((x + 1) * (x + 2)), x)',
        'PartialFraction((x^3 + 1) / (x^2 - 1), x)',
      ],
      parameters: {
        expr: {
          description: 'The rational expression.',
          sample: '1 / ((x + 1) * (x + 2))',
        },
        variable: {
          description:
            'The variable of the polynomials; without it, the variable is the only unknown, or `x` among several.',
          sample: 'x',
        },
      },
      lazy: true,
      signature: '(expr: value, variable: symbol?) -> value',
      evaluate: withNumericResult(([expr, varExpr]) =>
        evaluatePartialFraction('PartialFraction', expr, varExpr)
      ),
    },

    Apart: {
      description:
        'Alias for PartialFraction. Decompose a rational expression into partial fractions.',
      examples: ['Apart((x + 3) / ((x + 1) * (x + 2)), x)'],
      parameters: {
        expr: {
          description: 'The rational expression.',
          sample: '1 / ((x + 1) * (x + 2))',
        },
        variable: {
          description:
            'The variable of the polynomials; without it, the variable is the only unknown, or `x` among several.',
          sample: 'x',
        },
      },
      lazy: true,
      signature: '(expr: value, variable: symbol?) -> value',
      evaluate: withNumericResult(([expr, varExpr]) =>
        evaluatePartialFraction('Apart', expr, varExpr)
      ),
    },

    PolynomialRoots: {
      description:
        'Return the set of the roots of a polynomial expression. ' +
        'A repeated root appears once, a root with no exact form found is a numeric approximation, and a polynomial with no root stays unevaluated.',
      examples: [
        'PolynomialRoots(x^2 - 5x + 6, x)',
        'PolynomialRoots(x^2 + 1, x)',
      ],
      parameters: {
        polynomial: {
          description: 'The polynomial.',
          sample: 'x^2 - 5x + 6',
        },
        variable: {
          description:
            'The variable of the polynomial; without it, the variable is the only unknown, or `x` among several.',
          sample: 'x',
        },
      },
      lazy: true,
      signature: '(polynomial: value, variable: symbol?) -> set<value>',
      evaluate: withNumericResult(([poly, varExpr]) => {
        if (!poly) return undefined;
        const resolved = polynomialOperands('PolynomialRoots', varExpr, poly);
        if (!resolved) return undefined;
        if ('refused' in resolved) return resolved.refused;
        const [target] = resolved.targets;
        const { variable } = resolved;
        const roots = target.polynomialRoots(variable);
        if (!roots || roots.length === 0) return undefined;
        return poly.engine.expr(['Set', ...roots.map((r) => r.json)]);
      }),
    },

    Discriminant: {
      description:
        'Return the discriminant of a polynomial of degree 2, 3 or 4; another degree stays unevaluated.',
      examples: [
        'Discriminant(x^2 - 5x + 6, x)',
        'Discriminant(a * x^2 + b * x + c, x)',
      ],
      parameters: {
        polynomial: {
          description: 'The polynomial.',
          sample: 'x^2 - 5x + 6',
        },
        variable: {
          description:
            'The variable of the polynomial; without it, the variable is the only unknown, or `x` among several.',
          sample: 'x',
        },
      },
      lazy: true,
      signature: '(polynomial: value, variable: symbol?) -> value',
      evaluate: withNumericResult(([poly, varExpr]) => {
        if (!poly) return undefined;
        const resolved = polynomialOperands('Discriminant', varExpr, poly);
        if (!resolved) return undefined;
        if ('refused' in resolved) return resolved.refused;
        const [target] = resolved.targets;
        const { variable } = resolved;

        const coeffsAsc = reducedPolynomialCoefficients(target, variable);
        if (!coeffsAsc) return undefined;

        const coeffs = [...coeffsAsc].reverse();
        const degree = coeffs.length - 1;
        const ce = poly.engine;

        if (degree === 2) {
          const [a, b, c] = coeffs;
          // b² - 4ac
          return b.mul(b).sub(ce.number(4).mul(a).mul(c));
        }

        if (degree === 3) {
          const [a, b, c, d] = coeffs;
          // b²c² - 4ac³ - 4b³d + 18abcd - 27a²d²
          return b
            .mul(b)
            .mul(c)
            .mul(c)
            .sub(ce.number(4).mul(a).mul(c).mul(c).mul(c))
            .sub(ce.number(4).mul(b).mul(b).mul(b).mul(d))
            .add(ce.number(18).mul(a).mul(b).mul(c).mul(d))
            .sub(ce.number(27).mul(a).mul(a).mul(d).mul(d));
        }

        if (degree === 4) {
          const [a, b, c, d, e] = coeffs;
          return ce
            .number(256)
            .mul(a)
            .mul(a)
            .mul(a)
            .mul(e)
            .mul(e)
            .mul(e)
            .sub(ce.number(192).mul(a).mul(a).mul(b).mul(d).mul(e).mul(e))
            .sub(ce.number(128).mul(a).mul(a).mul(c).mul(c).mul(e).mul(e))
            .add(ce.number(144).mul(a).mul(a).mul(c).mul(d).mul(d).mul(e))
            .sub(ce.number(27).mul(a).mul(a).mul(d).mul(d).mul(d).mul(d))
            .add(ce.number(144).mul(a).mul(b).mul(b).mul(c).mul(e).mul(e))
            .sub(ce.number(6).mul(a).mul(b).mul(b).mul(d).mul(d).mul(e))
            .sub(ce.number(80).mul(a).mul(b).mul(c).mul(c).mul(d).mul(e))
            .add(ce.number(18).mul(a).mul(b).mul(c).mul(d).mul(d).mul(d))
            .add(ce.number(16).mul(a).mul(c).mul(c).mul(c).mul(c).mul(e))
            .sub(ce.number(4).mul(a).mul(c).mul(c).mul(c).mul(d).mul(d))
            .sub(ce.number(27).mul(b).mul(b).mul(b).mul(b).mul(e).mul(e))
            .add(ce.number(18).mul(b).mul(b).mul(b).mul(c).mul(d).mul(e))
            .sub(ce.number(4).mul(b).mul(b).mul(b).mul(d).mul(d).mul(d))
            .sub(ce.number(4).mul(b).mul(b).mul(c).mul(c).mul(c).mul(e))
            .add(b.mul(b).mul(c).mul(c).mul(d).mul(d));
        }

        return undefined;
      }),
    },

    Polynomial: {
      description:
        'Construct a polynomial from a list of coefficients (highest to lowest degree) and a variable.',
      examples: ['Polynomial([1, 0, 2, 1], x)', 'Polynomial([a, b, c], t)'],
      parameters: {
        coefficients: {
          description:
            'The coefficients, from the highest degree to the constant term; an empty list leaves the call unevaluated.',
          sample: '[1, 0, 2, 1]',
        },
        variable: {
          description: 'The variable of the polynomial.',
          sample: 'x',
        },
      },
      lazy: true,
      signature: '(coefficients: list<value>, variable: symbol) -> value',
      evaluate: withNumericResult(([coeffList, varExpr]) => {
        if (!coeffList || !varExpr) return undefined;
        if (isForcedOperand(varExpr)) {
          varExpr = computedSymbol(varExpr);
          if (!isSymbol(varExpr)) return varExpr;
        }
        const variable = sym(varExpr.canonical);
        if (!variable) return undefined;

        const held = coeffList.canonical;
        const { operand, coeffs } = coefficientsOperand(held, variable);
        // A call that stays unevaluated keeps the operand as it was read, so
        // that the evaluation of a call in it is not lost (and not repeated).
        if (coeffs === undefined || coeffs.length === 0)
          return operand === held
            ? undefined
            : coeffList.engine.function('Polynomial', [
                operand,
                varExpr.canonical,
              ]);

        // Input is descending order, fromCoefficients expects ascending
        const ascending = [...coeffs].reverse();
        return fromCoefficients(ascending, variable);
      }),
    },
  },
  {
    IsCollected: writtenFormPredicate(isCollected, {
      description:
        'True if the expression, as written, has no like terms to collect: no two terms of a sum with the same monomial part (`2x + 3x`, `ab + ba`), no term that repeats a factor (`x·x`) or has two number factors (`2·3x`), and no term `0`, factor `1` or exponent `1`.',
      examples: ['IsCollected(Hold(2x + 3x))', 'IsCollected(Hold(5x + y))'],
    }),
    IsExpanded: writtenFormPredicate(isExpanded, {
      description:
        'True if the expression, as written, is a collected sum in which no product has a sum as a factor and no sum is raised to an integer power other than -1: `a^2 + 2ab + b^2`, not `(a + b)^2` or `2(x + 1)`.',
      examples: [
        'IsExpanded(Hold((a + b)^2))',
        'IsExpanded(Hold(a^2 + 2a*b + b^2))',
      ],
    }),
    IsFactored: writtenFormPredicate(isFactored, {
      description:
        'True if the expression, as written, is a product of factors irreducible over the rationals, with no integer content left in a factor and like factors written as one power: `(x - 1)(x + 1)` and `2(3x + 2)`, not `x^2 - 1`, `6x + 4` or `(x + 1)(x + 1)`.',
      examples: [
        'IsFactored(Hold((x - 1)(x + 1)))',
        'IsFactored(Hold(x^2 - 1))',
      ],
    }),
    IsLowestTerms: writtenFormPredicate(isLowestTerms, {
      description:
        'True if no fraction in the expression, as written, has a numerator and a denominator whose integer coefficients have a common factor: `2/4` and `2x/4` are not in lowest terms. A common factor that is not a number is not looked for.',
      examples: ['IsLowestTerms(Hold(2/4))', 'IsLowestTerms(Hold(x/2))'],
    }),
  },
];

/**
 * The definition of a predicate on the written form of an expression. The
 * operand of `Hold` is read as written: `IsLowestTerms(Hold(2/4))` is
 * `False`. Any other operand is read in its canonical form, which already
 * reduces `2/4` to `1/2`. In both cases the symbols are not replaced by
 * their values.
 */
function writtenFormPredicate(
  test: (expr: Expression) => boolean,
  doc: { description: string; examples: string[] }
): SymbolDefinitions[string] {
  return {
    description: [
      doc.description,
      'Wrap the expression in `Hold` to read it as written: any other operand is read in its canonical form, which already reduces `2/4` to `1/2`.',
    ],
    examples: doc.examples,
    parameters: [
      {
        description: 'The expression to test, usually in a `Hold`.',
        sample: 'Hold(2/4)',
      },
    ],
    lazy: true,
    signature: '(any) -> boolean',
    evaluate: ([x], { engine }) => {
      if (!x) return undefined;
      const written =
        isFunction(x) && isLibraryOperator(x, 'Hold') && x.nops === 1
          ? x.ops[0]
          : x.canonical;
      if (!written.canonical.isValid) return undefined;
      // A symbol with a value is still a variable of the written form: with
      // `x := 2`, `x^2 - 1` is not factored.
      const result = withValueShield(engine, written.symbols, () =>
        test(written)
      );
      return result ? engine.True : engine.False;
    },
  };
}

registerSymbolicServices(POLYNOMIALS_LIBRARY, {
  PolynomialQuotient: { arity: 3, coordinate: 2, result: 'scalar' },
  PolynomialRemainder: { arity: 3, coordinate: 2, result: 'scalar' },
  PolynomialGCD: { arity: 3, coordinate: 2, result: 'scalar' },
  PolynomialDegree: { arity: 2, coordinate: 1, result: 'number' },
  Resultant: {
    arity: 3,
    coordinate: 2,
    result: 'scalar',
    eliminatesCoordinate: true,
  },
  Apart: { arity: 2, coordinate: 1, result: 'scalar' },
  GroebnerBasis: { arity: 2, orderOptions: true, result: 'list' },
  Polynomial: 'construct',
  CoefficientList: 'coefficients',
  Expand: 'transform',
  ExpandAll: 'transform',
});
