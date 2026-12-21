# Gate 5 · Tycho trial, December 19, 2026

**Keep the trial opt-in.** The compiler can replay small numeric cells and
publish functions for the tested preludes. It cannot replace the statement
runner or enforce all of Tycho's limits. Changing the machine-precision
default would also change some exact results.

## Reproduce

From the Compute Engine checkout with a sibling Tycho checkout and both
sets of dependencies installed, run the following commands in order.

```sh
node --import tsx scripts/epsil-prelude-trial.mts ../tycho
node --import tsx scripts/epsil-notebook-trial.mts ../tycho
npx jest -w 2 --watchman=false -- test/epsil/notebook-trial.test.ts
```

The scripts run trusted fixtures through Tycho with its installed CE
(0.229.1 in this run) and separately through the private cell compiler
in this checkout. Only the scripts need Tycho. The Jest test exercises
the proposed host policy in isolation. No Tycho evaluator was replaced.

## Prelude publication

The [prelude trial](../../scripts/epsil-prelude-trial.mts) uses the plot
runner's own fixtures. It compares the document engine after Tycho replay
with a fork of the frame after whole-cell execution. Repeated runs gave
the same writes and no diagnostics. Every published function was called
from a separate consumer.

| Fixture | Numeric bindings | Calls | Tycho name order | Frame order |
| --- | --- | --- | --- | --- |
| Capture | s1 = 0.5, r1 = 2 | f(7) = 3.5 | s1, f, r1 | f, s1, r1 |
| Forward helper | a1 = 5 | g(7) = 15, h(7) = 14 | a1, g, h | g, h, a1 |

A host that displays names in source order must retain that order separately.
The frame publishes definitions before values.

| Rejected fixture | Tycho diagnostic and range | Private compiler decision and range |
| --- | --- | --- |
| Free d | free-name [9,10) | Unresolved binding [9,10) |
| Infinite loop | iteration-budget [10,34) | Nested write [23,32) |
| List of six with a cap of five | element-cap [0,27) | Unsupported List [9,27) |

No declined cell wrote a binding. The last two declines occur before entry.
They give no evidence of runtime limit enforcement. Keep the host's validation,
budget checks and original diagnostics.

## Notebook replay

The [notebook trial](../../scripts/epsil-notebook-trial.mts) recomputes one
Tycho graph at machine precision, 50 digits and machine precision again.
It reuses four linked artifacts on the second machine pass and runs none
at 50 digits. Each cell has a private frame with an empty exposure list.

- A type alias, typed function, local declaration and reassignment printed
  12 and returned 12. The next cell saw an unresolved name and declined.
- A runtime error between two prints preserved both lines (2 and 7),
  the diagnostic range and the final result 3. A final error stayed a
  final error. Tycho formats the raw message `bad` as `Bad`.
- A string assigned to a real was invalid at the same range in both paths.
- The graph returned 0.30000000000000004, 0.3 and 0.30000000000000004
  for `0.1 + 0.2`. Both compiled runs agreed with the graph.
- Tycho kept `1/3` rational throughout. The cell compiler declined division.
  The machine statement runner gives 0.3333333333333333 for this expression.

## Mixed execution and rollout

The [policy tests](../../test/epsil/notebook-trial.test.ts) pass an exact
third from an interpreted binding through an explicit real input. Conversion
with `N()` leaves the original rational intact. An interpreted consumer
reads the machine result as inexact. Symbolic, imaginary and infinite inputs
fail before output. This transfer is explicit because ordinary Tycho code
cells keep their declarations local.

Choose interpretation up front for exact work, higher precision or disabled
JIT. For an opted-in machine run, use the statement runner on a pre-entry
decline when it can satisfy the request. A failed print never triggers a
retry. The statement runner allowed two ten-iteration statements under a
budget of ten each, stopped the eleven-iteration statement and skipped the
last print.

A production adapter would still need host validation, source-ordered
publication, diagnostic formatting, time and resource limits and the
existing scope protections. These probes do not exercise debug, worker,
drawing, import or asynchronous input paths. Retain the existing host paths
for those requests. No public API or default changes follow from this trial.
