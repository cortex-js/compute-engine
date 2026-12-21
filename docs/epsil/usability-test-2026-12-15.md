# Epsil usability and functional test, 2026-12-15

This test asked two questions. Can a person say what they mean in Epsil, simply
and clearly? Do the programs then give the right results?

We wrote 26 programs of 500 to 1,151 lines, most of them ports of known Python,
Julia, Mathematica or textbook code. Each program checks itself against
reference values. The programs are in `test/epsil/applications/`, and the
nightly run executes them.

## Result in short

- **All 1,589 checks of the 26 programs pass** on the engine with the fixes of
  this test. On the engine before the fixes, 7 checks failed, and the programs
  had 133 comments that described a workaround.
- **The test found 75 defects and gaps.** 15 are fixed in the same change, and
  60 are open issues. Five of the open ones wait for a decision.
- **The main problem is not wrong arithmetic. It is silence.** A wrong
  arithmetic result was rare. The usual failure was an expression that stayed
  unevaluated, gave no diagnostic, and then made an `if`, a guard or a
  comparison do nothing.
- **The second problem is speed.** A loop turn costs 20 to 100 microseconds, and
  none of the 26 programs compiles, because `--compile` declines at the first
  `type` statement.
- **The language reads well.** Sum types with `match`, exact arithmetic,
  broadcasting, destructuring and units made many programs shorter and closer to
  the textbook than the Python original.

## Method

Language models wrote the programs from the user documentation in
`src/epsil/docs/`, two programs for each author. They noted each place where the
language refused, surprised or slowed them. Expected values come from numpy,
scipy, sympy, networkx, published tables or exact identities. The authors
changed expected values on purpose in each program to make sure that its checks
can fail.

The authors know Python much better than Epsil, so the list of mistakes below
shows what a Python programmer does first. It is not a study with human users.

### The test helper hid failures at first

The first version of the helper was:

```epsil skip
if actual == expected { passed = passed + 1 } else { failed = failed + 1 }
```

When a defect left `actual` unevaluated, the condition was neither true nor
false, neither branch ran, and the check disappeared from the count. This hid
six failed checks in `quantum-computing`. The helper now uses
`isTrue(actual == expected)`. The same thing happened to a comprehension guard:
the last check of `compression-codecs` said that all codecs were right, but no
codec had run. Both cases are in the language, not only in the helper: see
CE-3078 and CE-3198.

## The programs

Times are for one run in the interpreter, on an M-series Mac, with the fixes.

| Program | What it is | Lines | Checks | Seconds |
| --- | --- | ---: | ---: | ---: |
| `bioinformatics` | the core of Biopython: FASTA, alignment, HMM, phylogeny | 568 | 42 | 2.6 |
| `chemistry` | formula parser, balancing, equilibria, kinetics, with units | 778 | 57 | 4.4 |
| `circuits-and-control` | circuit simulator (nodal analysis) and control toolbox | 849 | 67 | 4.7 |
| `compression-codecs` | Huffman, LZSS, LZW, BWT, arithmetic coding, Hamming, CRC-32 | 690 | 47 | 7.9 |
| `computational-geometry` | hulls, triangulation, intersections, quaternions | 800 | 63 | 3.0 |
| `data-structures` | heap, trees, tries, queues, with objects and protocols | 838 | 56 | 8.8 |
| `graph-algorithms` | a small NetworkX | 985 | 64 | 4.8 |
| `hashes-and-ciphers` | SHA-256, AES, ChaCha20 and other bit-level code | 668 | 40 | 5.4 |
| `interpolation-quadrature` | splines, barycentric and Padé forms, quadrature rules | 728 | 66 | 3.4 |
| `linear-algebra` | LU, QR, eigenvalues and SVD, after JAMA | 782 | 81 | 2.8 |
| `machine-learning` | the scikit-learn Iris notebook | 691 | 53 | 5.7 |
| `monkey-interpreter` | lexer, parser, evaluator and bytecode VM of the Monkey language | 1,151 | 30 | 12.9 |
| `number-theory` | primes, modular arithmetic, continued fractions, elliptic curves | 753 | 72 | 4.3 |
| `ode-solvers` | Runge-Kutta tableaux, Dormand-Prince, implicit and symplectic methods | 628 | 49 | 9.4 |
| `optimization` | scipy.optimize: Nelder-Mead, BFGS, simplex, root finding | 673 | 42 | 3.7 |
| `orbital-mechanics` | Kepler, Lambert and transfers, after poliastro, with units | 716 | 56 | 2.2 |
| `pde-and-structures` | heat, wave and Poisson equations, trusses and beams | 500 | 65 | 4.3 |
| `polynomial-algebra` | GCD, factorization, Gröbner bases | 884 | 64 | 9.3 |
| `quantitative-finance` | bonds, Black-Scholes, trees, portfolios | 716 | 79 | 2.7 |
| `quantum-computing` | state-vector simulator, after Qiskit | 676 | 75 | 2.7 |
| `search-and-puzzles` | Sudoku, n-queens, A*, dynamic programming | 1,030 | 50 | 3.5 |
| `signal-processing` | FFT, filters, spectra, wavelets, after scipy.signal | 621 | 69 | 4.2 |
| `sparse-matrices` | CSR matrices, CG, GMRES, PageRank, after scipy.sparse | 694 | 60 | 3.5 |
| `statistics` | distributions, tests, regression, after scipy.stats | 705 | 87 | 3.1 |
| `symbolic-calculus` | a Mathematica-style calculus notebook | 718 | 108 | 2.0 |
| `text-and-data` | JSON, CSV, text layout, dates | 1,090 | 47 | 2.7 |

## Functional deficiencies

### 1. A failure is often silent (the most important theme)

An expression that cannot be evaluated stays as it is. This is right for
algebra, and it is wrong when the program meant to compute a number.

| Case | What happens | Issue |
| --- | --- | --- |
| `if` with an undecided condition | neither branch runs, no message | CE-3078 |
| comprehension guard that is undecided | the element is left out, no message | CE-3198 |
| call of a function that does not exist (`cumulativeSum(xs)`) | the call stays, with no warning when no library name is close | idea |
| `replaceAll(e, t -> 0)` | `->` makes a dictionary entry, the call stays | idea |
| `solve`, `findRoot`, `expand`, `polynomial` with an argument they do not read | the call stays | CE-3112, CE-3122, CE-3164, CE-3176 |
| `replaceAll(k[2], …)`, `replaceAll(D(g, t), …)` | the replacement is lost | CE-3160 |
| `D(f, v)` or `polynomialDegree(f, v)` with `v` a parameter | gives `0` | CE-3188 |
| `solve(eqs, vs)` with `vs` a variable | gives `[]`, "no solution" | CE-3186 |
| `sort` of a list of tuples | the list stays in its first order | CE-3084 |

Recommendation: decide CE-3078 first. An `if` statement with blocks that cannot
choose a branch should be an error, as a `while` is today. That one change would
have shown most of the defects of this test at the line where they happened.

### 2. Lazy collections

A `map`, a `filter` and a comprehension are recipes that run when they are read.
NumPy, Julia and Mathematica compute the list when it is written, and every
author expected that.

Fixed: a recipe that leaves a function call keeps the local variables of that
call, and is computed once when it is assigned (CE-3056). This was the defect
that most programs met: wrong names, unevaluated results, an AES key schedule
that took 41 seconds in place of 1.6.

Open:

- A recipe with an effect runs the effect again at each read (CE-3190, needs a
  decision).
- A `const` computes its list again at each read, and a `let` does not
  (CE-3178). One program did not finish in 300 seconds for this reason, and ran
  in 6 seconds with `let`.
- A list and an equal recipe can compare as different (CE-3170).
- An assignment of a very long filter uses all the memory (CE-3184).

### 3. Static types that are too wide or too narrow

The check before the run refuses correct programs:

- `dot(a, b)` has the type `value`, so `inverse(dot(a, b))` is refused (CE-3080).
  Six programs worked around this one.
- A copy with one field changed, `{...p, x: 1}`, is refused where `p` is accepted
  (CE-3086). The same holds for a record built by a comprehension (CE-3124).
- `let R = zero()` gives `R` the type of that one variant, so the next variant is
  refused. Five programs met this. Workaround: an annotation.
- `length(keys(d))` cannot be stored in a `dictionary<integer>` (CE-3092).
- `NaN` is accepted at a `real` parameter and refused in a `real` field
  (CE-3194).
- A local function that stores into an array of its host is accepted in a loop
  and refused as the argument of `count` (CE-3208).

And it misses mistakes that the run then reports: a plain record returned as a
nominal type (CE-3196), and mistakes in a `match` case (CE-3098). A function that
states an effect is never checked, also at run time:
`function m(k) scope -> integer` can return a string (CE-3206).

### 4. Speed

| Measure | Value |
| --- | --- |
| one loop turn with a few operations | 20 to 100 µs |
| FFT of 512 points, written in Epsil | about 7.5 s |
| one block of SHA-256 | 0.35 s |
| one Miller-Rabin round | 3 to 7 ms |
| start of a program with 200 functions | 1.4 s (over 10 s before the fix of CE-3074) |

The authors of ten programs recorded speed as a deficiency. They reduced the
size of their problems to stay near 5 seconds. Two points matter most:

- **`--compile` declined all 26 programs**, each time at the first `type`
  statement. The compiler is the answer to slow loops, and a program with one
  type declaration cannot use it. This is documented, but it is the largest gap
  between what the language offers and what a user of it can reach.
- The first `match` on a tree takes a time that grows with the whole tree
  (CE-3134), and checking a program of 100 functions takes 3 s (CE-3192).

There is no machine-float mode: all decimal arithmetic has 21 digits, and the
working precision cannot be set from a program.

## Ergonomic deficiencies

Ranked by the number of programs whose author recorded it.

| Programs | Deficiency | Today | Suggestion |
| --- | --- | --- | --- |
| 8 | The second clause of a comprehension is `, b in B`. The Python form `for a in A for b in B` gives only "Unexpected symbol `for`". | error | say "separate the clauses with a comma", or accept the form |
| 6 | `type P = record{…}` makes a nominal type that refuses a plain record. The everyday case needs `type alias`. | error at the call | name `type alias` in the message |
| 5 | A variable that starts with a variant cannot take another variant. | error | infer the sum type |
| 5 | No bitwise operators on integers. | digits in lists | CE-3102 |
| 5 | `10^-3` and `xs[2..-1]` are syntax errors, because `^-` and `..-` read as one operator. | error | CE-3132, needs a decision |
| 4 | An unknown function gives no message when no library name is close. | silent | always warn for a call of an undefined name at the top level |
| 4 | Precision cannot be set, and `N(x, 40) * 2` falls back to 21 digits. | silent | a pragma |
| 3 | `t -> 0` is not a rule in `replaceAll`. | silent | accept it, or give an error |
| 3 | The slice of a string is a list of characters, so `s[1..3] == "abc"` gives a list. | silent | return a string |
| 3 | `[k]` means a computed key in a dictionary literal, but not in a comprehension. | confusing error | CE-3182 |
| 2 | `{` and `}` must be escaped in every ordinary string. | error | none, document it earlier |
| 2 | `fold(f, start, xs)` and `reduce(xs, f, start)` take their arguments in different orders. | error | one order |
| 5 | A type written on two lines stops `epsil format` for the whole file. | error | CE-3204 |
| 2 | The recursion limit of 256 calls has no option. | error | a CLI option |

Smaller points, each from one or two programs: no early `return`; no
`enumerate`; no fixed-decimal formatting; no timer to measure a section;
`let x = missing` with no type can hold only `missing`, and the error came late
(CE-3156); `p.x = 3` is refused on a record
while `p["x"] = 3` works; a `for` loop cannot be the body of a `match` case; a
pipe stage receives the whole list of strings or tuples, not each element;
`norm`, `dot` and `cross` refuse quantities with units.

## What works well

- **Sum types with `match`.** The Monkey interpreter, the JSON parser, the
  elliptic-curve addition and the circuit stamps read like their definitions.
- **Exact arithmetic with `==`.** Butcher tableaux, quantum amplitudes, the bond
  bootstrap and the simplex tableau are checked as equalities, with no
  tolerance.
- **Broadcasting.** One RK4 step works for numbers and for vectors, and finite
  difference stencils take one line.
- **Destructuring.** `(a, b) := (b, a)` removes most temporary variables.
- **Units in literals.** `sqrt(muEarth / r)` gives km/s.
- **Symbolic help in numeric code.** `derivative(f)` gives Newton's method its
  derivative, and `D` gave all five Black-Scholes Greeks.
- **Repeatable random numbers**, with `withRandomSeed`.
- **Diagnostics for common foreign syntax** were clear when they existed.

## Defects fixed in this change

| Issue | What was wrong |
| --- | --- |
| CE-3056 | a lazy collection that left a call lost its locals, stayed unevaluated or ran again |
| CE-3058, CE-3174 | the pin `= lim` of a `const`, and the pin `= e`, never matched |
| CE-3060 | a variant named like a library function ran the library function |
| CE-3062 | a nominal record with a function field gave no field |
| CE-3064 | a recursive local function forced the `scope` effect on its host |
| CE-3066 | a `random` function was refused with "any effects" |
| CE-3068 | `f(...ys)` with a computed list stayed unevaluated |
| CE-3070 | an error in the callback of `stringReplace`, `sort`, `ordering`, `groupBy` or `chunkBy` was lost |
| CE-3072 | a returned record was not checked against the declared result |
| CE-3074 | the load time grew with the square of the number of functions |
| CE-3104 | a returned function literal that updates an object never ran |
| CE-3106 | `jacobianMatrix` gave zeros when the variables were in a variable |
| CE-3108 | `replaceAll` ignored a computed list of rules |
| CE-3110 | `solve(D(f, x) == 0, x)` stayed unevaluated |

The unit `J/(mol*K)` can now be written as a literal, and `epsil format` accepts
a protocol member whose result type ends with `>`.

## Decisions needed

1. **CE-3078: what does an `if` do when its condition is undecided?**
   Recommended: an error for a statement `if` with blocks. An `if` in a formula
   stays symbolic.
2. **CE-3190: is a recipe with an effect computed once?** Recommended: yes, when
   it is assigned or passed to a function.
3. **CE-3132: do `10^-3` and `x=-1` parse?** Recommended: yes, split the run of
   operator characters when no such operator exists.
4. **CE-3156: how does a program say "no value yet"?** Recommended: an optional
   type, `T?`. _Correction:_ the language has the form already,
   `let x: integer = missing`; the test programs did not use it.
5. **CE-3146: what is `0^0`?** Recommended: keep `NaN` and document it.

_Answers of 2026-12-15:_ 1, 2 and 3 as recommended. For 4, a clear error for
`let x = missing` and a documented form. For 5, `0^0` is 1, and it stays an
indeterminate form in `Limit`. These five changes were made on the same day,
and the issues are closed; the sections above describe the language before them.

## Limits of this test

- The authors were language models, not people who learn the language.
- The programs test the interpreter. The compiler declined all of them, so this
  test says nothing about the values of compiled code.
- Some findings could not be reduced to a short program: a filter in a
  Gram-Schmidt step with "incompatible dimensions" (`sparse-matrices`), and
  contradictory messages about the effects of a function with a memo table
  (`polynomial-algebra`). They are described in comments in those programs and
  have no issue.
