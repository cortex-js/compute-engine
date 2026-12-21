# JavaScript for Thomas and Crank–Nicolson

## Reading the results

The original comparison below used CE before it incorporated private zero
fills. To reproduce those numbers with the historical compiler, use commit
`8fb17f213`. For private zero fills alone use `4a8d8a541`. Commit `8561f1c38`
also forwards shifted lists. Commit `c42e1cf78` carries previous stores
in locals for private real arrays. Commit `420f826a5` writes complete
private scans directly into the returned ordinary list. Current `ce`
and `--baseline` also reuse private work buffers within one heat call.
The `local` control still bypasses the engine's bookkeeping
to estimate its cost. It shares the compiler's IR analysis. The historical
`fuse` edit has been retired. All heat variants now use the compiler's
forwarding, including `combined`.

## Checks and state events

On 19 December 2026, compare `fb63dce65` with the early return in
`EngineConfigurationLifecycle.noteStateEvent`. The two checkouts use
the same harness. Each `object-store` event advances the evaluation
and persistent evaluation versions. In the usual configuration that
finishes the work. `CE_OBJECT_STORE_BUMPS_ANY` retains the full dispatch
so it also advances the any and type versions. This changes no emitted
JS. The guards, construction serials, hooks and synchronization remain.

Run `node benchmarks/pde/driver.mjs --baseline` in two isolated checkouts
under one box lock. Each letter is a fresh process for each engine. A is
the parent and B is the change. The order was ABBA BAAB BAAB ABBA.
The one-minute load on 18 cores was 5.6 at the start, 5.0 halfway through
and 5.9 at the end. The Apple M5 Max, Node 26.13.0, JavaScriptCore shell,
binary64 inputs, calibration, three warmup rounds and nine measured rounds
are as in [Reproduction](#reproduction) and the original comparison.
Times are medians of eight process medians in µs. Hand comes from B.
Negative means less time. Wins counts adjacent pairs in which B took
less time.

| Engine | Kernel | n | Parent | Change | Hand | Time change | Change / hand | Wins |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| V8 | thomas | 21 | 0.5091 | 0.3869 | 0.1023 | -24.0% | 3.78× | 8/8 |
| V8 | thomas | 256 | 1.862 | 1.716 | 1.5 | -7.8% | 1.14× | 8/8 |
| V8 | thomas | 4097 | 23.95 | 23.8 | 24.3 | -0.6% | 0.98× | 6/8 |
| V8 | thomas | 32768 | 178 | 177.4 | 193.2 | -0.3% | 0.92× | 4/8 |
| V8 | thetaMethod | 21 | 3.236 | 2.18 | 0.9398 | -32.6% | 2.32× | 8/8 |
| V8 | thetaMethod | 256 | 19.47 | 18.43 | 13.72 | -5.3% | 1.34× | 8/8 |
| V8 | thetaMethod | 4097 | 283.4 | 281.5 | 222 | -0.7% | 1.27× | 4/8 |
| V8 | thetaMethod | 32768 | 2170 | 2182 | 1783 | +0.6% | 1.22× | 3/8 |
| JSC | thomas | 21 | 0.3101 | 0.26 | 0.1086 | -16.2% | 2.39× | 8/8 |
| JSC | thomas | 256 | 1.667 | 1.599 | 1.502 | -4.1% | 1.06× | 7/8 |
| JSC | thomas | 4097 | 24.69 | 25.2 | 25.98 | +2.0% | 0.97× | 3/8 |
| JSC | thomas | 32768 | 184.1 | 181.9 | 189.4 | -1.2% | 0.96× | 6/8 |
| JSC | thetaMethod | 21 | 2.344 | 1.919 | 0.9742 | -18.1% | 1.97× | 8/8 |
| JSC | thetaMethod | 256 | 18.55 | 18.44 | 13.44 | -0.6% | 1.37× | 4/8 |
| JSC | thetaMethod | 4097 | 252.5 | 266.2 | 218.1 | +5.4% | 1.22× | 1/8 |
| JSC | thetaMethod | 32768 | 1990 | 1990 | 1728 | +0.0% | 1.15× | 5/8 |

The clearest gain was at 21 points. An allocation is a fixed cost per
scan, so the number of events per element falls as the grid grows.
The large cases moved in both directions. At 4097 points JSC heat took
5.4% more time, losing seven pairs. The earlier run below did not
reproduce this loss. The runs establish no cause for that variation.

### Where the time went

Use the harness of this change on the engine at `f684dbe6c`, which
already reuses scratch within a call. All controls ran under the box
lock on the same machine. Each time below is the median of four process
medians in µs. The controls deliberately depend on the two fixtures and
on their emitted code. They need valid inputs and no hooks or budgets.

`node benchmarks/pde/driver.mjs --guards` uses the usual makers. Lists
replaces the two checked one-based reads of the right-hand side with
direct reads. Cells assumes positive indices for the thirteen cell
accesses, including the boxed and copy fallbacks. Indices does both.
Agree replaces just the two broadcast length checks in the heat loop
with their successful result (zero). These variants rotate within
one process. The one-minute load at the four round ends was 9.8,
9.8, 9.7 and 8.4.

| Engine | Kernel | n | CE | Lists | Cells | Indices | Agree |
|---|---|---:|---:|---:|---:|---:|---:|
| V8 | thomas | 21 | 0.5435 | 0.5151 | 0.5396 | 0.5209 | — |
| V8 | thomas | 256 | 2.011 | 2.002 | 1.99 | 1.922 | — |
| V8 | thomas | 4097 | 26.62 | 27.06 | 29.73 | 26.13 | — |
| V8 | thomas | 32768 | 196.1 | 189.7 | 202.5 | 188.7 | — |
| V8 | thetaMethod | 21 | 3.382 | 3.285 | 3.303 | 3.208 | 3.377 |
| V8 | thetaMethod | 256 | 20.87 | 20.54 | 20.34 | 19.84 | 20.94 |
| V8 | thetaMethod | 4097 | 308.2 | 305.1 | 334.7 | 307.4 | 310.1 |
| V8 | thetaMethod | 32768 | 2457 | 2326 | 2524 | 2378 | 2416 |
| JSC | thomas | 21 | 0.3235 | 0.3089 | 0.3064 | 0.3039 | — |
| JSC | thomas | 256 | 1.789 | 1.758 | 1.768 | 1.775 | — |
| JSC | thomas | 4097 | 23.01 | 23.01 | 23.12 | 22.86 | — |
| JSC | thomas | 32768 | 174.4 | 175.9 | 173.8 | 175 | — |
| JSC | thetaMethod | 21 | 2.53 | 2.519 | 2.46 | 2.569 | 2.5 |
| JSC | thetaMethod | 256 | 19.77 | 20.35 | 19.96 | 20.43 | 20.35 |
| JSC | thetaMethod | 4097 | 271.2 | 278.8 | 268.1 | 278.8 | 278.1 |
| JSC | thetaMethod | 32768 | 2180 | 2145 | 2135 | 2190 | 2180 |

Removing both kinds of index checks helped V8 heat at 21 and 256 points, but
slowed JSC heat at every size. Cells alone slowed V8 Thomas by 11.7%
at 4097 points. The two length checks run once per step and removing
them saved under 2% in each case where it helped. These controls
give no consistent reason to add new index or shape proofs for this case.

For the maker controls each column uses a separate fresh bundle. Run
`node benchmarks/pde/driver.mjs` with each option below, rotating their
order over four rounds. Each series includes its own `--baseline`.
The omission modes run the baseline runner and its numerical checks
without the extra variants of `--check`. Compare columns only within
each series. Here are the 21-point results.

| Engine | Kernel | Baseline A | Guards | Tracking | Both calls | Baseline B | Before | After | Event |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| V8 | thomas | 0.5468 | 0.5734 | 0.5165 | 0.4201 | 0.5253 | 0.4112 | 0.53 | 0.3709 |
| V8 | thetaMethod | 3.389 | 3.412 | 3.15 | 2.139 | 3.39 | 2.118 | 3.31 | 2.127 |
| JSC | thomas | 0.4041 | 0.387 | 0.3894 | 0.3271 | 0.4126 | 0.3247 | 0.3919 | 0.271 |
| JSC | thetaMethod | 2.54 | 2.519 | 2.47 | 1.826 | 2.5 | 1.894 | 2.422 | 1.855 |

- Series A ran alongside the index controls. `--omit-guards` skips
  the maker's checks for hooks, budgets, fill and count.
  `--omit-tracking` drops the construction serial and object tracking.
  `--omit-boundary` skips both calls described below.
- Series B ran under a separate lock with one-minute loads of 8.1,
  7.7, 7.1 and 8.2 after the rounds. `--omit-before` drops notification
  before each allocation, including the store epoch increment.
  `--omit-after` drops the stale-array check after a private allocation.
  `--omit-event` keeps the epoch increment and suppresses the event in
  `arrayNote`, including the one on return.

The two calls together account for a much larger time difference than
the maker guards. Omitting the event alone cut heat time by 37% on V8
and 26% on JSC in series B. This is a diagnostic. The [compiled array
contract](../../docs/COMPILATION-MODEL.md) requires these events.
`--check` counts four for Thomas and 31 for ten heat steps, even when
the maker reuses storage.

### Choosing where to return

On `f684dbe6c`, compare the parent, a return after computing the usual
mask and advancing the evaluation versions, and the early return at
the start of `noteStateEvent`. Run `--baseline` in all six orders in
isolated checkouts, under one lock. At 21 points V8 heat took 3.556,
3.208 and 2.470 µs respectively. JSC took 2.627, 2.705 and 2.158 µs.
The early return also slowed JSC Thomas at 4097 and 32768 by 10.0%
and 8.6% in this series. The one-minute load was high after the
preceding suite (19.9 after the first triplet and 15.4 at the end).
See the separate comparison above for the repeat on a newer compiler.

An independent Node control used `stepSection` from
`test/epsil/applications/signal-processing.epsil` with a fresh
`delays(0, 0)` object per process, a fixed biquad with coefficients
`[0.125, 0.25, 0.125, -0.75, 0.25]` and one real input. It checked
2048 samples of `sin(0.07 * i)` against the direct JS recurrence to
1e-11 before timing 50000 samples of `i % 16` per batch. Three warmup
and nine measured batches, six orders under the box lock, gave medians
of 1.626, 1.635 and 1.569 µs per sample. The one-minute load ended at
12.5. This one filter gives weak evidence of a gain outside the solvers.

### Wider numerical checks

Run the application harness on `fb63dce65` and the change under the
box lock. Both runs passed 480 application checks. Across 176 functions
the same 30 typed wrappers and 89 calls with fixed operands compiled.
Of those 89, 78 agreed with the interpreter, ten were excluded from
comparison and one reproduced the documented [Dormand–Prince precision
case](../../docs/COMPILATION-MODEL.md) in `observedOrder` on both builds
(4.790000626817823 interpreted, 4.790050552986543 compiled).
The harness selects the slowest interpreted call of each function.
The recorded call text differed for 42 functions, including 24 of
the 89 compiled calls. These runs compare verdicts and give no timing
claim for the corpus.

```sh
node --import tsx benchmarks/epsil-applications.mts --no-timing \
  linear-algebra interpolation-quadrature ode-solvers signal-processing \
  statistics sparse-matrices pde-and-structures
```

## Reuse within one call

On 19 December 2026, compare `eb9d844d9` with the scratch change alone.
Run `node benchmarks/pde/driver.mjs --baseline` in isolated checkouts,
in the order parent, change, change, parent, change, parent, parent,
change. Repeat with parent and change exchanged. Each series held the
box lock. The one-minute load went from 9.2 to 6.9 and from 5.4 to 5.9
on 18 cores. Both engines used the same Apple M5 Max, Node 26.13.0 and
JavaScriptCore shell, binary64 inputs, three warmup rounds and nine
measured rounds as below. Each time is the median of eight process medians
in µs. Hand is from the runs of the change. Negative means less elapsed time.

| Engine | Kernel | n | Parent | Reuse | Hand | Change | Reuse / hand |
|---|---|---:|---:|---:|---:|---:|---:|
| V8 | thomas | 21 | 0.5036 | 0.5212 | 0.1033 | +3.5% | 5.05× |
| V8 | thomas | 256 | 1.899 | 1.912 | 1.532 | +0.7% | 1.25× |
| V8 | thomas | 4097 | 24.42 | 24.4 | 24.52 | -0.1% | 0.99× |
| V8 | thomas | 32768 | 180.8 | 178.9 | 194.3 | -1.1% | 0.92× |
| V8 | thetaMethod | 21 | 4.61 | 3.278 | 0.9764 | -28.9% | 3.36× |
| V8 | thetaMethod | 256 | 22.01 | 20.27 | 14.38 | -7.9% | 1.41× |
| V8 | thetaMethod | 4097 | 292.2 | 300.4 | 235.5 | +2.8% | 1.28× |
| V8 | thetaMethod | 32768 | 2304 | 2269 | 1831 | -1.5% | 1.24× |
| JSC | thomas | 21 | 0.3271 | 0.3137 | 0.1091 | -4.1% | 2.88× |
| JSC | thomas | 256 | 1.692 | 1.694 | 1.504 | +0.1% | 1.13× |
| JSC | thomas | 4097 | 24.8 | 24.8 | 26.21 | +0.0% | 0.95× |
| JSC | thomas | 32768 | 185.7 | 186.8 | 190 | +0.6% | 0.98× |
| JSC | thetaMethod | 21 | 2.481 | 2.393 | 0.9814 | -3.5% | 2.44× |
| JSC | thetaMethod | 256 | 20.31 | 18.83 | 13.36 | -7.3% | 1.41× |
| JSC | thetaMethod | 4097 | 278.1 | 258.1 | 217.8 | -7.2% | 1.19× |
| JSC | thetaMethod | 32768 | 2070 | 2020 | 1742 | -2.4% | 1.16× |

For each call site in a serial loop, the caller supplies separate slots
for completely overwritten private real arrays. The two forward scans
in Thomas qualify. The solution list stays fresh. The ten heat steps
now allocate two typed buffers instead of twenty at a fixed length.
The maker still runs twenty times for those buffers, including its
checks and logical construction. The storage dies with the loop.

V8 heat took less time in all eight pairs at 21 and 256 points. At
4097 points it took more time in six pairs. Standalone Thomas receives
no slot and its printed code is unchanged, but it uses the changed
maker. At 21 points it took about 18 ns more on V8 in the median
and was slower in all eight pairs. The timing cannot isolate the cost
of the extra maker argument and branch from code generation effects.

### Allocation and clearing controls

Run `node benchmarks/pde/driver.mjs --scratch` four times under the
first lock after the paired comparison (load 6.9 to 5.4). The three
heat controls wrap the same production makers. Fresh withholds the
slot, Zero clears every previously allocated buffer before giving the
slot to the maker, and Steps supplies the slot unmodified. Each time
is the median of four process medians in µs. Compare within this table
because the wrapper and the number of variants change the timing.

| Engine | n | Fresh | Zero | Steps |
|---|---:|---:|---:|---:|
| V8 | 21 | 4.945 | 3.684 | 3.561 |
| V8 | 256 | 22.69 | 20.83 | 20.44 |
| V8 | 4097 | 317 | 311.5 | 300.9 |
| V8 | 32768 | 2388 | 2382 | 2284 |
| JSC | 21 | 2.587 | 2.573 | 2.554 |
| JSC | 256 | 20.27 | 18.75 | 18.98 |
| JSC | 4097 | 273.8 | 270 | 260.6 |
| JSC | 32768 | 2020 | 2015 | 1990 |

At 21 points on V8, reuse with clearing saves 1.26 µs and skipping
the clear saves another 0.12 µs. On JSC both differences are small.
The large-grid results depend on the comparison. In two earlier series
against `688def762`, 32768-point JSC heat took 7.7% and 9.6% more time
with reuse. The wrapped controls there favored reuse (1990 versus
1930 µs). An intervening change removed zero additions from emitted
index expressions. The measurements establish neither the cause of
the reversal nor a size threshold. No engine or size cutoff is used.

`CE_IR_CHECKS=1 node benchmarks/pde/driver.mjs --check` also fills
reused storage with NaN between steps, checks two distinct work
buffers over ten steps and checks for fresh slots on the next call.
The residual, eigenmode, immutability and retained-result checks run
for the controls too.

## Direct output from a complete scan

On 18 December 2026, compare the compiler at `eb9fedd8b` with the change
alone in isolated checkouts. Run `node benchmarks/pde/driver.mjs --baseline`
in the order parent, change, change, parent under one box lock, then repeat
under a second lock. Both runs checked for competing Jest workers. The
load on 18 cores was 23.5 / 26.8 / 23.3 at the first start and
19.1 / 25.6 / 23.0 at the end. The repeat went from 10.9 / 21.2 / 21.5
to 10.6 / 20.8 / 21.4. Engine versions, double precision inputs and the
batch procedure are as below. Each entry is the median of four fresh
process medians in µs. Hand comes from the runs of the change.
A negative change means less elapsed time.

| Engine | Kernel | n | Parent | Direct | Hand | Change | Direct / hand |
|---|---|---:|---:|---:|---:|---:|---:|
| V8 | thomas | 21 | 0.6408 | 0.5205 | 0.107 | -18.8% | 4.86× |
| V8 | thomas | 256 | 2.37 | 1.95 | 1.57 | -17.7% | 1.24× |
| V8 | thomas | 4097 | 29.75 | 25.47 | 25.78 | -14.4% | 0.99× |
| V8 | thomas | 32768 | 212.1 | 189.1 | 201.7 | -10.8% | 0.94× |
| V8 | thetaMethod | 21 | 5.947 | 4.845 | 0.9802 | -18.5% | 4.94× |
| V8 | thetaMethod | 256 | 27.03 | 22.84 | 14.37 | -15.5% | 1.59× |
| V8 | thetaMethod | 4097 | 350.8 | 308.7 | 230.8 | -12.0% | 1.34× |
| V8 | thetaMethod | 32768 | 2630 | 2358 | 1844 | -10.3% | 1.28× |
| JSC | thomas | 21 | 0.343 | 0.3943 | 0.1248 | +14.9% | 3.16× |
| JSC | thomas | 256 | 1.875 | 1.753 | 1.626 | -6.5% | 1.08× |
| JSC | thomas | 4097 | 27.89 | 22.81 | 28.01 | -18.2% | 0.81× |
| JSC | thomas | 32768 | 195 | 180 | 203.8 | -7.7% | 0.88× |
| JSC | thetaMethod | 21 | 2.666 | 2.5 | 1.008 | -6.2% | 2.48× |
| JSC | thetaMethod | 256 | 23.01 | 21.13 | 13.87 | -8.2% | 1.52× |
| JSC | thetaMethod | 4097 | 296.3 | 279.4 | 232.5 | -5.7% | 1.20× |
| JSC | thetaMethod | 32768 | 2190 | 2080 | 1808 | -5.0% | 1.15× |

Thomas now writes x into the fresh ordinary list it returns. The scan
fills every position, even when there is only the seed. The two forward
work arrays stay typed. Ten heat steps save ten typed allocations and
ten traversals, while still producing ten fresh solution lists. Hooks
and budgets retain the boxed allocation and the original copy.

At 21 points JSC Thomas regressed in three of four paired comparisons.
The four parent medians were 0.3467, 0.3394, 0.4639 and 0.3125 µs.
The corresponding direct medians were 0.3931, 0.3906, 0.4126 and
0.3955 µs. The control below did not reproduce the regression. Small
differences on this machine are sensitive to the run. These measurements
do not establish a JIT cause or a threshold for switching strategies.

### Separating storage and copying

Run `node benchmarks/pde/driver.mjs --copies` twice on the change after
each comparison, still under the lock. Load fell to 16.0 / 24.6 / 22.7
and 10.0 / 20.0 / 21.1 respectively. Each cell gives the median of four
process medians in µs. Each process runs all applicable variants. These
diagnostic edits share the production maker, serial and tracking logic.

- **Copy** restores a typed x and the conversion loop, retaining the
  emitted numeric coercions on stores.
- **Index** starts from Copy and uses a zero-based read in the conversion.
- **Ticks** starts from Copy and removes only its conversion ticks.
  This control runs without a budget.
- **Plain copy** writes x into an ordinary array and still copies it.
- **Direct** runs the compiler output unchanged.
- **Typed** returns x as a Float64Array internally. Only heat can use it
  because the fixture reads the intermediate list by index and pads the
  final result into a fresh ordinary list.

| Engine | Kernel | n | Copy | Index | Ticks | Plain copy | Direct | Typed |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| V8 | thomas | 21 | 0.6147 | 0.6052 | 0.6134 | 0.5533 | 0.5165 | — |
| V8 | thomas | 256 | 2.256 | 2.107 | 2.194 | 2.262 | 1.93 | — |
| V8 | thomas | 4097 | 27.73 | 26.34 | 27.62 | 30.93 | 24.84 | — |
| V8 | thomas | 32768 | 218.9 | 200.4 | 218.9 | 217.7 | 185.7 | — |
| V8 | thetaMethod | 21 | 5.476 | 5.448 | 5.623 | 4.886 | 4.72 | 5.498 |
| V8 | thetaMethod | 256 | 25.54 | 23.95 | 24.98 | 25.12 | 22.54 | 25.02 |
| V8 | thetaMethod | 4097 | 332.8 | 314.2 | 327.9 | 349.6 | 299.2 | 318.1 |
| V8 | thetaMethod | 32768 | 2620 | 2409 | 2582 | 2909 | 2494 | 2496 |
| JSC | thomas | 21 | 0.3113 | 0.3076 | 0.3162 | 0.3125 | 0.3028 | — |
| JSC | thomas | 256 | 1.865 | 1.87 | 1.861 | 1.909 | 1.675 | — |
| JSC | thomas | 4097 | 23.44 | 22.5 | 23.16 | 23.25 | 21.18 | — |
| JSC | thomas | 32768 | 175.3 | 172.8 | 176.2 | 176.6 | 162.2 | — |
| JSC | thetaMethod | 21 | 2.559 | 2.539 | 2.549 | 2.588 | 2.402 | 2.636 |
| JSC | thetaMethod | 256 | 22.42 | 22.23 | 22.81 | 22.81 | 20.16 | 22.19 |
| JSC | thetaMethod | 4097 | 287.4 | 286.9 | 293.8 | 300.6 | 271.9 | 306.9 |
| JSC | thetaMethod | 32768 | 2245 | 2310 | 2290 | 2370 | 2105 | 2410 |

For V8 heat at 4097, changing the copy index alone reduced the median
from 333 to 314 µs. Removing just the ticks gave 328 µs. With ordinary
storage the whole call took 350 µs with a copy and 299 µs without it. Switching
to typed output gave 318 µs on V8 and 307 µs on JSC, where ordinary
direct output took 272 µs. The same ordinary-list path works for both
solvers and avoids an extra representation inside heat. The storage and
copy deltas interact and cannot be added together.

## Carrying previous stores in locals

On 18 December 2026, run `node benchmarks/pde/driver.mjs --baseline`
under one box lock on isolated checkouts in the order 8561f1c38, change,
change, 8561f1c38. The load went from 12.6 / 11.8 / 14.6 to
12.4 / 11.8 / 14.6 on 18 cores. The machine, engines and sampling
procedure are as below. Each cell gives two fresh process medians in µs.
Hand comes from the two runs of the change.

| Engine | Kernel | n | 8561f1c38 | Carried | Hand |
|---|---|---:|---:|---:|---:|
| V8 | thomas | 21 | 0.6701 / 0.699 | 0.6458 / 0.6946 | 0.113 / 0.11 |
| V8 | thomas | 256 | 2.697 / 2.654 | 2.421 / 2.577 | 1.642 / 1.636 |
| V8 | thomas | 4097 | 36.08 / 36 | 31.2 / 30.59 | 27.25 / 26.87 |
| V8 | thomas | 32768 | 286.1 / 283.3 | 224.1 / 223.5 | 211.6 / 211.4 |
| V8 | thetaMethod | 21 | 6.514 / 6.608 | 6.102 / 6.69 | 1.018 / 1.019 |
| V8 | thetaMethod | 256 | 32.78 / 31.46 | 28.22 / 27.07 | 14.93 / 15 |
| V8 | thetaMethod | 4097 | 410.8 / 408.6 | 357.4 / 359.7 | 241.1 / 243.1 |
| V8 | thetaMethod | 32768 | 3410 / 3279 | 2716 / 2777 | 1924 / 1930 |
| JSC | thomas | 21 | 0.4517 / 0.5664 | 0.3516 / 0.354 | 0.1257 / 0.1263 |
| JSC | thomas | 256 | 2.178 / 2.109 | 2.012 / 2.002 | 1.694 / 1.655 |
| JSC | thomas | 4097 | 32.5 / 32.5 | 30.63 / 31.41 | 28.44 / 28.36 |
| JSC | thomas | 32768 | 278.7 / 273.7 | 191.9 / 196.9 | 206.3 / 208.1 |
| JSC | thetaMethod | 21 | 3.105 / 3.086 | 2.852 / 2.773 | 1.05 / 1.06 |
| JSC | thetaMethod | 256 | 24.77 / 25 | 25 / 25.16 | 14.45 / 14.53 |
| JSC | thetaMethod | 4097 | 380 / 376.2 | 317.5 / 307.5 | 237.5 / 235 |
| JSC | thetaMethod | 32768 | 2510 / 2710 | 2390 / 2380 | 1870 / 1870 |

The forward sweep now takes the preceding cp and dp from locals, and
the reverse sweep takes x from a third local. The stores still run.
Each array gets one test before its loop. When the engine supplied
a boxed array, each read still fetches the current cell. This matters
when the host retains an array and changes a cell between iterations.

At 32768 points Thomas took 21–22% less time on V8 and 28–31% less
on JSC. Heat took 15–20% less on V8 and 5–12% less on JSC. At 4097
the reductions for heat were 12–13% on V8 and 16–18% on JSC. The small
cases varied. Heat on V8 at 21 was faster once and slower once. JSC
at 256 took about 1% longer in both heat runs. Two runs cannot resolve
small changes reliably. At 21 the remaining heat gap was 6.0–6.6× hand
on V8 and 2.6–2.7× on JSC. At 32768 it was 1.41–1.44× and 1.27–1.28×.

A separate pair of runs of `node benchmarks/pde/driver.mjs` at 8561f1c38
measured the historical unconditional edit. Load went from 7.6 / 11.0 / 15.1
to 8.5 / 10.9 / 15.0 under the lock. At 4097, V8 Thomas took 36.19 / 35.71
µs with `local` and 29.94 / 29.38 with `locals`. JSC took 24.84 / 24.69
and 24.69 / 24.84. Those controls bypass some allocation bookkeeping.
The paired compiler runs measure the whole guarded change, including
any JIT effects. The difference between experiments cannot isolate
the price of a guard.

## Forwarding shifted lists

On 18 December 2026, run `node benchmarks/pde/driver.mjs --baseline`
under one box lock on isolated checkouts in the order 4a8d8a541, change,
change, 4a8d8a541. Both checkouts include private zero fills. The load
went from 9.8 / 9.3 / 12.3 to 8.8 / 9.1 / 12.1 on 18 cores. The machine,
engines and sampling procedure are as below. Each cell gives two fresh
process medians in µs. Hand comes from the two runs of the change.

| Engine | Kernel | n | 4a8d8a541 | Forwarded | Hand |
|---|---|---:|---:|---:|---:|
| V8 | thomas | 21 | 0.6512 / 0.6814 | 0.6496 / 0.6674 | 0.1099 / 0.1127 |
| V8 | thomas | 256 | 2.593 / 2.613 | 2.619 / 2.714 | 1.617 / 1.695 |
| V8 | thomas | 4097 | 35.16 / 35.2 | 35.33 / 35.13 | 26.47 / 26.11 |
| V8 | thomas | 32768 | 275.4 / 283.8 | 277.4 / 269.9 | 210.4 / 206.9 |
| V8 | thetaMethod | 21 | 6.71 / 6.676 | 6.286 / 5.858 | 1.024 / 0.9739 |
| V8 | thetaMethod | 256 | 33.74 / 33.43 | 31.97 / 29.61 | 15.26 / 15.03 |
| V8 | thetaMethod | 4097 | 481.1 / 484.6 | 422.1 / 405.6 | 240.1 / 239.4 |
| V8 | thetaMethod | 32768 | 3682 / 3579 | 3285 / 3258 | 1898 / 1929 |
| JSC | thomas | 21 | 0.4541 / 0.4614 | 0.4517 / 0.5029 | 0.1233 / 0.127 |
| JSC | thomas | 256 | 2.295 / 2.148 | 2.695 / 2.07 | 1.66 / 1.611 |
| JSC | thomas | 4097 | 31.56 / 32.5 | 31.09 / 30.94 | 27.89 / 28.36 |
| JSC | thomas | 32768 | 275 / 275 | 285 / 272.5 | 229.4 / 210 |
| JSC | thetaMethod | 21 | 3.848 / 3.73 | 3.203 / 2.91 | 1.079 / 1.035 |
| JSC | thetaMethod | 256 | 30.39 / 29.37 | 29.53 / 23.91 | 15.16 / 14.34 |
| JSC | thetaMethod | 4097 | 433.7 / 432.5 | 373.8 / 378.7 | 223.8 / 231.9 |
| JSC | thetaMethod | 32768 | 2980 / 2940 | 2610 / 2880 | 1860 / 1860 |

In each heat step the RHS build reads the neighbors directly. This removes
three list traversals per step, or 30 over ten steps. The compiler keeps
the length guards, both broadcast checks and the final padding call.
It still builds singleton boundary lists and tests the position of each
neighbor. Standalone Thomas emits identical JS and serves as a noise control.

At 4097 points heat takes 12–16% less time on V8 and 12–14% less on JSC.
At 21 the remaining ratios to hand are 6.0–6.1× and 2.8–3.0× respectively.
At 32768 they are 1.69–1.73× and 1.40–1.55×. The small gain in the
second JSC run at 32768 is within the variation of the controls. The
results measure the whole change. The earlier diagnostic edit also
removed guards and simplified boundary tests. These runs do not separate
their costs or establish a JIT explanation for the difference.

## Private zero fills

On 18 December 2026, under one box lock, run
`node benchmarks/pde/driver.mjs --baseline` on the parent (8fb17f213),
then the change twice, then the parent again. Each invocation uses fresh
processes. This mode installs no printer overrides. The emitted JS was
byte-identical. The runtime changed how it supplies the three arrays.
Load went from 10.3 / 16.7 / 13.7 to 9.0 / 16.2 / 13.6 on 18 cores.
The machine, engines and sampling procedure are the same as below.
Each cell gives the two medians in µs. Hand is the handwritten control
from the two runs of the change.

| Engine | Kernel | n | Parent | Private zero fills | Hand |
|---|---|---:|---:|---:|---:|
| V8 | thomas | 21 | 2.845 / 2.804 | 0.6394 / 0.6776 | 0.1036 / 0.1064 |
| V8 | thomas | 256 | 5.215 / 5.326 | 2.655 / 2.542 | 1.645 / 1.565 |
| V8 | thomas | 4097 | 47.31 / 48.46 | 35.07 / 35.08 | 26.25 / 25.34 |
| V8 | thomas | 32768 | 336.3 / 342.7 | 276.1 / 300.1 | 207.2 / 219.2 |
| V8 | thetaMethod | 21 | 27.35 / 26.58 | 6.542 / 6.546 | 1.034 / 0.9573 |
| V8 | thetaMethod | 256 | 62.22 / 60.41 | 33.65 / 33.04 | 14.7 / 14.21 |
| V8 | thetaMethod | 4097 | 625.4 / 603.6 | 512.1 / 474.1 | 242.8 / 227.6 |
| V8 | thetaMethod | 32768 | 4277 / 4406 | 4213 / 3550 | 2026 / 1827 |
| JSC | thomas | 21 | 1.396 / 1.543 | 0.4224 / 0.4028 | 0.1251 / 0.116 |
| JSC | thomas | 256 | 3.037 / 3.262 | 2.158 / 1.973 | 1.621 / 1.572 |
| JSC | thomas | 4097 | 32.19 / 31.88 | 30.47 / 24.14 | 27.58 / 26.8 |
| JSC | thomas | 32768 | 273.7 / 276.3 | 261.2 / 205.6 | 200.6 / 195.6 |
| JSC | thetaMethod | 21 | 13.75 / 14.53 | 3.789 / 3.574 | 0.9863 / 1.03 |
| JSC | thetaMethod | 256 | 39.06 / 40.78 | 30.39 / 29.92 | 13.67 / 14.34 |
| JSC | thetaMethod | 4097 | 431.3 / 437.5 | 402.5 / 426.2 | 226.9 / 236.9 |
| JSC | thetaMethod | 32768 | 2750 / 3030 | 2720 / 2700 | 1770 / 1855 |

At 21 points ten heat steps run 4.1–4.2× faster on V8 and 3.6–4.1×
faster on JSC. They still take 6.3–6.8× and 3.5–3.8× the handwritten time
respectively. At 32768 the heat gains vary considerably between runs.
Neither engine shows a reliable large speedup there.

## Reproduction

Use the [benchmark commands](../README.md#epsil-tridiagonal-and-heat-solvers).
Run the last command twice for fresh processes. Each timed row reports
microseconds per call, batch counts, individual samples and a checksum.
`--baseline` bundles the unmodified compiler. `--dump` prints its functions
and call sites. The other modes install an esbuild hook in the temporary
bundle at the point where the JS printer loads a literal. It gives the
experiment the optimized program, runtime and emitted preamble. The CE
control returns them unchanged. All methods run in one process per engine
per invocation. No installed package or build output enters the comparison.

The driver extracts six definitions from
[pde-and-structures.epsil](../../test/epsil/applications/pde-and-structures.epsil)
and narrows list parameters to `list<real>` in memory. It disables auto-JIT
and compiles typed positional wrappers once with fallback disabled.
The inputs are ordinary dense JS number arrays. All public outputs are
fresh ordinary lists. The handwritten control recomputes the coefficients,
reuses typed work buffers and copies out with push. It assumes valid inputs.
Thomas uses diagonals (−1, 4, −1). Heat takes ten steps with r = 4, θ = ½
and zero endpoints, solving on n − 2 interior points.

Each method checks every row of the tridiagonal system or every point of
the first discrete sine mode. With s = 8 sin²(π / (2(n − 1))), the latter
has gain ((1 − s)/(1 + s))¹⁰. The tolerance is 2e−11 × max(1, |reference|).
Checks compare inputs with saved copies and mutate one result across a
second call. `--check` also retains results across changed inputs and tests
creation and refusal hooks installed after compilation.

Batches double to at least 4 ms or 2²⁰ calls. Three warm rounds precede nine
rotating measured rounds. Each call consumes the middle output. The tables
give medians in µs, including argument handling and output construction.
Large heat batches can be one call. GC and tiering are part of the observations.

## What the printer emitted at 8fb17f213

The Thomas function calls `_SYS.arrays.make[k](0, n)` three times. The
compiler already recognizes Repeat as a fill. There is no list of n zeros.
The JS runtime constructs a boxed Repeat, evaluates ArrayFrom, tracks the
array for synchronization and ultimately allocates and fills typed storage.
Stores increment versions. Array subscripts select positive or negative
indexing, and RHS list reads use `_at`. Two chunked loops read the preceding
values back from storage. A third copies x to a new list.

Heat copies the initial interior in two passes. Each step pads the current
solution, copies its two shifted views, checks length agreement twice,
builds the arithmetic RHS in one loop and calls Thomas. Thus ten steps make
30 CE arrays and ten solution lists. There is a final padding pass.

## Experiment boundaries

[The prototype](local.mjs) counts direct length, cell read and cell write uses
against all uses of a zero-filled real array, including yields. Every instance
of the maker site must qualify. That decision uses target-independent IR.
JS can then supply a fresh zeroed Float64Array with the three fields used by
the existing printer. The maker checks for hooks and an allocation budget at
run time and delegates unusual counts or fills to CE. It keeps entry checks,
loop ticks, versions, list copies and recurrence order. Production integration
would need to settle object bookkeeping (construction serials, object tracking
and synchronization) and test reentry, limits and cancellation. This harness
does not change the public compiler.

[Diagnostic probes](probes.mjs) each start from that prototype.

- **clear** caches the two scratch buffers per site across steps and calls,
  clearing them on reuse. Earlier runs cached all three before the result
  became a public list. **reuse** skips clearing because every cell is overwritten.
  The caches assume synchronous calls without reentry or hooks.
- **checks** assumes in-bounds positive indices and matching broadcast
  lengths. Entry validation, chunk ticks and version increments remain.
- **locals** forwards the last cp, dp and x stores unconditionally.
  On current source the edit removes the selection of the boxed read.
  It keeps the arrays and all stores for later reads.
- **direct** (historical) removes the final ListFrom pass. Thomas writes a fresh ordinary
  list directly. Heat keeps typed x internally. This also changes storage
  representation and removes the copy loop's ticks.
- **fuse** (historical) computes shifted neighbors in the RHS loop with conditional zero
  endpoints. It removes the padded list, two copies and their length checks.
- **combined** applies reuse, checks and locals. Historical versions also
  applied direct and, for heat, fuse.

These edits depend on this emitted text and fail when expected patterns
change. The historical fuse edit skipped guards that the compiler preserves.
The deltas include JIT and memory effects and cannot be added together.

## Standalone baseline

18 December 2026, b66b44a9b, Apple M5 Max, macOS 27.2.1. Node 26.13.0
(V8 14.6.202.34-node.40) and JavaScriptCore 22625.2.8.11.9 ran the same
esbuild browser bundle with JS numbers (binary64). The JSC shell supplies
a minimal console and navigator shim. The first run compared just the two
methods before the prototype was added. The box lock reported load averages
of 6.0 / 5.6 / 6.2 at both acquisition and release on 18 cores.

| Kernel | n | V8 CE | V8 hand | JSC CE | JSC hand |
|---|---:|---:|---:|---:|---:|
| Thomas | 21 | 2.789 | 0.111 | 1.572 | 0.09216 |
| Thomas | 256 | 5.408 | 1.618 | 3.33 | 1.602 |
| Thomas | 4097 | 50.83 | 27.19 | 34.38 | 28.12 |
| Thomas | 32768 | 359.6 | 209 | 295 | 210 |
| Heat | 21 | 27.17 | 1.013 | 15.08 | 1.04 |
| Heat | 256 | 63.25 | 14.67 | 41.41 | 14.18 |
| Heat | 4097 | 625.2 | 238.7 | 473.7 | 235 |
| Heat | 32768 | 4490 | 1900 | 2980 | 1825 |

## Comparisons within each process

The first experiment ran under the lock with load going from
12.5 / 8.8 / 7.4 to 11.2 / 8.6 / 7.3. The shared checkout included
concurrent changes to object field handling. The printed functions and
entry points matched a clean b66b44a9b checkout byte for byte.
The repeat ran at 10.9 / 9.3 / 7.9 to 10.0 / 9.2 / 7.9. The source and
test fingerprints were stable within each timing run. No competing Jest
processes were detected. Cells give run one / repeat. Use the in-process
CE and hand controls for each column comparison. V8 heat at 256 in the
repeat had a particularly wide range (73–153 µs for CE).

### V8 thomas

| n | hand | ce | local | clear | reuse | checks | locals | direct | combined |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 21 | 0.1094 / 0.1111 | 2.837 / 2.974 | 0.5987 / 0.6201 | 0.369 / 0.376 | 0.3446 / 0.3462 | 0.4519 / 0.4786 | 0.4973 / 0.4927 | 0.4127 / 0.4344 | 0.1811 / 0.1803 |
| 256 | 1.614 / 1.62 | 5.657 / 5.862 | 3.544 / 3.567 | 3.106 / 3.194 | 3.088 / 3.195 | 2.02 / 2.038 | 2.156 / 2.264 | 2.349 / 2.433 | 1.43 / 1.45 |
| 4097 | 26.28 / 26.82 | 52.77 / 52.65 | 51.26 / 52.84 | 49.06 / 50.19 | 48.18 / 48.58 | 36.7 / 38.14 | 29.05 / 29.71 | 41.45 / 41.61 | 22.17 / 22.86 |
| 32768 | 218.7 / 228.2 | 394.9 / 397.5 | 387.4 / 405.4 | 379.1 / 470.8 | 375.2 / 436.7 | 229.8 / 231.9 | 217 / 246.2 | 278.9 / 294.5 | 172.8 / 176.9 |

### V8 thetaMethod

| n | hand | ce | local | clear | reuse | checks | locals | direct | fuse | combined |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 21 | 1.001 / 1.039 | 28.23 / 36.08 | 5.788 / 6.183 | 3.513 / 3.997 | 3.269 / 3.745 | 4.523 / 5.103 | 4.447 / 5.524 | 5.067 / 5.508 | 4.115 / 5.101 | 1.409 / 1.49 |
| 256 | 14.65 / 15.23 | 65.28 / 90.74 | 43.42 / 50.11 | 39.33 / 43.68 | 38.23 / 40.9 | 27.16 / 29.9 | 28.81 / 32.75 | 29.87 / 32.73 | 27.54 / 29.62 | 17.35 / 18.16 |
| 4097 | 238.8 / 244.2 | 655.4 / 706.7 | 653.3 / 705.4 | 644 / 676.7 | 632.5 / 652.7 | 453 / 467.8 | 423.8 / 443.3 | 444.3 / 471.4 | 393.2 / 396.4 | 284.2 / 287.4 |
| 32768 | 1941 / 1946 | 5028 / 5031 | 4821 / 5210 | 5153 / 5210 | 4739 / 4859 | 3232 / 3284 | 3272 / 3300 | 3526 / 3590 | 3055 / 3284 | 2247 / 2256 |

### JavaScriptCore thomas

| n | hand | ce | local | clear | reuse | checks | locals | direct | combined |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 21 | 0.08972 / 0.09033 | 1.66 / 1.582 | 0.3003 / 0.3052 | 0.2734 / 0.2832 | 0.2661 / 0.2856 | 0.2515 / 0.249 | 0.2332 / 0.2246 | 0.2576 / 0.2161 | 0.1965 / 0.1917 |
| 256 | 1.631 / 1.641 | 3.34 / 3.35 | 1.943 / 1.919 | 1.719 / 1.733 | 1.665 / 1.689 | 1.875 / 1.855 | 1.826 / 1.821 | 1.729 / 1.665 | 1.465 / 1.47 |
| 4097 | 28.05 / 28.2 | 27.03 / 27.19 | 23.75 / 23.75 | 24.3 / 24.38 | 22.81 / 23.05 | 23.36 / 23.44 | 24.06 / 24.06 | 22.66 / 23.44 | 21.02 / 21.09 |
| 32768 | 204.4 / 205 | 232.5 / 231.9 | 196.3 / 192.5 | 195 / 191.9 | 188.1 / 188.1 | 218.8 / 220 | 184.4 / 183.8 | 180.6 / 206.9 | 166.3 / 166.3 |

### JavaScriptCore thetaMethod

| n | hand | ce | local | clear | reuse | checks | locals | direct | fuse | combined |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 21 | 1.035 / 1.035 | 15 / 15.23 | 2.656 / 2.871 | 2.617 / 2.793 | 2.5 / 2.588 | 2.314 / 2.334 | 2.246 / 2.305 | 2.422 / 2.441 | 1.699 / 1.758 | 1.523 / 1.504 |
| 256 | 14.3 / 14.26 | 44.06 / 43.44 | 28.28 / 28.67 | 26.48 / 26.72 | 25.94 / 26.02 | 28.52 / 28.12 | 27.81 / 27.97 | 29.37 / 28.67 | 21.33 / 20.78 | 19.45 / 18.91 |
| 4097 | 232.5 / 231.9 | 427.5 / 425 | 403.8 / 392.5 | 386.3 / 382.5 | 382.5 / 382.5 | 462.5 / 452.5 | 357.5 / 353.7 | 427.5 / 415 | 357.5 / 350 | 287.5 / 290 |
| 32768 | 1855 / 1855 | 2910 / 2930 | 2700 / 2660 | 2740 / 2650 | 2750 / 2680 | 3310 / 3010 | 3010 / 2620 | 2970 / 3050 | 2630 / 2390 | 2370 / 2340 |

## Interpretation of the original experiments

The first recommendation was **local**, the IR non-escape test and fresh storage for private
zero fills. It leaves all 30 typed allocations in heat, yet cuts elapsed
time at 21 points by 79–83% across the paired runs. Thomas alone shows
the same pattern. This identifies the cost of the CE construction path
as a group. The comparisons cannot split boxing, synchronization, redundant
zero filling and GC. Pooling across calls adds lifetime and reentry problems
and much less benefit. For example, at 21 points on V8, reuse saves another
2.4–2.5 µs in heat. On JSC it saves under 0.3 µs. Skipping the clear alone
saves at most 0.26 µs there across both engines.

The local prototype still costs 5.8–6.0× handwritten heat on V8 and
2.6–2.8× on JSC at 21 points. At 32768 the ratios are 2.5–2.7× and
1.4–1.5×. The large V8 results show little reliable benefit from local
allocation alone. The next candidate was IR fusion of single-use shifted
views into a pointwise consumer when bounds and effects permit it.
At 4097 points the diagnostic edit cuts local heat time by 40–44% on V8 and 11–12% on JSC.
The effect includes fewer allocations and checks.

At 4097, forwarding recurrence values cuts V8 Thomas from 51–53 to 29–30 µs
and barely changes JSC Thomas. Dropping repeated checks or the solution
copy helps V8 heat but slows JSC heat at that size. A faster or slower
machine-code loop after a change is plausible. No JIT trace or allocator
profile establishes why. The combined fixture leaves heat 41–47% slower
than hand at 21 and 16–28% slower at 32768. It beats the handwritten
Thomas control at the three larger sizes, where it writes the public
list directly and the control still copies. Those outcomes rely on the
fixture assumptions and do not predict the speed of a general compiler.
