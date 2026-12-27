# Should equal lists print alike?

Decision for the Bug Review Board · 26 December 2026 · committed tree `2a695519c`

**Recommend a prefix of 100 for indexed lists at the console, regardless of
how they were built.** Apply it recursively to list values, including ranges
and rows. Keep evaluation, effects and export separate. This would remove
the reason for nine open display defects and an estimated 2,200–2,700 lines
of compiler planning. It would also break some uses of printed output as
data. This was the proposal at the time of the review.

## Approved implementation and measurements

The user approved the console rule on 26 December. The analysis below
describes the earlier tree. The implementation replaces a 3,110-line
preview planner with 262 lines of effect analysis. Across production
TypeScript the net reduction is 3,055 lines against `ad092d929`.
Nested ranges display as lists. A different nested view left unevaluated
by the shared listing budget or by a guard stays written as a call. Display
does not start that walk again. An error retains the syntax of its context.

I compared structured JavaScript from that revision with the change using
`node --expose-gc --import tsx .claude/print-compare.mjs` (temporary probe,
Node 26.13.1, Windows x64, machine precision, box load 0.0 at both ends).
Each source ends with a newline and `42`. Compile and link once per version,
capture log lines in memory and check the result and complete text against
the expected sequence before timing. Alternate which version runs first.
Collect garbage before each batch. Exclude three warmup batches, then take
the median of eleven batches of twenty calls each.

| Source | Body characters before / after | Output characters | Microseconds per call |
| --- | ---: | ---: | ---: |
| `length(listFrom(1..10000))` | 52 / 52 | 0 / 0 | 236 / 234 |
| `print(listFrom(1..10000))` | 65 / 65 | 48895 / 297 | 2205 / 256 |
| `print(1..10000)` | 74 / 55 | 41 / 297 | 234 / 244 |
| `print(filter(1..10000,x=>x%100==0))` | 131 / 113 | 51 / 493 | 318 / 433 |

The compiled producer still allocates the input array. The console maps
at most 100 cells per list. The sparse filter now shows all 100 matches.
The heap deltas included garbage collection during batches and cannot
establish allocation savings. These are local replay measurements, with
no terminal I/O, compilation or interpreter time included.

The nine cases below and CE-5377 agreed on the prefix. Across 24 additional
variants, four displayed exact fractions as machine decimals. All 600
numeric components of those four agreed after conversion to binary64.

## What the user would see

```epsil
print(1..11)
print(listFrom(1..11))
```

Today both engines print `[1,2,3,4,5,...,7,8,9,10,11]` and then
`[1,2,3,4,5,6,7,8,9,10,11]`. Under the proposal both lines are the second
one. At 101 both forms would show 1 through 100 followed by `,...]`.
At exactly 100 there is no ellipsis. Use the same ASCII placeholder as today.

The original split in `3f3e28f37` (#380) separated a request to materialize a
finite collection from a display preview. The [display constant](../../src/compute-engine/boxed-expression/abstract-boxed-expression.ts#L330)
also serves general expression text and LaTeX. Avoiding expensive enumeration
is a sound motivation. I found no separate user decision requiring console
output to reveal the evaluation strategy. The structured program at `2a695519c`
began predicting it in `2480fc370` (CE-4064).

| Choice | What the user gains | Cost or counterexample |
| --- | --- | --- |
| Local repairs under today's rule | Preserve all existing output and visible tails | Teach inference about each new call path, branch or arithmetic form. Equal lists still differ. |
| Preserve representation through lowering | A selected branch or indirect argument can carry its actual display facts | Still need retained names, canonical factors, alias handling and a runtime record. Does nothing to simplify the contract. |
| Always materialize everything | Complete finite output, easy to explain | `print(1..oo)` cannot finish. A large finite list can exceed memory, the existing listing budget or the log sink. Requiring a finite count excludes some terminating filters. |
| All through 100, then five at each end | Small logs with useful final values | A tail needs random access or a full walk. Unknown counts and endless inputs need a second rule. |
| Uniform prefix of 10 or 100 | Sequential access, same result for eager and lazy lists, no tail lookup | Loses tails. Ten clips ordinary small tables. One hundred increases work on long pure views. Both have the same architectural savings. |
| Explicit opt-in complete output | Useful for finite reports | Another API and a failure policy for excessive or unknown lengths. Defer until there is a concrete need beyond iteration or export. |

Choose 100 as an independent console policy. Changing the eager broadcast
threshold must never change the text. If log volume matters more, choose 10
without changing the design.

## Scope to approve

1. Change the console operation shared by Epsil `print` and MathJSON `Print`
   and its structured equivalent. Preserve argument evaluation order, space
   separators, raw top-level strings, quoting inside lists, absence markers,
   the return value and console permissions. A host or CLI displaying a
   returned expression separately keeps its existing expression formatter.
   Keep interpolation, string conversion, JSON, LaTeX, equality, dictionary
   keys and explicit evaluation options unchanged. Do not parse console text
   to recover values.
2. For a concrete list or a safely enumerable indexed view, show at most the
   first 100 positions **per list**. Apply the rule to lists inside other
   values. Expand nested ranges as lists too. Today `print([1..3,1..11])`
   gives `[1..3,1..11]` while a comprehension producing ranges can expand
   them. This deliberately changes the [documented spelling](../../src/epsil/docs/operators.md#L682).
   Keeping range notation everywhere nested is a viable narrower change,
   but requires keeping range identity and gives different text for equal rows.
3. Keep points and tuples as units with their existing punctuation. Keep
   strings, mutable typed arrays, records, sets and dictionaries on their
   current outer formatting rules. `print(set(1,2,3,4,5,6,7,8,9,10,11))`
   already shows eleven members as `Set(…)`. Extending a positional promise
   to unordered sets would first require an order contract. Treat symbolic
   calls that cannot safely be listed as expressions.
4. Keep `listFrom` a computation request. It ceases to bypass truncation.
   For complete finite output, iterate explicitly, e.g. `for x in xs { print(x) }`
   for scalar rows, or consume the returned data through a host. Neither
   preserves a single long console line. For users needing the tail, explicitly
   select the final elements of a finite list. Document this breaking change
   before shipping.

Per-list limits preserve the first 100 complete short rows. They allow 10,000
scalars in a square matrix and a million in a three-level cube, plus unbounded
string lengths. A shared 100-cell budget would shorten even a 51-by-2 table
and make a later argument depend on earlier ones. Prefer per-list limits for
this change. Hosts needing a byte limit still need a separate output policy.

## Evaluation must survive the change

[Print](../../src/compute-engine/library/core.ts#L17243) first calls
[listedHostArguments](../../src/compute-engine/boxed-expression/listed-element.ts#L850)
with `effectsOnly`. It then maps `valueText` over the results. Keep that first
step and its incomplete-walk handling. Apply the prefix only to rendering.
A proposal to run just 100 callbacks would change subsequent values.

```epsil
let n = 0
function t(k) scope { n = n + 1
n }
print(map(t, 1..110))
n
```

| Source in the counter program | Interpreter today | Structured today | Proposed |
| --- | --- | --- | --- |
| `1..110` | 110 values, final `n = 110` | Same | 100 shown plus ellipsis, `n = 110` |
| `1..10001` | `Map(t, 1..10001)`, `n = 0` | Declines for effects | Keep both outcomes |
| `1..oo` | `Map(t, 1..oo)`, `n = 0` | Declines for effects | Keep both outcomes |

These are observed at default `maxCollectionSize` (10,000). Retain limits
for shared nested walks, seeded draws, writes and console effects. Do not
probe an extra effectful element to decide punctuation. The [effect checks](../../src/epsil/machine-view-effects.ts#L448)
protect the timing of eager computation even when no result is printed.

For pure inputs with a reliable count, inspect at most 100 elements. For
unknown counts, reuse one buffered walk and look ahead by one result to
prove continuation. A walk that ends normally prints the available values.
An incomplete walk retains today's expression fallback and error handling.
Avoid a preliminary length computation. Preserve cancellation and close
the iterator. The [existing walk](../../src/compute-engine/boxed-expression/boxed-function.ts#L31908)
already distinguishes exhaustion from an incomplete walk. Simply setting
`materialization: 100` would split a known finite preview 50/50 and would
leave ordinary lists uncapped. Changing the shared preview constant also
affects unrelated display paths and identity checks.

**A prefix bounds output, not search.** `print(1..oo)` currently gives
`[1,2,3,4,5,...]` and the structured compiler declines. A productive pure
range would show 100 values in the interpreter. Keep the [1024 consecutive
rejections safeguard](../../src/epsil/docs/evaluation.md#L1184) for unbounded
filters and duplicate suppression. Today `filter(1..oo, x => x < 7)` inside
`print` shows five values and an ellipsis. With a 100-prefix the search for
the seventh would stall and the guarded walk should fall back to the written
call, as the `x < 5` variant already does. A finite `take` seeking more
matches than exist can still fail to terminate. Never force a tail or retry
an exhausted search for formatting.

Both filtered examples compiled and threw `RangeError: Expected a finite range.`
in [the eager range constructor](../../src/epsil/machine-lists.ts#L140)
before rendering. Treat this as a separate execution limitation. Preserve
existing bounded sequence consumers. Decline unsupported infinite producers
during planning, before any earlier print can run. Removing the current
display decline blindly would expose the same risk for `print([1..oo])`.
No change to the console formatter alone can supply infinite-array support.

## Evidence from the December backlog

I used machine precision, JIT off, and `compileEpsil(source, { structured:
true })` with a log sink. The [Brief 2](2026-12-26-backlog-architecture-review.md)
runs at `4cf7614f5` have identical committed `src` and `test` trees to this
snapshot. I replayed the printed programs and separately returned
`listFrom(result)`, comparing every number, coordinate and row in order
(for the loop, each of its three index values). The materialized values
agreed exactly. A separate 56-case addition comparison crossed seven
sources including both conditional outcomes, four routes to print and
lengths 100 and 101. All 28 at 100 agreed. Nine at 101 differed in text.
These are directed examples, not an estimate of incidence.

| Observed today | CE numbers | With the proposed rule |
| --- | --- | --- |
| Interpreter previews, machine prints all | 5325, 5329 (fraction), 5339, 5341, 5343, 5345, 5351, 5371 | Same first 100 and continuation |
| Interpreter prints all, machine previews | 5329 (matrix), 5353 | Same first 100 and continuation |
| Agree after `1e949ecd4` | 4869 removed, 5357 still open at snapshot | Update both routes together, retain as controls |
| Matrix execution can throw | 5327 | No coverage |

Nine unique outstanding issues, ten failing programs counting the two
CE-5329 witnesses. The prediction concerns the demonstrated display
differences. Verify all variants before closure. A further test of CE-5343
using `map` instead of `reverse` reversed the error. CE-5371 failed through
both a record and an indirect call, while `r.go(n * 2)` agreed.

The following pair shows why an array tag alone would fall short.

```epsil
let xs = listFrom(1..100)
let ys = append(xs, 101)
print(append(xs, 101) + 1)
print(ys + 1)
```

Today the interpreter previews only the first sum. The machine prints both
in full. The same list value participates in different evaluation paths.
In CE-5353, `v * a * 2` with an untyped point `a` becomes two binary
`R.viewOf("product", …)` calls, losing the original point factor.
`2 * v * a` agrees. In CE-5351 a branch merge loses the distinction before
addition. The prefix rule removes the need to solve any of these questions
for display. It changes no arithmetic, assignment, call or branch semantics.

## How much code could go away?

From the parent of `2219a893a` to this snapshot, six commits touching
`machine-previews.ts` grew it from
2,307 to 3,105 lines. The [rendering tests](../../test/epsil/machine-rendering.test.ts)
grew from 2,047 to 2,803 lines over that interval. Across all history
`git log 2a695519c -- src/epsil/machine-previews.ts` has 25 commits.

| Component | Measured scope | Proposed disposition |
| --- | ---: | --- |
| Preview planner | 3,105 lines | Estimate 2,200–2,700 lines removable. Drop display traversal, join retries, origins, per-call marks, name retention and arithmetic classification. Extract shared type and call queries first. |
| [List-parameter inference](../../src/epsil/machine-list-parameters.ts) | 303 lines | Credit zero. `isScalarValue → typeOf → isLoose` still feeds effect analysis. |
| [Runtime](../../src/epsil/machine-runtime.ts) | 167 lines in 551–672 and 1008–1052 | Gross candidates including `longViews`, `viewLevels`, shape scans and `viewOf`. Replace the renderer. Preserve key formatting, arithmetic and alias semantics. |
| [Emitter](../../src/epsil/machine-program.ts) | 11 lines referencing `plan.previews` | Remove wrappers and the display-only decline. Retain operand evaluation, error checks, exact residue and ordinary addition. No net estimate. |
| Interpreter and public expression renderer | Shared machinery | Credit zero. Add a console-specific traversal, retaining buffered walks, general display and effect handling. |

The planner estimate reserves 405–905 lines for shared code and extraction.
As a cross-check I parsed the snapshot with TypeScript, indexed named
declarations at module and `planPreviews` body scope, and followed identifier
references from `received` and `isScalarValue`, the two queries passed to
[effect analysis](../../src/epsil/machine-plan.ts#L1419). The 127 function
declarations outside that closure span 2,179 lines from declaration to
closing brace, excluding leading comments. This name-based screen can
miss dependencies through initialization or confuse shadowing. It measures
candidates, not proven dead code. Do not add gross counts to a net saving.

For a stored quotient, today's generated `R.stored(R.longCells(result,true))`
can become the ordinary computed result followed by formatting at `R.line`.
No tagged copies for print-only arguments, no additional work on paths
without printing. Preserve `keyText` for `GroupBy` and `Counts`. It currently
calls `preview` too. Two keys differing at position 101 must stay distinct.
Check whether range records are needed there before deleting them.

For 1 through 100 the measured console payload grows from 31 to 293 ASCII
characters for a range. For 1 through 101 a full list currently costs 297
characters and the proposed prefix also costs 297. For 1 through 10,000
the calculated full text is 48,895 characters versus 297, excluding newline.
Formatting a flat array becomes proportional to at most 100 cells. The
machine still builds the array. A pure view can demand ten times the current
ten visible elements or more work for sparse filters. No timing claims.

## Migration and verification

A single-process probe loaded the committed rendering test file, registered
`test` and `test.each` rows in memory, ran their callbacks with `expect` and
recorded the interpreter lines at the return of `printed()`. It used the
committed versions of concurrently edited modules. All 728 callbacks
completed with their current assertions. This was a targeted measurement
while another session held the suite lock, not a Jest suite run.

- 648 cases logged through that helper. 389 contained `...`, 221 contained a
  bracketed list with more than 100 entries and 106 had both, giving **504
  cases to inspect**. Count each case once, track bracket, tuple and brace
  depth and count only commas directly inside each list. This text scan
  can count punctuation in strings and misses short nested range changes.
  It does not predict 504 failing tests.
- Of those 504, 255 callbacks checked for an ellipsis with `includes`, 219
  others compared against `interpreted` with `toEqual`, and 30 used other
  assertions. Many parity checks can remain. Four cases at lines 1178 and
  1259 parse the output as JSON and require 110 entries. Move their numeric
  assertions to the returned data and assert the console prefix separately.
  Reassess all 24 display-decline rows near line 2304 individually.
- The named and positional test in [machine-physical-systems.test.ts](../../test/epsil/machine-physical-systems.test.ts#L87)
  alone pins two more lines that would change. Literal search for
  `[1,2,3,4,5,...` found seven Epsil test files and zero `*.snap` files
  across `test/`. This is a narrow search, not a zero-snapshot guarantee.
  Of 119 lines containing `print(` in 45 tracked `*.epsil` files, 110
  contain `FAIL`. Diagnostic examples dominate this sample. External log
  consumers are unknown.

**First reversible step after approval.** Pin console versus returned
values side by side at 0, 10, 11, 99, 100 and 101. Include nested ranges,
points, tables, keys, exact exhaustion, guarded stalls, repeated activation
and the counter above. Separate the effect queries and unsupported producer
checks before withdrawing display declines. Switch both formatters together,
then delete obsolete planning and measure actual line counts, emitted code,
allocation and timing for no print, a long list and a sparse filter.
Review the [agent guide](../../src/epsil/docs/for-agents.md#L480),
[collections source](../../src/epsil/docs/reference/collections.intro.md#L459),
evaluation, operators, Print reference and compilation limitations. Run
focused rendering, effects, sequences and CLI checks before wider coverage.
Retain independent expected strings so the two engines cannot agree on the
same mistake.

The [repository audit](2026-12-26-assumption-audit.md) treats when a list
draws random values as a separate decision. The console change can proceed
without settling that question again.
