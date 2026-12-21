# Compiled Epsil: the application programs, 2026-12-15

What compiles in the 26 programs of `test/epsil/applications/`, what stops the
rest, and which compiled functions are slower than they should be.

## Method

`epsil --compile` declines each program as a whole, at its first `type`
statement. So `benchmarks/epsil-applications.mts` measures functions. It runs a
program with automatic compilation off, keeps the operands of the slowest call
of each top-level function, compiles that call for JavaScript, and compares the
value and the time with the interpreter.

- Source: the code of `68c4ffd01eb0cd553865db515a6620bb51bade34`. Node 26.13, one
  Mac with 18 cores, under the box lock.
- The functions `check…` of the programs are not counted: 735 functions are.
- The operands are constants in the compiled code, so V8 can simplify a short
  function. A gain above about 1,000 times shows only that the function is fast.

## Results

- **95 of 735 functions compile (13%).** They take 9.5% of the time that the
  interpreter spends in these functions. No function compiles in
  `linear-algebra`, `monkey-interpreter`, `quantum-computing` and
  `search-and-puzzles`.
- Compilation is quick: at most 20 ms for one function.
- **The compiled values are right, with one exception** (CE-3234): the two
  random-number generators. Results that are records or formulas, and calls
  that read a free variable, were not compared.
- The median gain of the 90 functions that were timed is about 12,000. The gains
  below 100 are in the next table, without `tableau` and `CSR`, which only build
  a record.

| Function | Gain | Compiled time | Reason |
| --- | --- | --- | --- |
| `thomas`, `thetaMethod` (pde-and-structures) | 33, 53 | 76 µs, 756 µs | creation of arrays (CE-3228) |
| `lcg` (graph-algorithms, data-structures) | 80, 90 | 154 µs, 123 µs | creation of arrays (CE-3228) |
| `percentile` (statistics) | 99 | 7.8 µs | none: a sort of a long list |
| `gammaEncode`, `isoText` | 28, 32 | 1.3 µs, 2.3 µs | work on strings; not examined |

## What stops compilation

The first cause that the compiler reports for the call, and the share of the
interpreter's time of the functions that it stops. **A function often has a
second cause behind the first**: with the record types written out in 23
programs, which removes the cause "record parameter" for many functions, only
one more function compiled. So the shares do not add up to a gain.

| First cause | Functions | Time |
| --- | --- | --- |
| a value of a sum type or of another type of the program, `circle(2)` | 107 | 15% |
| a parameter that is a record, or a list of records | 89 | 14% |
| an object as an argument | 71 | 9% |
| a local that holds a list of a type that is not settled | 28 | 8% |
| an array of `integer`, `boolean` or another type with no machine cell | 17 | 6% |
| a read or a write of a record that is not at a constant position | 18 | 6% |
| a function as an argument | 38 | 6% |
| an operator with no compiled form (`ReplaceAll` 10, `SetFrom` 5, `IntegerSqrt` 3, `Eigenvalues` 3, …) | 42 | 4% |
| a call made for its effect | 29 | 3% |
| a declared result that the body does not prove | 14 | 2% |
| a `match` with a guard or a structured pattern | 11 | 1% |
| others | 176 | 17% |

Types that the program defines are the main obstacle: sum types, records and
objects are the first three causes.

## Issues

| Issue | Finding |
| --- | --- |
| CE-3228 | the creation of an array costs about 0.3 µs for each cell; the fast path exists and is not reached |
| CE-3230 | `let x = 0; while x < n { x = x + 1 }; x` declines when the result is declared `-> integer` |
| CE-3232 | a record parameter compiles when its type is written out, and declines when the type has a name |
| CE-3234 | `(1103515245 * x + 12345) % 2147483648` gives other numbers when compiled; it will give `NaN` |
| CE-3226 | `ndSolve` gives its call back when automatic compilation is off |

## Capabilities to consider

These are not defects. Only the first one is recorded elsewhere.

1. Sum types, and `match` on them, in compiled JavaScript (CE-3236 in
   `ROADMAP.md`). The bytecode machine and the circuit solver need them.
2. `array<integer>` and `array<boolean>`: the usual way to write a sieve or a
   table. The compiler asks for a range, `integer<0..255>`.
3. A named function or a function literal as an argument: every solver
   (`rk4(f, …)`, `bisect(f, …)`) takes one.
4. `--compile` that compiles the functions that it can and interprets the rest.
   Today one decline stops the whole program.

## Measured again, December 16, 2026

Same machine and script, at `f5e006d25f48383c9bc093b1baa05ccbdcd71120`.

| Measure | December 15 | December 16 | December 16, programs rewritten |
| --- | --- | --- | --- |
| Functions that compile, as called | 95 of 739 | 194 of 738 | 198 of 735 |
| Part of the interpreter time that they cover | 9.5% | 33.5% | 33.6% |
| Median gain of the functions that were timed | 12,000 | 16,500 | 16,200 |

No function that compiled on December 15 declines on the unchanged programs,
and none became 3 times slower. Four values differ: the two `lcg` and `mtInit`
(CE-3234), and an absent result that is `null` in place of `undefined`.

The last column is for the programs without the workarounds of closed issues
and without functions that only rename a library function. With
`bitShiftRight`, `bitXor` and `matrixMultiply` called directly, `gmul`,
`mixColumn`, `xorshift32`, `mtFirst`, `onQubit` and `partialTrace` also
compile. `mtFirst` then gives other values, because it calls `mtInit`
(CE-3234).
`bitXor` in place of sums of binary digits makes the compiled `crc32` of
`hashes-and-ciphers` 30 times faster (0.22 ms, now 0.007 ms), and the
interpreted program takes 2.8 s in place of 6.6 s. Three functions no longer
compile in their shorter form: `ctrb` (`dot` of a matrix power and a field),
`tanhSinh` (`N` of a term whose type may be a list) and `rsaKeyFromPrimes` (it
calls a function that has a `RuntimeError` branch).

Open: CE-3228 (array creation; `thomas`, `thetaMethod` and `lcg` still have the
smallest gains) and CE-3234. CE-3230 and CE-3232 are fixed. What stops the
other functions is in
[`compile-declines-2026-12-16.md`](compile-declines-2026-12-16.md).

## Measured again, December 17, 2026

Same machine and script, at `fec6334efc7e95e5cdf06760c3625d996f1d1eef`. The
tree also held the uncommitted work of another session on the compilation of
the distribution functions.

| Measure | December 16 | December 17 |
| --- | --- | --- |
| Functions that compile, as called | 198 of 735 | 222 of 733 |
| Part of the interpreter time that they cover | 33.6% | 34.7% |
| Median gain of the functions that were timed | 16,200 | 15,300 |
| Time of the 26 programs, interpreted | 123.3 s | 131.7 s |

28 functions compile that declined on December 16, among them
`canonicalTriples`, `toCSR` and `jacobi` of `sparse-matrices`, `dayNumber` and
the five functions of `quantitative-finance` that call it, `bfs`,
`dfsPreorder` and `bellmanFord` of `graph-algorithms`, and `ctrb` and
`tanhSinh` again. They are small functions: the part of the interpreter time
moves by one point.

Four functions that compiled now decline. For `Graph`, `stages` and `onQubit`
the slowest call is another one than on December 16, and its operands decline:
the script compiles each function with the operands of its slowest call, so
the count moves by a few functions from one run to the next. `fourierCoefficients`
of `symbolic-calculus` declines because the program now asks for the value of
its parameters with `evaluate`, which makes the integrand a symbolic formula.

The values that differ are those of December 16: the two `lcg`, `mtInit` and
`mtFirst` (CE-3234), and an absent result that is `null` in place of
`undefined`.

What stops the other functions, by part of the interpreter time of the 26
programs (run of the same day at `cc0923068c72feb6d113bd582515c78ab8c9141c`):

| Cause | Part | Functions |
| --- | --- | --- |
| A value that is a variant, a record or an object | 18.5% | 73 |
| A function passed or stored as a value | 9% | 34 |
| A list parameter with no element type | 5.1% | 43 |
| An operator with no compiled form (`ReplaceAll`, `RuntimeError`) | 4.0% | 24 |
| A call of a procedure, whose value Nothing is read | 3.2% | 30 |

In the programs, 30 calls of `listFrom` around a comprehension, a `map`, a
`filter` or a range were removed: the results, the run times and the verdicts
of the compiler are the same without them. Three others, in the checks of
`polynomial-algebra`, were removed after the fix of CE-3178: before it, the
argument of a check was computed twice without them. `circuits-and-control` calls
`integerString(m, 2, width)` in place of its own `toBits`, and loses two
compiled functions, because `IntegerString` with a width does not compile
(CE-3398).

## Measured again, December 18, 2026

Same machine and script, at `eb9fedd8b02a790df0f64ca93efe1c06708120d3`, in a
worktree with no uncommitted work. The machine was loaded when the run started
(load average 23 on 18 cores) and not at its end (5), so the times of the first
programs are less sure than the others.

| Measure | December 17 | December 18 |
| --- | --- | --- |
| Functions that compile, as called | 222 of 733 | 285 of 733 |
| Part of the interpreter time that they cover | 34.7% | 38.1% |
| Median gain of the functions that were timed | 15,300 | 14,700 |
| Time of the 26 programs, interpreted | 131.7 s | 130.4 s |

64 functions compile that declined on December 17. 32 of them take an object,
among them the heaps, the trie, the deque and the cache of `data-structures`, the heap and
the union-find of `graph-algorithms`, the cursor of `text-and-data`. The script
gives a verdict for these and no time, because the program may have changed the
object since the call. Among the 32 others: `verlet` and `observedOrder` of
`ode-solvers`, `crr` of `quantitative-finance`, `maxFlow`, `dijkstra` and
`floydWarshall` of `graph-algorithms`, `forwardSub`, `backSub` and `lowerSolve`
of `linear-algebra`, `sorSweep` and `cooFromDense` of `sparse-matrices`, `ks2`
of `statistics`, and `dwtStep` of `signal-processing`.

One function that compiled declines, `partialTrace` of `quantum-computing`: its
slowest call is another one than on December 17.

The work of this day on lists that the compiled code does not need to build
(ROADMAP CE-3498) does not show in the times: for the 127 functions that
compile on both days with the same call, the median of the compiled time is
the same (ratio 0.99). The lists of these programs are short. One function is
much faster, `thetaMethod` of `pde-and-structures` (0.036 ms, now 0.006 ms);
the change that did it was not looked for.

The values that differ:

- The two `lcg` return zeros after the first number (CE-3500). On December 17
  they returned other numbers (CE-3234).
- `mtInit` and `mtFirst` throw `incompatible-type`, as
  `docs/COMPILATION-MODEL.md` says for a `NaN` stored in an `array<integer>`.
- Three absent results are `null` in place of `undefined` (`raySphere`,
  `lookup`, `floorKey`).
- `observedOrder` gives 4.79005, and the interpreter 4.79000. The function
  takes the logarithm of a ratio of two errors, and the smaller error is
  1.4e-11 on a value near 0.37: the rounding of a double shows at the fifth
  digit, and the interpreter computes with 21 digits. The check of the program
  allows 0.25.

What stops the other functions, by part of the interpreter time of the 26
programs. The functions that decline hold 61.9% of it.

| Cause | Part | Functions |
| --- | --- | --- |
| A `for` loop whose value is read (`compileNode` of `monkey-interpreter`) | 9.9% | 1 |
| A function passed or stored as a value, or read from a field of a record | 7.4% | 29 |
| A value that is a variant, or a local of a variant or record type | 7.1% | 43 |
| An operator with no compiled form (`ReplaceAll` 7, `Eigenvalues` 3, `RuntimeError` 3, …) | 6.1% | 27 |
| A field of an object that the compiler does not read | 5.9% | 26 |
| An array as the result, or an array of expressions | 3.5% | 16 |
| A recursive call with a record parameter or result (`fftRadix2`) | 3.5% | 4 |
| A list parameter with no element type | 2.7% | 39 |

In the programs, `outer` of `optimization` declares its parameters
`list<real>`. With `list`, the type of the product of two elements is now a
number or a list, because a list with no element type can hold lists, and the
function declined.

## Measured again, December 19, 2026

Same machine and script, at `add46a88adf540495a04849e0f613f39a8738b5b`, in a
worktree with no uncommitted work, 101 commits after the run of December 18.
The load average was 9 on 18 cores when the run started and 3 at its end.

| Measure | December 18 | December 19 |
| --- | --- | --- |
| Functions that compile, as called | 285 of 733 | 301 of 733 |
| Part of the interpreter time that they cover | 38.1% | 40.8% |
| Median gain of the functions that were timed | 14,700 | 15,900 |
| Time of the 26 programs, interpreted | 130.4 s | 116.9 s |

The 26 programs pass in both modes. On December 18, `chemistry` had one failed
check.

16 functions compile that declined on December 18, and none that compiled
declines. By interpreter time: `stages` of `ode-solvers` (a `ReplaceAll` of a
formula), `gillespie` of `chemistry` (a function stored as a value), `normals` and
`mcCall` of `quantitative-finance` (a comprehension of random pairs), `matmul`
of `linear-algebra`, `fromRoman` of `text-and-data` and `molarMass` of
`chemistry` (a dictionary read at a computed key), `codeLengths` of
`compression-codecs` (a `match` on a tree), `splineMoments` of
`interpolation-quadrature`, and `set`, `pushBack`, `pushFront` and `grow` of
`data-structures`.

For the 168 functions that compile on both days with the same call, the median
of the compiled time is the same (ratio 0.98). Three are much faster:
`symplecticEuler` (0.029 ms, now 0.002 ms) and `verlet` (0.103 ms, now
0.014 ms) of `ode-solvers`, and `lzssDecode` of `compression-codecs`
(0.0011 ms, now 0.0002 ms). The changes that did it were not looked for.

The interpreter is faster for `polynomial-algebra` (17.1 s, now 11.5 s) and
`number-theory` (5.2 s, now 4.1 s). `machine-learning` takes 7.0 s, and took
6.4 s; the cause was not looked for.

The values that differ:

- The two `lcg` throw `incompatible-type` (CE-3500, fixed): the remainder of a
  product past 2^53 is `NaN`, and the store in an array of a ranged integer
  type now refuses it. On December 18 they returned zeros.
- `mtInit` and `mtFirst` throw `incompatible-type`, as on December 18.
- `observedOrder` gives 4.79005, as on December 18.
- The three absent results that were `null` are now `undefined`, as in the
  interpreter (`raySphere`, `lookup`, `floorKey`).

What stops the other functions, by part of the interpreter time of the 26
programs. The functions that decline hold 59.2% of it. The causes are grouped
by the text of the decline, with one rule for both days, so the December 18
column is not the table of that section.

| Cause | December 18 | December 19 | Functions |
| --- | --- | --- | --- |
| A value that is a variant, or a local of a variant or record type | 10.8% | 10.8% | 91 |
| A `for` loop whose value is read (`compileNode` of `monkey-interpreter`) | 9.9% | 10.3% | 1 |
| A field of an object that the compiler does not read or write | 7.1% | 7.4% | 44 |
| A function passed or stored as a value, or read from a field of a record | 7.4% | 5.7% | 22 |
| An operator with no compiled form (`ReplaceAll` 6, `RuntimeError` 4, `Eigenvalues` 3, …) | 6.1% | 4.9% | 28 |
| A recursive call with a record parameter or result (`fftRadix2`) | 3.5% | 3.2% | 4 |
| An array as the result, or an array of expressions | 2.8% | 3.1% | 6 |
| A list parameter with no element type | 1.8% | 1.6% | 27 |
| Every other cause | 12.5% | 12.2% | 209 |

In the programs, four workarounds were looked at again after the run:

- `luFactor` of `linear-algebra` swaps its rows with
  `(U[k], U[p]) := (U[p], U[k])` (CE-3140, fixed).
- `optimization` writes `abs(newtonTrace - wallisRoot)` (CE-3348, fixed).
- The heap of `data-structures` kept a temporary for its swaps: the
  destructuring form ran in the interpreter and did not compile, and with it
  `siftUp`, `siftDown`, `heapPush` and `heapPop` declined (CE-3602, fixed).
- `data-structures` keeps `type number is Ordered`. `type integer is Ordered`
  runs in the interpreter (CE-3142, fixed), and with it the eight functions
  that call `compare` on a key decline (`insert`, `contains`, `lowerBound`,
  `put`, `lookup`, `floorKey`, `ceilingKey`, `countBetween`): the compiled
  code proves only `number` for the key, and `docs/COMPILATION-MODEL.md`,
  "Protocol methods", says that such a receiver declines.

Two workarounds stay for a cause that is still there: `expand` of a call of a
function whose body is a block (CE-3600, in `interpolation-quadrature`), and
a recursive function that builds a formula, which is not unrolled (the limit
that the decision on CE-3162 kept, in `symbolic-calculus`).

## Limits

- One call of each function was measured, the slowest.
- The interpreter was measured as the baseline only. Its slowest functions were
  not examined.
- The text of a decline is the first cause that the compiler meets.
