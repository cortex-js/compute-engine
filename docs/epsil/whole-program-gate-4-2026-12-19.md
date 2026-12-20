# Gate 4 · Whole Epsil programs, December 19, 2026

**0 of 26 applications compiled as one unit** on either private entry.
The applications are unchanged from the [original census](program-census-2026-12-19.md).
The existing statement runner and interpreter provide separate observations.
Neither contributes to the whole-program count.

## What prevented execution

The [standalone compiler](../../src/epsil/compile-program.ts) stopped at
18 sum constructors, two protocol methods, three symbolic names in functions,
a variadic parameter, a nominal type and an `If`. The first 24 appeared as
unresolved names. A constructor such as `singular` or a protocol method
such as `size` needs its declaration. Declaring it as a real input would
change the program.

Five standalone locations changed since Gate 1. Chemistry reached the
nominal `species` type and interpolation reached `natural`. The same names
`ws`, `S` and `apply` failed at later uses in hashes and ciphers, finance
and sparse matrices. Gate 2 can construct a free symbol at the end of a
straight-line program. It still declines symbolic reads inside functions.

The [cell compiler](../../src/epsil/compile-cell.ts) checks the declaration
interface first. It declined 22 type declarations outside its direct real
aliases, three collisions with library names and one destructuring
declaration. Gate 3 reported the whole file for these declines. The
new ranges identify the declaration.

The first obstacle alone understates the work. Every application updates
`passed` and appends to `failures` through function calls, prints on
failure and returns a formatted string. In 22 programs `check` uses
`isTrue` directly. Finance and text processing delegate to `record`,
which uses `isTrue`. Compression and the Monkey interpreter use `match`
to send an undecided comparison to the failure branch. A boolean shortcut
that drops undecided cases would change the checks.

The next useful application test is one complete check helper, including
an undecided comparison. Verify the increment, the appended name, the log
and the final string together. Recognizing a type declaration or accepting
`IsTrue` alone would still leave the state changes unsupported.

## Coverage and first declines

UTF-16 offsets are zero-based, end exclusive. Times in milliseconds include
preparation through the first decline. No application reached linking, so
whole-artifact check counts, values, output, writes and repeated execution
times are unavailable. Neither entry produced an invalid result or threw.
The harness stops on an unexpected acceptance pending an execution comparison.
The last three columns give passed/failed checks and, after `+`, the
number of error diagnostics. Each failed check emitted one log line.
Zero failures with errors means an incomplete run. All 52 attempts
reached the same first reason before and after the extension. The
standalone and cell median times to decline were respectively 210.1 and
18.7 ms before, 195.8 and 18.0 ms afterward. The cell path reaches
these declaration checks before full static diagnostics.

| Application | Standalone | ms | Cell | ms | Default | Machine | Statements |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| bioinformatics | `if` 1117..1278 | 268.3 | `alias seqRecord` 1723..1798 | 19.8 | 42/0 | 42/0 | 42/0 |
| chemistry | `type` 3135..3210 | 220.3 | `alias composition` 3089..3133 | 19.1 | 57/0 | 54/3 | 54/3 |
| circuits-and-control | `resistor` 3471..3479 | 233.7 | `const zeta` 11817..11836 | 21.2 | 67/0 | 67/0 | 67/0 |
| compression-codecs | `leaf` 4274..4278 | 153.8 | `type run` 2961..2999 | 17.1 | 47/0 | 47/0 | 41/0 + 8e |
| computational-geometry | `disk` 5015..5019 | 280.0 | `alias P` 2145..2177 | 18.7 | 63/0 | 63/0 | 62/1 |
| data-structures | `size` 2324..2328 | 253.5 | `function isEmpty` 2271..2338 | 23.7 | 56/0 | 56/0 | 56/0 |
| graph-algorithms | `unreachable` 11116..11127 | 208.2 | `type Edge` 1800..1852 | 22.7 | 64/0 | 64/0 | 64/0 |
| hashes-and-ciphers | `ws` 1895..1897 | 148.7 | `alias codec` 16755..16849 | 14.3 | 40/0 | 40/0 | 40/0 |
| interpolation-quadrature | `natural` 6015..6022 | 205.8 | `type Counter` 14359..14396 | 19.9 | 66/0 | 63/3 | 54/12 |
| linear-algebra | `singular` 5126..5134 | 294.4 | `alias LU` 3781..3895 | 17.8 | 81/0 | 81/0 | 73/8 |
| machine-learning | `setosa` 2119..2125 | 191.7 | `alias flower` 2237..2293 | 16.5 | 53/0 | 50/3 | 49/4 |
| monkey-interpreter | `letStmt` 3972..3979 | 342.5 | `type token` 1406..1452 | 26.1 | 30/0 | 30/0 | 30/0 |
| number-theory | `zero` 19763..19767 | 166.0 | `alias cfExpansion` 12094..12161 | 18.3 | 72/0 | 72/0 | 72/0 |
| ode-solvers | `rising` 10425..10431 | 212.1 | `type tableau` 2790..2932 | 18.4 | 49/0 | 49/0 | 46/3 |
| optimization | `converged` 2166..2175 | 173.3 | `type counter` 2433..2470 | 15.4 | 42/0 | 38/0 + 5e | 38/0 + 5e |
| orbital-mechanics | `circle` 6910..6916 | 182.7 | `alias body` 2131..2193 | 14.9 | 56/0 | 56/0 | 56/0 |
| pde-and-structures | `upwind` 9206..9212 | 130.5 | `let (gL, sweepsL)` 8181..8252 | 14.6 | 65/0 | 65/0 | 65/0 |
| polynomial-algebra | `x` 3904..3905 | 281.8 | `alias poly` 2034..2064 | 18.1 | 64/0 | 64/0 | 64/0 |
| quantitative-finance | `S` 12539..12540 | 146.0 | `alias installment` 6745..6852 | 15.4 | 80/0 | 73/7 | 73/7 |
| quantum-computing | `single` 4305..4311 | 158.4 | `type Circuit` 4134..4178 | 15.3 | 75/0 | 75/0 | 42/33 |
| search-and-puzzles | `sat` 26047..26050 | 219.1 | `alias item` 5339..5410 | 20.1 | 50/0 | 50/0 | 49/1 |
| signal-processing | `rectangular` 8171..8182 | 195.1 | `type biquad` 10910..10989 | 16.6 | 69/0 | 69/0 | 61/8 |
| sparse-matrices | `apply` 8875..8880 | 177.9 | `alias Triple` 1831..1882 | 15.1 | 60/0 | 59/1 | 59/1 |
| statistics | `gauss` 9717..9722 | 147.0 | `const table` 2664..2706 | 15.6 | 90/0 | 86/4 | 86/4 |
| symbolic-calculus | `x` 2132..2133 | 150.2 | `alias mechanics` 11159..11220 | 17.2 | 110/0 | 110/0 | 110/0 |
| text-and-data | `jstr` 3849..3853 | 196.5 | `type Cursor` 2058..2113 | 19.2 | 47/0 | 47/0 | 47/0 |

## Precision and execution routes

With automatic JIT disabled, the default 21-digit interpreter returned each
expected summary, with 1,595 checks passing, no log lines and no error
diagnostics. The 15-digit machine interpreter passed 1,570 checks and
logged 21 failed checks. Optimization reported five errors and ran four
fewer checks. Its final string alone said `38 passed, 0 failed`.

| Machine interpreter | What differed from default precision |
| --- | --- |
| Chemistry | Three molar masses. Calcium hydroxide gave 74.09200000000001 against 18523/250. |
| Interpolation and quadrature | Three tanh-sinh comparisons demand more digits than binary64 provides, including a tolerance of 1e-38. |
| Machine learning | Two means and one min-max scaling check compare vectors exactly. |
| Optimization | The augmented Lagrangian call received NaN at a list parameter. Four dependent checks could not read `al`. |
| Quantitative finance | Seven failures include rounding −1.005, cents, formatting, the last amortization payment, mean return and two Kelly values. |
| Sparse matrices | The stencil and assembled matrix failed the agreement check. |
| Statistics | Variance, slope and intercept compare exactly. The two-sided Pearson probability uses 2(1 − CDF) and gave 0 against about 2.02e-18. |

The machine interpreter can still retain rationals. The existing
`mode: 'compile'` runner approximates values even when a statement falls
back. A comparison of these two routes consequently includes both conversion
and compilation effects.

Of 2,632 value statements, 314 ran as compiled JavaScript (11.9%) and
2,318 ran through the interpreter. There were also 1,273 declarations.
Of the declines, 578 messages mention `IsTrue`. These are messages
containing the operator, not a prediction of the number of gains from
one implementation. The [earlier exploratory measurement](../plans/2026-12-19-epsil-program-compilation.md)
reported 313 compiled statements and 576 such declines. Its discarded
instrument and different revision preclude attributing the small change
to a particular patch.

The statement runner passed 1,500 checks and printed 85 failures in 12
applications. Thirteen error diagnostics in two other programs prevented
ten checks from running. Optimization had the same five diagnostics as the
machine interpreter. In compression, arithmetic coding requires a model
of rational intervals. After approximation the interval bounds were reals.
The first type error and subsequent unavailable values account for eight
diagnostics and six missing checks.

The extra failures show why approximate comparisons of final numbers alone
would miss important differences.

- In quantum computing, 33 checks failed. The squared Hadamard matrix had
  a diagonal entry of 1.0000000000000002. The [Deutsch-Jozsa branch](../../test/epsil/applications/quantum-computing.epsil#L318)
  compares a probability to exactly 1. It returned `balanced` for both
  constant functions.
- The [simplex check](../../test/epsil/applications/search-and-puzzles.epsil#L627)
  tests the types of the optimum and solution. A decimal equal in value
  to the expected fraction still fails. In the ODE solvers, exact tests
  on the tableau coefficients gave lower orders for two methods.
- Interpolation, linear algebra, signal processing, geometry and machine
  learning include exact polynomial, matrix, wavelet, coordinate and
  accuracy comparisons. For example a zero residual became
  8.88e-16 times the square of the variable.

Keep exact-sensitive applications on the exact route. These measurements
do not isolate code generation from approximation and conversion and
cannot establish that a particular compiled operation is defective.

## Reuse on existing host examples

We used three unchanged strings from the Tycho tests. These are isolated
Compute Engine measurements. They do not measure notebook rendering,
dependency scheduling or the cost of updating a plot.

- The slider cell in `tests/node/graph-paper/notebook-code-cell-scope.test.ts`
  reads `n`, binds a private `m = 2` and returns 5 and 7 for 3 and 5.
- The scalar capture in `tests/node/plot/prelude-runner.test.ts` defines
  `s1 = 0.5`, calls `f(4)` and publishes `r1 = 2`.
- The forward-reference prelude in the same file calls `g(2)` before
  defining `g(n) = h(n) + 1` and `h(n) = n * 2`. It publishes `a1 = 5`.
  Gate 3 declined the reference to `h`. The cell compiler now follows
  function dependencies and checks their identities on link and replay.
  A hidden, shadowed or replaced helper makes a new consumer decline.
  Replacing the helper after linking stops the old consumer before its print.

| Fixture | Route | Setup ms | First run ms | Median µs/run | Range µs/run |
| --- | --- | ---: | ---: | ---: | ---: |
| slider | cell | 50.15 | 0.080 | 0.073 | 0.061–0.297 |
| slider | statements | 23.57 | 32.432 | 1530.933 | 1155.183–1896.871 |
| slider | function | 44.89 | 0.086 | 0.018 | 0.015–0.112 |
| capture | cell | 61.35 | 0.115 | 0.133 | 0.125–0.266 |
| capture | statements | 23.76 | 44.685 | 2574.600 | 2261.225–3335.258 |
| capture | function | 71.55 | 0.017 | 0.018 | 0.017–0.115 |
| forward | cell | 68.99 | 0.119 | 0.104 | 0.096–0.247 |
| forward | statements | 23.75 | 48.606 | 3540.571 | 3155.263–4593.117 |
| forward | function | 75.46 | 0.083 | 0.016 | 0.014–0.122 |

The cell entry avoids repeated preparation when the input changes. The
smaller function control also avoids it. Use a cell when the host needs
the program's publications. When only one calculation is needed, include
the function route in the host trial. These small examples do not justify
changing notebook defaults.

## Reproduction

The compiler baseline is `e7da36fffd2da01fba9dcadb703b462ac17a6005`.
We used an isolated checkout of that revision plus the benchmark instruments,
then added the cell compiler change in this report. Node 26.13.0 ran
TypeScript source via tsx. Run each command at the repository root.

```sh
node --import tsx benchmarks/epsil-whole.mts whole
node --import tsx benchmarks/epsil-whole.mts default
node --import tsx benchmarks/epsil-whole.mts machine
node --import tsx benchmarks/epsil-whole.mts statements
for fixture in slider capture forward; do
  for route in cell statements function; do
    node --import tsx benchmarks/epsil-program-runs.mts "$route" "$fixture"
  done
done
```

For the three untimed references we used the configured WSL test machine,
bioinformatics as the single-file control and the remaining 25 names in
alphabetical order. Each program used a fresh engine, automatic JIT off,
seed 2024 and a captured console. We compared summary strings, log lines
and error diagnostics. Reference checks are the applications' own published
expectations. No reference run changed the source or counted as an artifact.

For the whole-program census, each source was compiled once in filename
order, standalone then cell, in one process after the controls. A fresh
engine was used per attempt. The position in that process affects setup
cost. These are single observations of different paths to a decline.

For each fixture and route we used a fresh process. Setup includes
compilation and linking for a cell. The statement runner sets up the engine
and input declaration once, then enters a new scope and runs the source
on every invocation. A statement fallback fails the benchmark. The
function control compiles the equivalent slider block with a real parameter.
For each prelude it runs the source once at setup and compiles the helper
as a typed function. Calling the helper alone omits publication, so its
time describes a narrower task. The slider alternates 3 and 5. Both
preludes use fixed inputs. Each route verifies the first call and every
subsequent answer. We used one warmup batch and 11 measured batches
of 10,000 calls for cells and functions, 10 for the statement runner.
The table reports the median and range of batch means. JavaScript
optimization of very small computations limits extrapolation.

The local box lock covered all timing runs on 18 cores. The baseline
started at load 5.3/4.5/3.4 and ended at 5.1/4.5/3.4. The second run ended
at 2.8/3.7/4.1. Its acquisition load was lost in the queue output.
The cell compiler file measured in that run had SHA-256
`e6653d7a3c7ebb2396bb2c19b53e1f588d29f752dd0890695963620146d4c361`.
We draw no speedup conclusion from the two single compilation passes.
