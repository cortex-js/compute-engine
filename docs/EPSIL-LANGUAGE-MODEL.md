# Epsil and Expression Language Model

**Status:** normative internal reference for implemented language lowering.

The parser is a surface-to-MathJSON lowering layer. It does not own a parallel
runtime semantics: Epsil/Cortex constructs lower to engine operators, and the
engine operators remain the semantic source of truth.

## Rule stages

An infix arrow at the root of a pipe stage or directly in its list lowers
to a qualified `Rule` call. This keeps the pattern held even when the scope
binds `Rule`. An explicit call follows ordinary name resolution.
A known rule stage lowers to `ReplaceAll` before evaluation. A whole name
supplies its value in both forms. Wrap that name or a preceding pipe in
`Evaluate` when lowering a stage. Keep every other target as written.
Use the declared result of a stage producer before narrowing its body.
A dynamic stage reads its input first and uses the resulting value as the
prepared target if the stage returns rules. Both paths use the same ordered
replacement traversal and the same guard and wildcard semantics.

## Predicate and set selectors

Adjacent brackets lower to `At`. A free `_` inside a compound selector
introduces a unary `Function` before lowering the enclosing pipe. An
unadorned `_` does the same unless the pipe supplies it. An explicit
`At` call introduces no binder. Preserve that distinction when formatting.

A predicate on a known sequence or set lowers to `Filter`. A set selector
evaluates once before the membership test is built. When the source or the
selector is undecided, `At` dispatches on its value. A predicate or set
retains one level for later comma selectors. For assignments the same selectors
identify destinations in a mutable list or matrix.

## Orderings, spans and typed stages

`By` holds its keys and yields an `expression<By>`. Each key has its
own slot. A nested reversal changes direction while the final tie-breaker
remains input position. A bracket span uses the internal `_IndexSpan`
marker. Resolve bounds once against each dimension, leaving ordinary
complete ranges as ranges. Lists of field names project records in key order.

Pipe dispatch also accepts sets, dictionary lookups, orderings, compatible
units and nonempty containers of unary functions. The latter share one
prepared input and visit branches serially. A lookup preserves missing
positions. Function stages retain their own whole-input and element rules.

## Writes through selections

`Assign(xs, ReplaceAt(xs, positions…, value))` and
`AddTo(At(xs, positions…), value)` capture destinations before the value.
Retained dimensions give the replacement shape. Commit a single validated
copy and detect intervening stores in the same activation, even when the
stored object is identical. A parallel positional update validates the
whole contribution shape before emitting scalar reductions. Predicates
and sets would read the accumulator and are refused.

## Quantity literals

In an expression, a number followed by horizontal space and a unit
lowers to a qualified call. For example, `36 km/h` and
`std::quantity(36, "km/h")` have the same raw MathJSON up to source
locations. The synthetic callee has an empty span at the start of the
unit. The number and unit string have their own spans. Unit names
introduce no references to bindings.

A leading minus on a temperature literal belongs to its magnitude.
For example, `-10 degC` lowers to `std::quantity(-10, "degC")`.
Subtraction between readings retains its sign on the entire operand
so the engine can distinguish a difference from an absolute sum.

The parser determines the span from tokens alone, then checks each
name against the alias table and engine unit registry. A newline or comment cannot
introduce a unit. Word operators and clause keywords keep their roles.
The [literal grammar](../src/epsil/docs/syntax.md) allows one denominator
factor. The unit string parser groups everything after the first slash,
so a second division or multiplication there would be ambiguous.
Use `quantity` with a string for more complex units. Write `2 inches`
or `quantity(2, "in")` for inches, since `in` is the membership operator.

The dot `⋅` (U+22C5) that the printed form writes between two units is read
as `*` inside a literal, and in the unit operand of a call written with the
name of a unit function (`quantity(3/2, N⋅m/K)`). Elsewhere it is an error,
because `u⋅v` could mean the inner product of two vectors. `isUnitDot()` in
`src/epsil/unit-literal.ts` decides from the tokens alone. When the callee is
not the library function (a function of the program named `quantity`, or a
method), library name resolution replaces the product with an
`unexpected-symbol` error. The dot is not read in a pipe stage written
with names, but it is in a unit string (`q |> "N⋅m"`, `parseUnitDSL()`).

The parser normalizes each unit symbol to NFC and expands the input names
in `src/compute-engine/numerics/unit-aliases.ts`, shared with LaTeX.
A compound alias used as a factor is grouped before applying the outer
operators. For example, `1 mph^2` lowers with the string `"(mi/h)^2"`.
Library name resolution also expands free aliases and literal strings in
the unit arguments of `Quantity`, `UnitConvert`, `IsCompatibleUnit` and
`UnitDimension`. Bound and verbatim symbols keep their names. The core
MathJSON registry and string parser remain independent of input aliases.
The temperature interval spellings are also recognized in MathJSON unit
operands, where they resolve to `deltaK` or `deltaF`.

The formatter preserves the literal and its internal spacing. The
serializer writes the qualified call. Neither depends on the names in
scope or attempts to reconstruct a literal from a simplified quantity.

## Functions and arguments

Typed function literals encode parameter and return annotations in the
`Function` node. Parameter names written in a function type are descriptive;
when declaration syntax uses such an annotation as a binder, the parser
explicitly lambda-lifts those names and checks that they match the body.

Generic definitions use `<...>` or a trailing `where` clause as documented;
one declaration cannot introduce the same variables at both sites.

A parameter with a default value (`k: number = 2`, `k = 2`) lowers to the
`Function` operand `["Optional", param, default]`, where `param` is the
symbol or the `Typed` annotation. Every parameter list accepts the spelling:
`function f(x: number, k: number = 2) -> number { … }`, `f(x, k = 2) = …`,
`hold f(e, k = 2) = …`, and the anonymous `(x, k = 2) => …` and
`(x, k: number = 2) => …`. In the anonymous form the group is parsed as an
expression before the arrow is seen, so an untyped `k = 2` arrives as
`Equal` and is read back as a default only when its operator token is `=`
(not `==`). The default is one of: a number literal with an optional sign, a
string without interpolation, `true`, `false`, a symbol, `[]` (lowered to
`["List"]`) or `{}` (lowered to `["Dictionary"]`).
The parser refuses, with `default-value-invalid`, any other expression, a
default that names a parameter of the same list, `Nothing`, `Missing`, a
default on a `bind` parameter, and a default in a parameter list that has a
literal parameter (a clause of a multi-clause function). Parameters with a
default come after the required ones; the engine checks the order, the
type of the default, and the rules of the
[default-values design](plans/2026-10-31-parameter-default-values.md). The
engine completes a call at canonicalization, so `f(3)` and `f(3, 2)` are one
expression.

A parameter of a protocol requirement can have a default too
(`function stroke(self: Self, color: string, width: real = 1) -> Self`):
the requirement owns it, the dispatcher fills it when the call is
evaluated, and every implementation takes the full parameter list (`docs/TYPE_SYSTEM_ROADMAP.md`, "Signature
matching"). A requirement refuses an optional parameter without a default,
and a default on a parameter whose type mentions `Self`, with
`invalid-protocol-declaration`.

Limits of v1: a multi-clause function cannot have a default in any clause
(the engine refuses the second clause, "a default value in an overloaded
signature is not supported yet"). When a definition has an effect specifier
or a type-parameter clause, its signature marker lists a defaulted parameter
with its type only (`k: number`): the type language admits a default only in
a top-level signature, and the `Optional` operand carries the default.

The formatter and `serializeEpsil()` print a default back after the
parameter (`k: number = 2`, `xs = []`, `d = {}`); `{}` in that position is
the empty dictionary.

A shorthand dictionary entry `{color}` lowers to the same pair as
`{color: color}`. The key is a string and the value is a reference.
A computed entry `{[k]: v}` lowers to a spread of
`DictionaryFrom(List(Tuple(k, v)))`. It evaluates the key and value in
order and follows the existing dictionary merge rules. A comprehension
already evaluates its key expression, as in `{k: v for (k, v) in pairs}`.

Named call arguments lower to a normalized positional call after the callee's
parameter names are known. Unknown or ambiguous parameter names are errors;
overload resolution cannot discard names before the mapping is complete.

The canonical form of a `Program` canonicalizes its function statements in
source order, before the statements that run. A function between two clauses of
a function that it calls is canonicalized again when every function statement is
installed, so that the call is checked against all the clauses; so is a later
function that calls it (`callersBetweenClauses()`,
`library/control-structures.ts`). A new declaration starts a fresh family.
Earlier callers keep the family they used, as described in
[Program bindings](SCOPING-MODEL.md#program-bindings). A body that has no error and
that calls a function defined later is not canonicalized again (CE-4132).

## Pattern matching

Surface `match` lowers to `Match` and ordered `MatchCase` nodes. Surface
`if let pattern = subject { … } else { … }` lowers to a two-case `Match` whose
final case is the wildcard (its body is `Missing` when there is no `else`); it
has no head of its own, and the serializer spells that shape back as `if let`.
Surface `while let pattern = subject { … }` is the loop form of the same shape:
it lowers to `Loop(Match(subject, MatchCase(pattern, body), MatchCase(_,
Break())))`, and the serializer spells that shape back as `while let`.
Matching is total and first-match. Literal, type, tuple/record, constructor, wildcard, pin,
and binding patterns all use the engine classification ladder. Alternatives
are binding-free. Pattern bindings are in scope for the guard and body.
A pin (`= expr`, also accepted as `== expr`) reads the enclosing scope.
Membership patterns use an `Element` guard. Anonymous type and membership
patterns use distinct internal captures, which the serializer folds back
into the pattern. Bare range patterns retain the inclusive real interval
test. Membership in a range uses the ordinary discrete range value.

Type patterns lower to `MatchesType`, so first-class types and match do not
diverge. Error values propagate through ordinary applications but `match` is a
sanctioned recovery boundary that can inspect an error explicitly.

## Parallel loops and compound assignment

`parallel for x in xs { body }` lowers to `["ParallelLoop", body, ["Element",
x, xs]]`, and the comprehension `[e parallel for x in xs, …]` to
`["ParallelComprehension", e, …clauses]`; only the first clause can be
parallel. `parallel` is a contextual keyword, read only before `for`. The
heads are separate from `Loop` and `Comprehension`, so a handler of `Loop`
that does not know the rules below fails closed on them.

`t += e` lowers to `["AddTo", t, e]`, where `t` is a symbol or an `At` form
(`L[i] += e` → `["AddTo", ["At", "L", "i"], "e"]`). Outside a parallel loop
it is `Assign(t, Add(t, e))`, or `Assign(L, ReplaceAt(L, i, Add(At(L, i),
e)))`, with each position evaluated once. `t -= e` lowers to
`["AddTo", t, ["Negate", e]]`, so it follows every rule of `+=`; the
serializer prints that form as `t -= e`.

The static checks (`src/epsil/parallel-checks.ts`) make the result of a
parallel loop independent of the order of its passes: the body changes an
outer variable only with `+=` (`parallel-outer-write`), does not read such an
accumulator by name (`parallel-accumulator-read`), has no effect other than
`random` (`parallel-effect`), and does not leave the loop (`parallel-exit`); a
parallel comprehension changes no outer variable
(`parallel-comprehension-write`). A static check cannot find every read of an
accumulator (a called function, `parse("s")`, host code). A read of an
accumulator in a pass gives an unspecified value, as in OpenMP and as in the
caveats of compiled code: the interpreter does not check such a read, and
gives the value that the passes, run in order, give. The interpreter runs the passes in order; inside a `WithRandomSeed` frame each pass
draws from its own frame (`docs/RANDOMNESS-MODEL.md` §3, "Pass frames of a
parallel loop"), so the values do not depend on how the passes are split. A
parallel comprehension is evaluated at once to a `List`; it is not a lazy view.
The JavaScript target lowers the heads to `Loop`, `Comprehension` and
`Assign` (`compilation/parallel-lowering.ts`) and gives the interpreted values,
also for a pass that reads an accumulator: its passes run in order too. It
lowers only a node bound to the library definition, so a call of a user
function named `AddTo` stays a call. The other targets decline the heads; a
target that runs the passes in parallel will decline a pass that reads an
accumulator. Design:
`docs/plans/2026-11-07-ce1093-parallel-for.md`.

## Conditional and error values

`When(value, condition)` represents one conditional value. `Which`/`If`
select among alternatives and are lazy in unselected arms. The LaTeX parser
reads a restriction `e\{c\}` and a `where` condition as the single-branch
`If(c, e)`, which has the value of `When(e, c)`, and the type of `e`.
Arithmetic may
thread `When` values while preserving their guards. Producers such as `Solve`
may return guarded results rather than asserting a formula outside its domain.

Error values propagate through ordinary function application and the pipe.
Control-flow heads and explicit pattern matching may consume them. A program
constructs one with `RuntimeError(code)`, a valid application typed `never`
that evaluates to `Error(code)`; a written `Error(…)` is a static diagnostic
node and invalidates the expression around it. Host throws
are reserved for API misuse, cancellation, or compiled runtime failures where
the target cannot represent the boxed error value.

The full error model — the `Error`/`NaN`/`Missing`/inert channel taxonomy,
the decision procedure for wrong input, propagation rules, and what a
signature's result type does and does not promise — is in
`docs/ERROR-MODEL.md`.

## Ellipsis and interpretation

Surface ellipsis that denotes a mathematical continuation lowers to the
explicit `Interpret` operator. It is not inferred from arbitrary punctuation
after parsing. Unimplemented interpretations remain inert instead of guessing
a sequence rule.

## Equality surfaces

- `Same` / `===` evaluates operands once in order and compares adjacent
  values structurally. Lists compare as whole values. After `let a = 1`,
  `a === 1` is true. Parameters and loop variables follow the same rule.
- `IsSame` / `isSame(a, b)` compares the supplied expressions before
  canonicalization. As in `Hold`, `evaluate` inserts a value and
  `ReleaseHold` splices one quotation layer without running the contents.
  These escapes also work inside a larger expression.
  Symbols and function names are compared by name, not by definition
  (`sameWritten()`): when `x` has no value, `isSame(evaluate(x), x)` is true.
  A function, a dictionary or a quantity as written is the same as its value,
  although the value has another structure: `isSame(evaluate(5 cm), 5 cm)` is
  true. Two expressions as written are compared with no such rule:
  `isSame(t => t + 1, t => do { t + 1 })` is false.
  Two function values that read different locals of the calls that made them
  are different.
  Only this comparison warns about a variable with a value
  (`same-of-variable`). For example, `isSame(a, 1)` compares the name `a`
  to a number, even inside a function with parameter `a`.
- `Equal` / `==` is cheap arithmetic equality and stays inert when undecided.
- `ApproxEqual` / `~=` / `≈` is `Chop(a - b) = 0` at the engine's tolerance.
  Lists and tuples compare as whole values. `NotApproxEqual` / `!~=` / `≉`
  is its negation, applied to each adjacent pair of a chain. No other operator
  or compiler pass uses this comparison
  (`docs/plans/2026-12-23-epsil-approximate-equality.md`).
- `IdenticallyEqual` is the free-variable prover and is three-valued.

The host method `lhs.isSame(rhs)` compares the nodes it receives. The
operator determines whether those nodes represent expressions or values.

## Imports and exports

`import` and `export` lower to two declaration operators of `Program`, both
held, of type `nothing` and value `Nothing`
(`parseImportStatement()`, `parseExportStatement()` in
`src/epsil/parser.ts`):

| Source                         | MathJSON                                      |
| ------------------------------ | --------------------------------------------- |
| `import a, b as c`             | `["Import", "Nothing", "a", ["Tuple", "b", "c"]]` |
| `import (a, b,)`               | `["Import", "Nothing", "a", "b"]`             |
| `from "./g.epsil" import area` | `["Import", {str: "./g.epsil"}, "area"]`      |
| `from "./g.epsil" import all`  | `["Import", {str: "./g.epsil"}, "All"]`       |
| `import All`                   | `["Import", "Nothing", ["Tuple", "All", "All"]]` |
| `import "logo" as logo`        | `["Import", {str: "logo"}, ["Tuple", "default", "logo", "Whole"]]` |
| `export a, b as c`             | `["Export", "a", ["Tuple", "b", "c"]]`        |
| `export const k = 5`           | the `Declare` of `k`, then `["Export", "k"]`  |

- An import item is `name` or `["Tuple", name, local]`; an export item is
  `local` or `["Tuple", local, public]`. The source of an import is a string
  or `Nothing` (the host). The symbol `All` as an item is `import all`; a
  name `All` is always the pair, so the two do not collide.
- `import "<specifier>" as <local>` imports the source as a whole. It is the
  same import as `from "<specifier>" import default as <local>`; its item
  `["Tuple", "default", local, "Whole"]` keeps the spelling for the
  serializer, and the engine accepts it only with a string source. A reader
  of the first two names sees the `default` import. `as` is required
  (`literal-expected`).
- The prefix form `export <declaration>` lowers to the declaration, followed
  by an `Export` of the names that it binds: the name of a `DefineFunction`,
  or the names of a `Declare`, `_` excepted in a destructuring pattern. Both
  statements carry the source range from `export` to the end of the
  declaration, and a doc comment before `export` documents the declaration.
  The parser accepts `const`, `let` and every spelling of a function
  definition after `export`; the engine refuses an export of a variable
  (`invalid-export`).
- `export type` and `export protocol` lower to the declaration followed by
  `["Export", name]`; a sum type exports only its type name. `export`
  before a conformance (`export type T is P {…}`) is the parse diagnostic
  `invalid-export`, and the conformance is lowered as if the prefix were
  absent.
- `import` and `export` are active words; the verbatim form (`` `import` ``)
  names a symbol. `from` heads a statement only at the start of a statement
  and before a string on the same line; `as` only between two names of a
  list (in a list without parentheses, an `as` on a new line starts the next
  statement); `all` only as the whole list of an `import`. Elsewhere the
  three are ordinary names.
- Parse diagnostics: `misplaced-import` and `misplaced-export` (not a direct
  statement of the program), `import-not-first` (an import after a statement
  that is not an import, a comment or a pragma), `import-all-without-from`,
  `invalid-import-specifier` (an interpolated or a multi-line string),
  `empty-import-list`, `empty-export-list`.
- `serializeEpsil()` and the formatter print an `Export` whose items are
  exactly the unrenamed names, in order, of the declaration it directly
  follows as the prefix form; every other `Export` prints as a list.
- `programInterface(source)` (`src/epsil/program-interface.ts`) reads the
  `Import` and `Export` statements of the parsed program, with no engine: an
  import is `{specifier?, specifierRange?, name, local, whole?, range}`
  (`name` and `local` are `"*"` for `import all`; `whole` is `true` for
  `import "…" as x`, whose `name` is `"default"`), an export
  `{local, name, range}`.

The engine side (`Import` and `Export` in
`src/compute-engine/library/control-structures.ts`): the canonical form of a
`Program` handles its `Import` statements before every other statement,
calling `ce.importResolver` with `{specifier?, name, whole?}` for each item
(for the item `All`, first `{specifier, name: '*', all: true}`, whose answer
`{names}` lists the names to request, each under its own local name), then
`ce.bindImport()` for each item when every item of the program has resolved:
a failed import binds nothing. Each `Export` item must name, in the scope of the program, a
constant or a function that the program declares at its top level (before or
after the `Export`), or an import view. A `Program` with an `Import` or
`Export` statement in error evaluates no statement, and its value is the
first such error: `unresolved-import` (no answer of the resolver, no own
binding of the name in the scope of the answer, or no resolver for an import
with no specifier; its arguments are the requested name, then the specifier
when there is one, then `'whole'` for `import "…" as x`), `import-conflict`
(two imports of one local name, a top-level declaration of the program with that name, or a binding of the
scope that is not a view), `unsupported-specifier` (a specifier when no
resolver is set), `unsupported-import-all` (the item `All` with no specifier,
or a resolver that does not answer `{names}`),
`invalid-export`, `duplicate-export`. The static check of an Epsil program
(`src/epsil/static-diagnostics.ts`) reports these at the item, and reports an
assignment to an imported name as `read-only-import` at the assignment. An
`import-conflict` with a declaration of the program is reported at the first
declaration of the name, with a note at the item. Outside a `Program`, or below
its top level, the statements are `misplaced-import` and `misplaced-export`.
A `Program` with an `Import` or an `Export` does not compile; it falls back
to the interpreter. The views themselves are in `docs/SCOPING-MODEL.md`,
"Import views".

### File modules

`createEpsilModuleSession(ce, host)` (`src/epsil/modules.ts`) loads the
files that a program imports. The host resolves a specifier, written in a
module or in the program, to a canonical identity, and reads the source of
an identity; the loader reads no file. `prepare(source, {url})` (or
`prepareAsync()`, with `host.readAsync()`) does, in order:

1. read each module that the program reaches, once per session;
2. check, with no Epsil code run: the parse of each module, a cycle
   (`import-cycle`), a specifier that the host refuses
   (`unsupported-specifier`, `missing-import-base`, `module-not-found`), a
   requested name that the module does not export (`import-not-exported`),
   and in a module a top-level `let` (`module-mutable-state`, rule M1);
3. run each module that the session has not run, its dependencies first,
   with `executeEpsil()` in a new scope whose parent is the system scope, as
   a contained run (M3), with every host capability denied (M4) and no host
   pragma. A statement that gives an error fails the module
   (`module-failed`, M6).

A problem is one diagnostic, at the first import item of the program that
leads to it, with a note for each module on the way. `failedImports` of the
preparation holds the range of each item that a problem prevents. A failed
module stays failed for the session. `resolveImport` of the preparation answers the imports of the
program from the scopes of the modules, and passes an import with no
specifier to the host's resolver.

A module keeps only constants, functions written as function literals, and
values with no function, array, object or lazy collection in them
(`module-mutable-state`, M5).

A name of a module (a binding of its scope, or a free name whose home is its
scope) is written in MathJSON as `["Module", name, id]` where the bare name
would read another binding, and a call of a function of a module as
`["Apply", ["Module", name, id], …]`. Read back on the engine that ran the
module, the form binds the name in the scope of the module; on another
engine it is the error `module-not-loaded`. The printed form (Epsil, LaTeX)
keeps the plain spelling. The design and the work that remains (the hosts)
are in `docs/plans/2026-12-10-ce2178-1-epsil-file-modules.md`.

## Open language work

Only approved and active implementation work belongs under `plans/`. Broader
Epsil language and tooling work belongs in `epsil/ROADMAP.md`; cross-cutting
engine work belongs in `ROADMAP.md`, not in completed execution plans.
