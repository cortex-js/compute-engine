# Phase V — Core services for standalone Epsil equations

The [design](../plans/2026-12-22-epsil-core-services.md) separates who
implements an operation from when it runs. Both routes invoke Core's held
equation handlers. The [compiler](../../src/epsil/machine-core-calls.ts)
checks syntax and scope, chooses placement and converts results to machine
values. It contains no root-finding algorithm.

## Closed equations

The initial grammar accepts an explicit equality, one unrestricted unknown,
safe integer literals, sums, differences, products, negation and positive
integer powers of the unknown. The preparation limits are 64 terms visited
and a degree bound of five. A first derivative can start at degree six.
Its operand can include an immutable unary definition applied to the dummy
when the body meets the same restrictions.

The planner gives Core an unrestricted placeholder. A declaration of the
same name in an enclosing scope can filter roots, so ambiguous scopes and
explicit domain specifications decline. The scope test can also reject an
unrelated local in a sibling block. Only binding IDs whose occurrences
are all accounted for can disappear from the runtime capture check.

Core prepares a list of finite real or complex values, preserving order,
multiplicity and the distinction between an empty list and an unevaluated
call. Each evaluation gets a new list and fresh complex values. Numerical
uses of a real library constant under N can also be prepared once. The
existing runtime projection helper now handles Im, including NaN in masks.

The [tests](../../test/epsil/machine-core-calls.test.ts) extract unchanged
expressions from the applications. Closed programs run twice with no
runtime boxing and no calls to the injected solver.

| Expression | Machine result |
| --- | --- |
| Stationary points of the quartic in optimization | 0 and 2.25 |
| Cubic in optimization, after the program's imaginary-part filter | 1.1653730430624147 |
| Quintic in polynomial-algebra | Five roots including two non-real roots. The original filter and sort give −1.518512152784912, 0.5084994846573329 and 1.2435963905735432 |

## Dynamic numerical service

The initial linked contract supports `nSolve(x == evaluate(a), x)` and
`nSolve(x^2 == evaluate(a), x)` with an explicit finite real read.
A bare coefficient remains held. The private structured compiler lists
`nSolve` in the artifact's required services. A host links
`{ nSolve: coreNSolve }` or a compatible implementation. The only
arguments crossing this boundary are the degree and the coefficient.
The Core adapter creates an isolated machine context per invocation and
can box the equation internally. No Epsil source or lexical environment
crosses the service boundary. The protected host profiles still decline.

The linked function is called once per reached site and never in a skipped
branch. Missing capability fails at link. An exception preserves its cause,
the source range and the already delivered log prefix. No execution retries.
Results are copied and validated, including on replay. The same artifact
can be relinked and can receive different coefficients on each activation.

## Coverage and checks

Ran `node --import tsx scripts/epsil-structured.mts --json` with and
without `--words` on 5dbac51d1 before and after the change. In each mode
26 of 44 unmodified files compile, up from 25. The same 25 complete
and replay, with identical records. Ten pass every check. These 25
pass 1,605 of 1,786 checks in ordinary mode and 1,667 with bounded integers.
The only other changed record is chemistry. Preparation now declines
at `evaluate(Ka)` inside a quadratic with runtime coefficients, before
emission would reach the existing Kernel barrier.

Optimization compiles but fails during execution. The golden-section
minimum is 2.250000020007639 versus 2.25 at tolerance 1e-8. The exact
Kantorovich comparison differs in the last digits. Later the augmented
Lagrangian encounters the [Phase R failure](machine-phase-r-2026-12-22.md).
The failed inner solve projects to NaN where a coordinate list is
required. The compiled run stops. The independent
`node --import tsx benchmarks/epsil-machine-reference.mts optimization`
run also reported an expected-list error and four dependent errors.
Its summary of 38 passed and zero failed omits those errors. Neither
route counts as a success. No source or tolerance was changed.

The full nightly baseline passed at 5dbac51d1. The combined working tree
passed 819 focused tests including 30 new cases, 6,009 core tests with
12 skips and 1,357 unchanged snapshots, type checking, lint, the static
trap scan and the dependency check. Independent review covered the new
contracts, domain shadowing, error and value isolation.

## Timing probe

These are diagnostic measurements from a busy shared machine, unsuitable
for speedup claims or an automatic dispatch threshold. Node v26.13.0,
Apple M5 Max, 18 cores, one-minute load 27.2 at start. Ran source via
`node --import tsx --input-type=module` under the box lock. Both cases
solve x² = 4 in machine precision and return [2, −2]. The dynamic case
reads a = 4 and includes a fresh Core context for every call.
Medians in milliseconds over nine alternating rounds after three warmups.

| Case | Prepare | Link | First execution | Replay per call |
| --- | ---: | ---: | ---: | ---: |
| Closed | 13.77 | 0.0013 | 0.031 | 0.018 |
| Dynamic | 7.07 | 0.0015 | 5.61 | 4.89 |

The inline probe below includes the independent result and service-call
controls. Run from the repository root.

```js
import assert from 'node:assert/strict';
import os from 'node:os';
import { compileEpsil } from './src/epsil/compile-program.ts';
import { coreNSolve } from './src/epsil/machine-core-calls.ts';
const results = [[], []];
console.log(process.version, os.cpus()[0].model, os.loadavg());
for (let i = 0; i < 12; i++)
  for (const d of [i % 2, 1 - (i % 2)]) {
    const source = d ? 'nSolve(x^2==evaluate(a),x)' : 'nSolve(x^2==4,x)';
    const options = { structured: true, inputs: d ? { a: 'real' } : {} },
      input = d ? { a: 4 } : {};
    let calls = 0;
    const service = {
      nSolve: (k, v) => {
        calls++;
        return coreNSolve(k, v);
      },
    };
    const t = performance.now(),
      unit = compileEpsil(source, options),
      u = performance.now();
    assert.equal(unit.kind, 'compiled');
    const v = performance.now(),
      link = unit.program.link(service),
      w = performance.now();
    const first = link.run(input),
      x = performance.now();
    assert.deepEqual(first, [2, -2]);
    const n = d ? 4 : 2000;
    let last;
    const y = performance.now();
    for (let j = 0; j < n; j++) last = link.run(input);
    const z = performance.now();
    assert.deepEqual(last, [2, -2]);
    assert.equal(calls, d ? n + 1 : 0);
    if (i >= 3) results[d].push([u - t, w - v, x - w, (z - y) / n]);
  }
for (const rows of results)
  console.log(
    rows[0].map((_, j) => rows.map((r) => r[j]).sort((x, y) => x - y)[4])
  );
console.log(os.loadavg());
```
