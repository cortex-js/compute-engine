# Phase AO — Values at substitution sites

## What belongs in the compiler

[AN](machine-phase-an.md) let prepared calls and numerical slices survive
a stored rule. The remaining distinction was visible in an ordinary call.
A whole name supplies its current value, yet only an explicit `evaluate`
was a candidate for the formula kernel. A change of spelling could cause
the compiler to allocate Core expressions and rules on every iteration.

[AC](machine-phase-ac.md) established the right identity for a read, the
lexical binding. [AD](machine-phase-ad.md) through [AF](machine-phase-af.md)
showed that most mathematical intermediate results can travel as values.
[AG](machine-phase-ag.md) added syntax, which needs written names and
delayed evaluation. [AH](machine-phase-ah.md) kept short circuits and native
truth values local. [AI](machine-phase-ai.md) through [AM](machine-phase-am.md)
show why an optimization needs its own proof only when it can actually
erase storage, skip evaluation, or change precision.

The compiler should own evaluation order, branches, effects and transport.
A closed Core operation can be prepared once. A live operation can use
the private expression store. Native arithmetic needs evidence about
operands and uses. Checking every caller remains justified for erasing a
binding or function, replacing a model with kernels, validating held calls,
and proving that a private value cannot escape. An independent sine point
should not have to pass any of those checks for a neighboring model.

## Changes and boundaries

- [Rule selection](../../src/epsil/machine-rewrite.ts) records a target,
  ordered right sides and lexical key IDs together. Formula preparation,
  general symbolic execution, numerical slices and recurrence projection
  consume that record. Ordered duplicate keys, a mutable target and a
  stored rule retain Core semantics. Compound targets stay held. Collection
  views keep their evaluation contract.
- A returned point can use a native kernel even when another consumer
  inspects the formula. A bare name in a nonterminal use stays on the
  value path unless a specialized recurrence owns the projection.
  Existing numerical models also check for direct inspection. That
  check can veto erasure. It cannot authorize a new specialization.
- [Core calls](../../src/epsil/machine-core-calls.ts) share normalization
  of explicit values and the implicit zero in a scalar equation.
  Core determines polynomial degree, computes definite integrals and
  supplies integer lists before rounding. Closed unary definitions can
  supply a derivative to a solver. Live coefficients still require a
  proof that rounding will not silently change root multiplicity.
  With `a=9007199254740991`, forming `a+2-a-1` in binary64 gave zero
  in place of one. In `x^2+2*x+(a+2-a-1)==0` that changed the answer
  from `[-1]` to `[0,-2]`. The compiler now declines that input.
- A proven derivative identity needs no callable derivative. Recurrence
  projections retain their kernel through independent quotation. An
  unsimplified radical observed by a printer cannot become a number
  just because its simplified value is integral.
- The [symbolic provider](../../src/epsil/machine-symbolic.ts) creates its
  engine on demand. Service validation and the result boundary still run.
  Two unobserved executions create zero engines. Active executions keep
  separate engines to isolate assumptions and lexical state.

## What the language rule buys

Under the [operand evaluation model](../OPERAND-EVALUATION-MODEL.md)
(CE-3160), with `let k=7`, `replaceAll(k,Rule(k,3))` gives 7 and
`replaceAll(k+0,Rule(k,3))` gives 3. Evaluating every target would
give 7 twice. It would remove a syntax decision and break programs
matching the written compound. A local repair could recognize just
the bare name in the scalar emitter. That would leave the rule parser,
solver and general value path making separate decisions. I recommend
the shared operand rule and keeping quotation explicit.

Always rounding a prepared value would also simplify emission. It would
make printing `integrate(x^2,(x,0,1))` produce a decimal and destroy the
rational head. Use the existing explicit numerical boundary `N` where
the author wants approximation. The cost of keeping this distinction
is visible in the use checks and in declines under a host policy.

## Attribution and complexity

The control is `dee298880`, the parent of `4f88b4c48`. Its source,
application fixtures, scripts and benchmarks match the frozen control
`f45791be0`. The shared branch acquired `4f88b4c48` during the work.
It includes concurrent coefficient bounds, observation checks and
diagnostics. The isolated development version used a stricter refusal
of nested coefficient arithmetic. Its results are separate from the
committed comparison. The later merge `a40d0f346` includes assignment
and store changes. Its store type check referenced an unavailable engine
in two rewrite tests. The concurrent correction is `7775da46d`.

| Inventory | AN | 4f88b4c48 | Follow-up |
| --- | ---: | ---: | ---: |
| Representation selection entry points | 5 | 5 | 5 |
| Specialized helpers counted in AN | 7 | 7 | 7 |
| Numerical point implementations | 2 | 2 | 2 |
| Parallel argument and order maps in formula preparation | 2 | 1 | 1 |
| Additional set excluding exact points from local slices | 0 | 1 | 0 |
| Separate inspection walk in addition to the output walk | 0 | 1 | 1 |

The selection entry points are formula preparation, symbolic use,
quotation, prepared calls and numerical slices. The seven helpers cover
derivatives, integral tables, recurrences, closed identities, indexed
rules, formula records and ODE systems. The lexical, effect and shape
analyses remain shared. Local coefficient bounds are additional work
within the solver. Core replaces the handwritten degree and monomial
integration calculations. This is a reduction in duplicated decisions
with a net increase in source size.

The combined commit adds 587 production lines and removes 358 in eleven
files. The follow-up removes the second exact-point set. Once a point
needs exact transport it leaves the numerical candidates. A decline now
identifies the triggering site even if an earlier point uses the same
formula. The inspection walk follows ordinary parent expressions,
assignments and direct calls. Tests cover an absolute value, a dictionary,
a mutable slot and repeated reads of a parameter.

## Measurements

The follow-up to `7775da46d` adds 63 production lines and
removes 48 across three files, with seven additional regression cases
in one test file. Neither change updates snapshots. The development
patch passed 8,105 tests in 75 suites on univac with 12 skips and 1,357
matching snapshots. Its solver and symbolic suites passed separately.
The final local follow-up passed 96 symbolic and 72 rewrite tests,
type checking, lint and structural checks.

### Applications

Use the [AN survey commands](machine-phase-an.md#evaluation) on the
same 44 applications. Completion requires two equal results and ordered
logs. Full pass counts the applications whose own checks all pass.
Agreement compares the summary and logs with an independent interpreter
run with automatic compilation disabled. The interpreter passed 32/44.

| Version | Profile | Compiled | Completed | Fully passed | Checks | Same summary | Same summary and logs |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Parent | Ordinary | 33 | 32 | 20 | 2,315/2,428 | 22 | 22 |
| Parent | Bounded integers | 33 | 32 | 20 | 2,379/2,428 | 23 | 22 |

Both profiles of the isolated combined commit matched every parent
record, including the existing optimization exception and all decline
diagnostics. A separate univac survey of the merged tree with the
store correction and the initial diagnostic change also matched all
88 records. That survey preceded the final inspection refinements.

[AM and AN](machine-phase-an.md) reported the same counts. [AC](machine-phase-ac.md)
had 30 compilations, 29 completions and 19 full passes with 2,047/2,153
ordinary checks. Its applications and assertions differ.

### Local cases

The workload is [AN's 250-point sine](machine-phase-an.md#local-workloads)
with both `p` and `evaluate(p)`. The mixed case stores a rule and applies
it to a separate formula. The two integral forms both return `[4,9]`.
Extra controls use `hold f(e)=[42]` followed by `f(1/3)`, the identity
`D(x^3,x)==3x^2`, and `head(q)===Rational` after replacing x by 1 in
a stored x/3. On the merged follow-up all ten checked results matched,
including every sine to absolute error below 1e-14. The derivative
entry fell from 152 bytes to 65. Both spellings of the plain sine
now emit 249 bytes and both mixed forms emit 372 bytes.


The following local run compares the parent with the isolated combined
commit, in that order. Values are medians in milliseconds after three
warmups and nine measured pairs, alternating order. First execution
excludes linking. Replay is the mean of ten executions in each pair.
Bytes count the generated entry. Results were checked outside the timers.

| Case | Bytes | Compile | First | Replay |
| --- | ---: | ---: | ---: | ---: |
| Bare sine | 250 / 249 | 4.7208 / 9.9686 | 28.9265 / 0.0804 | 28.8819 / 0.061 |
| Bare mixed sine | 369 / 372 | 5.0172 / 8.3902 | 29.9115 / 2.9933 | 28.396 / 2.9682 |
| Explicit sine | 249 / 249 | 7.1764 / 7.2528 | 0.0727 / 0.0753 | 0.0571 / 0.0585 |
| Explicit mixed sine | 372 / 372 | 8.6431 / 7.5771 | 2.3799 / 2.4583 | 2.3244 / 2.6554 |
| Stored rule and integral | 155 / 155 | 9.8837 / 9.4229 | 2.463 / 2.5257 | 2.4537 / 2.644 |
| Inline rule and integral | 145 / 145 | 11.3599 / 12.3182 | 0.0346 / 0.0325 | 0.0159 / 0.0151 |
| Unread held argument | 103 / 103 | 4.2128 / 5.2077 | 2.6517 / 0.0482 | 2.8189 / 0.0261 |
| Derivative identity | 152 / 65 | 8.4247 / 7.002 | 0.0345 / 0.0327 | 0.0164 / 0.0154 |
| Rational inspection | 211 / 211 | 4.0263 / 4.0253 | 2.5408 / 2.4948 | 2.6687 / 2.67 |
| Polynomial | 303 / 303 | 7.8125 / 7.4377 | 0.0684 / 0.0714 | 0.0541 / 0.0565 |

Bare sine traded 5.25 ms of compilation for a 28.82 ms replay saving,
recovering the cost on the first execution. The stored rule still costs
about 3 ms when actually used. The explicit mixed replay grew from
2.32 to 2.66 ms in this run. The stored integral also grew by 0.19 ms.
Treat these as observations from one run. AM's published explicit mixed
replay was 27.49 ms, and its stored integral declined. AN already
recovered both cases.

The separate univac check compared the control to the merged branch
including the follow-up. Bare sine replay changed from 49.27 to 0.110 ms
and mixed bare sine from 46.16 to 5.13 ms. The first process reached
its heap limit after eight cases. The two remaining controls ran in a
fresh process. These times are separate from the local measurements.

### Application timings

The same four cases and protocol as AN use fresh processes, one warmup,
five samples and ten replays per sample. Times are medians in milliseconds,
parent / combined commit. Bytes include generated helper bodies.

| Application | Bytes | Compile | First | Replay |
| --- | ---: | ---: | ---: | ---: |
| interpolation-quadrature | 36061 / 35896 | 377.73 / 404.22 | 40.09 / 41.71 | 36.35 / 42.53 |
| logic-and-sets | 38858 / 38858 | 273.59 / 329.92 | 100.96 / 114.21 | 96.19 / 107.81 |
| polynomial-algebra | 50952 / 50952 | 883.2 / 1007.56 | 74.59 / 85.03 | 72.19 / 81.67 |
| rewrite-rules-and-transforms | 53448 / 53448 | 225.07 / 216.37 | 595.65 / 605.14 | 598.96 / 640.86 |

All four replay medians increased, by 7–17%. Interpolation lost 165
generated bytes. The other three sizes stayed constant. The parent ran
first and the combined commit second. This is a performance warning.
One sequential run cannot separate order and machine load from a
compiler effect. Repeat in alternating order before attributing a cause.

## Remaining work

The follow-up passed 599 tests across 18 affected suites on univac.
The full nightly suite passed at the parent commit only. The two
application sweeps and the timing runs above identify the versions
measured. The final tightening for mixed-use parameters was checked
by the focused suites, including the solver and application regressions.

An inspection can still change admission of the entire program. Mixed
parameter uses in numerical models remain subject to their existing
model checks. The inspection walk is not a proof of exact transport
through arbitrary closures or control flow. Active replacements still
pay engine startup on each run. Keep that isolation until it can be
replaced with a measured equivalent.

The next simplification should remove the need to classify a whole
program before sending an exact local to Core. Start with one expression
that is printed and also passed into a numerical helper. Require the
same log, order and native helper code when an unrelated rule is added.
Prefer removing the inspection walk over extending its list of consumers.
