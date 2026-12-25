/**
 * The rule that says whether a symbol can be the implicit variable of a
 * calculus operator whose variable is not written (`Limit(√x, a)`,
 * `D(x^3)`, `Series(sin x)`, `Integrate(√x, Limits(Nothing, 0, 1))`).
 *
 * A leaf module on purpose: the canonical form of the calculus operators
 * (through `implicitVariableCandidates()`, which `utils.ts` re-exports) and
 * `implicitIntegralVariables()` (`binding-sites.ts`, which cannot import
 * `utils.ts`) both read the rule here, so that the variable that the
 * canonical form chooses and the variable that the free-variable walk and
 * `subs()` treat as bound are the same, for a canonical and for a
 * non-canonical `Integrate`.
 */
import { valueIsHidden } from './hidden-values.js';
import type {
  BoxedDefinition,
  BoxedValueDefinition,
  IComputeEngine as ComputeEngine,
  Expression,
  Scope,
} from '../global-types.js';
import { isLibraryOperator, shadowsLibraryName } from '../library-shadowing.js';
import { isSubtype } from '../../common/type/subtype.js';
import { isOperatorDef, isValueDef } from './definition-guards.js';
import {
  isDictionary,
  isFreeName,
  isFunction,
  isSymbol,
} from './type-guards.js';
import { holdsArgumentAsWritten } from './held-argument-reads.js';
import { inLazyViewContext } from './lazy-view-activation.js';
import {
  ANONYMOUS_SLOT_NAMES,
  functionLiteralParameterName,
  isFunctionLiteralParameter,
} from './function-literal.js';

/**
 * True when `def`, the definition that the name `name` resolves to, was
 * installed by a library and not by the user. A library is the standard
 * library, a library given to the constructor (`libraries`), or a library
 * loaded with `ce.loadLibrary()`: a dependency graph keyed on the user's
 * cells has no cell for these names. The test reads:
 *
 * - the binding of the outermost (system) scope, where the standard library
 *   and the constructor's libraries are installed;
 * - `_libraryProvenance`, which records the binding each library installed,
 *   in the global scope for `ce.loadLibrary()`;
 * - for a library name that the current scope resolves to another binding,
 *   `shadowsLibraryName()` (`library-shadowing.ts`): an extension made with
 *   `ce.declare(name, patch, { extend: true })` that keeps the library's
 *   handlers is still the library operator.
 *
 * A user definition (`f(x) := …`, `ce.assign()`, `ce.declare()`) is none of
 * these. `def` is the binding (`{ value }` or `{ operator }`) or the
 * definition it holds.
 */
export function isLibraryDefinition(
  engine: ComputeEngine,
  name: string,
  def: object | undefined
): boolean {
  if (def === undefined) return false;
  const holds = (binding: unknown): boolean => {
    if (binding === undefined || binding === null) return false;
    const b = binding as { value?: object; operator?: object };
    return (
      b === def ||
      (b.value !== undefined && b.value === def) ||
      (b.operator !== undefined && b.operator === def)
    );
  };
  const system = engine.contextStack[0]?.lexicalScope.bindings.get(name);
  if (holds(system)) return true;
  if (holds(engine._libraryProvenance.get(name)?.binding)) return true;
  return (
    system !== undefined &&
    holds(engine.lookupDefinition(name)) &&
    !shadowsLibraryName(engine, name)
  );
}

/**
 * Whether the symbol `name` can be an implicit variable, from its
 * definition in the current scope. `isUnknown` is true when the caller found
 * the name among the unknowns of the expression.
 *
 * - An unknown that has the name of an operator is a candidate: an unknown
 *   can be bound in a scope of its own and still have the name of an
 *   operator in the caller's scope (`N` in `x + N`). Any other name of an
 *   operator (`Sin`) is not.
 * - A constant (`Pi`, `ExponentialE`) and a name defined by a library are
 *   not candidates.
 * - A symbol that cannot hold a number is not a candidate: its declared
 *   type, or the type of its value, has no value in common with `number` (a
 *   list, a string, a boolean, a function).
 */
export function isImplicitVariableCandidate(
  engine: ComputeEngine,
  name: string,
  isUnknown: boolean
): boolean {
  const def = engine.lookupDefinition(name);
  if (isOperatorDef(def)) return isUnknown;
  if (!isValueDef(def)) return true;
  if (def.value.isConstant) return false;
  if (!isUnknown && isLibraryDefinition(engine, name, def)) return false;
  return canHoldNumber(def.value);
}

/** Whether the declared type of `def`, and the type of its value, have a value
 * in common with `number`. */
function canHoldNumber(def: BoxedValueDefinition): boolean {
  return !(
    def.type.isDisjointFrom('number') ||
    def.value?.type.isDisjointFrom('number') === true
  );
}

/**
 * Whether a numerical callback does not read the value of `def`, the definition
 * of `name`, as a formula because it is a constant: a constant of a library, or
 * one whose value a function of the host computes (the read would call the
 * host). The value of a constant that a program or a host declared is read as
 * the value of a variable is.
 */
export function isOpaqueConstant(
  engine: ComputeEngine,
  name: string,
  def: BoxedValueDefinition
): boolean {
  return (
    def.isConstant === true &&
    (def._hasValueProvider || isLibraryDefinition(engine, name, def))
  );
}

/**
 * The symbols of `exprs` that can be the implicit variable of a calculus
 * operator whose variable is not written (`Limit(√x, a)`, `D(x^3)`,
 * `Series(sin x)`, `Integrate(√x, Limits(Nothing, 0, 1))`), in sorted order
 * (code-unit order, so an uppercase letter comes before a lowercase one).
 *
 * The variable is a bound variable: it never takes the value assigned to a
 * symbol of the same name. The candidates are the symbols written in the
 * expression, with or without a value: the unknowns, and the user symbols
 * that are read and have a value (the `references`). So the choice does not
 * change when a symbol gets a value before or after boxing. When nothing has
 * a value, the candidates are the unknowns.
 *
 * A constant (`Pi`, `ExponentialE`, `c` after `const c = 3`), a symbol of a
 * library, a symbol that names a function, an anonymous slot (`_`, `_1`) and a
 * symbol bound inside the expression (the index of a `Sum`) are not candidates.
 * A constant that holds a formula gives the candidates of its formula, as a
 * variable does. A symbol whose
 * declared type, or the type of whose value, has no value in common with
 * `number` (a list, a string, a boolean, a function value) is not a
 * candidate either: with `L := [1, 2, 3]`, the variable of `Total(L)·t` is
 * `t`.
 *
 * This lookup is for numerical callbacks. Symbolic calculus uses
 * `implicitVariableCandidatesAsWritten()` on the prepared expression.
 * A symbol that holds a formula (`loneSymbolFormula()`) is not a candidate:
 * the candidates of its formula are, and a symbol of that formula that
 * holds a formula is read in the same way. With `G := sin(x)`, the
 * candidate of `2G` is `x`, and the candidates of `G + t` are `t` and `x`.
 * So the variable of a formula does not change when a part of the formula
 * is given a name. A symbol whose value reaches the symbol again
 * (`P := Q + 1` and `Q := P + 1`) is a candidate where the value reaches
 * it. A name of the formula that a definite integral, a `Limit`, an
 * `NIntegrate`, an `ND` or an `NLimit` of the expression binds around every
 * occurrence of the symbol is not a candidate: that operator reads the
 * formula in its own variable, and its value does not depend on that
 * variable. `D`, `Series` and an indefinite integral bind no name here:
 * their value is a function of their variable.
 *
 * Limitation: a formula is known only when the symbol holds it. An
 * expression that is boxed before `G := sin(x)` has the candidate `G` for
 * `2G`, and a canonical form made then keeps `G` as its variable. The
 * evaluation of `NIntegrate`, `ND` and `NLimit` chooses it again
 * (`staleImplicitOperand()`).
 *
 * Limitation: the type of a symbol with no declaration is known only when
 * it gets a value. So the two orders can still give different variables for
 * a symbol that is not declared and gets a value that is not a number after
 * boxing: boxed before `L := [1, 2, 3]`, `L` is a candidate of `Total(L)·t`
 * and is the variable (the first in sorted order); boxed after, `t` is.
 *
 * Works on lazily-held (non-canonical) operands, as `defaultUnknown` does.
 */
export function implicitVariableCandidates(
  ...exprs: ReadonlyArray<Expression>
): string[] {
  return [...candidatesOfExpressions(exprs, newFormulaRead())].sort();
}

/**
 * The candidates `names` of `body`, the operand of `NIntegrate`, `NLimit` or
 * `ND`, with the
 * names bound around the call after the others: the parameters of functions,
 * and the variables of operators (an index of `Sum`, of a comprehension or of
 * a loop, the variable of `D` or `Integrate`). In
 * `g(a) := NIntegrate(a·x, 0, 1)`, the caller gives `a` its value, so the
 * variable is `x`. In `g(x) := NIntegrate(x^2, 0, 1)`, there is no other name
 * and the variable is `x`. In `Sum(NIntegrate(a·x, 0, 1), Limits(a, 1, 2))`,
 * the variable is `x` too.
 *
 * A bound name of `inBounds`, the names written in the point or the bounds of
 * the call, keeps its place in the sorted order: in `slope(x) := ND(x^2·y, x)`,
 * the derivative is in `x`, at `x`. A name that only a stored formula has is
 * not the bound name: with `F := a·t^2`, the `a` of `2F` is not the index `a`
 * of a sum around the call.
 *
 * `isBound` tells whether a name is bound around the call when the caller knows
 * it, and is `undefined` for the other names. In a list that leaves the call
 * `g(x^2, 3)` of `g(p, x)`, the `x` of the operand is a name of the caller,
 * not the parameter `x` that the scope holds.
 *
 * Limitation: a node that is not canonical does not know the names bound around
 * it, so its free names are read with the sorted order (`implicitLimitVariable()`,
 * `binding-sites.ts`).
 */
export function boundNamesLast(
  body: Expression,
  names: string[],
  inBounds: ReadonlySet<string>,
  isBound?: (name: string) => boolean | undefined
): string[] {
  const engine = body.engine;
  const isLast = (name: string): boolean => {
    if (inBounds.has(name) || !body.has(name)) return false;
    const known = isBound?.(name);
    if (known !== undefined) return known;
    // While the body of the function is canonicalized, its parameter can
    // have no definition yet.
    if (engine._isFunctionLiteralParameter(name)) return true;
    const def = engine.lookupDefinition(name);
    if (isValueDef(def) && isFunctionLiteralParameter(def.value)) return true;
    // An index: `binderNames` is known before the body is canonicalized.
    let scope: Scope | null = engine.context.lexicalScope;
    while (scope && !scope.bindings.has(name)) scope = scope.parent;
    return scope?.binderNames?.has(name) === true;
  };
  return [...names.filter((name) => !isLast(name)), ...names.filter(isLast)];
}

/**
 * The candidates of `implicitVariableCandidates()` for `exprs` when no
 * symbol is read as its formula: a symbol that holds a formula is a
 * candidate itself. For a caller that knows that the names of `exprs` do
 * not denote the definitions of the engine: a name that an Epsil program
 * binds (`resolve-library-names.ts`) can have the name of a symbol that
 * holds a formula in the engine.
 */
export function implicitVariableCandidatesAsWritten(
  ...exprs: ReadonlyArray<Expression>
): string[] {
  return [...candidatesOfExpressions(exprs, undefined)].sort();
}

/**
 * The state of one read of the formulas that symbols hold
 * (`formulaAndCandidates()`):
 *
 * - `reading`: the symbols whose formulas are being read. A symbol in it
 *   holds no formula, so the read of a value that reaches its own symbol
 *   again ends.
 * - `cycles`: how many times the read reached a symbol of `reading`.
 * - `known`: the result for each symbol whose read reached no symbol of
 *   `reading`. Such a result does not depend on the path of the read, so a
 *   symbol that several formulas read is read once. A symbol whose read
 *   reaches a cycle of values has no known result and is read once for
 *   each path, so the cost grows with the number of paths to the cycle
 *   (`A1 := A2`, …, `An := A1` costs 2^n reads).
 * - `implicit`: the variables that each calculus operator chooses when none
 *   is written (`implicitNames()`). It is shared by the reads that one
 *   top-level read starts for the operands of such operators.
 * - `candidatesOf`: the candidates of such an operand, from the walks of a
 *   caller (`implicitVariableCandidatesFrom()`); when it is not given, they
 *   are read from the operand.
 */
type FormulaRead = {
  reading: Set<string>;
  cycles: number;
  known: Map<string, HeldFormula | undefined>;
  implicit: Map<Expression, readonly string[]>;
  candidatesOf?: (operand: Expression, asWritten: boolean) => readonly string[];
};

/** The formula that a symbol holds and the candidates of that formula. */
type HeldFormula = { formula: Expression; candidates: ReadonlySet<string> };

function newFormulaRead(
  implicit: Map<Expression, readonly string[]> = new Map(),
  candidatesOf?: (operand: Expression, asWritten: boolean) => readonly string[]
): FormulaRead {
  return {
    reading: new Set(),
    cycles: 0,
    known: new Map(),
    implicit,
    candidatesOf,
  };
}

/**
 * The candidates of `implicitVariableCandidates()` for `exprs`, not sorted.
 * `read` is the state of the read of the formulas; with `undefined`, no
 * symbol is read as its formula.
 */
function candidatesOfExpressions(
  exprs: ReadonlyArray<Expression>,
  read: FormulaRead | undefined
): Set<string> {
  const candidates = new Set<string>();
  for (const e of exprs)
    for (const s of candidatesFromWalks(
      e.engine,
      {
        unknowns: e.unknowns,
        references: e.references,
        referencedFunctions: e.referencedFunctions,
        withConstants: read ? e._referencesWithConstants : undefined,
      },
      read,
      e
    ))
      candidates.add(s);
  return candidates;
}

/**
 * The candidates of `implicitVariableCandidates()` for the expression
 * `expr`, from the results of its walks: its `unknowns`, its `references`
 * and its `referencedFunctions`. A caller that walks the expression already
 * (the free-variable walk, `abstract-boxed-expression.ts`) gives its own
 * results, so that the walk of a nested integral does not start three new
 * walks of its integrand at each level. The result is not sorted.
 *
 * `candidatesOf` gives the candidates of an operand of a calculus operator
 * inside `expr` (`implicitNames()`), from the same walks, so that the
 * integrand of each nested integral is read once in one walk.
 */
export function implicitVariableCandidatesFrom(
  expr: Expression,
  walks: CandidateWalks,
  candidatesOf?: (operand: Expression, asWritten: boolean) => readonly string[],
  asWritten = false
): string[] {
  return [
    ...candidatesFromWalks(
      expr.engine,
      walks,
      asWritten ? undefined : newFormulaRead(new Map(), candidatesOf),
      expr
    ),
  ];
}

/** The walks of an expression that give its candidates
 * (`implicitVariableCandidatesFrom()`). `withConstants` has the `references` and
 * the constants (`_referencesWithConstants`), when the formulas of the symbols
 * are read. */
type CandidateWalks = {
  unknowns: Iterable<string>;
  references: Iterable<string>;
  referencedFunctions: Iterable<string>;
  withConstants?: Iterable<string>;
};

/**
 * The candidates of one expression, `expr`, from its walks. `read` is the
 * state of the read of the formulas (`candidatesOfExpressions()`).
 */
function candidatesFromWalks(
  engine: ComputeEngine,
  walks: CandidateWalks,
  read: FormulaRead | undefined,
  expr: Expression
): Set<string> {
  const functions = new Set(walks.referencedFunctions);
  const unknowns = new Set(walks.unknowns);
  const names = new Set([...unknowns, ...walks.references]);
  const candidates = new Set<string>();
  // The names that a calculus operator binds around every occurrence of a
  // symbol, for the symbols that hold a formula, read once when the first
  // such symbol is found (`namesBoundAroundFormulas()`).
  let boundAround: Map<string, ReadonlySet<string>> | undefined;
  for (const s of new Set([...names, ...(walks.withConstants ?? [])])) {
    if (ANONYMOUS_SLOT_NAMES.has(s) || functions.has(s)) continue;
    // The rule for one symbol: operator names, constants, library
    // symbols and symbols that cannot hold a number are excluded
    // (`isImplicitVariableCandidate()`). A constant is never a candidate, but
    // the names of the formula that it holds can be.
    const isConstant = !names.has(s);
    if (isConstant) {
      const def = engine.lookupDefinition(s);
      if (!isValueDef(def) || !def.value.isConstant) continue;
      // Tested first: `canHoldNumber()` reads the value.
      if (isOpaqueConstant(engine, s, def.value)) continue;
      if (!canHoldNumber(def.value)) continue;
    } else if (!isImplicitVariableCandidate(engine, s, unknowns.has(s)))
      continue;
    // A symbol that holds a formula gives the candidates of the formula:
    // with `G := sin(x)`, the candidate of `2G` is `x`. An unknown has no
    // value, so it holds no formula.
    const held =
      read === undefined || unknowns.has(s)
        ? undefined
        : formulaAndCandidates(engine, s, read);
    if (held === undefined || read === undefined) {
      if (!isConstant) candidates.add(s);
      continue;
    }
    // A name of the formula that a calculus operator of `expr` binds around
    // every occurrence of `s` is the variable of that operator, not a
    // candidate: with `G := sin(x)`, the `x` of `G` in
    // `Integrate(Function(G·y, x), …)` is the variable of that integral, so
    // the candidate of the integral is `y`.
    boundAround ??= namesBoundAroundFormulas(expr, read);
    const bound = boundAround.get(s);
    for (const v of held.candidates) if (!bound?.has(v)) candidates.add(v);
  }
  return candidates;
}

/**
 * Operators whose variables are absent from their results. When a
 * numerical callback looks through stored formulas, exclude the names
 * bound by these inner operators. A derivative, series or indefinite
 * integral can still contain its variable.
 */
const FORMULA_BINDERS: ReadonlySet<string> = new Set([
  'Integrate',
  'Limit',
  'NIntegrate',
  'ND',
  'NLimit',
]);

/**
 * For each symbol of `expr` that holds a formula, the names that a calculus
 * operator of `expr` (`FORMULA_BINDERS`, `formulaBinderNames()`) binds
 * around every occurrence of the symbol. A symbol with an occurrence
 * outside every such operator has no entry. `read` is the state of the read
 * of the formulas of the caller.
 *
 * The names of an operator are bound in its first operand only (the
 * integrand, the formula of a limit): `G` in the bound of
 * `Integrate(f, Limits(x, 0, G))` is outside the integral.
 *
 * The walk visits each node once for each set of names around it. The
 * variables that an operator chooses when none is written are computed once
 * for each node in one top-level read (`FormulaRead.implicit`), so the cost
 * is not exponential in the depth of a chain of nested integrals. Without
 * the `candidatesOf` of a caller's walk, the computation for each node walks
 * its operand again, so a chain of n nested operators costs about n² node
 * visits.
 */
function namesBoundAroundFormulas(
  expr: Expression,
  read: FormulaRead
): Map<string, ReadonlySet<string>> {
  const result = new Map<string, ReadonlySet<string>>();
  const visited = new Map<Expression, Set<string>>();
  const walk = (node: Expression, around: ReadonlySet<string>): void => {
    if (isSymbol(node)) {
      const name = node.symbol;
      const prev = result.get(name);
      if (prev === undefined) result.set(name, around);
      else if (prev.size > 0)
        result.set(name, new Set([...prev].filter((n) => around.has(n))));
      return;
    }
    if (!isFunction(node)) return;
    const key = [...around].sort().join(',');
    const keys = visited.get(node);
    if (keys?.has(key)) return;
    if (keys === undefined) visited.set(node, new Set([key]));
    else keys.add(key);
    // A user definition of one of these names (`ND(f, p) := f`) is not the
    // calculus operator and binds nothing.
    const names =
      FORMULA_BINDERS.has(node.operator) && isLibraryOperator(node)
        ? formulaBinderNames(node, read)
        : [];
    node.ops.forEach((op, i) =>
      walk(
        op,
        i === 0 && names.length > 0 ? new Set([...around, ...names]) : around
      )
    );
  };
  walk(expr, new Set());
  return result;
}

/**
 * The names that `node`, an operator of `FORMULA_BINDERS`, binds in its
 * first operand and removes from its value, read from its syntax, so that a
 * canonical and a non-canonical node give the same names.
 *
 * - `Integrate`: the variable of each definite limit. A limit that names
 *   its index (`Limits(x, 0, 1)`, or a `Tuple`, `Pair`, … as the LaTeX
 *   parser writes it before canonicalization) gives that index. The limits
 *   that name none take, in order, the parameters of a `Function` literal
 *   that no limit names (`implicitIntegrationVariable()`,
 *   `integration-variables.ts`): a literal can list more parameters than
 *   its limits bind. With an operand that is not a literal, they take the
 *   first candidates of the operand, as the canonical form does
 *   (`implicitLiteralParameters()`, `library/calculus.ts`).
 * - `Limit`: the parameter of its literal, or the variable written after
 *   an operand that is not a literal (`Limit(f, y, 0)`,
 *   `Limit(f, To(y, 0))`); otherwise the first candidate of the operand.
 * - `ND`, `NLimit`, `NIntegrate`: the parameters of their literal;
 *   otherwise the first candidate of the operand (a symbol written after the
 *   operand is the point or a bound, not a variable).
 */
function formulaBinderNames(
  node: Expression,
  read: FormulaRead
): readonly string[] {
  if (!isFunction(node)) return [];
  const f = node.ops[0];
  if (f === undefined) return [];
  const literal = isFunction(f, 'Function')
    ? f.ops.slice(1).map((p) => functionLiteralParameterName(p))
    : undefined;
  if (node.operator !== 'Integrate') {
    // A literal names the variable: in `Limit(Function(f, x), z, 1)`, `z`
    // is the point and `1` the direction.
    if (literal !== undefined) return literal.filter((p) => p !== '');
    if (node.operator === 'Limit') {
      const v = node.ops[1];
      if (node.nops >= 3 && isSymbol(v)) return [v.symbol];
      if (isFunction(v, 'To') && isSymbol(v.op1)) return [v.op1.symbol];
    }
    return implicitNames(node, f, 1, read);
  }
  const limits = node.ops.slice(1).map(limitParts);
  const named = new Set<string>();
  for (const l of limits) if (l.index !== undefined) named.add(l.index);
  const unnamed = limits.filter((l) => l.index === undefined).length;
  // The variables of the limits that name none, in order.
  const pool =
    literal === undefined
      ? implicitNames(node, f, unnamed, read).filter((v) => !named.has(v))
      : literal.filter((p) => !named.has(p));
  const result: string[] = [];
  let position = 0;
  for (const l of limits) {
    const v = l.index ?? pool[position++];
    if (l.definite && v !== undefined && v !== '') result.push(v);
  }
  return result;
}

/**
 * The first `count` candidates of the operand `f` of `node`, the variables
 * that the canonical form chooses when no variable is written. They are read
 * once for each node in one top-level read (`read.implicit`).
 */
function implicitNames(
  node: Expression,
  f: Expression,
  count: number,
  read: FormulaRead
): readonly string[] {
  if (count === 0) return [];
  let chosen = read.implicit.get(node);
  if (chosen === undefined) {
    const asWritten =
      node.operator === 'Integrate' || node.operator === 'Limit';
    chosen = [
      ...(read.candidatesOf?.(f, asWritten) ??
        candidatesOfExpressions(
          [f],
          asWritten
            ? undefined
            : newFormulaRead(read.implicit, read.candidatesOf)
        )),
    ]
      .sort()
      .slice(0, count);
    read.implicit.set(node, chosen);
  }
  return chosen;
}

/**
 * The index that the limit `l` of an `Integrate` names, and whether the
 * limit has a bound, as `implicitIntegralVariables()` (`binding-sites.ts`)
 * reads them: `Limits(index, lower, upper)`, or as written before
 * canonicalization, a `Tuple`, `Triple`, `Pair`, `Single` or `Hold` of one
 * to three operands (one: the index; two: the index and the upper bound
 * when the first is a symbol, otherwise the two bounds), a `Range` of two
 * bounds, or a lone symbol (`Integrate(f, y)`), which is an index. `index`
 * is `undefined` for `Nothing` and for a limit with no index; `definite` is
 * true when a bound is not `Nothing`. A limit of another spelling has
 * neither.
 */
function limitParts(l: Expression): { index?: string; definite: boolean } {
  const present = (x: Expression | undefined): boolean =>
    x !== undefined && !isSymbol(x, 'Nothing');
  const nameOf = (x: Expression | undefined): string | undefined => {
    if (isFunction(x, 'Hold')) x = x.op1;
    return isSymbol(x) && x.symbol !== 'Nothing' ? x.symbol : undefined;
  };
  if (isSymbol(l)) return { index: nameOf(l), definite: false };
  if (isFunction(l, 'Range'))
    return { definite: present(l.op1) || present(l.op2) };
  if (
    !isFunction(l) ||
    !['Limits', 'Tuple', 'Triple', 'Pair', 'Single', 'Hold'].includes(
      l.operator
    ) ||
    l.nops === 0 ||
    l.nops > 3
  )
    return { definite: false };
  const [a, b, c] = l.ops;
  if (l.nops === 1) return { index: nameOf(a), definite: false };
  if (l.nops === 3)
    return { index: nameOf(a), definite: present(b) || present(c) };
  if (isSymbol(a) || isFunction(a, 'Hold'))
    return { index: nameOf(a), definite: present(b) };
  return { definite: present(a) || present(b) };
}

/**
 * The formula that the symbol `name` holds, when a lone `name` is the
 * operand of the implicit form of a calculus operator whose variable is not
 * written (`NLimit`, `ND`, `NIntegrate`); otherwise `undefined`.
 *
 * Such an operand is read as its value, and the variable is chosen from the
 * symbols of the value with the rule of the implicit form: with
 * `G := sin(x)`, `NLimit(G, 0)` is the limit of `sin(x)` as x → 0.
 *
 * A symbol holds a formula when it is a user symbol with a value
 * definition, a variable or a constant (`isOpaqueConstant()`), and its value is
 * not a function and has a candidate for the variable
 * (`implicitVariableCandidates()`). A symbol that
 * names a function (`Sin`, `g(t) := t^2`, a value of function type) keeps
 * its reading: its parameter is the variable. A symbol with no value, or
 * whose value has no candidate (`c := 5`), stays a constant.
 *
 * A value that is itself a lone symbol is read again: with `G := H` and
 * `H := sin(x)`, the formula of `G` is `sin(x)`; with `G := x` and `x` with
 * no value, it is `x`. A cycle of such values (`G := H`, `H := G`) has no
 * formula.
 *
 * A parameter of a function literal is not read through the argument of a
 * running call: in `f(t) := \int_0^1 t`, the integral is `∫₀¹ t dt` at
 * definition, and a call `f(sin(x))` does not change its variable. The
 * numerical operators read it with `parameterFormula()`.
 */
export function loneSymbolFormula(
  engine: ComputeEngine,
  name: string
): Expression | undefined {
  return formulaAndCandidates(engine, name, newFormulaRead())?.formula;
}

/**
 * The formula that the running call gives to the parameter `name` of a
 * function, or `undefined`: `t^3` for `p` in the call `g(t^3)` of
 * `g(p) := NIntegrate(D(p, t), 0, 1)`. A number, a function and a value with
 * no candidate for a variable are not formulas.
 */
export function parameterFormula(
  engine: ComputeEngine,
  name: string
): Expression | undefined {
  const def = engine.lookupDefinition(name);
  if (!isValueDef(def) || !isFunctionLiteralParameter(def.value))
    return undefined;
  const value = def.value.value;
  return value !== undefined &&
    isFormulaValue(value, holdsArgumentAsWritten(def.value, value))
    ? value
    : undefined;
}

/** Whether `value`, the value of a parameter, is a formula
 * (`parameterFormula()`). `isHeld` tells that it is the argument, as written,
 * of a `hold` parameter. */
export function isFormulaValue(value: Expression, isHeld: boolean): boolean {
  if (value.operator === 'Function' || value.type.matches('function'))
    return false;
  return isHeld
    ? value.unknowns.length > 0 || implicitVariableCandidates(value).length > 0
    : namesOfEvaluatedArgument(value).size > 0;
}

/**
 * The names of `value`, the value of a parameter, that can be the variable of
 * the operator that reads it as a formula.
 *
 * The argument of a `hold` parameter (`isHeld`) is as written: any of its names
 * is one, also a name that has a value in the caller. Any other argument was
 * evaluated in the caller: with `t := 5`, the `t` that `Map(x ↦ x·t, [1, 2])`
 * still reads is 5, and is not the variable of `NIntegrate(t ↦ Sum(p), 0, 1)`.
 */
export function formulaNames(
  value: Expression,
  isHeld: boolean
): ReadonlySet<string> {
  return isHeld
    ? new Set([...value.unknowns, ...value.references])
    : namesOfEvaluatedArgument(value);
}

/**
 * The free names of `value`, an evaluated argument, that had no value in the
 * caller.
 *
 * The evaluation replaced the other names, except in a lazy collection and in a
 * function, which read their names later. There, a name with a value is a name
 * of the caller. A lazy collection is read in the activation that it keeps: a
 * parameter or a local of the caller has no value in the activation of the
 * function that is called. Everywhere else, a name with a value got it after the
 * evaluation of the argument, from an assignment in the body.
 *
 * A lazy collection computes its elements after such an assignment, and reads
 * the new value: the assigned name is then not the variable.
 */
function namesOfEvaluatedArgument(value: Expression): ReadonlySet<string> {
  const names = new Set<string>();
  addNamesOfArgument(value, names, false, new Map());
  return names;
}

/** Add to `names` the names of `value` (`namesOfEvaluatedArgument()`).
 * `isDeferred` tells that `value` is an operand of a lazy collection. `known`
 * has the names of the lazy collections already read, by the scope that they
 * were read in. */
function addNamesOfArgument(
  value: Expression,
  names: Set<string>,
  isDeferred: boolean,
  known: Map<Scope, Map<Expression, ReadonlySet<string>>>
): void {
  const add = (found: Iterable<string>) => {
    for (const name of found) names.add(name);
  };
  const seen = new Set<Expression>();
  const visit = (e: Expression): void => {
    if (seen.has(e)) return;
    seen.add(e);
    if (isDictionary(e)) {
      e.values.forEach(visit);
      return;
    }
    if (isFunction(e)) {
      if (e._numericStore !== undefined || e._isLiteralData()) return;
      if (e.operator === 'Function') {
        add(e.unknowns);
        return;
      }
      if (e.isLazyCollection) {
        inLazyViewContext(e, () => add(namesOfLazyCollection(e, known)));
        return;
      }
      // A function that is an operand of another operator (the integrand of an
      // `Integrate`) is a part of a formula, as `holdsFunction()` reads it
      // (`function-utils.ts`).
      const isContainer = e.operator === 'List' || e.operator === 'Tuple';
      if (
        isContainer ||
        (e.localScope === undefined &&
          !e.ops.some((op) => op.operator === 'Function'))
      ) {
        e.ops.forEach(visit);
        return;
      }
    }
    add(e.unknowns);
    if (!isDeferred) add(e.references);
  };
  visit(value);
}

/** The free names with no value of the lazy collection `view`, read in the
 * current scope. A collection in its operands can keep another activation: with
 * `h(xs) = g(take(xs, 2))`, the names of `xs` are those of the caller of `h`. */
function namesOfLazyCollection(
  view: Expression & { ops: ReadonlyArray<Expression> },
  known: Map<Scope, Map<Expression, ReadonlySet<string>>>
): ReadonlySet<string> {
  const scope = view.engine.context.lexicalScope;
  let inScope = known.get(scope);
  if (inScope === undefined) known.set(scope, (inScope = new Map()));
  let names = inScope.get(view);
  if (names === undefined) {
    const inOperands = new Set<string>();
    for (const op of view.ops) addNamesOfArgument(op, inOperands, true, known);
    // The names that `view` binds (the index of a comprehension) are not free.
    names = new Set(view.unknowns.filter((name) => inOperands.has(name)));
    inScope.set(view, names);
  }
  return names;
}

/**
 * The free names of `formulas`, which come from the caller, that have a value
 * in the running call: the parameter or the local of the function that has
 * the same name is another variable. A free name of an argument has no value
 * in the caller.
 */
export function capturedNames(
  engine: ComputeEngine,
  formulas: Iterable<Expression>
): Set<string> {
  const names = new Set<string>();
  for (const formula of formulas)
    for (const name of formula.unknowns) {
      const def = engine.lookupDefinition(name);
      if (isValueDef(def) && def.value.value !== undefined) names.add(name);
    }
  return names;
}

/** The function literals whose variable was chosen by the rule of the
 * implicit form, with the operand as written and the formulas that its names
 * held then (`heldFormulas()`). */
const IMPLICIT_LITERALS = new WeakMap<
  Expression,
  {
    written: Expression;
    formulas: string;
    inBounds: ReadonlySet<string>;
  }
>();

/** The names of `written` that hold a formula now, each with the candidates of
 * its formula: the variable of the implicit form of `written` can change only
 * when this text changes. */
function heldFormulas(written: Expression): string {
  const read = newFormulaRead();
  return written.symbols
    .flatMap((name) => {
      const held = formulaAndCandidates(written.engine, name, read);
      return held ? [`${name}:${[...held.candidates].sort().join(',')}`] : [];
    })
    .join(';');
}

/**
 * Record that the canonical form of the operand `written` of a numerical
 * operator is `literal`, whose variable is not written in `written`.
 * `inBounds` are the names in the other operands (`boundNamesLast()`).
 *
 * Limitation: a literal rebuilt with other names or values has no record. With
 * `e = NIntegrate(a·D(F, t), 0, 1)`, `e.subs({a: 2})` keeps the variable that
 * was chosen for `e`, also when `F` gets a formula afterwards.
 */
export function noteImplicitLiteral(
  literal: Expression,
  written: Expression,
  inBounds: ReadonlySet<string>
): void {
  const formulas = heldFormulas(written);
  IMPLICIT_LITERALS.set(literal, { written, formulas, inBounds });
}

/** The operand as written of `literal`, and the names in the other operands of its
 * call, when its variable was chosen by the rule of the implicit form. */
export function implicitLiteralRecord(literal: Expression):
  | {
      written: Expression;
      inBounds: ReadonlySet<string>;
    }
  | undefined {
  return IMPLICIT_LITERALS.get(literal);
}

/** The function literals that are written in the operand of `NIntegrate`,
 * `NLimit` or `ND`. A function that a parameter or a variable supplies is not in
 * it, also after the parameter is replaced by its value. */
const WRITTEN_OPERANDS = new WeakSet<Expression>();

export function noteWrittenOperand(literal: Expression): void {
  WRITTEN_OPERANDS.add(literal);
}

export function isWrittenOperand(literal: Expression): boolean {
  return WRITTEN_OPERANDS.has(literal);
}

/** Give `copy`, a literal rebuilt from `literal`, the record of `literal`: that
 * it is written in a numerical operand (`noteWrittenOperand()`), and how its
 * variable was chosen (`noteImplicitLiteral()`) when only the bindings of its
 * names changed. */
export function carryImplicitLiteral(
  literal: Expression,
  copy: Expression
): void {
  if (WRITTEN_OPERANDS.has(literal)) WRITTEN_OPERANDS.add(copy);
  const known = IMPLICIT_LITERALS.get(literal);
  if (known === undefined || IMPLICIT_LITERALS.has(copy)) return;
  if (JSON.stringify(literal.json) === JSON.stringify(copy.json))
    IMPLICIT_LITERALS.set(copy, known);
}

/**
 * The operand as written of the numerical operator whose canonical operand is
 * `literal`, when a name in it got, lost or changed its formula after the
 * variable of `literal` was chosen; otherwise `undefined`.
 *
 * An Epsil program boxes `nIntegrate(D(F, t), 0, 1)` before it runs
 * `let F = t^3`. `F` holds no formula then, so it is the variable of the
 * literal, and the integral of `D(F, t)` over `F` is 0. The evaluation reads
 * the operand again, as a call that is boxed after the `let`, and the variable
 * is `t`. A literal with a written parameter is never read again.
 *
 * The operand is also read again when the running call gives a formula to a
 * parameter in it: the caller puts it in place (`parameterValues()`). In the
 * call `g(t^3)` of `g(p) := NIntegrate(D(p, t), 0, 1)`, the operand is
 * `D(t^3, t)`.
 *
 * The variable stays while the value of a name is hidden: a symbolic operator
 * around the call (`Limit`, `Integrate`, `D`, `Series`) hides the values of
 * the names while it evaluates its body, and a name whose formula is hidden
 * would be read as a plain symbol, and taken as the variable.
 */
export function staleImplicitOperand(literal: Expression):
  | {
      written: Expression;
      inBounds: ReadonlySet<string>;
    }
  | undefined {
  const known = IMPLICIT_LITERALS.get(literal);
  if (known === undefined) return undefined;
  const { written, formulas, inBounds } = known;
  const hidden = written.symbols.some((name) => {
    const def = written.engine.lookupDefinition(name);
    return (
      isValueDef(def) &&
      valueIsHidden(def.value) &&
      def.value.storedValue !== undefined
    );
  });
  if (hidden) return undefined;
  return parameterValues(written, literal) === undefined &&
    heldFormulas(written) === formulas
    ? undefined
    : { written, inBounds };
}

/** The names of `expr` that were boxed outside the function (`isFreeName()`): a
 * formula that a call put in an operand holds the names of the caller. A name
 * as written in the function is not one of them. */
export function freeNamesIn(expr: Expression): ReadonlySet<string> {
  const names = new Set<string>();
  const visit = (node: Expression): void => {
    if (isSymbol(node)) {
      if (isFreeName(node)) names.add(node.symbol);
    } else if (isFunction(node)) node.ops.forEach(visit);
  };
  visit(expr);
  return names;
}

/** The definition of `name` around `literal`: that of the innermost scope
 * outside `literal` that binds it. The parameter of `literal` can have the
 * same name (`(p) => 2p`). */
function enclosingDefinition(
  literal: Expression,
  name: string
): BoxedDefinition | undefined {
  if (!isFunction(literal, 'Function')) return undefined;
  let scope = literal.op1.localScope?.parent;
  while (scope && !scope.bindings.has(name)) scope = scope.parent;
  return scope?.bindings.get(name);
}

/** Whether `name` around `literal` is the parameter of the running call. */
function isEnclosingBinding(literal: Expression, name: string): boolean {
  const def = enclosingDefinition(literal, name);
  const current = literal.engine.lookupDefinition(name);
  return (
    isValueDef(def) &&
    isValueDef(current) &&
    // One definition for a binding, as `sameBindingDef()` (`binders.ts`, which
    // imports this module).
    def.value === current.value
  );
}

/**
 * The values to put in place of the names of `written`, the operand of a
 * numerical operator, when the running call gives a formula to a parameter in
 * it (`parameterFormula()`); otherwise `undefined`.
 *
 * A name of the function that a formula also has (`capturedNames()`) is
 * replaced by its value. In the call `g(x^2, 3)` of
 * `g(p, x) := NIntegrate(p·x, 0, 1)`, the values are `x^2` for `p` and 3 for
 * `x`: put in together, they give the operand `3x^2`, where `x` is only the
 * name of the caller.
 *
 * `literal` is the canonical operand made from `written`: its scopes tell which
 * variable a name of `written` is.
 */
export function parameterValues(
  written: Expression,
  literal: Expression
): ReadonlyMap<string, Expression> | undefined {
  const ce = written.engine;
  const values = new Map<string, Expression>();
  const callers = freeNamesIn(written);
  // The free names: the index `p` of a sum in `written` is not the parameter.
  for (const name of new Set([...written.unknowns, ...written.references])) {
    if (callers.has(name)) continue;
    const formula = parameterFormula(ce, name);
    // The name in the operand can be another variable than the parameter of
    // the running call: the `p` of a list or a callback that is given to
    // `g(p)`. The running call holds the definition of its own parameter.
    if (formula && !isEnclosingBinding(literal, name)) continue;
    if (formula) values.set(name, formula);
  }
  if (values.size === 0) return undefined;
  for (const name of capturedNames(ce, [...values.values()])) {
    const def = ce.lookupDefinition(name);
    if (!values.has(name) && isValueDef(def) && def.value.value !== undefined)
      values.set(name, def.value.value);
  }
  return values;
}

/**
 * The formula that the symbol `name` holds (`loneSymbolFormula()`) and the
 * candidates of that formula (`implicitVariableCandidates()`), or
 * `undefined` when `name` holds no formula.
 *
 * A symbol whose formula is being read (`read.reading`) holds no formula. A
 * symbol is removed from `read.reading` when its read ends, so a symbol
 * that two parts of a formula read (`G` in `G + K` with `K := G + 1`) holds
 * its formula in each part.
 */
function formulaAndCandidates(
  engine: ComputeEngine,
  name: string,
  read: FormulaRead
): HeldFormula | undefined {
  if (read.reading.has(name)) {
    read.cycles += 1;
    return undefined;
  }
  if (read.known.has(name)) return read.known.get(name);
  const cycles = read.cycles;
  const held = readFormulaAndCandidates(engine, name, read);
  if (read.cycles === cycles) read.known.set(name, held);
  return held;
}

/** The read of `formulaAndCandidates()` for a symbol that is not being
 * read and has no known result. */
function readFormulaAndCandidates(
  engine: ComputeEngine,
  name: string,
  read: FormulaRead
): HeldFormula | undefined {
  const def = engine.lookupDefinition(name);
  if (!isValueDef(def)) return undefined;
  if (
    isOpaqueConstant(engine, name, def.value) ||
    isFunctionLiteralParameter(def.value) ||
    isLibraryDefinition(engine, name, def)
  )
    return undefined;
  if (def.value.type.matches('function')) return undefined;
  const value = def.value.value;
  if (
    value === undefined ||
    value.operator === 'Function' ||
    value.type.matches('function')
  )
    return undefined;
  read.reading.add(name);
  try {
    const candidates = candidatesOfExpressions([value], read);
    if (candidates.size === 0) return undefined;
    if (isSymbol(value)) {
      // The chain ends at the symbol only when the symbol has no value
      // (`G := x`). A symbol that holds a value that is not a formula
      // (`H := 5`) gives no formula for the whole chain, and so does a
      // cycle: the test at the entry of `formulaAndCandidates()` catches
      // it.
      const target = engine.lookupDefinition(value.symbol);
      if (isValueDef(target) && target.value.value !== undefined)
        return formulaAndCandidates(engine, value.symbol, read);
    }
    return { formula: value, candidates };
  } finally {
    read.reading.delete(name);
  }
}

/**
 * Whether the symbol `name` is a function symbol for `D`: a symbol with an
 * operator definition (`g(x) := x^2`, `Sin`), or a symbol whose DECLARED
 * type is a function (`ce.declare('f', 'function')`, with or without a
 * value), which has a value definition. An inferred type is not enough: it
 * is provisional.
 *
 * `D(f, x)` of a function symbol is the derivative of `f(x)`, and `D(f)`
 * has no implicit variable. The LaTeX serializer reads the same test
 * (`readsAsFunctionSymbol`): `\frac{\mathrm{d}f}{\mathrm{d}x}` reads back as
 * the derivative of `f(x)` exactly when `f` is a function symbol.
 */
export function isFunctionSymbolName(
  engine: ComputeEngine,
  name: string
): boolean {
  const def = engine.lookupDefinition(name);
  if (isOperatorDef(def)) return true;
  return (
    isValueDef(def) &&
    !def.value.inferredType &&
    isSubtype(def.value.type.type, 'function')
  );
}
