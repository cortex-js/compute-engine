import type { Expression } from '../global-types.js';
import type { BoxedValueDefinition } from '../types-definitions.js';
import { isValueDef } from '../boxed-expression/definition-guards.js';
import { CompileDeclineError } from './diagnostics.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isObject,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import {
  contextAssumedValues,
  withDeclaredTypeOnly,
  withShieldedValues,
  withTypedAs,
} from '../boxed-expression/constraint-subject.js';
import type { BoxedType } from '../../common/type/boxed-type.js';
import { isSealedImportValue } from '../boxed-expression/prepared-import-binding.js';
import type { Type } from '../../common/type/types.js';
import { isSubtype } from '../../common/type/subtype.js';
import { typeToString } from '../../common/type/serialize.js';

/**
 * The `Block`s that `compile()` makes of a `Program`, and the copies of them
 * that the option `inputs` makes: their declarations are the variables of
 * the program, which the functions of the program read. The local of the
 * same name of any other `Block` is another variable.
 */
const programBlocks = new WeakSet<Expression>();

export function markProgramBlock(block: Expression): Expression {
  programBlocks.add(block);
  return block;
}

export function isProgramBlock(block: Expression): boolean {
  return programBlocks.has(block);
}

/**
 * The names of the `inputs` option of the compilation in progress, each
 * with the type the host gave it (`withTypedInputs()`), or `undefined`.
 */
let typedInputs: ReadonlyMap<string, Type> | undefined;

/** Whether the host supplies a type for the free name in this compilation. */
export function hasTypedCompileInput(name: string): boolean {
  return typedInputs?.has(name) === true;
}

/**
 * The type that the host gives the free name in the `inputs` option of this
 * compilation, or `undefined`. An occurrence of a name given `unknown` takes
 * the type that its uses require (`x` in `x + 2` is a `number`), as a name
 * declared `unknown` does: the lowering reads this type to decline such an
 * input with `untyped-input` (CE-1546).
 */
export function compileInputType(name: string): Type | undefined {
  return typedInputs?.get(name);
}

/**
 * The names of the `symbolic` option of the compilation in progress
 * (`withSymbolicInputs()`), which hold the names of `inputs` too, or
 * `undefined`.
 */
let symbolicNames: ReadonlySet<string> | undefined;

/**
 * Whether the host named `name` as an input of the compilation in progress,
 * in `symbolic` or in `inputs`. An occurrence whose value no definition of
 * the engine holds (a local of a block that a function value captures) is
 * not found by the walk that hides the values of such names, so the
 * lowering asks by name.
 */
export function isSymbolicCompileInput(name: string): boolean {
  return symbolicNames?.has(name) === true;
}

/**
 * The names of the `inputs` option whose constant definition is an input
 * of the compilation in progress (`isConstantInput()`), or `undefined`.
 */
let constantInputs: ReadonlySet<string> | undefined;

/**
 * Run `fn` (one compilation) with the names of the `inputs` option and their
 * types in force: a definition of such a name that a called body reads, with
 * a type inferred from its value, is an input when the given type fits in
 * that type (`isTypedInputValue()`). A name of `constants` is an input
 * also when its definition is a constant (`isConstantInput()`).
 */
export function withTypedInputs<T>(
  types: ReadonlyMap<string, Type>,
  fn: () => T,
  constants?: ReadonlySet<string>
): T {
  const saved = [typedInputs, constantInputs] as const;
  typedInputs = types;
  constantInputs = constants;
  try {
    return fn();
  } finally {
    [typedInputs, constantInputs] = saved;
  }
}

/**
 * Whether `v`, a constant definition of `name`, is an input of the
 * compilation in progress: on GLSL, a named tuple with a mutable-array
 * field (CE-1892, chosen by the caller in `constants` of
 * `withTypedInputs()`), given in `inputs` with its own type. The cells of
 * the array change after the compilation, so the binding being a constant
 * leaves nothing to fold: its value is hidden (`withShieldedValues()`).
 */
function isConstantInput(name: string, v: BoxedValueDefinition): boolean {
  const given = typedInputs?.get(name);
  return (
    given !== undefined &&
    constantInputs?.has(name) === true &&
    v.isConstant === true &&
    v.storedValue?.operator !== 'Function' &&
    isSubtype(given, v.type.type) &&
    isSubtype(v.type.type, given)
  );
}

/**
 * Whether `v`, a definition of `name` whose type was inferred from its value,
 * is an input of the compilation in progress: `name` is a name of the
 * `inputs` option, and the type given there is a subtype of the type of `v`,
 * so the body that reads `v`, which was typed with the type of `v`, holds
 * every value the host can give; or the type of `v` is a subtype of the
 * given type, or both are numeric scalar types (`real<-5..5>` for a row
 * typed `real<0.01..>`), and the body is typed with the given type for the
 * time of the compilation (`widenedInputType()`). A given type of another
 * shape (`list<real>` for a `real` row) is refused: the bodies were
 * canonicalized with the shape of `v`. A Document row bound to a formula
 * (`k = 2x_w`, typed `real`) read through a function row (`X(x, y) = kx/y`)
 * is such a definition (CE-1706), and so is a row typed `real<0.01..>`
 * (`k = \max(y_w, 0.01)`) given as `real` (CE-1733). Its value is then
 * hidden (`withShieldedValues()`).
 */
function isTypedInputValue(name: string, v: BoxedValueDefinition): boolean {
  const given = typedInputs?.get(name);
  if (
    given === undefined ||
    !v.inferredType ||
    v.isConstant ||
    v.storedValue?.operator === 'Function'
  )
    return false;
  const own = v.type.type;
  return (
    isSubtype(given, own) ||
    isSubtype(own, given) ||
    (isSubtype(given, 'number') && isSubtype(own, 'number'))
  );
}

/**
 * The type given by the `inputs` option to `v`, a typed input
 * (`isTypedInputValue()`), when it is not a subtype of the type of `v`, or
 * `undefined`. The bodies that read `v` were typed with its own type, which
 * a value of the given type can be outside of (a row `k = \max(y_w, 0.01)`
 * typed `real<0.01..>`, given as `real`): for the time of the compilation,
 * `v` is typed with the given type (`withTypedAs()`), as an occurrence of
 * `name` in the expression is (`withCompileInputs()`).
 */
function widenedInputType(
  name: string,
  v: BoxedValueDefinition
): Type | undefined {
  const given = typedInputs?.get(name);
  if (given === undefined || isSubtype(given, v.type.type)) return undefined;
  return given;
}

/**
 * Whether the `vars` text `text` is a read of the vars object (`_.name` or
 * `_[...]`), which code that runs on a worker can make: any other text names
 * an identifier of the host.
 */
export function readsVarsObject(text: unknown): boolean {
  return (
    typeof text === 'string' && /^_(\.[A-Za-z_$][\w$]*|\[.*\])$/.test(text)
  );
}

/**
 * The names of the option `sampled` as keys of the inputs object: the names
 * and the keys that the texts of `vars` read, whose value the code reads
 * again at each call. `undefined` when a text is not a read of one key.
 */
export function sampledKeys(
  names: readonly string[],
  vars: Readonly<Record<string, unknown>>
): string[] | undefined {
  const keys = new Set(names);
  for (const text of Object.values(vars)) {
    const m =
      /^_(?:\.([A-Za-z_$][\w$]*)|\[(?:"([^"\\]*)"|'([^'\\]*)')\])$/.exec(
        String(text)
      );
    if (m === null) return undefined;
    keys.add(m[1] ?? m[2] ?? m[3]);
  }
  return [...keys];
}

/**
 * Run `fn` (one compilation) with the stored value of every DECLARED symbol
 * named in `vars` hidden, and restore the values when `fn` returns or throws.
 *
 * The definitions of a name of `vars` are the one that the current scope
 * gives it, and each one that an occurrence of the name reads in `expr`, in
 * the bodies of the functions that `expr` calls and in the values of the
 * names that it reads (`reachedInputDefinitions()`): an expression reads its
 * names from the scope it was boxed in, so these can differ. A host that
 * declares a slider again with no value in the scope of a compilation leaves
 * the outer definition, with its value, in the body of a stored function.
 *
 * A `vars` entry maps a symbol to a run-time input of the compiled code: the
 * code reads the input, never the engine value. But while the symbol holds a
 * value, every analysis the compiler runs on the expression sees that value:
 * with `a: real` and `a := 4`, `√a` saw a non-negative operand and compiled
 * to the real-only `Math.sqrt(_.a)`, which gives `NaN` when the input goes
 * negative, where the same symbol with no value compiles to the complex
 * `_SYS.csqrt`. Facts derived from the value (sign, integrality, a literal
 * type) must not reach the lane and type decisions, the constant folder or
 * the symbolic integration of an input. With the value hidden, the symbol
 * reads as the valueless input of its declared type for the whole
 * compilation, so the output is the same as for a symbol declared with no
 * value.
 *
 * Only a symbol with a declared type is hidden (`inferredType === false`). A
 * symbol whose type was inferred from its value (`ce.assign('u', 4)` with no
 * declaration) keeps its value: hiding it would leave a valueless inferred
 * binding, which a use inside the compilation could narrow, and that type
 * write would outlive the compilation. Constants cannot be written and are
 * skipped, and so is a symbol whose value is a function literal, whose body a
 * call inlines.
 *
 * The value is hidden and restored through the definition's `value` setter,
 * so each write moves the engine's cache generation: nothing cached while the
 * value was visible is served during the compilation, and nothing cached
 * during the compilation is served after it.
 *
 * A value put in force by an assumption (`assume(a = 4)`) is not stored on
 * the definition, so the setter cannot hide it. It is hidden with the value
 * shield of `assume()` (`withShieldedValues`), which makes the definition
 * read as valueless without a write, and an `assumption` state event on entry
 * and on exit moves the cache generation as the writes do. A shielded
 * definition is also marked with `withDeclaredTypeOnly`, so it takes its
 * declared type, without the facts the assumptions prove about it
 * (`BoxedValueDefinition.type`): `a = 4` would otherwise type `a` as an
 * integer. The value shield alone does not do this, because `assume()` uses
 * the same shield and needs the facts to apply. A symbol with only a stored value is not shielded: once
 * the value is hidden, the facts about it apply, as they do for a symbol
 * declared with no value.
 */
export function withVarsValuesHidden<T>(
  expr: Expression,
  vars: Readonly<Record<string, unknown>> | undefined,
  fn: () => T
): T {
  if (vars === undefined) return fn();
  let hidden: [BoxedValueDefinition, Expression][] | undefined;
  let shielded: Set<BoxedValueDefinition> | undefined;
  let typedShield: Set<BoxedValueDefinition> | undefined;
  let widened: Map<BoxedValueDefinition, BoxedType> | undefined;
  const ce = expr.engine;
  const assumed = contextAssumedValues(ce);
  for (const [v, name] of inputDefinitions(expr, Object.keys(vars))) {
    // A definition with an inferred type that is a typed input: its value is
    // shielded, so its type, which depends on the value, is kept, or
    // replaced by the wider type that `inputs` gives it.
    if (isTypedInputValue(name, v)) {
      (typedShield ??= new Set()).add(v);
      const type = widenedInputType(name, v);
      if (type !== undefined) (widened ??= new Map()).set(v, ce.type(type));
      continue;
    }
    if (isConstantInput(name, v)) {
      (shielded ??= new Set()).add(v);
      continue;
    }
    if (v.isConstant || v.inferredType) continue;
    // A value an assumption puts in force (`assume(a = 4)`): shielded.
    if (assumed.has(v)) (shielded ??= new Set()).add(v);
    const stored = v.storedValue;
    if (stored === undefined || stored.operator === 'Function') continue;
    (hidden ??= []).push([v, stored]);
  }
  if (typedShield !== undefined) {
    const values = typedShield;
    const types = widened;
    const inner = fn;
    // An `assumption` state event on entry and on exit moves the cache
    // generation, as for the shield of an assumed value below. A widened
    // type changes the types of the nodes that read the definition, which
    // that event does not move: the compilation then runs under a cache
    // key of its own (`_withValueShieldKey()`).
    fn = () => {
      ce._noteStateEvent({ kind: 'assumption' });
      try {
        if (types === undefined) return withShieldedValues(values, inner);
        return ce._withValueShieldKey(() =>
          withTypedAs(types, () => withShieldedValues(values, inner))
        );
      } finally {
        ce._noteStateEvent({ kind: 'assumption' });
      }
    };
  }
  if (hidden === undefined && shielded === undefined) return fn();
  const shield = shielded;
  const run =
    shield === undefined
      ? fn
      : () => {
          ce._noteStateEvent({ kind: 'assumption' });
          try {
            return withDeclaredTypeOnly(shield, () =>
              withShieldedValues(shield, fn)
            );
          } finally {
            ce._noteStateEvent({ kind: 'assumption' });
          }
        };
  if (hidden === undefined) return run();
  try {
    for (const [def] of hidden) def.value = undefined;
    return run();
  } finally {
    for (const [def, stored] of hidden) def.value = stored;
  }
}

/**
 * The value definitions, each with its name, that the occurrences of the
 * names `names` read in `expr`, in the bodies of the functions that `expr`
 * calls or names and in the values of the names that it reads. A node and a definition are visited once. The
 * value of a name of `names` is not followed, unless it is a function
 * literal: the compilation does not read it.
 */
function reachedInputDefinitions(
  expr: Expression,
  names: ReadonlySet<string>,
  namesRead?: Set<string>
): Map<BoxedValueDefinition, string> {
  const result = new Map<BoxedValueDefinition, string>();
  const seen = new Set<object>();
  const stack: Expression[] = [expr];
  const push = (e: unknown): void => {
    if (e !== undefined && e !== null) stack.push(e as Expression);
  };
  const followValue = (
    name: string,
    value: BoxedValueDefinition | undefined
  ): void => {
    if (value === undefined || value.isConstant || seen.has(value)) return;
    seen.add(value);
    const stored = value.storedValue;
    // The value of an input is hidden, and not read, when its type is
    // declared and it is not a function literal (`withVarsValuesHidden()`),
    // and when its type was inferred but the `inputs` option gives a subtype
    // of it (`isTypedInputValue()`).
    if (
      names.has(name) &&
      stored?.operator !== 'Function' &&
      (!value.inferredType || isTypedInputValue(name, value))
    )
      return;
    push(stored);
  };
  while (stack.length > 0) {
    const e = stack.pop()!;
    if (seen.has(e)) continue;
    seen.add(e);
    if (isSymbol(e)) {
      // A held (not canonical) name is bound when it is evaluated: it counts
      // as read by its name.
      if (!e.isCanonical) {
        if (names.has(e.symbol)) namesRead?.add(e.symbol);
        continue;
      }
      // An occurrence that reads a parameter, the variable of a binder or
      // the local of a block is not the name of the option: it is bound
      // inside the expression or the body (`_resolutionScope()`).
      const local =
        (
          e as unknown as { _resolutionScope?(): unknown }
        )._resolutionScope?.() === undefined;
      if (local) continue;
      if (names.has(e.symbol)) namesRead?.add(e.symbol);
      // A function named as an operand (`Map(f, L)`): the code can call it.
      const f = e.operatorDefinition;
      if (f !== undefined && !seen.has(f)) {
        seen.add(f);
        push(f._lambdaLiteral);
      }
      // The definition that the occurrence reads, which is not its own for a
      // name that had none when it was boxed (`_readDefinition()`).
      const read = (
        e as unknown as { _readDefinition?(): unknown }
      )._readDefinition?.();
      // Its own definition counts too: a constant keeps reading it when a
      // later declaration of its home chain has its name.
      const own = e.valueDefinition;
      const value = isValueDef(read as never)
        ? (read as { value: BoxedValueDefinition }).value
        : own;
      for (const v of [value, own]) {
        if (v === undefined) continue;
        if (names.has(e.symbol) && !result.has(v)) result.set(v, e.symbol);
        followValue(e.symbol, v);
      }
      continue;
    }
    if (isDictionary(e)) {
      for (const v of e.values) push(v);
      continue;
    }
    if (isObject(e)) {
      for (const v of e._slots.values()) push(v);
      continue;
    }
    if (!isFunction(e)) continue;
    if (names.has(e.operator)) namesRead?.add(e.operator);
    const op = e.operatorDefinition;
    if (op !== undefined && !seen.has(op)) {
      seen.add(op);
      push(op._lambdaLiteral);
    }
    followValue(e.operator, e.valueDefinition);
    // A number reads no name: it is not visited (CE-1946: the cost of a
    // long list of numbers).
    for (const x of e.ops) if (!isNumber(x)) push(x);
  }
  return result;
}

/**
 * The names that the options of a compilation make inputs of the code: the
 * keys of `vars` and the names of `symbolic`, as the keys of one record, or
 * `undefined` when there is none.
 */
export function compileInputNames(
  options:
    | {
        vars?: Readonly<Record<string, unknown>>;
        symbolic?: readonly string[];
        inputs?: Readonly<Record<string, string>>;
      }
    | undefined
): Readonly<Record<string, unknown>> | undefined {
  const extra = [
    ...(options?.symbolic ?? []),
    ...Object.keys(options?.inputs ?? {}),
  ];
  if (extra.length === 0) return options?.vars;
  const names: Record<string, unknown> = { __proto__: null, ...options?.vars };
  for (const name of extra) names[name] = true;
  return names;
}

/**
 * The names of `symbolic` that the compilation of `expr` reads, or the
 * `CompileDeclineError` of the first one whose value cannot be hidden: its
 * type was inferred from the value, it is a constant, or it holds a function
 * literal, which a call inlines. `option` is the option that the caller of
 * `compile()` gave the names with; the message names it.
 */
export function symbolicInputsRead(
  expr: Expression,
  symbolic: readonly string[],
  option: 'symbolic' | 'inputs' = 'symbolic'
): readonly string[] | CompileDeclineError {
  // A name of the option that the compilation does not read (in `expr`, in
  // the bodies it calls, in the values it reads) has no effect: a host can
  // list the names of its scopes without a refusal for one of them.
  const read = new Set<string>();
  const definitions = reachedInputDefinitions(expr, new Set(symbolic), read);
  const names = symbolic.filter((name) => read.has(name));
  if (names.length === 0) return names;
  for (const name of names) {
    const def = expr.engine.lookupDefinition(name);
    if (isValueDef(def) && !definitions.has(def.value))
      definitions.set(def.value, name);
  }
  // A name that is a function (`f(x) := …`) is not an input.
  for (const name of names) {
    const def = expr.engine.lookupDefinition(name);
    if (def !== undefined && !isValueDef(def))
      return new CompileDeclineError({
        code: 'compile-error',
        kind: 'correctness',
        binding: name,
        message:
          `Could not compile: the name \`${name}\` of the \`${option}\` option ` +
          `is a function, which compiled code cannot take as an input.`,
      });
  }
  for (const [v, name] of definitions) {
    if (!read.has(name)) continue;
    if (isTypedInputValue(name, v) || isConstantInput(name, v)) continue;
    const stored = v.isConstant ? undefined : v.storedValue;
    const holdsFunction = stored?.operator === 'Function';
    if (!v.isConstant && !holdsFunction) {
      if (!v.inferredType || stored === undefined) continue;
    }
    return new CompileDeclineError({
      code: 'compile-error',
      kind: 'correctness',
      binding: name,
      message:
        `Could not compile: the name \`${name}\` of the \`${option}\` option ` +
        (v.isConstant
          ? `is a constant.`
          : holdsFunction
            ? `holds a function, which compiled code cannot take as an input.`
            : inferredTypeAdvice(name, v, option)),
    });
  }
  return names;
}

/**
 * The end of the message of a decline of `name`, a name of `option` whose
 * definition `v` has a type inferred from its value. The message gives that
 * type: the type that a host gives in `inputs` must hold it or be held by
 * it (`isTypedInputValue()`), and a point (`tuple<real, real, real>`) is
 * not a `real` (CE-3036). The example of the message widens the real cells
 * of a scalar, a tuple or a list to `real` (`realCells()`), because the value that the host gives later
 * can be outside the inferred type (`2.5` for `S = (1, 2, 3)`).
 */
function inferredTypeAdvice(
  name: string,
  v: BoxedValueDefinition,
  option: 'symbolic' | 'inputs'
): string {
  const type = v.type.toString();
  const start =
    `has no declared type, so its value cannot be left out: its type ` +
    `\`${type}\` was inferred from its value. `;
  if (option === 'inputs')
    return (
      start +
      `The type that \`inputs\` gives it must hold \`${type}\` or be held ` +
      `by it.`
    );
  const key = /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);
  const example = JSON.stringify(typeToString(realCells(v.type.type)));
  return (
    start +
    `Give its type in the \`inputs\` option instead of \`symbolic\`, for ` +
    `example \`inputs: { ${key}: ${example} }\`.`
  );
}

/**
 * `t` with `real` for each scalar of a type held by `real`, when that
 * scalar is `t`, an element of a tuple or the elements of a list (a record
 * or another kind keeps its type): a type that holds `t`, so `inputs`
 * accepts it for a definition of type `t`.
 */
function realCells(t: Type): Type {
  if (isSubtype(t, 'real')) return 'real';
  if (typeof t !== 'object') return t;
  if (t.kind === 'tuple')
    return {
      ...t,
      elements: t.elements.map((e) => ({ ...e, type: realCells(e.type) })),
    };
  if (t.kind === 'list') return { ...t, elements: realCells(t.elements) };
  return t;
}

/**
 * Run `fn` (one compilation) with each name of `symbolic` read as an input:
 * its stored value is hidden as the value of a `vars` name is
 * (`withVarsValuesHidden()`). A name whose value cannot be hidden gives its
 * `CompileDeclineError` (`symbolicInputsRead()`), and `fn` is not run.
 */
export function withSymbolicInputs<T>(
  expr: Expression,
  symbolic: readonly string[] | undefined,
  fn: () => T
): T | CompileDeclineError {
  const saved = symbolicNames;
  symbolicNames =
    symbolic === undefined || symbolic.length === 0
      ? undefined
      : new Set(symbolic);
  try {
    if (symbolic === undefined || symbolic.length === 0) return fn();
    const names = symbolicInputsRead(expr, symbolic);
    if (names instanceof CompileDeclineError) return names;
    if (names.length === 0) return fn();
    const hidden: Record<string, unknown> = {};
    for (const name of names) hidden[name] = true;
    return withVarsValuesHidden(expr, hidden, fn);
  } finally {
    symbolicNames = saved;
  }
}

/**
 * The sealed value definitions (Document rows, `isSealedImportValue()`)
 * that the names of `inputs` read in `expr`, in the bodies of the functions
 * it calls and in the values it reads, from the current scope: each one
 * whose type holds the type that `inputs` gives its name. A row with a
 * narrower type is left out: a value of the given type could be outside it,
 * and the interpreter, unlike a compilation (`widenedInputType()`), reads the
 * row with its own type. The run of the fallback then refuses the write of
 * the input on that row, and throws.
 */
export function sealedInputDefinitions(
  expr: Expression,
  inputs: Readonly<Record<string, string>>
): Set<BoxedValueDefinition> {
  const ce = expr.engine;
  const result = new Set<BoxedValueDefinition>();
  for (const [v, name] of inputDefinitions(expr, Object.keys(inputs)))
    if (
      isSealedImportValue(v) &&
      isSubtype(ce.type(inputs[name]).type, v.type.type)
    )
      result.add(v);
  return result;
}

/**
 * The value definitions of the names `names` in a compilation of `expr`,
 * each with its name: the one that the current scope gives a name, and each
 * one that an occurrence of the name reads (`reachedInputDefinitions()`).
 */
function inputDefinitions(
  expr: Expression,
  names: readonly string[]
): Map<BoxedValueDefinition, string> {
  const result = reachedInputDefinitions(expr, new Set(names));
  const ce = expr.engine;
  for (const name of names) {
    const def = ce.lookupDefinition(name);
    if (isValueDef(def) && !result.has(def.value)) result.set(def.value, name);
  }
  return result;
}
