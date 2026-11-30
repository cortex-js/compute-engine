import type { MathJsonExpression } from '../../math-json/types.js';
import type {
  ParseLatexOptions,
  SerializeLatexOptions,
} from '../latex-syntax/types.js';
import type {
  Expression,
  IComputeEngine as ComputeEngine,
  JsonSerializationOptions,
} from '../global-types.js';
import { CancellationError } from '../../common/interruptible.js';
import { shadowsLibraryName } from '../library-shadowing.js';
import {
  isCardinalityOperand,
  isPointListCoordinateSource,
} from '../collection-utils.js';
import { isNumberExpression, stringValue } from '../../math-json/utils.js';
import { isFunction, isSymbol } from './type-guards.js';
import { containsObject } from './object-walk.js';
import {
  isListReceivingParameter,
  optionalParameterTarget,
} from './function-literal.js';
import { mayBeMatrixPowerBase } from './matrix-operand.js';
import { isFunctionSymbolName } from './implicit-variable-rule.js';

/**
 * The options the engine passes to the LaTeX serializer: the engine-wide
 * `ce.latexOptions`, then the per-call `options`, and the
 * `readsAsPointList` function.
 *
 * `readsAsPointList` tells the `Tuple` serializer to use the spelling
 * `\operatorname{Tuple}(…)`, which always parses back as a `Tuple`, instead
 * of the parenthesized list `(a, b, …)`. The parser reads a parenthesized list
 * as a list of points (`PointList`) when an operand is a finite list of
 * numbers and every other operand is a number or has no known type
 * (`isPointListReading`, applied by the `Delimiter` canonical handler in
 * `library/core.ts`), and in a function body when an operand reads a
 * parameter that may receive a list. For example, `Tuple(A, B)`, with `A`
 * and `B` declared `list<real>`, is spelled `\operatorname{Tuple}(A,B)`, and
 * so is `Tuple(t, t)` in the body of `t ↦ …`.
 *
 * This function returns `true` when ANY operand is a list of numbers
 * (`isPointListCoordinateSource`), and does not check the other operands. The
 * parser checks them in the scope where the tuple is, and that scope can be
 * different from the scope current here: a function parameter can hide a
 * global symbol of the same name. The longer spelling is always correct, so
 * it is used whenever a list of numbers is present.
 *
 * When `source`, the bound expression that is serialized, is given, the
 * operands of its `Tuple` subexpressions are examined first, with the
 * bindings they have in `source` (see `tupleOperandSources()`). This is
 * necessary when `source` was parsed in a scope that is not the current
 * scope: `\operatorname{Tuple}(A, 0)` parsed with a `scope` option that
 * declares `A` as `list<real>` must keep the long spelling when it is
 * serialized outside that scope, where `A` is not declared.
 * `sourceJson` must be the options that made the MathJSON given to the
 * serializer from `source`: an operand is found by its MathJSON form, and a
 * compound operand has a different form with other options (with
 * `prettify`, `A - 1` is `["Subtract", "A", 1]`, not `["Add", "A", -1]`).
 *
 * An operand that is not found this way is boxed, one at a time, and the
 * loop stops at the first list. A number or string literal is not boxed: it
 * is never a list. The operands are boxed inside `ce._resolveOnly()`:
 * serialization is a read, and it must not declare a symbol or infer a type
 * in the current scope.
 */
export function latexSerializeOptions(
  ce: ComputeEngine,
  options?: Partial<SerializeLatexOptions>,
  source?: Expression,
  sourceJson?: Readonly<Partial<JsonSerializationOptions>>
): Partial<ParseLatexOptions & SerializeLatexOptions> {
  // Computed when the serializer first meets a tuple, and only once.
  let known: Map<string, boolean> | undefined;
  // Computed when the serializer first meets a `Count`, and only once.
  let countOperands: Map<string, boolean> | undefined;
  let sourceBindsAbs: boolean | undefined;
  return {
    ...ce.latexOptions,
    ...options,
    readsAsPointList: (ops: ReadonlyArray<MathJsonExpression>) => {
      try {
        return ce._resolveOnly(() => {
          if (source !== undefined && known === undefined)
            known = tupleOperandSources(source, sourceJson);
          return ops.some((op) => {
            if (isNumberExpression(op) || stringValue(op) !== null)
              return false;
            const fromSource = known?.get(JSON.stringify(op));
            if (fromSource !== undefined) return fromSource;
            return isPointListCoordinateSource(ce.box(op));
          });
        });
      } catch (e) {
        // A time limit set by the caller must expire. Any other failure to
        // box an operand returns `undefined`: the serializer then uses its
        // test on the MathJSON alone.
        if (e instanceof CancellationError) throw e;
        return undefined;
      }
    },
    readsAsCardinality: (op: MathJsonExpression) => {
      // `|S|` parses as `Abs(S)`, and boxing writes the library `Abs` of a
      // set as `Count`. A definition of `Abs` that replaces the library one
      // keeps `Abs(S)` (see `applyOperatorDefinition()` in `box.ts`), so
      // `Count` must then keep the spelling `\mathrm{Count}(…)`.
      if (shadowsLibraryName(ce, 'Abs')) return false;
      // The same is true inside the serialized expression when it binds the
      // name `Abs` (a function parameter `Abs`, or a local declaration or
      // assignment of `Abs`): there `|S|` reads back as an application of
      // that local `Abs`. Then every `Count` in the expression keeps the
      // spelling `\mathrm{Count}(…)`.
      if (source !== undefined) {
        sourceBindsAbs ??= bindsName(source, 'Abs');
        if (sourceBindsAbs) return false;
      }
      try {
        return ce._resolveOnly(() => {
          if (source !== undefined && countOperands === undefined)
            countOperands = countOperandSources(source, sourceJson);
          const fromSource = countOperands?.get(JSON.stringify(op));
          if (fromSource !== undefined) return fromSource;
          if (isNumberExpression(op)) return false;
          if (stringValue(op) !== null) return true;
          return isCardinalityOperand(ce.box(op));
        });
      } catch (e) {
        // As for `readsAsPointList` above: a time limit set by the caller
        // must expire, and any other failure to box the operand returns
        // `undefined`.
        if (e instanceof CancellationError) throw e;
        return undefined;
      }
    },
    readsAsMatrixPowerBase: (base: MathJsonExpression) => {
      // A number or a symbol with no declaration is a scalar
      if (isNumberExpression(base)) return false;
      try {
        return ce._resolveOnly(() => mayBeMatrixPowerBase(ce.box(base)));
      } catch (e) {
        // As for `readsAsPointList` above
        if (e instanceof CancellationError) throw e;
        return undefined;
      }
    },
    // The same test as the canonical form of `D` (`isFunctionSymbolName()`).
    readsAsFunctionSymbol: (name: string) => isFunctionSymbolName(ce, name),
  };
}

/**
 * For the operand of each `Count` subexpression of `expr` that has one
 * operand, keyed by the JSON text of its MathJSON form: whether the operand,
 * bound as it is in `expr`, is a set or a string (`isCardinalityOperand`).
 * Then `Count` of it is spelled `|…|` (see `readsAsCardinality` in
 * `latexSerializeOptions()`).
 *
 * Two operands with the same MathJSON form can have different bindings (a
 * function parameter can hide a global symbol of the same name). Then the
 * entry is `true` only if each of them is a set or a string: the spelling
 * `\mathrm{Count}(…)` is always correct, and `|…|` is correct only for a
 * set or a string.
 *
 * The keys are made as in `tupleOperandSources()`: the default MathJSON form
 * of the operand, and its form with the options `jsonOptions`.
 */
function countOperandSources(
  expr: Expression,
  jsonOptions?: Readonly<Partial<JsonSerializationOptions>>
): Map<string, boolean> {
  const result = new Map<string, boolean>();
  if (!expr.isCanonical && !expr.isStructural) return result;
  const visit = (e: Expression): void => {
    if (!isFunction(e)) return;
    // An operand that holds an object or an array has no key: its `.json`
    // would read every cell of an array, and it is not a set or a string.
    if (e.operator === 'Count' && e.nops === 1 && !containsObject(e.op1)) {
      const op = e.op1;
      const keys = [JSON.stringify(op.json)];
      if (jsonOptions !== undefined)
        keys.push(JSON.stringify(op.toMathJson(jsonOptions)));
      const isCardinality = isCardinalityOperand(op);
      for (const key of keys)
        result.set(key, (result.get(key) ?? true) && isCardinality);
    }
    for (const op of e.ops) visit(op);
  };
  visit(expr);
  return result;
}

/**
 * For each operand of a `Tuple` subexpression of `expr`, keyed by the JSON
 * text of its MathJSON form: whether the operand, bound as it is in `expr`,
 * is a list of numbers (`isPointListCoordinateSource`). Two operands with
 * the same MathJSON form can have different bindings (a function parameter
 * can hide a global symbol of the same name). Then the entry is `true` if
 * one of them is a list of numbers: the long spelling is always correct.
 *
 * Each operand has two keys: its default MathJSON form (`op.json`) and its
 * form with the options `jsonOptions`, when they are given. The serializer
 * receives the MathJSON made with `jsonOptions`, and the default form is
 * kept for a caller that serializes `op.json`.
 *
 * An operand that reads a parameter of a function literal that may receive a
 * list (`readsListParameter()`) is a list too: the parser reads
 * `(t, t^2)` in the body of `t ↦ …` as a list of points.
 *
 * An expression that is not bound (neither canonical nor structural) has no
 * bindings to read, and gives an empty map.
 */
function tupleOperandSources(
  expr: Expression,
  jsonOptions?: Readonly<Partial<JsonSerializationOptions>>
): Map<string, boolean> {
  const result = new Map<string, boolean>();
  if (!expr.isCanonical && !expr.isStructural) return result;
  const visit = (e: Expression): void => {
    if (!isFunction(e)) return;
    if (e.operator === 'Tuple') {
      for (const op of e.ops) {
        // An operand that holds an object or an array has no key: its
        // `.json` would read every cell of an array (a display reads none of
        // an array of more than 16 cells), and it is not a list of numbers.
        if (containsObject(op)) continue;
        const keys = [JSON.stringify(op.json)];
        if (jsonOptions !== undefined)
          keys.push(JSON.stringify(op.toMathJson(jsonOptions)));
        const isList =
          isPointListCoordinateSource(op) || readsListParameter(op);
        for (const key of keys)
          if (result.get(key) !== true) result.set(key, isList);
      }
    }
    for (const op of e.ops) visit(op);
  };
  visit(expr);
  return result;
}

/**
 * True when `x` reads a parameter of a function literal that may receive a
 * list (`isListReceivingParameter()`), the predicate that the parse rule
 * reads too (`readsListParameter()` in `library/core.ts`).
 */
function readsListParameter(x: Expression): boolean {
  const pending: Expression[] = [x];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (isSymbol(e)) {
      const def = e.valueDefinition;
      if (isListReceivingParameter(def)) return true;
    } else if (isFunction(e)) pending.push(...e.ops);
  }
  return false;
}

/**
 * True when `expr` binds the name `name` somewhere in it: a parameter of a
 * `Function` (`(Abs) ↦ …`), or the first operand of a `Declare` or an
 * `Assign` (`Abs := …`).
 */
function bindsName(expr: Expression, name: string): boolean {
  if (!isFunction(expr)) return false;
  const op = expr.operator;
  if (op === 'Function') {
    for (const operand of expr.ops.slice(1)) {
      // A parameter with a default value, `["Optional", param, d]`, binds
      // the name of `param`.
      const param = optionalParameterTarget(operand);
      const p = isFunction(param, 'Typed') ? param.op1 : param;
      if (isSymbol(p, name)) return true;
    }
  }
  if ((op === 'Declare' || op === 'Assign') && isSymbol(expr.op1, name))
    return true;
  return expr.ops.some((x) => bindsName(x, name));
}
