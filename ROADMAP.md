# Compute Engine — Roadmap

This file lists the features, performance work, designs and tasks that remain:
work that nobody reported as a problem. A defect, a wrong value, a reported
performance problem, a design question about a defect or a documentation error
is an issue, a file in `issues/`, as `docs/ISSUE_TRACKING.md` describes; it is
never an entry here. A request from Tycho is an issue file with `source: tycho`.

This file records FUTURE work only. Work in progress has no entry: the session
that does it holds the state, in the plan document or the handoff file, and
`CHANGELOG.md` and the git history keep the record of finished work. Work that
another record tracks, a GitHub issue or an issue file, gets no entry that
repeats it; an entry exists only for the part of that work this file adds (a
design, the steps), and it links the other record.

## How to use this file

**References.** Each entry has a reference `CE-<n>`. A sub-item that can be done
alone has a reference `CE-<n>.<m>`. Use the reference in commit messages, code
comments, plans and replies, for example "CE-42.3".

- A reference does not change. Do not renumber entries, and do not give the
  number of a removed entry to a new entry.
- A new entry takes its number from `node scripts/issues.mjs id`, which issue
  files share with this file (`docs/ISSUE_TRACKING.md`). Do not take a number
  by hand.
- Put a new entry in the section of its topic. In a section, entries are not in
  number order.

**Entry format.**

```markdown
### CE-<n>. <What to do>

**Status:** <state>; <kind>[, <size>].[ <decision>.][ <links>.]
**Witness:** <strength>; <the request, the document or the measurement that asks for it>.

<What the feature gives, the design and the steps.>

- **CE-<n>.1** <A sub-item that can be done alone.>
```

- `<state>` tells an agent whether it may start the work without asking:
  - `ready`: an agent may start it. An entry is `ready` only when the user
    approved it, and its status line records that approval with its date
    ("approved 2026-11-01"). A request from Tycho or a GitHub issue that asks
    for a capability is `ready` when the user says so.
  - `waits for user (<reason>)`: the user acts before an agent starts. The
    reason is `decision` (the entry states the question, the options with their
    costs, and the option the agent recommends), `design` (the next step is a
    design document that the user approves; an agent that judges the change
    worth it writes the document and says so in its report), or `approval` (an
    idea the user has not approved yet; the user makes the entry `ready`, with
    the date, or deletes it).

  There is no `in progress`: the session that starts an item removes the entry
  (see "Started and finished work").

- `<kind>` is `capability`, `performance` (an improvement with no reported
  problem), `design` or `task`.
- `<size>` is an estimate: `S` (one function or file and its tests), `M`
  (several files in one part of the engine), or `L` (several parts of the
  engine, or a plan document first).
- `<strength>` is `corpus` (a Tycho document or request, a GitHub issue, a
  benchmark, a program a host sent) or `plausible` (a program a user would
  write); `docs/ISSUE_TRACKING.md` defines both. The line is optional for an
  idea the user recorded.
- An idea for a capability, a performance change, a design or a task goes in the
  agent's report to the user, and becomes an entry (`waits for user (approval)`)
  only when the user says to record it. A defect that an agent finds is an issue
  file, never an entry here.
- Record a user decision once, in the status line, as `approved <date>`; the
  body of the entry states what was decided, with no date and no "decided by the
  user". Link the plan document, the GitHub issue or PR, and the issue file when
  there is one.
- Write what a person needs to do the work: the design, the files and functions,
  the options and their costs. Do not record who found the item, when, or how.

**Started and finished work.** An entry is removed when its work starts, not
when it ends: the session that does the work keeps the entry's content where it
needs it (the plan document, the task brief, the handoff file), and the commit
and `CHANGELOG.md` record the result. When the work stops before it is done, the
session writes the entry again, with the same reference, saying only what
remains. When a sub-item starts, delete its bullet and keep the numbers of the
other sub-items. An entry that waits for a decision or a design stays until the
decision is made or the design is written; then the work starts and the entry
goes.

**Related documents.** `docs/ISSUE_TRACKING.md` (issues),
`docs/epsil/ROADMAP.md` (Epsil language and tools),
`docs/TYPE_SYSTEM_ROADMAP.md` and `docs/INFERENCE_ROADMAP.md` (type system),
`docs/rubi/RUBI.md` (Rubi integration rules), `docs/fungrim/FUNGRIM.md` (Fungrim
identities), `docs/mathnet/README.md` (MathNet parser corpus),
`benchmarks/README.md` (benchmarks), `docs/plans/` (plans and design records).

## Sections

- [Collections, absence and broadcasting](#collections-absence-and-broadcasting)
- [Evaluation, canonical forms and scoping](#evaluation-canonical-forms-and-scoping)
- [Symbolic computation](#symbolic-computation)
- [Numeric evaluation and special functions](#numeric-evaluation-and-special-functions)
- [Compilation](#compilation)
- [LaTeX parsing and serialization](#latex-parsing-and-serialization)
- [Epsil](#epsil)
- [Performance](#performance)

## Collections, absence and broadcasting

### CE-79. Indexing and slicing a collection whose count is a `bigint`

**Status:** ready; capability. User decision 2026-10-06: `at()` and the readers
that compute an index from the count accept a `bigint` index. Issue #416.
**Witness:** corpus; Ready with user decision 2026-10-06; GitHub issue #416
(`Last(Range(1, 10^20))` stays unevaluated).

A collection count that is not a safe integer is a `bigint` (`expr.count`, the
`count` collection handler; see `smallCount()` in
`boxed-expression/collection-count.ts`). The readers that index or slice with
the count still take a `number`, so they treat such a count as unknown: `at()`
takes a `number` index, and `Last(Range(1, 10^20))` stays unevaluated because
the last index, 10^20, is not a safe integer. To do: make `at()` and the readers
that compute an index from the count (`Last`, a negative index, `Take`/`Drop`
with a negative count, `Most`, the rotations) accept a `bigint` index, so that
these give their value.

### CE-1983. A tuple is a value, not a collection

**Status:** ready after phase 2 of the parameter-binding model is on `main`;
design, L. The user approved the design and its five decisions on 2026-11-29:
`docs/plans/2026-11-29-tuple-as-value.md`. `dictionary` and `record` stay
collections (section 7 of that document).
**Witness:** corpus; two Tycho workarounds that exist only because a tuple
counts as a collection (`computed-collections.ts:2800-2808`,
`classify-formula.ts:2522-2531`), and Desmos, where `length((3,4))` is `1`.

`tuple<…>` is a subtype of `indexed_collection` today, and the engine takes
the tuple back out of most collection paths one at a time: `(1,2) + (3,4)` is
a point and `Join((1,2), [3])` keeps the tuple whole, while `Sum((1,2))` is
`3` and `Reverse((1,2))` is a list. The proposal: `tuple` sits under `value`
beside `object`; `At`, `First`, `Last` and the member reads accept a tuple by
name; an element-wise function maps over its components by the rule of the
binding model; the collection operators refuse a bare tuple, and
`ListFrom` converts one.

Measured: the type change alone, with nothing adapted, fails 1,836 tests in
303 files. Most of the failures that print an error are a tuple refused at a
numeric position, not an accessor. The first stage of the plan is a
measurement with the accessors and that admission adapted, which classifies
the failures before the change goes on.

### CE-1742. A list type refined by a predicate on its value

**Status:** waits for user (design); capability, L. GitHub #531. The type
system's goal of refinement types: `docs/TYPE_SYSTEM_ROADMAP.md`, §1.
**Witness:** corpus; GitHub #531: the combinatorics library declares its domains
`permutation` and `integer_partition` as aliases of `list<integer>`, and each
statistic's `evaluate` checks membership itself.

A declaration could say which lists a type admits: `permutation` is a
`list<integer>` that is a bijection of `1..n`, `integer_partition` one whose
parts are positive and non-increasing. The check then lives in one place, the
signature documents the domain, and two operators could differ by domain (today
`MajorIndex` and `WordMajorIndex` are two names because two aliases of
`list<integer>` cannot be told apart).

The design must settle:

- how the predicate is written (a MathJSON or Epsil predicate function, as
  `type permutation = list<integer> where IsPermutation`);
- where it is checked: a static type cannot decide a predicate on a value, so
  the check runs on the value at the call, and a subtype test between two
  refined types needs a rule (the same predicate, or none);
- what a call outside the domain gives: unevaluated, as the statistics give
  today when `evaluate` returns `undefined`;
- how `compile()` treats such a parameter: a run-time check, or a decline.

### CE-1743. A signature may name a type that is declared later

**Status:** waits for user (design); capability, M. GitHub #531. Forward
references inside type declarations: `docs/TYPE_SYSTEM_ROADMAP.md`, §1 (the
`type name<T>` marker). **Witness:** corpus; GitHub #531: a combinatorics
statistic accepts the group-theory `Permutation` only when `loadGroupTheory` ran
before `loadCombinatorics`; loaded in the other order, the statistics do not
accept it. `ce.declare('f', '(Permutation) -> integer')` before the type exists
fails with `Unknown type "Permutation"`.

A type declaration can already refer to a type declared later (a forward
reference, fulfilled when the type is declared). A signature of `ce.declare`
cannot. With a forward reference there, a library can name the type of another
optional library in any load order: until the type is declared, no value matches
that part of the signature.

The design must settle how a misspelled type name is still reported, since today
the same error catches it: an explicit marker for a forward reference in a
signature, or an error when the reference is still unfulfilled at a defined
point (the first evaluation of the operator).

## Evaluation, canonical forms and scoping

### CE-111. Some lazy operators still run synchronously under `evaluateAsync`

**Status:** ready; capability. Issue #392. Approved 2026-11-01; CE-111.4
approved 2026-10-31 and 2026-12-08. **Witness:** corpus; CE-111.1, .5 are
design (keep); rest proposed under issue #392.

An operator opts in to the asynchronous route with `evaluatesOperands` ("the
handler demands and evaluates every held operand and reads nothing else of their
structure"): the route then awaits each held operand in order and runs the
handler on the values. A handler that stops early, or evaluates only some of its
operands, has an asynchronous twin of its own. `N`, `Add`, `Multiply`,
`Evaluate`, `ReleaseHold`, the chainable relations, and the lazy operators
listed in the code (flag, twin on the operand, or twin on the walk of a
collection through `runAsync`) already yield and honour an abort signal.

- These operators stay synchronous by design, because an `await` between
  operands does not interrupt their long step. They read the structure of an
  operand or build a definition: `Numerator`, `Denominator`,
  `NumeratorDenominator`, `Interpret`, `Head`, `Tail`, `Type`, `Signature`,
  `About`, `Symbol`, `Subscript`, `Unevaluated`, `Function`, `Rule`,
  `Predicate`, `IsSame`, `Same`, `MatchesType`, `Conforms`, `IsCompatibleUnit`,
  `UnitDimension`, `Spread`, `Declare*`, `DefineFunction`, `Assume`,
  `Condition`. They transform an operand symbolically: the polynomial heads,
  `Together`, `Apart`, `PartialFraction`, `Cancel`, `Expand*`, `Factor`,
  `Distribute`, `TrigExpand`, `TrigReduce`, `TrigToExp`, `ReplaceAll`,
  `Derivative`, `JacobianMatrix`, `InverseFunction`. They hand a held function
  or expression to a synchronous solver or quadrature: `Solve`, `DSolve`,
  `RSolve`, `FindRoot`, `FindFit`, `NIntegrate`, `NLimit`, `Limit`, `Residue`,
  `ND`, `NDSolve`, `InterpolatingFunction`, `EvaluateAt`.
- **CE-111.1** These operators stay synchronous, can have a long operand, and
  need a design: `Assign` (the right-hand side is evaluated in about ten
  branches, interleaved with writes to the scope), `When` and `Match`
  (conditional evaluation of a branch, with a large handler), `Timing` (a
  wall-clock measure that would include the yields), `WithRandomSeed` and
  `HoldValues` (their frame, a seed or a value shield, cannot span an `await`),
  and `NumericApproximation` (the marker of a lazy `Map`, evaluated per
  element).
- **CE-111.2** A user function whose body is already suspended on this engine (a
  recursive body, or a second call of the literal from another evaluation) and
  one with a free symbol in an argument run synchronously, because the scope of
  the body has room for one suspended frame. A recursive function yields in the
  statements of its outermost call only.
- **CE-111.5** Design needed. Under `evaluateAsync()`, `IndexWhere` checks
  whether a predicate step met a collection whose elements are not known (an
  incomplete walk) only up to the first `await` of that step. The synchronous
  search (`searchIndex`, `library/collections.ts`) gives no answer when the
  predicate meets such a collection, so that a missed element can never become a
  "found" or "not found" answer. The asynchronous walk (`indexWhereAsyncWalk`)
  reads the count `incompleteWalkCount()` before and after each step, but that
  count is shared by the whole engine (`boxed-expression/incomplete-walks.ts`),
  and another evaluation can change it during an `await`. So when the part of a
  predicate step after its first `await` walks a collection with unknown
  elements and still answers `True`, `evaluateAsync()` can give an index where
  `evaluate()` gives no answer. No input that shows the difference has been
  found: a predicate such as
  `y ↦ AsyncOnly(y) > 0 ∧ Count(FlatMap([1, 2], x ↦ Join([x], v))) > 0` (with
  `v` valueless) stays undecided on both routes, because the `Count` stays
  unevaluated. A fix needs an incomplete-walk count that belongs to one
  evaluation (its evaluation context), so that each `noteIncompleteWalk()` call
  adds to the count of the evaluation that is current. The same count would let
  the other asynchronous walks over lazy sources (CE-111.4) check their reads
  across an `await`. Documented in the CHANGELOG entry of `07b9f66fa`.
- **CE-111.4** Under `evaluateAsync()`, the elements of a lazy collection
  are computed synchronously when they are read, except for the views that
  share one generator with the asynchronous walk (`Map`, `Filter`,
  `Tabulate`, `Scan`, `TakeWhile`, `DropWhile`, `FlatMap`, `Iterate`, a
  `ChunkBy` that stays a view, and the views over sources `Take`, `Drop`,
  `Rest`, `Most`, `Slice`, `Reverse`, `RotateLeft`, `RotateRight`, `Join`,
  `ListJoin`, `Partition`, `SlidingWindow`, `Differences`, `Cycle` and `Zip`,
  read directly, or as the final result, and the readers of such a view,
  such as `Sum`, `Mean`, `At`, `Length`, `Any` and `Sort`; the
  CHANGELOG entries of
  CE-111.4 list the exceptions), so an operator that has only an
  `evaluateAsync` handler stays unevaluated in each element. With `AsyncOnly`
  declared `(number) -> number` with only an `evaluateAsync` handler that
  returns `x + 5`,
  `Sum(Dedup(Map(AsyncOnly, [1, 2, 3])))` gives
  `AsyncOnly(1) + AsyncOnly(2) + AsyncOnly(3)`; it should give `21`. The
  design: each iterator is one generator shared by the synchronous and the
  asynchronous route, the walk of the asynchronous route awaits each callback
  (spec `docs/plans/2026-10-31-ce111-4-async-lazy-iterator.md`, revision 4).
  The remaining stages, in the order of its section 9: (3) the
  comprehension, which stage 3 left synchronous (its index values are
  written in its scope, and an awaited body would need them across the
  `await`, against rule 9 of the spec: it needs a design that passes the
  index values to the body without that scope); (4) the views over
  sources that stage 4 left synchronous (`Insert`, `Append`, `DeleteAt`,
  `ReplaceAt`, `Dedup`, `DictionaryFrom`, the restriction view of `When`,
  the set operations, `CartesianProduct`, `Permutations`, `Combinations`,
  `PowerSet`; a `Join` or a `ListJoin` that gives a set or a dictionary; a
  `Partition` or a `SlidingWindow` whose size or step is not a positive
  integer literal; a view over a source of 2^53 elements or more; a view
  over a source that draws when it is evaluated; and, over a `Filter`-like
  source, every view other than a `Take` or a `Drop` of a non-negative
  integer literal and a `Join`), and a `Map` that gives a set; (5) the
  readers that stage 5 left synchronous: `Contains` and `IndexOf` of a
  view (over an operator that has only an `evaluateAsync` handler they stay
  unevaluated; over a host collection, `Contains(Take(S(), 3), v)`, they are
  read synchronously), `Dedup`, `StringJoin`, `Dot`, `IsSame`, `Loop` and
  the eager branch of `Apply` (these two not yet examined: they may read
  such a view synchronously), a reader of every element (`Sum`, `Mean`,
  `Max`, …) over a view of more than `maxCollectionSize` elements (read
  synchronously), `Max`, `Min`, `Supremum` and `Infimum` over a view whose
  element is a residue class, a value of a kind or a lazy collection (they
  stay unevaluated), the count and the emptiness of a view over a
  `Filter`-like view other than a `Take` or a `Drop` of a literal
  (`Length(Map(f, Filter(…)))` stays unevaluated), a position past the end
  of a view whose elements are not known to be numbers, or that a local
  declared `any` holds, or of
  a view over a `Filter`-like view that is read with `atSteps()`
  (`First(Map(f, Filter(…)))` of an empty `Filter` stays unevaluated), a
  `Sort` or an
  `Ordering` of a `Filter`-like view of more than `maxCollectionSize`
  elements (stays unevaluated), and a `Partition` or a `SlidingWindow` of
  at most 100 elements over a `Filter`-like view; a
  head and a tail of a view over a `Filter`, a `TakeWhile`, a `DropWhile`,
  a `FlatMap` or a `ChunkBy` (`Map(f, Filter(…))` with
  `materialization: [2, 2]` stays a view, at the start of
  `materializationLoop()`: its count would come from its walk, which
  applies `f` at positions that the synchronous route does not read; the
  read by position of such a source is a walk to the position,
  `walkedAtSteps()`), the facets of a `Filter` over a host collection (its
  count and its emptiness are read with `iterator` before the walk), and
  the asynchronous handlers of a symbol that the host declares with
  collection handlers (it is read with `iterator`).

### CE-123. A validation phase before canonicalization, so that a probe does not declare

**Status:** waits for user (design); design. **Witness:** none; Validation phase
idea, "do it when a third instance appears".

Two computations must VALIDATE an expression (decide what it is or what it would
produce) without changing the environment. Each pays for this with a scratch
scope plus an exemption from cache invalidation:

- the `Pipe` implicit-map type handler (`PIPE_IMPLICIT_MAP_TYPE`,
  `library/core.ts`) canonicalizes held operands to decide whether a stage maps
  implicitly, and keeps a memo of the generation observed AFTER the derivation;
- the fix of item 219 ("Reading a nested lazy view's type was exponential in
  depth").

The user's proposal (2026-08-21): give the engine a phase before
canonicalization whose job is validation. Regular canonicalization calls it, and
internal constructions can SKIP it and use a cheaper canonicalization without
validation. A probe that needs only "what type would this application have" then
takes the cheap option and never declares, so no scratch-scope exemption is
necessary. Not scoped or scheduled. Do it when a third instance of the pattern
appears.

### CE-1258. A held argument is bound where it is boxed

**Status:** waits for user (design); design, L. Starts after step 1 of
`docs/plans/2026-11-11-bound-once-spec.md` is on main. The user asked for the
design pass on 2026-11-12. **Witness:** plausible; eight of the eighteen defects
that the reviews of step 1 found, and CE-1251 (no longer reproduces at
`009ed199e2d11b9b3044a0d011c6beda8ba64c82`), are a held argument whose names are bound where it is evaluated.

A held (not canonical) operand is the one place where a name is not bound in the
scope the expression was boxed in: it is bound when the operand is evaluated, in
whatever scope is current. The engine repairs this at each call of a hold
function (it substitutes the held arguments into the body, replaces the caller's
locals by their values, copies a scope for each call) and in the interpreter
fallback of `compile()` (it collects the names of held operands apart).

The design to examine: a held operand records the scope and the activation it
was boxed in, as a function value does, and is evaluated there; a `bind`
parameter supplies the value of one name for that evaluation. First step: a
probe, with the lines it removes, the programs that change, and the programs of
CE-1251 (commit `05cdc84ca6c13ddbb8e4c2847c41e50e126ea3eb`) and of the list in
`docs/plans/2026-11-11-bound-once-evidence/step1-state.md` (answers wrong before
and after step 1).

### CE-2614. Stored function bodies as units, and the deletions they unblock

**Status:** waits for user (design); design, L. Recorded by the user
2026-12-08. The binding workstream was paused by the user on 2026-11-15
(`docs/plans/2026-11-15-binding-workstream-post-mortem.md`). **Witness:**
plausible; `docs/scratch/2026-11-14-binding-part2-handoff.md`, part 2, item
4, and the probe of 2026-11-15 in `~/dev/compute-engine-recovery/stored-bodies/`
(outside the repository).

A stored function body is boxed once, and its free names are bound once, as
the bound-once spec (`docs/plans/2026-11-11-bound-once-spec.md`) does for
other expressions. Today a free-head call is noted in the provisional registry
(`provisional-application.ts`, 593 lines) so that its function can be derived
again when the head gets a definition. The probe of 2026-11-15 measured that
derivation is rare: 450 of 54,432 stored definitions in the suite, of which
20 change the body, 154 the signature and 117 the effects. The design it
sketched nets about −515 lines, but still makes events at a read and changes
the identity of the free names of a re-bound body. `deriveCallerSignatures`
is still needed: with `q` and `h` already defined,
`Block(Assign(q, a ↦ h(a)), Assign(h, t ↦ Count(t)), q([1, 2]))` gives `2`
with it and a list of two errors without it, and no test covers that program.
The post-mortem counts 2,711 lines of Tycho that wait for this work.

- **CE-2614.1** A spec: the rule for a stored body whose free head later gets
  a definition, what replaces the provisional registry, and the lines removed
  in CE and in Tycho. The test above is added first.
- **CE-2614.2** After the spec: remove the provisional registry and the
  re-derivation, and the remaining items of the handoff's part 2 that the spec
  unblocks.

## Symbolic computation

### CE-148. A complex-valued function whose parts cannot be separated has no symbolic limit

**Status:** ready; capability, small. Issue #396. Approved 2026-11-01.
**Witness:** corpus; Proposed capability with issue #396.

`complexLimitAtPosInf` (`symbolic/limit.ts`) separates the real and imaginary
parts of a complex-valued function only for sums, products, quotients, integer
powers and the exponential. So `Limit(t ↦ t·Gamma(2 + i·t), ∞)` stays
unevaluated, although its limit is `0`; `.N()` gives a value near `0` for it.

### CE-153. Contour integration does not certify the complex roots of most polynomials of degree 3 or more

**Status:** ready; capability, small. PR #410. Approved 2026-11-01. **Witness:**
corpus; Proposed capability with PR #410.

`ce.contourIntegrate()` needs every root of a denominator in exact form. For a
polynomial of degree 3 or more that is not even, it uses `solve()`, which
returns only the real roots. The pole set is then not certified and the status
is `unsupported`: `1/(z³ − 2)` and `z/(z⁷ − 1)` on `|z| = 2` stay unevaluated.
An attempt that wrote the roots of `zⁿ − c` as `|c|^(1/n)(cos θ + i sin θ)` gave
correct values, but took 1.2 s to 1.5 s for `n = 3` and reached the 5 s time
limit for `n = 5` and `n = 7`. Most of the time goes to the exact sign tests and
the Laurent expansions at points that contain `cos(2π/n)`. A fix needs a cheaper
residue at a simple pole of `h(z)/(zⁿ − c)`, which is `h(p)·p/(n·c)`, computed
before the Laurent kernel runs, and a measurement of where the remaining time
goes.

### CE-158. Definite integrals of `Abs` and `Sign`: undecided sign changes

**Status:** ready; capability, small. Issue #352. Approved 2026-11-01.
**Witness:** corpus; Proposed capability with issue #352.

A definite integral whose integrand has `Abs(u)` or `Sign(u)`, with `u` linear
or quadratic in the integration variable, is split at the points where `u`
changes sign, and each piece is integrated with `Abs(u)` replaced by `±u` and
`Sign(u)` by `±1` (`integrateAcrossKinks`, `library/calculus.ts`).

- **CE-158.2** When the position of a sign change relative to the bounds cannot
  be decided, the integral is not split. An antiderivative with a `Sign(u)` term
  that depends on the variable then leaves the integral unevaluated, because
  `F(b) − F(a)` includes the jump of that term if the sign change is between the
  bounds. Examples: `\int_2^a |x|\cos x\,dx` (it gave
  `\sin(a)|a| + \cos(a)\operatorname{sgn}(a) - 2\sin 2 - \cos 2`, correct for
  `a > 0` and wrong for `a < 0`) and `\int_0^1 |x - c|\cos x\,dx`. A conditional
  value (a `When` over the sign of `a`, or of `c`), or a use of the assumptions
  on `a`, would give these a value again.

### CE-168. Wester problems with no CE API: periodic decimals, real QE, matrix functions, tests

**Status:** waits for user (design); capability. Decision 2026-07-05: do not
alias Mathematica spellings. **Witness:** none; Wester problems with no CE API.

These Wester problems have no CE API to express them, so they cannot be a
`test.skip`. Each needs a naming and design decision first; then its acceptance
test goes into `wester.test.ts`. The Mathematica→CE table is in
`docs/MATHEMATICA-NAMES.md`. Probe CE's own names before you add an item here:
many heads that seem missing exist under CE names (`NthPrime`, `NPartition`,
`PowerMod`, `ModularInverse`, `StirlingS1`, `Rationalize`, `PrimitiveRoot`,
`ContinuedFraction`, matrix ∞-`Norm`, `BaseForm`, finite-domain
`ForAll`/`Exists`).

- **CE-168.1** Repeating decimals, producer direction: an equivalent of
  `ToPeriodicForm` that renders an exact rational as a periodic-decimal object.
  The `repeatingDecimal` option of the LaTeX serializer covers only float
  display. (Repeating-decimal literals already box as exact rationals.)
- **CE-168.2** Quantifier elimination over ℝ. `ForAll`/`Exists` evaluate only
  over finite domains; the Wester and Liska–Steinberg stability problems need QE
  over real closed fields (CAD or virtual substitution). A major subsystem,
  listed for completeness, not planned.
- **CE-168.3** `MatrixExp` and general matrix functions (sine of a matrix).
  `Exp` of a matrix broadcasts element-wise (documented); it is not the matrix
  exponential.
- **CE-168.4** Symbolic singular values (`SVD` is float-only).
- **CE-168.5** Jordan and Smith normal forms.
- **CE-168.6** Hypothesis testing (`MeanTest` and others), not declared. Do it
  only if the statistics work needs it.

### CE-2558. `simplify()` combines a sum of fractions over a common denominator

**Status:** waits for user (approval); capability, M.

`simplify()` leaves `1/(x+1) - 1/x` as it is; the expected form is
`-1/(x^2+x)`, and `1/x - 1/(x+1)` should give `1/(x^2+x)`. A rule that brings
the terms of a sum of rational expressions to one denominator, and keeps the
result only when the cost function prefers it, would give both. The two cases
are skipped tests in `test/compute-engine/symbolic/simplify/simplify.test.ts`,
"Rules: Common Denominator"; unskip them when the rule lands.

### CE-2560. `simplify()` rewrites logarithms and arctangents as inverse hyperbolic and inverse trigonometric functions

**Status:** waits for user (approval); capability, M.

`simplify()` keeps these forms unchanged; each has a skipped test in
`test/compute-engine/symbolic/simplify/simplify.test.ts` ("Rules: Inverse
Hyperbolic Trig identities", "Rules: Inverse Trig identities") with the
expected result:

- `ln(x + sqrt(x^2+1))` → `arsinh(x)`
- `ln(x + sqrt(x^2-1))` → `arcosh(x)`
- `1/2 ln((1+x)/(1-x))` → `artanh(x)`
- `1/2 ln((x+1)/(x-1))` → `arcoth(x)`
- `ln((1+sqrt(1-x^2))/x)` → `arsech(x)`
- `ln(1/x + sqrt(1/x^2+1))` → `arcsch(x)`
- `arctan(x/sqrt(1-x^2))` → `arcsin(x)`

Several of these identities hold only on part of the real line (`arcosh` for
`x ≥ 1`, `arcoth` for `|x| > 1`, `arsech` for `0 < x ≤ 1`), so each rule needs
the condition on `x` from the assumptions or the declared type, and declines
without it. Canonical forms change some inputs before a rule sees them (the
`arsech` input is now `ln(1/x (sqrt(1-x^2)+1))`), so the rules match the
canonical spelling.

### CE-2562. `simplify()` removes a common factor of a sum in a relation

**Status:** waits for user (approval); capability, S.

`(2π + 2πe) < 4π` simplifies to `eπ - π < 0`; the expected form is `1 + e < 2`,
which needs the factor `2π` taken out of the sum before the common factor of
both sides is removed (`2π < 4π` already gives `True`). The case is a skipped
test in `test/compute-engine/symbolic/simplify/simplify.test.ts`,
"Canonicalization: Others".

### CE-2564. Fu's multi-step trigonometric identity `1 - sin²(2x)/4 - sin²(y) - cos⁴(x) = sin(x+y) sin(x-y)`

**Status:** waits for user (approval); capability, M.
**Witness:** corpus; the test problems of Fu, Zhong and Zeng, "Automated and
readable simplification of trigonometric expressions" (2006).

The Fu simplifier does not reach `sin(x+y) sin(x-y)` from
`1 - (1/4) sin²(2x) - sin²(y) - cos⁴(x)`; the identity needs several rule
passes in sequence (Phase 14 of `requirements/done/FU.md`). The case is the skipped test "Fu
paper: 1-(1/4)sin^2(2x)-sin^2(y)-cos^4(x)" in
`test/compute-engine/symbolic/simplify/simplify.test.ts`.

### CE-2566. Denesting radicals nested more than one level deep

**Status:** waits for user (approval); capability, M.
**Witness:** corpus; Wester problem 9 (a Putnam problem).

`simplify()` denests `sqrt(a + b sqrt(c))` one level only, so
`sqrt(14 + 3 sqrt(3 + 2 sqrt(5 - 12 sqrt(3 - 2 sqrt(2)))))` stays as it is;
the expected result is `3 + sqrt(2)`. A first approach to try: apply the
one-level denesting to the innermost radical, then outward. The case is the skipped test "Wester
9" in `test/compute-engine/evaluation/wester.test.ts`.

### CE-2568. Keyhole contours for integrands with a branch cut

**Status:** waits for user (approval); capability, L.
**Witness:** corpus; the contour-integration textbook corpus, target
`O-10.4-E1` (`∫₀^∞ x^(1/3)/(1+x²) dx = π/√3`).

The contour integrator has no branch-aware paths, so this target is a skipped
test of `test/compute-engine/calculus/integration/contour-textbook.test.ts`
(it runs with `CE_CONTOUR_TEXTBOOK_STRICT=1`). What it needs (a declared branch,
values on both banks of the cut, the limits on the small and the large circle,
and the jump relation) is described in `docs/CONTOUR-INTEGRATION.md`, "Shared CE
capabilities needed next", item 1. When it lands, remove the `gap` field of the
target in `test/compute-engine/fixtures/contour-textbook.ts`.

### CE-170. Rubi: integration coverage by chapter

**Status:** ready; capability. Rung history: `docs/rubi/RUBI.md` §5. Approved
2026-11-01. **Witness:** corpus; Proposed Rubi coverage work with benchmark
scores, no wrong results.

The shipped bundle (`src/compute-engine/rubi/rubi-rules-data.json`, through
`@cortex-js/compute-engine/integration-rules`) holds Chapters 1 (Algebraic), 2
(Exponentials), 3 (Logarithms), 5 (Inverse trig), 6 (Hyperbolics), 7 (Inverse
hyperbolic), 4.1 Sine, 4.3 Tangent, 4.5 Secant and §8.8 Polylogarithm: 6,574
rules, 6.98 MB. CI checks that the bundle is up to date. The history of each
rung (R1 to R32: mechanism, score changes, dead ends) is in `docs/rubi/RUBI.md`
§5 and in Git history; it is not repeated here.

Scores (seed 5, s120 unless stated, 2026-07-12):

- 4.1 Sine 107/120 and 331/400 (file 4.1.11 93/113); 4.3 Tangent 72/120; 4.5
  Secant 69/120.
- Chapter 3 Logarithms 70/120.
- Chapter 5: 5.1 sine 65, 5.2 cosine 76 to 78 (the verify deadline makes it
  vary), 5.3 tangent 64, 5.4 cotangent 62, 5.5 secant 56, 5.6 cosecant 52 (at
  least 375/720, about 52 %; the 5.5 and 5.6 scores are older than the last
  re-runs).
- Chapter 7: 7.1 sine 79, 7.2 cosine 51, 7.3 tangent 85, 7.4 cotangent 95, 7.5
  secant 44, 7.6 cosecant 54 (408/720 = 56.7 %).
- 1.1 Binomial products 112/120; 1.1.3 General 185/200 (s200; the one unsolved
  problem, #259, is an integer-power rational); Chapter 1 exhaustive about 90 to
  91 %; Chapter 2 about 72 % effective (seed 42); Chapter 6 Hyperbolics 73/120
  (0 wrong); Wester indefinite integrals 6/8.

**Wrong results.** No suite has a genuine wrong result. Every flagged "wrong" is
a known false wrong of the verifier: numeric ₂F₁/AppellF1 grading at a
non-integer symbolic-exponent substitution, `√(sin²)=|sin|`, and the cube-root
or fractional-power branch at a negative x. Before you believe a wrong flag,
differentiate the antiderivative and compare at integer substitutions.

**Where the trig routing is.** The runtime part (`rubi-utils.ts`, `driver.ts`)
holds `deactivateTrig` (only x-free, linear or bare-monomial arguments become
inert; composite quadratic or √-inner arguments stay active for the substitution
rules), `cofunctionShift` (`sec → csc[θ+π/2]` and `cot → −tan[θ+π/2]`, both on
by default), `unifyInertTrig` and its cofunction product clauses,
`standaloneCosineShift`, `reciprocalToPower` (it does not apply under fractional
powers, for branch safety, and keeps reflection-produced `csc[·+π/2]` heads raw,
with a `(a+b·sec²)^p` exception that sends 4.5.7 to the sin/cos rules), and the
driver fallbacks. Each fallback checks its result (numeric evaluability or a
derivative check) and fails closed.

A/B environment switches: `RUBI_NO_FOUNDATION`, `RUBI_NO_RECIP`, `RUBI_NO_COFN`,
`RUBI_NO_COFN_COT`, `RUBI_NO_SKELETON`, `RUBI_NO_SICI`, `RUBI_NO_SICI_COMPLEX`,
`RUBI_NO_SECBIN`, `RUBI_NO_TRIGSQ`, `RUBI_NO_TRIGEXP`, `RUBI_NO_TRIGSUB`
(subproblem trig bridge), `RUBI_NO_R25` (quartic-denominator ExpandIntegrand
guard), `RUBI_NO_R26` (rational normal form retry in the exp-substitution
fallback), `RUBI_NO_R27` (poly×trig product reduction), `RUBI_NO_R28`
(mixed-parity Laurent numerator × binomial radical linearity split),
`RUBI_NO_R29` (algebraic-in-hyperbolic `u = Sinh/Cosh/Tanh[v]` substitution),
`RUBI_NO_R30` (rational-in-hyperbolic cyclotomic-factored `t = e^v`
substitution), `RUBI_NO_R8` (poly×single-angle-hyperbolic → `y = e^w` PolyLog),
`RUBI_NO_R31` (nested-radical substitution, pre-filter
`hasNestedRadicalCandidate`), `RUBI_NO_R32` (Euler substitution
`t = √a·x + √Q`).

**Driver budgets.** The driver stops after a step budget (300,000 steps per
integral, `RUBI_STEP_BUDGET`), not after a time. Its two sub-searches (the
native rational fallback and the clean-up simplify) have their own step budgets.
What still depends on the clock is listed in the entry "Big-decimal coefficients
grow to thousands of digits in the polynomial GCD of a Rubi simplification".
`loadIntegrationRules(ce, { stepBudget, timeLimitMs })` is independent of a
`withTimeLimit` span: a heavy test must raise the loader budget and also set a
long enough span.

**Numeric zero tests.** Do not gate Rubi's `PossibleZeroQ` (`zeroQ`) or the
`PosAux` sign heuristic (`rubi/rubi-utils.ts`) on `.unknowns`. `.N()` resolves
symbolic identities with free variables that `simplify()` cannot see
(`(4-root b / 4-root a)^2 - sqrt(b)/sqrt(a)` numericizes to `0`), and a gated
`zeroQ` lost a closed form (integration-rules #544). The same applies to
`numericMagnitude` (`symbolic/solver-utils.ts`, used by
`symbolic/recurrences.ts`) and the rationalize-denominator test
(`symbolic/simplify-power.ts`): each keeps a bare `.N()` with a comment. The
rule for the gate in `boxed-expression/numerics.ts` (`numberLiteralOf()`,
`numericValueOf()`, `complexValueOf()`): use it only where "no numeric value"
sends the caller to its give-up branch. Do not cache `unknowns` for the gate:
the gate is 2 to 50 times cheaper than the `.N()` it replaces.

**Benchmark command.**
`npx tsx scripts/rubi/benchmark.ts --rubi "data/rubi/corpus/4 Trig functions" --chapter "4 Trig functions/4.1 Sine" --sample 120 --seed 5 --report /tmp/x.json`.

- Always pass `--report`: the default path overwrites the committed baseline.
- `--rubi` mode preloads the Chapter 1/2/3/4.1/4.3/4.5/5/6/7/§8.8 foundation, as
  the shipped bundle does (`RUBI_NO_FOUNDATION` disables it). 4.1 baselines from
  before 2026-07-04 are not comparable.
- Run suites one after the other: concurrent runs change each other's driver and
  verifier timing.
- A `--rubi` target that is a Chapter 4 subsection (for example
  `.../4 Trig functions/4.1 Sine`) sets `corpusRoot` to the Chapter 4 folder, so
  no foundation loads and the score (58) is lower than the shipped §4.1 score
  (107, `loadIntegrationRules`). Measure Chapter 4 sections through the shipped
  bundle.
- After a change, `solved-correct` must go up while genuine `wrong` and
  `not-evaluable` stay 0.

**How to find the next change.** The "unimplemented-predicate" trace census
gives wrong priorities: the late catch-all rules (`FunctionOfTrigOfLinearQ`,
`TrigSimplifyQ`) are checked on nearly every unsolved problem but are not the
blocker. Count the actual rule-fail and inner-condition reasons, trace the
residual integrand, and use `wolframscript` to see Rubi's real chain:

```mathematica
Get["~/dev/rubi/Rubi-4.17.3.0/Rubi/Rubi.m"];
Trace[Rubi`Int[Cos[x]^4, x], HoldPattern[Rubi`Int[_, _]]]
Rubi`Private`DeactivateTrig[Cos[x]^4, x]   (* -> sin[Pi/2 + x]^4 *)
```

Open items, in priority order:

- Chapter 3 unsolved tail: 43/120 (s120 seed 5). 15 are expected `Unintegrable`
  (Rubi also returns them unevaluated, so CE's inert `Integrate` is correct).
  About 30 are deep. Family table: `docs/rubi/RUBI.md` §5 R19/R20.
  - **CE-170.1** Poly×log by-parts residuals that end in `∫artanh(√)/x`,
    symbolic-order-`k` `PolyLog` recurrences, or `ArcSinh·Log` (3.1.4, 3.1.5).
    The bundled Chapter 5 and 7 base cases do not reach these shapes. The lever
    is a symbolic-order `PolyLog` recurrence.
  - **CE-170.2** 6 problems `∫Log[Sin/Tan/Csc²]` (3.5). Two parts are missing: a
    `D` reduction for the inert trig heads (CE's `D` knows `Tan`, not the inert
    `tan` head that the driver carries), and a Chapter 4 foundation for the
    by-parts sub-integral (only 4.1, 4.3 and 4.5 are bundled).
  - **CE-170.3** 4 problems `∫Log[·]/rational` → `PolyLog[2]`; 3 problems
    `(a+b·Log[c(d+ex)ⁿ])^p × rational` with half-integer residuals; 4 problems
    with a fractional or negative power in the log argument →
    `Gamma`/`Ei`/`LogIntegral` with an `x^(2/3)` or `e/√x` substitution. All
    need new production rules or kernels, not more bundled rules.
- **CE-170.4** Deep half-integer and elliptic chains in Chapter 4.1: #53 (a
  23-step half-integer Fresnel chain), #248 (48 steps), and the composite
  `cot^m/(a+b·sin)^n` and `(a+b·sin²)^(p/2)` tan/cot-power recursions (4.1.1.3,
  4.1.7), which may fold into CE-170.5.
- **CE-170.5** `TrigSimplify`/`TrigSimplifyQ` (Pythagorean reductions). Low
  value: do it only if a concrete residual class needs it. One known member: #93
  (`csc^(−1/2)·sin` cancellation).
- **CE-170.6** A circular `TrigReduce` (multiple-angle elementary form) for
  `sin^n` products. The exp-form reduction works, but it verifies past the
  harness budget and takes precedence over trig-form rules in the whole chapter,
  so it is switched off.
- **CE-170.7** Hard cubic-and-higher x-denominator Si/Ci shapes decline (they
  stay unsolved, not wrong). The complex-argument
  `ExpIntegralEi`/`SinIntegral`/`CosIntegral`, negative-order incomplete Γ and
  `Shi`/`Chi` kernels exist (branch details: `docs/rubi/RUBI.md` §5 R18/R21).
- **CE-170.8** Chapter 5 residual: only the ₃F₂/`HypergeometricPFQ` terminal
  forms remain (the one `not-evaluable` row in each of 5.1 and 5.2 at s120 seed
  5 is such a form). They need a generalized ₚFq head, which CE does not have
  (out of scope). Chapter 7 has the same shape on a smaller scale, and the
  hyperbolic fallback covers it.
- Chapter 6 residuals (mostly shared capability):
  - **CE-170.9** Function-of-exp rows with a residual of degree 4 or more
    (`Sinh⁶/(a+b·Cosh²)`, `Csch⁴/(I+Sinh)²`, `Sinh⁴/(a+b·Sech²)²`,
    `Coth⁵/(a+b·Coth)`): the symbolic quartic-or-higher residual needs a real
    root finder. 7 more rows are expected `Unintegrable`.
  - **CE-170.10** Extend the shared linear-factor partial fraction
    (`expandRationalOverLinears`) to repeated roots (`Csch²`/`Coth²` →
    `(y−1)²(y+1)²`) and complex roots (`Tanh` → `y²+1`). #243, #408 and #455
    decline today; the change also reaches the similar trig rows of the
    single-angle trig-to-exp fallback (`singleAngleTrigExpFallback`).
  - **CE-170.11** By-parts machinery for rows whose numerator hyperbolic is a
    power in the additive denominator (for example `a+b·Sinh⁴`).
  - **CE-170.12** The bare `(a+b·Sinh²)^(3/2)` even-parity shape (EllipticE/F),
    the ₚFq row #518, and the `√(Sinh·Tanh)`/`√(Cosh·Coth)` quarter-power rows
    (6.7.1 #560/#563).

### CE-2024. Guided integration: check the steps a learner proposes

**Status:** waits for user (design); capability, M.
**Witness:** plausible; a learner studying an integral by substitution or by
parts.

`expr.explain('Integrate')` shows the engine's path from the Rubi trace
(`src/compute-engine/rubi/explain-trace.ts`). Guided integration goes the other
way: the learner proposes a move (a substitution with its differential, an
integration by parts, a rewrite of the integrand, or a final antiderivative),
the engine checks it, and a wrong move gets an exact counterexample point.
A hint names the next move, taken from the Rubi trace. A model is
`~/dev/seb-contrib/prototypes/guided-integration/` (`study.ts`, `check.ts`,
MIT), which works on its own expression type. The design note decides the API
(a stateful study object, or a stateless `checkIntegrationStep(state, move)`),
how a move is checked (differentiation and an exact or interval comparison at
rational points), and how a hint is read from the trace.

### CE-2442. Symbolic indexed tensors: Einstein summation, a metric in D dimensions, contraction

**Status:** waits for user (design); capability, L. Recorded by the user
2026-12-04 from Tycho's request CE-2070 (closed, see `issues/CLOSED.md`).
**Witness:** corpus; Tycho's port of a Symbolica notebook that computes the
numerators of four-loop gluon propagator diagrams (CE-2070).

A layer of indexed symbols: a tensor with upper and lower slots, a sum over an
index that is repeated in a product (Einstein convention), a metric `g` with a
symbolic dimension `D` (`g(mu, mu)` is `D`), the renaming of dummy indices so
that two products compare equal, and the contraction of a product to dot
products (`g(mu, nu) p(nu) q(mu)` is `p·q`). It serves relativity, linear
algebra in index notation, and physics notebooks. Today a program writes the
contractions as rules (`fixedPoint` over `replaceAll`), which covers only
simple cases.

The design note decides the representation of an index and of its position
(upper, lower), how a slot is typed, how canonical forms order indices and
rename dummies, how `simplify` contracts, and how the layer meets `Dot`,
matrices and the existing `Gamma`/`trace` names. Out of scope here: Dirac
gamma algebra and SU(N) color algebra (possibly a library on top of this
layer, a separate entry if the user asks), and the generation of Feynman
diagrams.

### CE-2394. An antiderivative reports the conditions of the rules that gave it

**Status:** waits for user (design); capability, M.
**Witness:** corpus; casbench bench H, cases 7, 8 and 166, and bench F, case
615, as checked by https://github.com/MathInterchange/certicas:
`Integrate(x^m, x)` gives `x^(m+1)/(m+1)` and `Integrate((a + b x)^m, x)`
gives `(a + b x)^(m+1)/(b (m+1))`, with no mention of `m = -1` or `b = 0`.

The value of `Integrate` stays the generic answer. `expr.explain('Integrate')`
(`src/compute-engine/rubi/explain-trace.ts`) adds, to each step that applied a
rule with a condition on a parameter, the condition as an expression
(`m ≠ -1`, `b ≠ 0`), and the explanation carries their conjunction. A host
shows "valid for m ≠ -1" next to the answer. The same record gives the region
of convergence when a transform is added.

The design note decides: where a condition is recorded (a field of
`ExplainStep`, or one list on `Explanation`); which conditions are kept (a
condition the assumptions already entail is left out; a condition of a rule on
the form of the integrand, not on a value, is left out); whether the built-in
antiderivative, which has no rule conditions, reports the divisions it makes;
and whether `Integrate` gets an option that returns a `ConditionalExpression`
or a `Which` with the exceptional case. The count "undefined at an
exceptional parameter" of `npm run check:integration` measures how many
answers the record changes.

### CE-2416. Laplace and Z transforms of rational functions

**Status:** waits for user (approval); capability, L.
**Witness:** corpus; the transform cases of casbench benches D and E (3 and 9
cases in the scoreboard of https://github.com/MathInterchange/certicas). The
Compute Engine has no `LaplaceTransform`, `InverseLaplaceTransform`,
`ZTransform` or `InverseZTransform` operator.

The unilateral transforms, in both directions, for the class that a table and
partial fractions cover:

- `LaplaceTransform(f, t, s)` for sums of `t^j e^(a t)`, `t^j e^(a t) cos(w t)`
  and `t^j e^(a t) sin(w t)`: a rational function of `s`.
- `InverseLaplaceTransform(F, s, t)` for a rational `F` whose denominator
  splits over the rationals into linear and quadratic factors, by
  `PartialFraction`. A polynomial part gives derivatives of the Dirac delta at
  0, which needs a `DiracDelta` operator (the library has `Heaviside` and
  `KroneckerDelta`, and no delta distribution).
- `ZTransform(x, n, z)` and `InverseZTransform(X, z, n)` for sums of
  Kronecker deltas, `n^j a^n` and `n^j r^n cos(n w)`, `n^j r^n sin(n w)`.

A result is checked by transforming it back and comparing the two rational
functions exactly. The design note decides the conventions (unilateral, lower
limit 0 from the left for the Laplace transform), whether the result carries
its region of convergence (`Re(s) > a`, `|z| > R`; CE-2394 defines how a
result states a condition), and the name and the rules of the delta
distribution. A model is `cas/rational-laplace.ts` and
`cas/rational-ztransform.ts` of https://github.com/MathInterchange/certicas
(MIT).

### CE-2418. An option of `ce.verify()` that turns the search off

**Status:** waits for user (approval); capability, S.
**Witness:** plausible; a host that calls `ce.verify()` in a loop and reads
only `value`. An undecided predicate with free variables runs the search of
`src/compute-engine/engine-verify-search.ts`: up to 64 points, 10 to 70 ms
measured on trigonometric predicates, where the answer alone takes about
1 ms.

`ce.verify(query, { evidence: false })` returns `{ value }` and runs no
search. The default stays the search. The internal function `verify(ce, …)`
of `engine-assumptions.ts` already gives the answer alone; the option exposes
it on the public method.

### CE-2420. The search of `ce.verify()` decides membership in a set expression

**Status:** waits for user (approval); capability, S.
**Witness:** plausible; with `x` declared `real`,
`ce.assume(Element(x, Interval(0, 1)))` then `ce.verify('x^2 = x')` gives
`{ value: undefined }` with no counterexample and no example. Every point of
the search is dropped, because the membership of a point in the interval is
not decided. The same holds for an assumption of membership in `Set(1, 2, 3)`,
in `Range(1, 5)` and in `Union(NegativeIntegers, PositiveIntegers)`, and for
`Element(x, Interval(0, 1))` as the predicate.

`decideExactly()` (`src/compute-engine/engine-verify-search.ts`) decides
`Element` and `NotElement` of an exact rational only for the 15
standard-library number sets of `NAMED_SETS`. Add the set expressions whose
membership of an exact rational is an exact comparison: `Interval` with exact
rational bounds (open and closed ends), `Range` with integer bounds and step,
`Set` of exact rational elements, and `Union`, `Intersection` and
`Complement` of sets that are decided. Every other set stays undecided. The
engine's own `Element` at the point must give the same answer; a test compares
the two on each form. `ImaginaryNumbers` stays out: the engine says 0 is not
a member, which is a convention to settle first.

## Numeric evaluation and special functions

### CE-186. Oscillatory integrals whose lobe sums have no period or converge slowly are `NaN`

**Status:** ready; capability, small. User decision 2026-10-04: until a method
gives a value, the result stays `NaN`; do not let these integrals fall back to
Monte Carlo. Issue #405. Approved 2026-11-01. **Witness:** corpus; Proposed
capability with issue #405; result is an honest `NaN` by user decision.

Both cases are in `integrateSemiInfiniteOscillatory`
(`numerics/oscillatory-quadrature.ts`). Monte Carlo gave wrong values with small
errors for them (`-0.033 ± 0.027` for `∫_{100}^∞ sin t·cos 3t/t dt`, true value
`-0.0019`; `0.072 ± 0.018` for `∫₀^∞ sin t·cos(√2·t)/t dt`, true value 0).

- **CE-186.1** Two frequencies whose ratio is not rational:
  `∫₀^∞ sin t·cos(√2·t)/t dt = 0` and `∫₀^∞ sin t·cos(√3·t)/√t dt` are `NaN`.
  The lobes of such an integrand have no period, so their sums are not
  accelerated by the ε-algorithm (the values move irregularly) or by the Levin
  u-transform of the sums of one period of lobes (there is no period). After
  2000 lobes, the routine returns `NaN` rather than a value with an error that
  is too small. `(sin t + sin(√2·t))/t` has a value after 2000 lobes, with an
  error of `6.8e-6`.
- **CE-186.2** A lower bound far from 0 with lobes that repeat a pattern: from
  0, `∫ sin t·cos 3t/t dt`, `∫ sin t·(2 + cos t)/t dt` and
  `∫ (sin t + sin 2t)/t dt` have a value. From `a = 100`, `1000` or `10⁴` they
  are `NaN`. The sums of their lobes converge as `1/k`, so the ε-algorithm does
  not find the integral, and they need the Levin u-transform of the block sums
  (`blockLevin`). Far from 0, the block sums decrease slowly in the index `j` of
  the block (as `(a/W + j)^(−2)`, with `W` the width of a block), the estimate
  of the exponent of the decrease is less than `LEVIN_MIN_BLOCK_DECAY`, and no
  Levin value is returned. `∫ₐ^∞ sin(t/2)·cos 2t/t dt` has a value from these
  bounds, because its ε values converge. A Levin u-transform with the index
  shifted by `a/W` was tried and not kept: for `sin t·(2 + cos t)/t` from `10⁴`
  its value was `1.8e-4` from the integral, with a range of its values of only
  `7e-8`.

A method that does not depend on the lobes is necessary. Possible methods:

- write the integral as `∫ₐ^X f + ∫_X^∞ f` and find the tail from an asymptotic
  expansion of `f`;
- accelerate the partial integrals `∫ₐ^X f` as a function of `X` (Sidi's mW
  transformation with a period of each frequency);
- when the integrand is a known product of sines and cosines, write the integral
  as the sum of the integrals of each frequency.

## Compilation

### CE-715. The `bigint` compile mode: the shapes it declines

**Status:** ready; capability. The mode `compile(expr, { mode: 'bigint' })` on
the `javascript` target computes integer values as JavaScript `bigint` values
(`docs/COMPILATION-MODEL.md`, "Compile modes"; spec
`docs/plans/2026-10-31-ce715-bigint-compile-mode.md`). The sub-items below are
the shapes that the mode declines (the expression then runs on the interpreter),
with a priority by how often each occurs (AGENTS.md: a decline is a defect).
Example: with `n: integer`, `DigitSum(n)` declines with the diagnostic code
`bigint-lane`. The reply to GitHub issue #503 is deferred by the user.
**Witness:** corpus; Declines of the `bigint` mode, named for GitHub #503; check
that #503 needs these shapes, else drop as declines.

- **CE-715.2** (medium) A rational `Range`/`Sum`/`Product` bound
  (`Sum(i, i = 1..n/2)` is `3` at `n = 5`).
- **CE-715.3** (high) Integer-typed heads not on the allow-list (`DigitSum`,
  `IntegerDigits`, `IndexOf`), boolean heads other than the comparisons and
  `IsPrime` (`IsEven`), and every string head, `String` included: the
  interpreter prints `String(n^2)` at `n = 10^15` as `"1e+30"`, and the
  JavaScript `String` of a `bigint` prints all the digits, so `String` needs a
  helper that prints as the interpreter does.
- **CE-715.4** (low) A binding typed `integer | infinity` as a lane input.
- **CE-715.5** (medium) A `bigint` output form for `broadcast()`,
  `broadcastAsync()` and the stored batch loaders.
- **CE-715.8** (medium) Control and comparison shapes that the lane analysis
  declines in the first version (user decision 2026-10-31): `Piecewise` (its
  engine type is not a number type, so its branches need their own refined
  type), a chained comparison (`a < n < b`), a `Block` with more than one
  statement, an `If` with no else branch, and a `Which` with no final `True`
  clause. With `n: integer`, `Piecewise(…)` over integer branches runs on the
  interpreter in the mode today.

### CE-218. Compiled absence checks need a representation of `Nothing` distinct from `Missing`

**Status:** waits for user (design); capability. User decision 2026-10-20: keep
refusing omission-capable sources. Plan:
`docs/plans/2026-10-20-bare-tuple-record-any.md`. **Witness:** corpus; Lifts
refusals of `Nothing`-capable sources (Tycho 332).

`IsMissing(x)` and non-final operands of `Coalesce` refuse compilation when
their types admit `nothing`, including `any`, `nothing`, and unions such as
`integer | nothing`. The current target representations cannot tell an omission
(unit) result from an absent datum. Treating both as missing would break the
rule that `Nothing` passes through. Constant expressions may fold before this
check; a final fallback is returned without an absence test.

`Map`, `Filter`, predicate-form `Count`, `Covariance`, `PopulationCovariance`,
`Correlation` and the numeric aggregates (including the seeded `Multiply` fold
that represents `Product(collection)`) also refuse compilation when the source
element types admit `Nothing`. Single-source paired statistics inspect tuple
coordinates. Tuple slots and union alternatives are checked before their element
types can absorb omission. Data tuple construction and `Zip` refuse compilation
when coordinates may be `Nothing`. A `Map` with a broad result type compiles
when the callback body proves that every return path excludes omission; an
opaque callback result stays `any`, and an input type cannot stand in for it. So
an unconstrained `collection<any>` needs an annotation that excludes `Nothing`
(for example `list<real>`) to compile. Under the user decision, the unannotated
Tycho 332 and recursive gasket programs stay refused; their numeric collection
annotations compile and give the same 224 circles.

Separate decisions, not part of this item: structural conversion (`TupleFrom`
still omits an immediate `Nothing`), ordinary arguments, the unit/empty-tuple
type, and the capture of bindings (question Q11 of
`docs/plans/2026-10-20-bare-tuple-record-any.md`).

- **CE-218.1** A target that lifts the refusal must represent `Nothing`
  separately from `Missing`/`Undefined`/numeric absence, preserve it across
  inputs, intermediate values and results, and implement checks and fallbacks
  that leave it untouched. Cover interpreter/compiled parity and side-effect
  counts. Coordinate with the raw view representation and serialization of the
  plan above. This is a compiler capability, not a change to the omission
  policy. An unseeded `Reduce` over an empty list is `Nothing` in the
  interpreter and `NaN` when compiled (`Reduce([], Multiply)`), the stand-in for
  `Nothing`.
- **CE-218.2** Tuple-call lowering can leave an unannotated pass-through result
  typed `any` even when the argument is a numeric tuple, so the tuple
  constructor refuses compilation. Annotating the parameter with its numeric
  tuple type restores compilation. A better proof here does not need a change to
  the slot policy, and must not treat omission as missing data.

### CE-233. Integer and string operators that the JavaScript target does not lower (Epsil corpus)

**Status:** ready; capability. Approved 2026-11-01. **Witness:** corpus; Epsil
corpus report counts declines from missing integer and string lowerings
(`IntegerDigits` 7, ..); a corpus decline. State is proposed.

In the Epsil corpus report (`npm run epsil:corpus-report`, run of 2026-10-06),
46 of the 59 compile declines come from a missing lowering. Operators the corpus
uses that the JavaScript target does not lower, by number of programs blocked:
`IntegerDigits` 7, `StringSplit` 3, `Set` 3, `Simplify` 3, `Divisors` 2,
`UnicodeScalars` 2, `NumberFrom` 2, `N` 2, `DigitSum` 2, and one each of
`Iterate`, `IntegerString`, `Permutations`, `LinearSolve`, `FactorInteger`,
`PolynomialQuotient`, `Factor`, `Solve`. The symbolic ones are expected; the
integer and string ones are candidates for a lowering.

The other declines are typing refusals: `At` on a value not provably an indexed
collection, 4; `String`/`Characters` on a value not provably text, 5; a `Loop`
or `Sum` bound that is not a finite number, 4; multi-index `At`, 2; a `Find`
over an infinite range; a `Sort` of characters; a mixed-string ordering; a
`Filter` over a value that may be text.

### CE-568. CSE: share a pure call across the statements of a `Block`

**Status:** ready; performance. Approved 2026-11-01. **Witness:** corpus;
Proposed performance idea names Tycho `hyvhlz4chj` but no measured cost.

Each statement value of a `Block` is its own CSE region, so a pure call repeated
in two statements is computed once per statement. Tycho `hyvhlz4chj`: the body
of `f_Bm` (a Desmos `with` lowered to a `Block` of two statements) calls
`p_rand(n + s_eed, n, n)` in both. Sharing across statements needs the temporary
to be bound before the first statement and to stay valid across any assignment
the statements make to a symbol the call reads.

### CE-1806. Compiled JavaScript still builds the array of some `Map` and `Filter` views

**Status:** ready; performance, M. Approved 2026-11-25.
**Witness:** plausible; `first(map(x => x * 2, 1..30))`, and `First(Map(x ↦ hostSq(x t), [1, 2, 3]))` with a host function `hostSq`.

The passes `forward` and `filters` of `compilation/ir/passes.ts` read a `Map`
or a `Filter` with a pure callback where it is, with no array
(`docs/COMPILATION-MODEL.md`, "Where a view is a list"). These views keep the
array:

- **CE-1806.5** A read of one position of a `Map` of integers or booleans
  (`first(map(x => x * 2, 1..30))`): the IR has no value of those lanes for an
  index out of range.
- **CE-1806.6** A read of one position of a `Map` whose callback has an effect:
  `First(Map(x ↦ hostSq(x t), [1, 2, 3]))` calls `hostSq` three times, and the
  interpreter once (a known limitation). A pass cannot remove an effectful
  instruction (the effect-trace check of `runPasses`), so this is a change of
  the lowering of `First` and `At` of a `Map`, with the seeded-draw warning
  and the order of host calls to settle.

### CE-264. Clause sets that dispatch on `infinity`, `nan` or `non_finite_number` do not compile

**Status:** waits for user (design); capability. **Witness:** crafted;
`g(1/w - 1/w)` with an `infinity` clause; the set declines today.

Compiled float arithmetic does not keep a pole. The interpreter's `~oo - ~oo` is
`~oo`; compiled, it is `Infinity - Infinity`, which is `NaN`. So a guard on a
produced value asks a different question than the interpreter. Example: with
`g(a: infinity) = 1; g(x: number) = 0`, compiled `g(1 / w - 1 / w)` at `w = 0`
answers 0 where the interpreter answers 1. The compiler therefore declines the
whole clause set for those tiers and for the non-finite VALUE types, and the set
runs interpreted.

A change to the guard does not fix this (measured 2026-08-30). Compilation needs
either a float encoding in which a pole stays a pole through arithmetic, or a
compiler that never folds a pole into a plain JavaScript number.

### CE-269. A DAG-shared symbol value above the fold-size guard does not compile

**Status:** ready; capability, low priority. Approved 2026-11-01. **Witness:**
corpus; Tycho census: four terrain triangle rows of `art/nxlddeh5zv` decline at
the fold-size guard; a corpus decline.

On the `javascript` and `interval-js` targets, a symbol's compound pure value is
emitted once as a preamble local. The inline target (GLSL) still folds a value
into the emission at each reference, so `MAX_FOLD_EXPANDED_NODES = 20 000` (fail
closed by decision 2026-08-23) refuses a pathological DAG-shared tower there.
The `fallback: true` route falls back to interpreted evaluation (pinned in
`compile-fold-size-guard.test.ts`).

- **CE-269.1** Inline targets: add the same preamble binding, or a
  runtime-binding channel (a `_SYS` engine-value lookup) so a compiled member
  does not fall back. Tycho's ledger prefers the runtime-binding channel. Tycho
  states no urgency: it now binds document functions as by-reference lambdas,
  and the item-225 witness (`art/nxlddeh5zv`) no longer runs out of memory, but
  its interpreted member sweep still takes more than 300 s on the fallback.
- **CE-269.2** Sharing INSIDE one symbol's value, on every target. The preamble
  binding is per SYMBOL. Tycho publishes the height map of that document with
  the helper bodies substituted (measured 2026-09-16 on Tycho `03ebe4fc8`): the
  value of `h_eightMap` is one expression of 236,663 distinct nodes, in which
  the dozen reads of each level share the argument of the level below; as text
  it is 25 billion nodes, and `b_ase` holds no value. On the JavaScript target
  the four terrain triangle rows decline at the guard (census 2026-09-16).
  Evaluating the closed value first does not help: at size 64 the literal is
  8,192 points, above the guard alone. Fix: a runtime-binding channel for a
  symbol value, or a binding per node for each sub-expression with several
  parents.

### CE-270. Compile declines in the code-generation census of CE 0.171.0

**Status:** ready; capability. Plan:
docs/plans/2026-09-15-interval-js-collection-lowerings-handoff.md (§9). Approved
2026-11-01. **Witness:** corpus; Census of 0.171.0 on the Tycho corpus lists
declines per target (270.1 to 270.4); corpus declines.

Declines (distinct records) per target on the all-states Tycho corpus, CE
0.171.0, measured 2026-10-27 (757 documents, 17,782 records): javascript 35 in
28 documents, glsl 68 in 36, interval-js 89 in 39. At CE 0.128.13 (2026-09-16,
734 documents) they were 112 in 38, 148 in 55 and 188 in 66. Run:
`npx tsx scripts/audit-ce-codegen.mts --all` in Tycho. Open candidates:

- **CE-270.1** JavaScript scalar arithmetic over a list-valued operand: 5 rows
  in 3 documents (was 33), all a point list plus a scalar or a list index
  (`0.7C[C_i] + A`, `Q(T) + \frac{1}{3}[\operatorname{PointList}(0,0), D]`)
  (CE-268).
- **CE-270.2** GLSL `At` over a collection with no static length: 12 rows in 7
  documents (was 32).
- **CE-270.3** GLSL `Integrate`: 1 row (was 15).
- **CE-270.4** interval-js rows over a collection: 14 rows in 5 documents (a
  condition that may be a list, a seeded `RandomChoice` list, a `Which` over a
  collection condition, an absent position) (CE-240).

Other classes in that run: GLSL recursive user functions (9 rows), GLSL constant
collections over 256 elements (7), interval-js ordering over a complex operand
(20), interval-js operators with no lowering (27 rows: `Mandelbrot`, `Julia`,
`GeometricVector`, `D`, `Range` in a comprehension source, `Real`), and the rows
of CE-564. `D`, `PointList` and the complex rows on the interval target are
design limits, not candidates.

### CE-272. Element-wise `Which` over fixed-size collections declines on `glsl` and `interval-js`

**Status:** ready; capability. Tycho item 206. **Witness:** corpus; 272.2: Tycho
`5qn5kcrszu`, 6 javascript records decline (Tycho item 206); 272.1 (no witness)
and 272.3 (zero demand) are drop.

The evaluator broadcasts `Which` element-wise over collection-valued operands,
and the `javascript` target lowers the same shape. The `glsl` and `interval-js`
targets fail closed: the interval target holds one interval per quantity (no
collection values, by design), and the GPU element-wise selection lowers only
static `vec2`–`vec4` shapes.

- **CE-272.1** A selection with no default clause and a point arm is not
  covered: a position that no clause selects is `NaN` element-wise but `Missing`
  for a scalar selection.
- **CE-272.2** A `Which` in statement form inside a lambda that the pass does
  not enter (`5qn5kcrszu`, 6 `javascript` records).
- **CE-272.3** Tycho's Voronoi second-minimum idiom
  (`Min(Which(d == m, 10^9, True, d))`, with `d` a broadcast expression over a
  20-point `PointList` literal): its condition is built from a list of POINTS
  (`|P − (x, y)|`), and the width walk reads lists of scalars only. The
  `javascript` target compiles this shape and gives the correct second minimum,
  so the urgency is low. Tycho measured zero demand on 0.116.1 after a fix on
  its side.

The general design is target-independent: a static broadcast unroll before
target lowering. When every collection leaf in the `Which` clauses is statically
enumerable (materialized `List`/`PointList`/`Range` literals) with one common
length N, project the broadcast expression per element and rewrite to N scalar
selections. The projection must fail closed when a collection subterm is not
statically enumerable, when lengths disagree, or when an index-sensitive
operator (`Sort`, `Unique`, …) sits between the leaf and the selection.

Caution: on `glsl`, `Power`/`Square` of a vec operand with a scalar exponent
fails closed on its own (`_gpu_powi` is scalar-only, and the `pow` builtin
requires matching genTypes). Unrolling to SCALAR selections avoids it; a design
that lifts the vec-width cap meets it.

### CE-280. Compile-target coverage: heads and shapes that decline on GLSL

**Status:** ready; capability. Ledger: do one sub-item per session. Approved
2026-11-01. Revised 2026-11-08 for the GLSL fragment
(`docs/plans/2026-11-08-glsl-fragment-spec.md`): the WGSL target is dropped, and
CE-280.1 (`Integrate` on glsl) and CE-280.5 (dictionary and string-key forms of
`At`) are removed, since the fragment puts quadrature, dictionaries and strings
outside the target by contract. The sub-items that remain are inside the
fragment. **Witness:** corpus; the `At` and `PointList` sub-items drop (no
witness; 280.9 allowed).

A decline on a shader target demotes the row from GPU to CPU. Counts are from
the same Tycho corpus as the JavaScript coverage ledger.

Width ceiling, accepted by CE and the consumer: an expression-level shader value
is a vec2 to vec4, so rows of arbitrary width (a 10-curve family, a 900-element
board) have no `vecN` to live in. The consumer handles that with instanced
draws. If profiles ever justify one shader body for such rows, the ask is
array-uniform loop codegen, and it needs witnesses first.

- `At` on GPU: the scalar-index and literal-gather tiers over statically-sized
  numeric bases are done. The design and the D4 disposition table are in
  `docs/COMPILATION-MODEL.md`; do not derive the table again. Do not retire the
  26-state count until the consumer measures again. Remaining, on demand:
  - **CE-280.2** Static-count dynamic gather (near-zero cost: the same helpers
    in a constructor; a witness count was requested from the consumer).
  - **CE-280.3** Gather with K > 4 (width ceiling).
  - **CE-280.4** Gather with K 0 or 1 (the pinned 1-element-list contract has no
    shader shape).
  - Not work: runtime-valued boolean masks (the result length is not static, so
    there is no shader value shape) and bases or index lists of unknown length.
- `PointList`/`PointZ`: rules in `docs/COLLECTIONS-MODEL.md`. GPU construction
  stays fail-closed by decision (no runtime-length GPU expression values).
  Remaining, all on demand:
  - **CE-280.7** Components that are not `isListType` (tuple, set, a union with
    a collection) still decline on JavaScript. The lowering is narrower than the
    typing on purpose: such a slot has no per-point representation.
  - **CE-280.8** `hasPointElementType` (`collections.ts` ~684) accepts only
    `{kind:'tuple'}` nodes, not the bare `'tuple'` string (same family as the
    tuple component of `PointList`, refused since 2026-10-18).
  - **CE-280.9** Projecting an EMPTY point list diverges: compiled `[]`,
    interpreter absence. The evaluated empty transpose types `list<never>`, so
    the point-ness cannot be recovered.
  - The consumer must count again how much of the 11 states / 36 members + 2
    states closed. Do not mark this bucket resolved on CE numbers.
- **CE-280.10** Complex-element collections in the generic shape check.
  `gpuOperandShape` reads a list of complex elements as `scalar` (through the
  operand fallback of `isComplexValued`), so the generic check
  (`gpuIsComponentwise` / `gpuOperandShape` / `gpuCheckOperandShapes`) has no
  effect for them. The unary fan-out declines them explicitly; the generic
  codegen needs its own complex-element rule.
- Not a gap: a loop-form `Sum`/`Product` inside a conditionally evaluated arm
  stays fail-closed (7 members / 1 state). GLSL's `?:` short-circuits, so
  hoisting a loop out of an arm that it never feeds would shift every later
  `Random()` draw in the shader. The other option (an `if`/`else` lowering with
  a temporary) needs a second witness; the count is one.

### CE-1110. GPU targets: read a parameter declared `real` as an argument that is not NaN, for `Max` and `Min`

**Status:** waits for user (approval); performance, S. Recorded by the user
2026-11-07. Issue `CE-1105` (closed, not a defect) holds the observation.
**Witness:** plausible; the prelude function `tone` of the Tycho showcase entry
`buddhabrot`.

The GLSL and WGSL targets emit the NaN-safe helper `_gpu_max` (or `_gpu_min`) in
place of the built-in `max` when they cannot prove that each operand is finite
(`compileGPUElementExtremum` in
`src/compute-engine/compilation/gpu-extrema.ts`). For `max(0, v)` in the body of
a user function `t`, called as `t(z)` with `z` undeclared, the current source
gives:

| How `t` is written                               | Body emitted       |
| ------------------------------------------------ | ------------------ |
| Function literal with `["Typed", "v", "'real'"]` | `max(0.0, v)`      |
| `t` declared `(real) -> real`                    | `_gpu_max(0.0, v)` |
| `t` declared `(real<-1..1>) -> real`             | `max(0.0, v)`      |

A declared signature gives a parameter a finite fact only when its type has two
finite bounds (`gpuDeclaredParameterRanges` in
`src/compute-engine/compilation/gpu-finite-proof.ts`). A bare `real` is not
enough for the general finite proof, because the argument is computed in f32:
`exp(x)` is a `real` that is `+∞` in f32 for `x > 88.7`, and a sum, product or
quotient of it can then be NaN.

`Max` and `Min` need less than a finite operand: the helper exists only for a
NaN operand, and `max(0.0, +∞)` is defined. A NaN argument is outside the type
`real`, so its compiled value is unspecified. The change: for the extremum
helpers only, accept a parameter that the host declared `real` (or any subtype
of `real`) in the signature, and keep the bounded-range rule for every other use
of the finite proof. Make the Function-literal form follow the same rule, so
that the two ways of writing `t` give the same code. Measure: the number of
`_gpu_max` and `_gpu_min` helpers in the Tycho corpus before and after, and 0
changed values.

### CE-1149. The compiler selects the lowering of a call from the definition of the call, not from its name

**Status:** waits for user (approval); capability, M. Recorded by the user
2026-11-08. Follows CE-1109
(`docs/plans/2026-11-07-ce1109-definition-identity.md`). **Witness:** plausible;
the Epsil program `function Floor(x) { std::floor(x) + 1 }`, the use of `std::`
that `src/epsil/docs/naming.md` describes.

Since CE-1109, a canonical call is bound to its definition: `std::floor(y)` is a
`Floor` call bound to the library operator, also inside a user function named
`Floor`. The interpreter reads that definition. The compiler does not: it
selects the lowering of a call by the name of its head in the scope where the
compilation runs (`lookupApplicable()` and `shadowsLibraryName()`). When that
name reads another definition than the one of the node, the compilation declines
and the result falls back to the interpreter (`compileReadsOtherDefinition()`
and `shadowedLibraryLoweringError()` in
`src/compute-engine/compilation/compile-definitions.ts`). The values are
correct; the declines are the cost. With the current source:

| Program                                                                                                   | Compiles | Value at `y = 2.5`           |
| --------------------------------------------------------------------------------------------------------- | -------- | ---------------------------- |
| A user `Floor` is `x ↦ std::floor(x) + 1`; compile `Floor(y)` in its scope                                | no       | 3 (interpreter)              |
| The same scope; compile `std::floor(y)`                                                                   | no       | 2 (interpreter)              |
| A library `Sqrt(y)` boxed first, compiled in a scope that declares a user `Sqrt` with a `compile` handler | no       | 2 at `y = 4` (interpreter)   |
| A call of that user `Sqrt`, compiled after its scope is popped                                            | no       | 104 at `y = 4` (interpreter) |

The change: the compiler reads `node.operatorDefinition` (or the value
definition of a user function) to select the lowering. A call bound to the
library operator gets the library lowering of the target (`target.functions`,
`target.operators`, the named lowerings such as `If` and `Sum`). A call bound to
a user operator definition gets its `compile` handler, or declines when it has
none. A call bound to a user function compiles that function. Then
`compileReadsOtherDefinition()` and the by-name branches of
`shadowedLibraryLoweringError()` are removed.

The current source has 16 calls of `lookupApplicable()` and
`shadowsLibraryName()` in 10 files of `src/compute-engine/compilation/`
(`compile-expr-handlers.ts`, `compiler-core.ts`, `compile-operators.ts`,
`compile-user-functions.ts`, `compile-protocol-dispatch.ts`,
`builtin-callback.ts`, `compile-complexness.ts`, `compile-real-analysis.ts`,
`compile-definitions.ts`, `javascript-target.ts`). Not each one selects a
lowering: some read a free variable or a parameter. The first step is a census
of these calls that sorts them into the two groups.

Measure: the four programs of the table compile on the JavaScript target with
the interpreter's values; the number of lines removed from the compilation
directory; the corpus declines before and after (not measured when this entry
was written), and 0 changed values.

## LaTeX parsing and serialization

### CE-297. The lenient grammar makes reading choices that a host cannot detect

**Status:** ready; capability. User decision 2026-10-01: a parenthesized name is
never a function head, and lenient `+-` is `±`. Plan:
`docs/plans/2026-10-01-lenient-ambiguity-codes.md`. Approved 2026-11-01.
**Witness:** corpus; Tycho request (repro file, Tycho reply) that "CE accepted";
the header makes a Tycho request `ready`, the label says `proposed`.

Goal: a host that converts pasted plain text, such as Tycho's
`plainTextToLatex`, should not need its own parser; the lenient grammar
(`ce.parse(text, { strict: false })`) should give it what it needs. Tycho's
converter keeps a first stage (a closed list of tokens and an adjacency table)
because the lenient grammar reads almost any text and gives no signal when it
picks one of two common readings. Tycho will remove that stage if CE publishes
the list of reading choices the lenient grammar makes, with a diagnostic code
(one `ambiguous-*` group) for each choice that has another common reading. Tycho
counts a choice with no code as a CE defect, and CE accepted this commitment.

Of 300 inputs that the converter refuses
(`tycho/scripts/repros/2026-10-01-paste-refused-inputs.json`), the lenient
grammar on CE main reads about 210 with no signal. The full reply is in Tycho's
`docs/COMPUTE_ENGINE.md`, "CE reply 2026-10-01 to answer 4".

- **CE-297.1** Publish the list of reading choices, and give a diagnostic code
  to each choice with another common reading. The classes, with examples: the
  end of an unbraced exponent (`e^2pi`, `x^2y`); an implicit subscript (`x2`); a
  comma outside brackets (`1,5`); `5!=120`; a name, a space and a number
  (`x 2`); a function name with no parentheses before several factors
  (`sin x y`, `log 2 x` = `log_2 x`); a document function with no parentheses
  (`f x`); list labels (`1. y = x`); equation numbers (`y = x^2 (2)`);
  juxtaposed groups (`(a)(b)`); the extent of a radical (`3√8`, `√2π`); `+-` and
  `±`; `<-`; `a..b..c`; `in` after an equation; `Δx`; chains of `=`; bars that
  pair two ways; dates and phone numbers; `atan3(y)`; Greek capitals that look
  like Latin letters.
- **CE-297.2** `(a)(b)` is the call `a(b)` in the canonical form (strict too).
  This may be a defect rather than an ambiguity (see the decision above).
- **CE-297.3** `±1` is `Measurement(0, 1)`. This may be a defect.
- **CE-297.4** `+-` is two signs (see the decision above).
- **CE-297.5** `mod`, `pow`, `trunc`, `Re` and `Im` are not lenient function
  names. This may be a defect.

## Epsil

### CE-2634. A type test narrows a local that is never assigned again

**Status:** waits for user (approval); capability, M. Extends CE-2604
(`0b09a991ca9bf61ec7dcdf8c9d843ed1fcc92491`); CE-2632 extends the same narrowing
to `&&`, `||` and `match`. **Witness:** plausible;
`function f(w: real, x: real | dictionary) -> real { let r = x; if r is dictionary { shape(w, r) } else { w } }`
with `function shape(a: real, opts: dictionary) -> real { a }` is a static error
(``expected `dictionary`, got `dictionary | number` at `r` ``), and so is
`const g: real | dictionary = {->}; if g is dictionary { shape(1, g) } else { 0 }`
at the top level of a program, where the same test of a parameter narrows it.

The narrowing of CE-2604 (`boxed-expression/type-test-narrowing.ts`) applies
only to a parameter of a function literal that the body never assigns or
declares again (`ce._narrowableParameterType()`, `ce._shadowedParameterDef()`,
`assignedNamesOf()`). The same proof holds for two more kinds of name:

- a `const`, in a block or at the top level of a program: its value cannot
  change between the test and the read;
- a `let` in a block or a function body that no statement of its scope assigns
  after its declaration, at any depth, a function literal included (the scan of
  `assignedNamesOf()` over the scope instead of the body).

A top-level `let` is left out: a function of the program, a later statement or
the host can write it between the test and the read. Steps: look up the binding
of a block local as `_shadowedParameterDef()` does for a parameter; widen the
test of `typeTestNarrowings()` to these bindings; tests for each kind, for a
`let` assigned after the test (no narrowing), and for a local read in a function
literal that the arm makes.

### CE-2188. Types and protocols owned by a program and declared once per scope

**Status:** ready (approved 2026-11-30); capability, L. Spec:
`docs/plans/2026-11-30-scoped-types-and-protocols.md`. Replaces CE-311. Lands
in a CE release that Tycho adopts only after CE-2178.2 and Tycho's adoption of
export in code cells (spec, section 5). The index `member -> protocol records`
(spec, section 4.2) is on main (`9e642a0f373c609f69b4d2f3368a5b4dbfc4dcd0`). **Witness:** corpus; Tycho's notebook
declares a type again at each Run of a cell, and the in-place update of a
declared type costs about 1,000 source lines and 1,894 test lines of repair
code.

Only a `Program` declares a type, protocol or conformance; a name is declared
once per scope, and a program in an inner scope shadows it; the host
declaration calls run a one-statement program. A record is never updated in
place, a conformance lives on the record of its owner, and the repair code
goes. Steps: spec, section 9. A prototype of an earlier form measured the test
changes and the cost (spec, section 8).

### CE-1664. Epsil editor completion: fewer names where few fit, better matching, richer insertion

**Status:** ready (approved 2026-11-21); capability, L. Sub-items in priority
order; CE-1664.11 last. Builds on CE-1661 (the `fit` field, the types of
unannotated names, functions judged by signature) and CE-1663 (members after
`.`). File: `src/epsil/completion.ts`; tests in
`test/epsil/editor/completion.test.ts`. **Witness:** plausible;
`epsilCompletions` lists all of about 600 names at each position below, where
the context allows a few.

`epsilCompletions` knows an expected type at a call argument and at a declared
value; at the positions below it has none, and the menu lists every name of the
program and the library.

- **CE-1664.8** A function found by what it does: match the library description
  and keywords (`adjoint`, `rref`, `norm`), ranked below the name matches.
- **CE-1664.9** Order among the names that fit: common functions first (`sqrt`,
  `sin`, `plot`, `map`), from counts of the names in Tycho's documents;
  alphabetical today.
- **CE-1664.10** Inferred types shown inline (`const another = 5  : integer`), a
  new query for the host, from the same inference as CE-1661.
- **CE-1664.11** LaTeX commands inside a `$…$` island (`$\fr` gives `\frac`),
  from MathLive's command list. Lowest priority: the interactive math editor
  covers LaTeX input.

### CE-2178. Epsil imports from a file, and the export of types

**Status:** waits for user (design); capability, L. The feature and its stages
were approved 2026-11-30. Spec:
`docs/plans/2026-11-30-epsil-import-export.md` (stage 1, names supplied by the
host, is on main). **Witness:** plausible; a program split over several
`.epsil` files, and a library of functions that several programs share.

`import` and `export` exist for names that a host supplies. Two stages
remain, each with a design document first.

- **CE-2178.1** File modules: `from "./geometry.epsil" import area`. The
  accepted decisions are in `docs/plans/2026-09-05-epsil-import-system.md`
  (explicit exports, immutable exports, one instance of a module per session,
  restricted initialization, cycles refused, explicit `.epsil` paths), with the
  three changes of section 7 of the spec. The loader resolves a path to a
  scope and binds each import with `ce.bindImport()`, as a host does. That
  draft lists what is still open: how a free symbol of a module keeps its
  identity when it is printed and serialized, the checks of initialization
  (no external effect, no persistent mutable state), an asynchronous
  preparation step for a host that fetches sources, and `import all`
  (`unsupported-import-all` today). The CLI and the VS Code extension supply
  the resolver; today a specifier with no host is `unsupported-specifier`.
- **CE-2178.2** Types and protocols (`export type` is `unsupported-export`
  today), namespace imports (`geometry::area`) and dynamic import. Types and
  protocols are engine-wide today; their export needs the identity owned by a
  program of CE-2188, which ships with it.

## Performance

### CE-2612. Boxing and repeated evaluation of small Programs as fast as 0.186.0

**Status:** waits for user (approval); performance, M. Recorded by the user
2026-12-08. CE-1210 (closed, "gap accepted") decided that the gap is not a
defect; this entry is the work to close it anyway. **Witness:** corpus;
`docs/scratch/2026-11-20-binding-performance-review.md`, measured at 0.196 on
Node 26.13.0, six paired runs against 0.186.0 (the source comparator is
`c4856e003557e367d4a2272d37d1567e9dd7a9b3`, `benchmarks/README.md`).

Measured on 2026-11-20 (positive is slower than 0.186.0): boxing the
polynomial `x² + 1` +22%, boxing the function `x ↦ x² + 1` +32%, `N()` of a
Program with a 100-iteration accumulator +12% (+15% after the fix of
`672b22cfa`, which gives each loop iteration its own activation again). Saved
`Apply` is 67 to 72% faster and must stay so. The note's profiles point at
unit-dependent type reads and the copies made when a function is boxed, and at
activation creation and scope-chain work per iteration (1,608 `Map`
constructions per 100 iterations against 1,311 on 0.186.0). The trials it
lists (no copy of empty parameter requirement maps; one compact value record
for a single index) each gained less than the variation between controls.

- **CE-2612.1** Measure again at the current head with the stable-batch
  harness (`benchmarks/stable-batch.mjs`), with 0.186.0 and the current head
  as arms, and the three cases above plus saved `Apply`. The numbers of
  2026-11-20 predate the Document API and every release since 0.196.
- **CE-2612.2** For the cases still slower, profile and remove the work
  that the prepared route no longer needs: prepared expressions read the
  finalized binding contracts directly, and an iteration whose scope cannot
  escape reuses its record while a closure that captures the index keeps its
  own.

### CE-2042. Organize the tests by topic, and test the numeric kernels apart from the engine

**Status:** ready; task, L. approved 2026-11-29. Rule for new tests:
`CODING-STYLEGUIDE.md`, "Behavior and tests". **Witness:** a release on
2026-11-29: the full suite of the publish check took 646 s, set by one test file.

The suite has 2,254 test files. 387 are named after an issue (`ce-1600-…`), and
many others after a symptom, so the tests of one topic are spread over many
files: eight files test the Zeta family. Nobody can tell which tests repeat
each other or test nothing a user would notice. 1,876 files import the whole
engine, so a change anywhere in `src/` reruns them all, although the numeric
kernels (`src/compute-engine/numerics/`, 51,000 lines) change about 3.6 times
less per line than the rest of `src/` (2026-10-29 to 11-29).

- **CE-2042.1** A kernel test module: tests that call the kernels of
  `numerics/` and the GLSL and WGSL helpers directly, with no
  `ComputeEngine`, against stored reference values (from mpmath, or the
  interpreter once). A separate Jest project, run when a file it imports
  changed and in the nightly tier. Start with the Zeta family:
  `test/compute-engine/compilation/numerics/complex-special-functions.test.ts`
  shares a shader for both components. A 2026-12-03 profile of its two
  complex-order `PolyLog` cases measured 40 ms for live references and 35 s for
  WebGL.
- **CE-2042.2** An inventory of the test files: for each, its topic, the
  operators and kernels it reaches, its time in the last full run, and the
  assertions it shares with other files. It lists the candidate merges and
  the tests that repeat others.
- **CE-2042.3** Merge the files of each topic into one, keep one test per
  case, and keep one or two values per function in the engine tests (the
  wiring). Slowest topics first.

### CE-314. Worker threads for parallel numeric kernels: the Epsil route and the API name

**Status:** ready; capability. User decision 2026-10-20: the Epsil asynchronous
route waits for Tycho's integration feedback. Tycho's feedback is written
(2026-10-24, Tycho commit `74eea7228`; moved 2026-10-26 to
`~/dev/tycho/docs/COMPUTE_ENGINE_LOG.md`, section "Two standing Tycho-side
follow-ups closed on 2026-10-24 and 2026-10-25": `FindFit.evaluateAsync()` on CE
0.164.0 and `broadcastAsync()` on CE 0.165.0). Tycho has nothing pending on this
entry. Its asks (a time limit and event-loop turns on the asynchronous routes,
`inline: false`, `willUsePool()`, `shippable`, and the `route` of a batch or a
fit) are done; CE-430 is what remains of them. Plan:
`docs/plans/2026-10-20-worker-kernel-pool.md`,
`docs/plans/2026-10-20-findfit-global-grid.md`. **Witness:** corpus; Ready with
user decision 2026-10-20 in status; Tycho row 441; only CE-314.1 (c) remains
open.

A compiled function evaluated over an array of inputs, and the starts of a
`FindFit` global search, are pure-number work that worker threads run in
parallel. Steps 1 to 5 of the design are done: `broadcast`/`broadcastAsync` on
compiled results, `INTERVAL_KIND`, `createIntervalRuntime`, `createKernelPool`,
`ce.workers`, the `kernel-worker` entry, and `FindFit.evaluateAsync()`, which
scans on `ce.workers` (1,000 rows over `[0.3, 628]` in 65 ms on 8 workers, 233
ms inline). The default pool size is `hardwareConcurrency - 1`, capped at 8.
There is no whole-engine worker protocol for now.

Sizes measured 2026-10-20 (`benchmarks/workers/*.mts`): an implicit plot of
512×512 interval cells takes 152 ms serially and 27 ms on 8 workers; a 5-point
fit or a 2000-column plot takes under 10 ms and cannot gain. Tycho caps fits at
10 000 rows and samples 500 for the global search.

- **CE-314.1** The Epsil asynchronous route. Epsil has no keyword for parallel
  execution: the engine decides from purity, compilability and size, as it does
  for compilation (design section 5.7). Tycho row 441 (filed 2026-10-24, Tycho
  commit `aa31fffac`) asks for it: a notebook Epsil cell runs through
  `executeEpsil` on the main thread under a 2 s limit, so one large batch of
  independent values (a map over 100 000 elements, a large sum, a grid of
  samples) cannot finish. Ask: run such a batch on `ce.workers` with the same
  result as on the calling thread, and an asynchronous run of the program with
  an abort signal. READY when an Epsil cell that maps a costly function over 100
  000 elements runs on the pool from an engine inside a worker, with the same
  values and faster than on one thread. Measured 2026-10-24:
  `sum(map(x => N(sin(x) + x^2), 1..100000))` takes 4.3 s on one thread with the
  default precision, because the marked tier of the `Map` auto-compilation
  (`map-auto-compile.ts`) declines when the engine prefers bignums; with
  `ce.precision = 'machine'` every element runs compiled and the program takes
  0.2 s. The pool route must answer which precision it runs at. Done 2026-10-24
  (first step): `executeEpsilAsync(ce, source, { signal })`
  (`src/epsil/execute-epsil.ts`), and `evaluateAsync` handlers for `Assign` and
  `Declare`, so that `let fit = findFit(…)` takes the asynchronous route of its
  value. Left: (a) the pool route of a large `Map`/`Sum` drain. User decision
  2026-10-24: machine precision only (the rule of the marked tier). A prototype
  was written and measured on 2026-10-24 (not landed; worktree
  `/tmp/wt-ce3141`): before the drain of `Sum(Map(f, xs))` on the asynchronous
  route, the pool computes the compiled `f` over the source (`Apply(literal, x)`
  compiled to a `broadcast` result), and the runner of `map-auto-compile.ts`
  reads the values by position. Values identical to one thread, but no useful
  gain: for 100,000 elements at machine precision, `N(sin(x) + x^2)` took
  209–235 ms on one thread and 241–259 ms with a pool of 4; bodies of special
  functions 257 → 241 ms and 364 → 290 ms. A compiled element costs under 1 µs;
  the drain itself (the runner's checks, boxing the value, adding the term)
  costs 2 to 3 µs per element on the calling thread. The drain cost is now gone
  for `Sum` (2026-10-24: the sum of a compiled `Map` is computed on doubles,
  about 45 ms for 100,000 elements), so the pool route could pay only for a
  costly compiled body. User decision 2026-10-24: a body with a loop or an inner
  collection stays interpreted, because its compiled values can differ from the
  interpreter's `N` in the last digits (measurements: an exact loop sum
  `1.066407470350872` against the compiled `1.0664074703508735`, an exact
  product `231` against `230.99999999999994`). So the pool route of (a) is NOT
  DONE, by decision, and its prototype is not kept. (c) While
  `executeEpsilAsync` waits on a statement, the engine keeps the fields of the
  run (`_epsilBatchId`, `_epsilStatementResultHook`, `_epsilDeclarationRoute`),
  because the asynchronous parts of the statement read them after their own
  waits; other work on the engine during the wait would see them, so the
  documentation forbids it. Lifting the limit means carrying the three fields
  with the asynchronous evaluation, as its context stack carries the deadline
  frame (`deadlineFrameOf()`, `evaluation-epoch.ts`). Part 2 of row 441 (a pool
  for an engine inside a dedicated worker) needed no change: tested in Node and
  in three browsers on 2026-10-24
  (`test/compute-engine/concurrency/ce-314-3-nested-pool.test.ts`,
  `benchmarks/workers/nested-pool-browser-probe.mjs`) and documented in
  `cortexjs.io/docs/compute-engine/13-guide-compile.md`.
- The name stays `broadcast`/`broadcastAsync` (Tycho's feedback 2026-10-24: "one
  formula, many points"; `runMany` says less).

### CE-350. Bignum kernels: remaining speed-ups against mpmath

**Status:** ready; performance, low priority. Approved 2026-11-01. **Witness:**
corpus; mpmath benchmark.

At 1000 digits, `ln`, `exp`, `kˣ`, `sqrt` and `Γ` are as fast as mpmath or
within a factor of 2. The general branch of `gammalnCore` (and so `Γ`, `ln Γ`
and `β`) runs on the base-2 grid: about 1.5 times mpmath at 1000 digits, 3 times
at 200 and 5 times at 50, where the engine's own cost of a call dominates.

- **CE-350.1** r-step / rectangular splitting in `fpexp`. The kernel gets about
  3× faster, but it is less than 10 % of `exp(.N())` time, so users see little
  change. Lowest priority.
- **CE-350.2** Base-2 kernels for the other special functions. Real log-gamma,
  digamma, trigamma and higher-order polygamma now share a binary Stirling
  series. Zeta at small positive odd
  integers sums integer weights. Real noninteger zeta uses the Hurwitz
  Euler–Maclaurin kernel within its precision limit. In the original
  comparison, zeta took 6 times as long as mpmath at 50 digits and 1.4 times
  as long at 1,000 digits.

### CE-1916. Lower the cost of the soundness layers of the interval runtime

**Status:** waits for user (approval); performance, M. **Witness:** corpus;
Tycho's codegen audit of CE 0.204.1
(`~/dev/tycho/_TASK/desmos/desmos-corpus/codegen-audit/2026-11-27-ce-0.204.1-report.md`)
names the per-operation cost of compiled interval code.
Tycho's audit of CE 0.204.3 (tycho-f7, 2026-11-28, load 3.9 to 3.3 on 18 cores,
`~/dev/tycho/scripts/repros/2026-11-28-ce1942-compiled-row-cost.mts`) measures
the Fourier sums of neyret/0jqrzf0b8u per call, interval-js against
javascript: the loop form `\sum_{i=0}^{100}\frac{1}{2i+1}\sin((2i+1)x)` 33.6
against 0.72 µs (46 times), the unrolled form `\sum_{i=1}^{100}\frac1i\cos(ix)`
26.6 against 0.69 µs (39 times); one frame makes 5,624 interval calls (213 ms).
Its profile: `nextUp` 11 to 12%, `widenResult` 6 to 7%, `productExactness` 5 to
7%, `isJump`, `unwrapOrPropagate`, `rounded2`, `widenEndpoint` and `lifted2`
about 4% each, `sin`/`cosRaw` 5 to 6%, emitted code 4 to 6%, GC 6 to 7%. The
loop form computes `_IA.div(1, {lo: 2i+1, hi: 2i+1})` 101 times per call,
independently of `x`.

A compiled interval operation costs several times its arithmetic. Measured on
two plain intervals: `_IA.mul` about 54 to 60 ns, of which the four endpoint
products are about 9 ns, the exactness prover (`exactMul`, Dekker's split per
candidate pair) about 18 ns, the two ulp steps (`nextUp`, `nextDown`) about 10
ns, and the unwrap of the operands (`unwrapOrPropagate`) about 9 ns; `_IA.add`
about 34 to 38 ns. A whole program (`1000x + \sin(x)^5 - 7 - y + 3\cos(u)`)
takes about 0.65 µs per evaluation. A CPU profile of that program spreads the
time over about ten functions of the outward step and the jump tracking
(`nextUp` 7%, `widenResult` 4%, `widenEndpoint`, `isJump`, `lifted2`,
`resultInterval`, `operandInterval`, `productExactness`, 1 to 2% each), and the
entry of `run()` (`processVars`, 6%).

Two changes that give the same values gave no measurable gain on whole programs:
a fast path past `unwrapOrPropagate` for two plain operands of `add`, `sub`,
`mul` and `div`, with the four products of `_mul` passed to
`Math.min`/`Math.max` without a spread (11% per operation, none per program),
and a `nextUp` that steps the bits of the double (no faster than the current
one). A gain needs a change of design, for example one of:

- a fused kernel per operation that takes the plain operands, computes the
  endpoints, proves and steps them in one function, with no wrapper chain
  (`liftJump`, `decorate`, `widenResult`), and falls back to the chain for a
  kinded operand;
- a cheaper prover: a test that rejects most inexact products before Dekker's
  split;
- a `run()` entry that converts the inputs once per batch instead of once per
  call.

Every change keeps the enclosure of each result equal, endpoint for endpoint, to
that of the current runtime; the interval contract tests
(`test/compute-engine/compilation/interval-js/ir-interval-contract.test.ts`)
and a comparison over random operands check it.
