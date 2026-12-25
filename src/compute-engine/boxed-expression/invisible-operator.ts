import { flatten } from './flatten.js';
import { imaginaryNumber } from './canonical-utils.js';
import { isImaginaryUnit, isOperatorDef } from './utils.js';
import { isFunctionHolder } from './declared-local.js';
import {
  holdsFunction,
  isInferredDefinition,
  isValueDef,
} from './definition-guards.js';
import type {
  Expression,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
  Scope,
  SymbolInterface,
} from '../global-types.js';
import {
  isFunction,
  isSymbol,
  isString,
  isNumber,
  isFreeName,
} from './type-guards.js';
import { canonicalMultiply } from './arithmetic-mul-div.js';
import { inferNumericArgs } from './validate.js';
import { productMayHaveMatrix } from './matrix-operand.js';
import { shadowsLibraryName } from '../library-shadowing.js';
import {
  computedHeadReading,
  heldJuxtaposition,
  isGroupPostfix,
} from './undecided-juxtaposition.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import {
  typeCouldBeNumericTuple,
  typeIsLinearAlgebraCollection,
} from '../collection-utils.js';
import {
  isProvisionalCaptureOpen,
  noteProvisionalApplication,
  noteProvisionalCall,
  noteValueProduct,
} from './provisional-application.js';
import { isLibraryDefinition } from './implicit-variable-rule.js';
import {
  hasKindArm,
  stripMissingFromType,
  typeContainsMissing,
} from '../../common/type/utils.js';
import { kindTypeNames } from './value-kinds.js';
import {
  isInClosure,
  isInProgramStatement,
  readsPresentValue,
} from '../statement-position.js';

const NUMBER_OR_QUANTITY_TYPE = new BoxedType('number | quantity');
const MATRIX_TYPE = new BoxedType('matrix');
const FUNCTION_TYPE = new BoxedType('function');
const LIST_TYPE = new BoxedType('list');

/**
 * The operand's type with an absence marker set aside: `missing | T` reads
 * as `T`, any other type reads as itself.
 *
 * A restriction (`x {x > 0}`) and a selection with no default clause (a
 * `Which` with no literal-`True` clause, an `If` with no else branch) type
 * `missing | T`: the value may be absent, but when it is present it is a `T`.
 * The absence marker adds a possible OUTCOME; it says nothing about what the
 * value multiplies like when it is there. So every type test that decides
 * whether a juxtaposition is a product reads the operand's type through this
 * helper: `2x{x>0}` is a product exactly as `2x` is, `t P{0 ≤ t ≤ 1}` scales
 * the point list exactly as `t P` does. Testing the raw union instead made
 * each of these a silent `Tuple` — `matches('number')`, `matches('list')`
 * and `isUnknown` all answer `false` for a union with a `missing` member.
 * Only the marker is stripped, so a type that fails the gate on its own
 * merits (`string | number`) still fails it.
 *
 * A `nothing` arm of a union is set aside in the same way. `Numerator` and
 * `Denominator` type `number | nothing` (a call with no operand is
 * `Nothing`), and a product drops a `Nothing` operand (`2·Nothing` is `2`),
 * so `2\operatorname{Numerator}(x)` is a product exactly as
 * `2\operatorname{Abs}(x)` is. Testing the union made it a `Tuple`. Only a
 * top-level arm is set aside: the type `nothing` alone reads as itself.
 */
function typeIgnoringAbsence(x: Expression): BoxedType {
  const t = x.type.type;
  let stripped = typeContainsMissing(t) ? stripMissingFromType(t) : t;
  if (typeof stripped !== 'string' && stripped.kind === 'union') {
    const arms = stripped.types.filter((arm) => arm !== 'nothing');
    if (arms.length !== stripped.types.length)
      stripped = arms.length === 1 ? arms[0] : { kind: 'union', types: arms };
  }
  if (stripped === t) return x.type;
  return stripped === 'never' ? x.type : new BoxedType(stripped);
}

export function canonicalInvisibleOperator(
  ops: ReadonlyArray<Expression>,
  options: {
    engine: ComputeEngine;
    shadowed?: ReadonlySet<string>;
  }
): Expression | null {
  // The outermost call keeps the canonical form of each operand it makes
  // canonical, for the nested calls (see `canonicalOnce()`)
  if (canonicalCache !== undefined) return canonicalJuxtaposition(ops, options);
  canonicalCache = new WeakMap();
  readingCache = new WeakMap();
  try {
    return canonicalJuxtaposition(ops, options);
  } finally {
    canonicalCache = undefined;
    readingCache = undefined;
  }
}

/**
 * The canonical forms of the raw operands made canonical during the
 * outermost call of `canonicalInvisibleOperator()`, and the readings of
 * `readJuxtaposition()` during that call. A nested juxtaposition is read in
 * several places (`lhs.canonical`, `combineFunctionApplications()`, the
 * product route). Without these caches, each level of a nested
 * juxtaposition was made canonical at least twice, which took a time
 * exponential in the depth (`(g(x)(g(x)…)A)A`).
 */
let canonicalCache: WeakMap<Expression, Expression> | undefined;
let readingCache:
  WeakMap<Expression, JuxtapositionReading | undefined> | undefined;

/** The canonical form of `x`, computed once during the outermost call of
 * `canonicalInvisibleOperator()` (see `canonicalCache`). */
function canonicalOnce(x: Expression): Expression {
  if (x.isCanonical || canonicalCache === undefined) return x.canonical;
  let result = canonicalCache.get(x);
  if (result === undefined) {
    result = x.canonical;
    canonicalCache.set(x, result);
  }
  return result;
}

function canonicalJuxtaposition(
  ops: ReadonlyArray<Expression>,
  {
    engine: ce,
    shadowed,
  }: {
    engine: ComputeEngine;
    /**
     * Names a binder BINDS at this point of the tree, which must not be read
     * as references. Only the partial `CanonicalForm[]` pipeline
     * (`canonical.ts`) passes it: it runs before any binder scope exists, so a
     * `Sum` index named `i` would be resolved against the AMBIENT scope and
     * come back as the imaginary unit — once by the `2i` arm below, and again
     * when the product it settles on is canonicalized. The canonical route has
     * a scope and needs none.
     */
    shadowed?: ReadonlySet<string>;
  }
): Expression | null {
  if (ops.length === 0) return null;

  // Does an operand denote a binder's variable? Such an operand must not be
  // canonicalized here, so the product/tuple this function settles on is built
  // RAW and left for the caller to finish once the binding exists. Only the
  // partial-form pipeline ever passes `shadowed`, so the canonical route keeps
  // its existing emission byte for byte.
  const bindsOperand =
    shadowed !== undefined &&
    ops.some((x) => isSymbol(x) && shadowed.has(x.symbol));
  const opForm = bindsOperand ? { canonical: false as const } : undefined;

  const lhs = ops[0];
  if (ops.length === 1) return bindsOperand ? lhs : lhs.canonical;

  if (ops.length === 2) {
    //
    // Is it an implicit addition/mixed fraction, e.g. "3 1/4"
    // Note: the numerators and denominators are limited to 999
    //
    const lhsInteger = asInteger(lhs);
    // A mixed number is written with EXACT integer literals only. A float
    // anywhere (`2.0\frac{1}{3}`, `2\frac{1.0}{3}`) makes the juxtaposition a
    // product, as `2\frac{1+1}{3}` is the product `2·(2/3)`, not `2 + 2/3`.
    const isExactLiteral = (x: Expression | null): boolean =>
      x !== null && isNumber(x) && x.isExact;
    if (!Number.isNaN(lhsInteger) && isExactLiteral(coefficientLiteral(lhs))) {
      const rhs = ops[1];
      if (
        (rhs.operator === 'Divide' || rhs.operator === 'Rational') &&
        isFunction(rhs) &&
        isExactLiteral(rhs.op1) &&
        isExactLiteral(rhs.op2)
      ) {
        const [n, d] = [rhs.op1.canonical.re, rhs.op2.canonical.re];
        if (
          n > 0 &&
          n <= 1000 &&
          d > 1 &&
          d <= 1000 &&
          Number.isInteger(n) &&
          Number.isInteger(d)
        ) {
          let frac = rhs.canonical;
          if (lhsInteger < 0) frac = frac.neg();

          // A fraction that is an integer (`2\frac{4}{2}`) is not a mixed
          // number: the sum is folded, as `2+\frac{4}{2}` is. Kept as
          // `Add(2, 2)`, it had no LaTeX spelling that reads back as itself.
          if (isNumber(frac) && frac.isInteger === true)
            return ce.function('Add', [lhs.canonical, frac]);
          return ce._fn('Add', [lhs.canonical, frac]);
        }
      }
    }

    //
    // Is it a complex (imaginary) number, i.e. "2i"?
    //
    const rhs = ops[1];
    if (
      !Number.isNaN(lhsInteger) &&
      !(isSymbol(rhs) && shadowed?.has(rhs.symbol)) &&
      isImaginaryUnit(rhs)
    ) {
      // The exact pure-imaginary literal, as `i4` and `2i \cdot 3` give:
      // the inexact `ce.complex(0, n)` made `\sqrt{4i}` a float where
      // `\sqrt{i4}` is `\sqrt2(1 + i)`. The coefficient is read from the
      // literal itself, not from `lhsInteger`, which is a double: a
      // coefficient past the safe integers (`12345678901234567890i`) keeps
      // every digit.
      return imaginaryNumber(
        ce,
        coefficientLiteral(lhs) ?? ce.number(lhsInteger)
      );
    }

    //
    // Is it a function application: symbol with a function
    // definition followed by delimiter
    //
    // Note: lhs might be a Subscript (e.g., f_\text{a}) which canonicalizes
    // to a symbol (f_a). Canonicalize first to handle this case.
    const lhsCanon = canonicalOnce(lhs);
    yieldInferredFunctionToOracle(ce, lhsCanon);

    // A head that can hold a function or a number when the pair is evaluated.
    if (!bindsOperand && isSymbol(lhsCanon)) {
      const undecided = undecidedJuxtaposition(ce, lhsCanon, rhs);
      if (undecided !== undefined) return undecided;
    }

    // A name in parentheses is a factor, never the head of an application:
    // `(k)(x - 1)` is `k·(x - 1)`. The application branches below are
    // skipped for it, and the general product route handles the pair.
    const factorHead = isParenthesizedFactorName(ce, lhs);

    // A DECLARED function symbol applied to an argument list that carries a
    // power or a factorial: `(f)(3)^2`, `(\sin)(x)^2`. The postfix binds to
    // the argument list before the juxtaposition is read, so it is rebuilt
    // around the application — `Power(f(3), 2)`, as `f(3)^2` reads. Only a
    // symbol known to be a function qualifies: for a number or an
    // undeclared symbol, `(x)(3)^2` is the product `9x`.
    if (factorHead) {
      // No application reading: see `isParenthesizedFactorName`. A name with
      // no definition yet can still be declared a function later, and a
      // declared function in parentheses is a head. Record the product so
      // the expression is re-derived when the name gains a definition
      // (`provisional-application.ts`).
      if (isSymbol(lhsCanon))
        noteProductReading(
          ce,
          lhsCanon.symbol,
          ce.lookupDefinition(lhsCanon.symbol),
          lhsCanon
        );
    } else if (
      isSymbol(lhsCanon) &&
      isDeclaredFunction(ce, lhsCanon.symbol, lhsCanon)
    ) {
      const applied = applySymbolThroughPostfix(ce, lhsCanon.symbol, rhs);
      if (applied !== undefined) return applied;
    } else if (
      isSymbol(lhsCanon) &&
      !isFunction(rhs, 'Delimiter') &&
      isPostfixOverArgumentList(rhs)
    ) {
      // A head with no type information applied through a power or a
      // factorial: `f(3)^2` is `Power(f(3), 2)`, as it is for a declared
      // function (the rule of the bare-argument-list branch below, which
      // states why the application reading is preferred).
      const def = ce.lookupDefinition(lhsCanon.symbol);
      if (headHasNoTypeInformation(ce, lhsCanon.symbol, def, lhsCanon)) {
        const applied = applyThroughPostfix(ce, rhs, (args) => {
          if (args.some((a) => a.has(lhsCanon.symbol))) return undefined;
          return applyUndeclaredHead(ce, lhsCanon, args);
        });
        if (applied !== undefined) return applied;
      }
      // The product reading below rests on the symbol having no function
      // definition YET: record the application so the expression can be
      // re-derived if the symbol later gains one
      // (`provisional-application.ts`), as the bare-argument-list branch
      // records its own.
      noteProductReading(ce, lhsCanon.symbol, def, lhsCanon);
    }

    if (!factorHead && isSymbol(lhsCanon) && isFunction(rhs, 'Delimiter')) {
      // We have encountered something like `f(a+b)`, where `f` is not
      // defined. But it also could be `x(x+1)` where `x` is a number.
      // So, start with boxing the arguments and see if it makes sense.

      // No arguments, i.e. `f()`? It's definitely a function call.
      if (rhs.nops === 0) {
        const def = ce.lookupDefinition(lhsCanon.symbol);
        if (def) {
          if (isOperatorDef(def)) {
            // It's a known operator, all good (the canonicalization
            // will check the arity)
            return ce.expr([lhsCanon.symbol]);
          }

          if (def.value.type.isUnknown) {
            lhsCanon._infer(() => 'function');
            return ce.expr([lhsCanon.symbol]);
          }

          if (isDeclaredFunction(ce, lhsCanon.symbol, lhsCanon))
            return ce.expr([lhsCanon.symbol]);

          // Uh. Oh. It's a symbol with a value that is not a function.
          return ce.typeError('function', def.value.type, lhsCanon);
        }
        // Boxing declares no name: the call boxed below writes the
        // `function` reading of the head in the environment of the unit
        // (`makeCanonicalFunctionCore()`).
        return ce.expr([lhsCanon.symbol]);
      }

      // Parse the arguments first, in case they reference lhsCanon.symbol
      // i.e. `x(x+1)`.
      // A juxtaposition in the parentheses is made canonical once, by
      // `readJuxtaposition()`, which also gives its factors
      const inner = bindsOperand ? undefined : readJuxtaposition(ce, rhs.op1);
      let args = isFunction(rhs.op1, 'Sequence')
        ? rhs.op1.ops
        : [inner?.canonical ?? rhs.op1];
      args = flatten(args);

      const def = ce.lookupDefinition(lhsCanon.symbol);

      // Explicitly declared as function/operator → function call
      if (isDeclaredFunction(ce, lhsCanon.symbol, lhsCanon)) {
        return ce.function(lhsCanon.symbol, args);
      }

      // Multiple comma-separated args like `f(2, 1)` → always a function call,
      // since commas strongly signal function application, not multiplication.
      if (args.length > 1) {
        // Boxing declares no name: the call boxed below writes the
        // `function` reading of the head in the environment of the unit
        // (`makeCanonicalFunctionCore()`).
        if (def && !isOperatorDef(def) && def.value?.type?.isUnknown) {
          lhsCanon._infer(() => 'function');
        }
        return ce.function(lhsCanon.symbol, args);
      }

      // Single arg: check if it COULD be scalar-numeric.
      // If so, prefer multiplication: q(2q) → q·(2q), not q-as-function(2q).
      // `couldMatch` (overlap), not `matches` (subtype): an argument built
      // from wide-typed operands types as `broadcastable<number>` or `value`
      // rather than `number` — e.g. `1-a` with `a: value`, since arithmetic
      // admits could-be-a-number operands at boxing time — and the product
      // reading must survive that widening (`x(x+1)` with `x: value` is a
      // product). Committed collection types (vectors, matrices, tuples) are
      // disjoint from `number`, so they still fail the gate: a parenthesized
      // collection arg is more likely a function argument.
      const allArgsNumeric = args.every(
        (x) => x.isValid && (x.type.isUnknown || x.type.couldMatch('number'))
      );

      // …but the HEAD decides, not the argument: a head bound to a value that
      // does not multiply (a string, a set, a boolean) can be neither scaled
      // nor applied, and reading the juxtaposition as a product yields a
      // `Multiply` whose type error blames multiplication instead of the
      // actual mistake — the illegal application of a non-function value. Such
      // a head falls through to the function-call route below, matching the
      // `isScalable` gate on the non-numeric branch just after (item 173:
      // the reading must not depend on the argument's type). Heads that are
      // still ambiguous — undeclared, or typed `unknown`/`any`/`expression`/
      // `value` — keep the charitable product reading (`x(x+1)`, `q(2q)`),
      // which is what this branch is for.
      const headCannotMultiply =
        def !== undefined &&
        !isOperatorDef(def) &&
        def.value !== undefined &&
        !isWideValueType(lhsCanon) &&
        !isScalable(lhsCanon);

      // A head with NO type information — undeclared, or auto-declared by
      // the engine from a bare use with its type still unknown
      // (`headHasNoTypeInformation`) — followed by a parenthesized argument
      // is an application: `f(x)` is `f` applied to `x`, `\operatorname{foo}(z)` is
      // `foo` applied to `z`. This is what the spelling means, and a wrong
      // call stays visible (`f(x)` evaluates to itself), while a wrong
      // product is silent (`f·x` is a number). The one exception is an
      // argument that refers to the head: `q(2q)` is the product `2q²`,
      // because a function is not an operand of its own argument. The
      // declaration made here is INFERRED, so a later scalar use or assignment
      // of the head widens it (`x(t+1)` then `x := 5`: the definition is
      // re-derived as a product, see `provisional-application.ts`).
      if (
        allArgsNumeric &&
        headHasNoTypeInformation(ce, lhsCanon.symbol, def, lhsCanon) &&
        !args.some((a) => a.has(lhsCanon.symbol))
      ) {
        return applyUndeclaredHead(ce, lhsCanon, args);
      }

      if (allArgsNumeric && !headCannotMultiply) {
        // The product reading rests on `lhsCanon` having no function
        // definition *yet*: record it so a `Function` literal canonicalized now
        // can be re-derived if the symbol later gains one (see
        // `provisional-application.ts`).
        noteProductReading(ce, lhsCanon.symbol, def, lhsCanon);
        return ce.function(
          'Multiply',
          splicedFactors([lhsCanon, ...args], [undefined, inner]) ?? [
            lhsCanon,
            ...args,
          ]
        );
      }

      // The single argument is non-numeric (e.g. a collection like `\cos(S)`
      // where `S` is bound to a list). If the leading symbol is KNOWN to be a
      // MULTIPLICATIVE value — declared with (or assigned) a numeric or
      // linear-algebra type — it cannot be a function application, so the
      // juxtaposition is multiplication (scaling / broadcast over the
      // collection), matching the scalar-arg case above and the multi-operand
      // invisible-multiplication path. A value that does not multiply (e.g. a
      // string, a set) falls through to the function-call route below, which
      // surfaces the actual mistake (an illegal application of a non-function)
      // rather than a `Multiply` whose type error blames multiplication. An
      // undeclared or unknown-typed symbol stays genuinely ambiguous and also
      // falls through. (Tycho item 13: `k(\cos(S))` with `k` a number and `S` a
      // collection parsed as `k` applied — an illegal application of a number —
      // instead of `k·\cos(S)`. Tycho item 173: same divergence with a
      // COLLECTION-typed head, `A(t-B)` with `A` and `B` lists — the reading
      // must not depend on the argument's type.)
      // The `resolveSymbol` handler's answer for the head counts as the
      // declaration it stands for: a head it resolves to a number or a
      // linear-algebra value multiplies a collection argument as a declared
      // one does (`s(S)` with `s` vouched `real` and `S` a list).
      const oracleType = oracleHeadType(ce, lhsCanon.symbol);
      if (
        (def && !isOperatorDef(def) && def.value && isScalable(lhsCanon)) ||
        (oracleType !== undefined && typeIsScalable(oracleType))
      ) {
        // A head that only the `resolveSymbol` handler vouches for has no
        // definition to follow: nothing is noted for it.
        if (def !== undefined)
          noteProductReading(ce, lhsCanon.symbol, def, lhsCanon);
        return ce.function(
          'Multiply',
          splicedFactors([lhsCanon, ...args], [undefined, inner]) ?? [
            lhsCanon,
            ...args,
          ]
        );
      }

      // Non-numeric args → treat as function call. A head with no type
      // information takes the same route as with a numeric argument, so the
      // application is noted for re-derivation when the head gains a
      // definition or a value (`f(S)` with `S` a list, `f` undeclared).
      if (
        headHasNoTypeInformation(ce, lhsCanon.symbol, def, lhsCanon) &&
        !args.some((a) => a.has(lhsCanon.symbol))
      )
        return applyUndeclaredHead(ce, lhsCanon, args);
      // A head the host declared `unknown` (a value whose type is not known
      // yet) applied to a NON-numeric argument was always read as a call; it
      // takes the same helper so the call is noted, and re-read as a product
      // if the head later gains a value.
      if (def !== undefined && !isOperatorDef(def) && def.value.type.isUnknown)
        return applyUndeclaredHead(ce, lhsCanon, args);
      // Boxing declares no name: the call boxed below writes the
      // `function` reading of the head in the environment of the unit
      // (`makeCanonicalFunctionCore()`).
      return ce.function(lhsCanon.symbol, args);
    }

    // A parenthesized function literal applied to an argument list:
    // `(x \mapsto 2x)(3)`, `((x, y) \mapsto x + y)(2, 3)`. The literal is a
    // function value, and its juxtaposition with a delimited argument list
    // is an application (`Apply`), exactly as it is for a function symbol
    // above — never a product of the literal with the arguments. A power or
    // a factorial that the parser attached to the argument list
    // (`(x \mapsto 2x)(3)^2`) applies to the application.
    if (isFunction(lhsCanon, 'Function')) {
      const applied = applyLiteralThroughPostfix(ce, lhsCanon, rhs);
      if (applied !== undefined) return applied;
    }

    const applied = applySubscriptedFunction(ce, lhs, lhsCanon, rhs);
    if (applied !== undefined) return applied;

    // Is is an index operation, i.e. "v[1,2]"?
    if (
      isSymbol(lhsCanon) &&
      rhs.operator === 'Delimiter' &&
      isFunction(rhs) &&
      isString(rhs.op2) &&
      (rhs.op2.string === '[,]' || rhs.op2.string === '[;]')
    ) {
      const args = isFunction(rhs.op1, 'Sequence') ? rhs.op1.ops : [rhs.op1];
      return ce.function('At', [lhsCanon, ...args]);
    }
  }

  // Lift any nested invisible operators
  // (we do it explicitly here instead of via flatten to avoid
  //  boxing the arguments)
  ops = flattenInvisibleOperator(ops);

  // Text promotion: if any operand is a Text expression or a string,
  // absorb all operands into a single Text. This handles cases like
  // `a \text{ hello } b` where InvisibleOperator wraps math + text,
  // but the semantically correct result is a single Text flow.
  if (ops.some((op) => isFunction(op, 'Text') || isString(op))) {
    const runs: Expression[] = [];
    for (const op of ops) {
      if (isFunction(op, 'Text')) {
        // Flatten Text's inner runs into the parent
        runs.push(...op.ops);
      } else if (op.operator !== 'HorizontalSpacing') {
        runs.push(op.canonical);
      }
    }
    return ce._fn('Text', runs);
  }

  // Combine adjacent (function-symbol, Delimiter) pairs into function
  // applications. This handles cases like `2f \left(x\right)` where
  // the space causes the parser to produce [2, f, Delimiter(x)]
  // instead of [2, f(x)].
  ops = combineFunctionApplications(ce, ops);

  // The juxtaposition was one application: `(x \mapsto x^2)(a)` on the
  // partial-form route, where the literal is still in its `Delimiter` and
  // the two-operand branches above do not see it. It is that application,
  // not a product of one factor.
  if (ops.length === 1) return bindsOperand ? ops[0] : canonicalOnce(ops[0]);

  //
  // Is it a number juxtaposed with a tagged unit expression?
  // e.g. `12\,\mathrm{cm}` or `9.8\,\mathrm{m/s^2}`
  //
  // The unit expression handler in definitions-units.ts wraps recognised
  // units in `['__unit__', unitExpr]`.  We check BEFORE `flatten` because
  // flatten canonicalizes, which would strip the __unit__ wrapper.
  //
  // Filter out HorizontalSpacing (visual-space like `\,`) which
  // canonicalizes to Nothing but hasn't been flattened away yet.
  //
  {
    const significant = ops.filter((x) => x.operator !== 'HorizontalSpacing');
    // A magnitude is a bare number or a measurement `a ± b`.  A parenthesised
    // measurement — `(5.1\pm0.2)\,\mathrm{cm}` — arrives wrapped in a
    // single-argument `Delimiter`, so look through it.  A parenthesised sum
    // — `(1+\pi)\,\mathrm{m}` — is a magnitude too. A negative number,
    // `-3\,\mathrm{m}`, arrives as `Negate(3)` because the parser reads the
    // minus sign as a prefix operator: it is the magnitude `-3`.
    const unwrap = (x: Expression) =>
      isFunction(x, 'Delimiter') && x.nops === 1 ? x.op1 : x;
    // A numeric constant expression (`\pi`, `10^{-30}`, `\frac{\pi}{180}`,
    // `\sqrt{2}`) is a magnitude too: `\pi\,\mathrm{rad}` is the
    // quantity `π rad`.
    const isMagnitude = (x: Expression) => {
      const u = unwrap(x);
      if (isNumber(u) || isFunction(u, 'Measurement')) return true;
      if (isFunction(u, 'Negate') && isNumber(u.op1)) return true;
      if (isNumericConstant(ce, u)) return true;
      return u !== x && (isFunction(u, 'Add') || isFunction(u, 'Subtract'));
    };
    // The canonical handler of `Quantity` boxes the unit resolve-only (a
    // unit name is not a variable, so a name with no definition is not
    // declared in the current scope) and gives it its canonical form, the
    // same tree as the unit of a quantity built by quantity arithmetic.
    // The unit side is tested first: it is a test of the operators only,
    // and `isMagnitude()` can read definitions (`isNumericConstant()`).
    //
    // The unit is the trailing run of unit terms (`taggedUnit()`), as a
    // product: `9.8\,\mathrm{m}\,\mathrm{s}^{-2}` is the quantity
    // `9.8 m/s²`, and `15.9\,\frac{\mathrm{N}}{\mathrm{m}}` the quantity
    // `15.9 N/m`.
    let start = significant.length;
    const units: Expression[] = [];
    while (start > 0) {
      const u = taggedUnit(ce, significant[start - 1]);
      if (u === null) break;
      units.unshift(u);
      start -= 1;
    }
    if (units.length > 0 && start > 0) {
      const unit =
        units.length === 1
          ? units[0]
          : ce.function('Multiply', units, { form: 'raw' });
      const factors = significant.slice(0, start);
      if (factors.length === 1 && isMagnitude(factors[0]))
        return ce.function('Quantity', [unwrap(factors[0]), unit]);
      // A product of numeric constants juxtaposed with a unit is a quantity
      // whose magnitude is that product: `2\pi\,\mathrm{rad}` is the
      // quantity `2π rad`. A product with a factor that is not a constant
      // (`2x\,\mathrm{m}`) is not a quantity.
      if (
        factors.length > 1 &&
        factors.every((x) => isNumber(x) || isNumericConstant(ce, x))
      )
        return ce.function('Quantity', [
          ce.function('Multiply', factors),
          unit,
        ]);
    }
    // A unit before its magnitude: `\mathrm{m}\,5`.
    if (significant.length === 2) {
      const [a, b] = significant;
      if (isFunction(a, '__unit__') && isMagnitude(b))
        return ce.function('Quantity', [unwrap(b), a.op1]);
    }
  }

  //
  // Purely visual horizontal spacing (`\,`, `\;`, `\quad`, …) carries no
  // mathematical meaning. The unit/quantity check above needs these operands
  // (e.g. `12\,\mathrm{cm}`), but past this point they are noise: drop them.
  // If a single significant operand remains, the invisible operator is a
  // no-op — this prevents a trailing space from wrapping the expression in a
  // spurious single-element Tuple (e.g. `\operatorname{hsv}(1,1,1)\,`).
  //
  {
    const significant = ops.filter((x) => x.operator !== 'HorizontalSpacing');
    if (significant.length !== ops.length) {
      if (significant.length === 0) return null;
      if (significant.length === 1) return significant[0].canonical;
      ops = significant;
    }
  }

  // Only call flatten here, because it will bind (auto-declare) the arguments
  // — which is exactly what an operand denoting a binder's variable must not
  // undergo here: `flatten` canonicalizes by default, and canonicalizing a
  // `Sum` index against the AMBIENT scope (the binder's own does not exist
  // yet on the partial-form route) turned an index named `i` into the
  // imaginary unit. Flattening itself is still wanted, so only the
  // canonicalization is suppressed.
  // Each juxtaposition in parentheses among the operands is made canonical
  // once, by `readJuxtaposition()`, which also gives its factors
  const readings = bindsOperand
    ? undefined
    : ops.map((x) => readJuxtaposition(ce, x));
  if (readings !== undefined)
    ops = ops.map((x, i) => readings[i]?.canonical ?? canonicalOnce(x));
  const canonicalFactors = ops;
  ops = flatten(ops, undefined, !bindsOperand);

  //
  // Is it an invisible multiplication?
  // (are all argument numeric or indexable collections?)
  //
  // A `Matrix(…)` operand is matched explicitly so that juxtaposed matrices
  // (e.g. `\begin{pmatrix}…\end{pmatrix}\begin{pmatrix}…\end{pmatrix}`) and
  // scalar·matrix (`2\begin{pmatrix}…\end{pmatrix}`) become a `Multiply` (the
  // matrix product / scaling) rather than a `Tuple`. The `Matrix(…)` wrapper —
  // which `Vector(…)` also canonicalizes to — reports
  // `isIndexedCollection === false`, so the collection test below misses it
  // (raw `List` vectors/matrices are caught by that test).
  //
  // A value-like TYPE: juxtaposition with an operand of this type is
  // multiplication (or scaling), never a silent `Tuple`. A union is
  // value-like when every arm is: `number | list<number>` — the type of a
  // coordinate read off a point-or-point-list helper — is a number or a list
  // of numbers, and `2 · PointX(P)` is scaling in both cases, exactly as the
  // `broadcastable<…>` spelling of the same idea below.
  const valueLikeType = (t: BoxedType): boolean => {
    const raw = t.type;
    if (typeof raw !== 'string' && raw.kind === 'union')
      return raw.types.every((arm) => valueLikeType(new BoxedType(arm)));
    return (
      t.isUnknown ||
      t.type === 'any' ||
      t.type === 'expression' ||
      // `value` is the widest value type — a supertype spanning BOTH
      // scalars and collections (see VALUE_TYPES in common/type). A
      // symbol typed `value` (e.g. inferred from a `(value*)` signature
      // such as `Max`/`Min`) is NOT evidence of collection/point-ness: it
      // carries no constraint at all. Like `any`/`expression`/`unknown`
      // above, the charitable default for juxtaposition is multiplication,
      // not a silent `Tuple`. Concrete collection/tuple operands are still
      // caught by `typeIsLinearAlgebraCollection`/`typeCouldBeNumericTuple`/
      // `isIndexedCollection` below.
      t.type === 'value' ||
      t.matches('number') ||
      // A value of a value kind (a residue class `\overline{3}_{7}x`, a
      // symbol declared `residue`, a `GF8(1)` of a user kind) multiplies:
      // the arithmetic operators admit a kind value, and a kind value beside
      // a symbol, a number or another kind value is a product, never a
      // silent `Tuple`.
      hasKindArm(t.type, kindTypeNames(ce)) ||
      // A `broadcastable<…>`-typed operand — arithmetic over an
      // unknown-return call, e.g. `(2h(x)-1)` with `h: (number) ->
      // unknown` — is a number OR an indexed collection of numbers
      // (see the `Add`/`Multiply` type handlers). Juxtaposition is
      // multiplication in the scalar case and scaling in the collection
      // case, never a silent `Tuple`.
      (typeof t.type !== 'string' && t.type.kind === 'broadcastable') ||
      // Matrix-typed symbols (`M P` → matrix product) are value-like
      // operands: juxtaposition is multiplication, not a silent `Tuple`.
      // A function-typed operand (`f` in `2f` or `f y`, when `f` is a
      // function) also takes the product route, but it is not a factor of
      // a valid product: the product branch below builds it with the
      // signature check of `Multiply`, which reports the `incompatible-type`
      // error that `2\times f` and `f\times y` report. A juxtaposition that
      // is an application (`f(x)`, `\sin x`) never gets here.
      t.matches(MATRIX_TYPE) ||
      t.matches(FUNCTION_TYPE) ||
      // List/vector-typed operands (e.g. `2v` with `v: vector<3>`, or a
      // still-unevaluated `2\frac{[1,2,3]}{8}` whose scaled numerator has
      // type `vector<3>`/`list<number>`) are value-like: juxtaposition is
      // scaling, not a silent `Tuple`. The runtime `isIndexedCollection`
      // test below only catches operands that are already concrete
      // collections (raw `List`), so match the value type here as well.
      // `list` deliberately excludes heterogeneous `tuple` and `set`.
      t.matches(LIST_TYPE) ||
      // A symbol *declared* with an abstract `indexed_collection` /
      // `collection` type but not yet assigned a value (e.g. Tycho's
      // importer head-pre-pass, which derives `indexed_collection` for a
      // List/Range value) is still a value-like operand: juxtaposition is
      // scaling, not a silent `Tuple`. This is the same predicate the
      // `Add`/`Multiply` type handlers use, so the invisible-operator
      // decision stays consistent with them. It deliberately EXCLUDES
      // `tuple` kinds — numeric tuples are handled by `typeCouldBeNumericTuple`
      // just below, and heterogeneous tuples must stay a `Tuple` — and
      // `set` (no scaling semantics).
      typeIsLinearAlgebraCollection(t.type) ||
      // Numeric-tuple-typed operands (points/vectors in ℝⁿ, e.g. `3z`
      // with `z: tuple<number, number>`) are value-like: juxtaposition
      // is scaling. Literal tuples are already caught by the
      // `isIndexedCollection` test below; this covers tuple-typed
      // symbols and unevaluated tuple-typed expressions — with
      // COULD-semantics, so a tuple whose elements type `unknown`
      // (e.g. `PointList(S(x,y,0), S(x,y,1))` with `S: (…) -> unknown`,
      // typed `tuple<unknown, unknown>` and NOT an indexed collection)
      // is scaling too, not a silent nested `Tuple` (Tycho item 30).
      // Heterogeneous tuples (e.g. `tuple<string, number>`) still group
      // as `Tuple`.
      typeCouldBeNumericTuple(t.type)
    );
  };
  if (
    ops.every((x) => {
      // Read through `typeIgnoringAbsence`: a `missing | T` operand
      // multiplies as a `T` does (see the helper).
      const t = typeIgnoringAbsence(x);
      return (
        x.isValid &&
        (valueLikeType(t) ||
          isFunction(x, 'Matrix') ||
          (x.isIndexedCollection && !isString(x)))
      );
    })
  ) {
    // Note: `_fn` rather than `canonicalMultiply` — this function decides
    // *which operator* the juxtaposition is, and leaves the product's own
    // canonicalization to its caller (the `InvisibleOperator` canonical
    // handler in `library/core.ts`, which runs `canonicalMultiply` on the
    // result). Splitting the two steps keeps the multiply-vs-apply decision
    // readable and keeps this function free of arithmetic folding; the
    // product IS still fully canonicalized — `1(2+3)` reduces to `5`.
    //
    // Exception: a product with a function-typed operand (`2f`, `f y`, when
    // `f` is a function) is built with `ce.function()`, which checks the
    // operands against the `(number*) -> number` signature of `Multiply`.
    // The function-typed operand then becomes an `incompatible-type` error,
    // the same result as for the explicit operator (`f\times y`). The
    // juxtaposition and the explicit operator are two spellings of the same
    // product, so they must give the same result. On the partial-form route
    // (`bindsOperand`), the product stays raw and its caller checks it when
    // it canonicalizes it.
    if (
      !bindsOperand &&
      ops.some((x) => {
        const t = typeIgnoringAbsence(x);
        return t.type !== 'never' && t.matches(FUNCTION_TYPE);
      })
    )
      return ce.function('Multiply', ops);
    return ce._fn(
      'Multiply',
      splicedFactors(canonicalFactors, readings) ?? ops,
      opForm
    );
  }

  //
  // If some of the elements are not numeric (or of unknown domain)
  // group them as a Tuple
  //
  return ce._fn('Tuple', ops, opForm);
}

/**
 * A juxtaposition in parentheses, read once: its canonical form, and its
 * canonical factors in their written order when it is a valid product.
 */
type JuxtapositionReading = {
  /** The canonical form, as `.canonical` gives it */
  canonical: Expression;
  /** The factors, when the juxtaposition is a valid product */
  factors: ReadonlyArray<Expression> | undefined;
};

/**
 * Read `x` when it is a raw `InvisibleOperator`, or a raw `Delimiter` with
 * one operand that is a raw `InvisibleOperator`: `(g(x)k(x)g(x))`. Return
 * `undefined` for any other `x`, and when the library definition of
 * `InvisibleOperator` (or of `Delimiter`, for the parentheses) is replaced:
 * the replacement must then make the operand canonical.
 *
 * The canonical form is the one the `canonical` handler of the library
 * `InvisibleOperator` (`library/core.ts`) makes. The factors are the
 * operands of the product before it is sorted. A product made canonical on
 * its own is sorted when it has no matrix, and this loses the written order
 * of factors that can be matrices: with `A` a matrix and `g`, `k` functions
 * that were not declared, `A(g(x)k(x)g(x))` became `A·k(x)·g(x)·g(x)`. The
 * caller can put the factors in the outer product instead (see
 * `splicedFactors()`), and the outer product then sorts all the factors at
 * once (`sortProductOperands()` in `order.ts`).
 *
 * The caller uses the canonical form given here, and does not make `x`
 * canonical again: each level of a nested juxtaposition is then made
 * canonical once, not twice (which took a time exponential in the depth).
 */
export function readJuxtaposition(
  ce: ComputeEngine,
  x: Expression
): JuxtapositionReading | undefined {
  if (x.isCanonical || x.isStructural) return undefined;
  if (readingCache?.has(x)) return readingCache.get(x);
  const reading = readJuxtapositionOnce(ce, x);
  readingCache?.set(x, reading);
  if (reading !== undefined) canonicalCache?.set(x, reading.canonical);
  return reading;
}

function readJuxtapositionOnce(
  ce: ComputeEngine,
  x: Expression
): JuxtapositionReading | undefined {
  if (isFunction(x, 'Delimiter') && x.nops === 1) {
    if (shadowsLibraryName(ce, 'Delimiter')) return undefined;
    x = x.op1;
  }
  if (!isFunction(x, 'InvisibleOperator') || x.isCanonical) return undefined;
  if (shadowsLibraryName(ce, 'InvisibleOperator')) return undefined;
  const y = canonicalInvisibleOperator(x.ops, { engine: ce });
  let reading: JuxtapositionReading;
  if (!y) reading = { canonical: ce.Nothing, factors: undefined };
  else if (isFunction(y, 'Multiply') && y.isValid) {
    // Narrow the valueless factors as the `InvisibleOperator` canonical
    // handler does (`library/core.ts`): in `3(b c)` and `a(b c)`, `b` and `c`
    // are inferred numbers, as in `3(b\cdot c)`.
    inferNumericArgs(ce, y.ops);
    reading = { canonical: canonicalMultiply(ce, y.ops), factors: y.ops };
  } else reading = { canonical: y, factors: undefined };
  // The `InvisibleOperator` in parentheses has the same canonical form
  canonicalCache?.set(x, reading.canonical);
  return reading;
}

/**
 * The canonical operands `xs` of a product, with the factors of each
 * juxtaposition that is a product (`readings[i].factors`) put in the place
 * of its canonical form. Return `undefined` when no operand is such a
 * juxtaposition, and when the product cannot have a matrix factor
 * (`productMayHaveMatrix()`): the order of the factors then does not
 * matter, and the nested products are kept as they were.
 */
function splicedFactors(
  xs: ReadonlyArray<Expression>,
  readings: ReadonlyArray<JuxtapositionReading | undefined> | undefined
): ReadonlyArray<Expression> | undefined {
  if (readings === undefined || readings.every((r) => r?.factors === undefined))
    return undefined;
  const factors = flatten(
    xs.flatMap((x, i) => readings[i]?.factors ?? [x]),
    undefined,
    false
  );
  return productMayHaveMatrix(factors) ? factors : undefined;
}

function flattenInvisibleOperator(
  ops: ReadonlyArray<Expression>
): Expression[] {
  const ys: Expression[] = [];
  for (const x of ops) {
    if (isFunction(x, 'InvisibleOperator'))
      ys.push(...flattenInvisibleOperator(x.ops));
    else ys.push(x);
  }
  return ys;
}

/** The arguments a delimited argument list holds: none for `()`, the
 * sequence's operands for `(a, b)`, the one operand otherwise. */
function delimitedArguments(delim: Expression): ReadonlyArray<Expression> {
  if (!isFunction(delim, 'Delimiter') || delim.nops === 0) return [];
  const inner = delim.op1;
  return flatten(isFunction(inner, 'Sequence') ? inner.ops : [inner]);
}

/** Is this delimiter an index bracket (`v[1, 2]`), not an argument list? */
function isIndexDelimiter(delim: Expression): boolean {
  return (
    isFunction(delim, 'Delimiter') &&
    isString(delim.op2) &&
    (delim.op2.string === '[,]' || delim.op2.string === '[;]')
  );
}

/**
 * Rebuild the postfix operators the parser attached to a delimited argument
 * list around the application `build(args)` of that list: for
 * `Power(Factorial(Delimiter(3)), 2)` — the right side of `(f)(3)!^2` — the
 * result is `Power(Factorial(build([3])), 2)`. A bare argument list is the
 * application itself. An index bracket (`[…]`), or anything that is not a
 * postfix (`isPostfix`) over a delimited list, answers `undefined`.
 */
function applyThroughPostfix(
  ce: ComputeEngine,
  rhs: Expression,
  build: (args: ReadonlyArray<Expression>) => Expression | undefined,
  isPostfix: PostfixTest = isPostfixOperation
): Expression | undefined {
  if (isFunction(rhs, 'Delimiter')) {
    if (isIndexDelimiter(rhs)) return undefined;
    return build(delimitedArguments(rhs));
  }
  if (isPostfix(rhs)) {
    const inner = applyThroughPostfix(ce, rhs.op1, build, isPostfix);
    if (inner === undefined) return undefined;
    return ce.function(rhs.operator, [inner, ...rhs.ops.slice(1)]);
  }
  return undefined;
}

/** Which postfixes of an argument list apply to the call: those of
 * `isPostfixOperation()`, or also a transpose (`isGroupPostfix()`), when the
 * head is a subscripted function. */
type PostfixTest = (x: Expression) => x is Expression & FunctionInterface;

/** Is `x` a power, a factorial or a double factorial? */
function isPostfixOperation(
  x: Expression
): x is Expression & FunctionInterface {
  return (
    isFunction(x, 'Power') ||
    isFunction(x, 'Factorial') ||
    isFunction(x, 'Factorial2')
  );
}

/** Is `rhs` a postfix (`isPostfix`) — possibly a chain of them — over a
 * delimited argument list that is not an index bracket? */
function isPostfixOverArgumentList(
  rhs: Expression,
  isPostfix: PostfixTest = isPostfixOperation
): boolean {
  if (isFunction(rhs, 'Delimiter')) return !isIndexDelimiter(rhs);
  if (isPostfix(rhs)) return isPostfixOverArgumentList(rhs.op1, isPostfix);
  return false;
}

/**
 * The application of a function literal to a delimited argument list,
 * `Apply(literal, ...args)`, or `undefined` when `rhs` is not one. A power
 * or a factorial that the parser attached to the argument list
 * (`(x \mapsto 2x)(3)^2`, `(x \mapsto 2x)(3)!^2`) binds tighter than the
 * juxtaposition, so it is rebuilt around the application.
 */
function applyLiteralThroughPostfix(
  ce: ComputeEngine,
  literal: Expression,
  rhs: Expression
): Expression | undefined {
  return applyThroughPostfix(ce, rhs, (args) =>
    ce.function('Apply', [literal, ...args])
  );
}

/** The operators of a numeric constant expression (see
 * `isNumericConstant()`). */
const NUMERIC_CONSTANT_OPERATORS = new Set([
  'Negate',
  'Multiply',
  // A juxtaposition inside the expression (`3\pi` in `\frac{3\pi}{2}`),
  // whose operands are all constants, is a product.
  'InvisibleOperator',
  'Divide',
  'Power',
  'Sqrt',
  'Root',
  'Rational',
]);

/**
 * The unit of a unit term of a juxtaposition, not canonical, or `null` when
 * `x` is not a unit term. A unit term is a unit tagged by the parser,
 * `['__unit__', u]` (`\mathrm{m}`, `\text{m}`), or a quotient or a product
 * whose operands are all unit terms: `\frac{\mathrm{N}}{\mathrm{m}}` is the
 * unit `N/m`, and `\frac{\mathrm{kg}\,\mathrm{m}}{\mathrm{s}^2}` the unit
 * `kg·m/s²`. A quotient with an operand that is not a unit term
 * (`\frac{\mathrm{m}}{2}`, `\frac{x}{\mathrm{s}}`) is not a unit term.
 */
function taggedUnit(ce: ComputeEngine, x: Expression): Expression | null {
  if (!isFunction(x)) return null;
  if (x.operator === '__unit__') return x.nops >= 1 ? x.op1 : null;
  if (x.operator === 'Divide' && x.nops === 2) {
    const num = taggedUnit(ce, x.op1);
    const den = num === null ? null : taggedUnit(ce, x.op2);
    if (num === null || den === null) return null;
    return ce.function('Divide', [num, den], { form: 'raw' });
  }
  if (x.operator === 'Multiply' || x.operator === 'InvisibleOperator') {
    const units: Expression[] = [];
    for (const op of x.ops) {
      if (op.operator === 'HorizontalSpacing') continue;
      const u = taggedUnit(ce, op);
      if (u === null) return null;
      units.push(u);
    }
    if (units.length === 0) return null;
    return units.length === 1
      ? units[0]
      : ce.function('Multiply', units, { form: 'raw' });
  }
  return null;
}

/**
 * True when the non-canonical expression `x` is a real numeric constant
 * expression: a constant symbol with a real value (`Pi`, `ExponentialE`), or
 * a product, quotient, power, root or negation of number literals and such
 * symbols (`10^{-30}`, `\frac{\pi}{180}`, `\frac{3\pi}{2}`, `\sqrt{2}`). A number literal
 * alone is not one: the caller tests it first.
 *
 * The value must be real and finite: `\sqrt{-1}` (the imaginary unit),
 * `\frac{1}{0}` (complex infinity) and `\frac{0}{0}` are not magnitudes, so
 * `\sqrt{-1}\,\mathrm{m}` stays a product. This is read from the type of
 * the canonical form of `x`.
 *
 * The test first reads the operators and the definitions of the symbols. A
 * symbol with no definition (`x`) makes the answer false before `x` is
 * given a canonical form, so the test declares no symbol.
 */
function isNumericConstant(ce: ComputeEngine, x: Expression): boolean {
  const leavesAreConstant = (y: Expression): boolean => {
    if (isNumber(y)) return true;
    if (isSymbol(y)) {
      const def = ce.lookupDefinition(y.symbol);
      return (
        isValueDef(def) &&
        def.value.isConstant === true &&
        def.value.type.matches('real')
      );
    }
    return (
      isFunction(y) &&
      NUMERIC_CONSTANT_OPERATORS.has(y.operator) &&
      y.ops.every(leavesAreConstant)
    );
  };
  return (
    !isNumber(x) &&
    leavesAreConstant(x) &&
    x.canonical.type.matches('finite_real')
  );
}

/** Is `name` a function — an operator, a value whose type is a function type,
 * or a variable of a wider type (`any`) that holds a function now? The test
 * the adjacent-pair combiner applies before it reads `f (x)` as a call.
 *
 * The last case is noted (`noteProvisionalCall()`): a stored body is derived
 * again when the variable gets a value that is not a function, and then reads
 * a product.
 *
 * `occurrence` is the canonical occurrence of `name` being read, when the
 * caller has one. A free name (`isFreeName()`, `binding-unit.ts`) has no
 * definition: its type is read instead (rule 4 of
 * `docs/plans/2026-11-09-binding-units-slice-1-spec.md`), which holds the
 * requirements of its own unit. */
function isDeclaredFunction(
  ce: ComputeEngine,
  name: string,
  occurrence?: Expression
): boolean {
  if (isFreeName(occurrence)) {
    const type = occurrence!.type;
    return !type.isUnknown && type.matches('function');
  }
  const def = ce.lookupDefinition(name);
  if (def === undefined) return false;
  if (isOperatorDef(def) || def.value?.type?.matches('function') === true)
    return true;
  if (!variableHoldsFunction(ce, name, def)) return false;
  if (canBeWrittenLater(ce, name, def.value)) noteProvisionalCall(name);
  return true;
}

/** Whether a stored body that reads the variable `name`, whose definition is
 * `def`, is derived again when the variable gets another value. A variable of
 * a program is shadowed while its program is made canonical, and a statement
 * or a later program can write it. A parameter of a function literal and a
 * local of a block get their value in a run of the body. */
function canBeWrittenLater(
  ce: ComputeEngine,
  name: string,
  def: { _programVariable: boolean }
): boolean {
  return (
    !ce._isShadowedParameter(name) ||
    (def._programVariable && !ce._isFunctionLiteralParameter(name))
  );
}

/** Whether the variable `name`, whose definition is `def`, holds a function:
 * its value when it has one, otherwise what the block that declares it gives
 * to it (`markFunctionHolder()`). The answer is `false` for a parameter of a
 * function literal, which has no value while the body is made canonical:
 * `def` can then be a variable of an enclosing scope that it shadows. */
function variableHoldsFunction(
  ce: ComputeEngine,
  name: string,
  def: ReturnType<ComputeEngine['lookupDefinition']>
): boolean {
  if (!isValueDef(def) || ce._isFunctionLiteralParameter(name)) return false;
  // `storedValue` hides a number in a type computation
  // (`static-typing-view.ts`), and `_presentValue` does not.
  const { _presentValue: present } = def.value as {
    _presentValue?: Expression;
  };
  return present === undefined && def.value.storedValue === undefined
    ? isFunctionHolder(def.value) === true
    : holdsFunction(def);
}

/**
 * Whether the head `head` of a juxtaposition can hold a function or a number
 * when the juxtaposition is evaluated, and its type and its block do not tell
 * which one. The type is `any`, `expression`, or a declared `unknown`, and the
 * name is one of these:
 *
 * - a parameter of a function literal, declared with that type: each call can
 *   give it another value;
 * - a variable that a closure reads: a later write does not derive the closure
 *   again, as it does the literal that a definition holds
 *   (`provisional-application.ts`);
 * - a variable that a statement of a program reads, when an `Assign` of its
 *   block can give it a function, or when an earlier program declared it: a
 *   statement that runs before can write it (`readsPresentValue()`).
 */
function isUndecidedHead(
  ce: ComputeEngine,
  head: Expression & SymbolInterface
): boolean {
  const name = head.symbol;
  const type = typeIgnoringAbsence(head);
  if (!type.isUnknown && type.type !== 'any' && type.type !== 'expression')
    return false;
  if (ce._isFunctionLiteralParameter(name)) {
    if (ce._isLiftedBodyParameter(name) || isBoundInLiteral(ce, name))
      return false;
    return ce._shadowedParameterType(name) !== undefined;
  }
  const def = ce.lookupDefinition(name);
  if (!isValueDef(def) || isLibraryDefinition(ce, name, def)) return false;
  const variable = def.value;
  if (type.isUnknown && variable.inferredType) return false;
  const isSettled = isFunctionHolder(variable) !== undefined;
  if (variable.isConstant)
    return !isSettled && variable.storedValue === undefined;
  // A local of a block gets every value in the block.
  if (variable._blockLocal && !variable._programVariable) return !isSettled;
  if (isInClosure()) return variable._programVariable || isInProgramStatement();
  return !isSettled && isInProgramStatement() && !readsPresentValue(name);
}

/** Whether a binder inside the function literal that binds the parameter
 * `name` binds the same name (a `Sum` index, a comprehension index), and so
 * hides the parameter. The same walk as `lookupApplicable()`
 * (`function-utils.ts`). */
function isBoundInLiteral(ce: ComputeEngine, name: string): boolean {
  const boundary = ce._shadowedParameterBoundary(name);
  for (
    let s: Scope | null | undefined = ce.context?.lexicalScope;
    s && s !== boundary;
    s = s.parent
  )
    if (s.binderNames?.has(name) === true) return true;
  return false;
}

/**
 * The juxtaposition of the name `head` and the argument list `rhs`, kept
 * undecided: `CallOrMultiply(head, argument, …postfixes)`, whose evaluation
 * reads a call or a product (`decidedJuxtaposition()`). The postfixes are those
 * that the parser attached to the argument list, the innermost first: an
 * exponent, or the symbol of an operator (`Factorial`).
 * They apply to the call `f(2)^2`, and to the factor in the product `f·2^2`.
 *
 * `undefined` when `rhs` is not an argument list, or when the head tells the
 * reading (`isUndecidedHead()`). An argument list with no argument, or with
 * more than one, is always the one of a call.
 */
function undecidedJuxtaposition(
  ce: ComputeEngine,
  head: Expression & SymbolInterface,
  rhs: Expression
): Expression | undefined {
  if (!isPostfixOverArgumentList(rhs) || !isUndecidedHead(ce, head))
    return undefined;
  return heldWithPostfixes(ce, head, rhs, (args) =>
    ce.function(head.symbol, args)
  );
}

/** `CallOrMultiply(head, argument, …postfixes)` for the argument list `rhs`
 * and its postfixes. Several arguments after a computed head are held as one
 * `Sequence`. The answer is the call that `call` makes when the list has no
 * argument, or when it has several and the head is a name. */
function heldWithPostfixes(
  ce: ComputeEngine,
  head: Expression,
  rhs: Expression,
  call: (args: ReadonlyArray<Expression>) => Expression
): Expression | undefined {
  const postfixes: Expression[] = [];
  let list = rhs;
  while (isFunction(list) && list.operator !== 'Delimiter') {
    postfixes.unshift(
      list.operator === 'Power' ? list.op2.canonical : ce.symbol(list.operator)
    );
    list = list.op1;
  }
  const args = delimitedArguments(list);
  if (args.length === 0 || (args.length > 1 && isSymbol(head)))
    return applyThroughPostfix(ce, rhs, call, isGroupPostfix);
  const argument =
    args.length === 1 ? args[0].canonical : ce.function('Sequence', args);
  return heldJuxtaposition(ce, [head, argument, ...postfixes]);
}

/**
 * The application of a subscript on a function to the argument list `rhs`.
 * `written` is the subscript as written, and `head` its canonical form.
 *
 * `f_1` is the call `f(1)`. When its result is a function
 * (`P(n) = (x \mapsto nx)`, or `P(n, x) = nx`), `P_2(3)` applies it. When only
 * the evaluation tells what the result is, the pair is kept undecided. When
 * the result is another value, the answer is `undefined`: `f_1(2)` is the
 * product `f(1)(2)`.
 *
 * A subscript on a function with no definition (`Subscript(u, n+1)` with `u`
 * declared `function`) stays a `Subscript`, and is applied.
 */
function applySubscriptedFunction(
  ce: ComputeEngine,
  written: Expression,
  head: Expression,
  rhs: Expression
): Expression | undefined {
  if (
    !isFunction(written, 'Subscript') ||
    !isSymbol(written.op1) ||
    !isFunction(head) ||
    !isPostfixOverArgumentList(rhs, isGroupPostfix)
  )
    return undefined;
  const name = written.op1.symbol;
  const apply = (args: ReadonlyArray<Expression>) =>
    ce.function('Apply', [head, ...args]);
  if (head.operator === 'Subscript')
    return isDeclaredFunction(ce, name)
      ? applyThroughPostfix(ce, rhs, apply, isGroupPostfix)
      : undefined;
  if (head.operator !== name) return undefined;
  const reading = computedHeadReading(head);
  if (reading === 'product') return undefined;
  return reading === 'call'
    ? applyThroughPostfix(ce, rhs, apply, isGroupPostfix)
    : heldWithPostfixes(ce, head, rhs, apply);
}

/**
 * Let the `resolveSymbol` handler's answer outrank the engine's own guess:
 * a head that was declared a FUNCTION only because it was applied before
 * (an inferred declaration with no body) is retyped to the value type the
 * handler answers, in place, so every later read of the head — this
 * juxtaposition's and the scope's — sees a value. A declaration the host
 * made, or one that holds a value, stands: the handler supplements the
 * scope, it does not override the host. Returns whether the head was
 * retyped.
 */
function yieldInferredFunctionToOracle(
  ce: ComputeEngine,
  head: Expression
): boolean {
  if (!isSymbol(head)) return false;
  const def = ce.lookupDefinition(head.symbol);
  if (def === undefined || isOperatorDef(def)) return false;
  // The STORED value: a guess with nothing behind it, even while a value is
  // shielded (the same reading `_infer` makes before it replaces a type).
  if (!def.value.inferredType || def.value.storedValue !== undefined)
    return false;
  if (!def.value.type.matches(FUNCTION_TYPE)) return false;
  const resolved = oracleHeadType(ce, head.symbol);
  if (resolved === undefined || !oracleTypeIsValue(resolved)) return false;
  return head._infer(() => resolved.type, 'replace');
}

/**
 * The application of a declared function symbol through a power or a
 * factorial the parser attached to its argument list — `(f)(3)^2` is
 * `Power(f(3), 2)`, `(f)(3)!^2` is `Power(Factorial(f(3)), 2)` — or
 * `undefined` when `rhs` is not such a postfix over a delimited argument
 * list. With `bareList`, a bare argument list is the application too;
 * without it the bare list is left to the symbol branch, which owns the
 * declaration-dependent reading of `f(x)`.
 */
function applySymbolThroughPostfix(
  ce: ComputeEngine,
  name: string,
  rhs: Expression,
  bareList = false
): Expression | undefined {
  if (!bareList && isFunction(rhs, 'Delimiter')) return undefined;
  return applyThroughPostfix(ce, rhs, (args) => ce.function(name, args));
}

/** The name of a function symbol written bare (`f`) or parenthesized
 * (`(f)`), or `undefined`. A parenthesized name that is a factor
 * (`isParenthesizedFactorName`) is not a function symbol here. */
function functionSymbolOf(
  ce: ComputeEngine,
  op: Expression
): string | undefined {
  if (isParenthesizedFactorName(ce, op)) return undefined;
  const sym =
    isFunction(op, 'Delimiter') && op.nops === 1 ? canonicalOnce(op.op1) : op;
  if (!isSymbol(sym)) return undefined;
  // A bare head is a raw symbol: a free name is read through its canonical
  // occurrence, which holds the `function` reading that an earlier call of
  // the name wrote in the unit (`g(x)g(x)^{-1}`).
  const occurrence = occurrenceOf(sym, ce.lookupDefinition(sym.symbol)) ?? sym;
  if (!isDeclaredFunction(ce, sym.symbol, occurrence)) return undefined;
  return sym.symbol;
}

/**
 * Whether `op` is a name in parentheses, such as `(k)`, that a juxtaposition
 * reads as a factor and never as the head of a function application. With
 * this rule `(k)(x - 1)` is the product `k·(x - 1)`, `(a)(b)` is `a·b` and
 * `(m)(x) + b` is `m·x + b`, in the strict and the lenient grammar. The same
 * name without parentheses keeps the application rules: `k(x - 1)` can still
 * be an application.
 *
 * A name with a function declaration that the library or the host made keeps
 * the application reading: an operator such as `\sin`, or a value whose
 * declared type is a function type. So `(f)(3)^2` is `f(3)^2` when `f` is
 * declared a function. A function type that the engine only inferred from an
 * earlier use of the name (`f(x)`) does not count, because that inference is
 * itself a guess from a juxtaposition.
 */
function isParenthesizedFactorName(ce: ComputeEngine, op: Expression): boolean {
  if (!isFunction(op, 'Delimiter') || op.nops !== 1) return false;
  const sym = canonicalOnce(op.op1);
  if (!isSymbol(sym)) return false;
  const def = ce.lookupDefinition(sym.symbol);
  if (def === undefined) return true;
  if (isOperatorDef(def)) return false;
  if (def.value?.type?.matches('function') !== true)
    return !variableHoldsFunction(ce, sym.symbol, def);
  return isInferredDefinition(def);
}

/** A function literal, bare or parenthesized at any depth
 * (`((x \mapsto 2x))`), or `undefined`. The parenthesized form is read
 * through its canonical body, which unwraps every redundant delimiter, as
 * the two-operand path does through `lhs.canonical`. */
function functionLiteralOf(op: Expression): Expression | undefined {
  if (isFunction(op, 'Function')) return op;
  if (isFunction(op, 'Delimiter') && op.nops === 1) {
    const inner = canonicalOnce(op.op1);
    if (isFunction(inner, 'Function')) return inner;
  }
  return undefined;
}

/**
 * Scan for adjacent (symbol, Delimiter) pairs where the symbol is a known
 * function, and combine them into function applications. An adjacent
 * (function literal, Delimiter) pair is an application too:
 * `2(x \mapsto 2x)(3)` is `2 · Apply(x \mapsto 2x, 3)`.
 *
 * For example, [2, f, Delimiter(x)] → [2, f(x)] when f is declared as
 * a function.  This handles cases like `2f \left(x\right)` where a
 * space between the function name and `\left` prevents the parser from
 * recognising the function call.
 */
function combineFunctionApplications(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression[] {
  const result: Expression[] = [];
  let i = 0;
  while (i < ops.length) {
    const op = ops[i];
    const literal = i < ops.length - 1 ? functionLiteralOf(op) : undefined;
    const applied =
      literal !== undefined
        ? applyLiteralThroughPostfix(ce, literal.canonical, ops[i + 1])
        : i < ops.length - 1 && isFunction(op, 'Subscript')
          ? applySubscriptedFunction(ce, op, canonicalOnce(op), ops[i + 1])
          : undefined;
    if (applied !== undefined) {
      result.push(applied);
      i += 2;
      continue;
    }
    // A declared function symbol, bare or parenthesized, applied to an
    // argument list that carries a power or a factorial (`2f(3)^2` after a
    // space, `2(f)(3)^2`), or a PARENTHESIZED one applied to a bare
    // argument list (`2(f)(3)`): the application, as on the two-operand
    // path. A bare symbol before a bare argument list is the arm below,
    // which owns the declaration-dependent reading.
    // The head may be written bare (`b`) or parenthesized (`(b)`), as
    // `functionSymbolOf` reads it; the handler's answer applies to both.
    if (i < ops.length - 1) {
      const head =
        isFunction(op, 'Delimiter') && op.nops === 1
          ? canonicalOnce(op.op1)
          : isSymbol(op)
            ? op.canonical
            : undefined;
      if (head !== undefined) yieldInferredFunctionToOracle(ce, head);
      if (isSymbol(head)) {
        const undecided = undecidedJuxtaposition(ce, head, ops[i + 1]);
        if (undecided !== undefined) {
          result.push(undecided);
          i += 2;
          continue;
        }
      }
    }
    const fnName = i < ops.length - 1 ? functionSymbolOf(ce, op) : undefined;
    if (fnName !== undefined) {
      const applied = applySymbolThroughPostfix(
        ce,
        fnName,
        ops[i + 1],
        isFunction(op, 'Delimiter')
      );
      if (applied !== undefined) {
        result.push(applied);
        i += 2;
        continue;
      }
    } else if (
      i < ops.length - 1 &&
      isSymbol(op) &&
      !isFunction(ops[i + 1], 'Delimiter') &&
      isPostfixOverArgumentList(ops[i + 1])
    ) {
      // A head with no type information applied through a power or a
      // factorial (`2f(3)^2`): the application, as on the two-operand route.
      const def = ce.lookupDefinition(op.symbol);
      const occurrence = occurrenceOf(op, def);
      if (headHasNoTypeInformation(ce, op.symbol, def, occurrence)) {
        const head = op.canonical;
        const applied = isSymbol(head)
          ? applyThroughPostfix(ce, ops[i + 1], (args) => {
              if (args.some((a) => a.has(head.symbol))) return undefined;
              return applyUndeclaredHead(ce, head, args);
            })
          : undefined;
        if (applied !== undefined) {
          result.push(applied);
          i += 2;
          continue;
        }
      }
      // The postfix pair stays two multiplication operands only because
      // the symbol has no function definition YET — record it, as for a
      // bare argument list below.
      noteProductReading(ce, op.symbol, def, occurrence);
    }
    if (
      i < ops.length - 1 &&
      isSymbol(op) &&
      isFunction(ops[i + 1], 'Delimiter')
    ) {
      const symName = op.symbol;
      const def = ce.lookupDefinition(symName);
      const occurrence = occurrenceOf(op, def);
      const delim = ops[i + 1] as Expression & {
        op1: Expression;
        ops: ReadonlyArray<Expression>;
      };

      // Already declared as function/operator → function call
      if (isDeclaredFunction(ce, symName, occurrence)) {
        let args: ReadonlyArray<Expression> = delim.op1
          ? isFunction(delim.op1, 'Sequence')
            ? delim.op1.ops
            : [delim.op1]
          : [];
        args = flatten(args);
        result.push(ce.function(symName, args));
        i += 2;
        continue;
      }

      // Undeclared symbol with multiple comma-separated args → auto-declare
      // as function (mirrors the 2-operand path behavior at line 106-111)
      if (delim.op1 && isFunction(delim.op1, 'Sequence')) {
        let args: ReadonlyArray<Expression> = delim.op1.ops;
        args = flatten(args);
        if (args.length > 1) {
          // Boxing declares no name: the call boxed below writes the
          // `function` reading of the head in the environment of the unit
          // (`makeCanonicalFunctionCore()`).
          if (def && !isOperatorDef(def) && def.value?.type?.isUnknown) {
            op.canonical._infer(() => 'function');
          }
          result.push(ce.function(symName, args));
          i += 2;
          continue;
        }
      }

      // A head with no type information before an argument list is an
      // application here too: `2f(x)` is `2 · f(x)`. Same rule and same
      // exception as the two-operand route (`x y(2y)` keeps `y(2y)` a
      // product).
      if (headHasNoTypeInformation(ce, symName, def, occurrence) && delim.op1) {
        const args = flatten(
          isFunction(delim.op1, 'Sequence') ? delim.op1.ops : [delim.op1]
        );
        // Canonicalizing the argument list above can DECLARE the head as a
        // function, because the argument applies it: `f(yf(x))` declares `f`
        // from the inner `f(x)`. The definition read into `def` predates that
        // declaration, so the reading must be settled again here, before the
        // self-reference exception below turns the pair into a product. The
        // two-operand route gets this for free — it flattens the arguments
        // first and only then looks the head up ("Parse the arguments first,
        // in case they reference lhsCanon.symbol") — and a declared function
        // applied to an argument that mentions it is a call there too.
        if (isDeclaredFunction(ce, symName, occurrence)) {
          result.push(ce.function(symName, args));
          i += 2;
          continue;
        }
        const head = op.canonical;
        if (isSymbol(head) && !args.some((a) => a.has(symName))) {
          result.push(applyUndeclaredHead(ce, head, args));
          i += 2;
          continue;
        }
      }
      // The pair stays two multiplication operands only because `symName` has
      // no function definition *yet* — record it (see the same note in
      // `canonicalInvisibleOperator`).
      noteProductReading(ce, symName, def, occurrence);
    }
    result.push(ops[i]);
    i++;
  }
  return result;
}

/**
 * Whether a value-typed operand MULTIPLIES: a number, or a linear-algebra
 * value (matrix, list/vector, abstract `collection`/`indexed_collection`,
 * numeric tuple). These are exactly the value-like operands the multi-operand
 * invisible-multiplication path below reads as a product, so a juxtaposition
 * `A(…)` on such a head is a product too — whatever the parenthesized
 * argument's type (Tycho items 13 and 173).
 *
 * Deliberately excludes `unknown`/`any`/`expression`/`value` (a head that
 * could still turn out to be a function stays an application — item 152) and
 * values with no scaling semantics (`string`, `set`), whose application error
 * correctly blames the illegal application rather than a `Multiply`.
 */
function isScalable(x: Expression): boolean {
  // Read through `typeIgnoringAbsence`: a `missing | T` head scales as a
  // `T` does (see the helper).
  return typeIsScalable(typeIgnoringAbsence(x));
}

/** The type half of `isScalable`, shared with the `resolveSymbol` answer for
 * a head (`oracleHeadType`), which is a type with no expression. */
function typeIsScalable(t: BoxedType): boolean {
  return (
    // The product of two quantities has the type `number | quantity`.
    t.matches(NUMBER_OR_QUANTITY_TYPE) ||
    t.matches(MATRIX_TYPE) ||
    t.matches(LIST_TYPE) ||
    // A `broadcastable<…>`-typed head is a number OR an indexed collection
    // of numbers (never a function), exactly as the multi-operand gate
    // below reads it — omitting it here made `A(B)` on such a head an
    // application while `A B` multiplied, the argument-shape dependence
    // item 173 removed.
    (typeof t.type !== 'string' && t.type.kind === 'broadcastable') ||
    typeIsLinearAlgebraCollection(t.type) ||
    typeCouldBeNumericTuple(t.type)
  );
}

/**
 * Whether the head's type is too WIDE to settle the multiply-vs-apply reading:
 * `unknown`, or one of the supertypes spanning both scalars and collections
 * (`any`, `expression`, `value`). These are exactly the wide-type arms of the
 * multi-operand invisible-multiplication gate below, which reads them as
 * products; the scalar-argument branch does too, so only a head with a
 * CONCRETE non-multiplicative type is diverted to the application route.
 */
function isWideValueType(x: Expression): boolean {
  // Read through `typeIgnoringAbsence`: `missing | unknown` is as wide as
  // `unknown` (see the helper).
  const bt = typeIgnoringAbsence(x);
  const t = bt.type;
  return bt.isUnknown || t === 'any' || t === 'expression' || t === 'value';
}

/**
 * Whether the head carries NO type information: it is undeclared, or it was
 * auto-declared by the engine from a bare use and its type is still unknown.
 * A head declared with any concrete type — a number, a collection, `value`,
 * `any` — is settled by that type, and so is a head that has a value or an
 * operator definition. A head the HOST declared with the type `unknown` is
 * settled too: that declaration says the name is a value whose type is not
 * known yet (a document manager pre-declares its value heads so, `k` before
 * `k = 0.6` is assigned), and `k(1 - w)` is then the product it is once the
 * value arrives. Only an INFERRED unknown — the engine's own placeholder for
 * a free symbol — carries no information.
 *
 * A PARAMETER of the function literal being canonicalized that has no type
 * annotation, and no type that the caller of the literal supplies, carries
 * no type information either: `p \mapsto p(a)` applies `p` to `a`, so
 * `(g \mapsto \int_0^1 g(x)\,dx)(t \mapsto t^2)` is `1/3`, and
 * `(x, N) \mapsto x(N+1)` applies `x`. The exception for an argument that
 * refers to the head applies to a parameter as well: `q \mapsto q(2q)` is a
 * product. A parameter with a type (`(x\colon \mathrm{real}) \mapsto x(2)`),
 * or one whose earlier uses in the body gave it a type, is settled by that
 * type. The literal registers its parameter names on the engine before its
 * body is canonicalized (`_pushShadowedParameters`, `function-utils.ts`).
 * The parameter's own binding is declared by its first use in the body
 * (`_shadowedParameterDef`). Until then, `def` can be a binding of the same
 * name in an enclosing scope, which the parameter shadows, so it is not read.
 *
 * A name that a `Block` declares as a local also shadows the enclosing
 * scopes, but it is not a parameter: the block gives it its value, so it
 * keeps the product reading. The same holds for a parameter of a literal that
 * the engine made from a bare body (`_isLiftedBodyParameter`): the variable of
 * `\int_0^{\pi} t(a+b)\,dt` or of `\lim_{x\to 0}` is a bound variable, as the
 * index of a `Sum` is, so `t(a+b)` is a product.
 */
function headHasNoTypeInformation(
  ce: ComputeEngine,
  name: string,
  def: ReturnType<ComputeEngine['lookupDefinition']>,
  occurrence?: Expression
): boolean {
  if (ce._isShadowedParameter(name)) {
    if (
      !ce._isFunctionLiteralParameter(name) ||
      ce._isLiftedBodyParameter(name)
    )
      return false;
    if (
      ce._shadowedParameterType(name) !== undefined ||
      ce._shadowedParameterInferredType(name) !== undefined
    )
      return false;
    // A binder inside the literal that binds the same name shadows the
    // parameter in its own scope, and its index is a value:
    // `q \mapsto \sum_{q=1}^{3} q(2)` is the sum of `2q`.
    if (isBoundInLiteral(ce, name)) return false;
    const own = ce._shadowedParameterDef(name);
    if (own === undefined) return true;
    if (isOperatorDef(own)) return false;
    return own.value.type.isUnknown;
  }
  // The `resolveSymbol` handler of the parse in progress supplements the
  // scope: a host that knows `s` is a value before the scope does (a name a
  // later pass will declare) answers with a type, and that answer settles the
  // reading as a scope declaration would — a value keeps the product, a
  // function is applied. A head the handler does not resolve falls through
  // to the scope.
  const resolved = oracleHeadType(ce, name);
  if (resolved !== undefined) return !oracleTypeIsValue(resolved);
  // A free name (`isFreeName()`, `binding-unit.ts`): the type of the
  // occurrence holds the requirements of its unit (`isDeclaredFunction()`).
  if (def === undefined && isFreeName(occurrence))
    return occurrence!.type.isUnknown;
  if (def === undefined) return true;
  if (isOperatorDef(def)) return false;
  // A head that HOLDS a value is a value, whatever the value's type: after
  // `a := b` the symbol `a` stands for `b`, and `a(2)` is the product `2a`.
  if (def.value.value !== undefined) return false;
  return def.value.type.isUnknown && def.value.inferredType;
}

/**
 * The type the `resolveSymbol` handler of the parse in progress answers for
 * `name`, boxed, or `undefined` when there is no handler or it does not
 * resolve the name. A type string the handler returned is boxed here; the
 * parser validates the same string on its own reads, so an invalid one has
 * thrown before this point.
 */
function oracleHeadType(
  ce: ComputeEngine,
  name: string
): BoxedType | undefined {
  // Inside a `ce.parse()` call, the call's own handler (or the engine-wide
  // one, which the call adopts); outside a parse — a raw or structural
  // result canonicalized later — the engine-wide handler, so the reading of
  // a juxtaposition does not depend on WHEN the tree is canonicalized.
  const oracle = ce._activeSymbolOracle ?? ce.latexOptions?.resolveSymbol;
  const definition = ce.lookupDefinition(name);
  if (definition !== undefined && !isInferredDefinition(definition))
    return undefined;
  const resolved = oracle?.(name);
  if (resolved === undefined || resolved === null) return undefined;
  const type = resolved.type;
  if (typeof type !== 'string') return type;
  try {
    return new BoxedType(type);
  } catch (error) {
    // The parser reports the same invalid string with the same words
    // (`Parser.resolveSymbol`); a head the parser did not read stays
    // consistent with one it did.
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `ce.parse(): \`resolveSymbol("${name}")\` returned invalid type string \`${type}\`. ${message}`
    );
  }
}

/**
 * Whether a type a `resolveSymbol` handler answered says the symbol is a
 * value — anything but a function. An `unknown` answer counts as a value:
 * the handler declares the name, and a host uses `unknown` for a value whose
 * type it does not know yet (see the scope rule in `headHasNoTypeInformation`).
 */
function oracleTypeIsValue(type: BoxedType): boolean {
  return !type.matches(FUNCTION_TYPE);
}

/**
 * The application of a head that has no type information to `args`. The head
 * is declared as a function if it has no definition, or its unknown type is
 * inferred to `function`. Both are INFERRED declarations, which a later
 * scalar use or assignment of the head can widen or override.
 */
function applyUndeclaredHead(
  ce: ComputeEngine,
  head: Expression & SymbolInterface,
  args: ReadonlyArray<Expression>
): Expression {
  // An undeclared head is NOT declared here: `ce.function` makes it a free
  // call head, on the same route the MathJSON application
  // `["f", "x"]` takes (`box.ts`), so the two spellings build the same
  // application with the same effects and the same argument narrowing. A
  // head that is declared, with an unknown type, is inferred to `function`
  // first. The
  // definition is looked up HERE, not taken from the caller: canonicalizing
  // the head symbol (`op.canonical` on the multi-operand route) auto-declares
  // an undeclared head with an unknown type, and a lookup made before that
  // step would answer "undeclared" for a head that now needs the inference.
  if (ce.lookupDefinition(head.symbol) !== undefined)
    head._infer(() => 'function');
  const application = ce.function(head.symbol, args);
  // Definition order must not change semantics. The head has no definition
  // yet, so a `Function` literal canonicalized now is re-derived when the
  // head gains one (`provisional-application.ts`): the call then binds to
  // the real definition, and a head that instead gains a scalar value is
  // re-read as a product. Noted unconditionally, also for a call with
  // closed arguments.
  noteProvisionalCall(head.symbol);
  return application;
}

/** Whether a later definition could turn a juxtaposition on this symbol into a
 * function application: it has no definition at all, or a value definition
 * whose type is still unknown. A symbol declared with a concrete
 * (non-function) type is settled — `2x(t+1)` with a numeric `x` is a product,
 * and stays one. */
function couldBecomeFunction(
  def: ReturnType<ComputeEngine['lookupDefinition']>,
  occurrence?: Expression
): boolean {
  // A free name (`isFreeName()`, `binding-unit.ts`): settled when the
  // requirements of its unit give it a type (`isDeclaredFunction()`).
  if (def === undefined && isFreeName(occurrence))
    return occurrence!.type.isUnknown;
  if (def === undefined) return true;
  if (isOperatorDef(def)) return false;
  return def.value.type.isUnknown;
}

/** Note, in the `Function` literal being canonicalized, that the symbol
 * `name` followed by an argument list was read as a product operand, so that
 * the literal is derived again when `name` gets a function definition
 * (`provisional-application.ts`). A name with no definition, or with a value
 * of type `unknown`, is noted as a provisional application
 * (`couldBecomeFunction()`). A name whose user definition holds a value is
 * noted as a value product (`noteValueProduct()`): `a(t+1)` with `a`
 * assigned `3` is an application once `a(x) := x^2` is defined. A constant
 * that has its value, a library definition and a parameter of the literal are
 * not noted: no later definition replaces them. */
function noteProductReading(
  ce: ComputeEngine,
  name: string,
  def: ReturnType<ComputeEngine['lookupDefinition']>,
  occurrence?: Expression
): void {
  if (couldBecomeFunction(def, occurrence)) {
    noteProvisionalApplication(name);
    return;
  }
  if (
    !isProvisionalCaptureOpen() ||
    def === undefined ||
    isOperatorDef(def) ||
    // A constant of a program gets its value when its `Declare` runs.
    (def.value.isConstant &&
      !(def.value._programVariable && def.value.storedValue === undefined)) ||
    !canBeWrittenLater(ce, name, def.value) ||
    isLibraryDefinition(ce, name, def)
  )
    return;
  noteValueProduct(name);
}

/** The canonical occurrence of the
 * symbol `op`, whose type the tests of a call head read for a free name
 * (`isDeclaredFunction()`). `undefined` when the name
 * has a definition `def`: the tests then read `def`, and only a free name
 * reads its occurrence. The caller computes it once per head: the canonical
 * form of a raw symbol is a new symbol at each read, and its boxing can
 * write in the scope of the boxing. */
function occurrenceOf(
  op: Expression,
  def: ReturnType<ComputeEngine['lookupDefinition']>
): Expression | undefined {
  return def === undefined ? op.canonical : undefined;
}

/**
 * The number literal a juxtaposed coefficient denotes: the literal itself, or
 * the negation of one under `Negate` (the parser spells `-3i` as
 * `InvisibleOperator(Negate(3), i)`), or `null`. Read structurally, as
 * `asInteger()` is: in the partial-form pipeline (`canonical.ts`) the
 * `.canonical` of such a `Negate` is not a number literal.
 */
function coefficientLiteral(expr: Expression): Expression | null {
  if (isNumber(expr)) return expr;
  if (isFunction(expr, 'Negate')) {
    const inner = coefficientLiteral(expr.op1);
    return inner === null ? null : inner.neg();
  }
  return null;
}

function asInteger(expr: Expression): number {
  if (isNumber(expr)) {
    const n = expr.re;
    if (Number.isInteger(n)) return n;
  }
  if (isFunction(expr, 'Negate')) {
    const n = asInteger(expr.op1);
    if (!Number.isNaN(n)) return -n;
  }
  return Number.NaN;
}
