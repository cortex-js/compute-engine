---
title: Epsil Examples
sidebar_label: Examples
slug: /epsil/examples/
description: "Complete, executable Epsil programs — from simple iteration to symbolic computation — each one verified by the documentation test suite."
hide_title: true
date: Last Modified
---
# Examples

Explore a language feature here, follow a worked problem in the
[Cookbook](/cookbook/) or try the [Exercises](/exercises/) with hints
and automatic checks. Each program stands on its own. Use **Open in
playground** to change the inputs and run it.

## Find an example

| Topic | Example | Cookbook | Exercise |
| --- | --- | --- | --- |
| Arithmetic | [Exact fractions](#exact-and-symbolic-computation) | [Compound interest](/cookbook/#compound-interest) | [Share a pizza](/exercises/#fractions) |
| Measurements | [Units](#units-and-measurements) | [Convert a speed](/cookbook/#speed) | [Speed of light](/exercises/#light) |
| Collections | [Comprehensions](#iteration-and-accumulation) | [Pascal’s triangle](/cookbook/#pascal) | [Ten squares](/exercises/#squares) |
| Statistics | [Selection and summaries](#collections) | [Calibrate a sensor](/cookbook/#calibration) | [Clean the readings](/exercises/#sensors) |
| Number theory | [Integers](#integers-and-number-theory) | [Twin primes](/cookbook/#twin-primes) | [Prime squares](/exercises/#prime-squares) · [Prime search](/exercises/#prime-search) |
| Physics | [Calculus](#calculus) | [Fit a trajectory](/cookbook/#curve-fit) | [Catch the peak](/exercises/#peak) |
| Probability | [Monte Carlo methods](#numeric-methods) | [Roll two dice](/cookbook/#dice) | [Three sixes](/exercises/#dice) · [Test the prediction](/exercises/#simulation) |

For more worked problems, [compare pricing plans](/cookbook/#break-even),
[find a triangle's area](/cookbook/#triangle) or
[propagate uncertainty](/cookbook/#uncertainty).
For text and structured data, try [counting words](#strings),
[building a frequency table](#dictionaries) or
[parsing JSON](#a-complete-program-parsing-json).

## Reading the programs

A few idioms these programs rely on (the [Style Guide](/epsil/style/)
collects them all, with the reasons):

- Use a comprehension such as `[k^2 for k in 1..5]` to produce values.
  Use a loop for effects or when each step updates the state for the next.
- `1..n` includes both endpoints. In `1..n |> _^2 |> sum`, `_` stands for
  each element. In a call such as `xs |> take(_, 3)`, it marks the argument
  that receives the whole collection.
- `a if c else b` is the conditional expression — the same `If` as
  `if c { a } else { b }`, without the braces.
- Collection **literals** evaluate their elements; lazy **operators**
  (`Range`, `map`, `filter`) are generators that enumerate on demand (see
  [Evaluation](/epsil/evaluation/)).
- `a % b` is the remainder (`Mod`), and a postfix `!` is the factorial. The
  `!` must directly follow its operand (`n!`; `x != y` is still ≠).
- A tuple pattern binds several names at once — `let (q, r) = …` declares
  them, `(a, b) := …` writes ones that already exist. The right side is
  evaluated before anything is written, so `(a, b) := (b, a)` swaps. It must
  be spelled `:=` (see [declarations](/epsil/declarations/)).

## Iteration and Accumulation

**Sum of the multiples of 3 or 5 below 100.** The comprehension tests
each number once, so a multiple of both, like 15, contributes only once.

```epsil
[k for k in 1..99 if k % 3 == 0 or k % 5 == 0] |> sum
// ➔ 2318
```

**FizzBuzz, as a value.** `if`/`else` is an expression, so the whole program
is a single `map` — no printing, no mutation:

```epsil
1..15 |> map(k =>
  if k % 15 == 0 { "FizzBuzz" }
  else if k % 3 == 0 { "Fizz" }
  else if k % 5 == 0 { "Buzz" }
  else { k })
// ➔ [1, 2, "Fizz", 4, "Buzz", "Fizz", 7, 8, "Fizz", "Buzz", 11, "Fizz", 13, 14, "FizzBuzz"]
```

**Collatz stopping time.** A `while` loop whose body chooses the next value
with a conditional expression:

```epsil
let n = 27
let steps = 0
while n != 1 {
  n = n / 2 if n % 2 == 0 else 3n + 1
  steps = steps + 1
}
steps
// ➔ 111
```

**Euclid's algorithm.** The classic GCD. The loop step rewrites the pair at
once with a destructuring assignment, so no temporary is needed — the right
side is fully evaluated before either name is written:

```epsil
let a = 1071
let b = 462
while b != 0 {
  (a, b) := (b, a % b)
}
a
// ➔ 21
```

**Take the first three squares.** The comprehension can generate squares
indefinitely. `take` limits the result before `listFrom` builds the list.

```epsil
[k^2 for k in 1..oo] |> take(_, 3) |> listFrom
// ➔ [1, 4, 9]
```

**Iterative Fibonacci.** The same pair-carrying step — `(a, b) := (b, a + b)`
is the whole loop body:

```epsil
let a = 0
let b = 1
for k in 1..20 {
  (a, b) := (b, a + b)
}
a
// ➔ 6765
```

**A trial-division primality test.** A function with a typed parameter and a
block body, used to count the primes below 100:

```epsil
isPrime(n: integer) = if n < 2 { False } else {
  let d = 2
  let prime = True
  while d * d <= n {
    if n % d == 0 { prime = False; d = n } else { d = d + 1 }
  }
  prime
}
2..99 |> filter(isPrime) |> length
// ➔ 25
```

## Control Flow and Predicates

**All pairs.** The second index runs from 1 to 3 for each value of the
first. Summing the nine products gives (1 + 2 + 3)².

```epsil
[i * j for i in 1..3, j in 1..3] |> sum
// ➔ 36
```

**Chained comparisons.** A chain like `1 < x <= 4` reads as the conjunction
`1 < x and x <= 4`:

```epsil
let x = 4
let y = 5
(1 < x <= 4, 1 < y <= 4)
// ➔ (true, false)
```

**A truth table**, over the four boolean pairs. `map` applies the function
to each pair, and `p[1]` and `p[2]` read its two components:

```epsil
[(True, True), (True, False), (False, True), (False, False)]
  |> map(p => p[1] and p[2])
// ➔ [true, false, false, false]
```

The same table with a [tuple pattern
parameter](/epsil/operators/#anonymous-functions), which names the two
components instead of indexing them. The extra parentheses are what make it
ONE parameter taking a pair, rather than two parameters:

```epsil
[(True, True), (True, False), (False, True), (False, False)]
  |> map(((p, q)) => p and q)
// ➔ [true, false, false, false]
```

## Integers and Number Theory

**Modular exponentiation.** `a^b % m` is computed exactly, then reduced. By
Fermat's little theorem 7¹² ≡ 1 (mod 13), and 222 = 18·12 + 6, so:

```epsil
(7^222) % 13
// ➔ 12
```

**gcd/lcm, factorization and divisors** of a number:

```epsil
(gcd(48, 36), lcm(48, 36), factorInteger(360), divisors(28))
// ➔ (12, 144, [(2, 3), (3, 2), (5, 1)], [1, 2, 4, 7, 14, 28])
```

**Returning several values.** A function returns a tuple, and a destructuring
declaration unpacks it into names in one statement:

```epsil
divmod(a: integer, b: integer) = (floor(a / b), a % b)
let (q, r) = divmod(2026, 7)
(q, r)
// ➔ (289, 3)
```

**Arbitrary-precision integers.** Start with the pair (0, 1). Each step
of `fold` unpacks the pair into `a` and `b` and returns the next pair.
After 200 steps the first member is F(200), still exact.

```epsil
let (result, _) = 1..200 |> fold(((a, b), _) => (b, a + b), (0, 1))
result
// ➔ 280571172992510140037611932413038677189525
```

## Recursion

A recursive function refers to itself by name — a one-step definition just
works, because the name is declared before the body is processed. Definition
statements **accumulate**: repeating a name with a different parameter list
adds a *clause*, and a call dispatches to the most specific clause that
matches — so a base case is a literal-parameter clause rather than an `if`
(see [Multiple clauses](/epsil/control-flow/#multiple-clauses-literal-parameters)):

```epsil
fact(0) = 1
fact(n: integer) = n * fact(n - 1)
fact(10)
// ➔ 3628800
```

**Multi-clause Fibonacci**, with two base clauses:

```epsil
fib(0) = 0
fib(1) = 1
fib(n: integer) = fib(n - 1) + fib(n - 2)
1..10 |> map(fib)
// ➔ [1, 1, 2, 3, 5, 8, 13, 21, 34, 55]
```

A single-clause spelling with a conditional is equivalent
(`fact(n) = 1 if n <= 1 else n * fact(n - 1)`), as is the two-step form —
declare with `let`, then assign a `=>` function literal. *Mutually* recursive functions
need no declaration ceremony either: a call to a name that a later statement
defines is resolved when that definition runs, in every form above.

```epsil
even(n) = true if n == 0 else odd(n - 1)
odd(n) = false if n == 0 else even(n - 1)
[even(4), odd(7)]
// ➔ [true, true]
```

## Higher-Order Functions

Functions are values: they can be passed as arguments and returned from other
functions. A `=>` function literal captures the variables in scope where it is created.

**A numeric-derivative factory.** `deriv` returns a function that closes over
both the function `f` and the step `h`. The central-difference estimate is
computed *exactly* (as a rational):

```epsil
deriv(f, h) = x => (f(x + h) - f(x - h)) / (2h)
g(x) = x^3
let dg = deriv(g, 1/1000)
dg(2)
// ➔ 12000001/1000000
```

Pipe the call into `N` for a floating-point value — numericization reaches
through the user-function/closure call:

```epsil
deriv(f, h) = x => (f(x + h) - f(x - h)) / (2h)
g(x) = x^3
let dg = deriv(g, 1/1000)
dg(2) |> N
// ➔ 12.000001
```

**Function composition.** `compose` returns `f ∘ g`; the two orders give
different results, confirming each function captures the right binding:

```epsil
compose(f, g) = x => f(g(x))
inc(x) = x + 1
sq(x) = x^2
let h = compose(sq, inc)
(h(4), compose(inc, sq)(4))
// ➔ (25, 17)
```

**A counter factory.** `makeCounter` returns a zero-parameter function
(`() => …`) whose **block body** (`{ … }`) runs several statements and
yields the last one. The function closes over `count` and mutates it on each
call:

```epsil
function makeCounter() {
  let count = 0
  () => { count = count + 1; count }
}
let c = makeCounter()
c()
c()
c()
// ➔ 3
```

The braces after `=>` open a block. In other expression positions,
write `do { … }` for a block.

Each `makeCounter()` call captures its own `count`, so counters are
independent:

```epsil
function makeCounter() {
  let count = 0
  () => { count = count + 1; count }
}
let a = makeCounter()
let b = makeCounter()
[a(), a(), b(), a()]
// ➔ [1, 2, 1, 3]
```

## Numeric Methods

**Newton's method for √2.** Start at 1 and use `fold` to feed each
estimate into the next step. All six steps use exact fractions. Only
the final `N` converts the result to a decimal.

```epsil
1..6 |> fold((x, k) => (x + 2/x) / 2, 1) |> N
// ➔ 1.4142135623730950488
```

**Trapezoidal integration** of x² over [0, 1]. Each interior sample
gets full weight and the two endpoints get half weight each.

```epsil
g(x) = x^2
let n = 100
let h = 1/n
let interior = [g(k * h) for k in 1..(n - 1)] |> sum
let endpoints = (g(0) + g(1)) / 2
(interior + endpoints) * h |> N
// ➔ 0.33335
```

**Monte Carlo estimate of π.** Draw 500 points in the unit square.
The fraction inside the quarter circle estimates π/4.

```epsil
let total = 500
let inside = [1 for k in 1..total if random()^2 + random()^2 < 1] |> sum
4 * inside / total |> N
// ➔ ≈ 3.14 (varies by run)
```

**Reproducible simulations.** `withRandomSeed(seed, body)` evaluates `body`
with a seeded random frame. The block replays exactly, while repeated draws
*inside* it still differ (the n-th draw of a frame is `hash(seed, n)`). Frames
nest, and the innermost one wins. Outside any frame, draws are live:

```epsil
let a = withRandomSeed(7, [random(1..100), random(1..100)])
let b = withRandomSeed(7, [random(1..100), random(1..100)])
a == b
// ➔ true
```

## Calculus

The calculus operators work symbolically, keeping parameters exact.

**Integration.** The work to stretch an ideal spring (force `F = kx`) from 0 to
a displacement `d` is `∫₀ᵈ kx dx`:

```epsil
integrate(k*x, (x, 0, d))
// ➔ 1/2 * k * d^2
```

A definite integral with numeric bounds evaluates exactly:

```epsil
integrate(sin(x), (x, 0, pi))
// ➔ 2
```

**Limits.** The leading relative error of the small-angle approximation
`sin x ≈ x` is governed by a limit at 0:

```epsil
limit((sin(x) - x)/x^3, x, 0)
// ➔ -1/6
```

**Series.** The Maclaurin expansion of sine, with a `bigO` tail marking the
first dropped term:

```epsil
series(sin(x), x, 0)
// ➔ x - 1/6 * x^3 + 1/120 * x^5 + BigO(x^7)
```

## Units and Measurements

**Unit conversion.** Pipe a speed into the target unit, then into `N`
for a decimal approximation.

```epsil
30 km/h |> m/s |> N
// ➔ 8.33333333333333333333 m/s
```

**Uncertainty propagation.** A plot measures 10 ± 0.1 m by 20 ± 0.2 m.
Each measurement gives its unit and an absolute uncertainty in that unit.
For independent measurements the two contributions to the area uncertainty
combine in quadrature, giving √(2² + 2²) ≈ 2.83 m².

```epsil
let L = measurement(10 m, 0.1)
let W = measurement(20 m, 0.2)
L * W |> N
// ➔ (200.0 ± 2.8) m^2
```

## Complex Numbers

The imaginary unit is `i`; complex arithmetic, `conjugate` and `abs` (the
modulus) all work:

```epsil
((2 + 3i) * (1 - i), conjugate(2 + 3i), abs(3 + 4i))
// ➔ ((5 + i), (2 - 3i), 5)
```

**Euler's formula stays exact.** `e^{iπ/3}` is assembled from the exact
cos(π/3) = 1/2 and sin(π/3) = √3/2, without ever numericizing:

```epsil
$e^{i\pi/3}$
// ➔ 1/2 + sqrt(3)/2 * i
```

**A product of complex numbers.** Multiply (1+i)(2+i)(3+i).

```epsil
[k + i for k in 1..3] |> product
// ➔ 10i
```

## Exact and Symbolic Computation

These examples show what sets Epsil apart from a conventional language: the
values flowing through a program are mathematical expressions, so arithmetic
is exact and results can be symbolic.

**Exact rationals.** Sum the first 20 reciprocals to get the 20th
harmonic number as an exact fraction.

```epsil
[1 / k for k in 1..20] |> sum
// ➔ 55835135/15519504
```

**The Basel problem.** An exact partial sum compared against the limit
π²/6 — the difference is the tail of the series, ≈ 1/100:

```epsil
let s = sum(1/k^2, k in 1..100)
N(pi^2 / 6 - s)
// ➔ 0.00995016666333…
```

**Symbolic differentiation** of a user-defined function:

```epsil
f(x) = (x^2 + 1) / x
D(f(t), t)
// ➔ (t^2 - 1)/t^2
```

**Solve, then verify.** Solve a quadratic and substitute the roots back into
the polynomial:

```epsil
let roots = solve(x^2 - 5x + 6 == 0, x)
roots |> r => r^2 - 5r + 6
// ➔ [0, 0]
```

**A binomial coefficient**, with postfix factorials:

```epsil
10! / (3! * 7!)
// ➔ 120
```

**LaTeX islands.** A `$…$` span is parsed as LaTeX and spliced in as an
expression. Here, forty steps of the continued fraction 1 + 1/x against the
closed form of the golden ratio:

```epsil
let x = 1..40 |> fold((x, k) => 1 + 1/x, 2)
let phi = $\frac{1 + \sqrt{5}}{2}$
x - phi |> abs |> N
// ➔ ≈ 6.23e-18
```

**Trailing zeros of 100!, two ways.** Legendre's formula counts the factors of
5 in the factorial:

```epsil
let n = 100
let p = 5
let z = 0
while p <= n { z = z + floor(n / p); p = p * 5 }
z
// ➔ 24
```

Cross-check by stripping factors of 10 off the *exact* 158-digit integer `100!`:

```epsil
let f = 100!
let count = 0
while f % 10 == 0 { f = f / 10; count = count + 1 }
count
// ➔ 24
```

**Roots of unity.** The five 5th-roots of unity are the vertices of a regular
pentagon on the unit circle; their vector sum is exactly zero:

```epsil
sum(exp(2pi * i * k / 5), k in 0..4)
// ➔ 0
```

(`N(…)` of the same sum returns zero to floating-point roundoff, ≈ 1e-16.)

**An exact rational Fold.** Folding `1/k` over a range keeps the accumulator
an exact rational — the 10th harmonic number:

```epsil
1..10 |> fold((a, k) => a + 1/k, 0)
// ➔ 7381/2520
```

**Closed-form sums.** A telescoping sum and a finite geometric sum, both exact:

```epsil
($\sum_{k=1}^{100}(1/k - 1/(k+1))$, $\sum_{k=0}^{10}(1/2)^k$)
// ➔ (100/101, 2047/1024)
```

**Exact trigonometric values.** Constructible angles evaluate to exact
symbolic values, never floats:

```epsil
($\sin(\pi/3)$, $\arctan(1)$, $\arcsin(1/2)$, $\tan(\pi/4)$)
// ➔ (sqrt(3)/2, 1/4 * pi, 1/6 * pi, 1)
```

**Solving equations exactly.** `solve` returns the exact solution set — for a
cubic, an absolute-value equation and an exponential equation. With no
domain, the unknown is a complex number, and the exponential equation has a
family of roots: `ArbitraryInteger(1)` is any integer.

```epsil
(Solve($x^3 - 6x^2 + 11x - 6 = 0$, x), Solve($|x-3| = 5$, x), Solve($2^x = 8$, x))
// ➔ ([1, 2, 3], [-2, 8], [3 + (2i * pi) / ln(2) * ArbitraryInteger(1)])
```

## Strings

**String interpolation.** A `{ … }` escape splices any expression's value
into a string:

```epsil
let x = 2^11 - 1
"{x} has type {type(x)}"
// ➔ "2047 has type number"
```

**A formatted table.** `\t` and `\n` escapes in a string literal are real
control characters. Build a table of `n`, `n²`, `n³` — one interpolated row
per value, folded onto the header with `join` in a pipeline (`join` is the
two-string concatenation; `stringJoin` joins one collection and would read the
accumulator as its characters):

```epsil
let header = "n\tn^2\tn^3\n"
1..5 |> n => "{n}\t{n^2}\t{n^3}\n" |> fold(join, header)
```

produces (tabs aligned, newline-separated rows):

```
n	n^2	n^3
1	1	1
2	4	8
3	9	27
4	16	64
5	25	125
```

**Character frequencies.** `characters` splits a string into user-perceived
characters (grapheme clusters); `tally` counts them:

```epsil
let (letters, counts) = "mississippi" |> characters |> tally
let d = zip(letters, counts) |> dictionaryFrom
(d["m"], d["i"], d["s"], d["p"])
// ➔ (1, 4, 4, 2)
```

**Word counts.** `stringSplit` with no separator splits on runs of
whitespace (with a separator string, it splits on each occurrence):

```epsil
let words = stringSplit("the quick brown fox the lazy dog the")
let (_, counts) = tally(words)
(length(words), counts)
// ➔ (8, [3, 1, 1, 1, 1, 1])
```

**A Caesar cipher.** A three-stage pipeline: `unicodeScalars` turns a string
into its code points, `map` shifts each, and `StringFrom(…, "unicode-scalars")`
rebuilds the string. Shifting back decodes, so the cipher round-trips:

```epsil
shift(s, k) = s |> unicodeScalars |> c => c + k |> stringFrom(_, "unicode-scalars")
(shift("hello", 3), shift(shift("hello", 3), -3))
// ➔ ("khoor", "hello")
```

**Anagrams and palindromes.** Two words are anagrams when their sorted
characters agree; a word is a palindrome when its characters equal their
reverse:

```epsil
signature(word) = word |> characters |> sort
let anagram = signature("listen") == signature("silent")
let letters = characters("racecar")
let palindrome = letters == reverse(letters)
(anagram, palindrome)
// ➔ (true, true)
```

## Collections

**Matrices.** Lists of lists are matrices; index with `m[i, j]` (chained
`m[i][j]` also works):

```epsil
let m = [[2, 1], [1, 3]]
let d = determinant(m)
let t = transpose(m)
(d, t[1, 2], t[2, 1])
// ➔ (5, 1, 1)
```

**Descriptive statistics.** Each function in the tuple receives the same list.

```epsil
let xs = [4, 8, 15, 16, 23, 42]
xs |> (mean, median, max, variance)
// ➔ (18, 31/2, 42, 182)
```

**Select and sum.** The brackets keep the even numbers. The pipe passes
them to `sum`.

```epsil
(1..10)[_ % 2 == 0] |> sum
// ➔ 30
```

**Chained indexing** into a nested list — both index forms agree:

```epsil
let m = [[1, 2], [3, 4]]
(m[2][1], m[2, 1])
// ➔ (3, 3)
```

**Pipelines.** `x |> f` applies `f` to `x`:

```epsil
[4, 8, 15, 16, 23, 42] |> mean
// ➔ 18
```

When a stage takes several arguments, `_` marks the slot the piped value
fills. The primes below 100, counted:

```epsil
1..100 |> filter(_, isPrime) |> length
// ➔ 25
```

If the slot can be inferred based on the type of the previous argument, it can be left out:

```epsil
1..100 |> filter(isPrime) |> length
// ➔ 25
```

A stage that is a function of one element is applied to each element of the
list: a function that returns a boolean filters, and any other function maps.
The sum of the squares of the primes below 100:

```epsil
1..100 |> isPrime |> _^2 |> sum
// ➔ 65796

// Equivalently, with a comprehension
[p^2 for p in 1..100 if isPrime(p)] |> sum
```

A function that takes the list as one value (`sum`, `length`, a parameter
declared `l: list`) is called with it. `xs |> map(f)`, `xs |> filter(f)` and
`xs |> f(_)` say explicitly which use is meant.


**Spread arguments.** In a call argument list, `...t` splices the elements of
the tuple `t` in as positional arguments; several spreads splice in order:

```epsil
dot(x1, y1, x2, y2) = x1*x2 + y1*y2
let p = (1, 2)
let q = (3, 4)
dot(...p, ...q)
// ➔ 11
```

**Fold** threads an accumulator through a collection, starting from an
explicit initial value:

```epsil
1..5 |> fold((acc, n) => acc + n^2, 0)
// ➔ 55
```

**Solve a linear system.** `linearSolve(A, b)` solves `A·x = b`, exactly for
exact input. Here `2x + y = 5`, `x + 3y = 10`:

```epsil
let A = [[2, 1], [1, 3]]
let b = [5, 10]
linearSolve(A, b)
// ➔ [1, 3]
```

**Solve a system of equations.** `Solve([eq1, eq2, …], [x, y, …])` returns
each solution as a tuple of values in the order of the variable list —
nonlinear systems may return several tuples:

```epsil
solve([x^2 + y^2 == 25, x + y == 7], [x, y])
// ➔ [(3, 4), (4, 3)]
```

**Errors are values.** A type-incompatible element does not abort the
computation — it surfaces as an error value in its own cell while the valid
inputs still compute. Here `sqrt` is applied to each element of a list
containing a string:

```epsil
let inputs = [16, -4, "banana", 81]
inputs |> x => sqrt(x)
// ➔ [4, 2i, Error(ErrorCode("incompatible-type", "complex | infinity", "string"), "banana"), 9]
```

## Linear Algebra

**Eigenvalues.** A symmetric matrix has real eigenvalues; a rotation matrix
has complex ones:

```epsil
let A = [[2, 1], [1, 2]]
let B = [[0, -1], [1, 0]]
(eigenvalues(A), eigenvalues(B))
// ➔ ([3, 1], [i, -i])
```

**Vector products.** `cross` is the 3-D cross product; `dot` the inner
product:

```epsil
(cross([1, 0, 0], [0, 1, 0]), dot([1, 2, 3], [4, 5, 6]))
// ➔ ([0, 0, 1], 32)
```

## Dictionaries

A dictionary maps keys to values; index it with `d[key]`.

**A lookup table.** Pipe the letters of MCMXCIV into a dictionary to
look up their values. Subtract a digit when the next digit is larger.

```epsil
let value = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100, "D": 500, "M": 1000}
let digits = "MCMXCIV" |> characters |> value
let n = length(digits)
[-digits[k] if k < n and digits[k] < digits[k + 1] else digits[k]
  for k in 1..n] |> sum
// ➔ 1994
```

**A frequency table.** `tally` returns `(values, counts)`; `zip` pairs them and
`dictionaryFrom` builds the dictionary. This is the idiomatic build-then-read
pattern; `d[k] = v` in a loop also works, but each write copies the
dictionary:

```epsil
let words = ["red","blue","red","green","blue","red","blue"]
let (names, counts) = tally(words)
let freq = zip(names, counts) |> dictionaryFrom
(freq["red"], freq["blue"], freq["green"])
// ➔ (3, 3, 1)
```

**Enumerating a dictionary** with `keys` and `values`:

```epsil
let scores = {"alice": 90, "bob": 85, "carol": 95}
(keys(scores), scores |> values |> max)
// ➔ (["alice", "bob", "carol"], 95)
```

**Sum the values.** `values` collects the numbers without their keys.

```epsil
let d = {"a": 1, "b": 2, "c": 3}
d |> values |> sum
// ➔ 6
```

## Sets

`intersection`, `union` and set equality work on sets. Passing lists to
`intersection` deduplicates and returns a `Set`. The common divisors of 48 and
36 are the intersection of their divisor lists (equivalently, the divisors of
gcd(48, 36) = 12):

```epsil
let d48 = [1, 2, 3, 4, 6, 8, 12, 16, 24, 48]
let d36 = [1, 2, 3, 4, 6, 9, 12, 18, 36]
intersection(d48, d36)
// ➔ Set(1, 2, 3, 4, 6, 12)
```

Set equality compares by membership, not by how the set was produced: a
computed set (an `intersection` result, a filtered set…) equals a set literal
with the same elements.

```epsil
let d48 = [1, 2, 3, 4, 6, 8, 12, 16, 24, 48]
let d36 = [1, 2, 3, 4, 6, 9, 12, 18, 36]
intersection(d48, d36) == set(1, 2, 3, 4, 6, 12)
// ➔ true
```

## A Complete Program: Parsing JSON

A recursive-descent JSON parser, in about a hundred lines. JSON maps onto
Epsil data directly — objects become dictionaries, arrays become lists,
`null` becomes `missing` — and numbers come out **exact**: `2.5e-1` parses to
the rational `1/4`, not a float.

The program pulls together most of the language:

- A **recursive type alias** names the result: a `json` value is a scalar, a
  `list<json>`, or a dictionary. A JSON `null` parses to `missing`, which the
  alias does not name: a declared type cannot name `missing`, and a value of
  any declared type can still hold it.
- Each parse function takes the character list and a 1-based index and
  returns the tuple `(value, indexAfter)` — state is **threaded through
  return values** and read back with a destructuring assignment,
  `(v, j) := parseValue(cs, j)`.
- `parseValue` dispatches on the next character with a **`match`
  expression**; the string scanner decodes escapes with another.
- The character predicates take a `character`. An indexed read `cs[j]` is
  typed `character` and gives `missing` past the end of input, and a
  `missing` argument at a `character` parameter is an `incompatible-type`
  error. So each scanning loop tests `j <= length(cs)` before it reads.
  Where a program must read an absent value, it uses `isMissing`, `??`,
  `?!` or a default parameter.

```epsil
type alias json = number | string | boolean | list<json> | dictionary

let digits = characters("0123456789")
isDigit(c: character) = c in digits
isWs(c: character) = c == " " or c == "\n" or c == "\t" or c == "\r"

// Index of the first non-whitespace character at or after i
function skipWs(cs: list<character>, i: integer) -> integer {
  let j = i
  while j <= length(cs) and isWs(cs[j]) { j = j + 1 }
  j
}

// A run of digits starting at i, as (value, indexAfter)
function parseDigits(cs: list<character>, i: integer) -> tuple<integer, integer> {
  let j = i
  let n = 0
  while j <= length(cs) and isDigit(cs[j]) {
    n = 10n + indexOf(digits, cs[j]) - 1
    j = j + 1
  }
  (n, j)
}

// Number: -?int(.frac)?((e|E)(+|-)?exp)? — kept exact, so 2.5e-1 is 1/4
function parseNumber(cs: list<character>, i: integer) -> tuple<json, integer> {
  let j = i
  let sign = 1
  if cs[j] == "-" {
    sign = -1
    j = j + 1
  }
  let n = 0
  (n, j) := parseDigits(cs, j)
  if cs[j] == "." {
    let f = 0
    let start = j + 1
    (f, j) := parseDigits(cs, start)
    n = n + f / 10^(j - start)
  }
  if cs[j] == "e" or cs[j] == "E" {
    j = j + 1
    let esign = 1
    if cs[j] == "+" { j = j + 1 }
    else if cs[j] == "-" {
      esign = -1
      j = j + 1
    }
    let e = 0
    (e, j) := parseDigits(cs, j)
    n = n * 10^(esign * e)
  }
  (sign * n, j)
}

// Characters of a string body from i up to the closing quote
function scanString(cs: list<character>, i: integer) -> tuple<string, integer> {
  let j = i
  let out = []
  while cs[j] != "\"" {
    if cs[j] == "\\" {
      let c = match cs[j + 1] {
        "n" => "\n"
        "t" => "\t"
        "r" => "\r"
        e => e // covers \" \\ \/
      }
      out = join(out, [c])
      j = j + 2
    } else {
      out = join(out, [cs[j]])
      j = j + 1
    }
  }
  (out |> listFrom |> stringJoin, j + 1)
}

// String: cs[i] is the opening quote
parseString(cs: list<character>, i: integer) = scanString(cs, i + 1)

// Array: cs[i] is "[" — elements become a list
function parseArray(cs: list<character>, i: integer) -> tuple<json, integer> {
  let j = skipWs(cs, i + 1)
  let out = []
  if cs[j] == "]" { j = j + 1 }
  else {
    let more = true
    while more {
      let v: json = 0
      (v, j) := parseValue(cs, j)
      out = join(out, [v])
      j = skipWs(cs, j)
      if cs[j] == "," { j = skipWs(cs, j + 1) }
      else { more = false } // at "]"
    }
    j = j + 1
  }
  (listFrom(out), j)
}

// Object: cs[i] is "{" — key-value pairs become a dictionary
function parseObject(cs: list<character>, i: integer) -> tuple<json, integer> {
  let j = skipWs(cs, i + 1)
  let keys = []
  let vals = []
  if cs[j] == "\}" { j = j + 1 }
  else {
    let more = true
    while more {
      let k = ""
      (k, j) := parseString(cs, skipWs(cs, j))
      j = skipWs(cs, skipWs(cs, j) + 1) // skip ":"
      let v: json = 0
      (v, j) := parseValue(cs, j)
      keys = join(keys, [k])
      vals = join(vals, [v])
      j = skipWs(cs, j)
      if cs[j] == "," { j = skipWs(cs, j + 1) }
      else { more = false } // at "}"
    }
    j = j + 1
  }
  (zip(listFrom(keys), listFrom(vals)) |> dictionaryFrom, j)
}

// Any JSON value, dispatched on its first character
function parseValue(cs: list<character>, i: integer) -> tuple<json, integer> {
  let j = skipWs(cs, i)
  match cs[j] {
    "\"" => parseString(cs, j)
    "[" => parseArray(cs, j)
    "\{" => parseObject(cs, j)
    "t" => (True, j + 4) // true
    "f" => (False, j + 5) // false
    "n" => (missing, j + 4) // null
    _ => parseNumber(cs, j)
  }
}

function jsonParse(s: string) -> json {
  let (v, _) = parseValue(characters(s), 1)
  v
}

// A multiline string ("""…""") holds the JSON without escaping its quotes.
let src = """
\{
  "name": "Ada Lovelace",
  "born": 1815,
  "tags": ["math", "computing"],
  "ratio": 2.5e-1,
  "active": true,
  "note": null
\}
"""
let doc = jsonParse(src)
(doc.name, doc.tags[2], doc.born + 1, doc.ratio, doc.active, isMissing(doc.note))
// ➔ ("Ada Lovelace", "computing", 1816, 1/4, true, true)
```

Some details worth noticing: the exponent `2.5e-1` came back as the exact
rational `1/4`, and adding 1 to `doc.born` is ordinary arithmetic on the
parsed value. An absent key would read back as `missing` — the same value a
JSON `null` parses to — and `IsMissing` recognizes both. The parser is about
as fast as you would expect an interpreted recursive-descent parser to be;
it is a language showcase, not a replacement for a native JSON reader.
