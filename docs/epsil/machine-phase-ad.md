# Phase AD — Symbolic values in structured programs

## Decision

[Phase AC](machine-phase-ac.md) proposed extending the proof for a
single coordinate to more projections. That would still exclude a product
of two independently constructed expressions. Conversely, sending all
arithmetic through Core would discard the scalar IR and require a private
engine even for a closed numerical loop.

The compiler now selects a representation at a use. A native value can
enter an expression after lexical evaluation. A private handle can travel
through the same lexical slots, lists and callbacks. Substitution takes a
checked list of binding IDs and real points in source order. It returns
machine values. In particular, both variables in the following example
reach one division, and the rule order differs from the operand order.

```epsil
let f=(sin(x)+y)/(x-y)
replaceAll(evaluate(f),Rule(y,1),Rule(x,2))
```

The machine interpreter with JIT disabled and the linked program both
give 1.9092974268256817. Dropping the rule for y leaves an open expression
and the program declines before entry.

## Ownership and planner inventory

- The [use analysis](../../src/epsil/machine-symbolic-plan.ts) replaces
  the polynomial planner. It traces a dependency through immutable bindings,
  calls, local initializers, maps, comprehensions and scalar list reads.
  A formal argument returns to its supplying call. A capture reaches all
  calls. When one variable needs materialization, the analysis closes over
  the other variables in its substitutions. Every path must have a supported
  consumer. An unsuccessful optional trace leaves the existing IR proofs
  in charge.
- The [provider](../../src/epsil/machine-symbolic.ts) has one private store
  and one machine engine per link. Only the provider sees boxed expressions.
  The library performs construction, expansion, simplification, coefficient
  extraction, arithmetic, reductions and numerical evaluation. A service
  receives a whole list. Ordinary arithmetic retains its native implementation
  for numerical calls and numerical elements of mixed lists.
- The remaining polynomial checks protect the numerical coefficient exit,
  held operands and the expansion budget. In particular the direct operand
  of coefficientList retains the distinction between x minus x and a
  previously evaluated zero. The compiler never derives coefficients from
  an expression. A rational or transcendental dependency cannot certify a
  numerical coefficient list.
- Keep [formula kernels](../../src/epsil/machine-formulas.ts) for repeated
  numerical sampling, including tables, indexed rules and captured scalar
  arguments. A closed kernel needs no symbolic store. Keep derivative,
  integral and identity preparation for their binding, domain and elimination
  proofs. Recurrences carry initial conditions and an index domain. Solvers
  have equation shape and root selection obligations. None of those follow
  from the ability to transport a value. The separate straight-line
  [host runtime](../../src/epsil/program-runtime.ts) must recheck the
  caller's engine for assignments and allows its owner to unwrap results.
  It continues to share the token store implementation.
- This remains a closed standalone profile. Mutation, escaping symbolic
  results, partial rules, arbitrary callbacks and nested symbolic lists
  are outside the proof. A scalar index must be a literal integer. A list
  projection conservatively carries every dependency of the list. The
  runtime can reject invalid data and exhaustion of the expansion budget.
  Integer powers are bounded by 64 in magnitude.
  The expansion limit is 128 per element. Symbolic values do not confer exact precision on native intermediates.

## Evidence

The [symbolic tests](../../test/epsil/machine-symbolic.test.ts) compare
six programs with independent numerical expectations and the machine
interpreter. They check the selected substitution route and two executions
from one link. A formerly rejected shared helper now accepts two distinct
polynomial arguments and a number. A separate expansion test needs neither
a polynomial constructor nor a substitution.

All six numerical examples declined at da97bf931. The equivalent list
projection using only free names and native numbers already compiled.
It keeps its IR route. The tests also distinguish local binders with the
same spelling, reject foreign handles and compare the printed results
of Expand and ExpandAll on the same list.

## Architectural cost

| Measure | da97bf931 | AD |
| --- | ---: | ---: |
| Materialized value classes | 1 | 1 |
| Stores and operation providers per materialized link with n variables | n | 1 |
| Symbolic library service modes | 4 | 3 |
| Runtime provider lines | 186 | 182 |
| Use analysis lines | 360 | 458 |

The dedicated polynomial representation and the compiler's outer versus
recursive transform dispatch are gone. The code grew by 97 production
lines overall. Tracking call origins and joining dependencies across
rule signatures cost more lines than removing the coordinate providers
saved. There is one changed test file, with no snapshot changes.

## Application survey

The 44 current portable applications ran unchanged under Node 26.13.0.
Run the following under the box lock on each revision.

```sh
node --import tsx scripts/epsil-structured.mts --json
node --import tsx scripts/epsil-structured.mts --json --words
```

| Profile | Compile | Finish twice | All checks pass | Passed checks among completions |
| --- | ---: | ---: | ---: | ---: |
| Ordinary | 30 | 29 | 19 | 2,047 / 2,153 |
| Bounded integers | 30 | 29 | 19 | 2,111 / 2,153 |

Both revisions gave these counts and identical return values and ordered
logs. The optimization program still throws at the real substitution
guard. The only survey difference is the first reported refusal in
polynomial algebra. The rational expression in partial fractions no longer
blocks the traversal. It now stops at `legendreP(5, x)`. That application
also uses operations such as polynomial division and conversion of
multivariate expressions to term lists. A first refusal says nothing
about their admission. Circuits and control still stops at the voltage
source constructor. There is no new complete application.

## Timings

Use the ordinary baseline survey as `before.jsonl` and run from each tree
with the same dependencies. Here `repo` is the absolute path to the current
checkout and `controls` is an absolute path to the filtered survey.

```sh
grep -E '^\{"name":"(interpolation-quadrature|orbital-mechanics)"' before.jsonl > "$controls"
node --import tsx "$repo/benchmarks/epsil-structured.mts" --survey "$controls"
```

The table gives ranges of two process medians in milliseconds, machine
precision on Node 26.13.0. Each process warms up once, then measures five
samples with ten replays per sample. Body bytes include generated helpers.
The order under one lock was AD, baseline, baseline, AD. One-minute load
was 4.53 before the targeted tests and 4.87 after the timings on 18 cores.

| Application | Version | Bytes | Compile | Link | First | Replay |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Interpolation | da97bf931 | 37,124 | 382–458 | .0049–.0056 | 34.90–38.50 | 33.33–35.73 |
| Interpolation | AD | 36,949 | 385–389 | .0050–.0052 | 39.07–39.90 | 35.43–37.53 |
| Orbital | da97bf931 | 31,380 | 256–305 | .0053–.0058 | 7.37–9.19 | 7.34–7.64 |
| Orbital | AD | 31,380 | 287–296 | .0059–.0061 | 8.11–8.86 | 7.54–8.13 |

Interpolation emits 175 fewer bytes. Its first run took longer in both
AD processes. Replay ranges overlap on both controls. The earlier run
before the per-element budget fix was noisy, with baseline interpolation
replay medians of 37.10 and 61.52 ms. These measurements establish no
speedup. The benchmark verifies repeatability, including interpolation's
eleven existing failed checks.
