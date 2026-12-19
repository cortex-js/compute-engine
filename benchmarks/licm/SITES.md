# Which applications repeat invariant math inside helpers?

19 December 2026 · [Previous policy comparison](README.md) · [Census](census.mjs)

## Results

**Keep the production limits and the two placement policies.** There
are real opportunities past the inlining boundary. They are rare here,
and they need different treatment. The most promising next measurement
is how often the same compiled kernel runs before replacement. This
census cannot establish that any measured saving is visible in the app.

The middle column in each group raises the size limit only for `beam`
or `cdfOf`. The final column uses a bounded IR recipe for Glass Sphere
and a separate lazy JS prototype for quantiles. All times are µs per
warm invocation. The comparisons are within each engine.

| Workload | V8 stock | Inline | Recipe or slots | JSC stock | Inline | Recipe or slots |
|---|---:|---:|---:|---:|---:|---:|
| Glass Sphere, rays off | 0.081 | 0.036 | 0.061 | 0.059 | 0.054 | 0.063 |
| Glass Sphere, rays on | 1.437 | 0.197 | 0.881 | 0.664 | 0.508 | 0.586 |
| Gaussian | 3.491 | 3.178 | 3.333 | 3.393 | 3.750 | 3.393 |
| Student's t | 9.169 | 7.134 | 5.237 | 8.929 | 8.214 | 7.143 |
| F | 9.048 | 8.683 | 4.995 | 8.571 | 9.286 | 6.607 |
| Chi-square | 6.946 | 6.787 | 4.652 | 6.250 | 6.250 | 8.036 |

| Cost | Stock | Inline | Recipe or slots |
|---|---:|---:|---:|
| Glass Sphere JS bytes | 2,150 | 2,524 | 2,237 |
| Glass Sphere V8 compile ms | 2.692 | 4.527 | 3.023 |
| Quantile JS bytes | 9,916 | 12,047 | 10,307 |
| Quantile V8 compile ms | 34.303 | 36.646 | 34.419 |
| Quantile JSC compile ms | 25.530 | 28.120 | 24.660 |

With rays on, both transformations cut 252 trig calls to two. With
rays off they cut 12 to two. Inlining also exposes shared coordinate
calculations and constant arguments. The V8 improvement looks large
as a ratio but saves only 1.24 µs per active invocation. With the
measured compile differences, inlining needs about 1,480 active
invocations to repay its extra cost, extraction about 600. These are
warm estimates, excluding startup and changes of JIT tier. The V8
active medians ranged from 1.432 to 1.441 µs for stock, 0.196 to 0.197
for inlining and 0.880 to 0.901 for extraction.

Quantile slots save about 4 µs on V8 for Student's t and F. They also
help those branches on JSC. But JSC chi-square slows down even as
log-gamma calls fall from 80 to one. The three stock process medians
range from 6.071 to 6.429 µs versus 7.857 to 8.304 with slots.
The timings do not isolate the cause. A generic cache or raising
the size threshold across the board would need stronger evidence.
Any future recipe must retain the branch guard, stop at mutation and
unknown effects, preserve missing-value handling and rounding, and keep
its storage local to a call or an explicitly prepared host batch.
The next design to test for statistics is passing only the fixed
parameters needed by the selected arm, with no per-call array for
other distributions. Shader and WASM costs have yet to be measured.

Measurements used binary64 on an 18-core Apple M5 Max, macOS 27.2.1,
Node 26.13.0, V8 14.6.202.34-node.40 and system JavaScriptCore.
The shared lock reported load 5.9 / 12.0 / 11.6 at acquisition and
5.5 / 11.5 / 11.4 at release. No competing Jest process was detected
at the start. An earlier run started above 24 on the one-minute load
average and is excluded.

## Screening the final IR

At main `fb63dce65`, the Epsil application harness found 789 called
functions in 26 programs. It tries each as a typed function and a
closed call with operands from the slowest interpreted invocation.
The Tycho audit attempted 119 Showcase documents. We retained successful
JavaScript series readers keyed by document, cell and member in 111
documents. Five series failed during resolution of formula colours.
The census covers neither failed readers nor all possible host workloads.

| Source | Programs captured | With repeated regions | With calls inside them | Sites | Callee over 64 instructions | Sites reaching math | Potentially fixed math |
|---|---:|---:|---:|---:|---:|---:|---:|
| Epsil typed | 120 | 77 | 9 | 13 | 2 | 3 | 2 |
| Epsil closed | 300 | 205 | 39 | 100 | 3 | 5 | 3 |
| Tycho | 373 | 86 | 7 | 19 | 11 | 19 | 6 |

A preliminary run captured 301 closed calls. Operand selection can change
with timing. Three closed verdicts changed across the two runs and the
same six programs had candidates. Static sites count once per captured
program even when the same helper appears in several programs. They
do not tell us how often an application invokes a kernel.

[The screen](sites.mjs) starts at calls still present at JS emission
inside loops, list and row builders and filters, integration, derivative
and sort callbacks. At each site a fixed actual is defined outside the
nearest repeated region. Track those formals and literal constants
through operations into callees. Stop at recursion. Treat child region
parameters, call results and control-flow joins as unknown. This can
miss invariants. Conversely, reaching a math instruction with known
operands does not prove purity, presence, execution or profitability.
Even a conditional arm that never runs can match. The operation
allowlist includes trig, exponentials, powers, logs, roots and selected
special functions. The screen never authorizes motion.

### Glass Sphere

All six Tycho hits are in the same segment builder. The 83-instruction
`beam` helper computes each endpoint coordinate from a varying ray index
and a fixed studio angle. Other leads such as Pine Cone and Raindrop
had varying math operands. The toggle chooses one degenerate segment
or 21 segments, each with six coordinates.

The targeted inliner raises the limit to 128 only for the named callee,
retaining the existing budget and legality checks. The second trial
extends the prior IR summary to list builders and to pure helpers with
conditionals. Only top-level numeric instructions enter the recipe.
Branches and their results stay in the helper. Allowing `div.q` and up
to 48 copied instructions covers the six recipes before CSE. Stock
passes then share the sine and cosine across sites. The original
argument list remains, with two extra arguments. No table survives
between invocations.

### Statistics

The five Epsil matches are the typed and closed versions of
`quantileOf` and `ks1`, and closed `ols`. All reach the 85-instruction
`cdfOf`. The distribution stays fixed while the point changes. The
one-sample KS check uses a Gaussian and skips the flagged log-gamma
work. The quantile application exercises four continuous distributions
over 80 bisection steps, making it a useful test of actual branch use.

On Student's t and F branches, the two beta parameters depend only on
the distribution. On the chi-square branch the shape of the incomplete
gamma function is fixed. The binomial and Poisson branches can instead
derive parameters from the point. Hoisting all these operations would
also read fields of inactive distribution variants.

[The cost probe](quantile.mjs) passes a fresh set of lazy slots down
the printed JS helper chain for the three applicable tags. It evaluates
each log-gamma site on first demand and keeps the original arithmetic
order. There are separate slots for the two incomplete gamma paths.
The experiment assumes the application's immutable distribution data.
It is specific to this source and does not implement general IR analysis.
It measures the benefit available if an analysis can establish the same
facts. Counts for the four reference points were 0 → 0 (Gaussian),
237 → 3 (Student's t), 240 → 3 (F) and 80 → 1 (chi-square).
The Student's t midpoint at zero bypasses the beta calculation once.

## Reproduction

Use a private checkout with dependencies and a trusted local Tycho tree
(`TYCHO` defaults to `~/dev/tycho`). The tools execute generated source,
create temporary sibling modules and depend on the source layout.
Run at the CE root with Node 26 and tsx. The census requires new paths.

```sh
node --import tsx benchmarks/licm/sites-check.mjs
dir=$(mktemp -d)
# Hold the box lock for all remaining commands.
node --import tsx benchmarks/licm/census.mjs epsil "$dir/apps.json"
node --import tsx benchmarks/licm/census.mjs tycho "$dir/showcase.json"
node --import tsx benchmarks/licm/applications.mjs run
node --import tsx benchmarks/licm/driver.mjs check
```

The census accepts optional Epsil program names or one Showcase id
after the output path. It loads the Epsil harness in isolated processes
and uses the frame harness for Tycho. The comparison uses the live
Glass Sphere series and the quantile definitions from the application
with a typed `(dist, real)` entry. All changes are benchmark-only.

The control process counts operations. Three fresh processes per
engine measure each workload, rotating through distinct sources for
eight warmups and 20 measured rounds. Each round uses 512 ray-on or
4,096 ray-off invocations, or 112 quantiles cycling through seven
probabilities. The sum of the first coordinate or quantile is consumed.
Rendering and Tycho scheduling are excluded. The driver reports quartile
samples and medians in ms. Tables use the median of process medians.

Compilation starts from boxed expressions with six warmups and 12
measured rounds. Glass Sphere compiles once on V8 during capture.
Quantile compiles separately per engine. The slot figure includes the
text rewrite after normal compilation and excludes constructing the
replacement function. Source bytes count the executed JS, including
any separate preamble once. The first compile enables pass checks.
Per-engine differential checks compare every coordinate with stock
using Object.is, including segment counts, shapes and finite values
at both toggle states, four refractive indices and eight angles.
They also verify the first coordinate analytically to 1e-12. Quantiles
match stock exactly over 28 distribution/probability pairs and match
the four application reference values to absolute tolerance 1e-10.
