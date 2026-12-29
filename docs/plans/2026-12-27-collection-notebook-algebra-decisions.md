# Decisions on collection values, notebook declarations and products

27 December 2026 · Implemented. The normative rules are in
[Collections](../COLLECTIONS-MODEL.md), [Scoping](../SCOPING-MODEL.md)
and [Broadcasting](../BROADCAST-MODEL.md). The comparisons below describe
the baseline before the rewrite.

Backward compatibility has no weight in these decisions. Changed examples
and test counts identify where to correct the implementation and guides.
Judge the rules on mathematical meaning, predictability, performance and
the machinery they require. The three subjects can be decided independently.

## Rules

| Decision | Rule | Observable consequence |
| --- | --- | --- |
| [Products](2026-12-27-list-matrix-rules.md) | Keep conventional matrix algebra on rectangular numeric lists. An untyped function parameter can receive a matrix. Preserve factor order until commutation is justified. A generated cellwise operation keeps its meaning through later assignment. | Some symbolic products retain their written order and some cancellations have to wait. |
| [Notebook declarations](2026-12-27-notebook-rules.md) | A new declaration in a later program introduces a new binding. Define all clauses of an overload family in one program. Earlier callers keep their binding. An assignment updates an existing mutable binding. No implicit replay. | Reading one cell tells you which clauses its function defines. For intentional live updates use assignment. |
| [Effectful collections](2026-12-27-collection-value-rules.md) | When evaluated as an ordinary value, a bounded collection with observable effects produces its elements once, in order, in the active frame. Finish one value operand before the next. Each invocation produces its own result. Keep pure computation lazy where equivalent and preserve demand for streams. | Queries such as length can now run a callback. Sibling operands can consume draws in a different order. A returned finite sample can draw inside a seed frame that it previously escaped. |

**A separate resource decision accompanies the third rule.** Automatic evaluation reports a
limit error when automatic evaluation of an effectful value exceeds the
configured budget. Reject demonstrably excessive work before starting. If
the bound becomes clear only during evaluation, preserve prior effects and
stop without retry or a partial value. Budget exhaustion must never change
the order of effects or which random frame supplies a draw. For larger
workloads use explicit iteration, batching or a larger configured budget.
A limit on displayed items never
authorizes discarding effects. An explicit conversion has its own contract.

## Two comparisons that cut across the decisions

I ran these with the TypeScript source in the shared checkout on 27 December,
using fresh engines, `executeEpsil` in interpret mode and JIT off. The
checkout advanced from `618c904ee` to `7b0f61dd8` during the investigation.
These are observations and simulations of the proposed behavior. They do
not measure the cost of a production implementation.

### An edit changes a later matrix product

Run the groups in successive cells of one engine.

```epsil
// 1
function f(i) { [i,i+1] }
let a = map(i => f(i), 1..oo)
function g(i) { f(i) }
print(0)

// 2
function f(i) { [10*i,10*i+1] }

// 3
take(a,2) * [[1,2],[3,4]]
```

For the alternative I pushed a child scope immediately before cell 2.
This isolates the binding difference for this example. A chain of scopes
per cell would have its own memory and lookup costs.

| Saved expression in cell 1 | Same scope today | Fresh binding simulation |
| --- | --- | --- |
| `map(i => f(i), 1..oo)` | `[[43,64],[83,124]]` | `[[7,10],[11,16]]` |
| `map(f, 1..oo)` | `[[7,10],[11,16]]` | `[[7,10],[11,16]]` |
| Either callback on `1..2` | `[[7,10],[11,16]]` | `[[7,10],[11,16]]` |

In all eight runs per policy (four rows of inputs with and without
`print(first(a))` in cell 1), the optional early read left the product
unchanged. The new `f(1)` in the child scope gave `[10,11]`. The old
`g(1)` gave `[1,2]` there and `[10,11]` under live redeclaration.
Cell 1's output never repeated. Under the current rule, moving `take`
inside the original declaration also preserved the old rows.

Explicit `matrixMultiply` agreed with `*` on all these products. A switch
to entrywise multiplication would independently change the old rows'
product to `[[1,4],[6,12]]`, as verified with `hadamardProduct`. Compare
the saved rows first, then the operation on them. Otherwise a change to
binding can look like a change to matrix semantics.

### The same number of calls can give different values

Run each expression with a fresh counter. For the comparison I wrapped
each complete collection operand in `listFrom`. In the last row the
wrapper goes around `take`, leaving its endless source alone.

```epsil
let c = 0
function bump(i) scope { c += 1; c }
let ans = map(bump,1..2) + map(bump,1..2)
(ans,c)
```

| Expression for `ans` | Today | Explicit evaluation in operand order |
| --- | --- | --- |
| `map(bump,1..2) + map(bump,1..2)` | `([3,7],4)` | `([4,6],4)` |
| `map(bump,1..2) * map(bump,1..2)` | `([2,12],4)` | `([3,8],4)` |
| `length(map(bump,1..4))` | `(4,0)` | `(4,4)` |
| `first(take(map(bump,1..oo),4))` | `(1,1)` | `(1,4)` |

The current [Epsil guide](../../src/epsil/docs/evaluation.md) explicitly
describes interleaving for some operands. The new rule removes that
distinction. The vector multiplication in the second row stays entrywise
under the recommended algebra rule. A test of counts alone misses both
arithmetic changes.

For `print(map(bump,1..101))` I also varied `ce.maxCollectionSize`.
At 100 the engine printed `Map(bump, 1..101)` with zero calls. At 101
and 10,000 it ran all 101 calls and printed the first 100 entries with
an ellipsis. At the default limit, 10,001 elements gave zero calls and
the formula again. Under the proposed resource rule these two over-limit
cases report failure before any element call. The 101 successful calls
still produce only 100 displayed entries.

## Evidence before implementation

1. **Products have the clearest correctness case.** Choose option 1 in
   CE-5393. A one-line experimental guard corrected all five interpreter
   examples. Three structured executions still threw with the concurrent
   CE-5327 draft. Make the compiler consume the preserved order and grouping
   before removing its reconstruction. Keep the distinction between exact
   integer powers and floating powers. Defer CE-5321's derivative while
   its required cellwise product cannot be expressed safely. These are
   independent checks.
2. **Notebook declarations have the clearest measured reduction in work.**
   A 32-caller chain went from 64 effect refreshes and 64 result refreshes
   to zero of each in the lexical shadowing trial. This revises the
   [earlier recommendation](2026-12-26-notebook-redeclaration.md).
   Start a fresh family regardless of what the previous name held. The
   trial already demonstrates this behavior. Check memory use and
   mixed-version compilation. Revisit both parts of CE-4809. At least 27
   existing test expectations would change by inspection.
3. **Collections have the largest effect on ordinary execution.** The
   four CE-5365 probes went from 5, 12, 13 and 6 calls to 3 each with
   explicit capture. CE-4883 still needed a separate change to invocation
   identity. Fix that even if the timing proposal is declined. Separately
   verify CE-4788 and CE-5151. Keep CE-5331's undecided predicate question
   independent. Measure both saved repeated work and the cost of evaluating
   a whole input for one element.

The notebook and collection studies identify 592 and 174 lines to inspect,
respectively. The product trial added a guard and removed no lines. None
has demonstrated a net deletion comparable to the console change. Treat
correctness, a rule users can predict and measured implementation savings
as separate reasons for approval.

## Where the rules live

| Subject | Normative home | Places that must agree |
| --- | --- | --- |
| Evaluation order and boundaries | [Collections model](../COLLECTIONS-MODEL.md#lazy-collections), with operand order in [operand evaluation](../OPERAND-EVALUATION-MODEL.md) | [Randomness §6](../RANDOMNESS-MODEL.md), [effects](../EFFECTS-MODEL.md), [errors](../ERROR-MODEL.md), [Epsil evaluation](../../src/epsil/docs/evaluation.md), [collection limits](../../src/epsil/docs/reference/collections.intro.md) |
| Binding and overload lifetime | [Scoping](../SCOPING-MODEL.md), callable resolution, program bindings and lazy view lifetime | [Epsil declarations](../../src/epsil/docs/declarations.md), [function clauses](../../src/epsil/docs/control-flow.md), notebook and host examples |
| Written and generated products | [Broadcast model](../BROADCAST-MODEL.md), Multiply of matrices | [Type system](../TYPE-SYSTEM.md), [linear algebra source](../../src/epsil/docs/reference/linear-algebra.intro.md), [operators](../../src/epsil/docs/operators.md), product and calculus examples |

In all three cases, record compiled coverage and declines in the
[compilation model](../COMPILATION-MODEL.md), link from
[architecture](../../ARCHITECTURE.md) and audit the corresponding public
Compute Engine guides. Keep agent instructions about how to check the
contracts. Avoid a second copy of the contracts there. Regenerate derived
references from their inputs. These decision documents are temporary.

## How to check a change

Start with the rule above and its normative home. Add an example that
distinguishes the rule from an alternative before changing the evaluator.

- [Collection values](../../test/epsil/collection-values.test.ts) checks
  callbacks, order, seed frames, independent calls and resource limits.
- [Program bindings](../../test/epsil/program-bindings.test.ts) compares
  declaration and assignment across programs.
- [Machine differential tests](../../test/epsil/machine-differential.test.ts)
  compare product order, grouping and exact exponents with the interpreter.

When replaying an issue, distinguish a corrected result from a superseded
expectation or a separate defect. Record a compiler decline separately
from a successful execution. The console prefix and numeric precision
remain independent decisions.

## Verification on 28 December

The witnesses below ran against committed source at `bf6211115`, which
includes the rewrite in `0969e5d23`. The original reports are available
under `issues/` at that revision. The tables in the earlier studies
describe the pre-rewrite behavior.

| Rule | Distinguishing checks | Verified fixes |
| --- | --- | --- |
| Earlier callers retain their bindings | A new alias leaves `g(1)` at 2, assignment changes it to 7. An intervening read of either function has no effect. With the next declaration `f(1)` gives 101 in both cases. Also checked clause families, recursion, assignment diagnostics, named arguments and purity after assignment. | CE-3603, CE-3661, CE-3673, CE-4073, CE-4251, CE-4253, CE-4549, CE-4809 |
| One result per invocation | Two calls generating three random elements each draw six times. Reading one saved result twice draws three times. Inserting into a 110-element sample prints a prefix after all 110 draws. Gathering running totals at indices 2 through 4 gives `[3,6,10]` after five callbacks. | CE-4507, CE-4788, CE-4883 |
| Evaluate each source at its use | Range and table bounds run once. The second domain of a comprehension runs once per outer index. A possibly endless effectful domain prints as an expression without effects. The finite prefix and the explicitly finite domain give the same three pairs in two calls. Joins, unions and intersections read a host call once before display. | CE-5149, CE-5151, CE-5421, CE-5423 |
| Finish each value operand in order | A list comparison reads the counter after all three increments. Reversing a descending comparison before evaluation can move a write past a read. Both interpreter routes give `[0,0]` and `[1,1]` on the two division examples. | CE-5075, CE-5287, CE-5337 |
| Preserve product meaning | Both interpreted and structured programs give `[[3,4],[5,10]]` for the reversed factors and `[[10,1],[20,3]]` in the opposite order. Exact and decimal exponents distinguish matrix and entrywise squares. At `t=1`, each derivative cell equals `u*cos(u)` within `1e-11`, including uneven rows assigned before or after differentiation to a nested list. | CE-5321, CE-5391, CE-5393 |

CE-2457 already passed at `76fd9b153`, before the rewrite. The
[recursive type test](../../test/compute-engine/compilation/census-head-new-declines.test.ts)
now checks the type immediately after the declaration. At `28ce97885`
it widened to a union until compilation restored `number`.

Two partial results matter for future verification. In
[CE-3675](../../issues/CE-3675.md), the old callers correctly return
`[3,3]`, but a new forward call can still produce a false diagnostic.
In [CE-5409](../../issues/CE-5409.md), `PlusMinus` shares its two
operands correctly. The explicit `Zip` preview still repeats the filter.
Neither case warrants bringing back the old binding or operand order.

### Cost of evaluating an effectful collection

The table gives median evaluation time in milliseconds. Calls count
executions of the host callback `tick` during one evaluation. It increments
a counter and returns its input. For `r = Range(1,n)` and `m = Map(tick,r)`,
the first revision is the parent of the rewrite. The second includes later
changes, so small timing differences cannot be attributed to the rewrite.

| Expression | n | 76fd9b153 (ms) | bf6211115 (ms) | Calls before → after |
| --- | ---: | ---: | ---: | ---: |
| `Length(m)` | 100 | 0.25 | 2.69 | 0 → 100 |
| `Length(m)` | 1,000 | 0.14 | 15.18 | 0 → 1,000 |
| `Length(m)` | 10,000 | 0.16 | 114.46 | 0 → 10,000 |
| `Length(Map(x => x+1,r))` | 10,000 | 0.23 | 0.23 | 0 → 0 |
| `First(m)` | 10,000 | 112.62 | 112.06 | 10,000 → 10,000 |
| `ListFrom(m)` | 10,000 | 113.77 | 111.15 | 10,000 → 10,000 |
| `At(Scan(r,(a,x) => a+tick(x),0),Range(2,4))` | 10,000 | 396.65 | 399.15 | 10,000 → 10,000 |

Keep the rule. Computing the mapped value before asking for its length
now costs linear work and storage. Skipping those calls would change the
counter observed by the next operand. When only the size matters and the
effects are unwanted, ask for `Length(r)` directly. Pure maps retain the
cheap size query. Indexed running totals gave `[3,6,10]` on both revisions.

Measured under the box lock on Windows, Ryzen 7 9800X3D, Node 26.13.1.
Load both TypeScript sources in one process with a machine-precision engine
per revision, JIT off. Declare `tick` as an impure `(number) -> number`.
Alternate revision order, box each expression afresh, time only
`.evaluate()` with `performance.now()`, then check values and counts.
Discard four warmups per case and revision and take the median of nine runs.

### Complete suite

At `24b13236d` type checks and all 4,131 snapshots passed. The nightly
run had 124,605 passing tests and 12 failures in six files. Six near-tie
checks were subsequently replaced by the numerical rules work. Four
other failures (derivative, limit, conditional set and append cost) passed
in isolated probes at both the parent and the rewrite and failed later.
The bioinformatics example passed after formatting. Signal processing
already failed before the rewrite. A later, separately reproducible filter
failure is tracked in [CE-5477](../../issues/CE-5477.md).
