# Power in Epsil applications, December 20, 2026

The [Phase C census](whole-program-phase-c-2026-12-20.md#paired-census-and-validation)
found that statistics first stopped at `Power` after `Sum` was admitted.
At `62885f731`, the [standalone entry](../../src/epsil/compile-program.ts)
rejected all ten power controls in its source walk. The same expressions
compiled directly as lexical blocks and gave the expected values at both
inputs. With the whole-program change admitting `Power` (`af57109de`), all ten
also ran through the standalone entry. These controls require no change
to the shared IR. They do not measure complete application acceptance.

## Corpus

Run the [inventory](../../scripts/epsil-capabilities.mts) under the box lock
from the repository root. Use the same 33 single-file applications as
Phase C. Engineering units and mathematical physics need LaTeX support.
The multi-file robot example is outside this count.

```sh
find test/epsil/applications -maxdepth 1 -name '*.epsil' \
  ! -name engineering-units.epsil ! -name mathematical-physics.epsil \
  -exec node --import tsx scripts/epsil-capabilities.mts {} +
node --import tsx scripts/epsil-capabilities.mts --probe
```

The `@power/` rows partition the resolved syntax before boxing, including
tests and unused functions. A name may denote a constant. A quotient of
two literals is counted as written even when it simplifies to an integer.

| Exponent | Sites | Files |
| --- | ---: | ---: |
| Nonnegative integer literal | 703 | 28 |
| Name | 71 | 13 |
| Other expression, including computed negatives | 50 | 15 |
| Nonnegative ratio | 4 | 4 |
| Negative ratio | 3 | 2 |
| Range | 2 | 2 |
| Negative integer literal | 1 | 1 |
| **All powers** | **834** | **30** |

Integer literals account for 84% of sites. Retain the variable path for
statistics and finance. The reciprocal fifth roots written as `n^(-1/5)`
occur in bandwidth selection and adaptive step sizing. A syntax count
cannot tell which operands are lists or how often a site executes.

## What the probes establish

The probes compile at machine precision with constant folding and fallback
disabled on the direct path. Each list result is reduced to a scalar for
the standalone interface. The two inputs are 3 and −6.

- [Statistics](../../test/epsil/applications/statistics.epsil#L79) uses
  `avg((xs - avg(xs))^k)`. A separate direct check installed the original
  `avg`, `moment` and `skew` definitions with JIT off. With `xs: list<real>`
  and `k: integer`, the third moment of [1, 2, 4] was 0.7407407407407399
  and skewness was 0.3818017741606059. Both agree within 1e-13 with
  20/27 and 20/14^(3/2). The type annotations guide specialization and
  disappear from the numerical code.
- [Quantitative finance](../../test/epsil/applications/quantitative-finance.epsil#L418)
  raises two scalars to lists of exponents. With two steps, factors 2
  and 0.5 and the input as spot price, the sum of prices was 15.75 and
  −31.5. A separate check pairs two bases with two exponents.
- The existing [power lowering](../../src/compute-engine/compilation/ir/README.md)
  keeps a scalar integer raised to a positive integer literal on the
  integer lane. A variable integer exponent can be negative. Keep the
  real result and the existing machine arithmetic. At exponents 1/3 and
  −2/3 the real branch of a negative base (−8) gave −2 and 0.25.
  Replacing the runtime helper with JavaScript `Math.pow` would lose both.
- Preserve static shape checks and [broadcast length rules](../BROADCAST-MODEL.md).
  A matrix base can require matrix power. A bare `list` annotation alone
  cannot establish numeric elements. Neither case justifies treating
  every collection as a flat list of doubles.

## Other numerical operations

At the same baseline, `sign(offset)` and `sqrt(abs(offset)*3 + 7)`
also stopped in the source walk. Both compiled and ran directly, then
through the standalone entry with `Sign` and `Sqrt` admitted.

For the next admission checks, prioritize `Exp` (148 sites in 16 files),
`Floor` (107 in 21) and `Ln` (50 in 12). At `af57109de` each still stopped
in the source walk. With `offset = 1.5`, the direct path gave
5.4816890703380645 for `sum(exp([offset, 0]))`, 1 for
`sum(floor([offset, 0.5]))` and 0.4054651081081644 for
`sum(ln([offset, 1]))`. Check scope, effects and result representation
before admitting further operations.

[Compression codecs](../../test/epsil/applications/compression-codecs.epsil#L540)
pairs probabilities with counts. With `counts = [5,2,2,1,1]` and
`offset = 11`, direct compilation of `product((counts / offset)^counts)`
gave 1.7524694974069623e-7. With powers admitted, the standalone entry
still declined at `Product`. Changing only the reduction to `sum` gave
0.2673376756431193 through both entries. This isolates another candidate
for front-end admission. The experiment does not cover the surrounding
frequency calculation or the order of dictionary traversal.
