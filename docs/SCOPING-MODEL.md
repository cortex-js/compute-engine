# Scoping and Binding Model

**Status:** normative internal reference.

## Symbol identity

A symbol occurrence denotes a binding, not merely a name. Comparisons,
substitution, free-symbol analysis, closure capture, and dereference must use
the binding selected by the scope chain. Raw-name fallback is a compatibility
escape hatch, not the identity model.

A canonical call denotes its definition (`operatorDefinition`, or the value
definition of a head bound to a variable, such as a function made with
`DefineFunction`), not its name. A library rule (a canonical fold, a
simplification rule, a derivative table, a compiled lowering) is a fact
about the library operator, so it applies to a node only when the node is
bound to that operator. A test of `node.operator` against a name is a
pre-filter. The decision is `isLibraryOperator(node, name)`: the node's
operator definition is the definition of the name in the system scope (one
map read), or an extension or a copy of it that keeps the library handlers.
Two nodes are calls of the same operator when `sameOperator(a, b)`: the same
name and the same definition. Because the node's binding was selected where
the node was bound, the answer holds in every scope: a library call made
before a declaration of a user `Sqrt` stays a library call, and a call bound
to the user `Sqrt` is not a library call after the scope of the declaration
ends. The scope-based guard `shadowsLibraryName(ce, name)` answers for the
current scope, so it is used only before the node exists, and for a node
that has no definition (a non-canonical node), where `isLibraryOperator()`
uses it as its answer. A name that a caller-supplied library defines (the
constructor's `libraries` option) is not a library operator for these rules,
unless the caller passes `customLibrary: false`, as a compilation target
does to read the custom definition's own lowering (`library-shadowing.ts`).

A type computation does not use this fallback for a parameter of a function
literal, which has a value only in a call: with `n := [1, 2]`, the type of
`n ↦ n + 1` is `(n: unknown) -> number` (`bindingInContext()`,
`boxed-expression/binders.ts`). An evaluation of a body node taken out of the
literal, outside a call, still reads the name, except for an answer that an
earlier type computation of that node cached: a node that a type handler
evaluated (`Take(L, n + 1)` when its finiteness is read) can keep the symbolic
answer.

The MathJSON of an expression writes a binding by its name, which a reader
resolves in its own scope. A symbol or a call bound to the definition of its
name in the system scope (the standard library) is written
`["Module", name]`, and a call `["Apply", ["Module", name], …]`, when the
name reads another definition where the node is read back. The name is
read first in the local scopes of the `Function` and `Block` nodes of the
serialized expression that enclose the node, innermost first, each one for
its own bindings, and then in the current scope chain. So a function
literal made at the top level and serialized in a scope that declares `Pi`
writes its library `Pi` as `["Module", "Pi"]`. In a block where `Pi` is declared and assigned `3`, the `.json` of
`π²/6` is `["Divide", ["Power", ["Module", "Pi"], 2], 6]`, which boxes in the
block to 1.6449, not to `3²/6`; and
`["Function", ["Add", ["Module", "Pi"], "Pi"], "Pi"]` keeps the qualifier
when it is serialized at the top level, because its parameter `Pi` shadows
the library constant in its body. Elsewhere, the bare name is written. The
canonical form of `["Module", name]` is the symbol bound to the system-scope
definition; in a scope that shadows the name, it is a new symbol marked as
qualified, which the parameter repair of a function literal does not rebind
to the parameter (`hidesLibraryBinding()`, `markQualifiedName()`,
`library-shadowing.ts`; the `Module` operator, `library/core.ts`). The base of
the canonical form of `Exp(u)`, `ce.E`, is marked in the same way in every
scope: `Exp(ExponentialE)` in a function whose parameter is `ExponentialE` is
the constant to the power of the parameter. `subs()` and the walks of
`rewriteWithBinders()` do not replace a symbol that has the mark. Code that
finds a variable by its name must test `isQualifiedName()`, or rename the
variable first (`withVariableRenamed()`, `symbolic/solver-utils.ts`). A
qualified call `["Apply", ["Module", f], …]` is the plain call `[f, …]`
bound to the library definition of `f`, in every scope, and every rule of
the library operator applies to it. It is boxed before its arguments are
canonicalized, so a lazy operator receives its operands as written and a
binder (`Sum`) binds its own variable. Where `f` is not shadowed (the
lookup of a head, with the parameter shadows, gives the library
definition), the call is boxed by the normal route. Where `f` is shadowed
(`shadowsQualifiedName()`, `function-utils.ts`), it is boxed by
`ce._libraryCall()`: while the call is boxed, the engine holds its head
(`ce._qualifiedHead`), the lookup of the head and the binding of each node
of the name read the library definition, and the name tests of that boxing
see no shadow. The boxing of each operand clears the head first, so the
arguments are canonicalized in the current scope: an argument `max` reads
the variable `max`, and a call `Not(false)` of a user function `Not` inside
`std::Not(…)` stays a call of the user function. The canonical steps that
compare an operand with the call compare definitions, not names (see
"Symbol identity" above), so the fold `Not(Not(x)) = x` does not apply to
that operand. A call bound to the library keeps its binding (see "Callable
resolution"), and in a scope that shadows `f` it is written
`["Apply", ["Module", f], …]`, which boxes again to the same call. The
canonical form of its structural form is the library call again, also in
such a scope (`isLibraryCall()`, `library-shadowing.ts`). The canonical form
of every other structural call keeps the binding of the call too (see
"Callable resolution"). A
`Declare`, an `Assign` or a `DefineFunction` of `Module` defines nothing and
evaluates to the `module-binding` error, and a block does not hoist such a
`Declare`. The head `Module` always resolves to the operator of the system
scope (`lookupApplicable()`, `function-utils.ts`), whatever a parameter, a
block local, a binder index or the host binds, so no binding changes what
a qualified name reads. LaTeX has no spelling of the
qualifier: a parse of `\pi` in such a scope reads the local.

A name of a file module (a binding of the scope of the module, or a free name
whose home is that scope) is written `["Module", name, id]`, and a call of an
operator of the module, or whose head is a free name of the module, `["Apply",
["Module", name, id], …]`, where `id` is the canonical identity of the module,
as a string, and `name` is the name in the module: a definition imported under
another name (`import offset as c`) is written with its name in the module,
`offset`. The test is the one above, with the module scope in place of the
system scope: the name is read in the scopes of the serialized nodes and then in
the current scope chain, and the bare name is written only when the name is the
name in the module and the first scope that binds it to another definition, or
that is the module scope, is the module scope (an import view of the name binds
the definition of the module, so the importer writes the bare name)
(`moduleQualifier()`, `library-shadowing.ts`). The display (LaTeX) writes the
plain name. The loader of file modules registers each module scope after its run
(`src/compute-engine/module-registry.ts`). The canonical form of `["Module",
name, id]` is the symbol of `name` in the module scope, marked as qualified (a
copy of it, such as its structural form, is marked too), and is the error
`module-not-loaded` when the engine has no scope for `id`. A call with such a
callee, written or boxed before the call, boxes its arguments in the current
scope. A callee boxed before the call keeps the module scope of its own
definition, also when another session of the engine has since registered another
scope under `id`. It is bound to the operator of the module, and the structural
form of the call keeps that binding (`KEPT_BINDINGS`, `boxed-function.ts`); a
call of a constant of the module that holds a function stays an `Apply` of the
qualified symbol; a call of a name the module does not bind has the module scope
as the home of its free head. The evaluation of a call whose head is free
rebuilds it in the current scope, which loses that home (CE-2694).

### Free names

Boxing declares no name (`TYPE-SYSTEM.md`, "The type of a name with no
explicit type"). A name that has no definition when it is boxed is a **free
name**: a canonical symbol with no definition (`isFreeName()`,
`type-guards.ts`; `binding-unit.ts`). Its `valueDefinition` and
`operatorDefinition` are `undefined`, and `ce.lookupDefinition(name)` is
`undefined` until the name is declared. It keeps its name and its **home
scope**: the first scope up the chain that existed before the boxing and is
not `noAutoDeclare` (`freeNameHomeScope()`). The home scope also skips the
scope of a binder when the name is boxed in that scope after the binder was
canonicalized (by a `subs()` during its evaluation). The free name of the
body of a function literal has its home scope in the scope that the literal
is written in. A free name that an evaluation makes (the `q` of the value of
`D(q^2, q)`) has the home of the same name in the evaluated expression, or
else the nearest scope of the chain where the evaluation started. When a
function is called whose chain meets that chain only above the scope of the
caller (a function of a file module, or of a sibling scope), the home is the
scope of the function that the host made (`ce.createScope()`, or
`ce.pushScope()` with no argument; `UnitEnvironment.homeScopeOf()`). So a
function of a file module gives the free names of the module, whatever program
calls it. A function defined in a child of the scope of the caller gives the
free names of the caller (CE-4146).

**Resolution.** An expression resolves each name from the scope it was
boxed in, its home scope, for its type and for its value; the current scope
plays no part (`homeChainBinding()`, `boxed-expression/binders.ts`). For a
type read, an evaluation, a compilation and a comparison, the definition of a
free name is found when the read happens, on the chain of its home scope, and
the answer is cached until a definition of that name changes. So a
declaration made later in the home scope, or in one of its ancestors, is
read, and a declaration in a scope that is not on that chain is never read:
`a = ce.parse('x + 1'); ce.assign('x', 3); a.evaluate()` is `4`, and with the
assignment made in a pushed scope it is `x + 1`. `ce.rebind(expr)` gives the
expression bound in the current scope, and is the only way to make an
expression read another scope. The resolution skips the variables of
binders, because a free name was not inside a binder when it was boxed, and
it skips a library operator for a name that the expression reads as a
variable (`N` in `N + 1`). With no definition, a free name stays symbolic.
A name of the body of a function literal that has no definition is a free
name of the scope that the literal is written in: the boxing declares no copy
of it in the scope of the body, and it does not read the variable of a binder
or a parameter of a call that has its name. An occurrence that has a
definition keeps it: with `n: real`, the value of `n + 1` boxed at the top is
not changed by a declaration of `n` in a pushed scope. A scope that was popped keeps its definitions, and an
expression boxed in it reads them.

**Identity.** Two occurrences are the same binding (`sameBinding()`,
`compare.ts`) when both resolve to the same definition. When neither
resolves, they are the same binding when both are free names with the same
home scope and name. A free name is never the variable of a binder.

In an Epsil program, an operation can start in the call of a function that the
program defines: the read of `dg[1]`, with
`let dg = [D(sin(q), q) for k in 1..1]`, evaluates `D` there. The scope of the
call is not the home scope of the `q` that the operation makes. That `q` has its
home where the evaluation of the statement puts it, which is the home of the `q`
of the body, so `dg[1] - cos(q)` is 0
(`EngineBoxingState.operationStartScope()`).

The setters `value` and `type` of a free name are host writes: they declare
the name in its home scope, as `ce.assign()` and `ce.declare()` do
(`ce.box('w').value = 3` declares `w`).

## Mathematical letters in scalar polynomials

After operand preparation, two-argument `Factor` gives its explicit
variable a mathematical identity if the polynomial consists of numbers,
that variable and existing mathematical letters. Library names are excluded.
One-argument `Factor` preserves these letters when they are the only
variables. It introduces none. The field-generator overload is unchanged.

The engine shares a read-only scope for these letters under the system
scope. Two such letters with the same spelling have the same identity
within an engine. A program variable with that spelling has another
identity. Its assignments and assumptions do not follow the letter.
The scope covers synchronous factor construction, including variables
recreated from names. Argument preparation still runs in the caller.
MathJSON carries the spelling alone. Boxing it again resolves the name
in the receiving scope, as does explicit host rebinding.

## The arguments of a call

The rule is in `AGENTS.md`, "What a call does with its arguments". This section
gives the cases.

A formula that a call receives is a value. Its names are names of the caller. A
parameter, a local and an index are separate from them. An operator that names its
variable is about the name, so it finds the variable in the formula. In
each row, the caller passes `x^2` and `x` has no value.

| Body of `g(p)`                | `g(x^2)`             |
| ----------------------------- | -------------------- |
| `(x => p + x)(3)`             | `x^2 + 3`            |
| `map(x => p + x, [1, 2])`     | `[x^2 + 1, x^2 + 2]` |
| `[p + x for x in 1..2]`       | `[x^2 + 1, x^2 + 2]` |
| `sum(p, (x, 1, 3))`           | `3x^2`               |
| `let x = 3; p + x`            | `x^2 + 3`            |
| `integrate(x => p, 0, 1)`     | `x^2`                |
| `limit(x => p, 3)`            | `x^2`                |
| `integrate(p, (x, 0, 1))`     | `1/3`                |
| `limit(p, x, 3)`              | `9`                  |
| `D(2p, x)`                    | `4x`                 |
| `solve(p == 4, x)`            | `[2, -2]`            |

With `x = 5`, the argument is 25 before the call.

### Operators that expect a function

These operators have a parameter that is a function: `map`, `filter`, `fold`,
`table` and the other operators with a callback, a stage of a pipe, `D`,
`integrate`, `limit`, `series`, `solve`, `nSolve`, `findRoot`, `findFit`,
`jacobianMatrix`, `nIntegrate`, `nLimit` and `nd`. The same rule applies to all of them.

> **A function is an ordinary argument.** It can be a literal, a name, or an
> expression whose value is a function. It is evaluated in the caller, and its
> parameters are its own.
>
> **An expression with a named variable is about that name.** In `D(e, x)`, every `x` in
> `e`, and in the formulas that `e` reads, is the variable. A function that `e` calls runs
> as usual.
>
> **An expression with no named variable is read as a function.** It is held: it is not
> evaluated in the caller. Its parameters are the names written in it.

**A named variable.** The operator names it after the expression: `integrate(e, (x, a, b))`,
`integrate(e, x)`, `D(e, x)`, `limit(e, x, a)`, `series(e, x, a)`, `solve(e, x)`. The
formula is evaluated with no value for `x`, and the operator works on the `x` of the
result. The value outside is not read, and the other names have their value. With `a = 3`,
`D(a*x^2, x)` is `6x`.

The result of `D(e, x)`, `integrate(e, x)` and `series(e, x, a)` is a formula in `x`, and
`x` is an ordinary name in it: with no value for `x`, `D(x^2, x)` is `2x`; with `x = 5`, it
is 10. The bounds, the point of a limit and the center of a series are ordinary arguments.

A formula and a function differ only in the names that come from a value. With `G = x^2`:

| Program                      | Result | Reason                                    |
| ---------------------------- | ------ | ----------------------------------------- |
| `D(G, x)`                    | `2x`   | the `x` of `G` is the name `x`            |
| `D(x => G)(x)`               | `0`    | the parameter is not the `x` of `G`       |
| `integrate(G, (x, 0, 1))`    | `1/3`  | the `x` of `G` is the name `x`            |
| `integrate(x => G, 0, 1)`    | `x^2`  | the parameter is not the `x` of `G`       |

A function that the formula calls is an ordinary call. Its body has the names of the place
where the function was written, with their values, and an `x` that is left in its result is
the variable. With `g(t) = x + t` and `x = 5`, `integrate(g(x), (x, 0, 1))` is the integral of
`5 + x`, so `11/2`.

The index of `sum(e, (k, 1, n))`, `product` and a comprehension is not such a variable. It
takes the values of a range, as the variable of a loop does, and is separate from the `k` of
a stored formula.

**Implicit parameters.** With no variable named, the parameters are the names in the
expression, in alphabetical order. This does not count:

- a constant: `pi`, or `c` after `const c = 3`;
- the name of a function that the expression calls: `f` in `f(x)`;
- a name that the expression binds: `k` in `sum(k*x, (k, 1, 3))`.

A name alone, with no variable named, is the name of a function: `map(f, [1, 2])` is
`[f(1), f(2)]`, also when `f` has no value yet. It is a type error when its value is not a
function. With a variable named, it is an expression: `D(x, x)` is 1.

A name counts whether or not it has a value, so an assignment elsewhere in the program
does not change what an expression means. When the number of names is not the number of
arguments that the operator gives to the function, the call is an error, which says to
write the function or name the variable. The operator does not choose one of the names.

| Program                                  | Result                              |
| ---------------------------------------- | ----------------------------------- |
| `map(x^2, [1, 2])`                       | `[1, 4]`, also with `x = 7`         |
| `nIntegrate(x^2, 0, 1)`                  | `0.333…`, also with `x = 7`         |
| `map(k*x, [1, 2])`, with `k = 2`         | error: two parameters, `k` and `x`  |
| `nIntegrate(k*x, 0, 1)`, with `k = 2`    | error: two parameters, `k` and `x`  |
| `nIntegrate(x => k*x, 0, 1)`             | `1.0`                               |

**A stored formula** is a value, not a function. With `G = sin(x)`, `x => G` does not use
its parameter, and `map(G, [1, 2])` and `nIntegrate(G, 0, 1)` are type errors, because no
variable is named. Name it, as in `nIntegrate(G, (x, 0, 1))`, or store a function,
`let G = x => sin(x)`. In an expression that is read as a function, `evaluate(e)` is
replaced by the value of `e` before the parameters are found: `nIntegrate(evaluate(2*G), 0, 1)`
is `nIntegrate(2*sin(x), 0, 1)`. In a function that you write, `x => evaluate(2*G)`, it is an
ordinary call and runs with the function.

A function of the program is not in this list. `f(g: function)` receives an ordinary
argument, evaluated in the caller, so `f(x^2)` is a type error: write `f(x => x^2)`.

**Where the engine does not follow this yet**

- `D`, `integrate`, `limit`, `series`, `solve`, `nIntegrate`, `nLimit` and `nd` choose a
  variable when the expression has several names. With `k = 2`,
  `integrate(k*x, (0, 1))` is `1/2 * x`: the variable was `k`. See "Binders", the
  implicit variable candidates.
- `D(3*G, x)` is `0` with `G = x^2`: only a name alone, or a parameter, gives its formula.
- `integrate(x => p, 0, 1)` reads the formula of a parameter `p` in the written `x`, and
  `nIntegrate(G, 0, 1)` has a value.
- The same operators keep a global coefficient as a name (`D(a*x^2, x)` is `2a*x` with
  `a = 3`), and `D(x^2, x)` is `2x` with `x = 5`.
- `D(x^2)` is `2x`. By the rule it is a function, `x => 2x`.
- `map(evaluate(k)*x, [1, 2])` counts `k` as a parameter. `evaluate(e)` is replaced only
  when it is the whole expression.

### What the code does for the earlier rule

The rest of this section describes code that reads the caller's formula in the variable
of an operator. It goes away for `D`, `integrate`, `limit`, `series`, `solve` and the
numerical operators when they follow the rule above, which evaluates the formula
before the operator looks for its variable.

#### The function forms

`D(f)`, `integrate(f)`, `integrate(f, a, b)`, `solve(f)`, `nSolve(f)`,
`nIntegrate(f, a, b)`, `nLimit(f, a)` and `nd(f, a)` receive a function and name no
variable. The function is an ordinary argument, and its parameter an ordinary
local: with `g(p) = integrate(x => p*x, 0, 2)`, `g(x)` is `2x`. The three ways to
give a function agree: a literal, a name, and a parameter that holds one.

- `D(f)` and `integrate(f)` are functions. `D(f)` is `derivative(f)`, except that a
  function of several variables is an error, because `D` does not say in which one.
- The operands alone tell a function form from a formula with its variable
  (`isFunctionForm()`, `boxed-expression/function-form.ts`): the canonical form of
  a formula always holds the variable. A name followed by two operands,
  `integrate(p, a, b)`, is decided by the value of `p` when it is evaluated: a
  function has the bounds `a` and `b`, and a formula is integrated over `a` and `b`.
- The handler applies the function to a variable with a temporary name, takes the
  value of the operator on that formula, and makes the result a function again when
  it is one (`withFunctionForms()`). The numerical operators sample the function
  itself. When the formula behind a name in a literal written in the call has the name
  of the parameter, each sample is an ordinary call of the literal
  (`withNamedFunction()`, `library/calculus.ts`).

**When the substitution runs.** During the call, a parameter reads its value
from the frame of the call. When a value leaves the call, `bindingKeyedSubs()`
(`function-utils.ts`) puts the values in it, because the frame is gone. Both
must give the same result. The substitution renames a binder that would capture
a name of a value, except where the name is the variable of an operator of the
first group: `closeFormula()` does this for the symbolic operators, and
`openNumericalOperands()` (`library/calculus.ts`) for `NIntegrate`, `NLimit` and
`ND`, also when a local takes its value (`snapshotRunVariables()`). A copy of a calculus node, made to rename an index around it, to bind an
index that has the name of a variable of the program, or to put a value of an
index or of a parameter in it (`keepWrittenFormulas()`), must keep
the formula as written (`carryParameterFormula()`,
`boxed-expression/quotation.ts`): `closeFormula()` reads it. So must the node that
`closeFormula()` makes when the formula still waits for a parameter. The formula
as written tells names apart by their spelling only, so a function literal that
reads a name of the caller with the spelling of a variable of the formula is put
in it with a temporary name (`withTemporaryNames()`, `function-utils.ts`), and
the caller's name comes back when the formula is bound: with
`g(p) = (f => [limit(f(k*t*p), t, 2) for k in 1..2])(z => t*z)`, `g(t)` is
`[4t, 8t]`. A derivative, a series or an indefinite integral in the formula as
written, whose variable is the parameter that gets a value, is taken at that value
(`atReplacedVariables()`, same file), so it still reads the caller's formula in its
variable: with `g(p) = (u => [limit(D(u^2*k*t*p, u), t, 2) for k in 1..2])(5)`,
`g(t)` is `[40, 80]` and `g(t*u)` is `[300, 600]`. During the call, the variable of
an operator gets another name when a function that a parameter holds reads its name,
also in an operator inside another one (`renamedApartFromCallees()`, `library/calculus-formulas.ts`): with
`g(f) = limit(D(u*f(3), u), t, 2)`, `g(z => u*z)` is `3u`. An unknown of a solver gets
another name in the same way (`solverApartFromCallees()`, `function-utils.ts`): with
`g(f) = solve(f(x) == 3, x)`, `g(z => z + x)` is `[3 - x]`. The body of a function that
the equation calls by its name is written in it first, because its `x` is the unknown
(`withBodiesReadingUnknowns()`, `boxed-expression/utils.ts`). A name of a
caller that is already in the formula keeps its meaning when a parameter or a local
with its spelling gets its value. An operator inside
another one reads the formula in the variables of both: the outer operator puts
the values in the inner one (`spliceNestedFormulas()`,
`boxed-expression/quotation.ts`), during the call and when a value leaves it. The
index of a `Sum` or of another operator with indexes in the formula is not a
variable of the operator: before the values are put in,
`renameCapturingIndexes()` (`boxed-expression/quotation.ts`) gives another name to
an index that has a name of a value below it, so with
`g(p) = D(sum(t*p, (x, 1, 2)), t)`, `g(t*x)` is `4t*x`. The bounds of an index are
outside its scope: in `D(sum(t, (p, 1, p)), t)`, the last `p` is the parameter. A
function literal that the formula applies, `(j => j*t*p)(3)` or
`3 |> (j => j*t*p)`, is a part of the formula (`appliedLiteral()`,
`boxed-expression/quotation.ts`), and its parameter gets another name in the same
way: with `g(p) = D((j => j*t*p)(3), t)`, `g(t*j)` is `6j*t`. So are the function
literal given to an operator that only calls it (`map`, `reduce`, `filter`, …), the
literal that another literal returns, and the literal of a function that a block
declares or assigns (`isFormulaLiteral()`, same file). The statements of a
block are a part of the formula too (`blockParts()`, same file), and a local of
the block gets another name in the same way: with
`g(p) = limit(j => { let u = 3; u*p*j }, 2)`, `g(u*j)` is `12u`. The values of a
written dictionary are parts of the formula, and its keys are not names of it
(`dictionaryParts()`, same file). A
written `evaluate(...)` runs before the formula. The names that the value of a
parameter or of a local gives to it are names of the caller, so an index, a parameter
of a function literal or a local that has such a name gets another name first
(`renameCapturingIndexes()`, `boxed-expression/quotation.ts`): with
`g(p) = D(sum(t*evaluate(p), (x, 1, 2)), t)`, `g(t*x)` is `4t*x`. The operand itself
cannot read a name that the formula binds: an index, the variable of a `for` loop, the
parameter of a function literal, a local of a block, or a name that a `match` binds. The operator then stays
unevaluated, and the `evaluate` does not run (`readsBoundName()`, same file, called by
`formulaParts()`, `boxed-expression/prepare-quotation.ts`):
`D(sum(t*evaluate(x), (x, 1, 2)), t)` has no value, and `D(sum(t*x, (x, 1, 2)), t)` is
3. The names in the value of a variable of the program that the operand reads are names
of the formula: with `a = x`, `evaluate(a)` in that sum has no value either. The form
without a value holds the values that these variables have now
(`withValuesInRequests()`, `boxed-expression/quotation.ts`), so a later assignment does
not change it. The same applies to a name that the operand computes or releases from a
quotation, which can be any name. That form gets no value later either: its operand is
put in a `ReleaseHold`. So is an operand with a binder that would capture one of the
values. `ND`, `NIntegrate` and `NLimit` do not follow this
rule: an `evaluate` in their operand can read an index. The
variable of the operator, and that of an operator inside the formula, are not names
that the formula binds in this sense: with
`h(p) = limit(limit(u*t*evaluate(p), u, 3), t, 2)`, `h(t)` is 12 and `h(u*t)` is 36.
The call also stays unevaluated where a name must change and cannot: a name that a
`match` binds, and an index next to a computed name or to a quotation that
`ReleaseHold` releases, which would not follow it. A
parameter that the formula assigns is not read as a formula. A parameter or a
local of the body can have a name of the formula too: with
`g(p) = { let r = k => D(D(k*u*t*p, u), t); r(3) }`, `g(k*t)` is `6k*t`. The
symbolic rules tell variables apart by their names, so
`withValuesOfSharedNames()` (`boxed-expression/quotation.ts`) puts the value 3 in
place of the `k` of the body. A name stays when its value has a variable of the
operator or is a list, when the formula assigns the name, and in a value that
leaves the call. To
test a change, compare the element of a returned list, of a `map` and of a
returned function with the same body evaluated during the call.

**The variable of a `bind` parameter.** With `hold dd(e, bind v) = D(e, v)`, the
call `dd(x^3, x)` binds `x` in its own scope, and its body runs with that `x` in
place of `v`. The frame of the call chains to the scope of the definition of
`dd`, not to the call, so the body gets a scope that holds the variables of the
call (`callVariablesScope()`, `function-utils.ts`), and so does each binder of the
body whose variable is a `bind` parameter. The value of such a `D` is then an
expression in the variable of the call (`symbolAround()`,
`boxed-expression/utils.ts`), and the end of the call replaces it with the value
or the symbol of the caller (`leavingBindScope()`, `multi-clause.ts`). These
scopes share the activation of the call, so a function that outlives the call
reads the same value there. When the body assigns the parameter, each value that
a local or a parameter of the body holds first gets the value that the variable
had until then (`keepStoredValues()`, `call-variables.ts`): with
`let r = D(e, v); v = 5; r`, `r` is the derivative at the argument. So does a value
that no variable holds: an operand evaluated before the one that assigns, as in
`[D(e, v), do { v = 5; 0 }]`, and an element that a loop has not visited. Code that
evaluates operands one after the other records their values for this
(`recordPendingValues()`, `boxed-expression/pending-values.ts`). The same applies
when the program assigns the variable of the caller that the parameter stands for
(`variablesStandingFor()`, `call-variables.ts`): with
`inner(e, bind v, f) = { let r = D(e, v); f(); r }` and `k = () => { x = 5; 0 }`,
`inner(x^2, x, k)` at `x = 3` is 6. The parameter then has the value 5 in the rest
of the body. A function that got such a value as an argument does not reach the call
whose variable the value names, and two calls of a recursive function can share one
definition of the variable, so each call frame records the nearest call with a
`bind` parameter (`bindCallAround()`, `boxed-expression/ambient-chain.ts`). A view with a
callback (`map(y => v + y, xs)`) that is an operand or the domain of a loop reads
the value assigned later, as in a function without `bind`. A value that
the body stores in a place that outlives the call (a variable around the function,
a cell, a field) gets the value or the symbol of the caller at the store
(`storedOutsideCalls()`, `call-variables.ts`): with `G = D(e, v)`, the global `G`
is 6 after `p(x^2, x)` in a function with `x = 3`, and `D(G, v)` is then 0 in the
body, as for an ordinary parameter. A function value keeps the variable. A name that
the body holds itself keeps its own binding: with
`hold a(e, bind v) = D(e, v) + x`, the `x` is the one of the scope of `a`. The
scope of the body leaves such a name out, because library code makes symbols by
name.

When a value with such a call leaves another call, the values of the parameters are
put in it. With `g(p) = [dd(k*p, k) for k in 1..2]`, `g(k*t)` cannot hold
`dd(k*(k*t), k)`: the index and the `k` of the argument would be one name. So a
parameter whose value has the name of a variable of the call becomes an argument
of a literal around the call, `((p, k) => dd(k*p, k))(k*t, k_1)`, where `k_1` is the
index (`withParametersOfBindCalls()`, `function-utils.ts`). The body of `dd` then reads
`p` as it does during the call: `D` reads the formula in its variable, and with
`hold same(e, bind v) = e`, the `k` of `k*t` is the one of the caller. The same
applies to a parameter in an argument of a `hold` function
(`inlineFrameLocals()`, same file). `Apply` evaluates the argument again, so the call
stays as written when a held argument has an effect, when the value names the
variable of a calculus operator around the call, and when the parameter is in an
operand that `expand` or `Latex` keeps as written.

Where the engine does not follow the rule, that is a defect, not an exception:
CE-5131 (a derivative in a list with a function that reads a name of the caller
with the spelling of its variable), CE-5133 (the same name in a function that
`map` or a pipe applies), CE-5225 (the same name in a function that a local function
calls), CE-5227 (the same name in a function that a written `evaluate` calls), CE-5229
(the same name in a `findRoot` that runs after the call), CE-5231 (a `solve` that
runs after the call, with a function that reads its unknown), CE-5145 (a double integral
in a list, with the outer variable in an argument that is an inner bound), CE-4925 (`factor` and
`partialFraction` of two names with one spelling), CE-4769 (a written
`evaluate` in an applied literal in a numerical operand),
CE-5117 (a `match` in the operand), CE-4198 (a numerical operand whose
variable has a type, or with several statements), CE-4202 (a formula and a
function in one operand), CE-5099 (a `{dict: …}` of MathJSON in the operand),
CE-5101 (a list or a record of functions as the whole operand), CE-5103 (a function
literal in a written list or tuple), CE-5105 (a member call), CE-5107 (a function of
the caller in a returned list, or called by its name), CE-5115 (a list argument
in a series of a list, a condition times a number, an integral of a condition, or a
block with a local), CE-5347
(a pipe into a `table` that has only its iterators), CE-4909 (a limit of a literal that calls a function of
its block), CE-4917 (a list argument times a written list), CE-4919 (a limit or
an integral at a list, in a written list or a called function inside another
operator), CE-4415 (a `limit` of a literal in a numerical operand), CE-5111
(an argument that has the name of a parameter of the literal, and that takes the
place of the variable), CE-5137 (a derivative in an applied literal in a list, of a
function that reads the caller's names), CE-5139 (the same function in an applied
literal in a derivative), CE-5143 (an argument of a literal around a list that has the
name of an outer variable), CE-5175 (a call of a function with a `bind` parameter in
the argument of another one that adds over the same variable), CE-5177 (a local
variable in the argument of a function with a `bind` parameter), CE-5179 (a list
argument in a limit of a call of such a function), CE-5181 (an argument of such a
function with a name that has a value), CE-5183 (a parameter in the operand of
`expand` in the argument of such a function).

### A delayed result can contain names from two calls

Preserve the origin of each read across argument passing, storage and
return. A branch can combine the local `m` of this call and a caller
formula that reads another `m`. Looking up both names in the scope of the
branch, or both in the scope that eventually evaluates it, loses one of
the bindings. The same source node can also run in two activations.

For example, let the caller's `m` be 1. In `Simplify(m*x+p)` let the
local `m` be 7 and let `p` supply a delayed `m*x` from the caller. Once
both conditions are true the answer must be `8x`, whether the outer
condition was known at the call or decided afterwards. The
[mixed case in CE-5251](plans/2026-12-26-binding-and-scoping.md#can-the-return-repair-stand-alone)
still gives `2x` after delay. A check for membership in the original
body can lose this distinction when a rewrite constructs a new node.

Preserving a binding does not force a read. A local leaving a call, a
live program variable and the destination of an assignment can require
different treatment. Keep the [role of each occurrence](OPERAND-EVALUATION-MODEL.md#delayed-operands)
through a rewrite. Compare a mathematical variable with an ordinary
callback parameter using the examples [above](#the-arguments-of-a-call).

## Macros

A macro (`ce.declare(name, { macro: body })`, `boxed-expression/macro.ts`)
is a value definition that keeps a raw MathJSON body (`macro`), with no
value and the type `unknown`. It is expanded in place: where boxing turns a
name of the input into a canonical, partial or structural symbol
(`macroAt()`, `box.ts`), a name that resolves to a macro is replaced by the
body, boxed there with the options of the occurrence. The name resolves as
`ce.symbol()` resolves it, so a parameter of the function literal being
canonicalized, an index, a block local and a declaration of a pushed scope
come first and hide the macro. The body is boxed by the same rule, so a
macro that it names is expanded too; a macro met again while its body is
boxed is `Error('macro-cycle', name)`. The root of the body takes the
`sourceOffsets` of the name.

Nothing is expanded while an evaluation is in progress on the engine
(`anyMacroDeclared()`, `macro.ts`): an operation environment is in place
(`evaluate()`, `N()`, `simplify()`, `compile()`, a slice of
`evaluateAsync()`, `replace()` and the other operations), or the run driver
of an Epsil program evaluates a statement. There a name that resolves to a
macro is the plain symbol of that name, with no value and the type
`unknown`, at every site, so library code that boxes names during an
evaluation never expands a macro of the same name. A host callback that
calls `ce.parse()` or `ce.box()` during an evaluation gets no expansion
either.

- Not an occurrence: the raw form, a symbol made by `ce.symbol()` (an engine
  algorithm's working variable), the head of a call, and a position that
  takes a name. A binder's variable is declared in its scope before the
  operands are canonicalized, so it resolves to the variable; the target of
  `Assign` and `Declare` is kept as a name by their handlers.
- A held operand (`Hold`) keeps the name, unbound. `ReleaseHold` makes it
  canonical during an evaluation, so it stays the name; so does a name in
  the replacement of a rule, made canonical when the rule is applied.
  `BoxedSymbol.canonical` expands a raw macro name made canonical outside an
  evaluation. A symbol bound before the macro was declared (a free name) is
  canonical, so it is not boxed again and reads the name, which has no value.
- The structural form makes no scope for a binder, so the names that a
  structural binder binds are found from the binding sites of its operator
  definition (`declaredBinderNamesOf()`), and for a `Block` from its
  top-level `Declare` and `DefineFunction` statements; a macro of such a name
  is not expanded below the binder.
- The parse oracle answers the type `any` for a macro, which is neither
  `unknown` nor a function, so LaTeX `A(x+1)` is a product.
- `ce.assign()`, an evaluated `Assign` and `ce.withValues()` on a macro
  throw. A host changes a macro by declaring it again in a new scope and
  boxing its readers again.

- A lazy operator receives its operands raw, and its handler can read a
  bare symbol by its shape (`D` reads it as a function name, `Integrate` as
  a constant integrand), and it can make an operand canonical only when the
  call is evaluated (`Solve`, `FindRoot`), where nothing is expanded. So each
  macro name in the raw operands of a lazy call, at any depth, is replaced
  by the raw body, itself expanded the same way, before the handler runs
  (`expandMacroOperands()`, `box.ts`, also for the entries of
  `Dictionary`); the operands stay raw, and the handler sees what it sees
  for the program with the body written in place of the name. The walk is
  the raw and structural rebuild of `ce.rebind()` (`unboundRebuilder()`),
  with an explicit stack and the same records of hidden names as the
  structural form; a rebuilt node keeps its metadata, and a node of the
  caller is never changed. Not replaced: an operand whose role is `opaque`
  or `held`, in the call or in a lazy call inside it (the operand of
  `Hold`), and a name that stays a name: a symbol operand with the role
  `bound` or `clause`, a name at an operand that takes a name
  (`isNameOperand()`, `macro.ts`: the signature names the type `symbol` at
  that position, or its table lists the operand, as for the unknowns of
  `Solve` and the variable of `Limit(f, To(x, a))`, and of `Limit(f, x, a)`
  when `f` is not a `Function` literal and holds `x`), and a name that the call, or a binder, a `Block` or a lazy call
  inside it, binds or takes as a name. A name that stays a name is replaced
  by a fresh raw symbol of the name that `BoxedSymbol.canonical` does not
  expand (`_keptName`), so the handler can make the operand canonical, put
  it in a new node or substitute in it, and the name stays a name.
- At an operand that takes a name, the names are the operand when it is a
  symbol, each symbol element of a `List` there, and the first operand of a
  `Tuple`, a `Pair`, an `Element` or a `To` there or in that list; a start
  value, a domain or a point is an ordinary occurrence. Such a name hides the macro in every
  operand of the call, as the variable of a binder does. In the structural
  form a lazy call and a binder push a record of their
  operands, and the names are found only when a name below resolves to a
  macro (`HiddenBinders`, `box.ts`).
- A raw body is expanded while its macro is in the cycle set, so a cycle
  through a lazy operand is `macro-cycle` at the same depth as elsewhere.
- Each engine counts its macros (`ce._macroCount`) and keeps their names
  (`ce._macroNames`); an engine with none skips every macro test, and a
  symbol whose name is not a macro name is skipped before any lookup. Raw
  boxing counts the raw nodes that can hold a macro name that it makes or
  takes as they are (`ce._macroSuspects`), so the raw operands of a lazy
  call whose boxing counted none are not walked, and a node that a walk
  found to hold none is not walked again (`boxRawOperands()`, `macroFree`).

## Callable resolution

A callable name denotes the binding selected where the call or callback was
created. It does not denote whichever unrelated declaration has that spelling
when evaluation eventually runs. This rule is the same for a direct call,
a bare callback, a function literal, and a callback in a lazy collection.

Capturing a binding does not freeze its value. Assigning a different function
to that original binding changes later calls, including reads from an existing
lazy view that no variable of a program holds. Declaring another binding
with the same name does not redirect them.
Parameters, block locals and iterator variables read the activation belonging
to their invocation; an unrelated invocation cannot intercept the call.

A later program can introduce a new binding in the same scope. Earlier
calls keep their binding under the [Program rules](#program-bindings).
With `function f(x) { x + 1 }` and `function g() { f(1) }`, a later
`let f = (x) => x + 100` leaves `g()` at 2. So does a new `function f`.
The saved callback in `map(f, 1..oo)` and the call in
`map(x => f(x), 1..oo)` both keep the earlier binding. Redeclaration
does not need to enumerate either collection.

Assignment to the existing binding changes subsequent calls through it.
A function stored as a value (`let h = f`) keeps its own body. Therefore
`f = (x) => h(x) * 10` gives 20 at 1 without calling itself. References
inside the saved body still denote the original bindings, including self
calls. A host assignment (`ce.assign()`) likewise updates a bound name and
leaves a previously read function value intact.

Assigning a closure to a name that its body reads as another binding does not
redirect that read. With `h = n ↦ Block(g := z ↦ 0, z ↦ g(z) + n)` and
`k = n ↦ Block(g := h(n), z ↦ g(z) + n)`, the closure that `h(1)` returns reads
the `g` of its own call of `h`, also when `k` stores it in its own `g`, so
`k(1)(0)` is 2. A mention is a recursive call only when it denotes the binding
being assigned, or when the literal has no definition of the name outside it
(`readsOtherBinding()`, `engine-declarations.ts`).

A lazy collection that is stored in a variable (a `Map` or a `Filter` of an
endless range, a lazy comprehension) is a closure: it reads a parameter, a
binder variable or a block local through the activation it was made in, and
a global when an element is computed ("Lazy view context lifetime" below).
A variable that is an operand of the collection (`xs` in `Filter(xs, p)`)
gives the value it holds at the assignment, so `xs = filter(xs, c => c > 2)`
filters the collection that `xs` held before. Each iteration of a loop has
its own activation, so with
`for d in [3, 6] { if d == 3 { h = map(x => x + d, R) } }`, `h` reads
`d = 3`. An assignment saves with the collection the values of the variables
that its callback reads (`viewOverSavedValues()`, `function-utils.ts`): with
`let d = 3`, `let t = map(x => x + d, 1..oo)` and `d = 5`, `take(t, 2)` gives
`[4, 5]`. A variable that the assignment itself gives its first value has no
value to save: in `let v = map(x => x + v, 1..oo)`, the callback gets a symbol
`v` that never has a value, so `v[1]` is the error
`read-before-initialization`, as over `1..3`. A finite lazy collection that reads a variable is listed when it is
assigned (`listedAssignedValue()`, `library/core.ts`), unless its source has
more than `ce.maxCollectionSize` elements and the saved values decide every
element: with `let k = 3`, `let t = map(x => x + k, 1..4)` and `k = 10`, `t` is
`[4, 5, 6, 7]`.

A call created before its function is defined is a forward reference. Its
head follows rule 1: an evaluation, a type read, a compilation and the
effects of the call read the definition that the chain of the scope it was
boxed in gives when the read happens (C2 and C3 of
`docs/plans/2026-11-11-bound-once-spec.md`). A definition made later in that
scope or in one of its parents is called; a function of that name declared
in a scope pushed later is not. With `c = ce.box(['Add', ['h', 2], 1])` at
the top, then `h := t ↦ 10t` at the top, then a pushed scope that declares
`h := t ↦ t·Random()`, `c.evaluate()` is `21` in the pushed scope, and
`c.isPure` is true. To call the function of the pushed scope, box the
expression in it. Adopting that declaration as a parameter makes it a
lexical parameter binding instead. Type inference and evaluation use the same
resolution rule, without assigning a target as a side effect of reading a type.

A call head with no definition in the body of a function literal is a free
head too: boxing declares nothing, and the home scope of the head is the
scope that a free name of the body gets, the scope the literal is written in
(`makeCanonicalFunctionCore()`, `box.ts`). Only a head that is a parameter of
the literal is declared, as the definition of the parameter. The head is
resolved when the call is evaluated, from that home scope. A callback that is
a free name (`h` in `Map(h, [1, 2])`, boxed before `h` is defined) is
resolved the same way: with `M = Map(h, [1, 2])` boxed at the top, then
`h(t) := t`, then a pushed scope that declares `h := t ↦ 100`,
`ListFrom(M)` is `[1, 2]` in the pushed scope. A free head or callback whose
home chain has no definition stays unevaluated, whatever the current scope
holds: with `Map(hh, [1, 2])` and `hh(1)` boxed where no `hh` exists, a
pushed scope that declares `hh` leaves `[hh(1), hh(2)]` and `hh(1)`
(`callableBindingInContext()`, `unresolvedFreeHome()`, `binders.ts`).

When a name that the body of a function calls gets a definition, the
function is derived again from its literal (`provisional-application.ts`):
its result type and its inferred effects are those that defining the callee
first gives. `R := M ↦ G(M − [0, 0, Y])` before
`G := M ↦ [M[1], M[2], M[3]]` is typed `(M: dictionary<any> | indexed_collection<any> | value) -> vector<3>`, as with `G`
defined first; `honest := () ↦ later()` has the effects `any` until
`later := () ↦ Random()` is defined, and `random` after
(`docs/EFFECTS-MODEL.md`, "Dependency order").

The result of evaluating a call whose head has no value stays symbolic for the
rest of the top-level evaluation that produced it. Evaluating that result again
in the same top-level evaluation evaluates its operands but does not resolve
its head, even when the name was assigned after the result was made: in
`Sum(Block(If(k = 2, h := z ↦ 2z), h(k)), k, 1, 3)`, the term `h(1)` keeps its
value when the final fold reads it after the assignment at `k = 2`, and the
sum is `10 + h(1)`. A later top-level evaluation resolves the head again, as
for any call: with `r = g(3).evaluate()`, then `ce.assign('g', k ↦ k²)`,
`r.evaluate()` is `9`. Each statement of a `Program` has its own top-level
evaluation, so a statement that reads a value stored by an earlier statement
resolves it. A `Block`, including one evaluated directly by the host, keeps
one enclosing evaluation for its statements. A `do` block in an assignment,
a function body and a `Sum` term likewise run in the evaluation of the
enclosing statement. The original, unevaluated call is never sticky, and an expression
rebuilt from a result (`subs()`) is a new call; both resolve their head as
before (`EVALUATED_UNRESOLVED_CALLS`, `boxed-expression/boxed-function.ts`;
decided in `docs/plans/2026-10-21-function-declaration-hoisting.md`, rule 1).

An `Apply` whose callee has the type `unknown` (an undeclared head, not a
`Function` or a `Block`, and without a wildcard) holds the callee as a function
value: `Apply(g(f), x)` stays as written, and once `g` is assigned
`(a, b) ↦ a + b`, it evaluates to `f + x` (the partial application `g(f)` is a
curried function). The unknowns of such a callee are not read as the
parameters of a shorthand function literal, which would make the answer change
when `g` gets a value (`isHeldCallee()` in `function-utils.ts`; user decision
2026-10-09). A callee with a known type that is not a function still uses the
shorthand: `Apply(x + 1, 2)` is `3`. One exception: a `D`, a `Series`
or an `Integrate` of a function with no variable written is held too, alone or
in an expression with no other free name. It stays unevaluated and its free
names are coefficients, so `D(j ↦ a·j)(3)` and `(2·D(j ↦ a·j))(3)` keep the `a`
and the 3. An expression with a free name outside of the `D` is a shorthand
function of its names: `(x² + D(j ↦ 2j))(3)` is `9 + D(j ↦ 2j)`
(`isFormulaWithoutVariable()` in `quotation.ts`).

`subs()` replaces only the free occurrences of a name: a name that a binder
binds (the index of a `Sum`, a parameter of a `Function`, a local of a `Block`)
is not replaced inside that binder, so `j + Sum(j, j=1..3)` with `j` replaced
by `5` is `5 + Sum(j, j=1..3)`. The full rules are in the documentation of
`subs()` in `types-expression.ts`.

`subs()` rebuilds each call with the function the call was written with, not
with the function that its name has in the current scope. With
`h := a ↦ a·x`, take `e = h(a) + 1`, then push a scope that declares another
`h := a ↦ 100`: `e.subs({a: k})` evaluates to `k·x + 1`, not 101. A call that
the substitution value holds keeps the binding its caller gave it (a value
boxed in the inner scope calls the inner `h`). The inlining of a user function
by an integral, a derivative or a limit (`betaReduceLambda()`,
`inlineLambdaApplications()`, `boxed-expression/utils.ts`), `map()` and the
recursive `replace()` follow the same rule. A node that a `map()` callback or a
replace rule returns is a new node, and keeps the binding that the callback or
the rule gave it: a rule that rewrites `h(_x)` into `q(_x)` calls `q`. The
rebuild uses `withCallableBinding()` (`boxed-expression/binders.ts`), which
pushes a temporary scope only when the binding of the call differs from the
current definition of its name. A name that the rebuild declares
automatically goes to the enclosing scope, not to the temporary scope. The
canonical form (`.canonical`) of a raw call still binds its name in the
current scope. So a raw result (`subs(…, {canonical: false})`) of these
operations reads the inner function when it is made canonical or evaluated:
in the example above, `e.subs({a: k}, {canonical: false}).canonical.evaluate()`
is 101. A structural call is bound, and its canonical form keeps that binding
(`withCallableBinding()` in the getter `canonical`, `boxed-function.ts`):
`e.structural.canonical` is the call `h(a) + 1` of the outer `h`, and its
value is `a·x + 1`. With a user `Multiply` declared after `2yz` is parsed,
`s.structural.evaluate()` is `2y·z`, as `s.evaluate()` is. A raw operand call
of the same name in a structural call still reads its name in the current
scope. The
substitution of the variable of `D`, `Series` or an indefinite `Integrate`
(`EvaluateAt(Function(D(f, x), x), p)`) boxes the node again from a raw form
as the body of the literal; each call of that raw form keeps the definition of
the call it was made from, when a scope of the current chain holds it, so
`D(h(x), x).subs({x: 1})` reads the outer `h` (`KEPT_BINDINGS`,
`boxed-function.ts`). The evaluation of `Series` still reads the call by its
name (CE-2128).

`isSame()` compares a call by its name, its operands and the function its
head is bound to, as it compares a symbol occurrence (`sameCallHead()`,
`boxed-expression/compare.ts`): a call of the outer `h` and a call of the
inner `h` with the same arguments are not `isSame`, so canonical `Add` keeps
them as two terms. The head is compared as `sameBinding()` compares a symbol:
the same definition or a call-frame activation of it, a parameter of an
enclosing binder at the same position (`f` in `Function(f(x), f)`), or two user
constants with the same value. Two calls that are each a call of the library
operator of their name (`isLibraryOperator()`, `library-shadowing.ts`) are
`isSame`: two engines, and a call made before and one made after an extension
of the library definition that keeps its handlers. A name that a caller
library (the constructor's `libraries` option) defines is not a library
operator here. Two raw calls compare by name; a raw call and a bound call are
not `isSame`. `sameSyntactic()` does not read the binding of a head: the cycle
and progress checks of `simplify()` compare forms that were boxed again by
name. The hash reads only the name, so two calls that are not `isSame` can
have the same hash.

The matcher reads a pattern head that is a library name as the library
function: `match()` makes the pattern structural in the current scope, so the
binding of the pattern head is not read, and a call of a user function `Sqrt`
does not match `Sqrt(_x)`. A pattern head that is not a library name matches by
name. The flag `commutativeMatch` of a library name is read from the
system-scope definition. A repeated wildcard compares its two captures with
symbols by name and call heads by binding (`sameNamesAndCallHeads()`,
`compare.ts`): `Tuple(L, U)` does not match `Tuple(_x, _x)` when `L` and `U`
call different functions, and the parameter `x` of the `Function` of an
`Integrate` and the `x` of its `Limits`, which have different definitions,
still match one `_x`. The structural form of a call keeps the binding of the call, also
when it is read after the scope of the binding ends. (CE-1109.4,
`docs/plans/2026-11-07-ce1109-4-match-and-same-spec.md`; this replaces the
limit that the user accepted on 2026-10-30, by which calls of the same name
were `isSame`.)

Calls, callbacks and symbols keep their program bindings across declarations.
After `let f = (x) => x + 1` and `function g() { f(1) }`, a later
`const f = (x) => x + 100` leaves `g()` at `2`. Reboxing a call or
specializing a literal preserves the same references, including mutable
program variables.

The operand of a lazy operator (`Simplify(x + c)`, `Expand((x + c) * x)`) is
raw: it has no binding, and is canonicalized when the operator is evaluated.
The program bindings that it reads are recorded when the call is boxed
(`noteHeldConstants()`, `boxed-expression/held-constants.ts`), and are bound to
their names while an evaluation canonicalizes the operand
(`withHeldConstants()`). So `function g() { Simplify(x + c + 1) }` keeps the
`c` that it read. A handler that takes the value of a raw name from the current
scope must read `heldConstantValue()` first (`Rule(x, c)`, `Symbol("x", c)`). A
raw expression that a host canonicalizes outside an evaluation reads the names
of the current scope.

Compilation currently refuses captured held-function bindings that differ from
the ambient definition, or are no longer in scope. This remains a lowering
limitation: the interpreter now calls the captured binding, but the compiler's
name-based paths have not all been proven to preserve it.

A stored symbol value is evaluated in the environment denoted by its own free
symbols. Copying that value into the caller's scope and resolving it there can
silently capture same-named bindings and is forbidden.

Reading a symbol's VALUE during evaluation (`valueDefinitionInContext`,
`boxed-expression/binders.ts`) reads the definition that the occurrence
resolves to from its home scope ("Free names" above). A parameter of a
function literal, a binder variable (`markBinderVariable`: a `Sum` or
`Product` index, a comprehension or loop index, a `D` or `Integrate`
variable) and a block local have their value in an activation, found on the
links from the current lexical scope ("Activations" below). A same-named
parameter of the function being evaluated is not the symbol an outer
occurrence denotes, so an expression boxed outside a call frame evaluates to
the same value inside it, however many times a handler re-evaluates it.

Ruled 2026-09-21 — the LEXICAL reading of a binder: a binder of the CALLER
never intercepts a read of a global inside the body of the function it calls,
whether or not the global holds a value. With `w` declared real and valueless
and `W(x) := [w·x, x]`, `[W(w)[1] for w in [1, 2, 3]]` answers `[w, 2w, 3w]`
and `Σ_{w=1}^{3} W(w)[1]` answers `6w` — exactly what the spelling
`[W(k)[1] for k in [1, 2, 3]]` answers. Reading the binder by name gave
`[1, 4, 9]` and `14`. The same decision stops a binder from capturing a stored
value's free name: with `a := n + 1`, `Σ_{n=1}^{3} a` is `3n + 3`, not `9`.
This replaces the compatibility hatch the 2026-08-21 symbol-resolution round
kept for an ordinary declaration, which a comprehension or `Sum` binder was
treated as. Two conditions bound the skip. An occurrence with NO binding that
is not a free name (a raw symbol) still reads the innermost binding
by name, because it denotes nothing in particular; a free name skips the
binder bindings ("Free names" above). An occurrence whose own binding is a
binder's variable reads that definition, with the value of the activation of
the evaluation in progress: two big operators that use the same index name
can be evaluated at once (the asynchronous lane suspends one mid-loop), and
each reads its own iteration.

Symbolic `D`, `Integrate`, `Limit`, `Series`, `JacobianMatrix`, `Solve` and
`NSolve` prepare formulas in the caller (CE-3850). An ordinary function
parameter supplies its argument anywhere in the formula. A single data
name supplying the whole formula reads its value once. With `G := sin(x)`,
`D(G, x)` gives `cos(x)` and `Integrate(G, x)` gives `-cos(x)`. Inside
a compound formula other names stay literal. Both `D(2G, x)` and
`D(G + 0, x)` give `0`. The distinction is made before canonicalization.
An inserted symbol is already a formula. If `G` stores the symbol `H`
and `H` later gets the value `x²`, `D(G, x)` differentiates `H` and gives
`0`. Use `D(Evaluate(G), x)` to follow the assignments and get `2x`.
A definite integral follows the same rule. With `c := x + 1`,
`Integrate(c*x, Limits(x, 1, 3))` gives `4c`, and with `Evaluate(c)` in
place of `c` it gives `38/3`. With `k := 5`, `Integrate(k*x, Limits(x, 1, 3))`
gives `4k`, and its `N()` reads the value and gives 20. A constant that holds
a list is written out in a definite integral, because each element can have
poles of its own. A symbol of the list stays the one of the program: the
variable of the integral is renamed when it has that name
(`renamedApartFromLists()`, `library/calculus-formulas.ts`). With `const c = [x, 1]`,
`Integrate(c*x, Limits(x, 0, 2))` gives `[2x, 2]`. `N()` does the same for a
variable that holds a list, and for a name that holds a tuple.

A call in the integrand of a definite integral hides the points where the body
of the function is infinite. The integral is computed with the body in place of
the call (`inlineCallsAtVariables()`, `boxed-expression/utils.ts`): with
`g(t) = 1/t^2`, `Integrate(g(x), Limits(x, -1, 1))` is `+oo`. The check for a pole
reads each name through its own binding (`withAssignedValues()`,
`library/calculus-formulas.ts`). With `a = 1`, `g(t) = 1/(t - a)^2` and
`f(a) = Integrate(g(x), Limits(x, 0, 5))`, `f(7)` is `+oo`: the `a` of `g` is not
the parameter of `f`.

A variable bound by the operation itself takes precedence. With
`f(p) = D(2p, x)`, calling `f(x²)` with unassigned `x` gives `4x`.
With `x = 5` the argument has already evaluated to 25 and the result is 0.
A parameter in the variable slot names a variable. Use `Evaluate` there
to compute the name.

The caller supplies the values of explicit requests, in source order,
before the operator binds the prepared formula. `ReleaseHold` splices
syntax. With `h := Hold(x²)` and `x := 5`, `D(ReleaseHold(h), x)` is
`2x`. An inserted name belongs to its nearest binder, so a sum over `x`
inside the derivative binds an inserted `x`. Evaluate the whole sum
first to use the sum's value instead. A nested quotation owns its own
requests. Orders, bounds, point applications and numerical callbacks
are value computations. Applying the result at a point or evaluating
it later can therefore read assignments.

A formula that stays symbolic takes the values of the parameters, the locals and
the index of the scope it leaves (`bindsWrittenVariable()`,
`boxed-expression/quotation.ts`): these names have no meaning outside it. The
value of a returned function, and an element of a returned list, takes the
values of the parameters and the locals of the calls that made the function or
the list in the same way (`resultOverKeptLocals()`, `function-utils.ts`): with
`function g(x) { let k = 2; z => D(k*t, t) }`, `g(3)(1)` is 2. The replacement is
made when the reader of the value cannot resolve the name: the call that made
the function has ended, or another function applies it. The replacement renames
the variable of the formula when a value holds its name. This applies to values
still local at scope exit. An ordinary argument already inserted into the
formula participates in
binding. An assignment stores the values in the same way. After `k = 3; r =
integrate(max(k, sin(x*w)), (x, 0, 1)); k = 5`, `r` holds 3. A name that the
formula itself assigns keeps its name in the whole formula: after `c = 0; r =
limit(j => { c = 5*j; c*j }, 2)`, the formula of `r` is `{ c = 5*j; c*j }`
(`namesWrittenBy()`, `function-utils.ts`). An assignment in a
loop stores the value of the loop variable. The value of a `D`, a `Series` or an
indefinite `Integrate` that is not evaluated yet is read at its variable, so the
node is taken at the value that this variable holds: after `x = 3; r = if c > 0 {
D(x^2, x) } else { 0 }; x = 5`, with `c` that has no value, the branch of `r` is
the derivative at 3 (`calculusAtArgument()`, `function-utils.ts`). When the replacement gives an
element selector (`At`, `First`, `PointX`, …) a written-out list and a known
position, the element takes the place of the selector and is not evaluated
(`selectionOverValues()`, `boxed-expression/literal-selection.ts`): the element
2 of `[D([1, r^2][i], r) for i in 1..2]` is `2r`, also when `r` has a value.

When an index or a local leaves its scope, each part of the value that the
replacement changed is evaluated again, with the values of its remaining names
hidden (`foldReplacedValue()`, `boxed-expression/replaced-formula.ts`):
`[D(k*sin(r), r) for k in 0..1]` is `[0, cos(r)]`, not `[0cos(r), cos(r)]`, and
the derivative `2r` stays `2r` when `r` has a value. A product of 0 and a name
whose value is hidden is `0`, as for a name with no value
(`zeroProductReadsVariable()`, `boxed-expression/utils.ts`), so the list is
`[0, cos(r)]` also when `r` has a value. The code that takes a limit keeps the
product (`withZeroProductsKept()`), because it shows that the limit is 0 for a
generic value only: with `k := 0`, `t·ln(k)·sin(1/t)` has no limit at 0. In the
closed form of a `Limit`, the product is then replaced with 0 when its value is
a finite number (`foldFiniteZeroProducts()`, `library/calculus.ts`): the limit
of `w*t` at 0 is `0` with `w = 3`, and the limit of `t*ln(k)` stays `0ln(k)`
with `k = 0`. A
branch of an `If` or a `Which` with a condition that is not decided is evaluated
again too (`foldBranches()`), so the derivative of `if r > 0 {k*sin(r)} else
{k*r}` with `k = 0` is `If(0 < r, 0, 0)`. A branch that a program wrote as a
block, and a branch that can call a function of the program or of the host or
that iterates (`callsOrIterates()`), are kept as they are, because no decided
condition stops a recursive function or a long iteration. A
function literal, a lazy collection and a part with an effect are not evaluated
again. A calculus operator or a solver that gave no closed form while the index
was a symbol is evaluated again with the value: the element 2 of
`[integrate([1, r^2][i], r) for i in 1..2]` is `1/3 * r^3`. In a larger part,
only the operators that the replacement changed are tried, not the ones that are
in the value of the index, and the part is evaluated when one of them gives a
value (`computesFormulas()`), because an attempt can be long. An operator in a
branch that is not decided is kept, and so is an operator over the call of a
function literal that was not made (`holdsLiteralCall()`), because its variable
cannot be told from a name of the function.

The replacement alone gives no value where the closed form for a general index
divides by zero: `sin(k*r)/k` is not the integral of `cos(k*r)` for `k = 0`. When
the closed form of an `Integrate` has no finite value for the values of the
indices, the locals and the program constants that it reads
(`lacksValueAtConstants()`, `library/integrate.ts`), the integral is computed again
with these values in the integrand, so `[integrate(cos(k*r), r) for k in 0..1]` is
`[r, sin(r)]`. In every other case a coefficient is a symbol during the
integration. A variable of the program stays a symbol in the result, and so does a
name that is the variable of an operator around the integral: with a local
`k = 0`, `D(integrate(exp(k*r), r), k)` is not the derivative of `r`.

The unknowns of `Solve` and `NSolve`, the variables of `JacobianMatrix` and the
variable of a formula that still has a request to run have no scope that binds
them. `closeFormula()` (`function-utils.ts`) applies the same rule to these
formulas. The variables shadow the replacement. An argument inserted into
the formula uses those variables. For example, `f(a) = Solve(h(x) == a, x)`
at `x + 1` gives `Solve(h(x) == x + 1, x)`. Only a value that must keep its
own binding can require renaming. Such a formula is held as written, so the node
keeps an empty scope whose parent is the scope where it was written
(`withWrittenScope()`), and its names are resolved there: an `a` that denotes a
global is not replaced by the parameter `a` of a caller. The names stay when the
variable is not known, as in `D(a*x, evaluate(v))` with `v` not replaced by a
symbol. A call is kept unevaluated when the variable must be renamed and
cannot be (a `JacobianMatrix`, a variable that a request supplies, or a request
that can supply a part of the formula in that variable). In a domain
`Element(x, S, x > a)`, the condition is a part of the formula and the
collection `S` is a value in the caller.

With `G := sin(x)`, `Limit(G, x, 0)` gives `0` and
`Series(G, x, 0, 3)` gives the series of the sine. The limit point,
direction, series point and order read the enclosing scope even when
they have the same name as the variable. A symbolic result can be
evaluated again outside the operation. While assignments are hidden,
the per-node evaluation cache must neither read nor store a result.

`ND`, `NIntegrate` and `NLimit` retain their numerical callback lookup.
A variable in a stored formula denotes the callback variable. With the
same `G`, `ND(x ↦ G, 1)` gives `cos(1)`. A constant of a program or of a host
(`const c = x + 1`) supplies its formula as a variable does. A constant of a
library, and one whose value a function of the host computes, does not
(`isOpaqueConstant()`). In [calculus.ts](../src/compute-engine/library/calculus.ts),
`numericalCallback()` resolves a lone symbol at evaluation and infers
the parameter from its stored formula. For a unary callback,
`withFormulaValues()` follows formulas that depend on that parameter.
It stops at a cycle. `withCallerFormulas()` then puts in the formulas of the
caller. A variable of a calculus operator in the callback keeps its name there,
also when a parameter has the same name (`rewriteOverVariables()`): with
`g(p, q) = NIntegrate(t ↦ D(p, q), 0, 1)`, `g(q^2·t, 5)` is 5. When the value of
that parameter holds the callback variable, the operator is taken at that value:
`g(q^2·t, t)` is the integral of `2t·t`. A `JacobianMatrix` cannot be taken at
such a value, and the integral is then `NaN`.
In symbolic calculus a function parameter used as a callee can supply a closure.
A free name of that closure is the one of the caller: with
`f(g) = D(g(x)*x, x)`, the `x` of `t => t + x` in `f(t => t + x)` is not the
variable, and the derivative is `x + 2x` (`apartFromCallees()`).
Both paths use `rewriteFormula()` to avoid capturing free names under
intervening binders.
Iteration keeps the lexical reading, so `Σ_{x=1}^{3} G` gives
`3sin(x)`.

For `Solve` and `NSolve`, a bare first name supplies its value once in
the caller unless the name is an explicit unknown. Parameters also
supply their values inside equations and systems. With `x := 5`,
`Solve(Evaluate(x), x)` solves the constant equation and gives `[]`.
Each of `Solve(x, x)`, `Solve(x + 0, x)` and
`Solve(ReleaseHold(Hold(x)), x)` gives `[0]`. The written root determines
the rule before simplification. A name inserted by a splice stays literal.

When the unknown is omitted, choose the single candidate of the prepared
equation, or `x` among several candidates. With `p := x^2 - 4`, `Solve(p)`
chooses `x` and `Solve(p + 1)` chooses `p`. The bare call keeps its one
operand until evaluation, so boxing it before assignment and copying it
through MathJSON preserve the request. A bundled system can also supply
its unknowns through `Element` constraints.

The body of a called user function is read in the same way by `D`,
`Integrate`, `Limit`, `Solve`, `NSolve` and the `solve()` method of an
expression: a free symbol of the body with the name of the variable or of an
unknown denotes it, whether or not the symbol has a value. With
`g := a ↦ a·x²`, `D(g(2), x)` is `4x`, `∫_0^1 g(2) dx` is `2/3`,
`lim_{x→3} g(2)` is `18` and `Solve(g(2) = 8, x)` is `[2, −2]`. With
`h := a ↦ a − k`, `Solve(h(k) = 1, k)` is `[]`: the equation is `k − k = 1`.
A name that the body binds (a parameter, a `Block` local, the index of a
`Sum` of the body) is not read: with `f := t ↦ {x := t + 1; x²}`,
`∫ f(2)·x dx` is `9x²/2`. A call of a function with no parameter is read the
same way: with `f := () ↦ 3x²`, `∫ f() dx` is `x³`. The variable of a `D`, an
`Integrate` or a `Limit` in the operand reads the body by name too:
`∫_0^1 ∫_0^1 g(2)·y dx dy` with `g(2)·y` written as a call of
`a ↦ a·x·y` is `1/2`. The body of a local function also gives the value of a
parameter of the function around it: with
`g(c) = { let f = z => z + c; integrate(f(x), (x, 0, 1)) }`, `g(x)` is the
integral of `x + x`. The scope of the body of `f`, and of each block in it, can
hold the binding of `c`, but does not bind it (`namesReadIn()`,
`function-utils.ts`, and `ownBoundNames()`, `boxed-expression/utils.ts`). `D`
uses the value of the called function when its body has several statements
(`withEvaluatedCalls()`, `symbolic/derivative.ts`), and when the function calls
itself (`recursiveCallValue()`): with
`p(n) = if n <= 0 { 1 } else { x * p(n - 1) }`, `D(p(3), x)` is `3x²`. The
derivative stays unevaluated when the recursion does not end, as in `D(p(k), x)`.

The bare name of a function in `D(f, x)`, `Integrate(f, (x, 0, 1))` and
`Series(f, x)` is the formula `f(x)`, with one argument for each variable, also
when `f` is a parameter or a local (`callOfFormulaName()`, `quotation.ts`). The
function is not put in place of the name: a function literal written there is the
formula itself, so `D(z ↦ 5z, x)` is 0. `Limit(f, 2)` takes the function.

A name can be a coefficient of the formula and be read by a called body too. The
one that is written in the formula stays a name, and the body reads the value:
with `c := x` and `f := z ↦ z + c`, `D(f(x) + c, x)` is `2`,
`∫_0^1 (f(x) + c) dx` is `c + 1`, and `Solve(f(x) + c = 4, x)` is `[2 − c/2]`.
The written coefficients have temporary names while the bodies are read
(`withCoefficientsApart()`, `symbolic/derivative.ts`). The formula stays
unevaluated when a called body has a `D`, a `Series` or an indefinite `Integrate`
in a variable with the name of such a coefficient, or when the value of a name of
the body cannot be written in its place (`holdsUnreadValue()`). The variable of
a nested `D`, `Integrate` or `Limit` is not a binder of the value
(`resolveBoundSymbols()`): `D(D(f(x)^2, x), x)` is `8`, and `D(∫ f(x) dx, x)` is
`2x`.

A constant that a program or a host declared is read in the same way as a
variable (`isFormulaConstant()`, `boxed-expression/utils.ts`). A constant of the
library, one whose value is computed by a function of the host, and one with
`holdUntil: 'N'` are not searched for the variable: the search would call the host
or find the value of a name that `evaluate()` keeps.

`Integrate`, `Limit` and `Solve` read a body by inlining it
(`inlineCallsReadingNames()` and `reduceTransformerHead()`,
`boxed-expression/utils.ts`), and build the operator again on the result,
which binds the symbols to the variable by name. A binder of the operand (a
`Sum` index, the parameter of a function literal, a `Block` local) with the
name of a free symbol of a called body is renamed first, and keeps the rule
above: with `k := 2` and `g := a ↦ a·k·x`, `Σ_{k=1}^{3} g(k)` is `12x`,
`∫_0^1 Σ_{k=1}^{3} g(k) dx` is `6`, and `Expand(Σ_{k=1}^{3} g(k))` is
`Σ_{k_1=1}^{3} 2·k_1·x`. A binder of the inlined body is renamed too when its
name is a free name of an argument or a variable of the operator: with
`T := n ↦ Σ_{k=1}^{n} k`, `T(k)` inlines to `Σ_{k_1=1}^{k} k_1`, so
`lim_{k→∞} T(k)/k²` is `1/2`, and `Solve(T(3) + k = 10, k)` solves
`k + Σ_{k_1=1}^{3} k_1 = 10` and is `[4]`. The variable of a `D`, a `Series`
or an indefinite `Integrate` of the body is read by name and is not renamed;
a call whose argument holds a symbol of that name is not inlined. A call of
an alias (`let f = g`) is read as a call of `g` by these operators and by
`D`, `Expand` and the polynomial operators: `D(f(2), x)` is `4x`. The value
of the alias is read through the binding of `g` where the alias was
assigned: in a function with a parameter `g`, `f(2)` is still a call of the
global `g`. With `G := g(2)`, use `Evaluate(G)` to insert the stored
value into a symbolic derivative, integral, limit, series or compound
equation. `Solve(Evaluate(G) + x = 3, x)` is `[1, -3/2]`.
The `solve()` method reads the value of
a symbol only when the value reads an unknown, as a symbol or through a
called body. A symbol operand is
read as a function through its own binding: the index of
`Σ_{g=1}^{3} g·x`, the parameter of `g ↦ g·x` and a `Block` local `g` are not
the function `g`, and `∫_0^1 Σ_{g=1}^{3} g·x dx` is `3`. These calls are not
inlined: a body of several statements, a recursive function, a call with
another number of arguments than the function has parameters, a call whose
body calls a parameter or binds a parameter name again (except as the index of a
sum, of a definite integral or of a comprehension, or as the parameter of an inner
function, in a body with no statements, no `match` and no condition on the elements
of a collection), a call of a protocol
member with a symbol in its operands, a function passed as an argument or
through a pipe (`ap(g, 2)`, `2 |> g`), and a call under a binder, or with a
binder in its body, that cannot be renamed. When such a call can read the
variable or an unknown (`namesReadByCalledFunctions()`: the bodies of the
called functions, of the functions named as operands, and for a protocol
member the body of each implementation and of the members it calls), these
operators stay unevaluated, also when the call is in a body of several
statements of the operand: they would otherwise take the call for a constant.
A transformer (`Expand`, `Factor`) and a polynomial operator
(`PolynomialDegree`) evaluate such a call when it has no effect
(`userCallValueUnder()`), with the value of the variable hidden: with
`h := a ↦ {b := a + 1; b·x − 2}`, `CoefficientList(h(1), x)` is `[2, −2]` and
`∫_0^1 Expand(h(1)) dx` is `−1`. The test reads
the operand after the reduction of `reduceTransformerHead()`, which replaces
a call of a host function or of a protocol member with no symbol in its
operands by its value: `∫_0^1 area(Circle(2)) dk` is `2`. For a derivative,
the same rule gives `D(area(Circle(2)), k) = 4` when the method multiplies the square
of the radius by `k`. A local alias stored in the initializer of a
`Declare` counts as a reference to its function. When a function body
contains a derivative or an indefinite integral, `D` also checks whether
an argument would be captured by the inner variable, including through
a nested call. It leaves the derivative unevaluated if the capture
cannot be avoided. A call of a member with a symbol operand declines when
any implementation reads the name: with
`let s = Sq(3)`, `solve(area(s) + k == 10, k)` stays unevaluated although the
`area` of `Sq` reads no `k`. A function that the operand only stores or
compares counts as a call too: `∫_0^1 x·Length([g, sq]) dx` stays
unevaluated, where the same integral of `x·Length([1, 2])` is `1`.
`Integrate` and `Limit` also stay unevaluated when a function literal of the
operand reads the variable both as a symbol of its own and through a call:
in `∫_0^1 Σ Map(q ↦ q·x·g(1), [1, 2]) dx`, the operator built again would
bind the `x` of the inlined body to its variable, and not the `x` of the
literal. `Solve` solves such an operand.

On the numeric route, `Integrate` and `Limit` also stay unevaluated when the
inlined operand reads two bindings of one name, or a free symbol of a body
that resolves from the scope of the function to another binding than the
one its name has where the operator runs. With `gk := a ↦ a·k·x` and
`k := 2`, the integrand of `R(1)`, with `R := k ↦ ∫_0^1 e^{−gk(k)²} dx`,
reads the global `k` through the body and the parameter `k` through the
argument; the numeric route reads symbols by name. `R(1).N()` stays
unevaluated when `gk` is defined before `k`: the `k` of the body then
resolves from the scope of the function, where the numeric route would read
the parameter. With `k := 2` first, `R(1).N()` is `0.44104`.

`NIntegrate` and `NLimit` with a function literal keep the lexical reading:
the parameter of the literal is a binder, and a free symbol of a called body
with its name is the symbol that the body was written against.

A declaration in a pushed scope does not re-point an occurrence that was
bound earlier; `ce.rebind(expr)` does. `D`, `Integrate`, `Limit` and `Solve`
hide an assigned value of their variable with a value shield (see "Binders"
below).

A pass that substitutes a binder's current index value into a finished term —
the leak repair of a big-operator fold (`evaluateBigOpTerm`), the
capture-by-value of a comprehension element (`comprehensionStream`) — follows
the same rule: it reaches only the occurrences that DENOTE the index
(`substituteBinderValues`, `library/utils.ts`). Substituting by name captured
the globals a stored value refers to.

The COMPILED route honours the same rule: the compiler
(`compilation/ir/`) lowers the value of a name where the name is read, and
declines when a name that the value reads is a local, a parameter or an index
at that place, or has another binding there than in the value, so a parameter
or an index never rebinds a name of the value (`compilation/ir/README.md`,
the paragraph on the value of a name).

A node that owns a local scope — a comprehension, a sum, a block — pushes an
activation of that scope on every evaluation ("Activations" below). Its names
resolve from the scopes they were boxed in: a declaration made in a scope
pushed on top of the scope of the node (a child scope that shadows `n` with a
value) is not read.

## Binders

A binder operator declares its binding sites with the `bound` and `clause`
roles of the `operands` handler of its definition (`OperandRole`,
`types-definitions.ts`). A `bound` operand is a symbol that is a bound
variable: the variables of `D`, the expansion variable of `Series`. A `clause`
operand is an indexing set whose index is a bound variable (`Limits`,
`Element`, a tuple, a symbol): the clauses of `Sum`, `Product`, `Integrate`,
`Loop`, `Comprehension`, the quantifiers and `NDSolveFunction`. A run of
consecutive `clause` operands is read with the flat spelling of `Sum`
(`Sum(body, k, 1, n)` binds `k`, not `n`). `operandRoleSites()`
(`binding-sites.ts`) finds the site of each such operand: its path, the leaves
of a destructuring pattern (`Element(Tuple(p, q), pairs)`), its type, and
whether it is clause-local. An operator with such a role has its own scope, as
with `scoped: true`; `scoped: true` alone gives a scope with no syntactic bound
variable (`Block`). The engine finds that an operator is a binder when the
operator is declared: it calls the `operands` handler with zero to three
placeholder operands. `D`, `Integrate`, `Limit`, `Sum`, `Product`, `Solve`,
lambda parameters, comprehensions, and `HoldValues` all shield their variable
by the rule below.

A set-builder (`Set(i^2, Element(i, S))`, `Set(i^2, Condition(…))`) is not a
binder with these roles: `setBuilderVariables()` (`binding-sites.ts`) finds its
variables, and `declaredBinders()` gives them as it gives the index of a `Sum`. The canonical node has a scope that declares them
(`scopedSetBuilder()`, `library/collections.ts`), so a variable is renamed when a
value would be captured: with `g(p) = Set(p * k, Element(k, Integers))`, `g(k)`
is `Set(k * k_1, Element(k_1, Integers))`. The domain of a membership is read
outside that scope. A `Condition` is held as written, so its names are found by
their spelling. In the first operand of `Solve`, a set of an equation and a
domain (`{x^2 = 4, x ∈ 1..5}`) is a set of equations and binds nothing.

Some parts of an operand of a binder are outside the scope of its variables: the
bounds of a clause (the last `k` of `Sum(k, Limits(k, 1, k))`) and the domain of a
set-builder. `outsidePartsAt()` (`binding-sites.ts`) gives them. A walk that
tracks the names that a binder shadows visits the operand with
`mapOperandParts()` or `someOperandPart()`, and does not apply the rule itself:
the free variables, `subs()`, `isSame()`, `simplify()`, the renames and the check
of a read before a declaration do so. The walks that replace the parameters and
the locals of a call by their values at its end use it through
`rewriteOperandWithOwnScope()` (`binders.ts`), with the replacement of a `Rule`
and a stage of a `Pipe`. The names that shadow a whole operand are
in `shadowedInOperand()`. An evaluated set-builder that stays symbolic already
holds the values that the variables of the running calls and blocks have at its
evaluation (`setBuilderOverRunValues()`, `library/collections.ts`).

The roles are consumed in a fixed order when an application of a binder is
canonicalized (`canonicalizeBinder()`, `box.ts`). The roles are read on the
operands as written. The engine creates the scope of the operator and
declares in it the variable of each `bound` operand and the index of the first
`clause` operand; the canonical handler declares the index of each later clause
just before it canonicalizes that clause, so that an earlier clause does not
see it. The clauses of `Sum` and `Product` are an exception: their role is
`unordered`, and the engine declares every index before the first clause, so
that each clause sees every index. Their evaluation nests the clauses by their
dependencies, whatever their order (`nestDependentLimits()`, `library/utils.ts`):
in `Sum(i·j, Element(j, Range(1, i)), Limits(i, 1, 3))`, the `i` of the first
clause is the index of the second, not the imaginary unit. The bounds of a
clause (the collection of an `Element` clause) are still outside the scope of
its own index. The same holds for the collection of a clause of `Loop`,
`Comprehension`, `ParallelLoop` and `ParallelComprehension`, and for the
leaves of a destructuring pattern: in `Loop(body, Element(n, Range(1, n)))`,
the `n` of the range is the `n` of the enclosing scope
(`OWN_INDEX_OUTSIDE_BINDERS`, `binding-sites.ts`). A free name in a bound that
reads another variable than its name reads around the operator keeps that
variable (`withOwnBoundsUnbound()`, `box.ts`): with `let t = c`, the bound of
`sum(t, (t, 0, t))` in a call `g(t)` holds the `t` of the caller, not the local
`t`. Then the engine canonicalizes each `statement` operand as a branch, in
that scope (an assignment of a bound variable there writes the bound
variable), and reads a bare `N` or `D` at a `value` operand of a lazy operator
as a variable (`applyOperatorDefinition()`). Then the `canonical` handler runs.
After the handler, the roles are read again on the operands of its result, and
each site, and each occurrence of the same name in the scope of the site, is
bound to the binding of the operator (`bindBindingSites()`).

The governing value rule is:

> A bound variable is a pure symbol. Its type and in-scope assumptions apply,
> but an assigned value of the same name does not. Free symbols resolve their
> values in value positions. A formula reads ordinary parameters and a
> single name supplying the formula. Its other free names remain literal.

Some forms do not write their variable: `Limit(expr, point)`,
`NLimit(expr, point)`, `NIntegrate(expr, a, b)`, `ND(expr, point)`,
`Integrate(expr, Limits(Nothing, a, b))` (from `\int_a^b expr` with no `dx`),
`D(expr)` and `Series(expr)`. For symbolic formulas, first insert the
arguments and read a name that supplies the whole formula. Find the variable
among the remaining symbols, assigned or unassigned. A constant (`Pi`), a library symbol, a function name,
a symbol bound inside `expr`, and a symbol whose declared type, or the type of
whose value, cannot hold a number (a list, a string, a boolean, a function) are
not candidates. The variable is a bound variable that hides the assigned
value: after `x := 4`, `\int_0^1 \sqrt{x}` is 2/3, and `D(x^3)` is `3x^2`.
When nothing is assigned, the candidates are the unknowns of `expr`.

**EvaluateAt (CE-4090).** An explicit function keeps its parameters.
For a compound expression, first use the unknowns. Only if that would
give a function with no parameters does `evaluateAtLiteral()` in
[core.ts](../src/compute-engine/library/core.ts) try the implicit variable
candidates above. The usual choice among several parameters for a point
or two bounds still applies. A lone name that supplies a stored formula
is a separate case.

With `let n = 7`, `evaluateAt(n^2 + 1, 3)` gives 10 in that cell and
in a later cell on the same engine. With `let c = 5`,
`evaluateAt(c + x, 3)` gives 8 because `x` is unknown,
`evaluateAt(c + 1, 3)` gives 4 and `evaluateAt(t => c + 1, 3)` gives 6.
These [checks](../test/compute-engine/binding/apply-binder-variable-argument.test.ts)
concern numeric assignments. Whether to expand a stored formula inside
a larger expression such as `e + 1` is a separate question (CE-4092).

In `D(expr)` and `Series(expr)`, a function literal with a parameter writes its
own variable, so its free names are never candidates: `D(j ↦ a·j)` stays
unevaluated, and `D(j ↦ a·j, j)` is `a`. The same applies to a list or a tuple
with such a literal, and to `D(D(j ↦ a·j))`. When such a formula leaves a
function, it takes the values of the locals, as with a written variable: with
`g(p) = { let q = p; D(j ↦ q·j) }`, `g(3)` is `D(j ↦ 3j)`.

Boxing before or after an assignment gives the same result only when one of
these is true for each assigned symbol of `expr`:

- the assigned value is a number;
- the symbol was declared, before boxing, with a type that cannot hold a
  number (`list<integer>`, `string`, `function`).

In other cases the two orders can differ. A symbol with no declared type has
an unknown type at boxing, so it is a candidate: boxed before
`L := [1, 2, 3]`, `Integrate(Sum(L)·t, Limits(0, 1))` takes `L` as its
variable; boxed after, it takes `t`.

An integral with no limits, `Integrate(expr)`, is not one of these forms. Its
integrand is a function literal whose parameters are the unknowns of `expr`
(`canonicalFunctionLiteral()`), and a symbol with an assigned value is not an
unknown, so it is not a variable of the integral: after `x := 5`,
`Integrate(x^2)` has no parameter and stays unevaluated, where
`Integrate(x^2, Limits(Nothing, 0, 1))` is 1/3 and `D(x^3)` is `3x^2`. Write
the variable (`Integrate(x^2, x)`) to integrate in a symbol with a value. A
hold function that receives the integral reads it in the scope of the caller
(`heldIntegrandLiteral()` in `function-utils.ts`), so a local of a function
with a value is not a variable either: `hold id(e) = e; function f(x) {
id(Integrate(x^2)) }; f(5)` gives `Integrate(Function(Block(25)))`.

The variable of a definite limit of `Integrate` that names no variable is
bound in the integrand, as a written variable is: it is not an unknown of the
integral. So in `\int_0^1\int_0^1 xy`, the inner integral binds `x` and the
outer one takes `y`.

The canonical form of `Integrate` writes the variable in each limit, definite or
not (`nameIntegralLimits()` in `binding-sites.ts`): `\int_0^1 \sqrt{x}` is
`Integrate(Function(√x, x), Limits(x, 0, 1))`. The names of the parameters of a
function literal are written before the operands are bound, so the scope of the
integral binds them in the bounds too. A later step reads the variable in the
limit and does not look for it again. `Nothing` stays in a canonical limit in
these cases:

- the integrand does not depend on the variable (`\int_0^1 \pi`), or has fewer
  parameters than the integral has limits: the integrand is a constant over that
  limit;
- the integrand is a single name, or a call whose function is not known, which
  can supply the formula at evaluation (`\int_0^1 x`, `\int_0^1 f(x)`);
- a parameter of the literal is a destructuring pattern: the integral stays
  unevaluated.

The forms that are not canonical keep their limits as written, and
`implicitIntegralVariables()` in `binding-sites.ts` reads their variables.

The bounds of an integral are evaluated once, in the scope where they are
written, before a method of integration is chosen (`prepareIntegralInputs()` in
`library/integrate.ts`). A name that the integral binds is the variable of an
enclosing limit and stays a symbol. Any other name is read in the caller, also
when it is spelled as a variable: with `x := 5`, the integral of `[1, 2x]` from 0
to `x` is `[5, 25]`. A method of integration reads the values and evaluates no
bound. The value is exact, also under `N()`: a bound `2π` selects the residue
method, and the quadrature takes the decimal value of the exact one. A sum, a
product, an integral or a bound with an effect is evaluated as the integral is,
so `N()` gives it its decimal value: the exact value of a long sum takes much
more time.

The names in the value of a name are names of the caller too, never the variable
of an enclosing limit. With `a := 1 - x`, the integral of `1` for `x` from 0 to 1
and `y` from 0 to `a` has no value, and is `-4` after `x := 5`. A function takes
the variable as an argument: with `top := x ↦ 1 - x`, the bound `top(x)` gives
`1/2`. When the body of the function also reads a global with the name of the
variable (`h := t ↦ x + t` in the bound `h(x)`), the global must have a value:
without one, the value `x + x` does not tell the two apart, and the integral
stays unevaluated with that bound as written, also when the bound has an effect.

An integral that has no value, also one left in a list or a tuple, keeps its
bounds as written (`withWrittenBounds()`): with `a := 5`, `∫₁ᵃ xˣ dx` stays
`∫₁ᵃ xˣ dx`. A bound with an effect keeps its value there, so that the effect
does not run again. When a bound is a list, the integral for each of its
elements has the values of the bounds.

A parameter can have the name of a constant
(`Integrate(Function(2i, i), Limits(Nothing, 0, 2))`). In the scope of the
integral, `i` is the variable (`canonicalIntegralLimits()` in
`library/integrate.ts`). Outside that scope, `i` is the imaginary unit.

The value of `D`, of `Series` and of an indefinite `Integrate` is an expression
in the variable, in the scope of the caller. When that scope reads the name as a
constant that boxing replaces by its value (`holdUntil: 'never'`: `i`, `e`), no
expression of the caller can hold the variable: `i^2` is `-1` there. The
operator then stays unevaluated (`rebindVariablesOfResult()` in
`library/calculus-formulas.ts`): `Integrate(2i, i)` and `D(i^3, i)` are their own values.
A value that does not hold the variable is computed (`D(2i, i)` is `2`), and so
is a value in a scope that binds the name: `(i ↦ D(i^3, i))(2)` is `12`. A call
of a function with a `bind` parameter follows the same rule
(`leavingBindScope()` in `multi-clause.ts`): with `hold h(e, bind v) = D(e, v)`,
`h(i^3, i)` stays unevaluated.

A root of `Solve` or `NSolve` does not hold the unknown, so it has a value also
when the name of the unknown is read as a constant (`i`, `e`, `Pi`):
`Solve(i^2 = 4, i)` is `[2, -2]`. The unknown gets a new name in the equation as
written, before the canonical form reads the constant (`solveForConstants()` in
`boxed-expression/solve-domain.ts`). The operator stays unevaluated when the
answer holds the unknown (`Solve([i + y = 3], [y, i])`), when a function that the
equation calls reads the name, or when the equation has a `Parse`. The solution
of `DSolve` holds its variable, so `DSolve` follows the rule of `D`. An unknown
function of `DSolve` or `RSolve` with the name of a constant leaves the operator
unevaluated.

The value of `Derivative` is a function literal, which binds its parameters, so
it has a value for these names too: `Derivative(i ↦ i^3)` is `i ↦ 3i^2`. The body
is differentiated in terms of holes (`literalBodyOverHoles()` in
`symbolic/derivative.ts`).

A function literal that a host gives as MathJSON in the `evaluate` or the
`derivative` key of a definition is bound in the scope where the operator is
declared, not in the scope of the operator that reads it. With the key
`t ↦ i·t`, `(i ↦ D(q(i^2), i))(2)` is `16i`: the `i` of the key is the imaginary
unit. The literal of `evaluate` is bound at the declaration, and one of
`derivative` each time it is used (`_derivativeScope`).

- `Limit`, `NLimit`, `NIntegrate` and `ND` take the first candidate in sorted
  order (code-unit order: `y` for `y·z`, `a` for `a·x`). For `NLimit`,
  `NIntegrate` and `ND`, the names bound around the call (a function parameter,
  an index of `Sum`, of a comprehension or of a loop, the variable of `D` or
  `Integrate`) come after the other candidates (`boundNamesLast()`): the
  variable is `x` in
  `g(a) := NIntegrate(a·x, 0, 1)`, so `g(3)` is 1.5, and also in
  `g(x) := NIntegrate(x^2, 0, 1)`, which has no other name. A bound name written
  in the point or in a bound keeps the sorted order: with `y := 5`,
  `slope(x) := ND(x^2·y, x)` is the derivative in `x`, and `slope(3)` is 30.
  A local (`let a = 3`) and the variable of a set-builder keep the sorted
  order, and so does a name that only a stored formula has: with `F := a·t^2`,
  the `a` of `2F` is not the index `a` of a sum around the call.
  `NLimit`, `NIntegrate` and `ND` make the choice again at evaluation when a
  name of the operand got, lost or changed a formula after the call was boxed
  (`staleImplicitOperand()`), so the call has the value of the same call boxed
  at that point. An Epsil program needs this: it boxes
  `nIntegrate(D(F, t), 0, 1)` before `let F = t^3` runs. The variable stays
  while a symbolic operator around the call hides the value of a name. The
  canonical form does not change, and the compilation of such a call declines.
  A parameter to which the running call gives a formula is read as that formula
  (`parameterFormula()`): with `g(p) := NIntegrate(D(p, t), 0, 1)`, the call
  `g(t^3)` is 1. A name of the caller that is also a parameter or a local of the
  function with a value is another variable (`capturedNames()`): with
  `g(p, x) := NIntegrate(p·x, 0, 1)`, `g(x^2, 3)` and `g(t^2, 3)` are both 1.
  A list or a function that leaves the call can hold a numerical operator that
  is evaluated after the call ends. The formulas of the parameters are put in
  its operand, and its variable is chosen again, when the call ends
  (`openNumericalOperands()`): with
  `function g(p) { [nIntegrate(a*p, 0, 1) for a in 1..2] }`, `g(t^2)` is the
  list `1/3, 2/3`. An operand with a written variable (`t => a*p`) keeps it. A
  name of the operand is the parameter only when it has the definition of the
  parameter: the `p` of a list or a callback that is given to `g(p)` is another
  variable. The samples of a numerical operator read a free name of the caller
  by its own definition (`ownNameValue()`), not by the parameter with the
  same name.
- `Integrate` gives each limit that names no variable the next candidate in
  sorted order, when no limit names a variable. A candidate that no limit takes
  stays a free symbol.
- `D` and `Series` take the single candidate, or `x` when there are several
  candidates and one of them is `x`. With several candidates and no `x`, there
  is no variable at boxing time.

  An ambiguous inner derivative stays ambiguous. With `y = 3`,
  `D(D(y*t^3), t)` stays unevaluated. Use `D(D(y*t^3, t), t)` for
  `6t·y` or `D(D(Evaluate(y)*t^3), t)` for `18t`.

Symbolic `D`, `Integrate`, `Limit` and `Series` use `implicitVariableCandidatesAsWritten()`
on the prepared operand. Other forms use `implicitVariableCandidates()`.

A form that writes its variable binds it also when the node is not canonical.
A `Limit` that is a raw or structural node, or held content, writes its
variable after its formula: `Limit(f, y, a)`, `Limit(f, y, a, direction)` or
`Limit(f, To(y, a))`. The canonical form holds the formula as a function
literal with the parameter `y`, so the node as written binds `y` in the
formula and where `y` is written, and its point and direction read the
enclosing `y` (`heldLimitVariable()` in `binding-sites.ts`). The
free-variable walk and `subs()` then give the same result for the two forms.
When the formula does not contain `y`, the canonical form takes `y` as the
variable unless the formula names a function or has a type that is not
numeric (`Limit(Sin, y, 1)` and `Limit([1, 2], y, 1)` take `y` as the point).
The node as written reads that type from definitions: the definition of a
symbol formula, or the result of the signature of the operator of the formula
(`definedType()` in `binding-sites.ts`). So `Limit(t^2, x, 0)` as written
binds `x`, as its canonical form does. When the definitions do not give the
type, `x` stays free: a macro, a signature whose result is broader than a
number (`any` for `If`), an operand that can be a collection (`Sin([0, 1])`
broadcasts to a list), or an operator that is a symbol whose value is not a
function (`c(t)` with `c := 5`). An operator whose `type` handler gives a
narrower numeric type than the result of its signature is read with the
result of its signature.

A form that writes no variable binds the variable that its canonical form
chooses, also when the node is not canonical. In `Limit(f, a)`,
`Limit(f, a, direction)`, `NLimit(f, a)`, `ND(f, a)` and `NIntegrate(f, a, b)`
as written, the first candidate of `f` in sorted order is bound in `f` only,
and the point and the bounds read the enclosing symbol of that name
(`implicitFormulaVariables()` in `binding-sites.ts`): `Limit(sin(y)/y, 0)`
with `y` replaced by 3 stays the limit `1`. A formula that is a function
literal or a formula with an anonymous slot (`_`) binds no
symbol here. An unassigned scalar name in `Limit` can itself be
the variable. A stored formula supplies candidates after insertion.
For compound input the candidates are read from the formula as
written, and the canonical form reads them from the canonical formula: the two
differ when canonicalization removes a candidate (`0·x + y`).

Shielding hides the value of the definition of the variable for the extent
of the evaluation (`withValueShield()`, `boxed-expression/utils.ts`;
`boxed-expression/hidden-values.ts`): a read of the value finds none, the type
and the assumptions are kept, and nothing is written on the definition, so a
shield can run inside a type derivation.

A `Limit` also hides the values of the coefficients of its operand, and it puts
them in place when there is no closed form in the symbols. Each coefficient is
read through the binding of its occurrence, not by its name
(`coefficientValues()`, `boxed-expression/utils.ts`): with
`g(p) = { let k = 3; limit((p^2 - 9)/(t - 1), t, 1) }`, the `k` of `g(k*t)` has
no value, and the limit stays unevaluated.

## Rebuilding a scoped node

Any pass that rebuilds a node owning a local scope — `.subs()`, the
`rewriteWithBinders` walk, a canonical handler reshaping its operands — must
rebuild it onto THAT scope, never onto a fresh one. A fresh scope is parented
at the rebuilding site's ambient scope, so a binder nested inside the rebuilt
one keeps a `parent` pointing at the original outer scope while the rebuilt
node advertises a different one. The chain from the inner body then no longer
reaches the outer binder's index, and an index whose name collides with a
library constant resolves to the CONSTANT — `i` to the imaginary unit, `e` to
Euler's number. The failure is silent: the rebuilt expression reports
`isCanonical` and serializes identically to a directly-built one, and only the
OUTER binder's name is affected, so an index named `p` disguises a tree an
index named `i` gets wrong.

The scope of a pending formula (`Integrate(y, Limits(x, 0, i))`, whose
integrand is a symbol) declares no variable: the variable is declared when the
formula is known. A rebuild passes that scope too, and when the new operands
make the formula known, the node is bound in the scope where it was written,
in a new scope with the same parent (`isUnboundPendingScope()`,
`operand-evaluation.ts`). The pending node keeps its empty scope, because each
later call binds its own formula. The names of a replacement are names of the
caller: `subs()`, `map()` and `replace()` bind a name of a replacement in the current
scope first when it has another definition where the formula was written
(`boundInCaller()`, `function-utils.ts`).

A pass that runs BEFORE any scope exists — the partial `CanonicalForm[]`
pipeline — cannot preserve a scope, so it owes the bound variables the
complementary guarantee: it must not resolve them at all. The names come from
the operator definition's binding sites (`declaredBinderNames`,
`binding-sites.ts`), the only source available to a tree that has no
`localScope` yet. Resolving them instead rewrote `Sum`'s `i` to the imaginary
unit, binding site included. Such a pass must also not call a helper that
canonicalizes by default: `flatten()` (`boxed-expression/flatten.ts`) has a
third parameter `canonicalize` that is `true` unless the caller passes
`false`, and a canonicalization there resolves the bound names against the
ambient scope in the same way.

The shadowed-parameter frames (`_pushShadowedParameters()`) are a dynamic
stack, not part of a scope. While a function literal or a `Block` is
canonicalized, any boxing that runs in another scope (for example the
derivation of a stored function's signature, started by a `.type` read) sees
the names of the construct being canonicalized: a local `b` of the block
captured the free `b` of the called function, and the derived signature was
wrong. Such a computation runs inside `ce._withoutShadowedParameters()`. The
parent of the root scope is `undefined`, so a walk up the scope chain must
stop there.

## Canonical and runtime scopes

Canonicalization establishes identities and types; evaluation owns values.
The definition of a parameter, a binder variable and a block local is the one
that the boxing made (the static definition); an evaluation writes and reads
its value in an activation and makes no definition. The type of a parameter
of a function literal with no annotation is written on its definition once,
when the boxing of the literal ends, from what its uses in the body
required (`TYPE-SYSTEM.md`, "The type of a name with no explicit type").
When a use changed such a type from a number type to another type, the body
is boxed a second time, from its raw form, with the parameter starting at
that type; the first boxing is discarded (CE-1270).

### Block locals

A local of a block is made only by a `Declare` (in Epsil, `let`), and a
`Declare` is allowed only as a statement of a Block, Program or function body.
The name means the local in the whole block.

- `Block(Declare(c, 5), 2c)` is `10`.
- `Assign(c, v)` writes the `c` that is in scope and never makes one. In a
  block, a function body, a binder body, a branch or a loop body, an `Assign`
  to a name that no scope declares is the error
  `assignment-to-undeclared-variable`: `Block(c := 5, 2c)` with no `c` in
  scope. With a global `c`, the same block gives `10` and the global `c` is
  `5`. Outside every Block and Program (`ce.assign('c', 5)`, an `Assign`
  evaluated at the host level), an `Assign` declares the variable in the current
  scope.
- A `Declare` below a statement (in a branch of an `If`, a loop body) is the
  error `declaration-below-statement`.
- Two declarations of one name in one block are the error
  `variable-redeclaration`; a function statement (`DefineFunction`) of a
  block declares its name too.
- A read before the declaration has run is the error
  `read-before-declaration`. The initial value of a `Declare` is computed with
  the outer name: with a global `z = 9`, `Block(Declare(z, z + 1), z)` is
  `10`.
- An assignment in a value operand to a name that is not declared
  (`Sum(Assign(s, s + i), Limits(i, 1, 3))`) is the error
  `assignment-in-operand`.
- The type of a local is the type its `Declare` gives, or the type of its
  initial value as the boxing types it; `unknown` when nothing is known.

A local that holds a function, whether it is declared with a function
literal, assigned one, or made by a function statement, is a variable: its
definition is a value definition with the declared type (`function` when the
`Declare` gives none), and its value in the activation of the run is a
function value. No signature is derived for it from its body, and a call of
it is typed from its declared type. A call with a list argument takes the
list whole when the parameter type of the function value is a collection,
and maps the call over the list otherwise: `(t: list) ↦ Count(t)` applied to
`[1, 2]` is `2`, `(t) ↦ 2t` gives `[2, 4]`, and `(a) ↦ h(a)`, with `h` a
local, maps the call (nothing is derived for `a` from `h`).

### Program bindings

`Program` uses the caller's scope; it does not create a Block activation.
Epsil parsing always produces this container, including for an empty source or
a single expression. Boxing uses the same sequence rules as Block, with type
and protocol declarations first, then global function statements and their
paired signatures, then the remaining statements in source order. The whole
sequence is canonical before evaluation. Function statements keep their global
clause semantics; a variable initialized with a function is still a variable
and cannot be read before its declaration runs.

**A declaration introduces a binding. Assignment updates one.** A later
Program in the same session can declare the same name. Fresh code reads
the new binding. Earlier boxed uses, functions, recursive calls and delayed
computations keep the binding they captured, including its type and effects.
Only an assignment to that binding changes the value those uses read.
Hosts can offer explicit reruns of dependent cells. The engine never
replays their initializers, output, draws or other effects.

A function declaration starts a fresh family in its Program. Define every
overload and its paired signature in that Program. A later Program starts
over even if the old name holds a function literal, an alias or several
clauses. Within one Program preserve forward calls, mutual recursion,
the ordinary duplicate-clause checks and the declaration order of ties.
A child scope continues to shadow its parent. Host declarations, imports,
previously unresolved names, nominal constructors, types and protocols
retain their own rules.

A Program `Declare` establishes a value binding and its assignment contract.
An unannotated mutable numeric initializer uses the existing widened `number`
type; a function initializer or callable alias uses `function`. An explicit
annotation supplies the contract, and a constant retains its data type and
rejects writes. Replacing a function value does not turn the binding into an
operator or adopt the replacement's signature as a new contract. The function
value itself retains its parameter checks, defaults, effects and closure.

Two declarations in one Program are refused. A declaration in a later Program
may replace an earlier declaration, including its type; its initializer reads
the earlier caller binding. Assignment in a later Program instead writes the
existing binding and must satisfy its contract. As with other canonical
expressions, an already boxed initializer keeps its original binding home;
replaying that object does not rebind its initializer to a later declaration.
Fresh Program boxing uses the current caller bindings. This captures binding
identity, not an immutable value snapshot. These rules do not change host
`ce.assign()` or promise snapshots of earlier caller scopes.

A later declaration never changes an earlier function's result or local
contracts. With `let x = 3` and `function g() { let a = x; a }`, a later
`let x = [1, 2]` leaves `g()` at 3. A refused declaration restores the
previous binding. Checking another program leaves it untouched.

Checking uses the canonical bindings and types. Its separate diagnostic flow
can retain a reaching literal or function value at a particular use without
changing a declaration or simulating assignment. Uncertain writes, branches or
effects may discard these facts. Such facts provide argument diagnostics, not
new binding contracts or compilation shape information.

### Import views

An import view is a binding of one scope that holds a definition of another
scope (`src/compute-engine/import-views.ts`). The Epsil `import` statement
makes one through the `Import` operator of `Program`; a host makes one
directly.

- `ce.bindImport(name, { scope: source, name: sourceName }, target)` sets
  the binding `name` of `target` (by default, `ce.context.lexicalScope`) to
  the definition object that `source` holds as an OWN binding under
  `sourceName` (by default, `name`). The two scopes hold the same object, so
  a read through the view gives the current value of the source binding, and
  a function defined in `source` runs in the scope where it was defined: its
  free names resolve there, never in `target`.
- `ce.bindImport()` throws when `source` has no own binding of the name (a
  binding of an outer scope of `source` does not count), and when `target`
  has an own binding of `name` that is not a view. A view can be bound again,
  to the same definition or to another one: a host that runs the exporting
  program again binds the new definition. A `Program` run again in the same
  scope binds its imports again.
- A name binds every namespace that `source` gives it (CE-2178.2, decision
  E1): the definition, and the type record or the protocol record that
  `source` declares under the name, or holds as a view. A record is bound as
  a RECORD VIEW (`bindRecordView()` in `scoped-registry.ts`): the record
  resolves in `target` and the scopes under it under `name`, with no new
  record and no new key, so a value that the source's constructor makes has
  the type that `target` reads. A view is not a declaration of `target` for
  rule SR2 and rule SR4: `target` cannot conform an imported type to an
  imported protocol (`protocol-conformance-not-owned`). A protocol member
  imported without its protocol reaches the protocols that declare it in
  `source` for that member only (the reach of a dispatcher), and an imported
  protocol makes the members of its ancestors reachable, not their names.
  The registry rollback points restore the views and the reach. A method
  call that lowers to a qualified protocol form writes the protocol's name
  when the name reads the record from the lowering scope, and its identity
  key otherwise (`P#2`, or `P#1` for the first record of a name), which
  resolves only where the scope reaches that record for that member.
- A namespace import `import "<file>" as g` binds one view `g::member` per
  export, in every namespace, and binds `g` to a constant whose value is the
  error `namespace-as-value`. `["Module", name, "g"]` reads the member of the
  nearest namespace `g` of the scope chain (a local `g` does not hide it).
  Binding `g` again, or replacing it by a declaration, removes the views of
  the old members.
- `ce.unbindImport(name, scope)` removes a view of `scope` (by default, the
  current lexical scope) and leaves the definition of the owner as it is. It
  returns `false` when `scope` holds no view of that name. `ce.undeclare()`
  refuses a view: it would retire the definition of the owner. The owner's
  definition is not retired, so an expression boxed before the call can keep
  the definition it was bound to: box the expression again to read the scope
  as it is now.
- The record of the views is per scope and per name (a `WeakMap` from the
  scope to a map of its names to the definition bound as a view), not on the
  definition. A name is a view only while the scope binds that definition: a
  binding that replaces a removed view is not a view. The scope that owns the
  definition still writes it, and the importer reads the new value.
- A write through a view is refused and changes nothing. An `Assign`, an
  `AddTo`, a `DefineFunction` or a `Declare` of a name whose binding, found
  from the current scope outward, is a view of the scope that holds it is
  the error value `["Error", ["ErrorCode", "read-only-import", name]]`. One
  exception: a top-level declaration of a `Program` that does not import the
  name replaces a view that its scope holds, as it replaces a declaration of
  an earlier program; the view is removed and the name is an ordinary
  binding of the scope. A top-level declaration of a name that the same
  program imports is `import-conflict`. The host writes `ce.assign()`, the `value` setter
  of a boxed symbol and `ce.undeclare()` throw a `ReadOnlyImportError`,
  identified by its `name` property.
- A declaration in a nested scope (a block local, a parameter) shadows a
  view, as it shadows any outer name, and a write to that local is an
  ordinary write. A `DefineFunction` of a `Program` run in a child scope
  shadows a view of an outer scope too: its canonical form declares the name
  in the current scope before it installs the clause, so the call that
  follows is bound to the new function and the owner's function is
  unchanged.
- The scope of the view counts as a holder of the value of the definition,
  so that the end of a frame of the source scope does not dispose it. The
  view is recorded as borrowed in an inspectable scope: `dispose()` of the
  importing scope leaves the definition of the owner as it was.
- Until the first view is bound (in any engine of the process), the checks
  of the writes return at once.

### Contained runs

A contained run (`executeEpsil()` with `containWrites: true`,
`src/compute-engine/contained-writes.ts`) reads the scopes around its scope
and does not write them. While it runs, the parent of the current scope and
each scope above it are sealed, and so is each array and object whose
construction serial is less than the next serial when the run started, or
was taken by other work while an asynchronous run waited. The
run owns its scope and the scopes under it, the activations made during the
run (`beginActivationRun()`, `boxed-expression/ambient-chain.ts`), and the
arrays and objects it constructs. A write to anything else throws a
`ContainedWriteError` before it changes anything; a `Program` makes the error
value `["Error", ["ErrorCode", "write-outside-run", name]]` from it.

- The checks sit beside the checks of import views: `setSymbolValue()`,
  `assignFn()`, `assertAssignable()`, the `value` setter of a boxed symbol
  and the install of a function clause find the binding from the scope of
  the write outward. A binding of a sealed scope is refused. A binding of a
  scope that is neither sealed nor under the scope of the run (the scope of
  a function made before the run) is allowed only for an activated
  definition whose activation, found from the current scope, was made during
  the run or is under its scope: a call of a function of an outer scope
  writes its own locals, and a closure made before the run does not write
  the locals it keeps. A constant is left to its own check
  (`constant-assignment`). So the refusal does not depend on the source of
  the write: an `Evaluate` of a built definition and a function of an outer
  scope are refused too.
- A declaration in a sealed scope (`declareSymbolValue()`,
  `declareSymbolOperator()` with an explicit scope) is refused. A declaration
  in the current scope is not: it shadows the outer name. A declaration in
  another scope that existed before the run is not refused either: the
  evaluation of the body of a function of an outer scope declares its locals
  again in the scope of the body. A host function that the program calls and
  that declares in a scope of its choice is host code, which the option does
  not contain.
- A type, a sum type or a protocol declared in the scope of the run, or in
  a scope under it, is the run's own: its record belongs to that scope, and
  no other scope resolves through it. The bookkeeping that the declaration
  writes on the engine (the chain of the name in `_typeRegistry` and
  `_protocolRegistry`, the keys of `scoped-registry.ts`, the index of
  protocol members, the dispatchers of the scope) is allowed. A conformance
  is allowed when the record that holds its edge is the run's own (a type or
  a protocol that the run declares, `conformanceHolders()`); an edge on a
  record of a scope around the run, or on the list of a protocol of the
  root, is refused. A declaration in a scope around the run, and a value
  kind, are refused. The static pre-pass (`_staticTypeCheckDepth > 0`) rolls
  its registry writes back, so it may declare anything. A file module that
  fails takes its declarations back (`modules.ts`, `run()`); a key is not
  given twice (`SERIALS`).
- `BoxedArray._store()`, `BoxedArray._swapWith()` and `BoxedObject._store()`
  refuse a value that existed before the run, because a binding of a sealed
  scope can hold it. A value that the run constructs is writable.
- A write is allowed only when each contained run in progress on the engine
  allows it, so a run in a run writes neither what the outer run may not
  write nor the names, the activations and the values that the outer run
  owns outside the inner scope. An activation records every contained run in
  progress when it is made (the runs of several engines can be in progress
  across the waits of their asynchronous routes); a copy of its values for
  the next iteration keeps that record. Each run ends its own entry, also
  when it throws and when another run of the engine started after it.
- Compiled code writes the cells of an array directly, so the option requires
  the `interpret` mode.

### Activations

Every evaluation of a function literal, of a binder and of a block makes an
activation: the values of its locals for that evaluation, with a link to the
activation in which the literal, the binder or the block was itself
evaluated (`scopeActivation()`, `holdBodyLocals()`,
`boxed-expression/ambient-chain.ts`, `function-utils.ts`). A parameter, a
binder variable and a block local are read by following these links from the
activation of the evaluation in progress (`activationRecordOf()`); there is
no search of the stack of evaluations in progress. A binder that iterates (a
loop, `Sum`, `Product`, a comprehension) makes one activation per iteration
(`renewIterationActivation()`). The binder's evaluation frame advances to
the next activation. `ce.contextStack` copies the array of frames, and those
frames are shared. A host that wants to re-enter a specific iteration saves
`ce.context.lexicalScope` and passes it to `ce.pushScope(scope)`.

A function value keeps the activation it was made in. With
`add(a) := x ↦ x + a`, `g := add(2)` and `h := add(10)`, `g(1)` is `3` and
`h(1)` is `11`. When a call or a block ends, a call that was not made (in a
branch of an undecided `If`, in a symbolic integral) has no later run of the
scope to read: the function that it applies gets the values of the parameters
and the locals in place of their names (`functionOverScope()`), except for a
variable that a function writes, which the two functions share. With
`function g(c) { let f = z => z + c; if q > 0 { f(1) } else { 0 } }`, `g(5)`
holds `Apply(z ↦ z + 5, 1)`. A function that is the value itself
(`if q > 0 { f } else { 0 }`) keeps the activation, and its names. The function
of a call that was not made can keep the activation of another scope that has
ended: with `function mk(c) { let k = c; z => z + k }` and
`function g(h) { if q > 0 { h(1) } else { 0 } }`, `g(mk(5))` holds
`Apply(z ↦ z + 5, 1)`. A variable of that scope is replaced when no function in
the code of the scope writes it (`fixedVariablesOf()`): such a writer can be
anywhere, also in a variable of the caller. An assignment does the same, also for
a scope that is still running when its code never assigns the variable (the index
of a loop). The name of a function stays under an operator that reads its operand
as it is written (`acceptsFunctionLiteral()`). The name of a variable stays when the
code of its scope holds `Parse`, which can write any variable, and when its formula
would rename the variable of a calculus operator that also holds the argument
(`renamesReadVariable()`). A closure made in an iteration keeps that iteration:
`for d in [3, 6] { if d == 3 { h = (x => x + d) } }; h(1)` is `4`. A call of
a hold function with a `bind` parameter substitutes each held argument, as
the caller boxed it, into the body: `mySum(k^2, k, 3)` is `14`.

An operator that reads the body of a called function (`D`, `Solve`, `Expand`, …)
reads it outside the activation of the function that made it. Each variable of
an activation that the current scope does not reach is first replaced with the
value it holds then (`functionWithReachableNames()`). With
`function mk(a) { let x = a; z => z * x }` and `f = mk(2)`, `D(f(x), x)` is `2`:
the local `x` is not the variable of `D`. A variable that the current scope
reaches keeps its name and is read there. When the operand applies a function
literal itself, a name that is the variable of the operator stays, as rule 3 of
"The arguments of a call" says. A local function that calls itself has no form
without its name, so the call is evaluated or stays as it is written. A function
that holds some of its operands reads them as formulas, so `D` differentiates the
value of its call, with the variable kept as a name: with
`function times(e, hold f, bind v) { e*D(f, v) }`, `D(times(3, k^2*x, k), x)` is `6k`.

The guard and the body of a case of a `Match` are raw until the case is
selected. They are then boxed as function literals in the static scope of the
activation in progress (`staticScopeOf()`), not in the activation, so the
literal is used again in later calls and iterations: it reads the parameters
and the locals around the `Match` in the activation of each use
(`caseClosure()`, `boxed-expression/match-dispatch.ts`). It is boxed again
when a definition, a declaration or an assumption that the boxing can read
changed. When an activation holds other bindings than its static scope, or
its parents are not the activations of the static parents, the case is boxed
in the activation, for that use only.

### Quotation storage

Assignment and scope exit leave constructed syntax alone. With a parameter
`v` bound to 3, `Hold(v)` records the name and `Hold(Evaluate(v))` records
3. Release resolves the name in the consuming scope. A function value
inserted by an escape retains its lexical environment. A host can still
inspect the bindings of boxed source before construction.

A deferred quotation keeps only the reads its active escapes will need.
The same [quotation boundaries](OPERAND-EVALUATION-MODEL.md) apply when
closing over a parameter, an iterator or a block local. A stored `Rule`
keeps its prepared pattern. Its replacement and predicate can still close
over locals, with named wildcards reserved for the match. A name in them
reads its innermost binding when the rule is made: with `let k = 2`,
`Rule(x, k)` in a function of a parameter `k` holds the argument. A function
literal in them (the predicate, a callback) is boxed when the rule is made and
keeps the activation of that place, as a function value does: with `let k = 2`,
the `k` of `g(7, Rule(Sin(_x), 0, t => t > k))` is 2, also when `g` has a
parameter `k`. A literal that names a wildcard of the pattern, or the index of an
operator around it, has no value before the match. It stays raw, with the values
that its other names have when the rule is made (`snapshotRunVariables()`,
`function-utils.ts`). So does a literal that a call in the replacement uses
(`(t => t + k)(1)`), unless it writes a variable.

**Free names in a match (CE-5257).** When `ReplaceAll` inserts a match,
rename an ordinary binder in the replacement if it would capture a free
name of the match. In `replaceAll(sin(t), Rule(sin(_x), map(t => t + _x, [1])))`
the result is `[t + 1]`, also when the callback parameter is `s`.
When the wildcard itself supplies the variable, as in
`Rule(sin(_x), D(_x^2, _x))`, the derivative at the same match is `2t`.

Structural rules supplied to the engine's `.replace()` can deliberately
introduce a binder. The corresponding structural map rule gives `[2]`.
Keep the [two substitution paths](../src/compute-engine/boxed-expression/rules.ts)
and their [paired tests](../test/compute-engine/symbolic/rules/replace-all.test.ts)
distinct. Avoiding capture of the match alone does not preserve the
destination of a write in a callback created by the rule (CE-5259).

The operands of a lazy operator (`Expand`, `Simplify`, `Rule`) are raw, so a
name in them has no definition. When an assignment stores an undecided `If`, a
raw name in a branch that is a part of the right-hand side as written reads the
innermost binding of its name, which can be a parameter of the running call. A
raw name in any other part of the value can come from the caller: it skips the
parameters (`snapshotRunVariables()`, `function-utils.ts`). A constructor of
an object or of an array stores its fields and cells in the same way.
One exception: when the value of the parameter has a raw name of the caller, the
name of the parameter is read as before, because a later assignment or the end of
the call would read that raw name in the wrong scope (CE-5249).

### Held arguments

The caller canonicalizes a held argument in its own scope. Each read of a
caller local that the callee cannot reach is replaced by its value
(`heldArgumentValue()`, `inlineFrameLocals()`, `function-utils.ts`). The held
operands of a call of another hold function in the argument (`id(id(p·x))`)
are made canonical in the same scope first, at every depth, except a `bind`
operand (`bindHeldOperands()`): their locals have their bindings and are
replaced too, so the nested call gives the value of the same call alone. An
operand that a lazy operator of the library keeps as written
(`Expand(p·x)`) has no binding: a local of the caller in it is the error
`held-argument-reads-caller-local` (`heldUnreadCallerLocal()`). For a
quotation, bind only active escape arguments in the caller. Binding does
not execute an escape if the callee never demands the quotation.

`Block` is sequential: later statements observe earlier declarations and
assignments. A consumer translating a simultaneous assignment must snapshot
all right-hand sides before committing any left-hand side.

A free symbol that a `Block` does not declare is not declared by the boxing:
it is a free name of the scope that the expression is written in. After
`ce.box(['Block', ['Add', 'f', 1]])`, the `f` of the block and a later
`ce.box('f')` are `isSame`, and after `f := 5` the block gives `6`. A host can
box a `Block` first and then make it the body of a function literal: an
occurrence of the name of a parameter is then that parameter
(`ce.function('Function', [ce.box(['Block', ['Add', 'x', 1]]), ce.box('x')])`
applied to `3` is `4`). A function literal behaves the same way:
canonicalization wraps its body in a `Block`, and a free symbol of the body is
a free name of the scope that the literal is written in. So the `f` of
`ce.box(['Function', ['Block', 'f'], 'x'])` and a later `ce.box('f')` are
`isSame`, and the literal applied to `3` reads the value of `f`.

Two literals made by two routes are `isSame`: on an engine where `f` is not
declared, `ce.box(['D', ['Function', ['Block', 'f'], 'x'], 'x'])` and a later
`ce.parse('\\frac{\\mathrm{d}f}{\\mathrm{d}x}')` are `isSame`, and both
evaluate to `0`, also after `f := 5`.

`test/compute-engine/ce-107-function-literal-free-name-is-same.test.ts` holds
this behavior.

## Simplification

The `.simplify()` method is value-blind; the `Simplify` operator evaluates its
argument before simplifying. `HoldValues` exposes value shielding explicitly.
The full simplify/operator split and recursion constraints are normative in
`SIMPLIFY.md`.

## Parse-time scope

Parsing may consult scope for symbol identity and known definitions, but a
partial or structural parse must not create durable declarations as a side
effect. Structural-tier parsing preserves written structure; semantic
canonicalization and declaration happen only at the documented funnel. Open
hardening work remains in `plans/2026-08-04-parse-scope-control-design.md`.

## Invalidation

Every binding mutation reports through the engine state-event funnel. Directly
incrementing a cache version at a write site bypasses the dependency model and
is not allowed. The effects and cache axes are described in
`EFFECTS-MODEL.md`.

## Lazy view context lifetime

A collection keeps the activation when it reads a name of it
(`readsActivatedName()`, `lazy-view-context.ts`). The variable of a `D`, a
`Series` or an indefinite `Integrate` counts, although the node binds it: in
`[[D(w^2, w) for k in 1..2] for w in 1..3]`, the inner list reads the `w` of the
outer one. An element given to a reader has the values of the locals and the
indexes of the activation in place of their names
(`BoxedFunction._elementForReader()`), because the reader can keep it after the
activation has ended.

A lazy collection (a `Map` or a `Filter` of an endless range, a lazy
comprehension) keeps the activation it was made in, as a function value
does: the lexical scope of the evaluation that made it, when that scope's
chain holds an activation (`boxed-expression/lazy-view-context.ts`). Each
read of the collection (an element, its count, its finiteness) runs with
that activation as the lexical scope, so a parameter, a binder variable or a
block local is read there, and a global is read when the element is
computed. A collection that reads no such name keeps no activation. A
collection made outside every activation is read in the context of its
reader, which resolves the same names.

A node of a function body is evaluated by every call of the function, so a
collection that is that node itself is copied before it takes the
activation of a call. A rebuild of a collection by the end of a call (the
substitution of the parameter values) carries its activation, and so does
the substitution of the index values into an element of a comprehension
(the inner comprehension of `[[r * c for c in keep] for r in keep]`, which
reads the local `keep` of the call that returns it). A held
collection that a call returns without evaluating it takes the activation
of the call (`adoptHeldLazyViews`, `function-utils.ts`), except in an operand
of a node that binds a name (a comprehension, a `Sum`, a loop). Such a
collection keeps no activation and is read in the context of its reader: the
node reads it under the activation of the node itself (its own record, or the
activation of the call when it is held), and reads its body in its own scope,
where the name has a value. In
`[Mean(Map(r ↦ r, Filter(t, f ↦ f = c))) for c in …]` that a call returns,
the `Filter` reads `c`. The parameters, the locals and the indexes that a held
collection reads are replaced with their values when their scope ends or when an
assignment stores the value (`isHeldView()`, `function-utils.ts`), as in every
other part that was not evaluated: with
`function g(a) { let c = a; if q > 0 { [c*n for n in 1..3] } else { [0] } }`, `g(5)`
holds the comprehension of `5n`. The operand of `NIntegrate` and the stages of a
`Pipe` hold names with no definition. Each one is the variable that its name
resolves to from the innermost node around it that has a scope. A stack of `Map`
views is fused into one loop
(`lowerMapSpine`, `library/map-lowering.ts`) only down to a level that keeps
another activation than the drained map: that level is read through its own
handlers, in its activation. The frame of each call of a fused callback has
the parent that a general call has (`definingActivation()`,
`boxed-expression/ambient-chain.ts`): when the scope that the callback is
written in has no activation on the links (the frame of the outer names of a
`let`, the scope of a comprehension), it is a copy of that scope on the
activation of the nearest enclosing scope that has one.

An assignment that stores a lazy collection replaces each operand that is a
variable with the value it holds then (`withOperandValues`,
`library/core.ts`): `xs = filter(xs, p)` filters the collection that `xs`
held before the statement. Each variable that a callback reads is replaced in
the same way (`viewOverSavedValues()`, `function-utils.ts`), read in the
activation of the collection that reads it. A collection that then reads no
name of its activation does not keep it. The operand of `NIntegrate`, `NLimit`
and `ND` gets the same replacement before it is sampled
(`withKeptActivationValues()`), because the compiler and the check for a pole
read a name by its spelling. Not replaced: the variables of a
collection with an effect, other than a random draw, and what a function
defined by a `function` statement reads. A function value that is inserted has
its own variables replaced, read in the scope of its body. An object and an
array are inserted as references.

When a variable of a `D`, a `Series` or an indefinite `Integrate` in a callback
holds the symbol of the same name (`t` that holds `t`), no value is put in the
node: it gets a scope that records the symbol (`savedVariablesScope()`,
`boxed-expression/ambient-chain.ts`), and its value is a formula in that symbol
(`symbolAround()`). An integral with no closed form is then the integral that the
program writes, and not an application at a point,
`EvaluateAt(t ↦ Integrate(q(t), t), t)`.

For any other value, the node is taken at that value: `D(x, t)` with `t` that holds
5 is `EvaluateAt(t ↦ D(x, t), 5)`. The literal is made in the scope where the node
is written (`atPoint()`, `function-utils.ts`), so it reads the parameters and the
locals around the node, and the formula that `x` receives later is read in the `t`
of the literal. The end of a call does the same with a parameter.

A node that has no closed form is taken at the value of its variable when it is
evaluated, where a closed form gets that value (`calculusNodesAtValues()`,
`function-utils.ts`): with `f(t) = integrate(q(t), t)`, `f(5)` is
`EvaluateAt(t ↦ Integrate(q(t), t), 5)`. The end of the call would be too late: with
`f(t, y) = y - integrate(q(t), t)`, `f(5, integrate(q(t), t))` would be 0, because
the integral of the caller has the same spelling. The variable is a parameter, an
index or a local of a block in the scope where the node is written, so the node
that the caller gives for `y` is not taken at 5. A variable of the program stays a
symbol, as it does in a closed form.

When the variable holds a list, the value is the list of the values at each element,
paired with the elements of the other lists that the formula reads
(`openValueForEachElement()`, `library/calculus.ts`). A formula that writes a list
keeps the whole list as its point. The [same pairing](BROADCAST-MODEL.md#nested-calculus-points)
applies when an inner integral or derivative supplies an implicit point.
In a function with a `bind`
parameter, the variable is the one of the call, and the end of the call takes the
node at the value that this variable has for the caller (`leavingBindScope()`,
`multi-clause.ts`).

## Temporary names

`ce.temporaryName(hint, ...avoid)` returns `<hint>_tmp<n>`, with `n` the
smallest integer from 1 for which the name has no definition from the
current scope and does not occur in `avoid`. A temporary is an ordinary
symbol: the caller declares it in a scope it pushes, or uses it as a
parameter or a binder index, and its definition ends with that scope. The
form `<name>_tmp<n>` is reserved for this method; the engine does not
enforce it.

### A program and the names of the library

The definitions of the standard library are immutable for an Epsil program. A
binding that a program makes under the name of a library operator (a
`function`, a `let`, a parameter, a loop variable, a capture) gets a name of
its own in the engine, `programName(name)` (`src/common/program-names.ts`),
and so does each written use of it. The pass that resolves the library
spellings (`resolveLibraryNames()`) makes the change before the program is
boxed. The operator notation, `std::name`, LaTeX and the calls that the engine
builds keep the library name, so none of them can reach the binding.
`writtenName()` gives the name back wherever a name is shown: the serializers,
the messages, the results of `executeEpsil()` and the editor tools. The MathJSON
of a value keeps the engine name, so that it reads back with the same meaning.
A program that itself writes U+02B9 after a library name (`Addʹ`) shares the
binding of `Add`.

The rule does not cover a type or a protocol (type text reads their names),
a name of one letter, or a definition made with the JavaScript API, which
configures the engine.

### Known limitations

- (crafted) A user expression that writes a reserved name (`t_{tmp1}` parses
  to `t_tmp1`) while a temporary of that name is declared in a scope that the
  expression reads gets that temporary.
- (crafted) A temporary held in a stored value, or in an expression boxed in
  a scope that the current scope does not see, is not seen by
  `ce.temporaryName()` when the caller does not pass it in `avoid`: after a
  pop of the scope that declared `s_tmp1`, the next call gives `s_tmp1`
  again, and an expression that holds both reads them as one name.
- (crafted, CE-1114) In a scope where a HOST defines a function with the
  name of a library function (`ce.assign()`, `ce.declare()`), or an Epsil
  program one with a name of one letter (`D`), a simplification or another symbolic
  operation of ANOTHER library function can contain the user's function:
  these rules build their results by name in the current scope. The
  `evaluate` handlers of `D`, `Integrate`, `Limit` and `Series` run with
  the library definition of each operator name that the program shadows
  (`withLibraryBindings()`, `library-shadowing.ts`; CE-3663): with a user
  `Add := (a, b) ↦ a b`, `∫ sin(x)² dx` is `x/2 − sin(2x)/4`, and
  `D(x^3 + x, x)` of a sum made before the definition is `3x² + 1`. A name
  that the operands of the call use with the user's binding, also in the
  body of a user function that they call, is left out, and no name is bound
  again when they call an operator that the program defines with an `evaluate`
  handler: the rules read the user function for it, and the derivative of a
  call whose own name is shadowed, and left out, stays unevaluated
  (`libraryRuleBlocked()`), because some rules rebuild the operator of that
  call by name (the inert partial `Apply(Derivative(Zeta, 1), x)`, the
  recurrence of the Bessel functions). A `D` or a `Limit` whose value holds a
  `Derivative` of a library operator whose name the program shadows also stays
  unevaluated (CE-3881): `Derivative` reads its operator by name when it is
  evaluated, after the handler returns. `Integrate` and `Series` run the same
  test, in the wrapper that the four handlers share (`calculusEvaluation()`,
  `calculus-formulas.ts`). With a user `Zeta` and `Gamma`, the derivative of a
  `Zeta(x)` made before the definitions stays unevaluated, and that of a
  `Gamma(x)` made before them is `Gamma(x)·Digamma(x)`, with the library
  `Gamma`. The rules of `D` also build their results with `libraryFunction()`,
  `libraryFn()` and `libraryExpr()`, as does the `derivative` handler of
  `Arctan2`, for a derivative taken outside the `evaluate` handler of `D`. A
  constant (`Pi`, `EulerGamma`) that the program defines again is not bound
  again. With a user `Add` and `g := t ↦ Add(t², t)`, `∫ g(x) dx` still holds
  calls of the user `Add` (CE-3879). `ce.contourIntegrate()`,
  `ContourIntegrate`, `CircularIntegrate` and `Residue` also run with the
  library definitions, and give no value when an operator that their
  arithmetic uses is left out (`withLibraryArithmetic()`, `contour.ts`;
  CE-4118): with a user `Power`, `∮ dz/sin(z)` of an integrand made before the
  definition is `2πi`, and the integral of a sum with a call of the user
  `Power` has no value. A library given to the constructor before the standard
  ones replaces the standard definition, so no library definition is left to
  bind. A derivative that needs such an operator is written with the sine and
  the cosine when the table has that form (`Tan` with another `Sec`), and
  otherwise has no value (`withoutReplacedOperators()`,
  `library-shadowing.ts`; CE-4375). An antiderivative that holds such an
  operator still calls the replacement (CE-5203).
- (crafted, CE-1148) The result of an `evaluateAsync` handler, and of a host
  `evaluate` handler, is bound by name in the scope current when it is built,
  not to the binding of the call ("Callable resolution" above holds for the
  synchronous handlers of library operators only). A formula made before the
  user assigns a function named `And` gives the user's `And` under
  `evaluateAsync()`; a host function declared again in a nested scope whose
  handler returns a call of its own name gets the inner definition.
