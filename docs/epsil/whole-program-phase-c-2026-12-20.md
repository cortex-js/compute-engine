# Compiling whole Epsil programs · Phase C, December 20, 2026

## Sum constructors and matches

[The standalone compiler](../../src/epsil/compile-program.ts) can now
pass values of a declared sum between functions in one compiled program.
The type declaration and annotations disappear. The constructor tag
survives because two variants with identical fields can select different
arms. The existing [variant lowerer](../../src/compute-engine/compilation/ir/lower-variants.ts)
and [match lowerer](../../src/compute-engine/compilation/ir/lower-match.ts)
handle representation, payload checks and dispatch. No new IR or runtime
service was needed.

The site walk sees a constructor as an unresolved read. After static
diagnostics, the compiler installs the declarations in its private
machine-precision engine. It checks that each constructor belongs to a
sum and was created by the engine. A conflicting binding, a bare
constructor value or an unknown call cannot acquire constructor privileges.

A function that uses a constructor can be installed beside its type when
all its data comes through its parameters and locals. This gives the
existing compiler the definition identities it needs for pattern matching
and the result annotation it needs to check a factory. Lifting a function
that reads a mutable program binding could bypass updates to the lexical
local. Such a function declines, as does a sum helper that calls another
program function. The entry can call both helpers and pass the result
from one to the other.

[The tests](../../test/epsil/program-variants.test.ts) extract the recursive
tree declaration and the complete `weight` function from
[compression codecs](../../test/epsil/applications/compression-codecs.epsil#L113).
Both a leaf and a branch reach the same function. A second program sends
dynamic inputs through a factory and a consumer, checks ordered output
and exercises a nullary case. A guarded match checks fallthrough.

The entry still requires a real result on this path. Generic sums,
procedures that write captured state alongside sum declarations and
publishing a sum into a notebook frame remain outside this slice.

## Application census

I ran `node --import tsx benchmarks/epsil-whole.mts whole` at parent
`45b7801c8` and commit `f1ab5e285`. The same 30 single-file applications
ran in both checkouts. This includes four additions since
[Phase B](whole-program-phase-b-2026-12-20.md). The multi-file robot
kinematics directory is outside this harness.

**Neither route compiled a complete application at either revision.**
All 30 cell decisions, messages and ranges stayed the same. For standalone
compilation, 21 first diagnostics changed. Type installation now precedes
free-name rejection, so a changed diagnostic alone does not show progress.

| First standalone diagnostic | Parent | With sums |
| --- | ---: | ---: |
| Unresolved name | 25 | 5 |
| Nominal declaration | 1 | 16 |
| Constructor name conflict | 0 | 2 |
| Sum alongside captured writes | 0 | 2 |
| Generic sum | 0 | 1 |
| Unsupported function form | 2 | 2 |
| Invalid at this entry | 2 | 2 |

The two invalid inputs involve LaTeX in engineering units and the existing
LU diagnostic in linear algebra. In statistics and number theory the
compiler now resolves the constructors and reaches the procedure boundary.
In compression codecs it stops at the named tuple `run` before it gets to
the tested Huffman helper.

Eight of the 16 nominal declarations are named tuples, three are records
and five are mutable objects. Start the next slice with named tuples
and records. Test construction, field reads and passing values through
functions, including rejection of structurally identical values of the
wrong nominal type. Mutable objects need separate aliasing tests.

## Validation

At `f1ab5e285`, the core and targeted tests passed in 35 suites with
5,948 passed, 12 skipped and 1,357 snapshots passed. The change adds 15
tests and changes no snapshots. Both Tycho trials passed with CE 0.230.0.
Four machine cells compiled on each replay and none at 50 digits.
Both prelude fixtures passed.

Median time to a decision in the single census run was 233.3 ms before
and 207.2 ms after for standalone programs, 20.1 ms and 19.7 ms for cells.
These are observations under changing load. Node v26.13.0 ran the parent
first on the 18-core machine. Load was 25.6/20.6/13.4 at lock acquisition
and 12.1/17.6/12.8 at release after the tests. No application reached
execution, so these numbers say nothing about replay performance.

## Named tuples and records

The next standalone change admits concrete named tuples and nominal
records. The compiler keeps type identity during checking, so passing
one nominal type to a function expecting a different one fails even if
their fields match. JavaScript can then use the fields directly. The
quaternion test checks that the type and tag disappear from the code.
Sums still need tags for dispatch.

The engine supplies the tuple constructor. A same-name function would
compete with that constructor, so this case declines. A nominal record
instead needs its own constructor function to construct a value. Its
body determines the field values and can omit arguments or rearrange
them. Both kinds use the same closed-function restriction as sums.
A type's documentation is independent of its generic parameters.

[The tests](../../test/epsil/program-nominals.test.ts) extract four
examples from the applications.

- The quaternion conjugate in computational geometry constructs and
  returns a named tuple.
- The quadrature rule constructor keeps two list fields and drops its
  degree argument.
- A documented graph edge retains its weight and endpoint.
- The robot kinematics tool has one field. Only the declaration is
  extracted from the module. Protocol conformance and imports remain
  outside this test.

### Repeat census

Running `node --import tsx benchmarks/epsil-whole.mts whole` on this
change against `5699826bc` gave **0 of 30 complete applications** on
both routes. No standalone program now stops first at a concrete named
tuple or record. The first diagnostics are nine mutable object types,
eight unresolved names, five programs combining nominal types with
captured writes, two generic types, two constructor name conflicts,
two unsupported function forms and the same two invalid inputs.
The cell counts stayed the same.

The core and targeted tests passed in 38 suites with 5,999 passed,
12 skipped and 1,357 snapshots passed. After review, the compiler also
checks that the engine installed the record constructor even when no call
uses it. All 17 focused tests passed with that guard. No snapshots changed.

Next, test object identity and mutation through two references to the
same instance, including a function call and a fresh invocation. Use
the signal processing delay state and a quadrature counter as examples.

## Mutable objects with numeric fields

At `4f4c8e8c7`, a standalone program can create an object, pass it to a
function, update its fields and observe those updates through another
reference. Each construction creates a fresh object even if the optimizer
shares the initial values. A callback can reenter the same linked program
without seeing the caller's objects.

The shared IR already checks field types, tracks effects and orders
accesses. The standalone JavaScript profile emits direct field reads and
assignments. It builds one factory per constructor site from the checked
field layout. No engine, state service or additional IR is needed. The
fields hold machine numbers, so a division at a pole can leave infinity
in a real field. The entry still requires a scalar result on this path.

[The tests](../../test/epsil/program-objects.test.ts) cover five applications.

- The quadrature counter exercises aliasing, rebinding and reentry.
- The original signal filter step updates both delays. Its results match
  the interpreter with the named initializers in reverse order.
- The original PID step updates its integral and previous error.
- The optimization generator reaches state 807934826 after five draws
  from seed 42. Its remainder operation uses the existing IR for `Mod`.
- A smaller update using the probability simulation's `Stream` declaration
  checks the independent state and draw count.

Fields are limited to `integer`, `real` and `number` with values the real
backend can represent. Objects with nested references or collection
fields, publishing an object to the host or notebook, and writing through
an object captured from the enclosing program still decline. A helper
can update an object passed as an argument.

### Expanded census and validation

I ran `node --import tsx benchmarks/epsil-whole.mts whole` at parent
`ee97e46bc` and at `4f4c8e8c7` under the same box lock. Both checkouts
contain the same 35 standalone files, including the five added since the
previous run. Neither route compiled a complete application. All 35 cell
decisions, messages and ranges were identical.

Five standalone programs passed their previous first object declaration.
Circuits and control and signal processing reached the restriction on
nominal types alongside captured writes. Interpolation and quadrature
stopped at `x` and optimization at `args`. Probability and simulation
passed `SplitMix` and `Stream` and stopped at `Queue`. Six other messages
changed wording at the same source range.

| First standalone diagnostic | Parent | Numeric objects |
| --- | ---: | ---: |
| Object declaration | 10 | 6 |
| Unresolved name | 10 | 12 |
| Nominal type alongside captured writes | 7 | 9 |
| Generic type or constructor name conflict | 4 | 4 |
| Unsupported function form | 2 | 2 |
| Embedded LaTeX unavailable | 2 | 2 |

The committed revision passed 41 suites with 6,138 tests passed, 12
skipped and 1,357 snapshots passed. This change adds 17 tests and
changes one existing decline test to check an object escaping as the
result. Both Tycho trials passed against CE 0.230.1. The notebook compiled
four cells per machine replay and none at 50 digits.

The next test should combine a numerical helper that owns its object
with an application check procedure that updates the enclosing counters.
Keep the mutable reference inside the helper and pass only its numerical
result to the procedure. This tests whether the blanket restriction on
nominals and captured writes can be narrowed safely.

## Numerical helpers alongside procedures

At `0682b0642` the compiler accepts a procedure that updates captured
counters alongside a numerical calculation that owns mutable objects.
The procedure and its counters live in the entry. Each numerical call
creates its own objects. Only real arguments and a real scalar result
cross this boundary.

The [front end](../../src/epsil/compile-program.ts) installs the closed
numerical definitions together in the scratch engine. The program's
binding sites identify which functions the entry and its procedures
call. Those functions each get a callable with real input slots. Inside
each callable the existing IR can specialize a helper on a tuple and a
mutable object, for example. The callable's preamble is shared across
invocations. Separate callables may specialize the same helper separately.

The static pass reports the effects of the program's functions. A
function with the `scope` effect goes to the procedure compiler, which
still requires an explicit contract. A procedure that invokes a stateful
helper must allow `state` too. The compiler checks each call against the
collected effects, including calls to functions defined later. A missing
or unrestricted summary declines. An inferred summary that does not yet
include the effects of a later definition can therefore cause a decline.

The [integration tests](../../test/epsil/program-effects.test.ts) use
the check procedures and the original `stepSection` and `pidStep`
definitions from signal processing and circuits and control. Small wrappers
own the delay and controller objects. The tests compare the compiled
summaries with interpretation, including a failing filter check, ordered
output and fresh state on replay. A helper that reads an implicit input,
captures the outer counter, calls back into a procedure or returns an
object to the procedure layer still declines before entry.

### Paired census and validation

The whole-program probe covers the 35 top-level application files. It
records the first diagnostic per route. A change of diagnostic measures
how far admission got, not whether the remaining program can compile.

Comparing `a97b03ebb` with `0682b0642`, all nine files that first stopped
at the combination of nominal types and captured writes got further.
Computational geometry reached `Dot`. Chemistry reached the implicit
capture of `upper` in `isUpper`. Seven reached a documented function.
Data wrangling had already stopped there. No complete application compiled
on either revision. All 35 cell decisions, messages and ranges agreed.

On `0682b0642`, the core and focused tests passed (43 suites, 6,240
tests passed, 12 skipped, 1,357 snapshots unchanged). Both prelude
fixtures passed against Tycho's installed engine (0.230.1). The
notebook trial replayed four machine cells and selected none at 50 digits.

### Function documentation

The parser puts a doc comment in the same attribute dictionary as
`hold`, binding rules and algebraic properties. At `5d2eba5c9` standalone
compilation erases a lone description after static diagnostics and
binding analysis. It preserves the source range. Every other dictionary
still declines. Tests compare emitted code with and without comments on
a numerical function and a procedure, and check that a documented
`hold` definition still declines.

Comparing `fc790fd5d` with `5d2eba5c9` isolates this change from the
intervening constructor work. All eight files advanced.

| Application | Next standalone diagnostic |
| --- | --- |
| Circuits and control | Implicit capture in a numerical helper |
| Compression codecs | `ListFrom` |
| Data wrangling | Cannot verify the effects of `parseCsvLine` |
| Linear algebra and signal processing | `Max` |
| Logic and sets | `Or` |
| Number theory | `ArrayFrom` |
| Statistics | `Sum` |

Both revisions had 33 declines and two files requiring LaTeX support
on each route. All cell messages and ranges agreed. On `5d2eba5c9` the
same 43 suites passed (6,243 passed, 12 skipped, 1,357 snapshots
unchanged). Repeating both Tycho trials gave the same results.

## Expression definitions and collection operations

At `93a3be2a0` the standalone compiler treats the expression of a local
`f(x) = expr` definition as a one-expression block. It uses the same
lexical bindings as a function written with braces. The numerical front
end passes `Tuple`, `ListFrom`, `SetFrom`, `Length`, `Flatten`, `Sum`,
`Max`, `Dot` and `Or` to the existing IR. The IR must still settle the
shape and lane of each value. No new runtime service is required.

[The tests](../../test/epsil/program-numeric.test.ts) extract three
definitions from applications and compare two runs of each compiled
entry with the machine interpreter. All three run without host services.

| Application | Definition | What the test exercises |
| --- | --- | --- |
| Statistics | `avg` | Sum divided by list length, also called through a procedure |
| Linear algebra | `maxDiff` | Maximum absolute difference of flattened matrices |
| Computational geometry | `dist2` | Dot product of two differences using the original point alias |

The signal-processing `maxDiff` instead declares its inputs as `list`.
The IR cannot establish numeric elements for `N(a)` from this annotation.
A list of known real elements works. The compression example can convert
a set of strings to a list, while an unsorted set of dynamic reals still
declines because its order is uncertain. The number-theory sieve needs
`ArrayFrom`, whose storage the standalone entry cannot supply.

### Paired census and validation

Comparing `b832afb0d` with `93a3be2a0`, six of eight applications whose
first diagnostic named an unsupported operation moved to a later one.
The other 27 standalone diagnostics and all 35 cell diagnostics retained
their messages and source ranges. Neither revision compiled a whole file.
Each route declined 33 files and reported missing LaTeX support for two.

| Application | Before | After |
| --- | --- | --- |
| Bioinformatics | `Function` | The local `flush` closure still captures `header` and `body` |
| Compression codecs | `ListFrom` | `Comprehension` over symbols |
| Computational geometry | `Dot` | `Sign` |
| Linear algebra | `Max` | `Comprehension` over rows |
| Logic and sets | `Or` | `Implies` |
| Number theory | `ArrayFrom` | Still needs array storage |
| Signal processing | `Max` | Nested `Comprehension` |
| Statistics | `Sum` | `Power` |

The separate [static inventory](../../scripts/epsil-capabilities.mts)
requires a clean parse. I excluded engineering units and mathematical
physics from that count because they require LaTeX. Among 33 files,
30 use comprehensions (816 occurrences) and 30 use powers (834).
These counts include all syntax sites and say nothing about the
number of calls that would compile.

All 43 core and focused suites passed (6,260 tests passed, 12 skipped,
1,357 unchanged snapshots). Both Tycho trials, the six numerical
controls and the two Kepler cases passed.

## Comprehensions and powers

The standalone front end now accepts `Comprehension`, `Transpose`,
`Power`, `Sqrt` and `Sign` for lowering. Five entries in the existing
numerical operation list suffice. The IR decides how to represent the
iteration and whether the shapes support the operation. In particular,
raising a vector of centered samples to an integer power raises each
sample individually. Squaring a square matrix computes a matrix product.

[The numerical tests](../../test/epsil/program-numeric.test.ts) use the
original definitions of `column`, `outer`, `norm1`, `frobenius` and
`matmul` from linear algebra, `orient` and `cross2` from computational
geometry, and `moment` and `avg` from statistics. They observe collections
through scalar results. A list returned directly from a numerical entry
still declines. Other cases exercise a filter, a later iterator bounded
by an earlier one, shadowing, and a captured value reassigned after a
comprehension. Notebook admission remains unchanged.

### Paired census and validation

I compared `a3a7fa63f` with the same checkout plus these changes, keeping
concurrent IR work out of the comparison. Five files reached a later
operation during standalone admission.

| Application | Before | After |
| --- | --- | --- |
| Compression codecs | `Comprehension` | `Count` |
| Computational geometry | `Sign` | `Det` |
| Linear algebra | `Comprehension` | `IdentityMatrix` |
| Signal processing | `Comprehension` | `Exp` |
| Statistics | `Power` | `Optional` |

The other 30 standalone and all 35 notebook diagnostics retained their
messages and ranges. Neither route compiled a complete application.
The front end scans definitions before specialization, so reaching a
later operation does not establish that every earlier call would lower.
For example, probing the body of `frequencies` with `Count` enabled
still produced an IR decline for `count(xs, s)` with a bound symbol.

The 43 core and focused suites passed (6,280 tests passed, 12 skipped,
1,357 snapshots unchanged). The numerical controls, Kepler checks and
both Tycho trials passed. The focused numerical suite also passed in
the shared checkout after the intervening IR changes.

## Trailing defaults

At `637da5bce`, standalone compilation accepts positional calls that
leave out trailing parameters with defaults. When any function has a
default, the compiler installs the numerical definitions together in
the scratch engine. That lets the engine complete calls, including calls
between helpers. The static effects check covers forward calls in this
group even in programs without captured writes.

The procedure compiler prepares a numerical entry for each argument
count it encounters, once during compilation. Only supplied arguments
cross the real-valued boundary. An omitted integer default therefore
keeps its integer type inside the numerical calculation. An explicit
argument from a procedure still has to work as a real input.

Procedures themselves accept trailing literals that the procedure
compiler can represent. Their calls receive the defaults before
specialization. The same scalar IR used for addition and equality
handles subtraction, absolute value, numerical approximation and
less-than-or-equal comparisons of machine reals.

[The tests](../../test/epsil/program-defaults.test.ts) compare the
statistics application's `var` with interpretation at `ddof = 1`
(omitted) and `ddof = 0` (explicit). They also compare the original
`checkNear` with interpretation, including the default tolerance, an
override, output after a failed check and fresh counters on replay.

Named overrides still decline. Numerical helpers in this group must
receive outer data explicitly. For example, `let bias = offset` followed
by `f(x,k=2) = x*k+bias` still declines. A symbol used as the omitted
default of a procedure also declines. Notebook admission is unchanged.

### Paired census and validation

I compared `3b934a1c5` and `637da5bce` on the same 35 application files.
Statistics moved from `Optional` to `Sort`. The other 34 standalone
diagnostics and all 35 notebook diagnostics retained their messages and
ranges. Both routes still decline 33 files and report missing LaTeX
support for two. Neither compiles a complete application.

The core and focused run passed all 45 suites (6,390 tests passed,
12 skipped, 1,357 snapshots unchanged). Both Tycho trials and the
numerical controls passed.

## Determinants, identity matrices and sorting

The standalone compiler passes both `det` and `determinant`, identity
matrix construction and sorting to the existing IR. It also admits
`floor`, equality and greater-than-or-equal comparisons used by the
statistics helpers. A local function with an integer return annotation
now transfers that contract to its final local, just as a real result
does. The IR must prove that the result is an integer even when the
caller discards it. The generated code needs no new runtime check.

[The numerical tests](../../test/epsil/program-numeric.test.ts) compare
the original `inCircle`, `percentile` and `medianOf` definitions with
interpretation. They exercise points inside and outside a circle,
interpolation and the last percentile, and medians of odd and even
lengths. A separate test uses the initialization from `luFactor` with
two different dimensions on successive calls. It checks both the
diagonal and an off-diagonal element. This does not exercise the full
factorization. Sorting leaves the input available in its original order.

The numerical entry still requires a scalar result. An anonymous sort
comparator and a statically nonsquare determinant decline. The notebook
adapter retains its previous admission rules.

The same change admits `Count` using the shared numeric search support
from `5271d9694`. The original compression `frequencies` definition
runs inside a numerical wrapper that reduces the table to a scalar
before calling a procedure. For `[2,1,2]` the largest count is 2.
This still requires the group of declared functions. A block-local
helper with a list return annotation alone still declines. The IR
also declines `count([offset,2],2)` for a real input because rounding
can change the count.

### Paired census and validation

I compared `4ddc1ae15` with that checkout plus the standalone changes
to isolate them from concurrent compiler and application edits. Four
of the 35 applications reached a new first diagnostic.

| Application | Before | After |
| --- | --- | --- |
| Computational geometry | `Det` | `LessEqual` in `a[2] <= q[2]` |
| Linear algebra | `IdentityMatrix` | `NotEqual` in `p != k` |
| Statistics | `Sort` | `gammaP` reads the enclosing constant `eps` |
| Compression codecs | `Count` | `Log2` |

The other 31 standalone diagnostics and all 35 notebook diagnostics
retained their messages and ranges. Neither route compiled a complete
application. Each declined 33 files and reported missing LaTeX support
for two.

The core and focused run passed 46 suites (6,475 tests passed, 12
skipped, 1,357 snapshots unchanged). The numerical controls and both
Tycho trials passed with Tycho using engine 0.230.3. All 78 focused
numerical tests also passed on the shared tree at `d90a8d34c` with the
standalone changes.

## Immutable captures and comparisons

At `7e37777fa` a separately installed numerical helper can read a
top-level `const` initialized by a finite numeric literal. The compiler
registers the literal in its private engine. A procedure can also read
the literal once the entry reaches its declaration. A checkpoint still
observes the declaration in source order.

[The analysis](../../src/epsil/program-constants.ts) uses program binding
identities. It scans executable statements in order, following each
function's reads at the earliest statement that might invoke it. It
visits each binding once. A definition above a constant can use it when
the first possible call follows the declaration. Calling the function
before the declaration, even through another function, prevents the
compiler from installing the constant. This check is conservative for
unreachable calls and defaults that the engine could supply earlier.

For example, `const gain = 3` can supply the default in
`f(x,k=gain) = x*k`. The same analysis leaves `const gain = offset+1`,
a collection, or a mutable binding out of the scratch engine. A
block-local helper can still use its own lexical captures.

The numerical path and procedure conditions now support all six
comparisons of real operands. The numerical path also passes `Exp`,
`Ln` and `GammaLn` to the shared IR.
[The tests](../../test/epsil/program-constants.test.ts) run the
statistics application's original `gammaP`, `gammaQcf` and `checkNear`
with `eps` and `tiny`. The series and continued fraction both agree
with the reference values within the application's tolerance.

### Paired census and validation

Comparing `a49f3db8e` and `7e37777fa`, four applications reached a
later standalone diagnostic.

| Application | Before | After |
| --- | --- | --- |
| Statistics | Enclosing constant in `gammaP` | `Erfc` |
| Computational geometry | `LessEqual` | `Function` in a sort comparator |
| Linear algebra | `NotEqual` | `ReplaceAt` in `L[i, k] = m` |
| Signal processing | `Exp` | `Round` in `round(log(n, 2))` |

The other 31 standalone diagnostics and all 35 notebook diagnostics
kept their messages and ranges. Neither route compiled a complete file.
Each declined 33 files and reported missing LaTeX support for two.
Reaching `Round` does not establish that the complex exponential in the
Fourier transform can run.

The core and focused run passed 48 suites (6,541 tests passed, 12
skipped, 1,357 snapshots unchanged). The numerical controls and both
Tycho trials passed with Tycho using engine 0.230.3.

## Indexed writes and literal callbacks

Standalone programs can now use the shared JavaScript lowering for
`ReplaceAt` and `AddTo`. The original `forwardSub` and `backSub` functions
from linear algebra run together with no host services. The caller declares
the intermediate result as `list<number>`. Without that annotation the
second function sees an indexed collection and cannot prove it can write
a local copy. The regression reads both inputs after the calls.

A literal function is admitted as the second argument of `Sort` or `Count`.
Its body still goes through the operation checks. The geometry test uses
the hull's original comparison of two coordinate pairs. Standalone programs
can also use `Round`, `Log`, `Log2` and `Erfc`. Cell admission is unchanged.

### Paired census against fc6bb8e43

Five of the 35 standalone programs reached a later diagnostic.

| Application | Before | After |
| --- | --- | --- |
| Compression codecs | `Log2` | `Spread` of runs |
| Computational geometry | `Function` | Nested definition of `chain` |
| Linear algebra | `ReplaceAt` | `Filter` in `luSolve` |
| Signal processing | `Round` | `Spread` of the transform halves |
| Statistics | `Erfc` | `Binomial` |

The front end checks the entire program before lowering. Reaching
`Filter` leaves the matrix cell writes and row exchanges in `luFactor`
unproven. A standalone probe of `L[2,1] = offset` on a zero matrix
still declines in the shared IR.

Neither route compiled a complete file. Each declined 33 files and
reported missing LaTeX support for two. All cell diagnostics and the
other 30 standalone diagnostics kept their messages and ranges.
The core and focused run passed 50 suites with 6,604 tests passed,
12 skipped and 1,357 snapshots unchanged. The numerical controls and
both Tycho trials passed with Tycho using engine 0.230.4.

## List spreads and filtering

Standalone programs now admit a spread in a list literal and a function
literal as the predicate of `Filter`. The front end checks the spread
operand and the predicate body before canonicalization. The engine
turns list spreads into `ListJoin`. Call arguments and rest parameters
retain their existing restrictions. `First` and `Last` can consume the
filtered result.

The LU test extracts the original zero-pivot filter and checks both
branches before reading the first index. With the row updates from
`2f28d989a`, the original `rows` and `bareiss` definitions run together
without host services. The same linked entry computes the determinant
of `[[offset,1],[1,3]]` both with and without a pivot swap.

The FFT test uses the application's concatenation on real vectors.
The run-length test appends integer pairs in a loop. Neither test
establishes that the complex transform or the named `list<run>` local
in the original encoder can compile.

### Paired census against ec494a0bc

The two isolated runs used the same 40 applications and shared IR.
Only the standalone admission changes differed. Three standalone
diagnostics moved.

| Application | Before | After |
| --- | --- | --- |
| Compression codecs | `Spread` | `Repeat` in the decoder |
| Linear algebra | `Filter` | `Product` of the diagonal |
| Signal processing | `Spread` | Cannot verify the effects of `bluestein` |

All 40 cell diagnostics and the other 37 standalone diagnostics kept
their messages and ranges. Neither route compiled a complete file.
Each declined 37 and reported unavailable LaTeX support for three.

The numerical controls and both Tycho trials passed with Tycho using
engine 0.230.4. The combined checkout including the matrix row changes
passed 51 suites with 6,660 tests passed, 12 skipped and 1,357 snapshots
unchanged.
