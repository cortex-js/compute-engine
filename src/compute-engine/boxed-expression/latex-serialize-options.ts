import type { MathJsonExpression } from '../../math-json/types.js';
import type {
  ParseLatexOptions,
  SerializeLatexOptions,
  SymbolResolution,
} from '../latex-syntax/types.js';
import type {
  BoxedValueDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
  JsonSerializationOptions,
} from '../global-types.js';
import { CancellationError } from '../../common/interruptible.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import { boundVariableNames } from './binders.js';
import {
  shadowsLibraryName,
  callsProgramDefinitionOfLibraryName,
  namesProgramDefinitionOfLibraryName,
} from '../library-shadowing.js';
import {
  isCardinalityOperand,
  isPointListCoordinateSource,
  isPointListReading,
} from '../collection-utils.js';
import {
  isNumberExpression,
  operator,
  stringValue,
  symbol,
} from '../../math-json/utils.js';
import {
  isDefinedOperator,
  isInferredDefinition,
} from './definition-guards.js';
import { isDictionary, isFunction, isSymbol } from './type-guards.js';
import { containsObject } from './object-walk.js';
import {
  isListReceivingAnnotatedParameter,
  isListReceivingParameter,
  optionalParameterTarget,
} from './function-literal.js';
import {
  mayBeMatrixPowerBase,
  mayBeProductWithMatrix,
} from './matrix-operand.js';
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
 * `readsBackAsPointList` tells the `PointList` serializer to use the
 * parenthesized list `(a, b, …)` instead of `\operatorname{PointList}(…)`:
 * only when the parenthesized list parses back as the same `PointList`
 * (see `pointListSpellings()`).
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
 *
 * `onHostFact` is called when the LaTeX depends on an answer of the host's
 * `resolveSymbol` handler. The handler can give another answer later, and the
 * engine is not told, so the LaTeX must not be kept.
 */
export function latexSerializeOptions(
  ce: ComputeEngine,
  options?: Partial<SerializeLatexOptions>,
  source?: Expression,
  sourceJson?: Readonly<Partial<JsonSerializationOptions>>,
  onHostFact?: () => void
): Partial<ParseLatexOptions & SerializeLatexOptions> {
  // Computed when the serializer first meets a tuple, and only once.
  let known: Map<string, boolean> | undefined;
  // Computed when the serializer first meets a `PointList`, and only once.
  let pointLists: Map<string, boolean> | undefined;
  // Computed when the serializer first meets a `Count`, and only once.
  let countOperands: Map<string, boolean> | undefined;
  let sourceBindsAbs: boolean | undefined;
  // Computed when the serializer first meets a call, and only once.
  let userCalls: ReturnType<typeof userCallSpellings> | undefined;
  // Computed when the serializer first meets a command or a word that a
  // declaration can take, and only once.
  let sourceDeclarations: ReadonlyMap<string, DeclaredName> | undefined;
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
    readsBackAsPointList: (ops: ReadonlyArray<MathJsonExpression>) => {
      if (source === undefined) return false;
      try {
        return ce._resolveOnly(() => {
          pointLists ??= pointListSpellings(source, sourceJson);
          return pointLists.get(JSON.stringify(ops)) ?? false;
        });
      } catch (e) {
        // As for `readsAsPointList` above. The long spelling is always
        // correct.
        if (e instanceof CancellationError) throw e;
        return false;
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
    readsAsMatrixProduct: (a: MathJsonExpression, b: MathJsonExpression) => {
      if (isNumberExpression(a) || isNumberExpression(b)) return false;
      try {
        return ce._resolveOnly(() =>
          mayBeProductWithMatrix(ce.box(a), ce.box(b))
        );
      } catch (e) {
        // As for `readsAsPointList` above
        if (e instanceof CancellationError) throw e;
        return undefined;
      }
    },
    // The same test as the canonical form of `D` (`isFunctionSymbolName()`).
    readsAsFunctionSymbol: (name: string) => isFunctionSymbolName(ce, name),
    readsAsLibraryCall: (expr: MathJsonExpression) => {
      if (source === undefined) return undefined;
      const name = symbol(expr) ?? operator(expr);
      try {
        userCalls ??= ce._resolveOnly(() =>
          userCallSpellings(source, sourceJson)
        );
        if (!userCalls.names.has(name))
          return ce._isLibraryFunction(name) ? true : undefined;
        return userCalls.calls.get(JSON.stringify(expr)) === true
          ? false
          : undefined;
      } catch (e) {
        // As for `readsAsPointList` above: the library notation is used
        if (e instanceof CancellationError) throw e;
        return undefined;
      }
    },
    declarationOf: (name: string) => {
      // The answer of the parser's oracle (`ce.parse()`): an explicit
      // declaration in scope, else a fact of the host's handler. A name whose
      // type is only inferred takes no command.
      const scoped = ce._resolveSymbolFromScope(name);
      if (scoped !== undefined && scoped.inferred !== true) return scoped;
      if (source !== undefined) {
        sourceDeclarations ??= declarationsInSource(source);
        const local = sourceDeclarations.get(name);
        if (local !== undefined) return local;
      }
      try {
        const host = (options as Partial<ParseLatexOptions> | undefined)
          ?.resolveSymbol;
        const handler = host ?? ce.latexOptions.resolveSymbol;
        if (handler === undefined) return undefined;
        onHostFact?.();
        const fact = handler(name);
        if (!fact) return undefined;
        // A type string that is not valid is reported when the LaTeX is
        // parsed. Here an error would remove the expression from the output.
        return typeof fact.type === 'string'
          ? { ...fact, type: new BoxedType(fact.type) }
          : fact;
      } catch (e) {
        if (e instanceof CancellationError) throw e;
        return undefined;
      }
    },
  };
}

/** What the parser knows about a declared name (`Parser.resolveSymbol()`). */
type DeclaredName = SymbolResolution & { definedFunction?: boolean };

/**
 * The names that `expr` itself declares for its LaTeX: a name that it binds
 * (a parameter, the index of a sum, a local of a block, the target of an
 * assignment), which the parser declares when it reads the binder, and a name
 * that it uses with an explicit declaration of a scope that is not current (a
 * declaration in the `scope` option of `ce.parse()`, a fact of its
 * `resolveSymbol` handler).
 */
function declarationsInSource(
  expr: Expression
): ReadonlyMap<string, DeclaredName> {
  const result = new Map<string, DeclaredName>();
  const bound = new Set<string>();
  const use = (name: string, def: BoxedValueDefinition | undefined): void => {
    if (def === undefined) return;
    if (isInferredDefinition({ value: def }) && !bound.has(name)) return;
    result.set(name, {
      type: def.type,
      subscriptEvaluate: !!def.subscriptEvaluate,
      definedFunction: def.value?.operator === 'Function',
    });
  };
  const visit = (e: Expression): void => {
    if (isDictionary(e)) {
      for (const v of e.values) visit(v);
      return;
    }
    if (isSymbol(e)) {
      use(e.symbol, e.valueDefinition);
      return;
    }
    if (!isFunction(e)) return;
    if (e.operatorDefinition !== undefined)
      result.set(e.operator, {
        type: e.operatorDefinition.signature,
        definedFunction: isDefinedOperator({ operator: e.operatorDefinition }),
      });
    else use(e.operator, e.valueDefinition);
    const names = [...boundVariableNames(e)];
    if (
      (e.operator === 'Assign' || e.operator === 'Declare') &&
      isSymbol(e.op1)
    )
      names.push(e.op1.symbol);
    for (const name of names) {
      bound.add(name);
      if (!result.has(name)) result.set(name, { type: BoxedType.unknown });
    }
    for (const op of e.ops) visit(op);
  };
  visit(expr);
  return result;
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
 * list as a re-parse of the printed text reads it. The printed literal shows
 * the annotation of the parameter only (`isListReceivingAnnotatedParameter()`):
 * parsed alone, `t\mapsto(t,t^2)` reads `t` as a parameter with no declared
 * type, also when the literal was assigned to `F` declared `(real) ->
 * unknown`. The same text parsed as the assignment `F(t)\coloneq(t,t^2)`
 * reads the declared signature too (`isListReceivingParameter()`, the
 * predicate of the parse rule, `readsListParameter()` in `library/core.ts`).
 *
 * With `both`, the parameter must receive a list in both readings: a
 * `PointList` is spelled `(…)` only when every re-parse reads it back. Without
 * it, in one of them: a `Tuple` is spelled `\operatorname{Tuple}(…)` when
 * some re-parse reads `(…)` as a `PointList`.
 *
 * With `printed`, the parameter must also be one of these definitions: the
 * parameters of the function literals that the serialized expression holds
 * around `x`. The body of `t ↦ (t, t^2)` serialized alone prints no literal,
 * and its re-parse reads `t` as a free symbol.
 */
function readsListParameter(
  x: Expression,
  both = false,
  printed?: ReadonlySet<unknown>
): boolean {
  const pending: Expression[] = [x];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (isSymbol(e)) {
      const def = e.valueDefinition;
      const declared = isListReceivingParameter(def);
      const annotated = isListReceivingAnnotatedParameter(def);
      if (
        (both ? declared && annotated : declared || annotated) &&
        (printed === undefined || printed.has(def))
      )
        return true;
    } else if (isFunction(e)) pending.push(...e.ops);
  }
  return false;
}

/** The definitions of the symbols of the parameter operand `param` of a
 * function literal, added to `into`. */
function addParameterDefinitions(param: Expression, into: Set<unknown>): void {
  const pending: Expression[] = [param];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (isSymbol(e)) {
      if (e.valueDefinition !== undefined) into.add(e.valueDefinition);
    } else if (isFunction(e)) pending.push(...e.ops);
  }
}

/**
 * The operators that the MathJSON serializer can write with the name of
 * another operator (`serializePrettyJsonFunction()` and the exclusions of
 * `serializeJsonFunction()` in `serialize.ts`): `Power(x, 2)` as
 * `Square(x)`, `Add(a, Negate(b))` as `Subtract(a, b)`. Only a call of one
 * of these has its display form compared with the names of
 * `userCallSpellings()`, so that a call of another operator is not
 * serialized a second time.
 */
const RENAMED_BY_DISPLAY: ReadonlySet<string> = new Set([
  'Add',
  'Complex',
  'Divide',
  'Exp',
  'Function',
  'Multiply',
  'Negate',
  'Pair',
  'Power',
  'Rational',
  'Root',
  'Single',
  'Sqrt',
  'Square',
  'Subtract',
  'Triple',
  'Tuple',
]);

/**
 * The calls of `expr` that have the name of a library operator and are
 * bound to a definition that a program made
 * (`callsProgramDefinitionOfLibraryName()`): a value of a type of the
 * program named `Square`, a call of an Epsil function named `Sqrt`. Each
 * such call is written as a call of its name (`readsAsLibraryCall` in
 * `latexSerializeOptions()`). `names` holds their operator names, so that
 * the serializer makes no key for a call of another name. `calls` is keyed
 * by the JSON text of the MathJSON form of a call of one of these names,
 * made as in `tupleOperandSources()`: the entry is `true` when each call of
 * `expr` with this form is such a call. Two calls with the same form and
 * different bindings give `false`: the library notation is then used for
 * both. So does a library call that the options `jsonOptions` write with
 * the name of another library operator (`Power(x, 2)` as `Square(x)`).
 * A symbol bound to a program definition of a library name (a parameter
 * `Sin`, `namesProgramDefinitionOfLibraryName()`) is collected the same
 * way, so that it is spelled as its name.
 *
 * The test reads the definition each node is bound to, so it is right when
 * `expr` is serialized outside the scope where it was bound (the value of a
 * function of a file module).
 */
function userCallSpellings(
  expr: Expression,
  jsonOptions?: Readonly<Partial<JsonSerializationOptions>>
): { names: ReadonlySet<string>; calls: Map<string, boolean> } {
  const names = new Set<string>();
  const calls = new Map<string, boolean>();
  if (!expr.isCanonical && !expr.isStructural) return { names, calls };
  const nodes: Expression[] = [];
  // Whether a call (not only a symbol) is bound to a program definition of a
  // library name
  let userCall = false;
  // Whether the node is a call or a symbol bound to a program definition of
  // a library name
  const isUser = (e: Expression): boolean =>
    isSymbol(e)
      ? namesProgramDefinitionOfLibraryName(e)
      : callsProgramDefinitionOfLibraryName(e);
  const nameOf = (e: Expression): string =>
    isSymbol(e) ? e.symbol : e.operator;
  const visit = (e: Expression): void => {
    if (isSymbol(e)) {
      nodes.push(e);
      if (isUser(e)) names.add(e.symbol);
      return;
    }
    // A dictionary is written as its entries: its values are serialized
    if (isDictionary(e)) {
      for (const v of e.values) visit(v);
      return;
    }
    if (!isFunction(e)) return;
    nodes.push(e);
    if (isUser(e)) {
      names.add(e.operator);
      userCall = true;
    }
    for (const op of e.ops) visit(op);
  };
  visit(expr);
  if (names.size === 0) return { names, calls };
  for (const e of nodes) {
    // A node that holds an object or an array has no key: its `.json` would
    // read every cell of an array
    if (containsObject(e)) continue;
    if (names.has(nameOf(e))) {
      const keys = [JSON.stringify(e.json)];
      if (jsonOptions !== undefined)
        keys.push(JSON.stringify(e.toMathJson(jsonOptions)));
      const user = isUser(e);
      for (const key of keys) calls.set(key, (calls.get(key) ?? true) && user);
    } else if (
      userCall &&
      jsonOptions !== undefined &&
      isFunction(e) &&
      RENAMED_BY_DISPLAY.has(e.operator)
    ) {
      // The options can write a library call with the name of another
      // library operator (`Power(x, 2)` as `Square(x)`): that form keeps the
      // library notation. Only a `true` entry, which only a call bound to a
      // program definition makes, needs this `false`: a missing key also
      // keeps the library notation, and the key of a symbol is not the form
      // of a call. So with no such call, the second serialization of each
      // node is skipped.
      const json = e.toMathJson(jsonOptions);
      if (names.has(operator(json))) calls.set(JSON.stringify(json), false);
    }
  }
  return { names, calls };
}

/**
 * For each `PointList` subexpression of `expr`, keyed by the JSON text of the
 * array of the MathJSON forms of its operands: whether the parenthesized
 * list of its operands parses back as the same `PointList`. It does when the
 * parse rule of a LaTeX point (`isPointListReading()`, applied by the
 * `Delimiter` canonical handler in `library/core.ts`) reads it as a list of
 * points through a parameter that may receive a list in every re-parse
 * (`readsListParameter()` with `both`), of a function literal that `expr`
 * holds around it: `(t, t^2)` in the body of `t ↦ …`, when the literal is
 * serialized and not its body alone. It has at least two operands (`(t,)` is a `Tuple` of one
 * element), and no operand is a list of numbers
 * (`isPointListCoordinateSource`): such a `PointList` keeps the spelling
 * `\operatorname{PointList}(…)`, which reads back in every scope. Two
 * `PointList`s with the same operands and different bindings give `false`:
 * the long spelling is always correct.
 *
 * The keys are made as in `tupleOperandSources()`: the default MathJSON form
 * of the operands, and their form with the options `jsonOptions`.
 */
function pointListSpellings(
  expr: Expression,
  jsonOptions?: Readonly<Partial<JsonSerializationOptions>>
): Map<string, boolean> {
  const result = new Map<string, boolean>();
  if (!expr.isCanonical && !expr.isStructural) return result;
  const visit = (e: Expression, enclosing: ReadonlySet<unknown>): void => {
    if (!isFunction(e)) return;
    let printed = enclosing;
    if (e.operator === 'Function') {
      const inner = new Set(enclosing);
      for (const param of e.ops.slice(1)) addParameterDefinitions(param, inner);
      printed = inner;
    }
    if (e.operator === 'PointList' && !e.ops.some(containsObject)) {
      const keys = [JSON.stringify(e.ops.map((op) => op.json))];
      if (jsonOptions !== undefined)
        keys.push(
          JSON.stringify(e.ops.map((op) => op.toMathJson(jsonOptions)))
        );
      const short =
        e.nops >= 2 &&
        !e.ops.some((op) => isPointListCoordinateSource(op)) &&
        isPointListReading(e.ops, (op) =>
          readsListParameter(op, true, printed)
        );
      for (const key of keys)
        result.set(key, (result.get(key) ?? true) && short);
    }
    for (const op of e.ops) visit(op, printed);
  };
  visit(expr, new Set());
  return result;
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
