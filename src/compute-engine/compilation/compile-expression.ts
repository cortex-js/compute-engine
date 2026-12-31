import { isFunction } from '../boxed-expression/type-guards.js';
import type { MathJsonSymbol } from '../../math-json/types.js';
import type { Expression, JSSource } from '../global-types.js';
import type {
  CompileMode,
  CompileDiagnostic,
  CompilationResult,
  CompiledReference,
  DefaultRunnerResult,
  StorageHint,
} from './types.js';
import {
  CancellationError,
  throwIfCallerCancellation,
} from '../../common/interruptible.js';
import { resolveStorageHintsOfInputs } from './storage-hints.js';
import { interpreterFallback } from './interpreter-fallback.js';
import {
  compileDiagnosticOf,
  isCompileDeclineError,
  isKindDeclineError,
  CompileDeclineError,
  KindDeclineError,
} from './diagnostics.js';
import {
  buildIntervalFallback,
  holdsEnclosureInputOrResult,
} from './interval-fallback.js';
import { compilationScope, inCallerScope } from './compile-scope.js';
import { withAdmittedValueWrites } from '../boxed-expression/prepared-import-binding.js';
import { assertCompilationOptionsContract } from '../engine-extension-contracts.js';
import {
  compileInputNames,
  isProgramBlock,
  markProgramBlock,
  sealedInputDefinitions,
  symbolicInputsRead,
  withSymbolicInputs,
  withTypedInputs,
} from './vars-inputs.js';
import { compileWithIrProfile, type IR_OPTIONS } from './ir/adapter.js';
import { compileWithIrProfileGlsl } from './ir/adapter-glsl.js';
import { fieldRecordInput } from './ir/lower-records.js';
import { compileWithIrProfileInterval } from './ir/adapter-interval.js';
import { BUILT_IN_TARGETS } from './targets.js';
import { isLibraryLowering } from '../library-shadowing.js';
import {
  checkedReferenceValue,
  chainLocals,
  localReferences,
  chainKeyOf,
  isLiteralReferenceValue,
  listReferenceShape,
  listValueMatches,
  tupleReferenceShape,
  recordOfFunctionValue,
  stillBound,
  variableReferences,
  type VariableReference,
  referenceTypeString,
  StaleReferenceError,
  withReferenceDefinitions,
  type LocalReference,
} from './references.js';
import { mergedRunner } from './sampled-calls.js';
import { readAssigned } from './ir/print-js.js';
import { colorHelpers } from './javascript-runtime.js';
import { withShieldedValues } from '../boxed-expression/constraint-subject.js';

/** The answer of `canCompile()`. A positive answer also carries the
 *  `shippable` field of the result that `compile()` gives
 *  (`CompilationResult`). */
export type CanCompileResult =
  | {
      ok: true;
      shippable?: boolean;
    }
  | { ok: false; diagnostic: CompileDiagnostic };

/** The `outside-fragment` diagnostic of an error that the check of an
 *  option raised, for `canCompile()`. */
function optionErrorDiagnostic(e: unknown): CompileDiagnostic {
  const message =
    e instanceof Error ? e.message : `Could not compile: ${String(e)}`;
  const diagnostic: CompileDiagnostic = {
    code: 'outside-fragment',
    kind: 'capability',
    message,
  };
  // A decline of the compiler carries its own fields: the name and the
  // value that it is about.
  const inner = (e as { diagnostic?: CompileDiagnostic } | undefined)
    ?.diagnostic;
  if (inner?.binding !== undefined) diagnostic.binding = inner.binding;
  if (inner?.value !== undefined) diagnostic.value = inner.value;
  return diagnostic;
}

export type CompileExpressionOptions<T extends string = string> = {
  to?: T;
  vars?: Record<MathJsonSymbol, JSSource>;
  symbolic?: readonly MathJsonSymbol[];
  /**
   * The inputs of the compiled code, each with its type (a type string):
   * `compile(expr, { inputs: { x: 'real', P: 'tuple<real, real>' } })`.
   *
   * A name of `inputs` is an input with the given type, whatever the scopes
   * declare for it and whatever value it holds: the compilation declares
   * the name with that type in a scope of its own, binds the occurrences of
   * the name in the expression to that declaration, and reads the name as
   * an input wherever else it reads it, as a name of `symbolic`. The other
   * names of the expression keep the definitions they were boxed with. No
   * scope has to be pushed around the compilation.
   *
   * The body of a function that the expression calls reads the input too.
   * When that body was written with a declaration of the name, it keeps the
   * type of that declaration.
   *
   * On the `javascript` target, a function (`calling: 'lambda'`) takes the
   * values of its inputs in an object after its arguments:
   * `compile(f, { inputs: { k: 'real' } }).run(1, { k: 10 })`. Without the
   * option, a function that reads a name with no value declines.
   *
   * The rules of a declared input apply to the given type
   * (`docs/COMPILATION-MODEL.md`). A type string that is not a type throws.
   */
  inputs?: Readonly<Record<MathJsonSymbol, string>>;
  fallback?: boolean;
  mode?: CompileMode;
  entryChecks?: boolean;
  iterationBudget?: number;
  quadrature?: 'adaptive' | 'monte-carlo';
  symbolDeps?: Set<MathJsonSymbol>;
  varsObjectRefs?: Set<MathJsonSymbol>;
  cse?: boolean;
  constantFold?: boolean;
  frameInputs?: readonly string[];
  sampled?: readonly MathJsonSymbol[];
  storage?: Readonly<Record<MathJsonSymbol, StorageHint>>;
  /** Accepted for the hosts that set it: every compilation uses the
   *  profile `ir`. */
  profile?: 'ir';
  /**
   * The targets `javascript` and `glsl`. A local of the record of locals
   * that a function value keeps, of the type `real`, `integer`, `boolean` or
   * `color`, read through a function value that the compilation reads (the
   * root, or the value of a name that the code calls), is a reference: the
   * code reads it as an input, where a compilation without the option puts
   * its value in the code. The result lists the references
   * (`CompilationResult.references`), and `readReferences(functionValue)`
   * gives their values for the inputs object of `run()`. A new value of a
   * reference needs no new compilation. On `glsl` each reference is an
   * input of the shader, which the host declares as a uniform of the type
   * `lowered` and sets from `readReferences(functionValue)` before a draw.
   *
   * A local whose value is a tuple of two or more real numbers (a point,
   * `let p = (cos(t), sin(t))`) is a reference too, of the type
   * `tuple<real, real>` (of integers when the declared type holds only
   * integers): `readReferences()` gives an array of numbers, and on `glsl`
   * the uniform is a `vec2` to `vec4`.
   *
   * On `javascript`, a local whose value is a non-empty list of real
   * numbers, or of tuples of one length of real numbers (a list of
   * points), is a reference too, of the type `list<real>` or
   * `list<tuple<real, real>>` (of integers when the declared type holds
   * only integers) and of no stated length: `readReferences()` gives an
   * array of numbers or of arrays of numbers, and a new value of another
   * length needs no new compilation. On `glsl` such a local declines.
   *
   * A variable of the engine is a reference too (`kind: 'variable'`) when a
   * compilation without the option would put its value in the code and
   * list its name in `symbolDeps`, and its value is a real number, an
   * integer, a boolean or a colour that depends on no other name (not a
   * formula such as `2 * x`), or, on `javascript`, such a list of numbers
   * or of points: `run()` reads its current value from its definition at
   * each call. A constant, a name of the options `inputs`, `symbolic` or
   * `vars`, a variable that the code assigns and a variable of another type
   * (another list, a tuple, a string, a function) are not references and
   * keep the rule of before.
   *
   * A result with a reference of either kind has `run` and
   * `readReferences` only (no `broadcast`, `runAsync` or batch form, not
   * `shippable`). `run()` reads and checks each `variable` reference at
   * each call that does not give it: a host that runs the code many times
   * for one state reads them once with `readReferences()` and passes them
   * in the inputs object.
   *
   * With the option, a local of a record is a reference or the compilation
   * declines: a local of another type (another list, a string, a function
   * value),
   * a local read by another function than the one function value whose
   * text reads the references (the value of another name, the body of a
   * named function), and the cases of `docs/COMPILATION-MODEL.md`, "The
   * scope a compilation reads", decline. Its value is never put in the
   * code.
   *
   * A declined result has no `readReferences()`: check `success` before
   * keeping the result. After a decline, compile without the option (the
   * value of the local is then in the code and its name in `symbolDeps`),
   * or apply the function value on the interpreter.
   */
  references?: boolean;
};

/**
 * Every option of `compile()` has a class in the compiler (`IR_OPTIONS` in
 * `ir/adapter.ts`): a new option fails this check until it is classified
 * there.
 */
const IR_OPTIONS_CLASSIFIED: [keyof CompileExpressionOptions] extends [
  keyof typeof IR_OPTIONS,
]
  ? true
  : false = true;
void IR_OPTIONS_CLASSIFIED;

/**
 * Throw when the `profile` option is given with a target other than
 * `javascript`, `glsl` or `interval-js`. It is an error of the options,
 * thrown whatever `fallback` says, as for the other invalid options.
 */
function assertProfileTarget(options: CompileExpressionOptions | undefined) {
  if (options?.profile === undefined) return;
  const targets = 'the targets `"javascript"`, `"glsl"` and `"interval-js"`';
  const to = options.to ?? 'javascript';
  if (to !== 'javascript' && to !== 'glsl' && to !== 'interval-js')
    throw new Error(
      `Invalid compilation option \`profile\`: the profile \`"${options.profile}"\` is ` +
        `defined for ${targets} only, not for \`"${to}"\``
    );
}

/**
 * Compile a boxed expression.
 *
 * Returns a `CompilationResult` with the generated source code and,
 * for JS-executable targets, a `run` function. The built-in targets
 * (`javascript`, `glsl`, `interval-js`) compile with the profile `ir` only
 * (`compileInScope()`).
 *
 * `mode` selects the arithmetic discipline (`'strict'` | `'complex'` |
 * `'bigint'`, see `CompileMode` in `compilation/types.ts`); the effective
 * mode is `options.mode` ?? the target's `mode` ?? `'strict'`, and a mode
 * the target does not offer is a `capability` decline. The result reports
 * the discipline used (`mode`) and, on a decline, the structured
 * `diagnostic` beside `error`.
 *
 * If the expression cannot be compiled, falls back to interpretation
 * (success: false, run: applicableN1) unless `options.fallback` is false,
 * in which case it throws.
 *
 * ## Real-only special functions (compile targets)
 *
 * The built-in targets implement most special functions (`Erf`, `Gamma`,
 * `Zeta`, the Bessel/Airy family, …) with **real-only** library helpers
 * (`_SYS.erf`, GLSL `log2`, …). They accept a real scalar
 * only. Elementary functions that *do* have a complex extension (`Sin`, `Exp`,
 * `Sqrt`, `Power`, …) dispatch to a complex helper when an argument is
 * complex-valued; the real-only special functions do not. A complex value
 * must never reach a real helper (a compiled `Erf(z)` would return −1): under
 * `mode: 'strict'` (the default) the compiler fails closed with the offending
 * head; under `complex` a MAYBE-complex operand (a `complex`-typed symbol, a
 * promoted radical, a wide binding) uses a runtime guard: the real helper runs when the value's
 * imaginary part is exactly zero, `NaN` otherwise — and only a STATICALLY
 * non-real operand (`Erf(2i)`) is the compile-time decline. The shader
 * targets always fail closed. (`Real`/`Imaginary`/`Argument`/`Conjugate` are
 * exempt: they consume a complex value by design.)
 */
export function compile<
  T extends string = 'javascript',
  R = DefaultRunnerResult<T>,
>(
  expr: Expression,
  options?: CompileExpressionOptions<T>
): CompilationResult<T, R> {
  const ce = expr.engine;
  // A compiled Program owns its emitted locals, exactly as a Block does:
  // it is compiled as that Block.
  // A user function named `Program` is a user call.
  if (isFunction(expr, 'Program') && isLibraryLowering(expr))
    expr = markProgramBlock(ce._fn('Block', expr.ops));
  const result =
    options?.references === true
      ? compileWithReferences<T, R>(expr, options)
      : compileExpression<T, R>(expr, options);
  // The option `sampled`: code that keeps no part, and the interpreter after
  // a decline, have a `prepare()` too, over `run()`.
  const run = result.run as ((vars: unknown) => unknown) | undefined;
  if (
    options?.sampled !== undefined &&
    run !== undefined &&
    result.calling === 'expression' &&
    result.prepare === undefined
  )
    result.prepare = mergedRunner(options.sampled, run) as never;
  return result;
}

/**
 * `compile()` with the option `references` (CE-1988,
 * `docs/plans/2026-11-29-ce1988-function-value-bindings.md`, section 5):
 * each `local` reference (`localReferences()`) is compiled as an input of
 * the type of its local, read only for the definition of that local
 * (`withReferenceDefinitions()`), and the result gets `references` and
 * `readReferences()`. Its `run()` throws a `StaleReferenceError` when the
 * inputs object does not give a reference. A decline is the fallback of
 * `expr` with the options of the caller.
 */
function compileWithReferences<T extends string, R>(
  expr: Expression,
  options: CompileExpressionOptions<T>
): CompilationResult<T, R> {
  const ce = expr.engine;
  const rest: CompileExpressionOptions<T> = {
    ...options,
    references: undefined,
  };
  const declined = (message: string): CompilationResult<T, R> =>
    declinedResult<T, R>(
      expr,
      rest,
      new CompileDeclineError({
        code: 'outside-profile',
        kind: 'capability',
        message: `Could not compile: ${message}`,
      })
    );
  const search = localReferences(expr);
  if ('decline' in search) return declined(search.decline);
  const found = search.references;
  const names = found.map((r) => r.name).join(', ');
  const target = options.to ?? 'javascript';
  if (
    found.length > 0 &&
    ((target !== 'javascript' && target !== 'glsl') ||
      options.mode === 'bigint')
  )
    return declined(
      `the option \`references\` on the target ${target}${options.mode === 'bigint' ? ' in the mode `"bigint"`' : ''} (the locals ${names})`
    );
  // A shader has no uniform of a length known only at run time (CE-2100).
  const list = found.find((r) => r.lane === 'list');
  if (list !== undefined && target === 'glsl')
    return declined(
      `the local \`${list.name}\`, a list, as a reference on the target glsl (a shader reads no list of a length known at run time)`
    );
  // A point is a uniform `vec2` to `vec4` (CE-2066).
  const long = found.find(
    (r) => r.lane === 'tuple' && tupleReferenceShape(r.type).arity > 4
  );
  if (long !== undefined && target === 'glsl')
    return declined(
      `the local \`${long.name}\`, a tuple of more than 4 elements, as a reference on the target glsl (a point is a uniform vec2 to vec4)`
    );
  // A local with the name of an input of the options: the code reads both
  // by that name.
  const given = new Set([
    ...Object.keys(options.inputs ?? {}),
    ...(options.symbolic ?? []),
    ...Object.keys(options.vars ?? {}),
  ]);
  const clash = found.find((r) => given.has(r.name));
  if (clash !== undefined)
    return declined(
      `the local \`${clash.name}\` of a function value has the name of an input of the options \`inputs\`, \`symbolic\` or \`vars\``
    );
  let deps = new Set<string>();
  // Each local of a record on the chain of the primary function value
  // whose value is not a function (`chainLocals()`), read by the
  // compilation or not.
  const hidden =
    search.primary === undefined ? new Set() : chainLocals(search.primary);
  /** One compilation with the `local` references in force, with the
   *  options `o`, which records in `d` the names whose value it put in the
   *  code. */
  const compileIt = (
    o: CompileExpressionOptions<T>,
    d: Set<string>
  ): CompilationResult<T, R> => {
    const once = (): CompilationResult<T, R> =>
      withReferenceDefinitions(
        new Map(found.map((r) => [r.definition, r.type])),
        new Set(found.map((r) => r.name)),
        () =>
          compileExpression<T, R>(expr, {
            ...o,
            symbolDeps: d,
            fallback: false,
          })
      );
    if (hidden.size === 0) return once();
    ce._noteStateEvent({ kind: 'assumption' });
    try {
      return withShieldedValues(hidden as never, once);
    } finally {
      ce._noteStateEvent({ kind: 'assumption' });
    }
  };
  let result: CompilationResult<T, R>;
  try {
    // The values of the locals of the chain are hidden for the compilation
    // (`withShieldedValues()`): during an interpreted call the record that
    // holds them is the current scope, so an evaluation of a sub-expression
    // of the body (`i * t` of two references) would put the values of this
    // call in the code. The state event on entry and on exit moves the
    // cache generation, as for the shield of `withVarsValuesHidden()`. A
    // reference is not a name of `inputs`, which binds by name: the
    // lowering reads it by its definition (`referenceTypeOf()`).
    result = compileIt(rest, deps);
  } catch (e) {
    throwIfCallerCancellation(e, ce._deadlineFrame);
    if (options.fallback === false) throw e;
    return declinedResult<T, R>(
      expr,
      rest,
      isCompileDeclineError(e)
        ? e
        : new CompileDeclineError({
            code: 'compile-error',
            kind: 'capability',
            message: (e as Error).message,
          })
    );
  }
  const own = new Set(found.map((r) => r.name));
  // The `variable` references: the variables of the engine whose value the
  // first compilation put in the code (its `symbolDeps`), of a reference
  // lane. The code is compiled again with each one as an input of the
  // option `inputs`, which hides its value and reads it wherever the
  // compilation reaches it. A name that the caller gave in an option, a
  // name of a `local` reference and a variable that the code assigns are
  // not references. When the second compilation declines, the first stands:
  // the values stay in the code and the names in `symbolDeps`.
  let variables: VariableReference[] = [];
  const caller = ce.context.lexicalScope;
  const scope = compilationScope(expr, compileInputNames(rest));
  if (
    result.success !== false &&
    deps.size > 0 &&
    (target === 'javascript' || target === 'glsl') &&
    options.mode !== 'bigint' &&
    !isCompileDeclineError(scope)
  ) {
    const excluded = new Set([...given, ...own, ...(result.assigns ?? [])]);
    const candidates = inCallerScope(expr, () => {
      // A list stays in the code of a shader (CE-2100).
      const find = () =>
        variableReferences(
          ce.context.lexicalScope,
          deps,
          excluded,
          caller
        ).filter((v) => target !== 'glsl' || v.lane !== 'list');
      return scope === undefined ? find() : ce._inScope(scope, find);
    });
    if (candidates.length > 0) {
      const inputs: Record<string, string> = { ...options.inputs };
      for (const v of candidates) inputs[v.name] = referenceTypeString(v.type);
      const again = new Set<string>();
      try {
        const second = compileIt({ ...rest, inputs }, again);
        if (second.success !== false) {
          [result, deps, variables] = [second, again, candidates];
        }
      } catch (e) {
        // The first compilation stands, as for a decline; an error that is
        // not a decline is thrown only to a caller that asked for no
        // fallback, as for the first compilation.
        throwIfCallerCancellation(e, ce._deadlineFrame);
        if (!isCompileDeclineError(e) && options.fallback === false) throw e;
      }
    }
  }
  for (const v of variables) own.add(v.name);
  for (const n of deps) if (!own.has(n)) options.symbolDeps?.add(n);
  if (found.length === 0 && variables.length === 0)
    return { ...result, references: [], readReferences: () => ({}) };
  return withReferences(
    expr,
    result,
    found,
    variables,
    search.key,
    target === 'glsl'
  );
}

/**
 * The result `result` of a compilation with the `local` references `refs`
 * (`compileWithReferences()`): the references are not free symbols, `run()`
 * checks that the inputs object gives each one, and the result has
 * `readReferences()` and no batch or asynchronous member (section 5.5).
 */
function withReferences<T extends string, R>(
  expr: Expression,
  result: CompilationResult<T, R>,
  refs: readonly LocalReference[],
  variables: readonly VariableReference[],
  key: object | undefined,
  shader: boolean
): CompilationResult<T, R> {
  const ce = expr.engine;
  const own = new Set([...refs, ...variables].map((r) => r.name));
  const types = { ...result.freeSymbolTypes };
  const listed = (
    r: LocalReference | VariableReference,
    kind: CompiledReference['kind']
  ): CompiledReference => ({
    name: r.name,
    kind,
    type: referenceTypeString(r.type),
    lowered:
      types[r.name]?.lowered ??
      (r.lane === 'boolean'
        ? 'boolean'
        : r.lane === 'color'
          ? 'color'
          : 'number'),
  });
  const references: CompiledReference[] = [
    ...refs.map((r) => listed(r, 'local')),
    ...variables.map((r) => listed(r, 'variable')),
  ];
  for (const n of own) delete types[n];
  // The definition, the lane and the type of each reference: the result
  // keeps no record and no function value.
  const reads = refs.map((r) => ({
    name: r.name,
    definition: r.definition,
    lane: r.lane,
    typeOf: r.type,
  }));
  /** The value `v` of the reference `r` as the code reads it, checked
   *  against the type of the reference. */
  const converted = (
    r: {
      name: string;
      lane: LocalReference['lane'];
      typeOf: LocalReference['type'];
    },
    v: Expression | undefined
  ): unknown => {
    let x: unknown;
    // A list (CE-2100): an array of the numbers of its elements, or of
    // arrays of the numbers of its tuples, read as the list or the rows of
    // an assigned variable.
    const shape = r.lane === 'list' ? listReferenceShape(r.typeOf) : undefined;
    // A tuple (CE-2066): an array of the numbers of its elements, read as
    // the list of an assigned variable.
    const tuple =
      r.lane === 'tuple' ? tupleReferenceShape(r.typeOf) : undefined;
    try {
      x =
        v === undefined ||
        (shape !== undefined && !listValueMatches(r.typeOf, v)) ||
        (tuple !== undefined &&
          !(isFunction(v, 'Tuple') && v.nops === tuple.arity))
          ? undefined
          : readAssigned(
              ce,
              {
                name: r.name,
                definition: { value: v } as never,
                ...(tuple !== undefined
                  ? { lane: tuple.element, list: true }
                  : shape === undefined
                    ? {
                        lane: r.lane as Exclude<
                          typeof r.lane,
                          'list' | 'tuple'
                        >,
                      }
                    : shape.arity === 0
                      ? { lane: shape.element, list: true }
                      : { lane: shape.element, rows: true }),
              },
              false
            );
    } catch (e) {
      // A cancellation (an abort, a deadline) belongs to the caller.
      if (e instanceof CancellationError) throw e;
      x = undefined;
    }
    if (x === undefined || !checkedReferenceValue(r, x))
      throw new StaleReferenceError(
        r.name,
        `The reference \`${r.name}\` holds ${v === undefined ? 'no value' : v.toString()}, not a value of the type \`${referenceTypeString(r.typeOf)}\`.`
      );
    // On a shader target a colour is the value of its `vec4` uniform: its
    // sRGB channels and its alpha, as the shader reads a colour input
    // (the conversion of `colorIn()` of the JavaScript runtime).
    if (shader && r.lane === 'color') {
      const c = colorHelpers.colorIn(x);
      x = [c.c0, c.c1, c.c2, c.alpha ?? 1];
    }
    return x;
  };
  /** The current value of the `variable` reference `v`, read from its
   *  definition. */
  const variableValue = (v: VariableReference): unknown => {
    if (!stillBound(v, ce.context.lexicalScope))
      throw new StaleReferenceError(
        v.name,
        `The reference \`${v.name}\`: the variable was declared again since the code was compiled, or its scope is no longer in force.`
      );
    // A formula (`gain = 2 * x`) is not read here: the interpreter
    // evaluates it where the code reads the variable.
    const value = v.definition.value;
    if (value !== undefined && !isLiteralReferenceValue(value))
      throw new StaleReferenceError(
        v.name,
        `The reference \`${v.name}\` holds the expression ${value.toString()}, not a value.`
      );
    return converted({ name: v.name, lane: v.lane, typeOf: v.type }, value);
  };
  const readReferences = (functionValue?: Expression) => {
    const values: Record<string, unknown> = {};
    for (const v of variables) values[v.name] = variableValue(v);
    if (reads.length === 0) return values;
    // The function value is of the literal whose locals the code was
    // compiled for (or a copy boxed in the body scope of such a value): the
    // records on the chain of a function value of another literal are not
    // those that the interpreter reads for this code, also when one of them
    // holds the definition of a reference.
    if (functionValue !== undefined && chainKeyOf(functionValue) !== key)
      throw new StaleReferenceError(
        reads[0].name,
        `The reference \`${reads[0].name}\`: the function value given to readReferences() is not a value of the function literal that the code was compiled for.`
      );
    for (const r of reads) {
      const record =
        functionValue === undefined
          ? undefined
          : recordOfFunctionValue(functionValue, r.definition);
      if (record === undefined)
        throw new StaleReferenceError(
          r.name,
          functionValue === undefined
            ? `The reference \`${r.name}\` is a local of a function value: give the function value to readReferences().`
            : `The reference \`${r.name}\`: no record of the function value holds the local that the code was compiled for.`
        );
      values[r.name] = converted(
        r,
        record.get(r.definition) as Expression | undefined
      );
    }
    return values;
  };
  // The inputs object of a function literal is the argument after its
  // parameters; the one argument of an expression.
  const arity =
    result.calling === 'lambda' && isFunction(expr, 'Function')
      ? expr.nops - 1
      : 0;
  const run = result.run as ((...args: unknown[]) => unknown) | undefined;
  const checkedRun =
    run === undefined
      ? undefined
      : (...args: unknown[]) => {
          const vars = args[arity];
          const given = (name: string): boolean =>
            typeof vars === 'object' &&
            vars !== null &&
            Object.hasOwn(vars, name);
          for (const r of reads)
            if (!given(r.name))
              throw new StaleReferenceError(
                r.name,
                `The reference \`${r.name}\` is not given: run() takes it in its inputs object, from readReferences(functionValue).`
              );
          // A `variable` reference that the inputs object does not give is
          // read from its definition.
          const missing = variables.filter((v) => !given(v.name));
          if (missing.length === 0) return run(...args);
          const filled: Record<string, unknown> = {
            ...(typeof vars === 'object' && vars !== null ? vars : {}),
          };
          for (const v of missing) filled[v.name] = variableValue(v);
          const all = [...args];
          all[arity] = filled;
          return run(...all);
        };
  const {
    broadcast: _broadcast,
    broadcastAsync: _broadcastAsync,
    broadcastOutputs: _broadcastOutputs,
    runAsync: _runAsync,
    willParallelize: _willParallelize,
    willUsePool: _willUsePool,
    batch: _batch,
    entryPlan: _entryPlan,
    sampled: _sampled,
    prepare: _prepare,
    ...kept
  } = result;
  return {
    ...kept,
    run: checkedRun as never,
    freeSymbols: result.freeSymbols?.filter((n) => !own.has(n)),
    freeSymbolTypes: types,
    shippable: false,
    references,
    readReferences,
  } as unknown as CompilationResult<T, R>;
}

/** The fallback result of `expr` for the decline `decline`, with the
 *  options `options`, as `compileExpression()` gives it. */
function declinedResult<T extends string, R>(
  expr: Expression,
  options: CompileExpressionOptions<T>,
  decline: CompileDeclineError
): CompilationResult<T, R> {
  if (options.inputs !== undefined && Object.keys(options.inputs).length > 0)
    return inputsFallback<T, R>(expr, options, decline);
  return inCallerScope(expr, () =>
    compileInScope<T, R>(expr, options, decline)
  );
}

/** The interpreter fallback of `expr` compiled with the option `inputs`
 *  (`compileExpression()`). */
function inputsFallback<T extends string, R>(
  expr: Expression,
  options: CompileExpressionOptions<T>,
  decline: CompileDeclineError
): CompilationResult<T, R> {
  const inputs = options.inputs!;
  return inCallerScope(expr, () => {
    const result = compileInScope<T, R>(expr, options, decline);
    const rows = sealedInputDefinitions(expr, inputs);
    const run = result.run as ((...args: unknown[]) => unknown) | undefined;
    if (rows.size === 0 || run === undefined) return result;
    return {
      ...result,
      run: ((...args: unknown[]) =>
        withAdmittedValueWrites(rows, () => run(...args))) as never,
    };
  });
}

/** The compilation of `compile()`. */
function compileExpression<
  T extends string = 'javascript',
  R = DefaultRunnerResult<T>,
>(
  expr: Expression,
  options?: CompileExpressionOptions<T>
): CompilationResult<T, R> {
  // A compilation is an operation: it
  // runs in an operation environment of its own, whose parents are the
  // environments of the occurrences of `expr`. Each occurrence of an input
  // then reads the meet of the requirements of the units of `expr`, and an
  // input whose units disagree has the type `unknown` and declines with
  // `untyped-input` (rule 8 of
  // `docs/plans/2026-11-09-binding-units-slice-1-spec.md`, see
  // `ce._opensOperation()`).
  const ce = expr.engine;
  if (ce._opensOperation(false))
    return ce._withOperation(expr, () => compile<T, R>(expr, options));
  // The option `inputs`: the compilation of the expression with the names
  // bound to typed declarations of its own (`withCompileInputs()`).
  if (options?.inputs !== undefined && Object.keys(options.inputs).length > 0) {
    // The interpreter fallback is the one of `expr` as it was given, built
    // for the scope of the call: a run gives each input its value on the
    // definition of that scope, which the bodies of the functions that
    // `expr` calls read too. The expression bound to the declarations of
    // the compilation would give the value to its own occurrences only.
    // An input that is a Document row is sealed: a run admits the write of
    // the run's value on the row and its restore (`withAdmittedValueWrites()`),
    // as the compiled code reads the input in place of the row (CE-1707),
    // when the row's type holds the given type (`sealedInputDefinitions()`).
    const fallback = (decline: CompileDeclineError): CompilationResult<T, R> =>
      inputsFallback<T, R>(expr, options, decline);
    const result = withCompileInputs(expr, options, (bound, rest) =>
      compileExpression<T, R>(bound, rest)
    );
    if (isCompileDeclineError(result)) return fallback(result);
    if (result.success !== false) return result;
    return fallback(
      new CompileDeclineError(
        result.diagnostic ?? {
          code: 'compile-error',
          kind: 'capability',
          message: result.error ?? 'Could not compile',
        }
      )
    );
  }
  // The compiler looks a name up by its spelling from the current scope, and
  // the expression reads each name from the scope it was boxed in: the
  // compilation runs in a scope that gives each name of `expr` the
  // definition that its occurrence reads, or declines
  // (`compilationScope()`).
  // Its interpreter fallback is built for the scope of the call
  // (`inCallerScope()`).
  // A name of the `symbolic` option is an input wherever it is read: its
  // value is hidden for the time of the compilation (`withSymbolicInputs()`).
  const scope = compilationScope(expr, compileInputNames(options));
  const symbolic = options?.symbolic;
  const run = (): CompilationResult<T, R> => {
    const result = withSymbolicInputs(expr, symbolic, () =>
      compileInScope<T, R>(expr, options)
    );
    return isCompileDeclineError(result)
      ? compileInScope<T, R>(expr, options, result)
      : result;
  };
  return inCallerScope(expr, () => {
    if (scope === undefined) return run();
    if (isCompileDeclineError(scope))
      return compileInScope<T, R>(expr, options, scope);
    return ce._inScope(scope, run);
  });
}

/**
 * Run `fn` with the option `inputs` applied: each name of `inputs` is
 * declared, with its type and no value, in a scope that is pushed for the
 * time of `fn`; the occurrences of the name in `expr` are replaced by
 * occurrences bound to that declaration (`subs()` leaves the occurrences
 * that a binder, a block or a function literal of `expr` binds, and the
 * other names keep their definitions); and the names are added to
 * `symbolic`, so that the bodies and the values that the compilation reads
 * take them as inputs too. `fn` gets that expression and the options
 * without `inputs`.
 *
 * The scope is a child of the scope that the other names of `expr` are read
 * from (`compilationScope()`): the names of `inputs` take no part in that
 * choice. When there is no such scope, or when a name of `inputs` cannot
 * be an input of a body that `expr` calls (`symbolicInputsRead()`), the
 * result is the `CompileDeclineError`, and `fn` is not run.
 */
function withCompileInputs<O extends CompileExpressionOptions, X>(
  expr: Expression,
  options: O,
  fn: (bound: Expression, rest: O) => X
): X | CompileDeclineError {
  const ce = expr.engine;
  const inputs = options.inputs ?? {};
  const names = Object.keys(inputs);
  const rest: O = {
    ...options,
    inputs: undefined,
    symbolic: [...(options.symbolic ?? []), ...names],
  };
  const scope = compilationScope(expr, compileInputNames(rest));
  if (isCompileDeclineError(scope)) return scope;
  const types = new Map(
    names.map((name) => [name, ce.type(inputs[name]).type])
  );
  // On GLSL, a constant named tuple with a mutable-array field is an input
  // (CE-1892): its cells change after the compilation.
  const constants =
    options.to === 'glsl'
      ? new Set(
          names.filter(
            (name) =>
              fieldRecordInput(ce, types.get(name)!, () => undefined) !==
              undefined
          )
        )
      : undefined;
  const run = (): X | CompileDeclineError =>
    withTypedInputs(types, () => runWithInputs(), constants);
  const runWithInputs = (): X | CompileDeclineError => {
    ce.pushScope();
    try {
      const occurrences: Record<string, Expression> = Object.create(null);
      for (const name of names) {
        ce.declare(name, inputs[name]);
        occurrences[name] = ce.symbol(name);
      }
      const bound = expr.subs(occurrences);
      if (isProgramBlock(expr)) markProgramBlock(bound);
      // A name that a called body reads from a definition whose value
      // cannot be hidden (a constant, a function): the refusal names the
      // option `inputs`, which the caller gave, not `symbolic`.
      const refused = symbolicInputsRead(bound, names, 'inputs');
      if (isCompileDeclineError(refused)) return refused;
      return fn(bound, rest);
    } finally {
      ce.popScope();
    }
  };
  return scope === undefined ? run() : ce._inScope(scope, run);
}

/**
 * `compileExpression()` in the current scope. With `decline`, the
 * compilation declines with it, after the checks of the options.
 *
 * The built-in names (`BUILT_IN_TARGETS`) compile with the profile `ir`,
 * whether the option `profile` is given or not: `javascript`
 * (`ir/adapter.ts`), `glsl` (`ir/adapter-glsl.ts`) and `interval-js`
 * (`ir/adapter-interval.ts`). Another name is a decline that lists them.
 * A decline falls back in the catch below, or throws with
 * `fallback: false`.
 */
function compileInScope<
  T extends string = 'javascript',
  R = DefaultRunnerResult<T>,
>(
  expr: Expression,
  options?: CompileExpressionOptions<T>,
  decline?: CompileDeclineError
): CompilationResult<T, R> {
  assertCompilationOptionsContract(options);
  assertProfileTarget(options);
  const targetName = (options?.to ?? 'javascript') as T;

  // The `storage` hints, validated on EVERY target, outside the `try`: an
  // option-contract violation, not a compilation failure, which an
  // interpreter fallback must not swallow. The hint is ignored on the
  // non-shader targets, so an unknown storage kind or a hint naming
  // something that is not a free symbol of `expr` would otherwise pass
  // silently there. The hints are validated with no compiler: a hinted name
  // must be one that the run of the expression takes from its inputs
  // (`resolveStorageHintsOfInputs()`).
  if (options?.storage !== undefined)
    resolveStorageHintsOfInputs(options.storage, expr, {
      vars: compileInputNames(options),
    });

  try {
    if (decline !== undefined) throw decline;

    // The removed mode `'auto'`, from a host that does not type-check its
    // options: the `unsupported-mode` decline that names its replacement.
    if (
      (options?.mode as string) === 'auto' &&
      (targetName === 'javascript' || targetName === 'glsl')
    )
      throw new CompileDeclineError({
        code: 'unsupported-mode',
        kind: 'capability',
        message:
          "Could not compile: the mode 'auto' was removed. Request " +
          "mode: 'complex' for complex intermediate values, or omit the mode " +
          "for 'strict', the default.",
      });

    if (targetName === 'interval-js')
      return compileWithIrProfileInterval(
        expr,
        options
      ) as unknown as CompilationResult<T, R>;
    if (targetName === 'glsl')
      return compileWithIrProfileGlsl(
        expr,
        options
      ) as unknown as CompilationResult<T, R>;
    if (targetName === 'javascript')
      return compileWithIrProfile(
        expr,
        options
      ) as unknown as CompilationResult<T, R>;

    throw new Error(
      `Compilation target \`"${targetName}"\` is not a built-in target. ` +
        `Available targets: ${BUILT_IN_TARGETS.join(', ')}`
    );
  } catch (e) {
    // A cancellation that is not a timeout (an abort, an iteration or
    // recursion limit), or a timeout of an expired enclosing span, belongs
    // to the caller: it is thrown again, not changed into a fallback
    // (docs/TIMEOUT-MODEL.md §2).
    throwIfCallerCancellation(e, expr.engine._deadlineFrame);
    // A kind decline (an `enclosure` input or result on interval-js) has no
    // interpreter fallback: the target throws it even with `fallback: true`.
    // It is thrown again here, with no fallback warning and no second
    // compilation, which would throw the same decline again.
    if (isKindDeclineError(e)) throw e;
    // A decline on `interval-js` of an expression with an `enclosure` input
    // or result is a kind decline, whatever `fallback` says: it has no
    // interpreter fallback (`holdsEnclosureInputOrResult()`).
    if (
      options?.to === 'interval-js' &&
      isCompileDeclineError(e) &&
      holdsEnclosureInputOrResult(expr)
    )
      throw new KindDeclineError(compileDiagnosticOf(e, e.message));
    if (options?.fallback ?? true) {
      const error = (e as Error).message;
      const target = targetName;
      const inputNames = compileInputNames(options);
      const inputs = new Map(
        Object.keys(inputNames ?? {}).map((name) => [
          name,
          options?.inputs && Object.hasOwn(options.inputs, name)
            ? expr.engine.type(options.inputs[name]).type
            : undefined,
        ])
      );
      // The fallback of `interval-js` gives an interval-shaped `run`
      // (`buildIntervalFallback()`, which warns); the generic interpreter
      // fallback below returns plain numbers, which would violate the
      // interval-js result contract.
      if ((target as string) === 'interval-js') {
        if (holdsEnclosureInputOrResult(expr))
          throw new KindDeclineError(compileDiagnosticOf(e, error));
        // `target === 'interval-js'` pins `T` to 'interval-js' at runtime,
        // but TypeScript cannot correlate the narrowed string with the type
        // parameter — hence the two-step conversion.
        return buildIntervalFallback(
          expr,
          error,
          inputs,
          compileDiagnosticOf(e, error)
        ) as unknown as CompilationResult<T, R>;
      }
      console.warn(
        `Compilation fallback for \`${expr.operator}\` (target: ${target}): ${error}`
      );
      // A decline: the result is built with no compiler
      // (`interpreterFallback()`). On a target other than `javascript` it
      // has no code; its `run` is the interpreter, as on `javascript`.
      return {
        ...interpreterFallback(
          expr,
          error,
          compileDiagnosticOf(e, error),
          inputs
        ),
        target,
      } as unknown as CompilationResult<T, R>;
    }
    throw e;
  }
}

/**
 * Whether `compile(expr, options)` gives code for `expr`.
 *
 * It takes the options of `compile()`. The answer depends on the
 * expression, the options and the declarations that the expression reaches
 * (the types of its free symbols, the definitions of the functions it
 * calls): a host that keeps the answer must discard it when one of those
 * declarations changes.
 *
 * It answers `{ ok: true, shippable }` exactly when `compile()` with the
 * same options gives code, with the `shippable` field of that result;
 * otherwise `{ ok: false, diagnostic }`, with the diagnostic of the decline
 * that `compile()` gives (`'outside-profile'` with the first node outside
 * the profile, or the code of another decline), or a `'compile-error'` with
 * the message of an invalid option. It runs the whole compilation, emission
 * included, so it costs as much as `compile()`.
 *
 * For a target that is not built in, the answer is `ok: false` with the
 * code `outside-fragment`.
 *
 * It never throws: an invalid expression or an invalid option gives
 * `ok: false` with the message of the error.
 */
export function canCompile(
  expr: Expression,
  options?: CompileExpressionOptions
): CanCompileResult {
  if (options?.inputs !== undefined && Object.keys(options.inputs).length > 0)
    try {
      const result = withCompileInputs(expr, options, (bound, rest) =>
        canCompile(bound, rest)
      );
      return isCompileDeclineError(result)
        ? { ok: false, diagnostic: result.diagnostic }
        : result;
    } catch (e) {
      // A type string that is not a type: the predicate does not throw.
      return { ok: false, diagnostic: optionErrorDiagnostic(e) };
    }
  const name = options?.to ?? 'javascript';
  if ((BUILT_IN_TARGETS as readonly string[]).includes(name)) {
    try {
      // The sets `symbolDeps` and `varsObjectRefs` are filled by a
      // compilation; the predicate writes nothing that the caller holds.
      const result = compile(expr, {
        ...options,
        symbolDeps: undefined,
        varsObjectRefs: undefined,
        fallback: false,
      });
      return { ok: true, shippable: result.shippable };
    } catch (e) {
      return { ok: false, diagnostic: compileDiagnosticOf(e) };
    }
  }
  try {
    assertCompilationOptionsContract(options);
    return {
      ok: false,
      diagnostic: {
        code: 'outside-fragment',
        kind: 'capability',
        message:
          `canCompile() answers for the targets ${BUILT_IN_TARGETS.join(', ')} ` +
          `only, not for the target \`"${name}"\`.`,
      },
    };
  } catch (e) {
    return { ok: false, diagnostic: optionErrorDiagnostic(e) };
  }
}
