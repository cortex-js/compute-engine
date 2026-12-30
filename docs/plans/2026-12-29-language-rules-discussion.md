# Language rules review

29 December 2026 · Discussion draft · Reviewed checkout `3d78e4ad1`

**The most important opportunity is to make equivalent ways of writing a calculation give the same answer.** The language already has a good organizing principle in [ARCHITECTURE.md](../../ARCHITECTURE.md#language-rules). Several recent decisions undermine it, often in ways that require substantial implementation machinery.

I recommend reopening eight language decisions, retaining several others, and fixing a separate group of implementation defects where the rules are already clear. The current models remain authoritative until a change is approved. Backward compatibility did not constrain these recommendations.

I reviewed the rules first, using the [six-decision-families plan](2026-12-28-six-decision-families.md) as background. Three independent reviewers examined scoping and evaluation, types and errors, and collections and broadcasting. I then compared their findings with the implementation and existing tests, and ran targeted probes against the checkout above.

For a shorter first pass, start with the [proposed rules](#9-proposed-simplified-language-rules) and [decisions for discussion](#10-recommended-order-of-discussion).

## 1. Summary of recommendations

| Priority | Subject | Recommendation | Implementation impact |
|---|---|---|---|
| 1 | Delayed evaluation | Give a computed expression the same meaning whether forwarded or stored | Substantial simplification after initial work |
| 1 | Declared and inferred types | Enforce declarations consistently. Never enforce historical inference | Moderate |
| 1 | Broadcasting | Preserve strict length agreement through delayed evaluation | Moderate |
| 1 | Formula arguments | Make the distinction between functions, formulas and points syntactically explicit | Removes several heuristics |
| 2 | Missing values | Use one representation of absence in the language | Large simplification, significant target work |
| 2 | Matrix arithmetic | Make matrix algebra explicit | Large simplification across the engine |
| 2 | Structural equality | Make every structural equality an equivalence relation | Removes special comparisons |
| 2 | Held operands | Separate quotation from delayed computation | Significant redesign |
| 2 | Replacement | Always match canonical syntax unless evaluation is requested | Small simplification |
| 2 | Symbolic recursion | Base evaluation on decided control flow and resource budgets | Moderate |
| 3 | Numerical evaluation | Give approximation a simpler, explicit accuracy contract | Moderate |
| 3 | Compilation and graphs | Keep host-specific recovery and representation outside language semantics | Architectural simplification |

Priorities indicate discussion order. Implementation impacts are qualitative estimates. I did not benchmark proposed alternatives.

## 2. Names, calls and delayed evaluation

### 2.1 Storing an expression should not change its meaning

**Recommend changing the current rule.**

The [scoping model](../SCOPING-MODEL.md#L448) explicitly distinguishes forwarding an undecided expression from assigning it to a variable.

Consider two implementations of an identity function.

```epsil
function h(k, e) { e }
```

```epsil
function h(k, e) { let r = e; r }
```

With `k = 2`, call either version with

```epsil
h(9, If(q > 0, Simplify(k*x), 0))
```

Now give `q` the value 1 and change the original `k` to 4.

| Implementation | Current result, verified | Recommended |
|---|---:|---:|
| Direct return | `4x` | `2x` |
| Local assignment and return | `2x` | `2x` |

The [existing tests](../../test/epsil/semantics-names.test.ts#L48) deliberately require this difference.

**User perspective.** Extracting a temporary variable changes a calculation. An identity function ceases to be interchangeable with its argument. These are particularly expensive surprises in a notebook, where users routinely introduce names to inspect intermediate results.

**Implementer perspective.** The engine must remember which references have been forwarded, stored, captured or evaluated, even after rewriting the expression. It must preserve lexical identity separately from the decision about when to read the binding.

The six-decision-families investigation demonstrates why repairing just the return path fails. One expression can contain names from different calls.

| Alternative | Consequence |
|---|---|
| Local repair | Fix individual lost captures while retaining the distinction |
| Structural preservation | Carry a binding and a live-or-saved decision for each relevant occurrence |
| **Simplest value rule, recommended** | Capture available values when constructing a delayed value. Leave unresolved names unresolved |

An explicit function remains the way to request a future read of mutable state. Capturing a conditional must not execute its unchosen arm.

This preserves the important mixed-scope result of `8x` in [the paired tests](../../test/epsil/semantics-names.test.ts#L23), while removing an additional distinction about how the result traveled.

#### Related implementation defect

I reproduced [CE-4949](../../issues/CE-4949.md).

```epsil
function a(x) {
  let f = y => y*x
  let r = if c > 0 { D(f(x), x) } else { 0 }
  x = 5
  r
}
a(3)
```

| Timing | Verified result |
|---|---:|
| `c = 1` before the call | `3` |
| `c = 1` after the call | `5` |

The existing rule already requires `3`. This is evidence of the cost of preserving delayed computations through nested closures. I would settle the general value rule before adding another specialized capture walk.

### 2.2 Keep lexical scope and the distinction between a formula and a function

With an unresolved `x` and `G = x²`:

| Expression | Result |
|---|---|
| `D(G, x)` | `2x` |
| `D(x => G)(x)` | `0` |
| `integrate(G, (x, 0, 1))` | `1/3` |
| `integrate(x => G, 0, 1)` | `x²` |

The [scoping model](../SCOPING-MODEL.md#L258) explains this distinction well. Mathematical variable selection and lexical parameter binding express different intentions.

The simplest alternative would require functions everywhere, eliminating selection of a variable in stored formulas. That would make commonplace symbolic mathematics substantially harder. It would also lose the ability to differentiate a formula assembled earlier from other formulas.

The structural improvement is to preserve these two operations explicitly throughout evaluation and rewriting.

One qualification should be clearer. With `x = 5`, I verified that

```epsil
f(t) = t*x
[D(f, x), D(t => t*x, x)]
```

gives `[5, 10]`.

The previously defined function retains its original lexical environment. The literal is written inside the mathematical variable's scope. This is defensible, although the statement that a function argument is evaluated in the caller needs to identify which scope constitutes the caller here.

### 2.3 Replace implicit holding with two explicit facilities

The general contract says a held argument retains the caller's expression and bindings. The [held-argument model](../SCOPING-MODEL.md#held-arguments) introduces an implementation-dependent exception.

I verified that

```epsil
hold function id(e) { e }
function f(p) { id(Expand(p)) }
f(2)
```

returns `held-argument-reads-caller-local`.

Users need to know that `Expand` internally retains unbound syntax to predict this error.

| Alternative | Cost and benefit |
|---|---|
| Local repair | Teach individual lazy operators to preserve the caller's bindings |
| Structural preservation | Give every held operand a caller environment and evaluate it on demand |
| **Simplest language** | Use explicit zero-argument functions for delayed computation and quotations for syntax |

I favor the last option for ordinary user-defined functions. Custom binding forms may still warrant a dedicated macro facility.

Users lose the convenience of defining transparent control structures with ordinary-looking calls. They gain a clear distinction between supplying a value, supplying code and supplying a calculation to run later.

The implementation still needs closures and quotation escapes. It could eliminate much of the machinery that attempts to reconstruct a caller's locals inside arbitrary held trees.

## 3. Formulas and operand evaluation

### 3.1 Select the form of an operator from syntax

**This is the strongest recommendation in the formula family.**

The December 29 decision allowing `D(f, x)` to mean `D(f(x), x)` is reasonable. I would keep it. The remaining problem is that some forms are selected using properties of the supplied expression.

I verified this example, also pinned in [the function tests](../../test/epsil/operators-that-expect-a-function.test.ts#L237).

```epsil
let a = 0
f(t) = 1/t
```

| Expression | Current result |
|---|---:|
| `limit(t => 1/t, a, 1)` | `+∞` |
| `limit(f, a, 1)` | `1` |

The literal makes `a` a point. The named function makes `a` the mathematical variable. Extracting a function literal into a named definition changes the interpretation of the remaining arguments.

The [implementation](../../src/compute-engine/boxed-expression/function-form.ts#L68) examines literal structure, whether names denote constants or functions, and even whether an integral's formula contains a particular symbol.

#### Recommended syntax

| Intent | Proposed spelling |
|---|---|
| Function at a point | `limit(f, a)` |
| Function at a point from above | `limit(f, a, 1)` |
| Formula with a named variable | `limit(e, (x, a))` |
| Named variable and direction | `limit(e, (x, a), 1)` |
| Function over an interval | `integrate(f, a, b)` |
| Formula over an interval | `integrate(e, (x, a, b))` |

Both forms of the preceding example would give `+∞`. The explicit variable form `limit(f, (a, 1))` would give `1`.

**Simplest option.** Reserve a distinct syntactic form for mathematical variable specifications wherever an ordinary value could otherwise occupy the same position.

Users lose some compact positional spellings. Implementers can eliminate ambiguous form selection from canonicalization, evaluation, serialization and numerical variants. This also reinforces the recent decision to stop inferring callback parameters by counting free names.

### 3.2 Replacement should always start with syntax

**Recommend reversing the whole-name exception.**

The [operand evaluation model](../OPERAND-EVALUATION-MODEL.md#L209) defines a special case for a replacement target consisting of one name. With `k = 7`, the following cases illustrate the difference.

| Expression | Current | Proposed |
|---|---:|---:|
| `ReplaceAll(k, Rule(k, 3))` | `7` | `3` |
| `ReplaceAll(k + 0, Rule(k, 3))` | `3` | `3` |
| `ReplaceAll(Evaluate(k), Rule(k, 3))` | `7` | `7` |

The first two targets become the same canonical expression, yet the original spelling determines whether the value is read. I verified the first two results.

**Simplest rule.** Prepare canonical syntax for every replacement target. `Evaluate` explicitly inserts a value.

This removes automatic evaluation of bare names from the direct, asynchronous and staged replacement paths. Users must request evaluation when matching the contents of a stored expression, but can reliably predict when matching causes an evaluation.

The [current tests](../../test/epsil/ce-3160-replace-all-held-part.test.ts#L9) illustrate how much the distinction already affects parameters and accessors.

### 3.3 Solver preparation has contradictory documentation

The [operand model](../OPERAND-EVALUATION-MODEL.md#L285) says an expression inside a numerical equation whose stored value mentions an unknown requires an explicit request.

The [scoping model](../SCOPING-MODEL.md#L308), implementation and [tests](../../test/epsil/expressions-read-as-functions.test.ts#L405) permit it.

I verified that

```epsil
let G = x^2
round(findRoot(G - 4, (x, 1)).parameters["x"])
```

returns `2`.

There is also a disagreement about whether explicit equation requests or unknown specifications run first. The [numeric solver implementation](../../src/compute-engine/boxed-expression/prepare-quotation.ts#L96) prepares specifications first.

**Simplest rule.** Resolve the variable specifications, establish the mathematical variables, then evaluate the formula once.

This works for stored and inline formulas alike. It gives a predictable order for effects and removes the alias exception. A test should distinguish the order using two observable writes.

## 4. Types, absence and errors

The current high-level rule that types describe successful values is worth retaining. Several subsidiary decisions make it difficult to apply consistently.

### 4.1 Unknown information should not be more trustworthy than partial information

**Recommend reversing the unchecked-unknown decision.**

The [type system](../TYPE-SYSTEM.md#L55) checks an overlapping initializer again when its value is read. An initializer whose type is completely unknown is [trusted indefinitely](../TYPE-SYSTEM.md#L215).

I verified the consequence through the engine API.

```ts
ce.declare('xs', 'list');
ce.assign('xs', ce.box(['f', 0]));

// Later, define f to return 5.
ce.assign('f', ce.box(['Function', 5, 'z']));
```

After the definition, `xs.type` is still `list`, while evaluating `xs` gives `5`. A corresponding definition returning `[5]` works correctly.

This is especially problematic for compilation and optimization. A declaration that cannot be relied upon is difficult to distinguish from an inference hint.

| Alternative | Consequence |
|---|---|
| Current | Unknown initializers incur no subsequent validation |
| Simplest strict option | Reject any initializer that cannot be proved to fit |
| **Recommended** | Admit unresolved initializers provisionally and validate their eventual results |

The strict option loses useful symbolic programs. The recommended option can reuse the existing machinery for overlapping types. It adds checks to unresolved data, while leaving proven values alone.

Keep the stricter admission requirements for callable signatures, where arity and effects must also be established.

### 4.2 Inferred types must never become historical contracts

I reproduced [CE-4291](../../issues/CE-4291.md). A function pairs each element of a captured list `L` with an argument.

| Value of `L` | Result of `f(7)` |
|---|---|
| `[1, 2]` | `[(1, 7), (2, 7)]` |
| `[1.5, 2.5]`, after assignment | `incompatible-type` |

The expected second result is `[(1.5, 7), (2.5, 7)]`.

Earlier decisions preserved the original inferred signature and rejected results that fell outside it. The current architecture and six-family plan supersede that interpretation.

**Simplest implementation.** Infer a conservative result for functions that read mutable bindings. Use a more precise result only while the assumptions supporting it remain valid.

A more sophisticated structural alternative invalidates dependent inference whenever a captured type widens. That retains more optimization opportunities at the cost of dependency tracking.

I recommend conservative inference first. Users may see less precise inferred types, but assignments stop creating unexpected runtime contracts. Explicit declarations remain enforceable.

### 4.3 Use one recursive admission rule

The [type model](../TYPE-SYSTEM.md#declared-types-and-absence) requires consistent checking of successful parts at stores, parameters and clause selection.

I verified a disagreement with [multi-clause tests](../../test/epsil/multi-clause.test.ts#L1031).

```epsil
function h(r: record{n: integer, m: integer}) { 1 }
function h(r: record{n: string, m: integer}) { 2 }
```

| Call | Current | By the rule |
|---|---|---|
| `h({n: 1, m: 1})` | `1` | `1` |
| `h({n: 1, m: Missing})` | Undecided | `1` |
| `h({n: Missing, m: 1})` | Undecided | `1` |

The second call has one applicable clause. The third has two applicable clauses, and declaration order breaks the tie.

The important distinction is between an unresolved value and a value known to be absent. Waiting longer cannot resolve an already absent field.

**Recommendation.** Use one recursive admission operation for declarations, parameters and clause selection. Check outer structure, successful components and literal constraints independently.

The simplest alternative propagates any absence before calling a function. That loses functions designed to inspect missing data, provide defaults or use another coordinate. I would preserve those capabilities.

The current implementation distributes parts of the decision between [overload selection](../../src/compute-engine/boxed-expression/overload.ts#L1663), [value membership](../../src/compute-engine/boxed-expression/value-membership.ts#L248) and ordinary argument checking.

### 4.4 Adding an overload should not change the meaning of `NaN`

**Recommend reopening the numeric parameter exception.**

I verified these results.

| Definition | Call | Result |
|---|---|---|
| `f(n: integer) = 7` | `f(NaN)` | `7` |
| Add `f(s: string) = 8` | `f(NaN)` | Type error |
| Both clauses | `f(Missing)` | `7` |
| Reverse clause order | `f(Missing)` | `8` |

The [error model](../ERROR-MODEL.md#L1669) deliberately distinguishes single-clause and multiple-clause functions. One motivation is preventing recursive numerical functions from repeatedly calling themselves with `NaN`.

The user-visible cost is that adding support for strings can change the behavior of an existing numeric call.

**Simplest consistent rule.** Use ordinary numerical membership for `NaN` at every boundary. `integer` and `real` refuse it. `number` and `real | nan` admit it.

This removes the [single-clause exception](../../src/compute-engine/function-utils.ts#L15310), preserves finite type guarantees and addresses the recursive example.

Users who want to handle `NaN` explicitly must broaden a parameter or use an earlier presence check. If the broader absence redesign below is accepted, fewer normal programs would encounter this distinction.

### 4.5 Use one language-level representation of absence

**This is the largest opportunity for simplification in the error model.**

Today the value representing an unmatched selection depends on the operator, type and surrounding collection.

| Situation | Current representation |
|---|---|
| Absent number | `NaN` |
| Absent point | A point of `NaN` coordinates |
| Unselected Boolean cell | `False` |
| Unselected color cell | Color with `NaN` channels |
| Other absent data | `Missing` |
| String under a list condition | Rejected |

Some of these rules directly encode rendering requirements of Tycho. See [the broadcast model](../BROADCAST-MODEL.md#L368).

I verified two particularly surprising consequences.

```epsil
If(False, (1, 2))       // (NaN, NaN)
Which(False, (1, 2))    // Missing
```

And the following is rejected even though every position is covered.

```epsil
Which([True, False], "hot", True, "cold")
```

The [current tests](../../test/compute-engine/types/collections/elementwise-which.test.ts#L374) explicitly require these behaviors.

| Design | User consequences | Implementation consequences |
|---|---|---|
| Local repair | Accept covered string selections | More coverage analysis and special cases |
| Preserve behavior structurally | Same results, fewer disagreements between paths | Centralize marker selection across interpreter and targets |
| **Simplest language, recommended** | Every unmatched result position contains `Missing` | Remove type-specific selection rules and move representation choices to target adapters |

Under the recommended rule, the two unmatched point expressions both give `Missing`. The string selection gives `["hot", "cold"]`.

Keep these distinctions.

- An absent list differs from a present list containing absent cells.
- A mathematical `NaN` can still represent an undefined numeric result.
- `Nothing` remains the result of a statement with no value.
- An `Error` retains its diagnostic.

The existing presence operations can continue recognizing numerical non-values where useful.

**Cost.** Compiled representations, typed arrays and plotting interfaces need an encoding of presence. Some require masks, reserved representations or declines. Tycho would need to translate absent colors, points and Boolean regions into its rendering conventions.

That is substantial work. It would remove a considerable amount of language complexity currently spread through selection, type inference, arithmetic, accessors and compilation.

I would make the language decision independently of the choice of efficient target representation.

### 4.6 Keep failed parts accessible

**Recommend retaining the December 28 error propagation decision.**

The [error model §3](../ERROR-MODEL.md#L964) establishes a useful property. A failure belongs to the operation or component that failed.

I verified several existing deviations. Let `err = numberFrom("bad")`.

| Expression | Current result | Required result |
|---|---|---|
| `(t => t[1])((2, err))` | Unevaluated application | `2` |
| `map(t => t[1], [(2, err), (1, 2)])` | `[err, 1]` | `[2, 1]` |
| Assign `err` to `x` previously holding `1`, then read `x` | `1`, with diagnostic | `err`, with diagnostic |

These correspond to [CE-4849](../../issues/CE-4849.md) and [CE-5497](../../issues/CE-5497.md).

The simplest competing rule would fail an entire operation whenever any nested component contains an error. It would discard good coordinates, rows and fields. That is an unacceptable loss for a mathematical data-processing language.

The structural improvement is to separate four decisions.

1. Rejection of malformed syntax.
2. Evaluation of an argument to a value.
3. Admission of the successful components.
4. Demand for specific parts of the value.

The present implementation still performs some recursive failure checks before it knows what the consumer needs.

#### One rule worth tightening

The error model says a whole argument that evaluates to an error prevents an ordinary call, even when the function ignores it. A nested error can pass through.

I would keep this as the ordinary strict-call convention. A function explicitly inspecting errors needs a separate contract. The documentation should say that an ordinary call requires a successful **outer value**, which makes this boundary easier to predict.

### 4.7 Include `Nothing` in inferred collection types

The [error model](../ERROR-MODEL.md#L191) explicitly keeps `Nothing` as a present element, while excluding it from inferred list element types.

I verified that `[1, Nothing]` reports `list<integer>`.

Consequently, [linear algebra](../../src/compute-engine/library/linear-algebra.ts#L2551) contains a dedicated recursive search for `Nothing` inside operands admitted as numeric.

**Simplest rule preserving the value.** Infer a type including `nothing`, for example `list<integer | nothing>`.

Users gain accurate information and earlier diagnostics. Some numerical errors move from evaluation to admission. Implementers can remove checks that recover facts deliberately discarded during inference.

Merging `Nothing` with `Missing` would simplify the type model further, but it would change `Nothing ?? 3` and erase the useful distinction between a completed statement and absent data. I would keep them separate.

## 5. Collections, broadcasting and matrix algebra

### 5.1 Preserve strict broadcasting and explicit pairing

**Keep the distinction. Fix the delayed execution path.**

The [broadcast model](../BROADCAST-MODEL.md#the-rule) draws a useful distinction between elementwise operations and explicit pairing.

- `a + b` requires matching lengths.
- `Zip(a, b)` intentionally stops at the shortest input.

The implementation loses that distinction when length is unknown. I reproduced the documented residue.

Evaluate the following before `n` has a value.

```text
Less(Range(1, n), [2, 2])
```

Then assign `n` and evaluate again.

| `n` | Saved expression | Fresh expression |
|---|---|---|
| `2` | `[True, False]` | `[True, False]` |
| `3` | `[True, False]` | `incompatible-dimensions` |

The delayed expression has become an ordinary `Map`, whose pairing semantics truncate the longer input. This is a silent loss of data.

| Alternative | Assessment |
|---|---|
| Always truncate | Simplest implementation, unacceptable data loss |
| Always require equal lengths | Eliminates useful pairing with streams |
| **Retain the original operation until lengths resolve** | Simplest sound repair |
| Strict lazy pairing primitive | More general structural solution for streaming |

I recommend retaining strict intent until execution, including in compiled lowering. A strict pairing primitive is justified where retaining the original operation cannot support streaming.

See the [documented limitation](../BROADCAST-MODEL.md#L194) and [collection implementation](../../src/compute-engine/collection-utils.ts#L6143).

### 5.2 A tuple should always be one tuple

The architecture says a tuple is one item. The point-list machinery gives tuple-like syntax additional interpretations depending on its operands.

I verified the unresolved and scalar cases covered by [point-valued-functions.test.ts](../../test/compute-engine/binding/point-valued-functions.test.ts#L203). The test also covers the list case.

| State of `z: real \| list<real>` | `PointList(z, (5, 6))` |
|---|---|
| `z` unresolved | Type error |
| `z = 3` | `(3, (5, 6))` |
| `z = [1, 2]` | Type error |

The early error contradicts the rule that an early answer must remain valid after an allowed assignment.

The local fix is to wait until the component's shape is known. The structural alternative is to share component classification between typing, evaluation and indexing.

**Simplest language.** Tuple syntax always constructs a tuple. Explicit pairing constructs a sequence of tuples. Explicit point-list construction accepts numeric coordinates only.

For example, given `a = [1, 2, 3]` and `b = [10, 20]`:

| Expression | Proposed result |
|---|---|
| `(a, b)` | `([1, 2, 3], [10, 20])` |
| `Zip(a, b)` | `[(1, 10), (2, 20)]` |

This would remove context-dependent interpretation in [function construction](../../src/compute-engine/library/core.ts#L8918). Users lose graph-oriented shorthand. A graph importer can still translate its own notation into the explicit operation.

### 5.3 Make matrix algebra explicit

**This is the most consequential arithmetic decision to reopen.**

The current rules select matrix products and powers through a combination of shape, exactness, operator spelling and inferred type.

For `A = [[1, 2], [3, 4]]`, I verified these results.

| Expression | Result |
|---|---|
| `A^2` | `[[7, 10], [15, 22]]` |
| `A^2.0` | `[[1, 4], [9, 16]]` |

The difference extends to derivatives, as [these tests](../../test/compute-engine/collections/multiply-matrix-product.test.ts#L934) demonstrate.

The [broadcast model](../BROADCAST-MODEL.md#L547) also explains why a derivative of `sin(t*W)` may need an artificial broadcastable function to keep a generated product elementwise after a subsequent assignment.

This is unusually strong evidence of architectural cost. The engine has to preserve mathematical intent that ordinary multiplication syntax cannot unambiguously express.

| Design | Advantages | Disadvantages |
|---|---|---|
| Current inferred matrix algebra | Familiar mathematical notation | Shape-dependent meaning, exactness-sensitive dispatch, difficult rewriting |
| Explicit matrix value kind | Familiar operators on an explicitly identified matrix | Adds a value distinction and conversion rules |
| **Explicit matrix operations** | One meaning for ordinary list arithmetic, straightforward symbolic differentiation | More verbose linear algebra |

I recommend the third option.

```epsil
A * B                 // Elementwise
A^2                   // Elementwise
A^2.0                 // Elementwise
matrixMultiply(A, B)  // Matrix product
matrixPower(A, 2)     // Matrix power
```

Dedicated mathematical notation could be provided for matrix products.

Users gain predictable array arithmetic. Matrix users lose some traditional notation. The implementation could remove a significant number of grouping restrictions, shape-dependent rewrites, generated cellwise wrappers, exactness-preservation requirements and compilation decisions.

If retaining conventional matrix notation is essential, the explicit matrix value kind is the better compromise.

### 5.4 Unknown shape must inhibit scalar simplification

This is a defect under the current rules, independently of the matrix decision.

I verified the following early results.

| Declared type of `Y` | `Y / Y` | `0 / Y` | `simplify(Y - Y)` |
|---|---|---|---|
| `any` | `1` | `0` | `0` |
| `number \| matrix` | Held | `0` | `0` |
| `matrix<2x2>` | Held | Held | Shape-preserving expression |

Substituting a matrix after the scalar collapse loses the matrix shape. The fresh matrix quotient gives a matrix of ones for the matrix used above.

This extends the concern in [CE-4707](../../issues/CE-4707.md). The union case shows that fixing only `Y/Y` is insufficient.

**Simplest sound rule.** A simplification that removes an operand must establish that removing it preserves the required result shape.

This should be a shared condition for algebraic rewrites. A scalar-specific helper for division, followed by separate repairs for sums, powers and products, will perpetuate the problem.

## 6. Equality and symbolic reasoning

### 6.1 Structural identity should be transitive

**Recommend reversing the special comparison of syntax with values.**

The [Epsil equality model](../EPSIL-LANGUAGE-MODEL.md#equality-surfaces) distinguishes `isSame`, `===` and `==`. That distinction is useful.

The exception allowing a raw literal to compare equal to its evaluated representation makes `isSame` non-transitive. The [implementation](../../src/compute-engine/boxed-expression/compare.ts#L824) explicitly acknowledges this.

I verified the following.

```epsil
isSame(t => t + 1, evaluate(t => t + 1))          // True
isSame(evaluate(t => t + 1), t => do { t + 1 })   // True
isSame(t => t + 1, t => do { t + 1 })             // False
```

An identity comparison for which `A` is identical to `B` and `B` is identical to `C`, but `A` differs from `C`, is difficult to explain or use safely.

**Simplest rule.** Compare the actual structures supplied to the operation. Explicit evaluation inserts a value with its resulting structure. Do not bridge between multiple different written representations of that value.

| Operation | Question |
|---|---|
| `isSame(a, b)` | Were the supplied expressions structurally identical? |
| `a === b` | Are the evaluated values structurally identical? |
| `a == b` | Are their mathematical values equal? |
| `a ~= b` | Are their numerical values sufficiently close? |

Users lose convenience comparisons between raw and evaluated literals. Implementers can remove special matching of canonical and written functions, dictionaries and quantities, including machinery needed because the relation is non-transitive.

I consider this an unusually favorable simplification.

### 6.2 Decide equality when value kinds exclude equality

I verified the corrected [CE-4107](../../issues/CE-4107.md) witnesses.

```epsil
type Shape = Hollow | Circle(r: number)
Circle(2) == nothing
Circle(2) == 3
```

Both remain undecided. The same happens for `Meters(3) == 3` with a distinct numeric type.

The rules already establish that these values differ.

**Recommendation.** Decide equality from incompatible established value kinds before attempting symbolic mathematical comparison. Preserve undecided calls that have not produced a constructor value.

This is a small extension of the existing [shape comparison](../../src/compute-engine/boxed-expression/compare.ts#L1761). It does not require creating constructors for record types or treating undeclared calls as values.

### 6.3 Reconsider generic cancellation at canonicalization

The architecture promises that an early answer holds later, then explicitly excludes undefined points from that guarantee.

I verified these results.

```text
canonicalize(x / x), then substitute x = 0  → 1
substitute x = 0, then evaluate              → NaN
```

The [generic-symbol convention](../../ARCHITECTURE.md#generic-symbol-conventions-at-canonicalization) deliberately permits this.

This is mathematically useful when manipulating generic rational functions. It is problematic when the same expression is a function that a user intends to plot, evaluate or integrate.

| Alternative | Result for `x/x` | Cost |
|---|---|---|
| Current generic convention | `1` | Loses excluded points |
| Preserve domain conditions | `1` subject to `x ≠ 0` | Conditions must survive rewriting and evaluation |
| **Simplest pointwise rule** | Retain `x/x` until nonzero is established | Less aggressive automatic simplification |

I recommend pointwise correctness for ordinary canonicalization and evaluation, with generic cancellation requested explicitly through simplification assumptions or a generic algebra mode.

Users would see more fractions in intermediate formulas. In exchange, ordinary substitution would preserve singularities, and the early-answer principle would require fewer qualifications.

This decision deserves discussion alongside matrix algebra. Both concern whether canonicalization may discard information required by a later interpretation.

## 7. Recursion, effects and numerical accuracy

### 7.1 Symbolic recursion should follow decided control flow

I reproduced [CE-3798](../../issues/CE-3798.md).

```epsil
function wrap(k: integer, x) {
  if k == 0 { x } else { [wrap(k - 1, x)] }
}
```

| Call | Current | Expected |
|---|---|---|
| `wrap(1, p)` | `[p]` | `[p]` |
| `wrap(2, p)` | Unevaluated | `[[p]]` |
| `wrap(2, 5)` | `[[5]]` | `[[5]]` |

The existing [recursion tests](../../test/compute-engine/binding/recursion-free-symbol-value.test.ts#L218) deliberately treat a decreasing integer differently from descending into a subexpression.

This distinction has accumulated exceptions for results that are arguments, parts of arguments and structurally decreasing calls.

**Simplest semantic rule.** Execute recursive calls whose control flow is decided, subject to resource limits. An unresolved value carried as data does not prevent recursion.

An unrestricted implementation could expand symbolic results exponentially. The structural solution should therefore budget generated expression size as well as execution depth, with an early decline for pure symbolic expansion.

A local repair recognizing decreasing integers is cheaper, but adds another termination pattern. I would prefer a general bounded evaluation policy, with decreasing integers as a near-term implementation step.

### 7.2 Keep the existing effect and sample ownership rules

The December 27 collection decision is sound.

I reran a deterministic sampling example through both synchronous and asynchronous evaluation. Two calls returned

```text
[[0.375, 0.0625, 0.375],
 [0.9375, 0.25, 0.9375]]
```

Both modes consumed exactly six draws. Reading the same sample twice reused its values.

The [existing tests](../../test/compute-engine/evaluation/ce-1125-impure-element-reads.test.ts#L16) check both the values and the number of draws.

The simplest alternative would evaluate collection elements whenever accessed, without preserving instances. A saved sample could then have a different mean on each read. That loses an essential guarantee for statistics and simulation.

Keep the current [effects](../EFFECTS-MODEL.md#observable-effects) and [collection evaluation](../COLLECTIONS-MODEL.md#evaluation-of-collection-values) rules.

- Each invocation owns its result.
- Bounded effectful collections complete once in order.
- Streams are consumed on demand.
- Unchosen computations perform no effects.

The implementation opportunity is to make ownership of a completed result explicit, reducing attempts to reconstruct it from evaluation history.

### 7.3 Clarify what numerical approximation guarantees

The [numerical contract](../../ARCHITECTURE.md#L1070) allows intermediate rounding, while promising exact treatment of certain discontinuous operations.

The implementation first approximates and then conditionally retries a pure calculation when it appears close to a discontinuity. The model acknowledges that errors outside its detection band may be missed.

A statement that an operation takes its exact operand is stronger than that implementation can guarantee.

The cost is already documented. The architecture records approximately 80 ms for an exact representative sum against 5 ms numerically. These measurements predate this review.

| Alternative | Consequence |
|---|---|
| Always evaluate exactly first | Stronger answers, potentially expensive and changes numerical methods |
| Preserve near-boundary retries | Good common-case results, complicated conditional guarantees |
| **Simplest contract** | `.N()` permits intermediate approximation. `N(Evaluate(e))` explicitly requests exact-first evaluation |

I recommend the simpler contract. Exact literals and available exact values should still be used where possible. Near-boundary retries can remain an optimization, without defining the semantic guarantee through a tolerance heuristic.

Users requiring an exact floor, comparison or sign know how to request it. They lose an implicit assurance that plain numerical evaluation always recovers the discontinuity correctly.

#### Product range is a separate issue

I also reproduced [CE-4733](../../issues/CE-4733.md) with machine precision.

For a product equivalent to `10⁻¹⁰¹ · 180! / x`, the engine gave the following results.

| Evaluation | Result |
|---|---|
| `evaluate()` | `+∞ / x` |
| `.N()` | Approximately `2.00896 × 10²²⁸ / x` |

The final coefficient fits machine range. Premature overflow is distinct from ordinary rounding.

I support the plan's recommendation to preserve scale across one product. A shared coefficient calculation is preferable to special handling for factorials, quotients or complex factors. Its ordinary-product overhead still needs measurement.

## 8. Compilation, limits and Tycho

### 8.1 State one rule for compiled shapes

The [broadcast model](../BROADCAST-MODEL.md#L92) says compiled code does not test shape at runtime. The [compilation model](../COMPILATION-MODEL.md#shapes-are-settled-at-compile-time) permits justified runtime checks.

The latter reflects the implementation. The [JavaScript emitter](../../src/compute-engine/compilation/ir/print-js.ts#L963) emits length checks, and [compilation tests](../../test/compute-engine/compilation/collections/ir-list-lengths.test.ts#L114) expect them.

**Recommendation.** Keep the compilation model's rule.

Prove shape statically where possible. Use an inexpensive check outside an already expensive operation when supported. Otherwise decline.

Always declining is simpler but excludes useful host programs. Checking every scalar operation would impose disproportionate overhead.

One model should own this decision. The broadcast model should specify the observable result and refer to the compilation contract for enforcement.

### 8.2 Narrow the scope of unspecified compiled absence

The current [compilation contract](../COMPILATION-MODEL.md#caveats-of-compiled-code) permits unspecified results throughout a computation derived from an absent operand, except for selected producers, accessors and presence operations.

This makes correctness difficult to reason about compositionally. A host has to understand the provenance of intermediate values to know whether the compiled answer is meaningful.

The simplest sound alternative is to decline whenever absence cannot be represented or propagated correctly. That would significantly reduce compilation coverage.

I recommend an intermediate approach.

- Define language-level absence consistently.
- Give each target an explicit representation contract.
- Preserve presence through supported operations.
- Decline when a supported operation cannot maintain that contract.

This shifts complexity toward target representation and may require additional storage, but it reduces the number of semantic exceptions. It is best considered together with the proposed absence redesign.

### 8.3 Keep resource limits separate from mathematical results

The [timeout model](../TIMEOUT-MODEL.md#L19) correctly separates cancellation and resource limits from mathematical failures.

For the Tycho requests in family six, I recommend the following choices.

| Request | Simplest option | Recommended option |
|---|---|---|
| [CE-4470](../../issues/CE-4470.md), range changes | Prepare the document again | Explicit revision changes with dependency-based reuse |
| [CE-4662](../../issues/CE-4662.md), repeated sampling | Recompute every point | Host-declared sampled variables and reuse of independent pure terms |
| [CE-4946](../../issues/CE-4946.md), partial recovery | Stop the evaluation | Preserve the default and offer opt-in host recovery |

The existing CE-4662 measurements are particularly persuasive. The recorded comparison reports approximately 50× improvement for JavaScript and 420× for interval JavaScript when the independent sum is computed once. Those measurements concern the reduced example and were not repeated in this review.

For recovery, an input sequence such as `[0, -1, 2]` can yield two successful plot samples and a reported resource failure at the middle position. A divergent calculation and a mathematically missing value should remain distinguishable.

The default language behavior should continue propagating the resource failure. A plot API can collect separate sample outcomes without changing the semantics of ordinary `Map` or comprehension evaluation.

## 9. Proposed simplified language rules

If the recommendations above were accepted, I would aim for the following short description of the language.

1. **Values.** An unresolved calculation remains symbolic. An early answer must remain valid for every permitted completion of its inputs.
2. **Names.** Declarations create bindings. Assignment changes existing bindings. Functions retain lexical bindings. Computed values retain the available values they used.
3. **Calls.** Ordinary arguments evaluate once in order. A delayed calculation is explicit. Quotation preserves syntax. Unchosen branches do nothing.
4. **Formulas.** A formula is a value. A named mathematical variable selects a name in that formula. A function supplies its own parameters. Distinct forms have distinct syntax.
5. **Types.** Declarations constrain successful values. Inference describes current knowledge. Unknown information postpones a check.
6. **Absence.** A calculation that produces no element gives `Missing`. A failed mathematical number may be `NaN`. A statement with no result gives `Nothing`.
7. **Errors.** Failed components retain their positions. A computation requiring a failed value reports its error. An ordinary call requires a successful outer argument.
8. **Collections.** A tuple is one value. Elementwise operations require matching lengths. Explicit pairing stops at the shortest input. Explicit matrix operations perform matrix algebra.
9. **Effects.** An invocation computes its own result. Reusing that result never repeats its effects.
10. **Comparison.** Syntax identity, value identity, mathematical equality and numerical proximity are separate operations. Identity is transitive.
11. **Arithmetic.** Ordinary transformations preserve the value and domain. Generic transformations require explicit assumptions. Numerical evaluation may approximate intermediate values.
12. **Limits and compilation.** Resource failures stop work. Compiled operations preserve supported semantics within stated numerical bounds or decline.

The largest remaining complexity would be inherent to symbolic computation, lexical scope, mathematical domains and efficient execution. A substantial number of representation-dependent decisions could disappear.

## 10. Recommended order of discussion

I would settle the following questions in order.

| Order | Decision | My recommendation |
|---|---|---|
| 1 | Should introducing a temporary variable ever change a delayed value? | **No.** Capture available values consistently. |
| 2 | Should completely unknown initializers be trusted forever? | **No.** Validate once resolved. |
| 3 | Should the spelling of a function argument determine how later operands are interpreted? | **No.** Use explicit variable specifications. |
| 4 | Should ordinary collection arithmetic implicitly select matrix algebra? | **No.** Make matrix operations explicit. |
| 5 | Should a language-level absent value depend on rendering conventions? | **No.** Use `Missing` and translate at target boundaries. |
| 6 | Should structural identity permit a non-transitive comparison? | **No.** Compare the supplied structures directly. |
| 7 | Should canonicalization discard excluded points? | **No.** Request generic transformations explicitly. |
| 8 | Should user-defined functions implicitly receive delayed syntax? | **Prefer explicit closures and quotations.** Retain specialized binding facilities where necessary. |

The first five decisions have the greatest architectural leverage. In particular, I would avoid expanding the existing capture, matrix dispatch and absence machinery until those decisions are settled.

### Verification and scope

This was a read-only architectural review. I inspected implementation paths and existing assertions, and ran targeted current-source probes covering delayed evaluation, calculus, replacement, admission, clause selection, errors, broadcasting, matrix powers, equality, recursion, random effects and numerical range.

I did not run the full suite, builds, corpus benchmarks or external Tycho instruments. No implementation was changed, and those checks would not establish the merits of alternative language designs. The review left issue files and existing documentation untouched.

The principal conclusion is that **predictability should be judged by what happens when a user rewrites a program in an apparently equivalent way**. Introducing a variable, naming a function, delaying an input, extracting a subexpression or switching from eager to lazy evaluation should rarely require learning another rule. Those transformations expose the most valuable simplifications in the current design.
