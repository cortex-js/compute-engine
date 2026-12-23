import { mentionsWildcard } from './parser.js';
import { selectorBody, endsInnerBracket } from './selector-syntax.js';
import type { MathJsonExpression } from '../math-json/types.js';
import {
  isNumberExpression,
  isStringObject,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';

import type { Expression, ComputeEngine } from '../compute-engine.js';
import type { ImportResolver } from '../compute-engine/types-engine.js';
import type { BoxedDefinition } from '../compute-engine/global-types.js';
import type { Type } from '../common/type/types.js';
import { typeToString } from '../common/type/serialize.js';

import {
  implicitVariableCandidates,
  implicitVariableCandidatesAsWritten,
} from '../compute-engine/boxed-expression/implicit-variable-rule.js';
import {
  ANONYMOUS_SLOT_NAMES,
  freeAnonymousSlots,
} from '../compute-engine/boxed-expression/function-literal.js';
import {
  UNIT_ALIASES,
  unitSpelling,
} from '../compute-engine/numerics/unit-aliases.js';
import {
  getUnitDimension,
  parseUnitDSL,
} from '../compute-engine/numerics/unit-data.js';
import { shadowsLibraryName } from '../compute-engine/library-shadowing.js';

import { tokenize } from './lexer.js';
import { canonicalLibraryName } from './library-names.js';
import { programName } from '../common/program-names.js';
import {
  documentBindings,
  protocolFunctionMembers,
  startsWithOperand,
  type BinderSite,
  type BindingGroup,
  type ProgramDeclaration,
  type ProtocolFunctionMember,
} from './occurrences.js';
import { UNIT_DOT, UNIT_OPERANDS, type UnitOperands } from './unit-literal.js';

//
// The resolution pass: give the Epsil spellings of the standard library
// their meaning.
//
// The parser produces the tree exactly as written: `sin(x)` is
// `["sin", "x"]` and `pi` is the symbol `pi`. This pass, run before the
// program is boxed, rewrites every FREE occurrence of a spelling to the
// canonical library name (`["Sin", "x"]`, `Pi`), in call position and in
// value position alike (`map(sin, xs)` becomes `Map(Sin, xs)`). An
// occurrence is free when nothing in the program binds the name at that
// point — no enclosing `let`, parameter, loop pattern, match pattern,
// `function`, or variable of a library call (`binderSitesOf` says which
// operands bind one) — and nothing in the ENGINE binds it either
// (an earlier notebook cell's `let mean = 5`, a host `ce.declare`). The
// scope model is the walk of `documentBindings()` under its `engineRules`
// option, which is the model of the interpreter: a `let` or a `const` binds
// its name in its whole block, or in the whole program for a top-level
// statement, so a function body above `let mean = …` names the variable.
// The initializer of the statement is the exception: `let mean = mean(xs)`
// calls the library function.
//
// Two forms are never rewritten: a verbatim spelling (`` `sin` ``), which
// names the raw symbol, and a name that spells nothing in the library.
//
// A FUNCTION member of a protocol that the program declares shadows the
// spelling too, from the end of the `protocol` statement onward, as a user
// `function` of that name does: in `protocol F { function floor(self: Self)
// -> integer }` followed by `floor(m)`, the call keeps the name `floor` and
// reaches the protocol's dispatcher, which the `protocol` statement installs
// when it runs. The dispatcher calls the library function (`Floor`) when no
// implementation of the member applies to the first argument (CE-1552), and
// the capitalized name always calls it. A later batch sees the installed
// dispatcher as an engine binding, so the two cases agree (user decision
// 2026-10-31, CE-716). The arguments of such a call resolve as those of the
// member, which binds nothing, also when the call falls back to a library
// binder (`solve`).
//
// The rewrite is done in place, node by node, and keeps every node's
// `sourceOffsets`, so the diagnostics of the later phases still point at
// the source.
//

/** The name at `path` inside a raw call node, following operand indices
 * (`[1]` is the second operand, `[2, 0]` the first operand of the third). */
function symbolAtPath(
  node: MathJsonExpression,
  path: readonly number[]
): string | undefined {
  let current: MathJsonExpression | null = node;
  for (const index of path) {
    if (current === null) return undefined;
    current = operands(current)[index] ?? null;
  }
  return current === null ? undefined : (symbol(current) ?? undefined);
}

/** Whether `name` occurs in `node` as a VALUE symbol (not as a call head). */
function occursAsValue(node: MathJsonExpression | null, name: string): boolean {
  if (node === null) return false;
  if (symbol(node) === name) return true;
  const head = operator(node);
  if (head === '') return false;
  return operands(node).some((op) => occursAsValue(op, name));
}

/** Whether `name` occurs in `node` as a call head (`name(…)`). */
function occursAsHead(node: MathJsonExpression | null, name: string): boolean {
  if (node === null) return false;
  const head = operator(node);
  if (head === '') return false;
  if (head === name) return true;
  return operands(node).some((op) => occursAsHead(op, name));
}

/**
 * The operand positions, by call arity, where an operator whose signature
 * types the operand loosely reads a plain symbol (or a list, set or tuple
 * of symbols) as a VARIABLE, so the signature cannot say so:
 *
 * - `Limit(expr, x, point)` is typed `(function, point)` — the
 *   three-operand form is canonicalized into it — so the variable is
 *   operand 1 of a three-operand call only;
 * - `Solve(eq, x)` and `Solve(eqs, [x, y])` are `(any, any*)`, and so are
 *   the operands of `NSolve`;
 * - `JacobianMatrix(fs, [x, y])` and `CharacteristicPolynomial(A, x)` take
 *   the variable(s) as `any` (an undeclared symbol is inferred numeric,
 *   which a `symbol` signature would reject — the handlers say so);
 * - `FindRoot(eqs, params)` and `FindFit(data, model, params, vars)` hold
 *   their parameter and variable specs as `any`;
 * - `LinearRegression(data, x)` and `PolynomialFit(data, deg, x)` take an
 *   optional TRAILING variable, typed `(any+)`.
 *
 * Every other variable-taking operator declares the operand `symbol` in
 * its signature (`D: (expression, symbol*)`, `Series: (expression,
 * variable: symbol?, …)`, `Residue`, `Factor`, `PolynomialGCD`, …), which
 * `variableOperandPositions` reads.
 */
// A `Map`, not an object literal: a lookup by an operator name such as
// `constructor` must not reach an inherited `Object.prototype` property.
// The optional trailing variable of `LinearRegression` and `PolynomialFit`
// counts only when that operand is a bare symbol, as in the engine
// (`library/statistics.ts`): a trailing data list is data, and reading its
// symbols as variables left `linearRegression([pi, 2pi], [pi, 2pi])` with an
// unresolved `pi`.
const VARIABLE_OPERAND_POSITIONS: ReadonlyMap<
  string,
  (ops: readonly MathJsonExpression[]) => readonly number[]
> = new Map<string, (ops: readonly MathJsonExpression[]) => readonly number[]>([
  ['Limit', (ops) => (ops.length >= 3 ? [1] : [])],
  ['Solve', (ops) => range(1, ops.length)],
  ['NSolve', (ops) => range(1, ops.length)],
  ['JacobianMatrix', () => [1]],
  ['CharacteristicPolynomial', () => [1]],
  ['FindRoot', () => [1]],
  ['FindFit', () => [2, 3]],
  ['LinearRegression', trailingSymbolPosition],
  ['PolynomialFit', trailingSymbolPosition],
]);

/** The position of the last operand when it is a bare symbol (the optional
 * variable of a fit), else none. */
function trailingSymbolPosition(
  ops: readonly MathJsonExpression[]
): readonly number[] {
  return ops.length >= 2 && symbol(ops[ops.length - 1]) !== null
    ? [ops.length - 1]
    : [];
}

function range(from: number, to: number): number[] {
  const result: number[] = [];
  for (let i = from; i < to; i++) result.push(i);
  return result;
}

/**
 * The operand positions of a call to `name` with operands `ops` where a
 * plain symbol is the call's variable: the positions listed above, or the
 * positions whose parameter is typed with `symbol` in the signature —
 * required parameters first, then optional ones, then the variadic
 * parameter for every remaining position (`D: (expression, symbol*)` makes
 * every position from 1 on a variable). The variable heuristic of
 * `binderSitesOf` reads candidates at these positions only. Run at every
 * position of every operator, it read a REPEATED value as a variable — in
 * `[pi, pi]`, `max(pi, pi)` and `series(x + pi, x, pi, 3)` a `pi` that is
 * a whole operand and also occurs in another operand was left as the
 * unknown `pi` instead of `Pi`.
 */
function variableOperandPositions(
  name: string,
  def: BoxedDefinition,
  ops: readonly MathJsonExpression[]
): readonly number[] {
  const nops = ops.length;
  const listed = VARIABLE_OPERAND_POSITIONS.get(name);
  if (listed !== undefined) return listed(ops);
  if (!('operator' in def)) return [];
  const signature = def.operator.signature.type;
  if (typeof signature !== 'object' || signature.kind !== 'signature')
    return [];
  const admitsSymbol = (type: Type | undefined): boolean =>
    type !== undefined && /\bsymbol\b/.test(typeToString(type));
  const positional = [...(signature.args ?? []), ...(signature.optArgs ?? [])];
  const positions: number[] = [];
  for (let i = 0; i < nops; i++) {
    const parameter =
      i < positional.length ? positional[i] : signature.variadicArg;
    if (admitsSymbol(parameter?.type)) positions.push(i);
  }
  return positions;
}

/** The operand shapes whose direct symbol elements can name variables: the
 * `{x, 2}` of a higher-order `D`, the `[x, y]` of a `Solve`. */
const VARIABLE_GROUP_HEADS = new Set([
  'List',
  'Set',
  'Tuple',
  'Pair',
  'Triple',
]);

/**
 * The operators that choose an implicit variable for their first operand
 * when the call does not write one, with the rule of
 * `canonicalImplicitLimitFunction()` (`library/calculus.ts`): `Limit(f, a)`
 * and `Limit(f, a, direction)`, `NLimit(f, a)`, `ND(f, x)` and
 * `NIntegrate(f, lower, upper)`. The variable is visible in the first
 * operand only: the other operands (the point, the bounds) read their names
 * from outside the call. A `Limit` whose second operand is its variable
 * (`Limit(f, x, a)`) gets its site from `VARIABLE_OPERAND_POSITIONS`, and
 * the implicit rule is then not used.
 */
const IMPLICIT_VARIABLE_OPERATORS: ReadonlySet<string> = new Set([
  'Limit',
  'NLimit',
  'ND',
  'NIntegrate',
]);

/**
 * The implicit variable that the engine chooses for `f`, the first operand
 * of a call to an operator of `IMPLICIT_VARIABLE_OPERATORS`, written as in
 * the program, or `undefined` when the engine binds no name there.
 *
 * The rule is the one of `canonicalImplicitLimitFunction()`, applied to the
 * raw tree: the first, in sorted order, of the names that `f` reads from
 * outside and that `implicitVariableCandidates()` accepts. The names that
 * `f` reads from outside are the `free` groups of `documentBindings()` on
 * `f`, so a name that a nested call (`sum(k*h, k, 1, 3)`) or a construct of
 * the program (a function literal) binds inside `f` is not a candidate. A
 * name that is a call head anywhere in `f` names a function and is not a
 * candidate. A spelling of the library (`pi`) is tested under the library
 * name it stands for (`Pi`, a constant, is not a candidate), unless the
 * engine defines the written name or the occurrence is verbatim
 * (`` `pi` ``, the raw symbol `pi`).
 *
 * As in the engine, a bare symbol (`limit(sin, 0)`, which names a
 * function), a function literal (`limit((x) => sin(x)/x, 0)`, which names
 * its own parameter) and an operand with an anonymous slot (`_`) bind no
 * name.
 *
 * `isBound(name)` says whether the program binds `name` at the call. The
 * engine reads the value of such a name, and does not choose it when it is
 * a constant or when its value cannot be a number. `declarationOf(name)`
 * gives the declaration of the name when the program fixes it, and
 * `canBeImplicitVariable()` reads from it whether the engine can choose the
 * name. A name that the engine cannot choose is not a candidate. When the
 * first candidate is a name that the program binds, the declaration does
 * not tell whether the engine can choose it, and other candidates follow,
 * the result is `undefined`, because the choice of the engine depends on
 * the value of that name. A host that leaves out `isBound` gets the first
 * candidate in every case.
 */
function implicitVariableOf(
  ce: ComputeEngine,
  f: MathJsonExpression | undefined,
  source: string,
  members: ReadonlyMap<string, ProtocolFunctionMember> | undefined,
  isBound: (name: string) => boolean,
  declarationOf: (name: string) => ProgramDeclaration | undefined,
  memo: BinderSitesMemo
): string | undefined {
  if (f === undefined || symbol(f) !== null) return undefined;
  if (operator(f) === 'Function') return undefined;
  if (hasFreeAnonymousSlot(ce, f)) return undefined;

  // A nested call sees the bindings of `f` and those of the program around
  // the call. The walk of `f` alone does not see the whole program, so a
  // name that `f` binds has no fixed declaration.
  const groups = documentBindings(f, source, {
    binderSites: (node, isBoundInF) =>
      memoizedBinderSites(
        ce,
        node,
        source,
        members,
        (name) => isBoundInF(name) || isBound(name),
        (name) => (isBoundInF(name) ? undefined : declarationOf(name)),
        memo
      ),
  });
  // The written name of each candidate, by the name the engine reads. Each
  // occurrence is read on its own: in `pi + `pi`*x`, the plain `pi` is the
  // constant `Pi` and the verbatim `pi` is the raw symbol `pi`. A name that
  // the program binds (`let pi = 5`) is not a spelling of the library.
  const writtenName = new Map<string, string>();
  // The written names whose occurrences the engine reads as two names.
  const mixed = new Set<string>();
  for (const group of groups) {
    if (group.kind !== 'free' || occursAsHead(f, group.name)) continue;
    const engineNames = new Set<string>();
    for (const occurrence of group.occurrences) {
      const engineName =
        source[occurrence.start] !== '`' &&
        !isBound(group.name) &&
        ce.lookupDefinition(group.name) === undefined
          ? (canonicalLibraryName(group.name) ?? group.name)
          : group.name;
      engineNames.add(engineName);
      if (!writtenName.has(engineName)) writtenName.set(engineName, group.name);
    }
    if (engineNames.size > 1) mixed.add(group.name);
  }
  if (writtenName.size === 0) return undefined;

  // The candidates are those of the canonical names, as in the canonical
  // body of the limit: a raw symbol has no definition yet, so the operator
  // names that the engine reads as unknowns (`N` in `limit(N + h, 1)`) were
  // not candidates. Boxing an unknown name declares it in the current scope,
  // so the names are boxed in a scope of their own, which is then removed.
  //
  // A name that the program binds is not read as a formula that a symbol
  // of the same name holds in the engine: after `G := sin(x)` in the engine,
  // the `G` of `function f(G) { limit(G*h, 0) }` is the parameter, and it
  // is a candidate itself, not `x`.
  let candidates: string[];
  ce.pushScope();
  try {
    const engineNames = [...writtenName.keys()];
    const isBoundName = (n: string): boolean =>
      isBound(writtenName.get(n) ?? n);
    const bound = engineNames.filter(isBoundName);
    const free = engineNames.filter((n) => !isBoundName(n));
    candidates = [
      ...new Set([
        ...implicitVariableCandidatesAsWritten(ce.box(['List', ...bound])),
        ...implicitVariableCandidates(ce.box(['List', ...free])),
      ]),
    ];
  } catch {
    candidates = [];
  } finally {
    ce.popScope();
  }
  // Whether the engine can choose a name that the program binds, when the
  // declaration of the name tells: after `let L = [1, 2]`, the variable of
  // `limit(total(L)*t, 0)` is `t`, and `limit(total(L), 0)` binds no name.
  const canChoose = (name: string): boolean | undefined =>
    isBound(name) ? canBeImplicitVariable(declarationOf(name)) : undefined;
  candidates = candidates.filter((candidate) => {
    const written = writtenName.get(candidate);
    return written === undefined || canChoose(written) !== false;
  });
  // In the scope of their own, a name that the program binds can box as a
  // library constant (`e` is `ExponentialE`), which is not a candidate. After
  // `let e = 5` the engine reads the variable, and chooses it in
  // `limit(e + t, 1)`.
  for (const [engineName, written] of writtenName)
    if (!candidates.includes(engineName) && canChoose(written) === true)
      candidates.push(engineName);
  candidates.sort();
  const [first] = candidates;
  if (first === undefined) return undefined;
  const variable = writtenName.get(first);
  if (variable === undefined) return undefined;
  // A site binds every occurrence of its written name. In `pi + `pi`*x`, the
  // engine binds the verbatim `pi` only, and the plain `pi` must stay free
  // to become `Pi`: no site.
  if (mixed.has(variable)) return undefined;
  // The engine reads the value of a name that the program binds. When the
  // declaration does not tell whether the engine can choose such a name,
  // the name comes first, and other candidates follow, the choice depends
  // on that value: after `function f(a) { limit(a*h, 0) }`, the variable is
  // `a` when `a` is a number and `h` when it is a list. The choice is left
  // open: no site.
  if (
    candidates.length > 1 &&
    isBound(variable) &&
    canChoose(variable) !== true
  )
    return undefined;
  return variable;
}

/**
 * Whether the engine can choose a name that the program binds as an
 * implicit variable, from the declaration of the name that
 * `documentBindings()` gives (`ProgramDeclaration`): `true` or `false` when
 * the declaration tells, `undefined` when the choice depends on a value that
 * the analysis does not know (no declaration that the program fixes, or no
 * initializer that is a literal).
 *
 * The engine does not choose a constant, nor a name whose value cannot be a
 * number (`isImplicitVariableCandidate()`, `implicit-variable-rule.ts`). The
 * kind of a literal initializer gives the type of the value:
 *
 * - a number, or arithmetic on numbers only (`5`, `-5`, `1/2`): the engine
 *   can choose a `let` name;
 * - a string, a list (`[1, 2]`) or a function literal: the engine never
 *   chooses the name.
 *
 * A block or a function body is canonicalized before its statements run, and
 * in a Program, a function body is canonicalized before the executable
 * statements (`boxedEarly`). A constant is already marked constant on its
 * hoisted binding and is never a candidate. A mutable annotated binding may
 * have a type the source analysis does not read, so that case is unknown:
 * after `let L: any = [1, 2]` in a function body, the engine chooses `L`.
 * After a mutable declaration has run, its literal value is evidence too.
 */
function canBeImplicitVariable(
  declaration: ProgramDeclaration | undefined
): boolean | undefined {
  if (declaration === undefined) return undefined;
  if (declaration.constant) return false;
  if (declaration.boxedEarly && declaration.annotated) return undefined;
  const kind = literalKind(declaration.value);
  if (kind === 'not-number') return false;
  return kind === 'number' ? true : undefined;
}

/** The arithmetic operators whose result is a number when every operand is
 * a number. */
const NUMERIC_OPERATORS: ReadonlySet<string> = new Set([
  'Negate',
  'Add',
  'Subtract',
  'Multiply',
  'Divide',
  'Power',
  'Rational',
]);

/**
 * The kind of the value of the literal `value`, as the raw tree of the
 * parser writes it: `'number'` for a number or arithmetic on numbers only,
 * `'not-number'` for a string, a list or a function literal, and
 * `undefined` for any other expression, whose value depends on names.
 */
function literalKind(
  value: MathJsonExpression | undefined
): 'number' | 'not-number' | undefined {
  if (value === undefined) return undefined;
  if (isNumberExpression(value)) return 'number';
  if (isStringObject(value)) return 'not-number';
  const head = operator(value);
  if (head === 'List' || head === 'Function') return 'not-number';
  if (
    NUMERIC_OPERATORS.has(head) &&
    operands(value).length > 0 &&
    operands(value).every((op) => literalKind(op) === 'number')
  )
    return 'number';
  return undefined;
}

/**
 * Whether `f` holds an anonymous slot (`_`, `_1`) that no function literal
 * or pipe stage inside `f` binds, the test of `freeAnonymousSlots()`: the
 * engine then makes the slots the parameters, and the call binds no name. In
 * `limit(h + (1 |> _^2), 0)` the pipe binds the `_`, and the call binds `h`.
 * When the engine cannot box `f` (a recovered parse), any slot counts.
 */
function hasFreeAnonymousSlot(
  ce: ComputeEngine,
  f: MathJsonExpression
): boolean {
  try {
    return freeAnonymousSlots(ce.box(f, { form: 'raw' })).size > 0;
  } catch {
    return [...ANONYMOUS_SLOT_NAMES].some((slot) => occursAsValue(f, slot));
  }
}

/**
 * The results of `binderSitesOf()` for the nodes of one tree, so that the
 * walk of a nested call (`nd(nd(h^3, 1), 1)`) is made once, not once for
 * each enclosing call that has an implicit variable.
 */
type BinderSitesMemo = Map<
  MathJsonExpression,
  readonly BinderSite[] | undefined
>;

function memoizedBinderSites(
  ce: ComputeEngine,
  node: MathJsonExpression,
  source: string,
  members: ReadonlyMap<string, ProtocolFunctionMember> | undefined,
  isBound: (name: string) => boolean,
  declarationOf: (name: string) => ProgramDeclaration | undefined,
  memo: BinderSitesMemo
): readonly BinderSite[] | undefined {
  if (memo.has(node)) return memo.get(node);
  const sites = binderSitesWithMemo(
    ce,
    node,
    source,
    members,
    isBound,
    declarationOf,
    memo
  );
  memo.set(node, sites);
  return sites;
}

/**
 * The variables a raw call to a library operator binds, and where each one
 * is visible.
 *
 * `node` is a call node of the tree that `parseEpsil()` returns for
 * `source`, before or after `resolveLibraryNames()`: the function reads the
 * source offsets of the node to find a verbatim callee. The result is one
 * `BinderSite` per bound variable, an empty array for a library operator
 * that binds nothing in this call, and `undefined` for a node that is not a
 * call of a library operator. A host uses it to tell which names in a call
 * are the call's own variables and which ones the call reads from outside:
 *
 * ```ts
 * import {
 *   ComputeEngine,
 *   binderSitesOf,
 *   parseEpsil,
 * } from '@cortex-js/compute-engine/epsil';
 *
 * const ce = new ComputeEngine();
 * const source = 'sum(k^2, k, 1, n)';
 * // A program of one statement parses to that statement, here the call.
 * const [call] = parseEpsil(source);
 * binderSitesOf(ce, call, source);
 * // ➔ [{ name: 'k', operands: [0, 1, 2, 3] }]: `k` is bound, `n` is read.
 * ```
 *
 * The function does not see the bindings of the program, only those of the
 * engine. Call it only for a call whose callee the program does not bind:
 * after `function sum(a, b, c, d) { a }` in a program that has not run yet,
 * the call `sum(k^2, k, 1, n)` is a call of that function, but the result
 * gives the sites of the library `Sum`. The language server's scope model
 * (`documentBindings()`) makes this test before it asks for the sites.
 *
 * Three sources, combined:
 *
 * 1. The engine's binding-site selector of the callee (`Sum`, `Integrate`,
 *    `D`, the quantifiers, `Comprehension`, `Loop`), run in its `'pre'`
 *    phase on the raw operands. A site flagged clause-local (an iterator
 *    clause) is visible in the body — every operand before the first
 *    clause — and from its own operand onward; any other site is visible in
 *    the whole call.
 * 2. The rule the engine's own `Limit` handler applies, for the operators
 *    that take a variable as a plain operand without declaring a site
 *    (`Limit(expr, x, 0)`, `Solve(eq, x)`, the `{x, 2}` order form of `D`
 *    — `variableOperandPositions` says which operands): a symbol that is
 *    such an operand, or a direct element of such a list, set, or tuple
 *    operand, and that also occurs as a value inside ANOTHER operand of the
 *    call, is the call's variable. A name that is used as a call head anywhere in the
 *    call (`map(sin, [sin(1)])`) is a function, never a variable. Such a
 *    variable is visible in the whole call. An operator that takes no
 *    variable (`Max`, `List`) binds nothing this way: `max(pi, pi)` is two
 *    constants.
 * 3. When the first two sources give no site, the implicit variable of
 *    `Limit`, `NLimit`, `ND` and `NIntegrate`, which the engine chooses
 *    when the call does not write one (`implicitVariableOf`): the first, in
 *    sorted order, of the names that the first operand reads from outside.
 *    In `limit(sin(h)/h, 0)`, the result is `[{ name: 'h', operands: [0]
 *    }]`. Such a variable is visible in the first operand only.
 *
 * The callee is looked up under its written name first (an engine binding
 * wins), then under the library name its spelling stands for — unless it
 * was written verbatim (`` `integrate`(…) ``), which names the raw symbol
 * and borrows nothing from the library. A callee that is not a library
 * operator binds nothing. When the engine cannot box an operand of a
 * recovered parse, the binding-site selector is skipped, and only the second
 * rule gives sites. When `members` (the result of
 * `protocolFunctionMembers()` for the program) is given, a callee that the
 * engine does not define and that is a protocol function member declared by
 * a statement that ends at or before the call is the member's dispatcher,
 * not the library operator: it binds nothing (`solve(Money(1), pi)` after
 * `protocol S { function solve(…) }` keeps `pi` free). This is the offset
 * rule `resolveLibraryNames()` uses. The Epsil entry does not export
 * `protocolFunctionMembers()`, so a host leaves `members` out. Then a
 * callee is never read as a protocol member:
 * after `protocol S { function solve(…) }`, the call
 * `solve(Money(round(pi)), pi)` gives the sites of the library `Solve`, so
 * `pi` is read as bound.
 *
 * `isBound(name)`, when given, says whether the program binds `name` at the
 * call; `documentBindings()` gives it as the second argument of its
 * `binderSites` callback. Only the third source reads it. The engine reads
 * the value of such a name, and does not choose it when it is a constant or
 * when its value cannot be a number. `declarationOf(name)`, when given, is
 * the declaration of such a name when the program fixes it
 * (`ProgramDeclaration`); `documentBindings()` gives it as the third
 * argument of its callback. From a `let` with a literal initializer and
 * from a `const`, the function tells as the engine does: after
 * `let L = [1, 2]`, `limit(total(L)*t, 0)` binds `t` and `limit(total(L),
 * 0)` binds no name, and after `let a = 5`, `limit(a*h, 0)` binds `a`. When
 * the declaration does not tell (a parameter, a `let` whose initializer is
 * not a literal, a name that another statement writes), an implicit
 * variable that is such a name gives no site when other candidates follow
 * it. Without `isBound`, no name is bound by the program, and the calls
 * give `L` and `a`.
 */
export function binderSitesOf(
  ce: ComputeEngine,
  node: MathJsonExpression,
  source: string,
  members?: ReadonlyMap<string, ProtocolFunctionMember>,
  isBound: (name: string) => boolean = () => false,
  declarationOf: (name: string) => ProgramDeclaration | undefined = () =>
    undefined
): readonly BinderSite[] | undefined {
  return binderSitesWithMemo(
    ce,
    node,
    source,
    members,
    isBound,
    declarationOf,
    new Map()
  );
}

/** `binderSitesOf()`, with the results already computed for the nodes of
 * the same tree. */
function binderSitesWithMemo(
  ce: ComputeEngine,
  node: MathJsonExpression,
  source: string,
  members: ReadonlyMap<string, ProtocolFunctionMember> | undefined,
  isBound: (name: string) => boolean,
  declarationOf: (name: string) => ProgramDeclaration | undefined,
  memo: BinderSitesMemo
): readonly BinderSite[] | undefined {
  const head = operator(node);
  if (head === '') return undefined;
  // A callee that the program binds (`function sum(…)` above the call) is
  // not the library operator. `documentBindings()` makes this test itself
  // before it asks; the walk of the operand of an implicit-variable call
  // starts inside that operand, so it does not see the bindings around it.
  if (isBound(head)) return undefined;
  const offsets = (node as { sourceOffsets?: [number, number] }).sourceOffsets;
  const verbatim = offsets !== undefined && source[offsets[0]] === '`';
  const defined = ce.lookupDefinition(head) !== undefined;
  const memberFrom = members?.get(head)?.from;
  if (
    !verbatim &&
    !defined &&
    memberFrom !== undefined &&
    offsets !== undefined &&
    offsets[0] >= memberFrom
  )
    return undefined;
  const name =
    verbatim || defined ? head : (canonicalLibraryName(head) ?? head);
  const def = ce.lookupDefinition(name);
  if (def === undefined || !('operator' in def)) return undefined;

  const ops = [...operands(node)];
  const sites: BinderSite[] = [];
  const bound = new Set<string>();

  const selector = def.operator.bindingSites;
  if (selector !== undefined) {
    let boxed: Expression[] | undefined;
    try {
      boxed = ops.map((op) => ce.box(op, { form: 'raw' }));
    } catch {
      // A recovered parse can hold a node the engine refuses to box; the
      // selector then has nothing to read. The heuristic below still runs.
      boxed = undefined;
    }
    if (boxed !== undefined) {
      const found = selector(boxed, 'pre');
      const firstClause = Math.min(
        ...found.filter((site) => site.clauseLocal).map((site) => site.path[0])
      );
      for (const site of found) {
        const variable = symbolAtPath(node, site.path);
        if (variable === undefined || bound.has(variable)) continue;
        bound.add(variable);
        // A clause-local index is visible from its own clause, or from the
        // first clause of an unordered run (`Sum`, `Product`;
        // `BindingSite.visibleFrom`, `binding-sites.ts`).
        const own = site.visibleFrom ?? site.path[0];
        sites.push({
          name: variable,
          operands: site.clauseLocal
            ? ops.map((_, i) => i).filter((i) => i < firstClause || i >= own)
            : 'all',
        });
      }
    }
  }

  const variablePositions = variableOperandPositions(name, def, ops);
  ops.forEach((op, i) => {
    if (!variablePositions.includes(i)) return;
    const candidates: string[] = [];
    const direct = symbol(op);
    if (direct !== null) candidates.push(direct);
    else if (VARIABLE_GROUP_HEADS.has(operator(op)))
      for (const element of operands(op)) {
        const leaf = symbol(element);
        if (leaf !== null) candidates.push(leaf);
      }
    for (const candidate of candidates) {
      if (bound.has(candidate) || candidate === '_') continue;
      const elsewhere = ops.some(
        (other, j) => j !== i && occursAsValue(other, candidate)
      );
      if (!elsewhere || ops.some((other) => occursAsHead(other, candidate)))
        continue;
      bound.add(candidate);
      sites.push({ name: candidate, operands: 'all' });
    }
  });

  // An operator that chooses an implicit variable, in a call that does not
  // write the variable (no site was found above).
  if (sites.length === 0 && IMPLICIT_VARIABLE_OPERATORS.has(name)) {
    const variable = implicitVariableOf(
      ce,
      ops[0],
      source,
      members,
      isBound,
      declarationOf,
      memo
    );
    if (variable !== undefined) sites.push({ name: variable, operands: [0] });
  }

  return sites;
}

/**
 * Rewrite, in place, the name of each qualified name `std::name`
 * (`["Module", name]`) written with an Epsil spelling to the library name it
 * stands for: `std::pi` becomes `["Module", "Pi"]`. Unlike a free `pi`, the
 * name is rewritten whatever the program or the engine binds, since a
 * qualified name always names the library. A name that the system scope
 * defines as written (`std::Pi`, or a lowercase library value) and a
 * verbatim name (`` std::`pi` ``) are kept. A name that is neither is kept
 * too, and the static pass reports it (`not-a-library-name`).
 */
function resolveQualifiedNames(
  node: MathJsonExpression | null,
  source: string,
  ce: ComputeEngine
): void {
  if (node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) resolveQualifiedNames(item, source, ce);
    return;
  }
  if ('fn' in node) {
    const fn = node.fn as MathJsonExpression[];
    const name = fn[0] === 'Module' && fn.length === 2 ? fn[1] : null;
    if (name !== null && typeof name === 'object' && 'sym' in name) {
      const offsets = (name as { sourceOffsets?: [number, number] })
        .sourceOffsets;
      const verbatim = offsets !== undefined && source[offsets[0]] === '`';
      const system = ce.contextStack[0]?.lexicalScope.bindings;
      const canonical = canonicalLibraryName(name.sym);
      if (!verbatim && canonical !== undefined && !system?.has(name.sym))
        name.sym = canonical;
      return;
    }
    for (const item of fn) resolveQualifiedNames(item, source, ce);
    return;
  }
  if ('dict' in node)
    for (const value of Object.values(node.dict as Record<string, unknown>))
      resolveQualifiedNames(value as MathJsonExpression, source, ce);
}

/**
 * The `defined` callback of `documentBindings()`: true when the engine `ce`
 * or the standard library binds `name` outside the program.
 */
export function definedOutsideProgram(
  ce: ComputeEngine
): (name: string) => boolean {
  return (name) =>
    ce.lookupDefinition(name) !== undefined ||
    canonicalLibraryName(name) !== undefined;
}

/**
 * The names that `resolver` lists for `from specifier import all`, or
 * `undefined` when it does not list them.
 */
export function namesOfSource(
  resolver: ImportResolver | undefined,
  specifier: string
): readonly string[] | undefined {
  try {
    const found = resolver?.({ specifier, name: '*', all: true });
    return found !== undefined && 'names' in found ? found.names : undefined;
  } catch {
    // The binding of the import asks again, and reports the failure.
    return undefined;
  }
}

/**
 * The `exportedNames` callback of `documentBindings()`: the names that
 * `resolver` lists for `from specifier import all`, and none when it does not
 * list them.
 */
export function exportedNames(
  resolver: ImportResolver | undefined
): (specifier: string) => readonly string[] {
  return (specifier) => namesOfSource(resolver, specifier) ?? [];
}

/**
 * The operators of a compound unit (`km/min`, `m/s^2`, `sqrt(Hz)`), as the
 * unit decoder of `library/units.ts` reads them.
 */
const UNIT_ALGEBRA: ReadonlySet<string> = new Set([
  'Multiply',
  'Divide',
  'Power',
  'Sqrt',
  'Root',
]);

/** Whether the source has a `⋅` between two operands of the product `node`. The
 * text between them can also hold comments and the parentheses of a group, so
 * it is read as tokens. */
function isWrittenWithUnitDot(
  node: MathJsonExpression,
  source: string
): boolean {
  const spans = operands(node).map((x) =>
    x !== null && typeof x === 'object' && 'sourceOffsets' in x
      ? x.sourceOffsets
      : undefined
  );
  return spans.some((span, i) => {
    const next = spans[i + 1];
    if (!span || !next) return false;
    const gap = source.slice(span[1], next[0]);
    return (
      gap.includes(UNIT_DOT) && tokenize(gap).some((t) => t.text === UNIT_DOT)
    );
  });
}

/** The library name of a qualified callee `Module(name)`, if `node` is one. */
function qualifiedCallee(node: unknown): string | undefined {
  if (node === null || typeof node !== 'object' || !('fn' in node))
    return undefined;
  const fn = node.fn as unknown[];
  if (fn[0] !== 'Module' || fn.length !== 2) return undefined;
  const name = fn[1];
  return name !== null && typeof name === 'object' && 'sym' in name
    ? (name.sym as string)
    : undefined;
}

/** The name and the value of a named argument `name: value`, if `node` is one. */
function namedArgument(
  node: unknown
): { name: string; args: MathJsonExpression[] } | undefined {
  if (node === null || typeof node !== 'object' || !('fn' in node))
    return undefined;
  const fn = node.fn as unknown[];
  if (fn[0] !== 'NamedArgument' || fn.length !== 3) return undefined;
  const name = fn[1];
  return name !== null && typeof name === 'object' && 'str' in name
    ? { name: name.str as string, args: fn as MathJsonExpression[] }
    : undefined;
}

/**
 * The names of the variants that the `type` statements of `ast` declare:
 * `["DeclareSumType", name, ["Tuple", "variant", payload], …]`. A type
 * belongs to the scope of its program, so a variant constructor named like a
 * library function (`program`) shadows the spelling in the whole program, as
 * a nominal type's constructor does.
 */
function sumTypeVariantNames(ast: MathJsonExpression): Set<string> {
  const names = new Set<string>();
  const visit = (node: MathJsonExpression): void => {
    const head = operator(node);
    if (head === '') return;
    if (head === 'DeclareSumType') {
      for (const variant of operands(node).slice(1)) {
        if (operator(variant) !== 'Tuple') continue;
        const name = stringValue(operands(variant)[0] ?? null);
        if (name !== null) names.add(name);
      }
      return;
    }
    for (const op of operands(node)) visit(op);
  };
  visit(ast);
  return names;
}

/**
 * Whether the binding of `group` is the program's own definition of a library
 * name: one that the program makes, or, for a free name, one that an earlier
 * program made on the engine `ce`. A type and a protocol keep their names,
 * which only type text reads, and so does a name of one letter (`N`, `D`).
 *
 * A library constant (`Pi`, `True`) counts in a nested scope only: a binding of
 * it at the top level is an error, which the engine reports for the name.
 */
export function ownsLibraryName(
  ce: ComputeEngine,
  group: Pick<BindingGroup, 'name' | 'kind' | 'topLevel'>
): boolean {
  const { name, kind } = group;
  if (kind === 'type' || UNBINDABLE.has(name) || !/^[A-Z]./.test(name))
    return false;
  const def = ce.contextStack[0]?.lexicalScope.bindings.get(name);
  if (def === undefined) return false;
  if (kind === 'free')
    return ce.lookupDefinition(programName(name)) !== undefined;
  return 'operator' in def || group.topLevel !== true;
}

/** The names that a program cannot bind: the operator of a qualified name, and
 * the absence markers. The engine reports a binding of them. */
const UNBINDABLE: ReadonlySet<string> = new Set([
  'Module',
  'Nothing',
  'Missing',
]);

/**
 * The function that tells whether a binding of the program `ast` is its own
 * definition of a library name ({@link ownsLibraryName}). A variant of a sum
 * type of the program is not a binding: its name keeps the constructor.
 */
export function programOwnership(
  ce: ComputeEngine,
  ast: MathJsonExpression
): (group: Pick<BindingGroup, 'name' | 'kind' | 'topLevel'>) => boolean {
  const variants = sumTypeVariantNames(ast);
  return (group) =>
    !(group.kind === 'free' && variants.has(group.name)) &&
    ownsLibraryName(ce, group);
}

/** Whether `name` is a function of a library that no earlier program defined
 * for itself: a definition in math style of it (`Sin(x) := 5`) is refused. */
export function isUnownedLibraryFunction(
  ce: ComputeEngine,
  name: string
): boolean {
  return (
    ce._isLibraryFunction(name) &&
    ce.lookupDefinition(programName(name)) === undefined
  );
}

/**
 * Rewrite, in place, every free occurrence of a standard-library spelling
 * in `ast` to the library name it stands for, except a unit symbol in the
 * unit operand of a unit function (`UNIT_OPERANDS`). `source` is the text `ast`
 * was parsed from (the occurrence spans index into it), `ce` the engine the
 * program will run on (its bindings shadow the library). Returns `ast`.
 */
export function resolveLibraryNames(
  ast: MathJsonExpression,
  source: string,
  ce: ComputeEngine,
  resolver: ImportResolver | undefined = ce.importResolver
): MathJsonExpression {
  resolveQualifiedNames(ast, source, ce);
  const members = protocolFunctionMembers(ast);
  const groups = documentBindings(ast, source, {
    binderSites: (node, isBound, declarationOf) =>
      binderSitesOf(ce, node, source, members, isBound, declarationOf),
    // The rules of the interpreter: a `let` binds its name in its whole
    // block, so a function body above the statement names the variable.
    engineRules: { defined: definedOutsideProgram(ce) },
    exportedNames: exportedNames(resolver),
  });

  // The occurrences to rewrite, keyed by the start offset AND the name of the
  // written occurrence: one span is one occurrence (the walker dedups), and
  // the name tells a call head from a symbol node that could share its
  // start offset.
  const targets = new Map<string, string>();
  const keyOf = (start: number, name: string): string => `${start}:${name}`;
  // The call heads that name a unit function of the library: a free
  // occurrence of its MathJSON name, or a rewritten spelling (below). A
  // program binding of the name (`let Quantity = …`) is not free, and an
  // engine binding (a previous cell's `let`, a host declaration) shadows it.
  const unitHeads = new Set<string>();
  const byHeads = new Set<number>();
  let keyCount = 0;
  const unitFunction = (name: string): boolean =>
    UNIT_OPERANDS.has(name) && !shadowsLibraryName(ce, name);
  const variants = sumTypeVariantNames(ast);
  const owns = programOwnership(ce, ast);
  for (const group of groups) {
    if (owns(group))
      for (const occurrence of group.occurrences)
        targets.set(
          keyOf(occurrence.start, group.name),
          programName(group.name)
        );
    if (group.kind !== 'free') continue;
    if (variants.has(group.name)) continue;
    if (group.name === 'By' && !shadowsLibraryName(ce, 'By'))
      for (const occurrence of group.occurrences) byHeads.add(occurrence.start);
    if (unitFunction(group.name)) {
      const memberFrom = members.get(group.name)?.from;
      for (const occurrence of group.occurrences)
        if (memberFrom === undefined || occurrence.start < memberFrom)
          unitHeads.add(keyOf(occurrence.start, group.name));
    }
    const canonical = canonicalLibraryName(group.name);
    if (canonical === undefined) continue;
    // An engine binding of the written name — a previous cell's `let`, a
    // host declaration, a lowercase library value such as `e` or a unit —
    // shadows the spelling.
    if (ce.lookupDefinition(group.name) !== undefined) continue;
    const memberFrom = members.get(group.name)?.from;
    for (const occurrence of group.occurrences) {
      // The verbatim form names the raw symbol.
      if (source[occurrence.start] === '`') continue;
      // The target of an assignment that no `let` of the program declares
      // keeps its name, so that the interpreter reports
      // `assignment-to-undeclared-variable` for the name as written.
      if (occurrence.role === 'write') continue;
      // A protocol function member of this program declared above the
      // occurrence shadows the spelling.
      if (memberFrom !== undefined && occurrence.start >= memberFrom) continue;
      const key = keyOf(occurrence.start, group.name);
      targets.set(key, canonical);
      if (unitFunction(canonical))
        unitHeads.add(keyOf(occurrence.start, group.name));
    }
  }
  if (
    targets.size === 0 &&
    unitHeads.size === 0 &&
    !source.includes('::') &&
    !source.includes(']') &&
    !source.includes('|>') &&
    !source.includes(UNIT_DOT)
  )
    return ast;

  const offsetsOf = (node: object): [number, number] | undefined =>
    (node as { sourceOffsets?: [number, number] }).sourceOffsets;

  // Expand only within the unit slots of library calls. A verbatim
  // name keeps its meaning. A compound alias must
  // remain a single subtree even under a power or in a denominator.
  const unitArgument = (value: MathJsonExpression): MathJsonExpression => {
    if (typeof value !== 'object' || value === null) return value;
    const offsets = offsetsOf(value);
    if (!offsets) return value;
    if ('str' in value) {
      const text = value.str.trim();
      const str = text.replace(/[^*\u22C5/^()]+/g, (part) =>
        unitSpelling(part.trim(), part !== text)
      );
      return str === text ? value : { ...value, str };
    }
    if (
      'sym' in value &&
      source[offsets[0]] !== '`' &&
      Object.hasOwn(UNIT_ALIASES, value.sym)
    ) {
      const unit = parseUnitDSL(UNIT_ALIASES[value.sym]);
      if (typeof unit === 'string') return { ...value, sym: unit };
      if (unit) return { fn: unit, sourceOffsets: offsets };
    }
    return value;
  };

  /** The engine name of the capture `marked` of a pattern (`_name`, or
   * `___name` for `...name`, whose range includes the dots), when the program
   * owns its name. */
  const captureName = (
    marked: string,
    offsets: [number, number] | undefined
  ): string | undefined => {
    const [, underscores, name] = /^(_+)(.+)$/.exec(marked) ?? [];
    if (name === undefined || offsets === undefined) return undefined;
    // The range ends at the end of the name, written plainly or verbatim.
    const quote = source[offsets[1] - 1] === '`' ? 1 : 0;
    const start = offsets[1] - name.length - 2 * quote;
    return targets.get(keyOf(start, name)) === programName(name)
      ? underscores + programName(name)
      : undefined;
  };

  // `inUnit` is true in a unit operand (`UNIT_OPERANDS`) and in the unit
  // algebra below it (`UNIT_ALGEBRA`). There a symbol that names a unit
  // keeps its name: `min` in `quantity(121, min)` is the minute, not `Min`.
  const rewrite = (node: MathJsonExpression | null, inUnit = false): void => {
    if (node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      // A bare array is the `["head", …]` form without metadata; the parser
      // never produces one, but a LaTeX island can. Nothing in it carries
      // offsets, so nothing in it is a target; still descend for nested
      // object nodes.
      for (const item of node) rewrite(item as MathJsonExpression);
      return;
    }
    const offsets = offsetsOf(node);
    if ('sym' in node) {
      const capture = captureName(node.sym, offsets);
      if (capture !== undefined) {
        node.sym = capture;
        return;
      }
      const canonical =
        offsets === undefined
          ? undefined
          : targets.get(keyOf(offsets[0], node.sym));
      if (
        canonical !== undefined &&
        !(inUnit && getUnitDimension(node.sym) !== null)
      )
        node.sym = canonical;
      return;
    }
    if ('fn' in node) {
      const fn = node.fn as (MathJsonExpression | string)[];
      const head = fn[0];
      if (typeof head === 'string') {
        const canonical =
          offsets === undefined || startsWithOperand(node)
            ? undefined
            : targets.get(keyOf(offsets[0], head));
        const name = canonical ?? captureName(head, offsets);
        if (name !== undefined) fn[0] = name;
      } else rewrite(head);
      const op = typeof fn[0] === 'string' ? fn[0] : undefined;
      // The parser reads `u⋅v` in a call by the name of the callee. When the
      // name is not the library function (`quantity` is a function of the
      // program, or a method), `u⋅v` could mean the inner product.
      if (op === 'Multiply' && !inUnit && isWrittenWithUnitDot(node, source)) {
        fn.splice(
          0,
          fn.length,
          'Error',
          { str: 'unexpected-symbol' },
          { str: UNIT_DOT }
        );
        return;
      }
      // The items of an import are the names in the source and in the program:
      // `bindProgramImports()` binds the engine names.
      if (op === 'Import') return;
      // The unit operands of a call of a unit function: `quantity(…)`, or
      // the qualified `std::quantity(…)`, which is `Apply(Module(Quantity),
      // …)` (`resolveQualifiedNames()` gave the module its library name).
      // `first` is the index of the first argument.
      let unitOperands: UnitOperands | undefined;
      let first = 1;
      if (
        typeof head === 'string' &&
        offsets !== undefined &&
        unitHeads.has(keyOf(offsets[0], head))
      )
        unitOperands = UNIT_OPERANDS.get(fn[0] as string);
      else if (op === 'Apply') {
        const callee = qualifiedCallee(fn[1]);
        if (callee !== undefined) {
          unitOperands = UNIT_OPERANDS.get(callee);
          first = 2;
        }
      }
      const algebra = inUnit && op !== undefined && UNIT_ALGEBRA.has(op);
      for (let i = 1; i < fn.length; i++) {
        const named =
          unitOperands && i >= first ? namedArgument(fn[i]) : undefined;
        // A string literal stage of a pipe is a unit (`q |> "second"`), read
        // as the string unit operand of `unitConvert`.
        const pipeUnit =
          op === 'Pipe' &&
          i === 2 &&
          fn.length === 3 &&
          typeof fn[2] === 'object' &&
          fn[2] !== null &&
          'str' in fn[2];
        const inSlot = named
          ? named.name === unitOperands?.name
          : unitOperands && i >= first
            ? unitOperands.positions.includes(i - first + 1)
            : pipeUnit ||
              (algebra && (i === 1 || (op !== 'Power' && op !== 'Root')));
        const args = named?.args ?? fn;
        const index = named ? 2 : i;
        if (inSlot) {
          const expanded = unitArgument(args[index]);
          if (expanded !== args[index]) {
            args[index] = expanded;
            continue;
          }
        }
        const before = keyCount;
        rewrite(args[index], inSlot);
        // Resolve by binding before introducing a key scope. In a call
        // of a user-defined by, a slot belongs to the surrounding pipe
        // or selector. A library ordering binds each key separately.
        if (
          op === 'By' &&
          (head !== op || byHeads.has(offsets?.[0] ?? -1)) &&
          operator(args[index]) !== 'Function' &&
          mentionsWildcard(
            args[index],
            undefined,
            (slot) => symbol(slot) === '_'
          )
        ) {
          args[index] = { fn: ['Function', args[index]] };
          keyCount++;
        }
        if (
          (op === 'At' || (op === 'ReplaceAt' && i < fn.length - 1)) &&
          i > 1 &&
          before !== keyCount
        ) {
          // The parser provisionally gave the selector all free slots.
          const body = selectorBody(args[index]);
          if (body && !mentionsWildcard(body)) args[index] = body;
        }
      }
      // The parser flattens m[i][j] into the same positional write as
      // m[i,j]. A computed i in the first spelling must still be scalar.
      // Guard it at resolution, when the raw parser tree is no longer
      // needed by the editor. Ordinary numeric positions fold away.
      if (op === 'Assign' || op === 'AddTo') {
        const path = fn[op === 'Assign' ? 2 : 1];
        if (
          typeof path === 'object' &&
          'fn' in path &&
          path.fn[0] === (op === 'Assign' ? 'ReplaceAt' : 'At')
        ) {
          const args = path.fn;
          // The list that `ReplaceAt` reads has no offsets: the source has one
          // name for it and for the target, `xs` in `xs[i] = v`.
          const list = args[1];
          const target = symbol(fn[1] as MathJsonExpression);
          if (
            op === 'Assign' &&
            target !== null &&
            typeof list === 'object' &&
            'sym' in list &&
            offsetsOf(list) === undefined &&
            programName(list.sym) === target
          )
            list.sym = target;
          let prefix = false;
          for (let j = args.length - (op === 'Assign' ? 3 : 2); j >= 2; j--) {
            const left = args[j];
            if (endsInnerBracket(left)) prefix = true;
            if (
              prefix &&
              !isNumberExpression(left) &&
              operator(left) !== '_ScalarIndex'
            )
              args[j] = {
                fn: ['_ScalarIndex', left],
                sourceOffsets:
                  typeof left === 'object' ? offsetsOf(left) : undefined,
              };
          }
        }
      }
      return;
    }
    if ('dict' in node) {
      for (const value of Object.values(node.dict as Record<string, unknown>))
        rewrite(value as MathJsonExpression);
    }
  };
  rewrite(ast);
  return ast;
}
