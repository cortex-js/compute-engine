import { moduleOfName } from './module-registry.js';
import { ScopeBindings } from './scope-bindings.js';

/**
 * Whether a user binding shadows a standard-library name.
 *
 * A definition that a host makes on the engine (`ce.declare('Square', …)`,
 * `ce.assign()`), and a program's binding of a name of one letter (`N`),
 * shadows a library name. A program's binding of any other library operator
 * has a name of its own in the engine (`programName()`,
 * `src/common/program-names.ts`), so it shadows nothing here.
 * Code that treats a head by its NAME rather than by its definition — the
 * canonical short path that folds `Square(3)` to `9`, a compilation target's
 * built-in lowering of `Sin` to `Math.sin` — must ask this first, or it
 * answers the library operator's value instead of the user's.
 *
 * This function answers for the CURRENT scope, so it is the test to use
 * before the node exists (a canonical short path that runs before the call
 * is built). For a node that exists, use {@link isLibraryOperator}, which
 * reads the definition the node is bound to, and so answers for the scope
 * where the node was bound.
 *
 * A name the library does not define (no binding in the outermost, system,
 * scope) is never shadowed: a user function `Tick` shadows nothing. A
 * library name is shadowed when:
 *
 * - the definition the current scope resolves it to is not the one in the
 *   system scope, where the standard library is installed. This includes a
 *   definition of a library loaded with `ce.loadLibrary()`, which goes in
 *   the global scope;
 * - it is a parameter of a function body being canonicalized
 *   (`_isShadowedParameter`): the parameter is declared lazily, on its first
 *   reference, so the lookup can still find the library definition while the
 *   body is boxed;
 * - a caller-supplied library (the constructor's `libraries` option)
 *   defines it: such a library installs into the SAME system scope as the
 *   standard one, so the scope comparison cannot see it, and
 *   `_customLibraryOperators` records the names it replaced. Pass
 *   `customLibrary: false` to leave these out: a compilation target reads
 *   the custom definition's own lowering, so for the compiler a custom
 *   library is not a shadow.
 *
 * `calculus: true` also accepts an extension made with `calculus: 'inherit'`
 * (`markCalculusExtension()`): `D`, `Series` and `Integrate` read the name
 * with it.
 *
 * A definition installed by `ce.declare(name, patch, { extend: true })` from
 * the library definition is not a shadow when the patch, and every earlier
 * extension in its chain, kept the library's `evaluate`, `canonical`,
 * `compile` and `derivative`: the code that reads the library by name reads
 * exactly these parts, so it still gives the right answer
 * (`markLibraryExtension()`).
 *
 * For the same reason, a copy of the library definition is not a shadow
 * when it holds the library's own `evaluate`, `canonical`, `compile` and
 * `derivative` handlers, the library's `lazy` and `evaluateAsync`, and maps
 * every operand as the library definition does (`keepsLibraryOperator()`). A copy that replaces one of
 * the handlers is a shadow: the interpreter would compute something other
 * than the library rule. A copy that changes `lazy` or what maps
 * changes how the arguments are evaluated or compiled, and a copy with
 * another `evaluateAsync` computes another value under
 * `evaluateAsync()`, so these are shadows too. The same flags are required
 * of an extension. Only the definition of the same name in the system scope
 * is compared, so a copy declared under another name is never the library
 * operator.
 *
 * This module is a leaf: it takes the engine through the few members it
 * reads, so the boxing code and the compiler can both import it.
 */
export function shadowsLibraryName(
  ce: {
    lookupDefinition(name: string): unknown;
    readonly _evalContextStack: ReadonlyArray<{
      readonly lexicalScope: {
        readonly bindings: { get(name: string): unknown };
      };
    }>;
    readonly _customLibraryOperators: ReadonlySet<string>;
    readonly _qualifiedHead?:
      { readonly name: string; readonly definition: unknown } | undefined;
    _isShadowedParameter(name: string): boolean;
  },
  name: string,
  options?: { customLibrary?: boolean; calculus?: boolean }
): boolean {
  // `_evalContextStack`, not `contextStack`, which copies the stack on each
  // read: the arithmetic code asks this for each product it builds.
  const library = ce._evalContextStack[0]?.lexicalScope.bindings.get(name);
  if (library === undefined) return false;
  if (options?.customLibrary !== false && ce._customLibraryOperators.has(name))
    return true;
  // While `ce._libraryCall()` boxes a call of `name`, the call is bound to
  // the library definition, so the tests of that boxing see no shadow
  // (`ce._qualifiedHead`). The boxing of an operand clears the field. A call
  // bound to another definition of the name (`boxModuleCall()` for
  // `V::Add(…)`, or `ce._callBoundTo()`) is a call of that definition: the
  // tests see a shadow when it is one.
  const head = ce._qualifiedHead;
  if (head?.name === name)
    return isShadowOf(head.definition, library, {
      calculus: options?.calculus,
    });
  if (ce._isShadowedParameter(name)) return true;
  const current = ce.lookupDefinition(name);
  if (current === undefined) return false;
  return isShadowOf(current, library, { calculus: options?.calculus });
}

/**
 * True when an operand `name(…)` that is not canonical yet (MathJSON, or a
 * raw boxed expression) is not a call of the library operator `name`, so a
 * rule that folds or splices a call of the library operator by its name must
 * read it as a leaf. This is {@link shadowsLibraryName}, and also true while
 * `ce._libraryCall()` boxes a call of the same name (`ce._qualifiedHead`):
 * that call is made only where a binding of the program shadows `name`, and
 * the raw operands of the call are written in that scope. In
 * `std::multiply(Multiply(2, 3), 4)` with a user function `Multiply`, the
 * inner call is a call of the user function, and is not spliced into the
 * product.
 */
export function shadowsLibraryNameInOperand(
  ce: Parameters<typeof shadowsLibraryName>[0],
  name: string
): boolean {
  return ce._qualifiedHead?.name === name || shadowsLibraryName(ce, name);
}

/**
 * The call `name(...ops)` of the library operator `name`, from canonical
 * operands. `ce._fn()` binds a call by its name in the current scope, so in
 * a scope where a user definition shadows `name`, the node that an
 * arithmetic function builds (the reciprocal `Divide(1, y)` of `y.inv()`)
 * would be a call of the user function. In such a scope only, the call is a
 * marked library call (`ce._libraryCall()`); elsewhere `ce._fn()` builds it.
 *
 * Inside {@link withCallsBoundByName} for `name`, `ce._fn()` builds it.
 */
export function libraryFn<T>(
  ce: Parameters<typeof shadowsLibraryName>[0] & {
    _libraryCall(
      name: string,
      ops: ReadonlyArray<NoInfer<T>>
    ): NoInfer<T> | undefined;
    _fn(name: string, ops: ReadonlyArray<NoInfer<T>>): NoInfer<T>;
  },
  name: string,
  ops: ReadonlyArray<T>
): T {
  return (
    (buildsLibraryCall(ce, name) ? ce._libraryCall(name, ops) : undefined) ??
    ce._fn(name, ops)
  );
}

/**
 * The value of `fn`, or `undefined` when `fn` built, with
 * `ce._libraryCall()` ({@link libraryFn}, {@link libraryFunction},
 * {@link libraryExpr}), a call of a standard operator that a library given to
 * the constructor replaces (`_replacedLibraryNames`).
 *
 * A definition made with `ce.declare()` is in another scope than the standard
 * one, so these functions still find the standard operator. A library given to
 * the constructor before the standard ones takes the place of the standard
 * definition in the system scope, so they can only build a call of the
 * replacement. A formula that names the standard operator (the derivative
 * `Cos(x)` of `Sin(x)`) then has another value, so no value is given.
 *
 * The count is put back at the end: the calls of an inner computation that
 * gives no value are not in the value of the outer one. For the same reason,
 * an `undefined` that a cache answers needs no count.
 */
export function withoutReplacedOperators<T>(
  ce: { _replacedNameUses: number },
  fn: () => T | undefined
): T | undefined {
  const before = ce._replacedNameUses;
  try {
    const value = fn();
    return ce._replacedNameUses === before ? value : undefined;
  } finally {
    ce._replacedNameUses = before;
  }
}

/** Record for {@link withoutReplacedOperators} that a formula uses the library
 * name `name`, when a library given to the constructor replaces it. For a use
 * that `ce._libraryCall()` does not see: a constant, or a call that is built in
 * the structural form. */
export function noteLibraryNameUse(
  ce: {
    readonly _replacedLibraryNames: ReadonlySet<string>;
    _replacedNameUses: number;
  },
  name: string
): void {
  if (ce._replacedLibraryNames.has(name)) ce._replacedNameUses += 1;
}

/** The names for which {@link withCallsBoundByName} is running. */
const namesBoundByName: string[] = [];

/**
 * Run `fn` with the calls of `name` that {@link libraryFn} and
 * {@link libraryFunction} build bound by name in the current scope, as
 * `ce._fn()` binds them. The library `canonical` handler of `name` runs
 * this way: it canonicalizes a call that the program wrote, which is bound
 * to the definition of `name` in the current scope. That definition can be
 * an extension that keeps the library handler
 * (`ce.declare(name, { evaluate }, { extend: true })`), and the canonical
 * form must stay a call of it.
 */
export function withCallsBoundByName<T>(name: string, fn: () => T): T {
  namesBoundByName.push(name);
  try {
    return fn();
  } finally {
    namesBoundByName.pop();
  }
}

/** True when {@link libraryFn} builds a marked library call of `name`. */
function buildsLibraryCall(
  ce: Parameters<typeof shadowsLibraryName>[0],
  name: string
): boolean {
  if (namesBoundByName.length > 0 && namesBoundByName.includes(name))
    return false;
  return shadowsLibraryName(ce, name);
}

/**
 * True when `node` is a call `name(…)` bound to a definition that shadows
 * the library operator `name` (the test of {@link shadowsLibraryName}, read
 * from the definition of the node): a call of a user function `Multiply`
 * that the program wrote, or of an extension that changed a handler or a
 * flag. A rule of the library operator that rebuilds such a call (the
 * distribution of a negation or of a power over the factors of a product)
 * must leave it whole, because {@link libraryFn} would rebuild it as a call
 * of the library operator. A call bound to a value definition
 * (`ce.declare('Multiply', 'function')`) is a call of a user function; a
 * node with no definition answers false.
 */
export function callsLibraryReplacement(
  node: {
    readonly operator: string;
    readonly operatorDefinition: object | undefined;
    readonly valueDefinition: unknown;
    readonly engine: Parameters<typeof shadowsLibraryName>[0];
  },
  name: string
): boolean {
  if (node.operator !== name) return false;
  const def = node.operatorDefinition;
  if (def === undefined) return node.valueDefinition !== undefined;
  // A library passed to the constructor (`libraries`) installs its
  // definition in the system scope, in place of the standard one
  // (`isLibraryOperator()`)
  if (node.engine._customLibraryOperators.has(name)) return true;
  const library = (
    node.engine._evalContextStack[0]?.lexicalScope.bindings.get(name) as
      { operator?: object } | undefined
  )?.operator;
  return library !== undefined && !keepsLibraryDefinition(def, library);
}

/**
 * The canonical call `name(...ops)` of the library operator `name`: as
 * {@link libraryFn}, but `ce.function()` builds the call outside a scope
 * that shadows `name`, so the call is in canonical form (a fold of the
 * library operator can give another expression).
 */
export function libraryFunction<T>(
  ce: Parameters<typeof shadowsLibraryName>[0] & {
    _libraryCall(
      name: string,
      ops: ReadonlyArray<NoInfer<T>>
    ): NoInfer<T> | undefined;
    function(name: string, ops: ReadonlyArray<NoInfer<T>>): NoInfer<T>;
  },
  name: string,
  ops: ReadonlyArray<T>
): T {
  return (
    (buildsLibraryCall(ce, name) ? ce._libraryCall(name, ops) : undefined) ??
    ce.function(name, ops)
  );
}

/**
 * The canonical form of `formula`, a MathJSON formula that engine code
 * wrote (a row of the derivative table of `symbolic/derivative.ts`), in
 * which each head names the library operator. `ce.expr()` binds each head by
 * its name in the current scope, so after a program defines its own `Add`,
 * the `Add` of `['Power', ['Add', 1, ['Power', '_', 2]], -1]` would call it.
 * Here each call is built with {@link libraryFunction}, from the operands
 * up. An operand that is already an expression is kept as it is: it keeps
 * the binding it has. A formula with no head that the current scope
 * shadows is boxed with `ce.expr()`, as before.
 */
export function libraryExpr<T, I>(
  ce: Parameters<typeof shadowsLibraryName>[0] & {
    _libraryCall(
      name: string,
      ops: ReadonlyArray<NoInfer<T>>
    ): NoInfer<T> | undefined;
    function(name: string, ops: ReadonlyArray<NoInfer<T>>): NoInfer<T>;
    expr(formula: I): T;
    readonly _replacedLibraryNames: ReadonlySet<string>;
    _replacedNameUses: number;
  },
  formula: I
): T {
  if (ce._replacedLibraryNames.size > 0) noteConstantUses(ce, formula);
  if (!hasShadowedHead(ce, formula)) return ce.expr(formula);
  const box = (f: I): T => {
    if (!isCallFormula(f)) return ce.expr(f);
    const [head, ...ops] = f;
    return libraryFunction<T>(
      ce,
      head,
      ops.map((op) => box(op as I))
    );
  };
  return box(formula);
}

/** Record the use of each symbol of the MathJSON `formula` that is not the head
 * of a call (`Pi`): {@link noteLibraryNameUse}. */
function noteConstantUses(
  ce: Parameters<typeof noteLibraryNameUse>[0],
  formula: unknown
): void {
  if (typeof formula === 'string') noteLibraryNameUse(ce, formula);
  else if (isCallFormula(formula))
    for (const op of formula.slice(1)) noteConstantUses(ce, op);
}

/** True when `formula` is a MathJSON call whose head is a name. */
function isCallFormula(
  formula: unknown
): formula is readonly [string, ...unknown[]] {
  return Array.isArray(formula) && typeof formula[0] === 'string';
}

/** True when a head of the MathJSON `formula` names a library operator that
 * the current scope shadows ({@link libraryFunction} builds a library call
 * of it). */
function hasShadowedHead(
  ce: Parameters<typeof shadowsLibraryName>[0],
  formula: unknown
): boolean {
  if (!isCallFormula(formula)) return false;
  if (buildsLibraryCall(ce, formula[0])) return true;
  for (let i = 1; i < formula.length; i++)
    if (hasShadowedHead(ce, formula[i])) return true;
  return false;
}

/**
 * True when `node` is a call of the library operator `name`: a library rule
 * (a canonical fold, a simplification rule, a derivative table, a compiled
 * lowering) is a fact about the library operator, and it applies to the node
 * only when this is true. `name` defaults to `node.operator`; when it is
 * given, a node with another operator answers false, so a test of
 * `node.operator === name` before the call is only a pre-filter.
 *
 * A canonical call denotes its definition (`operatorDefinition`), not its
 * name. So the node is a call of the library operator when its operator
 * definition is the operator definition of `name` in the system scope, where
 * the standard library is installed, or an extension or a copy of it that
 * keeps the library handlers (the cases where {@link isShadowOf} answers
 * false; see {@link shadowsLibraryName}). The binding of the node was
 * selected by the scope chain where the node was bound, so the answer is
 * correct for that scope, also when it is read in another scope: a call of
 * the library `Sqrt` made before a declaration of a user `Sqrt` is still a
 * library call after the declaration, and a call bound to the user `Sqrt`
 * is not a library call after the scope of the declaration is popped. The
 * scope-based {@link shadowsLibraryName} answers for the current scope, which
 * is wrong in both cases.
 *
 * The cost is one map read (the binding of `name` in the system scope, read
 * from `_evalContextStack`, not from `contextStack`, which copies the stack
 * on each read) and one comparison of objects in the usual case. A node bound
 * to a user definition also compares the handlers of the two definitions.
 *
 * The other cases:
 *
 * - a name that the system scope does not define as an operator: false;
 * - a name that a caller-supplied library (the constructor's `libraries`
 *   option) defined: false, unless `customLibrary: false`. Such a library
 *   installs into the same system scope, so the system-scope definition is
 *   the custom one, and a rule that knows the standard library operator must
 *   not apply to it. A compilation target reads the custom definition's own
 *   lowering, so it passes `customLibrary: false`, as it does for
 *   {@link shadowsLibraryName};
 * - a node bound to a value definition: false. A function made with
 *   `DefineFunction` or an Epsil `function Sqrt(x) { … }` is a variable
 *   whose value is a function literal, so a call of it is bound to a value
 *   definition and has no operator definition;
 * - a node with no definition (a non-canonical node, or a canonical node for
 *   which the lookup found no definition, such as a call of a parameter of a
 *   function literal whose body is being canonicalized): the answer of the
 *   scope-based guard, `!shadowsLibraryName(ce, name, options)`.
 *
 * A symbol node has the operator `Symbol`, so a symbol named `Sqrt` is not a
 * call of `Sqrt`.
 */
export function isLibraryOperator(
  node: {
    readonly operator: string;
    readonly operatorDefinition: object | undefined;
    readonly valueDefinition: unknown;
    readonly engine: Parameters<typeof shadowsLibraryName>[0] & {
      readonly _evalContextStack: ReadonlyArray<{
        readonly lexicalScope: {
          readonly bindings: { get(name: string): unknown };
        };
      }>;
    };
  },
  name?: string,
  options?: { customLibrary?: boolean; lowering?: boolean; calculus?: boolean }
): boolean {
  if (name === undefined) name = node.operator;
  else if (node.operator !== name) return false;
  const ce = node.engine;
  const library = ce._evalContextStack[0]?.lexicalScope.bindings.get(name) as
    { operator?: object } | undefined;
  const libraryOperator = library?.operator;
  if (libraryOperator === undefined) return false;
  if (
    options?.customLibrary !== false &&
    ce._customLibraryOperators.size > 0 &&
    ce._customLibraryOperators.has(name)
  )
    return false;
  const def = node.operatorDefinition;
  if (def !== undefined)
    return (
      keepsLibraryDefinition(def, libraryOperator) ||
      (options?.lowering === true &&
        inheritsLibraryLowering(def, libraryOperator)) ||
      (options?.calculus === true && keepsLibraryCalculus(def, libraryOperator))
    );
  if (node.valueDefinition !== undefined) return false;
  // A node with no definition while `ce._libraryCall()` boxes a call of
  // `name` is a raw operand of that call, written in the scope that shadows
  // `name` (`shadowsLibraryNameInOperand()`).
  if (ce._qualifiedHead?.name === name) return false;
  return !shadowsLibraryName(ce, name, options);
}

/**
 * True when `node.operator` is a name that the system scope defines as an
 * operator, and `node` is not a call of that library operator
 * ({@link isLibraryOperator}): the node is bound to a user definition of the
 * name, to a parameter or a local of that name, or the name is one that a
 * caller-supplied library defined (unless `customLibrary: false`).
 *
 * This is the test on a node that {@link shadowsLibraryName} makes on a
 * name: code that selects a call by its name, such as a table of
 * derivatives, asks it, and treats the call as a call of a user function
 * when it is true. A call of a name that the library does not define gives
 * false, as it does for {@link shadowsLibraryName}, so such a call is not
 * classified here. `!isLibraryOperator(node)` is true for it.
 */
export function shadowsLibraryOperator(
  node: Parameters<typeof isLibraryOperator>[0],
  options?: { customLibrary?: boolean; calculus?: boolean }
): boolean {
  const library = node.engine._evalContextStack[0]?.lexicalScope.bindings.get(
    node.operator
  ) as { operator?: object } | undefined;
  if (library?.operator === undefined) return false;
  return !isLibraryOperator(node, node.operator, options);
}

/**
 * True when the call `node` has the name of a library operator, and is bound
 * to a definition that a program made: the constructor of a type of the
 * program (`type Square = tuple<side: real>`, `_mintedTypeConstructor`), a
 * function made from a function literal (an Epsil `function Sqrt(x) { … }`,
 * `ce.assign('Sqrt', ce.parse('x \\mapsto x+1'))`, `_isLambda`), a function
 * of several clauses (`_isMultiClause`), or a function value (a parameter
 * of a function literal, which has no operator definition). The text and
 * LaTeX serializers write such a call as a call of its name (`Square(2)`),
 * not with the notation of the library operator (`2^2`), which shows
 * another operator.
 *
 * An operator definition that the host declares with handlers for a library
 * name (`ce.declare('Sqrt', { … })`, a copy of the library definition with
 * other handlers) gives false: the host replaces the operator and keeps its
 * notation. A caller-supplied library (the constructor's `libraries` option)
 * gives false too. A node with no definition gives false.
 */
export function callsProgramDefinitionOfLibraryName(
  node: Parameters<typeof isLibraryOperator>[0]
): boolean {
  if (!shadowsLibraryOperator(node, { customLibrary: false })) return false;
  const def = node.operatorDefinition as
    | {
        _mintedTypeConstructor?: unknown;
        _isLambda?: boolean;
        _isMultiClause?: boolean;
      }
    | undefined;
  if (def === undefined) return node.valueDefinition !== undefined;
  return (
    def._mintedTypeConstructor !== undefined ||
    def._isLambda === true ||
    def._isMultiClause === true
  );
}

/**
 * True when the symbol `sym` has the name of a library operator and is bound
 * to a definition that a program made, as for
 * {@link callsProgramDefinitionOfLibraryName}: a parameter `Sin` of a
 * function literal, or the name of a function made from a function literal.
 * The serializers write such a symbol as its name, as they write a call of
 * it, not with the notation of the library operator (`sin`, `\sin`): in
 * `(Sin) ↦ Sin(x)`, the parameter and the head of the call are spelled the
 * same way.
 */
export function namesProgramDefinitionOfLibraryName(sym: {
  readonly symbol: string;
  readonly operatorDefinition: object | undefined;
  readonly valueDefinition: unknown;
  readonly engine: Parameters<typeof isLibraryOperator>[0]['engine'];
}): boolean {
  return callsProgramDefinitionOfLibraryName({
    operator: sym.symbol,
    operatorDefinition: sym.operatorDefinition,
    valueDefinition: sym.valueDefinition,
    engine: sym.engine,
  });
}

/**
 * True when a library rule that builds its result BY NAME in the current
 * scope must not apply to the call `node`. Such a rule (an antiderivative, a
 * derivative table, a piecewise or a discrete integration rule) applies only
 * when both of these are true:
 *
 * - the call is bound to the library operator: a call bound to a user
 *   definition of a library name has another meaning
 *   ({@link shadowsLibraryOperator});
 * - a call head of that name built in the current scope is bound to the
 *   library definition. Otherwise the result that the rule builds is bound
 *   to the user definition. For example, with a user `Sin := t ↦ t + 100`
 *   declared in the current scope, the library rule for `∫ Sin(x)² dx`,
 *   where `Sin` is a call of the library operator boxed before the
 *   declaration, gives `x/2 − Sin(2x)/4`, and that `Sin` is the user
 *   function, so the result is false.
 *
 * The second test reads the scopes as the binding of a call head reads them:
 * `isApplicable` is that rule (`isApplicableDef()`, `function-utils.ts`,
 * which this leaf module cannot import), so a binding that cannot be applied
 * is skipped. A user value `Gamma := 1.4` does not block the rule for
 * `Gamma(x)`: a call `Gamma(…)` built in that scope still calls the library
 * operator. A parameter of a function body being canonicalized is a shadow
 * too (`_isShadowedParameter`), as for {@link shadowsLibraryName}. The scopes
 * are read from `_evalContextStack`, with one map read for each scope
 * ({@link hidesLibraryBindingInContext}), not from `contextStack`, which
 * copies the stack on each read: the test runs for each node of a
 * derivative or an integrand.
 *
 * The second test applies only to a name that the system scope defines as
 * an operator. A call of a name that the library does not define gives
 * false, as it does for {@link shadowsLibraryOperator}.
 */
export function libraryRuleBlocked(
  node: Parameters<typeof isLibraryOperator>[0],
  isApplicable: (def: never) => boolean,
  options?: { customLibrary?: boolean; calculus?: boolean }
): boolean {
  if (shadowsLibraryOperator(node, options)) return true;
  const ce = node.engine;
  const library = ce._evalContextStack[0]?.lexicalScope.bindings.get(
    node.operator
  ) as { operator?: object } | undefined;
  if (library?.operator === undefined) return false;
  return libraryNameHiddenInContext(
    ce,
    node.operator,
    library.operator,
    isApplicable,
    options?.calculus
  );
}

/**
 * True when a call of the name `name`, built in the current scope, would
 * not read `library`, the definition of the operator `name` in the system
 * scope: the name is a parameter of a function body being canonicalized
 * (`_isShadowedParameter`), or a scope of the current chain binds it
 * ({@link hidesLibraryBindingInContext}). This is the test of
 * {@link libraryRuleBlocked} by name, for code that holds a name and not a
 * call.
 */
export function libraryNameHiddenInContext(
  ce: Parameters<typeof isLibraryOperator>[0]['engine'],
  name: string,
  library: object,
  isApplicable: (def: never) => boolean,
  calculus?: boolean
): boolean {
  if (ce._isShadowedParameter(name)) return true;
  return hidesLibraryBindingInContext(
    ce as unknown as Parameters<typeof hidesLibraryBindingInContext>[0],
    name,
    library,
    isApplicable,
    calculus
  );
}

/**
 * True when the call nodes `a` and `b` are calls of the same operator: they
 * have the same operator name, and the same definition. Two calls named
 * `Sqrt`, one bound to the library operator and one bound to a user function
 * `Sqrt`, are calls of two operators. A copy or an extension of a definition
 * is another definition here: this compares the bindings of the two nodes,
 * not what they compute (for that, use {@link isLibraryOperator}).
 *
 * The definition of a call is its operator definition, or its value
 * definition when the head is bound to a variable: a function made with
 * `DefineFunction` or an Epsil `function` is a variable whose value is a
 * function literal, so its calls have no operator definition.
 *
 * When one of the nodes has no definition (a non-canonical node, or a node
 * for which the lookup found no definition), only the names are compared.
 * Such a node has no binding to compare, and a non-canonical node is read by
 * its name in the scope where it will be canonicalized, so the name is the
 * only identity it has.
 */
export function sameOperator(
  a: {
    readonly operator: string;
    readonly operatorDefinition: object | undefined;
    readonly valueDefinition: object | undefined;
  },
  b: {
    readonly operator: string;
    readonly operatorDefinition: object | undefined;
    readonly valueDefinition: object | undefined;
  }
): boolean {
  if (a.operator !== b.operator) return false;
  const defA = a.operatorDefinition ?? a.valueDefinition;
  const defB = b.operatorDefinition ?? b.valueDefinition;
  if (defA === undefined || defB === undefined) return true;
  return defA === defB;
}

/**
 * True when a node bound to the definition `def` of the name `name` must be
 * serialized with the `Module` qualifier: `["Module", name]` for a symbol,
 * `["Apply", ["Module", name], …operands]` for a call. `def` is the binding
 * of the node as a scope holds it (`{ value }` or `{ operator }`), or one
 * of its two parts (`baseDefinition`).
 *
 * This is the case when `def` is the definition of `name` in the system
 * scope (the standard library and the libraries of the constructor's
 * `libraries` option), and the name reads another definition where the
 * MathJSON is boxed again, and that definition is a shadow of the library
 * one (`isShadowOf()`: an extension or a copy that keeps the library
 * handlers is not). In a block where `Pi` is declared and assigned `3`, a
 * result built with the library `Pi` written as `"Pi"` would give `3` when
 * it is boxed again. Elsewhere, this is false and the bare name is written.
 *
 * Where the MathJSON is boxed again, the name is read first in the local
 * scopes of the scoped nodes (a `Function` literal, a `Block`) that enclose
 * the node in the serialized expression, innermost first, each one for its
 * own bindings only (`inSerializationScope()`): a serializer does not make
 * them current, and a parameter `Pi` binds the name in the body. Then it is
 * read in the scopes of the current scope chain, from the current scope to
 * the system scope: a function literal made at the top level and serialized
 * in a scope that declares `Pi` is boxed again in that scope.
 *
 * For a call node, pass `isApplicable`, the rule of the lookup that binds a
 * bare head (`isApplicableDef()`, `function-utils.ts`): a binding that cannot
 * be applied (a variable `N` declared `integer`) is skipped, so `["N", x]`
 * still calls the library operator there, and no qualifier is needed.
 *
 * The test is made for each node that the serializers write, and most of
 * these nodes are bound to the library, so the cheap parts come first. A
 * node with no definition, or with a definition that is not the one of the
 * system scope (one map read), answers false. Then each scope is read with
 * one map read, and the first binding of `name` found (that can be applied,
 * for a call) gives the answer. The scopes of the chain are read from
 * `_evalContextStack`, not from `contextStack`, which copies the stack on
 * each read.
 */
export function hidesLibraryBinding(
  ce: {
    readonly _evalContextStack: ReadonlyArray<{
      readonly lexicalScope: ScopeLike;
    }>;
  },
  name: string,
  def: unknown,
  isApplicable?: (def: never) => boolean
): boolean {
  return hides(ce, name, def, isApplicable, serializationFrame);
}

/**
 * True when a node bound to the definition `def` of the name `name`, the
 * definition of the system scope, would be bound to another definition if
 * it were boxed by name in the current scope chain. This is
 * {@link hidesLibraryBinding} without the scopes of the serialized nodes:
 * it is the test for a rebuild of the node by name in the current scope
 * (`BoxedFunction._withLibraryBinding()`).
 */
export function hidesLibraryBindingInContext(
  ce: {
    readonly _evalContextStack: ReadonlyArray<{
      readonly lexicalScope: ScopeLike;
    }>;
  },
  name: string,
  def: unknown,
  isApplicable?: (def: never) => boolean,
  calculus?: boolean
): boolean {
  // While `withLibraryBindings()` runs, a rebuild of the node by name reads
  // the library definition.
  if (lookupOverride === undefined)
    return hides(ce, name, def, isApplicable, undefined, calculus);
  const stack = ce._evalContextStack;
  const library = stack[0]?.lexicalScope.bindings.get(name) as
    { operator?: unknown } | undefined;
  if (
    library?.operator === def &&
    libraryLookupOverride(name, stack[stack.length - 1].lexicalScope) ===
      library
  )
    return false;
  return hides(ce, name, def, isApplicable, undefined, calculus);
}

/**
 * The identity `id` of the file module that a node named `name` belongs to,
 * and the name of the node in that module, when the node must be written
 * `["Module", name, id]`; otherwise `undefined`, and the bare name is
 * written. The name in the module differs from `name` for a definition that
 * an importer binds under another name (`import offset as c`): the node is
 * then always qualified, with the name of the module.
 *
 * The node belongs to a module when the module scope binds `def`, its
 * definition, or, for a free name (`def` undefined), when `homeScope` is
 * the module scope (`moduleOfName()`, `module-registry.ts`). The bare name
 * is enough when it reads the same binding where the MathJSON is boxed
 * again: the name is read in the scopes of the serialized nodes, then in
 * the current scope chain, as {@link hidesLibraryBinding} reads it, and the
 * first scope that binds the name (that can be applied, for a call, with
 * `isApplicable`) or that is the module scope gives the answer. A binding
 * that holds `def` (an import view) reads the same definition, and the bare
 * name is written. Another binding of the name found before the module
 * scope is another definition, and a chain
 * that does not reach the module scope makes the bare name a free name of
 * another scope: in both cases the qualified form is written.
 */
export function moduleQualifier(
  ce: {
    readonly _evalContextStack: ReadonlyArray<{
      readonly lexicalScope: ScopeLike;
    }>;
  },
  name: string,
  def: unknown,
  homeScope: object | undefined,
  isApplicable?: (def: never) => boolean
): { id: string; name: string } | undefined {
  const module = moduleOfName(name, def, homeScope);
  if (module === undefined) return undefined;
  const qualified = { id: module.id, name: module.name };
  if (module.name !== name) return qualified;
  // A binding found before the module scope is another binding, unless it
  // holds `def` itself: an import view binds the definition of the module.
  const same = (found: unknown): boolean => {
    if (def === undefined || def === null || found === null) return false;
    if (found === def) return true;
    const { value, operator } = found as {
      value?: unknown;
      operator?: unknown;
    };
    return value === def || operator === def;
  };
  const reads = (found: unknown): boolean =>
    found !== undefined && (!isApplicable || isApplicable(found as never));
  for (let f = serializationFrame; f !== undefined; f = f.parent) {
    if (f.scope === module.scope) return undefined;
    const found = f.scope.bindings.get(name);
    if (reads(found)) return same(found) ? undefined : qualified;
  }
  const stack = ce._evalContextStack;
  for (
    let scope: ScopeLike | null = stack[stack.length - 1]?.lexicalScope ?? null;
    scope;
    scope = scope.parent
  ) {
    if (scope === module.scope) return undefined;
    const found = scope.bindings.get(name);
    if (reads(found)) return same(found) ? undefined : qualified;
  }
  return qualified;
}

function hides(
  ce: {
    readonly _evalContextStack: ReadonlyArray<{
      readonly lexicalScope: ScopeLike;
    }>;
  },
  name: string,
  def: unknown,
  isApplicable: ((def: never) => boolean) | undefined,
  frame: SerializationFrame | undefined,
  calculus?: boolean
): boolean {
  if (def === undefined || def === null) return false;
  const stack = ce._evalContextStack;
  const system = stack[0]?.lexicalScope;
  const library = system?.bindings.get(name) as
    { value?: unknown; operator?: unknown } | undefined;
  if (library === undefined) return false;
  if (library !== def && library.value !== def && library.operator !== def)
    return false;
  for (let f = frame; f !== undefined; f = f.parent) {
    const found = f.scope.bindings.get(name);
    if (found !== undefined && (!isApplicable || isApplicable(found as never)))
      return isShadowOf(found, library, { calculus });
  }
  for (
    let scope: ScopeLike | null = stack[stack.length - 1].lexicalScope;
    scope && scope !== system;
    scope = scope.parent
  ) {
    const found = scope.bindings.get(name);
    if (found !== undefined && (!isApplicable || isApplicable(found as never)))
      return isShadowOf(found, library, { calculus });
  }
  return false;
}

/**
 * The local scopes of the scoped nodes whose operands are being serialized,
 * as a linked list from the innermost one (`inSerializationScope()`). A
 * frame is made once for each pair of a parent frame and a scope, and kept
 * while its scope lives, so the same nesting gives the same frame object,
 * which a cache of serialized nodes can use as a key
 * (`currentSerializationFrame()`).
 */
type SerializationFrame = {
  readonly scope: ScopeLike;
  readonly parent: SerializationFrame | undefined;
  readonly children: WeakMap<ScopeLike, SerializationFrame>;
};

/** The frames whose parent is no frame (the outermost scoped nodes). */
const OUTERMOST_FRAMES = new WeakMap<ScopeLike, SerializationFrame>();

/** The innermost frame, or `undefined` outside a scoped node. */
let serializationFrame: SerializationFrame | undefined;

/**
 * The current frame of the scopes of the serialized nodes, or `undefined`
 * outside a scoped node: the same object for the same nesting of scopes. A
 * cache of the serialized form of a node keys on it, because the qualifier
 * of a node depends on these scopes (`boxedInCurrentScope()`).
 */
export function currentSerializationFrame(): object | undefined {
  return serializationFrame;
}

/**
 * Run `serialize`, which serializes the operands of a scoped node (a
 * `Function` literal, a `Block`), with `scope`, the local scope of the node,
 * as the innermost scope where {@link hidesLibraryBinding} reads a name. A
 * serializer does not push the scope of a node that it writes, so without
 * this a local of the node (a parameter `Pi`) would not hide the library
 * definition, and a library `Pi` in the body would be written as the bare
 * name, which reads the parameter when the MathJSON is boxed again. With
 * `scope` undefined (a node with no local scope), `serialize` runs with the
 * scopes unchanged.
 */
export function inSerializationScope<T>(
  scope: ScopeLike | undefined,
  serialize: () => T
): T {
  if (scope === undefined) return serialize();
  const saved = serializationFrame;
  const siblings = saved?.children ?? OUTERMOST_FRAMES;
  let frame = siblings.get(scope);
  if (frame === undefined) {
    frame = { scope, parent: saved, children: new WeakMap() };
    siblings.set(scope, frame);
  }
  serializationFrame = frame;
  try {
    return serialize();
  } finally {
    serializationFrame = saved;
  }
}

/**
 * The MathJSON `json` of an exact number (`["Divide", ["Sqrt", 2], 2]` for
 * `√2/2`, from `NumericValue.toJSON()` or the serializer), with each call
 * whose head names a library operator that the scope hides
 * ({@link hidesLibraryBinding}, with the library definition of the head)
 * passed to `qualify`, which writes it as a call of the qualified name
 * (`["Apply", ["Module", "Divide"], …]`). The heads of such a MathJSON are
 * the library operators that the number stands for: written by name in a
 * scope where the user defines `Divide`, the MathJSON boxed again would call
 * the user function. Both the array form and the `{ fn: … }` form are read.
 * `json` itself is returned when no head is hidden.
 */
export function qualifyHiddenHeads(
  ce: Parameters<typeof hidesLibraryBinding>[0],
  json: unknown,
  isApplicable: (def: never) => boolean,
  qualify: (name: string, json: unknown) => unknown
): unknown {
  if (Array.isArray(json)) {
    const head: unknown = json[0];
    if (typeof head !== 'string') return json;
    let ops: unknown[] | undefined;
    for (let i = 1; i < json.length; i++) {
      const op = qualifyHiddenHeads(ce, json[i], isApplicable, qualify);
      if (op !== json[i]) (ops ??= json.slice(1))[i - 1] = op;
    }
    const call = ops === undefined ? json : [head, ...ops];
    const library = ce._evalContextStack[0]?.lexicalScope.bindings.get(head);
    return library !== undefined &&
      hidesLibraryBinding(ce, head, library, isApplicable)
      ? qualify(head, call)
      : call;
  }
  if (typeof json === 'object' && json !== null && 'fn' in json) {
    const fn = (json as { fn: unknown }).fn;
    const result = qualifyHiddenHeads(ce, fn, isApplicable, qualify);
    return result === fn ? json : { ...json, fn: result };
  }
  return json;
}

/**
 * The local scope of the scoped node (a `Function` literal, a `Block`) whose
 * structural form is the key. A structural form has no local scope of its
 * own, and the serializers write the structural form of a node, so the
 * reading scope of its operands (`inSerializationScope()`) is read here.
 */
const STRUCTURAL_SCOPES = new WeakMap<object, ScopeLike>();

/** Record that `structural` is the structural form of a node whose local
 * scope is `scope`. */
export function noteStructuralScope(
  structural: object,
  scope: ScopeLike
): void {
  STRUCTURAL_SCOPES.set(structural, scope);
}

/** The local scope of the node whose structural form is `structural`, if
 * {@link noteStructuralScope} recorded one. */
export function structuralScope(structural: object): ScopeLike | undefined {
  return STRUCTURAL_SCOPES.get(structural);
}

/**
 * The symbol nodes that the canonical form of `["Module", name]` made in a
 * scope where a local definition shadows `name`. Each one is bound to the
 * library definition of its name on purpose, as is `ce.E`, the base of the
 * canonical form of `Exp`. A repair that points the occurrences of a name at a
 * local binding (`rebindToBindings()`, `binders.ts`) leaves it alone.
 */
const QUALIFIED_NAMES = new WeakSet<object>();

/** Mark `symbol` as a qualified name: see {@link isQualifiedName}. */
export function markQualifiedName(symbol: object): void {
  QUALIFIED_NAMES.add(symbol);
}

/**
 * True when `symbol` is the canonical form of a `["Module", name]` made in a
 * scope where a local definition shadows the name (`markQualifiedName()`), or
 * is `ce.E`. Code that finds a variable by its name must not read such a symbol
 * as the variable.
 */
export function isQualifiedName(symbol: object): boolean {
  return QUALIFIED_NAMES.has(symbol);
}

/**
 * The calls that `ce._libraryCall()` made (the canonical form of a qualified
 * call `std::floor(x)`), bound to the library definition of their name, and
 * the structural forms of these calls. The canonical form of such a node is
 * the library call again, also where a binding of the program hides the
 * library definition. The canonical form of every other call is rebuilt by
 * its name in the current scope.
 */
const LIBRARY_CALLS = new WeakSet<object>();

/** Mark `call` as a library call: see {@link isLibraryCall}. */
export function markLibraryCall(call: object): void {
  LIBRARY_CALLS.add(call);
}

/**
 * True when `call` was made by `ce._libraryCall()`, or is the structural
 * form of such a call (`markLibraryCall()`).
 */
export function isLibraryCall(call: object): boolean {
  return LIBRARY_CALLS.has(call);
}

/**
 * True when a call of `name` bound to `def` in the scope chain that starts
 * at `scope` is bound to the library definition of `name` (the definition
 * of the system scope) where a binding of the program hides it: a scope of
 * the chain binds `name` to another definition that can be applied
 * (`isApplicable`) and that is not an extension or a copy of the library
 * definition (`isShadowOf()`). A scope that holds the library definition
 * itself is skipped: it is a scope that `withBorrowedBinding()` pushed for a
 * rebuild that keeps the library binding of a call. `BoxedFunction._bind()`
 * marks such a call (`markLibraryCall()`), so a rebuild of a qualified call
 * by `subs()` or `evaluate()` in the scope that hides the name is a library
 * call too.
 */
export function boundToHiddenLibrary(
  ce: {
    readonly _evalContextStack: ReadonlyArray<{
      readonly lexicalScope: ScopeLike;
    }>;
  },
  name: string,
  def: unknown,
  scope: ScopeLike,
  isApplicable: (def: never) => boolean
): boolean {
  const system = ce._evalContextStack[0]?.lexicalScope;
  if (def === undefined || system?.bindings.get(name) !== def) return false;
  for (let s: ScopeLike | null = scope; s && s !== system; s = s.parent) {
    const found = s.bindings.get(name);
    if (found === undefined || found === def || !isApplicable(found as never))
      continue;
    return isShadowOf(found, def);
  }
  return false;
}

/** The parts of a lexical scope that {@link hidesLibraryBinding} reads. */
type ScopeLike = {
  readonly parent: ScopeLike | null;
  readonly bindings: {
    get(name: string): unknown;
    has(name: string): boolean;
  };
};

/**
 * True when the definition `current` of a name is not the library
 * definition `library` of the same name, and is not an extension or a copy
 * of it that keeps the library handlers (see {@link shadowsLibraryName}).
 */
export function isShadowOf(
  current: unknown,
  library: unknown,
  options?: { calculus?: boolean }
): boolean {
  if (current === library) return false;
  const operator = (current as { operator?: object }).operator;
  const libraryOperator = (library as { operator?: object }).operator;
  if (operator === undefined || libraryOperator === undefined) return true;
  return !(
    keepsLibraryDefinition(operator, libraryOperator) ||
    (options?.calculus === true &&
      keepsLibraryCalculus(operator, libraryOperator))
  );
}

/**
 * True when the operator definition `operator` is the library operator
 * definition `libraryOperator`, or an extension of it
 * (`markLibraryExtension()`) that keeps the library flags, or a copy of it
 * that keeps the library handlers and flags (`keepsLibraryOperator()`).
 */
function keepsLibraryDefinition(
  operator: object,
  libraryOperator: object
): boolean {
  if (operator === libraryOperator) return true;
  if (LIBRARY_EXTENSIONS.get(operator) === libraryOperator)
    return keepsLibraryFlags(operator, libraryOperator);
  return keepsLibraryOperator(operator, libraryOperator);
}

/**
 * The standard-library names that a binding of `scope` shadows: a
 * function parameter or a local of a block named `Sin`, `Ln`, …
 *
 * {@link shadowedLibraryNames} cannot find these names: the scope of a
 * function body or of a block is not in the current scope chain while the
 * expression is simplified, only while it is evaluated. So the caller reads
 * the local scope of each scoped expression that it enters.
 */
export function libraryNamesShadowedIn(
  ce: {
    readonly contextStack: ReadonlyArray<{
      readonly lexicalScope: {
        readonly bindings: { get(name: string): unknown };
      };
    }>;
  },
  scope: { readonly bindings: { entries(): Iterable<[string, unknown]> } }
): string[] {
  const system = ce.contextStack[0]?.lexicalScope;
  if (system === undefined) return [];
  const result: string[] = [];
  for (const [name, def] of scope.bindings.entries()) {
    const library = system.bindings.get(name);
    if (library !== undefined && isShadowOf(def, library)) result.push(name);
  }
  return result;
}

/**
 * True when the symbol `sym` has a library name but does not denote the
 * library value: a user declaration gave the name another value
 * (`ce.declare('Pi', { value: 3 })`, `let Pi = 3`).
 *
 * Code that recognizes a constant by its name (`π` in `sin(π) = 0`, the
 * angle of `e^{iπ}`) must ask this first. A bound symbol is compared by its
 * definition: it denotes the library value only when it is bound to the
 * definition in the system scope, where the standard library is installed.
 * A symbol that is not bound (a structural expression) is compared by the
 * definition that its name resolves to in the current scope
 * (`shadowsLibraryName()`).
 */
export function isShadowedSymbol(sym: {
  readonly symbol: string;
  readonly valueDefinition: unknown;
  readonly engine: Parameters<typeof shadowsLibraryName>[0];
}): boolean {
  const library = sym.engine._evalContextStack[0]?.lexicalScope.bindings.get(
    sym.symbol
  );
  if (library === undefined) return false;
  const def = sym.valueDefinition;
  if (def !== undefined) return (library as { value?: unknown }).value !== def;
  return shadowsLibraryName(sym.engine, sym.symbol);
}

/**
 * True when `x` is a symbol that denotes the library constant `name`
 * (`ImaginaryUnit`, `NaN`), and not a parameter or a user variable of that
 * name (`isShadowedSymbol()`). An expression that is not a symbol, or
 * `undefined`, gives false. In an engine whose libraries do not define `name` (`libraries:
 * ['core']`), the name is the constant unless it has a definition, which is
 * then one of the user.
 */
export function isLibraryConstant(
  x:
    | {
        readonly symbol?: string;
        readonly valueDefinition: unknown;
        readonly engine: Parameters<typeof shadowsLibraryName>[0];
      }
    | undefined,
  name: string
): boolean {
  if (x?.symbol !== name) return false;
  const { engine, valueDefinition } = x;
  if (!engine._evalContextStack[0]?.lexicalScope.bindings.get(name))
    return valueDefinition === undefined;
  return !isShadowedSymbol({ symbol: name, valueDefinition, engine });
}

/** True when `x` is the library value `Nothing`, not a user variable of that
 *  name. */
export function isLibraryNothing(
  x: NonNullable<Parameters<typeof isLibraryConstant>[0]>
): boolean {
  return isLibraryConstant(x, 'Nothing');
}

/**
 * The standard-library names that a user binding shadows
 * (`shadowsLibraryName()`) in the current scope chain, and the names that a
 * caller-supplied library replaced. The set is empty in the usual case,
 * where the user defines no function with a library name.
 *
 * The search reads only the bindings of the scopes between the current
 * scope and the system scope. In a scope that can hold many names
 * (`ScopeBindings`), it reads only the names that the system scope binds
 * too, so the cost does not depend on the number of user names. In another
 * scope (the locals of a block, the frame of a call), it reads each name. A
 * function parameter is not included: it is declared in the scope of its
 * function body, which is not in the current scope chain.
 */
export function shadowedLibraryNames(ce: {
  lookupDefinition(name: string): unknown;
  readonly context: {
    readonly lexicalScope: {
      readonly parent: unknown;
      readonly bindings: { keys(): Iterable<string> };
    };
  };
  readonly _evalContextStack: ReadonlyArray<{
    readonly lexicalScope: {
      readonly bindings: { get(name: string): unknown };
    };
  }>;
  readonly _customLibraryOperators: ReadonlySet<string>;
  _isShadowedParameter(name: string): boolean;
}): ReadonlySet<string> {
  const system = ce._evalContextStack[0]?.lexicalScope;
  if (system === undefined) return new Set();
  const result = new Set(ce._customLibraryOperators);
  type ScopeLike = typeof ce.context.lexicalScope;
  let scope = ce.context.lexicalScope as ScopeLike | null;
  while (scope && scope !== (system as unknown)) {
    const bindings = scope.bindings;
    const names =
      bindings instanceof ScopeBindings &&
      system.bindings instanceof ScopeBindings
        ? bindings.namesAlsoIn(system.bindings)
        : bindings.keys();
    for (const name of names)
      if (!result.has(name) && shadowsLibraryName(ce, name)) result.add(name);
    scope = scope.parent as ScopeLike | null;
  }
  return result;
}

/**
 * Run `fn`, the symbolic code of a library operator (a derivative, an
 * integral, a limit, a series), with each operator name that a user binding
 * shadows in the current scope (`shadowedLibraryNames()`) bound again to
 * its library definition. A constant that the program defines again (`Pi`,
 * `EulerGamma`) is not bound again: a rule whose result holds such a
 * constant declines there (`∫₀¹ Fract(1/x) dx` stays unevaluated after
 * `EulerGamma` is declared with another value).
 * This code builds its intermediate and final expressions by name
 * (`ce._fn('Add', …)`, `ce.expr(['Divide', …])`), and each such name means
 * the library operator. Without this, after a program defines its own
 * `Add`, `∫ sin(x)² dx` of an integral made before is
 * `x/2 − sin(2·Add(x, 0))/4`, where `Add(x, 0)` calls the user function.
 *
 * While `fn` runs, the lookup of a definition (`lookup()` and
 * `lookupApplicable()` in `function-utils.ts`, and so
 * `shadowsLibraryName()`) gives the library definition of these names, in
 * every scope of the engine ({@link libraryLookupOverride}). The other
 * names resolve as before. No scope or evaluation context is pushed: the
 * values of a call frame are keyed by the lexical scope of the top
 * context, so a pushed context would hide the arguments of the function
 * that holds the call. A name that `operands` use with another binding (a
 * call of the user `Add` that the program wrote after the definition, a
 * symbol of that name), also in the body of a user function that they call
 * ({@link dropRebindingNames}), is left out, because the code also rebuilds
 * the calls of its operands and expands those bodies by name
 * (`ce._fn(expr.operator, ops)`), and such a call must stay a call of the
 * user function. No name is bound again when the operands reach a call of an
 * operator that the program defines with an `evaluate` handler. A name that
 * a caller-supplied library defines (`_customLibraryOperators`) is left out
 * too: its library definition is the custom one. With no shadowed name, the
 * usual case, `fn` runs as it is, with no walk of the operands.
 *
 * A call made while another call installed an override for the same engine
 * starts from the names of that override, and its own override, with the
 * names that its operands use with another binding removed, replaces that
 * override while it runs.
 */
export function withLibraryBindings<T>(
  ce: Parameters<typeof shadowedLibraryNames>[0] &
    Parameters<typeof isLibraryOperator>[0]['engine'],
  operands: ReadonlyArray<object>,
  fn: () => T
): T {
  const system = ce._evalContextStack[0]?.lexicalScope;
  if (system === undefined) return fn();
  // Inside a call that installed an override for this engine (a `D` in an
  // integrand, the evaluation of a renamed calculus call), the names of that
  // override are not shadowed any more: start from them, so that a name
  // that these operands use with the user's binding is removed. A name that
  // a scope pushed since then shadows, and that the outer call did not
  // consider, is added.
  let outer: LookupOverride | undefined = lookupOverride;
  while (outer !== undefined && outer.system !== system) outer = outer.parent;
  const bindings = new Map<string, unknown>(outer?.bindings);
  const considered = new Set<string>(outer?.considered);
  let changed = false;
  for (const name of shadowedLibraryNames(ce)) {
    if (considered.has(name)) continue;
    considered.add(name);
    if (ce._customLibraryOperators.has(name)) continue;
    const library = system.bindings.get(name) as
      { operator?: object } | undefined;
    if (library?.operator === undefined) continue;
    bindings.set(name, library);
    changed = true;
  }
  if (bindings.size === 0) return fn();
  const visited = new Set<unknown>();
  const before = bindings.size;
  for (const operand of operands)
    if (!dropRebindingNames(operand, bindings, visited)) bindings.clear();
  if (bindings.size !== before) changed = true;
  if (!changed || (outer === undefined && bindings.size === 0)) return fn();
  const saved = lookupOverride;
  lookupOverride = { system, bindings, considered, parent: saved };
  try {
    return fn();
  } finally {
    lookupOverride = saved;
  }
}

/** The library bindings that {@link withLibraryBindings} installs, for the
 * engine whose system scope is `system`, and the overrides installed
 * before it. The innermost override of an engine is the only one that
 * answers for that engine. */
type LookupOverride = {
  readonly system: object;
  readonly bindings: ReadonlyMap<string, unknown>;
  /** The shadowed names that the override was computed from, bound again
   * or not */
  readonly considered: ReadonlySet<string>;
  readonly parent: LookupOverride | undefined;
};

let lookupOverride: LookupOverride | undefined;

/**
 * The library definition that a lookup of `name` from `scope` gives while
 * {@link withLibraryBindings} runs, or `undefined` when the lookup reads the
 * scope chain as usual: no override is installed, the innermost override
 * of the engine of `scope` (the one whose system scope is the root of
 * `scope`) does not hold `name`, or no override is for that engine. The
 * root is read only when an override holds `name`.
 */
export function libraryLookupOverride<D>(
  name: string,
  scope: { readonly parent: unknown }
): D | undefined {
  let o = lookupOverride;
  if (o === undefined) return undefined;
  let held = false;
  for (let p: LookupOverride | undefined = o; p !== undefined; p = p.parent)
    if (p.bindings.has(name)) {
      held = true;
      break;
    }
  if (!held) return undefined;
  let root = scope as { readonly parent: unknown };
  while (root.parent) root = root.parent as { readonly parent: unknown };
  for (; o !== undefined; o = o.parent)
    if (o.system === root) return o.bindings.get(name) as D | undefined;
  return undefined;
}

/**
 * Remove from `bindings` (a map from a library name to its library
 * definition) each name that `node`, or a node that it reaches, uses with
 * another binding: a call that is not a call of the library operator
 * (`isLibraryOperator()`), or a symbol that is not bound to the library
 * definition of its name ({@link withLibraryBindings}). The nodes that
 * `node` reaches are its operands, the value of each symbol and call head
 * that a value definition binds, and the function literal of each user
 * function that a symbol or a call head names (the body of a user function
 * `g` for a call `g(x)` or a symbol `g`, and the bodies that it calls in
 * turn): the symbolic code expands such a body and rebuilds its calls by
 * name. A value that a host value provider computes is not read.
 * `visited` holds the definitions already read.
 *
 * Return `false` when no name can be bound again: `node` reaches a call of
 * an operator that the program or a library passed to the constructor
 * defines with an `evaluate` handler that is not a function literal, or a
 * symbol whose value a host value provider that is not the library's
 * computes. Such code is not read, and it can build calls by name.
 */
function dropRebindingNames(
  node: object,
  bindings: Map<string, unknown>,
  visited: Set<unknown>
): boolean {
  if (bindings.size === 0) return true;
  type OperatorDef = {
    readonly evaluate?: unknown;
    readonly evaluateAsync?: unknown;
    readonly _isLambda?: boolean;
    readonly _lambdaLiteral?: object;
  };
  type ValueDef = {
    readonly value?: unknown;
    readonly _hasValueProvider?: boolean;
  };
  const n = node as {
    readonly symbol?: unknown;
    readonly operator?: unknown;
    readonly ops?: ReadonlyArray<object>;
    readonly operatorDefinition?: OperatorDef;
    readonly valueDefinition?: ValueDef;
    readonly engine?: Parameters<typeof isLibraryOperator>[0]['engine'];
  };
  const name =
    typeof n.symbol === 'string'
      ? n.symbol
      : typeof n.operator === 'string' && n.ops !== undefined
        ? n.operator
        : undefined;
  if (name === undefined || n.engine === undefined) return true;
  // The definitions of the node. A node with none (a symbol that names a
  // function, `Shift` in `Limit(Shift, 2)`, or a node that is not
  // canonical) is read by its name in the current scope, as the symbolic
  // code reads it.
  let def = n.operatorDefinition;
  let valueDef = n.valueDefinition;
  if (def === undefined && valueDef === undefined) {
    const found = n.engine.lookupDefinition(name) as
      { operator?: OperatorDef; value?: ValueDef } | undefined;
    def = found?.operator;
    valueDef = found?.value;
  }
  // The value of a symbol or of a call head bound to a value definition. A
  // value that a host value provider computes is not read: the read could
  // run the provider. The provider of a library constant (`Pi`) is library
  // code; any other provider is code that is not read, and it can build
  // calls by name when the calculus code reads the value, so no name is
  // bound again.
  if (valueDef !== undefined && valueDef._hasValueProvider === true) {
    const library = (
      n.engine._evalContextStack[0]?.lexicalScope.bindings.get(name) as
        { value?: unknown } | undefined
    )?.value;
    if (library !== valueDef || n.engine._customLibraryOperators.has(name))
      return false;
  } else if (valueDef !== undefined && !visited.has(valueDef)) {
    visited.add(valueDef);
    const value = valueDef.value;
    if (
      typeof value === 'object' &&
      value !== null &&
      !dropRebindingNames(value, bindings, visited)
    )
      return false;
  }
  // The node as a call of `name` bound to its definitions: a call, or a
  // symbol that names a function
  const isLibrary = isLibraryOperator({
    operator: name,
    operatorDefinition: def,
    valueDefinition: valueDef,
    engine: n.engine,
  });
  if (
    def !== undefined &&
    (def.evaluate !== undefined || def.evaluateAsync !== undefined) &&
    // A definition of a library passed to the constructor (`libraries`) is
    // not a library operator here: its handlers are the caller's code.
    !isLibrary
  ) {
    // A function that the program defined with a function literal
    // (`ce.assign('k', t ↦ sin(t)²)`): its body is read as the value of a
    // value definition is. Any other handler is code that is not read.
    if (def._isLambda !== true || typeof def._lambdaLiteral !== 'object')
      return false;
    if (!visited.has(def)) {
      visited.add(def);
      if (!dropRebindingNames(def._lambdaLiteral, bindings, visited))
        return false;
    }
  }
  if (typeof n.symbol === 'string') {
    const library = bindings.get(name) as
      { operator?: object; value?: unknown } | undefined;
    if (
      library !== undefined &&
      !(library.value !== undefined && valueDef === library.value) &&
      !(library.operator !== undefined && def === library.operator)
    )
      bindings.delete(name);
    return true;
  }
  if (bindings.has(name) && !isLibrary) bindings.delete(name);
  for (const op of n.ops ?? [])
    if (!dropRebindingNames(op, bindings, visited)) return false;
  return true;
}

/**
 * The handlers of an operator definition that the code which reads the
 * library operator by name depends on: the canonical folds, the derivative
 * rules and the compiled lowering give the library result, so they are
 * correct for a definition only when it computes what the library computes.
 */
const LIBRARY_HANDLERS = [
  'evaluate',
  'canonical',
  'compile',
  'derivative',
] as const;

/**
 * True when the operator definition `operator` holds the same `evaluate`,
 * `canonical`, `compile` and `derivative` handlers as the library operator
 * definition `libraryOperator` (the same function objects, or both absent),
 * the same `lazy` and `evaluateAsync`, and the same `_mapsEveryOperand`
 * (`keepsLibraryFlags()`). This is the case of a copy of the library
 * definition, `ce.declare('Sqrt', { ...ce.lookupDefinition('Sqrt').operator
 * })`, and of a copy that changes only other fields, such as `description`
 * (user decision 2026-10-01). Such a copy is not a shadow.
 *
 * The handlers are compared by object identity. A copy built from the
 * definitions of another engine bundle (a plugin bundle re-bundles the
 * engine code, so its library handlers are other function objects) is a
 * user definition.
 */
export function keepsLibraryOperator(
  operator: object,
  libraryOperator: object
): boolean {
  const current = operator as Record<string, unknown>;
  const library = libraryOperator as Record<string, unknown>;
  return (
    LIBRARY_HANDLERS.every((key) => current[key] === library[key]) &&
    keepsLibraryFlags(operator, libraryOperator)
  );
}

/**
 * True when `operator` has the same `lazy` flag and the same
 * `_mapsEveryOperand` as the library operator definition
 * `libraryOperator`, and the same `evaluateAsync` handler (the same
 * function object, or both absent). `lazy` decides whether the arguments
 * are evaluated before the handler sees them, `_mapsEveryOperand` whether
 * the operator is applied element by element to a collection argument (by
 * the interpreter and by the compiled code), and `evaluateAsync` computes
 * the value under `evaluateAsync()`. A definition that changes one of these
 * does not compute what the library operator computes. The two booleans
 * are compared as booleans, the values the
 * boxed definition reports (an absent flag is `false`).
 *
 * With `absentAsyncAgrees`, an `operator` with no `evaluateAsync` keeps the
 * flags too: `evaluateAsync()` then runs its `evaluate`. The callers that
 * pass it check an extension whose `evaluate` the host declared to agree
 * with the library (`compile: 'inherit'`, `calculus: 'inherit'`), and an
 * extension that replaces `evaluate` drops the old `evaluateAsync`.
 */
export function keepsLibraryFlags(
  operator: object,
  libraryOperator: object,
  options?: { absentAsyncAgrees?: boolean }
): boolean {
  const current = operator as Record<string, unknown>;
  const library = libraryOperator as Record<string, unknown>;
  return (
    !!current.lazy === !!library.lazy &&
    !!current._mapsEveryOperand === !!library._mapsEveryOperand &&
    (current.evaluateAsync === library.evaluateAsync ||
      (options?.absentAsyncAgrees === true &&
        current.evaluateAsync === undefined))
  );
}

/**
 * The operator definitions made by `ce.declare(name, patch, { extend: true })`
 * with `calculus: 'inherit'`, or that extend one and keep its `evaluate` and
 * `compile`, and whose installed `derivative` and `canonical` are those of
 * the library, mapped to the library operator definition they extend. They
 * shadow the library name for the code that reads the library `evaluate`,
 * but not for the calculus rules (`D`, `Series`, `Integrate`): these read the
 * `derivative` and the rule tables of the name, and a call keeps their
 * meaning. An extension recorded only in {@link LIBRARY_EXTENSIONS} is not
 * in this map.
 */
const CALCULUS_EXTENSIONS = new WeakMap<object, object>();

/** Record that `extension` keeps the library `derivative` and `canonical` of
 * `libraryOperator` ({@link CALCULUS_EXTENSIONS}). */
export function markCalculusExtension(
  extension: object,
  libraryOperator: object
): void {
  CALCULUS_EXTENSIONS.set(extension, libraryOperator);
}

/** The library operator definition whose calculus `operator` keeps through
 * `calculus: 'inherit'` (itself or an earlier extension in its chain). */
export function keptCalculusLibrary(operator: object): object | undefined {
  return CALCULUS_EXTENSIONS.get(operator);
}

/** True when `operator` is an extension of `libraryOperator` that keeps the
 * library `derivative`, `canonical` and flags, whatever its `evaluate` and
 * `compile`: `D`, `Series` and `Integrate` treat it as the library operator. */
export function keepsLibraryCalculus(
  operator: object,
  libraryOperator: object
): boolean {
  return (
    CALCULUS_EXTENSIONS.get(operator) === libraryOperator &&
    keepsLibraryFlags(operator, libraryOperator, { absentAsyncAgrees: true })
  );
}

/**
 * Every operator definition built by `ce.declare(name, patch,
 * { extend: true })` from a library operator definition, directly or through
 * earlier extensions, mapped to that library definition, whatever the patches
 * replaced. `calculus: 'inherit'` reads it to find the library definition of
 * the chain (`libraryOfExtension()`).
 */
const EXTENSION_CHAINS = new WeakMap<object, object>();

/** Record that `extension` was built from the library operator definition
 * `libraryOperator` by a chain of extensions ({@link EXTENSION_CHAINS}). */
export function markExtensionChain(
  extension: object,
  libraryOperator: object
): void {
  EXTENSION_CHAINS.set(extension, libraryOperator);
}

/** The library operator definition that `operator` was built from by a chain
 * of extensions, as recorded by {@link markExtensionChain}. */
export function libraryOfExtension(operator: object): object | undefined {
  return EXTENSION_CHAINS.get(operator);
}

/**
 * For an operator definition built by `ce.declare(name, patch,
 * { extend: true })`, the system-scope (library) operator definition that it
 * extends, directly or through earlier extensions. Only an extension that
 * kept the library's `evaluate`, `canonical`, `compile` and `derivative` is
 * recorded. A weak map, so that a definition that is no longer bound can be
 * collected, and so that no field is added to the definition object (a spread
 * of the definition does not copy the mark).
 */
const LIBRARY_EXTENSIONS = new WeakMap<object, object>();

/** Record that `extension` extends the library operator definition
 * `libraryOperator` (see {@link shadowsLibraryName}). */
export function markLibraryExtension(
  extension: object,
  libraryOperator: object
): void {
  LIBRARY_EXTENSIONS.set(extension, libraryOperator);
}

/** The library operator definition that `operator` extends, if it is an
 * extension recorded by {@link markLibraryExtension}. */
export function extendedLibraryOperator(operator: object): object | undefined {
  return LIBRARY_EXTENSIONS.get(operator);
}

/**
 * The operator definitions made by `ce.declare(name, patch, { extend: true })`
 * whose `compile` is `'inherit'` or a handler, or that extend such a definition
 * and keep its `evaluate` and `compile`, mapped to the library operator
 * definition whose lowering they inherit (`inheritsLibraryLowering()`). A weak
 * map, as {@link LIBRARY_EXTENSIONS} is.
 */
const LOWERING_EXTENSIONS = new WeakMap<object, object>();

/** Record that `extension` inherits the compiled lowering of the library
 * operator definition `libraryOperator`: the compiler lowers a call bound to
 * it as a call of the library operator (`isLibraryOperator()` with
 * `lowering: true`). Code that reads the library by name for another reason
 * (`D`, the canonical folds) does not read this mark. */
export function markLoweringExtension(
  extension: object,
  libraryOperator: object
): void {
  LOWERING_EXTENSIONS.set(extension, libraryOperator);
}

/** The library operator definition whose lowering `operator` inherits, as
 * recorded by {@link markLoweringExtension}: the definition itself when it
 * is a library definition or a library extension, which lowers as the
 * library does. */
export function loweringLibraryOperator(operator: object): object | undefined {
  return LOWERING_EXTENSIONS.get(operator) ?? extendedLibraryOperator(operator);
}

/**
 * True when the definition `operator` inherits the compiled lowering of the
 * library operator definition `libraryOperator`
 * ({@link markLoweringExtension}) and keeps what the lowering reads of the
 * library definition: `lazy` and `_mapsEveryOperand`.
 */
export function inheritsLibraryLowering(
  operator: object,
  libraryOperator: object
): boolean {
  return (
    LOWERING_EXTENSIONS.get(operator) === libraryOperator &&
    keepsLibraryFlags(operator, libraryOperator, { absentAsyncAgrees: true })
  );
}

/** {@link isLibraryOperator} for the compiler: a call bound to a definition
 * that inherits the library lowering (`compile: 'inherit'`, or a `compile`
 * handler that defers) lowers as the library operator. */
export function isLibraryLowering(
  node: Parameters<typeof isLibraryOperator>[0],
  name?: string,
  options?: { customLibrary?: boolean }
): boolean {
  return isLibraryOperator(node, name, { ...options, lowering: true });
}
