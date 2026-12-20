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
