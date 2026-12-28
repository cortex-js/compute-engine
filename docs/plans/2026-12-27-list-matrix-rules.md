# Which products should a rectangular list select?

Decision proposal, 27 December 2026. The [22 October matrix
decision](../BROADCAST-MODEL.md#multiply-of-matrices-decision-2026-10-22)
still applies. This follows [audit question 6](2026-12-26-assumption-audit.md)
and the [calculus comparison](2026-12-26-shape-specialization.md).

## Recommended decisions

Even with no compatibility constraint, I favor ordinary matrix notation
because it expresses composition of linear maps. For a matrix A and
vector v, `(A*A)*v`, `A*(A*v)` and `A^2*v` should express two applications
of A and return vectors. Entrywise arithmetic on plain lists offers
simpler dispatch but gives no such meaning to these formulas. It requires
explicit contractions throughout. This is a choice about the purpose of
the notation. The number of old programs using it carries no weight.

1. **Keep ordinary mathematical notation.** Two numeric matrices multiply
   as matrices. A matrix times a vector contracts an axis. Two vectors
   multiply entry by entry. A scalar scales its operand. A ragged list
   follows ordinary broadcasting. The same elements give the same operation
   whether written literally, computed, passed through a parameter or read
   from a view. A declaration can prove the shape early. It never switches
   algebra for the same matrix. Keep explicit `matrixMultiply`, `dot` and
   `hadamardProduct` for choosing an operation or requiring a shape.
2. **Change the default for untyped parameters.** Preserve the written
   order of factors that can be matrices, including parameters which only
   look scalar because of their use. Reorder or cancel only when the
   transformation is valid for all admitted arguments. Numeric arguments
   can still simplify after binding. Keep the current scalar default for
   undeclared free mathematical symbols. A host that may supply matrices
   for those names still declares them before boxing. This changes the
   printed function body and can postpone a cancellation.
3. **Generated operations must carry mathematical intent.** The derivative
   of a cellwise function of a scalar parameter combines corresponding
   cells. A derivative of a written matrix product retains product order.
   When the first operation cannot yet be expressed correctly for every
   possible rank, leave the derivative pending and retry when operands
   resolve. Compare that simple implementation against retaining an internal
   cellwise product if it loses useful closed forms. Keep the present
   vector and matrix signature of `HadamardProduct`. Neither a current
   value nor a guessed dimension establishes the future shape.
4. **Keep the distinction between integer powers and numeric powers for
   this change.** Carry a known exact integer exponent to the structured
   runtime before converting to a float. Where a target cannot distinguish
   operations, decline that specialization. Keep scalar and vector programs
   compiling where provable. Revisit this distinction separately if
   computed exponents require pervasive runtime metadata.

High confidence in the order rule and the mathematical requirement for
derivatives. Medium confidence in the deferred derivative representation
and in net code savings. The strongest benefit is eliminating different
answers for the same product in two routes.

## Paired experiment

I used Node 26.13.1 with `tsx/cjs`, fresh engines, JIT off,
`executeEpsil` in interpret mode and `compileEpsil` with structured output
on the same source. The function tests print the call and finish with 42.
An in-memory read hook served the tracked TypeScript files changed by
concurrent work from Git at `618c904ee`. The order trial added **one
line** at the start of `typeMayHoldMatrixIn` in
`src/compute-engine/boxed-expression/matrix-operand.ts` in memory only.

```ts
if (isFunctionParameterSymbol(x) && readsPossibleList(x)) return true;
```

For a second comparison I let the concurrent CE-5327 machine files load
from the working tree. That comparison describes a moving patch, separate
from the pinned interpreter results. No production files changed in this
experiment. These are functional probes under concurrent test load.

```epsil
function c(v,w) { w*v }
print(c([[1,2],[3,4]], [[0,1],[5,0]]))
42
```

| Body or expression | Interpreter at baseline | Interpreter in trial | Structured with CE-5327 and trial |
| --- | --- | --- | --- |
| `w*v` | [[10,1],[20,3]] | [[3,4],[5,10]] | same as trial |
| `w*v-v*w` | zero matrix | [[-7,3],[-15,7]] | throws |
| `v*w*v` | [[50,7],[110,15]] | [[13,24],[29,52]] | same as trial |
| `-(w*v)` | [[-10,-1],[-20,-3]] | [[-3,-4],[-5,-10]] | throws |
| `map(y=>v*y,[w])` | [[[3,4],[5,10]]] | [[[10,1],[20,3]]] | throws |
| `w*v-v*w` at 3 and 2, untyped or real | 0 | 0 | 0 |
| `w*v` at [1,2] and [3,4] | [3,8] | [3,8] | [3,8] |

The pinned structured compiler threw on all five matrix rows even with
the order trial. On the pinned baseline, `matrixMultiply(w,v)` and
declaring both parameters `matrix` produced [[3,4],[5,10]] in both
routes. With no annotations the stored literal of the commutator changed
from `v*w - v*w` to `w*v - v*w`. With real annotations it retained the
old canonical form. The trial did not fix the independent CE-5321 case.
I evaluated `D(sin(t*W),t)` through the boxed API before assigning
`W=[[1,2],[3,5]]` and `t=1`. With `W: any` the stored head was
`Multiply` and the numeric first row was approximately [-0.7081,-1.0001].
With `W: matrix` it was `HadamardProduct` and [0.5403,-0.8323], as
required by differentiating each cell.

## What a simpler language would cost

| Alternative | Benefit | Cost and counterexample |
| --- | --- | --- |
| Local repair preserving current behavior | Require annotations or explicit operations, decline questionable structured products, use the present value for known matrix derivatives | `matrixMultiply(w,v)` works but ordinary `w*v` is still reversed. Reading the value today misses the stored derivative. |
| Structural change preserving current behavior | Share the boxed factor order with the compiler and carry cellwise intent from differentiation | Can remove reconstruction and repair CE-5321. Both routes can then agree on the wrong order relative to the source. |
| **Always elementwise `*` and `^`**, explicit linear algebra everywhere | Removes the need to infer contraction, inverse and matrix powers from plain arithmetic. Eliminates many exceptions to commutativity. | `w*v` would give [[0,2],[15,0]], measured via `hadamardProduct`. For v above, `v*[1,1]` would give a matrix instead of [3,7]. `v^2` would give [[1,4],[9,16]] instead of [[7,10],[15,22]]. Users must migrate powers, inverses, products, LaTeX and existing MathJSON expressions, including dynamically typed operands. |
| Distinct nominal matrix values | Makes product selection cheap when both tags are known | A typed and a literal list can then disagree. Every slice, comprehension, conditional, stored formula, import and host round trip needs a tag rule. Inferring the tag from rectangularity recreates the original question. |
| **Recommended narrower change** | Preserves familiar products and fixes loss of order at the first irreversible step | Some simplification moves later. The engine must still resolve shapes and check dimensions. |

For the same v the interpreter gave a matrix square for `v^2` and the
cellwise square for `v^2.0`. `v^-1` gave [[-2,1],[3/2,-1/2]], whereas
`1/v` gave [[1,1/2],[1/3,1/4]]. Making every integral machine float a
matrix exponent would silently change `2.0`. The structured function
`c(v,w) { v^2 }` threw while `matrixPower(v,2)` worked.

## Cost, scope and acceptance checks after approval

At the pinned revision `matrix-operand.ts` had 689 lines and 16 commits
since 22 October. Five predicates for possible matrix operations or
quotients occur across 16 source files. These are review surfaces. They
are **not** removable line counts. The experiment added one guard and
deleted zero lines. The CE-5327 fix in `fcaf0c416` has a roughly 25-line
`recordOrder` function in `src/epsil/machine-plan.ts` comparing source
locations against boxed factors. Retire it and its bookkeeping only after
the planner has a reliable product order and grouping for the affected
expressions. Check signs, nested calls and reductions independently.
The derivative branch in `symbolic/derivative.ts` may shed matrix guesses
for cellwise factors. Keep rules for explicit matrix products, shape,
dimensions, evaluation order, empty axes and lazy or ragged rows.

The guard inspects parameter eligibility during boxing. It adds no
per-cell check to a matrix kernel. Deferring cancellation can enlarge
symbolic expressions. Delaying a derivative can repeat work if the input
never resolves. For dense square operands contraction is cubic in side
length and a cellwise product quadratic, but these compute different
answers. Compare like operations on scalar-heavy function construction,
repeated calls, symbolic products and large dense matrices. No timings or
net deletion estimate are claimed.

At `618c904ee`, a case-insensitive search for
`matrix product|matrix (power|multiplication)|HadamardProduct|MatrixMultiply|MatrixPower`
found 91 test files and zero separate snapshot files under `test/`.
Four files alone have 210 textual test declarations counting `it` and
`test` with optional `.each` in `multiply-matrix-product` (143),
`matrix-power-combine` (27), `matrix-negative-power` (30) and
`matrix-product-lazy-rows` (10). These are candidates to inspect, not
predicted failures. Printed literal and inline snapshot effects need a
real diff. Add the paired trials to `test/epsil/machine-differential.test.ts`
and stored-derivative coverage to the differentiation tests. Verify
matching shape errors, zero and unequal axes, symbolic arguments,
scalar cancellation after binding, fresh and saved derivatives, numeric
execution, and agreement with explicit matrix operations.

| Records at investigation | Revisit after approval |
| --- | --- |
| CE-5393 needs decision | Adopt option 1. Require the matrix rows above plus `product`, `reduce` and unrelated typed products in the same program. A successful bare call alone cannot close it. |
| CE-5327 fixed in `fcaf0c416` after the trial | Recheck dynamic products against the landed fix. Avoid duplicating its runtime work. |
| CE-5321 needs design | Recheck immediate and delayed inputs, including `any`, tensor and number-or-matrix. A corrected order alone changes which wrong cells are mixed. |
| CE-5391 open | Test exact exponent propagation, with explicit `matrixPower`, vector and floating exponent controls. |
| CE-5085, CE-5071 open and CE-4707 needs decision | Audit simplification under possible matrix or list substitution. Ordering alone does not settle power identities, shape-preserving cancellation or division. |
| CE-3569, CE-3613, CE-3615, CE-5291 and CE-5293 open | Keep separate. Empty dimensions, point types and Jacobian variables or orientation have their own rules. |

No issue can close by adopting the proposal alone.

## Where the approved rules belong

- [BROADCAST-MODEL](../BROADCAST-MODEL.md#multiply-of-matrices-decision-2026-10-22)
  owns operator selection, written order, the distinction between a free
  unknown and an untyped parameter, generated products and exact powers.
  Amend its last paragraph on ordering. Point there from
  [ARCHITECTURE](../../ARCHITECTURE.md) near tensor representation.
- [TYPE-SYSTEM](../TYPE-SYSTEM.md) owns structural rank and the distinction
  between a dimensioned matrix and a list of possibly ragged rows.
  [COMPILATION-MODEL](../COMPILATION-MODEL.md#shapes-are-settled-at-compile-time)
  owns which targets can establish product semantics, preserve exact
  exponent information or decline. Keep rules in their owning documents.
- For users update the source
  [Products and powers](../../src/epsil/docs/reference/linear-algebra.intro.md#products-and-powers)
  and the Compute Engine site's `17-guide-linear-algebra.md` sections on
  multiplication and powers. Show the generic function, explicit override
  and scalar declaration. Regenerate derived references after approval.
