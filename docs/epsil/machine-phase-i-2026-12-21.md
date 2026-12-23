# Standalone machine compiler, Phase I

Baseline 61b93a3f2 reproduced [Phase H](machine-phase-h-2026-12-21.md).
The private structured entry remains opt-in. Precision and execution policy
are separate choices for the host. Use interpretation when exact arithmetic
matters. No Tycho change or public API expansion accompanies this work.

## Coverage

| Measure | Before | After |
| --- | ---: | ---: |
| Application entries | 44 | 44 |
| Compiled and replayed under machine semantics | 20 | 25 |
| Every original check passes | 10 | 10 |
| Strict checks passed in those ten | 627 | 627 |
| Strict checks passed across all compiled programs | 1216/1306 | 1605/1786 |

Each artifact links once. Both runs must agree on the summary and log.
The application suite spies on engine boxing across link and execution.
Any entry that declines stays out of the totals. The independent reference
uses a fresh machine engine with JIT off and no compiled statements.
No application needed a source edit for compilation. Three admitted files
changed during the session through formatting or removal of obsolete
comments. Replaying the original baseline bytes of automatic differentiation,
data wrangling and probability produced identical summaries and logs.
Separate formatting repairs affected automatic differentiation, tensor
calculus and combinatorics. Their parsed trees matched before and after
when source offsets were removed.

| Newly admitted application | Checks | Compiled passes | JIT-off passes |
| --- | ---: | ---: | ---: |
| PDE and structures | 65 | 58 | 65 |
| Probability and simulation | 157 | 81 | 155 |
| Rendering and color | 118 | 117 | 118 |
| Search and puzzles | 50 | 49 | 50 |
| Statistics | 90 | 84 | 86 |

## Accounting for all 91 new strict failures

**Probability and simulation** is the strongest reason to retain explicit
opt-in. The SplitMix64 seeding computation needs low bits of a large integer
product. For the 22 distinct stream seeds in this application the first
product has binary64 spacing of 2⁷⁴. Its remainder modulo 2⁶⁴ is zero.
The Park–Miller generator then starts at 1, so independent streams can
collapse onto one sequence. Machine arithmetic is unsuitable for this use.

Two diagnostic controls separated seed loss from errors in the services.
Neither supplied an input to the coverage runs.

- In memory, initializing the streams from independent integer SplitMix64
  results raised the compiled count to 142. The original SplitMix64
  check and 14 strict numerical checks still failed.
- Setting only the reference Park–Miller start to 1 produced 92 passes.
  All 65 remaining failures occurred in the compiled output. With the
  reference log projected to numerical values the maximum absolute
  difference divided by max(1, |reference|) was below 4.6 × 10⁻¹⁴.
  The other eleven compiled failures are the first SplitMix64 outputs
  and strict comparisons of masses, alias probabilities, stationary
  probabilities, return and hitting times, and queueing formulas. The
  unmodified interpreter itself misses the theoretical correlation and
  variance reduction tolerances.

**PDE and structures** uses exact equality on two linear finite-element
solutions. Independent rational elimination on the tridiagonal system
with diagonal 8 and off-diagonals −4, loads [1,1,1]/4 and [1,2,3]/16,
gives [3/32,1/8,3/32] and [5/128,1/16,7/128]. The largest absolute errors
are below 2.8 × 10⁻¹⁷ and 1.4 × 10⁻¹⁷. A separate four-variable beam solve
with element length 3/2, stiffness 5 and load 7 gives
[63/16,189/40,63/5,63/10]. The three checked components differ from the
rounded references by 18, 15 and 15 binary64 steps. Section inertia
rounds to 171713333.3333333 and the oblique normal stress to
60.00000000000001.

**Rendering and color** accumulates products with a rounded 1/9 blur
weight. The resulting 219.33333333333331 is one step below the rounded
exact 658/3.

**Search and puzzles** computes a simplex vertex. The binary64 pivot
updates a = 7/3, b = 2/3, y = (6 − a)/(4 − b), x = a − b y give
[1.6000000000000003,1.0999999999999999]. The objective rounds to 2.7.
The provenance check still distinguishes a literal decimal 2.7.

**Statistics** reproduces the interpreter's failures for variance,
slope, intercept and the Pearson p-value. The latter is twice one minus
a CDF, which rounds to one for this tail. The remaining two differences
are the binomial CDF computed by the regularized beta kernel versus an
exact finite sum, and the fitted coefficient tuple versus (9/55,437/220).
The shared regression kernel gives (0.16363636363636402,1.986363636363636).

## Design decisions and limits

- Preserve operand identity through absorbed literal denominators and
  constant reads. Move scalar arithmetic across calls only after checking
  both source bindings and canonical operands. Discarded destructuring
  positions allocate no bindings.
- Dispatch disjoint integer base clauses ahead of a single general integer
  clause. Settle literal type comparisons on named function signatures
  during preparation. For a rational test, prove closure from integer
  origins through the demanded expression, including updates and direct
  tuple projections. Only then test finiteness. Rounded cancellation
  or overflow can change the result. Unknown origins decline. There is
  no rational representation in the activation.
- Compile residuals and analytic Jacobians through the shared scalar IR.
  Inject the numerical solver, reuse the existing convergence criteria
  and uncertainty calculation, and sample captures once per call. Reject
  unsupported descriptors and effectful model operations.
- Use compile-time symbolic services for closed polynomial tables,
  partial substitutions, square linear systems and antiderivatives.
  A literal callback used only in eligible definite integrals supplies
  scalar kernels indexed by the generated loop. No application procedure
  runs during preparation. Decline effectful rule expressions, escaping
  symbolic handles, matrix powers and tuples at the formula boundary.
  Untyped scalar projections are checked once on entry to substitution.
- Keep numerical services on raw values. The requested digits of a
  two-argument N do not increase machine precision. Numerical integration
  admits a limited real lambda grammar and does not draw random fallback
  samples. Parallel traversal uses a serial schedule. Programs combining
  parallel traversal and dynamic seed frames decline until independent
  child streams can be provided.
- Retain exact application comparisons and log every strict failure.
  Keep the public host subset and its budget rules separate. The compiler
  has grown substantially in the formula planner and service catalog.
  Before adding another family of symbolic handlers, review the shared
  representation of binding, domain, shape and effect evidence across
  these planners.

## Remaining first barriers

The 44-entry JSON survey reproduced all twenty previously admitted rows
exactly, including diagnostics. Both runs matched for every new entry.
Nineteen entries remain outside the compiled count.

| First barrier | Applications |
| --- | --- |
| LaTeX parser integration | analysis-notebook, engineering-units, mathematical-physics, tensor-calculus |
| Module linking | geodesy, robot-kinematics |
| Symbolic expression closure | combinatorics-and-sequences, interpolation-quadrature, quantitative-finance |
| Rule, symbolic comprehension or free variable | rewrite-rules-and-transforms, optimization, polynomial-algebra |
| Erased type distinctions or union layout | symbolic-calculus, verified-numerics, generic-algebra |
| Matrix powers, product or kernel signature | circuits-and-control, linear-algebra, chemistry |
| Missing service | number-theory |

These are first stops. Passing a front-end gate alone does not establish
that the rest of a program will lower. Preserve module identity and scope
when linking. A numerical service must have a verified domain and an
independent interpreter comparison before it counts toward coverage.

## Measurement

Run under the shared machine lock. Use the first command from both
checkouts for the fixed ten strict successes and the loop. The survey
timing mode uses the same warmup, five preparations and ten replays per
preparation, with independent log and summary assertions after timing.
It measures repeatability only. Generated byte counts include helpers.

```sh
node --import tsx benchmarks/epsil-structured.mts
node --import tsx scripts/epsil-structured.mts --json > /tmp/epsil-survey.jsonl
node --import tsx benchmarks/epsil-structured.mts --survey /tmp/epsil-survey.jsonl
node --import tsx benchmarks/epsil-machine-reference.mts pde-and-structures probability-and-simulation rendering-and-color search-and-puzzles statistics
```

On Node 26.13.0, the summed medians for the ten strict successes changed
as follows. The baseline and new runs used the same checkout host under
the shared machine lock. Other sessions were active.

| Metric | Baseline | Phase I |
| --- | ---: | ---: |
| Compilation, ms | 2695.11 | 2478.51 |
| First run, ms | 214.63 | 217.36 |
| Replay, ms | 201.54 | 204.90 |
| Generated bodies | 119 | 119 |
| Generated bytes | 319962 | 319873 |

Replay rose 1.7% overall. Monkey and logic rose 12.7% and 9.8% with
unchanged code sizes, while several others fell. Discarded binding slots
account for smaller programs. These single-session measurements do not
justify a rollout threshold or a general speedup claim.

The separate 25-program survey produced 411 generated bodies and 802,648
bytes. Summed median compilation, link, first execution and replay times
were 5954.39, 0.046, 495.96 and 466.43 ms. The JIT-off column below is
one run per new program including preparation. Different numerical
outcomes can change control flow and print volume, especially for the
simulation, so no speedup ratio is inferred.

| Application | Compile ms | First ms | Replay ms | Generated bytes | JIT-off ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| PDE and structures | 270.54 | 11.43 | 10.16 | 38434 | 7099.07 |
| Probability and simulation | 212.89 | 36.33 | 34.06 | 44977 | 19166.36 |
| Rendering and color | 122.01 | 24.43 | 22.62 | 31627 | 10324.42 |
| Search and puzzles | 354.17 | 34.94 | 34.90 | 37273 | 4531.26 |
| Statistics | 215.44 | 4.59 | 4.72 | 31013 | 3340.39 |

## Verification

The focused machine and public host suites passed 578 tests in 20 files.
Core passed 5797 tests with 12 skipped and 1357 unchanged snapshots.
Type checking, declaration consumers, lint and dependency checks passed.
Independent review covered operand and shape guards, symbolic effects,
solver input layouts, distribution broadcasting and color comparisons.
The review also found that nested strings in nominal tuples and sum
constructors needed quotes. This was fixed with a console regression test.
The independent long-comprehension formatting discrepancy was CE-4064, now
fixed by `planPreviews()` in `src/epsil/machine-previews.ts`.
