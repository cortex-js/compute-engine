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
