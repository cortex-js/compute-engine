# Quotation and evaluation

**Phases 1 through 5 implemented 2026-12-17.** The
[operand evaluation model](../OPERAND-EVALUATION-MODEL.md) and
[equality contract](../EPSIL-LANGUAGE-MODEL.md#equality-surfaces) cover
value equality, raw comparison and canonical comparison of quotations.
Nested escapes work in `Hold`, `IsSame`, quotations supplied to
`CanonicalForm`, `ReplaceAll` targets and `Rule` patterns. Assignment and
scope exit preserve syntax and capture active reads in deferred quotations.
Symbolic `D`, `Integrate`, `Limit`, `Series` and `JacobianMatrix` use literal formulas and prepare requests
before binding. Continue item 5 with the remaining operator families.

## What a programmer needs to know

The operator tells you which operands supply values and which supply
expressions. In a value position, write an expression to get its value.
In a quoted position, write the expression you want the operator to see.

- `Hold(e)` makes a quotation you can store, pass and return.
- Inside a quotation, `evaluate(e)` computes a value and inserts it.
  `ReleaseHold(h)` splices the contents of a quotation without running them.
- Outside a quotation, `ReleaseHold(h)` runs the released expression.
- A parameter, a local variable, a loop variable and a global name follow
  the same rules. Introducing a temporary should leave the meaning intact
  when the same value is supplied in the same position.

For example, let `a = 3`, `x = 5` and `p = Hold(1 + 2)`. Each row starts
with those bindings. The results show expression structure, independent of
printer spacing.

| Expression | Proposed result | Why |
| --- | --- | --- |
| `a*x` | `15` | Multiplication reads both values. |
| `Hold(a*x)` | `Hold(a*x)` | Both names are syntax. |
| `Hold(evaluate(a)*x)` | `Hold(3*x)` | Only the coefficient is read. |
| `Hold(evaluate(p))` | `Hold(Hold(1 + 2))` | The value of `p` is itself a quotation. |
| `Hold(ReleaseHold(p)*x)` | `Hold((1 + 2)*x)` | Splicing preserves the addition. |
| `Hold(evaluate(ReleaseHold(p))*x)` | `Hold(3*x)` | The operand of `evaluate` runs in a value context. |
| `D(a*x^2, x)` | `2*a*x` | Differentiate the written formula. |
| `D(evaluate(a)*x^2, x)` | `6*x` | Differentiate the formula with the supplied coefficient. |
| `D(evaluate(a*x^2), x)` | `0` | The caller supplies `75`. |
| `D(x, x)` and `D(x + 0, x)` | `1` for both | Neither occurrence reads the assignment to `x`. |

For `D`, treat a single name and a compound formula alike.
A symbol-only rule would make adding zero significant, or make the answer
depend on when canonicalization removed the zero.

## Which operands are quoted?

An implicit quotation gives the operator the prepared expression directly.
Only an explicit `Hold` adds a `Hold` wrapper. The operator then decides how
to use the expression. These are separate questions from *when* an operand
is demanded and *where* a name is bound.

| Form | Input and scope | Result |
| --- | --- | --- |
| `a === b` / `Same` | Evaluate operands once in order. Compare whole values structurally, including lists. | A boolean. Keep n-ary adjacent comparison and the existing absence policy. |
| `isSame(a, b)` | Quote both operands. Compare raw trees after escapes, before canonicalization. | A boolean. |
| `canonicalForm(expr, ...forms)` | Apply the requested forms to the expression. For a quotation, splice one layer and work on its contents. | Preserve the outer quotation on a held input. |
| `a == b` | Keep the existing mathematical comparison. | May remain undecided. |
| `replaceAll(t, rules)` | Quote `t` and canonicalize it for matching. Read rule providers as values. Quote the pattern of each rule. | Apply one pass, then evaluate the result. A surviving `Hold` protects its contents. |
| `Rule(pattern, rhs, predicate)` | Preserve wildcard bindings. Keep the existing replacement and predicate contracts. A predicate supplies a function value. | A rule retains its prepared pattern when stored. |
| `D(body, v)`, symbolic `integrate`, `limit`, `series`, `jacobianMatrix` | Quote the formula and variable names. Bind the requested names in the formula. Points, bounds and orders supply values in their documented scopes. | The symbolic operation returns its mathematical result without a second pass reading assignments in that result. |
| `solve(system, vars)`, `nSolve` | Read a bare first symbol by value. Quote compound inputs and unknown names. See [solver inputs](#solver-inputs). | Solutions in the requested order, with numerical approximation for `nSolve`. |

An unevaluated branch, a function body and a loop body are **deferred
computations**. Their existing control flow determines demand. They do
not acquire implicit quotation merely because a handler receives raw
operands. Assignment targets, unit names, declarations, pattern captures
and binding sites keep their own grammars. This proposal grants no
indirect assignment or computed declaration.

[Holding a value operand for optimization](../OPERAND-EVALUATION-MODEL.md#holding-a-value-operand-for-optimization)
is encouraged. For example, `arrayFrom` can inspect `repeat(0, 1e6)` and
fill the array directly. Its input remains a value position, so this
optimization introduces no quotation boundary for escapes.

### Equality changes observable behavior

With `let a = 3`, both `a === 3` and `evaluate(a) === 3` become true.
`isSame(a, 3)` stays false and `isSame(evaluate(a), 3)` is true.
`1 + 1 === 2` stays true and `isSame(1 + 1, 2)` stays false.
`filter([1,2,3], e => e === 2)` still keeps `2`. Copying `e` to a local
before comparing it now works too.

A comparison can now execute effects. If `tick()` increments a counter and
returns it, `tick() === tick()` calls it twice, even for identical trees.
`isSame(tick(), tick())` calls it zero times. Never fold two identical
effectful calls into a single read. Preserve the ordinary error contract.

### Canonical comparison without running the expression

The old `===` could compare canonical forms without reading assignments.
To preserve that operation, let `canonicalForm` use the **splice** meaning
of `ReleaseHold` on a quoted input. Expose one layer, canonicalize the
contents and return the result in a quotation. An ordinary value release
would run the contents. Keeping the result held lets `===` compare the
two values without reading assignments in either tree.

With `let x = 3`, Phase 1 gives these results

| Expression | Result |
| --- | --- |
| `canonicalForm(Hold(x + 0))` | `Hold(x)` |
| `canonicalForm(Hold(x + 0)) === Hold(x)` | true |
| `canonicalForm(Hold(x + 0)) === Hold(3)` | false |
| `ReleaseHold(canonicalForm(Hold(x + 0)))` | `3` |
| `canonicalForm(Hold(Hold(x + 0)))` | `Hold(Hold(x + 0))` |

For a stored quotation `let h = Hold(x + 0)`, use
`canonicalForm(evaluate(h))` to supply the quotation explicitly. Apply
the same one-layer rule to selected forms such as `"Order"`. Keep the
existing behavior for unquoted expressions. Preparing the input may run
explicit escapes once. Canonicalization must never run or replay them.
`canonicalForm(Hold(tick() + 0))` makes zero calls and
`canonicalForm(Hold(evaluate(tick()) + 0))` makes one during construction.
Defer work that needs a computed quotation until evaluation. The current
`CanonicalForm` boxing handler cannot run an escape to discover its input.

**Before Phase 1.** With `ce.assign('x', 3)`, the host could compare
`ce.box(['Add', 'x', 0])` using `.isSame()`. It matched `ce.box('x')`
and differed from `ce.box(3)`. In Epsil, `canonicalForm(Hold(x+0))`
kept the addition intact, while `isSame(evaluate(canonicalForm(x+0)), 3)`
gave true. Wrapping two `tick()` calls in `evaluate(canonicalForm(...))`
executed both calls. These probes motivated the one-layer rule.

## How a quotation is constructed

1. On demand, start from the written tree. Resolve library forms using the
   existing lexical binding rules. A user function called `Evaluate` is an
   ordinary call. Parsing, boxing, type checking and diagnostics run no code.
2. Walk the original syntax in source order, before folding or reordering.
   At each active escape, evaluate its argument **once** in the caller's
   scope. For `Evaluate`, insert the resulting value. For `ReleaseHold`,
   remove one outer `Hold` if present and insert the result. A value without
   a wrapper is inserted unchanged. The splice is one subtree, never a
   spread. Propagate a failed escape without retrying the original syntax.
3. Leave inserted material alone for this pass. A computed expression
   containing another escape cannot make the walker run more code. A nested
   quotation owns its escapes when it is constructed. Copy the nested
   quoted operand untouched. In a call with mixed roles this applies only
   to its quoted positions. Keep raw structure for `Hold` and `isSame`.
4. Validate the prepared inputs for their positions. Resolve computed
   binder names in the caller before binding the prepared formula. Keep
   left-to-right order across operands. For example, a body escape in
   `D(evaluate(f()), evaluate(v))` runs before the request for `v`.
   Bind and canonicalize only where the consuming operator requires it.
5. Finish the operation according to its result contract. Revisiting,
   copying, serializing or returning a constructed quotation never reruns
   its escapes. A fresh execution of the original constructor makes a new
   quotation. Preserve this distinction through asynchronous suspension.

### What a second Hold protects

Suppose `tick()` increments a counter and returns its new value, starting at
zero. Each row starts fresh.

| Constructor | Stored value | Calls during construction |
| --- | --- | ---: |
| `Hold(tick())` | A quotation of the call | 0 |
| `Hold(evaluate(tick()))` | `Hold(1)` | 1 |
| `Hold(Hold(evaluate(tick())))` | A quotation of the inner constructor | 0 |

Ordinary delay and composition need no new operator. Saving `Hold(1)` and
loading it again cannot replay the call. The last row also suffices for
inspecting the source of a *whole constructor*. Releasing the outer layer
runs that constructor, so it calls `tick` once.

The narrower question concerns syntax as data. Suppose an editor wants
the exact subtree `Evaluate(tick())` inside a single quotation, for example
to rename `tick` before running it. A second `Hold` adds a node. Releasing
that layer in a value position executes the escape. Splicing requires the
caller to have obtained the subtree as data in the first place.

In particular, an old stored value `["Hold", ["Evaluate", ["tick"]]]`
can be data today. The same tree as new source asks to run `tick` when
constructing the quotation. Test loading old data separately from running
new source. Prefer distinguishing code and data at the entry points if
that suffices. Require a concrete Epsil use before adding a verbatim form.
An in-memory marker alone cannot survive serialization.

For the motivating example, `let y = a` with `a` free followed by
`let z = Hold(x + ReleaseHold(y))` stores `Hold(x + a)`. Reassigning `y`
has no effect on `z`. In contrast, `let z = Hold(x + y)` stores the names
`x` and `y`. Releasing it later reads those names where it is released.

### Nested quotations and demand

`Hold(Hold(evaluate(tick())))` performs no calls. Releasing the outer
quotation constructs the inner one and calls `tick` once. Likewise, in
`Hold(D(evaluate(p), x))` the formula belongs to `D`. Its request waits
until the derivative is demanded. A bare call `Hold(f(evaluate(p)))`
with an ordinary value parameter inserts the current value of `p` without
calling `f`.

A difficult case is `Hold(If(False, Evaluate(tick()), 0))` in MathJSON
notation. The proposed construction rule makes **one** call while building
the quotation. The `If` is syntax at that moment. By contrast,
`If(False, Hold(Evaluate(tick())), 0)` makes **zero** calls because the
quotation is never constructed. This construction-time rule was agreed on
2026-12-17. Requiring the quotation walker to predict future branch
selection would make it an evaluator. Test `Hold(0 * evaluate(tick()))`
for one call even if multiplication would later erase the term.

## Scope, storage and mathematical variables

A quotation records syntax. A closure retains lexical bindings. Neither a
function return nor an assignment may turn `Hold(v)` into `Hold(3)` just
because a parameter or local named `v` was bound to 3. For example,
`function f(v) { Hold(v) }` returns `Hold(v)` for `f(3)`. Write
`Hold(evaluate(v))` to capture the value. Returning a closure such as
`v => (u => v + u)` must still retain its outer argument. Do not remove
the general machinery for escaping scopes.

An escape reads the enclosing scope of the quotation being constructed.
An ordinary name in the resulting syntax is resolved when consumed. Thus,
splicing `Hold(x^2)` into `D(ReleaseHold(p), x)` deliberately lets the
derivative bind the inserted `x`. A nested binder of `x` still owns its
own occurrences. A function **value** inserted by `evaluate` must keep
its closure. Test an outer and an inner function of the same name, and
an inserted tree with a sum that binds its own index. A raw name that
would capture the wrong variable needs a different spelling or an
explicit value. Do not silently rename the independent variable by
inspecting assignments.

For explicit formula forms the variable is the identifier in the declared
binding position. With `x = 5`, `D(x, x)` gives `1`, `D(evaluate(x), x)`
gives `0`, and `D(x, evaluate(x))` has an invalid variable. To supply a
name despite its assignment, pass a quotation such as `Hold(x)` and splice
it. A formula may contain symbols with types and assumptions. Reading
those facts does not authorize reading their assigned values.

The existing [formula rule](../SCOPING-MODEL.md) follows stored formulas
through free symbols. Under this proposal, with `let p = x^2` and free `x`,
both `D(p, x)` and `D(2*p, x)` give zero. Use `D(evaluate(p), x)` and
`D(2*evaluate(p), x)` for `2*x` and `4*x`. Where the caller needs a
formula independent of assignments, store `let p = Hold(x^2)` and use
`D(2*ReleaseHold(p), x)`. Quoting a number after the formula was already
evaluated cannot recover the original formula.

Variable lists retain literal members, explicit computed members and
explicit spreads. A computed name must be a symbol and a computed list
must contain valid names. Keep domains and conditions attached to the
expanded names. For omitted variables, infer candidates from the prepared
formula using the existing rules for each form. Never chase assignments
to discover additional candidates. Audit forms that accept a function
value, numerical callbacks and point evaluation separately. They have
different contracts from the symbolic forms above.

### Preserving a symbolic result

Use an explicit quotation to keep a result symbolic across assignment or
function return. With `a = 3` and `x = 5`, the proposal distinguishes three
requests.

| Expression | What is stored |
| --- | --- |
| `Hold(D(a*x^2, x))` | The derivative call, still to be performed. |
| `Hold(evaluate(D(a*x^2, x)))` | `Hold(2*a*x)`. Compute the derivative once and insert its result. |
| `Hold(evaluate(D(evaluate(a)*x^2, x)))` | `Hold(6*x)`. Read the coefficient during preparation of the formula. |

The middle row depends on `D` returning its symbolic result without another
evaluation pass. The outer escape cannot recover names lost inside `D`.
If `h` holds that result, `ReleaseHold(h)` in a value position gives
`30` with those bindings. In `D(ReleaseHold(h), x)` the splice supplies
`2*a*x` and the derivative gives `2*a`. A bare result gets no implicit
protection from later evaluation.

### Solver inputs

For `solve`, inspect the written first operand before canonicalization.
A bare symbol supplies its value once in the caller. A list supplies a
system of equations. Otherwise use the value as the solver input. The
type identifies a known list without a speculative read. If the type is
unknown, classify the value already obtained. A type refinement must not
change whether the symbol is read. An unassigned symbol supplies itself.

A compound first operand supplies a literal formula or system with the
usual escapes. The rule applies only at the root. Do not read each symbol
in a written list or repeat the root test on an inserted expression.
Unknowns retain their literal-name contract. Apply the same preparation
to `nSolve` before numerical approximation. Keep existing validation for
other supported system forms.

With free `x` and `y`, let `eqs = [x+y == 3, x-y == 1]`.

| Call | Current | Proposed |
| --- | --- | --- |
| `solve(eqs, [x,y])` | `[(2, 1)]` | `[(2, 1)]` |
| `solve(evaluate(eqs), [x,y])` | Stays unevaluated | `[(2, 1)]` |
| `solve([x+y == 3, x-y == 1], [x,y])` | `[(2, 1)]` | `[(2, 1)]` |

Today `heldCollection()` recognizes a name holding a system. The solver's
[formula reduction](../../src/compute-engine/boxed-expression/utils.ts)
excludes general `Evaluate` because a value read may replace an unknown
or decide an equality prematurely. A direct escape would prepare the
system before reduction. With assigned unknowns, evaluation can still
destroy an equation. For example, when `x = 5`, `x^2 == 4` evaluates to
false. Store `let eq = Hold(x^2 == 4)` and use `solve(ReleaseHold(eq), x)`
to keep the equation intact.

This exception has a visible cost. With `x = 5`, `solve(x, x)` supplies
the constant 5, so there is no root. The written `solve(x + 0, x)` and
`solve(ReleaseHold(Hold(x)), x)` solve for the literal `x` and give
`[0]`. Both of the first two calls give `[0]` today. Test all three through
the parser and MathJSON before accepting a change that folds `x + 0`.

## Effects, types and compilation

Use the [existing effect system](../EFFECTS-MODEL.md) to describe what
runs during construction and what remains deferred. A quoted computation
can carry effects even when constructing the quotation is pure.

| Expression, with `h` already holding `Hold(random())` | Draws now | Draws on one ordinary release of the result |
| --- | ---: | ---: |
| `Hold(random())` | 0 | 1 |
| `Hold(evaluate(random()))` | 1 | 0 |
| `Hold(ReleaseHold(h))` | 0 | 1 |
| `Hold(evaluate(ReleaseHold(h)))` | 1 | 0 |

Obtaining the value of a splice argument can itself have effects. Include
them once. A symbolic operation that later demands code, such as evaluating
a replacement result, must account for that demand too. If the contents or
effects are unknown, preserve uncertainty. A symbolic conditional must
respect the existing restrictions on deferring impure work. Validate the
effect projection against actual calls, including random draws, writes,
errors and cancellation. Distinguish active reads from quoted names in
diagnostics, free-variable analysis, caching and common subexpression
elimination. No parallel purity classifier is needed.

Use the same quotation boundaries in analysis and execution. Resolve a
shadowed library name by binding. For a callee whose operand roles are
unknown, preserve its syntax until the roles can be determined without
executing the callee. A compiled target must preserve demand, scope,
effects and shape or [decline](../COMPILATION-MODEL.md#fail-closed).
Check interpreter results separately so fallback cannot hide a divergence.

## Evidence and migration

**Pre-migration baseline.** Epsil probes at `530ab2d07` gave these results in
addition to the solver examples above. Each row uses a fresh engine.

| Probe | Baseline result | Proposed result |
| --- | --- | --- |
| `let a = 3`, then `a === 3` | false with a warning | true |
| `function f(a) { a === 3 }`, then `f(3)` | true | true |
| `let a = 3`, then `Hold(evaluate(a)+1)` | `Hold(Evaluate(a)+1)` | `Hold(3+1)` |
| `let y = a`, then `let z = Hold(x+y)`, then `z` | `Hold(x+a)` | `Hold(x+y)` |
| Same setup with `Hold(x+ReleaseHold(y))` | `Hold(x+ReleaseHold(a))` | `Hold(x+a)` |
| `function f(v) { Hold(v) }`, then `f(3)` | `Hold(3)` | `Hold(v)` |
| `let a = 3`, then `replaceAll(1+evaluate(a), Rule(a,5))` | `6` | `4` |
| `let a = 3`, `let x = 5`, then `D(a*x^2,x)` | `6*x` | `2*a*x` |
| `let p = x^2`, then `D(2*p,x)` | `4*x` | `0` |

A syntax scan of the 26 [Epsil applications](../../test/epsil/applications/README.md)
at that revision found 121 calls across 10 programs. It counted parsed
calls by the written heads below. A bare first operand is a review lead.
Nested names also matter, and the counts do not predict changed results.
To reproduce, parse each `.epsil` file with `parseEpsil`, walk the raw
MathJSON applications before boxing and count direct calls to the listed
heads. Count a symbol in the first slot before any name resolution.

| Head | Calls | Bare first operand |
| --- | ---: | ---: |
| `D` | 38 | 17 |
| `integrate` | 27 | 3 |
| `limit`, `series` | 16 | 0 |
| `jacobianMatrix` | 7 | 4 |
| `solve`, `nSolve` | 17 | 4 |
| `replaceAll` | 16 | 0 |

Start with the gradient in [symbolic calculus](../../test/epsil/applications/symbolic-calculus.epsil).
It uses `D(f, evaluate(v))`. With ordinary symbolic values it would need
`D(evaluate(f), evaluate(v))`. For a quoted formula use `ReleaseHold(f)`
instead. Also exercise the nested antiderivative check, the three Lagrange
systems, and the beam system in [PDE and structures](../../test/epsil/applications/pde-and-structures.epsil).
Keep their mathematical answers fixed. A mechanical rewrite of every name
would also change literal variables and pattern names.

### Implementation order after review

1. Pin the examples above as paired current and proposed cases. Add a
   counter for skipped, repeated, reordered and duplicated escapes. Try a
   local alias, parameter, loop, closure, shadowed operator, error and
   assignment after construction. Run equivalent MathJSON and Epsil inputs
   and applicable LaTeX forms, synchronously and asynchronously.
2. Verify [canonical comparison](#canonical-comparison-without-running-the-expression)
   on literal and stored quotations before changing `===`. In
   [relational-operator.ts](../../src/compute-engine/library/relational-operator.ts)
   retire parameter substitution and the raw-tree walk around scoped nodes
   once raw comparison works. Retire the `===` portion of
   `sameOfVariableDiagnostics()` and revisit advice for `isSame`.
   Preserve explicit and implicit pipe topics as values. Test the direct
   and qualified spellings and an explicit lambda.
3. Implement quotation construction and effect analysis together. Share
   boundaries across [operand preparation](../../src/compute-engine/boxed-expression/hold.ts),
   [binding sites](../../src/compute-engine/boxed-expression/binding-sites.ts)
   and [effects](../../src/compute-engine/boxed-expression/effects-of.ts).
   Test ordinary release at the root and inside a tuple (CE-3373).
   Replace direct-only forcing only where the new contract applies.
4. Make [storage and scope exit](../../src/compute-engine/function-utils.ts)
   respect constructed quotations. Audit `snapshotRunVariables()`,
   `resultOverRunLocals()` and `bindingKeyedSubs()` with closures, stored
   rules, delayed branches and lazy collections. Remove only proven redundant
   paths. Migrate `ReplaceAll` and rule patterns, including held targets.
5. Migrate symbolic binders one family at a time. Phase 4 covers `D` and
   symbolic `Integrate`. Phase 5 covers `Limit` and `Series`. Phase 6
   covers `JacobianMatrix`. The equation solvers are next. Reassess
   `formulaValueOf()`, `literalWithFormulaValues()`, `heldCollection()` and
   `inlineCallParameters()` after their callers move. Keep name validation,
   capture avoidance, variable ordering and genuine numerical evaluation.
   Reproduce deferred issues against the new behavior before adding fixes.
6. At each step check type and effect diagnostics, compiled parity or
   decline, affected applications and the full suite where required.
   Count changed programs, diagnostics, tests and snapshots. Explain every
   changed answer. Update the corresponding engineering models, Epsil and
   website guides and changelog with each landed contract. Retire this
   plan once the decisions live in those models.

## Questions for review

- **Literal syntax and serialization.** A host loads a stored body as
  data with `ce.hold(body)`. Executing the same MathJSON as source is
  an explicit choice. Keep the question of a verbatim Epsil form open
  until there is a concrete use.
- **Demand and scope.** Pin the boundaries of unknown callees, shorthand
  variable inference and numerical overloads. Check that a single explicit
  escape can capture a symbolic result before any ordinary value read.
