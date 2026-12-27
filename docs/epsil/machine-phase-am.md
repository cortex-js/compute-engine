# Phase AM — Coefficients and roots of computed values

## Decision

[Phase AL](machine-phase-al.md) shared the selection of scalar operations.
The [symbolic planner](../../src/epsil/machine-symbolic-plan.ts) still
propagated a second classification alongside shape. A denominator, a
transcendental call or a linear system marked a path as potentially
nonpolynomial. Only coefficient extraction read this flag. A separate
scan rejected a solve if any use of the coordinate involved a
transcendental call or dynamic application.

Neither test describes the value reaching the consumer. In this example
the interpreter and compiled program return `[1,0]`.

```epsil
f(t)=t*t/t
let ps=[f(x),x+1]
coefficientList(ps[1],x)
```

Core simplifies the value before the list stores it. By contrast,
`coefficientList(x*x/x,x)` inspects the operand as written and remains
unevaluated. The compiler keeps its hold traversal for arithmetic
and extends it to sin, cos, exp and erf. For example, a written
`coefficientList(sin(x-x)+x,x)` remains unevaluated, while assigning
`sin(x-x)+x` first gives coefficients `[1,0]`.

The planner now follows the path to the relevant scalar, element or
field. It keeps coordinates, lexical call frames, shape checks, the
expansion bound and the proofs used to select native numerical kernels.
The [Core registration](../../src/compute-engine/library/polynomials.ts)
for Apart describes a scalar result. The library no longer needs a
second scalar category to warn the compiler about rational expressions.

```epsil
let p=sin(x)
let q=x^2-4
[solve(evaluate(q)==0,x),replaceAll(evaluate(p),Rule(x,1))]
```

The two expressions share a coordinate. Core solves the quadratic and
evaluates the sine independently. The numerical result is
`[[2,-2],0.8414709848078965]`. The existing
[provider](../../src/epsil/machine-symbolic.ts) checks that Core
returned a list and converts each entry. A solve can return an empty
list. A periodic family containing an arbitrary integer cannot cross
the numerical root boundary. Prepared solvers retain their own checks.

## Costs and limits

Across three production files the change adds 20 lines and removes
40. The two independent scalar or vector cases replace four combinations
of shape and polynomial classification per ordinary dependency. Paths
through records and nested lists still carry their field information.

Two test files add fourteen cases. Three previous decline assertions
now check execution errors for negative powers, reciprocals and a
periodic solution. No snapshots changed. If Core leaves a coefficient
call unevaluated or returns a parameterized root, execution can now
fail after earlier effects. The caller cannot safely rerun that program
from the beginning after an error. The numerical adapter checks every
root even if a later operation only needs the length of the list.

The [coefficient tests](../../test/epsil/machine-polynomials.test.ts)
exercise held inputs. The [aggregate tests](../../test/epsil/machine-symbolic-aggregates.test.ts)
compare stored values, cancellation, partial fractions, linear solutions
and mixed uses of a coordinate with the interpreter.

## Coverage and timing

Run the [two structured surveys](machine-phase-ah.md#reproduction)
at `1a3d739ae` and with this change. The JSON lines matched byte for
byte across all 44 applications in each profile, including logs and
declines. In each profile 33 compiled, 32 returned summaries and 20
passed in full. Ordinary numbers passed 2,315 of 2,428 checks and
bounded integers passed 2,379.

Use the two examples above and these three controls, each in its own
program.

```epsil
let p=x^2+2*x+1
[replaceAll(evaluate(p),Rule(x,k)) for k in 1..250]
```

```epsil
let ps=[(x-k)^2 for k in 1..12]
coefficientList(sum(expandAll(ps)),x)
```

```epsil
let p=x^2-4
solve(evaluate(p)==0,x)
```

Run both checkouts in one Node 26.13.0 process with machine precision
and `compileEpsil(source, { structured: true })`. Alternate the first
version, warm up for three pairs and take medians over fifteen pairs.
Link once per compilation. Time the first call and the mean of ten
replays separately in milliseconds. Check every result outside the
timed interval. The controls give the squares of 2 through 251,
`[12,-156,650]` and `[2,-2]` respectively. Entry bytes exclude helpers.

| Program | Entry bytes | Compile | First | Replay |
| --- | ---: | ---: | ---: | ---: |
| 250 points | 303 → 303 | 10.36 → 10.48 | 0.074 → 0.073 | 0.054 → 0.054 |
| Sum of squares | 335 → 335 | 9.07 → 9.21 | 6.47 → 7.19 | 6.79 → 6.75 |
| Quadratic | 134 → 134 | 7.06 → 7.32 | 3.25 → 3.19 | 3.36 → 3.41 |
| Cancellation through a function and list | declined → 282 | 7.55 | 2.46 | 2.62 |
| Quadratic and sine | declined → 224 | 8.32 | 3.18 | 3.45 |

The three controls kept their entry sizes. Compilation rose 1–4% and
replay moved by less than 2% in either direction. The first call for
the sum of squares rose 11%. These measurements establish no speedup.
Load on 18 cores moved from 3.9/6.4/9.5 to 4.3/5.8/8.9 for the baseline
surveys and from 4.8/5.2/7.7 to 3.3/4.5/6.9 for the final tests,
surveys and paired measurements under the shared lock.

The main checkout passed 2,270 machine tests in 51 suites and 6,422
Core tests with 12 skipped. Six focused suites passed 242 tests,
including two Core polynomial suites. Type checks, lint, formatting,
static analysis, dependency checks and dual review passed.
