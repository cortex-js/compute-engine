# Shared compiler evidence and service contracts, Phase L

This increment consolidates the [service planner](machine-phase-j-2026-12-22.md)
and [bounded integer experiment](machine-phase-k-2026-12-22.md). It keeps
the ordinary and experimental machine policies separate.

## Which facts can be shared?

The verified source tree supplies parent links and resolved binding IDs.
The planner indexes matched occurrences on demand. Callback arity, rational
classification and word selection can now query the same bindings. The word
planner no longer walks the entire program to make a second index or takes
the resolver output separately.

| Question | Evidence needed |
| --- | --- |
| Can this name refer to a library operation? | A resolved library binding, or an implicit operator with no shadowing declaration. |
| Can this call use a single definition? | A unique direct declaration. Overloads require a separate dispatch proof. |
| Can a rational-origin proof follow a variable through a loop? | Account for every source write, including read-modify-write operations, and prove the initial value and updates. |
| Can a variable change storage representation? | Account for every source use and prove the bounds, consumers and conversions for the whole group. |

The storage proof matches each source location exactly once. Two matches
at the same location cannot compensate for one missing read. A complete write inventory alone
cannot justify a representation change. The source facts stay in the
compiler. Generated arithmetic has no new tags or per-operation guards.

## Service selection

Service signatures now carry the activation requirement, failure behavior
and implicit arithmetic dependencies. Quantile and NIntegrate derive
arity from their argument descriptions. The repeated callback requires a
purity proof at each occurrence. Other runtime shapes remain opaque.
Host eligibility and write tracing still precede final kernel selection.
The linker now checks indirect dependencies such as Add for an increment
and MatrixMultiply for dynamic matrix dispatch before entry. Arithmetic
wrappers close over the numerical kernel table, so the linker checks that
table directly before combining it with wrappers. Host policy,
symbolic planning and emission share the same declaration initializer query.

## Regression controls

The baseline and candidate used the same checkout of 4c416954d. Run
`node --import tsx scripts/epsil-structured.mts --json` and repeat with
`--words`. In each mode all 44 JSON records matched its baseline byte for
byte, including both runs, ordered failures and decline sites. The 25
admitted programs passed 1,605 of 1,786 checks in ordinary mode and 1,667
with bounded integers. Ten passed every check in each mode. No changes
to the corpus, public API, runtime policy or thresholds were needed.
