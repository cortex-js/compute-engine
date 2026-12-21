# Private Epsil host execution trial, December 21, 2026

[Contract and rollout](../plans/2026-12-21-epsil-host-execution.md).
The first increment stays inside CE. No package export, automatic selection,
worker, notebook visibility or precision default changed.

## What runs

`compileHostProgram` in `src/epsil/compile-program.ts` takes machine source
and optional settings. It shares the checked plan, structured emitter,
numerical IR, two-stage runner and machine services. The private host
profile in `machine-host.ts` validates the resolved tree before emission.
A caller can implement a slider as follows.

```ts
const unit = compileHostProgram('function f(x: real) { x*x }\nf(gain)', {
  inputs: { gain: 'real' },
  limits: { iterations: 10000, recursion: 64, timeMs: 500, elements: 10000 },
});
if (unit.kind === 'compiled') {
  const inputs = { gain: { type: 'real' as const, value: 2 } };
  const linked = unit.program.link({ inputs });
  if (linked.kind === 'linked') {
    linked.run(); // completed, 4
    inputs.gain.value = 3;
    linked.run(); // completed, 9
    inputs.gain = { type: 'real', value: 4 };
    linked.run(); // link-failure before entry, relink the same program
  }
}
```

Keep one artifact per source revision and settings in the worker. Inspect
`sites` for source ranges and required print locations. No automatic cache
or disposal protocol is needed. Release the link to release the environment.
Reuse requires an explicit machine decision each time. Never replay a failed
invocation. A host may retain delivered observations independently of the
terminal outcome. A final script error has its own `finalError` range.
Only a direct literal RuntimeError is supported for this diagnostic path.

The initial profile covers scalar arithmetic, lexical functions, captures,
simple real aliases in scripts, private scalar writes, conditionals, while
and single range loops. Print requires a synchronous log sink. Symbolic
services, random draws, opaque kernels, general collections, writable
imports and escaping live functions remain outside it. A self-contained
prelude can publish scalar values, flat numeric literal lists for publication
only and resolved function declarations on success. Replay the declarations
in a destination engine. The host still validates exports and supplies
metadata. Type libraries and general object sharing need further work.

The time allowance spans the invocation. Iterations reset per top-level
statement. The element allowance caps each range and admitted literal list.
Range membership outside loop domains declines. Bounded pure numerical
loops charge their known counts up front, with at most 16,384 passes and
a bound of 65,536 on passes times scalar operations per slice. Larger or
dynamic protected loops keep per-pass checks. Observing writes disables
block fusion. Neither a hard deadline nor a byte allocation quota is
provided. Trusted synchronous callbacks and stack headroom are required.
Use worker termination for blocking calls, preparation and hard stops.

## Evidence

Run from CE with the path to a read-only Tycho checkout.

```sh
npx jest -w 2 --watchman=false --runTestsByPath test/epsil/machine-host.test.ts
node --import tsx scripts/epsil-notebook-trial.mts ~/dev/tycho
node --import tsx scripts/epsil-prelude-trial.mts ~/dev/tycho
node --import tsx benchmarks/epsil-host.mts /path/to/clean/ce
```

The notebook trial against Tycho's CE 0.231.0 executed five structured
fixtures at machine precision, zero at 50 digits and the same five on
return. Machine division returns binary64 for 1/3 while the existing
notebook path keeps a rational. The prelude replay trial recovered
f(7) = 3.5 for the capture and g(7) = 15, h(7) = 14 for the forward
reference. The budget fixtures checked source ranges. These trials use
the host's existing evaluation and replay functions in process.

Median times on Node 26.13.0, 18 cores, load 3.2/3.8/5.8 at both ends.
Compared with a clean c899065c1 on the same base before integrating the
next standalone increment. One warmup and five rotating measured rounds,
each with a first call and five measured replay batches after a warmup batch.
Batch sizes were 1,000 for the two-statement cell and 10 for the 10,000-pass
function. Replays alternate input values and check aggregate results.
Compile includes scratch engine creation. The first call follows linking
in a warm process. No worker startup, messaging or rendering is included.

| Unit | Route | Compile ms | Link µs | First µs | Replay µs |
|---|---|---:|---:|---:|---:|
| Cell | Clean standalone | 11.285 | 1.167 | 12.834 | 6.483 |
| Cell | Standalone | 7.728 | 2.042 | 15.834 | 6.294 |
| Cell | Host | 8.596 | 4.125 | 13.291 | 6.489 |
| Cell | Statements | 9.044 | 3.083 | 12.416 | 6.557 |
| Cell | Statements and writes | 8.366 | 2.958 | 14.375 | 6.538 |
| Cell | All limits | 7.637 | 3.083 | 10.333 | 6.630 |
| Loop | Clean standalone | 11.305 | 1.583 | 13.834 | 9.200 |
| Loop | Standalone | 7.944 | 2.959 | 13.666 | 8.504 |
| Loop | Host | 8.517 | 3.041 | 13.416 | 9.012 |
| Loop | Statements | 9.255 | 2.708 | 14.375 | 8.888 |
| Loop | Statements and writes | 8.020 | 2.500 | 839.958 | 854.821 |
| Loop | All limits | 8.790 | 3.250 | 15.250 | 9.462 |

Standalone emitted byte-identical code for both inputs. Small timing
differences and separate module initialization do not establish a speedup.
Keep write tracing opt-in. The loop emits 10,003 observations with it.
The first prototype polled every iteration and took about 953 µs per
protected replay. Charging a bounded pure slice preserves the numerical
kernel. Measure dynamic loops separately before selecting worker thresholds.
