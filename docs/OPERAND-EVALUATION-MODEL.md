# When operators evaluate their operands

This policy applies to new and existing operators. The
[migration examples](#migration-examples) show how to make value
requests explicit in programs written before the change.

## The contract belongs to the operand position

The programmer should be able to predict what runs from the operator and
the position of the operand. An existing assignment, the spelling of an
accessor, or a symbol mentioned in a rule must never silently switch a
position between accepting syntax and accepting a value.

For example, a replacement rule can decide whether a term matches. It
cannot decide whether to call a function in the target before matching.
Changing the rule must not cause that function to print, draw a random
number or write a variable during preparation of the target.

For each form of an operator, specify four things.

1. **Input.** What does the position accept? Distinguish canonical
   expressions from raw syntax, and an identifier from a read of its value.
2. **Scope.** Which names does it introduce, where are they visible, and
   which names are read in the enclosing scope?
3. **Demand.** Who evaluates the operand, in what order, and how often?
   Include skipped branches, repeated bodies and any explicit overrides.
4. **Result.** What is returned, what evaluation follows, and what happens
   when the input is invalid or a decision cannot yet be made?

Different documented forms can have different contracts. For example, a
derivative of a function at a point and a derivative of an expression with
respect to a variable take different arguments. State how the form is
selected. Do not execute an argument speculatively to see which
interpretation gives a useful answer.

## Common contracts

| The operator needs | Default behavior | Example |
| --- | --- | --- |
| A value | Evaluate the operand when demanded. A symbolic result is still a value. | An addend |
| A canonical expression | Prepare escapes, then canonicalize without evaluating the target. | A compound target of `ReplaceAll` |
| A mathematical variable | Use the identifier as written and bind it in the documented scope. | The variable in `D(x^2, x)` |
| A pattern | Preserve pattern structure and the scope of captures. | The left side of a rewrite rule |
| A unit specification | Interpret the entire specification in the unit vocabulary. | The target in `unitConvert(q, m/s)` |
| A computation | The operator decides when to run it. | An `If` arm or a loop body |
| Quoted syntax | Preserve the operand without canonicalizing or evaluating its contents. | `Hold(expr)` |

These are descriptions of behavior. They do not add a second set of
operator flags. In particular, a name in a unit specification, a binding
site, and an assignment target have different meanings even though all
three can be written as a symbol.

### Holding a value operand for optimization

Operators are encouraged to hold and inspect a value operand when that
can avoid intermediate work, allocation or copying. The operand still
supplies a value. For example, `arrayFrom(repeat(0, 1e6))` can fill a
fresh array with a million zeros directly, skipping the temporary list.
The caller need not write `Evaluate` to get ordinary value semantics.

Use the resolved operator, types and effects to establish that the
optimization preserves the result, errors, evaluation order, observable
effects and mutable identity. A user-defined `repeat` may do something
different. If the optimization does not apply, take the ordinary path
without repeating work that has observable effects.

For example, a numeric request through a pure `Take` or identity `Map`
must let a search and the minimum it searches for use the same precision
(CE-5195). A [memoized random sample](RANDOMNESS-MODEL.md#one-instance-one-draw-set-element-memo)
has an additional constraint. Round the elements of that instance so an
exact read and a numeric read in either order consume the same draws
(CE-5205). Check the element count and the draw count through the view.
If a write to the enclosing scope prevents memoization, preserve the
callback's numeric evaluation and check the writes in order.

### Binding and canonicalization

Canonicalization can fold exact arithmetic. It need not preserve the text
or tree the programmer wrote. Use raw syntax when the operation observes
that distinction. Binding determines which definition a name denotes.
Only evaluation reads an assigned value under the
[bound and free variable rule](../ARCHITECTURE.md#bound-variables-free-symbols-and-assigned-values).

With `a = 3` and `x = 5`, `D(a*x^2, x)` gives `2a*x`. Both names
remain literal in the quoted formula. `D(Evaluate(a)*x^2, x)` gives
`6x` because the caller supplies the value of `a` before `D` binds `x`.
Bounds are value positions and can read outer assignments of the same
name. See the [scoping model](SCOPING-MODEL.md).

### Delayed operands

When an expression crosses a call or leaves a block, keep two facts
about each occurrence. Its position determines what the operator does
with it. Its [origin](SCOPING-MODEL.md#a-delayed-result-can-contain-names-from-two-calls)
determines which binding to use if a read is required. A raw operand
can still contain reads. Even a shared symbol object can occur as the
index, a read of the index and an outer bound in `Sum(x, Limits(x, 1, x))`.
With outer `x = 3` the result is 6.

Check the following pair with the branch selected both before and after
the call returns.

- In a function called with `k = 7`, `ReplaceAll(k+y, Rule(k, 3))`
  must give `y+3`. Substituting 7 into the target before matching loses
  the match. The pattern keeps its spelling.
- With outer `x = 9` and parameter `x = 5`, `ReplaceAll(x^2+y, Rule(y, 3))`
  must give 28. The unmatched `x` still needs its binding after the
  replacement. The delayed case currently gives 84 (CE-5251).

Prepare the target, pattern and replacement at their own times as
[specified below](#scope-of-the-decisions). Preserving a read must not
run a skipped arm, change quoted data or lose an active `Evaluate` escape.
Compare the [failed binding trials](plans/2026-12-26-binding-and-scoping.md#results-that-distinguish-the-options)
before widening a scope walk.

### Explicit evaluation and quotation

- **`Evaluate(e)`** requests the value of `e` where the operator accepts a
  computed operand. At that boundary, evaluate once and validate the
  result for that position. Do not fall back to the original spelling on
  failure. For a computed mathematical variable, resolve the request in
  the enclosing scope before binding the resulting symbol. A number is
  an invalid variable, even when it came from a variable with a good name.
- **`Hold(e)`** constructs a quotation on demand. Inside `Hold`, the operands
  of `IsSame`, a `ReplaceAll` target, a `Rule` pattern or a symbolic
  `D`, `Integrate`, `Limit`, `Series`, `JacobianMatrix`, `Solve` or `NSolve` formula, `Evaluate(e)` inserts the computed value,
  including its wrapper if the value is a quotation.
- **`ReleaseHold(h)`** reads `h` and removes one quotation layer if present.
  In a value position it runs the released code. Inside a quotation it
  inserts one subtree without running it.

Construction walks the original syntax from left to right before
canonicalization. Each active escape runs once in the caller's scope.
A failed escape stops construction. Never scan inserted material again
in this pass. Inner quoted positions own their escapes. An unresolved
callee keeps its arguments untouched. Ordinary control flow inside the
quotation is syntax. For example, `Hold(If(False, Evaluate(tick()), 0))`
calls `tick` once, whereas `If(False, Hold(Evaluate(tick())), 0)` never
constructs the quotation. `CanonicalForm(Hold(...))` constructs the
quotation before applying even a partial form.

The [quotation walk](../src/compute-engine/boxed-expression/quotation.ts)
serves execution, effect projection and reference analysis. During
construction, only active escape arguments contribute free reads.
`.symbols` and explicit `.subs()` still inspect quoted syntax.
Use `ce.hold(body)` to load a quotation as data, including a saved body
containing literal escape nodes. `ce.box(['Hold', body]).evaluate()`
executes source. The MathJSON tree itself does not record that choice.

Assignment, parameter substitution and scope exit preserve constructed
syntax. In a deferred quotation they capture the reads needed by active
escapes. See [scope and storage](SCOPING-MODEL.md#quotation-storage).
A structural rewrite can still replace a name inside `Hold`.

Outside these constructors an override applies at the position that
accepts it.
An unselected branch never runs just because it contains `Evaluate`.
In a repeated body, once means once per demand.

Parsing, boxing, type inference and diagnostics must not run a computed
operand to discover its value. If a binder needs a name that will only be
known at evaluation time, keep the body available for binding then.
Do not bind a placeholder and later substitute it through already captured
names. Use the existing type and effect information to check what is known
before execution.

Constructing a symbol from a string is a different operation from
evaluating an expression that should yield a symbol. This policy grants
no indirect assignment, computed declaration or computed pattern binding.
Those would require separate decisions about scope, checking and effects.

### Preserving a symbolic result

A factored scalar polynomial can carry [mathematical letters](SCOPING-MODEL.md#mathematical-letters-in-scalar-polynomials).
Ordinary reads and `N` preserve them. `Evaluate` evaluates the operand
exactly, then resolves the letters in the requesting scope through library
addition, multiplication, negation, powers and division. This walk stops
at other operators, including quotations and collections. A letter may
itself resolve to another polynomial. Each explicit request opens one
layer, so nested requests and `Evaluate(N(p))` must survive canonicalization.
The host method `p.evaluate()` alone is an ordinary read.

With `a = 3` and `x = 5`, the position of each request determines what
survives assignment and function return.

| Expression | Stored quotation |
| --- | --- |
| `Hold(D(a*x^2, x))` | The derivative call itself |
| `Hold(evaluate(D(a*x^2, x)))` | `Hold(2*a*x)` |
| `Hold(evaluate(D(evaluate(a)*x^2, x)))` | `Hold(6*x)` |

If `h` holds the middle result, `ReleaseHold(h)` in a value position
gives `30`. In `D(ReleaseHold(h), x)` the splice supplies `2*a*x` and
the derivative gives `2*a`. A closure inserted as a value retains its
lexical bindings.

An inner quotation owns its own requests. Constructing
`Hold(Hold(evaluate(tick())))` makes no call. Releasing the outer
quotation constructs the inner one and calls `tick` once.

## Migration examples

| Setup and expression | Before (`f2641743e`) | Current behavior |
| --- | --- | --- |
| `let k = [h^2, 3h]`, then `replaceAll(k[2], Rule(h, 2))` | `6` | Match against the access itself. With no match, ordinary evaluation of the result gives `3h`. |
| Same setup, `replaceAll(Evaluate(k[2]), Rule(h, 2))` | `3h` | Read the element first, then replace `h` to give `6`. |
| `let x = 3`, then `replaceAll(Evaluate(x^2), Rule(x, 5))` | `25` | Match against `9`, giving `9`. Without `Evaluate`, the replacement still gives `25`. |
| `let v = x` with `x` free, then `D(x^3, Evaluate(v))` | Unevaluated | Differentiate with respect to `x`, giving `3x^2`. Bare `v` still gives `0`. |
| `[polynomialDegree(x^3*y, Evaluate(v)) for v in [x,y]]` | Two unevaluated calls | `[3, 1]` |
| `let target = "m"`, then `unitConvert(2 km, Evaluate(target))` | Unevaluated | `2000 m`. Bare `target` is a literal unit name and does not consult the variable. |
| `let m = 70`, then `let g = 9.8 m/s^2`, then `m*g` | `686 70/s^2` | `686 m/s^2`. Storing a quantity must preserve its resolved units. |

### Scope of the decisions

- **Replacement (CE-3160).** Prepare the target first, then the rule
  providers in order. A whole name supplies its value as in `Evaluate(name)`.
  An unbound name supplies the symbol. Decide this on the written input,
  before splicing syntax or folding a compound expression. With `k = 7`
  and `r = Rule(k,3)`, `ReplaceAll(k,r)` gives 7. Both `ReplaceAll(k+0,r)`
  and `ReplaceAll(ReleaseHold(Hold(k)),r)` give 3. A known rule stage
  follows the same convention. In `g(Evaluate(f(x)))` the call to `f` runs before
  matching. The same walk prepares a pattern when its rule is constructed.
  Reusing the rule preserves that pattern. Named wildcards bind the
  replacement, which waits for a match. Match canonical expressions.
  The result is evaluated once replacement is complete. A target such as
  `Hold(x^2)` keeps its wrapper through replacement, so the caller can
  release the result later. Use `replaceAll(Evaluate(D(g, t)), Rule(t, 3))` to replace
  in a derivative. Differentiating a replacement is a separate case
  (CE-3337).
- **Mathematical variables (CE-3188).** Symbolic `D`, `Integrate`, `Limit`,
  `Series` and `JacobianMatrix` prepare escapes in the literal formula and requested names in the
  caller, then bind once. A bare formula name supplies its stored
  value. Ordinary parameters also supply their values in compound formulas.
  A mathematical variable shadows either source (CE-3850). Orders, bounds, points and
  directions are values. Order zero returns the prepared formula. Keep the `D` node
  until evaluation so `D(random(), [x, 0])` returns a call without a draw.
  An integral, limit, series or derivative that stays symbolic does not
  outlive the names of its call. When a function, a block or an iteration
  ends, the values of its parameters, locals and index replace these names
  in the formula, as they do in a closed form. With
  `f(a) = integrate(max(a, sin(x*w)), (x, 0, 1))`, `f(2)` is the integral
  of `max(2, sin(x*w))`. A `D` or a `Series` with no variable written keeps
  its names, since replacing one would choose the variable.
  A pipe supplies its topic as a value in the formula slot. Polynomial operations resolve a requested
  variable before shielding it. A constant result warrants no warning.
- **Units (CE-3090).** A literal unit is excluded from variable reads,
  substitution, storage and scope exit. A computed unit is a read until
  the handler validates it. The resulting quantity has a literal unit.
  A call in a literal unit (`quantityUnit(q)`) gives an `unknown-unit`
  error that names the request to write, `Evaluate(quantityUnit(q))`. In
  `isCompatibleUnit` and `unitDimension`, any operand that is not a unit
  gives this error.
- **[Equality](EPSIL-LANGUAGE-MODEL.md#equality-surfaces) (CE-3120).**
  `Same` / `===` takes values. `IsSame` takes raw expressions, including
  parameters and loop variables, after preparing escapes as above.
  In a value position the evaluator runs the whole
  `ReleaseHold` call so its handler can release one layer (CE-3373).
- **Canonical comparison.** `CanonicalForm` applies the requested forms
  inside one outer `Hold` and returns the result held. Nested quotations
  remain intact. Use `canonicalForm(evaluate(h))` for a stored quotation.
  With `x = 3`, `canonicalForm(Hold(x + 0)) === Hold(x)` is true.
  The same comparison with `Hold(3)` is false.
- **Separate issue.** CE-3329 tracks type precision for open broadcast shapes.

### Variable lists

`Solve`, `NSolve` and `JacobianMatrix` take literal variables. With
`let vs = [y,x]`, the gradient `jacobianMatrix(x*y, vs)` is `[0]`.
Use `jacobianMatrix(x*y, Evaluate(vs))` for `[x,y]`. A request can
supply a single symbol or an ordered sequence of names. A spread such
as `[...vs, z]` already requests a collection. A computed result is
validated once and never treated as a new request.

The Jacobian prepares the formula once for the whole matrix, then
prepares the columns in order. In a function, each derivative is computed in
variables of the matrix, then all of them are taken at the values around it, as
the variable of a `D` is. With `g(x, p) = jacobianMatrix([p*y, 1+x], [x, y])`,
`g(3, x^2)` is `[[6y,9],[1,0]]`. A stored list supplies a system,
and a scalar supplies a gradient. A named
function supplies its body and its declared parameter order.

The Jacobian and both equation solvers share the same preparation
and validate supplied names with `variableNames()`. The solver
retains the written order when flattening literal lists. A domain and
its condition stay attached to the names supplied by a request. Only
a constant collection can be a trailing domain. The solver resolves
names before shielding them during equation reduction.

### Solver inputs

`Solve` and `NSolve` read a bare first name once in the caller unless
it names an explicit unknown. The supplied value determines whether the
input is an equation or a system. Ordinary function parameters supply
their values even inside written lists and equations. Other coefficients
stay symbolic. Prepare explicit requests in the equation before requests
for unknowns. Infer omitted unknowns from the prepared equation.
`NSolve` approximates solutions while literal coefficients remain symbolic.

`FindRoot` and `FindFit` read the equation and the model in the same way,
with one difference: a bare name that a spec binds is the unknown, and its
assigned value is not read. With `x = 5`, `findRoot(x, [(x, 1)])` searches
for `x = 0`. The parameter specs and the variables are literal, so use
`Evaluate(ps)` or `[...ps]` for stored specs. Starts, bounds and options
are values. A bare `ps` that holds a collection, and a name inside an
equation whose value mentions an unknown, give an error that names the
request to write.

### Other operators checked

In contrast, `isUnindexedCollectionValue()` and the restriction checks
in `control-structures.ts` inspect a value to decide its shape. The
operand already has a value role. They do not choose between a name and
a value. Quotation, branches and loops still own when their contents run.

## How to audit an operator

Start with the existing mechanisms. Identify which one owns each step
before adding another test of a head name or a new flag.

| Inspect | Question |
| --- | --- |
| `OperandRole`, `operands` and `lazy` in [types-definitions.ts](../src/compute-engine/types-definitions.ts) | What does the handler receive? A non-lazy `held` position still participates in validation and broadcast. A lazy handler receives raw operands and owns preparation. |
| `operandRoleSites()` and `canonicalizeBinder()` in [binding-sites.ts](../src/compute-engine/boxed-expression/binding-sites.ts) and [box.ts](../src/compute-engine/boxed-expression/box.ts) | Does a computed name become available before the body is bound? Which scope evaluates bounds and computed names? |
| `snapshotRunVariables()` and `resultOverRunLocals()` in [function-utils.ts](../src/compute-engine/function-utils.ts) | Does substitution or leaving a scope turn a name into a value, capture a free symbol, or enter a unit or quotation? |
| [Explicit requests and literal unit positions](../src/compute-engine/boxed-expression/operand-evaluation.ts), [operand preparation](../src/compute-engine/boxed-expression/hold.ts) and [unit conversion](../src/compute-engine/library/units.ts) | Which special cases become redundant once the caller requests evaluation explicitly? |
| `holdClass`, [effect inference](EFFECTS-MODEL.md) and [conditional evaluation](../ARCHITECTURE.md#symbolic-conditionals-and-effects) | Do quoting, forcing, skipping and repeating expose the right effects? A symbolic conditional cannot defer a known impure effect. |
| [Epsil diagnostics](../src/epsil/static-diagnostics.ts), type handlers and [compilation](COMPILATION-MODEL.md) | Do these consumers agree with evaluation about what is a read, a binding or a computation? Can the compiler preserve the contract or must it decline? |

Compare a free name, an assigned name, a parameter, a loop variable, a
literal, an access and a call. Try a matching and a nonmatching rule.
Use a counter to detect premature, duplicated or skipped work. Check the
stored result as well as the immediate result. Exercise the applicable
MathJSON, Epsil, LaTeX, synchronous, asynchronous and compiled routes.

For a discrepancy, record the program, current result, intended result,
contract responsible and simplest migration. Measure affected examples,
tests, snapshots and corpus programs. A change in existing results is
acceptable when the new rule is clearer and the migration is explicit.
Do not preserve a guess by adding another exception. Update the relevant
guides, diagnostics, examples and changelog in the implementation change.
