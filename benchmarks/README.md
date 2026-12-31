# Compute Engine Benchmarks

> Hand-maintained file.

For Rubi chapter coverage from source, run
`npx tsx scripts/rubi/benchmark.ts --rubi "data/rubi/corpus/3 Logarithms" --chapter "3 Logarithms" --sample 12 --seed 5 --report /tmp/logs.json`.
The report groups unsolved rows by reference status, search stop reason and
operator family. The residual is the last failed recursive integral, which
can belong to a discarded alternative. An inert reference can be partial.
Neither observation proves that the integral has no closed form.
A symbol used directly as the order of a two-argument `PolyGamma` is
sampled at integers from 0 through 6, including when the symbol occurs
elsewhere in the same problem. Other parameters use generic positive reals.

The optional `cancellations` count records probes where the integrand
was finite and nonzero but the primitive changed too little to estimate
its derivative. If cancellation occurs and no ordinary real or complex
comparison is possible, the verifier retries xᵐ Γ(n, ax) near ax = m+1
for positive integer m and positive real a. Look for
`scaled gamma verification` in `detail`. The retry needs three passing
points for each of two parameter draws, no failures and a structural
match with the exact moment formula.
See [the Rubi verification notes](../docs/rubi/RUBI.md#why-the-ten-x¹⁰⁰-gamma-moments-resist-numerical-verification).

Use `--shipped` in place of `--rubi <directory>` to run the public
integration provider and its native fallback with the default limits.
The historical chapter comparison calls the driver directly, loads
the requested section last and uses a 30-second guard. Only the direct
driver reports intermediate integrals and budget stops.

Use `--compare-postprocess` instead of `--shipped` for paired runs with
the shipped rules and the optional Fungrim postprocessor. Each process
warms two separate engines with three Γ(½) integrals and checks both
answers. It alternates which engine goes first. The baseline row holds
the ordinary result. `comparison.enabled` holds the second configuration
and `comparison.changed` compares the final MathJSON. Each `intMs` times
boxing and evaluating the integral before derivative checks.
`comparison.calls` records each closed Rubi primitive, its size and
operator heads, and the time inside the helper. A changed primitive
also records both forms. A native fallback can solve a row with no
callback. The first warmup callback time is reported as `summary.coldMs`.

This directory holds the benchmarks that compare Compute Engine against other
computer-algebra systems and track its performance release over release.
**Mathematica (the Wolfram kernel) is the reference baseline** throughout: it is
the broadest engine in the field, so every report measures CE — and the
open-source comparators — against what a mature commercial CAS does.

## The harnesses at a glance

| Harness | Script | Tools compared | Report |
|---|---|---|---|
| **Ackermann** | `npx tsx benchmarks/ackermann.ts` | Recursive definition, exact kernel, compiled bigint and fresh CE calls | Median time per call on stdout |
| **Capability** | `report.mjs` | CE current · CE+Rubi/Fungrim · CE published · SymPy · math.js · NumPy · **Mathematica** | `REPORT.md` |
| **Marketing** | `report_marketing.mjs` | CE · SymPy · math.js · NumPy · **Mathematica** | `REPORT-marketing.md` |
| **Changelog tables** | `report_changelog.mjs` | CE current · CE+R/F · CE published · SymPy · math.js · **Mathematica** | `CHANGELOG-TABLES.md` |
| **Operation audit** | `audit/audit.ts` | CE · SymPy · **Mathematica** | `audit/REPORT-audit.md` |
| **Wester suite** | `audit/wester.ts` | CE · CE+R/F · SymPy · **Mathematica** | `audit/REPORT-wester.md` |
| **Solving** | `audit/solve.ts` | CE · CE+Fungrim · SymPy · **Mathematica** | `audit/REPORT-solve.md` |
| **ODE solving** | `audit/dsolve.ts` | CE · SymPy | `audit/REPORT-dsolve.md` |
| **Certified polynomial factoring** | `factorization/run.ts` | CE TypeScript strategies · SymPy · PARI | [Factorization methodology and results](factorization/README.md) |
| **Number-field factoring** | `number-field/run.ts` | CE TypeScript strategies · SymPy · PARI WASM | [Number-field methodology and results](number-field/README.md) |
| **Bondarenko ∫** | `audit/bondarenko.ts` | CE · CE+R/F · SymPy · Mathematica | `audit/REPORT-bondarenko.md` |
| **Definite ∫ families** | `audit/integration-families.ts` | CE · CE+Rubi | `audit/REPORT-integration-families.md` |
| **Kernel microbench** | `big-decimal/*` | CE · CE published · SymPy · mpmath | `big-decimal/BIGNUM-COMPARISON.md` |
| **Engine configuration** | `effects-registration.ts` | CE (self, before/after) | stdout |
| **Overload resolution** | `overload-resolution.ts` | CE (self, before/after) | stdout |
| **Type derivation / P1** | `type-derivation.mjs` | CE baseline · CE current | stdout |
| **Scalar block accumulation** | `scalar-accumulator.ts [baseline-entry.ts]` | CE baseline · CE current | stdout |
| **Compilation (legacy)** | `numeric-evaluation.ts` | CE interpreted · compiled-JS | stdout |
| **Epsil browser worker** | `node --import tsx benchmarks/epsil-worker.mts ../tycho --smoke` | Under the box lock with Chromium installed. Omit `--smoke` for nine paired slider updates after warmup. Compares the private host and the sibling Tycho notebook graph in one dedicated worker. See the [trial](../docs/epsil/worker-trial-2026-12-21.md). | stdout |
| **Epsil host execution** | `node --import tsx benchmarks/epsil-host.mts --smoke [baseline-checkout]` | Omit `--smoke` under the box lock. Compare standalone, linked, statement, write and protected execution with changing scalar inputs. The optional pre-change checkout must emit the same standalone code. One warmup round, five measured rounds in rotated order, one warmup batch and five replay batches per round. | stdout |
| **Epsil numeric Sort and Length** | `node --import tsx benchmarks/epsil-sort.mts --smoke <baseline-checkout>` | Use a pre-specialization checkout with selection diagnostics. Add `--length` to measure Length with a grapheme control. Smoke checks routes and results. Omit `--smoke` under the box lock for three warmups and eleven alternating paired rounds of compilation, link and replay on numeric lists and a string control. | stdout |
| **Epsil whole programs** | `npx tsx benchmarks/epsil-programs.mts [<program>…]` | First JavaScript decline and UTF-16 source ranges per application. Compare the unmodified program with omission of alias statements and of all type statements after boxing. Take the box lock for the corpus. | stdout (JSON lines) |
| **Epsil application artifacts** | `node --import tsx benchmarks/epsil-whole.mts whole [<program>…]` | Take the box lock. Measure standalone and cell compilation without fallback. Use `machine` or `default` in place of `whole` for separate interpreter references. Use `statements` for the machine statement runner with fallback. All references use seed 2024 with automatic JIT off. | stdout (JSON lines) |
| **Epsil machine references** | `node --import tsx benchmarks/epsil-machine-reference.mts [<name>…] > /tmp/epsil-reference.jsonl` | Take the box lock. Each source, including directory programs, runs once on a fresh machine engine with JIT off. Includes parsing, checking and module preparation. Excludes engine creation and entry file reads. | JSON lines |
| **Epsil structured programs** | `node --import tsx benchmarks/epsil-structured.mts` | Take the box lock. Measure compilation, generated bodies, linking, first run and replay. Add `--reference /tmp/epsil-reference.jsonl` from the same revision for interpreter/replay speedup and break-even runs. Cases include a loop and ten standalone applications. Alternatively, pass `--survey <file>` with JSON lines from `scripts/epsil-structured.mts --json` to time every compiled application and verify replay summaries and logs. This checks repeatability only and cannot establish speedup or correctness. Pass case names to select a subset. Use `--smoke` for a single preparation of the first selected case (the loop by default). For a baseline run the same script by absolute path from the older checkout. | stdout (JSON lines) |
| **Epsil repeated runs** | `npx tsx benchmarks/epsil-program-runs.mts artifact`, then repeat with `statements` | Take the box lock. Measure fresh setup, first call and warmed calls with alternating inputs on the same fourfold scaling program. | stdout (JSON) |
| **Epsil Kepler loop** | `node --import tsx benchmarks/epsil-kepler.mts --smoke` | Check both routes on four dynamic input pairs and inspect the generated JavaScript without timing. Under the box lock replace `--smoke` with `direct` and then `artifact` in fresh processes. Compare the compiled call after installing the definition (fallback off) with the standalone definition and call. Setup includes engine creation, preparation and linking. First run and 11 replay batches of 40,000 calls after one warmup batch are separate. | stdout (JSON lines) |
| **Epsil host fixtures** | `node --import tsx benchmarks/epsil-program-runs.mts <route> <fixture>` | Take the box lock and use a fresh process for each pair of `cell`, `statements`, `function` and `slider`, `capture`, `forward`. Compare full cell replay with the machine statement runner. The prepared function omits prelude publication on replay. | stdout (JSON) |
| **Epsil application functions** | `npx tsx benchmarks/epsil-applications.mts [--no-timing] [--json <file>] [<program>…]` | CE source: each function of `test/epsil/applications/`, interpreted vs compiled to JavaScript; the verdict of the compiler, the values (including declared sums) and the times. Functions known to draw random numbers start each comparison from seed 2024. Timing samples use live randomness. Calls with direct object operands get compilation verdicts only because the program may have changed the objects since the call. Only finite numbers use the relative tolerance. Infinities must agree in sign and NaN matches NaN. | stdout; [findings of 2026-12-15](../docs/epsil/compile-benchmark-2026-12-15.md) and [declared sums](../docs/epsil/declared-sums-2026-12-16.md) |
| **Worker threads** | `workers/*.mts` | CE (self, serial vs worker threads) | stdout |
| **Parallel loop scheduling** | `node --import tsx benchmarks/workers/parallel-for.mts` | CE source, serial vs fixed threshold vs first and steady automatic dispatch on eight prewarmed workers | stdout |
| **Tycho document open** | `tycho-document-open/evaluate.ts`, `rebind.ts` | CE (self; replays the `evaluate` and `rebind` calls Tycho makes when it opens `art/2ki2hjsouf`, from `2ki2hjsouf.fixture.json.gz`; ROADMAP CE-535, CE-536) | stdout |
| **Scalar arithmetic profile** | `scalar-arithmetic.mjs` | CE source or production bundle; timings, cache counts, inspector profiles | `scalar-arithmetic-2026-11-03.json`; evaluation-cache architecture §11 |
| **Program regression diagnostics** | `program-regression-child.mjs`, `program-regression-symbolize.mjs` | Exact frozen production baseline/candidate; focused boxing, checking, real notebook reruns; separate CPU/allocation and calibrated scalar controls | Raw profiles and source-map proof; diagnostic wall times are not benchmark timings |
| **Program type-work trace** | `program-type-work-instrument.mjs`, `program-type-work-trace.mjs` | Private diagnostic copies only; actual type/signature derivations, guarded operand demands and evidence passes | Passive state observations; raw events private, compact findings in `docs/scratch/program-type-work-2026-11-16` |
| **Stable batch baseline** | `stable-batch.mjs`, `stable-batch-tycho.mjs`, `stable-batch-document.mjs` | Pinned pre-binding/current CE; contract specifications, controls, timings and V8 diagnostics | [Phase 0 report](../docs/plans/2026-11-15-stable-batch-phase0-report.md) |
| **Stable batch revision diagnostics** | `stable-batch-revision-child.mjs`, `stable-batch-revision-attribution.mjs` | Exact 5,000 warmup / 100,000 execution CPU or allocation calls; separate time and compiler-route controls; mapped self/inclusive rows; warmed fixed-live-document retention (private phase-1 subset) | Raw JSON and inspector profiles; diagnostic processes only |
| **Symbolic limits** | `symbolic-limits.ts` | CE source against another checkout | stdout |
| **Caches of evaluated values** | `evaluation-caches.ts` | CE (self; each cache on and off with `CE_CACHE_OFF`) | stdout |
| **Pool in a worker (browsers)** | `workers/nested-pool-browser-probe.mjs` | CE bundle in Chromium · Firefox · WebKit (needs a Playwright, `PLAYWRIGHT=`) | stdout |
| **Finite groups** | `run-group-theory.mjs finite` (`group-theory-finite.ts`) | CE (self; table validation, subgroup structure, automorphisms) | [Group methodology](group-theory.md); local JSON under `build/group-theory-benchmarks/` |
| **Matrix groups** | `run-group-theory.mjs matrix` (`group-theory-matrix.ts`) | CE (self; exact construction, actions, order, forms and lattices) | [Group methodology](group-theory.md); local JSON under `build/group-theory-benchmarks/` |
| **Finite polycyclic coordinates** | `run-group-theory.mjs polycyclic` (`group-theory-polycyclic.ts`) | CE (self; sequences, sections, coordinate round trips and actions) | [Group methodology](group-theory.md); local JSON under `build/group-theory-benchmarks/` |
| **Collected polycyclic presentations** | `run-group-theory.mjs presentation` (`group-theory-presentation.ts`) | CE (self; consistency validation and arithmetic without enumeration) | [Group methodology](group-theory.md); local JSON under `build/group-theory-benchmarks/` |
| **Group expression API** | `run-group-theory.mjs api` (`group-theory-api.ts`) | CE (self; fresh-engine loading, boxing and evaluation) | [Group methodology](group-theory.md); local JSON under `build/group-theory-benchmarks/` |

The first six are the **release baseline** (see below). Benchmark sources
worth adopting but not yet wired in (WolframMark, SageMath's tour of
benchmarks, …) are tracked in [`CANDIDATES.md`](./CANDIDATES.md). The capability harness
spawns each non-CE `(tool, case)` in its own timed subprocess, and measures all
three Compute Engine columns together in **one warm batch process** (see
*Measurement discipline* below); the audit harnesses run CE in-process and spawn
one batch subprocess per other tool.

### How Mathematica is driven

No case carries a native Wolfram dialect — every case carries structured
**MathJSON** (the `ce` input). A single translator,
[`runners/mathjson-to-wl.mjs`](./runners/mathjson-to-wl.mjs), maps MathJSON onto
Wolfram Language (`["Power","x",2]`→`x^2`, `["Ln",2]`→`Log[2]`), so a new case
gets Mathematica coverage automatically. Two runners consume it:

- [`runners/run_wolfram.mjs`](./runners/run_wolfram.mjs) — the **capability**
  benchmark: one `wolframscript` kernel per case (fine for ~40 cases).
- [`runners/run_wolfram_batch.mjs`](./runners/run_wolfram_batch.mjs) — the
  **audit family**: one kernel processes a whole task list (a kernel launch
  costs several seconds, and each audit harness has 20–50 cases). It emits the
  same JSON shape as the SymPy batch runners, so each harness grades Mathematica
  with the identical logic it uses for CE and SymPy.

Timing is measured **inside** the kernel (warm median, caches disabled so each
call does real work), so the multi-second start-up is excluded. **`wolframscript`
(a licensed Mathematica / Wolfram Engine) must be on `PATH`.** If it is absent or
unlicensed, every Mathematica cell degrades to `⚠️`/`⏱`/`—` and the rest of each
report is unaffected — nothing is vendored under `.competitors`.

---

## Release baseline

Before tagging a release, regenerate the committed baseline so the new release's
reports are measured against the **previous** one. Run, in order:

1. **Point the published column at the prior release.** Provision it (see
   *Capability benchmark → Running it*) and export `CE_PUBLISHED_VERSION=<prior>`
   (the release you are superseding). This is the only column that needs bumping.
2. **Build the production bundles** — `npm run build production`. The capability
   benchmark reads the minified `dist/` bundles (including `integration-rules` +
   `identities` for the `CE+R/F` column). The `audit/` harnesses run CE from
   **source** via `npx tsx` and need no build.
3. **Run the capability benchmark, then the three `audit/` harnesses:**
   ```bash
   python benchmarks/gen_cases.py         # only if cases.json changed
   node benchmarks/report.mjs             # → REPORT.md (+ results.json)
   node benchmarks/report_marketing.mjs   # → REPORT-marketing.md
   node benchmarks/report_changelog.mjs   # → CHANGELOG-TABLES.md (paste into CHANGELOG.md)
   python benchmarks/audit/gen.py && npx tsx benchmarks/audit/audit.ts   # → REPORT-audit.md
   npx tsx benchmarks/audit/wester.ts                                    # → REPORT-wester.md
   ./venv/bin/python3 benchmarks/audit/gen_solve.py && npx tsx benchmarks/audit/solve.ts  # → REPORT-solve.md
   ```
4. **Commit the five baseline reports:** `REPORT.md`, `REPORT-marketing.md`,
   `audit/REPORT-audit.md`, `audit/REPORT-wester.md`, `audit/REPORT-solve.md`
   (plus any `*cases.json` you regenerated). `results.json` and
   `CHANGELOG-TABLES.md` are gitignored and not part of the baseline.

All six harnesses now drive Mathematica, so the full baseline needs
`wolframscript` on `PATH` (it degrades gracefully if absent — the Mathematica
columns just read `⚠️`/`—`).

The kernel microbenchmarks (→ `big-decimal/BIGNUM-COMPARISON.md`) and the legacy
compilation benchmark are perf-investigation tools, refreshed on demand — not
part of the per-release baseline.

---

## Capability benchmark

The main report. It compares three Compute Engine configurations — the current
build, the current build with the experimental **Rubi + Fungrim** rules enabled,
and the last published release — **and** SymPy, math.js, NumPy and **Mathematica
(the Wolfram kernel)**, on **correctness/usefulness** and **performance**, across
four capabilities: arbitrary-precision numeric evaluation, simplification,
differentiation and antiderivation. Each category has a **core** tier (textbook)
and a **hard** tier (boundary-pushers chosen to separate the libraries and
exercise recently-fixed CE paths).

### What it produces

- **[`REPORT.md`](./REPORT.md)** — the full engineering report: a scoreboard,
  per-tier tables (CE current / CE+Rubi+Fungrim / CE published / SymPy / math.js
  / NumPy / Mathematica) where each cell combines correctness with median time, a
  current-vs-published diff, and a competitive-analysis matrix.
- **[`REPORT-marketing.md`](./REPORT-marketing.md)** — a short, curated product
  comparison for positioning: a capability matrix, only the cases that
  *differentiate* the tools, and a performance summary. It frames CE against the
  open-source field (SymPy, math.js, NumPy) and shows **Mathematica** as the
  commercial reference column. Generated by `report_marketing.mjs` from
  `results.json` (run `report.mjs` first).
- **`CHANGELOG-TABLES.md`** — two release-ready Markdown tables for pasting into
  the top-level `CHANGELOG.md` when a release lands meaningful gains:
  1. a 200-digit **numeric** table in absolute ms/op (lower is better), and
  2. a **symbolic** capability/speed table expressed as **× faster than
     Mathematica** (Mathematica is the `1×` baseline; higher is better) — see
     *The Mathematica baseline* below.

  Generated by `report_changelog.mjs` from `results.json` + the
  `changelog`-tagged cases (run `report.mjs` first). It prints to stdout as well;
  override the "current" column label with `CE_CURRENT_LABEL='CE 0.60.0'`.
- **`results.json`** — the raw, machine-readable results + verdicts (gitignored).

### How it fits together

| File | Role |
|---|---|
| `gen_cases.py` | Defines the cases (the four engineering categories — numeric / simplify / derivative / antiderivative — plus the changelog-only `cl-numeric` / `evaluate` / `solve` categories) and computes **independent reference values** with `mpmath`. Writes `cases.json`. |
| `cases.json` | Language-neutral suite: per-tool input expression + reference values. The single contract every runner reads. Curated highlight cases carry a `changelog` tag for `report_changelog.mjs`. |
| `runners/run_ce.mjs` | Ad-hoc single-case runner for one Compute Engine bundle (handy for debugging one cell). **Not used by `report.mjs`** — all three CE columns now come from the warm batch below, to keep them mutually comparable. |
| `runners/run_ce_rubi.mjs` | The **warm batch**: measures all three CE columns — `ce-current` (current bundle), `ce-pub` (`CE_PUBLISHED_BUNDLE`), and `ce-rubi` (`CE+R/F`, current bundle + the published `integration-rules`/Rubi + `identities`/Fungrim packs) — running **all** cases in **one long-lived, warmed process** so their per-call times are directly comparable. Emits one JSON line per `(engine, case)`. |
| `runners/run_mathjs.mjs` | Runs one case on math.js. |
| `runners/run_py.py` | Runs one case on SymPy or NumPy. |
| `runners/run_wolfram.mjs` | Runs one case on Mathematica: translates the structural `ce` MathJSON into Wolfram Language (via `mathjson-to-wl.mjs`) and drives the system `wolframscript` kernel. Times warm inside the kernel; no per-case `wolfram` input needed in `cases.json`. |
| `runners/mathjson-to-wl.mjs` | The shared MathJSON → Wolfram Language translator, used by every Wolfram runner here. |
| `report.mjs` | Orchestrates: spawns each `(tool, case)` in its own timed subprocess (plus the one-shot Rubi batch), scores results against the references, writes `REPORT.md` + `results.json`. Renders only the four engineering categories; the changelog-only categories still run and land in `results.json`. |
| `report_marketing.mjs` | Renders `REPORT-marketing.md` from `results.json`. |
| `report_changelog.mjs` | Renders the two CHANGELOG tables from `results.json` + the `changelog`-tagged cases. Writes `CHANGELOG-TABLES.md` (and stdout). |

Each runner emits a single line of JSON with the same shape, so the
orchestrator treats every tool uniformly. Running one case per process keeps a
hang or crash isolated to a single cell.

### Measurement discipline (why all CE columns are warm, in one process)

All three Compute Engine columns — `CE·cur`, `CE·<published>`, and `CE+R/F` —
are timed **warm-median, back-to-back in a single long-lived process**
(`run_ce_rubi.mjs`), the same protocol the SymPy and Wolfram runners use (warm
median, caches disabled / reset so each iteration does real work). This matters
because V8 tiers up its JIT (Ignition → Sparkplug → Maglev → TurboFan) only after
a code path has run many times: a fresh process that runs one case ~50× never
reaches the steady state a long-lived process reaches after 55 cases, so timing
each CE column in its own **cold** process — the previous topology, one
`run_ce.mjs` per `(bundle, case)` — reported the *same engine* 1.5–2× slower
than a warm one. That artifact made `CE·cur` appear slower than the
pack-loaded `CE+R/F` on pure numerics (impossible: loading Rubi/Fungrim rules
cannot speed up `ζ(3)`). Measuring every CE column in one warm process, after a
whole-suite warm-up pass that de-biases per-case JIT ordering, removes the
asymmetry: `CE·cur` vs `CE+R/F` is now a true rule-pack overhead (≈1× where no
rule fires) and `CE·cur` vs `CE·<published>` a true release-over-release delta.
The Python comparators need no such treatment (interpreted, no JIT tiering, so a
cold process is already at steady state) and Wolfram times warm inside its
kernel; **math.js** (also V8) is still measured cold-per-process — the one
remaining cross-tool warm-up asymmetry, which can make its numeric column read
slightly high.

### How correctness is judged

Every result is verified **numerically against the `mpmath` reference** — never
against another tool's output: numeric output is compared digit-by-digit;
simplify is sampled and must be value-equal *and* actually changed;
derivatives are sampled vs `f'(x)`; antiderivatives are checked by the definite
difference `F(b) − F(a)` (constant of integration cancels) vs `∫f`;
`evaluate` (limits, definite/improper integrals) must match the reference value
**and** return an exact symbolic form, not a bare float (a float is scored
*partial* — a numeric fallback, not an exact result); `solve` must return a real
root set that bijectively matches the reference real roots within tolerance.

### The Mathematica baseline

The CHANGELOG **symbolic** table is normalized so each cell is "**× faster than
Mathematica**" (`Mathematica_time ÷ engine_time`, higher is better; Mathematica
is `1×`). Mathematica is the natural reference because it is the capability
ceiling — it solves essentially every symbolic case — and because, versus the
last *release*, most of these cases are new CE capabilities (the release simply
fails), which would make a ratio-to-release table all `✓`/`—`. A `—` is a
fail / no result; `✓` marks a case an engine solves that Mathematica can't.
(The numeric CHANGELOG table and the per-category capability tables stay in
**absolute ms** — only the symbolic ratio table is baselined.)

### Running it

Prerequisites (installed in isolation, not into the project manifests):

```bash
# SymPy + mpmath into the local venv
source venv/bin/activate && pip install sympy mpmath numpy

# math.js into an isolated host
mkdir -p benchmarks/.competitors/mathjs-host
( cd benchmarks/.competitors/mathjs-host && npm init -y >/dev/null && npm install mathjs )

# the published Compute Engine release to compare against
( cd benchmarks/.competitors && npm pack @cortex-js/compute-engine@0.100.0 \
  && mkdir -p ce-0.100.0 && tar xzf cortex-js-compute-engine-0.100.0.tgz -C ce-0.100.0 --strip-components=1 )

# Mathematica: a licensed `wolframscript` on PATH (nothing is vendored)
wolframscript -version   # confirm it is available
```

The **current build** is read from `dist/esm-min/compute-engine.js`, so build it
first (`npm run build production`). Then:

```bash
python benchmarks/gen_cases.py        # regenerate cases.json (only if cases change)
node benchmarks/report.mjs            # run the suite, write REPORT.md + results.json
node benchmarks/report_marketing.mjs  # write REPORT-marketing.md (from results.json)
node benchmarks/report_changelog.mjs  # write CHANGELOG-TABLES.md (from results.json)
```

The `CE+R/F` column loads the published Rubi (`integration-rules`) and Fungrim
(`identities`) bundles, so `npm run build production` must have produced
`dist/esm-min/integration-rules.js` and `dist/esm-min/identities.js`. If the
load fails the orchestrator logs a warning and that column is dropped; the rest
of the report still builds.

### Configuration (env vars)

| Variable | Default | Purpose |
|---|---|---|
| `CE_CURRENT_BUNDLE` | `dist/esm-min/compute-engine.js` | Path to the "current build" ESM bundle. |
| `CE_PUBLISHED_VERSION` | `0.100.0` | Label for the published column. |
| `CE_PUBLISHED_BUNDLE` | `.competitors/ce-<version>/dist/esm-min/compute-engine.js` | Path to the published bundle. |
| `CE_CURRENT_LABEL` | `CE (current)` | Override the current column label in the CHANGELOG tables. |

---

## Operation audit — CE vs SymPy vs Mathematica (`audit/`)

A deeper companion to the capability benchmark: it goes **narrow on tools, broad
on operations** to **find where CE trails**. Each case runs on Compute Engine,
SymPy (the strongest open-source symbolic competitor), and **Mathematica (the
reference baseline)**, across factor / GCD / expand / simplify / derivative /
limit / indefinite & definite integration / solve / resultant. Three sources
feed it, each writing its own report:

| File | Role |
|---|---|
| `audit/gen.py` | Hand-authored cases + mpmath references → `audit/audit_cases.json`. |
| `audit/run_sympy.py` | SymPy side of the hand-authored audit. |
| `audit/audit.ts` | Orchestrator (`npx tsx`): runs CE in-process, spawns SymPy + Mathematica batches, grades all three identically → **`audit/REPORT-audit.md`**. "Where CE trails" is measured against the Mathematica baseline. |
| `audit/wester.ts` | Ingests the **Wester** suite (`benchmarks/wester/*.m`, Mathematica) via `scripts/rubi/wl-parser.ts`, auto-categorizes by parsed head, runs **base CE / CE+Rubi+Fungrim / SymPy / Mathematica** → **`audit/REPORT-wester.md`**. |
| `audit/run_sympy_wester.py` | SymPy side of the Wester run. |
| `audit/gen_solve.py` | Adapts SymPy's `test_solveset.py` (univariate) → `audit/solve_cases.json`, with SymPy's `solve()` outcome and vetted reference roots per case. |
| `audit/solve.ts` | The **univariate solving** benchmark: runs **base CE / CE+Fungrim solve templates / SymPy / Mathematica**, graded by a root-substitution oracle → **`audit/REPORT-solve.md`**. |
| `audit/gen_dsolve.py` | Defines the **ODE** corpus once as MathJSON (SymPy's `test_ode.py` classes + textbook ODEs), translates each to a SymPy ODE, runs `dsolve` (per-case timeout — some hang) and grades it by a numeric residual oracle → `audit/dsolve_cases.json`. |
| `audit/dsolve.ts` | The **ODE-solving** benchmark: runs CE `DSolve` from source and grades it by a **substitute-back residual oracle** (explicit `y=f(x)`; implicit `F(x,y)=C` via the first-integral identity `y′=−F_x/F_y`; initial/boundary conditions) → **`audit/REPORT-dsolve.md`**. CE’s inert-rather-than-wrong contract is scored honestly: `unsupported` (expected inert) is separated from `gap` (should have solved). SymPy is the comparator (graded by the mirror oracle in `gen_dsolve.py`); Mathematica is not yet wired in. |
| `audit/bondarenko.ts` | The **Bondarenko** integration set: loads the 35 vendored problems (`benchmarks/bondarenko/`) via `scripts/rubi/load-tests.ts` and runs each indefinite integral on **base CE / CE+Rubi+Fungrim / SymPy / Mathematica**, graded by the invariant `d/dx(F) ≈ f` → **`audit/REPORT-bondarenko.md`**. Uses the same SymPy (`run_sympy_wester.py`) and Wolfram (`run_wolfram_batch.mjs`) batch runners as the Wester harness. |
| `benchmarks/bondarenko/` | The vendored data: Vladimir Bondarenko's 35 integration problems (`bondarenko-problems.m`), an independent test set from the Rubi MathematicaSyntaxTestSuite (**MIT**). |
| `audit/integration-families.ts` | The **exact definite-integration families**: runs the case tables of `test/compute-engine/fixtures/` (`competition-exact.ts`, `integration-families.ts`, `integration-composed.ts`) on **base CE / CE+Rubi**, in both orientations of the bounds where the case table asks for it, graded against each case's exact reference to 40 digits → **`audit/REPORT-integration-families.md`**. Runs from source; about 20 s. |

The Mathematica side of all three is driven through the shared
[`runners/run_wolfram_batch.mjs`](./runners/run_wolfram_batch.mjs) (one kernel
per harness). For `solve.ts`, Mathematica runs `Solve[expr == 0, x]` live, and
periodic / transcendental answers returned as parametric families
(`ConditionalExpression[… + 2πi·C[1], …]`) are reduced to their principal member
so a concrete sample root can be graded — the soundness check (`|residual| <
1e-6`) still guards every root.

```bash
python benchmarks/audit/gen.py && npx tsx benchmarks/audit/audit.ts   # hand-authored audit
npx tsx benchmarks/audit/wester.ts                                     # Wester audit
./venv/bin/python3 benchmarks/audit/gen_solve.py && npx tsx benchmarks/audit/solve.ts  # univariate solving
./venv/bin/python3 benchmarks/audit/gen_dsolve.py && npx tsx benchmarks/audit/dsolve.ts  # ODE solving
npx tsx benchmarks/audit/bondarenko.ts                                 # Bondarenko integration set
npx tsx benchmarks/audit/integration-families.ts                       # exact definite-integration families
```

**Grading** is by operation invariant, so no reference answers are needed:
factor/expand/simplify must be value-equal to the input; indefinite ∫ must
satisfy `d/dx(result) ≈ integrand`; derivatives ≈ central difference; GCD must
equal the true gcd. Expand cases may be **multivariate** (`verify.vars` +
tuple sample points, substituted across all three runners at once — cases
E4–E7, from SymPy's `bench_expand.py` and the `(a+b)^n` scaling series) or
**constant complex powers** graded by mantissa/exponent of the exact
components (`verify.kind: "mantexp"`, cases E8–E9 — the values exceed float64
range, so they can't be sampled as floats). Limits and definite integrals have no cheap reliable numeric
oracle, so for those *correct = the tool returned a finite value*, with CE-vs-SymPy
disagreements flagged separately (`≠` in `REPORT-wester.md`). A `Factor` form
check additionally flags value-correct-but-malformed results (e.g. `√x`/`|x|`).
All three tools (CE, SymPy, Mathematica) are graded by the **identical** logic in
each harness.

The **solving** benchmark (`solve.ts`) is the exception that does use curated
references: each returned root must be **sound** (substituted into the residual
it gives `≈ 0`), and a `finite` solution set must also be **complete** (cover
the reference root set), while an `infinite` (periodic trig) set asks only for
one sound root — so CE is not penalized for declining to enumerate an unbounded
root set (the artifact the Wester `Solve` grading suffered from).

The Wester files are GPL (Michael Wester's CAS-review suite); `benchmarks/wester/`
holds the Mathematica form (parseable by `wl-parser`). The Maxima variant in
`benchmarks/wester_problems/` is **not** used (no parser, stateful format).
Heads covered: factor, expand, simplify, derivative, limit, indefinite &
definite integration, `Solve` and `Resultant`. (`PolynomialGCD` problems in the
Wester files reference stateful symbols / are multivariate, so they're skipped
here — polynomial GCD is covered concretely by the hand-authored `audit.ts`.)

The Bondarenko problems are **MIT** (Vladimir Bondarenko's independent test set
from the Rubi MathematicaSyntaxTestSuite); `benchmarks/bondarenko/` holds a
verbatim copy of the Wolfram-Language source (parseable by `load-tests.ts`).
Unlike the release-baseline harnesses, `bondarenko.ts` is an **on-demand
integration-depth probe** (like `dsolve.ts`) — run it when investigating the
indefinite-∫ gap, not on every release.

`integration-families.ts` holds the sweeps over the case tables of the guarded
definite-integration families. They were part of the test suite, but took
minutes on the continuous-integration runners, so the test suite keeps only the
guard tests of these families (decline conditions, routing order, the Rubi
helpers) and this harness runs the sweeps. Run it before a release and after any
change to the integration code. It exits with code 1 when a result disagrees
with its reference. It also lists the exact results that `simplify()` cannot
reduce to the reference: those are simplification gaps, not integration errors.

---

## Ackermann (`ackermann.ts`)

Run `npx tsx benchmarks/ackermann.ts` on Node 26. The script checks results
before timing the exact kernel, compiled JavaScript in bigint mode and fresh
interpreter expressions. It prints the engine precision, two warmups and the
median of seven rounds in nanoseconds per call. Setup, compilation and decimal
formatting are outside the loop.

The small workload cycles through A(3,2), A(3,3) and A(3,4) with the recursive
definition as a reference. For A(4,2), compare the single first call, a fresh
shift and subtraction, and repeated calls that reuse the immutable integer.
The over-limit workload checks three different contracts. The kernel declines
the integer, compiled code gives NaN, and the interpreter builds a symbolic
answer. Only the interpreter timings include building that expression.

## Kernel microbenchmarks (`big-decimal/`)

Narrow experiments on the arbitrary-precision `src/big-decimal/` core itself
(not the whole CE pipeline) — they measure a component, not a user-facing
capability:

- `node benchmarks/big-decimal/decimal-kernels.mjs` compares the working
  tree with `BASELINE` (default `c19fb710c`) on Node and the macOS JSC shell.
  Run at the repository root under the box lock. It needs Python 3 and
  mpmath. Pass digit counts to override the 21–5,000 sweep or use
  `--check 21 5000` for a reference check without timing. Each precision
  runs in a fresh process per engine. Standard output is JSON with public
  and kernel medians in µs, sample counts, individual samples and load.
  Above 5,000 digits the sweep covers only square root and logarithm.
  Use `--ln` for logarithm alone. At 10,000 digits and above this mode
  warms for four calls and rotates the input over nine single-call samples.
  See [the kernel measurements](big-decimal/DECIMAL-KERNELS.md) and the
  [variable precision and bit-burst follow-up](big-decimal/VARIABLE-PRECISION.md).
- `node --import tsx benchmarks/big-decimal/special-function-layers.ts` times
  `Zeta(1.2)`, `Zeta(3)`, and `Gamma(1/3)` at 50, 200, and 1,000 digits. It
  reports median milliseconds for the direct kernel, repeated `.N()` on
  one expression, `.N()` on a fresh preboxed expression, and boxing plus
  `.N()`. Each route uses a warm engine and checks the numerical result.
- `kernel-base2-experiment.ts` — base-2 vs base-10 fixed-point transcendental
  kernel A/B (ROADMAP item 17.1); self-verifies bit-identical output against a
  high-precision `BigDecimal` reference, then prints kernel-only and end-to-end
  speedup tables. Run with `npx tsx`.
- `cell.mjs` (a CE bundle) + `cell.py` (SymPy / mpmath) — time **one**
  `(op, precision)` per process. Driven in a fresh-process-per-cell loop they
  feed **[`BIGNUM-COMPARISON.md`](./big-decimal/BIGNUM-COMPARISON.md)**, the
  honest internal CE-vs-published-vs-SymPy-vs-mpmath report (where the bignum core
  leads and where it trails — pointing at ROADMAP item 17 follow-ups). The
  per-cell method avoids the cross-precision constant-cache thrash that a single
  multi-precision process suffers. Reproduce steps are in that file.
- `bignum-compare.mjs` / `bignum-compare.py` — the quicker whole-table variant
  (one process); convenient but its `exp`/`ln` cells are inflated by that cache
  thrash, so prefer `cell.*` for reportable numbers.
- `ops-bench.mjs` (CE bundle) + `ops-bench.py` (mpmath) + `run-ops.mjs` (driver)
  — the **primitive-operation** microbench: per-op cost (ns/op) of `add`/`sub`/
  `mul`/`div`/`sqrt`/`round`/`normalize`/`cmp` plus composite consumers
  (`ln`/`exp`/`cos`/Apéry ζ(3)) at 21/50/100/200/500 digits, comparing CE HEAD
  vs published 0.100.0 vs mpmath. Where the transcendental tables measure whole
  kernels, this isolates the primitives whose wins propagate to every kernel
  (e.g. the `div` normalize-skip). One command: `node
  big-decimal/run-ops.mjs` (writes `ops-results.json` + the Markdown tables that
  feed `BIGNUM-COMPARISON.md`'s "Primitive operations" section).

---

## Engine-configuration microbenchmark (`effects-registration.ts`)

A **self-comparison** harness (no other CAS involved): it measures what a host
pays to *configure* an engine the way a notebook or document manager does,
rather than what one expression costs on a fresh engine. That distinction
matters — the convert-time regressions hosts report have repeatedly had **no
bare reduction**: they appear only once ~100 interdependent user functions are
registered `declare(name, { signature })` + `assign(name, lambda)`, with call
chains several levels deep, and rows that compose them.

Four phases, warm median over N rounds:

| Phase | What it measures |
|---|---|
| registration | `declare` + `assign` of `FNS` interdependent functions |
| composition rows | re-parsing + `.type` + `.isPure` of rows applying them |
| WithRandomSeed rows | seeded-random rows wrapping user-function applications |
| re-registration | the document lifecycle: `popScope`/`pushScope` + register again |

plus a **box microloop canary** (the ≈0.02 ms/iter plain-boxing baseline from
the performance review), so a generic boxing regression can be told apart from
one in a specific subsystem.

```bash
npx tsx benchmarks/effects-registration.ts          # defaults: 7 rounds, 120 fns, 40 rows
ROUNDS=5 FNS=240 ROWS=60 npx tsx benchmarks/effects-registration.ts
```

Registration should scale **near-linearly** in `FNS`; a quadratic reading there
(≈4× per doubling) means some per-node query is re-deriving a whole dependency
chain — the shape of the 0.100.0 convert-time regression.

---

## Overload-resolution microbenchmark (`overload-resolution.ts`)

A **self-comparison** harness: the per-call cost of applying an operator whose
signature is an overload set, across arm counts (2/4/8) × operand categories
(exact, subtype, inferred-narrowing, generic, rejected), plus a
single-signature control and a plain-boxing canary. Median of `RUNS` runs of
`ITERS` calls each, µs/call. It is the microbenchmark half of the phase-2c
perf gate in `docs/TYPE-SYSTEM.md` (trial-based
overload resolution: per-call ≤ 2× the write-free-filter baseline; the
canonicalization corpus — `effects-registration.ts` — ≤ 3% median). To
compare against a committed baseline, run it in a worktree of the baseline
commit (symlink `node_modules`, copy this file in) in the SAME machine
session — cross-session absolute numbers vary by ~3×.

```bash
npx tsx benchmarks/overload-resolution.ts          # RUNS=5 ITERS=2000
RUNS=7 ITERS=5000 npx tsx benchmarks/overload-resolution.ts
```

---

## Symbolic limits

Run `npx tsx benchmarks/symbolic-limits.ts --smoke` at the repository root.
The first two controls give 1 and an unevaluated two-sided pole. The other
two exercise cancellation and a quotient of logarithms.

For a comparison, hold the box lock and run
`npx tsx benchmarks/symbolic-limits.ts > limits.json` on each revision,
using the same harness and input. Each run starts a fresh engine. The 335
fixed cases include the three audit limits and the CE-3876 review examples
in their original order, including repeats. Each row gives the LaTeX body
(or MathJSON array), point and direction. The runner adds 660 powers and
324 quotients, with braces around multi-digit exponents.

Compare the rows in order, including their inputs. A null value means
the symbolic limit stayed unevaluated. Check changed values independently:
a new answer can be wrong, and a two-sided limit may not exist. Times in
milliseconds include parsing, evaluation and formatting in a single pass
without warmup. Engine initialization and JSON output are excluded. Repeat
in separate processes to check timing variation.

## Definition lookup after a redeclaration

Run `node --import tsx benchmarks/definition-lookup.mjs <baseline-checkout>`
under the box lock. Use a baseline that includes CE-4249. Add `--smoke` to
check results without reporting times. Each checkout runs in its own process.
The processes alternate for nine warmups and 21 measured rounds per case.
The output gives median milliseconds for four million definition reads and
1,000 assignments and evaluations of `x² + 3x + 2` with alternating inputs.
Compare checkouts within each case. The first case starts with fresh engines,
the second replaces a function in another engine, and the third replaces
one in the engine being measured.

## Caches of evaluated values (`evaluation-caches.ts`)

A **self-comparison** harness: twelve workloads, each aimed at one or more of
the engine's caches of evaluated values (the memo of shared subexpressions,
the application memo, the element, facet and lazy value memos, the sequence
terms, the stored values, the `Limit` probes, the `Map` compile cache, the
approximations of the comparisons, the factor memo, and the type and sign
caches). Each workload prints the median and the range of `RUNS` runs after
one warm-up run, and a digest of its results.

The environment variable `CE_CACHE_OFF` turns off the look-up of the caches
it names (a comma-separated list of the names in `CACHE_SWITCHES`,
`src/common/cache-switches.ts`, or `all`); it is read once when the engine
loads. Run one Node process with every cache on and one per setting: the
ratio of the medians is what the hits of that cache save on each workload. A
digest that differs from the run with every cache on means that the setting
changed a result. The script refuses an unknown switch name.

```bash
npx tsx benchmarks/evaluation-caches.ts                       # RUNS=5
ONLY=shared-max-22,sequence npx tsx benchmarks/evaluation-caches.ts
CE_CACHE_OFF=appmemo npx tsx benchmarks/evaluation-caches.ts
```

Hold the box lock for a timing run. With all the caches off, some workloads
take minutes (`shared-max-22`). With `type` off, the type of a recursive
function is computed again at each level of the recursion, which is
exponential: `tycho-evaluate`, `shared-max-22` and `type-reads` do not
finish in minutes, and the script skips them with a note. The digest is
computed outside the timed part, and serializes each element of a finite
collection (`toString()` shows only a preview). A result that is not valid
stops its workload with an error and no digest; the `map-compile` workload
also checks that its element function was compiled. The design that these measurements serve, and the first results,
are in `docs/plans/2026-10-30-evaluation-cache-architecture.md` (section
3.3). The Tycho document benchmarks (`tycho-document-open/evaluate.ts` and
`rebind.ts`) complete the measurement of a change to these caches.

---

## Compilation benchmark (legacy)

`numeric-evaluation.ts` times interpreted CE evaluation, and a test times the
compiled JavaScript of the same expressions:

```bash
npm run test compute-engine/compile-performance
```

## Document code-generation microbenchmarks

`codegen-samples.mjs` compares generated JavaScript runners from two source
checkouts. It verifies numeric agreement, warms both implementations, alternates
measurement order, and reports median nanoseconds per call. Cases cover small
powers, exponentials, repeated trigonometry, range comprehensions, calls
whose arguments are loop counters, and records (a field read in a loop, a
named tuple input, a record result, a field of a carried length read in a
loop). A checkout that declines a case with an `alternative` runs that
expression instead, the same values with no record; the result then lists
`alternatives`. Hold the shared-box lock and run without competing tests;
these timings do not measure GPU execution.

```bash
node --import tsx benchmarks/codegen-samples.mjs /path/to/baseline /path/to/candidate
```

## Frame preparation

[Frame motion](frame/README.md) compares ordinary JS with an experimental
split of optimized IR on six Tycho documents. Run the controls with
`node --import tsx benchmarks/frame/check.mjs`. The document capture and
timings require the shared lock.

Run `node benchmarks/frame/capture.mjs --broadcast` under the same lock
to compare the public synchronous API with and without `frameInputs`.

[Placement study](frame/PLACEMENT.md) compares stock loop motion with a
local consumer of frame dependencies before and after optimization. Run
`node --import tsx benchmarks/frame/placement.mjs check` for the controls.

[LICM policy study](licm/README.md) compares complete optimization pipelines
and experiments with summaries for large helpers. Under the box lock run
`node --import tsx benchmarks/licm/driver.mjs check` for the controls.

[Surviving helper calls](licm/SITES.md) screens optimized Epsil application
and Tycho Showcase programs for repeated math. Run the structural controls
with `node --import tsx benchmarks/licm/sites-check.mjs`.

[Tycho kernel lifetimes](licm/LIFETIME.md) counts compiled calls across
3-D slider updates, playback, formula edits and document reopens. Under
the shared lock run `node benchmarks/licm/lifetime.mjs --check` for the
slider controls or omit `--check` for the full replay.

## Numeric selection fusion

`numeric-selection.mjs` compares the 200² Game of Life rule between two source
checkouts. It checks every output cell, warms each runner, and alternates nine
measurement rounds. Controls include a plain array with a fresh output and a
typed array with a reused output. Binary and real-valued boards are measured
separately. These are compiled-kernel timings; they exclude boxing and rendering.
Use `--check` for numerical verification without a timing claim. For timings,
hold the shared-box lock and verify that competing tests are absent.

```sh
node --import tsx benchmarks/numeric-selection.mjs BASELINE_ROOT CANDIDATE_ROOT --check
node --import tsx benchmarks/numeric-selection.mjs BASELINE_ROOT CANDIDATE_ROOT
```

## JavaScript compiler kernels

`compiler-kernels.mjs` compares two source checkouts on Cartesian grids,
paired samples, dense products and list consumers. Run it with the Life
benchmark above under the shared box lock, without competing tests.
Add `--check` to verify both checkouts against direct JavaScript calculations
without timing. Both roots need dependencies installed.

```bash
node --import tsx benchmarks/compiler-kernels.mjs BASELINE_ROOT CANDIDATE_ROOT
```

The harness uses JavaScript numbers, three warmup rounds and nine measured
rounds with alternating order. `before` and `after` are median microseconds
per public call. The ratio is baseline time divided by candidate time.
Grid and paired calls reuse output buffers. Products and list results
include allocation. Compilation and the first call are outside timing.
`chars` counts the emitted code and one-time preamble, excluding any loop
generated later for a grid. The paired samples, small products and rotated
neighbors serve as controls.

## Epsil tridiagonal and heat solvers

[The PDE benchmark](pde/README.md) compares compiled and handwritten JS,
including allocation, scratch reuse, loop fusion, recurrence and output copy
experiments. Each call takes ordinary arrays and returns a fresh list. Run from the repository
root. The timing modes require the box lock.
The driver uses Node and, when installed, the macOS JavaScriptCore shell.

```sh
node benchmarks/pde/driver.mjs --check
node benchmarks/pde/driver.mjs --dump
node benchmarks/pde/driver.mjs --baseline
node benchmarks/pde/driver.mjs --copies
node benchmarks/pde/driver.mjs --scratch
node benchmarks/pde/driver.mjs --guards
node benchmarks/pde/driver.mjs
```

The [allocation and state-event controls](pde/README.md#checks-and-state-events)
use separate bundles for each omission. Run them under the same lock as
the baseline. They assume the fixed inputs and a host without hooks.

## Tycho CPU heatmap sampling

Run from the CE root with a trusted Tycho checkout (`TYCHO`, default
`~/dev/tycho`) and the shared box lock. Use a quiet machine for timings.
The harness bundles Tycho's Showcase resolver and adaptive sampler against
local CE sources. It never runs the audit CLI or edits Tycho.

```sh
node benchmarks/tycho-heatmaps.mjs --check
node benchmarks/tycho-heatmaps.mjs
```

Compare the resolved scalar CPU evaluator with a prototype that calls the
same row's synchronous batch. Both construct the adaptive axes. The batch
also copies the centers into typed arrays, allocates an output, checks
four scalar probes and creates row views. `bufferBytes` counts these typed
payloads only. Check every cell and boundary on two grids and compare the
sine/cosine and two-hill controls with their formulas. Rows without a batch
have no grid timings.

Times are in milliseconds. `auditMs` covers one instrumented document
setup and resolution, including the first series' JavaScript calls in
`compileMs`. Each grid lists the first observed scalar and batch calls
in that order. Three calls per route set the repetition count. After three
warmup rounds the harness reports medians of ten alternating pairs.
The larger grid reuses the compiled reader. The ratio divides scalar time
by batch time. `--frame` additionally requests `frameInputs` on supported
checkouts. The result describes CPU sampling at initial document values.
A shader-capable row can bypass this path. No drawing, scheduling, workers,
GPU execution or WASM is timed.

## Evaluation lifetimes (`evaluation-lifetimes.mjs`)

Use this paired interpreter harness for ordinary calls with distinct arguments,
repeated evaluation, dictionaries, immediately consumed lazy maps, repeated evaluation of four nested
maps, and escaping closures and views. It sets `jit = 'off'` to exclude implicit
compilation. Setup is untimed. First calls use fresh engines; warm batches follow
ten warmup calls on each engine. Assertions check mathematical results, including
all cells of every retained escaping view, outside timed sections. Warm batches
retain their results intentionally: compare equal batch sizes. The boxing control
separates call construction from the ordinary boxing-plus-evaluation workload. The first-call median is
not process startup latency: the module and runtime can already be warm.

Hold the box lock and verify CPU activity before timing. Run sequentially in
alternating order against detached worktrees with the same dependencies:

```sh
RUNS=9 ITERATIONS=200 node --expose-gc --import tsx benchmarks/evaluation-lifetimes.mjs /tmp/wt-before
RUNS=9 ITERATIONS=200 node --expose-gc --import tsx benchmarks/evaluation-lifetimes.mjs /tmp/wt-after
```

Each JSON line reports first-call and warm per-call milliseconds (median and
range), three separate retained-heap samples while holding unconsumed results and after
validation and release (including engine caches),
and inspector allocation sampling at a 32 KiB interval including collected
objects, with sample counts and estimated bytes per call. Allocation sampling
uses at least 200 calls. GC samples yield to a new event-loop job so WeakRef
targets can be collected. Heap deltas can be negative because GC reclaims unrelated engine/JIT
state; neither these deltas nor allocation samples establish a leak. Repeat
memory samples in fresh processes before interpreting differences. The constant
control measures harness overhead. Compare only medians from repeated alternating process pairs. Smaller changes need repeated paired runs;
ordinary Jest timing thresholds are not a substitute for that comparison.

### November 3 review measurements

Raw process results and measurement conditions are in
[`evaluation-lifetimes-2026-11-03.json`](evaluation-lifetimes-2026-11-03.json).
Apple M5 Max (18 cores), Node 26.13.0, source via tsx, machine precision,
`jit = 'off'`; nine fresh-engine trials per process, ten warmup calls, 200
calls per warm batch. Setup and validation are untimed. First-call figures
are fresh-engine calls within a loaded process, not module startup.

The table compares `17ba3b407` (immediately before `5029c5d77`) with
`ada1705cb` plus comment-only source edits. It uses three accepted processes
per tree, taking the median of their nine-trial medians. Each process was
monitored throughout; typecheck overlaps were excluded and retried. No test
workers or CPU-bound browser renderers were active in accepted runs. Ordinary
desktop/esbuild activity remained. Both trees passed every mathematical check,
including every cell of every escaped view and activation isolation after
all calls completed. The constant control stayed near 0.0002 ms warm.

| Workload | First call ms, before → after | Warm ms/call, before → after | Warm change |
| --- | ---: | ---: | ---: |
| boxing | 0.046 → 0.049 | 0.0031 → 0.0032 | +4% |
| ordinary | 0.247 → 0.242 | 0.0333 → 0.0370 | +11% |
| repeated | 0.109 → 0.105 | 0.0132 → 0.0138 | +4% |
| dictionary | 0.126 → 0.153 | 0.0173 → 0.0189 | +9% |
| consumed | 2.346 → 2.412 | 1.1009 → 1.0942 | -1% |
| nested | 4.124 → 4.295 | 0.1805 → 0.1813 | +0% |
| closure | 0.744 → 0.839 | 0.1152 → 0.1284 | +11% |
| view | 1.120 → 1.305 | 0.2308 → 0.2364 | +2% |

The broader October 27 checkpoint (`f5d991902`, two accepted processes) has
ordinary calls at 0.0329 ms warm and closures at 0.1039 ms, versus 0.0370 and
0.1284 ms at current HEAD: about 12% and 24% slower. The November 1 checkpoint
(`2bc8bf007`, two accepted processes) already has ordinary calls at 0.0364 ms
and closures at 0.1278 ms. This localizes most of these costs to the earlier
part of the interval; it does not assign them to a single commit. First-call
ranges are substantially wider than warm ranges; do not read their point
estimates as evidence of small regressions. These are representative programs,
not a corpus-wide score. The nested case repeats one four-Map expression;
its warm result includes the evaluation caches it exercises.

Allocation samples support a real cost increase on some routes: ordinary calls
use about 41 → 47 KiB/call, closures 155 → 176 KiB/call, repeated nested maps
201 → 227 KiB/call, and consumed maps 1864 → 1966 KiB/call. These are statistical
allocation estimates at a 32 KiB sampling interval, not exact allocation counts.
Escaping views are about 301 → 296 KiB/call and do not show the same increase.

Holding 200 unconsumed closures uses about 824 → 923 KiB above the warmed
baseline; holding 200 views uses 1198 → 1512 KiB. After validation and release,
the corresponding deltas are about 813 → 100 KiB and 8054 → 160 KiB. Validation
invokes closures and drains views, populating caches: these readings describe
that whole lifecycle and do not establish leaks or prove which reference kept
an object alive. Memory savings after release coexist with higher held-result
costs.

The nested-Fold fixture of issue #487 provides a counterweight to the small-call
costs. After one distinct warmup input, the next input records exactly 3089 type
generation misses before and 159 after, repeated fourteen times per tree, with
an independent row-insertion oracle. A typechecker overlapped the timing probe,
so its elapsed times are excluded. The work-count benefit supports keeping the
static type view; the regression test's miss budget is tightened from <250 to
≤170 to catch gradual invalidation drift. The dictionary test now counts exact
leaf evaluations at several DAG depths rather than relying only on a timeout.

Review choices: retain the store guards, static binding view and escaping-frame
rules. The measurements do not support removing these correctness mechanisms.
No runtime refactoring is included. Separate, measured follow-ups could target
parameter-by-parameter result scans, repeated context-transfer walks, and stack
copies on each lazy iterator step. Combining them would require preserving DAG
sharing, binder identity, escape boundaries, async isolation and iterator cleanup.
Likewise, reducing a captured frame to referenced bindings is a lifetime-design
change, not a comment cleanup. Existing timing tests primarily catch catastrophic
slowdowns; exact work-count tests catch particular mechanisms, while this paired
harness supplies a repeatable baseline for smaller drift. Automated trend tracking
across quiet runs would be a separate task.

## Scalar arithmetic (`scalar-arithmetic.mjs`)

Separates preboxed evaluation, assignment and boxing for a plain sum,
multiply-add, rational and transcendental arithmetic, plus a pure function
wrapper and a shared expression DAG. Each exact/numeric
case runs with unchanged, relevant-write and unrelated-write inputs. Fresh-engine
calls share a loaded runtime; they are not process startup. Validation is outside
the timers. Relevant writes use unique values after warmup. Hold the box lock and
monitor CPU use; reject overlapping heavy checks.

```sh
ENTRY=dist/esm-min/core.js RUNS=5 ITERATIONS=400 node --expose-gc benchmarks/scalar-arithmetic.mjs /tmp/wt
MODE=counts ENTRY=dist/esm-min/core.js ITERATIONS=200 node --expose-gc benchmarks/scalar-arithmetic.mjs /tmp/wt
MODE=profile ENTRY=dist/esm-min/core.js ONLY=muladd/exact/unchanged node --expose-gc benchmarks/scalar-arithmetic.mjs /tmp/wt
```

Build each comparator with `npm run build -- production` first. Source runs use
`node --expose-gc --import tsx`, with default `ENTRY=src/core.ts`. The loader and
assertions affect source profiles; keep them separate from production. Profile
mode samples CPU for at least `PROFILE_MS=1500` milliseconds, requires 1000 CPU
samples, and separately samples allocations over 1000 calls at a 32 KiB interval.
Reactive profiles include assignment; uninstrumented timings separate it.
`ONLY` accepts comma-separated full ids and refuses unknown selectors.

The findings and recommendations are in
[`evaluation-cache-architecture`, section 11](../docs/plans/2026-10-30-evaluation-cache-architecture.md#11-scalar-arithmetic-profile-2026-11-03).
Accepted observations are in
[`scalar-arithmetic-2026-11-03.json`](scalar-arithmetic-2026-11-03.json).


The boxing follow-up uses diagnostic, core-only bundles. Build both variants with
`node benchmarks/boxing-build.mjs /tmp/wt`. The uninstrumented bundle is
`dist/boxing-profile/core.js`; constructor probes are in
`dist/boxing-counts/core.js`. Build flags match production minification, but the
entry layout differs from the shipped multi-entry build. Compare like with like.

```sh
MODE=construction ENTRY=dist/boxing-counts/core.js ITERATIONS=200 node --expose-gc benchmarks/scalar-arithmetic.mjs /tmp/wt
MODE=boxing-cost ENTRY=dist/boxing-profile/core.js RUNS=7 ITERATIONS=4000 node --expose-gc benchmarks/scalar-arithmetic.mjs /tmp/wt
MODE=profile PROFILE_PHASE=boxing ENTRY=dist/boxing-profile/core.js ONLY=muladd/exact/unchanged node --expose-gc benchmarks/scalar-arithmetic.mjs /tmp/wt
```

Construction mode reports first-call counts separately from warm evaluation,
assignment and input boxing, with exact raw-constructor controls. Counts measure
constructor invocations, not physical allocations. Base-class counts overlap
subclass counts; operator breakdowns overlap the function total. Missing keys mean
zero. Instrumented bundles are refused by timing and profile modes. Bundle
manifests check the source revision, tracked source diff and entry hash.

Boxing-cost mode retains each batch and verifies distinct instances, using
separate loops for raw non-canonical function construction, raw number construction
and canonical input boxing. It measures a different lifetime from the discarded
input-boxing phase in ordinary timing mode. Boxing CPU profiles accept only exact,
unchanged selectors; they exclude assignment. Evaluation profiles include it for
reactive cases. See evaluation-cache architecture §12 and
`boxing-construction-2026-11-03.json` for the follow-up evidence and limits.


The `sum` case isolates addition after assigned symbols become number literals.
The `dag` case wraps the multiply-add in twenty `Max(r, r)` levels, sharing the
same child object at each level. Its mathematical value is the multiply-add's;
its 2^20 paths check that shared-node evaluation remains bounded. Its boxing
phase includes building the twenty wrappers, so compare its timings only with
the same case. Both cases use the existing first/warm, write and numeric modes.

The rejected all-number dispatch experiment and its production measurements are
in `scalar-add-dispatch-2026-11-03.json` and evaluation-cache architecture §13.
The archive includes the experiment patch; it is not an optimization in the
current engine.

## Shared-expression traversal

The harness `shared-traversal.mjs` loaded modules of the compilers that 0.194.0
removed, and was deleted with them. Its measurements remain in
`shared-traversal-2026-11-03.json` and
`../docs/plans/2026-11-03-shared-traversal-review.md`.

## Compilation cost (`compilation-cost.mjs`)

Measures compilation through the public API, with setup, boxing and result
validation outside the timers. First calls use fresh engines in a loaded
process; they exclude module startup. Each trial then warms the same expression
five times and compiles it repeatedly with a fresh target per call. The default
is seven trials of twenty warm calls. Explicit `strict` and `complex` modes
keep behavior comparable across releases whose default mode changed.

Cases include an identity control, plotting, an assigned slider mapped through
`vars`, real and complex radicals, a folded complex constant, a list callback,
a point input, shared expression objects (open and closed complex graphs),
shared function definitions, and GLSL emission. JavaScript values are checked
against independent mathematical oracles at several inputs; shaders are checked for successful emission, not
executed. Shared-node fixtures assert operand identity. `--check` records
source digests; `MODE=counts` counts calls through the engine instance
method `lookupDefinition`, with validation outside each count. Module-local
lookup functions bypass it, so it is a work proxy rather than a total count
of engine lookups. Counts mode never reports timings or allocations.

```sh
node --import tsx benchmarks/compilation-cost.mjs CHECKOUT --check
MODE=counts node --import tsx benchmarks/compilation-cost.mjs CHECKOUT
RUNS=7 ITERATIONS=20 node --expose-gc --import tsx benchmarks/compilation-cost.mjs CHECKOUT
```

`ONLY` accepts comma-separated case identifiers and refuses unknown names.
Hold the box lock for timings and monitor competing CPU activity throughout.
Run comparator processes sequentially in alternating order, using the same
Node version, source loader and dependencies. Compare repeated process medians;
a single process's first call is sensitive to JIT and GC history. Warm compilation
timings are separate from the execution speed of the generated runner.

### November 3 and 4 review measurements

The observations, accepted process medians, excluded attempts, CPU-conflict
summaries and exact measured cleanup patch are in
[`compilation-cost-2026-11-03.json`](compilation-cost-2026-11-03.json).
Apple M5 Max, 18 cores, Node 26.13.0, source loaded through tsx, common
`node_modules`, machine precision. The published 0.178.0 comparator uses npm's
`gitHead`, `ca6304756`; all cases request an explicit mode. No production-bundle,
module-startup or generated-kernel execution timings are claimed.

Accepted results use three processes per revision and workload. Each process
uses five fresh-engine trials; each trial has five warmup compilations and
five timed warm compilations. The table takes the median of the three process
medians. Setup, GC and mathematical checks are untimed. Processes alternate
revision order. CPU activity is sampled every 0.5 seconds; overlapping CLI
checks or another observed process at 70% CPU or more exclude the process.
Ordinary desktop activity remains. The initial monitor also matched idle
language servers; those attempts are excluded. Broad-process reruns were
contended, so the accepted comparison uses shorter, individual workloads.

```sh
RUNS=5 ITERATIONS=5 ONLY=plot node --expose-gc --import tsx benchmarks/compilation-cost.mjs CHECKOUT
RUNS=5 ITERATIONS=5 ONLY=shared-functions-7 node --expose-gc --import tsx benchmarks/compilation-cost.mjs CHECKOUT
```

First means the first compilation on each fresh engine in an already loaded
process. Warm means repeated compilation of that same boxed expression, with a
new target on every call. The shared-function graph has eight definitions:
`f_0(t) = t + 1`, `f_n(t) = f_(n-1)(t) + f_(n-1)(2t)`, compiled at `f_7(x)`.
Both workloads have independent mathematical oracles and valid declared inputs.

| Source checkpoint | Plot first / warm ms | Shared functions first / warm ms |
| --- | ---: | ---: |
| October 27, `f5d991902` | 0.963 / 0.364 | 3.379 / 2.382 |
| Before both splits, `0c1adc21a` | 1.057 / 0.420 | 5.877 / 4.387 |
| After both splits, `5404acb3f` | 0.964 / 0.391 | 5.910 / 4.436 |
| 0.177.0, `b889aeb06` | 1.107 / 0.464 | 7.781 / 5.576 |
| 0.178.0, `ca6304756` | 1.033 / 0.477 | 7.858 / 5.624 |
| Same 0.178.0 source plus cleanup | 1.099 / 0.488 | 7.994 / 5.743 |

The shared-function fixture is about 2.36 times slower warm across the whole
interval. Most of the increase already exists before the module split; the
split itself changes this fixture by about 1%, with overlapping process ranges.
Another increase appears before 0.177.0. These checkpoints do not attribute
cost to an individual commit or establish a corpus-wide regression. The plot
warm median rises by about 31%, with wider relative variation. Small differences
between 0.178.0 and the cleanup do not establish speed changes on these workloads.

The cleanup has a separate, large effect on a folded shared complex graph.
Starting with `z_0 = 1 + i`, each level is `z_n = z_(n-1)/2 + z_(n-1)/4`,
sharing the previous expression object; the compiled expression is `x + z_10`.
The source digest and checked values are identical before and after cleanup.

| Workload | First ms, release → cleanup | Warm ms, release → cleanup |
| --- | ---: | ---: |
| Identity control | 0.361 → 0.379 | 0.083 → 0.085 |
| Assigned slider | 0.910 → 0.877 | 0.348 → 0.347 |
| Open shared graph, depth 10 | 2.126 → 1.945 | 0.924 → 0.891 |
| Folded complex shared graph, depth 10 | 178.640 → 11.379 | 172.269 → 8.512 |

The last row improves about 20 times warm. Its compile-only instance-method
lookup proxy falls from 66,990 to 12,711 on first calls and from 66,947 to
12,668 warm. An ordinary small folded-complex case falls from 187 to 160 warm.
The deleted promotion-report walk visited shared complex descendants repeatedly
after the public report field had been removed. Remaining work in the closed
graph includes the deterministic fold-cost estimator; its conservative depth
and visit bounds remain unchanged. The new bounded-work Jest case rejects the
published implementation at 25,001 observed instance lookups and accepts the
cleanup at 12,711, with an independent value check.

Every control and emitted-source digest was rechecked after the review tightened
the counter boundaries and removed the ignored `hideValues` option. Counts and
source digests did not change. The archive retains the measured harness and its
hash; timing statements are unchanged by those instrumentation fixes.

## Closed constant folding

The harness `closed-folding.mjs` loaded modules of the compilers that 0.194.0
removed, and was deleted with them. Its measurements remain in
`closed-folding-2026-11-03.json`.

## Stable batch baseline

`stable-batch.mjs` is a measurement instrument, not a batch implementation.
`stable-batch/fixtures.json` freezes F01–F22 from the prototype plan; all are
explicitly unsupported by the baseline adapter. `baseline-controls.json` checks
existing operations and states how they differ from the proposed contract.
The workload matrix separates box, box-plus-first-execution, warm evaluate/N,
value updates, and synthetic full-document rebuilds. The eleven CE-1210 cases
retain their original `expr()` route and have separately named `box()` variants.
CR2 is an attempted integration that remains unevaluated on both pinned builds;
its structural control does not claim successful integration.

Build isolated pinned source trees with the same installed dependencies and
`BUILD=production node scripts/build.mjs`. Copy
`stable-batch/production.config.example.json` outside the harness directory and
fill in absolute roots, commits, build toolchain and provenance. The historical
pre-binding commit `c4856e003557e367d4a2272d37d1567e9dd7a9b3` has package version
0.185.1; the post-mortem called this source comparator “0.186.0”.

```sh
node benchmarks/stable-batch.mjs validate
node --test --test-concurrency=1 benchmarks/stable-batch/harness.test.mjs
node --test --test-concurrency=1 benchmarks/stable-batch-host.test.mjs
node benchmarks/stable-batch.mjs controls /tmp/batch.config.json /tmp/batch-controls
node benchmarks/stable-batch.mjs time /tmp/batch.config.json /tmp/batch-time
node benchmarks/stable-batch.mjs profile /tmp/batch-profile.config.json /tmp/batch-profile
node benchmarks/stable-batch.mjs memory /tmp/batch-memory.config.json /tmp/batch-memory
```

Take the box lock before measured runs. Each output directory must be new.
Children run serially, in AB/BA order across rounds. Source, bundle, fixture
and harness hashes, flags, lock checks, process checks and loads accompany the
raw results. A detected contender invalidates the sample and stops the run.
Keep rejected artifacts; repeat the affected round, never average it in.
Use separate configurations for cheap and expensive operations, with their
iteration counts recorded. Timing children use ordinary V8 without explicit GC.
Profile children require at least 1,000 CPU samples for warm phases. For source
attribution, make separate matched diagnostic split builds with external maps;
they cannot masquerade as production timing builds. Memory children use sampled
allocations including collected objects and explicit collection only outside
timers; optional snapshots distinguish deliberately retained and dropped handles.
Sampled allocation bytes are estimates, not constructor or exact object counts.

The two Tycho adapters require a private, fingerprinted source snapshot plus its
`ce-alt-hook.mjs` and a `tsx` loader. They do not modify the host checkout.
`stable-batch-tycho.mjs <root> <CE-root> <othello|preludes|audit> <output.json>`
checks Othello values, runs real preludes, or relocates the existing audit with
explicit output paths. An audit with row/document failures is incomparable,
even if the imported audit returned successfully. The old comparator is not
compatible with the current host's macro API, so its audit is not a speed ratio.
`stable-batch-document.mjs <snapshot-root> <state.json> <output.json>` measures
the audit's real registration path for `art/2ki2hjsouf`, with an appended control
prelude and scalar transfer, then measures a prelude edit through the existing
manager. It checks an original document function and pinned registration
coverage; both paths exclude plotting and full row compilation. In-place timing
also omits the fresh setup variable pass, computed collections and color
definitions: the paths are not equivalent work. Compare matched scopes and
coverage before interpreting timings. The phase-0 report records exact commands,
accepted samples, limitations, and the archived artifacts.

### Stable batch phase 1

`stable-batch-phase1.mjs` measures the internal F01–F09 prototype separately
from the phase-0 native adapter. Its scalar and named-function matrix separates
preparation, preparation plus first execution, evaluate/N, relevant writes and
unrelated writes. Native initial input declarations precede timing; candidate
preparation includes collecting its slots. No closure, general DAG, compilation
or real-host speed claim follows from this bounded matrix.

```sh
node --import tsx --test benchmarks/stable-batch/phase1.test.mjs
node --test --test-concurrency=1 benchmarks/stable-batch-phase1.test.mjs
node benchmarks/stable-batch/phase1-probes.mjs
node benchmarks/stable-batch-phase1-build.mjs /tmp/phase1-build.json
node benchmarks/stable-batch-phase1.mjs controls /tmp/phase1-pair.json /tmp/phase1-controls
node benchmarks/stable-batch-phase1.mjs time /tmp/phase1-pair.json /tmp/phase1-time
node benchmarks/stable-batch-phase1.mjs memory /tmp/phase1-memory.json /tmp/phase1-memory
```

Builds and measurements require the shared box lock. The build configuration
names `root`, a fresh `output`, `experimental`, `lockOwner`, `lockScript` and
`maxLoad`. It adds a private benchmark entry to the existing production split
entries, without editing published exports. Its manifest records exact source,
entry text, options, installed compiler and bundle hashes. Build the untouched
current arm through the same helper with `experimental: false`.

Pair configuration follows the phase-0 schema, with one `adapter: "prepared"`
arm and one `adapter: "native"` reference. Use the emitted build manifests for
arm provenance. An exact archived reference additionally names
`archivedManifest` and `archivedArm`; the instrument verifies every archived
bundle file and preserves historical source provenance. Use six process rounds,
1,000 warmup calls and 10,000 measured calls for the timing matrix. Controls
calibrate compiler-entry counters before timing. Assertions and explicit GC stay
outside timing. All output directories must be new.

Memory configuration uses three process rounds for sampled allocation, including
collected objects and an allocating control. `settings.skipRetention: true`
separates allocation runs. For retention, use `skipAllocation: true`, eight
retained documents, twelve replacements and three checkpoints; repeat with
forty checkpoints. `snapshots` and `retentionSnapshotsAt` select heap evidence.
Every replacement is prepared, instantiated and first executed. The four-function,
64-cell document uses multiplication for square and omits closures; it is not
the phase-0 full-document workload. Report heap totals, code/metadata and document
object families separately. See the [phase-1 report](../docs/plans/2026-11-15-stable-batch-phase1-report.md)
and [mechanism ledger](../docs/plans/2026-11-15-stable-batch-phase1-ledger.md)
for results and the exact limits of the throw-probe evidence.

The bounded revision uses `stable-batch-revision-child.mjs` for isolated CPU,
allocation, runtime and warmed replacement-window experiments. Its
[fixed criteria](../docs/plans/2026-11-15-stable-batch-revision-criteria.md),
[revision report](../docs/plans/2026-11-15-stable-batch-phase1-revision-report.md)
and `stable-batch-revision-2026-11-15.json` contain the protocol and disposition.
The local raw archive named in the report preserves every request, bundle,
profile, certification, analysis script and exact command. To reproduce, extract
it, recreate the recorded roots (or update absolute paths in the configurations
and temporary scripts), build the recorded source variants, and run
`node run.mjs <config.json> <fresh-output-directory>` under the box lock.
`configure-profiles.mjs`, `configure-final.mjs` and `final-commands.json` record
the matched arms and ordering. Do not reuse existing result directories or
substitute the short historical timing protocol for the revision protocol.

### Program regression diagnostics

`program-regression-child.mjs` reads a request JSON naming an existing frozen
arm root (`ce/` and `tycho/`), `workload` (`box`, `parse-box`, `check`, or
`notebook`), `mode` (`controls`, `counts`, `cpu`, `allocation`, `timing`, `scalar`, or
`scalar-trace`), `warmup`, and `iterations`. It never builds or modifies that arm.
CPU and allocation use separate processes; ordinary scalar timing has no
profiler/trace/GC flags. Scalar controls consume and check every batch result,
calibrate long batches, and include empty-loop/direct-read comparisons.
The separate `timing` mode calibrates focused workload batches to 100 ms and
records seven samples, validating results outside each timed batch.

```sh
CE_ALT_PKG=ARM/ce node --import tsx --import ARM/tycho/scripts/repros/ce-alt-hook.mjs benchmarks/program-regression-child.mjs request.json output.json
node benchmarks/program-regression-symbolize.mjs profile output.json source-map-proof.json
```

Take the shared box lock, record exact source/build/dependency hashes, and retain
raw inspector trees. Source-map attribution is allowed only after the diagnostic
map's generated JavaScript is verified byte-identical to the executed production
file; equal-width restoration of generated import chunk hashes must be recorded.
Auxiliary code is never executed. Ambiguous/unmapped frames stay explicit.
Inclusive stack rows overlap and must not be summed. Sampling estimates allocation
bytes, including collected objects; it does not count exact object allocations.
The real notebook route includes analysis, child execution and publication in a
persistent scope, excluding graph scheduling and UI rendering.

`program-type-work-instrument.mjs PRIVATE_CE_ROOT` injects a bounded observer into
a private source copy. It rejects this repository, its descendants, and probe
files escaping the private copy. Never run it against production sources. The
observer preload `program-type-work-trace.mjs` counts actual derivations and
natural reads, with reason labels for eager/deferred operand queries and
signature output demands. It records passive binding slots and context versions;
it never calls `.type`, `.value` or `.json` to discover state. It is a diagnostic
instrument, not a latency harness or production dependency tracker. Changed
observed context precludes an unchanged-input equivalence claim; matching
observations alone do not prove all hidden inputs unchanged.
