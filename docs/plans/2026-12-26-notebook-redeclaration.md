# Should old notebook cells see a later declaration?

Decision for the Bug Review Board · 26 December 2026 · `232381758` ·
[Assumption audit, rank 2](2026-12-26-assumption-audit.md)

**Keep ordinary calls live within a session scope and preserve previously
saved function values.** Fixed bindings would reduce refresh work but
change valid notebook results. A user can already save a particular
function with `let h = f`. Updating a live caller by replaying the entire
cell can repeat console output, draws or writes. The more promising
simplification is to make signature and effect refresh follow the same
replacement events as evaluation.

## What a notebook user can observe

Run each numbered part as a separate `executeEpsil` call on one engine.

```epsil
// 1
function f(x: real) { x + 1 }
function g(u: real) { f(u) }
let h = f
let ys = [f(i) for i in 1..3]
// 2
let f = (x: real) => x + 100
// 3
[f(1), g(1), h(1), ys]
```

Use a fresh engine for each row. Only part 2 varies. The alternative
would create a new binding for a later declaration and leave earlier
function bodies bound to the previous one. Assignment would still update
the existing binding. It is a proposed language change.

| Part 2 | Observed | Fixed declaration prediction |
| --- | --- | --- |
| `let f = (x: real) => x + 100` | [101,101,2,[2,3,4]] | [101,2,2,[2,3,4]] |
| `function f(x: real) { x + 100 }` | [101,101,2,[2,3,4]] | [101,2,2,[2,3,4]] |
| `f = (x: real) => x + 100` | [101,101,2,[2,3,4]] | [101,101,2,[2,3,4]] |

The [user guide](../../src/epsil/docs/declarations.md#L573) and
[callable resolution rules](../SCOPING-MODEL.md#callable-resolution)
specify these distinctions. The apparent motivation is interactive
editing without having to rerun callers. It also preserves the meaning
of a previously calculated result. Three less obvious consequences
show what each contract costs.

- **An effectful dependent cell.** Run `function f(x) { x + 1 }`, then
  `function g() { f(1) }` and `print(g())` together in a second cell.
  Run `let f = (x) => x + 100` in a third. A subsequent `g()` gave 101,
  with one logged line, `2`. Reexecuting the second cell gave 101 and
  the log became `2`, `101`. With an explicit saved `let original = f`
  and `g` calling `original(1)`, the subsequent call gave 2 without
  replay. An automatic replay policy would need a separate decision about
  whether to repeat effects. Replaying declarations alone can still run
  effectful initializers.
- **Recursion.** Define `function fact(n: integer) { if n <= 1 { 1 } else
  { n * fact(n-1) } }` and save `let h = fact`. Before replacement `h(3)`
  gave 6. After `let fact = (n: integer) => 10`, `[h(3),fact(3)]` gave
  [30,10]. The stored body calls the current `fact(2)`. Fixed references
  would give [6,10]. Saving a function today does not freeze all its callees.
- **Endless views.** Save `a = map(f, 1..oo)` and
  `b = map(x => f(x), 1..oo)` with `let` before replacing the untyped
  `f` above. `[first(a),first(b)]` gave [2,101]. One callback is the saved
  value. The other calls the live name. Fixed references would give [2,2].
  For finite stored lists the engine can list elements before replacement,
  subject to [step and collection limits](../../src/compute-engine/library/core.ts#L6368).
  Those limits matter even if console formatting changes.

A control on declaration order gave 2 for `f` after `function g() { f(1) }`
and a later `let f = g()` with the original `f`. The initializer must be
able to call the preceding definition while the new one has no value.
Keep [child scopes](../SCOPING-MODEL.md#program-bindings), saved constants,
imports, forward references, and host `ce.assign` separate from the choice
about a later program in the same scope.

## Which failures actually share a cause?

At the snapshot there were 14 records with `area: redeclaration`, ten
with plausible witnesses. Thirteen were P4 and one was P2 in
`investigate`. The following observations used interpretation, JIT off,
default precision, an in-memory console, and a fresh engine for each
scenario. I read the committed versions of concurrently edited modules
in memory while a separate session ran tests. No priority change is proposed.

### One call, two accounts of its effects

For [CE-4549](../../issues/CE-4549.md), use the first two typed definitions
above and replace `f` with `function f(x: real) { x + Random() }`.
Before evaluating `g(1)`, `ce.box(['g',1]).isPure` was true and the type
of `g` was `(u: real) -> real`. The new `f(1)` was impure. With the
probe's first live draw set to 1/16, `g(1)` gave 1.0625 and drew once.
Replacing with `let f = (x: real) => x + Random()` instead also gave
1.0625 with one draw, and `g(1)` was correctly impure. Its reported type
was `(u: real) random -> unknown`. Correcting purity and retaining an
informative result type are distinct checks.

### When the assignment is checked matters

For [CE-3661](../../issues/CE-3661.md), start with `let x = (n) => n + 1`
and `let g = (n: integer) => x(n)`. Replace `x` with `let x = (n) => "a"`,
then run `let s = "b"`, `s = g(1)`, `s`.

- With replacement and use in separate programs the result was `"a"`
  without diagnostics. Redeclaring `g` between them also worked.
- With replacement and use in **one** program the result was still `"a"`,
  with an `assignment-type-mismatch` error claiming a number for the string
  variable. The filed three-program stale value `"b"` did not reproduce.

Compare the static checking scope against execution before expanding the
runtime refresh. A fixed-binding caller would return 2, genuinely making
the assignment invalid. That would leave the disagreement between the
static check and execution for live bindings unresolved.

### Alias installation and later lookup are different

For [CE-4809](../../issues/CE-4809.md) add `function k(x: real) { x * 7 }`
to the two typed definitions. Apply each edit as its own cell, then read
`[f(1),g(1),k(1)]` in a fresh cell. Preserve the result of the edit itself.

| First edit | Second edit with body `x + 100` | Edit result | Observed triple |
| --- | --- | --- | --- |
| `let f = k` | typed `function f` | `invalid-clause-definition` | [7,7,7] |
| `f = k` | typed `function f` | `invalid-clause-definition` | [7,7,7] |
| `let f = k` | typed `let f` | success | [101,101,7] |
| `f = k` | typed `let f` | success | [101,7,7] |
| `f = (x: real) => x * 7` | either declaration | success | [101,101,7] |

In the first two cases the [clause installer](../../src/compute-engine/multi-clause.ts)
refuses to extend the stored symbol. Changing lookup cannot make a refused
clause exist. In the fourth, the declaration succeeds. The
[replacement link](../../src/compute-engine/boxed-expression/binders.ts#L213)
and its reader test whether the old record is still an operator. Assignment
can have turned it into a value before the next declaration.

Support the issue's options **1(a) and 2(a)**. Copy the held user function's
clauses when extending it, preserving distinct signatures, `hold` parameters
and the identity of `k`. Keep opaque callables outside clause extension.
Let direct callers follow a new declaration after assignment through a
function name as they do after a literal. These are two separate repairs.
The prototype in the issue did not verify the multi-clause case.

## What refresh costs

The [current algorithm](../../src/compute-engine/library/redeclaration.ts#L41)
builds a temporary index of reads for a wave, follows callers of changed
signatures and orders recursive groups together. It discards the index
afterward. Earlier fixes indexed the readers (`1b7ef2417`), refreshed
inferred locals (`339fdbd09`), protected stored collections (`38fd0be70`)
and detached saved function values (`8a7195f2d`). They cover different
obligations.

I instrumented the user definition prototype in the probe process, counting
calls to `_followEffectsOfLiteral` and `_rederiveLambdaResult` on the
generated callers. I also counted engine `_noteStateEvent` calls of kind
`type-write` during each edit, including static checking and execution.
These events measure invalidation signals. I did not count how many
cache entries were recomputed.

Start with a typed `function f(x: real) { x + 1 }` and a chain of N typed
callers. `g0(x)` calls `f(x)`, each later caller calls the previous one.
Replace `f` using `let f = (x: real) => x + 100`.

| N | Effect refreshes | Result derivations | Type-write signals |
| ---: | ---: | ---: | ---: |
| 1 | 2 | 2 | 4 |
| 8 | 16 | 16 | 18 |
| 32 | 64 | 64 | 66 |

In each session a further `let f = (x: real) => "a"` took two of each,
including two type writes. Declaring and then redeclaring unrelated `v`
took zero caller refreshes and two type writes per edit. Conversely, a
fresh chain of eight followed by the typed random `function` edit
triggered **zero** of the two measured refresh methods and zero type
writes despite three `redefine` events. This difference warrants tracing
the event paths. It does not justify skipping a static or execution pass
just because their counts match.

For five successive typed definitions `f(x) = x + j` with `let hj = f`
in each cell, I observed five distinct `storedValue.operatorDefinition`
identities under `ce.context.lexicalScope.bindings`. The five calls at
1 returned [2,3,4,5,6]. Those retained definitions have visible uses.
Fixed references could also retain versions through old callers without
explicit saves. I did not measure heap size, garbage collection or timing.

## Decision and scope

- **Local repairs.** Resolve the two alias choices above. Trace CE-4549
  from typed clause replacement to existing readers. Check CE-3661 during
  static validation with the new binding in place. Do not infer one common
  patch from a shared symptom.
- **Structural change under the live rule.** Compare sending successful
  type or effect changes from both installation paths to the existing
  reader wave. Keep rollback of temporary scopes and recursive result
  clearing. Test explicit signature changes, a shadowed local, saved
  values and mutually recursive callers. Count refreshed callers and
  index scans. Reject a design that rebuilds the whole index for every
  assignment or adds a persistent graph without demonstrated savings.
  A common notification could remove separate decisions about which
  callers are stale. It cannot replace clause conversion or snapshots.
- **Fixed declarations.** New names for each top-level declaration could
  remove redirection through `currentDefinition` for those calls and some
  per-redeclaration retyping and eager listing. It would also require
  versioning the currently in-place function clauses and deciding how a
  new overload extends the old family. Same-binding assignment still
  needs refresh. I would inspect the 310 lines of `redeclaration.ts`
  before estimating deletions. Changing only `let` while leaving
  `function` live would make equivalent notebook edits diverge further.

**Recommendation.** Reaffirm live updates and avoid automatic cell replay.
Keep actual board decisions in the existing issue record. The first
reversible engineering step is a paired test of the two CE-4549 routes
and the combined-cell CE-3661 case. Compare signatures, purity, draws
and diagnostics as well as values. Prefer local fixes unless sharing
the refresh path removes a duplicate rule or prevents a demonstrated
failure without refreshing unrelated callers. Leave the separate
[lazy evaluation question](2026-12-26-lazy-list-evaluation.md) independent.
