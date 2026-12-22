# Private numerical worker trial, December 21, 2026

The [host prototype](host-execution-2026-12-21.md) now runs in a dedicated
Chromium worker. This development harness runs inside CE. It reads Tycho's
notebook graph, evaluator, calculation defaults and installed CE from a
sibling checkout. Neither production application imports the harness.
The experiment compares two routes for trusted numerical fixtures. It does
not install a compiler into Tycho's live worker or change any defaults.

## Reproduce

Install both checkouts' dependencies and the Chromium matching CE's
playwright-core. From CE, under the shared box lock, run

```sh
node --import tsx benchmarks/epsil-worker.mts ../tycho --smoke
node --import tsx benchmarks/epsil-worker.mts ../tycho
```

The [runner](../../benchmarks/epsil-worker.mts) builds in memory and
fulfills requests locally through Playwright. The reference module is
resolved from Tycho's notebook directory. Only the private worker
uses the CE checkout's internal compiler. The browser page never receives
executable code or a live activation from the worker.

## Checks

- The page sends source and a numeric slider value. The reference runs
  Tycho's graph with a slider and a script. The trial receives the scalar
  directly. It reuses an artifact and link as the value changes, relinks
  on binding replacement, keeps the prior link if replacement fails,
  and prepares again for source, revision or
  budget changes. Execution state starts fresh even for a captured write.
- A second cell cannot read a script's private declaration. The trial
  uses machine division for a third, passes the 50-digit request to Tycho
  before entry and reuses the machine artifact when precision returns.
- A skipped print, repeated prints, a nonfinal diagnostic and a final
  number agree with the reference on output, diagnostic location and
  value. Repeated logs share a source site. Invalid source and a bare
  runtime function are refused before the first print.
- The page keeps the prior output on exhaustion, Stop and worker loss.
  A superseded request executes, but its print and completion are ignored.
  The page requests termination of a busy worker after a delivered print and separately
  on a 250 ms watchdog. A replacement worker prepares the same source anew.
  No invocation is replayed on failure. A worker under a policy without
  dynamic code generation declines before printing.
- CE now rejects host calls with mismatched argument counts, live runtime
  functions, non-scalar constants and dictionary values before entry.
  Prelude publication rejects missing initializers and partial helper
  results. Standalone imaginary values no longer expose a shared object.

## Measurements

CE source at e095ac0f6, Tycho checkout with installed CE 0.231.0, Node
26.13.0 and headless Chromium 159.0.8154.6. Host load was 2.4 at start and
2.6 at finish on 18 cores. Each workload uses a first compiled request,
one warmup pair and nine pairs in alternating order with changing inputs.
Each result must equal the independently calculated integer. Times below
are milliseconds. First requests use an already started worker.

| Workload | First trial round trip | Compilation | Trial replay median | Tycho graph median |
| --- | ---: | ---: | ---: | ---: |
| Two statements computing 2g + 1 | 25.5 | 25.2 | 0.1 | 1.1 |
| 10,000 iterations summing gk + 1 | 20.4 | 20.1 | 0.1 | 163.2 |

The combined worker took 1,151.0 ms to start and 1,115.5 ms to restart.
This includes both CE builds, Tycho and Playwright route interception.
The request stopped at its first delivered print took 4.6 ms from dispatch
to the page calling terminate. This does not measure process teardown.
Link and first execution were at most 0.2 ms each. Median time outside
the worker excluding a minimal output text update and layout read was
0.0–0.1 ms. Several intervals round to zero at browser timer resolution.

Playwright confirmed both worker close events. A one-second wait initially
failed. With a five-second observation window, the page received confirmation
2,001 ms after Stop and 1,801 ms after the watchdog. These times are close
to the remaining cooperative budget. They include the Playwright bridge
and cannot distinguish delayed notification from continued computation.
The page rejects obsolete results immediately, but this experiment does
not demonstrate a hard execution cutoff. Verify termination outside a
debugger before relying on it. The 2- and 1,000,000,000-iteration fixtures
exercise CE directly, outside Tycho's normal limit range.

The graph does extra work including slider binding, checking and result
conversion. The trial bypasses graph scheduling and renders plain text.
The results support testing warm numerical loops inside the real graph.
They do not determine a production threshold or full UI latency.

## Next integration gate

Exercise the same fixtures in Tycho's development worker with a test-only
adapter and existing graph ownership. Keep the host's import checks, scope
isolation, output validation, stale markers, deadlines and Stop behavior.
Use worker generation plus request identity to reject late messages.
Validate cold startup with one CE build, realistic UI rendering, cache
eviction and disposal, and real deployment CSP. Require a pre-entry
decision for unsupported code or policies. Keep protected evaluation,
debugging, timers and production plot prelude execution on existing routes.
