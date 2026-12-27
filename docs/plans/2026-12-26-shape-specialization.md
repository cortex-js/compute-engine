# When can calculus choose a shape or specialize a formula?

Decision for [Brief 4](2026-12-26-backlog-architecture-review.md#brief-4-when-is-a-shape-known-d)
· 26 December 2026 · `662bd4823` · design only

**Pair the inputs that an operator uses together before computing a result
that can erase their roles. Keep the algebraic operation explicit until its
meaning is settled.** A list of evaluation points, a list in a formula and
a list of solutions can have the same length and require three different
operations. Knowing the dimensions alone cannot recover that distinction.

I recommend two independent repairs first. For CE-5363, carry each nested
calculus variable's point alongside the explicit bounds already paired by
the evaluator. For CE-5321, preserve the chain rule's cellwise product when
a matrix is possible. A common shape inference subsystem would solve
neither problem by itself.

## Status and evidence

I refreshed the local backlog and checked the files and deletion history.
Of the original 18 D items, 17 still have open records. D1 comprises
4917, 4919, 4927, 4939, 5115, 5233, 5235, 5313 and 5363. D2 still has
5033, 5061, 5085, 5089, 5291, 5293, 5321 and 5323. CE-5069 landed in
`829d824e4`, with CE-5373 and whole-list calculus follow-up in `ad092d929`.
CE-4991 landed in `ccfcb0e6e`. CE-5359 and CE-5361 remain separate binding
and scope-exit questions. CE-3944 is in progress elsewhere.

I ran the examples below from source with Node 26.13.1,
`node --import tsx --input-type=module` on stdin, fresh default-precision
engines, JIT off, `executeEpsil` in interpret mode or the indicated boxed
API. During concurrent work I repeated the matrix checks with the changed
matrix operand module loaded from Git in memory, then the calculus and
late-assignment checks with both that module and arithmetic power pinned
to the revision above. No implementation or timing experiment. Code paths
below are from source inspection, outputs from probes. All costs below are
estimates except the source counts.

## One index can belong to several inputs

```epsil
function g(t,b) { D(integrate(t^2*b^2,t),b) }
print(g([1,2],[3,4]))
```

This prints `[[2,8/3],[16,64/3]]`. The derivative is
`2*b*t^3/3`. The scalar calls give 2 and 64/3, hence **[2,64/3]**
under the existing pairing rule. The extra cells combine values from
different calls. The following comparisons locate the first difference.

| Change to the example | Observed result | Significance |
| --- | --- | --- |
| Only one list, first or second argument | `[2,16]` or `[2,8/3]` | Both individual axes work |
| Second list `[3,4,5]` | Two rows of three | The required length comparison never happened |
| Replace the inner call by `integrate(t^2*b^2,t,0,a)` and pass the first argument as `a` | `[2,64/3]`, or incompatible dimensions for unequal inputs | An explicit independent upper bound supplies the missing point |
| Use `t` itself as that upper bound in the original function | The original table | Recognizing a head alone cannot resolve the binding |
| Replace the inner call by `D(t^2*b^2,t)` | `[[12,16],[24,32]]`, scalar calls 12 and 32 | Nested derivatives have the same missing input |
| Replace `t^2` by undefined `q(t)` | Both multipliers 6 and 8 at each of 1 and 2 | Preserve the unsolved integral at each corresponding point |
| `integrate(integrate(t*s,t),s)` at `[1,2]`, `[10,20]` | Open integral of `[s/2,2s]` at the entire second list | Scalar primitive `t^2*s^2/4` predicts `[25,400]` |

The [broadcast contract](../BROADCAST-MODEL.md#the-rule) binds an untyped
function argument whole. Each use then determines whether an operand maps.
Paired inputs require equal lengths, including when a coefficient later
cancels. Only explicit operations such as Zip stop at the shorter length.

| Body and arguments | Observed | Why a universal loop fails |
| --- | --- | --- |
| `integrate(p*x,x,0,b)`, p = [3,4], b = [1,2] | `[3/2,8]` | Mapped coefficient and bound share an index. A third bound gives an error. |
| `integrate([3,4]*x,x,0,b)`, same b | `[3/2,8]` | Scalar calls return `[3/2,2]` and `[6,8]`. Mapping only b would add a dimension. |
| `integrate((p+p[1])*x,x,0,b)`, same p and b | `[3,14]` | The same binding supplies one element and the whole list to different uses. |
| `limit([p,t],t,b)`, p = [10,100], b = [1,2] | `[[10,100],[1,2]]` | A written result can hold the whole p. |
| `h(t) = D([t^2,t^3],t)`, t = [1,2] | `[[2,4],[3,12]]` | The two components are outermost. Explicit `[h(i) for i in [1,2]]` gives `[[2,3],[4,12]]`. |
| `f(u) = u^2`, u = [[1,2],[3,5]] | `[[7,12],[18,31]]` | A matrix power needs the whole argument. |

### Where the index is lost

1. [calculusEvaluation](../../src/compute-engine/library/calculus.ts#L1156)
   tries `valueForEachElement` before the ordinary symbolic route. Its
   [first gate](../../src/compute-engine/library/calculus.ts#L983) looks
   only for Limit, Series and Integrate. `listsAtVariables` sees the outer
   operator's implicit points through [calculusPointValues](../../src/compute-engine/function-utils.ts#L7790).
2. [pointsOf](../../src/compute-engine/library/parameter-lists.ts#L576)
   reads explicit points and bounds. `nestedListLength` searches for one
   in a mapped position alongside another list read. An indefinite integral
   has no explicit bound. The inner t remains a binder. No common length
   reaches the outer check. The [whole-list guard](../../src/compute-engine/library/calculus.ts#L1059)
   already detects an inner variable holding a list and prevents an unsafe
   retry on just the outer axis. Removing it would reintroduce that error.
3. [withParameterLists](../../src/compute-engine/library/parameter-lists.ts#L731)
   inserts lists whole without a count. With a count it selects elements
   through [mapsOperand](../../src/compute-engine/library/parameter-lists.ts#L128),
   keeps whole reads, respects scopes and tracks rows. Its `each` path can
   rebuild the original operator per index. The outer evaluator shields
   its variable and applies the point after computing the formula.
   Teaching the length scan about t alone still leaves no instruction
   to apply t's own point inside that computation.

**Local repair.** Admit nested D in the gate. At eligible inner D and
indefinite Integrate sites use the existing binding lookup to obtain their
implicit points. Carry the selected value to that operator's existing
point application, including for an unsolved result. Never replace the
differentiation variable by a number inside its operand. Check all aligned
lengths before computing, preserve scalar extension and the empty result.
Require pure, readable inputs and keep existing whole-list, capture,
matrix and incomplete-walk fallbacks.

**Structural alternative.** Share one traversal between discovery and
rebuilding. For each occurrence retain the operator and binding, the
operand position, whether it consumes a whole value or shares an index,
and where to apply the point. Reuse the same resolved sites for length
checks and selection. Distinguish occurrences in different scopes even
when their expression nodes are shared. Retain written result components
outside the paired inputs. This could retire separate point discovery
in `nestedListLength` and `notePoints`, the preliminary head scan and some
repeated length walks. It cannot remove binding, effects or row checks.
The file grew from 450 to 945 nonblank lines from `622c8cad0` through
this snapshot (PowerShell `Measure-Object -Line`, 11 history entries).
No deletion estimate until a prototype replaces both walks. Try this
only if the local change duplicates the role decision or the CE-4919
cases require it. CE-4917 also needs a check before algebra distributes
a written vector. Its first witness now prints `[1,2] * [3,8] + [0,0]`,
so the old report is insufficient to claim coverage.

**Simpler contract.** Accept only scalar points for implicit calculus and
require an explicit comprehension for many points. This could remove
implicit point pairing, slices and their mismatch handling from those
operators. It would reject the working explicit-bound example and change
how vector results are arranged. Users would have to write the index,
length check and whole reads themselves. Keep implicit pairing. Explicit
iteration already provides the alternative orientation.

## A general formula has a domain

| Probe | Current result | Independent check |
| --- | --- | --- |
| CE-5235, `f(v) = integrate(r^v,r)`, v = [-1,1] | `r^(1 + [-1,1]) / (1 + [-1,1])` | Scalar calls and the comprehension give `[ln(\|r\|),r^2/2]` |
| Same with `cos(v*r)`, v = [0,1] | `sin(r * [0,1]) / [0,1]` | Scalar results r and sin(r) |
| CE-5313, `f(n,b) = integrate(x^n,x,1,b)`, n = [-1,2] | `[NaN,7/3]` for b = 2, `[NaN,26/3]` for b = [2,3] | First value ln(2). Reversing both lists moves NaN to the second position. |
| Same, n = [1,2], b = [2,3] | `[3/2,26/3]` | Empty lists give [], unequal lengths give incompatible dimensions |
| CE-5233, `[solve(k*x^2+x==1,x) for k in 0..1]` | First solution list `[NaN,~oo]` | Calling a function of k in that loop gives [1] followed by two roots |
| Same for `k*x==1` | `[[~oo],[1]]` | At zero the equation is false, so the solution list is empty. For k in 1..2 the loop gives `[[1],[1/2]]`. |

The power primitive divides by n+1. At −1 the integral from 1 to b
for positive b is ln(b). The cosine primitive divides by v. At zero
its integrand is 1. A quadratic can become linear, or a linear equation
can have no roots. Those distinctions are mathematical. The choice to
reconstruct them by looking for nonfinite output is discretionary.

[withSymbolicIntegrand](../../src/compute-engine/library/calculus.ts#L2774)
can [retry at constants](../../src/compute-engine/library/calculus.ts#L2833)
before rebinding. The early pairing for an
[indefinite integral](../../src/compute-engine/library/calculus.ts#L2886)
requires its variable itself to hold a list. CE-5235 supplies only a
coefficient list. With [no list bound](../../src/compute-engine/library/calculus.ts#L2972)
the general result receives it whole. With a list bound the sliced result
gets the aligned parameters later. Neither route establishes the validity
of the primitive for that exponent before using it.

[Solve](../../src/compute-engine/library/core.ts#L21699) prepares unknowns
and separates called bodies. The [solver contract](../OPERAND-EVALUATION-MODEL.md#solver-inputs)
gives ordinary parameters their values but keeps other coefficients symbolic.
The loop index or block local can therefore get its value only after the
root count is chosen. A local k = 0 reproduced the invalid pair. A global
`let k = 2` followed by `solve(k*x==1,x)` returned `[1 / k]`. Preserve that
symbolic answer. Limit specialization to coefficients whose values must
be supplied on leaving the activation, excluding unknowns and held names.

- **Local repair.** Retry from the original operand with the aligned
  coefficients when a closed form lacks a value, before the activation
  disappears. Recompute the complete solution set, never individual roots.
  A NaN scan alone misses the unevaluated CE-5235 formula and cannot
  detect a lost solution. For example dividing `k*x=0` by k gives the
  finite candidate 0 even when every x solves the original equation.
  This is a mathematical counterexample to that strategy.
- **Structural alternative.** Reuse a general result only when its rule
  establishes sufficient conditions, such as n ≠ −1 for the power
  denominator, plus the ordinary branch and interval requirements.
  Check the assumptions on the aligned inputs before substitution.
  Unknown or failed conditions require the original scalar computation
  or an unevaluated expression. No general theorem prover is required.
  Keep pole detection and domain checks on the specialized integral.
- **Simpler rule and recommendation.** For pure operations whose
  coefficients must become concrete, specialize first by default.
  Start with the power, cosine and degree-changing examples. For Solve,
  making a departing local concrete even on regular inputs may change
  symbolic root spelling or order. Pin the existing parameter route as
  the comparison and preserve literal globals. Avoid a universal change
  to symbolic coefficients. If the intended policy were instead to
  accept the generic answer everywhere, it would lose ln(2) and the
  only solution of a linear equation. Reject that policy.

For N input positions, specializing first may run N symbolic searches.
A proved reusable primitive costs one search plus N checks and
substitutions, with another search per exceptional input. Reuse only
within a pure activation and for identical relevant bindings. An
unconditional product of two independent N-element axes can create
N² cells. Keep current [finite read limits](../../src/compute-engine/library/parameter-lists.ts#L39)
and long-list slices. A tuple denotes one point. Unreadable and infinite
inputs cannot be presumed empty. Do not sample an effect to infer shape.

## A derivative needs a cellwise product

For M = `[[1,2],[3,5]]`, at t = 1 the derivative of `sin(t*M)` has
entries `M[i,j]*cos(M[i,j])`. Its first row is approximately
`[0.5403,-0.8323]`. This checks the result independently of the engine.

| CE-5321 route | Observed first row |
| --- | --- |
| Literal M, parameter declared matrix, or variable declared matrix | `[0.5403,-0.8323]` |
| `function f(u){ D(sin(t*u),t) }` called with M | `[-1.4397,0.1512]` |
| W already holds M, declared tensor<number>, list, any or broadcastable<number> | `[-0.7081,-1.0001]` |
| Store derivative first with W declared any, tensor<number> or number ∪ matrix, then assign M | `[-0.7081,-1.0001]` |

The late test uses `ce.declare('W','any')`, evaluates
`['D',['Sin',['Multiply','t','W']],'t']`, assigns W the boxed matrix and t
the number 1, then calls `.N()` on the stored expression. An uninitialized
Epsil local instead reports a read before initialization. The stored
expression is already `cos(W*t)*W`. A declared matrix instead preserves
`HadamardProduct(cos(W*t),W)`. The two wrong rows reflect opposite
orders of matrix multiplication.

[chainRuleProduct](../../src/compute-engine/symbolic/derivative.ts#L4374)
chooses ordinary multiplication when `isMatrixValued(g)` is false. That
answer includes both a proven scalar and an unresolved matrix possibility.
The earliest safe **semantic** decision is differentiation itself, where
the outer derivative acts on each cell. The earliest safe **lowering** to
ordinary multiplication is proof that it implements that operation for all
admitted shapes. For a reusable expression that proof must survive later
assignments.

- **Local.** Reading the current value like `holdsRaggedList` could help
  an immediate call, requires dependency tracking and fails the stored
  example. Prefer leaving D unevaluated for the unresolved case if the
  product cannot be represented safely. Recheck when concrete operands
  arrive. Measure the loss of ordinary scalar closed forms before widening
  that fallback.
- **Structural.** Preserve cellwise multiplication in the derivative
  until scalar extension, equal-length list mapping or matrix Hadamard
  multiplication can be selected. Keep the existing matrix-only domain
  of HadamardProduct. Prototype an internal deferred operation only if
  holding D loses plausible results. Check exact evaluation, substitution,
  printing, repeated differentiation, ragged rows and compiled targets.
  Decline compilation when the target cannot establish the operation.
- **Simpler behavior.** Require a matrix declaration for differentiation
  through a possible matrix, and decline unsupported broad cases. This
  avoids late dispatch but rejects a working mathematical question whose
  argument is already fully known. Replacing ordinary matrix multiplication
  with elementwise multiplication would change matrix algebra throughout
  the language. Keep the [matrix decision](../BROADCAST-MODEL.md#multiply-of-matrices-decision-2026-10-22).
  The existing convention that undeclared symbols can sort as scalars
  does not justify treating declared any or union types as scalar.

### Simplification needs the same proof, with a cheaper fallback

CE-5069 now keeps `x * [5,6]` for x declared any. Substitution of [7,1]
gives [35,6]. For CE-5085 I compared substitution then numerical evaluation
with simplification before substitution, using A = [[1,2],[3,4]] and
B = [[0,1],[1,1]]. For any and number ∪ matrix, merging `Exp(B)*Exp(A)`
into `Exp(A+B)` changed the first entry from 57.3164 to 2.7183.
Changing `sqrt(A^2)` into `abs(A)` changed √7 to 1. Matrix declarations
preserved both. A tensor declaration protected only the exponential.
Scalar A = 2, B = 1 preserved both numerical answers.

Skip either rewrite unless its algebraic assumptions hold. Consult
[existing operand tests](../../src/compute-engine/boxed-expression/matrix-operand.ts)
and the [power rewrite](../../src/compute-engine/symbolic/simplify-power.ts#L988).
A possible matrix is sufficient to refuse an identity. It is insufficient
to emit a matrix-only operator. Share that distinction across the two
sites without conflating their fallbacks. The cost is less aggressive
simplification for broad types. Keeping a product or power costs no new
runtime dispatch. No change to the separate CE-3944 decision is implied.

## Order of work and exclusions

1. **High benefit, high confidence in the cause.** CE-5363 and CE-5321
   separately. Require the scalar, unequal-length, open-form and late
   assignment comparisons above. Confidence in a small complete repair
   for stored derivatives is lower than for the immediate case.
2. **High benefit, medium confidence in sharing.** CE-5235 and CE-5313
   together. Test both orders, empty inputs, mixed whole reads and a
   regular exponent. Handle CE-5233 separately with the same validity
   criterion. In parallel, CE-5085 can use conservative rewrite guards.
3. **Local, high confidence.** CE-5291 reproduced `[[y,1],[x,0]]` for
   `jacobianMatrix(f(1),[x,y])` with `f(z) = { let k=z*x; [k*y,z+x] }`.
   Explicit evaluation gives `[[y,x],[1,0]]`. Check the
   [function-component orientation](../../src/compute-engine/library/calculus.ts#L14966)
   before collecting derivatives. Avoid evaluating an effectful body
   twice. CE-5089 reproduced `[[1,3],7]` for
   `[...limit([x+1,3],x,0),7]`. The analogous spread of D gave
   `[2x,3,7]`. Repair the [Limit result type](../../src/compute-engine/library/calculus.ts#L16150)
   and test unknown bodies before changing Join. Neither follows from
   point pairing.

No automatic coverage claimed for the remaining D items. Use
[existing pairing regressions](../../test/compute-engine/calculus/parameter-lists.test.ts#L413)
as controls before removing any fallback. No issue, roadmap, behavior or
staging change accompanies this investigation.
