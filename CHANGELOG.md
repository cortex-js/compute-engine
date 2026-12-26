## [Unreleased]

### Behavior Changes

- **The length of a list whose elements all have the same condition does not depend
  on the condition** (CE-4785). When `c` has no value, `Length([If(1 < c, c)])` was
  `If(1 < c, 1, "Missing")` and is now 1. With `c = 0`,
  `Length(Solve([x == c, x > 1], x))` was `Missing` and is now 1. The same applies
  to `IsEmpty` and to `Count` with one argument. Not fixed: an operator that gives a
  list or reads the elements, such as `Reverse` and `Sort`, is still `Missing` when
  the condition becomes false (CE-5147).

- **An assumption with a decimal no longer proves a comparison with a constant
  that is equal to the decimal only once rounded** (CE-4737). At 17 digits,
  after `assume(s >= 6.2831853071795864770)`, which is just above `2pi`,
  `s >= 2pi` was `True` and now stays undecided, because an exact number just
  below `2pi` satisfies the assumption. The same applies to `s <= pi` after
  `assume(s <= 3.141592653589793)` at machine precision, to a symbol declared
  with such a range, and to `N(s >= 1/3)`, which was `True` where `s >= 1/3` was
  undecided. A strict assumption still proves the strict comparison:
  `s > 6.2831853071795864770` proves `s > 2pi`. After `assume(s >= 2pi)`, the
  value of `s >= 2pi` is still `True`.

- **The integer power of a list of parameters is the matrix power when the
  arguments are rows** (CE-4681). `(x => [x, x]^2)([1, 2])` was `[[1,4],[1,4]]`
  and is now `[[3,6],[3,6]]`, the value of `[[1, 2], [1, 2]]^2`. When the rows
  make a matrix that is not square, the result is the error
  `expected-square-matrix`. The power of rows of different lengths is still the
  power of each entry. For the power of each entry of a matrix `m`, write
  `map(row => row^2, m)`.

- **`toString()` writes a quantity whose magnitude is not a decimal number as a
  call** (CE-4637), so that Epsil reads the same value. `quantity(sqrt(2), m)` was
  `sqrt(2) m` and `quantity(1 + pi, m)` was `(1 + pi) m`, which are errors in a
  program; they are now `quantity(sqrt(2), m)` and `quantity(1 + pi, m)`. `2.5 m`
  and a measurement, `(5.10 ± 0.20) cm`, do not change.

- **A symbol made before a local variable of its name is declared does not read that
  variable in a bound of a sum, a product or an integral, also when the index has
  the same name** (CE-4455). With `const k = ce.symbol('k')`, the block
  `ce.function('Block', [ce.function('Declare', [k, 'integer', 3]), ce.function('Sum', [k, ce.function('Limits', [k, 1, k])])])`
  was `6` and is now `sum_(k=1)^(k)(k)`, as with an index `x`. A block written in
  MathJSON with names, `['Sum', 'k', ['Limits', 'k', 1, 'k']]`, is still `6`.

- **In a `hold` function, a global variable that holds a derivative is a number
  when the `bind` parameter stands for one** (CE-4439). With
  `hold function p(e, bind v) scope { G = D(e, v); D(G, v) }` and
  `function q(x) scope { p(x^2, x) }`, `q(3)` was `2` and is now `0`, as in a
  function without `hold`: `G` holds `6`. To differentiate the value again, keep
  it in a local variable: with `let r = D(e, v)`, `D(r, v)` is `2`.

- **The diagnostic `type-not-callable` has a second argument** (CE-4713), which
  says how the type was declared: `distinct`, `alias`, `generic-alias` or
  `named-tuple-alias`. The message for `R(1)` after `type R = record{v: number}`
  was `["type-not-callable", "R"]` and is now
  `["type-not-callable", "R", "distinct"]`.

- **A derivative or a series of a function literal with no variable written is no
  longer taken in a coefficient of the literal** (CE-4757). `D(j => a*j)` gave
  `j`, the derivative in `a`, and now stays `D((j) => a * j)`, as `D(j => 2*j)`
  does. `Series(j => a*j)`, and the derivative of a list or a tuple of function
  literals such as `D((t => a*t, t => a*t^2))`, took `a` as the variable too.
  Write the variable to get a value: `D(j => a*j, j)` is `a`. Such a formula, and
  an integral with no bounds of a function literal, now also takes the value of a
  local variable or of an index when it leaves its function or its list:
  `[integrate(j => k*j) for k in 1..2]` gave `int(j * k dj)` twice, and now gives
  `[int(j dj),int(2j dj)]`.

- **A condition of a list inside `HoldValues` does not read the value of a held
  variable** (CE-4595). It is not decided, as when the variable has no value.
  After `let x = 5`, `HoldValues([k for k in 1..9 if k > x])` was `[6,7,8,9]` and
  is now `[]`. To keep the value of `x`, name the variables to hold:
  `HoldValues([k*y for k in 1..9 if k > x], y)`.

- **The search for the next element of an endless list stops when it meets more
  than 1024 elements that the condition does not decide** (CE-4593), or more than
  `iterationLimit` when the engine has a limit. With `x` that has no value,
  `take([m for m in 1..oo if m > x || m > 2990], 3)` was `[2991,2992,2993]` and
  now stays unevaluated. A list over a collection that is known to be finite does
  not change, and neither does a list over a `takeWhile` with no effect that has
  at most `maxCollectionSize` elements.

- **An element by position of a comprehension stays unevaluated when the search
  for it reaches `iterationLimit`** (CE-4593). With the default limit, `First` of
  `m` for `m` in `Range(1, PositiveInfinity)` with the condition `m < 0` threw a
  `CancellationError`. The same applies to an element of a finite comprehension
  that is after the limit.

- **A comparison computes every element of a finite list whose elements have an
  effect** (CE-4603), also when the lengths of the two lists or an earlier
  element decide the result. With `f` that prints its argument,
  `map(f, 1..3) == [1, 2]` printed nothing and now prints three lines.

- **The declared type of an empty dictionary decides the value of a key read
  with a dot** (CE-4611), as it does for a key read with brackets. With
  `let d: dictionary<integer> = {}`, `d.zz` was `Missing` and is now `NaN`, as
  `d["zz"]` is.

- **A view reads its source once when the function of the source changes a
  variable** (CE-4786). The elements of `take`, `rest`, `reverse`, `cycle` and
  the other views over a `scan`, an `iterate` or a `chunkBy` came from several
  runs of the function. After `let n = 0`,
  `take(scan([1, 2, 3], (a, x) => do { n = n + 1; a + n }, 0), 3)` is now
  `[1, 3, 6]` and not `[1, 5, 15]`. `slidingWindow` and `partition` over a
  `takeWhile` or a `filter` of such a function no longer lose elements. A
  `length`, or a read of one element, of `reverse` or a rotation of a `scan` now
  computes the whole scan. A function that is awaited (`evaluateAsync`) is not
  changed. The same change makes `take(iterate(x => x + random(1..9), 0), 6)`
  one random walk: with a fixed seed, its values differ from the earlier ones.
- The type of `Length`, `Count` and `IsEmpty` of a `Slice`, `RotateLeft`,
  `RotateRight`, `Insert`, `DeleteAt` or `ReplaceAt` over a list with a failed
  element was `unknown`. It is now the type that the other views give.

- **The product of `[v, v]` with a vector or a matrix, and its integer power,
  stay as written while `v` is declared as a list and has no value** (CE-4683).
  With `v: list<number>`, `[v, v] * [[5, 1], [2, 3]]` was
  `[v * [5,1], v * [2,3]]`, which has another value than the matrix product once
  `v` is assigned. `evaluate()` now gives the product as written.

### Performance

- **A recursive function that makes the same call to itself twice runs the call
  once, also when an argument is a list or holds a symbol with no value**
  (CE-4166). With
  `function r(l, x) { if length(l) == 0 { x } else { r(rest(l), x) + g(r(rest(l), x)) } }`,
  the time of `r([1, 2, 3], p)` doubled for each element added to the list: a list
  of 14 elements took 34 s and takes 0.05 s. Not fixed: a function whose body
  declares or assigns a variable (CE-5161), or that receives a function literal or a
  dictionary, still runs each call.

- **`rest`, `take`, `drop`, `slice`, `reverse`, `cycle` and the other views of a
  `scan` take a time that is linear in its length.** It was quadratic:
  `sum(reverse(scan(1..1000, (a, x) => a + x, 0)))` took 1.7 s and takes 0.05 s.

### Resolved Issues

- **Under `.N()`, a comparison is no longer decided by a difference that comes
  only from rounding** (CE-4174). After `assume(x > 0)`,
  `0 < 2x/3 - x/3 - x/3` was `True` and is now `False`, as with `evaluate()`.
  With `A` equal to `1 - 10^(-30)` and after `assume(x < 1)`,
  `CountIf([A], c => x < c)` was 1 and now stays unevaluated, because the
  assumption does not decide `x < A`. The same applies to `Count` with a
  predicate, `Position`, `Find`, `IndexWhere`, `Partition`, `ChunkBy` and
  `GroupBy`, and to a recursive function that reads its argument through a rest
  parameter or a destructured parameter. Not fixed: `Ordering` (CE-5167), the
  operators that merge or match elements, such as `Unique` (CE-4897), an
  undecided result of `.N()` that is evaluated again (CE-5165), and a rest
  parameter that also collects a variable with no value (CE-5169).

- **Under `evaluateAsync()`, `ListFrom` of a `FlatMap`, an `Append` or a `Dedup`
  of a function mapped over a collection gives the values of the function**
  (CE-4151), when the function has only an `evaluateAsync` handler. It compared
  or kept the unevaluated calls. With `f` such a function that gives 0,
  `ListFrom(Dedup(Map(f, [1, 2])))` was `[f(1), f(2)]` and is now `[0]`, and
  `ListFrom(Append(Map(f, Set(1, 2)), 3))` was `[f(1), f(2), 3]` and is now
  `[0, 3]`. The same applies to the other readers (`Count`, `Sum`, `Mean`,
  `First`, `SetFrom`, `TupleFrom`, `Partition`), to a conversion with several
  operands, and under `.N()` to a view over a set operation, such as
  `Count(Map(g, Union(xs, ys)))`. A reader of a `FlatMap` with more than
  `maxCollectionSize` elements, or of the `Reverse` of a `Dedup`, stays
  unevaluated.

- **Under `evaluateAsync()`, a membership test, an equality or a set operation on
  a function mapped over a collection compares the values of the function**
  (CE-4149), when the function has only an `evaluateAsync` handler. It compared
  the unevaluated calls. With `f` such a function that gives 0,
  `Element(0, Map(f, [1, 2]))` was `False` and is now `True`, and
  `Intersection(Map(f, Set(1, 2)), Set(0))` was `EmptySet` and is now `Set(0)`.
  The same applies to `Equal`, `Union`, `SetMinus`, `Subset`, `StartsWith` and
  the operators like them. When the elements cannot be awaited (an infinite
  collection), the operator stays unevaluated.

- **A comprehension, a `map` or a `filter` over a range whose bound calls a
  function with an effect calls that function once** (CE-4135). With
  `let c = 0` and `function f() scope { c = c + 1; c }`,
  `let q = [i for i in 1..f() + 1]` was the integers from 1 to 21 and is now
  `[1,2]`; `map(x => x, 1..f() + 1)` is `[1,2]` too. The same holds for a random
  bound and for `take(xs, f())` as the source. Not fixed: the range of a second
  clause (CE-5149), `reverse` and `join` of such a range and `tabulate`
  (CE-5151), and arithmetic or a comparison on it (CE-4871).

- **A limit or an integral in a list, and a calculus operator inside another one,
  no longer take a name in a function argument for their variable** (CE-4777).
  With `function g(p) { (f => [limit(f(k*t*p), t, 2) for k in 1..2])(z => t*z) }`,
  `g(t)` was `[2t^2,4t^2]` and is now `[4t,8t]`. With
  `function g(f) { limit(D(u*f(3), u), t, 2) }`, `g(z => u*z)` was `6u` and is now
  `3u`.

- **A derivative inside another calculus operator in a list has the right value when
  its variable is the parameter of a function literal around the list** (CE-4779).
  With `function g(p) { (u => [D(D(u^2*k*t*p, u), t) for k in 1..2])(5) }`, `g(t)`
  was `[10t,20t]` and is now `[20t,40t]`. With `limit(D(u^2*k*t*p, u), t, 2)` in the
  list, `g(t)` was a list of errors and is now `[40,80]`. The same holds for a series
  and for an integral with no bounds in the place of the inner derivative.

- **An integral with no bounds of a derivative at a point follows a later value of
  its variable** (CE-4779). After `t = 3`, the value of
  `integrate((u => D(u^2*t^2, u))(5), t)` stayed `10/3 * t^3` and is now 90.

- **A written `evaluate(...)` that calls a function below the index of a `sum`
  keeps the names of that function in a derivative, an integral or a limit**
  (CE-4771). With
  `function g(p) { let f = y => p*y; D(sum(t*evaluate(f(2)), (x, 1, 2)), t) }`,
  `g(x)` was 6 and is now `4x`, as with `f(2)`: the `x` of the caller is not the
  index. Not fixed: a function with an effect, such as a `print`, that is called
  with the index (CE-5121), and a list or a record that holds both a function and
  a formula in the index (CE-5125).
- **A written `evaluate(...)` that reads the parameter of a function literal and
  an argument of the function around it gives the right limit, derivative or
  integral** (CE-4767). With
  `function g(p) { limit((j => j*t*evaluate(p + j))(3), t, 2) }`, `g(t)` was
  `6(t + 3)` and is now 30, as with `p + j`. A derivative no longer has the
  derivative of an `evaluate` in its value: `D((j => t*evaluate(j^2))(3*t), t)`
  was `9t^2 + t * D(Evaluate((3t)^2), t)` and is now `27t^2`. An `evaluate` of an
  expression with an effect, such as `evaluate(p + j + random())`, does not
  change. Not fixed: an `evaluate` in an argument of a `hold` function (CE-5119).
- **A derivative or an integral has the elements of a list argument in each
  element of a list and in each branch of a condition** (CE-4753). With
  `function a(p) { D([p, j], j) }`, `a([1, 2])` was `[0,1]` and is now
  `[[0,0],1]`. With `function b(p) { D(if j > 0 { p*j } else { p }, j) }`,
  `b([1, 2])` was `If(0 < j, [1,2], 0)` and is now `If(0 < j, [1,2], [0,0])`. The
  same applies to a formula that calls a function with no definition: with
  `function f(p) { D(h(j) + p, j) }`, `f([1, 2])` was one derivative and is now a
  list of two. Not fixed: a series of a list, a derivative of a condition times a
  number, an integral of a condition, a block with a local, and a call of a
  function that calls one with no definition (CE-5115).
- **`solve` and `nSolve` of a function no longer answer that there is no solution
  when the unknown has a range** (CE-4751). `solve(x => 2*x == 4, x in 1..5)` was
  `[]` and now stays unevaluated, as `solve(x => 2*x == 4, x)` does. The same
  applies to the name of a function, to a list of equations that holds a function,
  and to a string. To get the solutions, write the equation with no function
  literal: `solve(2*x == 4, x in 1..5)` is `[2]`.
- **A derivative or an integral of a function literal no longer gives the value of
  a parameter, a local, an index or a variable that has the name of the parameter
  of the literal** (CE-4749). With `function g(t) { D(t => t*j, j) }`, `g(5)` was
  `5` and is now `t`. With `function g(t) { integrate(t => t*j, (j, 0, 1)) }`,
  `g(5)` was `5/2` and is now `1/2 * t`. When a bound or a binder around the
  operator has that name, the parameter gets another one:
  `integrate(t => t*j, (j, 0, t))` was `1/2 * t^3` and is now `1/2 * t_1 * t^2`.
  So does a parameter with the name of a constant: `N(D(e => e*j, j))` was `2.718…`
  and is now `e_1`.
- **A derivative or an integral of a function literal keeps the parameter of the
  literal apart from a variable of the same name in a function that it calls**
  (CE-4747). With `function h(x) { x^2*t }`, `D(t => h(j)*t, j)` was `2j * t^2`
  and is now `2j * t * t_1`, where `t` is the variable of `h` and `t_1` the
  parameter. `integrate(t => h(j)*t, (j, 0, 1))` was `1/3 * t^2` and is now
  `1/3 * t * t_1`. The same applies to a function that is an argument, to such an
  operator inside another one, and to the value of a variable: with `G = 3t`,
  `D(t => G*t*j, j)` was `G * t` and is now `G * t_1`.
- **A `limit`, a derivative, an integral or a `solve` that is assigned to a
  variable keeps the names that its formula assigns** (CE-4745). With
  `let c = 0` and `let r = limit(j => { c = 5*j; c*j }, 2)`, which stays
  unevaluated, the formula of `r` was `{ c = 5j; 0j }` and is now
  `{ c = 5j; c*j }`, as `print` of the limit shows it. The other names of the
  formula still take their values at the assignment. Not fixed: a name that a
  function called in the formula assigns, when the function is defined outside
  the formula (CE-5109).
- **A `limit`, a derivative, an integral, a series or a `solve` reads the
  argument of the function around it in its variable, also in a field of a
  written record** (CE-4743). With
  `function g(p) { limit(({a: p}).a*j, j, 2) }`, `g(j)` was `2j` and is now 4,
  as with `limit(p*j, j, 2)`. The derivative of a field of a written record
  still stays unevaluated (CE-5097): with `D(({a: p}).a*j, j)`, `g(j)` was `j`, which is wrong, and is now
  `j + j * D(Field({"a" -> j}, "a"), j)`. In the other direction, the names of a
  list or a record that holds a function are names of the caller, not the
  variable: with `function h(p) { limit(p[1](3)*j, j, 2) }`, `h([z => z*j])` was
  12 and is now `6j`. This applies to the whole record, so with
  `limit(p.a*j, j, 2)`, the argument `{a: j, f: z => z*2}` gave 4 and now gives a
  value equal to `2j`. Not fixed: a member call in the operand, as in
  `limit(({h: z => z*p}).h(3)*j, j, 2)`, still gives `6j` for the argument `j`
  (CE-5105).
- **`nIntegrate`, `nLimit` and `nd` read a `map`, a `filter` or a comprehension
  with the local variables of the function that made it** (CE-4741), also in a
  returned list and when a global variable has the same name. With `let w = 7`,
  `function mk() { let w = 5; [1, 2] |> map(x => x*w) }` and
  `function g(p) { [nIntegrate(u => u*sum(p), 0, 1) for k in 1..1] }`, `g(mk())`
  was `[10.5]` and is now `[7.5]`. In the same way, `compile()` of an expression
  that holds such a collection, or a function made in a call, put the value of
  the global variable in the code. It now declines, and the fallback gives the
  value of `evaluate()`.
- **An exact number just beyond the closed end of a declared range is refused**
  (CE-4735). It was compared with the end at the working precision. With `v`
  declared `real<..0.3>`, the assignment of the fraction `3/10 + 10^(-30)` was
  accepted, and `v <= 3/10` then changed from `True` to `False`. The assignment
  is now an error, as it is after `assume(v <= 0.3)`. The same applies to an
  argument of a function whose parameter has such a type. At machine precision,
  `2^60 + 1` is no longer a value of `real<..1152921504606847000>`. The end itself
  is still accepted: `3/10` is a value of `real<..0.3>` at every precision.

- **A list joined from a derivative that stays unevaluated keeps the elements of
  the derivative** (CE-4711). `[...D(take([x, y], 2), x), 1]` was `[1]`, and now
  stays unevaluated, as `D(take([x, y], 2), x)` does. With `g` declared
  `(number) -> list<number>` and no value yet, `take(D(g(x), x), 2)` and
  `zip(D(g(x), x), [1, 2])` were `[]` and now stay unevaluated too. The same
  holds for each call of a library function that stays unevaluated and gives a
  list whose length is not known, and for arithmetic with such a call:
  `[...(2 * sort([x, 2])), 1]` was `[1]` and now stays unevaluated.

- **A product of two calls of a host function keeps its order when the function
  can give a matrix for a number** (CE-4709). With `f` declared
  `(broadcastable<real>) -> any`, `f(1)` the matrix `[[1, 2], [3, 4]]` and `f(2)`
  the matrix `[[0, 1], [1, 1]]`, `f(2) * f(1)` was `[[2,3],[4,7]]`, the value of
  `f(1) * f(2)`, and is now `[[3,4],[4,6]]`. `simplify()` of
  `(2x + 2f(1)) / (x + f(1))` was `2`, and now keeps the quotient, whose value is
  `[[2,2],[2,2]]`. Calls of a function with a scalar result, such as
  `(broadcastable<real>) -> real`, are still sorted.

- **A set written with a condition is right when its variable has the name of a
  constant (`i`, `e`)** (CE-4705). `\{i^2 \mid i \in \{1,2,3\}\}` was a set
  that contains `-1` and is now `{1, 4, 9}`. The length of
  `["Set", ["Power", "i", 2], ["Element", "i", ["Range", 1, 5]]]` was 2 and is
  now 5. The set of the domain still reads the constant: in
  `\{i^2 \mid i \in \{1, i\}\}`, the last `i` is the imaginary unit. Not
  fixed: a condition that gives no set for the variable, as in
  `\{i^2 \mid 1 \le i \le 3\}`, still reads the constant in `i^2`.

- **Two exact complex values that are close are no longer equal** (CE-4689).
  With `y` the expression `i * Sqrt(1 + 10^-30)`, `ce.I.isEqual(y)` was `true`
  and `Equal(i, y)` was `True`. They are now `false` and `False`, as for the
  real values `1` and `Sqrt(1 + 10^-30)`. Two forms of one value, such as `i *
  ln(6)` and `i * ln(2) + i * ln(3)`, are still equal. A real value written with
  complex terms is ordered in the same way: `(1 + i*pi)(1 - i*pi)` is now less
  than `1 + pi^2 + 10^-20`. The operators `<=` and `>=` between 1 and the
  complex value `1 + i*pi/10^15` were `True` and are now `False`. Not fixed: a
  value with a function whose real and imaginary parts are not computed exactly,
  such as `Sqrt(-2)`, `ln(-1)`, `sin(i)` or `Gamma(i)`, is still equal to a
  value within the tolerance.

- **`isEqual()`, `isLess()` and `isGreater()` compare a variable that holds an
  exact expression by its exact value** (CE-4687). With `s` equal to
  `Sqrt(1 + 10^-30)`, `ce.One.isEqual(s)` was `true` and `ce.One.isLess(s)` was
  `false`. They are now `false` and `true`, as the operators `Equal` and `Less`
  say, and as with the expression in place of the variable. Two variables that
  hold `ln(6)` and `ln(2) + ln(3)` were equal, and the first was also less than
  the second; they are now only equal.

- **`isEqual()`, `isLess()` and `isGreater()` compare an expression that holds an
  impure call by its exact value** (CE-4685). With `h` declared `pure: false` and
  returning 1, and `y` the expression `Sqrt(1 + 10^-30)`,
  `Floor(h(1)).isEqual(y)` was `true` and `Floor(h(1)).isLess(y)` was `false`.
  They are now `false` and `true`, as the operators `Equal` and `Less` say. The
  same is true of `h(n + 1)`, and of `f(1)` when `f` calls `h`. A variable of the
  right operand that the call assigns is now read after the call. The function is
  still called once, or twice when it returns a value only under `N()`. The cost
  is that the argument of the call is evaluated exactly, as the operators do:
  when it is the sum of `1/k` for `k` from 1 to 10000, the comparison takes half
  a minute in place of less than a second. When speed matters, give the function
  the numeric value of the sum, with `N`.

- **`simplify()` of a function that multiplies a list of its parameters keeps the
  matrix product** (CE-4681). The parameters can be the rows of a matrix. With
  `f` equal to `(x, y) => [x, y] * [5, 6]`, `simplify()` of `f([7, 1], [2, 3])`
  had the value `[[35,5],[12,18]]`; the value is now `[41,28]`, as with
  `evaluate()`. So
  `simplify()` keeps `(x, y) => [[5, 1], [2, 3]] * [x, y]` as written, and also
  a product of matrices with cells computed from such a parameter. The simplified
  function does not compile and an integral of an element of it has no closed
  form, as without `simplify()`. Declare the parameters as numbers,
  `(x: number, y: number) => …`, to get `[5x + y,2x + 3y]`.

- **A derivative, a series or an antiderivative of a formula with a list spread in
  a call gets the value of its variable** (CE-4651). With `xs = [3, 4]` and
  `f(t) = D(t^2 * max(...xs), t)`, `f(2)` was `8t` and is now `16`, and
  `[D(t^2 * max(...xs), t) for t in 1..3]` was `[8t, 8t, 8t]` and is now
  `[8, 16, 24]`. The same is true of a formula in which the evaluation tells
  whether `h_2(t)` is a call or a product: with `h_2` equal to 5, the derivative of
  `t^2 h_2(t)` at 2 was `15t^2` and is now `60`.

- **A sum or a product computes a list that is spread inside a `Sequence`**
  (CE-4643). With `xs` that holds `[3, 4]`,
  `["Multiply", 2, ["Sequence", ["Spread", "xs"]]]` was
  `["Multiply", 2, ["Sequence", 3, 4]]` and is now `24`, and
  `["Add", 2, ["Sequence", ["Spread", "xs"]]]` was an error and is now `9`.

- **The `epsil` command prints an imaginary number that reads back as the same
  value when the program gives `i` another meaning** (CE-4639). After
  `let i = 2`, `sqrt(-4)` was printed `2i`, which is `4` in the next input of the
  REPL; it is now `complex(0, 2)`. In the same way, `i => i * sqrt(-4)` was
  printed `(i) => 2i * i` and is now `(i) => complex(0, 2) * i`. The constants
  `e` and `pi` have the same change: after `let e = 3`, `exp(x)` was `e^x` and is
  now `exponentialE^x`. A program that does not use these names prints `2i` and
  `e^x` as before, and `toString()` does not change.

- **An equation that reads a random number is no longer said to have no
  solution** (CE-4605). With a constant `c` declared with the value
  `2 + Random()`, each read of `c` is another number.
  `ce.parse('x + c = 9').solve('x')` was `[]` and is now `null`, and
  `Solve(x^c == 9, x)` was `[]` and now stays unevaluated. The same applies to
  `x + Random() = 9` and to `Solve` with a domain. When the random number is an
  integer, `x^2 = c` could also give roots that mix two values of `c`, such as
  `[2, -sqrt(3)]`: `solve()` now gives `null`, and `Solve(x^2 == c, x)` gives
  `[sqrt(c), -sqrt(c)]` as before. `Solve(c * (x - 3) == 0, x)` was `[3]` and
  now stays unevaluated.

- **`TrigExpand` and `TrigToExp` keep a function of an angle that has a random
  number** (CE-4583). `trigExpand(sin(random() + 1))` used two random numbers for
  one angle, so the value could be more than 1. It is now `sin(1 + Random())`.
  In the same way, `trigToExp(sin(random()))` is now `sin(Random())`. The
  functions of the other angles of the expression are rewritten as before.

- **A product of 0 and a function of an infinite value multiplied by a variable is
  no longer `0`** (CE-4573). `0 * sinh(oo * x)` was `0` and is now `NaN`, as it is
  when `x` has a value. The same applies to `Cosh`, `Arsinh`, `Arcosh`, `Gamma`,
  `Floor` and other functions that have no finite value at infinity, and to a
  difference such as `ln(oo * x) - ln(oo * x)`. `Sin`, `Cos`, `Tan`,
  `Cot`, `Sec`, `Csc`, `Arcsin` and `Arccos` give an error for an infinite value,
  so `0 * sin(oo * x)` was `0` and now stays as written: it gives the error when
  `x` has a value. The quotients `0 / sin(oo * x)` and `sin(oo * x) / oo` stay as
  written too.

- **The quotient of an infinite value multiplied by a variable, and infinity, is
  `NaN`** (CE-4571). `(oo * x) / oo`, `ln(oo * x) / oo` and `(x + oo) / oo` were
  `0`, and `(oo * x) / (oo * x)` was `1`, although they have no value for any
  value of `x`.

- **`Expand` keeps a product of 0 and a constant that is infinite**
  (CE-4569). `Expand(0 * sec(Pi/2))` and `Expand(0 * ln(0))` were `0`, although
  the products have no value, and `Expand(x + 0 * sec(Pi/2))` was `x`. The
  product now stays as it is written, and its evaluation gives `NaN`. The
  polynomial functions keep it too: the degree of `0 * sec(Pi/2) * x^2 + x` in
  `x` was `1` and is now `2`.

- **Printing a collection operator over a function call no longer calls the
  function or loses the order** (CE-4557). With `h` declared `() -> any` and
  giving `[3, 1, 2]`, `["Join", ["h"], ["List", 4]]` printed as
  `Set(1, 2, 3, 4)` and now prints as `Join(h(), [4])`; its value is still
  `[3,1,2,4]`. The same applies to `Append`, `Insert`, `DeleteAt`, `ReplaceAt`,
  `Filter`, `Partition` and `SlidingWindow`, to `[i + 1 for i in h()]`, and to a
  nested call such as `Reverse(Rest(h()))`. Printing still calls `h` where the
  value of the expression keeps the call: in the other parts of a comprehension,
  such as `[i + 1 for i in Rest(h())]`, and, when `h` is declared to return a
  list, in an operator such as `Map`, `Filter`, `Scan` or `Dedup` over a nested
  call, such as `Dedup(Rest(h()))`.
  The value of `Map`, `Filter` or `Dedup` over such a `Join` also keeps the
  order: `map(x => x + 1, join(h(), [9]))` was `Set(2, 3, 4, 10)` and is now
  `[4,2,3,10]`.

- **A slot that is called as a function is replaced with the function that is
  given to it** (CE-4543). `map(_(4), [sqrt, cos])` was `[_(4),_(4)]` and is now
  `[2,cos(4)]`, and `sin |> integrate(_(t), (t, 0, 1))` stayed unevaluated and is
  now `1 - cos(1)`. A function with no parameter that contains such a slot,
  `function f() { map(_(4), [sqrt, cos]) }`, is no longer a function of one
  argument. A derivative in a function whose parameter is named `_` also has its
  value: `sin |> (_ => D(_(t), t))` was an error and is now `cos(t)`. A slot `_`
  next to `_1` is also no longer read as the parameter `_1` of a function inside:
  `map(_1 + (_1 => _)(7), [2])` was `[9]` and is now `[4]`. A stage that is only a
  call of a numbered slot, `sqrt |> _1(4)`, still stays unevaluated: write
  `sqrt |> _(4)`.

- **A substitution into the integral of a symbol keeps the names in its bounds**
  (CE-4519). With `s` the sum of `["Integrate", "y", ["Limits", "x", 0, "i"]]` for
  `i` from 1 to 3, `s.subs({ y: 2 })` evaluated to `6i`, because the bound `i` became
  the imaginary unit. It is now 12, as with an index `k`. The same applies to an
  index `e`, to `replace()` and `map()`, to a parameter of a function, to a local
  variable of a block, and to the point of a `Limit` or a `Series`. With an index
  `k`, `s.subs({ y: "w" })` was `3k * w`, and is now `6w`. When the integral is
  written with separate operands, `["Integrate", "y", "x", 0, "k"]`, the index of the
  sum no longer captures the `k` of a replacement: `s.subs({ y: ["Add", "k", 1] })`
  was 20, and is now `6k + 6`.

- **The product of a list under a condition, and the sum or product of a name that
  holds such a list, are `Missing` when the condition becomes false** (CE-4499).
  With `L` assigned `If(x > 0, [1, 2])`, `Sum(L)` evaluated to `If(0 < x, 3)`,
  which is `NaN` after `x := -1`; it is now `If(0 < x, 3, Missing)`. With `x := -1`
  first, `Sum(L)` was `NaN` and `Product(L)` stayed unevaluated; both are now
  `Missing`. `Product(If(x > 0, [1, 2]) + 1)`, `Sum(2L)`, `Reduce(L, Add, 0)`,
  `Filter(L, f)` and `Scan(L, Add)` are corrected in the same way. A list
  restricted by a list of conditions that has no value yet, `Sum(If(B, [1, 2]))`,
  stays unevaluated: it was `If(B, 3, Missing)`, which gave `[3, Missing]` when `B`
  became `[True, False]`, and it is now `NaN` there.
  `Product(L)` over an endless list, `L` assigned `If(x > 0, 1..oo)`, did not return
  and now stays unevaluated. `Sum(If(x > 0, [f(), 10]))` with `x > 0` true calls a
  function `f` with an effect once, not twice.

- **A record, a typed array and an object hold the elements of a computed list, and
  not the call that computes it** (CE-4485), as a tuple does. With
  `type R = record{v: list<number>}`, `print(R([k^2 for k in 1..3]))` printed
  `R(Comprehension(k^2, Element(k, 1..3)))` and now prints `R([1,4,9])`.
  `print(arrayFrom([[j for j in 1..3] for k in 1..2]))` now prints
  `arrayFrom([[1,2,3], [1,2,3]], "list<number>")`. The same applies to a list that
  is written later to a cell (`a[2] = [k^2 for k in 1..3]`) or to a field of an
  object. A function with an effect in the list of `R(…)` is now called once for
  each element. A range stays a range, and an endless list stays a call.

- **The power of a product, and a product of roots with a coefficient, reach their
  final form in one evaluation** (CE-4476). `(2r)^{-3}` evaluated to
  `1/8 * r^(-3)`, and to `1 / (8r^3)` only when that result was evaluated again;
  `3\sqrt[3]{6}\sqrt[3]{36}` gave the product `3 * 6`. They are now `1 / (8r^3)`
  and `18`. `N()` of a power multiplies its numbers too:
  `(\sqrt[4]{\pi}\sqrt[4]{2x})^2` gave `1.4142… * 1.7724… * sqrt(x)` and now gives
  `2.5066… * sqrt(x)`. The values did not change.

- **A function that stores an endless list of derivatives gives the right value at
  each call** (CE-4457). With
  `function f(e) { let L = map(j => D(e, t), 1..oo); L[1] }`, the first `f(5t^4)`
  was `20t^3` and each later one was `0`; every call is now `20t^3`. An endless
  list of integrals or of series had the same defect: the second call with
  `integrate(e, t)` in place of `D(e, t)` gave `5t^5`, not `t^5`. So did a function
  that a call returns: with `function g(e) { j => D(e, t) }`, `g(t^3)(1)` was `0`
  after a first call of `g`, and is now `3t^2`.

- **Several values in parentheses after a subscript on a function are no longer
  ignored when the type of the function does not tell what it returns**
  (CE-4475). With `h` declared with the signature `(integer) -> any` and an
  `evaluate` handler that returns `n + 3`, `h_2(3, 4)` was `5`. It is now
  `(15, 20)`, as `h(2)(3, 4)` is. When the value of `h(2)` is a function, the
  values are still its arguments.

- **`+=` and `-=` with arithmetic on a local variable or a parameter store
  a list of numbers, and `print` writes every element** (CE-4665).
  With `let t = zeros(110)` and
  `for k in 1..3 { let r = (1..110) * k; t += r * 2; print(t) }`, the first and
  the third line were `[2,4,6,8,10,...,212,214,216,218,220]` and
  `[12,24,36,48,60,...,1272,1284,1296,1308,1320]`, and the second had all the
  elements. Now each line has all of them, as with `t = t + r * 2`. The same
  applies to an element of an array, as in `a[1] += r * 2`. A range or a `map`
  added as it is, as in `t += r`, still prints its two ends.

- **The reciprocal of a product of roots of two constants has a value** (CE-4474).
  `\frac{1}{\sqrt[3]{\pi}\sqrt[3]{1+\sqrt{15}}}` evaluated to an `internal-error`
  ("Maximum call stack size exceeded") and is now
  `1 / root(3)(pi * (1 + sqrt(15)))`. Parsing `(\pi e)^{-1/3}` threw the same error.
  The product with `mul()` of two reciprocals of a root of `Random()` (CE-4213) did
  too, and so did `Factor` of `\frac{3}{\sqrt[3]{r^2ps}}` with `p` not negative
  (CE-4617).

- **`NIntegrate`, `ND` and `NLimit` read a formula that a constant holds, as they
  read the formula of a variable** (CE-4831). With `const c = x + 1`,
  `NIntegrate(x => c*x, 1, 3)` was `NaN` and is now `12.666666666666664`, as with
  `let c = x + 1`, and `ND(c, 1)` was not computed and is now
  `0.9999999999999998`. When `x` had a value, a constant declared with
  `ce.declare()` gave a wrong number: with `x` equal to 1, the same integral was
  `8`. The variable is also chosen from the formula of the constant:
  `NIntegrate(2c, 1, 3)` was `NaN` and is now `12`. A constant whose value is
  computed by a function of the host is not read. Not fixed: with no variable
  written, a constant of a function that holds an argument can take a parameter or
  an index of the function for the variable, when the argument has a name of the
  function.

- **An endless list that is stored keeps the value of a variable that a bound of an
  integral, a sum or a product reads, also when the index has the name of the
  variable** (CE-4455). With
  `function g(c) { let t = c; let L = map(j => integrate(t*j, (t, 0, t)), 1..oo); t = 9; L[2] }`,
  `g(t)` was `81`, computed with the later `9`, and is now `t^2`. With
  `sum(t*j, (t, 0, t))`, it was `90` and is now `sum_(t=0)^(t)(2t)`. The same applies
  to the collection of a comprehension: `[t*j for t in 1..t]`.

- **A derivative in an endless list, or in a function that a call returns, reads a
  formula that it receives later in its variable** (CE-4453). With
  `function g(c) { let t = c; let L = map(x => D(x, t), map(k => k*t^2, 1..oo)); L[2] }`,
  `g(t + 1)` was `0` and is now `4t + 8`, the value with `1..3` in place of `1..oo`.
  With `function f(t) { x => D(x, t) }`, `f(5)(t^3)` was `0` and is now `75`. The
  same applies to an integral with no bounds and to a series. An integral with no
  closed form stays an integral at that value: with
  `function k(x) { EvaluateAt(t => integrate(x, t), 5) }`, `k(q(t))` was not
  computed and is now `EvaluateAt(t => integrate(q(t), t), 5)`.

- **A derivative in a block that has a local variable is computed when a list or a
  returned function computes the block after the call** (CE-4453). With
  `function h(t) { z => do { let u = z; D(u*t^2, t) } }`, `h(5)(3)` was the error
  `read-before-initialization` for `u`, and is now `30`.

- **A derivative at a point that contains the name of its variable is simplified as
  at any other point** (CE-4453). `(t => D(2*(t + 1)^2, t))(t + 1)` was
  `4(t + 1) + 4` and is now `4t + 8`.

- **An endless list that is stored keeps the value of a variable that a derivative
  inside a sum or an integral reads, also when the index has a name of the value**
  (CE-4451). With
  `function g(c) { let t = c; let L = map(j => sum(D(t^3, t)*s, (s, 1, 3)), 1..oo); t = 9; L[1] }`,
  `g(s)` was `1458`, the value at the later `9`, and is now `18s^2`. The same
  applies to a product, a comprehension, a function or a block with a local of that
  name. A call whose `if` is not decided, such as `f(s)` with
  `function f(c) { if q > 0 { sum(D(c^3, c)*s, (s, 1, 3)) } else { 0 } }`, was
  not computed and now gives the `if`. Not fixed: a stored list still reads the
  later value in a derivative inside `solve` or `argmax`, and in a derivative in a
  parameter of the function inside an integral, a limit or another derivative
  whose variable is in the argument.

- **An `if` that is not decided keeps the value of a local variable in a derivative
  inside an integral or another derivative** (CE-4451). With
  `function g(c) { let t = c; if q > 0 { D(D(t^3, t)*s, s) } else { 0 } }`,
  `g(s + 1)` was `3(s + 1)^2 + 6s^2 + 6s` once `q` is 1, and is now `3(s + 1)^2`,
  the value with no `if`.

- **An integral computes a derivative at a point in its integrand** (CE-4451).
  `integrate(EvaluateAt(t => D(t^3*s, t), u), s)` was not computed and is now
  `3/2 * s^2 * u^2`.

- **A derivative that a `hold` function has computed keeps its value when another
  function assigns the variable that the `bind` parameter stands for** (CE-4447).
  With
  `function inner(hold e, bind v, f) scope { let r = D(e, v); f(); [r, D(e, v)] }`
  and `function g(x) scope { let k = () => { x = 5; 0 }; inner(x^2, x, k) }`,
  `g(3)` was `[10,10]` and is now `[6,10]`. The same applies when the caller is
  another `hold` function and `k` assigns its `bind` parameter, and to a variable
  of the program that has a value. A function literal written in the call,
  `inner(x^2, x, () => { x = 5; 0 })`, still gives `[10,10]` and does not assign the
  `x` of the caller: give the function a name first.

- **A derivative in an `if` that is not decided keeps the value that its variable
  had** (CE-4443). With `c` that has no value and
  `function a(x) { let r = if c > 0 { D(x^2, x) } else { 0 }; x = 5; r }`, `a(3)`
  was the derivative at 5, `10` once `c` is 1, and is now the derivative at 3,
  `6`. The same applies to a `series` and to an integral with no bounds, and to a
  local variable or the variable of a `for` loop:
  `function b() { let x = 3; if c > 0 { D(x^2, x) } else { 0 } }` gave `2x` and now
  gives `6`. The result is also computed when a name in the argument is the index of
  a sum around the derivative.

- **A map over a list of rows applies its function to a row that holds an error**
  (CE-4821). With `let l = [{a: numberFrom("bad"), b: 2}, {a: 1, b: 5}]`,
  `l |> map(x => x["b"])`, `l |> map(x => x.b)` and `l["b"]` gave `[NaN,5]` and
  now give `[2,5]`, as `[x["b"] for x in l]` does. The rows can be lists:
  `map(x => x[2], [[numberFrom("bad"), 2], [3, 4]])` was `[NaN,4]` and is now
  `[2,4]`. `Filter`, `Reduce` and a call of a function literal also accept a
  dictionary that holds an error: `l |> filter(x => x["b"] > 1)` was the error
  "Invalid `Filter` predicate". A row that is a tuple with an error gives that
  error in place of `NaN`.

- **A derivative that a `hold` function has computed keeps its value when the
  body then assigns the `bind` parameter in the same expression or in a loop**
  (CE-4441). With
  `hold function s(e, bind v) { [D(e, v), do { v = 5; 0 }] }` and
  `function t(x) { s(x^2, x) }`, `t(3)` was `[10,0]` and is now `[6,0]`, as in a
  function without `hold`. The same applies to the operands of a tuple, a
  dictionary, a sum, a comparison or a call, to `r += …`, to the total of a `sum`
  or a `reduce`, and to the elements that a `for` loop has not visited: in
  `for t in [D(e, v), D(e, v) + 1] { v = 5; … }`, the second `t` was `11` and is
  now `7`.

- **The derivative of a sum of a list that does not contain the variable and the
  variable is a list** (CE-4761). `D(abs([1, 2]) + j, j)` was `1` and is now
  `[1,1]`, as `D([1, 2] + j, j)` is, and `D(sin([1, 2]) + j, j)` was
  `1 + cos([1,2]) * [0,0]` and is now `[1,1]`. A variable whose type is a list
  had the same defect: with `let v = [1, 2]`, `D(v + j, j)` was `1` and is now
  `[1,1]`. For a list whose length is not known, such as a `W` declared
  `list<number>` that has no value, the derivative is `0W + 1`, which is a list
  when `W` has a value.

- **A derivative that a `hold` function stores in a global variable, in an array
  or in a field has the argument of the function around it** (CE-4439). With
  `hold function p(e, bind v) scope { G = D(e, v); 0 }` and
  `function q(x) scope { p(x^2, x) }`, `G` was `2x` after `q(3)` and is now `6`.
  A later assignment to the `bind` parameter no longer changes such a value: with
  `hold function u(e, bind v) { let r = arrayFrom([0]); r[1] = D(e, v); v = 5; r[1] }`
  and `function y(x) { u(x^2, x) }`, `y(3)` was `10` and is now `6`. Terms in the
  `bind` parameter and in a symbol of the same name now combine in the value of
  the call: with `hold a(e, bind v) = D(e, v) + x`, `a(x^2, x)` was `x + 2x` and
  is now `3x`.

- **An integral, a `limit` or a `series` at a list no longer puts a list of the
  function in place of a name of the argument** (CE-4431). With
  `function f(t, k, p) { integrate(k*p*t, t) }`, `f([1, 2], [3, 4], k*s)` was
  `[9/2 * s,32s]` and is now `[3/2 * k * s,8k * s]`: the `k` of the argument is
  not the parameter. A value that does not depend on the list also keeps its
  elements: with `function c(k, p) { limit(k*x + p, x, 0) }`, `c([3, 4], k)` was
  `k` and is now `[k,k]`, as `c([3, 4], a)` is `[a,a]`.

- **A constructor pattern that contains a dictionary matches when it repeats a
  name, has a rest, or belongs to a constructor function** (CE-4435). It never
  matched. After `type pair2 = tuple<data: dictionary<integer>, item: integer>`,
  `match pair2({k: 2}, 2) { pair2({k: a}, a) => [a]; _ => "no" }` gave `"no"`
  and now gives `[2]`. After `type point = record{x: integer, y: integer}` and
  `function point(n: integer) { {x: n, y: 2} }`,
  `match point(1) { point({x: a, y: b}) => [a, b]; _ => "no" }` gave `"no"` and
  now gives `[1, 2]`. A computed list in a tuple or in a constructor is also read
  as a list when the pattern repeats a name:
  `match (2..3, 2) { ([a, b], a) => [a, b]; _ => "no" }` gave `"no"` and now
  gives `[2, 3]`.

- **At machine precision, a quotient is finite when its value is, also when its
  numerator or its denominator is outside the range of a double** (CE-4731).
  `N()` of `(pi * Factorial(180)) / 1e100` was `+oo` and is now
  `6.311335940823962e+229`, and `N()` of `exp(800) / exp(790)` was `NaN` and
  is now `22026.465794806718`. A quotient with a symbol keeps its coefficient:
  `(x * Factorial(180)) / 1e100` was `+oo * x` and is now
  `2.008960624991343e+229 * x`. Not fixed: a number divided by a list, such as
  `(pi * Factorial(180)) / [1e100, 1]`, is still `[+oo, +oo]`
  (CE-4913).

- **A derivative, a limit or an integral in a function given to `map` reads the
  argument of the function around it when the argument has the name of the
  parameter of the function given to `map`** (CE-4429). With
  `g(p) = map(j => D((i => i*t*p)(3)*j, t), [1, 2])`, `g(t*j)` was
  `[3j * t,6j * t]` and is now `[6j * t,12j * t]`. An element of the list that
  has the variable is now read too: with
  `g(p) = map(j => D((i => i*t*p*j)(3), t), [t, 2])`, the first element of
  `g(t*j)` was `6j * t^2` and is now `9j * t^2`.

- **Under `N()`, a comparison with a whole number is exact when the other side
  holds a variable and is rounded to that number** (CE-4729), as under
  `evaluate()`. With `q = 100`, `tanh(q)` is just below 1:
  `(tanh(q) < 1).N()` was `False` and is now `True`, and
  `(tanh(q) == 1).N()` was `True` and is now `False`. The same applies to a
  condition, to a comparison with each element of a list, to the argument of a
  function, and to a search: `Element(tanh(q), Set(1, 3)).N()` and
  `Element(tanh(100), Set(1, 3)).N()` were `True` and are now `False`. Not
  fixed: a rounding function such as `Floor(tanh(q))`, and the equality of two
  tuples, still read the rounded value.

- **A calculus operator reads the argument of the function around it in the
  function given to `map`, `reduce`, `filter` and the other operators that take
  a function, and in a list given to them** (CE-4427, CE-4847). With
  `function m(p) { limit(map(j => j*t*p, [1, 2]), t, 2) }`, `m(t)` was
  `[2t,4t]` and is now `[4,8]`, as with `t` written in place of `p`. The same
  applies to a function that another one returns, as in
  `((j => (i => i*j*t*p))(3))(2)`, and to a function that a block declares: with
  `function h(p) { limit(j => { let f = z => z*p; f(j) }, 2) }`, `h(j)` was `2j`
  and is now 4. With `function r(p) { limit(reduce(p, (a, b) => a + b)*j, j, 2) }`,
  `r([j, 2])` was `2(j + 2)` and is now 8, and with
  `function s(p) { limit((p |> sum)*j, j, 2) }`, `s([j, 2])` is 8 too: the
  argument is read in a pipe with any stage.

- **Under `N()`, a comparison reads the exact value of an `If` or a `Which` that
  has no final branch** (CE-4725), as under `evaluate()`. With
  `x = (25! - 1)/24!`, which is just below 25, `(If(True, x) < 25).N()` and
  `(Which(True, x) < 25).N()` were `False` and are now `True`. The same applies
  to a comparison beside a condition that is not decided:
  `(x < If(t > 0, 25)).N()` was `If(0 < t, False)` and is now `If(0 < t, True)`.
  A comparison that stays undecided keeps its exact number: with `z` that has no
  value, `(If(True, z) < 2/3).N()` was `z < 0.666666666666666666667` and is now
  `z < 2/3`, as `(z < 2/3).N()` is. A condition that tests the name of a variable
  now selects the same branch beside a list too: with `y = 5`,
  `(Which(IsSame(y, 5), 0, True, 1/3) < [1/3]).N()` was `[True]` and is now
  `[False]`. Not fixed: the selection of a list, such as
  `(Which(True, [x, 1]) < 25).N()`, still reads the rounded elements.

- **Under `N()`, a value that is near an element of a collection, but not equal
  to it, is not found in the collection** (CE-4721), as under `evaluate()`. With
  `x = (25! - 1)/24!`, which is just below 25, `Element(x, Set(25, 3)).N()` was
  `True` and is now `False`. The same applies to `NotElement`, `Contains`,
  `IndexOf` and `Count(xs, x)`, and to a range, an interval, a set of numbers and
  a set difference: `Element(x, Integers).N()` was `True` and is now `False`, and
  `Element(x, Interval(20, Open(25))).N()` was `False` and is now `True`. Not
  fixed: an operator that compares or merges the elements of collections, such as
  `Subset`, `Unique` or `Union`, and `Same(x, 25)`, still read the rounded value.

- **The value of `a[1] += 5` as the last statement of a compiled function is the
  new value of the element when `a` is an array** (CE-4813), as in the
  interpreter. After `let a = arrayFrom([1, 2], "any")`, a function that ends
  with `a[1] += 5` gave `[6, 2]` in a program compiled with `structured: true`,
  and now gives `6`. With a list, `let a = [1, 2]`, the value is still `[6, 2]`.

- **A derivative or an integral of a block that declares a local variable with
  `let` or `const` has a value** (CE-4663). `D(do { let w = x*x; w }, x)` stayed
  unevaluated and is now `2x`. The same applies to a branch or a condition of a
  definite integral: with
  `function h(c) { integrate(if x > 0 { let w = x*c; w } else { c }, (x, 1, 2)) }`,
  `h(x)` stayed unevaluated and is now `7/3`. Not covered: a block that declares
  several names at once, as `let (a, b) = (x, 2)`, that calls a function it
  declares, that has a random value, that contains another block with a local
  variable, or whose value is a very large expression.

- **An integral that reads a constant of the program has a value when the closed
  form with the name of the constant has none** (CE-4627). With `const c = -1`,
  `Integrate(x^c, Limits(x, 1, 2))` gave `-1 / (1 + c) + 2^(1 + c) / (1 + c)`,
  whose value is `~oo`, and is now `ln(2)`, as with the number `-1`. With
  `const c = 1`, `Integrate(Ln(x - c), Limits(x, 1, 2))` gave a formula with the
  value `NaN`, and is now `-1`. `Integrate(x^c, x)` is `ln(|x|)` for `c = -1`. An
  integral whose closed form has a value still keeps the name of the constant.

- **A structured Epsil program does not compile when a list operator gets its
  function from a call that must run again for each element** (CE-4795). After
  `function sums() { let s = 0; (a, b) => do { s = s + b; a + s } }`,
  `reduce([1, 2, 3], sums(), 0)` gave `10` in a program compiled with
  `structured: true`, and the interpreter gives `6`. `fold`, `maxBy`, `minBy`,
  `any` and `all` were wrong in the same way, and so were `map`, `filter` and
  the other operators that give a list when the call itself changes a variable
  or prints, or when the program selects the function with a variable that the
  function changes. `compileEpsil()` now declines these programs. The message
  for `map(f(), xs)` recommended `listFrom(…)`, which gave the same message
  again. It now recommends `x => f()(x)` in place of `f()`, or storing `f()` in a
  variable first to use one function for all the elements.

- **Arithmetic or a function such as `abs` on a filtered list whose condition
  changes a variable computes each element once** (CE-4819). With a function `t`
  that adds 1 to a counter and gives the counter,
  `abs(filter(1..3, k => t(k) > 1))` was `[1, 2, 3]` and is now `[2, 3]`, and
  `filter(1..3, k => t(k) > 1) + [10, 20]` was an `incompatible-dimensions` error
  and is now `[12, 23]`. The same applies to `takeWhile`, `dropWhile`, `dedup`,
  a comprehension with a condition and a view of one of them, to an argument of a
  `broadcastable<T>` parameter, to `pointList`, and to a list of conditions in an
  `if`. Two cases are not covered: a list over a source of more than
  `maxCollectionSize` elements, and a `map` over the call of a function that
  changes a variable, as in `map(x => x + 1, g()) + 1`. Write `listFrom(…)` around
  the operand: `listFrom(map(x => x + 1, g())) + 1`.

- **The warning for a call of a type with no constructor recommends a
  declaration that is accepted** (CE-4713). After
  `type R = record{v: list<integer>}`, the warning `type-not-callable` for
  `R({v: [1, 2]})` recommended `const p: R = …`, which is an error for a plain
  record. It now recommends a constructor function, such as
  `function R(v: list<integer>) { {v: v} }`, or a `type alias`. The text for a
  generic alias names its type arguments (`const p: P<…> = …`), and the text for
  an alias of a tuple with named fields recommends `type` in place of
  `type alias`. `epsil doc type-not-callable` explains each case.

- **`Degree` gives the total degree of a power of a polynomial, and does not count
  terms that cancel** (CE-4803). `degree((x^2+1)^3)` was `3` and is now `6`, and
  `degree((x+1)^2 - x^2)` was `2` and is now `1`. When the terms of highest degree
  may cancel in a power that is too large to expand, as in
  `degree((x+1)^100000 - x^100000)`, the call now stays unevaluated.

- **A derivative, a series or an integral of a function with no variable written
  keeps the argument it is applied to** (CE-4759). `D(j => 2*j^2)(3)` was
  `D((j) => 2j^2)`, without the 3, and `D(j => a*j)(3)` was `D((j) => 3j)`, with
  the 3 in place of `a`. They now stay `Apply(D((j) => 2j^2), 3)` and
  `Apply(D((j) => a * j), 3)`. The same applies to `integrate(j => a*j)(3)`, to
  the name of a function (`integrate(f)(3)`) and to an expression such as
  `(2*D(j => a*j))(3)`. Write the variable to get a value:
  `D(j => 2*j^2, j)(3)` is `12`.

- **A calculus operator and `solve` read the value of a constant in a called
  function when the value contains the variable** (CE-4691). With `const k = x` and
  `h(z) = z + k`, `D(h(x), x)` was `1` and is now `2`, and
  `integrate(h(x), (x, 0, 1))` was `3/2` and is now `1`, as with `let k = x`. The
  same applies to `limit`, to `solve` and to a constant of a function. A constant
  whose value is computed by a function of the host is not read.

- **A limit or an integral inside a derivative or another formula pairs the
  elements of two list arguments** (CE-4755). With
  `function d(p, x) { D(limit(p*t*j, t, x), j) }`, `d([1, 2], [3, 4])` was
  `[3 * [1,2],4 * [1,2]]` and is now `[3,8]`. With
  `function e(p, x) { D(integrate(p*t*j, (t, 0, x)), j) }`, `e([1, 2], [3, 4])`
  was `[9/2 * [1,2],8 * [1,2]]` and is now `[9/2,16]`. The same applies to
  `limit`, `integrate` and `series` of a limit or an integral. Two lists of
  different lengths give the error `incompatible-dimensions`. A limit written in
  a list, as in `D([limit(p*t*j, t, x), j], j)`, is not changed.

- **A derivative, an integral, a limit or a series reads a list argument inside
  `sum(p)` and `product(p)`** (CE-4763). With
  `function c(p) { integrate(sum(p)*j, j) }`, `c([j, 2])` was
  `1/2 * sum([j,2]) * j^2`, which takes the sum for a constant, and is now
  `1/3 * j^3 + j^2`. Also, the derivative of the sum or the product of a
  collection that does not have the variable is `0`, or `[0,0]` for a list of
  rows: with `let xs = [1, 2]`, `D(sum(xs), j)` stayed unevaluated.

- **A structured compiled program prints `xs % 7`, `sign(xs)` and similar
  operations on a long list as the interpreter does** (CE-4653). With
  `let xs = listFrom(1..110)`, `print(xs % 7)` wrote every element in a program
  compiled with `structured: true`, and now writes `[1,2,3,4,5,...,1,2,3,4,5]`.
  The same applies to `truncate`, `arsinh`, `erf`, `erfc`, `gamma`, `gammaLn`,
  `binomial` and `arctan2`, to `2^xs`, `xs^xs`, `xs^(1/3)` and `log(xs, 3)`, and
  to arithmetic on such a result, as in `xs % 7 + 1`. To print every element,
  write `print(listFrom(xs % 7))`.

- **A structured compiled program computes the exact remainder of a large product
  with a list, when the divisor is a power of 2** (CE-4653). With `let a = [5, 7]`,
  a second step of `a = (a * 1103515245 + 12345) % 2147483648` gave a wrong last
  part of each number, and now gives the integers that the interpreter gives, as
  for one number.

- **In a structured compiled program, arithmetic on a long list of decimal
  numbers and its mean prints every number, as the interpreter does**
  (CE-4655). With `function c(v) { v / mean(v) }`,
  `print(c(listFrom(1..110) * 0.5))` wrote only the two ends of the list in a
  program compiled with `structured: true`, and now writes the 110 numbers. The
  same applies to `v + mean(v)`, and to `median`, `variance` and
  `standardDeviation`.

- **A structured compiled program prints a list from a pipe with `_`, a
  recursive call or a returned function as the interpreter does** (CE-4677).
  With `function show(xs) { print(xs) }`, `function ls(xs) { map(k => k + 1, xs) }`
  and a list `v` of the integers from 1 to 11, `show(reverse(v) |> ls(_))` wrote
  every element in a program compiled with `structured: true`, and now writes
  `[12,11,10,9,8,...,6,5,4,3,2]`. The same applies to a function that calls
  itself with `reverse(xs)`, to `let y = mk(3)(12)` with
  `function mk(m) { n => map(k => k + m, 1..n) }`, and to `app(abs, 1..110)` with
  `function app(f, x) { f(x) }`. Some programs that did not compile now do:
  `v |> show(_)`, `print(y)` for that `y`, and `print` of a value that is a list
  in one branch and a computed list in another, as in
  `print(if c { reverse(v) } else { v })`. Also, `let y = 1..110 |> abs(_)` holds
  a list, so `print(y)` now writes every element. The same applies to
  `let y = f(14)` with `function f(n) { map(k => k + 1, map(k => k + 2, 1..n)) }`.

- **A structured compiled program prints a variable that holds a long list of
  points plus a point as the interpreter does** (CE-4667). With
  `let n = listFrom([(i, i) for i in 1..110])` and `let q = n + (1, 2)`,
  `print(q)` wrote every point in a program compiled with `structured: true`,
  and now writes `[(2, 3),(3, 4),...,(110, 111),(111, 112)]`, with the first and
  the last five points. The same applies to `2 * (n + (1, 2))`, to the right side
  of `+=`, and to a sum in a function that receives the list. Not fixed: a
  subtraction, as in `let q = n - (1, 2)`, and a sum in a function that a
  variable holds, still write every point.

- **A structured compiled program prints a sum or a product of three or more
  terms of a long range as the interpreter does** (CE-4659). With
  `let ys = 1..110`, `print(ys + ys^2 + 3)` wrote every element in a program
  compiled with `structured: true`, and now writes
  `[5,9,15,23,33,...,11345,11559,11775,11993,12213]`. The same applies to
  `2 * ys * 3`, and to a sum in a function that receives the range.

- **`simplify()` of the product of a matrix whose rows are variables keeps the
  matrix product** (CE-4683). With `v` equal to `[3, 4]`, `simplify()` of
  `[v, v] * [[5, 1], [2, 3]]` multiplied row by row, and had the value
  `[[15,4],[6,12]]`. The value is now `[[23,15],[23,15]]`, as with `evaluate()`.
  The same applies to `[v, v] * [v, v]`, to `[v, v] * [5, 6]`, and to rows such
  as `2v` or `m[1]`.

- **Two spellings of the same accented letter are equal in a structured Epsil
  program** (CE-4631), as in the interpreter. `"e\u{301}"` (the letter and an
  accent) and `"\u{e9}"` (one character) are the same string `"é"`. In a program
  compiled with `structured: true`, `"e\u{301}" == "\u{e9}"` was `false` and is
  now `true`, and the two spellings name one key of a dictionary, of `groupBy`
  and of `counts`. The same applies to text that a program joins: with
  `let a = "e"` and `let b = "\u{301}"`, `"{a}{b}" == "\u{e9}"` is now `true`.

- **`append` and `insert` of a string, and `join` of a string and a list, give
  the list of the characters in a structured Epsil program**, as in the
  interpreter. In a program compiled with `structured: true`,
  `append("ab", "c")` was `"abc"` and `join("ab", ["c"])` was `["ab","c"]`. Both
  are now `["a","b","c"]`. Use `join("ab", "c")` to get a string.

- **A count with a condition that gives an error is that error in a structured
  Epsil program** (CE-4649), as in the interpreter. With
  `function p(x) { if x > 5 { RuntimeError("bad") } else { x > 3 } }`,
  `countIf([1, 5, 7], p)` and `count([1, 5, 7], p)` gave `1` in a program
  compiled with `structured: true`, and now give the error. A condition that
  gives a value that is not a boolean, such as a number, stops the program,
  where the count was `0`; an absent answer still does not count the element.
  `countIf("a1b2", c => c in ["1", "2"])` stopped the program, and is now `2`. A
  count over a list whose elements change a variable does not compile when its
  condition can give an error: write `listFrom(…)` around the list.

- **A search, a count or a comparison over a list that holds an error no longer
  gives a number or a boolean in a structured Epsil program** (CE-4805). In a
  program compiled with `structured: true`, `count([numberFrom("bad"), 2], 2)`
  was `1` and `[numberFrom("bad")] == [3]` was `false`. The program now stops
  with the error, which is the value that the interpreter gives. The same
  applies to `contains`, `in`, `indexOf`, `indexWhere`, `any`, `all`, `unique`,
  `tally`, `dedup`, `union`, `intersection`, `sort`, `maxBy` and
  `interquartileRange`; `find`, `max` and `median` give the error. An element
  that decides the answer still does: `contains([numberFrom("bad"), 2], 2)` is
  `true`.
  An error that the condition of `filter`, `takeWhile` or `dropWhile` gives, or
  the key of `chunkBy`, is now an element of the result, as in the interpreter:
  `length(filter([1, 9], x => x == numberFrom("bad")))` was `0` and is now `2`.

- **A function is a value to find for `contains` and `indexOf` in a structured
  Epsil program** (CE-4805), as in the interpreter. `contains([1, 2], x => x == 2)`
  was `true` and is now `false`. Use `any` or `indexWhere` with a condition.
  Both functions now also search a string: `indexOf("abc", "b")` stopped the
  program and is now `2`.

- **A power, a quotient, a root or a difference whose arguments come from a
  list can be part of a larger formula** (CE-4645). With `let xs = [3, 4]`,
  `2 * Power(...xs)` and `1 / Power(...xs)` gave a JavaScript `TypeError`, and
  are now `162` and `1/81`. The same applies to `Divide(...xs)` and
  `Root(...xs)`. `1 - Subtract(...xs)` was an `incompatible-type` error and is
  now `2`. The type of a library call with a spread argument no longer
  depends on the number of arguments that the call shows: `Floor(...xs)` had an
  `integer` type, but with `xs = [3.7, 0.5]` its value is `3.5`.

- **A field of a dictionary can be read with a dot when another field holds an
  error** (CE-4611). With `let d = {a: numberFrom("bad"), b: 2}`, `d.b` stayed
  unevaluated and is now `2`, as `d["b"]` is, and `d.b + 1` is `3`. `d.a` is
  now the error itself.

- **A comparison of a list whose elements have an effect computes each element
  once** (CE-4603). With a function `t` that adds 1 to a counter and gives the
  counter, `[t(k) for k in 1..3] == [1, 2, 3]` was `false`, because the first
  element was computed twice, and is now `true`. The same applies to
  `map(t, [1, 2, 3])`, to `!=`, `≈`, `≉` and `IdenticallyEqual`, to a chain such
  as `[1, 2] == map(t, 1..2) == [1, 2]`, and to a list of random numbers. Beside
  a number, `filter(1..3, k => t(k) > 1) == 2` was `[false, true, false]` and is
  now `[true, false]`; the same applies to `<` and the other orders. A list that
  can have more than `maxCollectionSize` elements is not covered: write
  `listFrom(…)` around it. A structured Epsil program that compares such a list
  with `==` or `!=` now compiles.

- **A structured Epsil program refuses the assignment of an element of a list
  that is not held by a variable** (CE-4613), as the interpreter does. With
  `type L = object{xs: list<any>}` and `let b = L(xs: [1, 2])`, `b.xs[1] = 9`
  did nothing in a program compiled with `structured: true`, and `b.xs[1] += 9`
  changed the field. Both now throw `immutable-value-assignment`. The same
  applies to an element of a list in a cell of an array (`m[1][1] = 9` with
  `m = arrayFrom([[1, 2]], "any")`), and the assignment of an element of a tuple
  or a set, or of several cells of an array at once, throws too. To change the
  value, assign the whole list (`b.xs = replaceAt(b.xs, 1, 9)`) or make the field
  an array. With an array in the field, `next().xs[1] += 9` now calls `next`
  once, and not twice. An assignment to a tuple of targets now finds every target
  before it stores a value: with `i = 1`, `(i, xs[i]) := (2, 9)` changed `xs[2]`
  and now changes `xs[1]`. An assignment to an element of a string gives a list,
  as in the interpreter.

- **`simplify()` keeps a root or an absolute value of a power of a logarithm that
  can be a complex number** (CE-4615). With `r` declared `real`,
  `root(ln(r)^3, 3)` simplified to `ln(r)`, which has another value for a
  negative `r`, and now stays as written. The same applies to `sqrt(ln(r)^2)`,
  which was `|ln(r)|`, to `|ln(r)|^2`, to `ln(ln(r)^3)`, to a power of `log(r)`
  or `artanh(r)`, and to a power of an expression that holds one of them or a
  square root, such as `x + ln(r)` or `x + sqrt(r)`. The powers of `ln(r)` and
  `log(r)` simplify as before with `r` declared `real<0..>`, or not declared.

- **`simplify()` also keeps such a root or absolute value when the declared type
  of the variable admits an infinity or `NaN`** (CE-4815). With `t` declared
  `real | signed_infinity | nan`, `root(ln(t)^3, 3)` simplified to `ln(t)`,
  `sqrt(ln(t)^2)` to `|ln(t)|`, `root(sqrt(t)^3, 3)` to `sqrt(t)` and
  `|sqrt(t)|^2` to `t`, which have other values for a negative `t`, and now stay
  as written. The same applies to a variable declared `number`, and, for each
  type, to other functions that are not real for some real arguments, such as
  `LogGamma`, `LambertW`, `BesselK` or `PolyLog`. With `t` declared
  `real<0..> | nan`, or not declared, the powers of `ln(t)` simplify as before.

- **The logarithm of a real number that is not negative has the type
  `real | signed_infinity`** (CE-4615). With `p` declared `real<0..>`, the type of
  `ln(p)` was `complex | signed_infinity`.

- **A call whose argument is an error has that error as its value in a
  structured Epsil program** (CE-4609), as in the interpreter. With
  `function f(s) { print("in"); 3 }`, `f(numberFrom("bad"))` printed `in` and
  gave `3` in a program compiled with `structured: true`, and now gives the
  error and prints nothing. The same applies to `print`, `==`, `!=` and the
  other library functions, to a callback (`map(f, xs)`), and to the condition of
  an `if` or a `while`: `if numberFrom("bad") == 3 { 1 } else { 2 }` gave `2` and
  now gives the error.

- **Structured Epsil compilation preserves the order of updates in computed
  lists** (CE-4787, CE-4789, CE-4791, CE-4793). The compiler declines when a
  callback selected from a list, an object returned by a callback or an array
  field can make an update visible at the wrong time. It also declines when
  printing or passing a list might skip calls that change a variable. With a
  function `t` that counts its calls, `print(map(t, linspace(0, 1, 10001)))`
  used to call `t` 10,001 times. The interpreter never calls it.

- **`Insert`, `ReplaceAt` and `Append` store the elements of a computed list,
  and not the call that computes it** (CE-4547), as a list literal does.
  `print(insert([[1],[2]], 2, reverse(1..3)))` printed `[[1],Reverse(1..3),[2]]`
  and now prints `[[1],[3,2,1],[2]]`. The same applies to `append(xs, v)` with
  `xs` a variable, to the value of a dictionary key
  (`replaceAt({a: 1}, "b", reverse(1..3))`), and to `Insert`, `ReplaceAt` and
  `DeleteAt` on a computed list of computed lists. A function with an effect in
  the stored list is now called once for each element: with a function `t` that
  counts its calls, `print(insert([[0]], 1, map(t, [1, 2])))` did not call `t`.
  A range stays a range, and an endless list stays a call.

- **A function that calls a local function gives a result with the value of the
  parameter that the local function reads** (CE-4799). With
  `function mk(a) { let r = n => if n < 1 { a } else { n }; z => r(z) }` and
  `let f = mk(2)`, `f(q)` with no value for `q` was `If(q < 1, {a}, {q})` and is
  now `If(q < 1, {2}, {q})`. With `q = 0.5`, that result was `a` and is now `2`.
  A list comprehension or a `map` in the branch still shows the name of the
  parameter.

- **A calculus or algebra operator reads the local variables of the function
  that made the function it is applied to** (CE-4559). With
  `function mk(a) { let v = a; z => z * v + 5 }` and `let f = mk(2)`,
  `D(f(x), x)` was a `read-before-initialization` error and is now `2`, and
  `expand(f(x))` was `v * x + 5` and is now `2x + 5`. A local with the name of
  the variable is no longer taken for the variable: with
  `function mk(a) { let x = a; z => z * x }` and `let f = mk(2)`,
  `solve(f(x) == 8, x)` was `[2sqrt(2),-2sqrt(2)]` and is now `[4]`, and
  `integrate(f(x), (x, 0, 1))` was `1/3` and is now `1`. The same applies to
  `limit`, `factor`, `Derivative` and the other operators that read the body of
  a function.

- **`PolynomialDegree`, `CoefficientList` and `polynomialCoefficients()` no longer
  count a leading term whose coefficient is 0** (CE-4597).
  `polynomialDegree((t+1)^2 - t^2, t)` was `2` and is now `1`, and
  `coefficientList((t+1)^2 - t^2, t)` was `[0,2,1]` and is now `[2,1]`. With
  `let a = 0`, `polynomialDegree(a*t + 1, t)` was `1` and is now `0`. The
  coefficients of the zero polynomial are `[0]`. `Discriminant` uses the same
  degree: `discriminant((t+1)^2 - t^2, t)` was `4` and now stays unevaluated, as
  for any polynomial of degree 1. `CoefficientList` also gives the coefficients of
  a sum with a nested product, such as `((t+1)*(t+2) + 1)*t - t^3`, where it
  stayed unevaluated.

- **A stored function no longer changes when its name gets a new function with
  `function` or an assignment** (CE-4599), as with a later `let`. After
  `function f(x: real) { x + 1 }` and `let h = f`, a later
  `function f(x: real) { x + 100 }` changed `h(1)` to `101`; it is now still
  `2`. After `f = (x: real) => h(x) * 10`, `f(1)` was a recursion error and is
  now `20`. The same applies to a function in a list (`let h = [f]`) and to a
  function made with it: with `function wrap(k) { (x: real) => k(x) * 10 }`,
  `let h = wrap(f)` keeps the earlier `f`, and `f = wrap(f)` is no longer a
  recursion error. `Derivative(h)` is the derivative of the earlier `f`, also
  after a later `let f`, where it was the derivative of the new one. After the
  new `f`, `h == f` is `False`, because they are two functions. In JavaScript, the value `ce.symbol('f').evaluate()` keeps its
  function after `ce.assign('f', …)`, and the symbol `ce.symbol('f')` still
  gives the new one.

- **A unit conversion keeps all the digits of the working precision** (CE-4589).
  With `let v = 100 m / (9.58 s)`, `v == (v |> km/h)` was `false` and is now
  `true`: `v |> km/h` was `37.578288100208766 km/h` and is now
  `37.5782881002087682674 km/h`. The same applies to a measured quantity and to
  a complex one. At the default precision (21 digits), a converted value that is
  not a short decimal shows more digits: `1.1 m |> ft` was
  `3.608923884514436 ft` and is now `3.60892388451443569554 ft`, and
  `1.1 J |> eV` was `6865659981906840000 eV` and is now
  `6865659981906838868.55 eV`. The same applies to the ratio of two angles
  (`(1.1 rad) / (1 deg)`) and to a sum that converts one of its terms
  (`Quantity(1, "ft/s") + Quantity(1, "km/h")`). A value out of the range of a
  machine number is no longer lost: `1e-300 m |> Qm` was `0 Qm` and is now
  `1e-330 Qm`. A quantity is now equal to its converted value rounded to the
  working precision, in each direction:
  `3.14159265358979323849 K == -270.008407346410206762 degC` was `false` and is
  now `true`. At machine precision, only the last digit of a converted measured
  quantity can change. A conversion between `dB` and `Np` still has only 16
  correct digits.

- **Taking the first elements of an endless list ends when its condition or a
  later clause uses a name that has no value** (CE-4593). With `x` and `h` that
  have no definition, `take([m for m in 1..oo if m > x], 3)`,
  `take([m for k in 1..oo, m in h(k)], 3)` and `take(filter(1..oo, m => m > x), 3)`
  ran until the time limit, and now stay unevaluated. The first element, or an
  element by position, of such a list also stays unevaluated.

- **`Print` evaluates to `Nothing` when the elements of its operand are not
  known** (CE-4593). With `x` that has no value, the program
  `print(filter(1..3000, m => m > x))` printed the call and then also gave
  `Print(Filter(…))` as its value.

- **A definite integral over a point where the function is infinite diverges
  also when the position of that point is an element of a constant list**
  (CE-4625). With `const c = [1, 9]`, `Integrate(1/(x - c)^2, Limits(x, 0, 5))`
  gave a formula in `c` whose value is `[-1.25, 0.1389]`, and is now
  `[+oo,5/36]`, as with the list in the integrand. A definite integral that
  reads a constant list now gives the list of the integrals, also when they
  converge: with `const c = [2, 9]`, `Integrate(c*x, Limits(x, 0, 5))` was
  `25/2 * c` and is now `[25,225/2]`. An integral that reads one element or the
  sum of the list still keeps the name.

- **A definite integral over a point where the function is infinite diverges
  also when the position of that point is an element of a range of more than
  10,000 numbers** (CE-4825).
  `At(Integrate(1/(x - (1..10001))^2, Limits(x, 0, 5)), 1)` was `-5/4` and is
  now `+oo`, as with a shorter range. The integral of such a list is now a lazy
  list, `Map(k ↦ Integrate(1/(x - k)^2, Limits(x, 0, 5)), 1..10001)`: each
  element is integrated when it is read. A list that is only a coefficient, as in
  `Integrate((1..10001)*x, Limits(x, 0, 5))`, still has one closed form for all
  its elements. The integral stays unevaluated when a function that the program
  defines receives the whole list in the integrand.

- **A definite integral does not take a symbol of a constant list for its
  variable** (CE-4823). The `x` of `const c = [x, 1]` is the `x` of the
  program, also in an integral over `x`. `Integrate(1/(x - c)^2, Limits(x, 0, 5))`
  gave a formula in `c` whose second element was `-1.25`, and that element is
  now `+oo`; the first element stays an integral while `x` has no value. With
  `const c = [x + 1, 2]`, `N(Integrate(c*x, Limits(x, 1, 3)))` gave `12.67` for
  the first element, which now stays an integral too, also when a variable holds
  the list, or when the name holds a tuple. In such a result the variable of the
  integral has another name, such as `x_1`.

- **A definite integral finds the points where the function is infinite also
  when a name of the integrand holds a formula in the name of the variable**
  (CE-4829). The `x` of `const c = x + 1` is the `x` of the program, also in an
  integral over `x`. `Integrate(1/(x - c)^2, Limits(x, 0, 3))` gave
  `-1 / c - 1 / (3 - c)`, which is wrong when `c` is between 0 and 3, and now
  stays unevaluated. `Integrate(1/c^2, Limits(x, -3, 3))` gave `+oo` and is now
  `6 / c^2`, and with `x = 1` its `N()` is `1.5`. The same applies to the
  variable of an enclosing integral. `N()` of an integral with several limits had
  no value in this case, after about 35 seconds, and now has one.

- **A function defined as a definite integral combines a list argument with a
  list in the integrand as the product outside the integral does** (CE-4625).
  With `f(k) = Integrate(k*[7, 9]*x, Limits(x, 0, 2))`, `f([1, 2])` was
  `[[14,28],[18,36]]` and is now `[14,36]`. A range of more than 100 numbers is
  read as a shorter one is: with `g(k) = Integrate(k*x^2, Limits(x, 0, k))`,
  `g(1..101)` was a matrix and is now a list of 101 numbers.

- **Reading an element of a `filter`, `takeWhile`, `dropWhile` or `dedup` stays
  unevaluated when the search for it reaches `iterationLimit`** (CE-4038). With
  the default limit of 1024, `First(Filter(Range(1, 3000), k ↦ k > 2000))` was
  `NaN`, as if the list had no element, and now stays unevaluated. With a higher
  `ce.iterationLimit`, it is `2001`. The same applies to a read through another
  operator, such as `First(Take(Filter(Range(1, +oo), x ↦ x < 0), 2))`. A
  `Coalesce` or an `AssertPresent` of such a read also stays unevaluated and
  keeps its default: `Coalesce(First(…), 9)` was `9`. Not fixed:
  an element of an `Append` or a `Join` whose first part is such a `filter` is
  still `NaN`.

- **At machine precision, a sum of temperature differences with complex values
  no longer has a wrong last digit** (CE-4675). With `ce.precision = 15` and
  `q` = `Quantity(15.17 + 1.41i, "deltaF")`, the real part of
  `Quantity(0, "deltaK") + q` was `8.427777777777779` and is now
  `8.427777777777777`, the value for the real magnitude `15.17`, so the sum is
  equal to `q`. The same applies to a product, a quotient, a negation and a
  power of a complex temperature in `degF`.

- **`HoldValues` of a list made by a comprehension or a `map` gives the list with
  the variables, not with their values** (CE-4595). After `let x = 5`,
  `HoldValues([x * k for k in 1..2])` was `[5,10]` and is now `[x,2x]`, as
  `HoldValues([x, 2x])` is. The same applies to a call that returns such a list.
  Not covered: a list with no end or with more than `maxCollectionSize`
  elements, rows included, and a list or a range whose length depends on a held
  variable, such as `HoldValues(1..x)` or a `takeWhile`.

- **A function that was called inside `HoldValues` gives its value when it is
  called again** (CE-4595). After `let x = 5` and `function f(k) { k < x }`, once
  `HoldValues(f(1), x)` was computed, `f(1)` was `1 < x` and is now `True`.

- **A derivative no longer shows a product with 0 when a variable in it has a
  value** (CE-4621). After `let r = 3`, `[D(k*sin(r), r) for k in 0..1]` was
  `[0cos(r),cos(r)]` and is now `[0,cos(r)]`, as it is when `r` has no value.
  After `let w = 3`, `D(0*w*x + sin(0)*w*x, x)` was `0w` and is now `0`. The
  value of the variable is not read, so the result can also be `0` after
  `let w = NaN`. The same applies to `HoldValues(0*w)`, to a definite
  integral, and to a limit in a list or a function where a loop index or a local
  variable is 0: after `let w = 3`, `integrate(exp(w*x), (x, 0, 1))` was
  `-(e^(0w)) / w + e^w / w` and is now `-1 / w + e^w / w`. Not fixed: after
  `let w = 3`, `limit(w*t, t, 0)` is still `0w`.

- **The branches of a piecewise derivative are computed with the value of a loop
  index or of a local variable** (CE-4623).
  `[D(if r > 0 {k*sin(r)} else {k*r}, r) for k in 0..1]` was
  `[If(0 < r, 0cos(r), 0),If(0 < r, cos(r), 1)]` and is now
  `[If(0 < r, 0, 0),If(0 < r, cos(r), 1)]`. The same applies to a `Which`: with
  `q` that has no value, `[Which(q > 0, k*r, True, 1) for k in 0..0]` was
  `[Which(0 < q, 0r, True, 1)]` and is now `[Which(0 < q, 0, True, 1)]`. A branch
  that is a block, that calls a function that you defined, or that iterates (a
  `Sum`, a `Reduce`) is kept as written.

## 0.237.0 _2026-12-24_

### New Features

- **Epsil has operators for approximate equality.** `a ~= b` (or `a ≈ b`) is
  `ApproxEqual`, and `a !~= b` (or `a ≉ b`) is `NotApproxEqual`. `a ~= b` is
  true when `chop(a - b)` is 0, with the tolerance of the engine (`1e-10` by
  default): `sqrt(3.5) * sqrt(3.5) ~= 3.5` is `true`, where `==` gives `false`.
  `==` and `!=` stay exact.
- **`ApproxEqual` and `NotApproxEqual` compile** to JavaScript, GLSL, interval
  code and standalone Epsil programs. The compiled code uses the tolerance that
  the engine has at the compilation.

### Behavior Changes

- **A sum inside a derivative distinguishes a name from the caller from the same
  name in a stored formula** (CE-4773). With `let a = x` and
  `function g(p) { D(sum(t*evaluate(p + a), (x, 1, 2)), t) }`, `g(x)` now gives
  `2x + 3` instead of `4x`.

- **Expanding a call preserves a matrix dimension error even when the function
  ignores the product** (CE-4783). With `let F = (...r) => r[1]`,
  `expand(F(2, [[1,2]] * [[1,2]]))` now keeps the call so that evaluating it
  reports the error. It used to give `2`.

- **`ApproxEqual` compares lists, tuples and absent values.** Each of these
  cases stayed unevaluated before.
  - `ApproxEqual([1, 2], [1, 2 + 1e-12])` is `True`: two lists or two tuples
    give one boolean. A list and a number give a list of booleans, as `Equal`
    does.
  - `ApproxEqual(Missing, 1)` and `ApproxEqual(Nothing, 1)` are `False`.
- **`NotApproxEqual` with three or more operands tests each adjacent pair**, as
  `NotEqual` does. `NotApproxEqual(1, 1, 2)` was `True` and is now `False`.
- **`ApproxEqual` subtracts two exact numbers before it rounds.** Two integers
  of 200 digits that differ by 1 were approximately equal and are now different.
- `toString()` writes `ApproxEqual(x, y)` as `x ~= y`.
- **A function that states its effects and calls a function with no definition
  is still checked for its other effects.** The stated effects are trusted for
  the unknown function only. With `g` not defined,
  `function f(n) pure -> integer { w = n; g(n) }` is refused on every route,
  because it writes `w`. `ce.assign()`, a clause added to a function, a local
  function and a member of a protocol implementation accepted it.
- **`trigReduce` writes a constant sum in a coefficient or a denominator with a
  positive value.** `trigReduce(x * (1 - sqrt(5)) * cos(2x))` was
  `x * (1 - sqrt(5)) * cos(2x)` and is now `-(x * (-1 + sqrt(5)) * cos(2x))`.
- **In a standalone compiled Epsil program, `[1, 2] == nothing` is `false`**, as
  in the interpreter. It was `[false, false]`. `!=` had the same defect.
- **`solve()` of a number or a symbol `f` solves `f = 0`**, as the `Solve`
  operator does. It was `null` for each expression other than the unknown.
  `ce.number(3).solve('x')` and `ce.symbol('Pi').solve('x')` are now `[]`,
  because `3 = 0` has no solution, and so is the solution for a symbol whose
  value is not zero. `ce.number(0).solve('x')` gives one arbitrary constant.
  With `c := x - 2`, `ce.symbol('c').solve('x')` is `[2]`. A symbol with no
  value still gives `null`. With no argument, `ce.symbol('x').solve()` is `[0]`.

- **`Solve` gives a solution with the condition that a parameter must satisfy**
  (CE-4607). When a condition or a domain is not decided at a solution, the
  solution is `If(condition, value)`, as it is for `Solve(sqrt(x + c) == c, x)`.
  - `Solve([x == c, x > 1], x)` was `[c]` and is now `[If(1 < c, c)]`. With
    `c = 0`, its value was `[0]`, which is not a solution, and is now `[NaN]`.
  - `Solve(u^2 == 4, Element(u, Interval(0, a)))` was `[2]` and is now
    `[If(2 <= a, 2)]`.
  - A solution of a system, `(c/2, c/2)`, has the condition too, and so does
    each element of a range: `Solve(x^2 < 5, Element(x, 0..5, x > a))` is
    `[If(a < 0, 0), If(a < 1, 1), If(a < 2, 2)]`.
  - A condition in the domain of one unknown can name another unknown.
    `Solve(x + y == 5, Element(x, 1..5, x > y), Element(y, 1..5))` gave also
    `(1, 4)` and `(2, 3)`, and is now `[(3, 2), (4, 1)]`.
  - `Solve(x == 2, Element(x, [1, a]))` was `[]`, although `a` can be 2. It is
    now `[If(Element(2, [1, a]), 2)]`.

- **`PolynomialGCD` stays unevaluated when an operand is not a polynomial in the
  variable** (CE-4487), as `PolynomialDegree` does.
  `polynomialGCD(x * sin(x), x^2 + x, x)` was `1`, although both operands have
  the factor `x`. `polynomialGCD(sin(x), x^2 + x, x)` was also `1`, and now
  stays unevaluated too.

- **A structured compiled program prints a list computed from more than 100
  elements as the interpreter does** (CE-4295): the first five elements, `...`,
  and the last five. With `xs` a list of the integers from 1 to 110,
  `print(insert(xs, 2, 5))` wrote every element in a program compiled with
  `structured: true`, and now writes `[1,5,2,3,4,...,106,107,108,109,110]`. The
  same applies to `deleteAt`, `replaceAt`, `partition`, `slidingWindow` and
  `chunkBy`, to `xs[1] += 1`, to a comparison (`xs > 3`), and to arithmetic on a
  range. Use `print(listFrom(…))` to write every element.

- **In a structured compiled program, a function whose parameter has no type
  prints a list computed from more than 100 elements as the interpreter does**
  (CE-4505). With `function f(ys) { ys > 3 }`, `print(f(listFrom(1..110)))`
  wrote every element in a program compiled with `structured: true`, and now
  writes `[false,false,false,true,true,...,true,true,true,true,true]`. The
  result of a pipe into an operator with one operand, such as
  `print(1..110 |> abs)`, did not compile, and now does.

- **A structured compiled program prints a long list after `+=` or `-=` as the
  interpreter does** (CE-4525). With `let total = zeros(110)`,
  `for i in 1..3 { total += (1..110) * i }` and `print(total)` wrote every
  element in a program compiled with `structured: true`, and now write
  `[6,12,18,24,30,...,636,642,648,654,660]`. Arithmetic on a list of more than
  100 points, such as `print(points * 2)`, now also prints its two ends. With
  `function g(q) { (1..110) * q }` and `let a = g(3)`, `print(a)` wrote only the
  ends, and now writes every element, as the interpreter does. Not fixed: when
  the right side of `+=` is arithmetic that reads a parameter or a local
  variable, as in `t += (1..n) * 3` in a function of `n`, the compiled program
  prints every element, and the interpreter can print only the ends.

- **A structured compiled program prints a range inside a list, a tuple or a
  record as `1..11`, as the interpreter does** (CE-4297). With
  `function show(xs) { print(xs) }` and `let z = 1..11`, `show([z, z])` wrote
  every element of both ranges in a program compiled with `structured: true`,
  and now writes `[1..11,1..11]`. A range that a function reads from a list or a
  record (`show(r[1])`) now prints its first and last elements. `print([z, z])`
  and `print((1..11, 2))` did not compile, and now do.

- **A structured compiled program prints a list that comes from a function in a
  record or in a parameter as the interpreter does** (CE-4545). With
  `let g = {f: n => reverse(1..n)}` and `function show(xs) { print(xs) }`,
  `show(g.f(11))` wrote every element in a program compiled with
  `structured: true`, and now writes `[11,10,9,8,7,...,5,4,3,2,1]`. The same
  applies to `show(app(reverse, 1..11))` with `function app(f, x) { f(x) }`, and
  to a function with a default value for a parameter. `print(g.f(11))` did not
  compile, and now does. `print(first([], reverse(1..11)))` wrote every element,
  and now does not compile. A function that prints a parameter with a type of
  the program, as `function show(b: B) { print(b) }` does, stopped
  `compileEpsil()` with an error, and now compiles. Not fixed: these still print
  every element: a function in a field that the program changes, a function that
  calls itself with a list that it computed, and arithmetic on more than 100
  elements in a library function that a parameter receives, as in
  `show(app(abs, 1..110))`.

- **A structured Epsil program does not compile when it computes the elements of
  a list at another time than the interpreter** (CE-4473). With
  `function t(k) scope { n = n + 1; n }` and `n = 0`, `[map(t, [1, 2]), t(9)]`
  gave `[[1, 2], 3]` in a program compiled with `structured: true`, and the
  interpreter gives `[[2, 3], 1]`. A statement `map(t, [1, 2])` whose value is
  not used changed `n`, and the interpreter never calls `t`. `compileEpsil()`
  now declines these programs, so the interpreter runs them. Write
  `listFrom(map(t, [1, 2]))` to compute the elements at once: that program
  compiles, and gives the same value in both.

- **`toString()` writes some quantities in another form** (CE-4257). The
  reciprocal of a product of units has negative powers: `0.25 m^-1⋅s^-1`, not
  `0.25 1/(m⋅s)`. A quantity whose unit has a root, or a power that is not an
  integer, is a call: `quantity(2, sqrt(Hz))` and `quantity(2, m^(3/2))`, not
  `2 sqrt(Hz)` and `2 m^(3/2)`. A root in a unit is `root(m, 3)`, not
  `root(3)(m)`, and the unit `in` in a call is `inch`: `quantity(1/2, inch)`.

- **`toString()` writes an exact number with a fraction so that Epsil reads the
  same value** (CE-4527). `i/10` was written `1/10i`, which reads as `1/(10i)`,
  the number with the opposite sign, and is now `i/10`. `3/sqrt(2)` was
  `3/2sqrt(2)`, which reads as `3/(2sqrt(2))`, and is now `3sqrt(2)/2`. The
  product of a root and `i` has a `*`, because Epsil does not read `sqrt(2)i`:
  `sqrt(-3)/2` is `sqrt(3)/2 * i`. A quantity with a complex magnitude is a
  call: `quantity(2i, m)`, not `2i m`. A fraction that is an operand of a
  quotient has parentheses: `x / (1/2)`, not `x / 1/2`. The `epsil` tool prints
  the same forms: `i/2 * x`, not `1/2 * i * x`.

- **`a(3)!!` with `a` not declared is the double factorial of the call `a(3)`**
  (CE-4245), as `a(3)!` is its factorial. It was the product of `a` and `3!!`.

### Resolved Issues

- **The integral of a power of `sin` or `cos` whose exponent is an integer
  symbol no longer gives a wrong value or an internal error** (CE-4359).
  `[integrate(sin(r)^k*cos(r), (r,0,1)) for k in 1..3]` was
  `[sin(1)^2,sin(1)^3,sin(1)^4]` and is now
  `[1/2 * sin(1)^2,1/3 * sin(1)^3,1/4 * sin(1)^4]`.
  `[integrate(sin(r)^k, r) for k in 1..2]` gave an internal error, and now gives
  the two integrals unevaluated.

- **A calculus operator in a list reads the formula of the caller when a
  function literal around the list gets a formula, a name or a function**
  (CE-4423). With
  `function g(p) { (m => [limit(k*m*t*p, t, 2) for k in 1..2])(t) }`, `g(t)` was
  `[4t,8t]` and is now `[8,16]`, the limits of `k * t * t * t`. The same applies
  to `D`, to an integral whose bounds do not read `m`, and to an operator inside
  another one: with `[limit(D(u*k*m*t*p, u), t, 2) for k in 1..2]` and `m` for
  the argument of the literal, `g(t)` was `[2m * t,4m * t]` and is now
  `[4m,8m]`.

- **The index of a `sum`, and the parameter of a function literal, no longer
  capture a name of the value of a written `evaluate(...)` in a calculus
  operator** (CE-4417). With
  `function g(p) { D(sum(t*evaluate(p), (x, 1, 2)), t) }`, `g(t*x)` was `6t` and
  is now `4t * x`, as with `t*p`. With
  `function d(p) { D(t => evaluate(p)*t, j) }`, `d(t*j)` was `t^2` and is now
  `t * t_1`. An `evaluate(...)` in a literal that the operand applies gives its
  value to the operator: with
  `function e(p) { limit((j => j*t*evaluate(p))(3), t, 2) }`, `e(t)` was `6t`
  and is now 12. A name that the `evaluate` writes itself, and a name in the
  value of a variable of the program, is still the index:
  `D(sum(t*evaluate(x), (x, 1, 2)), t)` is 3. Not fixed: an `evaluate(...)` in a
  calculus operator inside another one (CE-4765), one that reads the parameter
  of the literal and an argument of the function around it (CE-4767), one in a
  literal that the operand of `nIntegrate` applies (CE-4769), one that calls a
  local function (CE-4771), one that gets the name of the index both from the
  argument and from a variable of the program (CE-4773), and one that reads a
  local of a block in the operand (CE-4775).
- **A derivative or an integral has the elements of a list that the function
  around it gets as its argument** (CE-4411). With
  `function g(p) { D(j => p, j) }`, `g([1, 2])` was 0 and is now `[0,0]`. With
  `function h(p) { D(j => p*j) }`, `h([1, 2])` was `j` and is now
  `D(j => j*[1, 2])`. With `function k(p) { integrate(j => p*j) }`, `k([1, 2])`
  no longer shows `p`. An operand with no function literal had the same defect:
  with `function f(p) { D(p + j, j) }`, `f([1, 2])` was 1 and is now `[1,1]`,
  and `limit(D(p + t, t)*j, j, 2)` was 2 and is now `[2,2]`. Not fixed: a
  derivative of an operand that writes `p` in a list (`D([p, j], j)`), has an
  effect or calls a function with no definition (CE-4753), and `sum(p)` in the
  operand (CE-4763).
- **A derivative or an integral of a function literal reads the argument of the
  function around it in its variable, also when the parameter of the literal is
  not the variable** (CE-4409). With `function g(p) { D(t => p*t, j) }`, `g(j)`
  was 0 and is now `t`, as with `D(t => j*t, j)`. With
  `function h(p) { integrate(t => p*t, (j, 0, 1)) }`, `h(j)` was `j * t` and is
  now `1/2 * t`. The parameter does not capture a name of the argument: it gets
  another name, so `g(t*j)` is `t * t_1`. In a `solve` of a function literal
  whose unknown has no domain, which stays unevaluated, the unknown keeps its
  name: with `function s(p) { solve(j => p*j == 4, j) }`, `s(j)` is
  `solve(j => j*j == 4, j)`. Not fixed: a literal whose parameter has the name
  of a parameter of the function around it: with
  `function f(p, t) { D(t => p*t, j) }`, `f(j, 7)` is 7, not `t` (CE-4749), and
  a literal that calls a function whose body has the name of the parameter
  (CE-4747).
- **A `limit`, a derivative or an integral of a function literal with several
  statements reads the argument of the function around it in the variable of the
  operator** (CE-4407). With
  `function g(p) { [limit(j => { let u = p; u*j }, 2) for i in 1..1] }`, `g(j)`
  was `[2j]` and is now `[4]`. With
  `function b(p) { limit((j => { let q = j; q*t*p })(3), t, 2) }`, `b(t)` was
  `6t` and is now 12. A local does not capture a name of the argument: with
  `function f(p) { limit(j => { let u = 3; u*p*j }, 2) }`, `f(u*j)` is `12u`.
  Not fixed: a function that the literal declares, as in
  `limit(j => { let h = z => z*p; h(j) }, 2)` (CE-4427), and
  `nIntegrate`, `nLimit` and `nd` of such a literal
  (CE-4198).
- **`nIntegrate`, `nLimit` and `nd` in a function no longer read a variable of
  the caller as their own variable when the argument is a `map`, a `filter` or a
  comprehension** (CE-4403). With `let t = 5` and
  `function f(p) { nIntegrate(t => 2*sum(p), 0, 1) }`,
  `f([1, 2] |> map(x => x*t))` is now 30; it was 3. In the same way, with
  `function g(p) { nIntegrate(t*sum(p), 0, 1) }`, where the variable is not
  written, `g([1, 2] |> map(x => x*t))` is now 7.5; it was 1.
- **A product of 0, another number and a function at its pole is `NaN`, not 0**
  (CE-4371), as the product of 0 and the function is. `2 * 0 * cot(0)` was `0`
  and is now `NaN`. With `k` a function declared by the host that returns `1/z`,
  the limit of `2 * z * k(z)` at 0 and the residue of `2 * k(z)` at 0 were `0`,
  although both are 2. They now stay unevaluated, and `N()` of the limit gives
  `2`.
- **The range of a type no longer proves a comparison that a machine number at
  the end of the range makes false** (CE-4369). A symbol `u` declared
  `real<..0.1>` can hold the machine number nearest to `0.1`,
  `0.1000000000000000055…`, so `u.isLessEqual(0.1)` was `true` and is now
  `undefined`. In the same way, `u.isGreaterEqual(0.3)` is now `undefined` for
  `real<0.3..>`, because the machine number nearest to `0.3` is below `0.3`. An
  open end still proves a strict comparison: `u.isLess(0.1)` is `true` for
  `real<..<0.1>`. At machine precision, `b < 2/3` was `True` for `b` declared
  `real<..0.6666666666666666>` and now stays undecided, because the two numbers
  are equal at that precision.
- **An assumption or a declared range no longer proves a strict comparison with
  a number that is equal to its bound at the working precision** (CE-4377). At
  17 digits, `0.3` and `0.3000000000000000001` are equal, but after
  `assume(y <= 0.3)`, `y.isLess(0.3000000000000000001)` was `true` and is now
  `undefined`, and `y.isLessEqual(0.3000000000000000001)` is still `true`. The
  same holds for `y` declared `real<..0.3>`. After `y <= 0.3`, `assume()` of
  `y >= 0.3000000000000000001` was `"contradiction"` and is now `"ok"`. When
  `y < 0.3000000000000000001` and `y <= 0.3` are both assumed, only the second,
  tighter bound is used, and `y.isLess(0.3000000000000000001)` is `undefined`.
- **Under `N()`, a list compared with a computed number gives the result of the
  exact comparison when the two are nearly equal** (CE-4353), as a number does.
  `N([1] == 1 + 10^(-30))` was `[True]` and is now `[False]`, and
  `N([1] < 1 + 10^(-30))` was `[False]` and is now `[True]`. After
  `assume(y < 1)`, `N([y] < tanh(100))` was `[True]`, which the assumption does
  not prove, and it now stays undecided.
- **The derivative of a list with a computed part keeps the elements of that
  part** (CE-4531). `D([...take([x, y], 2)], x)` was `[]` and is now `[1, 0]`.
  `D(join([x], take([x, y], 2)), x)` was `[1]` and is now `[1, 1, 0]`. When the
  elements are not known, as in `D([...sort([x, 2]), x], x)`, the derivative
  stays unevaluated.
- **The derivative of a call with a spread argument stays unevaluated when the
  arguments depend on the variable** (CE-4531). With `f(a, b) = a * b`,
  `D(f(...filter([x, 2, 7, 8], t => t > 4)), x)` was `0`, although `x` is an
  argument when it is greater than 4.
- **A numeric integral of a symbolic derivative or integral has the right value
  when the variable of the inner operator has the name of a parameter**
  (CE-4351). With
  `g(q, w) = [nIntegrate(t => integrate(t*w, (q, 0, 1)), 0, 1) for k in 1..1]`,
  `g(5, q)` was `[NaN]` and is now `[0.25]`. With
  `g(p, q) = nIntegrate(t => D(p, q), 0, 1)`, `g(q^2*t, t)` was `NaN` and is now
  `2/3`, and `g(q^2, t)` was `0` and is now `1`. The same applies to `nd` and
  `nLimit`. In a list, a derivative of a derivative also had a wrong value: with
  `g(p, q) = [D(D(p, q), t) for k in 1..1]`, `g(q^2*t^2, 5)` was `[4q * t]` and
  is now `[20t]`. Not fixed, when the argument for the variable of the inner
  operator holds the variable of the integral, as in `g(q^2*t, t)`: the integral
  of a `jacobianMatrix` is `NaN`, and a call that returns the integral of a
  derivative in a list stays unevaluated.
- **The derivative of a limit is the derivative of its value** (CE-4351).
  `D(limit(q*x^2, q, 2), x)` stayed unevaluated and is now `4x`. It stays
  unevaluated when the limit has no finite closed form.

- **A common factor of a quotient is not cancelled when the denominator can be a
  matrix** (CE-4317). With `Y` declared `any` or `number | matrix`, `simplify()`
  of `Y^2 / Y` was `Y`, which has another value when `Y` is a matrix: `Y^2` is
  the matrix power, and the quotient is element-wise. It now stays `Y^2 / Y`.
  The same applies to `x * Y / Y`, which was `x`, to `Cancel` and
  `PartialFraction`, and to `Y^3 / Y^2` with `Y` declared `tensor<number>`. A
  scalar factor is still cancelled: `Y * (x + 1) / (x^2 - 1)` is `Y / (x - 1)`.
  Declare `Y` as a number to have `Y^2 / Y` simplified. `f(1) / f(1)`, which was
  `1`, is also kept when `f` is declared to return `any` or `value`. Not
  changed: `Y / Y` with `Y` declared `any` is `1`.

- **An equation is solved for an unknown with the name of a constant (`i`, `e`,
  `pi`)** (CE-4303). `solve(i^2 == 4, i)` was `[]` and is now `[2, -2]`. The
  same applies to `nSolve`, to a system, and to a domain:
  `solve(i^2 == 4, i in 1..5)` was an error and is now `[2]`. `solve` stays
  unevaluated when the solution contains such an unknown
  (`solve([i + y == 3], [y, i])`), and for an equation that contains a `Parse`,
  or a derivative or an antiderivative in the unknown
  (`solve(D(i^3, i) == 12, i)`). `dSolve(D(y(i), i) == 2i, y, i)` gave a wrong
  equation and now stays unevaluated, because its solution contains `i`, which
  is the imaginary unit outside `dSolve`. To have the solution, declare the
  variable, for example with `ce.declare("i", "real")`, or give it another name.
  `simplify()` of `Solve(i^2 = 4, i)` was `Solve(-1 = 4, i)` and keeps the
  equation.

- **The replacement of a rule reads the parameter of the function when a
  variable outside the function has the same name** (CE-4279). With `let k = 2`
  and `function g(k) { replaceAll(x + y, Rule(x, k)) }`, `g(7)` was `y + 2` and
  is now `y + 7`. The same applies to a predicate given by its name
  (`Rule(sin(_x), 0, k)`), and to the parameter of a function literal:
  `[7, 8] |> map(k => replaceAll(x + y, Rule(x, k)))` was `[y + 2, y + 2]` and
  is now `[y + 7, y + 8]`.

- **A function that is defined again with another default value of a parameter
  uses the new default** (CE-4553). After
  `function f(x: real, k: real = 2) { x * k }`, a later program
  `function f(x: real, k: real = 5) { x * k + 100 }` gave `f(1) = 102`; it is
  now `105`, also in a function that calls `f` and was defined before. The same
  applies to `ce.assign()` of a function literal with typed parameters, also
  when the new literal adds or removes a default.

- **A calculus operator reads the value of a variable in a called function when
  the formula also contains that variable** (CE-4537). With
  `function g(a) { let c = a; let f = z => z + c; D(f(x) + c, x) }`, `g(x)` was
  `1` and is now `2`, because `f(x)` is `x + x`. With
  `integrate(f(x) + c, (x, 0, 1))`, it was `2x + 1/2` and is now `x + 1`. The
  same applies to `limit`, `solve` and `NSolve`: with `let c = x` and
  `f(z) = z + c`, `solve(f(x) + c == 4, x)` was `[-2c + 4]` and is now
  `[-1/2 * c + 2]`. A derivative or an integral inside another one in the same
  variable also reads the value: `D(D(f(x)^2, x), x)` was `2` and is now `8`.

- **A function literal given as MathJSON in the `evaluate` or `derivative` key
  of `ce.declare()` reads its names in the scope of the declaration** (CE-4497).
  A derivative read them in the scope of the caller. With
  `derivative: [['Function', ['Multiply', 'i', 't'], 't']]` for `q`,
  `D(q(i^2), i)` in a function of a parameter `i` was 32 at 2, and is now `16i`:
  the `i` of the key is the imaginary unit. With
  `evaluate: ['Function', ['Multiply', 'a', 't'], 't']` and `a` equal to 3,
  `D(q(x), x)` in a block with a local `a` equal to 7 was 7, and is now 3.
  `Integrate`, `Limit`, `Series`, `Solve` and `Expand` had the same defect with
  the `evaluate` key. A declaration in another scope
  (`ce.declare(id, def, scope)`) reads the names in that scope, also for a call
  of the operator. A recursive function given as MathJSON now compiles.

- **`simplify()` of a function that multiplies two matrices keeps the matrix
  product** (CE-4337). With `m` the matrix `[[x, 1], [2, 3]]` and `x` a
  parameter with no type, `simplify()` of `(x => m * m)(7)` multiplied entry by
  entry and had the value `[[49,1],[4,9]]`. The value is now
  `[[51,10],[20,11]]`, as with `evaluate()`. The same applies to the product of
  `m` and a vector. `(x => m^2)(7)` was also `[[49,1],[4,9]]`, with `evaluate()`
  too, and is now the matrix power. For a matrix that is not square, it is now
  the `expected-square-matrix` error, as for a matrix of numbers, and each row
  that a list argument makes a square matrix has the matrix power. When `x` is a
  variable declared `any` with no value, `m * m` and `m^2` stay unevaluated: `x`
  can be a number or a list, and `m` is a matrix only when it is a number. Not
  fixed: `simplify()` of `(x, y) => [x, y] * [5, 6]` with rows as arguments
  (CE-4681).

- **`simplify()` of a function mapped over a variable ends after the variable is
  assigned elements of another type** (CE-4285). With `L` a list of strings,
  `n = ce.box(['Map', ['Function', 'x', 'x'], 'L'])` and then `L` assigned
  `Set(1, 2, 3)`, `n.simplify()` never ended, and is now `Set(1, 2, 3)`. The
  same applies to an expression that contains the `Map`, such as its `Sum` or
  its `Count`. `simplify()` of a call `h("abc")` also uses the function that `h`
  holds now, as `evaluate()` does: when it refuses a string, the result is the
  `incompatible-type` error. Not fixed: a function that cannot take the first
  elements, such as `x => x + 1` for strings, stays an error (CE-4287).

- **A `limit` no longer reads the value of a local variable or of a parameter in
  place of a name of the argument of the function around it** (CE-4433). With
  `function g(p) { let k = 3; limit((p^2 - 9)/(t - 1), t, 1) }`, `g(k*t)` was
  `18`, and now stays unevaluated, as `g(m*t)` does: the `k` of the argument is
  not the local. With `limit(p/(p^2/t + 1), t, Infinity)` as the body, `g(k*t)`
  was `1/3`, and is now `1 / k`. `simplify()` of a quotient with a common
  factor, such as `k/k^2`, keeps the variable `k` of the quotient where another
  variable has the name `k`, and it no longer cancels two variables with the
  same name: with `function h(p) { let k = t^2; D(D(p*u/k, u), t) }`, `h(k*t)`
  was `1`, and is now `k / t^2`. Not fixed: an integral at a list of points with
  a parameter that is a list (CE-4431).

- **The effects that a function states are checked in the same way on every
  route that defines a function** (CE-3984).
  - A function that states its effects and calls a function defined later, such
    as `function f(n: integer) pure -> integer { g(n) }`, is accepted by an
    Epsil `function`, an Epsil `let` with a type, `Declare`, `DefineFunction`
    and `ce.declare()`, as the documentation says. They refused it with
    "expected `pure effects`, got `any effects`".
  - `ce.declare('f', { type: '(integer) pure -> integer', value })` accepts a
    recursive function.
  - `["Declare", "f", {"str": "function"}, literal]` reads the effects that the
    literal states: a literal that states `pure` and draws a random number is
    refused, and a literal that states `scope` can write.
  - A function that states `pure` and calls, inside `withRandomSeed`, a function
    whose effects are unknown is refused, as it is without `withRandomSeed`.
- **`Integrate` and `Solve` read the body of a function with a rest parameter**
  (CE-4533). With `h(t, ...r) = t*r[1]`, `integrate(h(x, 2), x)` and
  `solve(h(x, 2) == 8, x)` were `incompatible-type` errors, and are now `x^2`
  and `[4]`. With `h(t, ...r) = Multiply(t, ...r)`, `integrate(h(x, x), x)` is
  now `1/3 * x^3`. The same applies to `Expand`, `Factor` and the polynomial
  operators. With `g(t) = t^2` and `ys` with no value, `integrate(g(...ys), x)`
  squared the spread, and is now `x * g(...ys)`. With `let F = z => 42`,
  `expand(F(RuntimeError("bad")))` was `42`, and now stays as it is: the value
  of the call is the error.

- **A product or a sum of the elements of a list, `Multiply(...xs)` or
  `Add(...xs)`, can be an operand of another product, sum or negation**
  (CE-4529). With `let xs = [3, 4]`, `2 * Multiply(...xs)` was `2 * 3 4` and is
  now `24`, and `-Multiply(...xs)` was an `unexpected-argument` error and is now
  `-12`. `Add(...xs) - Add(...xs)` was an error too, and
  `Multiply(...xs) / Multiply(...xs)` was `1/16`. `simplify()` of
  `Multiply(...xs)`, `Add(...xs)`, `And(...xs)` or `Or(...xs)` gave `...xs`, and
  now keeps the call. `Expand`, `Factor`, `Together`, `Cancel`, `Distribute`,
  `TrigExpand` and `TrigReduce` keep it too when `xs` has no value yet:
  `Together(Add(...xs) / d)` was `...xs / d`.

- **A definite integral over a point where the function is infinite diverges
  also when the position of that point is a constant of the program** (CE-4465).
  With `const c = 7/2`, `Integrate(1/(x - c)^2, Limits(x, 3, 5))` gave a formula
  in `c` whose value is `-8/3`, and is now `+oo`, as with the number `7/2`.
  `Integrate(1/(x - c), Limits(x, 3, 5))` is `NaN`. An integral that converges
  still keeps the name of the constant. Not fixed: a constant whose value is a
  list, such as `const c = [1, 9]`.

- **An error value ends the body of a function in a structured Epsil program**
  (CE-4480), as it does in the interpreter. With
  `function f(n) { let r = RuntimeError("no"); if n > 0 { r = 1 }; r }`, `f(1)`
  gave `1` in a program compiled with `structured: true`, and now gives the
  error. An assignment whose value is an error stores nothing. A statement of
  the program itself, outside a function, throws the error when another
  statement follows it.

- **A structured compiled program adds quantities and temperatures as the
  interpreter does** (CE-4483). In a program compiled with `structured: true`:
  - A sum has the unit with the largest scale: `3 m + 2 km` gave `2003 m`, and
    now gives `2.003 km`.
  - A difference of two temperatures is an interval, and a sum of two readings
    is in kelvin: `20 degC - 15 degC` gave `5 degC`, and now gives `5 deltaK`;
    `3 degC + 2 degC` gave `5 degC`, and now gives `551.3 K`.
  - A product, a quotient, a power, a negation, `abs` and an order comparison
    read a temperature in kelvin: `2 * 100 degC` gave `200 degC`, and now gives
    `746.3 K`; `5 degC > 100 K` was `false`, and is now `true`.
  - A dimensionless quantity scales a temperature: `300 K * 50 percent` gave
    `15000 K⋅percent`, and now gives `150 K`. A dimensionless product or
    quotient is a number: `50 percent * 50 percent` is `0.25`.

- **A sum of about 250 or more decimal readings in `degC` or `degF` is no longer
  `NaN`.** `sum([quantity(k * 1.5, "degC") for k in 1..250])` is `115350 K`.

- **`groupBy` and `counts` give the same keys in a structured compiled program
  as in the interpreter** (CE-4513). In a program compiled with
  `structured: true`, `groupBy([1, 5], x => x > 3)` gave
  `{"false" -> [1], "true" -> [5]}`, so a read of the group `"True"` found
  nothing. It now gives `{"False" -> [1], "True" -> [5]}`. The key of a tuple is
  `(1, 2)`, not `1,2`, the key of a list is `[1,2]`, and the key of `missing` is
  `Missing`, not `undefined`. `groupBy` of a string reads its characters, so an
  accent stays with its letter. An error that the key function gives is the
  value of the call. Not fixed: a key that is a fraction or a root is the text
  of a machine number (`0.25`, not `1/4`), and the key of an element that a list
  does not have (`["a"][2]`) is `NaN`, not `Missing`.

- **`partition` with a condition works in a structured compiled program**
  (CE-4511). In a program compiled with `structured: true`,
  `partition([1, 5, 7], x => x > 3)` stopped with an error, and now gives
  `[[5, 7], [1]]`, as in the interpreter. `partition(1..10, isPrime)` did not
  compile, and now does. A `partition` or a `groupBy` of a list whose elements
  change a variable does not compile when its function can give an error: the
  error ends the call, and the interpreter then computes no more elements. Write
  `listFrom(…)` around the list to compile the program.

- **`GroupBy` accepts a key such as `"constructor"` or `"__proto__"`.** The
  evaluation stopped with an internal error.

- **A root of a product with a complex factor is split only when the other
  factors are known not to be negative** (CE-4472). With `r` declared `real`,
  `3 * root(i * r, 3)` evaluated to `3 * root(i, 3) * root(r, 3)`, which has
  another value for `r = -1`, and now stays as written.
  `sqrt(r) * sqrt(i) - sqrt(r * i)` was `0` and is no longer simplified. With
  `r` declared `real<0..>`, the root is still split. In the same way, `N()` of
  `sqrt(-2 * r)` was `1.414i * sqrt(r)`, which has the wrong sign for a negative
  `r`, and is now `1.414 * sqrt(-r)`. The rule also applies to a factor that is
  not real for a negative variable: `3 * root(r * ln(r), 3)` stays as written.

- **A product with an odd root of a negative float factor is no longer `NaN`.**
  With `r` declared `real`, `3 * root(-2.5 * r, 3)` was `NaN` and is now
  `-4.0716 * root(r, 3)`.

- **`Expand`, `Factor`, `CoefficientList`, `PolynomialDegree` and the other
  operators that rewrite an expression read the value of a call of a function
  whose body is a block, or of a recursive function** (CE-3600). With
  `function g(u) { let a = u - 1; a * (u + 1) }`, `expand(g(x))` was `g(x)` and
  is now `x^2 - 1`, and `coefficientList(g(x), x)` is `[1, 0, -1]`. A call with
  an effect or a random value stays as written, and so does a call that reads
  the index of a sum.
- **The variable of `Solve`, `Integrate`, `Limit` and the polynomial operators
  stays a symbol in the functions that their operand calls** (CE-3600). With
  `x = 5` and the same `g`, `solve(simplify(g(x)) == 3, x)` was `[-1/4]` and is
  now `[2, -2]`. With `x = 5`, `p(a) = a * x - 2` and
  `q(x) = integrate(expand(p(2)), (x, 0, 1))`, `q(7)` was `8` and is now `-1`.
- **In Epsil, a number in parentheses takes a member** (CE-3888, CE-3732). When
  `integer` has the protocol property `norm`, `(-12).norm` and
  `print((12).norm)` were syntax errors, and now read the property. The same
  applies to a call, `(5).name()`. A bare number still takes no member: `5.x` is
  `5 * x`. `serializeEpsil(["Field", 5, "'x'"])` was `5.x`, which reads as that
  product, and is now `(5).x`.
- **`serializeEpsil()` keeps the backticks of a name that is a glyph of a
  library name, and the parentheses of a radical before a member or an index.**
  The name `` `π` `` was written `π`, which reads as `Pi`. With
  `fancySymbols: true`, the member `x` of `√y` was `√y.x`, the root of `y.x`,
  and is now `(√y).x`.
- **Solving the expression `x` reads the type of `x` and the assumptions on it**
  (CE-4310). With `x > 0` assumed, `ce.parse('x').solve('x')` gave `[0]` and now
  gives `[]`, as `x = 0` does.
- **The explanation of a solution has the roots that `solve()` gives.**
  `explain('solve')` now reads the symbols and the functions whose value holds
  the unknown (CE-4098): with `G := 2x^2`, the explanation of `G + x = 3` gave
  `-2x^2 + 3` and now gives `1` and `-3/2`, with a step that shows
  `2x^2 + x = 3`. It also explains congruences (CE-4100), and works where the
  program defines a function with the name of a library function such as
  `Divide`. An equation that holds a residue class gives the unevaluated
  `Solve`, not an empty list.
- **A function with a typed parameter can return a function that has a default
  value** (CE-3148). With
  `function make(k: integer) { (t, d = 0) => k * t + d }`, `make(2)(3)` is now
  `6`. It was the error "a default value is allowed only in a top-level function
  signature", which appeared only when the program ran.
- **Under `N()`, the mean, the variance and the standard deviation of a range
  passed to a user function have every digit** (CE-4462). With `f(p) = Mean(p)`,
  `f(Range(-17, 0, 1/3)).N()` gave `-8.50000000000000060577` and now gives
  `-8.5`. `Congruent` in a function whose body is a block also reads the exact
  argument: it stayed unevaluated for a large integer.
- **Under `N()`, a matrix or a list passed to a user function gives the result
  of the operation written without the function** (CE-4462). With
  `f(p) = Inverse(p)`, `f([[1/3, 2/3], [1/7, 2/7]]).N()` stayed unevaluated and
  now gives the error `singular-matrix`. `LinearSolve`, `PseudoInverse`,
  `Determinant`, `MatrixExp`, fractional powers with `MatrixPower`, and
  `MatrixRank`, `Kernel` and `RowReduce` with a modulus also read the exact
  matrix. `Floor`, `Mod` and the other functions with a jump read the exact
  elements of the list.
- **A variable that holds a call with an effect is evaluated once** (CE-4464) by
  `Mean`, `Variance`, `StandardDeviation` and `Quantile` under `N()`, and by the
  inverse trigonometric functions under `evaluate()`. The call (`Random()`, a
  function of the host) ran twice.
- **Under `N()`, an operand has its exact value from before a later operand
  assigns one of its variables** (CE-4466, CE-3976), as under `evaluate()`. With
  `x = (25! - 1)/24!`, which is just below 25, `x < Block(Assign(x, 99), 25)`
  was `False` under `N()` and is now `True`, and
  `Mod(x, Block(Assign(x, 7), 1))` was `0` and is now `1`, the rounded value of
  `1 - 1/24!`. With `x = 2^100`, `LCM(x, Block(Assign(x, 9), 3)).N()` gave `9`
  and now gives `3802951800684688204490109616128`. The same applies to `==`,
  `!=` and `<=`, to the condition of an `If`, to `ContinuedFraction`,
  `DecimalString` and `MatrixPower`, to the arguments of a function, and to a
  variable before a call of a host function declared `pure: false`, which can
  assign any variable. The operand that assigns can also give a list:
  `x < Block(Assign(x, 99), [25, 3])` is `[True, False]`. Not fixed: an operand
  that calls a function of the program, such as
  `f(x) < Block(Assign(x, 99), 25)`, is still compared by its rounded value, and
  so is a parameter that is assigned inside a comparison in a statement, other
  than the last one, of a function that calls itself. A value beside a list from
  the operand that assigns is rounded too when the list has more than 100
  elements that are not all exact, when it is a nested list or its elements have
  an effect, or in a chain such as `x < 25 < Block(Assign(x, 99), [26.5, 27])`.
- **Under `N()`, a comparison of an element of a list of exact numbers is
  decided.** `(First([7/3, 1]) < 80).N()` stayed unevaluated and is now `True`,
  as under `evaluate()`.
- **Under `N()`, a function reads its argument as it was before the body
  assigned a variable of the argument.** With
  `f(p) = Block(Assign(a, 4), Floor(p))` and `a = 3`, `f(a - 10^(-30)).N()` gave
  `3` and now gives `2`, as `evaluate()` does.
- **At machine precision, a product with an integer above the largest double is
  finite when its value is** (CE-4363). `N()` of `1e-100 * Factorial(180) * pi`
  was `+oo` and is now `6.311335940823962e+229`, as `evaluate()` gives. The same
  applies to `Binomial` and `Fibonacci`. `evaluate()` of
  `1e-200 * 1e-200 * 1e-10 * Factorial(180)` was `+oo` too, and is now
  `2.008960624991343e-81`. The last digit of `evaluate()` can change for a
  product of a float and a number that a double cannot hold. Not fixed: `N()` of
  a quotient whose numerator is above the largest double, such as
  `(pi * Factorial(180)) / 1e100`, is still `+oo` (CE-4731), and so are some
  products where the large number is in a quotient with a symbol, such as
  `evaluate()` of `1e-100 * 0.1 * (Factorial(180) / x)` (CE-4733).
- **`digitGroup: 'lakh'` groups the digits of a number in twos after the last
  three** (#723, contributed by
  [basil-k-aji-dev](https://github.com/basil-k-aji-dev)). `12345678` was
  serialized as `12345\,678` and is now `1\,23\,45\,678`.
- **`dmsFormat` keeps the minus sign of an angle between -1° and 0°** (#724,
  contributed by [basil-k-aji-dev](https://github.com/basil-k-aji-dev)). An
  angle of -0.5° was serialized as `0°30'` and is now `-0°30'`.
- **`dmsFormat` no longer writes 60 seconds** (#725, contributed by
  [basil-k-aji-dev](https://github.com/basil-k-aji-dev)). An angle of 9.999999°
  was serialized as `9°59'60"` and is now `10°0'0"`. With
  `angleNormalization: '0...360'`, an angle that rounds to 360° is now written
  `0°0'0"`, not `360°0'0"`.

- **A product of roots is multiplied out on the first evaluation** (#720, #721,
  contributed by [enumeratio](https://github.com/enumeratio)). `∛2·∛5` gave
  `Root(Multiply(2, 5), 3)` on the first `evaluate()` and `Root(10, 3)` on the
  second, and now gives `Root(10, 3)` on the first. `3·∛12·∛18` is `18` on the
  first. `3·∛2·∛y` alternated between `3·∛(2y)` and `3·∛2·∛y`, and is now always
  `3·∛2·∛y`.
- **A root of a product cancels with the product of the roots.**
  `∛(16y) - 2∛(2y)` stayed a sum and is now `0`, and `∛(2y)/∛2` is now `∛y`.

- **A typed declaration accepts a skipped `if` branch** (CE-4493). With
  `function h(v) { ln(v) }`, the check of `let n: number = if flag { h("a") }`
  reported that the evaluation could only fail. When `flag` is false, `n` is
  `Missing`. When it is true, the run reports the error of `ln`.

- **A structured program prints the ends of a long list mapped or filtered from
  an arithmetic result** (CE-4295). A stored `map(x => x + 1, xs + 1)` printed
  all the elements. When the compiler cannot tell how to display a nested view
  or a comparison of computed lists, it declines before printing.

- **`Solve` finds the roots of an equation that applies a function written in
  place, or a local function in an `if` that is not decided** (CE-4267).
  `solve((z => z + 5)(x) == 2, x)` stayed unevaluated and is now `[-3]`. With
  `function g(a) { let f = z => z + a; if q > 0 { solve(f(x) == 2, x) } else { [0] } }`,
  `g(5)` also gives `[-3]` when `q` gets the value 1 after the call. `NSolve`,
  `Limit`, `Expand`, `Factor` and the polynomial operators also apply a function
  written in place. For example, `polynomialGCD((z => z^2 - 1)(x), x - 1, x)`
  was `1` and is now `x - 1`. A function of several statements still stays
  unevaluated.

- **`Expand`, `Factor` and the polynomial operators do not copy a random number
  given to a function** (CE-4267). With `F(z) = z * (z + 1)`,
  `expand(F(random()))` was `(1 + Random()) * Random()`, which takes two random
  numbers. A call of a function that reads such an argument more than once now
  stays as it is. So does a call that could change the order of the draws, such
  as `expand(((a, b) => b / a)(random(), random()))`.

- **A local function in a deferred `Solve`, `Limit` or `D` keeps the variable of
  the formula** (CE-4577). With
  `function g(x) { let f = z => z + x; if q > 0 { solve(f(x) == 3, x) } else { [0] } }`,
  setting `q` to 1 after `g(7)` now gives `[3/2]` instead of `[-4]`.

- **`Solve` and `Expand` apply a function returned by another function**
  (CE-4579). With `let add = a => b => a + b`, `solve(add(5)(x) == 2, x)` stayed
  unevaluated and now gives `[-3]`.

- **`Expand`, `Factor`, `Limit` and `Solve` no longer give a wrong value for a
  call of a function with a rest parameter or a `broadcastable` parameter**
  (CE-4267). With `let F = (...r) => length(r)`, `expand(F([1, 2]))` was `2`,
  and with `let G = (z: broadcastable<real>) => 7`, `expand(G([1, 2]))` was `7`.
  The first is now `1`. The second now stays as it is, and its value is
  `[7, 7]`.

- **A product of 0 and a logarithm, a root or a sum of an infinite value is
  `NaN` when the infinite value is multiplied by a variable** (CE-4345).
  `0 * ln(oo * x)`, `log(x * sec(pi/2), 3) * cos(pi/2)^2` and the same product
  with `root(x * sec(pi/2), 3)` were `0`, and are now `NaN`, as they are when
  `x` has a value. `trigReduce` of the last two was `0`, and now gives the
  product as it is.

- **`ND` of a function that returns a value of a declared point type is a
  point** (CE-4333). With `type P = tuple<number, number>` and
  `function f(t: number) -> P { P(t, t^2) }`, `nd(f, 3)` was a list of about `1`
  and `6`, and stayed unevaluated with `ce.jit = "off"` or when the fields of
  `P` have names. It is now the point with these coordinates in each case. The
  point is a plain tuple, not a value of `P`, because the derivative of a
  position is not a position. With `ce.jit = "off"`, `ND` of a function that
  returns a record was a list of `NaN`, and now stays unevaluated, as with
  compilation.

- **A function mapped over a list and over a set with an added element is an
  error when a variable of a wider type holds the set** (CE-4281), as `zip` and
  `take` are. With `let c: collection<integer> = set(3, 1, 2)`,
  `map((a, b) => a + b, append(c, 4), [10, 20, 30])` was `[11, 22, 33]`: it
  paired the elements of the set in the order that the set stores them. It is
  now the `incompatible-type` error that `zip(append(c, 4), [1, 2])` gives, and
  a `sum` of it stays unevaluated. A read by position of a filter and an
  `append`, such as `append(filter(c, x => x > 1), 4)[1]`, was `2` and is an
  error too. List the collection first with `append(listFrom(c), 4)`. An
  `append` to a list or to a dictionary keeps its reads by position.

- **A call that is not evaluated yet has the values of the variables of another
  function, a loop or a block that has ended** (CE-4265). With
  `function mk(c) { let k = c; z => z + k }` and
  `function g(h) { if q > 0 { h(1) } else { 0 } }`, `g(mk(5))` is now
  `If(0 < q, {Apply((z) => z + 5, 1)}, {0})`; it named `k` in place of 5, also
  in its MathJSON. The same holds for the index of a loop, when the loop adds
  such a call to a variable, and for a local function that a derivative, an
  integral or a limit in another local function calls. A derivative of the
  function of another call has a value in such a branch: with `z => z * k` in
  `mk` and `D(h(x), x)` in `g`, `g(mk(x^2))` gave a `read-before-initialization`
  error once `q` was 1, and gives `3x^2`. A derivative of a product of the
  argument and a local has the right value there too: with `let k = a` and
  `let f = z => D(z * k * x, x)`, the call `f(x)` for `a = x` gave `x^2`, and
  gives `2x^2`. The names stay when a function can still assign the variable,
  when a function calls itself, when a derivative, an integral or a limit in the
  function holds both the argument and a formula in its variable, and under an
  operator that reads its operand as it is written, such as `expand` or `solve`.

- **An exact number is an element of a range only when it is equal to one of its
  elements** (CE-4315). A number that was very near an element, compared with
  the step, was also accepted: `Element(1 + 1/10^20, Range(1, 5))` and
  `Element(1, Range(0, 1.0e20, 10^12))` were `True` and are now `False`. An
  integer larger than the largest float is now found:
  `Element(10^400, Range(1, 10^401))` was `False` and is now `True`. When a
  bound is a float, the elements larger than 2^53 are floats, so
  `Element(2^60 + 1, Range(0, 1.0e20))` was `True` and is now `False`: write the
  bound as an exact integer (`10^20`) to have the exact elements. The tolerance
  stays for a float (`Element(0.3, Range(0, 1, 1/10))` is `True`), and for a
  range that has a float operand and a lower bound or a step with a fractional
  part (`Element(3/10, Range(0, 0.3, 0.1))` is `True`).

- **After a function made with `function` is declared again with `let` or
  `const` in a later program, the functions that call it use the new
  definition** (CE-4249), in evaluation and in compiled code. After
  `function f(x: real) { x + 1 }` and `function g(u: real) { f(u) }`, a later
  `let f = (x: real) => x + 100` left `g(1)` at `2`; it is now `101`. The same
  applies to a callback, `map(f, [1])`, and to an expression made before the new
  declaration. A value stored before keeps the earlier function: after
  `let h = f`, `h(1)` is `2`, so `let f = (x: real) => h(x) + 10` extends the
  earlier `f`, and `let ys = [f(x) for x in 1..3]` stays `[2, 3, 4]`. A closure
  that captured the same collection also keeps its elements. Before the
  declaration gives the new value, a call reads the definition just before it,
  also when `f` was a variable: `let f = g(1)` was an error in that case. And
  `let f = wrap(f)`, with `function wrap(k) { (x: real) => k(x) * 10 }`, gives a
  function whose `f(1)` is `20`; it was a recursion error.

- **A compiled call of a function that is defined again with other parameters no
  longer gives a wrong number** (CE-4249). After
  `function f(x: real, k: real) { x - k }` and
  `function g(u: real) { f(k: 3, x: u) }`, a second definition
  `function f(k: real, x: real) { x - k }` made the compiled `g(1)` return `2`,
  where the interpreter gives `-2`. The compilation now declines: define `g`
  again to compile it.

- **A stored list no longer changes when a later program defines again the
  function that made its elements** (CE-4555). After
  `function f(x: real) { x + 1 }` and `let ys = [f(x) for x in 1..3]`, a later
  `function f(x: real) { x + 100 }` changed `ys` to `[101, 102, 103]`; it is now
  still `[2, 3, 4]`. The same applies to `map(f, [1, 2])` and to
  `filter([1, 2, 3], x => f(x) > 3)`, to a new clause of `f`, and to an
  assignment `f = (x: real) => x + 100`, also in the same program. A list
  `[f(x) for x in …]` whose elements need too much work when `f` is replaced
  still uses the new `f`. And after `let f = (x: real) => x + 1`,
  `function g(x) { f(x) }` and `let ys = map(g, [1, 2])`, a later
  `let f = (x: real) => x + 100` made `ys` a list of errors; it is now `[2, 3]`.

- **A value piped into an integral with a slot takes the place of the slot**
  (CE-4421). `3 |> integrate(_*t, t)` was `9/2 * _1` and is now `3/2 * t^2`, and
  `3 |> integrate(_*t, (t, 0, 1))` was an error and is now `3/2`. A formula
  given to a slot in `D`, `integrate`, `limit`, `series` or `solve` is also read
  in the variable of the operator, as for a written function: `t^2 |> D(_*t, t)`
  was `t^2` and is now `3t^2`, and `map(limit(_*t, t, 2), [t^2])` was `[2t^2]`
  and is now `[8]`.

- **A list with several `for` clauses puts the value of an earlier index in a
  derivative, an integral, a limit or a solution of a later clause** (CE-4419).
  `[m for k in 1..2, m in [D(k*z^2, z)]]` was `[2k * z,2k * z]` and is now
  `[2z,4z]`, and `[m for k in 1..2, m in [limit(k*z, z, 2)]]` was `[2k,2k]` and
  is now `[2,4]`. The same applies to `ParallelComprehension` and to a `Loop`
  with several `Element` clauses.

- **The first elements of an endless list with several `for` clauses can be
  taken when a clause uses the index of an earlier one** (CE-4541).
  `take([m for k in 1..oo, m in [k]], 3)` ran until the time limit and is now
  `[1,2,3]`. The same applies to an endless later clause:
  `take([m for k in 1..3, m in k..oo], 3)` is `[1,2,3]`. Such a list now prints
  its first elements: `[p + q for p in 1..oo, q in 1..p]` printed as written and
  now prints `[2,3,4,4,5,...]`.

- **A calculus operator reads the value of a parameter that a local function
  uses** (CE-4269). With
  `function g(c) { let f = z => z + c; integrate(f(x), (x, 0, 1)) }`, `g(x)` was
  `3/2` and is now `1`, the integral of `x + x`. The same applies to `D` and
  `limit`: with `D(f(x), x)`, `g(x^2)` was `1` and is now `2x + 1`. `D` of a
  local function of several statements that uses a local variable of the
  function around it now has a value: with
  `function g(a) { let c = a; let f = z => { let w = z; w + c }; D(f(x), x) }`,
  `g(x)` stayed unevaluated and is now `2`.

- **A calculus operator reads the formula of the caller in the branches of an
  `if` with braces** (CE-4535). With
  `function g(c) { limit(if x > 0 { x*c } else { c }, x, 2) }`, `g(x)` was `2x`
  and is now `4`, the limit of `x * x`. The same applies to `D` and `integrate`,
  and to a `do` block of one statement. A computed name in such a block has a
  value too: with `nm = "x"`, `D(do { symbol(nm)^2 }, x)` stayed unevaluated and
  is now `2x`. A branch of several statements, as `{ let w = x*c; w }`, still
  does not read the formula.

- **A calculus operator reads the arguments of a call that spreads a computed
  list, or a parameter that holds a list** (CE-4313).
  `D(max(...take([x, y], 2)), x)` was `0` and is now
  `Apply(Derivative(max, 1, 0), x, y)`, and `D(Multiply(...take([x, y], 2)), x)`
  was an internal error and is now `y`. With
  `g(p) = integrate(Multiply(...p), x)`, `g([x, 2])` was `2x * x` and is now
  `x^2`. The same applies to `Series`, `Solve` and `JacobianMatrix`. `D`,
  `Integrate` and `Series` stay unevaluated when the elements are not known:
  `D(max(x, ...xs), x)` with no value for `xs` was a derivative of `max` with
  two arguments.

- **A `match` case that pins a value holding a symbol whose name starts with `_`
  compares the value, and no longer reads the symbol as a wildcard** (CE-4241).
  `["Match", ["List", 1], ["MatchCase", ["Pin", ["List", "_"]], "'yes'"], ["MatchCase", "_", "'no'"]]`
  was `"yes"` and is now `"no"`. The pin `["Pin", "_a"]` no longer matches `5`,
  and it now matches the symbol `_a`. The same applies to a pin inside another
  pattern and to a pinned dictionary.

- **`simplify` no longer takes a derivative or an integral in `i` out of a sum
  over `i`** (CE-4305). The simplified form of the sum of `D(i^2, i)` for `i`
  from 1 to 3 was `3D(i^2, i)`, and is now the sum, whose value is 12. The same
  applies to `e` and to the name of any other constant, to a product, to a
  series, and to an inner sum, product or integral whose bound is the index of
  the outer sum. `simplify` also keeps the variable of the integral of a symbol:
  the simplified form of `["Integrate", "y", "i"]` had the imaginary unit as its
  variable.

- **`simplify` no longer reads a term such as `k * 2^k` as linear in `k`.** The
  simplified form of the sum of `k * 2^k + 1` for `k` from 1 to 3 was
  `6 * 2^k + 3`, and is now the sum, whose value is 37.

- **The derivative of a function whose parameter has the name of a constant
  (`i`, `e`) is no longer 0** (CE-4301). `Derivative(i |-> i^3)` was `(i) |-> 0`
  and is now `(i) |-> 3i^2`, so its value at 2 is 12. The same applies to a
  higher order, to a function of several parameters and to a partial derivative.
  The derivative stays unevaluated when the function also has a rest parameter.

- **`isSame` compares a value that `evaluate` inserts with an expression as
  written by their names** (CE-4379). `isSame(evaluate(x), x)` was `False` when
  `x` has no value, and is now `True`. The same applies to
  `isSame(evaluate(2x), 2x)`, `isSame(evaluate(sin(x)), sin(x))` and
  `isSame(evaluate(pi), pi)`, and to `["IsSame", ["Evaluate", "x"], "x"]` in
  MathJSON. The answer is still `False` when evaluation gives the expression
  another structure: `isSame(evaluate(x - 1), x - 1)`.

- **`isSame` finds that a function, a dictionary or a quantity written in the
  program is the same as its value** (CE-4491).
  `isSame(evaluate(t => t + 1), t => t + 1)`, `isSame(evaluate({a: 1}), {a: 1})`
  and `isSame(evaluate(5 cm), 5 cm)` were `False` and are now `True`. The same
  applies to a name of the standard library written with `std::`:
  `isSame(evaluate(std::sin(x)), std::sin(x))`. Two expressions as written are
  still different when their text is: `isSame(t => t + 1, t => do { t + 1 })` is
  `False`.

- **In Epsil, a declaration whose initial value always fails gives the cause of
  the failure** (CE-4365). With `function h(v) { ln(v) }`, the check of
  `let n: number = h("a")` gave "The value `h("a")` of type `error` is not
  compatible with the declared type `number`". It now gives "The evaluation of
  `h("a")` always fails: expected `complex | infinity`, got `string` at `a`".
  When the cause is not certain before the program runs, for example when the
  argument is a variable or when two branches of an `if` fail in different ways,
  the check says that the evaluation can give only an error, and the run also
  reports the cause.

- **An angle is equal to the same angle converted to or from radians**
  (CE-4309). `15.1 deg == (15.1 deg |> rad)` was `False` and is now `True`, and
  so is `15 deg == quantity(0.2617993877991494, rad)`. The rounding of the
  conversion made the two values different. The same applies to the other units
  of angle (`1.1 turn == (1.1 turn |> rad)`), to an angular speed, and to a
  level in `dB` and in `Np`. The operators `<`, `<=`, `>` and `>=` agree with
  `==`. `180 deg` is still different from the machine numbers next to
  `3.141592653589793 rad`.

- **A quantity with decimals is equal to the same quantity converted to another
  unit** (CE-4479). `1.1 m == (1.1 m |> ft)` was `False` and is now `True`, and
  so are `1.1 degC == (1.1 degC |> degF)` and `36.1 km/h == (36.1 km/h |> m/s)`.
  The operators `<`, `<=`, `>` and `>=` agree with `==`. Two exact quantities
  still compare exactly. A quantity with more digits than a machine number, such
  as the computed `100 m / (9.58 s)`, can still be different from its converted
  value, because `|>` rounds it to a machine number.

- **A quantity with a complex value and decimals is equal to the same quantity
  converted to another unit** (CE-4481). With `q` = `Quantity(15.1 + i, "m")`,
  `Equal(q, UnitConvert(q, "ft"))` was `False` and is now `True`. The converted
  value no longer shows wrong digits: `UnitConvert(q, "ft")` was
  `49.54068241469816485 + 3.2808398950131235i` feet and is now
  `49.54068241469816 + 3.2808398950131235i`. The two parts are converted as two
  real magnitudes are, so the last digit can change:
  `UnitConvert(Quantity(1.1i, "cm"), "m")` was `0.011i` and is now
  `0.011000000000000001i`. A sum such as
  `Quantity(0, "rad") + Quantity(15.1 + i, "deg")` no longer has wrong digits
  either. Two complex levels in `dB` and `Np` now compare too: `Equal` stayed
  unevaluated. Not fixed: a complex value with more digits than a machine number
  can still be different from its converted value in the last digit.

- **The conversion of joules to electronvolts no longer shows wrong digits.**
  `1.1 J |> eV` was `6865659981906839300 eV` and is now
  `6865659981906840000 eV`: the result is a machine number, as for the other
  units.

- **`simplify()` keeps the two sides of an equation between two points**
  (CE-4349). `(1, 2) == (1, 2)` was simplified to `(0, 0) == 0`, which is
  `False`, and `(2, x) == (x, 2)` to `(2 - x, x - 2) == 0`. The two equations
  now stay as they are, and the first one is `True`. The same applies to `!=`
  and to the order relations, and to matrices, lists, quantities and strings:
  `"a" == "a"` was simplified to `False`.

- **`simplify()` keeps the two sides of an equation in a name whose declared
  type admits a number and another value** (CE-4489), such as `any`,
  `number | tuple<number, number>` or `broadcastable<number>`. With `p` declared
  `any`, `3p == 2p` was simplified to `p == 0`, which is `False` when `p` is
  then given the value `(0, 0)`. It now stays as it is, and is `True`. The same
  applies to a call of a function whose declared result is such a type or
  `unknown`. Not fixed: a name with no declared type, and a call of a function
  that is not declared, are read as numbers, so `3p == 2p` is still simplified
  to `p == 0`.

- **With `materialization: true`, a view of a call gives its elements also when
  the type of the call is `any`, `unknown` or a union such as
  `integer | list<integer>`** (CE-4262). With `q` a function that gives a list
  or a number, and `q(1)` the list `[1, 2, 3]`, `Reverse(q(1))` stayed
  `Reverse(q(1))` and is now `[3, 2, 1]`. The same applies to the other views
  (`Rest`, `Take`, `Zip`), to a view of a view, and to `evaluateAsync()`. A
  `Join` or an `Append` of a call of a host function declared `() -> any` could
  give a set: with `h()` the list `[3, 1, 2]`, `Join(h(), [4])` was
  `Set(1, 2, 3, 4)` and is now `[3, 1, 2, 4]`.

- **A factor in parentheses after a subscript on a function is no longer
  ignored** (CE-4245). With `f` defined as `n \mapsto n+10`, `f_1` is `f(1)`,
  and `f_1(1+1)` was 11. It is now 22, as `f(1)(1+1)` is. A power, a factorial
  or a transpose after the group belongs to the factor: `f_1(2)^2` was 121 and
  is now 44, as `f(1)(2)^2` is. When the value of the call is a function, the
  group is still its argument: with `P` defined as `n \mapsto (x \mapsto nx)`,
  `P_2(3)` is 6. The same applies to `["Apply", ["Subscript", "f", 1], 2]` in
  MathJSON. Not fixed: a group with several arguments, `f_1(2, 3)`, when the
  type of `f(1)` does not tell whether it is a function.

- **A double factorial after a function call written with a space is no longer
  an error** (CE-4245). With `q` declared a function, `q (5)!!` is `q(5)!!`.

- **Solving alternatives keeps the solution of an alternative that is a system
  of equations** (CE-4308). Solving `x = 1 ∨ (x = 2 ∧ 2x = 4)` for `x` gave
  `[1]` and now gives `[1, 2]`. The same applies to an equation with an
  inequality (`x = 2 ∧ x > 0`) and to a system of congruences. For these inputs,
  `explain("solve")` gave no solution and now gives the same roots.

- **Solving alternatives in several unknowns gives no answer when one
  alternative cannot be solved** (CE-4477). The list of solutions left out that
  alternative, with no message. Solving
  `(x = 1 ∧ y = 2) ∨ (x = 3 ∧ e^y = y + 2)` for `x` and `y` gave `[(1, 2)]`; now
  `solve()` gives `null` and `Solve` stays unevaluated, as for one unknown. This
  includes an alternative whose only candidate does not satisfy an inequality:
  `(x = 1 ∧ y = 2) ∨ (x = 3 ∧ y = 1 ∧ x < 2)` gave `[(1, 2)]` and now has no
  answer. When each alternative is shown to have no solution, the result is an
  empty list. It was `null`.

- **In the function of a `map`, a unit keeps its meaning when the parameter has
  the same name** (CE-4247). `[1, 2] |> map(m => 3 m)` was `[3 1,3 2]` and is
  now `[3 m,3 m]`. `[1, 2] |> map(m => unitConvert(3 km, m))` stayed unevaluated
  and is now `[3000 m,3000 m]`. The same applies to the units of
  `isCompatibleUnit` and `unitDimension`.

- **An Epsil program reads the printed value of a quantity with a reciprocal of
  a product of units, or with a fractional power of a unit** (CE-4257). The
  printed values gave an error when a program read them. `0.5 / (2 m * 1 s)`
  printed `0.25 1/(m⋅s)` and now prints `0.25 m^-1⋅s^-1`.
  `quantity(2, sqrt(Hz))` printed `2 sqrt(Hz)` and now prints
  `quantity(2, sqrt(Hz))`.

- **`evaluateAsync()` gives the value of `evaluate()` for a list under a
  condition that is not decided** (CE-4240). With `x` that has no value,
  `["Sum", ["If", ["Greater", "x", 0], ["List", 1, 2]]]` was `If(0 < x, 3)`,
  which is `NaN` when `x` is negative. It is now `If(0 < x, 3, Missing)`. The
  sum of an empty list under such a condition was `0` and is now
  `If(0 < x, 0, Missing)`. An operation on lists of different lengths, such as
  `If(0 < x, [1, 2]) + [1, 2, 3]`, stays unevaluated under the condition, where
  the result held an `incompatible-dimensions` error. An operator that has only
  an `evaluateAsync` handler is now evaluated in such a list. Not fixed: the sum
  of a `Map` of such an operator over a list under a condition, which is `NaN`.

- **The sum of a list computed from a list under a condition is `Missing` when
  the condition is false** (CE-4240). `["Sum", ["Add", r, 1]]`, with `r` the
  list `If(0 < x, [1, 2])`, was `If(0 < x, 5)`, which is `NaN` when `x` is
  negative. It is now `If(0 < x, 5, Missing)`, the same value as an evaluation
  after `x` is assigned. Not fixed: the product of such a list, and a sum or a
  product of a symbol that holds a list under a condition.

- **`Expand`, `Factor` and the polynomial operators read an integral, a limit or
  a derivative `h'(x)` written in the call** (CE-4307), as they read one that a
  variable holds. `polynomialGCD(integrate(2x, x), x^2 + x, x)` was `1` and is
  now `x`. `expand(limit((x + k)^2, k, 1))` stayed a limit and is now
  `x^2 + 2x + 1`. With `h(x) = (x^2 - 1)^2`, `$\mathrm{Expand}(h'(x))$` stayed
  as it was and is now `4x^3 - 4x`. A call with no closed form stays as it is,
  and `PolynomialGCD` then stays unevaluated when the call contains the
  variable: `polynomialGCD(integrate(f(x), x), x^2 + x, x)` was `1`.

- **`Solve` and `NSolve` find the roots of an equation that reads a constant of
  the program more than once** (CE-4283). With `const c = 2`,
  `Solve(x*c + c == 1, x)` was `[]`, which states that there is no solution, and
  is now `[-1 + 1 / c]`. `Solve(sqrt(x + c) == x, x)` was `[]` and is now
  `[1/2 + 1/2 * sqrt(1 + 4c)]`. `Solve(sin(x) == c/4, x)` gave one of the two
  families of roots and now gives both. A domain and a condition also read the
  constant: `Solve(x*c == 4, Element(x, 0..5))` was `[]` and is now `[2]`, and
  `Solve(x + c == 4, Element(x, NegativeNumbers))` was `[4 - c]` and is now
  `[]`. An equation that `Solve` cannot decide with the name of the constant
  stays unevaluated, where it gave `[]`: `Solve(x + c == x + 2, x)`.

- **`Solve` does not read a parameter that multiplies a square root as 1**
  (CE-4283). In a sum of two square roots, such as
  `Solve(a*sqrt(x) + sqrt(x + 5) == 5, x)`, the roots were those of the equation
  with no `a`. The equation now stays unevaluated.

- **`Solve` and `NSolve` give all the roots of a power whose exponent is a
  constant of the program** (CE-4467). With `const c = 2`, `Solve(x^c == 9, x)`
  was `[9^(1 / c)]` and is now `[3,-3]`, and `Solve((x + 1)^c == 9, x)` stayed
  unevaluated and is now `[2,-4]`. With `const c = 3`, `Solve(x^c == 8, x)` now
  gives the two complex roots too. The exponent is read as its value; a constant
  in another place keeps its name in the roots: `Solve(x^2 == c, x)` is
  `[sqrt(c),-sqrt(c)]`. The `solve()` method, `explain("solve")` and `assume()`
  read such an exponent in the same way.

- **`isEqual()`, `isLess()` and `isGreater()` compare a quantity whose magnitude
  calls `N` by the value of that magnitude** (CE-4367), as the operators `Equal`
  and `Less` do. With `q` the quantity `3 * N(1/3)` in meters, whose value is
  `0.999999999999999999999 m`, `q.isEqual()` of 1 m was `true` and `q.isLess()`
  was `false`. They are now `false` and `true`. The same applies when the
  magnitude is a constant with a float value, or calls a function that you
  define with a float in its body. Numbers without units had the same error for
  a constant whose value is another constant: with `c` the constant
  `0.999999999999999999999` and `d` the constant `c`, `d.isEqual(1)` was `true`
  and is now `false`.

- **`Solve` gives the condition of a root of a sum or a difference of two square
  roots with a parameter** (CE-4469). `Solve(sqrt(x) + sqrt(x + c) == c, x)` was
  `[1/4 * c^2 - 1/2 * c + 1/4]`, which is a root for `c >= 1` only, and is now
  `[If(0 < c && 0 <= 1/2 * c^2 - 1/2, 1/4 * c^2 - 1/2 * c + 1/4)]`. With
  `let c = 0.5` and `let r = Solve(sqrt(x) + sqrt(x + c) == c, x)`, `r` was
  `[0.0625]`, which is not a root, and is now `[NaN]`. An equation whose right
  side is known to be negative, such as `sqrt(x) + sqrt(x + c) == -1`, gave a
  root and stays unevaluated.

- **`trigReduce` collects the terms of a product with a factor such as
  `sqrt(5) - 1`** (CE-4397). `trigReduce(x * (sqrt(5) - 1) * sinh(x))` was a sum
  of four terms, two of which cancel, and is now `x * (-1 + sqrt(5)) * sinh(x)`.
  With `sin(x)` in place of `sinh(x)`, the result also had imaginary
  coefficients, and is now `x * (-1 + sqrt(5)) * sin(x)`. The same applies to
  `trigReduce(sqrt(5) * x * sinh(x) - x * sinh(x))`.

- **`isEqual()`, `isLess()` and `isGreater()` compare an impure function that
  returns an exact number with an expression as they compare that number**
  (CE-4347). With `h` declared `pure: false` and returning 1, and `y` the
  expression `Sqrt(1 + 10^-30)`, `h(1).isEqual(y)` was `true` and
  `h(1).isLess(y)` was `false`. They are now `false` and `true`, as the
  operators `Equal` and `Less` say. The function is still called once. Not
  fixed: a call inside a larger expression, such as `Floor(h(1))`, and a call
  whose argument is computed, such as `h(n + 1)`, are still equal to `y`
  (CE-4685).

## 0.236.0 _2026-12-23_

- **Limits of fractional powers at a pole keep the real sign.** At zero,
  `(1/x)^(2/3)` tends to positive infinity from both sides, while the cube root
  tends to negative infinity from the left and positive infinity from the right.
  More nested functions and logarithmic limits also evaluate. From the right,
  `sin(x^x)` tends to `sin(1)` and `(2+sin(1/x))^x` tends to `1`.
- **The modulus of a complex expression keeps its imaginary part when computing
  limits.** From the right at zero, `(abs(1/x+i*x)-1/x)/x` tends to `0`. It
  previously gave `i`.

- **Limits keep the next term when the constant terms cancel.** At zero,
  `((1+x)^(1/x)-e)/x` tends to `-e/2`. From the right,
  `ln(sin(x)*ln(1/x))/ln(x)` tends to `1`. Both stayed unevaluated.

### Behavior Changes

- **A product of a number and a variable is written without a sign when the name
  of the variable is not ASCII** (CE-4186), as for an ASCII name. `2θ + 3` was
  written `2 * θ + 3`, and `expand((θ + 1)^3)`, which is now
  `θ^3 + 3θ^2 + 3θ + 1`, was `θ^3 + 3 * θ^2 + 3 * θ + 1`. `serializeEpsil()`
  follows the same rule. The text of a value in the Epsil command line also
  reads back as the value in two more cases: `2 * e3` was written `2e3`, the
  number 2000, and the variable `θ₁` was written as the string `"θ_1"` and is
  now `θ_1`. In the same way, `serializeEpsil(["Multiply", 2, "p3"])` was `2p3`,
  the number 16, and is now `2 * p3`. A name that holds a superscript or a
  subscript character is written in backticks: `` `θⁿ` ``, because `θⁿ` is a
  power.

- **An operator over a computed list that holds an error evaluates** (CE-4175).
  In Epsil, `dedup(reverse([4, 2, 7, Error("no")]))` gave the reversed list,
  `sum(reverse([4, 2, 7, Error("no")]))` stayed unevaluated, and both now give
  the error. `map(w => w * 2, reverse([4, 2, 7, Error("no")]))` gave the
  reversed list and is now `[Error("no"), 14, 4, 8]`. The same applies to
  `scan`, `filter`, `reduce`, `length` and `max`, to a list that `rest`, `take`,
  `sin` or a function of the program gives, and in MathJSON to `Dedup`, `Sum`,
  `ArgMax` and `Differences`. `Dedup` of a variable that holds such a computed
  list is now the error too. Comparisons and loops change with it:
  `reverse([1, Error("no")]) == reverse([1, Error("no")])` was `True` and is now
  the error, as for the list itself, and a `for` loop over such a reversed list
  ran no turn and now runs one for each element.

- **A comparison or a logic operator evaluates once the operand that it pairs
  with each element of an infinite list** (CE-4111), as for a finite list.
  `Range(1, oo) < Random()` drew one number for each element and now draws one
  number. When the value of the operand is a list, its elements are now paired
  with those of the infinite list: with `g()` returning `[1, 2, 3]` and declared
  `() -> any`, `Range(1, oo) < g()` was an infinite list of lists and is now the
  `incompatible-dimensions` error.

- **`unknowns` and `freeVariables` no longer list `Missing`** (CE-4109), as they
  do not list `Nothing`. `ce.box(["Add", "x", "Missing"]).unknowns` was
  `["Missing", "x"]` and is now `["x"]`. An expression that holds `Missing` and
  no variable is now a closed expression for the other methods: `simplify()` of
  `Length([1, Missing])` stayed unevaluated and is now `2`, and `isEqual()` of
  `Missing + 1` and `1` was `undefined` and is now `false`. `assume()` of
  `x * Missing = 1` is now a contradiction. With no argument, `solve()`,
  `polynomialRoots()` and `polynomialCoefficients()` no longer count `Missing`
  as a second variable.

- **`Equal` and `isEqual()` compare two exact complex numbers with no
  tolerance** (CE-4103), as they compare two exact real numbers. `1 + i` was
  equal to `1 + i + 10^-12 i`, and is not equal to it now. For a comparison
  within the tolerance, use `is()`.

- **`And`, `Or` and `Implies` give an error for an operand whose value is not a
  boolean** (CE-4096), as `Xor` does. With `g` declared `(any) -> any` and
  returning its argument, `And(p, g(5))` was `p && 5` and `And(True, g(5))` was
  `5`: both are now the `incompatible-type` error of the operand. An operand
  that decides the result still decides it: `And(g(5), False)` is `False`. The
  condition of an `If` or a `Which` gives the same error:
  `If(And(p, g(5)), 1, 2)` stayed unevaluated.

- **A wrong argument in a spread of a literal list is reported before the
  program runs** (CE-4094), as for a literal tuple. `sin(...[1, 2])` gave the
  `unexpected-argument` error only as its value, and now also gives a
  diagnostic. A missing argument and an argument of the wrong type are reported
  in the same way.

- **An antiderivative, a derivative or a series in a variable with the name of a
  constant (`i`, `e`) no longer reads the variable as the constant** (CE-4089).
  `Integrate(2i, i)` was `-1`, `D(i^3, i)` was `-3`, and `Integrate(2e, e)` was
  the square of the number `e`. They now stay unevaluated: outside the operator,
  `i` is the imaginary unit, so the antiderivative `i^2` in the variable `i` is
  still not given. Declare the variable to have it: after
  `ce.declare("i", "real")`, `Integrate(2i, i)` is `i^2`. A value that does not
  hold the variable is computed as before: `D(2i, i)` is `2`. A call of a
  function with a `bind` parameter follows the same rule: with
  `hold function h(f, bind v) { D(f, v) }`, `h(i^3, i)` was `-3` and stays
  unevaluated. `simplify()` of `Expand(D(i^3, i))` was `-3` and keeps the
  expression.

- **The exponent of a unit does not read a variable** (CE-4058), as a unit name
  does not. After `let n = 2`, `let a = quantity(2, m^n)` and `n = 3`,
  `unitConvert(a, "cm^3")` was `2000000 cm^3`, a volume, although `a` was made
  as an area. It now stays unevaluated, as it does when `n` has no value, and
  `unitDimension(m^n)` is an `unknown-unit` error. A sum or a comparison of such
  quantities also stays unevaluated: `quantity(2, m^n) + quantity(3, m^n)` was
  `5 m^n`. To use the value of `n`, write `quantity(2, Evaluate(m^n))`, which is
  `2 m^2`. The name of a constant is not read either: `unitDimension(m^pi)` is
  now the same error.

- **A sum over several collections paired by position refuses a set or a
  dictionary that a call or an index gives** (CE-4083). With
  `let t: list<collection<integer>> = [set(1, 2, 3), [4, 5]]`,
  `sum(map((a, b) => a + b, t[1], [1, 2, 3]))` was `12` and
  `sum(zip(t[1], [1, 2, 3]))` was `(6, 6)`: they paired the elements of the set
  in the order that the set stores them. Both are now the `incompatible-type`
  error that `map((a, b) => a + b, t[1], [1, 2, 3])` gives, and so is
  `1 + map(…)`. So are `product`, `reduce` and `any` over such a `map` when the
  set is the result of a function. List the collection first with
  `listFrom(t[1])`. A sum over `t[2]`, a list, is not changed. The sum of
  another view that refuses its source, such as `sum(reverse(f(1)))` where
  `f(1)` gives a set, can also be that error where it stayed unevaluated.

- **In a list of numbers, the sign is part of the number in the raw form**
  (CE-4306). `ce.parse("[-2, 3]", { form: "raw" }).json` was
  `["List", ["Negate", 2], 3]` and is `["List", -2, 3]`. The canonical form is
  not changed, nor is the raw form of `-2` alone or of a list with another
  element, such as `[-2, x]`. A list from 64 numbers is one object
  `{fn: ["List", …]}` in the result of `LatexSyntax.parse()` and in the raw
  entries of a document, not a JavaScript array: read it with `operator()` and
  `operands()`, or read `fn`.

- **`expr.array` is not always frozen** (CE-4306). Do not modify the array: the
  expression reads it, and can share it with other expressions. A write was an
  error in strict mode, and now changes the list with no error. The type is
  still `readonly number[]`.

- **The power of a product or a quotient that can be a matrix is not
  distributed** (CE-4076). With `Y` and `Z` declared `any`, `3(Y * Z)^2`
  evaluated to `3Y^2 * Z^2`, which has another value when `Y` and `Z` are
  matrices. It now stays `3(Y * Z)^2`. In the same way, `(2 / Z)^2` was
  `4Z^(-2)` and stays `(2 / Z)^2`, and `3 / Z^2` was `3Z^(-2)` and stays
  `3 / Z^2`. The power of a product of calls of functions that are not declared
  is kept too: `(g(x) * h(x))^2` was `g(x)^2 * h(x)^2`, so the difference of the
  two is no longer `0`, and `(g(x) * h(x))^2 / g(x)` is no longer reduced.
  Declare `g` and `h` with a numeric result, such as `(number) -> number`, to
  have the power distributed.

- **`1 / A^2` stays a quotient when `A` can be a matrix** (CE-4084). With `A`
  declared `any` or `number | matrix`, `1 / A^2` was `A^(-2)`, and `3 / A^2 + 1`
  evaluated to `3A^(-2) + 1`. A quotient by a matrix divides by each entry, and
  a negative power is the matrix inverse: with `A = [[2, 1], [1, 3]]`, `1 / A^2`
  was `[[2/5, -1/5], [-1/5, 1/5]]` and is now `[[1/5, 1/5], [1/5, 1/10]]`. So
  `ln(1 / A^2)` and `sqrt(1 / A^2)` are no longer simplified for such an `A`:
  declare `A` as a number to simplify them. A nested quotient is kept too: with
  `B` declared `any`, `B / (1 / A)` was the matrix product `B * A`, and
  `(3 / A) / B` was `3 / (A * B)`. The LaTeX of `B * (1 / A)` was `\frac{B}{A}`,
  a quotient, and is now `B\frac{1}{A}`; the same applies when `B` is a vector.
  A quotient by the power of a call of a function that is not declared is not
  changed: `3 / g(x)^2` still evaluates to `3g(x)^(-2)`.

- **An assignment whose value fails gives the cause of the failure** (CE-4112).
  With `function f(v) { let n = 0; n = ln(v); n }`, `f("a")` gave "expected
  `number`, got `error` at `n`". It now gives the error of `ln`: "expected
  `complex | infinity`, got `string` at `a`". The variable keeps its value. The
  same holds for a declaration with a type (`let n: number = ln(v)`) and for a
  tuple pattern, also in a loop or a comprehension (`(a, b) := ln(v)`,
  `for (a, b) in [(1, 2), ln(v)] { … }`). See CE-4365 for declarations that fail
  the static check.

### Performance

- **A long list of numbers is read about 10 times faster and takes 8 bytes for
  each number** (CE-4306). `ce.parse()` of a list of 20,000 numbers takes about
  10 ms in place of 100 ms, and the list about 8 bytes for each number in place
  of 247. The parse, the boxed list and a document row share one array. The
  memory of a list made with `ce.list()` falls from 24 to 8 bytes for each
  number, also when its `array` is read. `ce.box()` of a MathJSON list from 64
  numbers uses the same array of numbers.

- **A document row can take its numbers from the host** (CE-4306).
  `DocumentSyntax.recognize()` can give `bodyNumbers`, an array of numbers, in
  place of a body to parse: the row is the list `ce.list(bodyNumbers)`.

### Resolved Issues

- **An argument is checked in the same way at a required, an optional and a
  repeated parameter** (CE-4264).
  `function f(p) { let a = p[1] + 1; zip(p, [7, 8]) }` is accepted, and
  `f([1, 2])` is `[(1, 7), (2, 8)]`; it was the error
  ``expected `indexed_collection`, got `tuple<number>` ``. `drop(p, 1)` was
  already accepted. A literal symbol that is also the name of a function or of a
  set is accepted at every parameter: with `F` declared
  `(symbol<All>) -> number`, `F(All)` was refused, and
  `(symbol<All>?) -> number` accepted it. A symbol that has a value is refused
  at each of them when the expression is created, because the call receives the
  value; at an optional parameter it was refused when it was evaluated. The
  static check of Epsil now also reports a tuple at an optional parameter that
  takes one number: `function f(p) { [p[1] + 1, round(2.5, p)] }`.

- **An endless list of derivatives or integrals that is stored keeps the value
  of its variable when that value is a symbol with the name of the variable**
  (CE-4236). With
  `function g(c) { let t = c; let L = map(j => D(t^2, t), 1..oo); t = 9; L[1] }`,
  `g(t)` is now `2t`; it was `18`. With `integrate(t, t)` in place of the
  derivative, it is now `1/2 * t^2`; it was `81/2`.

- **A `Map` whose function draws a random number and holds an integral has one
  set of elements** (CE-4224). Each read of a list such as
  `["Map", ["Function", ["Add", ["Random"], ["Integrate", "x", ["Limits", "x", 0, 1]]], "k"], ["Range", 1, 2]]`
  made new draws, so two readers of the list could see different numbers. All
  the reads now give the same elements, until a variable that the function reads
  changes. The same applies to a function that draws and holds a
  `PolynomialDegree` or a `Match`. One case is not fixed (CE-4437): with such a
  list in `L`, each `.N()` of `[L[2], sum(L)]` can make new draws.

- **A `match` pattern that uses one name for an element and for a rest matches
  only when the two are the same** (CE-4219).
  `match [1, 2] { [r, ...r] => [r]; _ => "no" }` gave `[1]` and now gives
  `"no"`; with `[2, 2]` it gives `[2]`. In MathJSON, the same holds for `_r`,
  `__r` and `___r` in the pattern of a `MatchCase`. In a rule and in `match()`,
  they are still separate wildcards.

- **A parameter or a local variable no longer captures a name of the argument of
  the function around it in a calculus operator or `solve`** (CE-4216). With
  `function g(p) { let r = k => D(D(k*u*t*p, u), t); r(1) }`, `g(k*t)` was `2t`
  and is now `2k * t`: the `k` of the argument is not the parameter of `r`. With
  `function f(p) { let k = 3; integrate(p/k, t) }`, `f(k*t)` was `1/2 * t^2` and
  is now `1/6 * k * t^2`. `simplify()` no longer combines the powers of two
  variables that have the same name and are not the same variable. Not fixed: a
  quotient by a local whose value has a variable of the operator, or in a list
  or a function that is returned, and an integral at a list of points with a
  parameter that is a list (CE-4431), and a `limit` that has no value, such as
  `limit((p^2 - 9)/(t - 1), t, 1)` with a local `k` (CE-4433).

- **A function literal that the operand of a calculus operator applies reads the
  argument of the function around it in the variable of the operator**
  (CE-4214). With `function g(p) { D((j => j*t*p)(3), t) }`, `g(t)` was `3t` and
  is now `6t`, as with `D(3*t*p, t)`. With
  `function f(p) { limit(3 |> (j => j*t*p), t, 2) }`, `f(t)` was `6t` and is
  now 12. The parameter of the literal does not capture a name of the argument:
  `g(t*j)` is `6j * t`. Not fixed: a literal with several statements (CE-4407),
  the function given to `map`, to `reduce` or to another literal (CE-4427), a
  derivative in a function given to `map` whose operand applies a literal and
  reads the parameter of that function outside it, when the argument has the
  name of that parameter (CE-4429), and a written `evaluate(p)` in the literal
  (CE-4417).

- **A `limit`, a derivative or an integral of a function literal reads the
  argument of the function around it in the parameter of the literal**
  (CE-4204). With `function g(p) { limit(j => p*j, 2) }`, `g(j)` was `2j` and is
  now 4, as with `limit(p*j, j, 2)`. In the same way, `D(j => p*j, j)` was `j`
  and is now `2j`, and `integrate(j => p*j, (j, 0, 1))` was `1/2 * j` and is now
  `1/3`. The index of a sum in the operand no longer captures an argument that
  does not have the variable: with
  `function f(p) { D(sum(j*p, (x, 1, 2)), j) }`, `f(x)` was 3 and is now `2x`.
  Not fixed: a literal with several statements (CE-4407).

- **A `limit` or an `integrate` in a list, a `sum` or a `product` reads the
  argument of the function around it in its variable, also when the index has
  the name of a variable of the program** (CE-4210). With `let k = 11` and
  `function g(p) { [limit(k*t*p, t, 2) for k in 1..2] }`, `g(t)` was `[2t,4t]`
  and is now `[4,8]`, as without `let k = 11`. With
  `integrate(k*t*p, (t, 0, 1))` in the list, it was `[1/2 * t,t]` and is now
  `[1/3,2/3]`. The same holds for a list in a function literal or a local
  function that the function calls, for a list that is a stage of a pipe, and
  for a bound of an inner sum: with
  `function f(p) { (m => [limit(k*m*t*p, t, 2) for k in 1..2])(3) }`, `f(t)` was
  `[6t,12t]` and is now `[12,24]`. Not fixed: such a function literal whose own
  argument has a name of the operand, or is a function (CE-4423), and an
  `integrate` with no bounds in it (CE-4425).

- **The index of a `sum` or a `product` inside a calculus operator no longer
  captures a name of the argument of the function around it** (CE-4208). With
  `function g(p) { D(sum(t*p, (x, 1, 2)), t) }`, `g(t*x)` was `6t` and is now
  `4t * x`. The same holds for `integrate`, `limit`, `series`, `solve` and
  `jacobianMatrix`. In the bounds of an index with the name of a parameter, the
  name is the parameter: with `function f(p) { D(sum(t, (p, 1, p)), t) }`,
  `f(3)` was the unevaluated `sum(1, (p, 1, 3))` and is now 3.

- **`nIntegrate`, `nLimit` and `nd` in a list or a function that a `hold`
  function returns read the argument in their written variable, also when that
  variable has a value in the caller** (CE-4200). With `let t = 5` and
  `hold h(e) = [nIntegrate(t => k*e, 0, 1) for k in 1..2]`, `h(t^2)` is now
  `[1/3,2/3]` as numbers, the values that the integral has outside a list; it
  was `[25,50]`.

- **A bound of an assumption and a constant that are equal only once rounded no
  longer decide `==`** (CE-4197). `1/10 == 0.1` is `True` at machine precision,
  but after `assume(y >= 0.1)`, `y == 1/10` was `False` and is now unevaluated.
  The same holds at the default precision for `assume(y >= 1/3)` and
  `y == 0.333333333333333333333`. What the assumption proves is still decided:
  after `assume(y > 0.1)`, `y > 1/10` is `True`. An assumption is no longer
  refused, or lost, because of such a pair: `y <= 1/10` is accepted after
  `y >= 0.1`, and `y >= 1/10` is kept beside `y >= 0.1`.

- **`simplify` cancels a common factor of a quotient that holds trigonometric or
  hyperbolic functions of several multiples of an angle** (CE-4150).
  `simplify(sin(2u) / sin(u))` stayed as written and is now `2cos(u)`, and
  `simplify((1 - cos(2u)) / sin(u))` is `2sin(u)`. The result is used only when
  it is simpler than the quotient, and the coefficients must be exact.

- **`evaluateAsync()` gives the mean of all the points of a list that a function
  with only an `evaluateAsync` handler computes** (CE-4153). With `slowF(x)`
  such a function that gives `x - 1`, `Mean(Map(x ↦ (slowF(x), x), [1, 2]))`
  gave the first point, `(0, 1)`, and now gives `(1/2, 3/2)`.

- **An integral stays unevaluated when a bound calls a function that reads a
  global variable with no value and with the name of the variable of an outer
  limit** (CE-4139). With `h := t ↦ x + t` and no value for `x`,
  `Integrate(Function(1, x, y), Limits(x, 0, 1), Limits(y, 0, h(x)))` gave `1`,
  because the global `x` was read as the variable. It now stays unevaluated
  under `evaluate()`, as it does under `N()`, and gives `11/2` after `x := 5`.
  The same holds for a bound with an effect, such as `h(x) + Random()`: that
  bound stays as written, so a later evaluation runs its effect again. Such a
  bound also makes the integral stay unevaluated when the call is in a branch
  that is not selected, such as `If(x >= 0, 1, h(x))`. When the function also
  reads a variable that has a value, the value is right: with `x := 5`, no value
  for `y` and `m := t ↦ x + y + t`, the bound `m(x)` gave `y + 1` and now gives
  `y + 11/2`.

- **`simplify` reduces to 0 a sum of quotients that is 0 because the square of
  `sqrt(u)` is `u`** (CE-4148).
  `simplify(1 / (sqrt(x + 1) - 1) - (sqrt(x + 1) + 1) / x)` stayed as written
  and is now `0`, as is
  `simplify(-(s^2) / (s^2 + 1)^(3/2) + 1 / sqrt(s^2 + 1) - sqrt(s^2 + 1) / (s^4 + 2s^2 + 1))`.
  The result of `together` for such a sum also simplifies to `0`.

- **A contour integral or a residue uses the library arithmetic after
  `ce.declare()` or `ce.assign()` defines an operator such as `Power` or
  `Divide` again** (CE-4118). With `f` the expression `1/sin(z)`, made before
  the host declares its own `Power`, `ce.contourIntegrate(f, "z", circle)` on
  the unit circle gave `i * pi` and now gives `2i * pi`. When the integrand or
  the contour calls a function of the host, and the host defines such an
  operator again, the integral has no value and `Residue` stays unevaluated,
  because the result could be wrong. For an integrand that also holds another
  library function, such as `tan(z)`, this is true for every library operator
  that the host defines again. It is also true when a library passed to the
  constructor defines an arithmetic operator. An `Integrate` that is computed
  from residues can also stay unevaluated in these cases. A function that is a
  function literal is still replaced by its body.

- **The result of a derivative, a limit or an integral is evaluated after a loop
  index or a local variable in it gets its value** (CE-4357), in a list or a
  function that a program gives as its result. `[D(k*sin(r), r) for k in 0..1]`
  was `[0cos(r),cos(r)]` and is now `[0,cos(r)]`;
  `[D(sin(k)*r, r) for k in 0..1]` was `[sin(0),sin(1)]` and is now
  `[0,sin(1)]`. The form of other results changes too, with the same value: with
  `function g(k) { let w = 2*k; D(w*u^2, u) }`, `g((1, 2))` was `2u * (2, 4)`
  and is now `(4u, 8u)`. When the program gives `r` a value, the product
  `0cos(r)` is still shown, and so is one in a branch that is not decided, as in
  `If(0 < r, 0cos(r), 0)`.

- **A derivative or a limit of an element of a list, in a list or a function
  that a program gives as its result, is the value of the element** (CE-4239).
  With `function f(g) { [D(g[i], r) for i in 1..2] }`, `f([1, r^2])` is now
  `[0,2r]`; it was `[At([0,2r], 1),At([0,2r], 2)]`, whose value is the same. In
  a branch that is not decided, an element at a known index is also written out:
  `If(0 < q, {At([1,r^2], 2)}, {0})` is now `If(0 < q, {r^2}, {0})`. An integral
  or a `solve` of such an element, as in
  `[integrate([1, r^2][i], r) for i in 1..2]`, is still shown unevaluated.

- **The order of two expressions with the same unknown no longer rounds a number
  to a machine number** (CE-4131). With `h` the machine number nearest to
  `14/15`, `0.93333333333333334813…`, `x + h > x + 14/15` was `False` and is now
  `True`, and `x + h <= x + 14/15` was `True` and is now `False`, as for `h` and
  `14/15`. `sin(x + h) <= sin(x + 14/15)` was `True` and is now undecided. An
  order is also undecided when an evaluation rounds a machine coefficient of one
  operand only: with `c` the machine number `0.7`,
  `sqrt(c * x) + 1 > sqrt(c * x)` was `True`. A number written as `0.7` is not a
  machine number at the default precision, and is not affected.

- **A decimal bound from `assume()` no longer proves a comparison with a machine
  number that is slightly above it** (CE-4125). With `h` the machine number
  nearest to `14/15`, `0.93333333333333334813…`, and `y >= 0.9333333333333333`
  assumed, `y.isGreaterEqual(h)` was `true` and is now `undefined`. After
  `y > 0.9333333333333333`, `assume()` of `y < h` was `"contradiction"` and is
  now `"ok"`.

- **`isEqual()`, `isLess()` and `isGreater()` compare an expression that calls
  `N` with no tolerance** (CE-4123), because the value of `N` is a float. With
  `h` the expression `EnclosureUpper(N(Enclosure(14/15)))`, whose value is above
  `14/15`, `h.isEqual(14/15)` was `true` and `h.isGreater(14/15)` was `false`.
  They are now `false` and `true`, as the operators `Equal` and `Greater` say.
  The operators had the same error under `N()`: `N(h > 14/15)` was `False` and
  is now `True`. Not fixed: two quantities, when a magnitude calls `N`
  (CE-4367).

- **At machine precision, `evaluate()` and `N()` of a product with a float
  factor give the same float** (CE-4115), so `Equal`, `Less` and `Greater` agree
  with `isEqual()`, `isLess()` and `isGreater()`. `0.1 * 3 * sqrt(2)` evaluated
  to `0.42426406871192857`, and `Equal` said that it is not `0.3 * sqrt(2)`. It
  is now `0.4242640687119285`, the value of `N()`, and `Equal` is `True`. The
  last digits of `evaluate()` can change for a product of a float and a root, a
  fraction or a constant such as `pi`. The last digits of `N()` can change for a
  product of three or more floats, which are now multiplied from left to right
  as in `evaluate()` and in compiled code, and for a product with a variable
  that holds an exact number: with `t` holding `1/3`, `N()` of `6.3 * t` was
  `2.0999999999999996` and is now `2.1`. Results above machine precision do not
  change. Not fixed: when a factor is a quotient, as in `3.7 * pi * (e/2.5)`,
  the last digits of `evaluate()` and `N()` can still differ. Also, a product of
  a zero and large floats held by variables, such as `0 * 1e200 * 1e200`, was
  `NaN` when the zero came first, and is now `0`.

- **An infinite list compared with an operand whose value is `nothing` is one
  boolean** (CE-4111), as a finite list is. With `q` declared
  `integer | nothing` and holding `nothing`, `Range(1, oo) == q` was the
  infinite list `[false, false, ...]` and is now `false`.

- **A calculus operator reads a formula argument correctly when a name of the
  formula is also another parameter of the function** (CE-4188). With
  `function g(p, q) { nIntegrate(t => p, 0, 1) }`, `g(q*t, 3)` is now `NaN`,
  because the `q` of the caller has no value; it was `1.5`. `nLimit` and `nd`
  had the same error. The variable of the operator can also have the name of a
  parameter: with `function g(p, x) { nIntegrate(x => p, 0, 1) }`, `g(x^2, 5)`
  is now 1/3; it was `NaN`. In a list, a `map` or a function that a function
  returns, `limit`, `integrate`, `D` and `series` now give the value that they
  have outside it: with `function g(p, j) { [limit(p*j, j, 2) for k in 1..2] }`,
  `g(j, 7)` is `[4,4]`; it was `[2j,2j]`. With `D(p*j, j)` it is `[14,14]`; it
  was `[j,j]`.

- **`isEqual()` compares an exact number that an impure function returns with no
  tolerance** (CE-4103). With `h` declared `pure: false` and returning 1, and
  `y` the exact number 1 + 10^-30, `h(1).isLess(y)` and `h(1).isEqual(y)` were
  both `true`. `h(1).isEqual(y)` is now `false`. Not fixed: `y` written as an
  expression that is not an exact number, such as `Sqrt(1 + 10^-30)`, is still
  equal to `h(1)` (CE-4347).

- **`trigReduce` reduces a product of functions of a constant** (CE-4176).
  `trigReduce(tan(1) * cos(1)^2)` was a sum of four terms with imaginary
  coefficients and is now `1/2 * sin(2)`, `trigReduce(sin(pi/7)^2)` is
  `1/2 - 1/2 * cos(2/7 * pi)`, and `trigReduce(sinh(1)^2)`, which kept the term
  `1 / (4e^2)`, is `-1/2 + 1/2 * cosh(2)`. In the same way,
  `trigReduce(sin(6x) * cos(sqrt(2) * x))` no longer has imaginary coefficients.
  A constant power of `e` with a negative exponent is no longer written with
  `cosh` and `sinh`, whose difference loses digits: `trigReduce(x * e^(-2))` was
  `x * cosh(2) - x * sinh(2)` and is now `x / e^2`.

- **`trigReduce` keeps a term that has a constant with no finite value**
  (CE-4178). `trigReduce(sec(pi/2) * cos(pi/2)^2)` was `0`, but `sec(pi/2)` is a
  pole and the product has no value. The term now stays as it is, and its
  evaluation gives `NaN`. The other terms of a sum are still reduced.

- **A clause of a function can have fewer effects than the declaration of the
  function states** (CE-4108). After `let w: (number) random -> number`, the
  definition `function w(0) { 1 }` gave an error about the fields of an operator
  definition, and `w(0)` did not use the clause. The clause is now accepted, and
  so is one with a narrower specifier, `function w(0) pure { 1 }`. A clause with
  an effect that the declaration does not state,
  `function w(0) { print(1); 1 }`, is an `incompatible-type` error, and
  `epsil check` reports it. A definition that breaks its own specifier,
  `function w(n) pure { random() }`, was accepted after the same declaration,
  and is now an `incompatible-clause-effects` error.

- **A variable named `ImaginaryUnit`, `NaN` or `PositiveInfinity` is no longer
  read as the constant** (CE-4087). The integral of
  `(ImaginaryUnit) => 2 * ImaginaryUnit` from 0 to 2 was `0` and is now `4`, and
  the function `(ImaginaryUnit) => Exp(Pi * ImaginaryUnit)` gave `-1` at 1 and
  now gives `e^pi`. After `ce.declare("NaN", "real")`, `3 * NaN + NaN` was `NaN`
  and is now 4 times the variable. The same applies to `NegativeInfinity` and
  `ComplexInfinity`. `D(ImaginaryUnit^3, ImaginaryUnit)`, where no declaration
  makes the name a variable, was `-3` and stays unevaluated, as `D(i^3, i)`
  does.

- **`trigReduce` of a product of a real exponential or a hyperbolic function
  with a sine or a cosine gives a real expression** (CE-4124). The result had
  cosines and sines of complex angles. `trigReduce(sinh(x) * sin(x))` was
  `-1/2i * cos((1 - i) * x) + 1/2i * cos((1 + i) * x)` and is now
  `sin(x) * sinh(x)`. In `trigReduce(e^x * sin(x)^2)`, `e^x` is written
  `sinh(x) + cosh(x)`, as in `trigReduce(e^x)`: the result is
  `1/2 * sinh(x) + 1/2 * cosh(x) - 1/2 * cos(2x) * sinh(x) - 1/2 * cos(2x) * cosh(x)`.
  A function of one complex angle, such as `sin((1 + i) * x)`, stays as it is.
  `trigReduce(sin(NaN))` was `0` and also stays as it is.

- **`trigToExp` and `trigReduce` follow the angular unit of the engine**
  (CE-4124). With `ce.angularUnit = "deg"`, `trigToExp(sin(x))` gave the
  exponentials of an angle in radians, `e^(i * x)`. It now gives
  `e^(1/180i * pi * x)`. In the same way, `trigReduce(e^(i * x))` was
  `i * sin(x) + cos(x)` and is now `i * sin((180x) / pi) + cos((180x) / pi)`.
  The value of `trigReduce(cos(60)^2)` was wrong and is now `1/4`.

- **`ND` of a function that returns a point is a point when the declared result
  of the function does not say so** (CE-4113). With
  `function f(t: number) -> number | tuple<number, number> { (t, t^2) }`,
  `nd(f, 3)` was a list of about `1` and `6`, and is now the point with these
  coordinates. The same applies to a result declared `any`, and to the numeric
  value of a derivative with no closed form.

- **`simplify()` cancels the power of a product in a sum with the product of the
  powers** (CE-4078). `simplify((x * y)^2 - x^2 * y^2)` stayed
  `-x^2 * y^2 + (x * y)^2` and is now `0`, and `(x * y)^2 + x^2 * y^2` is now
  `2x^2 * y^2`. The power is still kept when nothing combines: `(x * y)^2 + 1`
  is not changed. A power with an exponent above 1000 is also kept.

- **`Expand` keeps the exact exponent of nested powers of products.** An
  exponent above `2^53` was rounded: in
  `expand((x * (y * (z * w)^300001)^300001)^300001)`, the exponent of `z` was
  `27000270000900000` and is now `27000270000900001`.

- **A range, or an interval, is a subset of another one only when the other one
  holds all its elements** (CE-4095). The bounds were rounded to machine numbers
  before the comparison: `SubsetEqual(Range(2^60, 2^60+4), Range(2^60, 2^60+3))`
  and `SubsetEqual(Interval(2^60, 2^61), Interval(2^60+1, 2^61))` were `True`
  and are now `False`. The emptiness of an interval had the same error:
  `IsEmpty(Interval(Open(2^60), 2^60+1))` was `True` and is now `False`. Also
  fixed: an infinite end point is never an element of an interval, so
  `Interval(0, oo) == Interval(0, Open(oo))` and `IsEmpty(Interval(oo, oo))`
  were `False` and are now `True`. A subset test of two long ranges whose float
  bounds are larger than 2^53 can now stay unevaluated, because their elements
  are rounded: write the bounds as exact integers to have an answer.

- **A call with a spread of a literal list or tuple is the call with the
  arguments written out** (CE-4094), also in the formula of `D`, `Integrate` or
  `Solve` and in the arguments of these operators. `D(max(...[x, y]), x)` was
  `0` and is now `Apply(Derivative(max, 1, 0), x, y)`, and
  `D(Multiply(...[x, y]), x)` was an internal error and is now `y`.
  `((a, b) => a - b)(...(5, 3))` was a function and is now `2`, and
  `Complex(...(3, 4))` was `12i` and is now `3 + 4i`. A call with a named
  argument still refuses a spread. The derivative of a call that spreads a
  computed list, such as `D(max(...take([x, y], 2)), x)`, is still wrong.

- **`Expand`, `Factor` and the polynomial operators read a derivative written in
  the call** (CE-4072), as they read one that a variable holds.
  `expand(D((x^2 - 1)^2, x))` stayed `D((x^2 - 1)^2, x)` and is now `4x^3 - 4x`.
  `polynomialDegree(D(x^3, x), x)` stayed unevaluated and is now `2`, also when
  `x` has a value. `polynomialGCD(D(x^3, x), x^2 + x, x)` was `1` and is now
  `x`. A derivative with no closed form stays as it is. A transformer written in
  a quotation stays as written too: `expand(Hold(expand((x+1)^2)))` was
  `Hold(x^2 + 2x + 1)` and is now `Hold(expand((x+1)^2))`.

- **Two sets that hold equal numbers are equal at a precision of 16 digits**
  (CE-4075). `1/7` is equal to `N(1/7)`, but `Set(1/7) == Set(N(1/7))` was
  `False` and is now `True`, as it is for two lists and at the other precisions.
  The same holds for two machine numbers that agree to 16 digits. `Set(u)`,
  where `u` has no value, and a set of two numbers that are equal at the working
  precision are no longer said to be different: their comparison is undecided.

- **`evaluateAsync()` keeps the operator of an expression when an operand
  becomes a list.** The function that the expression was made with is applied to
  each element, as `evaluate()` does. Before, its name was looked up again in
  the current scope: an operator declared in a scope that is no longer current
  was not applied, and another operator with the same name could be applied in
  its place.

- **An angle in degrees and an angle in radians that differ only after the 16th
  digit are different** (CE-4093).
  `180 deg == quantity(3.14159265358979323849, rad)` gave `true`; it now gives
  `false`, and `<` gives `true`. `Max`, `Min` and `Sort` use the same order.
  Also, at the default precision, `30 deg` is now equal to `N(pi/6)` radians; it
  was less. A number with no more digits than a machine number is still compared
  as one: `180 deg` is equal to `3.141592653589793 rad`, so `Sort` can leave
  `pi rad`, `180 deg` and `3.141592653589793 rad` in their input order.

- **The editor describes and offers the names that `import all` brings**
  (CE-4119). When `lib.epsil` exports two functions, `haversine(a, b)` and
  `area(a)`, after `from "./lib.epsil" import all`, `epsilHover()` described
  `haversine` as the library function and gave `null` for `area`, and
  `epsilCompletions()` did not offer `area`. Both now give the type of the
  module, `(a: real) -> real` for `area`, as after
  `from "./lib.epsil" import haversine, area`, and the hover also gives the
  documentation comment. `epsilSignatureHelp()` and `epsilInlayHints()` also
  read the types of the module, and a type annotation completes its types. In
  the VS Code extension, a rename of such a name is refused, because it changed
  the program and not the module.

- **A compiled program can call a function that is written later** (CE-4079), as
  the interpreter does. `epsil --compile` refused
  `function g(x: real) -> real { h(x) + 1 }`, then
  `function h(x: real) -> real { 2 * x }`, then `g(1)`: `h` had to be written
  before `g`. The value is now `3`. It also refused each function with a `///`
  documentation comment, and now compiles it.

- **A type can name a parameter or a field with a letter that is not ASCII**
  (CE-4184), without backticks. `ce.type('(θ: real) -> real')` threw an error,
  and an Epsil protocol with the member
  `function m(self: Self, θ: real) -> real` gave "Unknown type `self`". The
  names are those of an Epsil program: `x₁` is `x_1` and `π` is `Pi`. A type is
  still written with backticks, ``(`θ`: real) -> real``, and the name of a type
  is still ASCII. A character that cannot be in a parameter list is now named in
  the message: "Unexpected character `#`".

- **A call of a local function that is not evaluated yet has the values of the
  variables that the function reads** (CE-4234). With
  `function g(c) { let f = z => z + c; if q > 0 { f(1) } else { 0 } }`, `g(5)`
  is now `If(0 < q, {Apply((z) => z + 5, 1)}, {0})`; it named `c` in place of 5,
  also in its MathJSON. The same holds for a call `f(x)` in an integral, a sum
  or a limit that stays symbolic. A local function that calls itself is no
  longer lost: with a recursive `f`, the result was `If(0 < q, {f(4)}, {0})`,
  and a `read-before-initialization` error once `q` had a value. A list
  comprehension in the branch, and a function given by name as in
  `integrate(f, (0, 1))`, still name the local variables. So does a call that a
  loop or an inner block stores in an outer variable, for the index and the
  variables of that block. A call that leaves a branch undecided also leaves a
  numeric array's pending `markStale()` fetch for the first access to its cells
  (CE-4463).

- **A function also keeps the value of a constant that it reads in `Simplify`,
  `Expand`, `Factor` or another operator that holds its argument** (CE-4223).
  After `const c = 1` and `function g() { Simplify(x + c + 1) }`, a later
  program with `const c = 100` made `g()` give `x + 101`; it now gives `x + 2`.
  The same holds for `Solve`, `NSolve`, `JacobianMatrix`, `NIntegrate`,
  `ReplaceAll` and the other operators of this kind, and when the constant holds
  a function, as in `Simplify(f(x) + 1)`. Using a saved call in a second call
  after declaring `c` again also leaves the first call's value unchanged,
  including when the two calls share a dictionary (CE-4459). Building a call
  with a deeply nested operand that reads a constant no longer overflows the
  JavaScript stack while copying the operand (CE-4461).

- **A function literal that a host keeps reads the same constant for every kind
  of element** (CE-4061). With `const c = 1` and
  `f = ce.box(['Function', ['Add', 'a', 't', 'c'], 'a', 't'])`, a later program
  with `const c = 10` made `Scan` of `f` over the rows `[[1, 2], [3, 4]]` give
  `[[11,12],[24,26]]`, although `f` applied to numbers still read 1. It now
  gives `[[2,3],[6,8]]`. The same holds for `Map` and `Filter` over rows or
  residue classes, and for `f` given to `ce.declare()` or `ce.assign()` with a
  matrix signature.

- **The type of a function result follows the constant that the function keeps**
  (CE-3659, CE-4071). After `const x = 3` and
  `let g = (n: integer) => if n == 1 { x } else { 0 }`, a later `let x = [1, 2]`
  made the check read `g(1)` as a list, so `let z = [1]` then `z = g(1)` failed
  only when it ran. The check now reports it. In the other direction, a function
  that gives a number was refused where a number is expected, after a constant
  that it reads was declared again as a list and a variable that it reads was
  declared again; it is now accepted.

- **The import of a module that writes a constant in a function names the
  write** (CE-4106). When `m.epsil` holds `const k = [1, 2]` and
  `function w() { k[1] = 5; 1.0 }`, a run of a program that imports the module
  gave "The module … cannot be loaded: `w` changes a variable outside it or
  makes an assumption: declare the `scope` effect", which does not correct the
  module. It now gives "cannot assign a value to the constant `k`", with the
  line and the column of the assignment. When the check of a module finds an
  error in the first statement that fails or before it, a run now gives the same
  error as `epsil check`.

- **A function mapped over a variable reads the new elements after the variable
  is assigned elements of another type** (CE-4085). With `L` holding `[1, 2]`,
  `s = ce.box(["Sum", ["Map", ["Function", "x", "x"], "L"]])` and then `L`
  assigned `[1.5, 2.5]`, `s.evaluate()` was an `incompatible-type` error. It is
  now `4`. The `count`, `each()`, `at()` and `contains()` of a `Map`, a `Filter`
  or a `FlatMap` had the same error: `Map(x => 1, t)` had a count of `3` and not
  `1` after `t`, which held a dictionary, was assigned `Set(1, 2, 3)`. When the
  function cannot take the first elements at all, as `x => x + 1` over strings,
  the expression stays an error after the assignment: box it again.

- **`N()` of the determinant of a large or complex singular matrix is `0` when
  only an identity shows that it is 0** (CE-4187). The determinant of the 6×6
  matrix of `sin(1)` to `sin(36)` gave `9.79077934879480551765e-86`, and that of
  `[[e^(i), e^(2i), e^(3i)], [e^(2i), e^(3i), e^(4i)], [e^(3i), e^(4i), e^(5i)]]`
  gave `2.28261616205579368748e-42 - 3.429540279169367333e-44i`. Both now give
  `0`. A determinant that is very small but not 0 has its digits right: that of
  the 6×6 matrix of `ln(2)` to `ln(37)` is `-2.63351260754627266621e-17`. This
  applies up to order 32. A matrix with a cell that has no error bound, such as
  `BesselJ(0, 1)`, is computed from rounded cells as before.

- **A contour integral accepts a point such as `2^i` or `ln(-2)`** (CE-4187).
  The integral of `1/(z-1)` on the circle of center `2^i` and radius `7/10` was
  not computed; it is now `2i * pi`.

- **`epsil check` reports a second definition of a generic function** (CE-4082).
  A generic function has one definition, so after
  `function id(x: T) -> T where T { x }`, the statement
  `function id(x: integer) { 3 }` is an error. The check gave no error, and only
  the run refused the statement. The check now gives the same error, also when
  the generic definition is the second one. In a run, the code of the diagnostic
  is `static-type-error`, with `code` set to `generic-clause-unsupported`; it
  was `runtime-error`.

- **`epsil check` reports the effects that a generic function breaks**
  (CE-4102), as it does for a function with no type parameter. After
  `let d = 1`, the statement `function w<T>(x: T) -> T { d = 5; x }` is the
  `scope-not-declared` error, and
  `function w<T>(x: T) pure -> T { print(1); x }` is "expected `pure effects`,
  got `console effects`". The check gave no error, and only the run refused the
  function. The check also reports each clause of a function that breaks its
  effects; it could report the first one only. A run of a generic function that
  writes a constant gives `constant-assignment` only, with no second error.

- **`epsil check` reports at the `import` an error that the check of the
  imported module finds** (CE-4082). When `m.epsil` holds
  `export function f(x: real) -> real { x }` and `export const k = f("a")`, a
  check of a program with `from "./m.epsil" import f` gave no error, although a
  run could not load the module. It now gives "The module … cannot be loaded:
  expected `real`, got `string` at `a`". The same holds in an editor.

## 0.235.0 _2026-12-22_

- **A Document `typePolicy` settles the types of the calls in fewer steps, and
  the revision lists the types that it left out** (CE-4226). When a proposed
  type makes a valid row an error, CE finds it from the refused argument or from
  the rows that the failed row reads, before it tries smaller groups. A document
  of 113 rows is checked 7 times in one `prepare()`; it was 14. The new field
  `rejectedContracts` of the revision holds each type that was left out. The
  policy receives it too, with `promotedContracts`, and can propose another type
  for the same parameter.

- **Limits of quotients of high powers are faster.** For example,
  `limit((exp(2*x)-1)^20/x^20,x,0)` gives `1048576` by comparing the leading
  terms of the two bases, saving repeated differentiation.

- **A `match` case with a guard gives an error when the search for a match is
  too long** (CE-4168). The case was skipped, and a later case gave its value,
  with no sign that it was wrong. With `s` a set of the 30 powers of two from
  `1` to `2^29`,
  `match s { Set(a, b, c, ...r) if a + b + c == 7*2^15 => "found"; _ => "none" }`
  was `"none"`, although the guard is true for three elements. It is now
  `Error("match-search-limit", s)`. A type in a pattern,
  `Set(a: integer, ...r)`, is a guard too. A case without a guard is not
  affected, and neither is a subject with a part that the pattern excludes. The
  type of a `match` that can give this error is `unknown`.

### Behavior Changes

- **A Document accepts or rejects each type of a `typePolicy` alone** (CE-4226).
  When a policy proposed `real` for a parameter and `string` for the result of a
  row, and only `string` made the row an error, both were left out. The
  parameter now keeps `real`. An accepted type is also withdrawn, at most once,
  when it refuses the argument of a call that got its type later in the same
  `prepare()`: with `w=b(2)`, `a(p)=b(p)`, `z(p)=a(p)` and `v=z((3,4))`, the
  type `real` of `b` no longer keeps `a` without a type, and the policy can
  propose `real | tuple<real, real>` for `b`.
- **`match()` of a dictionary gives `{}` when it matches a pattern with no
  wildcard** (CE-4217), as for the other expressions; it gave `null`. For
  example, `ce.expr({dict: {x: 1, y: 2}}).match(ce.expr({dict: {x: 1}}))` is now
  `{}`. A dictionary that is an operand of the pattern, as in
  `["List", {dict: {x: 1}}, "_a"]`, never matched. It now matches an equal
  dictionary, with the same keys.
- **In a `$…$` formula of an Epsil program, a subscript on a list or a function
  of the program is an index or an argument** (CE-4193). After
  `let x = [5, 6, 7]`, `$x_1$` is now `5`; it was the symbol `x_1`, with no
  value. After `let delta = [5, 6, 7]`, `$\delta_1$` is now `5`; it was `0`, a
  Kronecker delta. After `function f(n) { n + 10 }`, `$f_1$` is now `11`. A
  tuple and a string are read like a list. So with a function `v`, `$v_0$` is no
  longer a free symbol outside the body of `v`, and with a tuple `v`, neither is
  `$v_x$`: write `let v_0 = …` or `$v_{\text{x}}$` to have a name. A variable
  `x_1` of the program still wins, and a subscript on a number or on a parameter
  with no type annotation is still a part of the name.
- **A `match` case with a guard and a pattern that contains a dictionary can
  give `Error("match-search-limit", subject)`** (CE-4170), when the search for a
  match that the guard accepts is too long, as for the other patterns. The type
  of a `match` that can give this error is `unknown`: with
  `function f(s) { match s { {x: k * ...m} if k == 2 => 1; _ => 0 } }`, the
  result of `f` was `integer`.
- **A unit operand that is not a unit gives an `unknown-unit` error** (CE-3702).
  With `let work = 3 kN * 2 m`, `isCompatibleUnit(work, "J")` and
  `unitDimension(quantityUnit(work))` stayed unevaluated, with no message. The
  error now says what to write: `Evaluate(quantityUnit(work))`. A call in the
  unit operand of `unitConvert` and `quantity` gives the same error:
  `quantity(2, quantityUnit(work))` was `2 QuantityUnit(work)`. A unit operand
  is still not evaluated without `Evaluate`.
- **The details of an `ErrorCode` are evaluated** (CE-3720), as its code is. In
  a function with a parameter `x`,
  `RuntimeError(ErrorCode("negative", "value {x}"))` called with `-2` is now the
  error "Negative: value -2"; it was `Negative: "value {-2}"`. After
  `let at = 7`, the detail of `ErrorCode("not-positive", at)` is `7`; it was the
  name `at`. A detail is computed once: `ErrorCode("r", random())` holds a
  number. When a detail gives an error, that error is the result:
  `RuntimeError(ErrorCode("neg", ln("a")))` is the `incompatible-type` error of
  `ln("a")`. An assignment in a detail is an `assignment-in-operand` error. The
  details of a written `Error(…)` are still kept as written.

### Resolved Issues

- **A derivative with a coefficient that can be a number or a point is
  complete** (CE-4232). With
  `function g(k) { let v = k; let w = v + 1; D(w*u, u) }`, `g(3)` is now `4`; it
  was `u * D((u) => 4, u) + 4`. With
  `function h(k) { let v = k; let w = 2*v; D(w + (sin(u), u^2), u) }`,
  `h((1, 2))` is now `(cos(u), 2u)`; it was an `incompatible-type` error.
- **In a `$…$` formula of an Epsil program, a name declared `any` before a
  parenthesis is a call or a product according to its value** (CE-4189). With
  `function g(f: any) { $f(2)$ }`, `g((x) => x + 1)` is now `3`; it was
  `2(x) => x + 1`, the product of the function and 2. `g(3)` is still `6`. The
  same holds for a variable that changes from a number to a function, or from a
  function to a number: after `let k: any = 3` and `k = (x) => x + 1`, `$k(2)$`
  is now `3`.

- **An Epsil program reads the printed value of a quantity with a product of
  units** (CE-4068). `3 N * 2 m` prints `6 N⋅m`, and `6 N⋅m` in a program was a
  syntax error; it is now the same quantity as `6 N*m`. The dot is also read in
  the unit operand of `quantity`, `unitConvert`, `isCompatibleUnit` and
  `unitDimension`, as a name or as a string: `quantity(3/2, N⋅m/K)` and
  `quantity(2, "N⋅m")`. In another place, as in `a⋅b` or `6 J |> N⋅m`, it is
  still an error. A printed value with the unit `in` (`2 in`), with a magnitude
  that is not a number (`pi m`), or with a reciprocal of a product
  (`0.25 1/(m⋅s)`) is still not a program: write `quantity(2, "in")` or
  `quantity(pi, m)`.
- **A compound unit accepts a unit name that is not ASCII** (CE-4068). In an
  Epsil program, `2 µm/s`, `2 Ω*m` and `6 m/s |> µm/s` were type errors, and so
  was `["Quantity", 2, "'µm/s'"]` in MathJSON. `2 µm` and `2 ohm*m` were
  accepted.
- **`IsCompatibleUnit` and `UnitDimension` accept a unit in `\mathrm`, in
  parentheses, or written as a product with no operator** (CE-3702), as
  `Quantity` and `UnitConvert` do. `\operatorname{UnitDimension}(\mathrm{km})`
  is now `[1, 0, 0, 0, 0, 0, 0, 0, 0]`; it stayed unevaluated.
- **A parameter that is the whole integrand of an integral hides an outer
  variable with its name** (CE-4046) in `NIntegrate`, `NLimit`, `ND` and
  compiled code. After `let F = 3`,
  `nIntegrate(F => integrate(F, (t, 0, 1)), 0, 1)` is now `0.5`; it was `3`.
- **Compiled code calls the current function of a variable that a later program
  declared again** (CE-4225), as evaluation does. After
  `let f = (x: real) => x + 1` and `function g(u: real) { f(u) }`, a later
  program with `let f = (x: real) => x + 100` left the compiled `g(1)` at `2`;
  it is now `101`. An expression that calls `f`, made before the new
  declaration, is compiled with the new `f` too. When the new `f` is not a
  function, has more than one clause, or has another type annotation than the
  earlier `f`, the compilation declines, and the fallback evaluates the
  expression.
- **`epsil format` accepts a type with a comment at the end of the line of each
  argument** (CE-4062). It refused `type p = tuple<`, `real, // a`, `real // b`,
  `>` on four lines ("the formatted text does not have the same comments"), and
  moved a single comment to the end of the type. Each argument now stays on a
  line with its comment, as the fields of a record type do, also in the type of
  a field, of a parameter, of a variable or of a result. A record type or a
  function type in these places, and the parameters in `f(x, y) = …`, are laid
  out in the same way when they hold such comments. A type on several lines with
  no comment has no space left after `<` or before `>`: it is now
  `tuple<real, real>`, not `tuple< real, real >`.
- **The guard of a `match` case is asked for each match of a pattern that
  contains a dictionary** (CE-4170), as for the other patterns. It was asked for
  the first match only, so
  `match {x: 3 * b * c} { {x: k * ...m} if k == b => m; _ => 0 }` gave `0`; it
  is now `3c`. A name that a dictionary pattern repeats has its value from the
  key that decides it, in any order of the keys:
  `match {x: 3 * b * c, y: b} { {x: k * ...m, y: k} => [k, m]; _ => "no" }` is
  now `[b, 3c]`; it was `"no"`. A range in such a dictionary is read as a list:
  `match {x: 1..3, y: b * c} { {x: [h, ...t], y: p * q} => h; _ => 0 }` is now
  `1`; it was `0`.
- **The LaTeX of a library constant or function no longer reads back as a
  variable of yours** (CE-4191). After `ce.assign('varphi', 0.3)`,
  `ce.box('GoldenRatio').latex` is `\operatorname{GoldenRatio}`; it was
  `\varphi`, which reads back as `0.3`. In the same way, `Zeta(3)` is
  `\operatorname{Zeta}(3)` when `zeta` is declared, `KroneckerDelta(1)` is
  `\operatorname{KroneckerDelta}(1)` when `delta_1` is declared, and `Mean(x)`
  is `\operatorname{Mean}(x)` when `mean` is declared as a function. With no
  such declaration the LaTeX is unchanged: `\varphi`, `\zeta(3)`, `\delta_{1}`,
  `\operatorname{mean}(x)`.
- **A `match` case that pins a dictionary applies when the dictionaries are
  equal** (CE-4217). With `let d = {x: 1}`,
  `match d { == d => "yes"; _ => "no" }` is now `"yes"`; it was `"no"`. The same
  holds for a pin in another pattern, `[== d, y]`, and for a pinned list that
  holds a dictionary. A pin compares the whole dictionary: `== {x: 1}` does not
  match `{x: 1, y: 2}`, but the pattern `{x: 1}` does.
- **A row of a document can define the letter of the imaginary unit** (CE-4222).
  With `ce.latexOptions = { imaginaryUnit: "j" }`, the rows `j=5` and `f=j+1`
  gave `f` the value `1 + i`, because each `j` was read as the imaginary unit.
  `f` is now `6`. A parameter had the same defect: with `g(j)=2j`, `g(3)` is now
  `6`; it was `2i`. Without such a definition, `j` is still the unit. The option
  `imaginaryUnit: "i"` had the same defect for `i`. With either option,
  `ce.appliedNonFunctions("j(x)")` or `("i(x)")` now gives the letter, not
  `ImaginaryUnit`.
- **A list of derivatives has the value of an outer index or of a local
  variable** (CE-4215, CE-4220). `[[D(w^2, w) for k in 1..2] for w in 1..3]` is
  now `[[2,2],[4,4],[6,6]]`; each element was `2w`. With
  `function g(x) { let t = 2; [D(t^3, t) for j in 1..1] }`, `g(3)` is now
  `[12]`; it was `[3t^2]`. A `map`, a `series` and an indefinite `integrate` in
  a list had the same defect. An endless list that is stored, such as
  `let L = map(j => D(t^3, t), 1..oo)`, keeps the value that `t` has at that
  statement, as it does for `t^3`.
- **A local variable whose value has a symbol with the same name keeps its value
  in a calculus operator** (CE-4228). With
  `function g(c) { let t = c; D(t^2, t) }`, `g(t + 1)` is now `2(t + 1)`; it was
  `2t`. `integrate`, `limit`, `series`, `solve`, the branches of an undecided
  `if` and a stored result had the same defect: with
  `function g(c) { let k = c; solve(k*u == 2, u) }`, `g(k + 1)` is now
  `[2 / (k + 1)]`; it was `[2 / k]`.

- **A function keeps calling the constant function that it read when it was
  made** (CE-4059), as it keeps the value of any other constant. After
  `const f = (x) => x + 1` and `function g() { f(1) }`, a later program with
  `const f = (x) => x + 100` made `g()` give `101`; it now gives `2`. The same
  holds for a callback, `map(f, [1, 2])`, and when `f` is declared again with
  `let`. Run the definition of `g` again to make it call the new `f`. A function
  still follows a `let` or a `function` that is declared again. One case is not
  fixed: `Simplify`, `Expand`, `Factor`, `Solve`, `NSolve` and `JacobianMatrix`
  in the body of `g` still read the new constant.

- **Limits of roots account for the side of the negative real axis** (CE-4195).
  As `x` approaches zero from the right, `root(-1+i*x,3)` tends to
  `1/2 + i*sqrt(3)/2`. From the left it tends to the conjugate. Both limits
  previously gave `-1`.
- **Logarithms and non-rational powers also account for the direction of
  approach.** At zero, `ln(-1+i*x)` tends to `i*pi` from the right and `-i*pi`
  from the left. The same holds for `ln(-sin(x)/x+i*x)`, even though the
  argument is undefined at zero.
- **Limits that need more than four applications of L'Hôpital's rule work
  again** (CE-4074). For example, `limit(x^6*ln(x)/x^5,x,0,1)` gives `0`.

## 0.234.0 _2026-12-22_

### New Features

- **`islandParser(ce)` gives `parseEpsil` the LaTeX parser of a run** (CE-4218).
  The function is exported from `@cortex-js/compute-engine/epsil`. With
  `parseLatex: islandParser(ce)`, the tree of `let θ = 0.5` then `$2\theta$`
  reads `θ`, as `executeEpsil` does. A `parseLatex` that calls `ce.parse()`
  reads `theta`, which the program does not define.

### Behavior Changes

- **`\varphi`, `\zeta`, `\delta_1` and `\gamma_1` read the variables `varphi`,
  `zeta`, `delta_1` and `gamma_1` when they are declared** (CE-4077). In an
  Epsil program, after `let varphi = 0.3`, `$\varphi + 1.0$` is `1.3`; it was
  `2.618…`, the golden ratio plus 1. After `let zeta = 0.1`, `$2\zeta$` is
  `0.2`; it was an error. After `let delta_1 = 4`, `$\delta_1$` is `4`; it was
  `0`, a Kronecker delta. The variables `φ`, `ζ`, `δ_1` and `γ_1` are read the
  same way, and so are `\pi_1` (`pi_1`) and `x_\gamma` (`x_gamma`). The same
  holds in LaTeX after `ce.assign('varphi', 0.3)` or `ce.declare()`, and when
  `delta` is declared as a list, `\delta_1` is its first element. With no such
  declaration nothing changes. When `zeta` is declared as a number, `\zeta(2)`
  is a product: write `\operatorname{Zeta}(2)` for the zeta function, and
  `\operatorname{GoldenRatio}` for the golden ratio when `varphi` is declared.
  The engine still writes `GoldenRatio` as `\varphi`, `Zeta(3)` as `\zeta(3)`
  and `KroneckerDelta(1)` as `\delta_{1}`, so this LaTeX reads back as your
  variable where you declare one. A bare `\pi` is always the constant.

- **A product, a quotient or a power of fractional powers of a variable that can
  be negative keeps more than one power** (CE-4074), where it gave one:
  `sqrt(x) * root(3)(x)` was `x^(5/6)` and is now `root(3)(x) * sqrt(x)`, and
  `expand((sqrt(x) + root(3)(x))^2)` was `x + 2x^(5/6) + x^(2/3)` and is now
  `x + x^(2/3) + 2root(3)(x) * sqrt(x)`. Declare the variable `real<0..>`, or
  assume `x >= 0`, to get one power.

- **Equality chains accept more than two operands.** Epsil's `1 == 1 == 2` and
  MathJSON's `["Equal", 1, 1, 2]` now return false without an
  unexpected-argument diagnostic on the last operand.

### Resolved Issues

- **In a function, a `hold` function with a `bind` parameter gives the value for
  the argument of the function** (CE-4120), when it differentiates or integrates
  in that parameter, calls another `hold` function with it, or returns a
  function or a collection. With `hold dd(e, bind v) = D(e, v)` and
  `function g(x) { dd(x^3, x) }`, `g(3)` gave `3x^2` and now gives `27`. With
  `hold h(e, bind v) = y => e + y` and `function k(x) { h(x^2, x) }`, `k(3)(1)`
  gave `x^2 + 1` and now gives `10`. When a global `x` had a value, `g(3)` could
  give a wrong number, computed with the global. An assignment to a `bind`
  parameter in the body no longer changes the caller's variable.

- **A local of a `hold` function keeps its value when the body assigns a `bind`
  parameter later** (CE-4227). With
  `hold function h(e, bind v) { let r = D(e, v); v = 5; r }` and
  `function g(x) { h(x^2, x) }`, `g(3)` gave `10`, the derivative at 5, and now
  gives `6`. In the same way, `h(w^2, w)` gave `10` and now gives `2w`.

- **A derivative, an integral, a limit or a solution in a function or a list
  that a function returns has the values of the local variables** (CE-4194).
  With `function g(x) { let k = 2; z => D(k*t, t) }`, `g(3)(1)` is now 2; it was
  `k`. An element of `[integrate(k*t, (t, 0, 1)) for j in 1..2]` read after the
  call was the error `read-before-initialization`. A conditional that is not
  decided, such as `z => if q > 0 { k + z } else { 0 }`, no longer shows the
  name `k`. The value of `let a = D(k*t, t)` is 2 as well: it was the name `k`,
  which read a later value of `k`.

- **A calculus operator or `solve` with another one of these inside it reads a
  formula argument in the variables of both** (CE-4212, CE-4206). With
  `function g(p) { D(D(2*u*t*p, u), t) }`, `g(t)` is now `4t`; it was `2t`. With
  `integrate(integrate(2*u*t*p, (u, 0, 1)), (t, 0, 1))`, it is `1/3`; it was
  `1/2 * t`.

- **A dictionary pattern that repeats a name matches only when the values are
  the same** (CE-4172), as a list pattern does.
  `match {x: 1, y: 2} { {x: a, y: a} => a; _ => "no" }` gave `2` and now gives
  `"no"`. The same holds for a name repeated in a nested dictionary, in a list
  or a tuple that contains a dictionary, and as a `...rest`, and for `match()`
  of a dictionary with a wildcard that occurs twice. A pattern such as
  `{x: k * ...m, y: k}`, where a product comes before the repeated name, is
  tried with the first factor only: put the key `y` first.

- **A function that stores a `map` or a comprehension with the derivative of a
  parameter gives the value of each call** (CE-4156). With
  `function g(w) { let dg = map(k => D(w^2, w), 1..2); dg[1] }`, `g(3)` and then
  `g(4)` gave `6` and `6`, and now give `6` and `8`. A derivative of a
  derivative had the same defect with no collection: with
  `g(u, w) = D(D(u^2 * w^2, u), w)`, `g(1, 3)` and then `g(2, 3)` gave `12` and
  `12`, and now give `12` and `24`. A `Filter` whose condition reads such a
  derivative is computed again when the variable is assigned. `filter`, `reduce`
  and a `series` over a local variable had the same defect.

- **A comparison with the bound of an assumption no longer depends on how the
  bound is rounded** (CE-4128). After `assume(x <= 2/3)`, `x == 2/3` was `False`
  and `x != 2/3` and `N(x < 2/3)` were `True`; all three now stay unevaluated,
  because `x` can be `2/3`. In the other direction, `N(x <= 1/3)` after
  `assume(x <= 1/3)` stayed unevaluated and is now `True`. The same holds for a
  bound such as `sqrt(2)`, for `isEqual()` and `isLess()`, and for a comparison
  of a list with a number, `N([x, 5] < 2/3)`. Two cases are not fixed: under
  `N()`, a computed list such as `Range(1, 2)/3`, and the equality of two lists
  or tuples (`N([x, 1] == [2/3, 1])`), are still rounded before they are
  compared.

- **The exponents of two powers of `x` are added only when the value at a
  negative `x` stays the same** (CE-4074). `x^(2/3)` is the real root at a
  negative `x`, and `x^(1/2)` is the principal complex value, so
  `x^(1/2) * x^(2/3)` is no longer `x^(7/6)`: `evaluate()` gives
  `x^(2/3) * sqrt(x)`, which is `11.31i` at `x = -8`, as the product is. The
  same holds for `sqrt(x) * x^(1/6)`, for a quotient such as
  `sqrt(x) / root(3)(x)`, for `(x^(5/6))^2`, which stays as it is, and for
  `simplify()`. The exponents are still added when the value is the same
  (`x^(1/3) * x^(2/3)` is `x`), and when `x` is declared or assumed to be
  nonnegative. The integral of such a product keeps both powers and is right for
  a negative `x` too: that of `sqrt(x) * x^(2/3)` is `6/13 * x^(5/3) * sqrt(x)`.
  The integral of `sqrt(x) / root(3)(x)`, which stayed unevaluated, is
  `6/7 * x^(2/3) * sqrt(x)`.

- **Small oscillations in numeric limits are easier to distinguish from
  convergence.** The numeric limit of `1 + sin(x)/10^9` at infinity now gives
  `NaN`. The limit of `floor(sqrt(x))/(sqrt(x)+1)` is 1, including under
  symbolic evaluation (CE-4010).

- **Right-hand limits at zero can expand the sine inside a logarithm**
  (CE-3876). For example, `limit(x*sqrt(x)*ln(sin(x)), x, 0, 1)` is 0. The
  two-sided real limit stays unevaluated.

- **`N()` of the determinant of a small matrix of real constants is `0` when
  only an identity shows that it is 0** (CE-4057). The determinant of
  `[[sin(1), sin(2), sin(3)], [sin(4), sin(5), sin(6)], [sin(7), sin(8), sin(9)]]`
  gave `1.53056620326460333071e-22` and now gives `0`. A small determinant that
  is not 0 has its last digits right: that of the 4×4 matrix of `ln(2)` to
  `ln(17)` gave `-0.00000478353030231296208292` and now gives
  `-0.00000478353030231296232803`. This applies when the cells are sums,
  products, powers and elementary functions of real constants and the expanded
  determinant is small: up to order 5 for a matrix with no zero cell and one
  term in each cell. Otherwise, as for the 6×6 matrix of `sin(1)` to `sin(36)`
  or for complex cells, the determinant is computed from rounded cells as
  before.

- **The index of a list comprehension does not capture a name of the formula
  that a call gives to a parameter** (CE-4192, CE-4190). With
  `function g(p) { [p for x in 1..3] }`, `g(x^2)` is now `[x^2,x^2,x^2]`; it was
  `[1,4,9]`. With `function g(p) { [D(k*t*p, t) for k in 1..2] }`, `g(k*t)` is
  now `[2k * t,4k * t]`; it was `[2t,8t]`. An index can also have the name of
  the variable: with `[integrate(p, (t, 0, 1)) for t in 1..2]`, `g(k*t)` is now
  `[1/2 * k,1/2 * k]`; it was `[k * t,k * t]`.

- **A `limit` in a list, a `map` or a function that a function returns reads a
  formula argument in its variable** (CE-4196). With
  `function g(p) { [limit(p*j, j, 2) for k in 1..2] }`, `g(j)` is now `[4,4]`,
  the value that the limit has outside a list; it was `[2j,2j]`.

- **`nIntegrate`, `nLimit` and `nd` with a written variable read a formula
  argument in that variable, also in a list, a `map` or a function that a
  function returns** (CE-4052). With
  `function g(p) { [nIntegrate(t => k*p, 0, 1) for k in 1..2] }`, `g(t^3)` is
  now `[0.25,0.5]`, the values that the integral has outside a list; it was
  `[NaN,NaN]`. With `t => D(k*p, t)`, the result is `[1,2]`; the call stayed
  unevaluated.

- **Numeric limits check for a later change in scale and for cancellation**
  (CE-4097, CE-4143, CE-4179). The limit of `x/(1e15+x) + 2x/(1e4+x)` at
  infinity is now `3` instead of `2.00000015`. When rounding erases a term and
  the samples no longer support an answer, the result is `NaN`.
  `nLimit(exp(x + exp(-x)) - exp(x), oo)` now gives `1`, as does
  `nLimit(x/(x-1000), oo)`.

- **Limits at infinity account for bounded jumps and zero coefficients**
  (CE-4127, CE-4129, CE-4167, CE-4169, CE-4171, CE-4173).
  `limit((a*x + sin(x))/x, x, oo)` gives `a`, and both the symbolic and numeric
  limits of `floor(x^2)/x^2` give `1`. Alternation can stop when an exponent
  reaches a cap (CE-4010). A compiled sample outside the safe integer range can
  now be declined without throwing.

- **Limits use expansions when large terms cancel** (CE-4101, CE-4105, CE-4163).
  The third derivative of `1/(exp(-1/x)+1)` tends to zero from the right at
  zero. The limit of `(1+1/n)^(n^2)/exp(n)` at infinity is `sqrt(1/e)`. At
  complex infinity, `exp(-n)` stays unevaluated and `1/n` gives zero (CE-4165).

- **Calculus operators preserve evaluation requests and variable names**
  (CE-2136, CE-3851, CE-4088, CE-4142). An integral can reduce an inner limit. A
  stored expression in `evaluateAt` works under `D`, `Limit` and `Series`, and
  `symbol("x")` can name the variable. `ND`, `NIntegrate` and `NLimit` run a
  requested evaluation even in a product with zero.

- **A variable declared `any` that holds a function is called before a
  parenthesis in a `$…$` LaTeX island** (CE-4067). After
  `let f: any = (x) => x + 1`, `$f(2)$` is 3; it was `2(x) => x + 1`, the
  product of the function and 2. The same holds for the types `unknown` and
  `expression`, and for a variable of a function or of a `do` block. A function
  body that reads such a variable follows its value: after `f = 3`, it gives the
  product 6.

- **An oscillatory integral of one sign keeps the adaptive error estimate when
  the original samples reveal a distant peak** (CE-3919). This avoids reporting
  a small error from extrapolating only the earlier oscillations.

- **A function or a variable whose name is not ASCII, such as `ψ` or `λ`, is
  read as a symbol in five more places** (CE-4141). In Epsil, after `let λ = 5`,
  `nIntegrate(λ, 0, 2)` gave `NaN` and now gives `10`. `head(ψ(1))` gave the
  string `"ψ"` and now gives the symbol `ψ`, and a pattern such as
  `['_f', '_a']` matched against `ψ(1)` captures the symbol for `_f`.
  `conjugate(ζ => ζ * i)(2)` gave an error and now gives `-2i`. With `θ`
  declared `real`, `D(Zeta(θ), θ)` did not compile and now does.

## 0.233.0 _2026-12-22_

### Resolved Issues

- **An integral, a sum or a product over a variable whose name is not ASCII,
  such as `θ`, has the value it has over `x`** (CE-4141). In Epsil,
  `integrate(cos(θ)^2 * sin(θ), (θ, 0, π))` gave the error "Expected
  `complex | quantity`, got `string` at `θ`" and now gives `2/3`;
  `integrate(sin(θ), θ)` gave the same error and now gives `-cos(θ)`.
  `integrate(1 / θ, θ)` gave `0` and now gives `ln(|θ|)`.
  `polynomialQuotient(θ^3 - 1, θ - 1, θ)` gave an error and now gives
  `θ^2 + θ + 1`. `sum(1 / (κ * (κ + 1)), (κ, 1, ∞))`,
  `product(1 - 1 / κ^2, (κ, 2, ∞))` and
  `contourIntegrate(1 / ζ, ζ, circleContour(0, 1))` stayed unevaluated and now
  give `1`, `1/2` and `2i * pi`. After
  `ce.assume(ce.expr(['Greater', {sym: 'θ'}, 4]))`,
  `ce.ask(['Greater', '_a', '_b'])` gave two answers, one of them with the
  string `'θ'` for `_a`, and now gives one, with the symbol.

- **A quotient whose denominator has a parameter and expands to 0 at the point
  has the right limit, series and residue.**
  `limit((x - k)/(x^2 - (3 + k)*x + 3k), x, k)` was 0 and is now `-1/(3 - k)`,
  and the residue of `1/((x + c)*(x - c) - 4 + c^2)` at 2 was 0 and is now
  `1/4`: the value of the denominator at the point, such as
  `k^2 - k*(k + 3) + 3k`, was read as not 0. Also, a one-sided limit reads
  `Sqrt`, `Root`, `Power` and `Abs` as the library functions only when the host
  has not declared its own function with that name.

- **`NLimit`, and `N()` of a `Limit`, give `NaN` for a function that keeps
  jumping between values near the point** (CE-4010). In Epsil,
  `nLimit(1 + 0.001 * (-1)^ceil(x) + 1/x, oo)` gave `1.001` and now gives `NaN`:
  the function takes values near `0.999` and `1.001` for every large `x`. This
  applies to the terms `Floor`, `Ceil`, `Round`, `Truncate`, `Fract`, `Mod`,
  `Remainder`, `Sign`, `Heaviside` and to comparisons, such as `sign(sin(2x))`.
  A limit that the jumps do not change keeps its value (`(-1)^floor(x) / x` is
  `0`), and `nLimit(floor(pi * x) / x, oo)` is now `3.14159265358…`, where it
  was `3.14159284…`.

- **A limit at infinity where the largest terms cancel has a value** (CE-3878).
  The limits of the ratio test, of the root test, of Stirling's formula and of
  the definition of the exponential stayed unevaluated.
  `limit((n!)^(1/n) / n, n, oo)` is now `1 / e`, `limit((1 + x/n)^n, n, oo)` is
  `e^x`, and `limit(harmonicNumber(n) - ln(n), n, oo)` is `EulerGamma`. This
  applies to the expressions made of sums, products, powers, roots, exponentials
  and logarithms, and of `Factorial`, `Gamma`, `GammaLn`, `Digamma` and
  `HarmonicNumber`. A sum whose divergence depends on such a limit has a value
  too: the sum of `n!` from 1 to infinity is now `+oo`.

- **`e` to the power of a function named `Ln` that a program defines is not the
  argument of that function** (CE-3878). With `Ln` declared by the program,
  `Exp(Ln(2))` gave `2` and now stays `e^(Ln(2))`.

- **An Epsil function literal that calls a local function of a function body is
  accepted where a pure function is expected** (CE-4003). With
  `function ap(f: (real) -> real, x: real) -> real { f(x) }` and
  `function outer() -> real { function g(x: real) -> real { x * x }; ap(d => g(d), 3) }`,
  `epsil check` reported nothing, but `outer()` gave the error "expected
  `(real) -> real`, got `(d: real) any -> real`". It now gives `9`. This also
  applies to a local variable that holds a function literal
  (`let g = (x: real) => x * x`). A literal that calls a local function with an
  effect is still refused.

- **`evaluateAsync()` merges the equal values of a function mapped over a set
  when the function has only an `evaluateAsync` handler** (CE-3907). With
  `slowF` such a function that returns `0`, `Count(Map(slowF, Set(1, 2)))` gave
  `2` and now gives `1`, `ListFrom` of the same map gave `[slowF(1), slowF(2)]`
  and now gives `[0]`, and the map itself gives `Set(0)`. This also applies to a
  `Join` of such a map with a set, and to the `Sum`, `Unique` and `SetFrom` of
  either one. The `Count` of an `Append`, a `Dedup` or a `ListJoin` of such a
  map compared the calls and not their values, and now stays unevaluated.
  `Contains` of such a map, or of a `Join` with it, compared the calls too, and
  now stays unevaluated.

- **The matrix operators accept a matrix with an element that applies an
  undeclared function, such as `a(t)`** (CE-3934). `determinant`, `inverse`,
  `trace`, `diagonal`, `dot` and the others stayed unevaluated.
  `inverse([[a(t)^2, 0], [0, 1]])` is now `[[a(t)^(-2),0],[0,1]]`, and
  `dot([a(t), 1], [1, 2])` is `a(t) + 2`.

- **The conversion of an exact angle between radians and another angle unit is
  exact** (CE-3920). `unitConvert(180 deg, rad)` gave `3.141592653589793 rad`
  and now gives `pi rad`, and `quantity(pi / 4, rad) |> deg` gave
  `44.9999999999999993114 deg` and now gives `45 deg`. This also applies to a
  sum, a product and a ratio: `quantity(pi, rad) / (1 deg)` is `180`. The result
  can hold π: `unitConvert(1 rad, deg)` was `57.29577951308232 deg` and is now
  `180 / pi deg`. `N()` gives the decimal number. A number of degrees or radians
  with a decimal point or an uncertainty (`0.5 rad`) still converts to a decimal
  number.

- **A list compared with `==` or `!=` can be the condition of an `if` when the
  other operand is a parameter with no type** (CE-3912). A name that a `match`
  pattern binds is such a parameter. With `c` a list of integers, the case
  `good(data) => if data == c { ok = false }` was the error "expected `boolean`,
  got `list<boolean>`", and now compares the two lists. The same holds for
  `function f(v) { if v == [1, 2] { "yes" } else { "no" } }`, whose strings were
  refused, for `while`, and for `Which`. When the parameter receives a number,
  the comparison is a list: a branch with an assignment or a string is then an
  error at evaluation, and branches that are numbers are selected at each
  position. Still refused: a comparison that a local holds before the `if`
  (`let t = v == c`), one that is the result of a `filter` function, and such an
  `if` of strings where a `string` is declared
  (`let s: string = if v == c { "yes" } else { "no" }`) (CE-4145). Also,
  `If(Not(And(v = [1, 2], False)), 1, 2)` in a function called with `[1, 2]`
  gave `2` and now gives `1`, and in the condition of an `if`, an operand of
  `&&` or `||` after a comparison of two lists that decides the result is no
  longer evaluated.

- **An element-wise `If` or `Which` with a number and a point as branches is an
  error for every list condition** (CE-3912). With `v: any` equal to 1,
  `if v == [1, 2] { (3, 4) } else { 0 }` gave `[(3, 4), 0]`, and now gives the
  `incompatible-type` error, as it does when the type of the condition is a
  list.

- **`NLimit`, and `N()` of a `Limit`, give a value for more limits at infinity
  and at 0 whose terms overflow or cancel** (CE-3880). In Epsil,
  `nLimit((n!)^(1/n) / n, oo)` gave `NaN` and now gives `0.36787944117…`
  (`1/e`), and `nLimit(n * (e - (1 + 1/n)^n), oo)` gave `NaN` and now gives
  `1.35914091422…` (`e/2`). The ratio test on a function `a` that the program
  defines, `nLimit(a(n + 1) / a(n), oo)`, has a value too. A function that
  converges as slowly as `1 / ln(n)` still gives `NaN`, and so does one whose
  terms overflow and that computes a sum, a product or an integral.

- **A conversion, a sum and a ratio of exact quantities are exact when one unit
  is a whole multiple of the other** (CE-3866). `(165 min) / (1 h)` gave
  `2.74999999999999989` and now gives `11/4`. `2 h + 5 min` is
  `quantity(25/12, h)`, and its conversion to minutes is `125 min`, where it was
  `124.9999999999999998 min`. When the factor has a finite decimal form (`cm` to
  `m`) or neither unit is a multiple of the other (`mi` to `km`), a conversion
  and a sum still give a decimal number: `2 m + 30 cm` is `2.3 m`. A ratio of
  such units no longer has the rounding error of the factor: `(3 mL) / (1 dL)`
  gave `0.029999999999999994` and now gives `0.03`.

- **A numeric integral over an infinite range is accurate for an integrand that
  oscillates but does not change sign** (CE-3919).
  `NIntegrate(t => 2 * BesselJ(1, t)^2 / t, 0, oo)`, whose value is 1, gave
  `1.0000006319064294` and now gives `0.9999999999996839`. The same holds for
  `Integrate(…).N()`, which also reports a smaller error, and for compiled code.
  Not improved: an integrand whose oscillation has no fixed period
  (`sin(t^2)^2 / t^2`), that has a jump in each period, that oscillates many
  times before it starts to decrease (`1 / ((2 + cos(285t)) * (1 + t^4))`), or
  whose range starts far from 0 compared with the period, and an integrand that
  computes another integral. These keep the previous value.

- **A bound of an integral that calls a function on the variable of an outer
  limit has the right value when the function reads a global variable of the
  same name** (CE-3917). With `x := 5` and `h := t ↦ x + t`,
  `Integrate(Function(1, x, y), Limits(x, 0, 1), Limits(y, 0, h(x)))` gave `1`,
  and `N()` left it unevaluated; both now give `11/2` (`5.5`). A sum in the
  bound is right too: `Sum(x + h(k), Limits(k, 1, 2))` gave `5` and now gives
  `14`. Also, in a bound with an effect, such as `x + Random()`, the `x` of an
  outer limit that names no variable is the variable of that limit, not the
  global `x`. When the global `x` has no value, `evaluate()` still reads both
  `x` of the bound `h(x)` as the variable (CE-4139).

- **Epsil: `print` of a `flatMap` over an infinite collection prints its first
  elements** (CE-3903). `print(flatMap(1..oo, k => [k, -k]))` printed the
  program text, `FlatMap(1..oo, (k) => [k,-k])`. It now prints
  `[1,-1,2,-2,3,...]`, as `print` of a `map` over `1..oo` does. The same holds
  for the value of the last line of a program, and for a `map` or a `drop` of
  such a `flatMap`. When the function gives an empty list more than 1024 times
  in a row, as in `flatMap(1..oo, k => [])`, the collection is still printed as
  written. Also, `print(chunkBy(1..oo, x => 1))`, whose first run has no end,
  did not end, and now prints the program text.

- **A conformance is accepted when an unrelated function has more effects than
  it declares** (CE-3896). With `function h(x) pure -> unknown { later(x) }`
  followed by `function later(x) random { random() }`, the function `h` breaks
  its declaration. A later `type real is Show { … }` was then refused with
  `conformance-widens-declared-contract`, also when its functions have no
  effect, and `show(2)` was an error. The conformance is now registered, and
  only `h` is reported. A conformance that adds an effect to a function that
  does not declare it is still refused, unless the function already had that
  effect, or unknown effects (`any`), without declaring it. The message names
  only the effects that the conformance adds.

- **A recursive function can make more nested calls before it stops with
  "Recursion limit exceeded"** (CE-3786). With
  `cnt(n: integer) = if n == 0 { 0 } else { 1 + cnt(n - 1) }`, `print(cnt(100))`
  as the first call of a program was that error, and is now `100`. The
  JavaScript stack was full before the depth reached `ce.recursionLimit` (256).
  A nested call now uses about a third less of the stack: with the default stack
  of Node.js, the first call of `cnt` reaches a depth of about 140, where it
  stopped at about 85. The stack can still be full before the limit of 256, and
  the documentation now says so.

- **A comprehension with an effect that a function returns is listed when its
  domain is computed from an argument or a local variable** (CE-3952). The
  effects of `replaceAll` are not known when a variable holds the rules, so with
  `function f(es: list, v) { let rules = [Rule(x, v)]; [replaceAll(evaluate(es[i]), rules) for i in 1..length(es)] }`,
  `print(f([x^2, x + 1], 3))` printed the comprehension, with the name of the
  local variable `rules`. It now prints `[9,4]`, as it already did over `1..2`.
  Not fixed: a comprehension with two clauses, when the domain of the second one
  names a local variable or is computed from a list with free names (CE-4133).

- **The limit at infinity of a rational function with a symbolic parameter has a
  value** (CE-3946). `limit((m * r - 2m^2) / r, r, oo)` is `m`, and
  `limit((a * r + b) / (c * r + d), r, oo)` is `a / c`; both stayed unevaluated.
  The result holds for generic values of the parameters. An infinite limit needs
  the sign of the leading coefficient: with `a > 0` assumed,
  `limit((a * r^2 + 1) / (r + b), r, oo)` is `+oo`, and it stays unevaluated
  when the sign of `a` is not known. It also stays unevaluated when the
  assumptions can leave one value of a coefficient, as `a <= 1` and `a >= 1` do
  for `a - 1`. A parameter with a value is not generic: after `let m = 3`, the
  first limit is `3`, as before.

- **Above machine precision, a set and `Unique` keep a machine float and the
  fraction it is nearest to as two elements** (CE-4017). The two numbers are not
  equal. With `h` the upper endpoint of `N(enclosure(14/15))`, which is the
  machine float `0.93333333333333334813…`, `Element(h, Set(14/15))` was `True`
  and is now `False`, and `Unique([h, 14/15])` had one element and now has two.
  The same holds for the other operators that search a collection or keep
  distinct values (`IndexOf`, `Count`, `Tally`, `Union`, `Intersection`,
  `SetMinus`…), and for `Same` (`===` in Epsil). The method `isSame()` does not
  change. `Equal` and `isEqual()` of `x + h` and `x + 14/15` said that they are
  equal, and are now undecided. After the assumption `q ≠ h`,
  `Element(q, SetMinus(RealNumbers, 14/15))` was `True` and is now undecided.
  Also, `isEqual()` of two lists that hold one list at many places no longer
  takes a time that doubles with each level.

- **`Sort`, `Max` and `Min` give one order for a machine float, a fraction and a
  decimal that are very close** (CE-4015). With `h` the upper endpoint of
  `N(enclosure(14/15))`, which is the machine float `0.93333333333333334813…`,
  `Sort([h, 14/15, 0.9333333333333333])` gave `[14/15, h, 0.9333333333333333]`,
  and another order of the input gave another result. It is now
  `[0.9333333333333333, 14/15, h]` for every order of the input. A machine float
  is compared with a decimal by its binary value, as it already was with a
  fraction. The same holds for `Ordering` and `ArgMin`, and for the order of the
  two endpoints of `Enclosure`.

- **A name imported with `import all` hides the library function of the same
  name** (CE-3914). When `lib.epsil` exports a function `haversine(a, b)`, the
  program `from "./lib.epsil" import all` followed by `haversine(1, 2)` gave the
  error "Unexpected argument", because the call was checked against the library
  function. It now calls the imported function, as it does after
  `from "./lib.epsil" import haversine`. Also, the check of a program reports an
  assignment to a name of `import all` (`read-only-import`), which was an error
  only when the program ran, and `epsilProgramSites()` gives a name that
  `import all` binds as a `program` binding of the form `import`, not as
  `unresolved` or `library`, when `ce.importResolver` lists the names.

- **A function of a real number refuses an operand typed
  `enclosure | imaginary`, as it refuses one typed `imaginary`** (CE-4009). With
  `y` declared `enclosure | imaginary`, `Floor(y)` was accepted, with the type
  `enclosure | integer | nan | signed_infinity`, and is now an error. An operand
  whose other values can be a real number (`enclosure | complex`), or are only
  `NaN` or an infinity (`enclosure | nan`), is still accepted.

- **`isEqual()`, `isLess()` and `isGreater()` give the answer of `Equal`, `Less`
  and `Greater` for two forms of one value that are rounded differently**
  (CE-4001). With `a = ce.parse('\\frac{5}{2}\\pi^{-1}')` and
  `b = ce.box(['Divide', 2.5, 'Pi'])`, `a.isEqual(b)` was `false` and
  `a.isGreater(b)` was `true`, because the last digits of `a.N()` and `b.N()`
  differ. Now `a.isEqual(b)` is `true` and `a.isGreater(b)` is `false`. The same
  holds for two symbols with these values, and for two points with these
  coordinates. There is still no tolerance: use `a.is(b)` to compare within
  `ce.tolerance`. Not fixed: above machine precision, when `a.N()` and `b.N()`
  are equal but `a.evaluate()` and `b.evaluate()` differ in the last digit,
  `a.isEqual(b)` is `true` and `Equal` is `False` (CE-4361).

- **`ND` accepts the name of a function that has several clauses when one of
  them has an effect** (CE-3894). With `function sq(x: number) { x * x }` and a
  second clause of `sq` that writes a field of an object, `nd(sq, 3)` stayed
  unevaluated and is now 6, as `nd(x => sq(x), 3)` is. The name of a `hold`
  function with an effect is accepted too. Also, `ND` of a function of several
  clauses that returns a point stayed unevaluated and is now a point.

- **A record that holds `missing` can be compared with `nothing`** (CE-3918).
  With an optional group that took no part in the match,
  `m = stringMatch("12", regExp("(1)(x)?"))` holds `missing`, and `m == nothing`
  stayed undecided, so `if m == nothing { … }` stayed unevaluated. It is now
  `false`. Also, `{a: missing} == {a: 1}` stayed undecided and is now `false`,
  as `[missing] == [1]` is, and two records with different keys are not equal,
  also when a field has no value.

- **`Limit` finds the limit at a finite point of a power whose base and exponent
  both contain the variable** (CE-3876). `limit(x^x, x, 0, 1)` stayed
  unevaluated and is now 1; `limit((1 + x)^(1/x), x, 0)` is `e` and
  `limit(cos(x)^(1/x^2), x, 0)` is `sqrt(1/e)`. The limit stays unevaluated when
  the base is not known to be positive near the point, as for `x^x` at 0 with no
  direction. Also new: the limit of a logarithm such as `ln(sqrt(x))` or
  `ln(-ln(x))` at 0 from above. Also fixed: some limits of the forms `∞/∞`,
  `0·∞` and `1^∞` had a wrong value. `limit(ln(1/x)/ln(x), x, 0, 1)` gave 0 and
  is now -1, `limit(1 - 2x*cot(x), x, 0)` gave 1 and is now -1, and
  `limit((1 + x)^cot(x), x, 0)` gave 1 and is now `e`.

- **`Limit` finds the limit of a sum whose terms have poles that cancel**
  (CE-3766). `limit(1/sin(x) - 1/x, x, 0)` stayed unevaluated and is now 0;
  `limit(1/x - 1/(e^x - 1), x, 0)` is `1/2` and
  `limit(1/x^2 - 1/sin(x)^2, x, 0)` is `-1/3`. Also fixed: some limits used, on
  both sides of the point, an expansion that holds only above it. From below 0,
  the limit of `floor(sqrt(x^2 + x^3))` was `-1` and is 0, and the limit of
  `gamma(x) * sqrt(x^2 + x^3)` was 1 and is -1. `evaluate()` now leaves such a
  limit unevaluated, and `N()` gives its value. The limit of a quotient whose
  denominator has a parameter and is 0 at the point was sometimes 0:
  `limit((x - 1)/(a*x - a), x, 1)` is now `1/a`, and
  `limit(x^2/(a - a*cos(x)), x, 0)` is `2/a`. `series(0^x, x, 0)` had infinite
  coefficients and now stays unevaluated.

- **`isLess()`, `isGreater()`, `isLessEqual()` and `isGreaterEqual()` read a
  JavaScript integer beyond 2^53 as `isEqual()` does** (CE-3981). The engine
  reads such a number by its shortest digits: `2 ** 60` is
  `1152921504606847000`, which is above 2^60. With `x = ce.number(2n ** 60n)`,
  `x.isLess(2 ** 60)`, `x.isEqual(2 ** 60)` and `x.isGreater(2 ** 60)` were all
  `false`; `x.isLess(2 ** 60)` is now `true`, as `x.isLess(ce.number(2 ** 60))`
  is. To compare with the exact integer, give `ce.number(2n ** 60n)`.

- **`isLess()`, `isGreater()`, `isLessEqual()` and `isGreaterEqual()` order an
  expression such as `Floor(1.5)` by its exact value** (CE-3983). With
  `x = ce.box(['Floor', 1.5])` and `y` the exact number 1 + 10^-30,
  `x.isLess(y)`, `x.isEqual(y)` and `x.isGreater(y)` were all `false`, and
  `x.isGreaterEqual(y)` was `true`. Now `x.isLess(y)` is `true` and
  `x.isGreaterEqual(y)` is `false`, as for `ce.number(1)`.

- **The numeric limit of a function that varies on a large scale is its limit,
  not the value of its first samples** (CE-3905). From
  `@cortex-js/compute-engine/numerics`, `limit((x) => x / (1e15 + x), Infinity)`
  gave `9e-15` and `limit((x) => 1 + 1e15 / (1e10 + x), Infinity)` gave
  `100000.99991`; both now give `1`. `limit((x) => x / (1e6 + x), Infinity)` had
  no value (`NaN`) and now gives `1`. The same holds for a limit at 0
  (`x / (1e-10 + x)`). When the scale is above about `1e18` (`x / (1e20 + x)`),
  the limit has no value. A small function with no limit, such as `1e-9 * x`,
  now also gives `NaN`; it gave `9e-9`. Not fixed: a function whose first values
  settle near another number, such as `1e17 / (1e17 + x)`, still gives that
  number (CE-4097).

- **The decimal value of a square root of a 2×2 matrix evaluates a host function
  or `Random()` in the matrix once** (CE-4002). With a host function `tick` that
  returns 1/9 at its first call,
  `MatrixPower([[tick(), 1/3], [1/3, 1]], 1/2).N()` called `tick` twice, and had
  no value when the second call returned another number. It now calls `tick`
  once and gives `[[0.105…, 0.316…], [0.316…, 0.948…]]`, the decimal value of
  the result of `evaluate()`. The same holds for the exponents 3/2 and -1/2.
  `ContinuedFraction(tick()).N()` also called `tick` twice, and expanded the
  second number; it now calls `tick` once.

- **Two ranges, or two intervals, are equal only when their bounds are the same
  numbers** (CE-3999). The bounds were rounded to machine numbers before the
  comparison: `Range(2^60, 2^60 + 3) == Range(2^60, 2^60 + 4)` was `True` and is
  now `False`, and so is `Interval(2^60, 2^61) == Interval(2^60 + 1, 2^61)`.
  Also fixed: `Interval(0, k) == Interval(0, 1)` was `False` when `k` has no
  value, and now stays unevaluated.

- **Two quantities that differ only after the 16th digit are different when one
  magnitude is a constant such as `pi`** (CE-3915).
  `quantity(3.14159265358979323849, m) == quantity(pi, m)` gave `true`; it now
  gives `false`, and `>` gives `true`, as for the two numbers without a unit.
  `Max`, `Min` and `Sort` use the same order. The machine number
  `3.141592653589793` is also less than `pi` now when both have the unit `m`.
  Not fixed: `180 deg` is still equal to `3.14159265358979323849 rad`, so `Sort`
  of a list that mixes `deg` and `rad` can leave two such close values in their
  input order (CE-4093). Also fixed: a comparison of `degC` and `K` whose values
  differ only in the last digits no longer depends on which operand comes first.

- **In a `$…$` LaTeX island of an Epsil program, `\theta` reads a variable or a
  parameter named `θ`** (CE-3762). After `let θ = 0.5`, `$2\theta$` is 1; it was
  the expression `2theta`, with no value. The same holds for the other Greek
  letters, for `ℏ` (`\hbar`) and `ℓ` (`\ell`), and for a name with a subscript
  (`\theta_0` reads `θ₀`). When the program declares both `θ` and `theta`,
  `\theta` is the one of the innermost scope, and `theta` in the same scope.
  `\varphi` is still the golden ratio and `\zeta` the zeta function: write
  `\phi` for a variable `φ`. `\gamma_1`, `\delta_1`, `\mu_0` and `\varepsilon_0`
  also keep their readings, and do not read `γ₁`, `δ₁`, `μ₀` and `ε₀`.

- **A `Map` over a dictionary held by a name declared `collection` or `any` has
  one element for each entry** (CE-3893), as a `Map` over the dictionary itself
  has. With `t` holding `{a: 1, b: 6, e: 8}`, `Length(Map(x ↦ 1, t))` and
  `Sum(Map(x ↦ 1, t))` were 1 and are now 3, `ListFrom` of it was `[1]` and is
  `[1, 1, 1]`, and its value was `Set(1)` and is the `Map`. The same holds for a
  `Map`, a `Join` or an `Append` over such a `Map`, also with a written
  dictionary: `Length(Map(x ↦ 2, Map(x ↦ 1, {a: 1, b: 6, e: 8})))` was 1 and
  is 3. The comparison `Map(x ↦ 1, t) == Set(1)` was `True` and stays
  unevaluated, as it does with a written dictionary.

- **A read by position of a `Map` over a set or a dictionary is an error also
  when the name holds another name** (CE-3893). With `t` holding the symbol `u`
  and `u` holding `Set(1, 2, 3)`, `Take(Map(f, t), 2)` read the set in the order
  of its walk; it is now the `incompatible-type` error, as it is when `t` holds
  the set.

- **A definite integral whose variable has the name of a constant (`i`, `e`)
  reads the variable when a limit does not name it** (CE-3913).
  `Integrate(Function(2i, i), Limits(Nothing, 0, 2))` gave `0` with
  `evaluate()`, and `Integrate(Function([1, i], i), Limits(Nothing, 0, 2))` gave
  `[2, 2i]`. They now give `4` and `[2, 2]`. The bounds of the later limits read
  the variable too:
  `Integrate(Function(1, i, y), Limits(Nothing, 0, 1), Limits(y, 0, i))` gave
  `0` and now gives `1/2`. The canonical form of such an integral names the
  variable: `Limits(i, 0, 2)`.

- **A compiled Epsil program can call a function that reads a top-level `const`
  or `let`** (CE-3754). With `const EPS = 1e-4` and
  `function f(x: real) -> real { x + EPS }`, `epsil --compile` gives `1.0001`
  for `f(1.0)`; it was the error "`EPS` has no value". `compile()` of such a
  program no longer lists `EPS` in `freeSymbols`. The variable can hold a
  number, a boolean, a color, or a list or tuple of numbers. A program that
  assigns the variable again after its declaration does not compile, and the
  message says to give the value to the function as an argument.

- **`MatrixRank`, `Kernel`, `Dimension`, `Reshape`, `IsSquareMatrix`,
  `IsSymmetric` and `IsDiagonal` read a matrix that is a lazy collection**
  (CE-3930), such as a comprehension or a `reverse(…)`, as `Determinant` and
  `RowReduce` do. With `P = [[i * j for j in 1..3] for i in 1..3]`,
  `matrixRank(P)` and `reshape(P, (1, 9))` stayed unevaluated, `isSymmetric(P)`
  was `false` and `dimension(P)` was 3; they are now `1`,
  `[[1, 2, 3, 2, 4, 6, 3, 6, 9]]`, `true` and `9`. The application stays
  unevaluated when the rows and the computed cells are more than 100,000 in all.

- **`\varepsilon` reads a variable named `varepsilon`** (CE-3706). In an Epsil
  program, after `let varepsilon = 0.8`, `$\varepsilon + 1$` is 1.8; it was the
  expression `varepsilon + 1`, with no value. The same holds in LaTeX after
  `ce.assign('varepsilon', 0.8)`, for a name with a subscript (`\varepsilon_r`
  reads `varepsilon_r`), and for the other commands whose MathJSON name is
  another word, such as `\vartheta`, `\varkappa`, `\varpi`, `\varrho`,
  `\varsigma`, `\hbar` and `\wp`. When `varepsilon` is not declared,
  `\varepsilon` is still the symbol `epsilonSymbol`. `\varepsilon_0` is still
  the vacuum permittivity: write `\varepsilon_{0}` for a variable
  `varepsilon_0`.

- **In an Epsil program, a function named with a Greek letter is called after a
  minus sign in a LaTeX island.** With `function sigma(x) { x + 1 }`,
  `$-\sigma(3)$` is -4; it was an error.

- **In a `$…$` LaTeX island of an Epsil program, `\gamma` is the variable
  `gamma` when the program has one.** After `let gamma = 1.4`, `$\gamma - 1$` is
  0.4; it was Euler's constant minus 1. In a program with no variable `gamma`,
  `\gamma` is still Euler's constant.

- **In an Epsil program, a variable that holds a number or a quantity is a
  factor before a parenthesis in a `$…$` LaTeX island** (CE-3704). After
  `let A = 2` and `let sigma = 5`, `$\sigma A (2+1)$` is 30; it was the error
  "expected a function, got `number`". The same holds for a parameter with a
  type (`A: number`), the variable of a loop over numbers, and a variable with
  the name of a function that the host declared. A variable that holds a
  function, a parameter with no type, and a variable whose value the program
  does not show to be a number or a quantity are still called: give them a type,
  or write `\cdot`. A host that gives its own `parseLatex` option does not get
  this reading: leave the option out to read the islands with the engine, as the
  `epsil` command line now does.

- **A symbol that holds a quantity is a factor before a parenthesis.** When `a`
  is `2 m^2`, `a(3+1)` in LaTeX is `8 m^2`; it was the error "expected a
  function, got `quantity`". `2a(3+1)` already gave a product.

- **At a precision of 16 digits, a number has the same value beside a machine
  float as beside a decimal** (CE-4013). `2/3` was equal to the machine float
  `2/3`, that float was equal to the decimal `0.6666666666666666`, and `2/3` was
  not equal to that decimal. A machine float, such as an endpoint of
  `N(enclosure(…))`, is now rounded to 16 digits, as every other number is:
  `2/3` is greater than the machine float `2/3`, as at 17 digits and more. Two
  machine floats that agree to 16 digits, such as `0.1` and
  `0.10000000000000002`, are now equal at this precision. No other precision
  changes.

- **`isLess` and `isGreater` of two machine floats are faster above machine
  precision.**

- **`N()` of the determinant of a computed matrix, or of a matrix with symbolic
  cells, is `0` when the exact determinant is 0** (CE-4000). The determinant of
  `[[1/3, 2/7], [2/3, 4/7]]` times `[[1, 2], [3, 5]]` gave
  `6.19047619047619047619e-22`, and that of `[[π/3, 2π/7], [2π/3, 4π/7]]` gave
  `-1.31647692150429430945e-25`; both now give `0`. A small determinant that is
  not 0 has its last digits right in more cases: that of the square of the 4×4
  Hilbert matrix gave `2.73386103412558436435e-14` and now gives
  `2.73386103412558439013e-14`. This applies up to order 16 to sums, products,
  inverses and small powers of matrices of fractions, and to matrices whose
  cells are multiples of one expression. For other symbolic cells
  (`[[π/3, 2e/7], [2π/3, 4e/7]]`) it applies to small matrices only, and the
  determinant of a larger one is computed from rounded cells as before.

- **`simplify`, `cancel` and `polynomialGCD` no longer run for minutes on a
  quotient of polynomials with functions or several symbols in the
  coefficients** (CE-3936). `simplify` of a component of the curvature of a
  torus, a quotient by `(c + rho * cos(u))^4` with `sin(u)`, `cos(u)` and
  `sin(2u)` in the numerator, did not end in 150 seconds; it takes less than a
  second. When the search for a common factor gets too long, for example with a
  root, an exponential or a quotient in a coefficient (`sqrt(u)`, `e^u`,
  `a / b`), the quotient is left as it is.

- **`explain('solve')` of alternatives gives the roots that `solve()` gives**
  (CE-4004). For `\sin(x)=-1 \lor x=5`, the result is `[-π/2, 5]`; it was
  `[-π/2, 3π/2, 5]`, with one periodic root twice. A step now names the root
  that is removed. For `x^2=a \lor x=5` with `x` declared `real`, the result
  holds the roots with their condition, `If(0 <= a, sqrt(a))` and
  `If(0 <= a, -sqrt(a))`, and `5`; it was an unevaluated `Solve`.

- **In Epsil, a loop written as the argument of a call gets a hint that is valid
  code** (CE-3900). For `timing(for k in 1..3 { s = s + k })`, the hint is
  `timing(do { for k in 1..3 { s = s + k } })`; it was
  `timing(for, k in 1..3 { s = s + k })`, which has the same error. `const` or
  `let` in an argument, as in `f(const x = 3)`, no longer gets a hint to add a
  comma after it.

- **A recursive function that walks down an expression gives its value**
  (CE-3798). A call that passes a part of its argument to the recursive call (an
  operand, the rest of a sum, the rest of a written-out list) is now evaluated
  when the argument holds symbols with no value. A differentiator with the case
  `w^n => n * w^(n - 1) * d(w, v)` gives `10x * (x^2 + 1)^4` for
  `d((x^2 + 1)^5, x)`; the value was an unevaluated `Apply`. A recursion that
  only counts down a number still stays as written when its value grows at each
  level: with
  `function wrap(k: integer, x) { if k == 0 { x } else { [wrap(k - 1, x)] } }`,
  `wrap(2, p)` stays `wrap(2, p)`.

- **`simplify` cancels a common factor of a quotient in several unknowns
  whatever their names are** (CE-3942).
  `simplify((b - b * k * r^2) / (1 - k * r^2)^2)` is `-b / (k * r^2 - 1)`; it
  stayed as it was, although the same quotient with `q` in place of `b`
  simplified. More common factors cancel too:
  `simplify((a * x - a * y) / (x^2 - y^2))` is `a / (x + y)`; it was
  `a * (x - y) / (x^2 - y^2)`. The same holds for `cancel` and `together`. The
  result can still depend on the names when a coefficient holds a float, a root,
  `pi` or a function such as `sin(b)`.

- **`together` keeps the value of a quotient with matrices or lists.** With `A`
  and `B` two matrices, `together((A * B * x - B * A * y) / (x^2 - y^2))` no
  longer reads `A * B` and `B * A` as equal. With `L` a list,
  `together((L * x - L * y) / (L * x + L * y))` is a list; it was the number
  `(x - y) / (x + y)`.

- **`simplify` reduces a sum of quotients to 0 when it is always 0, also when
  the sum is large, has only one quotient, or holds functions** (CE-3820). With
  `let F = D(s / (s^2 + 1), s, s)`, `simplify(F - 2s * (s^2 - 3) / (s^2 + 1)^3)`
  is 0; it stayed a sum of two quotients, although `together` gave 0.
  `simplify((2m/r - 1) / (1 - 2m/r) + 1)` is 0 too. A function such as `cos(u)`
  or `sqrt(x)` is read as an unknown, so a sum that is 0 only by an identity of
  the function can stay as it is.

- **`simplify` keeps a function literal whose body is a constant usable**
  (CE-3938). With `let t = [u^2, 3]`, evaluating the stored value of
  `simplify(D(t[1], u))` printed "Assertion failed" and gave the error "Function
  body must be a scoped Block expression". It now gives 0: a name inside a
  larger formula stays symbolic. Write `D(evaluate(t[1]), u)` for `2u`.

- **`simplify` reduces a sum of trigonometric functions whose value does not
  depend on the angles** (CE-3816). `simplify(cos(2x) - (1 - 2sin(x)^2))`,
  `simplify(tan(x) * cos(x) - sin(x))` and
  `simplify(sin(3x) - (3sin(x) - 4sin(x)^3))` are 0, and
  `simplify(r^2 * sinh(x)^2 - r^2 * cosh(x)^2)` is `-r^2`; these stayed as they
  were. The same holds for the other circular and hyperbolic functions, and for
  sums and rational multiples of angles. The coefficients must be exact real
  numbers or symbols: a sum with a decimal coefficient does not change.

- **`simplify` removes an absolute value whose sign follows from the
  assumptions** (CE-3928). With `0 < t < pi`, `|sin(t)|` is `sin(t)`. With
  `c > r` and `r > 0`, `|c + r * cos(u)|` is `c + r * cos(u)` and `|r - c|` is
  `c - r`. These stayed as they were. The same holds for the other trigonometric
  functions and for `sqrt`: with `r > 0` and `0 < t < pi`,
  `sqrt(r^2 * sin(t)^2)` is `r * sin(t)`. The square root of a negative even
  power is simplified too: `sqrt(x^(-4))` is `x^(-2)`; it did not change.

- **`simplify` does not read an expression with a non-real constant as a real
  number** (CE-3928). `sqrt((x + i)^2)` became `|x + i|`, `|x + i|^2` became
  `(x + i)^2`, `ln((x + i)^3)` became `3ln(x + i)` and `|e^i|` became `e^i`,
  which have other values. These expressions now stay as they are. In the same
  way, `cos(|x + i|)` became `cos(x + i)`, and `cos(|z|)` with `z` declared
  complex became `cos(z)`; they now stay, as do `sec`, `cosh` and `sech` of such
  an absolute value.

- **A problem in an Epsil module is reported once, at the first import that
  leads to it** (CE-3746). When `arm.epsil` declares `let table = …`,
  `from "./arm.epsil" import rows, cols` gives one `module-mutable-state` error,
  at `rows`; it gave a second one at `cols`. The same holds for two names of a
  file that does not exist, and for two modules that import the module with the
  problem. A name that a module does not export is still an error at each import
  of it, and a path that leads to no file is one for each module that writes it.
  The result of `prepare()` and of `check()` has a new property,
  `failedImports`: the range of each import that a problem prevents.

- **`D` differentiates an element of a written-out matrix or nested list**
  (CE-3922). With `function f(g) { D(g[1][2], y) }`, `f([[x, y], [x, y]])` is 1;
  it stayed unevaluated. The same holds for `g[1, 2]` and for `first`, `second`,
  `third` and `last` of a written-out list: `D(last([x, y]), y)` is 1. The
  derivative of a constant element that is a list is a list of zeros: with
  `let v = [1, 2]`, `D([v, [x, 1]][1], x)` is `[0, 0]`; it was 0. An element at
  a symbolic index, or one read through `take`, `rest` or `reverse`, can still
  stay unevaluated.

- **A comparison that follows from an assumption is decided whatever the side on
  which its terms are written** (CE-3882). After `assume(y < -1)`, `y + 1 < 0`,
  `-y > 1`, `2y + 2 < 0` and `y + 1 != 0` are `true`; they stayed undecided. The
  same holds for an assumption with several unknowns: after `assume(x + z < 3)`,
  `x < 3 - z` is `true`. A condition of a result is settled in the same way:
  after `assume(p > 1)`, `integrate(x^(-p), (x, 1, oo))` is `1 / (p - 1)`; it
  was `If(1 - p < 0, -1 / (1 - p))`. Each comparison is decided from one
  assumption: two assumptions are not added. The numbers in the comparison and
  in the assumption must be exact (integers, fractions, roots): with a decimal,
  or under `.N()`, a comparison that needs its terms moved or scaled to match
  the assumption can stay undecided.

- **`trigReduce` of an expression with a quotient of trigonometric functions
  gives a real expression** (CE-3814). `trigReduce(tan(x))` is `tan(x)`, and
  `trigReduce(tan(x) * cos(x) - sin(x))` is 0; each was a sum of quotients of
  complex exponentials. The same holds for `sec`, `cot`, `csc` and the
  hyperbolic functions, for a denominator (`trigReduce(sin(2x) / cos(x))` is
  `2sin(x)`) and in another function (`trigReduce(sqrt(sin(x)^2))`). A power or
  a product with a quotient that does not cancel is written with one of these
  functions: `trigReduce(tan(x)^2)` is `sec(x)^2 - 1`. A product with a constant
  angle that is not a special value, such as `trigReduce(tan(1) * cos(1)^2)`,
  can still give a result with imaginary coefficients.

- **The value of a `hold` function with a `bind` parameter is an expression in
  the variable of the caller** (CE-3812). With `hold same(e, bind v) = e`,
  `same(x^2, x) - x^2` is `0`; it was `-x^2 + x^2`, and `same(x^2, x) === x^2`
  was `false`. In a function, the value takes the argument: with
  `function f(x) { same(sin(x), x) }`, `f(0)` is 0; it was `sin(x)`. This is not
  yet so when the body of the `hold` function calls `D`, `Integrate` or another
  `hold` function with the `bind` parameter.

- **`epsil check` accepts a program that imports a generic function from a
  module** (CE-3748). When `gen.epsil` holds
  `export function id(x: T) -> T where T { x }`, a check of the program
  `from "./gen.epsil" import id` then `id(3)` gives no error; it gave
  `unresolved-import`, although the program ran. The check also reports a wrong
  call of the function: `id("a") + 1` is the error "Expected `number`, got
  `string`". The same holds in an editor.

- **`epsil doc` explains each protocol error code, and the error of an ambiguous
  protocol call says what to write** (CE-3734). When `integer` conforms to
  `Monoid` and `Scalable`, which both declare `mul`, the error of `mul(3, 4)`
  now ends with "Write `Monoid.mul(3, 4)` or `Scalable.mul(3, 4)` to name the
  one you meant.", and its note names `epsil doc protocol-call-ambiguous`; the
  note named `epsil doc runtime-error`. For `k.mul(4)`, it is
  `Monoid.mul(k, 4)`. `epsil doc constructor` no longer prints the source of a
  JavaScript function.

- **`contourIntegrate` finds the poles of `tan`, `cot`, `sec` and `csc`**
  (CE-3774). `contourIntegrate(cot(z), z, circleContour(0, 1))` is `2i * pi`; it
  stayed unevaluated, although the integral of `cos(z) / sin(z)` had a value.
  The same holds for a power, a product or a reciprocal of these functions, and
  for a constant such as `cot(1)` in the integrand. As for `sin` and `cos`, the
  argument must be linear in the variable, with real coefficients.

- **The predicate of a rule is asked for each way a sum or a product matches**
  (CE-3808). The rule stopped at the first match that the predicate refused.
  `replaceAll(3 * b * c, Rule(_k * __v, Multiply(__v), (k, v) => k is integer))`
  is `b * c`; it was `3b * c`. The same holds for the `condition` of a rule of
  `expr.replace()` and for the guard of a `match` case:
  `match 3 * b * c { k * ...m if k == b => m; _ => 0 }` is `3c`; it was 0. The
  search stops after 10,000 matches, and the rule or the case then does not
  apply. It also stops at the time limit of the engine.

- **A pattern matches in two cases where it gave no match** (CE-3808). A
  wildcard that has a value already can take any factor of a product:
  `f(b, a * b * c)` matches `f(_k, _k * __v)`. A sequence wildcard goes past the
  first operand that the next pattern matches: `[x, 1, y, 1, 2]` matches
  `[__a, 1, 2]`.

- **`simplify` combines powers with a symbolic exponent in a term of a sum and
  in a quotient of products** (CE-3948). `simplify(r^n / r^2 - r^(n - 2))` is 0;
  it stayed as written, although `simplify(r^n / r^2)` was `r^(n - 2)`.
  `simplify(2r^n / r^2)` is `2r^(n - 2)`. When the base is known to be positive,
  `==` and `isEqual()` combine the powers too: after `assume(r > 0)`,
  `r^n / r^2 == r^(n - 2)` is `true`; it stayed undecided. When two exponents
  are symbolic, they must be known to be finite too: `r^n * r^m == r^(n + m)` is
  `true` for `n` and `m` declared `real`.

- **`==` and `isEqual()` find that the negation of a reciprocal is equal to the
  quotient of -1 by the same divisor** (CE-3940). `-(y^(-2)) == -1 / y^2` is
  `true`; it stayed undecided, although `y^(-2) == 1 / y^2` was `true`. The same
  holds for `-exp(-x) == -1 / exp(x)`.

- **The Epsil warning for an unknown function underlines the call, not the whole
  statement that holds it** (CE-3752). For `first(select(v, p))` on the third
  line of a program, inside a function that starts on the second line, the
  warning is at `select(v, p)` on line 3; it was at line 2. The same holds for
  the warnings `print-not-available`, `type-not-callable` and
  `parameter-shadows-constant` (at the parameter). When the statement does not
  write the call, the warning is still at the statement.

- **When an Epsil program runs, an assignment of a value of the wrong type in a
  function body is reported at the assignment** (CE-3861). With
  `function h(v) { let n = 0; n = v; n }`, the error of `h("a")` ("Expected
  `number`, got `string` at `n`") is at `n = v`, and a note points at `h("a")`;
  the error was at the call. The same holds for `n += v`, for
  `let n: number = v`, and for an assignment in an `if` branch or a loop body,
  which no longer has a note about the signature of `If`. The `valueRange` of
  the result of `executeEpsil()` is the range of the assignment.

- **`Symbol` with an integer larger than 1,000,000 gives the symbol that it
  names** (CE-3980), as with a smaller integer.
  `D(symbol("x", 1000001)^2, x1000001)` is `2 * x1000001`; it was 0. The same
  holds for `integrate` and `polynomialDegree`.

- **A `Subscript` with an integer larger than 1,000,000 is the symbol that it
  names** (CE-4140), as with a smaller integer.
  `["D", ["Power", ["Subscript", "x", 1000001], 2], "x_1000001"]` is
  `2 * x_1000001`; it was 0. With `x_1000001` equal to 5,
  `["Add", ["Subscript", "x", 1000001], 1]` is 6; it stayed unevaluated. The
  symbols of LaTeX (`x_{1000001}`) were not affected. A sequence can also be
  defined with such a shift: `s_{n+1000001} := 2 s_n` was an error.

- **In a function of an Epsil module, a derivative cancels with the same symbol
  of the module** (CE-3736). With
  `export function f() { cos(q) - D(sin(q), q) }` in a module, `f()` is 0 in the
  program that imports it; it was `-cos(q) + cos(q)`. The same holds for
  `integrate`, `expand` and `jacobianMatrix`, for a comparison
  (`D(q^2, q) == 2q` is true; it stayed unevaluated), and for a function that a
  host defines in one scope of `ce.createScope()` and calls from another scope
  with the same parent.

- **In a `hold` function, `Latex` of a parameter gives the LaTeX of the argument
  as written** (CE-3872). With `hold show(e) = Latex(e)`,
  `show(sum(1/k^2, (k, 1, 4)))` is `\sum_{k=1}^4\frac{1}{k^2}`; it was
  `\frac{205}{144}`. The argument is not evaluated. Any other operand of `Latex`
  is evaluated first, as before: use `Latex(evaluate(e))` for the LaTeX of the
  value.

- **The warning for an unknown function names the library function for the usual
  names of other languages** (CE-3874). `atan(0)` gives
  ``Unknown function `atan`. Did you mean `arctan`?``; it gave no warning. The
  same holds for `asin`, `acos`, `acot`, `asec`, `acsc`, `atan2`, `cbrt`,
  `expm1`, `fabs` and `pow`. For `arcsinh`, the suggestion is `arsinh`; it was
  `arcsin`. The suggestions for `arccosh`, `arctanh`, `arccoth`, `arcsech`,
  `arccsch`, `lgamma` and `log1p` are corrected in the same way. The call is
  still symbolic. `ce.suggestOperatorName()` gives the same names.

- **The error for a second declaration of an imported name is `import-conflict`
  for a function too, and it is at the declaration** (CE-3744). After
  `from "./vec.epsil" import angle`, `function angle(a, b, c) { 0 }` was the
  static error `read-only-import`. For `const angle = 1`, the error
  `import-conflict` was at the `import` statement. Now both give
  `import-conflict` at the name `angle` of the declaration, with a note at the
  import. Each imported name that the program declares gets its error.

- **The documentation of `head` and `tail` says which form of the argument they
  read** (CE-3824). Both read the argument as written, for a call and an
  indexing too, and a variable stands for the value it holds. After
  `let eqs = [y == 2x]`, `head(eqs[1])` is `At`; after `let eq = eqs[1]`,
  `head(eq)` is `Equal`. The results do not change.

- **`evaluateAt` accepts a variable that holds an expression** (CE-3788). After
  `let e = n^2 + 1`, `evaluateAt(e, 3)` is 10, as `evaluateAt(n^2 + 1, 3)` is;
  it was the error "Expected a function, got `number`". The same holds for two
  bounds, for a parameter of a function (`function g(v) { evaluateAt(v, 3) }`)
  and for a variable that holds a list, a number or a constant:
  `evaluateAt(pi, 3)` is `pi`. When the first argument is a name, the type of
  the result is read from its definition; it was always `number`. So an element
  of a list result can be read: after `let e = [n, n^2]`, `evaluateAt(e, 3)[2]`
  is 9; it was an error.

- **`expand`, `factor` and the polynomial operators read an orthogonal
  polynomial with a literal degree as its polynomial** (CE-3770).
  `expand(hermiteH(2, x) * x)` is `4x^3 - 2x`; it was `x * HermiteH(2, x)`,
  although the same product in a variable expanded.
  `polynomialDegree(hermiteH(3, x) * x, x)` is 4; it stayed unevaluated. The
  same holds for `chebyshevT`, `chebyshevU`, `legendreP` and `laguerreL`. A call
  that reads the index of a sum around it stays as it is. `solve` and `nSolve`
  read such a call up to the degree 20, and `limit` at infinity up to the degree
  64: `solve(hermiteH(2, x) == 0, x)` is `[sqrt(2)/2, -sqrt(2)/2]` and
  `limit(hermiteH(2, x) / x^2, x, oo)` is 4.

- **An Epsil program can declare a variable with the name of a unit after it
  wrote a quantity with that unit** (CE-3698). `let a = 2 m; let m = 3; a` is
  `2 m`; it was the error `read-before-declaration`. The same holds for the unit
  of `quantity`, `unitConvert`, `isCompatibleUnit` and `unitDimension`. A name
  after a pipe still names the variable: before `let m = 3`, write
  `200 cm |> "m"`, not `200 cm |> m`.

- **A run of an Epsil program gives one error for a function that writes a
  constant** (CE-3885). For `const k = [1, 2]` and
  `function w() { k[1] = 5; 1.0 }`, `executeEpsil()` gives
  `constant-assignment`, as `checkEpsil()` does. It also gave a `runtime-error`
  that asked to declare the `scope` effect of `w`, which does not correct the
  program. A function that also writes a variable outside it keeps both errors,
  and so does a function with type parameters (`function w<T>(x: T)`).

- **`expand` expands an integer power of a product or a quotient** (CE-3794).
  `expand((n * (n + 1) / 2)^2)` is `1/4 * n^4 + 1/2 * n^3 + 1/4 * n^2`; it was
  `(1/2 * n * (n + 1))^2`. The power of a product with no sum is distributed
  too: `expand((x * y)^2)` is `x^2 * y^2`, so `expand((x * y)^2 - x^2 * y^2)`
  is 0. The same holds for `expandAll`, and in a product:
  `expand(3(n * (n + 1))^2)` is `3n^4 + 6n^3 + 3n^2`. The power of a product of
  two factors that may be matrices or vectors is left as it is.

- **A spread argument in a call of a function that has no definition gives its
  elements as arguments** (CE-3972). With `let xs = [1, 2]`, `f(...xs)` is
  `f(1, 2)`, and `f(...xs) === f(1, 2)` is `true`; the call was `f(1 2)`, with
  one `Sequence` argument, and the comparison was `false`. A range is spread
  too: `f(...(1..3))` is `f(1, 2, 3)`. As in a call of a defined function, a
  spread of a value that is not a tuple or a list, such as `f(...5)`, is an
  `incompatible-type` error; the call stayed symbolic.

- **In an Epsil program, a call of a function with several clauses is checked
  against all of them when the caller is written between two clauses**
  (CE-3886). After `function neg(x: string) { "s" }`,
  `function f(y: real) { neg(y) }` and `function neg(x: number) { -x }`, `f(2)`
  is `-2` with no diagnostic; the check reported "Expected `string`, got `real`"
  at `neg(y)`, although the program gave `-2`. The functions that call `f` are
  checked with its correct result type too. The same holds when the first clause
  is in an earlier program of the same engine. Not corrected: when the parameter
  of `f` has no declared type, and `f` also calls a function defined after it or
  the first clause is in an earlier program, `f` can keep the result type of the
  first clause. Then a declared type in `f` (`let q: number = neg(y)`) or a
  function that calls `f` can still be reported.

- **In an Epsil program, `nIntegrate`, `nLimit` and `nd` of an expression that
  names a formula give its value** (CE-4007). After `let F = t^3`,
  `nIntegrate(D(F, t), 0, 1)` is 1, `nLimit(D(F, t), 1)` is 3 and
  `nd(D(F, t), 1)` is 6; each printed 0. `nIntegrate(2F, 0, 1)` is 0.5; it
  printed 1. The same holds in MathJSON for a call boxed before `F` is assigned.
  A call boxed before the formulas of its names changed does not compile.

- **In an Epsil session, a function keeps the value of a constant when a
  function that it calls is defined again** (CE-3992). After `const c = 1`,
  `function h() { 2 }` and `function g() { c + h() }`, a later `const c = 10`
  and then `function h() { 3 }` give 4 for `g()`; it gave 13. In the same way,
  when `c` was a variable, or was not defined, when `g` was made and a `const c`
  came before the new `h`, `g` still follows a later declaration of `c`.

- **In a function that an Epsil program defines, a derivative computed in a
  comprehension or in the function of a `map` cancels with the same expression
  of the body** (CE-3924). With `let dg = [D(sin(q), q) for k in 1..1]` in a
  function, `dg[1] - cos(q)` is 0; it was `-cos(q) + cos(q)`. The same holds for
  a loop over the elements, for a comparison (`dg[1] == cos(q)` is `true`; it
  stayed unevaluated) and in a `do` block.

- **`nIntegrate`, `nLimit` and `nd` of a function parameter read the formula
  that the call gives it** (CE-4042). With
  `function g(p) { nIntegrate(D(p, t), 0, 1) }`, `g(t^3)` is 1; it printed 0.
  With `nIntegrate(p, 0, 1)` in the function, it is 0.25; it printed `NaN`. This
  also changes a function whose parameter is the variable: with
  `function g(x) { nIntegrate(x^2, 0, 1) }`, `g(2a)` is now the integral of
  `4a^2`, 4/3, as after `let x = 2a`. `g(2)` is still 1/3.

- **`nIntegrate`, `nLimit` and `nd` in a list that a function returns read the
  formula that the call gives to a parameter** (CE-4056). With
  `function g(p) { [nIntegrate(2p, 0, 1) for a in 1..2] }`, both elements of
  `g(t^2)` are 2/3; they were 1. The same holds for a `map` in the function, and
  with `nIntegrate(a*p, 0, 1)` the elements are 1/3 and 2/3; they were `NaN`. A
  list that the function reads and that has its own `p` keeps it: with
  `let w = [nIntegrate(k*p, 0, 1) for k in 1..2]` and
  `function v(p) { (w, p) }`, the list in `v(3t)` is `[0.5,1]`; it was
  `[1.5,3]`. An operator with a written variable no longer reads a name of the
  caller as a parameter: with
  `function g(p, x) { [nIntegrate(u => p*u, 0, 1) for z in 1..1] }`, `g(x^2, 3)`
  is `[NaN]`, as without the list; it was `[4.5]`.

- **`nIntegrate`, `nLimit` and `nd` do not take a function parameter or an index
  around them as their variable when the expression has another name.** With
  `function g(a) { nIntegrate(a*x, 0, 1) }`, the variable is `x` and `g(3)` is
  1.5; the variable was `a`, the first name in sorted order, and `g(3)` was
  `NaN`. `integrate` and `limit` already gave this value. In the same way,
  `sum(nIntegrate(a*x, 0, 1), (a, 1, 2))` is 1.5 and
  `[nIntegrate(a*x, 0, 1) for a in 1..2]` is `[0.5,1]`. A parameter or an index
  that is also written in the point or in a bound is chosen as before:
  `function slope(x) { nd(x^2*y, x) }` is the derivative in `x`. A value that
  was not `NaN` can change: with `let y = 5`,
  `[nIntegrate(k^2*y, 0, 1) for k in 1..2]` is an integral over `y`, `[0.5,2]`;
  it was an integral over `k`. To choose the variable, write it:
  `nIntegrate(x => a*x, 0, 1)`.

- **The code of an `ErrorCode` can be a variable or a computed string**
  (CE-3910). After `let code = "not-positive"`,
  `RuntimeError(ErrorCode(code, 1))` is the error "Not positive: 1"; it was
  "Code: 1". The details after the code are still kept as written: a detail that
  is a local variable gives its name.

- **A symbol used in arithmetic is still accepted at a parameter declared
  `symbol` or `list<symbol>`** (CE-3985). With `function one(x: symbol) { x }`,
  `one(r)` after `r^2` gives `r`; before, the static check reported "expected
  `symbol`, got `number`". The same holds for `dims([r, theta])` with
  `function dims(xs: list<symbol>)`, and for a variable:
  `let c: list<symbol> = [r, theta]` was an error when the program ran. A symbol
  with a value or a declared type, and a constant such as `pi`, are still
  refused.

- **`floor`, `ceil`, `round`, `truncate` and `fract` of a decimal number divided
  by π, or of another constant expression with a decimal number, give a value**
  (CE-3916). `floor(1629.5 / Pi)` is 518, and `floor(Pi^2.5)` is 17; both stayed
  unevaluated. The forms with a step do the same: `floor(1629.5 / Pi, 10)`
  is 510. `%` (`Mod`), `remainder` and `chop` do too: `7.5 % Pi` is `1.2168…`
  and `chop(2.5 / Pi)` is `0.7957…`; both stayed unevaluated.

- **A trailing comma is accepted in a record, object, tuple or function type**
  (CE-3716) and in the arguments of a generic type, as in a dictionary literal:
  `record{id: integer, email: string,}` is `record{id: integer, email: string}`,
  also when the type is written on several lines. It was an error, followed by
  one error for each field. `epsil format` now also formats a protocol member
  whose first parameter is `self` with no type when its parameters are on
  several lines.

- **`Latex(e)` evaluates to a string, so an operator that reads a string accepts
  it directly** (CE-3950). `parse(LatexString(Latex(sin(x))))` and
  `parse(Latex(sin(x)))` are `sin(x)`; they were `nothing`. `length(Latex(x))`
  is 1; it stayed unevaluated. `"f = {Latex(x)}"` is `"f = x"`; the LaTeX had
  quotes around it.

- **`implies`, `nand` and `nor` evaluate the calls in their operands when no
  operand decides the result** (CE-3826). With
  `function lit(k: integer) { symbol("x", k) }`, `implies(lit(1), lit(2))` is
  `Implies(x1, x2)`; it was `Implies(lit(1), lit(2))`. The same holds for `N()`:
  the operands of the result have their numeric values. `and`, `or`, `xor` and
  `equivalent` already gave this form. The operands after one that decides the
  result are still not evaluated. For these three operators, an operand of type
  `any` whose value is not a boolean now gives the `incompatible-type` error, as
  for `xor`, and an absent operand of a `nor` that has no value is written
  `False`.

- **A recursive `replace()` in a canonical expression gives a canonical
  expression, also in a sum, an integral, a block or another operator that holds
  its operands** (CE-3845). The result is the expression with the replacement
  written in. In `\sum_{k=1}^{3} c`, the rule `c → d` with `recursive: true`
  gave a sum that was not canonical. In
  `["Block", ["Declare", "t", "'number'"], ["Assign", "t", "y"], "t"]`, the rule
  `y → 2` gave a block with the value `t`; its value is now 2. The value of
  `["Head", "y"]` with `y → 1 + 1` is `Add`; it was `Integer`. An operand that
  its operator keeps as written stays as written: `Hold(x)` with `x → 1 + 1` is
  `Hold(1 + 1)`. The same holds for a pattern rule of `replaceAll`: in
  `Hold(f(3))`, the rule `_n → _n + 1` for `n = 3` gives `Hold(f(3 + 1))`; it
  gave `Hold(f(4))`. A replaced bound of a sum is not fixed when the bounds were
  numbers: the evaluation of `\sum_{k=1}^{3} k` after `3 → 4` is still an error.

### New Features

- **In Epsil, a type declaration can start with `|` on the line after `=`**
  (CE-3902). `type shape =`, then `| circle(r: number)` and `| empty` on a line
  each, declares the sum type; it gave the error "Expected a type". The same
  holds for a union, as in `type alias id = | integer | string`. `epsil format`
  keeps the first `|`, with each variant on its own line.

- **Compile an isolated numerical Epsil script once and run it with different
  inputs.** The experimental `compileHostProgram` export from
  `@cortex-js/compute-engine/epsil` accepts finite real inputs, runs with
  machine precision and returns a number or boolean. Each run starts with fresh
  local variables. The host can set iteration, recursion and time limits.
  Unsupported scripts decline before execution.

- **JavaScript compiles `listFrom` of a set of integers held in a local**, in
  the default mode and in the `bigint` mode, and of a `union` of `set(…)`
  operands of any size.

- **In the `bigint` mode, a recursive function whose list result has no declared
  type gives a list of integers**, as one with a scalar result gives an integer.
  A quicksort of `xs: list<integer>` compiles with no declared result; it
  declined with "a real value".

### Behavior Changes

- **`*` and an integer power of a matrix with an element that applies an
  undeclared function are the matrix product and the matrix power** (CE-3934),
  as for a matrix of symbols. They were computed entry by entry:
  `[[a(t), 2], [3, 1]]^2` was `[[a(t)^2,4],[9,1]]` and is now
  `[[a(t)^2 + 6,2a(t) + 2],[3a(t) + 3,7]]`, and `[[a(t), 2], [3, 1]] * [1, 2]`
  was `[[a(t),2],[6,2]]` and is now `[a(t) + 4,5]`. The product of each entry is
  `hadamardProduct`.

- **The conversion of an exact quantity can give a fraction where it gave a
  decimal number** (CE-3866), when one unit is a whole multiple of the other.
  `90 s` converted to minutes was `1.5 min` and is now `quantity(3/2, min)`,
  `90 deg` converted to `turn` is `quantity(1/4, turn)`, and
  `unitSimplify(5 J/min)` is `quantity(1/12, W)`. `N()` gives the decimal
  number.

- **A comparison of a list with `nothing` is one boolean** (CE-3918).
  `[1, 2] == nothing` was `[false, false]` and is now `false`, and
  `[1, nothing] == nothing` was `[false, true]` and is now `false`. `!=` gives
  `true` for both. To compare each element, write `map(x => x == nothing, xs)`.

- **A record that holds `NaN` is not equal to itself**, as a list is not
  (CE-3918). `{a: NaN} == {a: NaN}` was `true` and is now `false`.

- **The printed form of a lazy collection ends with `...` only when more
  elements were found** (CE-3998). `Filter(Range(1, ∞), x ↦ x < 5)` has four
  elements and printed as `[1,2,3,4,...]`. The search for a fifth element stops
  at `iterationLimit`, and the collection now prints as written,
  `Filter(Range(1, +oo), (x) => x < 5)`, as it already did on an engine that ran
  an Epsil program. The same holds for `evaluate()` with a `materialization`
  option. `Filter(Range(1, ∞), x ↦ x < 7)` still prints as `[1,2,3,4,5,...]`.

- **Some limits at a point where an absolute value is 0 stay unevaluated**
  (CE-3766). `limit(gamma(x) - 1/x + abs(x), x, 0)` was `-EulerGamma`, and
  `limit(ln(x^2 + abs(x)^3), x, 0)` was `-oo`: both were correct, but the same
  computation gave 1 for `limit(gamma(x)*(abs(x) + x), x, 0)`, which has no
  value (2 from above, 0 from below). It affects the limit of a logarithm, a
  root, a step or a special function that holds such an absolute value.

- **A function mapped over several collections at once refuses a set or a
  dictionary held by a variable of a wider type** (CE-3895), such as
  `collection` or `any`, as `zip` does. With
  `let c: collection<integer> = set(1, 2, 3)`,
  `map((a, b) => a + b, c, [1, 2, 3])` was `[2, 4, 6]`: it paired the elements
  of the set in the order that the set stores them. It is now the
  `incompatible-type` error that `zip(c, [1, 2, 3])` gives. List the collection
  first with `listFrom(c)`. A `map` over `c` alone is not changed.

- **A stored value of a `hold` function with a `bind` parameter reads the
  variable of the caller**, as a stored value of `D` does (CE-3812). With
  `hold same(e, bind v) = e`, after `let x = 5` and `let r = same(x^2, x)`, `r`
  is 25; it was `x^2`.

- **The predicate of `Rule` receives its arguments in the order in which the
  pattern is written** (CE-3808), as documented. In a sum or a product, they
  were in the sorted order of the pattern: with
  `Rule(_k * __v, _k, (k, v) => k == 3)`, `k` was the capture of `__v`, and
  `replaceAll(3b, …)` gave `3b`; it gives 3. A predicate written for the sorted
  order must be changed.

- **The derivatives that two Epsil modules compute in `q` have two symbols**
  (CE-3736), as each module keeps its own names. With
  `export function db() { D(q^2, q) }` in a module, `db() - D(q^2, q)` in
  another module is `-2q + 2q`; it was 0. A function with the body `2q` already
  gave this result. The same holds for `function dx(e) { D(e, q) }` in each of
  two modules, called with the same `q^2`, and for the functions that a host
  defines in two scopes of `ce.createScope()` with the same parent. To use one
  symbol, give it to the function as an argument:
  `function db(v) { D(v^2, v) }`.

- **A union of sets whose elements are stored is a `Set` at any size.** Above
  100 elements in all it stayed a `Union`. A union of more than 100 elements
  with a range or a list still does, and its value is now flat, with its `Set`
  operands joined and its empty operands left out:
  `union(union(1..150, set(200)), set(3))` is `Union(1..150, Set(3, 200))`.

- **`toString()` writes the symbols `True` and `False` without quotes**
  (CE-3645), so that a boolean does not read as a string.
  `ce.box(['Tuple', 'False', 1]).toString()` was `("False", 1)` and is now
  `(False, 1)`; `ce.box('True').toString()` was `"True"` and is now `True`. The
  string `'True'` still prints as `"True"`.

- **A quantity whose magnitude is a fraction prints as a call of `quantity`**
  (CE-3714). `20 degC + 5 deltaF` prints `quantity(205/9, degC)`; it printed
  `205/9 degC`, which an Epsil program reads as 205 divided by `9 degC`. This
  changes `toString()` and `print`; the MathJSON and the LaTeX are the same. A
  quantity with an integer or a decimal magnitude still prints as `2.5 m`.

- **The MathJSON of the value of `Latex(e)` is a string** (CE-3950).
  `["Latex", ["Sin", "x"]]` evaluates to `"'\\sin(x)'"`; it was
  `["LatexString", "'\\sin(x)'"]`. Epsil shows the value as it shows any string,
  with its backslashes and braces escaped; `print` writes the LaTeX itself.

- **`parse` of a symbol with no value stays unevaluated.** `parse(s)` stays
  `Parse(s)` until `s` holds a string; it was `nothing`.

- **An Epsil loop where an expression is expected has its own error code**
  (CE-3900). For `y = for k in 1..3 { k }`, the code is `loop-in-expression`; it
  was `reserved-word`. The same holds for a `while` loop.

- **In MathJSON, a case of a `Match` in a function reads `InvisibleOperator` and
  `Subscript` of a parameter as the rest of the function does** (CE-3898). The
  value of the parameter no longer decides between a product and a call, or
  between an element and a name with a subscript. In a function of `a` applied
  to `5`, the case body `["InvisibleOperator", "a", ["Delimiter", 3]]` is a call
  of `a`, so it is the error `incompatible-type`; it was 15. Applied to
  `[1, 2]`, the case body `["Subscript", "a", 2]` is the symbol `a_2`; it was 2.
  Write `Multiply` for the product and `At` for the element.

### Bug Fixes

- **`takeWhile` on an infinite source gives its finite prefix** (CE-3792).
  `listFrom(takeWhile(1..oo, x => x^2 < 50))` and
  `length(takeWhile(iterate(x => 2x, 1), y => y < 100))` stayed unevaluated, and
  `print(takeWhile(1..oo, x => x^2 < 50))` wrote `[1,2,3,4,5,...]`. They now
  give `[1,2,3,4,5,6,7]`, `6` and `[1,2,3,4,5,6,7]`, and so do `sum`, `max`,
  `mean`, `last`, `reverse`, `sort`, `unique`, `count`, `reduce`, `filter`, `==`
  and the conversions (`setFrom`, `tupleFrom`). Other operations that need every
  element (for example `norm`, `flatten`, `union`, `slice` and a search with no
  match) still leave such a prefix unevaluated: apply `listFrom` to it first. A
  prefix that does not end within `iterationLimit` elements (1024 by default; an
  Epsil program has no such limit) and `maxCollectionSize` elements (10,000 by
  default) stays unevaluated, and so does one whose predicate has an effect or a
  random draw. Elements that grow quickly can make that search long: run it with
  a time limit. `first`, `take`, `find`, an index and the printed form still
  read only the elements that they need.

- **`takeWhile` and `dropWhile` stay unevaluated when the predicate gives a
  result that is not `True` or `False`**, such as a test that the engine leaves
  unevaluated. The run ended there, as for `False`, and the result missed
  elements.

- **A union of more than 100 elements lists its elements in the canonical
  order**, as a smaller one does (CE-3975).
  `listFrom(union(setFrom(51..101), setFrom(1..50)))` gives `[1, 2, …, 101]`; it
  gave `[51, …, 101, 1, …, 50]`. A `for` loop over such a union, and an
  `intersection` that walks a list of more than 100 elements, have the same
  order.

- **A set lists integers above 2^53 in ascending order** when two of them are
  one machine number (CE-3977). `listFrom(set(2^60, 2^60 + 2, 2^60 + 1))` listed
  `2^60 + 2` first.

- **A set that a loop builds one element at a time no longer takes a time that
  explodes above 100 elements.** `s = union(s, set(m))` under `for m in 1..250`
  did not end in 20 seconds; it now takes less than one.

- **`map`, `filter` and `sum` over a list literal read each value of a call that
  gives several** (CE-4019). With `u = x^2 + sin(y) + 3` and
  `function ops(e) { tail(e) }`, `map(w => w * 2, [ops(u)])` now gives
  `[2x^2, 2sin(y), 6]`, as `[tail(u)]` written in the call does; it gave
  `[6sin(y)x^2]`. The same holds for the other operations that read a list
  without evaluating it, for a set, and for `Sum` and `ForAll` with an index
  over the list. A call with no known type, such as a function read from a list
  or a record (`[fs[1](u)]`), is read the same way (CE-4023): each element of
  such a list is evaluated, also when the read needs only the first one.

- **A view of a list literal reads each value of a call that gives several, also
  when another element is an error** (CE-4029). With `u = x^2 + sin(z) + 3`,
  `function ops(e) { tail(e) }` and a function `bad` that returns an error,
  `map(w => w * 2, reverse([ops(u), bad(1)]))` gave `[Error("no"), 6sin(z)x^2]`
  and now gives `[Error("no"), 6, 2sin(z), 2x^2]`. A `dedup` of such a view
  keeps the error as an element. `Reverse` of a list that holds an error is
  typed as a list; it was typed `string`.

- **`map` and `filter` over a `zip` of a list literal read each value of a call
  that gives several** (CE-4027, CE-4025). With `u = x^2 + sin(z) + 3` and
  `function ops(e) { tail(e) }`, `map(w => first(w), zip([ops(u)], [1, 2]))` was
  an `incompatible-type` error; it is now `[x^2, sin(z)]`. The element type of a
  list or set literal with a call typed `collection` is `unknown`, because the
  call can give several values: `[ops(u)][2]` was typed `missing`, although its
  value was right. For the same reason, a tuple literal with such a call is
  typed `tuple`, with no number of components, and
  `map(w => w[1] + 1, [(ops(u), 1)])` is no longer an error.
- **A polynomial operator reads a computed name as a variable** (CE-3978).
  `[polynomialDegree(symbol("x{i}")^3, x1) for i in 1..2]` gives `[3, 0]`; it
  gave `[0, 0]`. The same holds for `coefficientList`, `polynomialRoots`,
  `polynomialGCD`, `discriminant`, `resultant`, `cancel` and `partialFraction`.
  A name that cannot be computed is an error, and a name that reads the index of
  a sum leaves the call unevaluated.

- **`epsil format` and `epsil fix` lay out an `export function` as the same
  function without `export`** (CE-3742).
  `export function perp(v: list<real>) -> list<real> { [-v[2], v[1]] }` stays as
  written; its body became `{[-v[2], v[1]]}`. When the body started with a
  comment, `epsil fix --check` still listed the file after `epsil fix --write`.

- **`DropWhile` stops at the iteration limit when it drops every element of an
  endless range** (CE-3994). `First(DropWhile(Range(1, +oo), x => x > 0))` did
  not end; it now stays unevaluated, as the same read of a `Filter` does. An
  endless range whose first kept element comes after more than
  `ce.iterationLimit` dropped elements stays unevaluated too. A finite
  collection is read to its end.

- **A list literal that spreads `tail(u)` has one element for each operand**
  (CE-4021). `[...tail(u)]` had the length 1; it is now `[x^2, sin(y), 3]`.

- **`rest` of a `rest`, and other views of a view, of a list with an error
  element give a list**, not a set, so repeated elements and the order are kept.

### Performance

- **The series at infinity of a function such as `1/(x + 1)` is faster**
  (CE-3876). `series(1/(x + 1), x, oo, 3)` took about 4 s and now takes less
  than 0.1 s.

- **A derivative, an integral, a limit or a series no longer takes longer when
  the program declares thousands of names** (CE-3883). With 10,000 declared
  names, evaluating `D(x^2, x)` took about 200 µs and now takes about 25 µs, as
  with no declared name.

- **A case of a `match` that runs many times is faster** (CE-3898). The guard
  and the body of a case were prepared again at each use; they are now prepared
  once and used again until a definition that they read changes. In a loop that
  updates three fields of an object in the block of a case, an iteration takes
  about 0.22 ms; it took about 0.51 ms. When the case calls a function that does
  the same work, an iteration takes about 0.17 ms; it took about 0.27 ms. The
  same holds for `Match` in MathJSON.

## 0.232.1 _2026-12-21_

### Resolved Issues

- **In a Document, `callSiteTypes` holds only the calls of the rows without an
  error, and the new `refusedCallSiteTypes` holds the calls that a parameter
  type refuses** (CE-4028). With `q` stated `tuple<real, real>` in `s(q) = 2q`,
  the row `A = s((1, 2))` and the refused row `g(x) = s(x)` with `x` stated
  `number`, `callSiteTypes` of `s` is `tuple<real, real>` and
  `refusedCallSiteTypes` is `number`. In 0.232.0, `callSiteTypes` was the union
  of the two. The valid calls of a row that is an error are in neither field.

## 0.232.0 _2026-12-21_

### Behavior Changes

- **An Epsil program cannot change the standard library.** A function, a
  variable or a parameter with the name of a library function (`Add`, `List`,
  `Sin`) is reached only where the program writes that name. The operators, the
  literals, `std::` names, LaTeX and the computations of the library keep the
  library definition: after `function Add(a, b) { a * b }`, `Add(2, 3)` is 6,
  `2 + 3` is 5, `mean([1, 2, 3])` is 2 and `D(x^2 + x, x)` is `2x + 1`. Before,
  `+` called the function of the program, and these gave 6, an error and `3x^2`.

  A program that defined `Add` or `Multiply` to give `+` or `*` a meaning for
  its own types must call functions instead (`add(u, v)`). A definition made
  with the JavaScript API (`ce.declare()`, `ce.assign()`), and one with a name
  of one letter (`D`, `N`), still replaces the library definition.

  In the MathJSON of a value (`value.json`), the program's own binding of a
  library name is the name followed by `ʹ` (U+02B9): the `List` of
  `(List) => [List, 1]` is `Listʹ`. Epsil text, LaTeX and messages show the name
  as the program writes it.

- **A temperature in `degC` or `degF` is read in kelvin when it is multiplied or
  divided by a plain number, and when it is negated**, as it was already with
  another quantity. A weighted mean has one value on every scale:
  `1/2 * 20 degC + 1/2 * 30 degC` is 298.15 K (before, 571.3 K), and `-(5 degC)`
  is -278.15 K whether it is written `-t`, `-1 * t` or in a variable.

  `2 * 100 degC` is now 746.3 K, not `200 degC`, and `x * 1 degC` no longer
  attaches a unit: write `quantity(x, degC)`. To scale the number of degrees,
  write `quantity(2 * quantityMagnitude(t), degC)`. A negative number of kelvins
  in a sum of temperatures is a subtracted temperature: `20 K + quantity(-5, K)`
  is `15 deltaK`, as `20 K - 5 K` is, and `quantity(-5, K) + 10 deltaK` is an
  error. `abs(-3 degC)` is 270.15 K, not `3 degC`. A temperature in `K` times a
  dimensionless quantity stays in kelvin: `5 K * 50 percent` is `5/2 K`.

- **A program that defines a function with a library name compiles** where the
  same program with another name does.

### Resolved Issues

- **In a Document, `callSiteTypes` reports a call that a stated parameter type
  refuses** (CE-4026). With `q` stated `number` in `s(q) = 2q`, the formula or
  the value row `s((1, 2))` now gives `tuple<real, real>`, as `s(C)` with
  `C = (1, 2)` does; it gave `undefined`. The call is still an error. A row with
  any other error still gives no type.

- **A matrix row keeps its empty last entry** (CE-3964).
  `\begin{bmatrix}1&\\3&4\end{bmatrix}` has the rows `[1, Nothing]` and
  `[3, 4]`; the first row was `[1]`. A row of empty entries (`&\\`) has one
  `Nothing` for each entry, and was an empty row. A `&` after the last column
  that has an entry still adds no column: `1&2&\\3&4&` has two columns.
  `parser.parseTabular()`, for custom environments, follows the same rule.

## 0.231.2 _2026-12-21_

### New Features

- **JavaScript compiles more readers of a range with no end.** `any`, `all` and
  `indexWhere` with a predicate compile, as a loop that stops at the element
  that decides: `indexWhere(filter(1..oo, isPrime), p => p > 20)` gives 9.

- **JavaScript compiles `IsHappy`, `IsPerfect`, `IsAbundant`, `IsPerfectPower`,
  `IsSquareFree`, `IsOctahedral` and `IsCenteredSquare`**, in the default mode
  and in the `bigint` mode, where they are exact at any size. In the default
  mode an operand beyond the safe integer range throws a `RangeError`, as for
  `IsSquare`.

- **A pipe of a value whose type is a union of lists compiles** when its stage
  is used in the same way for each: after `let m = n` with an `n` of no stated
  type, `integerDigits(m) |> _^2 |> sum` compiles. With this and `isHappy`,
  `rosetta/happy-numbers` of the Epsil corpus compiles in the `bigint` mode.

- **JavaScript compiles a set of integers held in a local**, in the default mode
  and in the `bigint` mode. `set(…)` of integers (also `set()`), `union` of such
  sets, `in` and `not in` for an integer, and `length` compile, and a loop can
  rewrite the local: `seen = union(seen, set(m))` under `while m not in seen`.
  `exercism/sieve` of the Epsil corpus now compiles in both modes.
  `listFrom(set(3, 1, 2))` gives `[1, 2, 3]`; `listFrom` of a local set declines
  (CE-3975), and so do a set with an element that is not an integer, a tested
  value whose type is not `integer` (state the type of a parameter:
  `n: integer`), and the other set operations.

### Behavior Changes

- **A pipe of a value whose type is a union has the type of the `Map`, the
  `Filter` or the call that every member of the union selects.** With `W`
  declared `list<integer> | list<list<any>>`, `W |> _^2` has a list type; it had
  the type `unknown`. Its value is the same.

- **`IsPerfectPower` of a large integer ends.** `IsPerfectPower(2^1024)` is
  `True`; the search of the root did not end, and a time limit did not stop it.

- **Above machine precision, a machine float is always compared by its binary
  value** (CE-3904). In 0.231.1 this held only beside an exact number: beside a
  float, a machine float was read as its printed digits. The machine float
  `0.1`, such as an endpoint of `N(enclosure(…))`, was equal to the literal
  `0.1` and is now greater, as it is greater than `1/10`; this also holds in a
  tuple, a list or an enclosure. With `h` the upper endpoint of
  `N(enclosure(14/15))`, `14/15 in enclosure(h, 1)` is `false`. A decimal
  literal and a JavaScript number given to the engine are still read as written:
  `0.1` is equal to `1/10`.

### Bug Fixes

- **A function accepts an enclosure or a measurement that may be `NaN`**
  (CE-3906). In a program that also defines
  `function point(a) { enclosure(a, a) }`, `sin(enclosure(1, 2) / 2)` was
  refused with "Expected `complex | quantity`, got `enclosure | nan`"; it now
  gives `Enclosure(sin(1/2), sin(1))`. The same holds for the other numeric
  functions (`cos`, `abs`, `gamma`, `floor`, …), as it did for a number that may
  be `NaN`. The type of `Sin(x)` with `x` declared `enclosure | nan` is
  `enclosure | nan`.

- **`Conjugate`, `BaseForm` and `Remainder` of a symbol declared `enclosure`
  have a type.** Reading the type threw `Maximum call stack size exceeded`.

- **A protocol property read in a function body has its declared type**
  (CE-3890). With `protocol P { readonly primal: real }` and a type `node` that
  conforms to it in the same program, the static check of
  `function f(y: node) { g((1, y.primal)) }` reported "expected
  `tuple<integer, real>`, got `tuple<integer, error>`", and on a record type
  "`primal` is not a field"; both are now accepted. A property of the wrong type
  is now reported with its type: "expected `string`, got `real`". A call of a
  protocol function in a function body is no longer refused with
  `protocol-implementation-missing` when another type conforms to the protocol
  in an earlier program.

- **A call selects its clause between two types declared with `type` that have
  the same definition** (CE-3892). With `type box = tuple<a: real, b: real>`,
  `type node = tuple<id: integer, val: real>` and a clause of `kind` for each,
  `(kind(box(1, 2)), kind(node(1, 2)))` gives `("box", "node")`; before, both
  calls stayed unevaluated. The same holds for a clause on a type and a clause
  on its definition (`box` and `tuple<a: real, b: real>`). `about(kind)` no
  longer reports that such clauses overlap.

- **A list of free symbols is accepted at a parameter declared `list<symbol>`**
  (CE-3926). With `function dims(xs: list<symbol>)`, `dims([r, theta])` gives 2;
  before, the static check reported "Expected `list<symbol>`, got `vector<2>`".
  A list of another length than a `vector<symbol^2>` parameter, or with an
  element that is not a symbol, is still refused. A symbol that the program uses
  in arithmetic first (`r^2`) is typed `number` and is still refused at `symbol`
  and in a list at `list<symbol>` (CE-3985).

- **At machine precision, an endpoint of a numeric enclosure compares correctly
  with an exact number** (CE-3973). The lower endpoint `0.9333333333333332` of
  `N(enclosure(14/15))` was greater than `14/15` and is now less. At machine
  precision, a machine float and another number are compared as two machine
  floats. So the exact number `1/3` is equal to the float nearest to it, and is
  no longer also less than it. At machine precision, `1/3 > 0.333333333333333`
  (15 digits) was `false` and is now `true`.

- **`isLess(NaN)` and the other order methods given the JavaScript `NaN` return
  `undefined`.** They threw `Maximum call stack size exceeded`.

- The opt-in standalone Epsil compiler distinguishes characters from strings in
  type tests and protocol dispatch, honors defaults for empty collections in
  `first` and `last`, and declines unsupported call signatures and uncertain
  operand order before execution (CE-4012).
- The opt-in standalone Epsil compiler preserves tuple and list output,
  broadcasts string interpolation over lists, and declines discarded calls that
  can return an unreported error through a direct call chain (CE-3988, CE-3990).

## 0.231.1 _2026-12-21_

### New Features

- **Compiled JavaScript reads more of a range with no end.** `drop` and
  `dropWhile` of a range that ends at `oo` compile, and so do a span
  (`S[lo..hi]`) and a local that holds the list, in the default mode and in the
  `bigint` mode: `first(drop(filter(1..oo, isPrime), 3))` gives 7,
  `filter(1..oo, isPrime)[3..6]` gives `[5, 7, 11, 13]`, and after
  `let primes = filter(1..oo, isPrime)`, `primes[10]` gives 29. A `takeWhile` of
  such a range compiles under an operator that reads every element (`sum`,
  `product`, `reduce`, `length`, `listFrom`, `last`, `max`, `min`), also through
  a `map` or a `filter`: `sum(takeWhile(filter(1..oo, isPrime), p => p < 100))`
  gives 1060. Under any other read a `takeWhile` of a range with no end
  declines, and so do a span with no end (`S[3..]`) and a local that is assigned
  twice.

- Default JavaScript compilation accepts the Soundex example. A character can
  supply a dictionary key or change case, and a loop can append strings to a
  list that starts with a string.

- **JavaScript can return a fitted vector function.** A direct call to a factory
  such as `standardScaler` or `minMaxScaler` can return a native function from
  `run()`. Each call keeps its own numeric values. These functions run locally
  and cannot be loaded from stored code.
- JavaScript can build text by prepending characters and strings to an empty
  list and joining it. A local table can allocate a fresh array of bounded
  integers for each row. The longest common subsequence and sequence alignment
  examples use these forms.

### Behavior Changes

- `Element(EmptySet, PowerSet(Set(1, 2)))` now returns `True`, consistent with
  the empty subset already included when enumerating a power set.

- Default JavaScript compilation accepts a final `if` whose failure arm returns
  `RuntimeError` with a literal string. Selecting that arm throws with the given
  message. A caller that needs the error as a value still declines.

- Default JavaScript compilation now accepts the Householder QR and least
  squares examples with a matrix input of run-time size. Two range indices, as
  in `R[1..n, 1..n]`, select a submatrix. An absent row in this result becomes
  an empty row, as in a map of row reads.
- JavaScript can compile inverse iteration when a local holds the LU factors and
  a pattern extracts the solution vector from a tagged sum.

- **The derivative of a name with no value and no declared shape has the type
  `number | tuple`** (CE-3862). `D(x, t)` for an undeclared `x`, also `\dot{x}`
  and `\frac{d}{dt}x`, had the type `number`; so did a name declared `any` or
  `expression`. An equation or a comparison of it is still `boolean`, and its
  value is still `0`.

- **`IntegerString` with a length keeps the sign of a negative integer**
  (CE-3864), as its reference says. The digits of |n| are padded or cut to the
  length, and the minus sign comes before them; the length does not count the
  sign. `IntegerString(-5, 10, 2)` was `"05"` and is now `"-05"`, and
  `IntegerString(-42, 10, 5)` was `"00042"` and is now `"-00042"`. Compiled code
  and the Epsil runtime give the same text. For the digits with no sign, write
  `IntegerString(Abs(n), base, length)`.

### Performance

- **In `mode: 'bigint'`, a test of a remainder against 0 calls no helper.**
  `Mod(n, 3) == 0` and `Mod(n, 3) != 0`, with a constant divisor other than 0,
  compile to the `%` of JavaScript (`(n % 3n) === 0n`), and so does the `Mod` of
  a dividend that the code knows to be `>= 0` by a constant divisor `> 0`. A
  compiled sum of 1,000,000 such tests took 16 ms to 17.5 ms and now takes about
  13 ms.

- Compiled JavaScript can update a private matrix in place in loops such as the
  Cholesky factorization. The input and earlier values saved by the program stay
  unchanged.

### Resolved Issues

- **Epsil: a string stage of a pipe that interpolates the topic is not reported
  as a unit stage.** `42 |> "value: {_}"` printed `value: 42` and also got the
  error `invalid-pipe-unit`. The check now uses the rule of the pipe itself for
  a free `_`, so `42 |> "{(x => _)(0)}"` is accepted too, and `q |> "{u}"`,
  which interpolates a name and not the topic, is still the error.

- **Epsil: `q |> N` does not warn.** The warning `function-named-unit` said that
  `|> N` calls the function `N` and suggested the unit `"N"`. Numeric evaluation
  is what `|> N` is written for, so `N` no longer gets the warning; `|> min` and
  the other functions named like a unit still do.

- **Under `N`, `Element`, `NotElement` and `DecimalString` do not evaluate an
  operand a second time beside an effect.** To decide exactly, these operators
  read an exact operand again after the approximation. With `x` set to `0`,
  `Element(x, Block(Assign(x, 2), Enclosure(0, 1))).N()` was `False`: the second
  reading of `x` saw `2`. It is now `True`. With `x` set to `1/3`,
  `DecimalString(x, Block(Assign(x, 2), 2)).N()` was `"2.00"` and is now
  `"0.33"`. An operand is read again only when no operand has an effect, or when
  it reads no variable (a number, `Pi`, a library function of those).

- **An enclosure whose exact endpoints are in the other order than their doubles
  is read in the order of the exact values.** `Math.PI` is below π, so
  `Enclosure(3.141592653589793, Pi)` is a valid enclosure. `EnclosureLower` of
  it gave `3.1415926535897927` and is now `3.141592653589793`, and
  `Element(100, Enclosure(3.141592653589793, Pi))` stayed unevaluated and is now
  `False`.

- **`EnclosureLower`, `EnclosureUpper`, `EnclosureMidpoint` and `EnclosureWidth`
  give a type error for an operand that is neither a number nor an enclosure.**
  `EnclosureWidth(s)` with `s` holding the string `"ab"` stayed unevaluated. An
  operand with no value or of unknown type still stays unevaluated.

- **Above machine precision, a machine double is compared with an exact number
  by its binary value** (CE-3904). This holds in `=`, `<`, `>`, in the methods
  `isEqual`, `isLess` and `isGreater`, and in `Max`, `Min` and `Sort`; it also
  holds when the double is the value of a symbol or of an expression such as
  `EnclosureUpper(X)`. The upper endpoint of `N(Enclosure(14/15))`, taken out by
  `match` or `EnclosureUpper`, is the double above 14/15, and `hi >= 14/15` is
  now `True`. It was `False`: the endpoint was read as its shortest decimal
  `0.9333333333333333`, which is below 14/15. The lower endpoint of
  `N(Enclosure(3π))` is now less than `3π`, though it prints as
  `9.42477796076938`, and the endpoints of `N(Enclosure(1/10))` now differ by
  exactly `2^-56` under `==`. Against a float, a machine double is still read as
  its printed digits, so it equals the literal of those digits. At machine
  precision, a float literal is still the decimal it spells: `0.1 = 1/10` is
  `True`.

- **A call qualified with a module name reaches the module's function when the
  function has the name of a library operator** (CE-3958). With a module `V`
  that exports its own `Add` for a `vec` type, `V::Add(u, u)` called the library
  `Add` and was a type error, while `V::plus(u, u)`, whose body is `a + b`, gave
  `vec(2, 4)`. Both now give `vec(2, 4)`.

- **`std::Name(...xs)` with a spread argument calls the library function inside
  a program function of the same name** (CE-3960). With
  `function Sin(...xs) { std::Sin(...xs) }`, `sin(1.0)` was the error "Recursion
  limit exceeded": after the spread was expanded, the call was bound again by
  name and found the program's `Sin`. It now gives `0.841470984807896…`. The
  same holds for `Add` and for named parameters before the rest, as in
  `function Add(a, b, ...xs) { std::Add(a, b, ...xs) }`.

- **The derivative of a library function stays unevaluated when a user function
  of the same name is defined** (CE-3881). With a `Zeta(x)` made before the
  program defines `Zeta := t ↦ t²`, `D(Zeta(x), x)` evaluated to the derivative
  of the user function: `4` at `x = 2`. The engine has no closed form for the
  derivative of `Zeta`, `Factorial`, `HurwitzZeta` and about a hundred other
  library functions, so the `D` now stays as written, and so does a `Limit`
  whose value would hold such a derivative. Derivatives that the library
  computes with other functions (`Gamma`, `BesselJ`, `Erf`) still use the
  library definitions.

- **The derivative of an undeclared name is a valid argument at a point
  parameter** (CE-3862). With `f` and `s` declared on
  `broadcastable<tuple<number, number, number>>` and `p` not declared,
  `["Equal", ["f", "p"], ["s", "p", ["D", "p", "u"]]]` was an
  `incompatible-type` error at `D(p, u)`, and `["s", "p", ["D", "p", "u"]]` too;
  both are valid, in each order of the operands. The type of `D(p, u)` for a
  name `p` of type `unknown` is `number | tuple`, not `number`. A number at a
  point parameter is still an error.

- **A numeric integral from `-oo` to `oo` of an integrand that oscillates on
  both tails is accurate** (CE-3776). `NIntegrate`, `Integrate(…).N()` and
  compiled code integrate such an integrand on each half of the real line as
  they do on a half line. `NIntegrate(x => cos(x)/(x^2 + 1), -oo, oo)` gave
  `1.1557239`; it now gives `1.1557273497909213` (`π/e`).
  `NIntegrate(x => sin(x)/x, -oo, oo)` gave `21` and now gives
  `3.141592653589792`, and `NIntegrate(x => cos(x^2), -oo, oo)` gave `-14213387`
  and now gives `1.2533141373155015`.

- **`RSolve` solves a recurrence with a subtraction** (CE-3784).
  `rSolve([a(n+2) == 4*a(n+1) - 4*a(n), a(0) == 1, a(1) == 4], a, n)` gave the
  error "Not canonical"; it now gives `[a(n) == n * 2^n + 2^n]`. A value of the
  index in the program is no longer read: after `let n = 3`,
  `rSolve([a(n+1) == 2*a(n), a(0) == 3], a, n)` gave `[a(n) == 3]`; it now gives
  `[a(n) == 3 * 2^n]`.

- **`simplify` moves a square root to the denominator when its radicand is a
  factor of the denominator** (CE-3768). `√(a·t)/(a·t²)` is now `1/(t·√(a·t))`,
  and `√(a·t)/(a·t)` is `1/√(a·t)`. A term of a sum gets the same rewrite, so
  `simplify(sqrt(a*t)/(a*t^2) - 1/(t*sqrt(a*t)))` and
  `simplify(sqrt(x)/x - 1/sqrt(x))` are now `0`; they stayed as written.

- **A sum whose float terms cancel no longer ends with `+ 0`** (CE-3738). The
  determinant of
  `[[-0.4 sin(a) - 0.3 sin(a + b), -0.3 sin(a + b)], [0.4 cos(a) + 0.3 cos(a + b), 0.3 cos(a + b)]]`
  was `0.12 sin(a + b) cos(a) - 0.12 sin(a) cos(a + b) + 0`, also after
  `simplify`; the `+ 0` is now left out. The float `0` of like terms that cancel
  is left out when another term of the sum has a float coefficient. Beside exact
  terms only it stays (`0.5x - 0.5x + y` is `y + 0.0`), and beside a number or a
  constant it is added to it: `0.5x - 0.5x + 1` is `1.0` and `0.5x - 0.5x + 2π`
  is `6.283…`, where `evaluate()` gave the sums `0.0 + 1` and `0.0 + 2π`.

## 0.231.0 _2026-12-21_

### New Features

- **Compiled JavaScript searches a range with no end.** `find`, `first`, the
  element at an index (`[i]`) and the first elements (`take`, `[..m]`) of a
  range that ends at `oo`, also under `map`, `filter` and a comprehension,
  compile in the default mode and in the `bigint` mode.
  `find(map(triangle, 1..oo), t => sigma0(t) > 100)`, `(1..oo)[isHarshad][..20]`
  and `filter(1..oo, isPrime)[10]` declined; they now run as loops that stop at
  the element found. A search that finds no element does not end, as in the
  interpreter, and a time limit stops it. Every other read of such a range
  (`sum`, `length`, `last`, `takeWhile`) still declines. In the `bigint` mode
  `Take`, `At` and `First` of an `Iterate` compile too:
  `take(iterate(x => 2 * x, 1), 70)` gives the 70 powers of 2, exactly.

- **JavaScript compiles recursive functions that return lists of a declared sum
  type.** A parser returning `list<node>` can build nested syntax trees, return
  an empty list or clear a partial list on an error.

- **JavaScript can replace a numeric matrix cell.** Both `ReplaceAt(A, i, j, x)`
  and a local update such as `G[i, j] = x` keep the other cells intact. Negative
  indices count from the end of each axis.

- **JavaScript can compile numeric approximation of more vectors.** The heat
  equation example can use `N(sin(pi * x))` when the compiler proves the grid
  produces a flat list of real numbers.

- **JavaScript can replace and swap numeric matrix rows.** A swap such as
  `(M[i], M[j]) := (M[j], M[i])` reads both rows before writing either. The
  linear algebra application's Bareiss determinant now compiles.

- **JavaScript can discard either member of a numeric pair in a comprehension.**
  An indexed clause can bind a pair from `[xs[i]]` when the preceding clause
  visits `1..length(xs)`. The compression example uses both forms to build
  symbol intervals.

- **JavaScript compiles the full LU factorization example.** Cell writes and row
  swaps preserve a matrix's common width through loops. A result record can hold
  numeric rows alongside a permutation and a sign.

- **JavaScript keeps numeric rows together at untyped parameters.** The linear
  algebra examples for triangular substitution, Cholesky, row reduction and
  Gauss-Jordan inversion compile as written with a matrix input. The LU solver
  also compiles with a permuted right-hand side and returns either the solution
  vector or the singular column. `Diagonal` can read numeric table fields, so
  the determinant helper can use the upper triangular factor. The same helpers
  can take fixed-size matrices. For a fixed row count, a loop can read rows up
  to a helper’s constant result.

- **JavaScript can compile sets of average ranks.** The statistics application's
  Mann-Whitney test can count tied ranks and gives U = 6.5 for its two samples.

- **JavaScript compiles text transformations in Epsil pipes.** A stage such as
  `s |> stringReplace(_, "&", "&amp;")` takes the piped text in its first slot
  and literal options after it.

- **JavaScript compiles assignments to Epsil locals that hold a declared sum.**
  A branch or loop can replace one syntax tree with another. Declare the local
  with the sum type when the constructor can change.

- **JavaScript can slice strings by grapheme cluster.** `Take`, `Drop`, `Rest`
  and `Most` return text when given a string. Negative counts select or remove
  characters from the end.

- **JavaScript compiles literal alternatives in Epsil `match` cases.** A case
  such as `"!" | "-"` shares one body. An explicit base in
  `numberFrom(text, 10)` also lets the compiler prove that a parsed numeral fits
  an integer field, as in Monkey's syntax tree.

- **The `bigint` compile mode compiles lists of lists of integers whose rows
  have a length known at run time.** A comprehension or a `Map` whose element is
  a list of a run-time length, an input of type `list<list<integer>>` or
  `matrix<integer>`, `IdentityMatrix(n)`, `ZeroMatrix(n)`, `Chunk(L, k)` and
  `Partition(L, n)` compile where they declined, with every element, length,
  count and index a `bigint`. With `m: integer`, Pascal's triangle
  `[[binomial(n, k) for k in 0..n] for n in 0..m]` at `m = 4` gives
  `[[1n], [1n, 1n], [1n, 2n, 1n], [1n, 3n, 3n, 1n], [1n, 4n, 6n, 4n, 1n]]`, and
  its row sums at `m = 70` are exact up to `2^70`. Of a `matrix<integer>` input,
  `Transpose`, `MatrixMultiply`, `Trace`, `Determinant`, `MatrixPower` and the
  operations on the elements compile; two lengths that must agree are compared
  at run time and throw a `RangeError`. A row of reals, `Inverse`,
  `LinearSolve`, `Norm` and the numeric kernels still decline.

- **A JavaScript result can be a string or flat list that may be missing.** When
  a direct call returns a value on one branch and `missing` on the other,
  JavaScript can return `undefined` for the missing branch.

- **JavaScript can assign a helper’s numeric tuple to several Epsil locals at
  once.** In the default mode, `(n, j) := readCount(cs, j, 1)` calls the helper
  once with the old position and assigns both results.

- **JavaScript can invert a fixed Huffman codebook.** A dictionary comprehension
  over `keys(codes)` compiles in the default mode when the source and output
  keys are known at compile time. Decimal digit strings in the safe integer
  range can supply integer symbols through `numberFrom`.

- **JavaScript can build a declared list of strings in a loop.** Start with
  `let lines: list<string> = []` and append strings with a spread. The Monkey
  disassembler can format integer offsets and operands this way.

- **JavaScript compiles more indexed string reads.** A maze can read a row of a
  literal grid after checking both bounds. A comprehension can collect indexed
  text for a single join or a second indexed read. Compiled code keeps
  `StringCompare` and `StringJoin` inside the branch guarding their inputs.

- **`MatrixRank`, `Kernel` and `RowReduce` compute over the integers modulo a
  prime.** With the option `{modulus: p}`, the rank, the reduced row echelon
  form and a basis of the null space are computed over GF(p), with entries from
  0 to `p - 1`: `matrixRank([[1, 2], [3, 4]], {modulus: 2})` is `1`, where the
  rank over the rationals is `2`. Over GF(2), the kernel of the parity-check
  matrix of the Hamming(7,4) code is a basis of its 4-dimensional code. A
  modulus that is not a prime, or an unknown option, is an `unexpected-argument`
  error. A float or symbolic entry, or a rational whose denominator is a
  multiple of `p`, leaves the call unevaluated.

- **`BitCount(n)` (Epsil `bitCount`) gives the number of 1 bits of an integer**,
  its population count, exact at any size: `bitCount(13)` is `3`. A negative
  integer gives the count of `bitNot(n)`, as `bitLength` does, so `bitCount(-8)`
  is `3`. It compiles to JavaScript in the default and the `bigint` modes.

- **`Counts(xs)` (Epsil `counts`) gives a dictionary from each distinct element
  of a finite collection to the number of times it occurs**:
  `counts(["a", "b", "a", "c", "a"])` is `{"a": 3, "b": 1, "c": 1}`. The keys
  are those of `groupBy`: an element that is not a string is keyed by its text.
  `tally` still gives the pair of lists.

- **`DecimalString(x, digits)` (Epsil `decimalString`) writes a real number with
  exactly `digits` digits after the decimal point**, as `%.3f` does:
  `decimalString(3.14159, 3)` is `"3.142"`. A tie rounds as `round` does, from
  the decimal digits of a float (`decimalString(1.005, 2)` is `"1.01"`), and an
  exact rational is rounded from its exact value. A value that rounds to zero
  has no sign: `decimalString(-0.0004, 3)` is `"0.000"`.

- **Epsil: a unit written as a string after a pipe converts a quantity.**
  `q |> "min"` is `unitConvert(q, "min")`, with the same value, errors and type,
  unit aliases included (`1 h |> "second"` is `3600 s`). It is the way to write
  a unit whose name is also a library function: with `let q = 90 s`,
  `q |> "min"` gives `1.5 min`, while `q |> min` calls the function `min` and
  gives `90 s`. The new warning `function-named-unit` reports such a call and
  suggests the string, `epsil fix` writes `unitConvert(t, min)` and
  `unitConvert(t, "min")` as `t |> "min"`, and an interpolated string as a stage
  (`q |> "{u}"`) is the error `invalid-pipe-unit`.

- **Six functions read and combine enclosures.** `EnclosureLower(X)` and
  `EnclosureUpper(X)` give the endpoints of an enclosure, `EnclosureWidth(X)` an
  upper bound of its width, `EnclosureMidpoint(X)` a point inside it, and
  `EnclosureHull(X, Y)` and `EnclosureIntersection(X, Y)` the smallest enclosure
  that holds both and their common part (Epsil `enclosureLower`,
  `enclosureUpper`, `enclosureWidth`, `enclosureMidpoint`, `enclosureHull`,
  `enclosureIntersection`). With `X = enclosure(1, 2)`, `enclosureWidth(X)` is
  `1`, `enclosureMidpoint(X)` is `3/2`, and `enclosureHull(X, enclosure(3, 4))`
  is `Enclosure(1, 4)`. Two enclosures with no common point intersect to `NaN`.
  A real number is read as a point enclosure, and under `N` an exact operand is
  rounded outward from its exact value: `N(enclosureUpper(pi))` is
  `3.1415926535897936`, the double above π. `x in X` and `x not in X` test a
  real number against an enclosure: `1.5 in X` is `true`. The functions are not
  compiled.

- **`epsil fix` reads the modules that a program imports.** It reads them
  without running them, for the names they export, the types of those names and
  their `hold function`s. A program with `from "./m.epsil" import all` now gets
  the unit and `quantity` rewrites, which were skipped for such a program:
  `unitConvert(d, cm)` becomes `d |> cm` unless a module exports the name `cm`,
  `unitConvert` or `quantity`. The command and the code actions of the VS Code
  extension do this for a file; from standard input no module is read and such a
  program is left as before. For a host, `fixEpsil()` takes the new options
  `moduleExports` and `resolveImport`, and the new function
  `epsilModuleExports(ce, host, { url })` gives the exported names of a module.

### Performance

- **Compiled JavaScript makes one list for a comprehension with a condition, and
  compares a list with its reverse in one loop.**
  `[k for k in 1..n if isOdd(k)]` no longer copies the list of the elements it
  kept, and `ds == reverse(ds)` no longer computes the smaller of the length and
  itself before its loop. Both hold in the default mode and in `mode: 'bigint'`.

### Behavior Changes

- **A numeric limit `0` of a function that is very large near the start of the
  extrapolation now has no value** (CE-3577).
  `limit((x) => 1e300 / x, Infinity)` and `limit((x) => 2 ** 1000 * x, 0)` from
  `@cortex-js/compute-engine/numerics` gave `0`; they now give `NaN`. Within the
  60 steps of the extrapolation, the rounding error of each sample is larger
  than the tolerance of the estimate, so the samples cannot tell `0` from `1`
  (`1 + 2 ** 1000 * x` gave `0` too).

- **A function mapped over several collections at once refuses a dictionary or a
  set, as `zip` does** (CE-3697). `map(f, xs, ys)` pairs the elements by
  position, and a dictionary or a set has no positions. With
  `let d = {a: 1, b: 6, e: 8}`, `take(map((k, v) => v, d, d), 1)` gave `[]`,
  with no error. Now `map` with two or more collections gives the
  `incompatible-type` error that `zip(d, [1, 2, 3])` gives ("Expected
  `indexed_collection`, got `dictionary<number>`") when one of them is a
  dictionary, a record or a set. Before, `map((k, v) => v, d, d)` gave the list
  of the entries, and `map((a, b) => a, set(1, 2, 3), [1, 2, 3])` gave the
  elements of the set in the order that it stores them. List such a collection
  first with `listFrom(…)`. A `map` over one dictionary or one set is not
  changed. A set held by a variable of type `collection` is not refused yet
  (CE-3895).
- **More reads by position of a function mapped over a dictionary or a set are
  an error** (CE-3843). With `let d = {a: 1, b: 6, e: 8}`,
  `startsWith(map((e) => e[2], d), [1])` was `True`,
  `rangeOf(map((e) => e[2], d), [6])` was `[2]`, and
  `take(join(map((e) => e[2], d), map((e) => e[2], d)), 2)` was `[1, 6]`. Now
  `startsWith`, `endsWith`, `containsSequence`, `rangeOf`, `indexOf`,
  `indexWhere` and `randomSample` of such a `map`, and a read by position of a
  `join` or a `dedup` of it, give the `incompatible-type` error that
  `take(map((e) => e[2], d), 1)` gives. So does a set held by a variable of type
  `collection<integer>`: `startsWith(c, [3])` with
  `let c: collection<integer> = set(3, 1, 5)` was `False`, from the order in
  which the set stores its elements. A view over the call of a function that
  returns such a `map` gives the error also inside another call: with
  `function g(x) { map((e) => e[2], x) }`, `length(rest(g(d)))` is the error,
  where it was `length(rest(g(d)))`, unevaluated. List the collection first with
  `listFrom(…)`.
- **Epsil: the printing of a finite view that asks for more elements than exist
  does not end again** (CE-3853). In 0.230.3 and 0.230.4,
  `print(take(filter(1..oo, x => x < 5), 6))` printed
  `Take(Filter(1..oo, (x) => x < 5), 6)`; now, as before 0.230.3, it looks for a
  fifth element and does not end. A collection that is known to be finite is
  read with no bound, so that `print(take(filter(1..oo, x => x > 2000), 3))`
  prints its elements. Use a time budget to stop such a program.

### Resolved Issues

- **A function that a bound of an integral calls reads a global variable with
  the name of an integration variable** (CE-3657). With `x := 5` and
  `g := t ↦ x`,
  `Integrate(Function(1, x, y), Limits(x, 0, [1, 2]), Limits(y, 0, g(0)))` gave
  `[1/2, 2]`; it now gives `[5, 10]`. With the bound `x + g(0)`, it gave
  `[1, 4]` and now gives `[11/2, 12]`, under `evaluate()` and `N()`. A call in
  the integrand still reads `x` as the variable. A call whose argument holds the
  integration variable, such as the bound `h(x)` with `h := t ↦ x + t`, is not
  fixed (CE-3917).

- **A temperature reading in `degC` or `degF` multiplied or divided by a
  quantity with a dimensionless unit stays a reading** (CE-3836). The
  dimensionless quantity is a plain number: `100 degC * 50 percent` is `50 degC`
  (was `5000 degC⋅percent`), and `100 degC / (50 percent)` is `200 degC`. With
  `t = 100 degC * 50 percent`, `t * 2 J/K` is `646.3 J`, the value for the
  reading 323.15 K (was `10000 J⋅percent`, which is `100 J`). A level such as
  `dB` is not a plain number and is unchanged.

- **`LinearRegression`, `PolynomialFit`, `Covariance`, `PopulationCovariance`
  and `Correlation` take data that holds an exact constant** (CE-3780).
  `linearRegression([1, 2, 3], [ln(2), ln(3), ln(5)])` gave the error
  "Unexpected argument"; it now gives the exact
  `(1/3 (4 ln(2) + ln(3) - 2 ln(5)), (ln(5) - ln(2))/2)`, and `N()` gives
  `(0.21744…, 0.45815…)`. `covariance([0, 1], [0, pi])` is `pi/2`. Not fixed: a
  fit with such a constant as an x value stays unevaluated, because its exact
  coefficients are too large to use;
  `N(polynomialFit([erfInv(1/5), 1, 2, 3], [1, 2, 3, 5], 2))` gives its value.

- **`findRoot` takes one parameter spec written as a tuple** (CE-3764).
  `findRoot(x^2 - 2, (x, 1))` stayed unevaluated, although the signature accepts
  a tuple; it now gives the same record as `findRoot(x^2 - 2, [(x, 1)])`, with
  `x` ≈ `1.41421356`. A tuple is one spec, so `(x, 1, 0, 2)` sets bounds, and
  `(x, y)` is a malformed spec (an error), not two parameters. `FindFit` reads
  its parameter operand the same way.

- **A quantity whose magnitude mixes a decimal number and a constant has an
  order** (CE-3710). The magnitude of `quantity(2.5 / pi, m)` stays `2.5 / pi`,
  and its comparisons stayed unevaluated: `quantity(2.5 / pi, m) < 1 m` gave
  itself, and `sort([quantity(2.5 / pi, m), 0.5 m, 2 m])` stayed unevaluated.
  The numeric value of the magnitude now decides: the first gives `true` and the
  second gives `[0.5 m, 2.5 / pi m, 2 m]`. `Max`, `Min` and the comparison of a
  dimensionless quantity with such a number (`30 deg < 2.5 / pi`) are decided
  too. Two such values that are equal to about 16 digits
  (`quantity(2.5 / pi, m)` and `quantity(250 / pi, cm)`) still have no order:
  their comparison stays unevaluated.

- **A bound of an integral reads the global value of a symbol with the name of
  the variable of its limit** (CE-3655). The bounds of a limit are outside the
  scope of its variable. With `x := 5`,
  `Integrate(Function(1, x), Limits(Nothing, 0, x))` gave `x` with `evaluate()`,
  and `Integrate(Function(1, x, y), Limits(x, 0, x), Limits(y, 0, 1))` stayed
  unevaluated with `N()`. Both now give `5`.

- **A multiple integral of a list of constants whose outer limit names no
  variable gives numbers** (CE-3653).
  `Integrate(Function([1, 2], x, y), Limits(Nothing, 0, 1), Limits(y, 0, x))`
  gave `[x, 2x]` with `evaluate()` and two unevaluated integrals with `N()`. It
  now gives `[1/2, 1]` and `[0.5, 1]`. Each element of the list is integrated
  over the variable `x` that the outer limit binds. The same integral of the
  tuple `(1, 2)` gave `(x, 2x)` and now gives `(1/2, 1)`.

- **A numeric limit at infinity no longer hides a small oscillation of a longer
  period** (CE-3649). With `j = (x) => (Math.floor(x / 16) % 2 === 0 ? 1 : -1)`,
  `limit((x) => 1 + 1e-5 * j(x) + x ** -0.25, Infinity)` from
  `@cortex-js/compute-engine/numerics` gave `1.00001`, but the function
  oscillates and has no limit. It now gives `NaN`. The test of the oscillation,
  at about 2^18.5, 2^32 and 2^48, now also compares the values at x, x + s/2,
  x + s and x + 2s for the steps s = 4, 8, 16, … up to |x|/4096. It sees a jump
  of a period that is a power of 2 up to 2^36, and most jumps of other periods.
  An oscillation of a longer period can still be hidden. A sample of this test
  with no finite value no longer lets an oscillation pass it.

- **A numeric limit that is small next to the first samples is no longer `0`**
  (CE-3577). `limit((x) => 1 + 2 ** 60 / x, Infinity)` from
  `@cortex-js/compute-engine/numerics` gave `0`: at x = 1, 8, 64, … the rounding
  removes the `1` from the samples. It now gives `1`, and
  `limit((x) => 1e20 * x + 1, 0)` gives `1`. The extrapolation now counts the
  rounding error of its samples, and starts closer to the target when that error
  is larger than the tolerance of the estimate. When no start within the 60
  steps of the extrapolation is close enough
  (`limit((x) => 1 + 2 ** 1000 * x, 0)`), the limit has no value (`NaN`).

- **Epsil: `print` of the first elements of a filtered infinite range prints the
  elements again** (CE-3853). In 0.230.3,
  `print(take(filter(1..oo, x => x > 2000), 3))` printed
  `Take(Filter(1..oo, (x) => 2000 < x), 3)` and its value was the `Print` call,
  unevaluated; it now prints `[2001,2002,2003]` and its value is `nothing`, as
  before 0.230.3. The bound of a preview on an engine with no iteration limit
  (1024 rejected elements in a row) no longer applies to a collection that is
  known to be finite, such as a `take(…, n)`, and
  `evaluate({ materialization: true })` of such a collection gives its elements
  also with `ce.iterationLimit = 0`. A `print` whose preview stops at the bound
  now gives `nothing`:
  `print(join(take(filter(1..oo, x => x > 2000), 3), 1..oo))` prints the `Join`
  as written. A `flatMap` of a finite collection whose function gives a range of
  positive integers is now known to be finite:
  `print(filter(flatMap([1, 2, 3], x => 1..2000), k => k > 1999))` prints
  `[2000,2000,2000]`, where it printed the `filter` as written.
- **Epsil: the value of a comprehension whose clause reads an earlier index,
  over an infinite collection, prints** (CE-3847). The value of
  `[p + q for p in 1..oo, q in 1..p]` or `[j for i in 1..3, j in i..oo]` now
  prints as written; before, the printing did not end, also with `toString()`
  after the program. The preview and the listing of the value read the count and
  the finiteness of the comprehension, and these walked every element, with no
  iteration limit. On an engine with no iteration limit, these walks now stop
  after `maxCollectionSize` iterations (10000) in a preview or a listing, and
  the comprehension then prints as written. A comprehension with fewer elements
  still prints its elements (`[d for n in 1..400, d in divisors(n)]`), and
  outside a preview its count and its finiteness (`length(…)`, `sum(…)`) still
  walk every element. In the count walk of such a comprehension, an element
  whose later clauses give no element now counts as an iteration, as an element
  that a guard rejects does. On an engine with an iteration limit, the count of
  `[q for p in 1..oo, q in 1..p - x]` (`x` with no value) did not end; it is now
  not known.

- **A comprehension whose elements are lists prints its elements** (CE-3726).
  With `g` a function that gives a list, `print([g(i) for i in 1..2])` printed
  `Comprehension(g(i), Element(i, 1..2))`, and so did `toString()`. The
  comprehension `[plus(self[i], other[i]) for i in 1..length(self)]` of a
  conditional conformance printed the same way for a list of lists. They now
  print the list of the elements, `[[11],[22]]`. A body that calls a function
  with a side effect still prints as written.
- **An element read by position from a filtered dictionary is the entry again**
  (CE-3841). With `let d = {a: 1, b: 6, e: 8}`, `filter(d, (e) => e[2] > 1)[1]`
  gave the error "expected `dictionary | indexed_collection | tuple`, got
  `dictionary<number>`" in 0.230.3 and 0.230.4. It gives `("b", 6)` again, and
  `[-1]` gives `("e", 8)`. The read of a `dedup` of a dictionary, of a `join` of
  dictionaries, and of a filter of a dictionary held by a variable of type `any`
  or `collection` gives the entry too. A read by position of a `map` over a
  dictionary is still the error, and so are `first` and `last` of a filtered
  dictionary, as `first(d)` is.
- **The membership of a tuple in a set of tuples is `false` when the tuple is
  not in the set.** With `R = set((1, 2), (2, 3))`, `(2, 1) in R` stayed
  `Element((2, 1), Set((1, 2), (2, 3)))`, and `not in` and `contains` stayed
  unevaluated too. Two tuples are now compared element by element, as two lists
  are: `(2, 1) in R` is `false`, and
  `forAll(x in set(1, 2), (x, 1) in set((1, 1), (2, 2)))` is `false`. A tuple is
  not equal to a list or to a number: `(1, 2) in set([1, 2])` is `false`. The
  membership of a tuple that holds a name with no value, `(x, 2) in R`, still
  stays unevaluated.

- **`x is P` and `conforms(x, "P")` answer when `x` holds the value of `map`, of
  `filter` or of a comprehension.** With `type list<T> is Plus where T is Plus`
  and `type integer is Plus`, `let a = map(x => x + 1, [1, 2])` gave `a is Plus`
  as `Conforms(a, "Plus")`. A finite lazy collection is now listed for the test,
  so that the type of its elements is exact: `a is Plus` is `true`, and
  `map(x => x / 2, [1, 2]) is Plus` is `false`. A range conforms when its type
  `range` or its list conforms. A collection that is infinite, longer than
  `ce.maxCollectionSize` or of a length with no known bound (a `zip`) is not
  listed, and the test stays unevaluated unless the type `range` of a range
  conforms.

- **A `Map` over a dictionary no longer prints with fewer elements than it
  has.** With `d = {a: 1, b: 6, e: 8}`, `map((e) => 1, d)` printed as `Set(1)`,
  although its length is 3 and its list is `[1,1,1]`. A collection without
  positions that is not a set, and that gives an element more than once, now
  keeps its lazy form when it is printed or materialized
  (`evaluate({ materialization: true })`): `Map((e) => 1, d)`. A `Map` over a
  set is still a set: `Map(x ↦ 1, Set(1, 2, 3))` is `Set(1)`.

- **The integral of a function that calls a user function named like a library
  operator is correct.** With
  `ce.assign("Add", ce.parse("(a, b) \\mapsto a b"))` and
  `g := t ↦ Add(t^2, t)`, the integral of `g(x)` was
  `-x^3/6 + x·x^Add(2, 1)/Add(2, 1)`, and its integral from 0 to 1 was `0.3333`.
  They are now `x^4/4` and `0.25`: the integral is the integral of the body of
  `g`, as for a direct call of the user `Add`. The series of `g(x)` is still a
  call of the user `Add` (CE-3889) (CE-3879).

- **A recursive `hold` function with the `scope` effect is accepted.** In Epsil,
  `hold function noted(u, v) scope { count = count + 1; if count < 3 { noted(u, v) } else { u } }`
  was refused with "incompatible clause effects": the call of `noted` to itself
  counted as a call with any effect, and `print(noted(x^2, x), count)` printed
  `noted(x^2, x) 0`. It now prints `x^2 3`, as the same function with no `hold`
  does. Two `hold` functions that call each other are also accepted. A body that
  writes a variable outside the function is still refused when the function
  states `pure`. A recursive `hold` function that states no effects is now pure
  when its body is: `function h(x) pure { r(x, 2) }` with
  `hold function r(u, n) { if n > 0 { r(u, n - 1) } else { u } }` was refused
  with "Expected `pure effects`, got `any effects`", and `h(3)` is now `3`.

- **A derivative, an integral, a limit or a series uses the library operators
  after a program defines its own function with the name of one.** With a user
  `Add := (a, b) ↦ a b`, `∫ sin(x)² dx` of an integral made before the
  definition was `x/2 − sin(2·Add(x, 0))/4`, which calls the user `Add` and is
  0.35 at x = 0.7; it is now `x/2 − sin(2x)/4`, 0.1036. `∫₀¹ sin(x)² dx` was 1/2
  and is now `1/2 − sin(2)/4`, and `D(x^3 + x, x)` of a sum made before the
  definition stayed unevaluated and is now `3x² + 1`. A call of the user `Add`
  that the operand holds, also in the body of a function that it calls, still
  calls the user function; the integral of such a function can still give a
  wrong value.

- **A call of the library `D`, `Series` or `Integrate` with respect to the
  parameter of a function gives its value at the argument when a user definition
  shadows the name of the operator.** With a variable `D` that holds the
  function `t ↦ 2t`,
  `["Apply", ["Function", ["Apply", ["Module", "D"], ["Power", "i", 2], "i"], "i"], 3]`
  gives `6`; it gave `["Multiply", 2, "i"]`. The same holds for a qualified
  `Series` or `Integrate` under a user `Series` or `Integrate`, and for a
  document row `D` that holds a function.

- **A type variable that appears only as the argument of a declared generic type
  is a use of the variable.** With `type box<T> = tuple<items: list<T>>`,
  `function first(b: box<T>) -> T where T { b.items[1] }` is accepted, and
  `first(box([3]))` gives `3`; it gave the error `unsolvable-type-variable`
  ("The type variable `T` occurs only in the result of its signature"). The
  members of a conformance can also write `self: box<T>`, with a `where` clause
  (`type box<T> is Sized where T is Sized`) or without one
  (`type box<T> is Sized`), where they gave the same error or
  ``Unknown type `T` ``.

- **A `hold` function with a `bind` parameter and the `scope` effect, and the
  partial application of a function with an effect, give their value.** With
  `let count = 0` and
  `hold function noted(u, bind v) scope { count = count + 1; D(u, v) }`,
  `print(noted(x^2, x), count)` prints `2x 1`; it gave the error "A
  function-literal signature marker must be a plain signature …". With
  `function f(a, b) scope { c = c + 1; a + b }`, `f(1)(2)` gives `3`, where it
  gave the same error.

- **`epsil check` reports a `function` whose body has an effect that the
  function does not allow.** With `function uniform(g: Stream) state -> real`,
  `function bad(g: Stream) pure -> real { uniform(g) }` passed the check, and
  only the run gave the error "expected `pure effects`, got `state effects`".
  The check now gives this error at the definition, and so do the editor and
  `checkEpsil()`. The same holds for a function with no effect specifier that
  changes a variable outside it (`scope-not-declared`), and for a clause whose
  effects exceed the effects of the function (`incompatible-clause-effects`).
  This covers a `function` statement at the top level of the program. A body
  that writes a constant (`function f() scope { c[1] = 5; 0 }` with
  `const c = 1..3`) gives only the error `constant-assignment`, not a second
  error about its effects, when the body keeps its effects without that write.
  `executeEpsil()` reports these errors as `static-type-error` diagnostics, in
  place of `runtime-error`, and `compileEpsil()` gives the result `invalid`, in
  place of `declined`, for such a program.

- **A function defined in a block or in a function body keeps the effects that
  it declares.** In `do { function bad() pure -> real { random() }; bad() }`,
  and in the same definition in a function body, the call gave a random number,
  and neither the check nor the run gave an error. The definition is now refused
  with the error of a top-level definition, "expected `pure effects`, got
  `random effects`", which `epsil check`, the editor, `checkEpsil()` and
  `executeEpsil()` report at the definition. A definition that states no effects
  is not checked, so that a local function can still change a variable of its
  block.

- **JavaScript declines `for k in keys(xs)` when `xs` holds a list of
  dictionaries.** The loop used to visit the fields of the element type.

- **`epsil format` and `epsil fix` accept a program that reads `#line`,
  `#column`, `#date` or `#time`.** A program with `#line` below lines that the
  formatting joins, such as a list written on two lines, was refused with "the
  formatted text does not parse to the same program". A program with `#time` was
  refused when a second passed while it was formatted, so `epsil fix --check`
  failed from time to time on a file that was already formatted. The formatter
  compares these pragmas as written, also inside a string (`"at {#time}"`).
  After formatting, `#line` and `#column` give the position in the formatted
  text. `parseEpsil` has the option `pragmasAsWritten` for this comparison
  (CE-3868).
- **An Epsil function literal that calls a generic function is accepted where a
  function type is expected.** With `function sq(x: T) -> T where T is Ring`,
  `apply(d => sq(d), 3)` against `apply(f: (d2) -> d2, …)` gave the error
  "expected `(d2) -> d2`, got `(d: d2) any -> unknown`" before the program ran,
  although the program computed the value. The check now reads the effects of
  the call from the body of `sq`, as it does for a function that is not generic.
  A literal that calls a generic function with an effect is still refused where
  a pure function is expected, and the error now names that effect (CE-3728).

- **Epsil warns when the guard of a `match` case, or the predicate of a `Rule`,
  calls a function that does not exist.** In `a^q if isInteger(q) => …` and in
  `Rule(_x^_n, _x, (x, n) => isInteger(n))` the library has no `isInteger`, so
  the test is never `true`: the case is never selected and the rule never
  replaces anything. `epsil check` and the run now give the warning
  `undecided-condition` there, as for the condition of an `if`, with the close
  library name when there is one.

- **A parameter or a variable declared `value` accepts a value of a nominal
  type.** After `type meters = real`, `function g(x: value) { x }` gives
  `meters(3)` for `g(meters(3))`, and `let x: value = meters(3)` stores it; they
  gave an `incompatible-type` error. A nominal type whose definition is a value
  type is now a subtype of `value` and `expression`. It is still not a subtype
  of its definition: `meters` is not a `real` (CE-3637).

- **A parameter `dictionary<real>` accepts a dictionary with a `NaN` or an
  absent value, as a parameter `record{y: real}` does.** With
  `f(d: dictionary<real>) = 1` and `let L = [1]`, `f({y: L[5]})`, `f({y: NaN})`
  and `f({y: missing})` give `1`; they gave an `incompatible-type` error. The
  other values are still checked: `f({y: NaN, z: "a"})` is an error (CE-3641).

- **An assignment to a local of a generic nominal type is checked before the
  program runs, at the assignment.** With `type opt<T> = T | boolean`, the local
  `let found = opt(false)` has the type `opt<never>`, and `found = opt(x)` with
  an integer `x` is an `assignment-type-mismatch` error at that line. Before,
  the error came only when the program ran: inside a function, at the call of
  the function, with a note about `If`. Declare the type to accept the value:
  `let found: opt<integer> = opt(false)` (CE-3724). An error of a value whose
  type is known only when the program runs, inside a function, is still reported
  at the call (CE-3861).

- **The Epsil pragmas `#date` and `#time` give a string** (CE-3830).
  `print(#time)` now prints the time, for example `11:53:04`; it gave the error
  "Invalid symbol `invalid-first-char`". `#url` and `#filename` also give a
  string; they gave a symbol.

- **`epsil fix` writes a power with a negative exponent tight** (CE-3778).
  `2^-4` stays `2^-4`, and `x ^ -k` becomes `x^-k`; the formatter wrote
  `2 ^ -4`. The same applies to `**` and `..` (`0..-1`) and to a prefix `!`. `^`
  keeps its spaces after a postfix operator (`n! ^ 2`).

- **Epsil no longer warns about a numeric comment after a `print` statement.**
  `print(f(3)) // 9` gave the warning `floor-division-comment`, which is for a
  `//` that looks like a floor division (`let q = 7 // 2`). A comment after a
  statement that is one whole call of `print` gives the expected output, so it
  is not reported. A program that defines its own `print` keeps the warning.

- **`epsil fix` gives the same result from run to run on a program with `#time`,
  `#date` or `#line`.** It compared two readings of the program made at
  different times, so a rewrite such as `unitConvert(t, min)` to `t |> "min"`
  was made in some runs only, and a rewrite that changed the number of lines
  before a `#line` was never made.

- **`epsil fix` keeps a call that an imported module gives another meaning.**
  For a file whose modules it can read: `unitConvert(d, cm)` stays when the
  module exports `const d: real = 2`, where the pipe is the error
  `unitless-pipe`; a program that imports a module with a `hold function` is
  left as written by the unit, `quantity`, loop and pipe rules, because such a
  function receives its arguments as written; and `Range(1, 5)` stays when a
  module of an `import all` exports a function `Range`, or cannot be read.

## 0.230.4 _2026-12-20_

### New Features

- **`epsil fix` writes a `quantity` call with a number as a quantity literal.**
  `quantity(0.25, "L/(mol*s)")` becomes `0.25 L/(mol*s)`, and
  `quantity(12e-6, "1/K")` becomes `12e-6 K^-1`. The literal is in parentheses
  where it would take what follows into its unit: `quantity(2, m)^2` becomes
  `(2 m)^2`. The call stays when its magnitude or its unit is computed
  (`quantity(k, min)`). `epsilIdioms()` lists the rewrite for the editor.

- **`epsil fix` keeps a `unitConvert` call that is the operand of `head` or
  `tail`.** `head(unitConvert(3 m, cm))` stays, where it became
  `head(3 m |> cm)`, which is `Pipe` and no longer `UnitConvert`.

- **JavaScript can search for an indexed text element.** `IndexOf` can look up a
  value read by `At`, `First` or `Last`, directly or in a helper. A function
  taking a list of characters can also search for its elements in an alphabet
  without joining the list.

- **JavaScript can initialize and index Epsil object fields containing lists of
  named tuples.** Monkey's parser can now start with the tokens returned by its
  lexer and read the current and next token.

### Improvements

- **Symbolic calculus and equation solving read stored formulas.** A single name
  supplies its value. Ordinary function arguments also supply their values
  inside compound formulas. With `p = x²`, `D(p, x)` gives `2x` and `D(2p, x)`
  keeps `p` symbolic and gives `0`. With `f(p) = D(p, x)`, `f((x, x²))` gives
  `(1, 2x)`. A bound variable keeps its name even when assigned, including in
  `Solve(x, x)` (CE-3850).

- **JavaScript can count occurrences of a number in a list.** `Count(votes, 4)`
  gives 2 for `votes = [1, 4, 4]`. A function as the second argument still
  counts the elements that satisfy it.
- **JavaScript can search a sorted copy of a numeric input.** The statistics
  application's `ranks` function now gives tied observations their average rank,
  for example `[2.5, 1, 2.5]` for `[2, 1, 2]`.
- **JavaScript can compile numerical approximations of matrices with dimensions
  supplied at run time.** For example, `N(IdentityMatrix(n))` gives
  `[[1, 0], [0, 1]]` at `n = 2`.

### Behavior Changes

- **A negated temperature reading keeps its meaning in a variable** (CE-3834).
  With `t = 5 degC`, the value of `-t` is now `Negate(5 degC)`, the negated
  temperature, and not the reading `-5 degC`. So `let u = -t` gives the same
  results as `-t`: `20 degC + u` is `15 deltaK` (it was `561.3 K`), and
  `u * 2 J/K` is `-556.3 J` (it was `536.3 J`). A number still scales the number
  of degrees: `-2 * t` is the reading `-10 degC`, as `x * 1 degC` is `x degC`.
  The literal `-5 degC` is still a reading below zero; the negation is written
  `-(5 degC)` in text, Epsil and LaTeX, so that it parses back to the negation.
  `convert(u, K)` is `-278.15 K`. A reading in `K` is not changed. As with
  `-t + 3 deltaK`, `u + 3 deltaK` is now an `incompatible-type` error.

### Resolved Issues

- **The coefficients of a `Series` result are simplified** (CE-3772).
  `series(π * cot(π * z) / z^2, z, 0, 2)` now gives
  `z^(-3) - π^2/(3z) - π^4 z/45 + BigO(z^3)`; it gave products such as
  `π * π * π * (-1/π^2)` as written. `series(sin(π * x), x, 0, 5)` gives
  `π x - π^3 x^3/6 + …`, not `π x - 1/6 π π π x^3 + …`. A coefficient that calls
  a function defined by the host stays as it is.

- **A temperature change computed from a formula is a difference** (CE-3708).
  With `cp = 4200 J/(kg*deltaK)`, `q = 352.8 kW` and `m = 1 kg/s`, the change
  `q / (m * cp)` is in `deltaK⋅kW⋅s/J`. `150 degC - q / (m * cp)` now gives
  `66 degC`; it gave `339.15 deltaK`, because the compound unit was read as a
  reading in kelvin. A compound unit with the dimension of a temperature that
  holds `deltaK` or `deltaF` is a difference, and `unitSimplify` gives it in
  `deltaK` (`84 deltaK`). A compound unit with no `deltaK` or `deltaF`, such as
  `K⋅kW⋅s/J`, is still a reading in kelvin.

- **A spread of a set in a call is an `incompatible-type` error** (CE-3832). In
  Epsil, `union(...set(set(1, 2), set(3)))` stayed `Union(Spread(…))` with no
  diagnostic. A call spreads only a tuple or a list, so a set, a dictionary, a
  boolean or a constant such as `pi` is now the error, as a number already was.
  Write `union(...listFrom(s))` to spread a set.

- **The name of an operator equals itself** (CE-3818). In Epsil,
  `head(Hold(2 + 3 * 4)) == Hold` is now `true`; it was `false`, although `===`
  gave `true`. `Equal` asked the equality handler of the operator also for its
  name, and that handler compares calls only. The same defect made
  `["Equal", "List", "List"]`, and the same with `Set`, `Tuple` and `Interval`,
  give `False`, and `["Equal", "Measurement", "Measurement"]` overflowed the
  stack.

- **`NIntegrate`, `NLimit` and `ND` read the formula that `Evaluate` gives**
  (CE-3806). With `F = exp(-t)` assigned after the call was written (as in an
  Epsil program), `nIntegrate(evaluate(F), 0, 1)` now gives 0.6321205588285578,
  the integral of `exp(-t)`; it gave 0.5, because `F` was taken as the variable
  of integration. The variable is now chosen from the value of the request:
  `nIntegrate(evaluate(F * t), 0, 1)` gives 0.2642411176571154, where it gave
  `NaN`, and `nLimit(evaluate(F), 0)` gives 1, where it gave 0. `ReleaseHold`
  works in the same way. The type of an `ND` whose function holds such a request
  is `number | tuple | list<number>`, because the formula can be a list.
  Compiled code declines such a call.

- **`Map` over the operands of an expression gives one element for each
  operand** (CE-3804). With `u = x^2 + sin(y) + 3`, the Epsil
  `map(w => w * 2, [tail(u)])` now gives `[2x^2, 2sin(y), 6]`, where it gave
  `[6sin(y)x^2]`. `filter`, `sum` and the other operations that read a list
  without evaluating it read the operands of `[tail(u)]` too. `tail` of an Epsil
  chain such as `x^2 + sin(y) + 3` now gives its three terms, where it gave
  `x^2 + sin(y)` and `3`.

### Performance

- **Compiled JavaScript searches a `map` or a `filter` without making its
  list.** `find(map(f, xs), p)` and `find(filter(xs, q), p)` are one loop that
  stops at the element found: `find(map(a => a * a, 1..1000000), x => x > 100)`
  went from 1.5 ms to 0.002 ms, and from 44 ms to 0.002 ms in the `bigint`
  compile mode. A search or a reducer of a `map` whose callback calls a
  recursive function no longer makes the list first, so a search calls the
  function up to the element that decides only, as the interpreter does: with a
  recursive `fib`, `find(map(fib, 1..27), x => x > 100)` went from 6.1 ms to
  0.005 ms. The element of a position of a `filter`, `filter(xs, p)[k]` with a
  constant or an integer `k`, is a loop that stops at the `k`-th element kept,
  from the end for a negative `k`: `filter(1..1000000, c => c % 3 == 0)[5]` went
  from 3.1 ms to 0.001 ms. In the `bigint` mode, `last` of a `filter` whose
  predicate has a remainder or a quotient scans from the end too, and gives the
  interpreter's value where the predicate has no value at an earlier element:
  `last(filter(-3..3, a => 12 % a == 0))` is `3n`, where it was `NaN`.

- **Compiled JavaScript stops a `takeWhile` at the first element that fails its
  predicate.** `takeWhile` of numbers reads its list once, so a `map` that it
  reads is not made, and `sum`, `product`, `length` or `reduce` of it is one
  loop that stops there and makes no list:
  `sum(takeWhile(map(a => a * a, 1..1000000), x => x < 100))` went from 1.5 ms
  to 0.001 ms, and from 40 ms to 0.002 ms in the `bigint` compile mode. With a
  recursive `fib`, `sum(takeWhile(map(fib, 1..27), x => x < 100))` went from 5.6
  ms to 0.006 ms: `fib` is called up to the first element that fails only, as
  the interpreter does. A `filter` is also joined with a reducer whose predicate
  is a library function that can fail (`isEven`), so the Project Euler 2 program
  `takeWhile(map(fibonacci, 1..100), f => f <= 4000000) |> isEven |> sum` is one
  loop.

## 0.230.3 _2026-12-20_

### New Features

- **`epsil fix` writes a unit conversion as a pipe.** `unitConvert(d, km)`
  becomes `d |> km`, and `unitConvert(v, "m/s")` becomes `v |> m/s`. The call
  stays where the pipe would not read the same unit: a unit with the name of a
  library function (`min`, `N`) or of a name that the program defines around the
  call, a computed unit, a string with a number in it (`"1/s"`), and a program
  that imports every name of a module. It also stays where the pipe would need
  parentheses, and where its operand is known to be a plain number, for which
  the pipe is the error `unitless-pipe`. `epsilIdioms()` lists the rewrite for
  the editor.

- **`epsil format` keeps a compound unit written tight after a pipe**, as in a
  quantity: `36 km/h |> m/s` stays, where it became `36 km/h |> m / s`.

- **JavaScript can pass a character to a comparison helper.** An Epsil pattern
  matcher can pass an indexed character to a recursive helper that uses it only
  for text equality or inequality.

- **The Monkey lexer now compiles to JavaScript.** Text searches accept captured
  character lists. A lexer can join an indexed range of text and use a character
  from the input in a search or interpolation.

- **JavaScript can return Epsil object fields in a named tuple.** Monkey can
  compile a parsed tree and return its instructions, constants and errors
  together. Each list captures the contents at the field read.

- **JavaScript can test membership in strings and flat text lists.** Epsil's
  `in` compares a whole grapheme cluster in a string or a whole element in a
  list. `IndexOf` also searches lists of characters.

- **JavaScript can grow declared lists of Epsil sum values and named tuples.**
  An empty list can collect different constructors of one non-generic sum in a
  loop. Named tuples can have string and integer fields with at least one
  string.

- **JavaScript can construct nested Epsil objects.** A new parent can hold a
  fresh child or share one with another object. Constructors can also initialize
  a `list<string>` field with `[]`.

### Behavior Changes

- **Taking characters from a reversed string keeps combining marks.**
  `Take(Reverse("\u0301ab"), 2)` gives `"ba\u0301"` again. Counting the
  characters before the accent joined the `a` gave `"ba"` after CE-3790.

- **Compiled derivatives with large closed forms.** A compiled derivative can
  now have up to 100,000 nodes; it was limited to 10,000. For example, a curve
  made of 29 Bézier pieces has a derivative of about 22,600 nodes. It now
  compiles to its exact derivative instead of being declined. The same limit
  applies to the closed forms of `PDF`, `CDF` and `Limit`, and to the constants
  folded at compile time.
- **Computed symbols read a numeric definition once** (CE-3837). When `n`
  computes a number, `Symbol(n)` used to run its definition twice and return the
  second result. It now gives the first result, as `n` does.
- **A computed name stays symbolic throughout a formula's `evaluate` request**
  (CE-3839). With `x = 5` and `nm = "x"`, `D(evaluate(symbol(nm)^2), x)` now
  gives `2x` where it gave `0`. An ordinary `evaluate(x^2)` still gives 25.

- **Epsil: a formula operator stays unevaluated while its formula keeps a
  `Symbol` call that computes its name** (CE-3671), also where the value was
  right. Such a call stays in the formula when it is in a sum or a product whose
  bounds are not integer literals, a table, a block, a function that the formula
  calls, or an operator other than arithmetic, lists, comparisons and logic.
  Compute the formula first with `evaluate(…)`.
- **Epsil: a symbol whose name the program computes gives its value** (CE-3669),
  as the name written out does. After `let x = 5` and `let nm = "x"`,
  `symbol(nm) + 1` is `6`, where it was `x + 1`, and after `let x1 = 3`,
  `[symbol("x{k}") + 1 for k in 1..2]` is `[4, x2 + 1]`. The MathJSON
  `["Symbol", "n"]` evaluates to the value of `n` when that value is not a
  string, where it was `n`. In the formula of `D`, `integrate`, `limit`,
  `solve`, `series` or `jacobianMatrix`, the symbol stays a symbol, also as a
  coefficient and in an `evaluate(…)` of the formula: with `x = 5`,
  `D(symbol(nm)^2, x)` is `2x`, and so is `D(evaluate(symbol(nm))^2, x)`. A
  spread list of variables (`solve(eqs, ...[symbol("x{k}") for k in 1..2])`)
  holds the symbols.
- **Taking, dropping or reversing the elements of a function mapped over a
  dictionary is an error, as it is for the dictionary** (CE-3631). With
  `let d = {a: 1, b: 6, e: 8}`, `take(map((e) => e, d), 1)` gave `[]`. Now
  `take`, `drop`, `rest`, `most`, `slice`, `reverse`, `rotateLeft`,
  `rotateRight`, `zip` and a read by position (`m[1]`, `first(m)`) of a `map` or
  a `filter` over a dictionary give the `incompatible-type` error that
  `take(d, 1)` gives. Some of these inputs gave a value before:
  `zip(map((e) => e[2], d), [1, 2, 3])` was `[(1, 1),(6, 2),(8, 3)]`, and
  `filter(d, (e) => e[2] > 1)[1]` was `("b", 6)` (the read of a filter, a
  `dedup` or a `join` of dictionaries gives the entry again in the next release,
  CE-3841). Over a set held by a variable of type `collection`, they gave
  elements in the order that the set stores them, and they give the error now
  too. List the entries first with `listFrom(…)` to read them in their order.

### Resolved Issues

- **Epsil: the value of a filter of an infinite collection prints** (CE-3796).
  The value of `filter(positiveIntegers, x => x < 5)`,
  `filter(1..oo, x => x < 5)` or `[p for p in 1..oo if p < 5]` now prints as
  written (`Filter(positiveIntegers, (x) => x < 5)`); before, the printing did
  not end. An Epsil program removes the iteration limit of its engine, and the
  display preview looked for a fifth element that does not exist. A preview
  (`toString()`, or `evaluate()` with a number or a `[head, tail]` pair as
  `materialization`) of a collection that is not known to be finite, or that
  reads one, now stops, when the engine has no iteration limit, after 1024
  elements in a row that a `Filter` or a comprehension guard rejects, or that a
  walk that removes duplicates (a `Dedup`, a set made with `Join`, `Append` or
  `Map`) drops, when that view is not known to be finite. It then shows the
  collection as written. The walk of a finite collection, a loop, and the
  default maximum of `FixedPoint` keep the absence of a limit. A filter that
  keeps enough elements shows its first elements, as before
  (`Set(1, 2, 3, 4, 5, ...)`). A filter of an infinite collection whose first
  kept element comes after more than 1024 rejected ones now shows as written
  too: `filter(1..oo, x => x > 2000)` printed `[2001,2002,...]`.
- **Epsil: a unit after a pipe is not checked as a function or a quotient.** A
  program with `heat / capacity |> K` in a function and `total |> K/W` in
  another statement gave the static error
  ``expected `number`, got `function` at `K` ``, with both values right. The
  static check read the first stage as the call `K(…)` and the second as the
  quotient of two numbers.
- **A function that moves a list of points compiles with its inferred result
  declared** (CE-3032). `m(P) = P + s(P)·(1, 0.3n)`, called at a list of points,
  has the result type `list<any | list<any | list<any> | tuple> | tuple>`.
  Declared with that type, it declined in `strict` JavaScript with "the result
  of `m` is not a scalar". The `any` arm makes the result as open as
  `list<any>`, so the body settles it: a list of points, equal to the
  interpreter's value.

- **The first elements of a filtered infinite collection have a count**
  (CE-3790). In Epsil, after
  `let t = take([p for p in 1..oo if isPrime(p)], 3)`, `t == [2, 3, 5]` is
  `true`, where it stayed unevaluated (so `isTrue(…)` was `false`).
  `Take(Filter(Range(1, ∞), IsPrime), 3)` has the count 3, and `Count` and
  `Last` of it give `3` and `5`. The count is found by a walk that stops at the
  `n`-th element. It stays unknown when the source has an effect, when `n` is
  more than `maxCollectionSize`, and when the walk stops at the iteration limit
  (a filter that keeps no element).
- **The derivative of a point-valued symbol has the type of a point** (CE-3848).
  With `q` declared `tuple<number, number, number>`, `["D", "q", "u"]` has the
  type `tuple<number, number, number>`, where it was `number`; its value is
  still `(0, 0, 0)`. A function `p ↦ D(p, u)` whose parameter is a point, or a
  `broadcastable` point, now has a point result. With `q` declared
  `broadcastable<tuple<number, number, number>>` (a point or an array of
  points), the derivative stays unevaluated, where it was the scalar `0`, a zero
  for neither.
- **A rule applied to a symbol or a number gives a canonical result** (CE-3627),
  as the same rule applied to a call does. After
  `ce.parse('x').replace({ match: 'x', replace: ['Pair', 1, ['Add', 1, 1]] })`
  the result is `["Tuple", 1, 2]`, where it was `["Pair", 1, ["Add", 1, 1]]`,
  and
  `ce.parse('-3').replace({ match: ['Negate', '_a'], replace: ['Add', '_a', 1] })`
  is `4`, where it was `["Add", 3, 1]`. The same holds for a rule that matches
  the structural form of a number: `√2` with `Sqrt(_a) → _a + 1` is `3`. A
  replacement inside a canonical call (`f(x)` with `recursive: true`) is
  canonical too; inside a raw or structural call, and in an operand that a call
  keeps as written (`Hold(x)`), it is not made canonical. Two results change: a
  replacement whose canonical form is the subject gives `null`
  (`ce.box(3).replace({ match: 3, replace: ['Add', 1, 2] })`), and a later rule
  of the same call reads the canonical form (`x → 1 + 1`, then `_a + _a → 2 _a`,
  applied to `x`, gives `2`).
- **`solve` of a system removes a solution that an assumption on two of its
  unknowns excludes** (CE-3623). After `ce.assume(ce.parse('x > y'))`, the
  system `x + y = 1, x - y = -3` gave `{x: -1, y: 2}`; it gives `[]` now. A
  solution that holds a free unknown (`x = 1 - y`) is kept only when the
  assumption holds for each value of that unknown; otherwise `solve` gives no
  answer. A system of linear inequalities gives no answer when its region is not
  inside such an assumption.
- **A document whose value rows call each other in a circle, two calls in each
  row, is prepared in milliseconds again** (CE-3679). With ten such rows, the
  preparation took about 10 seconds in 0.230.0, and with eleven rows it did not
  end in 89 seconds. The rows get the same errors as before.
- **A filter of a variable declared `collection` that has no value yet, compared
  with a set, stays unevaluated** (CE-3629). With `let d: collection`,
  `filter(d, x => x > 3) == set(6)` gave `False`, although `d` can later hold a
  set that makes the two equal. It now stays unevaluated, as the comparison with
  `[6]` does. In Epsil, a read of such a variable compared with a set
  (`d == set(6)`, `join(d, [1]) == set(6, 1)`) gives the
  `read-before-initialization` error, as the comparison with a number or a list
  does, where it gave `False`. In MathJSON, a symbol whose type does not fix the
  kind of its value (`collection`, `any`, `unknown`) and that has no value,
  compared with a set, stays unevaluated: `Equal(x, Set(6))` is no longer
  `False`.
- **Epsil: a derivative, an integral, a limit or a residue of a formula whose
  variable comes from a computed name stays unevaluated, not a wrong value**
  (CE-3671). With `v(k) = symbol("x{k}")`, `D(v(1)^2 + v(2), x1)` gave `0`,
  `integrate(v(1)^2, (x1, 0, 1))` gave `1` and `D(do { symbol(nm)^2 }, x)` gave
  `0`: the rules read the `Symbol` call as a constant. `D`, `Derivative`,
  `Integrate`, `NIntegrate`, `Limit`, `NLimit`, `Series`, `JacobianMatrix`,
  `Solve`, `NSolve` and `Residue` now stay unevaluated while the formula holds a
  `Symbol` call that computes its name, also in a block or in a function that
  the formula calls. `NIntegrate` and `NLimit` gave `NaN`. Compute the formula
  first: `D(evaluate(v(1)^2 + v(2)), x1)` is `2x1`. The call written in the
  formula with a name of the caller still gives a value: with `nm = "x"`,
  `D(symbol(nm)^2, x)` is `2x`. A `table` in the formula no longer computes the
  name with a value of the caller for its index:
  `limit(table(symbol("x{k}") + 1, (k, 1, 2)), x1, 3)` gave `[4, 4]` after
  `let k = 1`, and now stays unevaluated.

- **Epsil: a derivative, an integral, a limit or a solution of a sum of
  variables whose names the program computes has its value** (CE-3667).
  `D(sum(symbol("x{k}")^2, k in 1..3), x1)` gave `0`, and since CE-3671 stayed
  unevaluated. It is now `2x1`: a sum or a product with integer literal bounds,
  whose body holds a `Symbol` call that computes its name, is written out before
  the operator binds its variable (`x1^2 + x2^2 + x3^2`), when the sums and
  products of the formula have at most 1000 terms together. With `nm = "x"`,
  `D(std::sum(symbol(nm)^k, k in 1..2), x)` is `2x + 1`, as with `sum`, and
  `integrate(sum(symbol("x{k}"), k in 1..2), (x1, 0, 1))` is `x2 + 1/2`. A sum
  whose bounds are not integer literals (`k in 1..n`) still stays unevaluated.

- **Differentiation includes free variables in a called function** (CE-3683).
  With `f(t: broadcastable<real>) = t·u`, the derivative of `f(u)` with respect
  to `u` is again `2u`. It gave `u` because only the argument was
  differentiated.
- **Solving an exponential equation checks whether the rate can vanish**
  (CE-3685). For real `k`, the solver now declines to give just `t = 0` for
  `e^{kt} + e^{-kt} = 2`. At `k = 0` every real `t` is a solution. A strictly
  positive or negative `k` still gives the single root `0`.
- **Object constructors and host functions check the rank of list arguments**
  (CE-3687). Passing a two-row matrix through an untyped parameter to a
  `vector<2>` field now gives `incompatible-type`, as does passing `[Pi, Pi]` to
  a `matrix<2x2>` field.
- **A numeric limit can detect decay after a late peak** (CE-3689). At positive
  infinity, `1 + (2 + (-1)^⌊x⌋)·x^0.9/(10¹¹ + x)` again gives approximately `1`.
  Its oscillation grows past the first two groups of samples but decreases
  across the last three.

- **`N()` of the determinant of an integer power of a matrix of square roots has
  correct digits** (CE-3635). The cells of the power have no exact form, so they
  were rounded, and the elimination lost every digit: for the 8×8 matrix `R` of
  `√1009 … √1072`, `Determinant(MatrixPower(R, 4)).N()` gave
  `1.36212187743281014701e-282`. It is now `det(R)⁴`,
  `8.29059292031702395686e-474`.

- **`MatrixPower` uses the library products where a program defines its own
  `MatrixMultiply`, `Inverse` or `IdentityMatrix`.** With a `MatrixMultiply`
  that returns its first operand, `MatrixPower([[1.5, 0], [0, 2]], 2)` gave
  `[[1.5, 0], [0, 2]]`; it is now `[[2.25, 0], [0, 4]]`.

### Performance

- **A Document revision can reuse the rows of the revision that it replaces**
  (CE-3592). `DocumentImports.prepare()` takes the option `previous`, an open
  revision of the same imports. Every row is parsed again. A definition row
  whose LaTeX, stated types and parse are unchanged, and whose reads have the
  bindings they had in the previous revision, is not checked again: it keeps its
  checked body and its contract, and shares its binding with the previous
  revision. The new revision gives the same results as one prepared without
  `previous`. In a 113-row document, a revision that states one more parameter
  type took 38 ms in place of 254 ms.

- **A loop that adds to a list stays fast past `ce.maxCollectionSize` elements**
  (CE-3633). A list literal with a spread, `join` and `append` count the
  elements that they add to their longest list, not the elements of that list,
  against the cap. Past the cap, the list of each turn of
  `for k in 1..n { out = [...out, v] }` was a lazy view over the view of the
  turn before, and each turn read the whole chain: in the interpreter, 16,000
  turns that add a tagged value took 138 s and now take 5 to 7 s. `out` now
  holds a `List` at each turn. A step of `reduce` that adds at most
  `ce.maxCollectionSize` elements to its accumulator now compiles for a function
  of the host whatever the length of the list.

- **Compiled JavaScript computes one element of a list without making the list,
  and its searches stop at the element that decides.** `first`, `last` and an
  index of a range, a `map`, a `drop`, a `reverse` or a `dropWhile` of integers
  compute that one element, as they already did for real numbers:
  `first(drop(1..1000000, 5))` took 1.6 ms and now takes under 0.001 ms. `first`
  and `last` of a `filter` stop at the first element kept, from the start or
  from the end, and `all` stops at the first element that fails:
  `all(1..1000000, a => a != 4)` went from 0.84 ms to under 0.001 ms. A
  predicate that calls a recursive function no longer runs on every element:
  with a recursive `fib`, `find(1..27, n => fib(n) > 1000)` went from 2.9 ms to
  0.03 ms, and `map(fib, 1..27)[k]` calls `fib` once. In the `bigint` compile
  mode the same holds for a predicate with a remainder or a quotient that can
  fail: `find(1..1000000, a => (a + 8) % (a - 1000001) == 0 or a == 4)` went
  from 16.8 ms to 0.001 ms. Where such a predicate fails only after the element
  that decides, the code now gives the interpreter's value:
  `find(1..10, a => 10 % (5 - a) == 0)` is `3n` in the `bigint` mode, where it
  was `NaN`.

## 0.230.1 _2026-12-20_

### New Features

- **JavaScript can look up numeric cells and tagged values by computed string
  keys in Epsil.** Nested numeric dictionaries can have different keys in each
  row. A constructor case can check a dictionary entry with
  `not isMissing(s[n])` before passing it to a recursive helper.

- **JavaScript can build two more kinds of lists in Epsil loops.** An empty
  local list can grow by appending records with matching numeric fields or pairs
  of an integer and a list of real numbers. The inner lists can have different
  lengths.

- **JavaScript can compile Monkey’s nested closures from a parsed tree.** A loop
  over a saved list of named tuples keeps the original entries when the program
  replaces the field or restores an enclosing scope.

- **Compiled JavaScript helpers can take lists of Epsil objects.** Monkey can
  now enter a scope with a fresh symbol table whose outer table stays live.
  Helpers can read the length and access objects by index.

- **JavaScript can append an object to a list field in Epsil.** For example,
  `c.scopes = [...c.scopes, newScope()]` adds a fresh scope. Appending an
  existing object preserves references to it.

- **JavaScript can append a named tuple to an Epsil object’s list field.**
  Monkey’s symbol resolver uses this to record captured variables in order. The
  tuple can contain string and integer fields, with at least one string.

- **Recursive JavaScript functions can return a named tuple or `missing`.** For
  example, an Epsil symbol lookup can return a matching entry from an outer
  scope and signal a miss when it reaches the end of the search.

- **JavaScript can compile `indexOf` on a list of strings.** The search stops at
  the first matching string and returns its one-based position, or zero when no
  string matches. This also works in bigint mode.

### Behavior Changes

- **A temperature reading in `degC` or `degF` is read in kelvin when it is
  multiplied or divided by another quantity, when it divides a number, and when
  it is raised to a power** (CE-3700). A formula with an absolute temperature
  now gives the same value for a reading on any scale: `2 J/K * 100 degC` is
  `746.3 J` (was `200 J`), `(20 degC)/(300 degC)` is `5863/11463` (was `1/15`),
  `1/(100 degC)` is `20/7463 K^-1` (was `1/100 degC^-1`), and `(100 degC)^4` is
  the fourth power of 373.15 K (was `100000000 degC^4`). A product or a quotient
  by a plain number still scales the number of degrees: `2 * 100 degC` is
  `200 degC`. A degree that a product of compound units leaves is a difference:
  `3 degC/m * 2 m` is `6 deltaK` (was `6 degC`). A reading with a minus sign in
  front of it is the negated temperature: with `t = 5 degC`, `-t * 2 J/K` is
  `-556.3 J` (was `-10 J`); the literal `-5 degC` is the reading 268.15 K.

### Resolved Issues

- **A call of a function whose body is a square root compiles for interval
  plotting when the parameter is a real number** (CE-3760). With
  `f(t: real) = sqrt(1 + t)`, `f(u)` declined on `interval-js`, returned a
  `vec2` on GLSL, and was refused as the argument of a `real` parameter. In the
  `strict` mode a result type that is inferred, not declared, now leaves a real
  body real, with `NaN` outside the domain, as for the same expression written
  in place. The same applies to `arcsin`. GLSL code that reads the result of
  such a function now reads a `float`.

- **The quotient of a list by a number that may be infinite compiles as an
  element read** (CE-3758). With `x` and `y` of type
  `real | signed_infinity | nan`, `[-y, x]/(xx + yy)` had the type
  `list<number | number | number | number^2>`, and the compilation of one of its
  elements declined when the quotient was the body of a function. The type is
  now `vector<2>`.

- **An assignment in an inner scope no longer writes a function of an outer
  scope** (CE-3694). When an inner scope declared `f` again and assigned it, an
  outer function that calls its own `f` was derived again. When that function
  was sealed by `createImports()`, the assignment threw
  `ConstantAssignmentError: Cannot assign a value to the constant`. Since
  0.230.0 this also occurred for functions with typed parameters.

- **A function whose body is a call with a `compile` handler compiles again when
  the result is a named type** (CE-3696). With `Poly: (any) -> Shape`, whose
  handler gives a dictionary, and `H(d) := Poly([d, 2])`, `H(q)` declined on
  JavaScript since 0.230.0. It now compiles as `Poly([q, 2])` does.

- **A function accepts a record variable with no declared type again when
  another parameter has no type** (CE-3756). With
  `function use(f: P, c) { c[f.perm] }`, where `P` is
  `record{perm: list<integer>, sign: integer}`, and `let f = fac(A)`, where
  `fac` returns a `P`, the call `use(f, [1, 0])` was refused since 0.230.0 with
  ``Expected `P`, got `record{perm: list<number>, sign: number}` ``. It now
  gives `[0, 1]`. The fields are checked when the call runs, as before.

## 0.230.0 _2026-12-20_

### New Features

- **Compiled JavaScript can append a declared sum value to a list field.**
  Monkey's `addConst` now stores integer, string and compiled function constants
  with their original constructors.

- **JavaScript can format recursive Epsil values.** A printer can join the
  strings it produces for its children, print integer fields and recognize an
  empty block by its constructor and empty statement list.

- **JavaScript compiles a destructuring assignment to cells and fields**
  (CE-3602). A function that swaps two elements of a list, two cells of an array
  or two fields of an object with `(a[1], a[n]) := (a[n], a[1])` used to fall
  back to the interpreter; it now compiles and gives the interpreter's value.
  The indexes are evaluated first, then the values, then the targets are written
  from left to right.

- **JavaScript recognizes strings bound by Epsil constructor patterns.** A
  `match` arm can append an interpolated error message to a string list field or
  use the captured string as a dictionary key.

- **Compiled JavaScript can look up, replace and delete named tuples in
  dictionary fields.** Monkey's compiler can now register a symbol and read its
  name, scope and index from the current symbol table.

- **Compiled JavaScript can follow nested object references.** Helpers can read
  and update a child object or replace it. Saved references still point to the
  original child.

- **Compiled JavaScript can index and slice integer list fields.** Monkey's
  compiler can now trim instructions and patch operands. A span piped to `sum`
  uses one loop without a temporary list.

- **Compiled JavaScript can append to and replace integer list fields.** In the
  Monkey example, `emit` can add an instruction to the current scope without
  changing a saved copy of the previous instructions.

- **JavaScript can index lists of objects stored in a field.** A helper can use
  `c.scopes[-1]` to read the current scope. Updates through that reference are
  visible to every alias of the same scope.

- **JavaScript compiles constructor patterns in Epsil tuples.** A function can
  match two values together and use the fields of each constructor. A final name
  can also bind the remaining cases of a numeric match.

- **JavaScript compiles more recursive Epsil visitors.** A helper called as a
  statement can end one `match` arm with a loop and another with a value. Calls
  that need the loop's value still fall back to the interpreter.

- **Compile updates to fixed-size vectors and matrices on Epsil objects.**
  JavaScript can read and replace real weights and biases on an object passed
  directly to a compiled call. The machine-learning example now compiles both
  inference and training for its XOR network.

- **Compile coordinates of conditional points.** `PointX`, `PointY` and `PointZ`
  can read a point from a single-clause `Which`. When the condition is false,
  the compiled coordinate is `NaN`.

- **JavaScript compiles more Epsil programs that use points.** A loop can start
  with `let ps = []` and append `ps = [...ps, (k, k/2)]`. A conditional can
  choose between `((1, 2), 0.5)` and `((n/2, 3), 4)`. Both used to fall back to
  the interpreter.
- **A function that copies a variable into a local follows a replacement
  constant** (CE-3595). After `let x = 3` and `function g() { let a = x; a }`, a
  later `const x = [1, 2]` lets a list variable accept `g()`. With a subsequent
  `let x = 5`, the same call returns `5`.

- **JavaScript can prove more matrix row reads are in range.** With
  `A = [[1, 2], [4, 8], [16, 32]]`, `[sum(A[r]) for r in 1..3]` now compiles and
  gives `[3, 12, 48]`. A loop that stops before the last row can also read the
  next row.
- **The `bigint` compile mode compiles the searches of a list of integers, and
  its helpers cost less.** `Unique`, `Contains`, `IndexOf`, `Element`,
  `StartsWith`, `EndsWith` and `ContainsSequence` declined in the mode and now
  give the values of `evaluate()`. `Power` no longer converts its base to
  decimal text to test the size limit of 1,000,000 digits where a bound of the
  digit count decides, and `2^k` is a shift; the limit and the powers it refuses
  are unchanged. `Min`, `Max`, `GCD` and `LCM` make no array at each call, and a
  list read makes no `bigint` of the length. For 1,000,000 calls of the helper:
  `k^3` 97 ms to 77 ms, `2^(k mod 60)` 62 ms to 36 ms, `LCM` 63 ms to 42 ms,
  `Max` 21 ms to 17 ms, a list read 30 ms to 26 ms.

- **Loops compiled in the `bigint` mode count with JavaScript numbers.** A loop
  and a list build count their passes with a number, a list read at the loop
  index uses that number, and the index becomes a `bigint` only where the code
  reads its value, so it stays exact at any size. At 10^6 passes, `sum(L)` takes
  about 4 ms instead of 35 ms, a `while` loop 5 ms instead of 25 ms, and a
  filter followed by a sum 45 ms instead of 68 ms. A loop that reads its index
  as a value, such as `Sum(Mod(k, 7), k = 1..n)`, is about as fast as before.

- **The `bigint` compile mode compiles quotients and powers of any integer
  exponent.** With `mode: 'bigint'`, `n(n + 1)/2`, `Binomial(2n, n)/(n + 1)`,
  `2^(k - 1)`, `Ceil(n/m)`, `Round(n/m)`, `Floor(Sqrt(n))` and `n < 7/2` compile
  instead of running on the interpreter. A value that is not an integer throws a
  `RangeError` at run time: `n/2` at `n = 7`, `2^m` at `m = -1`. A sum of
  quotients is checked as one value, so `(n^2 + n)/2` gives an integer at every
  `n`. `n^2` to `n^8` compile to products, and `Sum(i, i = 1..n/2)` counts to
  the floor of `n/2`, as the interpreter does.

- **In the `bigint` compile mode, a value of no declared type is an integer.** A
  name, a function parameter or a function result whose type the program does
  not declare was read as a real, so `f(n) = n * (n + 1) / 2`,
  `isLeap(y) = y % 4 == 0 and ...` and `josephus(n, k) = ...` declined in the
  mode. They now compile, and a free name of no declared type, such as `n` in
  `n > 5`, `Max(n, m)` or `n * (n + 1) / 2`, is an integer input, whatever
  operator reads it; `freeSymbolTypes` reports it as `integer`. A type that the
  program declares (`x: real`, `x: number`) still declines, as does a use that
  is not an integer (`sqrt(x)`, `x + 1.5`). 42 of the 154 Epsil test programs
  compile in the mode, up from 20, and each gives the value of `evaluate()`.

- **The `bigint` compile mode compiles more forms.** A comparison of quotients
  by a value known at run time (`(10a + b)/(10b + c) == a/c`, `n/m < 3`) is
  exact and no longer throws a `RangeError`. An `If` with no else, a `Which`
  with no `True` clause, `Max` and `Min` of a list, `Find` and `Mean` compile;
  where `evaluate()` gives `NaN` or `Missing`, the result is `NaN`.
  `Range(1, n/2)` counts to the floor of `n/2`, a power of a quotient such as
  `4(n/2)^2` is exact, and a comprehension over two ranges and a tuple of
  integers and booleans compile.

- **The `bigint` compile mode compiles programs that use strings.** The string
  operators that compile to JavaScript, except `ColorToString`, now compile in
  the mode too. `twoFer(name) = "One for {name}, one for me."` and
  `map(n => integerString(n, 2), [5, 50, 9000])` ran on the interpreter before;
  64 of the 154 Epsil test programs compile in the mode, up from 52. An integer
  that a string operator gives is a `bigint` (`length(s)`, `numberFrom(s)`), and
  `numberFrom("123456789012345678901234567890")` is that integer exactly.
  `String(n)` writes the text that `evaluate()` writes, also beyond 2^53:
  `String(n^2)` at `n = 10^15` is `"1e+30"`, and `String(n^2 + 1)` writes all 31
  digits. `numberFrom` of a numeral with a decimal point, such as `"1.5"`,
  throws a `RangeError` in the mode.

- **The `bigint` compile mode compiles records, dictionaries and comprehensions
  whose last range depends on an earlier index.** A field that holds an integer
  is a `bigint`, so `{a: 2^70, b: 3}` gives
  `{ a: 1180591620717411303424n, b: 3n }`. A list of records can be filtered on
  a field, sorted with `by(_.laps)`, and projected with `xs["runner"]`, and
  `["child", "adult"] |> {adult: 12, child: 6}` reads a dictionary. A key that a
  dictionary of integers does not hold gives `NaN`.
  `[a * b for a in 900..999, b in a..999]` ran on the interpreter before and now
  compiles. 67 of the 154 Epsil test programs compile in the mode, up from 64. A
  field that holds a real still declines.

- **The `bigint` compile mode compiles the determinant, the power and the
  elements of a matrix of integers, exactly.** With `q = [[1, 1], [1, 0]]`,
  `matrixPower(q, 90)[1, 2]` gives `2880067194370816120n`, the Fibonacci number
  `F(90)`; the default JavaScript mode gives the rounded `2880067194370816000`.
  `det(a)`, `matrixPower(a, k)` for `k ≥ 0`, `a[i, j]` at indices known at run
  time, and `identityMatrix(3)`, `onesMatrix`, `zeroMatrix`, `zeros`, `ones` and
  `fill` declined in the mode and now compile, with `bigint` entries:
  `det([[n, 1], [2, n]])` at `n = 2^70` gives
  `1393796574908163946345982392040522594123774n`. An element at an index out of
  range gives `NaN`, as `evaluate()` does. `inverse(a)` and a negative exponent,
  whose entries are rationals in general, still decline, and a negative exponent
  known only at run time throws a `RangeError`. A matrix whose size is known
  only at run time (`identityMatrix(n)`) still declines. 68 of the 154 Epsil
  test programs compile in the mode, up from 67.

- **The `bigint` compile mode runs the optimization passes.** The mode had
  turned off the passes that move or fold code, because an operation that throws
  in the mode (`Mod(n, m)` at `m = 0`, `n!` of a negative `n`, a list read out
  of range) was treated as one that cannot fail. Such an operation now keeps its
  place: no pass evaluates it before its guard, in a loop that runs no pass, or
  before another operation that can throw, and the passes fold constants
  exactly. Values and errors do not change. A filter or a map read by a sum, an
  `All` or an `Any` builds no list, a loop-invariant operation is computed once,
  and `L[i]` in a loop over the indices of `L` reads the element directly. For
  10^6 passes: a filter then a sum 33 ms to 18 ms, a map then a sum 39 ms to 12
  ms, `All` over 10^6 divisors 44 ms to 18 ms, a loop that reads `L[i]` 23 ms to
  15 ms, and a sum with a loop-invariant factor 18 ms to 12 ms.

- **The `bigint` compile mode compiles list variables that a block writes.** A
  loop that appends, `for k in 1..n { out = [...out, k * k] }`, or that writes
  elements, `xs[i] = i * i` and `bikes[trip] += [-1, 1]`, declined in the mode
  and now gives the value of `evaluate()`, with `bigint` elements. An append in
  a loop adds to one array, as in the default mode. A parameter declared `list`
  is a list of integers, so `bubbleSort(xs: list)` compiles; `xs: list<number>`
  still declines. 52 of the 154 Epsil test programs compile in the mode and give
  that value, up from 42.

- **The `bigint` compile mode makes fewer lists and loops.** A sum of constant
  bounds of at most 100 passes and a list of at most 16 elements are written
  out, as in the default JavaScript mode, and a map whose function can throw,
  such as `Sum(Map(k -> k^k, 1..n))`, is computed in the loop that reads it
  instead of in a list first. Where the reader skips an element whose function
  throws, behind a false condition or after a `break`, the code now gives the
  value of `evaluate()` where it gave `NaN` or threw a `RangeError`. `n!` for
  `n` up to 25 is read from a table, and `Divisors` of a number below 2^53 and
  `IsPrime` of a number below 2^32 divide JavaScript numbers, also in the
  interpreter. Per call, the `perfect-numbers` program of the corpus takes 0.02
  ms instead of 0.14 ms, `034-digit-factorials` 0.36 ms instead of 0.61 ms, and
  `collatz-conjecture` 0.008 ms instead of 0.016 ms.

### Behavior Changes

- **The canonical form of a structural call keeps the function the call is bound
  to** (CE-3429). With `s = ce.parse('2yz')`, then a scope that declares a user
  function `Multiply`, `s.structural.evaluate()` gave the value of the user
  function, while `s.evaluate()` gave `2y * z`. Both now give `2y * z`: the
  structural form, its canonical form and its value read the library `Multiply`,
  as the call does. The canonical form of a raw call still reads its name in the
  current scope.

- **The constructor of an object type refuses a dictionary with a value that is
  not of the value type of its field** (CE-3475). After
  `type t = object{c: dictionary<integer>}`, `t(c: {k: 1.5})` gave an object
  with `c` equal to `{"k" -> 1.5}`. It now gives an `incompatible-type` error,
  as a function with a `dictionary<integer>` parameter does.

- **`Inverse` and `LinearSolve` of a singular matrix give the `singular-matrix`
  error** (CE-3553). `Inverse([[1, 2], [2, 4]])` stayed unevaluated, and is now
  `Error("singular-matrix", "[[1,2],[2,4]]")`. The same applies to
  `LinearSolve`, to a negative power (`MatrixPower(A, -2)`, `A^{-1}`), and to
  `N()`. In Epsil, `[1, ...linearSolve([[1, 2], [2, 4]], [1, 1])]` now holds
  this error. A singular matrix with a cell that is not a real number, or with a
  radical cell, still leaves the call unevaluated.

- **Epsil: a function declared to return a structural type does not return a
  value of a named type** (CE-3431). With `type meters = real`, the function
  `function make(k: real) -> real { meters(k) }` returned `meters(3)`, and the
  error came only where another function received it. Now `make(3)` is an
  `incompatible-type` error, as `meters(3)` is for a parameter typed `real`, and
  `epsil check` reports `meters(k)`. The same holds for a `let` with a declared
  type in `epsil check`, and for a record: with
  `type XS = tuple<x: real, s: string>`, a function declared
  `-> tuple<x: real, s: string>` does not return `XS(t, "a")`, and its
  JavaScript compilation now declines. A value of a named type inside a list or
  a tuple (`[meters(k)]` at `-> list<real>`) is an error when the program runs
  too, but `epsil check` does not report it. Declare the result `-> meters` or
  `-> XS`; a result declared `value` or `any` still takes the value.

### Resolved Issues

- **Epsil: a symbol made from a computed name can be used in a formula**
  (CE-3573). After `let nm = "x"`, `symbol(nm) + 1` is `x + 1`, and
  `[symbol("x{k}") + 1 for k in 1..2]` is `[x1 + 1, x2 + 1]`; both were the
  error `incompatible-type`. The type of such a `Symbol` call is now `unknown`,
  not `symbol`. In the formula of `D`, `Integrate`, `Limit`, `Series`,
  `JacobianMatrix`, `Solve` and `NSolve`, the name is computed in the caller
  first, so the formula reads the symbol as its variable: `D(symbol(nm)^2, x)`
  is `2x` and `integrate(symbol(nm)^2, (x, 0, 1))` is `1/3`. A variable can also
  be a computed name: `D(symbol(nm)^2, symbol(nm))` is `2x`. Until the formula
  is evaluated, its form shows the request: `D(Evaluate(Symbol(nm))^2, x)`. A
  name that reads a name that the formula binds is not computed first: in
  `D(sum(symbol("x{k}")^2, k in 1..2), x1)` the call is still a constant
  (CE-3667).

- **A deeply nested sum or product given as MathJSON can be boxed** (CE-3521).
  `ce.box()` of a polynomial of degree 145 in Horner form,
  `["Add", 1, ["Multiply", "x", ["Add", 2, …]]]`, threw
  `RangeError: Maximum call stack size exceeded`. It now gives the expression,
  also at a degree of 1,000. The same applies to other deep trees that hold a
  sum at each level, such as a nest of 1,500 `["Sqrt", ["Add", …, 1]]`. The
  value at a point of a polynomial of a degree of a few hundred still overflows
  the stack (CE-3665).

- **The derivative of another library function uses the library operators after
  a program defines a function with the name of a library operator** (CE-3599).
  With `f = ce.parse("\\arctan(x)")` made before
  `ce.assign("Add", ce.parse("(a, b) \\mapsto a b"))`,
  `ce.box(["D", f, "x"]).evaluate().subs({ x: 0.7 }).N()` gave `2.0408`: the
  `1 + x^2` of the derivative was a call of the user `Add`. It now gives
  `0.6711`. The same applies to the other formulas and rules of the derivative:
  with a user `Ln`, the derivative of `x^x` and of `log_2(x)` was an error; in
  degree mode with a user `Divide`, the derivative of `sin(x)` was wrong; with a
  user `Add`, the derivative of `Arctan2(y, x)` was wrong. The derivative of a
  library call whose own name the program redefines stays unevaluated, as
  before: with a user `Add`, the derivative of `x^3 + x` made before is
  `D(x^3 + x, x)`. Integration, limits, series and simplification can still
  build a call of the user function (CE-3663).

- **A lazy collection held in a variable follows a host operator declared with
  the name of a library function** (CE-3563). After
  `function f(n) { replaceAll(sin(x) + n, Rule(x, 0)) }` and
  `let r = map(n => f(n), 1..3)`, a host `ce.declare('Sin', …)` changed the
  value of `f(1)`, but `listFrom(r)` still gave the values of the library `sin`.
  The elements of `r` are now computed again with the new operator, and the
  count and the elements of a `filter` follow it too. A `let` that stores the
  values of a listed map (because its effects are not known) keeps the values
  computed when it ran, as `let v = f(1)` does.

- **A function held in a variable reads a variable declared again in the same
  program** (CE-3541). In a session, after `let x = 3` and
  `let g = (n: integer) => if n == 1 { x } else { 0 }`, the program
  `let x = [1, 2]`, `let z = [1]`, `z = g(1)` gave the value `[1, 2]` but also
  the false diagnostic "`z` has the type `list<number>`, and the value has the
  type `number`". The static check of a program now puts the new declaration of
  `x` in place of the earlier one, as the run does, and the program gives no
  diagnostic. The initializer of the declaration still reads the earlier value
  (`let x = [x, 1]`).

- **A recursive function that reads a variable declared again gets the type of a
  fresh definition** (CE-3597). In a session, after `let x = 3` and
  `function g(n: integer) { let a = x; if n == 0 { a } else { g(n - 1) } }`, a
  later `let x = [1, 2]` gave `g` the type
  `(n: integer) -> list<number> | number`: the recursive call read the earlier
  result `number`. The type is now `(n: integer) -> list<number>`, as when `g`
  is defined after the new `x`. A function of a cycle of calls (`g` calls `h`,
  `h` calls `g`) follows too, and so does a recursive function defined before a
  function that it calls.

- **A multiple integral whose outer limit names no variable no longer reads the
  global value of that variable in an inner bound** (CE-3589). With `x := 5`,
  `Integrate(Function(1, x, y), Limits(Nothing, 0, [1, 2]), Limits(y, 0, x))`
  gave `[5, 10]` and is now `[1/2, 2]`, under `evaluate()` and `N()` alike. With
  the bound `1` in place of `[1, 2]`, `evaluate()` gave `5` and is now `1/2`.
  The bound `x` of the inner limit is the variable that the outer limit binds,
  the parameter `x` of the integrand.

- **A numeric limit at infinity no longer hides a small oscillation of `⌊x⌋`**
  (CE-3575). `\lim_{x\to\infty}(1+10^{-5}(-1)^{\lfloor x\rfloor}+x^{-1/4})` gave
  `1.00001` with `.N()`, but the function oscillates and has no limit. Every
  double from 2^53 up is an even integer, so the samples there do not show the
  oscillation. The limit is now `NaN` when the jumps of the function between x,
  x + 1/2, …, x + 4 do not get smaller from about 2^18 or from about 2^32 to
  about 2^48. A damped oscillation, such as
  `1 + (2 + (-1)^{\lfloor x\rfloor})x^{-1/10}`, keeps its limit. A jump of a
  longer period, such as that of `(-1)^{\lfloor x/16\rfloor}`, can still be
  missed (CE-3649).

- **An Epsil `let` whose function type has a default value that is not a
  constant is an error** (CE-3511). In
  `let g: (x: number, k: number = zzz) -> number = (x, k) => x`, the program did
  not run and `epsil check` reported nothing: the reason was only a console
  message. `epsil check` and the run now report the error
  `expected-a-literal-default` at the type, and the other statements of the
  program are checked and run. The same applies to a default that does not match
  its parameter type (`k: number = "a"`). Such a default in a function body,
  also in a function literal
  (`function f() { let h = (x, k = zzz) => x; h(2) }`), is now reported once,
  not a second time when the program runs. A default in a function type inside
  another type (`let g: list<(k: number = 2) -> number> = []`) is now an error
  when the program runs, but `epsil check` does not report it yet.

- **An Epsil local whose first value holds a record accepts a later record with
  a real or a longer list in a field** (CE-3528). The type of such a local keeps
  the keys of the record and widens the type of each field, as it widens the
  elements of a list. After `let out = [{x: 0}]`, the assignment
  `out = [...out, {x: 0.5}]` was the error `incompatible-type`
  (``Expected `list<record{x: integer}>` ``); it now gives `[{x: 0}, {x: 0.5}]`.
  After `let r = {x: 0, ys: [0]}`, `r = {x: 1, ys: [1, 1]}` is no longer the
  error `assignment-type-mismatch`. The type of `let p = {ok: true, x: 1}` is
  now `record{ok: boolean, x: number}`, not `record{ok: boolean, x: integer}`. A
  write of a record with other keys is still an error.

- **A function that takes a vector refuses a list of vectors** (CE-3561). After
  `ce.declare('v', 'vector<integer^2>')`, a function declared
  `(x: vector<unknown>) -> unknown` or `(x: list<T^N>) -> T where T, N` accepted
  `[v, v]`, which is a matrix. The call is now an `incompatible-type` error, as
  it is for `[[1, 2], [3, 4]]`. A parameter such as `vector<unknown> | string`
  and a variable declared `list<list<integer>>` behave the same way. A parameter
  declared `matrix<unknown>` or `list<unknown>` still accepts `[v, v]`.

- **An object cannot be built with a number in a field declared as a list**
  (CE-3525). After `type t = object{c: list<number>}` and `g(b) = t(c: b)`,
  `g(5).c` gave `5`. It now gives an `incompatible-type` error, as `t(c: 5)`
  does. A tuple of another length (`(1, 2, 3)` at `tuple<number, number>`) and a
  list of another shape than the type states (`[1, 2]` at `list<number^3>`,
  `[[1, 2, 3]]` at `matrix<1x2>`) are refused too. The elements of a list are
  not read: `[1.5]` is still accepted at `list<integer>`. In a strict engine, a
  function declared with `ce.declare()` that has such a parameter also refuses
  the value before its `evaluate` or `evaluateAsync` handler runs.

- **The constructor of an object type accepts a record with a field that is a
  `let` variable** (CE-3523). After
  `type alias box = record{p: record{x: number}}`, `type o = object{b: box}` and
  `let a = {x: 1}`, `o(b: {p: a})` gave an `incompatible-type` error. It now
  makes the object, as `o(b: {p: {x: 1}})` does. A value that does not fit, such
  as `let a = {y: 1}`, still gives the error. The same applies to a function
  declared with `ce.declare()` that takes such a record: the call is accepted,
  and in a strict engine the value is checked before its `evaluate` or
  `evaluateAsync` handler runs.

- **A `dictionary<V>` parameter refuses a dictionary with a value that is not a
  `V`** (CE-3475). With `f(d: dictionary<integer>) = d["y"]`,
  `f({x: 1, y: 2.5})` gave `2.5`, where the type of `f` promises an integer. It
  now gives an `incompatible-type` error, as `f({x: 1, y: "s"})` does, also for
  a variable that holds the dictionary, for a copy of it (`f({...a, x: 2})`) and
  for a value computed when the call runs. Before, only a value whose type could
  never be a `V` was refused.

- **A constant made from a variable with no declared type that holds a record is
  accepted where the record is expected** (CE-3473). After
  `type alias bond = record{face: number, coupon: number}`,
  `price(b: bond) = b.face * b.coupon` and `let b5 = {face: 100, coupon: 0.05}`,
  `const c = {...b5, coupon: 2}` followed by `price(c)` gave
  ``error: Expected `bond`, got `dictionary<number>` ``. It now gives `200`, and
  `const c = b5` followed by `price(c)` gives `5`. The constant is read as its
  initializer: its fields are checked when the call runs, and a written field
  that the record does not have (`const c = {...b5, z: 2}`) is still refused
  before the program runs. The same holds for a constant of a destructuring
  declaration, `const (x, y) = (b5, {...b5, coupon: 2})`.

- **`N()` of the determinant of a matrix of fractions is exact to the last
  digit, and is `0` for a singular matrix** (CE-3565). The cells were rounded
  before the elimination: the determinant of `[[1/3, 2/7], [2/3, 4/7]]` gave
  `-6.19047619047619047619e-22` and now gives `0`, and the determinant of the
  4×4 Hilbert matrix gave `1.65343915343915343426e-7` and now gives
  `1.65343915343915343915e-7`. This applies to a matrix written as a list of
  lists, a `Matrix`, a `Transpose` or a symbol. The determinant of a power of a
  matrix of square roots is not fixed (CE-3635).

- **The membership in a set of lists or of mixed values is decided for concrete
  values** (CE-3518). `[3,4] in set([1,2])` and `"b" in set("a",1)` stayed
  unevaluated, so `["b","a"][set("a",1)]` failed with "Filter predicate must
  return True or False". Both are now `false`, and the filter gives `["a"]`. A
  number, a string, a boolean and a list are never equal to a value of another
  of these kinds, and two lists are equal when their elements are equal in
  order. A value with an unknown (`x in set(1, "a")`) is still undecided.

- **A function with an effect, mapped over a set and assigned, runs once for
  each element** (CE-3583). With `function keep(v) scope { c = c + 1; v > 3 }`
  and `let u = map(keep, set(1, 6))`, `c` was `4`: the count of a map over a set
  is the number of its distinct results, and the assignment read that count by a
  walk before the walk that lists the set. The assignment now lists the set by
  one walk, and `c` is `2`. The same holds for `count`, `listFrom` and `join` of
  such a map, and for a map over it.

- **A filter of a set compares as a set when the set is in a variable declared
  `collection`** (CE-3581). With `let d: collection = set(1, 6)`,
  `filter(d, x => x > 3) == set(6)` gave `False`, and
  `filter(d, x => x > 3) == [6]` gave `True`. The type of the filter,
  `collection<integer>`, does not say that the value is a set, and the
  comparison read the kind from the type only. The comparison now reads the kind
  from the value that the source holds: the first comparison gives `True` and
  the second gives `False`.

- **A pattern for the opposite of a value matches `-2y` and `-3`** (CE-3555).
  The canonical form of `-2y` is `Multiply(-2, y)` and `-3` is a number, with no
  `Negate`, so `ce.parse('-2y').match(['Negate', '_a'])` returned `null`. It now
  returns `{_a: 2y}`, and `-3` gives `{_a: 3}`. This applies at every position
  in the pattern: a rule whose `match` is `['Sin', ['Negate', '_x']]` now
  applies to `\sin(-2y)`. Before, only a term of a sum pattern such as `_a - _b`
  was read this way.

- **`Solve` solves an equation in several exponentials of one base for a real
  unknown when the exponents are rational multiples of each other** (CE-3547).
  With `t` declared `real`, `Solve(1/2·e^(-t/2) = 1/5·e^(-t/5), t)` stayed
  unevaluated; it now gives the root `10/3·ln(5/2)`, written
  `1/3·ln(9765625/1024)`. The same holds for decimal coefficients, for exponents
  of opposite signs (`e^t = 2e^(-t)` gives `ln(√2)`) and for another base
  (`2^(t/2) = 3·2^(t/3)` gives `6·log₂(3)`).

- **`simplify()` cancels two calls of an odd or even function whose arguments
  are opposite differences** (CE-3463). `erf(a - b) + erf(b - a)`,
  `cos(a - b) - cos(b - a)`, `|a - b| - |b - a|` and
  `sin(c(a - b)) + sin(c(b - a))` were unchanged and are now `0`, so the
  put-call parity of the Black-Scholes model simplifies to `0`. The sign moves
  out only when the two terms then combine: `sin(1 - x) + sin(x - 2)` stays as
  written.

- **An assumption of membership in a range that starts at a non-integer no
  longer makes the value an integer** (CE-3567). After
  `assume(Element(x, Range(0.5, 2.5)))`, `Element(x, Integers)` gave `True`, and
  now gives `False`: the range holds `0.5`, `1.5` and `2.5`. A range proves that
  its elements are integers only when its start and its step are integers;
  otherwise it proves that they are real numbers.

- **`solve` of a system of equations applies the declared range of an unknown
  and the assumptions on it** (CE-3571). After `let u: real<..<0>`,
  `solve([u + v == 1, u - v == 3], [u, v])` gave `[(2, -1)]`, and now gives
  `[]`; `assume(u < 0)` gives `[]` too. A solution is removed when a bound or an
  assumption is false at it, as a root of an equation in one unknown is. When
  the comparison is not decided (`u = (a + 3)/2`), there is no answer and
  `solve` stays unevaluated. The same holds for a system of equations and
  inequalities, and for a nonlinear system, with two exceptions, because the
  list of solutions of a nonlinear system can be incomplete: when a bound or an
  assumption removes each solution of the list, there is no answer, and so it
  does when it removes a solution of a system with an equation that is not a
  polynomial (`sin(y) = 0`), because that solution can stand for a family. A
  linear system, also with inequalities, gives `[]`. A family of solutions
  (`x = 8 + 15k` of a system of congruences) is kept only when each bound and
  each assumption holds for each member: otherwise there is no answer. A system
  of inequalities gives the vertices of its region only when each bound and each
  assumption holds on the whole region.

- **A document row named as a library operator that quotes its operands gives
  the same result in every order of the rows** (CE-3593). With the rows
  `V(i) = D(i^2, i)`, `D = Block(Hold(V), f)`, where `f` is a function literal,
  and `Hold = 5`, `V(3)` gave a call of the function of `D` when `D` was the
  first row, and `2i` in the other orders. A call of a value row that holds no
  function, such as `Hold(V)` here, calls the library operator, which quotes
  `V`, also when the row is settled before the walk that reads the call. So `D`
  does not read `V`, the type of the value of `D` decides, and `V(3)` is the
  call of the function of `D` in every order. A `Sum`, a `Block` or another
  binder with the name of such a row still binds its variables.

- **A derivative with respect to a variable passed to a `broadcastable`
  parameter has a value** (CE-3526). With `f` declared
  `(t: broadcastable<real>) -> any` and `f(t) := (t^2, 2t)`,
  `D(PointY(f(u)), u)` stayed unevaluated; it is now `2`. When `f` returns a
  list of points, the derivative of a coordinate gave a point in place of a
  list, or stayed unevaluated. The variable of a derivative is a number, so the
  derivative is now the one of a function with a `real` parameter.

- **A list of rows of points times a range has the type of its value**
  (CE-3533). In Epsil, `let z = Q * (1..2)` with `Q = [[(1, 2)], [(3, 4)]]` gave
  `z` the type `list<list<list<tuple<number, number>>>>`, with one list level
  too many, and `z = Q` was an error. A range now scales the rows of points as a
  list of integers does. Two other products with points have the type of their
  value too: `L · v · (1, 2)` with `L: list<list<number>>` and `v: list<number>`
  is the product `L · v` times the point, and `A · Q` with
  `A: list<matrix<number>>` and `Q: list<list<tuple<number, number>>>` is
  `list<matrix<tuple<number, number>>>`.

- **A sum of points whose coordinates have no known type is typed as a point**
  (CE-3524, CE-2908). With `g(p, t) := (PointX(p), t)`, the function
  `f(p, t, n) := ∑_{k=0}^{n-1} g(k p, t)` had the result type `number`, although
  `f((1, 2), 0, 2)` is `(1, 0)`. Its result type is now
  `integer | tuple<unknown, unknown>`. In the same way,
  `Sum([(1.5, x), (3, 4)])` with `x` undeclared is typed `tuple<real, unknown>`,
  not `number`.

- **The sum and the product of two lists of one rank have a list type again**
  (CE-3590). With `P: list<real>` and `F: list<infinity | integer | nan>`,
  `P + F` and `P · F` were typed `list<infinity | integer | nan> | list<real>`
  since 0.229.0, although `[0.5, 0.5] + [1, ∞]` is `[1.5, ∞]`, in neither. They
  are now `list<number>`, as in 0.228.0. A host that compiles only a list whose
  type is not a union, such as `P + floor(Q/l)`, compiles it again. The product
  of `vector<real^2>` and `vector<integer^3>` is typed `error`, as their sum is,
  because its value is an `incompatible-dimensions` error.

- **A function with no arguments follows a later definition through another
  function** (CE-3607). If `displayX()` calls `reading()` and `reading()` calls
  `sourceX()`, defining `sourceX()` as a random draw updates both callers to
  `() random -> real`.

- **A local variable can share a name with a captured variable** (CE-3605). If a
  function reads the local first, a later cell that changes the outer variable's
  type now updates the function's result type too.

- **The `bigint` compile mode compares the lengths of two lists.** With `L` and
  `M` declared `list<integer>`, `L + M` at `L = [1, 2]` and `M = [10, 20, 30]`
  gave `[11n, 22n]`, and a `TypeError` with the lengths the other way round. It
  now throws `RangeError: incompatible-dimensions: lists of lengths 2 and 3`, as
  the default JavaScript mode does. So do `L - M`, `L < M`, `Dot(L, M)` and a
  selection at each position (`If(L > 0, M, L)`), which gave a value of the
  length of one of the lists. A selection write whose replacement has a run-time
  length (`ys[ps] = rs`) now compiles, with the same check.

### Performance

- **Epsil: a loop that appends a tagged value to a list no longer takes a time
  that grows with the square of the length** (CE-3494). In the interpreter, with
  `type shape = disk(r: real) | square(s: real)`, the loop
  `for k in 1..n { out = [...out, if k % 2 == 0 { disk(k) } else { square(k) }] }`
  took 3.8 s for 4,000 turns and 15.0 s for 8,000, and now takes 1.0 s and 2.3
  s. A list of booleans, records or pairs is also faster: 8,000 turns that
  append a boolean took 2.8 s, and now take 1.3 s. Each turn still copies the
  list, so the time of 8,000 turns that append a number or a pair is still
  multiplied by about 2.5 when the number of turns doubles. Past
  `maxCollectionSize` elements (10,000 by default), such a loop is much slower.

## 0.229.1 _2026-12-19_

### New Features

- **Compile more Epsil comprehensions to JavaScript.** A final range can depend
  on earlier indices, and a loop over row numbers can read each corresponding
  row. Multiple generators can bind integer pairs.

- **JavaScript can collect lines of text in a loop.** A list that starts empty
  can grow as the loop appends strings. A final condition can return the list
  with or without one more line.

- **JavaScript can format more literal amounts.** A helper that splits an exact
  count of cents into whole units and a remainder can now compile when every
  call supplies a suitable literal.

- **JavaScript can update integer dictionaries on live objects.** An assignment
  can add, replace or delete an entry without changing the original dictionary.
  A compiled cache can now evict a key and reuse its slot. A procedure can also
  append a string to a `list<string>` field, for example to record a parser
  error.

### Improvements

- **Compile selection writes to numeric lists in JavaScript.** Swap values with
  a list of positions, replace a span or update elements selected by a boolean
  mask or a pure predicate. Parallel loops can add contributions to several
  positions in one update.

- **Compile Epsil membership, lookup and field projections in JavaScript.** A
  pipeline can filter ticket names, look up prices and sum them in one pass.
  Ranked records can supply a column of names in finishing order.

- **Compile Epsil orderings in JavaScript.** Use `by` with one or more numeric
  keys in pipes, brackets, `sort` and `ordering`. Reversing an ordering
  preserves ties. A single pure key followed by `first` can find the winner in
  one scan without sorting.

- **Compile Epsil spans and numeric columns.** JavaScript can read `xs[..k]`,
  reverse a list with `xs[..1 by -1]` and extract a column with `pairs[.., 2]`.
  A sum can consume the selected values in one loop. A short prefix of a large
  range computes only the terms it reads.

- **Compile several summaries of one list together.** In Epsil,
  `xs[_ > 0] |> (min, mean, max)` can now compute all three results in one pass
  over a real list. JavaScript also accepts named results such as
  `xs |> {count: length, total: sum}`. Taking a fixed prefix of a pure map
  before summing it can avoid building the entire mapped list.

- **Compile restrictions on arithmetic with several lists.** JavaScript can now
  compile `If(c, L + K)` and `Which(c, L + K)` for input lists of runtime
  length. It checks that the lengths match only when `c` is true. A range can
  appear on either side of a product with an input list. The compiler also
  recognizes the length of `Range(1, Length(L), 1)`.

- **Read a single element of a conditional list without building it.** For real
  input lists, JavaScript can compute just the requested element in
  `At(Which(c, L * Cos(K)), j)`. A sum, product, minimum or maximum of the same
  list can run without allocating an intermediate array.

### Performance

- **Epsil: a loop that appends a record or a boolean to a list no longer reads
  each element of the list again at each turn** (CE-3494). A list of records
  whose values are numbers, strings, booleans, or lists, tuples and records of
  these is now its own value: a read of the variable that holds it no longer
  evaluates each record, and its type after an append is computed from the
  elements added. In the interpreter, 2,000 turns of
  `for k in 1..n { out = [...out, {x: k, y: k * k}] }` took 10.4 s, and now take
  0.27 s; with a boolean in place of the record, 0.76 s and now 0.26 s; with a
  tagged value, 3.3 s and now 0.84 s. The time of a list of tagged values still
  grows with the square of the length.

- **Array-heavy JavaScript calls spend less time processing store events.** In a
  21-point heat solver, ten Crank–Nicolson steps took 33% less time on V8 and
  18% less on JavaScriptCore. Results on larger grids varied.

- **Compiled JavaScript can reuse work arrays between loop iterations.** A
  function that overwrites a private real array in a complete scan can reuse its
  storage when the length stays the same. Each call to the enclosing function
  still gets its own buffers.

- **A compiled loop that appends to a list no longer copies the list at each
  turn** (CE-3585). In JavaScript, the time of
  `for k in 1..n { out = [...out, k * k] }` was multiplied by about 4 when `n`
  doubled, and now by about 2. With 4,000 turns it took 8.5 ms, and now takes
  0.009 ms. The loop still copies the list when the old list is read after the
  append, or when the loop also keeps it in another variable or replaces it, as
  `out = []` does.

### Resolved Issues

- **A sum with an element of a list of unknown type is not typed as a number.**
  With `d(a) := a[1] + 1`, the type of `x ↦ d([x, x])` was
  `(x: unknown) -> number`, but `d([[1, 2], [3, 4]])` is the list `[2, 3]`. It
  is now `(x: unknown) -> any`, as for `d(a) := a[1] + a[2]`. A symbol of
  unknown type is still read as a number: the type of `x + 1` is `number`.

- **A read of several positions of a finite filter takes its elements from one
  walk again.** For a filter whose predicate draws a random number and calls
  host code that states no purity, `At(xs, [2, 1, 3])` walked the filter once
  for each position, so the elements could come from different walks and the
  host code ran again for each one. It now reads every position from one walk,
  and after the memo refuses a complete walk of the filter, a later read walks
  it only up to the largest position it reads.

- **Compiled code declines a local declared `real`, `integer`, `boolean` or
  `complex` whose value is a tuple, a record or a union.** The interpreter
  reports `incompatible-type` for such a value; compiled code bound it.

- **After a program defines its own function `Add`, `Negate`, `Power`, `Sqrt` or
  `Root`, a sum, negation, power or root that the arithmetic methods build is
  the library operator** (CE-3559). With `q = ce.parse("x+1")` made before
  `ce.assign("Add", ce.parse("(a, b) \\mapsto a b"))`,
  `q.add(ce.parse("y")).subs({ x: 10, y: 5 }).N()` gave `NaN`: the sum was a
  call of the user function with three arguments. It now gives `16`. The same
  applies to `neg()`, `pow()`, `sqrt()` and `root()`, and to the canonical forms
  that they make. In such a scope these calls serialize as calls of the library
  operator (`["Apply", ["Module", "Add"], …]`). A call `Add(2, x)` or
  `Negate(x)` that the program writes is still a call of the user function, and
  `add()`, `neg()` and `root()` read it as one value (they read its operands as
  terms or factors before). The engine code outside the arithmetic methods (for
  example the derivative table) can still build a call of the user function:
  CE-3599.

- **The `evaluate` of `expr.operatorDefinition` is typed with `inherited`**
  (#716, #717, contributed by [enumeratio](https://github.com/enumeratio)). The
  `options` of `ce.box(["Gamma", "x"]).operatorDefinition.evaluate` had no
  `inherited` or `inheritedAsync`, so a handler typed from it could not read
  `options.inherited` (#712) without a cast. They now have the type of
  `EvaluateHandlerOptions`, as for a declared `evaluate`.

- **`ReplaceAt` with an empty list as the replacement compiles to JavaScript**
  (#638, #718, contributed by [enumeratio](https://github.com/enumeratio)).
  `ReplaceAt(List(1, 0, 0), 2, List())` and, with `L: list<integer>`,
  `ReplaceAt(L, i, List())` were declined with "a replacement of unknown
  representation". They now compile and give what `evaluate()` gives:
  `[1, [], 0]` for the first.

- **A list literal of elements of two types compiles beside a list of run-time
  length on JavaScript** (#638, #719, contributed by
  [enumeratio](https://github.com/enumeratio)).
  `Join(List(1, List()), Range(1, n))` declined with "arms of two types" where
  the interpreter's value at `n = 2` is `[1, [], 1, 2]`; the elements of the
  literal are now elements of the join. An `If` with a literal of flat lists of
  numbers of different lengths in one arm (`List(List(), List())`,
  `List(List(1), List(2, 3))`) and a list of lists in the other (a
  `list<list<integer>>` parameter) declined the same way, and now takes the
  lists of the literal as rows.

- **A literal of lists of numbers compiles beside a list of lists of run-time
  length on JavaScript** (#638). With `g: list<list<integer>>`,
  `If(n < 1, List(List(1, 2), List(3, 4)), g)` declined with "arms of two
  types", and `Join(g, List(List()))` and `Join(g, List(List(1), List(2, 3)))`
  declined with "an operand of `Join` of a list of lists of run-time length that
  is not a list of lists of numbers". They now compile and give what
  `evaluate()` gives: at `g = [[5], [6, 7]]`, `[[5], [6, 7], []]` for the first
  `Join`.

- **A function that copies a variable into a local follows a new declaration of
  the variable** (CE-3549). In a session, after `let x = 3` and
  `function g() { let a = x; a }`, a later program with `let x = [1, 2]`,
  `let z = [1]` and `z = g()` was refused with `assignment-type-mismatch`, and
  `g` kept the type `() -> number`. The program is now accepted, `z` is
  `[1, 2]`, and `g` has the type `() -> list<number>`, as when `g` is defined
  after the new `x`.

- **A document row that calls a value row named as a library operator gives the
  same result in either order of the rows** (CE-3513). With a function row
  `V(i) = D(i) + 1` and a value row `D = If(True, f, f)`, where `f` is a
  function literal, `V(3)` gave `2` (the library derivative) when `V` was above
  `D`, and the row error of `V` when it was below. The type of the value of `D`
  now decides in both orders: a value that is a function, or a row `D` with an
  error, gives the row error of `V`; any other value calls the library operator.
  In the same way, a value row `W = Hold(x)`, where a row `Hold` computes a
  function, is now a field over the axis `x` in either order.

- **A divergent infinite sum is `+oo` or `-oo` also without compilation**
  (CE-3531). With `ce.jit = 'off'`, which the engine sets by itself on a page
  whose content security policy forbids generated code,
  `\sum_{k=1}^{\infty}\frac{1}{k}` and `\sum_{k=2}^{\infty}\frac{1}{k\ln(k)}`
  stayed unevaluated, and now give `+oo`, as with compilation. The same applies
  to a sum whose term does not compile, also with `ce.jit = 'auto'`. Without
  compilation, this applies only to a sum whose lower bound is at most 100 and
  whose term binds no variable (no nested sum or product).

- **A list that spreads a call that stays unevaluated keeps the call**
  (CE-3553). In Epsil, `[1, ...linearSolve([[1, 2], [2, 4]], [1, 1])]` (a
  singular matrix) gave `[1]`, and is now
  `[1, ...linearSolve([[1, 2], [2, 4]], [1, 1])]`. The same applies to `join()`
  and to other calls with a result of known length, such as `inverse()` of a
  singular matrix. This case is not yet an error: CE-3553 stays open for that
  decision.

- **Expanding a recursive lazy collection stops at the recursion limit**
  (CE-3507, CE-3591). In Epsil, after `function f(x) { x + v }`, `let v: any`
  and `v = map(f, 1..oo)`, displaying `v[1]` used to hang, even if `v` had a
  previous value. It now reports `recursion-depth-exceeded`. A read that
  finishes still works. With `function f(x) { if x == 1 { v } else { x } }`,
  `v[1][2]` gives `2`.

- **A tuple with a `filter` whose test is undecided holds the values of its
  collections** (CE-3519). In Epsil,
  `(map(x => x + 1, [1, 6]), filter([1, 2, 3], x => x > q))` with `q` that has
  no value gave the calls `(Map(…), Filter(…))`, and is now `([2,7], [])` with
  the `undecided-predicate` warning, as the list literal of the same elements
  gives.

- **A host assignment of a lazy collection that reads the name it assigns ends**
  (CE-3509). After
  `ce.box(['Assign', 'v', ['Map', ['Function', ['Add', 'x', 'v'], 'x'], ['Range', 1, 'PositiveInfinity']]]).evaluate()`
  with `v` not declared, `ce.box(['At', 'v', 1]).evaluate()` did not finish, and
  with the source `1..3` it was the error "Maximum call stack size exceeded":
  the collection was stored as it was, and its callback read `v`, the collection
  itself. The read of `v` is now a symbol with no value, as in a list literal:
  the first element is `v + 1`.

- **An integral whose bound is a matrix gives one integral for each number of
  the matrix** (CE-3499). `\int_0^{[[1,2],[3,4]]} t\,dt` evaluated to
  `[[7/2,5],[15/2,11]]`, the matrix power in the antiderivative `t²/2`, and is
  now `[[1/2,2],[9/2,8]]`, as `N()` already gave. A matrix that is not square
  gave no value under `evaluate()`. The rows of the bound are paired with the
  elements of the other list bounds, as list bounds are paired. A tuple
  integrand gives one tuple for each number, and the type of such an integral is
  now a list of lists.

## 0.229.0 _2026-12-19_

### New Features

- **`epsil fix --pipes` can shorten selections and indexed updates.** For
  example, `filter(1..10, isPrime)` becomes `(1..10)[isPrime]`, and
  `xs = replaceAt(xs, [1, 2], 0)` becomes `xs[[1, 2]] = 0`. The editor offers
  these changes individually.

- **Epsil pipelines can sort, look up keys, test membership, convert units and
  apply several functions to one input.** For example, `2 feet |> inches` gives
  `24 in`, and `[12, 18, 15] |> (min, max, mean)` gives `(12, 18, 15)`. Use
  `reverse(by(_.score))` to sort by descending score and keep ties in their
  original order.

- **Epsil brackets can select spans, project fields and update several positions
  at once.** Use `xs[2..6 by 2]` for positions 2, 4 and 6, `rows["name"]` for
  one field from every row and `m[.., 2] = 0` to clear a matrix column. In a
  parallel loop, `xs[[i, i + 1]] += [1, 1]` adds both contributions when
  successive iterations overlap.

- **JavaScript can select between lists of points of different lengths.** Each
  point must have the same number of coordinates. A recursive function can
  return one point at a leaf and several at a branch.

- **JavaScript can look up a computed string key in a dictionary.** A literal
  can hold a table of strings or a table of integers and reals. An absent key
  stays missing, including names inherited from the JavaScript object prototype.

- **A compiled JavaScript pattern can read a scalar `number` field** when the
  program builds its own variants and has no inputs or host calls.

- **JavaScript can draw random pairs for a simulation.** A local list of pairs
  drawn over one range consumes both draws per step at the declaration. Later
  reads reuse the same samples.

- **JavaScript can grow a ring buffer in a compiled call.** A procedure can copy
  the occupied cells in logical order into a fresh `array<number>` field. Other
  references to the old array keep its original cells.

- **JavaScript can compile a function that reads a name of its caller.** In
  `function root(c: real) { bisect(t => t * t - c, 0, 10) }`, the literal reads
  `c`, and the call previously declined. The literal can read locals and
  parameters, and it can call user functions.

- **JavaScript can compile a call through a parameter of a function type.** For
  example, `function slope(g: (real) -> real, x: real) { (g(x + 1) - g(x)) }`
  compiles in `slope(t => t * t, 3)`. The literal can annotate its parameters.
  Inside a user function the argument can also be the name of a function, as in
  `slope(sin, x)` or `solve(decay, 0, 1)`.

- **JavaScript can compile more local functions.** A function such as
  `let score = (i, j) => if a[i] == b[j] { 1 } else { -1 }` can read lists,
  strings and tuples of the code around it, and locals that change between two
  calls. It can also be written `function score(i, j) { … }`, passed to another
  function, and called by another local function.

- **JavaScript can compile a list of records that hold different functions.**
  For example, `map(c => c.rate(x), channels)` compiles when `channels` is
  `[channel(x => 0.5 * x, 1), channel(x => x^2, 2)]` and `channel` is a
  constructor function that stores its first argument in the field `rate`. Each
  function can read only its parameters and constants. The field can have a
  signature as its type, and a user function can pass the record on.

- **Epsil: a destructuring assignment can write elements and fields** (CE-3140).
  `(a[1], a[2]) := (a[2], a[1])` swaps two elements of a list or two cells of an
  array, and `(p.x, p.y) := (p.y, p.x)` swaps two fields of an object. These
  gave the error "expected `symbol`". The indexes are evaluated first, then the
  right side, then the targets are written from left to right:
  `(i, a[i]) := (2, 5)` writes the element at the old `i`. A function that
  writes only cells and fields in this way has the effect `state`, as for
  `a[1] = v`. A `let` pattern still takes names only. A compilation declines on
  such an assignment.

### Behavior Changes

- **Epsil: `symbol()` makes a symbol from a name that the program computes**
  (CE-3501). `[symbol("x{k}") for k in 1..2]` is `[x1, x2]`, and
  `symbol(String(nm))` is the symbol that `nm` names; both were the error
  `invalid-symbol`. An argument that is a symbol whose value is a string now
  gives that string: after `let nm = "x"`, `symbol(nm)` is `x`, where it was
  `nm`. After the first argument, a symbol whose value is an integer gives its
  digits: `[symbol("x", k) for k in 1..2]` is `[x1, x2]`, where it was
  `[xk, xk]`. Any other symbol argument still gives its own name. Any other
  argument is evaluated: `symbol("x", k + 1)` with `k = 1` is `x2`, where it was
  `x`. When its value is an error, the error is the result; when its value is
  not a string, a symbol or an integer, the result is the error
  `incompatible-type`: `symbol("x", 1.5)` was `x`. A symbol made in this way
  still cannot be used in arithmetic: `symbol(nm) + 1` is the error
  `incompatible-type`.

- **A determinant of 0 of some matrices of square roots stays unevaluated**
  (CE-3557). For a matrix of square roots whose determinant is computed as a
  float with an error bound (see Resolved Issues), a determinant of 0 that the
  bound cannot show stays `Determinant(…)`, where it was a small number:
  `Determinant([[√1009, 0, √1009], [0, √1013, √1013], [√1019, √1019, 2√1019]])`,
  whose third column is the sum of the first two. A matrix with a zero row or
  column, or with two rows or two columns that are a multiple of each other by a
  number such as `⅔` or `√2`, has the determinant `0`: the determinant of
  `[[√1009, √1013], [√2018, √2026]]` was `-2.7e-22`. A matrix of more than four
  distinct square roots, two of which have a product with no exact value, gives
  a float also when its determinant has an exact form: the block-diagonal matrix
  of `[[√1009, √1013], [√1013, √1009]]`, `[[√1019, √1021], [√1021, √1019]]` and
  `[[√1031, √1033], [√1033, √1031]]` gave `-16`, and now gives the float `-16`.

- **The `mul()` method and a dot product keep the product of two square roots
  exact when it has no single root with a radicand up to 10⁶** (CE-3435).
  `ce.parse('\\sqrt{1009}').mul(ce.parse('\\sqrt{1013}'))` returned the number
  `1010.998…`. It now returns the expression `√1009·√1013`, a `Multiply`, as the
  `Multiply` operator does; `.N()` gives the number.
  `Dot([√1009, 1], [√1013, 1])` now evaluates to `1 + √1009·√1013`. The dot
  product, the product, the power, the determinant and the inverse of vectors
  and matrices whose cells hold at most two distinct square roots stay exact
  too: the determinant of `[[√1009, 1], [1, √1013]]` is `√1009·√1013 − 1`, not
  `1009.998…`. With more distinct roots, as in
  `Dot([√1009, √1013], [√1019, 1])`, these products are still computed as
  floats, so that the size of the result stays small.

- **A `where T is P` constraint accepts a type that has a subtype that conforms,
  and the value decides when the call runs** (CE-3142). When only `integer`
  conforms to `Ordered`, a call with `7.5` gave
  `protocol-constraint-unsatisfied`. A function that calls `compare` now gives
  `protocol-implementation-missing`, and a function that calls no member of
  `Ordered` accepts `7.5`. A type with no conforming subtype, such as `string`,
  is refused as before.

- **Epsil: `(a[1], a[2]) = (a[2], a[1])` with a bare `=` is an error**
  (CE-3140), as `(a, b) = (b, a)` is. It compared the two tuples and discarded
  the result. Write `:=` to assign, or `==` to compare.

- **The effects of `g().x = v` include the effects of `g`** (CE-3140). A
  function declared `state` whose body is `g().x = 3`, where `g` has the effect
  `scope`, was accepted. It is now refused, and needs `scope state`.

- **A very long `repeat` of a `map` keeps the elements at the time of the
  `repeat`** (CE-3471). This applies to a count larger than `maxCollectionSize`;
  a shorter one did so already. With `let k = 1`,
  `let r = repeat(map(x => x + k, [1, 6]), 20000)` and then `k = 5`, `r[1]` was
  `[6,11]` and is now `[2,7]`.

- **A type test reads the numbers in a tuple, a list or a dictionary**
  (CE-3229). `(2, 3) is tuple<integer<0..9>, integer>` was `False` and is now
  `True`. `(20, 3) is tuple<integer<0..9>, integer>` is still `False`.

- **A dictionary with a field of the wrong type is refused at a parameter whose
  type is a union or a list of records** (CE-3229). With
  `f(p: record{a: integer} | string) = p`, `f({a: 1.5})` gave the dictionary. It
  is now an `incompatible-type` error, as it is at `record{a: integer}`.

- **A tuple without names is refused by a declaration whose tuple type has names
  and a range** (CE-3229). `let t: tuple<x: real<0..9>, y: real> = (3, 4)` was
  accepted, and `t.x` then gave the error `unknown-field`. The declaration is
  now an error, as it is for `tuple<x: real, y: real>`.

- **Epsil brackets accept predicates and sets.** `[3, 4, 3][set(3, 5)]` keeps
  both threes. In `xs |> _[_ > 2]` the inner `_` denotes one element. To read
  the last element, change `xs |> _[length(_)]` to `xs |> x => x[length(x)]`. A
  lone slot in `2 |> xs[_]` still takes the piped index.

### Resolved Issues

- **A pipe can convert a computed quantity even when the calculation appears
  numeric.** With `function freq(fs) { fs / 20 }`, the expression
  `freq(8000 Hz) |> kHz` now gives `0.4 kHz` where it previously reported
  `unitless-pipe`. A literal number still needs a unit.

- **Compiled code: a store in an array of a ranged integer type throws for a
  value that is not finite** (CE-3500). A random number generator that fills an
  `arrayFrom(…, "integer<0..32767>")` with `floor(x / 65536)` after
  `x = (1103515245 * x + 12345) % 2147483648` gave `[19564, 0, 0, 0, 0]` in
  JavaScript for `lcg(7, 5)`, where the interpreter gives
  `[19564, 9806, 10868, 22674, 32531]`: the remainder of a product past 2^53 is
  `NaN`, and the typed array stored `0`. The store now throws
  `incompatible-type`, as the store in an `array<integer>` does. A byte of a
  tuple cell has the same test. A channel of a `color` cell is tested when its
  value is computed from such a remainder. The code leaves the test out where it
  proves the value finite, for example a constant or the index of a loop.

- **In a Document, a value row that only names an input with no stated type is
  read as that input again** (CE-3520). With the rows `c = a` and `d = c + c^2`,
  the type of `d` was `list<list<any> | number | tuple> | number | tuple` in
  0.228.0. It is now `number`, as in 0.227.0 and as for `d = a + a^2`.

- **The options `symbolic` and `inputs` apply to a function that the expression
  names and does not call.** With `let gain: real = 2` and
  `function scaleBy(x) { x * gain }`, `compile()` of
  `sum(map(scaleBy, [1, 2, 3]))` with `symbolic: ['gain']` used the stored value
  and gave `12` for `gain = 5`. It now gives `30`.

- **A sum over a list parameter that stays unevaluated keeps the list**
  (CE-3493). With `f = r ↦ Sum(x, Element(x, r, x > t))` and `t` with no value,
  `f([1, 5])` stays unevaluated. After `t := 0`, its value gave `15`, the sum of
  the range 1..5, and is now `6`, the sum of 1 and 5. The same applies to a
  `Product`, a quantifier and a set-builder, and to a block local that holds the
  list. A list of two integers written in the clause is still a range.

- **Epsil: a `filter` of a dictionary is a dictionary, also when the variable is
  declared `any`, and a key of it can be read** (CE-3529). After
  `let d: any = {a: 1, b: 6}`, `filter(d, e => e[2] > 3)` is `{"b" -> 6}`; it
  was the set `Set(("b", 6))`. `dedup(d)` is the dictionary too. A key read of a
  filtered dictionary gave `Missing` with any type: after
  `let u = filter(d, e => e[2] > 3)`, `u["b"]` and `u.b` are now `6`, and a key
  that the filter leaves out reads as in a dictionary. A `filter` of a set in a
  variable declared `any` or `collection` is now a set when it is assigned, so a
  predicate with an effect runs once for each element and not again at each
  read: with a predicate that counts its calls, `(length(u), length(u), c)` is
  `(1, 1, 2)`, where it was `(1, 1, 4)`.

- **A numeric integral of a parameter that holds a list is a list** (CE-3495).
  After `F(x,p):=\int_0^x p t dt + p`, `F(1,[10,100]).N()` gave the matrix
  `[[15,60],[105,150]]`, where `evaluate()` gives `[15,150]`. The integrand
  `p·t` was typed `number` when `F` was defined, so the numeric integration did
  not take its list value, the integral stayed unevaluated, and the sum added
  the whole integral to each element of `p`. The integral now gives one value
  for each element of the list, and `N()` gives `[15,150]`. A product,
  `p\int_0^x p t dt`, gives `[50,5000]`, where it gave `[[50,500],[500,5000]]`.

- **Epsil: an element read of a `filter` over a function that writes a variable
  applies the function once for each element** (CE-3491). With
  `function bump(x: integer) scope -> integer { c = c + x; c }`,
  `filter(map(bump, [1, 6, 12]), x => x > 0)[1..2]` gave `[20, 27]` and left `c`
  at `27`; it now gives `[1, 7]` and leaves `c` at `7`, as
  `slice(filter(…), 1, 2)` does. The read counted the elements, a walk that
  applied `bump` to each, and then walked the collection again for each
  position. It now reads the elements by one walk. The same holds for
  `takeWhile` and `dropWhile`, for a position from the end (`[-1]`), a list of
  positions, a mask and a position past the end.

- **A numeric limit at ∞ of a function of the parity of `x` is `NaN`**
  (CE-3515).
  `ce.parse('\\lim_{x\\to\\infty}(-1)^{\\lfloor x\\rfloor}(1+\\frac{1}{\\sqrt{x}})').N()`
  gave `1.0000000000000002`, but the function has no limit: every double from
  2^53 up is an even integer, so the samples near 1 came only from there. A
  limit at ∞ whose samples come near the estimate only above 2^53 now needs the
  distance of its samples from the estimate not to drop at 2^53. A slow power
  such as `1 + x^(-1/10)` keeps its limit. An oscillation that is small next to
  a slow term is not seen yet: the limit of
  `1 + 10^{-5}(-1)^{\lfloor x\rfloor} + x^{-1/4}` is still `1.00001` (CE-3575).

- **`expand` reads the length, the maximum and the minimum of a list**
  (CE-3505). With `p(xs, t) = (t - length(xs)) * (t - 1)`,
  `expand(p([1, 2], x))` gave `x^2 - x - x * Length([1,2]) + Length([1,2])`, and
  now gives `x^2 - 3x + 2`; `coefficientList`, `factor` and `solve` read it too.
  The same holds for `max(xs)`, `min(xs)` and a range (`1..2`). A call with a
  variable in it stays: `max(x, 1)`. `PiecewiseExpand(Max([1, 2]))` now gives
  `2`.

- **A limit with a coefficient that has a value gives a value** (CE-3497). With
  `G(x) := lim_{t→∞} t/(t+x)`, `G(2)` stayed unevaluated and its `N()` was
  `NaN`; it is now `1`. With `x := 2`, `lim_{t→∞} t/(t+x)` is `1`, and
  `lim_{t→0} sin(x t)/t` is `2`. When the limit has no closed form in its
  coefficients and each coefficient that has a value has a number as its value,
  the limit is computed with these values. A closed form in the coefficients is
  kept as before: with `x := 2`, `lim_{t→1} sin(x t)/t` is `sin(x)`.

- **`solve` removes a root outside the range of the type of the unknown**
  (CE-3489). After `let u: real<0..>`, `solve(u^2 == 4, u)` gave `[2, -2]`, and
  now gives `[2]`. The same holds for `integer<0..>`, for an upper bound and for
  an open bound (`real<0<..>`). The bounds apply as an assumption does
  (`assume(u >= 0)`): when the comparison of a root with a bound is not decided,
  there is no answer and `solve` stays unevaluated (`solve(u^2 == a, u)`), and
  so it does when a bound removes a root of a periodic equation whose family has
  other roots inside the bounds (`solve(cos(u) == 1, u)` for `u: real<0<..>`). A
  base type with a range removes a root as the base type does:
  `solve(2u == 3, u)` for `u: integer<0..>` gave `[3/2]`, and now gives `[]`,
  and `solve(u^3 == 8, u)` gave the two complex roots with `2`, and now gives
  `[2]`. This holds also for a range that an assumption makes (`n: integer` with
  `assume(n > 0)`) and for a system of equations, which still does not apply the
  bounds.

- **A list of empty rows is a matrix with no column in a product** (CE-3535).
  `[[], []] * [1, 2]` gave `[[], []]`, and now gives the error
  `incompatible-dimensions` ("0 vs 2"), as `[[1], [2]] * [1, 2]` gives "1 vs 2".
  `[1, 2] * [[], []]` gives `[]`, and `[[1, 2], [3, 4]] * [[], []]` gives
  `[[], []]`, where each cell was an error. The type of the product of a
  `matrix` and a `list<number>` is now `list<number>`, without the arm
  `list<vector>`.

- **The determinant of a matrix of many distinct square roots has every digit
  right, and is fast** (CE-3557). The determinant of the 8×8 matrix of `√1009`,
  `√1010`, …, `√1072` took about 25 seconds and gave `-4.27e-12` with
  `evaluate()` and `1.41e-106` with `N()`. Both now give
  `-5.36594723493025794636e-119` at once, and `N(…, 50)` gives 50 digits. When a
  term of the determinant is a product of square roots with no exact value, the
  determinant is a float computed with more digits until an error bound shows
  that every digit is right. `N()` of the determinant of a matrix of numbers and
  square roots, written as a list of lists, a `Matrix`, a `Transpose` or a
  symbol, is computed in the same way: for the 7×7 matrix of `√(2 + i + j)` it
  gave `1.60016803758200289643e-26`, and now gives `1.60016803758195381413e-26`.

- **`Solve` over an interval or a range with a symbolic bound no longer keeps a
  root that is outside the numeric bound** (CE-3487).
  `Solve(u^2 == 4, Element(u, Interval(0, a)))` gave `[2, -2]`. It now gives
  `[2]`: `-2` is below the lower bound `0` for each value of `a`, and `Solve`
  now decides the membership of a root as `Element` does. A root whose
  membership depends on `a`, such as `2`, is still kept.

- **A `Range` with no step that counts down is no longer read as an ascending
  range** in a membership test or an assumption (CE-3487). `Range(0, -3)` holds
  `-2`, but `Element(-2, Range(0, a))` gave `False`, and
  `assume(Element(x, Range(0, -3)))` gave `contradiction`. The first now stays
  unevaluated, because `Range(0, a)` counts down when `a < 0`, and the second
  gives `ok`, with `-3 <= x <= 0`. For the same reason,
  `assume(Element(x, Range(1, n)))` with `n` free no longer records `x >= 1`:
  write `Range(1, n, 1)`, or assume `n >= 1` first, to keep the bound. A range
  that starts at a non-integer, such as `Range(0.5, 2.5)`, no longer gives
  `True` for an integer between its bounds.

- **A lazy collection given to the constructor of an object or to `arrayFrom` no
  longer changes when a variable that it reads is assigned later** (CE-3485).
  With `let k = 3`, `let o = T(f: filter(1..oo, c => c > k))`, then `k = 5`,
  `first(o.f)` gave `6`. It now gives `4`, as it does when the field is assigned
  (`o.f = filter(1..oo, c => c > k)`). The same applies to each cell of
  `arrayFrom([filter(1..oo, c => c > k)], "any")`. A field and a cell are now
  stored in the same way when the object or the array is made and when they are
  written later: a finite lazy collection that reads a variable or has an effect
  is replaced with the list of its elements, and its callback runs once, when
  the object or the array is made.

- **Epsil: `epsil check` checks the result and the declarations of a function in
  a conformance block** (CE-3527). In
  `type P2 is Q { function q(self: Self, k: string) -> integer { k } }`, the
  check gave no diagnostic, and the run gave an `incompatible-type` error. The
  check now reports `k`, as it does for the same function outside a conformance
  block. A `let` declaration in such a function whose value does not fit its
  declared type is reported too.

- **Two calls of functions whose bodies hold a decimal number are compared with
  no tolerance** (CE-3483). With `f = t ↦ 0.5t` and
  `h = t ↦ 0.5t + 0.0000000000001`, `h(3).isEqual(f(3))` gave `true`, although
  `Equal(h(3), f(3))` gave `False`: the method compared the two calls within the
  engine tolerance, as if their values were exact. It now gives `false`, and so
  does `(h(3) + 1).isEqual(f(3) + 1)`. A call of a function that a program or
  the host defines, and a symbol whose value is such a call, are no longer taken
  as exact because the arguments are exact. For a host function `F` whose
  handler returns the float `Math.sqrt(x)`, `(F(2)^2).isEqual(2)` now gives
  `false`, as `Equal(F(2)^2, 2)` does; a handler that returns the exact `√x`
  still gives `true`.

- **A sum with an undeclared symbol is typed `number`** (CE-3503).
  `ce.symbol('x').add(1)` was typed `integer`, and `Element(x + 1, Integers)`
  evaluated to `True`, although `x` can have any value. The same applied to a
  sum made with `subs()` or with `ReleaseHold`. These sums are now typed
  `number`, as `ce.parse('x+1')` is, and the `Element` test stays unevaluated.

- **`Expand` and `Factor` of an expression that holds an error no longer throw
  or print a failed assertion** (CE-3439). With
  `c = If(0 < x, Error("bad"), 0)`, `Factor(2·(-c) + 2)` threw `Not canonical`;
  it now gives `2(1 - c)`. `Expand(2·(x + c))` and `Factor(2c + 2)` gave
  `2x + 2c` and `2(c + 1)` and printed `Assertion failed` in the console; they
  give the same values and print nothing. `Expand((x + c)/2)` and
  `Factor(-c - 1)` threw too, and now give a value.

- **After a program defines its own function `Multiply`, a product that the
  arithmetic methods build is the library product** (CE-3437). With
  `q = ce.parse("\\sqrt{2}x")` made before
  `ce.assign("Multiply", ce.parse("(a, b) \\mapsto a + b"))`,
  `q.add(q).subs({ x: 10 }).N()` gave `13.41` (`10 + 2 + √2`): the product
  `2√2·x` was a call of the user function. It now gives `28.28`. The same
  applies to the products of `add()`, `mul()`, `neg()` and `pow()`, and to an
  exact radical number such as `2√2` boxed from its value. In such a scope these
  products serialize as calls of the library operator
  (`["Apply", ["Module", "Multiply"], …]`). A call `Multiply(2, 3)` that the
  program writes is still a call of the user function: `neg()`, `pow()` and
  `root()` keep it whole (`root()` split it into factors before), and `mul()`
  and `add()` no longer pass the result to the user function a second time
  (`Multiply(2, 3).mul(5)` with `(a, b) \mapsto a` gave `5` and now gives `10`).
  An extension made with `ce.declare("Multiply", …, { extend: true })` that
  changes a handler or a flag is treated as a user function for the products
  that the methods build, as it already was for `Divide`. A call of it that the
  program writes stays a call of the extension.

- **A pattern `["Subtract", "_a", "_b"]` matches `x - 2y` and `x - 3`**
  (CE-3427). `match()` puts such a pattern in canonical form,
  `["Add", "_a", ["Negate", "_b"]]`, and that form did not match a term with a
  negative coefficient. `ce.parse("x-2y").match(["Subtract", "_a", "_b"])` gave
  `null` and now gives `{ _a: x, _b: 2y }`, and the LaTeX pattern `"p-q"` gives
  `{ p: x, q: 2y }` in place of `{ p: x - 2y, q: 0 }`. A `Negate` term of every
  sum pattern is read in this way. A pattern `["Negate", "_a"]` alone still does
  not match `-2y` (CE-3555).

- **The result of `dot` or `linearSolve` is accepted where a list is expected,
  in a function whose parameters have no matrix type** (CE-3346). With
  `energy(S, n) = dot(dot(S, n), n)`, `energy([[2, 0], [0, 3]], [1, 1])` gave
  the error ``Expected `list<tuple> | matrix | tuple | vector`, got `value` ``
  and now gives `5`. The same holds for a parameter declared `list`, for
  `x = dot(A, x) + b` with `let x = [0, 0]`, and for
  `[1, ...linearSolve(A, b)]`. With an operand of unknown rank, the type of
  `Dot` is now `matrix | number | vector`, and the signature of `LinearSolve` is
  `(matrix, matrix | vector) -> matrix | vector`. The value is checked when the
  program runs.

- **A record literal is accepted by a declaration whose record type has a field
  with a range, when the value is in the range** (CE-3229). With
  `type alias px = record{a: integer<0..255>}`, `let r: px = {a: 2}` gave the
  error "The value `{"a": 2}` of type `record{a: integer}` is not compatible
  with the declared type `px`". It is now accepted, and `{a: 300}` is still
  refused. The same holds for an array cell and for an object field:
  `arrayFrom([(1, 2)], "tuple<integer<0..9>, integer>")` gave an error and now
  gives the array. Also, with the two clauses
  `f(p: dictionary<integer<0..9>>) = "lo"` and
  `f(p: dictionary<integer<10..99>>) = "hi"`, `f({a: 20})` stayed unevaluated
  and now gives `"hi"`.

- **A tuple that holds a variable is checked again when it is read** (CE-3229).
  With `a` declared `real` and the value `2`,
  `ce.assign('t', ['Tuple', 'a', 3])` for `t` declared
  `tuple<integer<0..9>, integer>`, then `a` set to `1.5`, a read of `t` gave
  `(1.5, 3)`. It now gives an `incompatible-type` error.

- **The elements of `xs |> map(f)` no longer have the type of the elements of
  `xs` when `f` is a function parameter** (CE-3459). With
  `function order(f, xs: list<list<number>>) { let values = xs |> map(f); sort(1..2, (i, j) => values[i] < values[j]) }`,
  the call `order(p => p[1], [[3, 1], [1, 2]])` gave an `incompatible-type`
  error for the comparator; it is now `[2, 1]`, as with `map(f, xs)`. The same
  holds for `xs |> map(f, _)` and for a parameter declared `f: function`. Also,
  with `function h(p) { p * 2 }`, `function g(xs) { xs |> map(h) }` and
  `g([1, 2])` gave an `incompatible-type` error; it is now `[2, 4]`.

- **`solve` gives the roots of an exponential equation when the coefficient of
  the unknown in the exponent is a decimal number** (CE-3400). In Epsil,
  `solve(exp(-0.5 * t) == 2 / 5, t)` stayed unevaluated, and now gives
  `[1.83258146374831013037 + 12.5663706143591729539i * ArbitraryInteger(1)]`,
  the same family as `solve(exp(-t / 2) == 2 / 5, t)`. With several
  exponentials, a decimal coefficient is read as the decimal that it holds, and
  the ratio of two coefficients must be a rational number with a denominator of
  at most 64: `0.5 * exp(-0.5 * t) == 0.2 * exp(-0.2 * t)` is solved, since
  `0.2 / 0.5` is `2/5`. A coefficient such as `0.33` beside `1` (the ratio
  `33/100`) still gives no answer.

- **A function reads the new type of a variable that a later program declares
  again** (CE-3449). In a session (a REPL or a notebook), after `let x = 3` and
  `function g(n: integer) { if n == 1 { x } else { 0 } }`, a later program with
  `let x = [1, 2]`, `let z = [1]` and `z = g(1)` gave the error "`z` has the
  type `list<number>`, and the value has the type `number`", and `z` kept `[1]`.
  Now `z` is `[1, 2]`, and the type of `g` is
  `(n: integer) -> integer | list<number>`, as when `g` is defined after the new
  `x`. A function that calls `g` follows too. A result type that the function
  states (`-> number`) does not change.

- **A call of a closure taken from a local list or a local record, in a branch
  whose condition is not decided, is rejected when the closure writes a
  variable** (CE-3341). In Epsil, with `C` declared `boolean` and no value,
  `do { let k = 2; let fs = [() => { k += 1; 0 }]; if C { fs[1](); k } else { 0 } }`
  kept the `if` symbolic, and evaluating it after `C` got a value gave the error
  `read-before-initialization` for `fs`. It now gives the error
  `incompatible-type` at the condition, as a direct call of such a closure does.
  The same applies to a field call such as `r.f()`. A call of a pure closure
  from a local list is still held.

- **A record field of a wider type is checked when the call of a function runs,
  as an argument of that type is** (CE-3299). With
  `function h(p: record{a: real}) { p.a }` and `let L = [1, 2]`, `h({a: L[1]})`
  gave the error "expected `record{a: real}`, got `record{a: number}`", while
  `h1(L[1])` was accepted for `h1(x: real)`. It now gives `1`. A field whose
  value is of another type is still an error, when the call runs: `h({a: S[2]})`
  with `let S = [1, "b"]`. A symbol declared `record{x: real}` at a parameter
  `record{x: integer}` now waits for its value, as a symbol declared `real` does
  at `integer`, and a record argument with a field that has no value waits too:
  with `y` declared `number` and no value, `h({a: y})` stays `h({a: y})` for
  `h(p: record{a: integer})`.

- **The product, the sum or the difference of a matrix in a variable and a
  vector can be stored in a list variable** (CE-3447). In Epsil, with
  `let L = [[1, 2], [3, 4]]` and `let z = [1]`, `z = L * [1, 2]` gave the error
  "`z` has the type `list<number>`, and the value has the type
  `list<integer | list<number>>`", and now gives `[5, 11]`. With
  `let z = [[1]]`, `z = L + [1, 2]` gives `[[2, 3], [5, 6]]`. For
  `L: list<list<number>>` and a vector `v`, the type of `L + v` is now
  `list<list<number>>`, and the type of `L * v` is
  `list<list<number>> | list<number>`, because the rows of `L` can have
  different lengths: with `L = [[1, 2], [3]]`, `L * [1, 2]` is `[[1, 2], [6]]`.
  The same holds for the sum of a list of points and a list of lists of points.

- **A `let` variable that holds an integer is accepted by a `where T is P`
  constraint that `integer` meets** (CE-3142). When `integer` conforms to
  `Ordered` and `smaller(a: T, b: T) -> T where T is Ordered` calls `compare`,
  `let x = 7` and then `smaller(x, 3)` gave the error
  `protocol-constraint-unsatisfied`, because the type of `x` is `number`. It now
  gives `3`. The same holds for `let xs = [7, 12]` with `smaller(xs[1], xs[2])`,
  and for a conformance of `list<T>` that depends on `T`.

- **A `filter` of a dictionary whose function has an effect is computed once**
  (CE-3469), when it is assigned, passed to a function or to `print`, or is an
  element of a literal, as a `filter` of a list is. With `let c = 0`,
  `function keep(v: integer) scope -> boolean { c = c + 1; v > 3 }` and
  `let u = filter({a: 1, b: 6}, e => keep(e[2]))`, each read of `u` called
  `keep` again: `(length(u), length(u), c)` gave `(1, 1, 4)` and now gives
  `(1, 1, 2)`. `print` of the `filter` wrote the call and now writes
  `{"b" -> 6}`. The same holds for a `join` of such a `filter` with a
  dictionary.

- **A `repeat` of a `map` or of another lazy collection gives the values**
  (CE-3471). `print(repeat(map(x => x + 1, [1, 6]), 2))` wrote
  `[Map((x) => x + 1, [1,6]),Map((x) => x + 1, [1,6])]` and now writes
  `[[2,7],[2,7]]`. The same holds for `arrayFrom`, `setFrom` and `tupleFrom` of
  such a `repeat`.

- **An object cannot be built with a field that does not hold its declared
  record type** (CE-3477). After
  `type t = object{c: record{x: number, r: number}}` and `let a = {x: 1, q: 3}`,
  `t(c: a)` gave an object whose field `c` had no `r`. It now gives the error
  `incompatible-type`, as `t(c: {x: 1, q: 3})` does. The same holds for a
  function declared with `ce.declare()`: its `evaluate` handler does not run
  when the value of an argument does not fit a parameter typed as a record, as a
  dictionary, or as a list or a tuple of them. With the signature
  `(record{x: real}) -> string`, a handler was called with `{y: 1}`, and with a
  record whose field `x` is `NaN`. A dictionary at a parameter of a scalar type,
  such as `number`, is refused in the same way.

- **Epsil: `epsil check` reports a variable of the wrong type in a case of a
  `match`** (CE-3453). In
  `function f(k: string) -> integer { match k { "a" => 1; _ => k } }`, the
  result `k` gave no diagnostic, and the call `f("b")` failed. The check now
  reports `k`, as it does in a branch of an `if`. It also reports a declaration
  in a case, such as `_ => { let x: integer = k; x }`.

- **Epsil: `epsil check` does not report a parameter without a type because
  another branch uses it as a number** (CE-3453). The function
  `f(v, kind: string) -> string = if kind == "num" { String(v + 1) } else { v }`
  gave an error at the result `v`, although `f("z", "str")` gives `"z"`. It now
  gives no error, and neither does an element of such a parameter (`v[1]`). As a
  result, `function f(v) -> string { let t = v + 1; v }` is no longer reported
  before the run; the call `f(1)` still gives the error.

- **`NDSolve` and `NDSolveFunction` solve an equation that is not compiled**
  (CE-3226). With `ce.jit = 'off'`, which the engine also sets by itself on a
  page whose content security policy forbids generated code,
  `ndSolve(D(a(t), t) == -0.5 * a(t), a, (t, 0, 3), 1, 4)` gave its call back.
  It now gives the five points that it gives with `'auto'`:
  `[[0,1],[0.75,0.687…],…,[3,0.223…]]`. An equation that does not compile, such
  as `D(a(t), t) == integrate(s * t, (s, 0, 1))` or one that calls a function of
  the host, is now solved too, with either setting. These solutions are slower
  than compiled ones.

- **A list scaled by a symbol of type `unknown` has cells of type `number`**
  (CE-3522). In a Document with the rows `b = a` and `K = b·[1, 2, 3]`, the type
  of `K` was `vector<integer^3>`, so a host could read `K` as a list of whole
  numbers for any `a`. It is now `vector<3>`, as for `K = a·[1, 2, 3]`. The same
  applies to `b + [1, 2, 3]` and `b - [1, 2, 3]`.

### Performance

- **Epsil: a loop that appends to a list with `out = [...out, v]` no longer
  checks each element of the list again at each turn** (CE-3494). 2,000 turns of
  `for k in 1..n { out = [...out, k * k] }` took 2.0 s, and now take 0.16 s;
  with a pair `(k, k * k)` in place of `k * k`, 7.6 s and now 0.3 s. The time
  was multiplied by about 4 when the number of turns doubled, and now by
  about 2. This applies when the elements are numbers, strings, or tuples or
  lists of these, and the list has at most `ce.maxCollectionSize` elements. A
  list of records gains less. Each turn still copies the list, which is a small
  part of the time at these lengths. The compiled JavaScript of such a loop
  still takes a time that grows with the square of the length (CE-3585).

- **Epsil: a second read of a `map` keeps the elements of the first read also
  when its function gives an unknown to an operator that holds its operands**
  (CE-3462). With `function f(n) { polynomialDegree(x^n, x) }` and
  `let r = map(n => f(n), 1..3)`, `[listFrom(r), listFrom(r)]` called `f` 6
  times. It now calls it 3 times, as for the body `x^n`. The same applies to
  `replaceAll(x^n, Rule(x, 2))` and `polynomialQuotient(x^n, x, x)`, and to a
  `const` or a parameter that holds the `map`.

- **Compiled JavaScript can write an array scan directly into its result list.**
  A forward or backward scan that fills every cell of a private real array and
  ends in `listFrom` can skip the copy. Each call still returns a fresh list.

## 0.228.0 _2026-12-18_

### New Features

- **JavaScript `broadcastAsync()` reuses calculations within each chunk**
  (CE-3492). With `frameInputs: ['t']`, a worker or the calling thread can
  compute `sin(t)` once for the chunk and reuse it at every point. The same hint
  works for index tables in bounded sums.

- **JavaScript can compile a comprehension of several generators with a
  condition after the last one.** For example,
  `[i * j for i in 1..n, j in 1..n if i < j]` previously declined.

- **JavaScript can compile a direct procedure call on an engine object.** A call
  such as `heapPush(h, 2)` updates the supplied heap and returns `NaN` for
  `Nothing`. Each run sees the previous run's changes.

- **Compiled JavaScript can read a cursor's `list<character>` field.** A
  function called with an engine object can count characters, read one character
  or join a range. It sees the current list on every run.

- **JavaScript can look up string keys in a live object's `dictionary<integer>`
  field.** A compiled call sees a replacement dictionary on the next run. Other
  fields can have unsupported types if the call leaves them alone.

- **JavaScript can compile objects with real-valued state.** A controller or
  filter can keep its running total in a `real` or `number` field. Reading a
  complex or symbolic value in such a field throws a `TypeError`.

- **JavaScript can compile a call with an engine object as a direct argument.**
  For a queue with an integer size and a numeric array, repeated calls see
  earlier updates. Two arguments referring to the same queue continue to share
  it.

- **JavaScript can compile more solvers that update a local copy of a list.**
  After `let y = c`, a function can use
  `y[i] = c[i] - sum([2 * y[j] for j in 1..i - 1])` to read earlier entries
  while leaving the numeric list `c` unchanged.

- **JavaScript can compile calls that pass a list of named tuples or records to
  a parameter declared with the same element type.** For example, a call that
  builds a list of edges with `[Edge(u, v, 1) for (u, v) in pairs]` and passes
  it to `edges: list<Edge>` previously declined. It now compiles even when
  `pairs: list` receives integer pairs, preserving both integers.

- **JavaScript can compile more direct calls to local helpers.** A helper can
  initialize a local value on each call or use a nested predicate such as
  `v => v <= t` to count observations below a threshold. It can capture numeric
  scalar or vector parameters of the enclosing function. Earlier locals in the
  same block must still be numeric scalars written only at declaration. In a
  comprehension with one unfiltered `Range` clause, the bounds use the outer
  scope and the index binds only in the element expression.

- **A Document host that samples one point at a time can get `callSiteTypes` for
  an argument that reads a field axis** (CE-3076). Set the new option
  `fieldSamples: 'scalar'` of `DocumentSyntax`. With the field axes `u` and `v`
  declared `real` and the value row `a = (u, v, 3)`, the formula `f(a)` gave no
  type for the parameter of `f`. With the option, it gives
  `tuple<real, real, real>`. In a formula row, an argument stays without a type
  when one of its axes is declared as a list or is not declared. In a field
  definition, each axis is a `real`. The default is unchanged.

### Performance

- **Compiled JavaScript builds fewer temporary lists** (CE-3498).
  `[x * x for x in xs if x > 0]` fills one list in one loop, and
  `trace(dot(A, B))` computes only the diagonal of the product.
  `[sum(row^2) for row in A]` builds only its result.
  `drop(xs, 1) - take(xs, n - 1)` builds one list instead of three.
  `max(xs) - min(xs)` runs one loop instead of two.

- **Compiled JavaScript can reuse the previous value in an array scan.** Forward
  and backward loops over private real arrays can keep the last store in a local
  variable. Arrays visible to a host callback still read the current cell.

- **Compiled JavaScript can read neighboring list elements in one loop.** A heat
  solver that pads a list and drops two entries from opposite ends can now
  compute both neighbors without constructing three temporary lists per step.
  Length checks and the final output list are preserved.

- **Compiled JavaScript creates temporary real arrays faster.** A solver that
  uses `arrayFrom(repeat(0.0, n), "real")` for local scratch space can allocate
  zeroed storage directly. Each call still gets fresh storage, and allocation
  and creation hooks still run when installed.

### Behavior Changes

- **Epsil pipes accept replacement rules.** `x^2 + 2x + 1 |> x -> 1` now gives
  `4`. Earlier versions reported a wrong-arrow error. Write `=>` for a function
  stage. `[1, 2, 3] |> x -> x^2` now warns and returns the unchanged list. A
  rule list makes one pass over the formula. MathJSON `Pipe` lowers a known rule
  stage to `ReplaceAll`.

- **`Equal` of two sets stays unevaluated when a free variable decides it.**
  `{x, 1} = {y, 1}` and `{x, 1} = {2, 1}` evaluated to `False`, although the
  sets are equal for some values of `x` and `y`. They now stay as they are, and
  `isEqual()` gives `undefined`, as for two lists. The answer is still `False`
  when no value can make the sets equal, as for `{x, 1} = {x, 2}`.

- **`Symbol` with a name written out as text is the symbol itself.** In an Epsil
  expression, `symbol("x")` is now the same as `x`, with the type and the value
  of `x`. With `let x = 5`, `symbol("x")` gave `x`, and now gives `5`. A name
  given by a variable, as in `symbol(x)`, works as before. The variable of `D`,
  `integrate`, `solve` or `sum` must still be written as `x`.

- **An infinite lazy collection whose function reads the variable that it
  initializes gives an error.** In Epsil, `let v = map(x => x + v, 1..oo)` and
  then `v[1]` never finished. It now gives the error
  `read-before-initialization`, as the same program gives with `1..3`. A
  recursive definition of this form is also an error now: `fibs[6]` gave `8`
  with
  `let fibs = map(n => if n < 3 { 1 } else { fibs[n-1] + fibs[n-2] }, 1..oo)`.
  Define a recursive function and map it. Some reads that are not direct are not
  found, and can still run without end: a read in a function declared with
  `function`, in a function that calls itself, or in a function or a collection
  held in a list or a tuple, and a call `v(x)`.

- **The numeric limit of a function that oscillates is `NaN` when the function
  has the same value at each distance that is a power of 8** (CE-3445). The
  `.N()` of the limit of `(x + 1)cos(πx)/x` at infinity was `1`, and is now
  `NaN`. The limit of a function that converges too slowly for the numeric
  method is now `NaN` too: `NLimit(10 + 1/(ln(x) - 1), 0)` was `9.99866`, and
  the limit is 10. A limit approached as a very small power, such as
  `NLimit(1 + x^0.05, 0)`, was `1` and is now `NaN` for the same reason.

### Resolved Issues

- **The elements of `scan(xs, f)` no longer have the type of the elements of
  `xs` when the result type of the function `f` is not known** (CE-3461). With
  `function g(f, xs: list<string>) { let v = scan(xs, (a, b) => f(a, b), 0); v[2] + 1 }`,
  the call `g((a, b) => a + 1, ["a", "b"])` gave an `incompatible-type` error,
  because the numbers in `v` were typed as strings; it is now `3`. A function
  that only returns its parameters, such as `(a, b) => a if a > b else b`, keeps
  the type of the elements of `xs`. A `scan` of a string with a named function
  is a list, as it is when the function is written in the call: with
  `function last(a, b) { b }`, `scan("abc", last)` was `"abc"` and is now
  `["a", "b", "c"]`.

- **`map` over all but the last element of a sorted list without duplicates
  gives a list** (CE-3419). In Epsil, a program that ends with
  `map(c => c, most(sort(unique([3, 1, 2]))))` stayed unevaluated and now gives
  `[1, 2]`. The same holds for `rotateLeft` and `rotateRight` in place of
  `most`: `map(c => c, rotateLeft(sort(unique([3, 1, 2])), 1))` gives
  `[2, 3, 1]`. The call still stays unevaluated when the list comes from a `map`
  of a function defined in the program, as in `unique(map(f, [1, 2]))`. Give the
  source a name in that case: `let v = most(sort(unique(…)))`, then
  `map(c => c, v)`.

- **JavaScript batches can reuse calculations even when some named sliders are
  unused** (CE-3490). Supply the same `frameInputs` list to several formulas.
  Each compile ignores names outside its parameters, including names read only
  through `vars`.
- **A document row that calls a value named `D` or `Sin` gives the same result
  above and below the row that defines the value.** With
  `createDocumentEnvironment()` and the value row `D`, whose value is the
  function `t ↦ 2t`, the row `W = D(3)` gave an unevaluated derivative when it
  was above `D`, and now gives `6`, as below it. The function row
  `V(i) = D(i) + 1` gave `2` for `V(3)` when it was above `D`. It is now the
  same row error in both orders, as for a value named `Q`. A call of a row named
  `ErrorCode` also no longer depends on the order of the rows. The result can
  still depend on the order when the function is computed, as in
  `D = If(c, t ↦ 2t, t ↦ 3t)`, or when the row `D` has an error.

- **The error for a default value `missing` or `nothing` names forms that a
  function definition accepts.** For `f(n: integer, start: list = missing)`, it
  said to leave the parameter optional, which Epsil has no syntax for. It now
  says to write a constant such as `0` or `[]`, or to define a second function
  without the parameter.

- **A function can read `x[1]`, call `norm(x)` and then replace an element of
  `x` when the parameter `x` has no type.** In Epsil, with
  `let a = norm(x) if x[1] >= 0 else 1` and then `replaceAt(x, 1, a)` in the
  body of `f(x)`, `f([3, 4])` gave an error that `replaceAt` got a `tuple`, and
  now gives `[5, 4]`. The assignment `v[1] = a` after `let v = x` works too.

- **Arithmetic on a symbol made from a string is accepted.** In Epsil,
  `symbol("x") + 1` gave the error ``expected `number`, got `symbol` ``, and now
  gives `x + 1`. Functions, derivatives and integrals accept it too:
  `D(symbol("x")^2, x)` is `2x`. A name that is computed, as in
  `symbol("x{k}") + 1`, is still an error.

- **`Expand`, `Factor` and the polynomial operators read an element of a
  range.** In Epsil, with `f(xs, t) = (t - xs[1]) * (t - xs[2])`,
  `expand(f(1..2, x))` gave
  `x^2 - x * At(1..2, 2) - x * At(1..2, 1) + At(1..2, 1) * At(1..2, 2)`, and now
  gives `x^2 - 3x + 2`, as with the list `[1, 2]`. The same applies to `First`
  and `Last`, and to other collections that hold no variable, such as
  `[k for k in 1..2]` and `reverse([1, 2])`.

- **The error of `Count` with a function that does not give `True` or `False`
  names `Count`, the element and the value.** It named a `Filter` that the
  program does not have. `count(["a"], x => x < 0)` in Epsil gave the message
  `Filter predicate must return "True" or "False".`, and now gives
  ``The function of `Count` must give `True` or `False`, but it gave `"a" < 0` for `"a"`.``
  When the type of the function shows the problem, as for
  `count([1, 2], x => x + 1)`, the message gives the types:
  ``expected `boolean`, got `number` ``. The message for a function of `Count`,
  `CountIf`, `Filter`, `Find` and similar operators also no longer reports a
  local function, or a parameter that holds a function, as an unknown symbol.

- **A function defined as a definite integral, a limit or a series, called with
  two lists, gives one value for each pair.** With
  `F := (x, p) ↦ ∫_0^x p·t² dt`, `F([1, 2], [10, 100])` was
  `[1/3 * [10,100], 8/3 * [10,100]]`, and is now `[10/3, 800/3]`, the values of
  `F(1, 10)` and `F(2, 100)`. `N()` gave a 2×2 matrix and now gives two numbers.
  With the limit of `p·t` as `t` approaches `x`, the same call was
  `[[10,100], 2 * [10,100]]`, and is now `[10, 200]`. Lists of different lengths
  are an `incompatible-dimensions` error. With one list, `F(1, [10, 100])` was
  `1/3 * [10,100]` and is now `[10/3, 100/3]`. `N()` reads a range at a bound,
  such as `Range(1, 3)`, as a list.

- **A limit at a list of points is computed at each point.** The limit of
  `sin(t)/t` at `[0, 1]` was `[NaN, sin(1)]`, and is now `[1, sin(1)]`. Where
  the limit does not exist, the element stays unevaluated: for `1/t` at
  `[0, 1]`, the first element was `~oo`.

- **An equation that `Solve` or `NSolve` cannot solve takes the values of the
  function, block or iteration it leaves** (CE-3474). With
  `f(a) = solve(cos(x) == a*x, x)`, `f(1)` and `f(2)` both gave the equation
  `cos(x) = a*x`, and now give `cos(x) = x` and `cos(x) = 2x`. An unknown with
  the name of something in the argument is renamed, so `f(x + 1)` is an equation
  in `x_1`. The same applies to a `JacobianMatrix` in a branch that is not
  decided yet.

- **A subscript reads the index of a sum in an integral, a derivative or a
  limit** (CE-3478). The sum over `i` from 1 to 2 of the integral of `x * y_i`
  from 0 to 1 gave `y_i`, and now gives `y_1/2 + y_2/2`.

- **A derivative with a symbolic order, or a formula with an `evaluate(...)`, in
  a branch that is not decided takes the values of its function** (CE-3482).
  With `f(a, n) = if u > 0 { D(a*x^5, [x, n]) } else { 0 }`, `f(2, 3)` gave
  `60*a*x^2` once `u` was 1, and now gives `120*x^2`.

- **An integral, limit or series whose whole formula is one local gives the
  value of the local** (CE-3484). `do { let p = x^2; integrate(p, (x, 0, 1)) }`
  gave `p`, which has no value outside the block, and now gives `x^2`.

- **An assignment in a `for` loop stores the value of the loop variable in an
  integral that stays symbolic** (CE-3476). A loop that collected integrals gave
  the same integral for each turn.

- **A function passed as an argument keeps its own `x` when a formula calls it**
  (CE-3486). With `f(g) = integrate(g(x), (x, 0, 1))`, `f(t => t + x)` gave `1`
  and now gives `x + 1/2`. `D`, `Limit` and `Series` had the same defect.

- **A derivative, series or indefinite integral in a branch that is not decided
  no longer gives a result in `x_1`** (CE-3488). With
  `f(a) = if u > 0 { D(a*h(x), x) } else { 0 }`, `f(x)` gave `x*h'(x_1)` once
  `u` was 1, and now gives `x*h'(x)`.

- **`isEqual()` of two sets compares the values of their elements.** An element
  that was not evaluated made two equal sets different:
  `ce.parse('\\{\\cos 0, 2\\}').isEqual(ce.parse('\\{1, 2\\}'))` was `false`,
  and is now `true`. The same applies to a set comprehension over a finite
  domain, to a symbol with a value, and to two exact constants that are written
  differently, as in `{ln 6}` and `{ln 2 + ln 3}`.

- **A lazy collection stored in a dictionary or a set keeps the values that its
  variables have at the assignment**, as one stored in a list or a tuple does.
  In Epsil, with `let k = 3`, `let d = {a: filter(1..oo, c => c > k)}` and then
  `k = 5`, `first(d.a)` gave `6` and now gives `4`. The same applies to a
  collection with more than `ce.maxCollectionSize` elements.

- **The comparison methods compare a finite sum by its exact value.** The
  rounding of the terms made a sum different from its value:
  `ce.parse('\\sum_{n=1}^{40} 3^{-n}').isEqual(ce.parse('\\frac{1-3^{-40}}{2}'))`
  was `false`, and is now `true`; `isLess()` was `true`, and is now `false`.
  With `y` assigned `1/3`, the same applies to `y·ln 6` and `ln(6)/3`, to
  `y·(3+3i)` and `1+i`, and to `If(True, 3y, 0)` and `1`. Only two exact
  expressions whose numeric values agree within the tolerance are evaluated
  exactly. For a sum of many terms, such a comparison is slower.

- **`isEqual()` of two points compares their exact coordinates.** A coordinate
  computed from a fraction made two equal points different: with `y` assigned
  `1/3`,
  `ce.box(['Tuple', ['Multiply', 3, 'y'], 2]).isEqual(ce.box(['Tuple', 1, 2]))`
  was `false`, and is now `true`. The same applies to a symbol that holds a
  point and to a scaled point such as `y·(3, 6)`. Two exact coordinates are
  compared with no rounding: `(1 + 10⁻⁴⁰, 2)` was equal to `(1, 2)`, and is now
  different.

- **CE-3455, CE-3457** An element of a row produced by a comprehension and a
  coordinate of a sum of lists or points can be indexed even when the input
  element type is unknown. Compiled functions now decline a point returned where
  a number was declared.

- **`Solve` and `NSolve` give the error `read-before-initialization` when the
  equation reads a variable that a `let` declares without a value**, as `D` and
  `Integrate` do. In Epsil, after `let a: real`, `solve(u == a, u)` gave `[]`,
  which states that there is no root. A linear system gave an answer with the
  symbol `a`, and an equation with no solution in closed form stayed
  unevaluated: both now give the error. With `ce.declare('a', 'real')`, the
  answer is still `[a]`.

- **`Dedup` (`dedup` in Epsil) calls the function of its source once for each
  element.** A function that writes a variable or prints was called two or more
  times for each element, and the result could be wrong. With `let c = 0` and
  `function bump(x: integer) scope -> integer { c = c + x; c }`,
  `dedup(map(bump, [1, 6, 12]))` gave `[20,26,38]`, and now gives `[1,7,19]`.
  The same applies to a collection made from a `dedup`, as in
  `map(x => x + 1, dedup(map(bump, [1, 6, 12])))`.

- **`Sum`, `Product`, `ForAll`, `Exists` and `ExistsUnique` read a list that a
  variable holds.** With `L` assigned `[1, 2, 3]`,
  `ce.box(['Sum', 'k', ['Element', 'k', 'L']]).evaluate()` stayed unevaluated,
  and is now `6`. Only a set held by a variable was read. The same applies to
  any finite collection of at most 1000 elements that a variable holds, such as
  a `Range` or a `Take`. The index takes the elements of the collection: with
  `L` assigned `[1, 5]`, the sum is `6`. A list of two integers that is written
  in the clause is still a range: the sum of `k` for `k` in `[1, 5]` is `15`. A
  collection computed by a function with an effect, or that draws random
  numbers, is not read, and the expression stays unevaluated.

- **An index over a row of two integers takes the elements of the row.** The row
  was read as a range in a nested `Sum`, `Product`, quantifier or set
  comprehension. The sum, for `r` in `[[1, 5], [2, 9]]`, of the sum of `x` for
  `x` in `r` was `59`, and is now `17`. With the same list, "there is an `r`
  that has an element equal to 3" was `True`, and is now `False`.

- **A copy with one field changed of a variable with no declared type is
  accepted where a record is expected** (CE-3358). After
  `type alias bond = record{face: number, coupon: number}`,
  `price(b: bond) = b.face * b.coupon` and `let b5 = {face: 100, coupon: 0.05}`,
  `price(b5)` gave `5`, but `price({...b5, coupon: 2})` gave
  ``error: Expected `bond`, got `dictionary<number>` ``. It now gives `200`. The
  fields of the copy are checked when the call runs, as they are for `b5`. A
  written field that the record does not have (`{...b5, z: 2}`) is still refused
  before the program runs. The same holds for a copy of a parameter with no
  declared type, `bump(b) = price({...b, coupon: 2})`.

## 0.227.0 _2026-12-18_

### New Features

- **The `PDF` of the Poisson, binomial, negative binomial, chi-square, gamma,
  beta and F distributions compiles to GLSL and to `interval-js`.** Both
  declined in 0.226.0. With `a` declared `real` and `k` declared `integer`,
  `compile(ce.expr(['PDF', ['PoissonDistribution', 'a'], 'k']), { to: 'glsl' })`
  gives the code `_gpu_ir_poissonmass(k, a)`, a single-float port of the
  JavaScript function. On `interval-js` the result encloses the density over the
  input boxes: at `a = 1000`, `k = 1000` it is
  `[0.012614611348700495, 0.01261461134874251]`. The result is wide when both
  the point and a parameter are boxes and the parameters are large.

- **JavaScript can compile `IndexOf` in a numeric helper called with literals.**
  The list and search value must survive conversion to JavaScript numbers. This
  covers the Epsil barycentric interpolator.

- **A local JavaScript helper can read numeric parameters of its enclosing
  function.** The compiler also accepts a known callback parameter in `Map` over
  numbers. These changes cover the American and European option trees in the
  Epsil `crr` example. They also let `gaussLegendre` compile with the node count
  as an integer input.

- **Compiled JavaScript can build trajectories of vector pairs.** The Epsil
  `verlet` example now compiles for the Kepler orbit with a known force function
  and two fixed-width starting vectors.

- **JavaScript can compile local tables of mutable number arrays.** Each row is
  allocated separately. A local alias of a row sees updates through the original
  table. The graph examples now compile closed calls to `floydWarshall` and
  `maxFlow`.

- **Compiled JavaScript can list the distinct strings in a local set and test
  membership in a set of integers.** An eager set comprehension can take a
  snapshot of bounded integer array cells. This lets the Epsil applications
  compile closed calls to `minimalCover` and `greedyColouring`.

### Resolved Issues

- **An integral, limit, series or derivative that stays symbolic takes the
  values of the function, block or iteration it leaves** (CE-3410). With
  `f(a) = integrate(max(a, sin(x*w)), (x, 0, 1))`, `f(2)` gave the integral of
  `max(a, sin(x*w))`, where `a` has no value, and now gives the integral of
  `max(2, sin(x*w))`. `sum(integrate(max(m, sin(x*w)), (x, 0, 1)), (m, 1, 2))`
  gave twice one integral in `m` and now gives the sum of two integrals. The
  same applies to a formula in a branch that is not decided yet. A global
  variable keeps its name in the formula, as before. A variable of the formula
  that has the name of something in the value is renamed, so `f(x)` is the
  integral of `max(x, sin(x_1*w))` over `x_1`. An assignment stores the values
  too: after `let r = integrate(max(k, sin(x*w)), (x, 0, 1)); k = 7`, `r` keeps
  the earlier value of `k`. The same is true for a parameter in a stored branch,
  as in `let r = if u > 0 { k } else { 0 }`.

- **The derivative of a function defined as a sum is right when its parameter
  has the type `broadcastable<number>`** (CE-3412). With `b(x)` defined as the
  sum of `(m + 1) * (x/2)^(2m + 3)` for `m` from 0 to 4, `D(b(x), x)` gave
  `15 * D((x/2)^(2m + 3), x)`, with a free `m`, and now gives the polynomial.
  The sum over `i` from 1 to 2 of the derivative of `i * x_i * y_i` in `x_i`
  gave `i * y_1 + i * y_2` and now gives `y_1 + 2 * y_2`.

- **A function with a `broadcastable` result compiles when it is called with a
  list of points** (CE-3414). With `F` declared
  `(P: collection<any> | tuple) -> broadcastable<tuple>` and the body `M - P`,
  where `M` is a point, the call `F(Q)` of a list of points `Q` declined and now
  compiles. Since 0.225.0 the engine can infer such a result where it inferred
  `any` before, so a function that compiled in 0.224.0 could decline.

- **The derivative of a sum over a collection held by a variable is computed
  again** (CE-3406). With `L` assigned `[1, 2, 3]`, the derivative in `x` of the
  sum of `k * x` for `k` in `L` stayed unevaluated in 0.225.0 and 0.226.0, and
  is now the sum of `k` for `k` in `L`. A variable with no value gives the same
  result. When the collection is infinite, the derivative is given only if it
  has a closed form, as before.

- **The compiled `CDF` of a gamma or a chi-square distribution keeps its digits
  in the lower tail.** With `a`, `b` and `x` declared `real`,
  `compile(ce.expr(['CDF', ['GammaDistribution', 'a', 'b'], 'x'])).run({ a: 2, b: 1, x: 1e-10 })`
  gave `0` and now gives `4.9999999996666536e-21`, as the interpreter does. The
  code calls the lower regularized incomplete gamma function and no longer
  computes `1 - GammaRegularized(a, x/b)`. It gives `NaN` for a parameter
  outside the domain of the distribution.

- **`Print` (`print` in Epsil) writes the elements of a finite lazy collection
  whose function has an effect** (CE-3356). With `let c = 0` and
  `function bump(x: integer) scope -> integer { c = c + x; c }`,
  `print(map(bump, [1, 6, 12]))` wrote `Map(bump, [1,6,12])` and did not call
  `bump`; it now writes `[1,7,19]`, and `c` is then `19`. This includes a
  function that prints or draws a random number, as in
  `print(map(x => random(), 1..2))`. A `zip`, a `slice`, a `differences`, a
  `rotateLeft` or a `rotateRight` of such a collection is now computed once when
  it is passed to a function, too: with `function two(xs) { (xs[1], xs[1]) }`,
  `two(zip(map(bump, [1, 6]), [1, 2]))` gave `((1, 1), (2, 1))` and now gives
  `((1, 1), (1, 1))`. `print` still writes the call for a collection with no
  last element (`map(bump, 1..oo)`), for one that can have more than
  `maxCollectionSize` elements (for a `filter` or a `takeWhile`, the length of
  its source counts), and for a `filter` of a dictionary whose function has an
  effect.

- **`simplify()` moves the sign out of an odd or even function when the argument
  is a product with a factor written negative, or a quotient with a denominator
  written negative** (CE-3354). `erf(2(a + b)) + erf(2(-a - b))` and, in Epsil,
  `sin(c * (a + b)) + sin(c * (-a - b))` were unchanged and are now `0`.
  `sinh(c * (-2a - 3b))` is now `-sinh(c * (2a + 3b))`, and `sin(x / (-k - 1))`
  is `-sin(x / (k + 1))`. One case is not fixed: a difference, as in
  `erf(a - b) + erf(b - a)`, is still unchanged (CE-3463).

## 0.226.0 _2026-12-18_

### New Features

- **Compiled JavaScript can use a local mutable object as a priority queue.**
  Helpers share its integer fields and arrays of integers or numbers. A caller
  unpacking a heap entry can recover a proven integer vertex alongside a real
  key. It can also unpack a pair of lists with run-time lengths. Together these
  changes let the Epsil graph example compile closed calls to `dijkstra` and
  `shortestRoute`.

- **The `PDF` of the Poisson, binomial, negative binomial, chi-square, gamma,
  beta and F distributions compiles to JavaScript.** 0.225.0 declined them
  because the closed form of each overflows at parameters of a few hundred. The
  code now calls a function of the runtime that has a value there: with `a`
  declared `real` and `k` declared `integer`,
  `compile(ce.expr(['PDF', ['PoissonDistribution', 'a'], 'k'])).run({ a: 1000, k: 1000 })`
  gives `0.012614611348721503`. The value is 0 off the support, and `NaN` for a
  parameter outside the domain of the distribution. GLSL and the interval target
  still decline these, and a hypergeometric distribution declines on every
  target.

### Behavior Changes

- **Compiled `Mod` and `Remainder` of an integer beyond the safe integers give
  `NaN`** (CE-3234) in JavaScript, as `GCD` and `LCM` do. They gave the
  remainder of a rounded number: `Mod(n * n, 7)` at `n = 1000000001` was `6` and
  is now `NaN`; the exact value is `0`. A random-number generator such as
  `x = (1103515245 * x + 12345) % 2147483648` gave wrong numbers with no
  message. A comparison with `NaN` is false, so a test such as `n * n % 2 == 0`
  is now false at `n = 1000000002`. One case is not fixed: an array of integers
  holds no `NaN`, so a program that stores such a remainder in one, such as the
  seed table of the Mersenne Twister, throws an `incompatible-type` error. For
  exact values use `mode: 'bigint'` or the interpreter.

- **The closed form of the `CDF` of a normal distribution is written with
  `Erfc`** (CE-3394). `CDF(NormalDistribution(0, 1), x)` evaluated to
  `1/2 * (Erf(√2/2 * x) + 1)` and now evaluates to the equal
  `1/2 * Erfc(-√2/2 * x)`. `simplify()` combines the terms of a sum with `Erfc`:
  `Erfc(x) + Erfc(-x)` gives `2`, `Erfc(x) + Erf(x)` gives `1` and `Erfc(x) - 1`
  gives `-Erf(x)`.

- **A function defined as an antiderivative reads the variables of its closed
  form when it is called** (CE-3279). With `a = 5` and `F := x ↦ ∫ a·x dx`,
  `F(2)` was `2a` and is now `10`, as for a function defined as a derivative.
  The integral itself still takes `a` as a literal name: `∫ a·x dx` gives
  `1/2 * a * x^2`. With `n = -1`, `∫ x^n dx` called at 1 uses the general form
  `x^(n + 1) / (n + 1)`, so it gives `~oo`.

- **Epsil: the diagnostic for an unclosed extended string holds its closing
  delimiter** (CE-1578). The argument of the
  `string-literal-closing-delimiter-expected` diagnostic that `parseEpsil()`
  gives for `let t = ##"abc` was `##"`, the opening delimiter, and is now `"##`.
  For `##"""` it is `"""##`. The text of `epsilDiagnosticMessage()` and the
  fixit are unchanged. A host that reversed the argument must now use it as it
  is.

- **A value of a type with a constructor holds the elements of a collection that
  it is made with** (CE-3178), as a list or a tuple literal does. With
  `type tf = tuple<num: list, gain: number>`, `let k = 1`,
  `let t = tf(filter([1, 2, 3], x => x > k), 4)` and then `k = 0`, `t.num` gave
  `[1, 2, 3]` and now gives `[2, 3]`. A collection that prints, assigns a
  variable or draws a random number does so once, when the value is made, and
  not again at each read. One with no last element stays lazy, with the values
  that its variables have at the assignment.

- **Epsil: a function that returns a value outside its declared nominal type
  gives the error itself** (CE-3301). With `type sps = list<sp>`, the function
  `function make(k: integer) -> sps { [sp(k)] }` returned the plain list
  `[sp(2)]`, and the error came only where another function received it. Now
  `make(2)` is an `incompatible-type` error, and `epsil check` reports
  `[sp(k)]`. Write `sps([sp(k)])`. The same holds for a plain tuple, set or
  range, and for a value of another nominal type: with `type meters = real` and
  `type feet = real`, `feet(3)` is not a result of a function declared
  `-> meters`, nor `[feet(3)]` of one declared `-> list<meters>`, nor
  `meters(3)` of one declared `-> string`. The elements of a set are checked
  too: `set(1)` is not a `set<string>`.

- **Two record types with no value in common are disjoint** (CE-3303), as two
  such tuple types are: `record{n: string}` and `record{n: integer}`, or
  `record{n: integer}` and `record{n: integer, m: integer}`. `isDisjointFrom()`
  gave `false` for them and now gives `true`. `epsil check` reports a parameter
  `r: record{n: string}` returned by a function declared
  `-> record{n: integer}`. A function with one definition for each of the two
  types selects the definition: with `function h(r: record{n: integer}) { 1 }`
  and `function h(r: record{n: string}) { 2 }`, `h({n: "a"})` was left
  unevaluated and now gives `2`.

- **`Map`, `Filter`, `Dedup` and `TakeWhile` over a variable of a type such as
  `number | list<number>` give a collection of the kind that the variable
  holds** (CE-3348). With `u: number | list<number>` and `u := [0, 1, 1]`,
  `Map(x ↦ 2x, u)` was the set `{0, 2}` and is now the list `[0, 2, 2]`. With
  `u: number | collection<number>` and `u := {-1, 1, 2}`, the length of
  `Map(x ↦ x^2, u)` was `3` and is now `2`, the number of elements of the set
  `{1, 4}`.

- **An operator over a variable whose type is not known does not compile when
  its value is a list and the declared type of the result holds no list**
  (CE-3348). In `function f(c) { let t = c[1]; let b: number = 2 * t; b }`, the
  compiled call `f([[1, 2]])` gave `[2, 4]`, where the interpreter gives an
  `incompatible-type` error. The program now does not compile. The same holds
  for `let b: list<number> = [2 * t, 1]`, whose first element is a list. With a
  number in `t`, both compile as before.

### Resolved Issues

- **`PDF` at `precision: 'machine'` has a value where a factor of its closed
  form is outside the doubles** (CE-3392). With `ce.precision = 'machine'`,
  `ce.box(['PDF', ['PoissonDistribution', 1000], 1000]).N()` was `0` and is now
  `0.012614611348721503`;
  `ce.box(['PDF', ['ChiSquareDistribution', 400], 400]).N()` was `NaN` and is
  now `0.01409886384296041`. This applies to the Poisson, binomial, negative
  binomial, chi-square, gamma, beta and F distributions. The values at the
  default precision do not change.

- **A compiled `PDF` or `CDF` no longer keeps one draw for every run.** With `a`
  holding the value `1 + Random()`,
  `compile(ce.expr(['PDF', ['NormalDistribution', 'a', 1], 'x']))` gave code
  with one draw of `a` as a constant. The compilation now declines, as it does
  for other operators that read such a name, and `run` calls the interpreter,
  which draws at each evaluation.

- **A `PDF` or a `CDF` compiles when the angular unit is not radians.** With
  `ce.angularUnit = 'deg'`, 0.225.0 declined `PDF(NormalDistribution(0, 1), x)`.
  The angles of the operands are converted as in any other expression.

- **The elements of `map(f, xs)` and `scan(xs, f)` no longer have the type of
  the elements of `xs` when `f` is a function parameter with no declared type**
  (CE-3350). With
  `function order(f, xs: list<list<number>>) { let v = map(f, xs); sort(1..2, (i, j) => v[i] < v[j]) }`,
  the call `order(p => p[1], [[3, 1], [4, 2]])` gave an `incompatible-type`
  error for the comparator, because the numbers in `v` were typed as lists; it
  is now `[1, 2]`. The type of these elements is now `unknown`. The same holds
  for a local variable that holds a function, for a function read from a
  parameter (`map(fs[1], xs)`), and for `scan` with a function declared with no
  known result. A `scan` of a string with such a function gives a list of its
  results, not a string: with `(a, b) => b`, `"abc"` gives `["a", "b", "c"]`, as
  it does when the function is written in the call. One case is not fixed: the
  pipe form `xs |> map(f)`.

- **An element of the result of an operator can be read when the operand is a
  variable whose type is not known** (CE-3348). With
  `function f(c) { let t = c[1]; let e = abs(t - 1); e[2] }`, the call
  `f([[1, 2, 3]])` gave an `incompatible-type` error, because `e` had the type
  `number` although it holds the list `[0, 1, 2]`; it is now `1`. The type of
  `e` now says that it is a number or a list. `first(e)`, `map(f, e)`, a loop
  over `e` and the assignment of a list to `e` work too, and `[...e, 9]` is
  `[0, 1, 2, 9]`, not `[[0, 1, 2], 9]`.

- **`Solve` gives no root for an equation whose coefficient of the unknown is
  zero for each value of its parameters** (CE-3275). `(|a|^2 - a^2) u + 1 = 0`
  gave the root `-1 / (|a|^2 - a^2)`, a division by zero, and now stays
  unevaluated. So do a quadratic equation and a linear system with such a
  coefficient. `(sin(a)^2 + cos(a)^2 - 1) u^2 + u + 1 = 0` gave an empty list,
  although `-1` is a root, and now stays unevaluated. A coefficient that has a
  float or a complex number, and that is very small relative to its terms but
  not zero, can also give no answer.

- **Epsil: `epsil check` reports a plain value held in a variable where a
  nominal type is declared** (CE-3303). With `type sp = record{n: integer}`, the
  function `function make(k: integer) -> sp { let a = {n: k}; a }` gave an
  `incompatible-type` error when it ran, and `epsil check` reported nothing. It
  now reports `a`, and also `let x: sp = a` in a function or a block. The
  variable must be declared in that function or block, not assigned again, and
  not declared with a type that admits an `sp`, such as `value`.

- **An identity check gives `true` for two expressions that differ only at a
  pole of one of them** (CE-3273). `isIdenticallyEqual()` of
  `x/(x + 1) + 1/(x + 1)` and `1` was `undefined`, because of the pole at
  `x = -1`, and is now `true`. So is that of `x/(x - y) - y/(x - y)` and `1`.
  `checkIdentity()` gives `identical` for both pairs. The check also uses points
  near 0 where the variables have different values: `(x - y) * e^(-(x - y)^2)`
  and `0` gave `true` in most runs, and now give `undefined`.

- **A `match` whose cases read variables has a type** (CE-3297). In Epsil, with
  `let n = 3` and `let w = match c { 1 => [n, 2]; _ => [5, 6] }`, the assignment
  `v = w / 5` to a list `v` gave the error "`v` has the type `list<number>`, and
  the value has the type `number`", and now gives `[3/5, 2/5]`. The type of a
  `match` is now the join of the types of its cases, as for an `if`, when each
  case is made of literals, variables of a known type and calls of most library
  functions: `function f(n: integer) { match n { 1 => [n, 2]; _ => [5, 6] } }`
  returns a `vector<integer^2>`, where the result was `unknown`. The type is
  still `unknown` when a case reads a name that its pattern binds, a parameter
  with no type, the result of a function of the program, or, in a function, a
  variable of the program. An assignment of such a `match` that cannot be valid,
  such as `v = match c { 1 => n; _ => n + 5 }` to the list `v`, is now the error
  `assignment-type-mismatch` before the program runs; it was an error when the
  assignment ran.

- **A numeric limit has its value when the function has none at a distance of 1
  from the point** (CE-3224). The `.N()` of the limit of `x^(1/ln x)` at `0⁺`
  was `NaN`, because `1/ln x` has a pole at 1, and is now `2.718281828…`. So is
  that of `(1 + x)^(1/x)` at 0. `NLimit((x + 1)/(x - 1), Infinity)` was `NaN`
  and is now `1`.

- **A recursive function that returns a list of a constant length compiles when
  its signature does not state the length** (CE-3054). With
  `p: (number) -> list<tuple<number, number>>` and
  `p(n) := Which(n = 0, [(1, 2), (3, 4)], True, [p(n - 1)[2], p(n - 1)[1]])`,
  `p(3)` did not compile, and now gives `[(3, 4), (1, 2)]` in JavaScript, as the
  interpreter does. Before, the result type had to be
  `list<tuple<number, number>^2>`.

- **A recursive function that passes a formula on gives its value** (CE-3162).
  With `function dv(w, n) { if n == 0 { w } else { dv(w, n - 1) } }`,
  `dv(x^3, 1)` stayed `dv(x^3, 1)` and now gives `x^3`. The value of each inner
  call must be one of its arguments or a part of one, such as an element of a
  list. A recursion that builds a larger formula at each level still stays as
  written: with `s + f(n - 1, s)` in the body of `f`, so does `f(2, p)`.

- **`FindRoot` and `FindFit` read an equation or a model that is in a variable**
  (CE-3112), as `Solve` does. With `let G = x^2 - 2`, `findRoot(G, [(x, 1)])`
  gave the error "starting point is not finite" and now gives the record with
  `x = 1.41421356`. The options dictionary can be in a variable too. `Evaluate`
  inserts a value before the search starts:
  `findRoot(Evaluate(G) + 1, [(x, 1)])` for a part of an equation, and
  `findRoot(x^2 - 2, Evaluate(ps))` for start points in `ps = [(x, 1)]`. Without
  `Evaluate`, `ps` is still the name of a parameter; the call was returned
  unevaluated with no message and is now an error that says to write
  `Evaluate(ps)`.

- **A numeric integral from a large negative number to infinity has its value**
  (CE-3035), and so has one from negative infinity to a large positive number.
  `\int_{-10^{7}}^{\infty} \frac{dx}{1+x^2}` gave `NaN`, and
  `\int_{-1000}^{\infty} e^{-x^2} dx` gave `0`. They now give `3.14159255358979`
  and `1.772453850906`. The last digits and the uncertainty of such an integral
  can change when the finite bound is 128 or more from 0.

- **`IntegerString` with a width compiles to JavaScript** (CE-3398).
  `IntegerString(m, 2, 4)` did not compile, and now gives `"0101"` for `m = 5`,
  as the interpreter does. A negative number loses its sign and a number with
  more digits keeps the last ones: `IntegerString(-21, 2, 4)` gives `"0101"`.

- **The `CDF` of a normal distribution keeps its digits in the lower tail**
  (CE-3394). `CDF(NormalDistribution(0, 1), -11.5)` gave `0` and now gives
  `6.595771446113675079e-31`.

- **`GammaRegularized` and `BetaRegularized` of large parameters are accurate at
  machine precision and in compiled code** (CE-3396), and so is a `CDF` that
  uses them. With `ce.precision = 'machine'`, `GammaRegularized(100001, 100000)`
  gave `0.50162…` and now gives `0.5008410430993401`. Compiled
  `GammaRegularized(a, z)` at `a = 1000001`, `z = 1000000` gave `0.65855…` and
  now gives `0.5002659614862837`. `BetaRegularized(1/2, 50000, 50001)` was right
  to 10 digits and now is to 13. The last digits of other machine-precision
  values can change: of `GammaRegularized` with an order of 100 or more, and of
  `BetaRegularized` with any parameters.

- **Epsil: a function declared `-> real` can return the literal `NaN`**
  (CE-3339). `g(x) -> real = NaN` gave a static error, although a computed `NaN`
  was accepted there. Now it gives no diagnostic and `g(1)` is `NaN`. The same
  holds for the other numeric types, for a union with a numeric type, and for a
  list, a set, a record or a tuple with a `NaN` in it: `[1, NaN]` is a result of
  a function declared `-> list<real>`. The declaration `let y: real = NaN` is
  still an error: declare `number`, or `real | nan`.

- **Epsil: a declared result type made of two union aliases that name each other
  no longer gives a `recursion-depth-exceeded` error** (CE-3339). With
  `type alias a = list<real> | type b` and `type alias b = string | a`, a
  function declared `-> a` that returns `[1, NaN]` now gives that list.

- **The product of a list with a conditional that holds an error prints no
  failed assertion** (CE-3382). The evaluation of
  `2·[If(0 < x, Error("bad"), 0), 1]` gave `[Error("bad"), 2]` and printed
  `Assertion failed` four times in the console. It gives the same value and
  prints nothing. The product of two such lists gives the error too: with
  `c = If(0 < x, Error("bad"), 0)`, `[c, 4]·[c, 1]` gave `[c², 4]`, and
  `[c/3, 4]·[c/3, 1]` threw `Not canonical`. Both now give `[Error("bad"), 4]`.

- **Epsil: a call of a function whose definition was refused no longer gives the
  warning "Unknown function"** (CE-3271). With `let n = 0` and
  `function swap1() { n := n + 1 }`, which needs the `scope` effect, the call
  `swap1()` gave the warning "Unknown function `swap1`. Did you mean `swap`?".
  Now the program gives only the error of the definition.

- **A sum with a product of two square roots stays exact when the product has no
  single root with a radicand up to 10⁶** (CE-3378). `√1009·√1013 + 1` evaluated
  to `1 + 1010.998…` and now evaluates to `1 + √1009·√1013`, as the product
  without a sum already did. A product that a sum distributes, such as
  `√1013(√1009·y + z) + 1`, stays exact too. `simplify()` also keeps such a sum,
  and a comparison with it: `√1009·√1013 + 1 < 1012` stays as it is, as
  `√2 + √3 < 4` does, and `evaluate()` decides it. `.N()` gives the same number
  as before. The evaluation of such a sum no longer prints `Assertion failed` in
  the console.

- **A `const` or a parameter that holds a finite `map`, `filter` or
  comprehension computes each element once** (CE-3178). In Epsil, with
  `const ys = map(slow, 1..5)`, each `sum(ys)`, `ys[2]` or `for e in ys` called
  `slow` again when the body of `slow` had a `let`, a destructuring, a `match`
  or a dictionary. Now the first read calls it five times and a later read does
  not call it. A program whose tables are `const` takes about the time that it
  takes with `let`.

- **A pattern `a - b` matches a difference** (CE-3227). In Epsil,
  `match x - y { a - b => [a, b]; _ => "no" }` gave `"no"` and now gives
  `[x, y]`. A chain is one pattern, as a chain of `+` is: `a + b - c` matches
  `x + y - z`. A term with a negative coefficient is a subtracted term, so
  `a - b` matches `x - 3` and `x - 2y`, with `b` bound to `3` and `2y`. A rule
  whose `match` is `["Subtract", "_a", "_b"]` did not apply to a canonical
  difference and now applies, and so does a pattern made with
  `ce.expr(["Subtract", "_a", "_b"], { form: "raw" })`.

- **`map` over the reversed sorted characters of a string gives its characters**
  (CE-3293). In Epsil, `map(c => c, reverse(sort("cab")))` gave `[]` and now
  gives `["c", "b", "a"]`. The same holds for `take`, `drop`, `rest`, `most`,
  `rotateLeft` and `rotateRight` of `sort(s)`, `unique(s)` or `toUpperCase(s)`
  under `map`, `filter` or `flatMap`. `most(sort("cab"))` gave `""` and now
  gives `"ab"`, and `reverse(map(c => c, join(sort("cab"), "z")))` gave `[]` and
  now gives `["z", "c", "b", "a"]`. Over a list, a program that ends with
  `map(c => c, most(sort(unique([3, 1, 2]))))` gave `[]`; it still has no value,
  but now stays unevaluated. So does `dropWhile([3, y, 4], t => t > 0)` for a
  `y` with no value, which gave `[]`, and the `takeWhile` of the same list,
  which gave `[3]`: the test does not say where the prefix ends. So does a view
  over another operator that reads a `filter` with an undecided test:
  `take(sort(filter([y, 5, 3], t => t > 0)), 2)` gave `[]`, and
  `zip([1, 2], filter([y, 5, 3], t => t > 0))` gave `[(1, 5), (2, 3)]`. A
  `filter` itself still leaves out the element, with the warning
  `undecided-predicate`, also under `map`, `take`, `drop`, `rest`, `join` and
  `append`.

- **A view of a join counts the characters of the joined string** (CE-3293).
  `rest(join("a", "\u{301}b"))` gave a string that starts with the combining
  accent and now gives `"b"`: the accent joins the `"a"` before it.

- **A document can define a function named `D` below a row that calls it**
  (CE-3404). With `createDocumentEnvironment()` and the rows `V(i) = D(i) + 1`,
  then `D(i) = 2i`, `V(3)` was `2`, because the call was read as the library
  derivative. It is now `7`, as with the rows in the other order. The same
  applies to a function with the name of another operator that reads its operand
  as written, such as `Series`, `Limit` or `Hold`. In such a document,
  `\frac{d}{dt}` also calls the document's `D`, in either order.

- **A function defined as an antiderivative, called with two lists, gives one
  value for each pair** (CE-3279). With `F := (x, p) ↦ ∫ x^2·p dx`,
  `F([1, 2], [10, 100])` was `[1/3 * [10,100], 8/3 * [10,100]]` and is now
  `[10/3, 800/3]`, the values of `F(1, 10)` and `F(2, 100)`. Lists of different
  lengths are an `incompatible-dimensions` error. The integral of a derivative
  in such a function, `∫ D(x^3·p, x) dx`, stayed unevaluated for a list `p` and
  now also pairs the elements. A definite integral with the list as its bound,
  `∫_0^x t^2·p dt`, does not pair the elements yet.

- **An integral is equal to its exact value in `isEqual()`** (CE-3225). With
  `I = ce.parse("\\int_0^\\infty e^{-3t}\\,dt")`, `I.isEqual(1/3)` (the exact
  fraction) was `false` and is now `true`, as the `Equal` operator says. The
  integral was computed numerically, and the last digit was different. The order
  methods, such as `isLessEqual()`, were `undefined` for such an integral and
  now give an answer. An integral with no closed form is compared by its numeric
  estimate, without the uncertainty: for `I` the integral of `sin(sin t)` from 0
  to 1, `I.isLess(1)` is now `true`.

- **`GammaRegularized` of order 1/2 has an exact value** (CE-3029).
  `GammaRegularized(1/2, 2)` stayed unevaluated and now gives `Erfc(sqrt(2))`,
  and `GammaRegularized(1/2, 1, 4)` gives `-Erfc(2) + Erfc(1)`. The CDF of a
  distribution that uses this function follows:
  `CDF(ChiSquareDistribution(1), 2)` gives `1 - Erfc(1)`. At a negative second
  operand the value is complex: `GammaRegularized(0.5, -1)` also stayed
  unevaluated and now gives `1 - 1.6504i`.

- **A `compile` handler sees the type of a number given to a parameter that
  takes a number or a list** (CE-3238). With
  `f := (n: real | list<real>) ↦ Which(n < 3, [1, 2], True, -1)` and `x: real`,
  `context.typeOf(n)` in the handler of `Which` was `any` for `f(x)` and is now
  `real`; for `f(2)` it is `integer`. The type of an operand that reads `n`
  follows: `n < 3` is `boolean`, and `list<boolean>` for a call with a list.
  When the handler then rewrites the arm `-1` to `[-1, -1]`, `f(x)` and
  `f(x)[1]` now compile.

## 0.225.0 _2026-12-17_

### Behavior Changes

- **`solve` and `nSolve` read a bare first name once.** A stored equation or
  system works with either `solve(eqs, [x,y])` or `solve(evaluate(eqs), [x,y])`.
  Compound equations keep their names literal. Use `solve(x-evaluate(a), x)` to
  read a stored coefficient. With `x = 5`, `solve(x, x)` gives `[]` and
  `solve(x + 0, x)` gives `[0]`.

- **Jacobians take literal formulas.** With `let g = [x*y, x+y]`,
  `jacobianMatrix(g, [x,y])` gives the gradient `[0,0]`. Use
  `jacobianMatrix(evaluate(g), [x,y])` for the matrix `[[y,x],[1,1]]`. A pipe
  supplies the topic value even when the stage is a bare `jacobianMatrix`, `D`
  or `series`.

- **`BigDecimal.sqrt()` rounds once at the requested precision.** At two
  significant digits the square root of `1.822499999999999999999999999999999999`
  used to round to `1.4` and now rounds to `1.3`. The exact halfway case
  `1.8225` still gives `1.4`.

- **Compiled `Repeat` evaluates the count first.** If computing the count
  changes a variable used in the repeated value, both a list and an `ArrayFrom`
  fill now use the updated value, as the interpreter does.

- **Limits and series take literal formulas.** With `let p = sin(x)`,
  `limit(p, x, 0)` and `series(p, x, 0, 3)` both give `p`. Use
  `limit(evaluate(p), x, 0)` to get `0`, or `ReleaseHold(p)` to splice a quoted
  formula. Points, directions and orders still read values in the enclosing
  scope.

- **Symbolic derivatives and integrals take literal formulas.** With
  `let p = x^2`, `D(p, x)` gives `0` and `integrate(p, x)` gives `p*x`. Use
  `D(evaluate(p), x)` to differentiate the stored value. With
  `let q = Hold(x^2)`, `D(ReleaseHold(q), x)` uses the stored syntax even when
  `x` has a value. This also applies inside a larger formula and to function
  parameters. Omitted variables are inferred from the prepared formula. Give an
  ambiguous inner derivative its own variable. A zero-order derivative now
  retains its `D` node until evaluation, when it returns the prepared formula
  without executing it.

- **Keep quoted names literal across assignment and function return.** With `v`
  bound to 3, `Hold(v)` keeps the name and `Hold(evaluate(v))` captures 3.
  Released names resolve where the quotation is used. In `replaceAll` targets
  and `Rule` patterns, `evaluate` inserts a value and `ReleaseHold` splices
  syntax even inside a larger expression. A stored rule prepares its pattern
  once. Use `Rule(evaluate(s), 1)` to take a pattern from an iterator or
  function parameter.

- **Construct quotations with explicit escapes.** Inside `Hold` and `isSame`,
  `evaluate(e)` inserts a value and `ReleaseHold(h)` splices one layer of quoted
  syntax. Escapes can occur inside an expression and run once in written order.
  `canonicalForm(Hold(...))` prepares them before simplifying. For a computed
  value where `isSame` used to release and run a quotation, write
  `evaluate(ReleaseHold(h))`. Hosts loading saved quotation data can use
  `ce.hold(body)`. Free-variable analysis now counts active escapes and excludes
  ordinary quoted names. A function named `Hold` follows the same shadowing
  rules as other functions (CE-3379).

- **A piped expression is the first argument of `replaceAll` and `findRoot`.**
  `x^2 + x |> replaceAll(Rule(x, 3))` was read as
  `replaceAll(Rule(x, 3), x^2 + x)` and stayed unevaluated. It now gives `12`,
  as with `replaceAll(_, Rule(x, 3))`. `Rule(…)` has the type
  `expression<Rule>`. With no `_`, `replaceAll` and `isSame` now receive the
  value of the piped expression, as they do with `_`: with `let a = 1`,
  `a |> isSame(1)` gave `false` and gives `true`.

- **`ReplaceAll` treats parameters like other names** in its target and rule
  patterns. In a function with parameter `e`, use
  `replaceAll(evaluate(e), Rule(x, 3))` to rewrite the argument. For a parameter
  `v` that supplies a pattern, use `Rule(evaluate(v), 3)`. This changes the
  behavior introduced for #476.

- **`epsil check` warns when a pipe stage has only a variable**
  (`pipe-into-variable`, CE-3371). In `x^2 == 4 |> solve(x)`, `solve(x)` is a
  complete call that solves the expression `x`, so the result is `[0]`. The
  warning suggests `solve(_, x)`. The results do not change.

- **A rule stored in a variable keeps its pattern.** With `let x = 7` and
  `let r = Rule(x, 3)`, `r` was `Rule(7, 3)`, so `replaceAll(x^2, r)` replaced
  nothing and gave `49`. It now gives `9`, as with the rule in the call. The
  right side of the rule is still the value at the assignment. Use
  `Rule(Evaluate(x), 3)` for the value of `x` as the pattern.

- **Variable lists follow the literal name rule** (CE-3106, CE-3186). With
  `let vs = [y, x]`, `jacobianMatrix(x*y, vs)` differentiates with respect to
  `vs` and gives `[0]`. Use `jacobianMatrix(x*y, Evaluate(vs))` for `[x, y]`.
  Likewise, pass `Evaluate(vs)` to `Solve` and `NSolve` to use a stored list of
  unknowns. A spread such as `[...vs, z]` still reads the list. A computed name
  must be a symbol.

- **Replacement matches the expression as written** (CE-3160, CE-3321, CE-3231).
  With `let k = [h^2, 3h]`, `replaceAll(k[2], Rule(h, 2))` gives `3h`. Write
  `replaceAll(Evaluate(k[2]), Rule(h, 2))` for `6`. The same rule applies to
  stored expressions, fields and calls, including derivatives. Use
  `Rule(Evaluate(names[i]), 5)` for a computed pattern. A variable or
  computation can still supply the rules.

- **Computed mathematical variables use `Evaluate`** (CE-3188, CE-3327). With
  `let v = x`, `D(x^3, v)` gives `0` and `D(x^3, Evaluate(v))` gives `3x^2`. A
  constant result is valid. Epsil no longer issues the
  `variable-not-in-expression` warning or traces calls to infer intent.

- **Unit names keep their meaning across assignments and function calls**
  (CE-3090, CE-3287, CE-3289). With `let t = "m"`, `quantity(2, t)` means two
  tonnes. Use `quantity(2, Evaluate(t))` for two metres. The same convention
  applies to `unitConvert`, `isCompatibleUnit` and `unitDimension`. A variable
  named `m` no longer changes stored metres.

- **JavaScript can use named integer tables and update numeric tuples in
  loops.** Compiled functions read the current cells of a captured
  `array<integer>`. A local initialized with a numeric tuple can take another
  tuple of the same length. `FromDigits` preserves an integer result when the
  digits and base are integers.

- **JavaScript compiles more searches, sorts and string comparisons.** A
  comparator can sort numeric tuples such as distance and row number. Integer
  searches can use a local list of counts and its maximum. Indexing a string
  reads a grapheme cluster, including when counting from the end.

- **JavaScript compiles more integer algorithms.** It computes `ModularInverse`
  with exact intermediate arithmetic, recognizes exact halving after an evenness
  test in a loop and supports local `arrayFrom` tables of type `"integer"` with
  counts beyond 32 bits.

- **JavaScript can compile Epsil protocol methods on numbers, strings and
  booleans.** For example, `compare(keys[mid], x)` can call the numeric
  implementation directly when it covers every possible key. A separate integer
  implementation makes a real input ambiguous at compile time.

- **JavaScript can compile declared sums and constructor patterns.** With
  `type shape = circle(r: real) | square(s: real)`, a compiled `circle(2)`
  returns `{ _tag: "circle", r: 2 }`. A compiled function can match that input,
  including nested patterns and pure guards. A field shared by all possible
  constructors with a compatible type and storage key can be read directly, as
  in `e.a` for circuit elements. Distinguishable variants such as a leaf and a
  pair of children use their values directly.

- **JavaScript compilation can call a known function argument.** A user function
  such as `invoke(f, x) = f(x)` can take a function literal or an explicit named
  argument with an unannotated body. Each callback gets its own specialization.
  With `const gain = 2`, a callback such as `x => gain * x` can read that
  constant. The `symbolDeps` option records the actual named callback and its
  captured constants. A precision parameter in `N(x, digits)` can receive
  literal integers of at least 15 digits. Compiled arithmetic still uses machine
  precision.

- **JavaScript compilation accepts `LinearSolve` with a real square matrix.**
  For example, `LinearSolve([[2]], [3])` gives `[1.5]`. The right side can also
  be a matrix.

- **A compiled JavaScript function can replace a list returned by a known
  callback.** For example, `let fy = f(t, y)` followed by `fy = f(t, fy)`
  compiles when the callback body proves a compatible numeric list.

- **JavaScript compilation preserves rectangular arguments across calls.** A
  helper that takes `list<list<real>>` can use matrix multiplication when the
  argument proves that it has at least one row and all rows have the same
  length.

- **JavaScript compilation accepts more Epsil list and pattern operations.** A
  numeric table can grow rows of different lengths or come from a record field.
  A comprehension can unpack pairs, a match can test a guard after binding its
  names, and `xs |> map(x => x + 1, _)` can supply its list explicitly. Lists
  bound together can be swapped.
- **Compiled `IntegerDigits` accepts a width.** For example,
  `IntegerDigits(-259, 256, 4)` gives `[0, 0, 1, 3]` on JavaScript. A smaller
  width keeps the least significant digits.

- **JavaScript compilation accepts more functions with type aliases** (CE-3240,
  CE-3232). With `type alias poly = list<number>`,
  `function pass(p: poly) -> poly { p }` now compiles as it did with
  `-> list<number>`. An inferred result can keep the alias too. A record
  parameter can use an alias when the argument proves its fields.
- **Numeric rows can supply their element type at a function call** (CE-3268).
  With `function sums(a) { map(p => sum(p), a) }`, `sums([[1,2],[3]])` now
  compiles to JavaScript and gives `[3,3]`. Previously the parameter needed an
  explicit nested list type.

- **A function literal applied to a restricted list and a second list gives
  `Missing` when the restriction is false** (CE-3045). With
  `m = (x: broadcastable<real>, y: broadcastable<real>) ↦ x + y` and `t := -1`,
  `m` applied directly or by `Apply` to `[1,2,3]\{0<t\}` and `[10, 20, 30]` gave
  `[Missing, Missing, Missing]`. It is now `Missing`, as the call of a name that
  holds `m` is. The same is true when the restricted list is the value of a
  name. When the condition is false, the other arguments are not evaluated.

- **The type of `Mod`, `Floor` or `Heaviside` of a symbol declared `unknown`
  includes `nan`** (CE-2453). Such a symbol can hold `NaN`, and these operators
  then give `NaN`. After `ce.declare('v', 'unknown')`, the type of `Mod(v, 3)`
  was `real` and is now `nan | real`; `Floor(v)` was `infinity | integer` and is
  now `infinity | integer | nan`. The same holds for each library operator that
  gives `NaN` for a `NaN` operand. In Epsil, `let a: real = Mod(v, 3)` is not
  reported: a `NaN` there can only come from `v`, and the run time refuses it.

- **The substitution of a parameter no longer enters the stage of a `Pipe`**
  (CE-3150). A slot (`_`, `_1`…`_9`) in the stage of `Pipe(value, stage)` is the
  piped value, also in a held expression. So
  `["Apply", ["Function", ["Hold", ["Pipe", 100, ["Add", "_1", 1]]], "_1"], 5]`
  now gives `Hold(Pipe(100, _1 + 1))`, which releases to `101`, the value of the
  same pipe without `Hold`. It gave `Hold(Pipe(100, 5 + 1))`.

- **`0^0` is `1`** (CE-3146). A finite base to the power 0 is `1`, the base 0
  included, on every route: canonicalization, `evaluate()`, `.N()`,
  `simplify()`, a list (`[0, 1, 2]^0` is `[1, 1, 1]`), `Mod`, and every compile
  target. It was `NaN`, while `t^0` with `t` a variable was already `1`, so in
  Epsil `(0^0, [t^0 for t in 0..2], (0..2)^0)` was `(NaN, [1,1,1], [NaN,1,1])`
  and is now `(1, [1,1,1], [1,1,1])`. A power series or a polynomial written
  from the term of degree 0 now has its value at 0: `\sum_{k=0}^{3} x^k/k!` at
  `x = 0` is `1`, and the derivative `y·x^{y−1}` of `x^y` at `x = 0`, `y = 1` is
  `1` in compiled code too. `0.0^0`, `0^{0.0}` (the float `1`) and a constant of
  value 0 follow the same rule. `∞^0`, `NaN^0` and `1^∞` stay `NaN`, `0^{-1}`
  stays `~oo`, a base that holds a constant of value 0 and is not finite
  (`(1/z)^0`) is `NaN`, and `Root(0, ∞)` stays `NaN`. A symbol whose value is
  `+∞`, `−∞` or `~oo`, to the power 0, is now `NaN` under `evaluate()` and
  `.N()`; it was `1`. `Limit` does not use the value: in a limit, `0^0` is an
  indeterminate form, so the limit of `0^x` at `0⁺` is still `0`. On
  `interval-js`, `x^0` is `[1, 1]` for every base box, and the point base `0`
  with an exponent box `[0, d]` is a `singular` jump with the enclosure
  `[0, 1]`.

- **Epsil: an `if` statement whose condition is neither true nor false is an
  error** (CE-3078). With `let n = 0`, `if m > 0 { n = 1 } else { n = 2 }` ran
  neither branch and gave no diagnostic; it now gives an `incompatible-type`
  error at the condition, as the condition of a `while` does. This includes a
  discarded statement with pure branches. An `else if` chain names the condition
  that is undecided. See CE-3216 for conditionals used as values.

- **Epsil: a lazy collection with an effect is computed once when it is assigned
  or passed to a function** (CE-3190). A finite comprehension or `map` whose
  function assigns a variable outside itself, prints, draws a random number, or
  calls a function that does, is now listed at the `let`, the `=` or the call,
  so its effects happen once, there. With
  `function bump(x) scope { c = c + 1; c }`, `let a = [bump(k) for k in 1..3]`
  followed by `(sum(a), sum(a), c)` gave `(6, 15, 6)`; it is now `(6, 6, 3)`. A
  function that reads its parameter twice,
  `function two(xs) { (listFrom(xs), listFrom(xs)) }`, gave
  `([1, 2, 3], [4, 5, 6])` for `two(map(bump, 1..3))`; it is now
  `([1, 2, 3], [1, 2, 3])`. Each row of a nested comprehension, and the value of
  each call of a function that returns such a collection, is computed
  separately: `[[random() for i in 1..2] for j in 1..2]` has two different rows.
  A comprehension over a list that has an effect,
  `[x for x in [random() for i in 1..5] if x > 0.5]`, stayed symbolic, also when
  it was assigned; it now gives its elements. A collection with no effect, and
  one with no last element, stay lazy.

- **`Sort` and `Ordering` give an error for elements with no order, and stay
  unevaluated for a comparator result with no sign** (CE-3084).
  `Sort([[2], [1]])`, `Sort([True, False])` and a sort by a key that gives a
  list stayed unevaluated; they are now an `incompatible-type` error.
  `Sort([3, x, 2], (a, b) => b - a)` gave a list in an order that depended on
  the input, because `b - x` was read as "greater"; it now stays unevaluated
  until `x` has a value.

- **An index after a list or a range of indices reads each selected element**
  (CE-3118). With `U = [[1, 2], [3, 4], [5, 6]]`, the Epsil `U[2..3, 1]`
  (`At(U, Range(2, 3), 1)`) was `[3, 4]`, the first of the selected rows, and is
  now the column `[3, 5]`, as in numpy, Julia and Mathematica. A boolean mask
  works the same way: `U[[true, false, true], 2]` is `[2, 6]`. The old value is
  still `U[2..3][1]`.

- **Epsil: a function that states an effect checks its declared result type**
  (CE-3206). `function m(k) scope -> integer { "a" }` returned `"a"`; `m(2)` is
  now an `incompatible-type` error, and `epsil check` reports the body, as for
  the same function with no `scope`. This holds for every effect (`any`,
  `random`, ...) and for a function with a type parameter whose result names
  none (`function m<T>(x: T) -> integer { "a" }`).

- **The quantile of a list of data is now the one of numpy, R and Julia**
  (CE-3082). `Quantile` of data interpolates linearly between two sorted data
  (method 7 of Hyndman and Fan): `Quantile([1, 2, 3, 4], [0.1, 0.5, 0.9])` was
  `[1.2, 2.5, 3.8]` and is now `[1.3, 2.5, 3.7]`, and
  `Quantile([1, 2, 3, 4, 5], 1/4)` was `3/2` and is now `2`. At 1/2 it is the
  median, also with an infinite datum: `Quantile([1, +oo, 5], 1/2)` was `NaN`
  and is now `5`. `Quartiles` keeps its rule, so at 1/4 and 3/4 the two can
  differ. In Epsil, `let a = [1, 2, 3, 4]; quantile(a, [0.5, 0.9])` no longer
  reports an `incompatible-type` error for the list of probabilities.

- **Epsil: a function that returns a lazy list gives the elements of that call**
  (CE-3056). With
  `function g() { let keep = [1, 2]; [[r * c for c in keep] for r in keep] }`,
  `g()` was `[Comprehension(c, Element(c, keep)), …]`; it is now
  `[[1, 2], [2, 4]]`. `let r = f(3)`, where `f` returns a `filter` that reads
  its parameter, now stores the list, so the filter runs once. A value of a
  dictionary literal that is a finite lazy collection is now a list, as an
  element of a list literal is: `{a: [s^2 for s in 1..3]}` is
  `{"a": [1, 4, 9]}`. `Diagonal` and `ConjugateTranspose` accept a matrix that
  is a comprehension of rows, as `Transpose` does, and `Diagonal(1..3)` is now
  the diagonal matrix.

- **`epsil format` breaks a type declaration that does not fit in the margin**
  (CE-3204). It kept the declaration on one line. Now each field of a record
  type is on a line, with no comma after the last field, and each variant of a
  sum type is on a line that starts with `|`:
  `type analysis = dcOp | ac(w: real) | …` becomes `type analysis = dcOp`, then
  `  | ac(w: real)` and so on. A field whose type is a record stays on one line.

- **Epsil: a record returned by a function is checked against the declared
  result** (CE-3072). With `type sp = record{n: integer}`, a function declared
  `-> sp`, with no effect, that returns `{n: 2}` now gives an
  `incompatible-type` error at its return, because a plain record is not a value
  of a nominal type. It was accepted, and the next function with an `sp`
  parameter refused the value. A missing key and a field out of its declared
  range are errors too. Use `type alias` for a record type that a plain record
  satisfies.

- **An error in the callback of `Sort`, `Ordering`, `GroupBy` and
  `StringReplace` is the value of the call** (CE-3070). The call stayed
  unevaluated, or, for a comparator, the error was ignored. In `ChunkBy`, the
  error takes the place of the element.

- **`MatrixMultiply` of a matrix of unknown rank or of `number` cells is typed a
  matrix** (CE-3080). With `m: list<list<real>>` or `m: matrix`,
  `MatrixMultiply(m, m)` was typed `matrix | number | vector`; it is now
  `matrix<real>` or `matrix`.

- **Epsil: the note of a type error names the parameter** (CE-3080). For
  `foo(1, 2)` with `function foo(x: string, n: integer)`, the note said
  "argument 1 is `x: string`"; it now says "parameter 1 is `x: string`", because
  the type is the type of the parameter, not of the argument.

### New Features

- **`PDF` and `CDF` of a distribution compile.** `compile()` declined both
  before ("the operator `PDF` is not supported by the compiler"), and a host
  compiled `expr.evaluate()` in their place. The code is the closed form of the
  distribution: with `m`, `s` and `x` declared `real`,
  `compile(ce.expr(['PDF', ['NormalDistribution', 'm', 's'], 'x'])).run({ m: 0, s: 1, x: 0.5 })`
  gives `0.3520653267642995`, and the compiled
  `CDF(NormalDistribution(0, 1), x)` gives `9.865876450376937e-10` at `x = -6`.
  `PDF` and `CDF` compile for the normal, uniform, exponential, geometric and
  Student t distributions, and `CDF` for the Poisson, binomial, negative
  binomial, chi-square, gamma, beta and F distributions. The `PDF` of these
  seven still declines, because its closed form overflows at parameters of a few
  hundred, and so does a hypergeometric distribution. On GLSL, the forms made of
  elementary functions and `Erfc` compile. A parameter outside the domain of its
  distribution (a negative standard deviation) gives an unspecified value.

- **`LogGamma`, `Pochhammer`, `SinhIntegral`, `CoshIntegral` and `ExpIntegralE`
  compile to JavaScript.** Each one declined before ("the operator ... is not
  supported by the compiler"). With `x` declared `real`,
  `compile(ce.box(['ExpIntegralE', 2, 'x'])).run({ x: 1.5 })` gives
  `0.07310078653848084`, and `Pochhammer(x, 0.5)` at `x = 2.5` gives
  `1.5045055561273502`. A value that is not real is `NaN`: `LogGamma(x)` and
  `CoshIntegral(x)` at a negative `x`, and `ExpIntegralE(n, x)` at `x < 0`. With
  `mode: 'complex'`, or an operand declared `complex`, `LogGamma` gives its
  complex value: `-0.0562 - 9.4248i` at `x = -2.5`. `LogGamma` and `Pochhammer`
  of real operands also compile to GLSL.

- **`BitRotateLeft(n, k, width)` and `BitRotateRight(n, k, width)` rotate the
  bits of an integer** (CE-3366), in Epsil `bitRotateLeft` and `bitRotateRight`:
  the `width` bits of `n` move `k` places, and a bit that leaves the word at one
  end enters it at the other. `bitRotateRight(0x12345678, 8, 32)` is
  `0x78123456`, `bitRotateRight(1, 1, 8)` is `128` and `bitRotateLeft(1, 1, 8)`
  is `2`. `n` is read modulo `2^width`, so a negative `n` is read in two's
  complement and the result is in `0..2^width - 1`; `k` is read modulo `width`,
  and a negative `k` rotates the other way. A `width` that is not positive is an
  error. `n` and `k` apply to each element of a list. Both compile to
  JavaScript, also in the `bigint` mode. Before, a program wrote
  `bitShiftRight(x, r) + bitShiftLeft(x, 32 - r) % 2^32`.

- **`BitLength(n)` gives the number of bits of an integer `n`** (CE-3370), in
  Epsil `bitLength`: `bitLength(255)` is `8`, `bitLength(256)` is `9`,
  `bitLength(2^100)` is `101` and `bitLength(0)` is `0`. The count is exact for
  an integer of any size. A negative `n` gives the bit length of `bitNot(n)`,
  the bits of its two's complement without the sign: `bitLength(-8)` is `3`. It
  applies to each element of a list, and compiles to JavaScript, also in the
  `bigint` mode. Before, a program wrote `length(integerDigits(n, 2))`, which
  builds the list of the digits and gives `1` for `0`.

- **`BitGet(n, k)` reads the bit `k` of an integer `n`** (CE-3368), in Epsil
  `bitGet`. The result is the integer 0 or 1, and bit 0 is the least significant
  bit (an index of a list starts at 1, this one at 0): `bitGet(10, 1)` is `1`
  and `bitGet(10, 0)` is `0`. A negative `n` is read in two's complement, so
  `bitGet(-1, 100)` is `1`; a negative `k` is an error. Each operand applies to
  each element of a list: `bitGet(10, [3, 2, 1, 0])` is `[1, 0, 1, 0]`. It
  compiles to JavaScript, also in the `bigint` mode. Before, a program wrote
  `floor(n / 2^k) % 2`.

- **A type with type parameters can conform to a protocol** (CE-3138). In Epsil,
  `type Bag<inout T> = object{items: list<T>} is Sized { … }` gave
  ``the type `Bag` is unknown``; now every `Bag<…>` conforms, and
  `size(Bag(items: [1, 2]))` is `2`. The standalone forms `type Bag is Sized`
  and `type Bag<T> is Sized` (with the names of the declared parameters) do the
  same, and so does `ce.declareProtocolImplementation('Bag', …)`.

- **The bitwise operators `BitAnd`, `BitOr`, `BitXor`, `BitNot`, `BitShiftLeft`
  and `BitShiftRight` of integers of any size** (CE-3102), in Epsil `bitAnd`,
  `bitOr`, `bitXor`, `bitNot`, `bitShiftLeft` and `bitShiftRight`. A negative
  integer is read in two's complement: `bitXor(6, 3)` is `5`, `bitAnd(-1, 255)`
  is `255`, `bitNot(12)` is `-13`, and `bitShiftRight(-5, 1)` is `-3`. `BitAnd`,
  `BitOr` and `BitXor` take two or more integers, and each operator applies to
  each element of a list. They compile to JavaScript, also in the `bigint` mode,
  so a checksum or a cipher no longer has to work on lists of binary digits.

- **Epsil: a unit literal can have a group of units after the slash**:
  `8.314 J/(mol*K)`.

- **Epsil: an infix operator may touch a following prefix `-` or `!`**
  (CE-3132). `10^-3`, `x=-1`, `a==-1`, `2*-3`, `0..-1` and `p&&!q` were syntax
  errors (``Unexpected symbol `^-` ``); they now parse as `10 ^ -3`, `x = -1`,
  and so on, with the precedence of the spaced form (`2^-x^2` is `2 ^ -(x^2)`).
  A run of operator characters that is an operator keeps its meaning (`->`,
  `=>`, `!=`), and `i--` keeps its diagnostic. `a<-1` is now the comparison
  `a < -1`.

- **`Same` and Epsil `===` compare evaluated values structurally** (CE-3120,
  CE-3333). Each operand runs once, from left to right, including calls with
  side effects. After `let a = 1`, `a === 1` is true. To compare expressions as
  written, use `isSame(a, 1)`, which is false even for a parameter or a loop
  variable named `a`. Only `isSame` can trigger `same-of-variable`. To compare
  canonical forms without reading assignments, use
  `canonicalForm(Hold(x + 0)) === Hold(x)`.

- **`ReleaseHold` releases one layer in value arguments** (CE-3373). For
  example, `(0, ReleaseHold(Hold(2 + 3)))` gives `(0, 5)`.

### Performance

- **Reuse calculations across JavaScript samples.** With
  `compile(expr, { frameInputs: ['t'] })`, synchronous `broadcast()` can compute
  terms such as `sin(t)` once per batch and `sin(k t)` once per index of a
  bounded sum. A column or grid index for `t` still varies. Each batch refreshes
  the values.

- **High-precision decimal exponentials take about half the time.** At 5,000
  digits, `BigDecimal.exp()` went from 1.73 to 0.87 ms on V8 and from 2.62 to
  1.29 ms on JavaScriptCore. At the same precision, logarithms, arctangents,
  sines and cosines took 17% to 33% less time.

- **JavaScript compiles local distance tables.** A `"number"` array built from a
  list or a repeated real value can hold infinity for unreachable vertices. This
  lets the graph example compile closed calls to Bellman–Ford.

- **JavaScript compiles graph traversals over adjacency lists.** A function with
  a `list` parameter can iterate over a literal table of integer pairs and read
  a row by vertex number. Rows can have different lengths and isolated vertices
  can have empty rows.

- **JavaScript compiles the prime sieve.** A local array filled with a repeated
  boolean supports indexed reads and writes. A comprehension can filter on the
  table when the compiler proves its cells stay stable.

- **JavaScript can call a helper declared in a block.** A pure local function
  such as `let shift = x => x + offset` can read a numeric `offset` initialized
  earlier in the block. Both bindings must stay unchanged. This lets the
  polynomial example compile the rows of its Sylvester matrix.

- **JavaScript compiles matrix products and cell reads for least squares.**
  `Dot` of two real matrices keeps both dimensions, including a single output
  column. With a real vector on either side of a matrix, the result is a vector.
  Two lists of points still give one inner product per pair. `M[i, j]` reads a
  numeric matrix cell with two scalar indices.

- **JavaScript can format binary digits.** For integers `m` and `k`,
  `String(floor(m / 2^k) % 2)` compiles. This lets the circuit example build a
  bit string and check it against a pattern containing dashes.

- **JavaScript can call a known function stored in a record.** Given a model
  whose `force` field holds `q => -stiffness*q` with `const stiffness = 2`, a
  function that calls `m.force(3)` can now compile and return `-6`. The compiler
  must know the function and any finite real constants it reads when it compiles
  the call. A record supplied at run time still declines.

- **JavaScript now compiles a sum of points in a function over a range that can
  be empty** (CE-3202), when the function declares a point result. With
  `f: (integer) -> tuple<number, number>`, `f(n) = Sum((j, 2j), j, 1, n)` gives
  `[3, 6]` at 2. At 0, where the interpreter gives an error, the compiled call
  throws. A parameter declared `integer<1..>` also makes the sum compile, with
  any result type.

- **Build a set from repeated values without listing every copy.** In the
  interpreter and compiled JavaScript, `SetFrom(Repeat(0, 1000000))` needs just
  one zero. This also works for one-dimensional `Zeros` and `Ones`. JavaScript
  can also compile `Sort(ListFrom(SetFrom(xs)))` for a real list input, sorting
  a copy once.

- **JavaScript now compiles indexed replacements in growing lists of numeric
  tuples.** With `type alias Pair = tuple<integer, integer>`, a function that
  starts with `let p: list<Pair> = []`, appends `(2,3)` and writes
  `p[-1] = (2,5)` now returns `[(2,5)]` in compiled code. It used to decline.

- **JavaScript now compiles functions with numeric tuple aliases as
  parameters.** With `type alias pair = tuple<integer, integer>` and
  `function total(p: pair) -> integer { p[1] + p[2] }`, the call `total((3,4))`
  used to decline compilation and now gives `7`.

- **`Xor`, `Equivalent`, `Nand`, `Nor` and `Implies` now compile on every
  target.** A function that used one of them ran on the interpreter. `Nand`,
  `Nor` and `Implies` read an operand only when the ones before it do not decide
  the result, as in the interpreter.

- **JavaScript now compiles `Divides`, `Congruent`, `IsSquare`, `IsTriangular`
  and `IsComposite`.** For example, `Divides(3, n)` and `Congruent(n, 2, 7)`. In
  the `bigint` mode these, and also `IsPrime`, `IsOdd` and `IsEven`, are exact
  at any size: `IsPrime(n)` at `n = 2n ** 127n - 1n` is `true`.

- **The `bigint` mode now compiles the exact functions of integers:**
  `FactorInteger`, `PrimeFactors`, `Divisors`, `NextPrime`, `Totient`,
  `MoebiusMu`, `PrimeNu`, `PrimeOmega`, `Sigma0`, `Sigma1`, `IntegerSqrt`,
  `PowerMod`, `ModularInverse`, `JacobiSymbol`, `LucasL`, `CatalanNumber`,
  `Subfactorial`, `BellNumber`, `NPartition`, `Stirling`, `Eulerian`,
  `DigitSum`, `IntegerDigits` and `FromDigits`. For example, `NextPrime(n)` at
  `n = 10n ** 30n` is `10n ** 30n + 57n`. They compile in the default mode too,
  with operands in the safe integer range and the result rounded to a double.

- **JavaScript now compiles `Quantile` of a list, `LinearRegression`,
  `PolynomialFit`, `BinCounts` and `Histogram`.** For example,
  `LinearRegression(xs, ys)` gives `[b0, b1]` and `PolynomialFit(xs, ys, n)` the
  `n + 1` coefficients, for a degree known only at run time too. The form with a
  variable, `LinearRegression(xs, ys, x)`, still runs on the interpreter.
  `Differences` compiles on every target.

- **JavaScript now compiles `IdentityMatrix`, `ZeroMatrix`, `OnesMatrix`,
  `Zeros`, `Ones` and `Fill` of integer sizes.** With `n = 2` and `m = 3`,
  `IdentityMatrix(n)` gives `[[1, 0], [0, 1]]` and `Zeros(n, m)` gives
  `[[0, 0, 0], [0, 0, 0]]`. These calls used to decline compilation. A size
  below 1 throws a `RangeError` for the first three and gives an empty axis for
  the others, as the interpreter gives an error and an empty list.

- **JavaScript now compiles the decompositions, the norms and the tests of a
  matrix**: `LUDecomposition`, `QRDecomposition`, `CholeskyDecomposition`,
  `SVD`, `SingularValues`, `MatrixRank`, `AdjugateMatrix`, `HadamardProduct`,
  `IsSquareMatrix`, `IsSymmetric`, `IsDiagonal`, `Norm` of a matrix, and
  `RowReduce` of a matrix whose size is known at run time. They used to decline
  compilation. In Epsil, a function whose body is
  `let (q, r) = qrDecomposition(a); matrixMultiply(q, r)` now compiles for a
  parameter `a: matrix<real>`.

- **An array of repeated values is made with no list of its cells** (CE-3228).
  `ArrayFrom(Repeat(0, n), "integer<0..32767>")` evaluated the `Repeat` to a
  list of `n` numbers first. It now fills the storage with the value, so its
  time no longer grows with each cell: for 1,000 cells, about 10 µs in place of
  300 µs in compiled JavaScript, and 16 µs in place of 350 µs in the
  interpreter. The values do not change.

- **`Repeat(v, n)` of a number is faster** (CE-3228). When `v` is a safe
  integer, or a float at machine precision, the list keeps its numbers unboxed,
  as `ce.list()` does: about 20 µs in place of 300 µs for 1,000 elements. The
  list is equal to the one it was, with the same type.

- **An integral that is `NaN` outside the domain of its integrand returns
  sooner** (CE-3220). When the quadrature does not converge, the Monte Carlo
  estimate now stops within 64 samples after the first `NaN` sample, and does
  not draw its 10 million samples. So
  `\int_x^\infty \frac{e^{-y/2}}{\sqrt{2\pi y}}\,dy`, compiled to JavaScript,
  gives `NaN` at `x = -3` in less than 30 ms, not up to 500 ms. The value does
  not change.

- **A `match` on a value of a sum type no longer reads the whole value**
  (CE-3134). A value such as `node(k, left, right)` whose operands are numbers,
  strings or such values is now its own value when it is evaluated, and a case
  such as `node(k, _, _)`, `leaf()` or `_` reads it in place. In Epsil, a
  `match` that reads the root of a balanced search tree of 255 keys took about 5
  ms and now takes about 0.1 ms, as for a tree of 15 keys. An AVL tree of 100
  keys that took more than 60 s to build is now built in about 5 s. The results
  do not change.

- **The check of a program whose functions call each other is faster**
  (CE-3192). When a function calls a function held by a variable, or a protocol
  member, the check of the program found the effects of each caller again at
  each read of its signature, once for each path in the call graph. The check
  now keeps them while it runs. The check of an Epsil interpreter of about 100
  functions (1,128 lines) is about 10 times faster. In a check and in a run, a
  cycle of such functions no longer takes a time that grows exponentially with
  its length: the check of a cycle of 12 functions took more than 2 minutes and
  now takes less than 0.1 s. The diagnostics and the effects do not change.

### Resolved Issues

- **`Pochhammer` at machine precision has a value where a Gamma factor
  overflows.** With `ce.precision = 'machine'`, `N(Pochhammer(200.5, 2.5))` was
  `NaN`, `N(Pochhammer(171, 1.5))` was `+oo` and `N(Pochhammer(200.5, -30.5))`
  was `0`. They are now `574557.9767613952`, `2241.0147412253855` and
  `7.660036957944415e-70`.

- **Decimal logarithms, trigonometric functions and cube roots round once at the
  requested precision** (CE-3384). At three significant digits,
  `new BigDecimal(6033).ln(3)` now gives `8.7` instead of `8.71` because the
  value is just below 8.705. At two digits the cube root of
  `2.460374999999999999999999999999` now gives `1.3`. The exact midpoint at
  `2.460375` still gives `1.4`.

- **`BigDecimal.ln()` works at 50,000 digits in JavaScriptCore.** For example,
  `new BigDecimal(7).ln(50000)` previously threw a `RangeError` because an
  intermediate integer was too large.

- **`PolynomialFit` and `LinearRegression` of decimal data give coefficients
  that are correct at the working precision** (CE-3380). For 30 years from 1990
  and `y = (x - 1990)^2 + 0.5`, a fit of degree 8 gave
  `-533661095543681616994.374` as its constant term. It is now `3960100.5`. A
  fit of `x` values near `1e-300` is no longer the error `degenerate data`. A
  fit of 1,000 points at degree 8 took 628 ms and takes 17 ms.

- **A sum of two exact rationals is exact when large products cancel.**
  `320194163917055 - 614446488292587/29` gave `8671184265302009/29`. It is
  `8671184265302008/29`. An exact `PolynomialFit` of years had wrong digits from
  the same cause.

- **`NextPrime` of a large negative number is 2.** `NextPrime(-600851475143)`
  exceeded the limit of steps.

- **A fit of points with too few distinct abscissas is always an error.**
  `PolynomialFit([-1.5, 4.25, 4.25], [-2.25, 3.5, 1], 2)` gave arbitrary
  coefficients. It is now the error `degenerate data`, as it was for integers.

- **`N()` of `LinearRegression` and `PolynomialFit` of integers gives decimal
  numbers.** It gave the exact value: `-2/3` in place of `-0.666…`.

- **`IsSquare`, `IsTriangular` and `IsOctahedral` are exact for a large
  integer.** The root was computed at the working precision, so
  `IsSquare((10^30 + 57)^2)` was `False`. It is `True`.

- **Compiled JavaScript accepts `N` of a product with a function parameter**
  (CE-3375). Given
  `function scaled(f, h, digits: integer) { N(h * f(h), digits) }`, the
  compilation of `scaled(t => t + 1, 2, 40)` declined, because the type of
  `h * f(h)` can be a number, a list or a tuple. It now compiles and gives `6`
  at machine precision. It compiles when the function given for `f` makes the
  product a real number, or a list or a tuple of real numbers.

- **`epsil format` keeps the parentheses of a variant on one line when a comment
  ends its line** (CE-3331). In `type shape = circle(r: real) // round`, then
  `  | square(s: real)`, the command wrote `circle(`, `r: real` and `) // round`
  on three lines. Now the comment ends the line of the variant, and the program
  stays as written.

- **`epsil format` formats a `match` case that is a long chain of operators**
  (CE-3223). It broke the chain before each operator, and a line that starts
  with an operator starts the next case, so the command refused the whole
  program. After the `=>` of a case, the chain now breaks after each operator:
  `laxWendroff() => u -` then `c / 2 * (ahead(u) - back(u)) +` on the next line.

- **A list whose rows come from `reverse`, `take`, `map` or a range is a matrix
  in a product** (CE-3342). With `M = [[2, 1], [4, 3]]` and
  `A = [reverse(r) for r in M]`, `A * A` gave `[[1,4],[9,16]]`, the product of
  each entry, and now gives `[[7,10],[15,22]]`, as `A^2` does. `A * [1, 10]`
  gave `[[1,2],[30,40]]` and now gives `[21,43]`.

- **A `map` in a function reads the locals of the function when its result has
  the name of an outer variable** (CE-3388, CE-3285). With
  `function h() { let n = 1; let r = map(x => x + n, 1..4); r }`, `let r = h()`
  gave four `read-before-initialization` errors for `n`, where `let q = h()`
  gave `[2,3,4,5]`. A `map` in an element of a comprehension that a function
  returns, `[take(map(x => x + k, L), 1) for c in [1, 2]]` with `k` a local of
  the function, gave the same error. Such a `map` read in another call of the
  same function could give the value of that call's local.

- **A long or infinite lazy collection keeps the values of its variables when it
  is assigned** (CE-3184). With `let k = 3`, the assignment
  `let r = filter(1..1000000000, c => c > k)` computed every element and ran out
  of memory. It now stays lazy, and `r[1]` gives `4` at once. After `k = 10`, a
  filter over `1..oo` read the new `k` and gave `11`; it now gives `4`, as a
  filter over a short range does. This changes the value of a program that
  relied on an assigned infinite collection reading later values. A `map` whose
  function copies a variable to a local (`let m = k`) also keeps the value of
  the assignment.

- **A field of an object keeps the list that was assigned to it** (CE-3344). An
  assignment to a field stored a comprehension, `map` or `filter` unevaluated,
  so the field changed with the variables that it reads. With `u.b = [5, 6]`,
  after `s.b = [u.b[i] + 1 for i in 1..2]` and `u.b = [100, 200]`, `s.b` gave
  `[101,201]` and now gives `[6,7]`, as a variable does. A field computed from
  itself, `t.b = [t.b[i] + 1 for i in 1..2]`, gave an internal error. The same
  holds for a write to a property of a protocol.

- **A list whose rows are ranges or calls is a matrix in a power** (CE-3377).
  `[1..2, 3..4]^2` gave `[[1,4],[9,16]]`, the square of each entry, and now
  gives `[[7,10],[15,22]]`, the matrix power. So does a matrix written with rows
  of another one: with `M = [[1, 2], [3, 4]]`, `[M[1], M[2]]^2` gave the square
  of each entry, although the same list held in a variable gave the matrix
  power. A negative power is a power of the inverse, and a matrix that is not
  square gives the error `expected-square-matrix`. A product with
  `reverse([3..4, 1..2])` is now the matrix product too.

- **An Epsil function can call its local function from a lambda that `count`,
  `any` or `indexWhere` applies** (CE-3208). With
  `function go(l) { m[l] = 1; true }` local to `f` and `m` a local array of `f`,
  `count(1..n, l => go(l))` in `f` no longer requires the `scope` effect on `f`.
  The same is true for `countIf` and `all`. These operators now declare
  `keeps: false` at their predicate. A lambda given to `map` or `filter` still
  requires `scope`, because their lazy result keeps the lambda.

- **The Laplace transform of a polynomial has a value with a symbolic `s`**
  (CE-3168). `Integrate(t e^(-s t), (t, 0, Infinity))` gave `If(0 < s, NaN)`,
  and now gives `If(0 < s, 1/s^2)`. The same is true for each polynomial times
  `e^(c t)` with a symbolic rate `c`: the integral of `(t + 1) e^(-s t)` from
  `0` to `Infinity` is `If(0 < s, (1/s + 1)/s)`.

- **`Solve` solves more linear systems with symbolic coefficients** (CE-3164).
  `Solve([c4 == 0, q L^4 + c1 L^3 + c3 == 0, c2 == 0, q L^2 + L c1 + c2 == 0], [c1, c2, c3, c4])`
  stayed unevaluated, and now gives `[(-(L q), 0, 0, 0)]`. A system with more
  unknowns than equations could give a wrong value:
  `Solve([y == 1, a x + y + z == 0], [x, y, z])` gave `[(x, 1, -1)]`, and now
  gives `[((-z - 1) / a, 1, z)]`.

- **`Solve` accepts a system held by a variable or a parameter** (CE-3164). In
  Epsil, `let eqs = [a + b == 3, a - b == 1]` then `solve(eqs, [a, b])` gave
  ``Expected `boolean | number`, got `list<boolean>` ``, and now gives
  `[(2, 1)]`, as with the list written in the call. The same is true for a
  parameter of a function, and for a symbol assigned a list with `ce.assign()`.

- **A `where` clause of a later statement no longer breaks a type declaration**
  (CE-3138). In an Epsil program, `type Box<T> = tuple<v: T>` followed by a
  statement with a `where` clause that names `T`
  (`function f(x: T) -> T where T { x }`, or `type Box<T> is P where T is P`)
  gave ``The type variable `T` is not quantified by a `where` clause`` at the
  declaration, and `Box` was not declared. The declaration is now read alone.

- **A dictionary built from a list of pairs has the type of its values**
  (CE-3124). `DictionaryFrom` of a collection of `(key, value)` pairs with a
  string or character key has the type `dictionary<V>`, not `dictionary`. In
  Epsil, a dictionary comprehension such as `{"k{i}": [i, i + 1] for i in 1..3}`
  was refused by a parameter declared `dictionary<list<integer>>`, with
  ``Expected `dictionary<list<integer>>`, got `dictionary` ``, and is now
  accepted. The same is true for `dictionaryFrom(filter(listFrom(d), …))`.

- **JavaScript compilation keeps integer loop counters and helper results**
  (CE-3230, CE-3264). A counter initialized with `let x = 0` can supply an
  integer result when every assignment preserves the integer. A helper returning
  `length(p) - 1` can supply an integer argument without a result annotation.

- **JavaScript compilation specializes an unannotated factor** (CE-3266). In
  `scale(p: poly, c) = trim(p * c)`, the compiler can use a numeric argument for
  `c` and still bind a list whole at another call.

- **`simplify()` reduces more sums that are always zero** (CE-3116).
  `erf((a + c)/d) + erf((-a - c)/d)` and `sin(-2x) + sin(2x)` were unchanged and
  are now `0`: an odd or even function moves the sign out of an argument written
  with a minus sign in front (`-2x`, `-a - c`, `(-a - c)/d`), so `sin(-2x)` is
  now `-sin(2x)` and `cos(-x - 1)` is `cos(x + 1)`.
  `-1/(CLs^2 + CRs + 1) - 1/(-CLs^2 - CRs - 1)` and
  `bp/(b((p - 1)/b + p) + 1) + (p - 1)/((1 - p)/b - p + 1)` were unchanged and
  are now `0`. `Together` and `Factor` put a quotient whose numerator or
  denominator holds a quotient over one denominator: `Together` of
  `1/(1/x + 1/y)` was unchanged and is now `xy/(x + y)`.

- **A function that reads its parameter by index can be mapped over a list of
  lists** (CE-3114). In Epsil, with `f(p) = p[1] + p[2]`,
  `map(f, [[1, 2], [3, 4]])` gave the error `incompatible-type`, because the
  reads typed `p` as `tuple<number, number>` and a list is not a tuple. It now
  gives `[3, 7]`, as `[f([1, 2]), f([3, 4])]` does. The same is true for each
  operator that takes a callback, and for a parameter of a user function with a
  function type.

- **A function literal in the initial value of a `let` reads the locals of its
  block when a callee calls it** (CE-3088). When the declared name also names
  something outside the block (`i`, the imaginary unit, or a local of an
  enclosing block), the literal could not read the other locals of the block. In
  a function body, `let E = D` then
  `let (i, j) = argMinPair(3, (a, b) => E[a][b])` gave the error
  `read-before-initialization` for `E`. It now gives the value of the call.

- **An element-wise operation on a name declared `indexed_collection<number>` is
  typed as a list** (CE-3051). Such a name holds a list or a range, never a
  point, but the types of `Abs`, `Hypot`, `Multiply`, `Divide` and `Negate` had
  arms for a point. With `ce.declare('u', 'indexed_collection<number>')`,
  `Abs(u)` was typed
  `list<nan | real<0..> | signed_infinity> | nan | real<0..> | signed_infinity`
  and is now `list<nan | real<0..> | signed_infinity>`; `u / 5` was
  `indexed_collection<number>` and is now `list<number>`. A read of one element
  keeps its type: `At(Abs(u), 1)` was `unknown` and is now
  `nan | real<0..> | signed_infinity`. The values do not change.

- **The error of a numeric integral over a short interval next to a very large
  number includes the rounding of `x`** (CE-3311). Next to 10²⁰ the doubles are
  16,384 apart. The value of
  `\int_{10^{20}}^{10^{20}+10^6} e^{-(x-10^{20})^2} dx` with `.N()` was
  `8143 ± 28` from random samples, for an exact `√π/2`. It is now
  `16000 ± 16000`: the value is still wrong, but its error includes it. From
  10¹⁵ to 10¹⁵ + 50, `e^{-(x-10^{15})}` gives `1.01 ± 0.13` in place of
  `1.0019 ± 0.0016`, for an exact `1`.

- **The error of a numeric integral from a very large bound includes the
  rounding of `x`** (CE-3049). Next to 10²⁰ the doubles are 16,384 apart, so the
  integrand is sampled only at those doubles. The value of
  `\int_{10^{20}}^{\infty} e^{-(x-10^{20})^2} dx` with `.N()` was
  `8191.99999999 ± 0.00000040`, for an exact `√π/2`. It is now `8000 ± 33000`:
  the value is still wrong, but its error includes it. From 10¹⁵,
  `e^{-(x-10^{15})}` gives `1.0013 ± 0.0041` in place of `1.00130 ± 0.00032`,
  for an exact `1`.

- **A function whose body a `compile` handler rewrites to another shape
  compiles** (CE-3046). When the function has no stated result type and a
  handler gives another expression for the value of its body, the compiled
  function now has the type of that expression. Before, it kept the type of the
  body before the rewrite, and the compilation declined. For example, a `Which`
  handler that rewrites the arm `-1` to `[-1, -1]` makes
  `C := (a: real, b: real) ↦ Which(b < a, [a, b], True, -1)` give a list of two
  numbers: `C(u, 4)` and `C(u, 4)[1]` now compile. `context.typeOf` of the call
  `C(u, 4)` also gives that list type to a handler.

- **Symbolic conditionals reject deferred effects** (CE-3216, CE-3305, CE-3307,
  CE-3309, CE-3323, CE-3325). With `m` free and `let n = 0`,
  `let y = if m > 0 { n = 7; n } else { 0 }` now gives an `incompatible-type`
  error at the condition before either branch runs. Previously the result could
  read a stale value or a local of a call that had ended. A branch may still
  update its own temporaries. The same rule applies to `Which` and to calls with
  impure effects.

- **Epsil: `epsil check` reports a plain value where a nominal type is
  declared** (CE-3196). With `type sp = record{n: integer}`, the function
  `function make(k: integer) -> sp { {n: k} }` gave an `incompatible-type` error
  when it ran, and `epsil check` reported nothing. A list, tuple, set or
  dictionary literal builds a plain value, which is never a value of a nominal
  type. `epsil check` now reports such a literal at a declared type, such as
  `let x: sp = {n: k}` in a function body, and a dictionary literal or a list or
  tuple of numbers, strings and booleans at a declared result type, also when
  the type is a union such as `sp | nothing`. Make the value with the
  constructor function of the type (`function sp(k: integer) { {n: k} }`, then
  `sp(k)`). The body of the constructor function itself gives the payload, and
  is not reported.

- **A record or a tuple with a `NaN` component is accepted at a numeric
  component of a parameter** (CE-3194). A `NaN` argument was accepted at a
  `real` parameter, and a `NaN` element at a `list<real>` parameter, but
  `function h(p: record{a: real}) { 1 }` refused `h({a: 0 / 0})` with
  `incompatible-type`, also when the record came from a function declared to
  return a `record{a: real}`. The call now gives `1`, and so does `h((1, NaN))`
  for `h(p: tuple<real, real>)`. The other fields, the keys and the length are
  still checked: `h({a: NaN, b: "x"})` for `h(p: record{a: real, b: real})`
  stays an error.

- **Epsil: a dictionary comprehension accepts a computed key `[key]`**
  (CE-3182). `{["a{k}"]: k for k in [1, 2]}` gave the error "Expected `string`,
  got `list<string^1>`". A key in brackets now has the meaning it has in a
  dictionary literal, so the result is `{"a1": 1, "a2": 2}`, as with
  `{"a{k}": k for k in [1, 2]}`. Brackets that hold no expression, more than one
  expression or a spread are the error `computed-key-expression-expected`, as in
  a literal.

- **The description of `FactorInteger` states the result for 0, 1 and -1**
  (CE-3158). `FactorInteger(1)` gives `[(1, 1)]`, as in Mathematica, and the
  description said only "a list of `[prime, exponent]` tuples". It now says that
  0, 1 and -1 give the one tuple `[0, 1]`, `[1, 1]` and `[-1, 1]`, and that a
  product over the tuples, such as a multiplicative function, must skip the
  tuples whose first element is less than 2. The value does not change.

- **A list from a `match` keeps its type** (CE-3128). In Epsil, with
  `let w = match c { 1 => [3, 4]; _ => [5, 6] }`, the assignment `v = w / 5` to
  a list `v` gave the error "`v` has the type `list<number>`, and the value has
  the type `number`". A case of a `match` whose value is a list or a tuple of
  number and string literals now has the type of that list or tuple, so `w` is a
  `vector<integer^2>` and `w / 5` is a list. A case whose value reads a name
  (`[n, 2]`) still makes the type of the `match` unknown; declare the type of
  the variable to use such a value in an arithmetic operation
  (`let w: list<number> = match …`).

- **A name that a `match` case binds is no longer an error when the program
  declares the same name later** (CE-3126). In Epsil,
  `let s = match 2 { k => k + 1 }` followed by `const k = 5` gave the error "`k`
  is used before the statement that declares it" and did not run; `s` is now
  `3`. The same applies to a name that a block or a comprehension in the guard
  or the body of a case declares. In the other direction, a read of a local
  before its declaration is now an error also where the read has the name of the
  index of a comprehension or a `for` loop, in the domain of that index
  (`[k * 2 for k in 1..k]` before `let k = 3`), or the name that a nested `let`
  declares, in its own initializer (`do { let k = k + 1; k }` before
  `let k = 3`): the domain and the initializer read the local (CE-3295).

- **`Expand`, `D`, `Solve`, `Integrate` and the polynomial operators read a
  characteristic polynomial, a product of a list, a `Polynomial` or the `Normal`
  of a series in their operand** (CE-3122). In Epsil,
  `expand(characteristicPolynomial([[1, 2], [3, 4]]))` stayed unevaluated; it is
  now `x^2 - 5x - 2`. `expand(product([(x - m) for m in 1..2]))` is
  `x^2 - 3x + 2`, and `coefficientList(normal(series(ln(1 + x), x, 0, 4)), x)`
  is `[-1/4, 1/3, -1/2, 1, 0]`. A function of the program whose body is a sum of
  such products, such as a Lagrange interpolation, now expands too. `Polynomial`
  accepts a variable that holds its coefficients, or a call that gives them:
  with `c = [1, 2, 3]`, `polynomial(c, x)` stayed `Polynomial(c, x)` and is now
  `x^2 + 2x + 3`.

- **`Print` writes a symbol with no value as its name, without quotes**
  (CE-3100). In Epsil, `print(zz, zz + 1, [zz])` printed `"zz" "zz" + 1 ["zz"]`,
  as if `zz` were a string; it now prints `zz zz + 1 [zz]`. `String` and an
  interpolation do the same, and they write a boolean or an absence marker as
  the word `true`, `false`, `nothing` or `missing`: `String(mass)` was a string
  of 6 characters, `"mass"` with its quotes, and is now `mass`; with
  `t = 1 > 0`, `"t is {t}"` was `t is "True"` and is now `t is true`, and
  `"{nothing}"` was `"Nothing"` with its quotes and is now `nothing`.

- **`reverse` of a `map` over the reversed characters of a string gives a
  value** (CE-3096). In Epsil,
  `stringJoin(reverse(map(g => stringJoin(g), partition(reverse(characters("abc")), 2))))`
  gave the call back with no diagnostic; it now gives `"acb"`. The same holds
  for `Reverse`, `Most`, `Rest`, `RotateLeft`, `Take` and `Drop` of a `Map` over
  `Reverse`, `RotateLeft`, `RotateRight`, `Rest`, `Most`, `Take` or `Drop` of
  `Characters(s)` or `Divisors(12)`.

- **`ListFrom` accepts an array of values of a sum type** (CE-3094). In Epsil,
  with `type obj = intV(v: integer) | nullV`, `listFrom(st)` of an array
  `st = arrayFrom(repeat(nullV(), 3), "obj")` was refused with the message that
  the cells must hold no object and no array. It now gives the list of the
  cells, as for a recursive sum type such as
  `type lst = cons(h: integer, t: lst) | nil`. An array of a sum type with a
  field that holds an object or an array is still refused.

- **The number of entries of a dictionary is an `integer`** (CE-3092). `Length`
  and `Count` of a dictionary, and of `Keys` or `Values` of one, have the type
  `integer`; they had the type `integer | +oo`. In Epsil, with
  `let d = {a: 1, b: 2}` and `let m: dictionary<integer> = {}`, the statement
  `m["n"] = length(keys(d))` was refused as a type mismatch and now stores `2`.

- **A copy of a record with one field changed is a value of the record type**
  (CE-3086). In Epsil, with `type alias pt = record{x: real, y: real}`,
  `f(p: pt) = p.x + p.y` and `let a: pt = {x: 1, y: 2}`, the call
  `f({...a, y: 5})` gave ``error: Expected `pt`, got `dictionary<real>` ``. It
  now gives `6`. A merge that spreads a value of a record type (an alias or a
  `record{…}` type) now has a record type: the fields of the spread value, each
  replaced by a field of the same name given after the spread. Only the spread
  of a declared record type did. So a copy with one field changed is a value of
  the record type when the new value has the type of the field. A computed entry
  also keeps the type of its value: `{[k]: 1}` is a `dictionary<integer>`, and a
  function that takes a `dictionary<integer>` takes it. It was a
  `dictionary<any>`. For the same reason, `ListFrom` and `SetFrom` of an
  expression whose value is a dictionary now have the element type
  `tuple<string, V>`, not a bare `list` or `set`.

- **A `filter` in the body of a comprehension reads the comprehension variable**
  (CE-3180). In Epsil,
  `function g(t) { [mean(map(r => r, filter(t, f => f == c))) for c in [1, 2]] }`
  with `g([1, 2, 2])` gave `[Mean(…), Mean(…)]` unevaluated and the warning
  `undecided-predicate` for `f == c`: the `filter` was read after the call of
  `g`, where `c` has no value. It now gives `[1, 2]`. The same was true at the
  top level when a function maps a `map` argument again:
  `h(rs) = mean(map(r => r, rs))` and
  `[h(map(f => f, filter(t, f => f == c))) for c in [1, 2]]`.

- **A function defined as a derivative, called with two lists, gives one value
  for each pair** (CE-3222). With `f := (x, p) ↦ x^2·p` and
  `g := (x, p) ↦ D(f(x, p), x)`, `g([1, 2], [10, 100])` gave the table
  `[[20, 40], [200, 400]]`. It now gives `[20, 400]`, the value of `2x·p` at the
  two lists, as `f` pairs the elements of the lists. Lists of different lengths
  are an `incompatible-dimensions` error, as for `f`.

- **Epsil: the placeholder `_` of a pipeline in a function no longer takes the
  piped value of the pipeline that calls the function** (CE-3150). With
  `let twice = m => [m, m] |> map(x => 2 * x, _)` and
  `apply(f) = n => [2, 3] |> map(d => f(d), _)`, `apply(twice)(0)` gave an
  `incompatible-type` error, because the `_` in `twice` received `[2, 3]`. It
  now gives `[[4,4],[6,6]]`.

- **`Solve` solves a linear equation whose coefficient of the unknown is a
  polynomial in a parameter** (CE-3176). `s^2 u + 3s u + 2u - s - 3 = 0` for `u`
  stayed unevaluated, with no diagnostic. It now gives
  `[(s + 3) / (s^2 + 3s + 2)]`. The check of the root sampled the equation at
  `s = -1`, where the coefficient is zero, and removed the root. An exact root
  `-c₀/c₁` of `c₁·u + c₀ = 0` is now not substituted back into the equation, as
  the roots of the quadratic formula are not. A coefficient that expands to `0`,
  such as `(a + 1)^2 - a^2 - 2a - 1`, now gives no root, where it gave
  `-1 / (-a^2 + (a + 1)^2 - 2a - 1)`.

- **The type of `ListFrom` or `SetFrom` of a `Map` or a `Partition` no longer
  evaluates a call of a function** (CE-3210). To find the type of
  `ListFrom(Map(f, s))`, the engine evaluated `s` also when `s` held the call of
  a user function, a function literal, a scoped operator such as `Sum`, or the
  name of a user function (`Sort(xs, cmp)`), so the call ran once more for the
  type. Such a `ListFrom` or `SetFrom` can now have the type `list` or `set`,
  with no element type (`ListFrom(Map(x ↦ 2x, Sort(h(3))))`); its value does not
  change. In Epsil, `listFrom(map(g => gradient(g, vars), gradient(f, vars)))`
  in the body of a function could stay unevaluated in a development build, and
  now gives its value.

- **Epsil: a comment that gives a range, such as `// 0..25`, no longer gives the
  warning `floor-division-comment`** (CE-3166). `let x = 5 - 3 // 0..25` gave
  ``warning: `//` starts a comment: it is not a floor division``. No divisor is
  a range, so a comment that holds `..` now gives no warning. `let q = 7 // 2`
  still gives it, and it now also does in a source with CRLF line ends, where it
  gave no warning.

- **A branch that is `RuntimeError(…)` no longer gives the whole `If` the type
  `never`** (CE-3154). `RuntimeError` has the type `never`, and an operand of
  type `never` made the type of every application `never`, also an arm of `If`,
  `Which`, `And` or `Or` that is not always evaluated. So
  `If(a > 1, RuntimeError("x"), 2)` had the type `never` in place of `integer`,
  `If(a > 1, RuntimeError("x"), 2) + 1` was an `incompatible-type` error, and in
  Epsil a record field computed by
  `function inv(a: integer) -> integer { if … { RuntimeError("e") } else { … } }`
  had the type `never`, so a callback that read the record gave "Expected
  `record{n: integer, d: never}`, got `record{n: integer, d: integer}`". An
  operand of type `never` now does not change the type of a selection:
  `And(RuntimeError("x"), b)` has the type `boolean`, and with `b = False` its
  value is `False`.

- **Epsil: the `if` of a comprehension that is neither true nor false gives a
  warning** (CE-3198). `[k for k in 1..3 if q(k) != 5]`, with `q` that has no
  definition, gave `[]` with no diagnostic, so a check such as
  `[x for x in xs if f(x) != g(x)]` gave `[]` ("no difference") also when `f`
  did not run. The value is still `[]`, and the run now gives the warning
  `undecided-predicate`, as `filter` does: it names the first element and the
  value of its test (`q(1) != 5`). Write `isTrue(…)` around the test to decide
  it.

- **Epsil: a default value that is a `const` with a computed value is accepted**
  (CE-3152). With `const unity = tf([1], [1])` for a type `tf`,
  `function g(h: tf = unity) { h.den }` gave the error "Expected `tf`, got
  `unknown` at `unity`", because the check of the program before the run does
  not know the type of a computed constant. The default is now accepted, and
  `g()` gives `[1]`; the function statement checks the type of the constant when
  it runs. A constructor function has no default values: the page "Default
  values" now says so.

- **Epsil: the loop variable `_` of a comprehension or a `for` loop is not a
  placeholder** (CE-3136). With
  `function newBox() { Box(n: [0 for _ in 1..2][1]) }`, the call `newBox()` had
  the static type `(unknown) -> any`, so `f(newBox())` for a parameter declared
  `Box` gave the error "expected `Box`, got `function`". The `_` was read as the
  placeholder of a function literal, as in `_ + 1`. It is now the loop variable,
  in the body and the condition of the loop; a `_` in the collection
  (`[0 for k in 1.._]`) is still a placeholder. A `_` of a destructuring loop
  index (`for (k, _) in v`) is not a placeholder either, in a `parallel for`
  too.

- **Epsil: a call of a local function in a comprehension that a function returns
  gives no "Unknown function" warning** (CE-3130). With
  `function f(n) { let m = n; colOf(s) = Mod(s, m); [colOf(s) for s in 1..m] }`,
  the program `f(2)` gave the right value and the warning "Unknown function
  `colOf`. Did you mean `Colon`?". A call of a name that the program does not
  define is still reported.

- **An operator applied to a name declared `holdUntil: 'N'` whose value is a
  restricted list gives `Missing` when the restriction is false** (CE-3053).
  With `H` declared `{ value: [1,2,3]\{0<t\}, holdUntil: 'N' }` and `t := -1`,
  `2H` was `[NaN, NaN, NaN]` with `evaluate()` and with `.N()`; it is now
  `Missing`, as `2[1,2,3]\{0<t\}` is. This is true for a function with a
  `broadcastable<T>` parameter too (`w(H)`). A function that does not map over
  the list (`u := x ↦ x`) still receives the name `H` with `evaluate()`.

- **The type of an element-wise operation holds its value when an operand can be
  a list of any shape** (CE-1977, CE-2381, CE-2405, CE-2856, CE-2858, CE-2461).
  With `u: indexed_collection<number>`, the list arm of `Abs(u)` was
  `list<real<0..> | signed_infinity>`, which leaves out `NaN`; it is now
  `list<nan | real<0..> | signed_infinity>`, as for `u: list<number>`. With
  `xs: collection<number> | list<tuple> | real`, `1 + xs` was typed
  `list<number | tuple>` and is `6` for `xs := 5`; it is now
  `broadcastable<number | tuple>`. With `v: broadcastable<list<integer>>`,
  `v < [1, 2]` was typed `list<boolean^2>`, and is `[[False, False], [False]]`
  for `v := [[1, 2], [3]]`; it is now `list<boolean | list<any>>`. With
  `w: tensor<real>` and `p: tuple<real, real> | list<list<real>>`, `w + p` is
  now a `tensor<real>`, not a `list<list<real>>`. `Abs(Range(1, 3))` is now
  typed `list<integer<0..>>`.

- **Epsil: an assignment to a variable that started as `missing` or `nothing`
  with no type is reported before the program runs** (CE-3156). With
  `let answer = missing`, a later `answer = n` gave
  ``Expected `missing`, got `3` `` when the program ran, at the line of the
  call, and `epsil check` reported nothing. The error is now at the assignment,
  also in `epsil check`, and it gives the declaration to write:
  `let answer: integer = missing`. When the type of the value is known only at
  run time (a parameter with no type), the error is still at the call, with the
  same text.

- **A number in a ranged type is accepted in the function literal of a `map`**
  (CE-3144). In `map(g => f(g), xs)`, a store of `-1` in a cell of an array of
  type `integer<-1..9>` was refused with "Expected `integer<-1..9>`, got `-1`",
  and `0 is integer<0..9>` was `false`. Both now give the value that they give
  outside a `map`.

- **The derivative of a function of a list shown only under a condition
  compiles** (CE-3044). With `q: list<real>` and
  `f(u) = If(π < u, 2q - 0.5cos(u))`, `f'(x)`, `D(f(x), x)` and `f(x) / f'(x)`
  did not compile, where `f(x)` did. They now compile: at `x = 1` the compiled
  derivative is a list of `NaN`, where the interpreter gives `Missing`. The same
  holds for a function literal applied to a number,
  `Apply(Function(If(0 < u, u q), u), x)`. A program that reads the value with
  `IsMissing`, `Coalesce`, `Length` or `Rest` still does not compile.

- **`epsil check` reads the cases of a `match`, and warns about an unknown
  function in the condition of an `if` or a `while`** (CE-3098). An error in a
  case of a `match` was found only when the case ran:
  `"money" => "$" + String(v)` now gives "Use `join` to concatenate strings", as
  the same sum in a function body does, and the run does not report it a second
  time. A condition that calls a function that the library, the host and the
  program do not define is neither true nor false, so the `if` stays
  unevaluated: `g(x) = "{x}" if isInteger(x) else "{N(x)}"` now gives the
  warning `undecided-condition`, with the close library name when there is one.

- **`Sort` orders a list of tuples, and a comparator that does not order gives
  an error** (CE-3084). `sort([(2, "b"), (1, "a")])` stayed unevaluated; it is
  now `[(1, "a"), (2, "b")]`: two tuples are ordered by their first components
  that differ, as in Python, also for a sort key, `Ordering`, `MaxBy`, `MinBy`,
  `ArgMax` and `ArgMin`. `sort([3, 1, 2], (a, b) => (a, 0) < (b, 0))` gave
  `[3, 1, 2]`, because `<` does not order tuples and a comparator result that is
  not a boolean or a number was read as "greater". It is now an
  `incompatible-type` error that names the tuple. A comparator result that a
  value of a symbol can still decide (`a - b` for a symbol `x`) leaves `Sort`
  unevaluated, and an element or a key that has no order (a list, a boolean), as
  in `sort([[2], [1]])`, is an `incompatible-type` error.

- **A list or a point shown only under a condition compiles** (CE-3218). The
  LaTeX of a Desmos restriction, `\{0 < c: q\}`, gives `Which(0 < c, q)`. With
  `q: list<real>`, `Which(0 < c, 2q)` did not compile ("arms of two types"),
  where `If(0 < c, 2q)` did. A `Which` of one clause and no `True` clause now
  compiles as an `If` with no else: at `c = -1` its compiled value is a list of
  `NaN` (for a point, a point of `NaN`), where the interpreter gives `Missing`.
  A program that reads this value with `IsMissing`, `Coalesce`, `Length` or
  `Rest` still does not compile.

- **An Epsil pattern with three terms matches a sum of three terms** (CE-3172).
  `match x + y + z { a + b + c => [a, b, c]; _ => [] }` gave `[]`: the pattern
  `a + b + c` was a sum of two terms, `a + b` and `c`, and the subject is one
  sum of three terms. A chain of `+`, `*`, `and` or `or` in a pattern is now one
  sum, product or connective, so the match gives `[x, y, z]`.

- **A computed list is equal to a list of the same values** (CE-3170). With
  `let c = map(k => integrate(exp(-k * t), (t, 0, Infinity)), [2, 3])`,
  `c == [1/2, 1/3]` was `false`, although `c` is `[1/2, 1/3]`: the elements of
  the `map` were computed numerically, and the integrals gave values that differ
  from `1/3` in the last digit. The elements of a list are now evaluated, then
  compared one by one, so the comparison is `true`.

- **A point that holds an iterator keeps its type at a `broadcastable` point
  parameter** (CE-3214). With `n: real` and
  `f: (broadcastable<tuple<real, real>>) -> real`,
  `["Comprehension", ["f", ["Tuple", "i", 0]], ["Element", "i", ["Range", 1, "n"]]]`
  was typed `list | missing`, and the point `missing | tuple`. They are now
  `list<real>` and `tuple<integer, integer>`.

- **The product of two matrices written `Dot` has the type of a matrix**
  (CE-3080). With `let m = [[2, 1], [1, 3]]`, `inverse(dot(transpose(m), m))`
  was refused before the program ran, with ``expected `matrix`, got `value` ``;
  it is now `[[2/5, -1/5], [-1/5, 1/5]]`. A matrix by a vector is a vector, so
  `dot(w, dot(m, w))` is accepted too.

- **More functions compile in the `strict` mode when their inferred integer
  result can be `NaN`** (CE-3032). `S(u) = 2 If(u < 1, 1)` has compiled since
  0.224.0 when it is assigned with a parameter of no type. It was still refused
  with `u: real` or `u: broadcastable<real>`, and as a function row of a
  Document with or without a parameter type. These now compile with a real
  result. A function whose result type is stated as `integer` is still refused.

- **Epsil: a `match` case can pin a constant** (CE-3058, CE-3174). `= lim` with
  `const lim = 1`, and `= e`, never matched.

- **Epsil: a variant of a sum type can have the name of a library function**
  (CE-3060). `program([1])` ran the library function `Program`, also when a type
  of the program declared the variant `program`.

- **Epsil: a nominal record type can have a field that is a function**
  (CE-3062). Every field of such a value stayed unevaluated.

- **Epsil: more functions have the effects that they declare.** A recursive
  local function that updates a local variable of the function around it no
  longer needs the `scope` effect (CE-3064). A function declared `random` is no
  longer refused because it passes a local list to `indexWhere`, or because it
  calls a function that is a field of a typed parameter (CE-3066). A local
  function may also be called by another local function.

- **`epsil format` accepts a protocol member whose result type ends with `>`.**
  It refused a program with
  `protocol P { function f(self: Self) -> list<real> }`.

- **`epsil format` accepts a type written on several lines** (CE-3204). It
  refused the whole program for `type point = record{` … `}` with a field on
  each line, for a record type with two spaces after a comma, and for a protocol
  member with its parameters on two lines. Such a type is now put on one line.

- **Epsil: a call can spread a computed list** (CE-3068). `f(...ys)` stayed
  unevaluated when `ys` was a comprehension, a `map` or a range.

- **Epsil: a program with many functions loads faster** (CE-3074). The time grew
  with the square of the number of functions: a program of 200 functions that
  call each other took more than 10 s and takes 1.4 s.

- **Epsil: a function literal that updates a field of an object runs after its
  function has returned it** (CE-3104). The call stayed unevaluated.

- **`ReplaceAll` accepts a computed list of rules** (CE-3108), from a
  comprehension or a `map`.

- **`Solve` accepts an equation that contains a derivative** (CE-3110).
  `solve(D(x^4 - 3x^3 + 2, x) == 0, x)` stayed unevaluated; it is now
  `[0, 9/4]`.

- **The derivative of the length of a point has a closed form when the type of a
  coordinate is open** (CE-3212). With
  `f(x, P) = x - |(P.x - cos x, P.y - sin x)|`, the derivative of `f` with
  respect to `x` stayed unevaluated when `x` was declared
  `broadcastable<number>`, or when `P` had no type. A function that used it did
  not compile to GLSL, and compiled to a numerical derivative in JavaScript.

- **A recursive function can be defined when the functions it calls have a
  parameter with its name** (CE-3200). With `P(k, Q)` declared with an `unknown`
  result, and calling `d(P)` and itself, the assignment of `P` could run without
  end and use all the memory. It now takes as long as with any other parameter
  name.

## 0.224.0 _2026-12-15_

### Improvements

- **The `interval-js` target compiles a seeded random list whose count is an
  input, and an `If` or a `Which` of a list condition** (CE-3042). With
  `N: integer`, `WithRandomSeed(7, RandomChoice(Interval(0, 1), N))` declined
  ("a list whose length is not one number"); it now gives the interpreter's
  draws as point intervals, drawn again when `N` changes.
  `Which(0.5 < R, 1, True, -1)` of a list `R` declined ("a selection at each
  position in the interval mode"); each element is now the arm that its
  condition selects, and `[-1, 1]` where the condition is true at a part of the
  box only. `Zip`, `Map`, `Rest` and `Take` of lists whose lengths are inputs
  compile too. On `glsl` a seeded list still declines.

- **JavaScript compiles an integral whose list integrand calls a function with a
  `broadcastable<T>` parameter** (CE-3038). With
  `g: (t: broadcastable<number>, e: broadcastable<number>) -> number`,
  `g(t, e) := t + e^2` and `E: list<real>`, `\int_0^1 g(y, yE)\,dy` declined ("a
  list integrand that is not element by element"). It now runs one quadrature
  per element of `E`, as the interpreter maps `g` over the list: `[0.83, 1.83]`
  for `E = [1, 2]`. A parameter that takes the list whole still declines. The
  interpreter's value of `\int_0^1 y\,g(y, E)\,dy` is now the list of the
  integrals of the elements, `[0.83, 2.33]`; it stayed unevaluated.

### Behavior Changes

- **A prime or a Lagrange order after `\ln`, `\log`, `\lg` or `\lb` is a
  derivative** (CE-3025). `\ln^{(4)}(x)` was read as `(\ln x)^4`; it is now
  `Apply(Derivative(Ln, 4), x)`, as `\sin^{(4)}(x)` is. `\ln^{(2)} x` was
  `(\ln x)^2`; it is now the second derivative applied to `x`. `\ln^{\prime}(x)`
  was a power with an `unexpected-command` error; it is now
  `Apply(Derivative(Ln, 1), x)`. `\lb^{(4)}(x)` now applies the derivative to
  `x`. The derivative of a logarithm is written in this notation, and the text
  now reads back. `\ln^2 x` and `\ln^{-1} x` are unchanged.

- **A numeric integral whose value is mostly next to a bound other than 0 can be
  `NaN`** (CE-3009). The samples there do not tell such an integral from one
  that diverges slowly, and the value they gave was often wrong:
  `\int_{1000}^{1000.5} (1000.5-x)^{-0.999}(1+100(1000.5-x)) dx` was
  `65.38 ± 0.84`, and the integral isj `1049.22`; it is now `NaN`. The integral
  is computed again with that bound at 0, and that result is used when it has a
  value.

- **`Dot` with an undeclared symbol that has no value stays a `Dot`** (CE-2045).
  `Dot([[1, 2], [3, 4]], y)` was `MatrixMultiply([[1, 2], [3, 4]], y)`; it is
  now unevaluated, because `y` can still become a point. Declare `y` as a
  `vector` or a `matrix` to get the matrix product.

- **`D`, `Integrate`, `Solve` and `Limit` do not run a host function declared
  `pure: false` in their operand** (CE-3001). They stay unevaluated, as
  `Expand(x * Out(2))` keeps `Out(2)`. With `Out` declared `pure: false` and a
  handler that returns `x^2`, `D(x * Out(2), x)` ran the handler twice and gave
  `3x^2`; it is now `D(x * Out(2), x)`. This applies under `N()` too, to a user
  function whose body calls such a function, and to a symbol whose value calls
  one (`G := x * Out(2)`, then `D(G, x)`). `NIntegrate` and `NLimit` still
  evaluate the function at sample points.

- **A function with a `broadcastable<T>` parameter, applied to a restricted
  list, gives `Missing` when the restriction is false** (CE-2117). With
  `f := (x: broadcastable<real>) ↦ 2x`, `f([1,2,3]\{0<t\})` was
  `[If(0 < t, 2), If(0 < t, 4), If(0 < t, 6)]`, which is `[NaN, NaN, NaN]` after
  `t := -1`. It is now `If(0 < t, [2, 4, 6])`, which is `Missing` after
  `t := -1`, as `\sin([1,2,3]\{0<t\})` is. This is true for a call of the name,
  for `Apply(f, …)` and for a function literal applied directly. A partial
  application still holds the restricted list whole.

- **An operator applied to a name whose value is a restricted list gives
  `Missing` when the restriction is false** (CE-3031). With
  `L := [1,2,3]\{0<t\}`, `2L` was `[If(0 < t, 2), If(0 < t, 4), If(0 < t, 6)]`,
  which is `[NaN, NaN, NaN]` after `t := -1`. It is now `If(0 < t, [2, 4, 6])`,
  which is `Missing` after `t := -1`, as `2[1,2,3]\{0<t\}` is. This is true for
  an operator that maps over its operands (`Sin(L)`, `L + M`) and for a call of
  a name that holds a function literal with a `broadcastable<T>` parameter.

- **`Gamma` at machine precision is within 2.5 units in the last place for an
  argument between 1/2 and 2.** It was up to 16 units off there, and machine
  `Gamma` at every non-integer argument, `Zeta` at a negative non-integer,
  `Factorial` of a non-integer and compiled code inherited the error. The last
  digits of these results change. `Zeta(-0.5).N()` was `-0.20788622497735468`;
  it is now `-0.20788622497735454` (exact: `-0.2078862249773545660…`).
  `Factorial(2.5).N()` was `3.3233509704478448`; it is now `3.3233509704478426`.

- **The LaTeX of a derivative that is not applied to arguments reads back as the
  same derivative.** Without arguments, `f^{(4)}` reads as a power of `f`, and
  `f^{\doubleprime}` as a prime of `f`, when `f` is not declared a function.
  Such a derivative of a name is now written as a call: `["Derivative", "f", 4]`
  was `f^{(4)}`; it is now `\operatorname{Derivative}(f, 4)`, and
  `["Derivative", "f"]` was `f^{\prime}`; it is now
  `\operatorname{Derivative}(f, 1)`. An applied derivative keeps its notation
  (`f^{(4)}(x)`), and so does the derivative of a library function
  (`\sin^{\prime}`, `\ln^{(4)}`). The derivative of a function literal with an
  order other than 1 to 3 is a call too, also when applied: the derivative of
  order `r` of `z\mapsto\sin(z)`, applied to `z`, was
  `(z\mapsto\sin(z))^{(r)}(z)`, which reads as a product; it is now
  `\operatorname{Apply}(\operatorname{Derivative}(z\mapsto\sin(z), r), z)`. In
  the same way, `["Prime", "f", 4]`, the parse of `f''''`, was `f^{(4)}`; it is
  now `\operatorname{Prime}(f, 4)`, and `["Prime", "f", "k"]` was `f^{\prime}`,
  without its order; it is now `\operatorname{Prime}(f, k)`.

- **The canonical form of a first derivative writes its order 1** (CE-1980).
  `["Derivative", "Sin"]` and `["Derivative", "Sin", 1]` had two canonical
  forms, so `isSame()` was `false` for them, and the LaTeX `\sin^{\prime}` of
  `["Derivative", "Sin", 1]` read back as the other form. Both are now
  `["Derivative", "Sin", 1]`, as the parse of `f'(x)` already was: the parse of
  `f'` and of `\sin^{\prime}` was `["Derivative", "f"]`; it is now
  `["Derivative", "f", 1]`.

- **`Sigma0`, `Sigma1` and `SigmaMinus1` ignore the sign of their operand, as
  `DivisorSigma` does** (CE-1392). `Sigma0(-6)` stayed unevaluated; it is now
  `4`, and `Sigma1(-6)` is `12`. Compiled `Sigma0(n)` at `n = -6` was `NaN`; it
  is now `4`. The value at `0` stays unevaluated.

- **A recursive type alias that is the cell type of its own list with a length
  is refused when it is declared** (CE-2984).
  `type alias tree = integer | list<type tree^2>` was accepted, and a function
  with a `list<tree>` parameter then refused a balanced tree such as
  `[[[0, 0], [0, 0]]]`. The cells of a list with a length cannot be lists, so
  the declaration now gives an `invalid-type-declaration` error. Write
  `type alias tree = integer | list<type tree>`, and check the length where a
  tree is built. The same check applies when a later alias declaration gives a
  list definition to a forward reference that a list with a length names as its
  cell type.

### Performance

- **The limit at infinity of a sum whose terms each have a limit is faster**
  (CE-1283). The limit of `3√2·√π·Erf(√y/√2) − 6e^{−y/2}√y − 2e^{−y/2}y^{3/2}`
  as `y → ∞` took about 1.2 s; it now takes about 30 ms. So the integral
  `\int_x^\infty y^{3/2} e^{-y/2} dy`, with the extra integration rules loaded,
  takes about 0.2 s instead of about 2 s.

- **Reading the type of a call of a recursive function is faster when the
  function returns a value paired with its recursive call** (CE-1508). With `P`
  declared `(unknown, unknown) -> unknown` and
  `P(n, x) := Which(n = 0, 1, True, (Length(n), P(n - 1, x)))`, each read of the
  type of `P([1], 2)` after the first one took about 20 ms; from the third read
  on, it now takes less than 1 ms. The type does not change.
- **The definitions of a scope are released when `ce.popScope()` removes the
  scope, also after an expression of the scope was factored** (CE-1722). Before,
  the engine kept up to 4,096 factored expressions, and each one kept the
  definitions of its scope in memory until the engine was garbage collected.

### Resolved Issues

- **A list type with a length whose cell type is an alias that reaches another
  alias by many paths parses in milliseconds** (CE-3041). With `V{n}` an alias
  of `A{n} | B{n}`, and `A{n}` and `B{n}` both naming `V{n-1}`,
  `ce.type("list<V20^2>")` took about 2 seconds, and the time doubled with each
  level, because the check that its cells cannot be lists walked the definition
  of `V0` once for each path. It now walks it once, also when `V0` is in a cycle
  of aliases.

- **A predicate with side effects runs once per element when a filtered
  collection is joined to another or extended by `append`** (CE-3033). With
  `keep` counting its calls,
  `let v = join(filter(characters("abcde"), keep), ["z"])` and
  `let v = append(filter(characters("abcde"), keep), "z")` now call `keep` 5
  times, not 10.
- **The decline of a `symbolic` name whose type was inferred from its value
  gives that type and the `inputs` option** (CE-3036). For a point
  `S = (1, 2, 3)`, the message said to declare `S` as `real`, which loses the
  shape of the point. It now gives the type `tuple<integer, integer, integer>`
  and the example `inputs: { S: "tuple<real, real, real>" }`: with `S` in
  `inputs`, the compilation takes it as an input.

- **A host compile handler sees the list given to a parameter of no stated
  type** (CE-3034). With `c(l) = At(l, LessEqual(l, l))` called with a list of
  numbers, `context.typeOf(l)` in the handler of `At` was the type of the
  parameter, which proves no list; it is now `list<number>`. A call with a list
  and a call with a point get separate answers of the handler.

- **A function that returns a list or a number compiles to JavaScript when its
  declared result type is wider than its value** (CE-3046). With `C(a, b)` equal
  to `[a, b]` or `-1`, the declared result
  `integer | list<list<number> | nan | real | signed_infinity>` was refused, and
  `integer | list<real>` was not. Both now compile. A body with a value outside
  the declared type still runs in the interpreter.

- **More user functions compile in the `strict` mode** (CE-3032). A function
  whose inferred result is `integer` or `list<integer>` and whose body can be
  `NaN`, such as `S(u) = If(u < 1, 1)` or a `Max` of a comprehension, was
  refused; it now compiles with a real result. A function declared with a result
  `list<number> | number | tuple` now compiles at a call with a list of points,
  and gives the list of its values. A function that reads an input list in an
  `If` with no else, `f(x) = If(π < x, I + x)` with `I: list<real>`, now
  compiles as the same `If` written in place does.

- **The LaTeX of a derivative of `e`, `i` or another library constant reads
  back** (CE-3027). `Derivative(ExponentialE, 4)` was written
  `\exponentialE^{(4)}`, which reads as a power of `e`;
  `Derivative(ImaginaryUnit)` was written `\imaginaryI^{\prime}`, which reads as
  `Prime(ImaginaryUnit)`. They are now written
  `\operatorname{Derivative}(\exponentialE, 4)` and
  `\operatorname{Derivative}(\imaginaryI)`, as the derivative of `\pi` is.

- **A sum of points of different sizes is typed as an error** (CE-2007).
  `(1, 2) - (1, 2, 3)` was typed
  `tuple<integer, integer, integer> | tuple<integer, integer>`, and its value is
  an `incompatible-type` error; it is now typed `error`. A point or a list of
  points beside a list of points of another size, `(1, 2) + [(3, 4, 5)]`, is
  typed `error` too.

- **A call in a field definition gives `callSiteTypes` evidence** (CE-3030). In
  a Document with the field axis `t`, the value row `c = l(a, a + b, t)` gave no
  `callSiteTypes` for `l`. It now gives the types of `a` and `a + b`, and the
  entry of the argument `t`, which reads the axis, is `undefined`, as in a
  formula row.

- **A numeric integral that diverges slowly at a bound other than 0 has no
  finite value** (CE-3009). `\int_0^1 \frac{1}{(1-x)(-\ln(1-x))^{0.05}} dx` was
  `16.0 ± 1.3`; it is now `+∞`. The result is `NaN` when the integral computed
  again with that bound at 0 does not decide (the integrand loses its precision
  there: `1000.5 - x` with `x = 1000.5 - u` is 0 for a small `u`), or decides on
  a divergence of the tail of an infinite interval that has no sign:
  `\int_2^{\infty} \frac{1}{x(\ln x)^{0.05}} dx` was `2.094 ± 0.092`.

- **The determinant of the Jacobian matrix of a function that is not defined yet
  is valid** (CE-2974). `Determinant(JacobianMatrix(G, [x, y]))` was an
  `incompatible-type` error, because the Jacobian of an operand of unknown type
  had the type `value`. Its type is now `matrix | vector`, so the determinant is
  computed when `G` is defined: after `G := (x, y) ↦ [x·y, x + y]` it is
  `y - x`. In Epsil, `let f = (G) => determinant(jacobianMatrix(G, [a, b]))` is
  now valid, and `f([a*b, a+b])` is `b - a`.

- **A product or a dot product with a symbol that has no value and can hold a
  point stays as written** (CE-2045). With `X` declared `any`, `(1, 2)·X`
  evaluated to `(X, 2X)`, which gave `((3, 4), (6, 8))` after `X := (3, 4)`, and
  `Dot([1, 2], X)` evaluated to `MatrixMultiply([1, 2], X)`, an
  `incompatible-type` error after `X := (3, 4)`. Both now stay unevaluated until
  `X` has a value, and then give the value of a fresh evaluation: the
  `no-product-between-points` error and `11`. The product stays unevaluated for
  a symbol declared `any`, `value` or a union with a tuple arm, also with a zero
  factor: `0·(1, 2)·X` was an `incompatible-type` error, which stayed after
  `X := 3`. The dot product stays unevaluated for a symbol declared `any` or a
  union with a tuple arm, and for an undeclared symbol. A product with an
  undeclared symbol keeps the scalar reading (`2·(1, 2)·x` is `(2x, 4x)`).

- **The numeric value of a convergent integral from a bound larger than about
  10¹³ to infinity is a number** (CE-1083).
  `\int_{10^{14}}^{\infty} \frac{dx}{x(\ln x)^2}` was `NaN` with `.N()` and
  `NIntegrate`; it is now `0.031021031 ± 0.000000020` (exact `0.0310210344…`).
  The same applies to a bound smaller than about `-10¹³` and an integral to
  `-∞`.

- **The numeric value of an integral to infinity from a large bound no longer
  leaves out a slowly decreasing tail** (CE-3037).
  `\int_{10^{14}}^{\infty} e^{-(x-10^{14})^2}+\frac{1}{x(\ln x)^2} dx` was
  `0.88623 ± 0.00028` with `.N()`, and the area of the tail,
  `1/\ln 10^{14} ≈ 0.031`, was not in the value or in the error; it is now
  `0.91725 ± 0.00067` (exact `0.9172480…`). From a bound of about `10⁶` or
  larger, the integral is computed in parts first. The same applies to an
  integral from `-∞` to a bound smaller than about `-10⁶`.

- **A call with named arguments through a record field no longer gives the value
  for the arguments in the other order** (CE-3019). After `r := {S: sub}` and
  `r := {S: rev}`, with `sub` of type `(x: number, y: number) -> number` and
  `rev` of type `(y: number, x: number) -> integer`, the inferred type of `r`
  keeps the names `(x, y)`, and `r.S(x: 5, y: 1)` gave `-4` where
  `rev(x: 5, y: 1)` gives `4`. The call is now the error
  `argument-names-unavailable`: use positional arguments, or declare the type of
  `r`.

- **A predicate with side effects runs once per element when the last elements
  of a filtered list or string are taken or dropped**, and when a filtered
  string is joined to another (CE-3003). With `keep` counting its calls,
  `let v = take(filter(characters("abcde"), keep), -2)` now calls `keep` 5
  times, not 34, and `let v = join("x", filter("abcde", keep))` 5 times, not 10.

- **An exact comparison of two roots of high order is decided when the roots are
  close** (CE-2674). `\sqrt[6]{\sqrt{10}} < \sqrt[6]{\sqrt{10}+10^{-25}}` was
  `False`, and the `Max` of the two roots was the smaller one; the comparison is
  now `True`. The same applies to `Min`, `Sort` and to an odd root of a negative
  value.

- **The numeric value of an oscillatory integral to infinity is within its error
  when the lower bound is far from 0** (CE-2668).
  `\int_{10001}^\infty \frac{\sin t}{t}\,dt` was `-0.000025735698199 ± 2.7e-14`
  with `.N()`, `1.26e-13` from the integral; it is now
  `-0.0000257356983243 ± 6.2e-15`, `8e-17` from it.

- **`executeEpsil()` and `executeEpsilAsync()` give an error value, not an
  exception, when the time limit ends just before the first statement runs**
  (CE-2293). With a `ce.withTimeLimit()` span or `timeLimitMs`, a limit that
  ended at that point threw a `CancellationError` to the host. The value of the
  program is now `["Error", "'Timeout exceeded'", "'timeout'"]` at the first
  statement, with an `evaluation-canceled` diagnostic when that statement is not
  the last one, as when the limit ends during the parse.

- **A partial derivative written as a fraction with a subscript in the
  denominator reads as a derivative** (CE-1004).
  `\frac{\partial^2}{\partial_{x,y}} f(x,y)` and
  `\frac{\partial^2 f(x,y)}{\partial_x\partial_y}` were a quotient that
  contained `Nothing`; both are now `["D", ["f", "x", "y"], "x", "y"]`, as
  `\frac{\partial^2 f(x,y)}{\partial x\,\partial y}` is.

- **`Congruent(...).N()` gives the same result as `.evaluate()` for a large
  integer** (CE-1976). `Congruent(2^(3^20), 2, 7).N()` was an internal error,
  and `Congruent(2^2000, 4, 7).N()` was `False`, because the residue was taken
  from a float with rounded digits. Both are now read exactly: the results are
  `False` and `True`. A float operand with more integer digits than the
  precision leaves the call unevaluated.

- **More special values of `ClausenCl`, `BesselJ` and `BesselI` evaluate**
  (CE-1460). `ClausenCl(1, 2pi/3)` stayed unevaluated; it is now `-1/2 * ln(3)`,
  and so is `ClausenCl(1, 4pi/3)`. `BesselJ(1/2, 0)` and `BesselI(3/2, 0)`
  stayed unevaluated, also under `.N()`; they are now `0`, as is the value at 0
  of every number order greater than 0. At a negative order that is not an
  integer, `BesselJ(-1/2, 0)` is `ComplexInfinity`.

- **`GammaRegularized(a, z0, z1)` and `Gamma(a, z0, z1)` evaluate exactly where
  both of their two-operand terms do** (CE-1851). `GammaRegularized(2, 1, 3)`
  stayed unevaluated, although `GammaRegularized(2, 1) - GammaRegularized(2, 3)`
  was `2/e - 4/e^3`; it is now that value, and `Gamma(2, 0, 1)` is `1 - 2/e`. A
  call with a term that has no closed form, such as
  `GammaRegularized(1/3, 1, 4)`, stays unevaluated.

## 0.223.0 _2026-12-14_

### New Features

- **JavaScript compiles more calls with broad or omitted types** (#638). An
  unannotated parameter can take mixed tuples, dictionaries and fixed-size
  numeric matrices of different shapes at different calls. Functions can return
  string lists and fixed-width numeric matrices through an open result type. A
  nonrecursive function declared to return `real` can feed an integer parameter
  when its body proves the result is an integer.

- **JavaScript preserves recursive trees in tuples and dictionaries** (#638). A
  function can return a tree alongside a cost, and a caller can pass the
  extracted tree to another function. Branches and folds preserve the tree's
  alias when every value uses the same one.

- **JavaScript and GLSL compile functions that return numeric matrices** (#638).
  A function can return a literal such as `[[n,1],[2,n]]` directly. JavaScript
  also supports a variable row count and preserves a proven uniform row width
  across calls, so callers can transpose a table built with
  `map(i => 1..n, 1..n)`. GLSL still requires fixed dimensions and two to four
  columns.

- **JavaScript compiles seeded folds whose accumulator can change type** (#638).
  For example, `fold((a,i) => if i > 3 { i } else { a }, false, 1..n)` can start
  with `false` and return an integer. The compiler checks that the seed and each
  step fit the same set of alternatives, including flat lists and named tuples.

- **JavaScript compiles calls with structural tuple and record parameters**
  (#638). A function can take `tuple<integer, boolean>` or `record{a: integer}`
  when the argument proves the declared type. A caller can also keep a fixed
  list length through functions that preserve it, such as a function that
  reverses its input. Untyped parameters now preserve integer elements when
  mapping over a list or taking a whole list or point with integer coordinates.

- **JavaScript can carry a choice inside a tuple or dictionary field** (#638). A
  function can return a score that is either a number or a boolean alongside
  other fields. A caller can extract the score and test its type before doing
  arithmetic. Named tuple alternatives retain their identity even when they have
  identical fields.

- **JavaScript can read fields shared by all branches of a choice** (#638). If
  `v` is a pair or a triple, `length(v)` and `v[1]` compile without a type test.
  Likewise, `v.x` works across named tuples and dictionaries when every branch
  has a compatible `x` field.

- **JavaScript can compile a function that returns either a pair or a triple**
  (#638). After a test such as `v is tuple<integer,integer>`, each branch can
  read the fields of its tuple. When the two lengths distinguish the
  alternatives, the test uses only the array length.

- **JavaScript can distinguish named tuple types with identical fields** (#638).
  If a function returns `Pt(1, 3)` or `Vec(1, 3)`, `v is Pt` recognizes only the
  point, even when both types use the names `x` and `y`. A choice can also
  include a dictionary with those same keys.

- **JavaScript now compiles choices between a scalar and a list of booleans or
  strings** (#638). For example, a function can return `0` or `["a", "b"]`.
  After testing `v is list`, a caller can join the strings or read the list
  length.

- **JavaScript now compiles choices involving tuples and dictionaries** (#638).
  A function can return a point or `false`, and callers can test the result
  before reading a field. Even when `(1, 3)` and `[1, 3]` both reach the same
  test, `v is tuple` distinguishes them. Both still return ordinary JavaScript
  arrays.

- **JavaScript can now compile functions that read, build and transform
  recursive trees** (#638). With
  `type alias tree = integer<0..0> | list<type tree>`, you can bind a tree built
  by a fold to an immutable local, test `t is list` and read its children. Named
  functions can take and return trees, including in recursive calls. For
  example, `function pair(t: tree) -> tree { [t, t] }` previously fell back to
  the interpreter. It now compiles and returns `[[0, 0], [0, 0]]` for a tree
  with two leaves.

### Improvements

- **JavaScript can compile a helper that maps over a generic collection**
  (CE-3026). With `N: list<real>`, a helper `q(v) = Map(Sin, v)` can take
  `collection<unknown>` and infer its list result from the body.
- **Named slice helpers now report their static length** (CE-3028). For
  `f(lo, hi) = T[lo..hi]`, `ListJoin(f(2, 3), f(1, 3))` promises five entries
  through `staticShape.count` before you supply `T`.

- **A nested derivative can infer its variable from the outer derivative.** In
  Epsil, with `let y = 3; let g = (t) => D(D(y * t^3), t)`, `g(2)` now gives
  `36`. The inner derivative uses `t` when its variable is undecided, `t` is a
  candidate, and all other candidates hold numbers.
- **Epsil now offers a quick fix when a list is written where a tuple is
  expected.** With `function move(p: tuple<real, real>)`, the error on
  `move([0, 0])` now has the note "a tuple is written with parentheses" and a
  fix that rewrites the call as `move((0, 0))`. The same fix applies to a
  declaration, `let p: tuple<real, real> = [1, 2]`, and to an assignment,
  `p = [1, 2]`.

- **JavaScript now compiles `Reverse`, `Take`, `Drop`, `Rest` and `Most` on
  lists of mixed results** (#638). For example, let `L` be
  `Map(i ↦ If(i < 2, 0, True), Range(1, n))`. At `n = 3`, `Reverse(L)` now
  returns `[true, true, 0]` without falling back to the interpreter.

- **JavaScript now compiles `Filter` and seeded `Fold` on lists of mixed
  results** (#638). For the same `L` at `n = 3`, `Filter(L, v ↦ v is boolean)`
  returns `[true, true]` and `Fold((a, v) ↦ a + If(v is boolean, 1, 0), 0, L)`
  returns `2`.

- **JavaScript now compiles a choice between a scalar and a generated numeric
  list of variable length** (#638). For example, you can return
  `If(n == 1, False, Range(1, n))` or test the result with `is list` before
  reading its length.

- **GLSL now counts matches without building a filtered list.** For a
  fixed-length input and a pure predicate, `Count(A, p)`, `Length(Filter(A, p))`
  and `IsEmpty(Filter(A, p))` use one loop. The same change lets GLSL compile
  `Any`, `All`, `Contains` and `Element` on fixed-length numeric lists.

- **JavaScript now compiles named functions that return a scalar or a
  variable-length numeric list** (#638). The compiler can infer the result or
  check a declaration such as `boolean | list<integer>`.

- **Callbacks over mixed lists can use `Length`, `StartsWith` and `EndsWith` on
  strings** (#638) after an explicit type test such as `v is string`.

- **JavaScript now compiles predicates over mixed lists** (#638). `Count`,
  `CountIf`, `Any`, `All` and `IndexWhere` can test each element's type.
  `Count(L)` and `IsEmpty(L)` also work on mixed lists.

- **A JavaScript conditional can return a scalar or numeric lists of different
  lengths** (#638). For example, `If(n == 1, False, If(n == 2, [1, 2], [1]))`
  now compiles.

- **JavaScript now compiles `Find` on mixed lists** (#638). The first matching
  element keeps its original value, including `false` or zero. Use
  `Coalesce(Find(L, p), fallback)` to handle a search with no match.

### Behavior Changes

- **Epsil patterns can test a value, type or collection without naming the
  subject.** Use `= pi`, `:integer` or `in xs` in `match`, `if let` and
  `while let`. A pattern such as `n in 1..5` now binds a member of the
  collection. The bare pattern `1..5` still matches fractions in the interval.
  The serializer writes pins as `= pi`. Existing `== pi` pins still parse.

- **Epsil warns when an unused pattern binding hides a constant.** In
  `(pi, x) => x`, write `(= pi, x)` to compare with π or `(_, x)` to accept any
  first element. The warning leaves evaluation unchanged.

### Resolved Issues

- **Epsil now reports a typed variable whose value has another type inside a
  block or a function body before the program runs** (CE-3020). For example,
  `do { let n: integer = "a"; n }` now has an `incompatible-type` error at
  `let n: integer = "a"`. Previously, only a declaration at the top level of the
  program was checked, and this one failed only when it ran.

- **Epsil now reports a function body whose value cannot have the declared
  result type before the program runs** (CE-3018). For example,
  `function g() -> integer { "a" }` now has an `incompatible-type` error at
  `"a"`. Each branch of an `if` or a `match` that ends the body is checked on
  its own: in `if x > 0 { 1 } else { "a" }` for `-> integer`, the error is at
  `"a"`. A function whose result is a list for a list argument (the result of a
  broadcast), a generic result and the result of a constructor function are not
  reported. Where the declared result is a tuple and the body ends with a list,
  as in `[x, y]`, a quick fix rewrites it as `(x, y)`.

- **Epsil no longer reports a literal value declared with a type of string
  literals** (CE-3022). `let c: "<" | ">" = "<"` and
  `let l: list<"a" | "b"> = ["a"]` run without an error, and are no longer
  reported before the program runs. A literal value is now checked before the
  program runs as it is checked when the program runs.

- **The list-for-tuple quick fix now writes the constructor of a named tuple
  type.** With `type point = tuple<x: real, y: real>`, `move([0, 0])` and
  `move((0, 0))` for `move(p: point)` are rewritten as `move(point(0, 0))`, and
  so are a declaration and an assignment.

- **An unresolved derivative keeps the argument of the call** (CE-3015). In
  Epsil, with `y` free and `let g = (t) => D(D(y * t^3), t)`, the calls `g(2)`
  and `g(3)` used to give the same symbolic derivative. Each now retains its own
  point, so `g(3) - g(2)` no longer simplifies to zero.

- **Named arguments work through a union of function signatures** (CE-2952). A
  variable, a parameter or a record field can have a type such as
  `((x: number, y: number) -> integer) | ((x: number, y: number) -> string)`. A
  call `f(y: 1, x: 5)` through it was the error `argument-names-unavailable`. It
  is now matched when every member has the same parameter names in the same
  order, the same optional parameters and the same default values. When the
  members differ, for example `(x, y)` and `(y, x)`, the call is still that
  error: use positional arguments.

- **An indefinite integral in an undecided branch keeps the argument of the
  call** (CE-3013). In Epsil, with `u` free, let
  `g = (t) => if u > 0 { integrate(t^2, t) } else { 0 }`. When `u` later takes
  the value `1`, the result of `g(2)` now evaluates to `8/3`. An argument named
  like the integration variable also stays free in the integrand of a definite
  or indefinite integral.

- **Mapping a filtered list or using it as a comprehension domain runs the
  predicate once per element read** with `materialization: true` in `evaluate()`
  and `evaluateAsync()`. With `xs = Filter(Range(1, 3), keep)` and `keep`
  accepting every element, `Map(f, xs)` now calls `keep` 3 times instead of 13,
  and `Comprehension(f(x), Element(x, xs))` 3 times instead of 21.
  `Take(Map(f, xs), 2)` stops after 2 calls instead of 16 (CE-3011).

## 0.222.0 _2026-12-14_

### Breaking Changes

- **An assignment establishes the type of a variable** (CE-2465). After
  `n := "abc"`, assigning `n := 4` reports a type error and leaves `n`
  unchanged. Numeric assignments can still widen the type, as in `n := 1`
  followed by `n := 1.5`. Declare `n` as `string | number` before the first
  assignment if both kinds of value are intended.
- **Boxing preserves argument errors** (CE-2323). If `d` takes an integer and
  `n := 1.5`, the boxed call `d(n)` keeps its error after `n := 2`. Parse or box
  the original input again to check it with the new value.

- **Epsil opens a block after a function or case arrow.** `() => {}` now returns
  `nothing`. Write `() => ({})` for an empty dictionary. Parenthesize existing
  dictionary bodies, as in `x => ({value: x})`.
- **Braces interpolate expressions in ordinary Epsil strings.** Write
  `"Hello {name}"`. The old `"Hello \(name)"` is a syntax error with a suggested
  edit. Escape literal braces with `\{` and `\}`, or use an extended string such
  as `#"x^{2}"#`.
- **Epsil uses `and`, `or` and `not` as logical operators.** Quote existing
  identifiers with these names in backticks. Symbolic operators still work.
  Write `x not in xs` or `x is not real` for a negative test.
- **Epsil dictionary entries require colons.** Write `{color: "red"}` and `{}`.
  The editor suggests edits for old arrows in literals, comprehensions and
  patterns. Standalone pairs and function types keep `->`.

### Improvements

- **Epsil dictionaries support shorthand and computed keys.** In
  `{width, [property]: "red"}`, `width` supplies both the name and value, and
  `property` supplies a string key. The idiomatic formatter (`epsil fix`)
  shortens repeated names and updates block bodies and logical operators.
- **Raw strings can span lines.** Use `#"""` and `"""#` for text that contains
  literal braces, quotes or backslashes.

### Behavior Changes

- **JavaScript can build recursive trees in a typed fold** (#638). With
  `type alias tree = integer<0..0> | list<type tree>`, a fold starting at `[]`
  can push leaves and group the first `d` elements of a `list<tree>` accumulator
  into one child list. This used to fall back to the interpreter. The traversal
  word `[0, 0, 2, 0, 2]` now compiles to a function that returns `[0, [0, 0]]`
  when you select the first element.

- **JavaScript compiles empty lists with different element types in the same
  tuple** (#638). In Epsil, after
  `let p: tuple<list<string>, list<real>> = ([], [])`, the expression
  `length([...p[1], "a"]) + sum(p[2])` used to fall back to the interpreter. It
  now compiles and returns `1`.

- **JavaScript compiles a choice between a scalar and a fixed-width numeric list
  literal** (#638). With `n: integer`, `If(n == 0, 0, [1])` gives `0` at zero
  and `[1]` otherwise. You can return the value, store it with `ReplaceAt` or
  test its type before reading the list.

- **JavaScript compiles lists whose elements can be numbers, booleans or
  strings** (#638). With `n: integer`,
  `Map(i ↦ If(i < 2, 0, True), Range(1, n))` used to fall back to the
  interpreter. It now gives `[0, true, true]` at `n = 3`. A callback can test an
  element's type before using it in arithmetic.

- **A derivative or a series with no variable in a function is in the parameter
  of the function.** In Epsil, with `let y = 3`, `let g = (t) => D(y * t^2)`
  gave `D(4y, y)` for `g(2)`, a derivative in `y`, whose value is `4`. It now
  gives `12`, as `let g = (t) => D(y * t^2, t)` does. The parameter is the
  variable when it is the only parameter in the formula and every other symbol
  of the formula has a value. A free symbol is still the variable:
  `function f(y) { D(y * t^2) }` gives `6t` for `f(3)` (CE-2958).
- **A derivative or a series with no variable in a function no longer chooses a
  symbol that has a value.** In Epsil, with `let y = 3`,
  `let g = (t, s) => D(y * t^2 * s)` gave `D(20y, y)` for `g(2, 5)`, a
  derivative in `y`, whose value is `20`. So did a local of the function, as in
  `let g = (t) => { let u = t^2; D(y * u) }`. The derivative now keeps no
  variable: `D(20y)`. Write the variable to get a value, as in
  `D(y * t^2 * s, t)` (CE-2989).

### Resolved Issues

- **Replacing a function keeps a boxed argument error when the same parameter
  still requires the same type** (CE-2950). If `g` requires an integer and `m`
  holds `1.5`, changing the body of `g` keeps the type of the boxed `g(m)` at
  `error`. A new function that accepts the argument can still make the call
  valid.
- **A block that replaces a function before calling it no longer reports the old
  result type** (CE-2254). If the old function returned a number and the new one
  returns a string, the block reports `unknown` before evaluation. An explicit
  signature still constrains the result.

- **A derivative or a series in a branch that is not decided yet keeps the
  argument of the call** (CE-2985). In Epsil, with `let y = 3` and `u` free,
  `let g = (t) => if u > 0 { D(y * t^2, t) } else { 0 }` gave
  `If(0 < u, {D(y * t^2, t)}, {0})` for `g(2)`, which is `6t` once `u` holds
  `1`, not `12`. The branch now holds the derivative at the argument,
  `((t) => D(y * t^2, t))|_(2)`, as `.subs()` writes it. Its value is `12` when
  the branch is taken. A `Series` in the parameter is kept at the argument the
  same way.

- **The antiderivative of `arcosh` has the correct slope for arguments less than
  −1** (CE-2987). `\int \operatorname{arcosh}(x)\,dx` gave
  `x * arcosh(x) - sqrt(x^2 - 1)`, whose derivative at `x = -2` has the real
  part `3.6264` in place of `arcosh(-2) = 1.3170 + πi`. It now gives
  `x * arcosh(x) - sqrt(x - 1) * sqrt(x + 1)`, which has the same value for
  `x ≥ 1`.

- **`solve()` with no unknown finds the unknown in the value of an Epsil local**
  (CE-2972). With `let p = 3x^2 - 1`, `solve(p == y)` gave the error `missing`;
  it now gives the roots in `x`, `[sqrt(1/3 * (y + 1)), -sqrt(1/3 * (y + 1))]`.
  When no unknown can be chosen, as in `Solve(y^2 + a = 1)` (several names and
  no `x`), the `Solve` now stays unevaluated, as `D` does, in place of a `Solve`
  with the error `missing` as its unknown.

- **A numeric integral with a power singularity close to `1/x` at a nonzero
  bound has its value.** `\int_0^1 (1-x)^{-0.99993}\,dx` with `.N()` was `+∞`,
  and is now `14285.71436 ± 0.0007` (exact `14285.714…`).
  `\int_0^1 (1-x)^{-0.9993}\,dx` was `NaN`, and is now
  `1428.5714293 ± 0.000007`. A pole such as `\int_0^1 \frac{1}{1-x}\,dx` is
  still `+∞` (CE-1072).

- **A predicate with side effects runs once per character** when a filtered
  string, or a `take`, `drop`, `slice`, `reverse` or rotation of it, is
  assigned. With `keep` counting its calls, `let v = filter("abcde", keep)` now
  calls `keep` 5 times, not 10, and `let v = take(filter("abcde", keep), 3)`
  calls it 4 times, not 14 (CE-2962).

- **A predicate with side effects runs once per element** when a filtered list,
  or a `Take`, `Drop`, `Rest` or `Slice` of it, is evaluated with
  `evaluate({ materialization: true })` or
  `evaluateAsync({ materialization: true })`. With `keep` counting its calls,
  `Take(Filter(Range(1, 5), keep), 3)` now calls `keep` 3 times, not 21, and
  `Slice(Filter(Range(1, 5), keep), 2, 3)` 3 times, not 33 (CE-2964).

- **A view of a filtered list is correct where a program defines its own
  function `List`.** With `keep` a predicate with side effects and a user
  function `List`, `Reverse(Filter(Range(1, 5), keep))` gave an empty list. It
  now gives `[5, 4, 3, 2, 1]`. `Most`, `RotateLeft` and `RotateRight` of such a
  list are fixed too (CE-2968).

- **`Solve` solves an equation with a sum whose index has the name of the
  unknown.** `Solve(k + Σ_{k=1}^{3} k = 10, k)` stayed unevaluated, while the
  same equation with the index `j` gave `[4]`. It now gives `[4]`. The `solve()`
  method and an integral variable with the name of the unknown
  (`Solve(x + ∫_0^2 x dx = 5, x)` → `[3]`) are fixed too (CE-2784).

- **`|n|` follows a new value of `n`.** After `n := "abc"`, `|n|` was boxed as
  `Count(n)`, so it gave an error once `n` held a number. It now stays `Abs(n)`:
  it is 3 while `n` holds `"abc"`, and 4 after `n := 4`. A symbol declared as a
  set or a string still gives `Count`. `f(s) := |s|` applied to a string now
  gives its length (CE-2467).

- **A range whose step holds a random draw draws at each evaluation.** The
  canonical form of `["Range", 0, 3, ["Add", 0.5, ["Random"]]]` replaced the
  step with one number, drawn when the expression was boxed, so each evaluation
  gave the same list. The step now stays an expression, and each evaluation
  draws a new step (CE-1328).

- **A function that returns a list of the wrong length gives an error.** A value
  returned under a declared result is now checked against the length of a list
  type, not only its element type. With
  `function bad(x: real) -> integer | list<integer^2> { if x > 0 { [1] } else { 0 } }`,
  `bad(2)` gave `[1]`. It now gives an `incompatible-type` error. A list of the
  wrong number of rows under a `matrix` result gives the same error (CE-2982).

- **A function that takes a list gives an error for a list result that cannot be
  computed from its elements.** With
  `function f(x: list<real>) -> list<integer^2> { [[1, 2]] }`, `f([1, 2])` gave
  `[[1, 2]]`, and a body `[]` gave `[]`. Both are now `incompatible-type`
  errors. A list whose elements conform still conforms when its length is the
  length of a list or tuple in the arguments, at any depth, or when an argument
  is a range or another collection whose elements are not listed (CE-2997).

- **A call of a function gives an error when a function it calls gets a wider
  result type.** With `g` declared `(integer) -> integer` and
  `f := x ↦ g(x) + 1`, then `ce.undeclare('g')` and
  `ce.declare('g', '(real) -> real')`, `f(1.5)` is typed `integer` but gave
  `5.5`. It now gives an `incompatible-type` error, as a call does when a
  variable that the function reads changes type. A new assignment of `g` with
  `ce.assign()` is checked the same way (CE-2970).

- **The antiderivative of `1/√(x² − 1)` is correct for x < −1.** It was
  `arcosh(x)`, whose slope is the negative of the integrand there. It is now
  `ln(x + √(x² − 1))`. The same change applies to `1/√(4x² − 9)`,
  `x²/√(x² − 1)`, `√(x² − 4)` and the other integrals with a radicand `c + d·x²`
  where `c < 0 < d`: `\int \sqrt{x^2-4}\,dx` gives
  `1/2 * x * sqrt(x^2 - 4) - 2ln(x + sqrt(x^2 - 4))`.

- **The antiderivative over `√(a + b·x²)` with a symbolic `b` stays
  unevaluated.** `\int \frac{x^2}{\sqrt{a+bx^2}}\,dx` gave an `arcsin` form,
  which is valid only for `b < 0`: with `a = −2` and `b = 3` its slope was not
  the integrand. The same applies to `1/√(a + b·x²)` and `x⁴/√(a + b·x²)`. A
  symbolic `a` with a numeric `b < 0` still gives the `arcsin` form (CE-2978).

- **`Take`, `Drop` and `Rest` of a filtered list stay unevaluated when the
  filter gives up.** A `Filter` gives up after a run of more than
  `iterationLimit` rejected elements. `Sum(Take(Filter(Range(1, 5), keep), 1))`,
  with `keep(j)` true only from `j = 4` and an `iterationLimit` of 2, gave `0`.
  It now stays unevaluated, as the same sum over `Slice` does (CE-2966).

- **`Expand` does not run a function declared `pure: false` inside a sum of a
  list, a determinant, a trace, a dot product, a norm or a mean.** With `Out`
  declared `pure: false`, `["Expand", ["Sum", ["List", ["Out", 2]]]]` ran the
  handler of `Out` and gave its value. It now stays unevaluated, as
  `["Expand", ["Multiply", "x", ["Out", 2]]]` does (CE-2802).

### Performance

- **JavaScript folds can group a variable number of children** (#638). In a tree
  builder, `Join([Take(s, d)], Drop(s, d))` can reuse the stack while keeping
  each group as a separate list. Negative counts take children from the opposite
  end in their original order.
- **Faster JavaScript folds that replace a fixed prefix** (#638). A step such as
  `Join([x], s)` can push onto a private stack. Building a list this way takes
  linear time even when every step grows the list. The input and any earlier
  list kept as a child retain their values.

## 0.221.0 _2026-12-13_

### New Features

- **Compile more derivatives and vector results.** JavaScript can use the
  interpreter’s numerical method for second and third derivatives of pure real
  functions when symbolic differentiation leaves the derivative unevaluated. A
  function declared to return a `tensor` can compile when its body establishes a
  flat numeric list.

- **An extending `evaluate` can call the one it replaces.** With
  `ce.declare(name, { evaluate }, { extend: true })`, the handler gets the
  `evaluate` of the extended definition as `options.inherited`, the way a
  `compile` handler gets `context.inherited`. An `evaluateAsync` handler also
  gets `options.inheritedAsync`
  ([#712](https://github.com/cortex-js/compute-engine/issues/712)).

  ```js
  ce.declare('Gamma', {
    evaluate: (ops, options) =>
      ops[0].is(-1) ? ce.ComplexInfinity : options.inherited?.(ops, options),
    compile: 'inherit',
  }, { extend: true });
  ```

### Behavior Changes

- **`Solve` of an operand with no name stays unevaluated.** With no unknown
  written, `["Solve", ["Equal", 1, 2]]` gave
  `["Solve", ["Equal", 1, 2], ["Error", "'missing'"]]`, and its value was the
  error `missing`. It now stays `["Solve", ["Equal", 1, 2]]`, because the value
  of such an operand can hold the unknown. A value with several names and none
  of them `x` also stays unevaluated (CE-2796).

- **UnitDimension now returns nine exponents.** Information follows currency.
  For example, `unitDimension("MiB/s")` gives `[0,0,-1,0,0,0,0,0,1]`. Bits and
  bytes support decimal and binary multiples such as `Mbit`, `MB` and `MiB`.

- **Subtracting temperatures gives an explicit difference.** For example,
  `30 degC - 20 degC` gives `10 deltaK` and `68 degF - 10 degC` gives
  `18 deltaF`. Use `deltaC` as an alias for `deltaK`. Shifting a reading by a
  difference keeps the reading's scale.

- **`StringFrom` with an unknown format gives an error.**
  `StringFrom(65, "bogus")` gave `"65"`. It now gives an `expected-value` error
  that names the formats: `"default"`, `"unicode-scalars"`, `"utf-8"` and
  `"utf-16"`. The names are case-sensitive (CE-1845).

- **A qualified protocol call with too few arguments gives an error.** With
  `protocol Drawable { function update(self: Self, opts: dictionary) -> Self }`,
  `Drawable.update(fig)` gave a partial application, a function of the missing
  `opts`. It now gives the `missing` error, as `fig.(Drawable.update)()` does.
  The canonical form of `["Apply", ["Field", "Drawable", "'update'"], "fig"]` is
  now `["ProtocolMember", "'Drawable'", "'update'", "fig"]`. A call with no
  argument, `Drawable.update()`, is not changed (CE-2932).

### Resolved Issues

- **An extension that replaces `evaluate` also applies under
  `evaluateAsync()`.** After
  `ce.declare('Gamma', { evaluate: g }, { extend: true })`,
  `ce.box(['Gamma', 3]).evaluateAsync()` still ran the library handler and
  ignored `g`. It now runs `g`, as `evaluate()` does. A patch that gives its own
  `evaluateAsync` keeps it (CE-2980).

- **`Simplify` and `JacobianMatrix` of a function parameter read the parameter,
  not a global of the same name.** With a global `xs: list<string>`, the Epsil
  program `let f = (xs) => simplify(xs) + 1; f([1, 2, 3])` reported the error
  `expected number, got list<string>`. It now gives `[2, 3, 4]`, as the same
  program with the parameter renamed does (CE-2900).

- **`Solve` with no unknown reads the unknown from the value of its operand.**
  With an operator `Out` declared with an `evaluate` handler that returns
  `3x^2 - 2x - 4`, `["Solve", ["Out", 2]]` gave the error `missing`, since the
  operand as written has no name. It now gives
  `[1/3 + sqrt(13)/3, 1/3 - sqrt(13)/3]`, as `["Solve", ["Out", 2], "x"]` does,
  and `NSolve` gives the numeric roots (CE-2796).

- **Under `evaluateAsync()`, reads by position of a random view agree.** With
  `v = Map(u ↦ Random() + AsyncPure(u), [1, 2])`, where `AsyncPure` has only an
  `evaluateAsync` handler, two reads of `At(v, 1)` gave two numbers, and neither
  was the first element of the next `Sum(v)`. A read by position now walks the
  view once and keeps that walk, as `evaluate()` does, so the reads and `Sum(v)`
  use the same draws (CE-2626).

- **A function takes the type of a function it calls that was removed and
  declared again.** With `f := x ↦ g(x) + 1` assigned before `g` is declared,
  `ce.declare('g', '(integer) -> integer')`, then `ce.undeclare('g')` and
  `ce.declare('g', '(real) -> real')`, the type of `f` stayed
  `(x: unknown) -> integer`. It is now `(x: unknown) -> real`, as on a new
  engine. A `ce.loadLibrary()` that fails also removes the result type that its
  earlier definitions gave such a function (CE-1247).

- **A function with no parameter keeps no parameter when its MathJSON is read
  again.** The MathJSON of `["Function", ["Add", "_", 1], "'() -> unknown'"]`, a
  function of no argument, was `["Function", ["Block", ["Add", "_", 1]]]`, which
  reads back as a function of one argument. It now keeps the parameter operand
  `"'() -> unknown'"`, and its LaTeX is
  `\mathrm{Function}(\operatorname{\_}+1, \text{() -> unknown})`. In Epsil, such
  a function comes from `function f() { _ + 1 }` (CE-2944).

- **Machine `Gamma` is finite up to the largest double.** With
  `precision: 'machine'`, and in compiled JavaScript, `Gamma(171.624)` gave
  `Infinity`. It now gives about `1.7942e308`, as the default precision does.
  Arguments between about 171.6026 and 171.6244 were affected (CE-2340).

- **A sum or a product of `Nothing` gives a type error.** `Sum(Nothing)`,
  `Product(Nothing)` and the sum or product of an empty block stayed
  unevaluated. They now give the `incompatible-type` error, as
  `Sum([1, Nothing])` does (CE-1080).

- **A call of a function literal that refuses the value of a variable is typed
  `error`.** With `g := (x: integer) ↦ 2x` and `m := 1.5`, the call `g(m)` was
  typed `integer`, but its value is an `incompatible-type` error. Its type is
  now `error`, as for a declared function (CE-2469).

- **A call of a protocol function by its qualified name is the qualified member
  call.** In Epsil, `function h(x) pure { Negatable.negated(x) }` gave the error
  "expected `pure effects`, got `any effects`", and the type of the call kept
  `Self`. `Negatable.negated(x)`, and
  `["Apply", ["Field", "Negatable", "'negated'"], "x"]` in MathJSON, now
  canonicalize to `["ProtocolMember", "'Negatable'", "'negated'", "x"]`, as
  `x.(Negatable.negated)()` does: the call has the effects of the member, its
  type binds `Self` to the type of the receiver, and its arguments are checked
  (CE-2932).

- **A derivative or a series with no variable that reads a local of a block or a
  function is worked out.** In Epsil, `do { let y = 3; D(y * t) }` gave
  `D(3t, t)`, a derivative with its variable chosen and not worked out. It now
  gives `3`, as `do { let y = 3; D(y * t, t) }` does. The same applies to a
  parameter (`function f(y) { D(y * t^2) }` gives `6t` for `f(3)`) and to
  `Series` with no variable. With two unknowns, no variable is chosen and the
  derivative stays: `do { let y = 3; D(y * t * z) }` gives `D(3t·z)`. A
  derivative in a branch of an `if` whose condition is not decided yet is worked
  out when the branch is taken (CE-2515).

- **A predicate with side effects runs once per element under `Slice`** when the
  slice of a filtered list is assigned. With `keep` counting its calls,
  `let v = slice(filter(1..5, keep), 2, 3)` now calls `keep` 3 times, not 30:
  the walk stops after the last element of the slice. A negative bound reads
  every element once (CE-2936).

- **A predicate with side effects runs once per row** when `ReplaceAt` writes an
  entry inside a row of a filtered list. With `keep` counting its calls,
  `replaceAt(filter([[1, 2], [3, 4]], keep), 1, 2, 9)` now calls `keep` 2 times,
  not 5 (CE-2938).

- **`Integrate` finds the antiderivative of an even power of x times
  `√(c + d·x²)`.** `\int x^2\sqrt{1-x^2}\,dx` stayed unevaluated. It now gives
  `1/4 * x^3 * sqrt(1 - x^2) - 1/8 * x * sqrt(1 - x^2) + 1/8 * arcsin(x)`. The
  same applies to a power `(c + d·x²)^(3/2)`, `(c + d·x²)^(5/2)`, …, alone or
  times an even power of x, such as `\int (1-x^2)^{3/2}\,dx`, and to
  `\int x^2\sqrt{x^2+1}\,dx` (with `arsinh`) and `\int x^2\sqrt{x^2-1}\,dx`
  (with `ln(x + sqrt(x^2 - 1))`, valid for `x < -1`, `-1 < x < 1` and `x > 1`).
  The integral of `LegendreP(3, 1, x)` is now complete (CE-2948).

### Bug Fixes

- **The string heads of one string and the number-field heads map over a list.**
  `Characters(["ab", "cd"])` was an `incompatible-type` error and is
  `[["a", "b"], ["c", "d"]]`; `ToUpperCase(["ab", "cd"])` is `["AB", "CD"]` and
  `ToLowerCase(["AB"])` is `["ab"]`. `CaseFold`, `GraphemeClusters`, `Utf8`,
  `Utf16` and `UnicodeScalars` map the same way, and so do `Trim`, `TrimStart`
  and `TrimEnd`, whose characters to remove stay one set:
  `Trim(["-a+", "+b-"], ["-", "+"])` is `["a", "b"]`. `AlgebraicNumberNorm`,
  `AlgebraicNumberTrace`, `NumberFieldDiscriminant`, `NumberFieldIntegralBasis`
  and `NumberFieldSignature` of `[√2, √3]` were errors and are `[−2, −3]`,
  `[0, 0]`, `[8, 12]`, `[[1, √2], [1, √3]]` and `[[2, 0], [2, 0]]`, as
  `NthPrime` and `IsPrime` already map. A scalar is unchanged (#711, contributed
  by [enumeratio](https://github.com/enumeratio)).

### Performance

- **Faster contour integrals of `h(z)/(a·zⁿ + b)` when `h` has a degree near
  `n`.** For a numerator of degree 19 with Gaussian-integer coefficients over
  `2z²⁰ + (1 + i)`, `ce.contourIntegrate()` spent about 35 s to prove that no
  pole is a zero of `h`, and could give `unsupported`. Certified numeric
  enclosures of `h` at the poles now prove it, and the call takes about 1 s
  (CE-2676).

## 0.220.0 _2026-12-12_

### New Features

- **Read the length of a slice before running a function.** For a function
  literal applied to integer bounds, `staticShape.count` can now count positions
  in a range selection and combine them across `ListJoin`. The source list can
  remain unassigned (CE-2946).

- **Integrate logarithmic gamma and polygamma functions.** The optional Rubi
  library now handles polynomial weights of degree up to eight, products of
  gamma powers with digamma and selected quotients. For positive real arguments,
  `.N()` now evaluates `PolyGamma` of orders −2 through −5. JavaScript and GLSL
  support the same four orders.

- **Integrate more upper incomplete gamma functions.** Rubi handles selected
  shifted powers, quotients and logarithmic arguments. The optional Fungrim pass
  reduces orders 1 and ½ to exponentials and complementary error functions.

- **Convert to a preferred metric unit.** Omit the target in Epsil `unitConvert`
  or MathJSON `UnitConvert`. For example, `unitConvert(5 mi)` gives `8.04672 km`
  and `unitConvert(60 mph)` gives `96.56064 km/h`.

- **Integrate squares and products of the exponential integral.** The optional
  Rubi library handles squares of `ExpIntegralEi(a + b x)`, products with
  exponentials and selected powers of x, and logarithmic arguments such as
  `ExpIntegralEi(3 + ln(x))`.

- **Read ragged rows and use named collection callbacks in JavaScript.**
  `Map(Length, g)` counts the entries in each row and `Sort(g, Length)` orders
  the rows by size. `First`, `Second`, `Third` and `Last` can select a row for
  another operation, such as `Length(First(g))` (#638).

- **Radians and daltons accept SI prefixes.** Use `mrad` for milliradians and
  `kDa` for kilodaltons. Trigonometric functions accept prefixed radians.

- **Integrate symbolic powers of Lambert W.** The optional Rubi library handles
  independent powers of x and Lambert W, including products divided by a
  constant multiple of one plus Lambert W. The optional Fungrim pass can replace
  matching Kummer products with exponentials or error functions.

- **US fluid ounces and imperial gallons.** Use `flOzUS` and `galImp` in Epsil,
  LaTeX and MathJSON. The symbol `oz` still measures mass and `gal` still means
  the US liquid gallon.

- **Pound-force and kilogram-force.** Use `lbf` and `kgf` for force in Epsil,
  LaTeX and MathJSON. The units `lb` and `kg` still measure mass.

### Behavior Changes

- **A qualified protocol call has the effects of its protocol member.** In
  Epsil, a function that calls a `scope` member as `v.(Drawable.update)(o)`, or
  as `v.update(o)` where a local variable or a function of its own is named
  `update`, now must declare `scope`. Before, it ran without the declaration. A
  call of a member that draws makes its function `random`.

- **`Min()` now returns `NaN`, like `Max()`.** Previously it reported a missing
  argument. Both empty calls now report an unsigned result.

- **`First`, `Second`, `Third` and `Last` wait for an unresolved source.** For
  example, `First(x)` and `Last(f(x))` now stay symbolic instead of reporting a
  type error. Thanks to @enumeratio for reporting both issues in
  [#708](https://github.com/cortex-js/compute-engine/issues/708).

- **A call of a function whose return type does not exist is an error**
  (CE-2898). After `import "./shapes.epsil" as g`, with
  `function f(p) -> g::Nope { p }`, `f(1)` now gives the
  `invalid-type-annotation` error ``Unknown type `g::Nope` ``. Previously the
  return type was ignored, and `f(1)` gave `1`. The same applies after
  `import all`, and in MathJSON to
  `["Apply", ["Function", ["Typed", "p", "'nosuchtype'"], "p"], 1]`.

### Performance

- **Faster cumulative sums in compiled JavaScript.** In a comprehension that
  sums from 1 to each successive index, the compiler can reuse the previous sum
  when the term is independent of that index. Each row starts a fresh sum.
  (CE-2926)

- **`.latex` is faster when a declared symbol has the name of a library
  operator.** After `ce.declare('N', 'integer<1..20>')`, a large sum that
  contains `N` serializes to LaTeX in about the same time as one with an
  undeclared `N`. Before, it took several times longer.

- **Compiling a chain of variables that read each other is fast again.** When
  each variable reads the previous one several times, and the first holds a
  seeded draw such as `WithRandomSeed(7, RandomShuffle(L))`, the compiled
  JavaScript computes each variable once. Reads in the functions of two
  different `Map`s, with no read outside them, still compute the variable once
  in each function. Before, the code and the time to compile it grew
  exponentially with the length of the chain: a list of colors computed from a
  chain of four took about 100 ms to compile and gave about 190,000 characters
  of code. It now takes a few milliseconds and gives about 4,600. (CE-2930)

### Bug Fixes

- **A callback written with `_` works in an Epsil function with no parameters.**
  `function f() { map(_ + 1, [1, 2]) }` made the call `f()` return a function of
  `_`. It now gives `[2, 3]`. The same applies to a lambda `() => …` and to a
  definition `f() := …`.

- **A `_` in a `Match` pattern is not a parameter of a function literal.** The
  MathJSON `["Function", ["Match", p, ["MatchCase", "_", 0]]]` was a function of
  one argument, because the wildcard `_` of the pattern was read as its
  anonymous parameter. It now has no parameter. A `_` in the guard, in the body
  or in a `Pin` of the pattern is still a parameter.

- **A `Join` follows a new value of a variable that has no declared type.**
  After `P := [(1, 2), (3, 4)]`, the expression `Join(At(P, 1), [3])` kept
  `At(P, 1)` as one element when `P` was later assigned `[[1, 2], [3, 4]]`, and
  gave `[[1, 2], 3]`. It now gives `[1, 2, 3]`, as a new `Join` does. A point
  value is still one element: `[(1, 2), 3]`.

- **A `_` that skips a component of a destructuring works in a function with no
  parameters.** In Epsil, `function f() { let (a, _) = (1, 2); a }` made the
  call `f()` an error ("`_1` is already declared"), and
  `function f() { let a = 0; (a, _) := (1, 2); a }` made `f()` return a
  function. Both calls now give `1`. The same applies to the index of a loop or
  a comprehension, as in `for (k, _) in pairs`.

- **Compile list arguments of function literals element by element.** With a
  parameter declared `broadcastable<number>`, `Apply` now compiles sums whose
  upper bound is the parameter and conditions that read it. Applying
  `k ↦ Max(0, k)` to `[-1, 2, 3]` gives `[0, 2, 3]`. Previously the compiled
  function returned the maximum of the entire list.

- **`Series`, `D` and `Integrate` of an orthogonal polynomial of a literal
  degree give the expansion, the derivative and the integral.** `ChebyshevT`,
  `ChebyshevU`, `HermiteH`, `LegendreP` and `LaguerreL` of an integer degree
  `0 ≤ n ≤ 64` are their polynomial before `Series`, `D` and `Integrate` read
  them. `Series(ChebyshevT(3, x), x, 0, 4)` was unevaluated and is `4x³ − 3x`,
  with no `O(·)` term; `Series(ChebyshevU(5, x), x, 1, 3)` is
  `6 + 70(x − 1) + 224(x − 1)² + 288(x − 1)³ + O((x − 1)⁴)`;
  `D(ChebyshevT(3, x), x)` was `Apply(Derivative(ChebyshevT, 0, 1), 3, x)` and
  is `12x² − 3`, and the chain rule runs through the argument
  (`D(ChebyshevT(3, Cos(x)), x)` is `3 sin x − 12 sin x cos² x`).
  `Integrate(ChebyshevT(3, x), x)` is `x⁴ − 3x²/2`, and
  `∫₀¹ ChebyshevT(3, x) dx` is `−1/2`. `evaluate()` and `.N()` agree. A
  symbolic, negative or non-integer degree, and a degree past 64, stay
  unevaluated as before. A compiled `D` of one is the compiled derivative
  polynomial; `Series` has no compiled form, as before (#709, contributed by
  [enumeratio](https://github.com/enumeratio)).

- **A numeric integral of an integral no longer accepts inner integrals that
  missed their tolerance.** In `NIntegrate`, or in `.N()` of an `Integrate`
  whose integrand holds another integral, the inner integrals that met their
  tolerance with a margin could hide the inner integrals that missed it. The
  outer quadrature then took its result as final, with an error far above its
  tolerance, and tried no other method. Now each inner integral must meet its
  own tolerance. (CE-1059)

- **A predicate with side effects runs once per element under `Take`, `Drop`,
  `Rest`, `Reverse`, `Most`, the rotations, `Insert`, `DeleteAt` and
  `ReplaceAt`** when the view is assigned (CE-2896). With `keep` counting its
  calls, `let v = take(filter(1..3, keep), 5)` now calls `keep` 3 times, not 15,
  and `let v = reverse(filter(1..3, keep))` 3 times, not 54.

## 0.219.0 _2026-12-12_

### New Features

- **Watt-hours and ampere-hours accept SI prefixes.** Use `Wh`, `MWh` or `GWh`
  for energy and `Ah` or `mAh` for electric charge in Epsil, LaTeX and MathJSON.
  The existing `kWh` keeps its meaning.

- **Generalized exponential integrals and Lambert W integration.**
  `ExpIntegralE(n, z)` evaluates numerically for real orders at positive real
  arguments and for integer orders on the negative real cut. Differentiation in
  the argument lowers the order by one and changes the sign. The engine can also
  differentiate `Hypergeometric1F1` in its argument. The optional integration
  library adds eight Rubi rules for `ExpIntegralE` and a substitution for powers
  and quotients of Lambert W.

- **Rubi integrates more special functions.** The bundle adds 52 rules for error
  functions, Fresnel and other integral functions, and upper incomplete gamma.
  It also integrates squared sine or cosine times the logarithm of the same
  function. `HypergeometricPFQ` accepts complex series arguments with real upper
  and positive real lower parameters.

- **Fungrim adds 13 identities** for differential equations, sums and
  differences of polar angles, and primitive Gauss sums. The optional
  antiderivative simplifier collects exact multiples of π inside
  special-function arguments.

- **Compile seeded shuffles in `Zip` and multi-list `Map` on JavaScript.** Each
  shuffle uses its own random sequence, even when another list ends first.

- **Compile sums and means of real points on JavaScript.** For a list of fixed
  positive length, `Sum` and `Mean` operate coordinate by coordinate, including
  when a list of weights scales the points. `Mean` also accepts a point list of
  variable length when its result type is a tuple.

- **Compile statistics of several inputs on JavaScript.** `Median`, `Mode`,
  `Quartiles`, `InterquartileRange`, `Skewness` and `Kurtosis` accept real
  numbers and flat numeric lists together as one sample.

- **Compile functions that return a list through an unconstrained result.** A
  function returning `any`, `unknown` or `value` can return a list when its body
  establishes the shape at compile time.

- **Compile a function literal applied in place whose parameter has a union
  type, on JavaScript.** With `a: real`,
  `Apply(Function(Add(i, 1), Typed(i, "real | list<real>")), a)` used to fall
  back to the interpreter and now compiles, as the same function bound to a name
  does. The type of the argument chooses the arm: a list binds whole, and
  `v is real` in the body is decided at compile time. An argument whose type
  does not prove the union still falls back.

- **Epsil and LaTeX share unit aliases.** Write `2 inches`, `60 mph` or `1 rpm`
  in Epsil. Conversion targets accept aliases too, as in
  `unitConvert(1 mile, feet)`. Results use canonical symbols. Pasted ohm and
  ångström signs now work in Epsil literals (CE-2886). The units guide now
  includes the currency exponent in dimension vectors (CE-2888).

- **Simplify Rubi antiderivatives with Fungrim.** Pass
  `{ postprocess: simplifyAntiderivative }` to `loadIntegrationRules()` to
  reduce special values and guarded compositions without installing global
  simplification rules. Import the helper from
  `@cortex-js/compute-engine/identities`.

- **Limit the memory of any evaluation with `ce.withAllocationLimit()`.**
  `ce.withAllocationLimit({ elements, label }, fn)` limits the total number of
  elements of the collections that `fn` makes. Over the limit, `fn` throws a
  `CancellationError` with the cause `"allocation-limit"`. Use it to call a
  function that an Epsil program defined: the `allocationLimit` option of
  `executeEpsil()` does not cover such a call (CE-2752).

### Behavior Changes

- **The natural logarithm of an exponential keeps the principal branch for a
  complex exponent** (CE-2884). With `z` declared `complex`, simplifying
  `ln(exp(z))` and then substituting `4i` gives approximately `−2.283185307i`.
  Previously it gave `4i`.

- **A call of a function whose parameter type does not exist is an error**
  (CE-2710). After `import "./shapes.epsil" as g`, with
  `function f(p: g::Nope) { p }`, `f(1)` now gives the `invalid-type-annotation`
  error ``Unknown type `g::Nope` ``. Previously the parameter had no type, and
  `f(1)` gave `1`. The same applies after `import all`, and in MathJSON to
  `["Apply", ["Function", "p", ["Typed", "p", "'nosuchtype'"]], 1]`.

### Bug Fixes

- **Epsil: a function that calls a local helper function to change one of its
  own locals needs no `scope` effect** (CE-2902). With
  `function w() { let a = 1; function bump() { a = a + 1 }; bump(); a }`, `w()`
  now gives `2`. Previously it gave the `scope-not-declared` error, which said
  that `w` changes a variable outside it. This applies when the body only calls
  the helper, and the helper changes only parameters and locals declared before
  it. When the body also returns, stores or passes the helper, the helper can
  outlive the call and the previous rule applies.

- **A pipe into a user function named `Map` or `Filter` maps or filters the
  list** (CE-2854). With a user function `Map` declared `(real) -> real`,
  `["Pipe", ["List", -1, 2], "Map"]` now gives the list of the values of `Map`
  for each element. Previously it gave an `incompatible-type` error. The same
  applies to a predicate named `Filter`.

- **`Sum`, `Product` and `Reduce` of a reversed or shortened list chosen by a
  condition give their value** (CE-2844). `Sum(Reverse(If(c, [3, 4], [1, 2])))`
  with `c` true now gives `7`. Previously the sum stayed unevaluated. The same
  applies to `Rest`, `Most` and `Take` of such a list.

- **Epsil: `type(v)` gives the type of a value whose type is private to a module
  or imported under another name** (CE-2698). After
  `from "./shapes.epsil" import Point as P, unitSquare`, where `Square` is a
  private type of the module, `type(unitSquare())` now gives
  `TypeFrom("Square")` and `type(P(1, 2))` gives `TypeFrom("P")`. Previously
  both gave the error "Unknown type". The type value names the type of the
  module, also where the program declares another type of the same name:
  `MatchesType`, `Subtype`, `Conforms` and `==` read that type. A set reads two
  such values as two elements: when `pa` and `pb` are both `TypeFrom("Point")`
  but name the `Point` types of two modules, `Set(pa, pb)` has two elements, and
  `Set(pa) == Set(pb)`, `Element`, `Union`, `Intersection` and `SetMinus` read
  them as two values. The list operators do too (CE-2920): `Unique([pa, pb])`
  keeps both values, `pa in [pb]` and `Contains([pb], pa)` are false,
  `IndexOf([pb], pa)` is `0`, and `Count`, `Dedup`, `Tally` and `ChunkBy` read
  two values. Two types of one name in one type value are written `Point` and
  `Point_2`. The text of the value is unchanged, so `isSame` and the hash are
  too, and `TypeFrom(StringFrom(t))` reads the names in the current scope.
  `DeclareType` refuses such a type value with `invalid-type-declaration` where
  the current scope reads one of its names as another type, or as none.

- **A type error names a type that the program cannot name with its module**
  (CE-2818). In Epsil, a value of a private type `Square` of `./shapes.epsil`
  given to a parameter of the type `Point` read "Expected `Point`, got
  `Square`". It now reads "Expected `Point`, got `Square (/shapes.epsil)`". The
  same holds for a type imported under another name (`import Point as A`) and
  for a type that the program does not import. A type that the program reads by
  its name keeps its name. An error made in the code of a module names the types
  as the module reads them.

- **Compiled JavaScript integrates a product of sines and cosines with
  frequencies of irrational ratio over a half-line** (CE-2670, CE-2912). The
  compiled `\int_0^\infty \frac{\sin t \cos(\sqrt2 t)}{t} dt` now gives `0`
  within `10^{-15}`, and
  `\int_0^\infty \frac{\sin t \cos(\sqrt3 t)}{\sqrt t} dt` gives
  `-0.353290807010`, as `N()` does. Previously both gave `NaN`. A frequency can
  read an input or the index of a sum: with an input `a`,
  `\int_0^\infty \frac{\sin t \cos(a t)}{t} dt` gives `0` for `a = √2`.

- **A compiled integral whose integrand reads a name of the `vars` option
  compiles** (CE-2922). With `vars: { a: '_.a' }`, as a plot host maps a slider,
  `\int_0^1 \cos(a t)\,dt` now compiles to JavaScript and to `interval-js`.
  Previously it fell back to the interpreter with the reason "an integrand with
  an effect".

- **A compiled numeric derivative whose function reads a name of the `vars`
  option compiles** (CE-2924). With `vars: { a: '_.a' }`, as a plot host maps a
  slider, `\frac{d}{dx}\operatorname{Zeta}(a x)`,
  `\operatorname{ND}(t \mapsto \sin(a t^2), x)` and `f'(x)` of a function `f`
  that reads `a` now compile to JavaScript. Previously they fell back to the
  interpreter with the reason "a derivative with an effect".

- **A space after the condition of a quantifier separates it from the body, as a
  comma does** (CE-2516). `\forall x \in S\; P(x)` now parses as
  `["ForAll", ["Element", "x", "S"], ["Predicate", "P", "x"]]`. Previously the
  space was read as a product, `["Element", "x", ["Multiply", "P", "S"]]`.
  `\forall \epsilon > 0\; \exists \delta > 0\; |x| < \delta` nests the `Exists`
  in the body of the `ForAll`. The spacing commands are `\,`, `\:`, `\;`,
  `\enskip`, `\enspace`, `\quad` and `\qquad`. When the condition has a space of
  its own, the wider space is the separator:
  `\forall x \ge 2\,\pi\; \sin x \le 1` has the condition `x \ge 2\pi`. A comma
  is still needed with the `\text{for all}` and `\text{there exists}` forms,
  when only a space narrower than `\;` comes before a later comma
  (`\forall x > 2\,y > 0, P(x)` keeps the condition `x > 2y > 0`), and when a
  group in the condition holds another quantifier.

- **A function that sums its argument has the type of the sum** (CE-2383). With
  `h := xs ↦ Sum(xs)`, the call `h([(1, 2), (3, 4)])` now has the type
  `tuple<integer, integer>`, the type of its value `(4, 6)`. Previously its type
  was `number`. `Product(xs)` is typed the same way. A function literal applied
  to a list, as in `Apply(xs ↦ Sum(xs), L)`, now has the same type as the call
  of the named function.

- **`Map` over a composition calls the functions that the composition was made
  with** (CE-1277). After `ce.assign('f', y ↦ 2y)`,
  `Map(Composition(f, Negate), L)` evaluated in a scope that declares another
  `f` now gives `[-2, -4]` for `L = [1, 2]`, as
  `Apply(Composition(f, Negate), x)` does. Previously it called the `f` of that
  scope.

- **`Derivative(f)` differentiates the `f` that the expression was made with**
  (CE-2906). After `ce.assign('f', y ↦ y^3)`, `Apply(Derivative(f), 2)`
  evaluated in a scope that declares another `f` now gives `12`, and
  `ListFrom(Map(Derivative(f), [1, 2]))` gives `[3, 12]`. Previously both
  differentiated the `f` of that scope.

- **A function can assign a local that a nested destructuring `let` declares**
  (CE-1262). `function f() { let (a, (b, c)) = (1, (2, 3)); b = 5; b }` now
  gives `5` when called. Previously `f()` gave the `scope-not-declared` error,
  as if `b` were a variable outside `f`. A `_` that skips a component of such an
  assignment, `(a, _) := (k, 2)`, no longer gives that error either.

- **A call of a name declared as a number after the call was made is an error**
  (CE-832). After `ce.box(['Add', ['g', 'x'], 1])` and then
  `ce.declare('g', 'real')`, `evaluate()` gives the `expected-function` error,
  and the call has the type `error`, as when the expression is made after the
  declaration. Previously the call evaluated to itself, `Sum` expanded it, and
  `NLimit` gave `NaN`.

- **`parallel for` refuses a call of a top-level function variable that prints**
  (CE-2724). With `let f = () => print(1)`, `epsil check` now reports
  `parallel-effect` for `parallel for i in 1..2 { f() }`, and
  `epsil check --effects` reports `console` for a function that calls `f`.
  Previously the check read such a call as pure.

- **A protocol member imported under another name keeps its binding** (CE-2702).
  After importing `area as measure`, a call to `measure` reaches the imported
  member even when the caller defines its own `area`. Canonical handlers receive
  the call name in `options.operator`.

- **JavaScript integrals with a list of upper limits reuse a closed form** when
  the scalar integral supports one (CE-2892). For example, a normal CDF can
  evaluate the error function at each limit.

- **A local initializer can read an outer variable inside a transformer**
  (CE-2848). With an outer `t = 4`, initializing a local `t` with `Expand(2t)`
  or `Simplify(2t)` gives `8`.

- **Negating a point with undeclared coordinates restores its numeric type**
  (CE-2872). Both `-(u, v)` and `-1 * (u, v)` have type `tuple<number, number>`.

- **Compilation after leaving a scope** (CE-2880). A function parameter can
  share a name with a caller input, such as the angle of a polar curve, without
  causing a spurious conflict between definitions.

- **A predicate or a guard with side effects runs once per element** when a
  `Filter`, a `TakeWhile`, a `DropWhile`, a comprehension or a `Map` of them is
  assigned, given to `ListFrom`, `TupleFrom`, `SetFrom` or `ArrayFrom`, or
  walked by a loop (CE-1128). With `keep` counting its calls,
  `let v = [i for i in filter(1..3, keep)]` now calls `keep` 3 times. Previously
  it called it 6 times, or 9 when no element passed.

- **An Epsil program that nests a list or a dictionary in itself many times no
  longer runs out of memory** (CE-2852). After `let t: list = [sinn(0), 0]` and
  `for i in 1..40 { t = [t, t] }`, `executeEpsil()` crashed the process: each
  read of `t` made a new copy of the whole value. A list or a dictionary that a
  value holds at several positions is now evaluated once, and the program runs
  in less than 0.1 s. The same applies to a mutable array in the first list, and
  to `d = {"a" -> d, "b" -> d}`. A shared list or dictionary that makes a random
  draw is still evaluated at each position.

- **A pipe over a parameter is typed by the parameter, not by a global of the
  same name** (CE-40). With a global `let xs: list<string> = ["a"]`,
  `let f = (xs) => (xs |> sort) + 1` now gives no error report, and
  `f([3, 1, 2])` is `[2, 3, 4]`. A parameter named as a library operator, as in
  `["Function", ["Pipe", 16, "Sqrt"], "Sqrt"]`, is no longer typed as that
  operator.

## 0.218.0 _2026-12-11_

### Breaking Changes

- **`N` accepts real precision and accuracy goals** (CE-2806). Precision is
  truncated and accuracy is rounded up. A complex precision with a nonzero
  imaginary part no longer silently supplies its real part. A symbolic precision
  leaves the call unevaluated until its value is known.

- **`Derivative` requires nonnegative integer orders** (CE-2812). A complex,
  fractional or negative literal order now gives a type error. A symbolic order
  stays unevaluated until its value is known.
- **`Count` checks the levels of a nested list** (CE-2808). Fractional or
  complex levels no longer select a different level by rounding. Level zero is
  available in a list specification such as `[0]`.

- **Rounding steps, digit bases and widths, and other settings now take a single
  value.** `round([1.2, 2.5], 0.5)` still rounds both values. To vary a setting,
  use a pipe such as `[2, 8] |> w => integerString(5, 2, w)` in Epsil. The
  affected arguments are the step of `Round`, `Floor`, `Ceil` and `Truncate`,
  the base and length of `IntegerDigits`, `IntegerString` and `DigitCount`, the
  base of `DigitSum`, the tolerance of `Rationalize`, the term count of
  `ContinuedFraction`, the offset of `Mod`, the degree of `ComplexRoots`, the
  branch of `LambertW`, the derivative orders of `HurwitzZeta` and
  `JacobiTheta`, the index of `JacobiTheta` and the modulus and character index
  of `DirichletCharacter` and `DirichletL`.
- **Color constructors reject non-real channels and opacity.**
  `ColorToString(Rgb(Sqrt(-1), 0, 0))` now reports `incompatible-type` instead
  of silently returning black (CE-2836).
- **The signatures of `ChineseRemainder`, `IntegerPartitions`, `Quantile`,
  `LinearRegression` and `PolynomialFit` check their inputs more closely.** For
  example, a string in a sample or a fractional polynomial degree can now give
  an `incompatible-type` error when the expression is built.

- **`Complex` requires real-valued components.** `Complex(Complex(1, 2), 3)`
  previously could give `1 + 3i` and now gives an `incompatible-type` error
  (CE-2824). Use `a + i*b` to combine genuinely complex operands.
- **`Chop` now takes a single nonnegative real tolerance.**
  `Chop(0.008, [0.01, 0.001])` previously gave `[0, 0.008]` and now gives an
  `incompatible-type` error. Use one tolerance for a whole input collection, or
  map `Chop` explicitly to apply separate tolerances.

### New Features

- **Epsil quantity literals.** Write `2 m`, `36 km/h` or `9.81 m/s^2`. The space
  separates the magnitude from the unit. `2m` still multiplies by the variable
  `m`.

### Improvements

- **Defining Epsil functions leaves unused library operators unloaded**
  (CE-2870). Installing a function such as `function twice(x) { x + x }` no
  longer builds unrelated operators such as `BesselJ`.
- **JavaScript compilation accepts a list of upper limits for a definite
  integral** (CE-2868). With `G` declared as `list<number>`, the integral of `t`
  from 0 to `G` now compiles and gives `[2, 8]` for `G = [2, 4]`.
- **Editors can supply their own LaTeX commands for Epsil completion.** Pass
  `latexCommands` to `epsilCompletions()` to replace the suggestions in `$…$`
  islands. Omit it to keep the engine's commands.
- **Epsil completion searches descriptions and keywords of names defined by the
  host or a prelude.** Typing `radiu` finds a prelude function named `circle`
  when its `///` comment mentions the radius.
- **A direct read of a JavaScript `Map` at a known position in bounds calls the
  callback once** (CE-1806). For numeric and boolean elements, `First`, `Last`
  and constant indices can skip the mapped array, including when the callback
  calls the host or makes a random draw.

- **JavaScript compiles more plot formulas by reference.** A host compile
  handler can see the numeric list passed to a union parameter (CE-2756). A
  function can also map over a numeric list literal made from untyped parameters
  on JavaScript, interval JavaScript and GLSL.
- **JavaScript comprehensions can read a seeded random list whose length depends
  on an input.** Each read site reuses the draws while the count stays the same
  (CE-2864).
- **Converting a list of colours to OKLab takes one conversion pass on
  JavaScript.** The 31-colour HSV example now emits 3 loops including
  construction, down from 79 (CE-2862).

- **The limit of `Sign` at infinity now evaluates.**
  `\lim_{x\to\infty}\operatorname{sgn}(x)` is now `1`, and it is `-1` at
  `-\infty`. So an integral with an infinite bound whose antiderivative has a
  `Sign` term now has a value: `\int_c^\infty |x|e^{-x}\,dx` stayed unevaluated,
  and now gives `(c + 1)e^{-c}` for `c ≥ 0` and `2 - (c + 1)e^{-c}` for `c < 0`,
  in one expression (CE-2664).
- **`Quantile` accepts a list of probabilities for one sample or distribution.**
  `Quantile([1, 2, 3], [0, 1/2, 1])` gives `[1, 2, 3]`.
- **The fit signatures distinguish coefficients from a fitted expression.** With
  a column `ys: list<real>`, `linearRegression([1, 2, 3], ys)` has type
  `tuple<number, number>` (CE-2804).
- **`NotApproxEqual` declares its Boolean result and requires at least one
  argument** (CE-2838).
- **`OPERATORS.json` now reports the correct arity for 20 operators.** For
  example, `Take` and `Chunk` each take two arguments, and `Rational` accepts
  one or two. Previously, the catalog listed all three as unary.

- **A correct type on a local variable no longer stops a function from
  compiling.** A local declared with a type that its value satisfies and that
  states no lane, such as `number`, `any`, `tuple` or `collection`, now compiles
  as the same local with no type. In Epsil,
  `function g(x: real) -> real { let u: number = x + 1; 2 * u }` fell back to
  the interpreter, and now compiles and gives `8` at `x = 3`. In the `bigint`
  compile mode, a function declared `-> real` whose body is an integer now
  compiles and returns a `bigint`, as with no declared result.
- **A function whose parameter has no type now compiles when it gives a value
  made from that parameter to a parameter of a union type.** In Epsil, with
  `function sc(k: real | tuple<real, real>) -> real`, the function
  `(t) => sc(t / 100 + 1)` fell back to the interpreter, and now compiles to
  JavaScript, as `(t: real) => sc(t / 100 + 1)` did. So does
  `(t) => sc((t / 100 + 1, 2))`.
- **A function with a parameter of a union type that includes a collection now
  compiles when a list that it makes goes to a function of the host.** In Epsil,
  with `function rr(w: real, radius: real | dictionary = 0)` whose body makes a
  figure from the list `[0, 0, w, 1, 0]`, the function
  `(t: real) => draw(rr(t / 100 + 1))` fell back to the interpreter, and now
  compiles to JavaScript, as it did with `radius: real` (CE-2734). The same
  applies to `radius: real | tuple<real, real>`.
- **An integral with an infinite bound of a piecewise function now evaluates.**
  The integrand is split at the conditions of its `If`, `Which`, `Min` or `Max`,
  as for finite bounds, and the cells that reach the infinite bound are improper
  integrals. The integral of the density of an exponential distribution on
  `[0, ∞)`, `Integrate(PDF(ExponentialDistribution(2), x), (x, 0, oo))`, stayed
  unevaluated, and is now `1`. So is the integral of the density of a uniform
  distribution on the real line. An integrand with infinitely many cuts on the
  interval, such as `If(sin(x) > 0, 1, 0)` on `[0, ∞)`, stays unevaluated.

### Behavior Changes

- **A multiple of a point whose coordinates are undeclared symbols, plus a
  number or a list of numbers, is an error again** (CE-2742). With `u` and `v`
  not declared, `2(u, v) + 1` and `2(u, v) + [1, 2]` now give an
  `incompatible-type` error when the expression is built, as in 0.215.0. In
  0.217.0 the first was a valid expression. `(u, v) + 1` is still a valid
  expression, and its type is now `error`, not
  `integer | tuple<unknown, unknown>`. Its value is an error, as before.
- **Epsil now reports mismatched nominal types before execution** (CE-2816).
  With `type celsius = number` and `type fahrenheit = number`, the editor flags
  `let t: celsius = fahrenheit(32)`. If two modules declare types of the same
  name, the diagnostic identifies both modules.
- **The integration rules handle more logarithmic, hyperbolic and error function
  integrals.** For example, `Erf(2x)/x` now has a closed form using
  `HypergeometricPFQ`. The new function accepts two parameter lists, supports
  differentiation in the argument and evaluates convergent real series with
  positive lower parameters within a term budget.
- **Fungrim identities can have alternative or negated conditions.** Select
  `classes: ['representation', 'inequality']` in `loadIdentities` to simplify
  selected sums, products, limits, integrals and comparisons. For a nonnegative
  integer n, the sum of the Fibonacci numbers from index 0 through n now
  simplifies to `Fibonacci(n + 2) − 1` with these rules.

- **Setting `ce.latexOptions = { imaginaryUnit: "j" }` frees `i` for use as a
  variable** (CE-2772). A declaration or local index can shadow `j`. LaTeX uses
  `\imaginaryJ` for the constant and Epsil prints `j`.
- **Automatic LaTeX notation applies `avoidExponentsInRange` to floats** even
  when their original spelling has no exponent. Plain exact integers keep their
  digits (CE-2822).

- **A callback that must return one number for a list now rejects a function
  that maps over the list** (CE-2842). Passing a function of type
  `(broadcastable<real>) -> real` where `(list<real>) -> real` is required now
  reports `incompatible-type`. Previously the caller could receive a list of
  numbers.
- **JavaScript now compiles more list and dictionary operations.** A chain such
  as `0 <= L <= 3` gives a boolean mask for a flat numeric list. An `if` can
  select masks of different lengths, including an empty one. For dictionaries
  with known keys, `keys(d)` and `length(d)` now compile. `Flatten(g, 0)`
  preserves the rows of a ragged numeric list. These expressions previously fell
  back to the interpreter.
- **`PolynomialDegree` and the other polynomial operators refuse an absent
  argument** (CE-2648), as `Expand` and `Factor` refuse it.
  `PolynomialDegree(At(["a", "b"], 5), x)` gave `0` and
  `PolynomialGCD(At(["a", "b"], 5), x)` gave `1`; each is now the error
  `incompatible-type` that names the operator and the position of the argument.
  The same applies to `CoefficientList`, `PolynomialQuotient`,
  `PolynomialRemainder`, `PolynomialRoots`, `Discriminant`, `Resultant` and to
  the list argument of `GroebnerBasis`.
- **Completing a partial call with a missing point gives the same type as
  passing both arguments at once.** The result now has type `missing` instead of
  `error` (CE-2840).
- **Epsil completion respects declared parameter types.** A list no longer ranks
  as a match for a `real` argument. A pipe can still apply a scalar function to
  each element. When clauses disagree on an argument type, completion leaves it
  unset so editors can show all valid candidates.
- **A quadratic root close to zero relative to the other root keeps its
  significant digits.** With `b = 2^180`, the numerical value of
  `PolynomialRoot(x^2 + b*x + b, x, 2)` was `0` and is now about `−1`.
- **A quantile distinguishes probabilities just below one from one.** At
  `1 − 10^−18`, the numerical quantile of `BinomialDistribution(100, 1/2)` was
  `100` and is now `91`. For `GeometricDistribution(1/2)` it was infinite and is
  now `59`.
- **Binomial, geometric and negative binomial probabilities keep their endpoint
  cases through substitution.** `PDF(BinomialDistribution(3, 1), 3)` now gives
  `1` instead of `NaN`. Substituting `n = 2` into the evaluated
  `CDF(BinomialDistribution(n, 1/2), 3)` now gives `1` instead of an unevaluated
  expression.
- **Compiled JavaScript evaluates each draw in an array once.**
  `ArrayFrom(Repeat(Random(), 4), "real")` used to copy a single draw across all
  four cells. It now draws four times, as the interpreter does. Reading an
  element from a range of cells also constructs the source array once instead of
  twice.

- **In Epsil, a named argument of a protocol member with the name of a library
  function must be a name of the library function when the first argument has no
  implementation of the member.** With a member `take(self: Self, n: integer)`,
  `take([1, 2, 3], n: 2)` gave `[1, 2]`, and now gives the error
  `argument-name-unknown` for `n`. Write `take([1, 2, 3], count: 2)` or
  `take([1, 2, 3], 2)`.

- **The type of a dictionary literal is the record of its keys for every key.**
  A key that is not a plain name, or that the type syntax reads as a value, gave
  `dictionary<T>`: `ce.box({ dict: { 'a b': 1 } }).type` was
  `dictionary<integer>`, and is now ``record{`a b`: integer}``. The record type
  is a subtype of `dictionary<T>`, so a value that matched `dictionary<integer>`
  still matches it. `typeToString` writes a record key `true`, `false`, `NaN`,
  `Infinity`, `oo` or `Indeterminate` in backticks.
- **In Epsil, a `const` with no value is an error.** No assignment can give a
  constant a value, so `const c` could never be read: `epsil check` accepted
  `const c` and `const c: integer`, and a read of `c` was a run-time error. The
  declaration is now the static error `declaration-without-value`: write
  `const c = …`, or `let c` when a later statement assigns it. A MathJSON
  `Declare` with the attribute `constant: True` and no value is the same error
  in a `Block`, with the payload `["c", "constant"]`. A `let` with no value
  stays valid.
- **The `solve()` method of an expression reads the value of a symbol whose
  value holds an unknown** (CE-2788), as the `Solve` operator does. With
  `P := x^2 - 4`, `(P = 0).solve("x")` gave `null` and now gives `[2, -2]`, and
  `(P + x = 0).solve("x")` gave `[4 - x^2]` and now gives the two roots. A
  symbol whose value holds no unknown keeps its name.
- **`Solve`, `NSolve`, `Integrate` and `Limit` read the body of a called
  function by name, as `D` does.** A symbol of the body with the name of the
  unknown or of the variable is that unknown or variable. With `g := a ↦ a·x^2`,
  `∫_0^1 g(2) dx` gave `2x^2` and now gives `2/3`, and `Solve(g(2) = 8, x)`
  stayed unevaluated and now gives `[2, -2]`. A function with no parameter is
  read the same way: in Epsil, `function f() { 3x^2 - 2x - 4 }` then
  `solve(f(), x)` now gives the two roots. With `h := a ↦ a - k`,
  `Solve(h(k) = 1, k)` gave `[k + 1]` and now gives `[]`, the solutions of
  `k - k = 1`. The `solve()` method of an expression reads the body the same
  way, and so do these operators and `D` for a function reached through an alias
  (`let f = g`, read through the binding of `g` where the alias was assigned):
  `D(f(2), x)` gave `0` and now gives `4x`. `D`, `Integrate` and `Limit` also
  read a symbol whose value calls the function (`G := g(2)`). When the body of a
  call that these operators cannot expand (a body of several statements, a
  recursive function, a member of a protocol, a function passed as an argument
  or through a pipe) reads the unknown or the variable, the operator stays
  unevaluated: in Epsil, with `function h(a) { let b = a + 1; b*x - 2 }`,
  `integrate(h(1), x, 0, 1)` gave `2(x - 1)` and
  `integrate(expand(h(1)), x, 0, 1)` gave `2x - 2` (the call was taken for a
  constant, and the value is `-1`); both now stay unevaluated. On the numeric
  route, an integral or a limit stays unevaluated when its operand, with the
  bodies expanded, reads one name through two bindings (the parameter `k` of an
  enclosing function and the global `k` that the body reads). `Sum`, `Product`
  and the other iteration operators are not changed: their index is not a symbol
  of a called body.

- **`Expand`, `Factor` and the other transformers expand a call of a function
  with no parameter, and rename an index that a called body reads.** In Epsil,
  with `function f() { 3x^2 - 12 }`, `expand(f() * x)` gave `x * f()` and now
  gives `3x^3 - 12x`, and `factor(f())` gave `f()` and now gives
  `3(x - 2)(x + 2)`. With `g := a ↦ a·k·x`, `Expand(Σ_{k=1}^{3} g(k))` gave
  `Σ_{k=1}^{3} k·k·x`, where the `k` of the body had become the index, and now
  gives `Σ_{k_1=1}^{3} k_1·k·x`. An index of the called body is renamed when an
  argument holds its name: with `T := n ↦ Σ_{k=1}^{n} k`, `Expand(T(k)·x)` gave
  `x·T(k)` and now gives `x·Σ_{k_1=1}^{k} k_1`. Such a fresh index name can show
  in a result of `Expand`, `Factor`, `Together` and the polynomial operators:
  `CoefficientList(T(k)·x^2 + x, x)` gave `[T(k), 1, 0]` and now gives
  `[Σ_{k_1=1}^{k} k_1, 1, 0]`. These operators also expand a call through an
  alias: with `f := g`, `Expand(f(2)·(x + 1))` gave `x·f(2) + f(2)` and now
  gives `2x^3 + 2x^2`, and `PolynomialDegree(f(2), x)` gave `0` and now gives
  `2`.

- **The precision and accuracy goals of `N` are a tuple, `N(x, (p, a))`: a list
  or another collection is no longer a goal.** `N(Pi, [4, 5])` gave `3.142` and
  is now a type error; `N(Pi, (4, 5))` is `3.142`. `N(Pi, Range(4, 5))`, or a
  symbol whose value is the list `[4, 5]`, now stays unevaluated. `TupleFrom`
  makes a goal of a computed collection: `N(Pi, TupleFrom(Range(4, 5)))` is
  `3.142`. The signature of `N` now states the goal:
  `(any, (integer | tuple<integer<1..> | +oo, integer | +oo>)?) -> unknown`,
  where it gave `list<number>`.

- **In a pipe, a function of one element is now applied to each element of a
  list: a function that returns a boolean filters, and any other function
  maps.** `[1, 2, 3, 4] |> x => x > 2` gave `[False, False, True, True]` and now
  gives `[3, 4]`. `1..20 |> isPrime` gave twenty booleans and now gives
  `[2, 3, 5, 7, 11, 13, 17, 19]`. `[1, 2, 3, 4] |> (x: integer) => x^2` gave an
  `incompatible-type` error and now gives `[1, 4, 9, 16]`. The rule applies to a
  stage of `Pipe` that is a function literal or the name of a function, when the
  piped value is a list, a range or another indexed collection whose elements
  fit the parameter: a parameter declared with the type of an element, a
  `broadcastable<T>` parameter, or a parameter with no declared type that the
  body does not use as a collection. A function that takes the list as one value
  is called with it, as before: `xs |> sum`, `xs |> l => length(l)`,
  `xs |> (l: list) => (l, l)`. A tuple, a string, a set and a dictionary are
  always one value. A pipe into the name of a declared function keeps the
  function that the name had where the pipe was made: when it is evaluated after
  that scope is closed, it filters or maps as it did in that scope (CE-2732).

  A function literal with no declared parameter type is now applied to each
  element also when its body is not computed element by element:
  `[1, 2] |> x => (x, x)` gave `([1, 2], [1, 2])` and now gives
  `[(1, 1), (2, 2)]`, and `[[1, 2], [3, 4]] |> x => x^2` gave the matrix power
  `[[7, 10], [15, 22]]` and now gives `[[1, 4], [9, 16]]`.

  Nothing is taken away. A stage written as a call always means that call:
  `xs |> map(f)` applies `f` to each element whatever it returns
  (`1..5 |> map(isPrime)` is a list of five booleans), `xs |> filter(f)`
  filters, and `xs |> f(_)` calls `f` with the whole list. A declared parameter
  type says the same in the function: `(m: matrix) => m^2` takes the matrix
  whole. Compiled code makes the same choice from the declared types, and a
  compilation declines when they do not decide it (a piped value typed
  `list<any>`).

### Resolved Issues

- **`DSolve` keeps its independent variable symbolic** even when that variable
  has an assigned value (CE-2762).
- **`Solve` stays unevaluated when a host function returns an error in a
  coefficient** (CE-2768, CE-2798). The `solve()` method returns `null`. The
  solver no longer reports an empty solution list or prints an assertion failure
  for a raw error.
- **Derivatives account for protocol methods and nested derivatives** (CE-2782,
  CE-2790). When expanding the call would change which variable the derivative
  uses, it stays unevaluated.
- **Limits respect local function aliases and free variables returned by host
  functions** (CE-2792, CE-2800). A summation index no longer captures a free
  variable of the same name in a host result.
- **`Colormap` distinguishes a single color from a palette** when its selector
  determines the result type (CE-2810).
- **Numeric evaluation of a mapped pipe supplies the missing operand** before
  checking a division such as `x |> Divide(1)` (CE-2814).

- **A sum of points, or a number times a point, whose coordinates are undeclared
  symbols has coordinates of type `number` again** (CE-2742). With `u` and `v`
  not declared, the type of `(u, v) + (1, 2)` and of `2(u, v)` was
  `tuple<unknown, unknown>` in 0.217.0 and is now `tuple<number, number>`, as in
  0.215.0. The point `(u, v)` itself is still a `tuple<unknown, unknown>`.
- **A negative radical uses the same root style as its positive counterpart** at
  the same nesting level (CE-2718).
- **Differentiation, integration, limits and `solve()` follow stored formulas
  read by a called function** (CE-2794). With `P := x²` and `g(a) := a P`, the
  derivative of `g(2)` with respect to `x` is `4x`.
- **An empty LaTeX `multiply` option keeps a sign where one is required**
  (CE-2820). The product of 2 and 3 displays as `2\times3`, while `2x` still
  needs no sign.

- **A value of a type of the program that has the name of a library function
  displays as a call of that type** (CE-2714). After
  `type Square = tuple<side: real>` in Epsil, `Square(2)` displayed as `2^2` in
  `toString()` and in LaTeX, and now displays as `Square(2)` and
  `\operatorname{Square}(2)`. The same is true for a call of a function that the
  program defines with a library name: after `function Sqrt(x) { x + 100 }`,
  `(y) => Sqrt(y)` displays as `(y) => Sqrt(y)`, not `(y) => sqrt(y)`, and for a
  function assigned to a library name with `ce.assign()`: after
  `ce.assign('Sin', ce.parse('t \\mapsto t+1'))`, `Sin(x)^2` displays as
  `Sin(x)^2`, not `sin(x)^2`. A parameter named like a library function displays
  as its name: `["Function", ["Sin", "x"], "Sin"]` gives
  `\mathrm{Sin}\mapsto\operatorname{Sin}(x)`, which reads back as the same
  function.
- **Arithmetic over a value that is either a point or a list of lists keeps both
  levels of the list in its type** (CE-2688). With `p` declared
  `tuple<number, number> | list<list<number>>`, the type of `["Divide", "p", 2]`
  was `list<number> | tuple<number, number>`, but the value for `p = [[1, 2]]`
  is `[[1/2, 1]]`. The type is now `list<list<number>> | tuple<number, number>`.
- **In Epsil, a call of a name that a module uses without defining it keeps its
  module in a list or in a function** (CE-2694). After `export const q = u(x)`
  in `m.epsil`, the MathJSON of `[q, 1]` was `["List", ["u", …], 1]`, and read
  back where the program defines a function `u`, it called that function. It is
  now `["List", ["Apply", ["Module", "u", "/m.epsil"], …], 1]`, as the MathJSON
  of `q` alone is. A call in the body of a function of the module, such as
  `(t) => u(t) + 1`, keeps its module too.
- **The numeric value of an integral in a call reads the parameter of the call,
  when a function of the integrand reads a global with the same name**
  (CE-2778). After `k := 2`, `g := a ↦ a·k` and `R := k ↦ ∫₀¹ g(k)·y dy`, `R(3)`
  is `3`, but the numeric value of `R(3)` was `2`: the compiled integrand read
  the parameter `k` as the global `k`. A compilation no longer reads a parameter
  of the call in progress from another scope, and the numeric value is `3`.
- **An Epsil program that nests a list in itself many times no longer runs out
  of memory** (CE-2686). After `let t: list = [0, 0]` and
  `for i in 1..40 { t = [t, t] }`, `executeEpsil()` crashed the process,
  although the value holds only 41 distinct lists: the check for calls of
  unknown functions read each copy of a shared list again. It now reads each
  distinct list once, and the program runs in less than 0.1 s.
- **An integral or a limit of a block reads the locals of the block when a
  statement of the block holds `Expand` or another transformer** (CE-2766).
  `Integrate(x · Block(Declare(a, integer), Assign(a, 3), Expand(2a)), x)` gave
  `a·x²`, and now gives `3x²`. The block that `Expand` returns keeps its locals
  too: with `k := 2`, `Expand(Block(Declare(j, integer), Assign(j, 5), j·k·x))`
  evaluated again gave `2j·x`, and now gives `10x`.
- **In Epsil, `join` accepts a character kept in a variable** (CE-2460). After
  `let c = "abc"[1]`, `join(c, "b")` was a type error, and now gives
  `["a", "b"]`, as `join("abc"[1], "b")` does. After `c = "xyz"`, the same call
  gives `"xyzb"`. A list literal with a spread, `[...c, "b"]`, accepts the
  variable too.
- **In Epsil, a named argument of a library function is accepted when a protocol
  has a member of the same name** (CE-1961). With a member
  `take(self: Self, n: integer)`, `take([1, 2, 3], count: 2)` gave the error
  `argument-name-unknown` for `count`, and now gives `[1, 2]`, as without the
  protocol. The call takes the names of the function that it calls:
  `take([1, 2, 3], n: 2)` is now the error, and a first argument of a type that
  has the member still takes the names of the member. The editor offers the same
  names after `take([1, 2, 3], `.

- **An integral around a closed path written with the variable and the contour
  only is now computed** (CE-1853).
  `CircularIntegrate(1/z, (z, CircleContour(0, 1)))` stayed unevaluated, because
  the contour was read as an upper bound, and only
  `(z, CircleContour(0, 1), Nothing)` gave `2i * pi`. Both forms now give
  `2i * pi`. The same applies to `RectangleContour`, `PolygonContour` and the
  equation of a circle, `|z| = 2`, and to a symbol whose value is a contour.

- **An input that the option `inputs` of `compile()` gives the type `unknown`
  declines** (CE-1546). With
  `compile(ce.box(['Add', 'external', 2]), { inputs: { external: 'unknown' } })`,
  the code `_.external + 2` was made, and gave the string `"1,22"` for
  `external = [1, 2]`. The compilation now falls back to the interpreter with
  the diagnostic `untyped-input`, and `unsupported` holds `external`, as for the
  type `any`.
- **A function literal that a `let` puts in a list, a tuple or a dictionary
  reads the variable of that `let`** (CE-2652). In Epsil,
  `let t = 5; do { let t = [t, (n) => t]; t[2](0) }` gave `5`: the literal read
  the outer `t`. It now gives the list `[5, (n) => t]`, as `let t = [(n) => t]`
  with no outer `t` did. A function literal that the value calls, as in
  `let t = map((v) => v + t, xs)`, still reads the outer `t`.
- **`Solve` of a system keeps every solution when an unknown has a value**
  (CE-2760). After `ce.assign('x', 5)`,
  `Solve([3x^2 - 2x - 4 = y, y = 1], [x, y])` gave `[(-1, 1)]`, and now gives
  `[(5/3, 1), (-1, 1)]`, as with no value. The type that the assignment gave `x`
  (`integer`) removed the solutions that are not integers. A declared type still
  removes them.
- **A type error about two types of one name from two modules tells them apart**
  (CE-2700). In Epsil, when `./a.epsil` and `./b.epsil` each export a type
  `Point`, and a value of the first is given to a parameter of the second, the
  message read "Expected `Point`, got `Point`". It now reads "Expected
  `Point (/b.epsil)`, got `Point (/a.epsil)`", with the identity of each module.
  The two types of the `incompatible-type` error, and the `args` of its
  diagnostic, have the same text. A type of the program, which is in no module,
  keeps its name.
- **A function that assigns a variable and is called before the `let` of that
  variable gives the error `read-before-initialization`** (CE-2650). In Epsil,
  `let a = String(g(1)); let t = 0` with `function g(k) scope { t = k + 1; t }`
  gave `a = "2"` and `t = 0` with no error: the call wrote `t`, and the `let`
  then replaced the value. The assignment is now the error, with the message
  "`t` is assigned before the statement that declares it gives it a value", as a
  read of `t` in the same place is. A `let` with no value, `let t`, still gets
  its value from the first assignment.
- **A function given to `map` can pipe its parameter into a call with a missing
  argument** (CE-1972). In Epsil,
  `[[1, 2, 3], [4, 5, 6]] |> map(r => r |> take(2))` gave an `incompatible-type`
  error for each row, and now gives `[[1, 2], [4, 5]]`, as
  `map(r => take(r, 2))` does. The same holds for a member of a protocol, such
  as `map(g => g |> tint(2))`. In MathJSON, the function `x ↦ Hold(1 + 2)` given
  to `Map` now gives `Hold(1 + 2)` for each element, as its direct application
  does, and no longer `Hold(3)`.
- **A record whose field name is not a plain name can be given a literal value**
  (CE-1528). In Epsil,
  ``let a: record{`first-name`: integer} = {"first-name" -> 0}`` was refused
  with `incompatible-type`, because the type of `{"first-name" -> 0}` was
  `dictionary<integer>`. The type of a dictionary literal is now the record of
  its keys for every key, ``record{`first-name`: integer}``, and the declaration
  is accepted. A record key that the type lexer reads as a value, such as `true`
  or `NaN`, is now written in backticks (``record{`true`: integer}``), so the
  type parses back.
- **`PseudoInverse` of a matrix that is not of full rank has a value**
  (CE-1388). `PseudoInverse([[1, 2], [2, 4]])` stayed unevaluated, also under
  `N()`, and now gives `[[1/25, 2/25], [2/25, 4/25]]`. The rank is computed
  exactly, and a decimal entry is read by its decimal value, so
  `[[0.1, 0.2], [0.2, 0.4]]` has rank 1. A matrix of exact rationals gives an
  exact result, and a matrix with a decimal entry gives a numeric result. A
  matrix that is not of full rank still stays unevaluated when an entry is not a
  real number, such as `[[1, i], [i, -1]]`, or is a radical, such as
  `[[√2, 1], [2, √2]]`.
- **The derivative of a sum of calls of a user function no longer depends on the
  order of the definitions** (CE-2776). With `gk := a ↦ a·k·x` defined before
  `k := 2`, the sum `Σ_{k=1}^{3} gk(k)` is `12x`, but its derivative in `x` gave
  `14`, because the index `k` took the place of the `k` of the body of `gk`. It
  now gives `12`, as when `k` had its value first, and `6k` when `k` has no
  value. An index named like the variable of the derivative is handled too: with
  `g := a ↦ a·x²`, the derivative in `x` of `Σ_{x=1}^{2} g(x)`, which is `3x²`,
  gave `0` and now gives `6x`. The same is true for a `Product`.
- **`Solve` with no unknown written solves for the variable of a formula that a
  symbol holds** (CE-2740). In Epsil, after `let p = 3x^2 - 2x - 4`, `solve(p)`
  gave `[0]` and now gives `[1/3 + sqrt(13)/3, 1/3 - sqrt(13)/3]`, as
  `solve(p, x)` does. With `p` assigned in the engine, `Solve(p)` and
  `Solve(p + 1)` gave the error `missing` and now give their roots. `NSolve` is
  the same. A written unknown does not change: `Solve(p, p)` is still `[0]`. `x`
  is chosen among the names of the formula too: `Solve(p + y)` was solved for
  `y` and is now solved for `x`.
- **A binomial coefficient with a fraction or a square root on top is computed
  exactly** (CE-1855). `Binomial(1/2, 2)` stayed unevaluated and now gives
  `-1/8`, as `Pochhammer(-1/2, 2)/2!` does. `Binomial(√2, 2)` now gives
  `√2(√2 - 1)/2`. `Choose` is the same. A fraction on top takes an integer
  `k ≥ 0` at the bottom (`Binomial(1/3, 5) = 22/729`) up to the size limit of an
  exact integer `Binomial`, about a million digits; a square root takes `k` up
  to 20.
- **The hypotenuse of a point written with `PointList` is a real number**
  (CE-1780). `Hypot(PointList(3, 4), 12)` was typed `number`; it is now `real`,
  as for `Hypot(Tuple(3, 4), 12)`. Both give 13.
- **`Solve` reads a call of a user function in the value of a symbol**
  (CE-2788). With `g := a ↦ a·x^2` and `G` assigned the call `g(2)`,
  `Solve(G + x = 3, x)` gave `[3 - 2x^2]` and now gives `[1, -3/2]`, and
  `Solve(G = 8, x)` stayed unevaluated and now gives `[2, -2]`. `NSolve` is the
  same, and so is the `solve()` method of an expression. When the called
  function has a body of several statements, `Solve` stays unevaluated.
- **A `Join` of point lists over a symbol with no value gives the points again**
  (CE-2754). Since 0.217.0, with `p` not declared, `ListJoin(P, P)` with
  `P = PointList(PointX(p), -5, PointY(p))` became `List(P, P)` when it was
  boxed, and once `p` held `[(1, 2), (3, 4)]` its value was a list of two lists
  of points. The join is now kept, and its value is the list of the four points,
  as in 0.215.0. `Join` is the same. The signatures of `Join` and `ListJoin` now
  state that they admit a tuple operand:
  `((collection<any> | tuple)*) -> collection`.
- **A method call on a parameter with no type is pure again** (CE-2746). Since
  0.217.1, `c => c.matches(ink, 0.02)` had the type
  `(c: unknown) any -> unknown`, and a host that accepts only a pure function
  refused it. A method call on a parameter with no type now has the effects of
  its arguments only, as a call of the parameter itself (`f => f(1)`): the type
  is `(c: unknown) -> unknown`, as in 0.215.0. The effects of the method are not
  seen: give the parameter a type to have them checked. A method call on another
  value whose type is not known (`r.a.f()`, `r.f()` with `r` a variable, or a
  loop variable) keeps the effects `any`, and so does a method call on the
  parameter in a function nested in the body
  (`c => map(x => c.matches(x, 0.02), xs)`).

- **A subscript on a function that is only declared with a signature is part of
  a name again** (CE-2744). After
  `ce.declare('h', { signature: '(number) -> number' })`, `h_2` read `h(2)`, and
  the head of the definition `h_2(x) = x^2` was `Apply(Subscript(h, 2), x)`, not
  the name `h_2`. A declaration has no definition, so `h_2` is now the name
  `h_2`, as after `ce.declare('h', 'function')` and as in 0.215.0. A function
  with a definition (`h(x) := x^2`, or a declaration with an `evaluate`, an
  `evaluateAsync` or a `canonical` handler) still reads `h_2` as `h(2)`.

- **`DSolve` now reads the body of a called user function that uses the
  independent variable.** With `g := a ↦ a x^2`, `DSolve(y'(x) = g(2), y, x)`
  gave `[-ln(|2x^2 - y(x)/x|) = ln(x) + C]`, which does not solve `y' = 2x^2`.
  It now gives `[y(x) = 2/3 x^3 + C]`, the same answer as the equation with the
  body written in place. When such a call cannot be expanded (for example a
  function body with several statements), `DSolve` now stays unevaluated.

- **An integral of a limit, a maximum or a minimum written without parentheses
  reads the differential after the limit or the extremum** (CE-2229).
  `\int_0^1 \lim_{n\to\infty} \frac{n x}{n+1} \, dx` read `dx` as the factors
  `d` and `x` of the body of the limit, took `d` as the variable of integration
  and stayed unevaluated. It is now the integral over `x`, and `.N()` gives
  `0.5`, as with `\left(\lim_{n\to\infty} \frac{n x}{n+1}\right)`. The same
  holds for `\max`, `\min`, `\sup` and `\inf` over a set
  (`\int_0^1 \max_{k\in\{1,2,3\}} k x \, dx` is `1.5`), as it does for `\sum`
  and `\prod`.

- **`Solve`, `NSolve`, `Integrate` and `Limit` now read the value of a call of a
  host function.** These operators hold their operand, and they left a call of a
  function declared with a JavaScript `evaluate` handler as it was. With `Out`
  declared as
  `ce.declare('Out', { signature: '(integer) -> any', evaluate: () => ce.parse('3x^2 - 2x - 4') })`,
  `["Solve", ["Out", 2], "x"]` stayed unevaluated, and now gives
  `[1/3 + sqrt(13)/3, 1/3 - sqrt(13)/3]`. `["Integrate", ["Out", 2], "x"]` gave
  `x * Out(2)` and now gives `x^3 - x^2 - 4x`. This applies to a call with no
  symbol in its arguments, of a function that is not declared `pure: false`. A
  call with a symbol in its arguments, such as `Out(n)`, stays as it is, as does
  a call whose handler returns `undefined`, `NaN` or an error.
- **`Expand`, `Factor`, `Together`, `Series` and the polynomial operators now
  read the value of a call of a host function too** (CE-2758). With `Out`
  declared as above, `["PolynomialDegree", ["Out", 2], "x"]` gave `0` and now
  gives `2`, and `["Expand", ["Multiply", "x", ["Out", 2]]]` gave `x * Out(2)`
  and now gives `3x^3 - 2x^2 - 4x`. The variable that is written keeps no value
  while the call or a transformer in the operand is evaluated: with `x := 5`,
  `Factor(Expand((x + 1)^2), x)` gave `36` and now gives `(x + 1)^2`. A
  transformer under a sum whose index has the name of a symbol of its value is
  no longer applied there: with `p := x^2`,
  `Expand(Sum(Expand(p), Limits(x, 1, 3)))` gave `14` and now gives `3x^2`. A
  polynomial operator now stays unevaluated when the operand calls a function
  that it cannot expand and whose body reads the variable: in Epsil, with
  `function h(a) { let b = a + 1; b*x - 2 }`, `PolynomialDegree(h(1) * x, x)`
  gave `1` and now stays unevaluated.
- **The check of an Epsil program reports a pipe into a function that does not
  accept the piped value.** With `function g(n: integer) { n > 2 }`, the check
  reported the call `g(["a", "b"])` and reported nothing for `["a", "b"] |> g`,
  nor for `["a", "b"] |> (x: integer) => x > 2`. Both are now reported as the
  call is: ``expected `integer`, got `list<string^2>` `` at the piped value. A
  pipe that the types do not decide, such as `xs |> f` with `xs` of no stated
  type, is not reported: it is decided when the program runs.

- **Epsil: in the highlight.js mode, `\$` is the only escape in a LaTeX
  formula.** The first letter of each LaTeX command, such as the `\f` of
  `$\frac{1}{2}$`, was colored as an escape, and `$a \\$ + 1` ended at the `$`
  after `\\`. The command now has the color of the formula, and the formula ends
  where the Epsil parser ends it, as in VS Code.

## 0.217.1 _2026-12-11_

### New Features

- **Eleven more common units convert.** `psi` and `mmHg` (pressure), `kcal`
  (energy), `hp` (mechanical horsepower), `acre` (area), `tsp` and `tbsp` (US
  volume), `nmi` (nautical mile), `kn` (knot), `yr` (the Julian year, 365.25
  days) and `ly` (light-year) are now units.
  `UnitConvert(Quantity(30, "psi"), "kPa")` gave an `incompatible-type` error
  and now gives `206.84271879505084 kPa`.

### Behavior Changes

- **A number before `\mathrm{psi}`, `\mathrm{hp}`, `\mathrm{yr}` or another of
  the new unit names is now a quantity.** `30\,\mathrm{psi}` was the product of
  `30` and the Greek letter `psi`, and is now `["Quantity", 30, "psi"]`. The
  same holds for `mmHg`, `kcal`, `acre`, `tsp`, `tbsp`, `nmi`, `kn` and `ly`.
  `30\psi` is still a product.

### Resolved Issues

- **A function with an annotated parameter, called with fewer arguments, now
  gives the function of the other parameters.** After
  `ce.assign('F', ce.box(['Function', ['Add', 'x', 'p'], 'x', ['Typed', 'p', "'real'"]]))`,
  `["Apply", ["F", 1], 2]` gave the error `missing`, and now gives `3`, as for a
  function with no annotation. This holds also for a call with no argument, and
  for a function with a parameter with a default or a rest parameter, whose
  partial call is typed `function`. The arguments of the call are checked
  against their annotations. A function declared with a signature on its name,
  or that holds its arguments, still reports the missing argument. In Epsil, a
  positional call such as `foo("hello")` of
  `function foo(x: string, n: integer) { x }` is a partial application too; a
  named call (`foo(x: "hello")`) still reports the missing argument. A list at a
  `broadcastable<T>` parameter of a partial call is kept whole, and the call
  maps when its last argument is given.

- **A conditional now gives the value of its branch after a substitution that
  makes the other branch an error.** With `n` declared `integer`,
  `If(n < 0, 1, Floor(Sqrt(n))).subs({n: -1}).evaluate()` stayed unevaluated,
  and now gives `1`, as the same expression written with `-1` does. A
  substitution that makes an operand invalid now gives a canonical expression,
  as boxing the tree with the values does, with the same value.

- **An Epsil function that a later program defines again can now have another
  result type.** After `function g(x: integer) -> integer { x }`, a later
  program `function g(x: integer) -> string { "a" }` gave an `incompatible-type`
  error and kept the old definition. It now replaces the definition, its result
  type included, as it already replaced its effects: `g(3)` is `"a"`. A function
  that uses the result of `g` as an integer gives an `incompatible-type` error
  when it runs.

- **A step budget now stops a long exact sum or product.** Inside
  `ce.withStepBudget({ steps: 20000 }, …)`,
  `\prod_{k=1}^{10000} (1+\frac{1}{k^2})` counted about 30 steps and ran until a
  time limit stopped it, and `\sum_{k=1}^{100000} \sin(k)` counted 585 steps and
  kept 100,000 terms in memory. Each term that a `Sum` or a `Product` evaluates
  is now at least one step, and a term counts more steps when its cost grows
  with the running value (an exact fraction with thousands of digits, or a
  product of thousands of factors that do not combine). Both computations now
  throw the `step-budget` cancellation after 20,000 steps. A sum or a product of
  many terms counts more steps than before: measure your step budgets again.

- **A function that calls a function taken from a list, or returned by a call,
  now has the effects of that call.** With `let fs = [() => print(1)]`,
  `function g() { fs[1]() }` was reported `pure`, and a `parallel for` whose
  body calls `fs[1]()` was accepted. A call of an element of a list now has the
  effects that the declared type of the list states for its elements (`random`
  for `xs: list<() random -> number>`), and every other such call has the
  effects `any`, as `let f = fs[1]; f()` in a function body had. The
  `parallel for` is now refused. In the body of a `parallel for`, a call such as
  `gs[i]()` has the effects `any` also when the type of `gs` states them, so the
  loop is refused: loop over the functions instead
  (`parallel for g in gs { g() }`).

- **A function whose result is declared `tuple` or another type with no element
  types now compiles with the type of its body.** With
  `function f(t: real) -> tuple { (t, 2 * t, 3 * t) }`, a compiled function that
  calls `f` and reads its three components fell back to the interpreter ("the
  result of `f` is not a scalar (`tuple`)"); it now compiles, as it did with
  `-> tuple<real, real, real>` or with no declared result. A declared result
  that states a numeric type (`-> real`, `-> list<real>`) still sets the type of
  the compiled result.

- **A library set such as `Integers` in a set-builder or a raw expression is no
  longer an unknown.** `ce.parse('\\{2k \\mid k \\in \\Z, k > 1\\}').unknowns`
  was `["Integers"]` and is now `[]`, and
  `ce.box(['Add', 'Integers', 'x'], { form: 'raw' }).unknowns` is `["x"]`.

- **The integral of a product with a function that has no definition comes back
  at once.** `\int x^2 g(x)\,dx`, with `g` undefined, took about 1.5 s to come
  back unevaluated, because integration by parts differentiated `g(x)` again at
  each level; it now takes a few milliseconds.

- **Epsil: a LaTeX formula that spans several lines keeps its color.** In VS
  Code and in the highlight.js mode, a `$…$` formula ended at the end of its
  first line, so the next lines were colored as code and the closing `$` opened
  a new formula. The formula now ends at its closing `$`, as in the Epsil
  parser.

- **An oscillating integral to infinity whose first zero is close to the lower
  bound gets an accurate value.** `\int_1^\infty \frac{\sin(t-1.5)}{t}dt` was a
  Monte Carlo estimate such as `0.515 ± 0.058`, outside its error bar, and is
  now `0.3807491891587 ± 0.0000000000055`. The same applies to
  `NIntegrate(t ↦ cos(√2·t)/t, 1, ∞)`, which is now `−Ci(√2)` to about 12
  digits.

- **A list given to a function of the host through a user function with a
  parameter declared `list<real>` or a tuple type now compiles.** With
  `function plain(xs: list<real>) { (1, xs) }` and a function of the host
  `host`, the compiled `(t: real) => host(plain([t, 1.5]))` fell back to the
  interpreter ("an argument that holds a list or a tuple that the interpreter
  can hold as a lazy collection"), although the same program with
  `list<integer>` compiled. It now compiles, and the host receives
  `(1, [t, 1.5])`, as from the interpreter.

## 0.217.0 _2026-12-10_

### Breaking Changes

- **A tuple is a value, not a collection** (CE-1983). The type `tuple<…>` is a
  subtype of `value`, beside `object`, and no longer a subtype of `collection`
  or `indexed_collection`. A tuple is a point, a pair of results or a row of
  data: a fixed number of components, each with its own meaning. What a tuple
  still does:
  - `At`, `First`, `Second`, `Third`, `Last`, `Length` and the LaTeX member
    reads `P.x`, `P.y`, `P.z` read its components: `Length((1, 2))` is `2`.
  - Point arithmetic is unchanged: `(1, 2) + (3, 4)` is `(4, 6)`, `2·(1, 2)` is
    `(2, 4)`, `Abs((3, 4))` is `5`, and beside a list a tuple is repeated whole
    in each element: `(1, 2)·[3, 4]` is `[(3, 6), (4, 8)]`.
  - **No function maps over a tuple.** A tuple is one value at every parameter:
    `Sin((1, 2))`, `Power((1, 2), 2)`, `Round((1.4, 2.6))`, `Not((p, q))` and
    `Power((1, 2), [3, 4])` are `incompatible-type` errors; `Sin((1, 2))` was
    `(sin(1), sin(2))`. A user function with a parameter declared
    `broadcastable<number>` binds a tuple whole and refuses it: with
    `g := (u: broadcastable<real>) ↦ 2u`, `g((1, 2))` was `(2, 4)` and is an
    error. Only the point arithmetic (`−P`, `P + Q`, `P − Q`, `k·P`, `P/k`),
    `Abs`, `Hypot`, `Norm`, `Dot`, `Cross`, `Distance`, the colour operators and
    a parameter typed `tuple<…>` take a tuple. A function of a literal tuple or
    of a declared tuple type is refused when it is created (the expression is
    invalid, typed `error`, and compiled code declines with
    `static-type-error`); a function of a symbol whose tuple value was assigned
    without a declaration evaluates to the error. A list of points at such a
    function gives one error per point.
  - `Join` keeps a tuple as one element: `Join((1, 2), (3, 4))` is
    `[(1, 2), (3, 4)]`. `Equal([1, 2], (1, 2))` is `False`.

  Migration:
  - `expr.isCollection`, `expr.isIndexedCollection` and
    `expr.type.matches('collection')` are `false` for a tuple; they were `true`
    for a `Tuple` literal. A host that reads a list or a tuple by position tests
    both: `type.matches('indexed_collection | tuple')`.
  - The collection operators refuse a bare tuple with an `incompatible-type`
    error, as they refuse a number: `Sum`, `Product`, `Mean`, `Median`, `Max`,
    `Min`, `Count`, `Sort`, `Reverse`, `Take`, `Drop`, `Map`, `Filter`,
    `Reduce`, `Tally`, `Element` and the others. `Sum((1, 2))` was `3` and is an
    error; `Max((1, 2))` was `2`; `Reverse((1, 2))` was `[2, 1]`;
    `Element(1, (1, 2))` was `True`. Convert with `ListFrom`:
    `Sum(ListFrom((1, 2)))` is `3`. `StringFrom((65, 66), "unicode-scalars")`
    was `"AB"` and is an error; `StringFrom(ListFrom((65, 66)))` is `"AB"`.
    `GCD` and `LCM` refuse a tuple too: `GCD((4, 6))` was `2` and is an
    `incompatible-type` error; write `GCD(4, 6)`.
  - A rest parameter binds its arguments as a `List`, not a `Tuple`: with `f`
    assigned `["Function", "xs", ["Spread", "xs"]]`, `f(1, 2, 3)` was
    `(1, 2, 3)` and is `[1, 2, 3]` (in Epsil, `f(...xs) = xs`). `Sum`, `Map` and
    the other collection operators read it.
  - `Spread` splices a finite list into an argument list, as it splices a tuple,
    so a rest parameter forwards its arguments (`(...args) => g(...args)` in
    Epsil). `Max(Spread([4, 9, 2]))` was an `incompatible-type` error and is
    `9`.
  - A brace group with commas in a set position parses as a `Set`:
    `x \in {3, 4, 5}` was `Element(x, Tuple(3, 4, 5))` and is
    `Element(x, Set(3, 4, 5))`, and `[0, 1) \cup {3, 4} \cup (5, +\infty)` is a
    `Union` with `Set(3, 4)`. Elsewhere `{3, 4}` is still the tuple `(3, 4)`.
  - Apply a function to each component by name, or through a list:
    `(Round(P.x), Round(P.y))` (in MathJSON
    `["Tuple", ["Round", ["At", "P", 1]], ["Round", ["At", "P", 2]]]`), or
    `TupleFrom(Round(ListFrom(P)))`: both give `(1, 3)` for `P = (1.4, 2.6)`.
  - Compiled code follows: `Sum((x, 2))` compiled before, and now declines,
    since its static type is an error. `Length((x, 2))` still compiles. The
    arguments of a rest parameter are a `List` in compiled code too.

- **A type or a protocol belongs to the scope in which it is declared, and a
  name is declared once per scope.** A type, a sum type, a protocol and a
  conformance were global to the engine, and a later Epsil program that declared
  a name again replaced its definition in place: every value and every type made
  from it saw the new definition.
  - `ce.declareType()` and `ce.declareProtocol()` declare in the current scope,
    and a `type` or `protocol` statement declares in the scope that its program
    runs in. The name is visible in that scope and in the scopes nested in it,
    and not after `ce.popScope()`: with
    `ce.pushScope(); ce.declareType("Local", "integer"); ce.popScope()`,
    `ce.type("Local")` was `Local` and now throws "Unknown type `Local`". A
    sibling scope does not see the declarations of another.
  - A second declaration of a name in one scope is an error, not a replacement,
    and the first definition stays. After
    `executeEpsil(ce, "type Point = tuple<x: real, y: real>")`, the program
    `type Point = tuple<x: real>` gave `Nothing` and replaced `Point`; it now
    gives `["Error", ["ErrorCode", "type-redefinition", …], "Point"]`. A second
    `protocol Marker {}` gives `protocol-redefinition`. A second
    `ce.declareType()` or `ce.declareProtocol()` of a name in one scope throws,
    as before.
  - A program that runs in a nested scope may declare a name of an outer scope:
    the new type or protocol shadows the outer one in that scope and in the
    scopes nested in it, and the outer one is back after `ce.popScope()`. A type
    that names the outer one in its definition keeps it. A value keeps its type
    after the scope of the type is popped, and prints by name (`Point("a")`).
  - Only a statement of a `Program` declares. A `DeclareType`, `DeclareSumType`,
    `DeclareProtocol` or `DeclareConformance` boxed or evaluated on its own
    declared the type; it now declares nothing and evaluates to the error
    `declaration-outside-program`:
    `ce.box(["DeclareType", "pt", "'tuple<real, real>'"]).evaluate()` was
    `Nothing` and is
    `["Error", ["ErrorCode", "declaration-outside-program", …], "pt"]`.
    `ce.box(["Program", ["DeclareType", "pt", "'tuple<real, real>'"], ["pt", 1, 2]]).evaluate()`
    is `pt(1, 2)`.
  - A program declares a conformance only for a type or a protocol that it
    declares itself, or that is declared at the root. Otherwise the conformance
    is the error `protocol-conformance-not-owned`, and
    `ce.declareProtocolImplementation()` throws it: in a scope from
    `ce.pushScope()`, a conformance of a type to a protocol that other programs
    (or other host calls) declared in that scope is refused.

  - A type, protocol or type variable whose name starts with `__solution_` is
    refused: the prefix is reserved for the engine. The end-of-run diagnostic
    `protocol-extends-member-conflict` is gone from `DiagnosticCode` (the code
    stays as the error of a declaration): a protocol is never replaced, so no
    conflict appears after the run. To migrate: run a program that declares a
    type again in a fresh scope (`ce.pushScope()` before each run,
    `ce.popScope()` after), which shadows the earlier declaration instead of
    replacing it; or declare each type and protocol once, at the root, and run
    the later programs without the declaration. Declare a conformance in the
    program that declares the type or the protocol. Wrap a `Declare*` expression
    in a `["Program", …]`, or call `ce.declareType()` or `ce.declareProtocol()`.

- **The branches of `±` are a list** (parse option `plusMinus: 'branches'`).
  `PlusMinus(p, q)` evaluates to the list `[p − q, p + q]`, not the tuple
  `(p − q, p + q)`, and the `∓` form to `[p + q, p − q]`: `3 \pm 2` is `[1, 5]`.
  An element-wise operation (arithmetic, a function such as `\cos`) maps over
  the two values as over any list, so sums with a number now have a value:
  `2 \cdot \pm 3 + 1` is `[-5, 7]` and `(a \pm b) + c` is
  `[a − b + c, a + b + c]`; both were an `incompatible-type` error. Two signs
  give a 2 by 2 list: `a \pm b \pm c` is
  `[[a − b − c, a + b − c], [a − b + c, a + b + c]]`. An equation with a single
  value on one side is a list of two equations: the quadratic formula
  `x=\frac{-b\pm\sqrt{b^2-4c}}{2}` with `b = -6` and `c = 5` is
  `[x = 1, x = 5]`; it was `x = (1, 5)`. The pairing of the upper signs of `±`
  and `∓` in one formula is unchanged. The type of `PlusMinus(2, 3)` is
  `vector<integer^2>`; it was `tuple<integer, integer>`. A term added or
  subtracted after the sign is a term of the sum, no longer moved into the left
  operand: `a \pm b + c` parses as `["Add", ["PlusMinus", "a", "b"], "c"]`; it
  was `["PlusMinus", ["Add", "a", "c"], "b"]`. The value is the same, and a sum
  of two terms with branches now pairs them: `1 \pm 2 + (3 \pm 4)` is
  `[-2, 10]`. The branches keep an exact value: `\frac{-1\pm\sqrt{5}}{2}` is
  `[(-1 − √5)/2, (-1 + √5)/2]`; it was two decimal numbers. To migrate: `First`
  and `At` still read a branch. A host that tested the result for a `Tuple` head
  tests for `List`.

### New Features

- **Epsil: import from a file** (CE-2178.1). The new function
  `createEpsilModuleSession(ce, host)` loads the modules of
  `from "./geometry.epsil" import area`: the host resolves each specifier and
  reads each source, and `prepare(source, { url })` (or `prepareAsync()`) checks
  the modules and runs each one once per session, in a scope of its own, before
  the program runs with the resolver it returns. A function of a module reads
  the names of its module, never those of the importer, and a name that a module
  uses without declaring it stays the module's own: after
  `export const p = x + 1` in a module, a program that declares `let x = 10`
  reads `p` as `x + 1`. A module keeps only constants and functions (a top-level
  `let` is `module-mutable-state`), declares its own types, protocols and
  conformances (private to the module, and taken back when the module fails; a
  conformance adds only to a type or a protocol of the module), and runs with no
  console and no unseeded random numbers. Cycles, missing files and names that a
  module does not export are reported before any module runs, at the `import` of
  the program. The command line (`epsil main.epsil`, `epsil -e`) and the REPL
  load the modules of a program from the files next to it, or from the working
  folder for a program with no file. The MCP server runs self-contained programs
  and does not read files. `epsil check` and the VS Code extension read the
  modules and run none: a problem of a module is reported at the `import`, and
  an imported name has the type that the module gives it (`area("x")` is an
  error when the module declares `area(r: real)`); the results shown inline and
  the debugger run them. A host checks a program the same way with
  `createEpsilModuleChecker(ce, host).check(source, { url })`, whose
  `resolveImport` it gives to `checkEpsil()` and to the editor services.

- **Epsil: export and import of types and protocols** (CE-2178.2).
  `export type Point = tuple<x: real, y: real>`, `export protocol Shape {…}` and
  an export list that names a type or a protocol make it importable, and an
  import binds every meaning of the name: `from "./shapes.epsil" import Point`
  gives the type and its constructor, and a value that the module makes has the
  importer's `Point` (one type, also under an alias: `import Point as P`). The
  members of a protocol are exported one by one, and a sum type exports its
  variants only when the list names them. A conformance goes with its type:
  `export` before one is `invalid-export`, and a program that imports both a
  type and a protocol cannot conform one to the other
  (`protocol-conformance-not-owned`). A host binds a type or a protocol of
  another scope with `ce.bindImport()`, which now binds every meaning of the
  name, and the entries of `programInterface().exports` have a `kind`
  (`'value'`, `'type'` or `'protocol'`). The error `unsupported-export` is
  removed.

- **Epsil: namespace imports** (CE-2178.2). `import "./shapes.epsil" as g` binds
  the namespace `g`, and `g::name` reads each name that the module exports: a
  value, a function, a type (`p: g::Point`), a constructor (`g::Point(3, 4)`) or
  a protocol (`x is g::Shape`). `g::name` parses to `["Module", "name", "g"]`,
  and canonicalizes to the name of the module. A namespace imports no bare name,
  and is not a value: `g` alone is the error `namespace-as-value`. The error
  `unsupported-namespace-import` is removed. `epsil check` and the VS Code
  extension read the types and the protocols of a module: an imported type in an
  annotation, a constructor or a member call is checked as a run would check it,
  completion lists the imported types and protocols and the names after `g::`,
  and a rename of `g` renames each `g::`.

- **The MathJSON of a name of a module keeps its module** (CE-2178.1). A name of
  a file module that the bare name would not reach where the MathJSON is read
  back is written `["Module", "x", "/poly.epsil"]`, and a call of a function of
  the module `["Apply", ["Module", "g", "/poly.epsil"], t]`. Read back on the
  engine that ran the module, the name reads the module again: the `x` of
  `export const p = x + 1` stays the module's free name, and a function of the
  module reads the constants of the module, not those of the program. On an
  engine that has not loaded the module, the form is the error
  `module-not-loaded`. The second operand of `Module` was reserved, and any
  other second operand is still `unexpected-argument`.

- **`from "…" import all`** is served by a resolver that answers the new request
  `{ specifier, name: '*', all: true }` with `{ names }` (the type
  `ImportNames`); the engine then requests each name. A resolver that does not
  answer it keeps the error `unsupported-import-all`. The result type of
  `ImportResolver` is now `ImportSource | ImportNames | undefined`: code that
  calls `ce.importResolver` itself must test for `scope` in the answer.

### Improvements

- **The `configureProfile` callback of `createDocumentEnvironment()` may declare
  types and protocols.** A declaration in the callback threw, because the
  registries were read-only while a Document environment was live. The callback
  now declares in the profile scope: the rows of the documents see the types and
  protocols that it declares, and code outside the environment does not. The
  registries are read-only from the end of the callback until the environment is
  disposed.
- **The signatures of `Abs` and `Hypot` name `tuple`.** Both already took a
  point whole and answered its norm (`Abs((3, 4))` is `5`, `Hypot((3, 4), 12)`
  is `13`); the signature now says so. The signature of `Abs` is
  `(complex | infinity | quantity | tuple) -> number`, and the expected type in
  an `incompatible-type` error of either names `tuple` too: with `ss` declared
  `list<string>`, `Abs(ss)` reports `"complex | infinity | quantity | tuple"`,
  where it reported `"complex | infinity | quantity"`, and `Hypot(ss, 1)`
  reports `"infinity | real | tuple"`. Values and inferred types of `Abs` and
  `Hypot` are unchanged: `|x|` still gives `x` the type `complex | infinity`.
- **A `tuple` arm no longer makes a parameter non-numeric.** In a declared
  signature, a `tuple` arm beside numbers is read as a `quantity` arm is: the
  parameter stays numeric. With `F` declared `(real | tuple) -> real`,
  `F(Missing)` is `Missing` (it was an `incompatible-type` error), and `F(x)`
  gives a valueless `x` the type `real` (it was `real | tuple`). A point is
  still admitted whole: `F((3, 4))` calls the handler with `(3, 4)`. A parameter
  declared `broadcastable<T>` reads `T` the same way: with
  `(broadcastable<real | quantity>) -> real`, `F(x)` gives `x` the type `real`
  (it was `quantity | real`), as a name at `Abs` gets `complex | infinity`. A
  transparent alias of such a union reads as the union written out.

### Performance

- **`Gamma` and `GammaLn` at high precision take 10 to 22 % less time.** `Gamma`
  divides by the product of its upward shift instead of subtracting its
  logarithm, and `ln(2π)/2` is kept for the current precision. `Gamma(3.37)` at
  200 digits: 0.062 ms before, 0.048 ms now; at 1000 digits: 1.19 ms before,
  1.03 ms now.

## 0.216.0 _2026-12-10_

### New Features

- **Epsil editor: a library name found by what it does, common names first,
  inferred types and LaTeX commands** (CE-1664). `epsilCompletions()` finds a
  standard-library name by a keyword of its definition or a word of its
  description, after the name matches: `adjoint` gives `adjugateMatrix` and
  `conjugateTranspose`, `rref` gives `rowReduce`, `antid` gives `integrate`.
  Such an item has the new field `matchedTerm`, the word it matched, by which an
  editor that filters the items itself keeps it (the VS Code extension sets it
  as `filterText`). In one rank, the library names that Tycho's notebooks use
  most come first: `let a = s` lists `sin`, `sqrt` and `sum` before `sec`, which
  came first by label before. In a `$…$` LaTeX island, `$\fr` gives the LaTeX
  commands that the engine's parser reads (`\frac`), as items of the new kind
  `"latex-command"`; a host that maps each kind must add it. The new function
  `epsilInlayHints(ce, source)` gives the types of the `let` and `const`
  declarations that write none (`const another = 5` is `integer`), and the VS
  Code extension shows them as inlay hints. A value made by a call of a library
  function written with its Epsil spelling (`let r = sqrt(2)`) now has the
  result type of the function, as one written with its MathJSON name had.

- **New collection handlers `asyncIterator`, `atAsync` and `containsAsync`**: a
  collection operator that the host declares with `ce.declare()` can give its
  elements asynchronously, and `evaluateAsync()` reads it with them. With `S`
  declared with an `asyncIterator` that fetches each element, `Sum(S())` awaits
  the fetches, and `First(S())` calls `next()` once and then `return()`. A
  symbol declared with collection handlers is read synchronously; without
  `atAsync`, a read by position walks the iterator from the start.

- **The parse option `plusMinus: 'branches'` reads `p \pm q` as the two values
  `p − q` and `p + q`** (CE-2402). By default `\pm` is a value with an
  uncertainty: `x=\frac{-b\pm\sqrt{b^2-4c}}{2}` is
  `["Equal", "x", ["Divide", ["Measurement", ["Negate", "b"], …], 2]]`. With
  `ce.parse(latex, { plusMinus: 'branches' })` it is
  `["Equal", "x", ["Divide", ["PlusMinus", ["Negate", "b"], …], 2]]`, and
  `3 \pm 2` evaluates to the tuple `(1, 5)`. The option applies to every
  spelling of `±` and `∓`, also with no left operand: `\pm 2` is
  `["PlusMinus", 0, 2]`. `3 \mp 2` is `["Negate", ["PlusMinus", -3, 2]]`, the
  tuple `(5, 1)`, so that the upper signs of `±` and `∓` in one formula go
  together. A term added after the sign goes to the left operand, so that the
  expression has a value: `y = \pm\sqrt{x} + 1` is
  `["Equal", "y", ["PlusMinus", 1, ["Sqrt", "x"]]]`.

- **`Integrate` of `Boole(condition)` times a polynomial over a box is exact**
  (#703, contributed by [enumeratio](https://github.com/enumeratio)). The region
  is reduced to iterated bounds by a cylindrical decomposition of polynomial
  inequalities of degree at most 2 in the inner variable, joined by `And`, `Or`
  and `Not`, and each piece is integrated in closed form. The area of two
  overlapping discs,
  `Integrate(Boole(x^2 + y^2 < 1 && (x - 1)^2 + y^2 < 2), x, y)` over the plane,
  is `π - 1`, and their union is `1 + 2π`; the annulus
  `∫∫ x^2 Boole(1 < x^2 + y^2 < 2)` is `3π/4`; the length of `x^2 < 2` is `2√2`.
  They were left unevaluated, and `.N()` gave a quadrature estimate with an
  error bar. A radicand of degree 2 gives `π` and `arcsin`, and a hyperbola
  gives a logarithm. The nested form that `\int\int` parses to is the same
  integral, and a decimal literal in the integrand or a bound gives a float. A
  reversed range is the negated integral over the swapped one, and two curves
  that share a factor in `y` are cut where their other curves cross. A region
  outside the class stays unevaluated, and no part of it is answered alone: an
  inner degree above 2, an inner coefficient that depends on `x`, an equality, a
  condition that is not a polynomial, a critical polynomial with an irreducible
  factor of degree above 2, a region that reaches infinity, an integrand whose
  expansion exceeds the work budget. Compiled code is as before: an integral of
  a `Boole` does not compile.

### Improvements

- **The limit of a product with a factor `Gamma(σ + i·y)`** (CE-148, #396).
  `Limit` at `±∞` of such a product is `0` when `σ` is a real constant, `y` goes
  to `±∞`, and the other factors grow more slowly than `e^(π|y|/2)`:
  `|Γ(σ + i·y)|` is about `√(2π)·|y|^(σ−1/2)·e^(−π|y|/2)` (DLMF 5.11.9).
  `Limit(t ↦ t·Gamma(2 + i·t), ∞)` was unevaluated and is now `0`. A limit that
  this bound does not decide stays unevaluated.

- **Contour integrals of `h(z)/(a·zⁿ + b)`** (CE-153, #410).
  `ce.contourIntegrate()` integrates such an integrand, with `h` a polynomial,
  on a circle, a polygon or a rectangle. On a circle that encloses all the roots
  of the denominator or none of them, the sum of the residues comes from the
  coefficients of `h`: `z/(z⁷ − 1)` on `|z| = 2` gave `unsupported` after about
  4 s and is now `0`; `z⁴/(z⁵ + 3)` is `2πi`; and `1/(z³ − 2)` is `0`, where it
  was a sum of radicals equal to `0`. On any other of these contours, each pole
  is placed inside or outside from certified numeric enclosures, and the value
  is the sum of the residues at the poles inside: `z/(z⁷ − 1)` on
  `|z − 1/2| = 1` is `2πi(1/7 + e^(4iπ/7)/7 + e^(10iπ/7)/7)`, in under 0.2 s,
  where it was `unsupported` after about 4 s. A pole on the contour gives
  `pole-on-contour`, also for `n = 20`, which reached the 30 s limit before. The
  poles are listed in the form `|c|^(1/n)·e^(iθ)`.

- **Definite integrals of `Abs(u)` and `Sign(u)` with a symbolic bound or
  parameter** (CE-158, #352). With `u` linear in the variable, the integral has
  a value when the bounds do not tell where `u` changes sign:
  `\int_2^a |x|\cos x\,dx` is
  `\sin(a)|a| + \cos(a)\operatorname{sgn}(a) - \operatorname{sgn}(a) + 1 - 2\sin 2 - \cos 2`,
  the value for every real `a`, and `\int_0^1 |x-c|\cos x\,dx` has a value for
  every real `c`. With `ce.assume(a > 0)` the first is
  `a\sin a + \cos a - 2\sin 2 - \cos 2`. These integrals stayed unevaluated.

- **Integrals to infinity of a product of sines and cosines with several
  frequencies** (CE-186, #405). The integrand is written as a sum of terms of
  one frequency, each integrated on its own. `∫₀^∞ sin t·cos(√2·t)/t dt` was
  `NaN` and is now `0 ± 2.4e-12`; `∫₀^∞ sin t·cos(√3·t)/√t dt` is
  `-0.3532908070104 ± 2.8e-12`. From a lower bound far from 0,
  `∫_{1000}^∞ sin t·cos 3t/t dt`, `∫_{100}^∞ sin t·(2 + cos t)/t dt` and
  `∫_{1000}^∞ (sin t + sin 2t)/t dt` were `NaN` and have a value. An integral
  that no method finds stays `NaN`; it is never estimated by sampling. Compiled
  code still gives `NaN` for these integrals (CE-2670).

- **Epsil hover and inlay hints: the type of a variable computed from other
  values** (CE-2656). `epsilHover()` gave the type of a `let` or `const` with no
  type annotation only when its value was a literal (`let q = 5` is a `number`).
  A top-level declaration with any other value now has the type that the static
  check infers: with `const t = 54`, `let q = t + 1` is a `number` and
  `const r = t + 1` an `integer`, at the declaration and at each use. A variable
  declared in a function body still has no type unless its declaration writes
  one or a literal value. `epsilInlayHints()` gives the same type for a
  top-level declaration, so more declarations have a hint (`let q = t + 1`,
  `let z = f(2)` with `f` a function of the source, `let w = sin([1, 2])` as
  `list<number>`), and a `const` whose value is a call has the type of the call,
  not the declared result type of the function (`const m = length([1, 2])` is
  `integer`, not `infinity | integer`).

- **`ce.assume()` accepts a disjunction, and `ce.verify()` reads it** (CE-131).
  `ce.assume(["Or", ["NotEqual", "x", 0], ["NotEqual", "y", 0]])` returned
  `"not-a-predicate"`; it now returns `"ok"`, and `ce.verify(...)` of the same
  disjunction, or of one with more disjuncts, gives `true`. A disjunct that the
  other assumptions make false is left out: after `ce.assume("a > 0")` and
  `ce.assume("a < 0 \\lor b > 0")`, `ce.verify("b > 0")` gives `true`. A
  disjunction gives no bound, sign or type to its symbols. 80 more guards of the
  Fungrim identities are now proven from their assumptions.

- **More integer and string operators compile to JavaScript.** `IntegerDigits`,
  `FromDigits`, `DigitSum`, `Divisors`, `PrimeFactors`, `Sigma0`, `IsOdd`,
  `IsEven`, `PowerMod`, `IntegerString`, `NumberFrom`, `StringSplit` and
  `UnicodeScalars` compiled only through the interpreter fallback, and now
  compile: `compile(ce.parse("\\operatorname{IntegerDigits}(n)"))` gives
  `[1, 2, 3, 4]` at `n = 1234`, and `StringSplit(s, ",")` gives
  `["a", "b", "", "c"]` at `s = "a,b,,c"`. An operand that is not a safe integer
  (beyond ±2^53) throws a `RangeError`, as for `Totient`; a literal operand out
  of the domain (`Divisors(0)`, `IntegerString(5, 37)`, `NumberFrom("abc")`)
  declines. `NumberFrom` gives the double of the numeral, where the interpreter
  keeps an exact integer or decimal. GLSL, `interval-js` and the `bigint` mode
  decline these operators.

- **Other work can run on an engine while `executeEpsilAsync()` waits**
  (CE-314.1). A run waits for the evaluation of its statements, and for its
  debugger during a pause. The state of the run (its batch, the hooks that
  report its statements, its debug hooks, its import resolver, the seals of
  `containWrites`) stayed on the engine during the wait, so the documentation
  said to run nothing else until the promise settled: a program run during a
  pause called the debug hooks of the paused run, and a write made by other work
  during the wait of a contained run was refused. Now the engine holds that
  state only while a part of the run executes, and an evaluation, a declaration
  or a second program that runs during the wait does not see it. The same holds
  for `applyEpsilAsync()`. The program still runs in the engine's current scope,
  so other work sees a name as soon as the program defines it, and an
  `allocationLimit` of the run also counts the collections made during the wait
  by work that has no allocation limit of its own.

- **`isIdenticallyEqual()`, `checkIdentity()` and `\equiv` use the domain of the
  free variables when each one is known to be non-negative** (CE-2400). After
  `ce.assume(ce.parse('x > 0'))`, `\sqrt{x^2}` against `x` and `|x|` against `x`
  are `true` (`'identical'`), and, with `y > 0` too, so is `\ln(xy)` against
  `\ln x + \ln y`. They were `undefined`, because the two sides differ at a
  negative `x`. A type such as `real<0..>` is a domain too. When the two sides
  differ at a sample point, they are sampled again at non-negative points that
  are in the type of each variable and at which each assumption about the
  variables is `True`; agreement at 20 or more of these points gives a `true` of
  the same strength as the sampling on the whole line. A domain that is not
  known to be non-negative (`x \ne 0`, `x > -1`, `x > y`) stays `undefined`. The
  random points are in [0, 1000], so a domain that holds few of them
  (`real<0..2>`, `0 < x < 1`, `x > 2000`) stays `undefined` too. With `x > 0`,
  `\ln((x-1)^3)` against `3\ln(x-1)` stays `undefined`: the two differ at
  `x = 1/2`.

- **`Solve` solves the Lambert forms `p(x)·b^q(x) = c` with `LambertW`** (#684,
  contributed by [enumeratio](https://github.com/enumeratio)). `x·e^x = 2` was
  unevaluated; for an unknown declared `real` it is now `[LambertW(2)]`,
  `x·e^{3x} = 1` gives `[LambertW(3)/3]` and `(x + 1)·e^{2x + 2} = 3` gives
  `[LambertW(6)/2 − 1]`. When the argument `z` of `W` is in `(-1/e, 0)` there
  are two real roots, the principal branch and `W₋₁`: `x·e^x = -1/5` gives
  `[LambertW(-1/5), LambertW(-1/5, -1)]`, and `-0.2` in its place gives the two
  floats `-0.259…` and `-2.543…`. At `z = -1/e` the one root is `-1`, and below
  it the list is empty. `p` can be `a·x^m` with `q = g·x^n + d` and `m` a
  divisor of `n`: `5 = x·2^{x²}` gives `[√(LambertW(50 ln 2)/(2 ln 2))]`, the
  one real root, and `x²·e^{x²} = 1` gives `±√LambertW(1)`. For an unknown with
  no type, the roots are complex and a linear `q` gives the whole family:
  `x·e^x = 2` is `[LambertW(2, k)]` for an integer `k`, also for a symbolic
  right side (`LambertW(a, k)`); the forms with `x^n`, `n > 1`, are not given
  there. A symbolic coefficient that divides the roots must be known to be
  nonzero: `x·e^{ax} = 2` gives `[LambertW(2a, k)/a]` with `a` declared
  `real<1..>` or an assumption `a ≠ 0`, and stays unevaluated otherwise (at
  `a = 0` it is `x = 2`). For a real unknown, `Solve` declines when a parameter
  is in the equation, as the number of real roots depends on its value, and when
  the equation has another form (`x²·e^{x³} = 1`, `x·e^x + x = 1`). An exact
  right side gives exact `LambertW` roots, a float gives floats, and
  `evaluate()` and `.N()` give the same roots.

- **The arguments that a `lazy` host operator reads from an Epsil `hold`
  function are now a documented contract.** In
  `hold function plot(...args) { Draw(args) }`, a `Draw` declared `lazy: true`
  reads `operand.canonical.value`: for a rest parameter, a `Tuple` of the
  arguments as written (`plot(histogram(rolls, 1), 5)` gives
  `["Tuple", ["Histogram", "rolls", 1], 5]`), each item evaluated with the
  caller's names. The `lazy` flag of `OperatorDefinition`, the "Hold functions"
  section of the Epsil guide and the card for AI agents describe it. The
  behavior is unchanged.

- **New option `elementLimit` of `executeEpsil()` and `executeEpsilAsync()`**
  (CE-2300). After each top-level statement, the run counts the elements of the
  value of each top-level name that the statement writes, over nested lists and
  tuples (`[(1, 2), (3, 4)]` has 6 elements). Over the limit, the statement gets
  the error value `["Error", message, "element-limit"]` and the statements after
  it do not run. So `let L = [1, 2, 3, 4, 5, 6]` followed by `L = [1]` now stops
  at the first statement with a limit of 5; a host that checked only the final
  values let it pass. In the `compile` mode, the check counts the arrays of
  compiled code with no conversion, and does not make the run slower as an
  `onStatement` hook does.

- **`Solve` solves a polynomial in `u = x^a` for a symbolic or irrational
  exponent `a`** (#684, contributed by
  [enumeratio](https://github.com/enumeratio)). `x^{2a} - 3x^a + 2 = 0` was
  unevaluated; it is now `[2^(1/a), 1]` (`u = x^a`, `(u - 1)(u - 2) = 0`,
  `x = u^(1/a)`), and `x^{2π} - x^π - 1 = 0` gives `[(1/2 + √5/2)^(1/π)]`. The
  exponent must be real (a symbol with no declared type is real). A root `u`
  that is not positive is given only when `|a| ≥ 1` is known from the type or
  the assumptions of `a`, because `(u^(1/a))^a = u` can fail for `|a| < 1` (at
  `a = 1/2`, `u = -1` gives `x = 1`, which is not a root): with `a` declared
  `real<1..>`, `x^{2a} + 2x^a + 1 = 0` gives `[(-1)^(1/a)]`, and with no type it
  stays unevaluated. A symbolic coefficient is kept: with `a` declared
  `real<1..>`, `x^{2a} + b·x^a + 1 = 0` gives the two roots of the quadratic in
  `u`, each to the power `1/a`. For an exponent that is not rational (a symbol,
  or a constant such as `π`), the roots are the principal values of `u^(1/a)`:
  the other complex roots of `x^a = u` are not given. `Solve` declines, as
  before, when the exponents are not rational multiples of one exponent
  (`x^a + x`, `x^a + x^{a+1}`), when `x = 0` can be a root (`x^{2a} - x^a`), or
  when a root does not satisfy the equation at values of the parameters with
  `|a| ≥ 1`. `evaluate()` and `.N()` give the same roots. Rational exponents
  (`x^{1/3}`) and the substitution `u = e^x` are as before.

### Behavior Changes

- **`Solve` of one power `x^n = k` with an exponent that is not a number gives
  `k^(1/n)` only when it is a root** (CE-2678). The principal value `k^(1/n)` is
  a root for every real `n` when `k` is positive, and for any `k` when
  `|n| ≥ 1`; otherwise `Solve` stays unevaluated, as for a polynomial in `x^a`.
  With `b ≥ 1` and `c ≤ -1` assumed, `x^{b+c} + 1 = 0` gave
  `[(-1)^(1/(b + c))]`, which at `b = 2`, `c = -3/2` is `x = 1`, not a root; it
  now stays unevaluated. `x^{b+c} - 2 = 0` still gives `[2^(1/(b + c))]`,
  `x^π + 1 = 0` gives `[(-1)^(1/π)]`, and `x^{1/π} + 1 = 0` stays unevaluated.

- **`Factor` factors a polynomial in several unknowns into irreducible factors**
  (CE-2054). The polynomial is split into the factors common to its coefficients
  in each unknown and into its repeated factors, and each of these factors is
  then split into factors irreducible over the rationals by a Kronecker
  substitution, each candidate factor checked by an exact division.
  `Factor(x^2 y + 2 x y + x + 2)` gave the input; it now gives
  `(x + 2)(x y + 1)`. `Factor` of the expanded form of
  `(2x^2 + y)(x^3 + y)^2(1 + x)` now gives that product, and
  `Factor(x^2 + 2xy + y^2 + 3x + 3y + 2)` gives `(x + y + 1)(x + y + 2)`. The
  substitution makes a polynomial in one unknown of degree
  `(d_1 + 1)(d_2 + 1)...(d_n + 1) - 1`, where `d_i` is the degree of the factor
  in its i-th unknown. A factor is kept as it is when its substitution has a
  degree over 512, when the factoring needs more than 40 million arithmetic
  steps in all, or when its substitution has a degree over 128 and, once the
  factors t, t - 1 and t + 1 are taken out, is not square-free modulo a small
  prime. The expanded form of `(x^6 + y^6 + z^6 + xyz)(x^4y^4 - z^4 + 3)`
  (degree 1330) stays expanded, and the expanded form of
  `(x^4y^3z^2 + x + y + z)(x^3 + y^4z^3 + 2)` (degree 383) is factored.

- **A subscripted name such as `x_1 := 5` or `m_e := 9.11 \times 10^{-31}` now
  defines that name** (CE-2640). These assignments gave `Nothing` and defined
  nothing, so `x_1 + 1` stayed `x_1 + 1`; `x_i := 3` threw an exception
  (CE-2646). What `b_s := v` means now depends on the base `b` in the scope of
  the assignment:
  - When `b` is not a list, a function or a sequence of that scope (an enclosing
    scope and the library do not count), `b_s` is a name: the assignment gives
    its value, `x_1 + 1` gives `6`, `m_e := 5` leaves `m` unchanged, and
    `N_0 := 100` defines `N_0`. When the subscript is a symbol that the value
    uses, the assignment defines a function or a sequence, as before:
    `f_n := 2n + 1`, `F_n := F_{n-1} + F_{n-2}`. The constants `e` and `i` in
    the value do not count: `m_e := e^2` defines `m_e`.
  - A recurrence makes the names `F_0`, `F_1`, … of its scope its base cases, so
    `F_0 := 0`, `F_1 := 1`, `F_n := F_{n-1} + F_{n-2}` gives `F_{10} = 55`, in
    this order or with the recurrence first. A base case assigned to a complete
    sequence now changes its terms.
  - When `f` is a function of the scope that has a definition (`f(x) := x^2`,
    not only `ce.declare('f', 'function')`), `f_3` reads `f(3)` (it was the
    symbol `f_3`), also in `\sum_{n=1}^{3} f_n`, and `f_3 := 7` is the new error
    `assignment-to-function-value`; `f_n := 3n` still redefines `f`. A name
    `f_3` that is already declared or assigned keeps its meaning, and
    `f_1(x) := 3x` still defines the function `f_1`. In a binder position (a
    parameter, as in `(a, f_0) \mapsto f_0 + a` or `g(f_0) := f_0 + 1`, a sum or
    integral index, a set-builder or quantifier variable), `f_0` is the name
    `f_0`, not the call `f(0)`. In the same way, a name `m_1` assigned in a
    block wins over a list or a sequence `m` of an enclosing scope.
  - A function literal on the right follows the same rules:
    `l_P := (P) \mapsto P^2` defines the function `l_P`, where it was the error
    `ambiguous-assignment`.
  - A subscript that makes no valid name, `T_{1/2} := 3`, is the new error
    `invalid-subscripted-name`; write a text subscript, `T_{\text{half}}`.
  - A library function command as a subscript is its text: `v_{\max}` is the
    name `v_max`, as `v_{\text{max}}` is (it was `v_Max`).

- **An assignment to `a_{2n}` when `a` is a sequence is an error** (CE-2658).
  With `a_0 := 0` and `a_n := a_{n-1} + 1`, the assignment `a_{2n} := 5` gave
  `5` and defined no term. It is now the new error `invalid-sequence-subscript`,
  for every expression of the index on the left other than `n + k` or `n - k`
  with `k` an integer: define the sequence for the index, as in `a_n := …`.

- **A field read on a tuple whose elements have no names is an `unknown-field`
  error** (CE-2638). `["Field", ["Tuple", 3, 4], "'x'"]`, in Epsil
  `let p = (3, 4); p.x`, gave the error `incompatible-type` with "expected
  `dictionary | object | record | tuple`, got `tuple<integer, integer>`", which
  said that a tuple was expected and a tuple was given. Now it gives
  `["ErrorCode", "'unknown-field'", "'x'"]`, "`x` is not a field". The
  `unknown-field` error of a named tuple now has a third operand, the names of
  its elements, as for an object: with `type P = tuple<x: integer, y: integer>`,
  `P(3, 4).z` gives `["ErrorCode", "'unknown-field'", "'z'", "'x, y'"]`, "`z` is
  not a field; the fields are `x`, `y`".

- **A variable of a program or a block has no value until its `let` or `const`
  runs** (CE-1007). These inputs give a different result:
  - a read of a variable whose declaration was refused or did not run is the
    error `read-before-initialization`. After `let a = c^2; let c = 2` (the
    static error `read-before-declaration`), `[a, c]` gave `a` as the symbol
    `a`;
  - an element of a pattern declaration that names an earlier target of the same
    pattern reads the name around the declaration, as the initializer of every
    declaration does: `let (t, w) = (1, t); w` gave `1`, and gives the symbol
    `t`;
  - a function literal that the initializer calls, and that reads the declared
    name when no scope around the declaration has that name, reads the variable,
    which has no value yet: `do { let n = Map((v) => v + n, [1, 2]); n }` gave
    `[n + 1, n + 2]`, and gives `read-before-initialization` for `n`. With an
    `n` around the block, the literal reads that `n`, as before.

- **`Expand`, `Factor`, `Together` and the other expression transformers refuse
  an absent argument** (CE-70), as the other operators refuse it at a `value`
  parameter. `Expand(At(["a", "b"], 5))` gave `At(["a", "b"], 5)` and
  `TrigExpand(Missing)` gave `Missing`; each is now the error
  `incompatible-type` that names the operator and the position of the argument.
  The same applies to `ExpandAll`, `PiecewiseExpand`, `Distribute`, `Cancel`,
  `PartialFraction`, `Apart`, `TrigToExp` and `TrigReduce`, and to both
  expression arguments of `Factor`. An argument is absent when its type is
  `missing` after the values of its symbols are read; the argument is not
  evaluated for this test. An element out of range of a list of numbers is not
  refused: its value is `NaN`, which is data, and `Expand(At([1, 2], 5))` still
  gives `At([1, 2], 5)`.

- **`\vec{AB}` is the vector from `A` to `B`, `["OverVector", "A", "B"]`**
  (CE-305). It was `["OverVector", ["Multiply", "A", "B"]]`, a vector over the
  product of `A` and `B`. A run of symbols in the argument of `\vec`,
  `\overrightarrow`, `\overleftarrow` and `\overleftrightarrow` gives one
  operand for each symbol, as `\widehat{ABC}` gives `["Arc", "A", "B", "C"]`.
  Only symbols spread: `\vec{2x}` is still
  `["OverVector", ["Multiply", 2, "x"]]`, and `\vec{x}` is
  `["OverVector", "x"]`. `["OverVector", ["Multiply", "a", "b"]]` now serializes
  as `\vec{(ab)}`.

- **Scripts on the left of a base are the new inert operator `Prescript`**
  (CE-305). `{}^{14}_{6}C` is `["Prescript", "C", 6, 14]` (it was
  `["Superscript", ["Error", "missing"], 14]`), and `{}_nC_k` is
  `["Prescript", "C_k", "n", "Nothing"]` (it was the product
  `["Multiply", "C_k", "_", "n"]`). A missing script is `Nothing`. The base
  keeps its own scripts: `_p^qx_r^s` is
  `["Prescript", ["Power", "x_r", "s"], "p", "q"]`. `Prescript` is not
  evaluated, and serializes as `{{}_{6}^{14}C}`. The scripts start the input or
  a group, or follow an opening bracket, a separator (`,`, `;`, `&`, `\\`) or
  `{}`: after an operator they are scripts of the operator (`M\otimes_R N` is
  unchanged), so write `a+{}_nC_k`. A `_` with no base after its script
  (`_1 + x`) keeps its reading as the symbol `_`, and after an operand, `{}_n`
  is still a subscript of that operand (`a{}_nx` is `a_n x`).

- **`ce.declare(…, { extend: true })` refuses an `addSignature` that takes a
  list whole where an overload declares `broadcastable<T>`** (CE-2596). With `H`
  declared `(list<number>) -> number`, the extension
  `{ addSignature: '(broadcastable<number>, string) -> number' }` was accepted,
  and `H([5, 7], 'a')` gave the list whole to the handler instead of
  `[H(5, 'a'), H(7, 'a')]`. Such an extension now throws, and the old definition
  stays. The same holds when two overloads declare different element types at
  that position, and when the overloads have different result types.

- **`PlusMinus(p, q)` is written `p\pm q`** (CE-2402). It was written
  `\operatorname{PlusMinus}(p, q)`. The default parse reads `p\pm q` as
  `["Measurement", p, q]`: parse it with the option `plusMinus: 'branches'` to
  read it back as `PlusMinus`.

- **The canonical form of `PlusMinus(p, q)` keeps `q` as written** (CE-2402). It
  replaced `q` by `|q|`. `PlusMinus(p, q)` is now the tuple `(p − q, p + q)` for
  every `q`: `["PlusMinus", 5, -3]` stays `PlusMinus(5, -3)` and evaluates to
  `(8, 2)`; it was `(2, 8)`. Two signs in one formula then pair their values in
  order also when a symbolic `q` is negative:
  `\sin(a\pm b) - (\sin a\cos b\pm\cos a\sin b)` is `(0, 0)` for every `a` and
  `b`.

- **`ReplaceAll` reads a variable that holds the expression or the rules**
  (CE-2058). An argument, or a member of a list of rules, that is a variable
  with a value (a `let` or a `const` of Epsil, or a value that the host
  assigned) now reads as its value:
  `let e = x + f(x); replaceAll(e, Rule(x, 5))` gave `x + f(x)` and now gives
  `5 + f(5)`, and `let r1 = Rule(f(_x), _x^2); replaceAll(f(3), r1)` stayed
  unevaluated and now gives `9`. A symbol with no value, a mathematical constant
  such as `Pi` and the name of a function stay the symbol. A target that is a
  variable with a value is replaced in its value, not as a name:
  `let x = 2; replaceAll(x, Rule(x, 5))` gave `5` and now gives `2`.

- **`StringJoin` joins a list; a string, a set or a tuple is an
  `incompatible-type` error.** The signature is now
  `(list<string | character>, separator: (string | character)?) -> string`. A
  string subject meant its characters, so `StringJoin("ab", "cd")`, the old
  variadic form, silently gave `"acdb"`; it is now an error. A set has no order,
  so joining it gave an order that the user did not write (`Set("b", "a", "c")`
  joined as `"c-b-a"`). To migrate: `StringJoin(Characters(s), sep)` for the
  characters of `s` with a separator (`StringJoin("abc", "-")` was `"a-b-c"`),
  `Join(a, b)` or `"\(a)\(b)"` to concatenate,
  `StringJoin(Sort(ListFrom(s)), sep)` for a set `s` in sorted order, and
  `StringJoin(ListFrom(t), sep)` for a tuple `t`. A symbol of a wider declared
  type that holds a string, a set or a tuple gives the error when the call is
  evaluated.
- **`evaluateAsync()` with no `materialization` option lists a small lazy view
  that applies a function** (CE-111.4). When the result is a `Map`, `Filter`,
  `Tabulate` or another view that applies a function when it is read, or a view
  over one, and it has at most 100 elements, the result is now a `List` (a `Set`
  or a `Dictionary` for a view of that kind), with the elements computed on the
  asynchronous route. This applies to a view that applies no operator that has
  only an `evaluateAsync` handler, and to a view that computes its elements with
  such an operator awaited (in this release, a `Map`, a `Filter`, a `Tabulate`,
  a `Scan`, a `TakeWhile`, a `DropWhile` or a `ChunkBy` view, and a view over a
  source such as `Take`, `Reverse` or `Join`; see the entry on these views).
  With `AsyncOnly` an operator that has only an `evaluateAsync` handler and
  returns `x + 5`, `Map(AsyncOnly, [1, 2]).evaluateAsync()` gave the view, which
  printed `[AsyncOnly(1), AsyncOnly(2)]`; it now gives the list `[6, 7]`. A view
  that applies no such operator is listed too: `Map(y ↦ y + 1, [1, 2])` gives
  the list `[2, 3]`. A view whose elements are still computed synchronously (see
  the entry on `Filter` and `Tabulate` under Resolved Issues), or a view over
  one, stays a view: with `above8` the predicate `y ↦ AsyncOnly(y) > 8`,
  `Reverse(Filter(Range(1, 5), above8))` is a view. A view that is an element of
  a tuple, a list or a set result is listed the same way:
  `Tuple(Map(AsyncOnly, [1, 2]), 3)` gives `([6, 7], 3)`. The value of a symbol
  is listed the same way: with `v` assigned `Map(AsyncOnly, [1, 2])`,
  `v.evaluateAsync()` gives `[6, 7]`. Only the result is listed, not an operand:
  `Take(Map(f, Range(1, 100)), 1)` gives a list of one element and applies `f`
  once. A view with more than 100 elements, or with no known bound, stays a
  view, and a view whose value is a string is not listed (see the entry on the
  readers of such a view); `materialization: false` keeps the view. `evaluate()`
  is unchanged.

- **Two readers of one lazy view under `evaluateAsync()` see the same random
  draws, also when the view awaits an operator that has only an `evaluateAsync`
  handler.** With `AsyncPure` such an operator, declared `pure: true`, and `v`
  assigned `Map(u ↦ Random() + AsyncPure(u), [1, 2])`, two evaluations of
  `Sum(v)` with `evaluateAsync()`, or `List(Sum(v), Sum(v))`, drew new numbers
  for each read; they now give the same sum, and `At(v, 1)` and `Max(v)` read
  the same elements. The view keeps the elements of its last complete
  asynchronous read, as it already kept those of a synchronous read. The two
  routes keep separate elements: `Sum(v).evaluate()` gives held calls
  `r + AsyncPure(1) + …` with draws of its own. The elements are not kept when
  the read was cut short (an abort, a reader such as `Any` that stops early),
  when the view calls host code that does not state its purity, or when, while
  the read waited for an operator, the state of the engine changed (another
  evaluation assigned a value, made an assumption or read a field of an object):
  the next read then computes the elements again. An engine that has made a
  mutable object keeps no such elements. A view that applies no such operator is
  unchanged: it reads the same elements on both routes.

- **`EllipticPi(n, φ, m)` takes the side `+ i0⁺` of its branch cut when
  `1 − n·sin²φ` has a negative real part and an imaginary part smaller than
  about `8ε·(|Re n·Im sin²φ| + |Im n|·|sin²φ|)`** (CE-2396). Such an imaginary
  part is taken as rounding noise. A true imaginary part this small now gives
  the value of the other side: `EllipticPi(i, π/4 − 20i, 0.5)` was
  `2.0871369 − 0.4336100i` and is now `−0.3790189 − 0.8338120i`.

- **The option `allocationLimit` of `executeEpsil()` and `executeEpsilAsync()`
  counts the elements of a lazy `join`, and requires the `interpret` mode**
  (CE-2490). Past `maxCollectionSize` elements, a `join` (and a list literal
  with a spread, `[...xs, ...xs]`) keeps its operands in a lazy view and copies
  nothing, so the views of `let xs = [1]` and then
  `for i in 1..22 { xs = join(xs, xs) }` stand for 4,194,304 elements, and the
  limit did not count them: the first reader that listed them could exhaust the
  memory of the host. Such a view now counts its elements as if it copied them,
  and with `{ allocationLimit: 1_000_000 }` that program ends with the error
  value `["Error", message, "allocation-limit"]`. Compiled code does not count
  what it makes, so the option with the `compile` or `compile-only` mode now
  throws an `Error`; a limit of `Infinity` is accepted in each mode.

### Resolved Issues

- **With `diagnostics: true`, an undeclared name on the left of a set operator
  is reported** (CE-2660). `ce.parse("y \\subset x", { diagnostics: true })`
  reported the `undeclared-symbol` diagnostic of `x` only; it now reports `y`
  too. The set operators that check whether their left operand is a bracket pair
  to read as an interval (`\subset`, `\ni`, `\cup`, …) lost the diagnostics of
  that operand: `y + 1 \ni x`, `[0, y] \ni x` and `[0, y] \cup A` now report
  `y`. The parsed expressions do not change.

- **An assumption on the modulus of a complex expression no longer makes its
  unknown real** (CE-2662). After `ce.assume()` of `|z + 1| < 1`, the engine
  read `z` as a real number: `Im(z) < 0` evaluated to `False`, although
  `z = -1 - i/2` satisfies the assumption, and `Re(z)` was reduced to `z`. An
  inequality with `Abs`, `Real`, `Imaginary` or `Argument` of an expression that
  is not a symbol now proves nothing about the type of its unknown, as one of a
  symbol already did: `Im(z) < 0` stays unevaluated. One more guard of the
  Fungrim identities (`lambertw/99ff4c`) is now proven from its assumptions.

- **`GCD` and `PolynomialGCD` find more common factors of polynomials in several
  unknowns** (CE-2054). `PolynomialGCD` of the expanded forms of
  `(x + y)^2(x y + 1)` and `(x + y)(x y + 3)` gave `1`; it now gives `x + y`.
  `GCD` of the expanded forms of `(2y + 1)(x + 1)` and `(2y + 1)(x + 2)` stayed
  unevaluated; it now gives `2y + 1`.

- **A recurrence with a shifted index on the left, such as `x_{n+1} := 2 x_n`,
  defines the sequence** (CE-2658). The left side `a_{n+k}` (`k` an integer) is
  read as `a_n`, with `n - k` for `n` in the value: `a_{n+1} := a_{n-1} + 10` is
  `a_n := a_{n-2} + 10`, so with `a_0 := 0` and `a_1 := 1`, `a_2` is `10` and
  `a_3` is `11` (they were `11` and `21`). `x_{n+1} := 2 x_n` defined nothing
  and gave no error, because the name `x_n` in the value was not read as a term
  of `x`; now with `x_0 := 1`, `x_3` is `8`. `F_{n+2} := F_{n+1} + F_n` gave no
  terms; now it defines the Fibonacci sequence. A shifted index that the value
  does not use, `g_{n+1} := 5`, is the new error `invalid-sequence-subscript`.

- **In Epsil and in a `Program`, after a `let` refused for the type of its
  value, the program reads the local, not the library constant of that name**
  (CE-2636). With `let e: integer = "a"`, a later `e + 1` of the same program
  read Euler's number and gave `1 + e`, and `e.point.x` after a refused
  `let e: record{…}` reported a field read on Euler's number. Now `e` is the
  local, which has no value: the read is the error `read-before-initialization`,
  as for a name that is not a library constant. The same applies to `i`. After
  the program, the refused `let` binds nothing, as before: a later run reads `e`
  as Euler's number.

- **With `diagnostics: true`, only the use of a set-builder variable in its
  domain is reported as undeclared** (CE-1074). In `\{x \mid x \in [0, x]\}`,
  the domain `[0, x]` reads the enclosing scope, so its `x` is free, and the
  other two are the variable. The three `x` were reported as
  `undeclared-symbol`; now only the last one is.

- **The elements of `PlusMinus(p, q)` have the types of `p - q` and `p + q`**
  (CE-2628). The type of `PlusMinus(3, 0.5)` was `tuple<integer, real>`, the
  types of the operands, so `At(PlusMinus(3, 0.5), 1)` had the type `integer`
  and `isInteger` true, but its value is 2.5. Now the type is
  `tuple<real, real>`. The declared signature of `PlusMinus` is
  `(value, value) -> tuple<value, value>`.

- **A lazy collection that reads another lazy collection is computed again after
  a store to an object field that the inner collection read** (CE-2624). With
  `w` the value of `Map(x ↦ x + k, Map(u ↦ Random() + u + Who(u).age, [1, 2]))`,
  where the pure host function `Who` returns the object `p`, `Sum(w)` kept the
  old ages after `p.age` changed, when `k` had changed after the inner
  collection was walked. Now the sum uses the new ages.

- **A dot product of an operand that holds `Nothing` gives an
  `incompatible-type` error** (CE-1101). `Dot([1, Nothing], [1, 2])` stayed
  unevaluated as `MatrixMultiply([1, Nothing], [1, 2])`. Now it gives the error
  of `Add(1, Nothing)`, `incompatible-type` with the expected type `number` and
  the actual type `nothing`, as do a point `(1, Nothing)`, a matrix or a list of
  points with a `Nothing` cell, and `MatrixMultiply`.

- **A function called before the `let` of a variable that it reads gives the
  error `read-before-initialization`** (CE-1007). In
  `let a = String(g()); let c = 2; function g() { c^2 }`, `a` was the string
  `"c^2"`: the body of `g` read `c` as a symbol with no value. Now the call
  gives `read-before-initialization` for `c`, in a program, in a `do` block and
  in a `Block` that the host evaluates, as a read of a `let` with no value
  already did. A `let` or a `const` with a value gives its variable no value
  until its statement runs. A read in the statement itself
  (`let a = c^2; let c = 2`) is still the static error
  `read-before-declaration`. The initializer of a declaration does not give this
  error: `do { let t = t + 1; t }` is still `t + 1`, and
  `let fs = [(n) => n + 1, (n) => fs[1](n)]; fs[2](3)` is still `4`. A value
  shield applies to a call: in a block that declares `let y: real` and assigns
  `y = 3`, `HoldValues(g(y), y)` with `g = x ↦ x + 0.5` gave
  `read-before-initialization` for `y`; it now gives `y + 0.5`.

- **A field read with a dot through a key that is not there has the same value
  as the read with brackets** (CE-1104). With `d` declared
  `dictionary<record{b: integer}>`, `d.zz.b` was `Missing` and `d["zz"]["b"]`
  was `NaN`. Now a read with a dot on an absent value gives the absent value of
  the field's type, as the read with brackets does: `NaN` for a numeric field or
  a color channel (`d.zz.c.r`), a point of `NaN` coordinates for a point field,
  and `Missing` for a field of another type. A coordinate of such a point
  (`d.zz.p.x`) is `NaN`; it was `Missing`, and an `incompatible-type` error
  after a read with brackets (`d["zz"]["p"].x`).

- **`evaluate({ materialization: true })` lists the lazy result of a call to a
  user function with a declared signature** (CE-2618). With `g` declared
  `(integer) -> list<number>` and assigned `k ↦ Map([1, 2], y ↦ y + k)`, `g(10)`
  gave the `Map` view, while the same call of an undeclared function, and
  `evaluateAsync({ materialization: true })`, gave the list `[11, 12]`. Now the
  call gives the list `[11, 12]` on each route.

- **`simplify()` of a divergent geometric series with no limit stays as it is**
  (CE-142). `\sum_{k=0}^{\infty} (-2)^k` simplified to `ComplexInfinity` and
  `\sum_{k=1}^{\infty} (-1)^k` to `NaN`, although the partial sums are real and
  oscillate. Now `simplify()` leaves such a sum unevaluated, as `evaluate()`
  does. The same holds for a ratio `r` with `|r| ≥ 1` other than a real `r ≥ 1`,
  such as `i` or `2i`. `\sum_{k=1}^{\infty} 2^k` is still `+∞`.

- **A protocol can have one conformance for lists of lists of strings and
  another for lists of lists of integers** (CE-306).
  `type list<list<integer>> is Sizer` after `type list<list<string>> is Sizer`
  was refused with `protocol-conformance-overlap`, because the two types share
  `[[]]`. Such a value holds no element other than empty lists, so it now counts
  as the empty list does: both conformances are accepted, and a call on `[[]]`
  is `protocol-call-ambiguous`, as a call on `[]` is.

- **A type test narrows a parameter of a union type in its branches** (CE-2604).
  With `function shape(a: real, opts: dictionary) -> real { a }`, the function
  `function f(w: real, radius: real | dictionary) -> real { if radius is dictionary { shape(w, radius) } else { w + radius } }`
  was refused with ``expected `dictionary`, got `dictionary | real` `` and was
  not defined. Now `radius` is a `dictionary` in the first branch and a `real`
  in the `else` branch, so `f` is defined and `f(1, {->}) + f(1, 2)` is `4`.
  `!(x is T)` exchanges the branches. A parameter that the body assigns, also in
  a local function, or uses as the index of a loop is not narrowed. A union
  argument with no test is still a static error.

- **A type test narrows a `const`, and a `let` that is never assigned again**
  (CE-2634), as it narrows a parameter. With the same `shape`,
  `function f(w: real, x: real | dictionary) -> real { let r = x; if r is dictionary { shape(w, r) } else { w } }`
  was refused with ``expected `dictionary`, got `dictionary | number` at `r` ``;
  now `f(1, {->})` is `1`. The same holds for
  `const g: real | dictionary = {->}; if g is dictionary { shape(1, g) } else { 0 }`
  at the top level of a program. A `let` that its block assigns anywhere, also
  in a local function, is not narrowed, and neither is a `let` at the top level
  of a program, which the host or a later statement can write.

- **A type test narrows in `&&`, `||` and `match` as it does in `if`**
  (CE-2632). With the same `shape`,
  `function f(w: real, radius: real | dictionary) -> boolean { radius is dictionary && shape(w, radius) > 0 }`
  was refused with ``expected `dictionary`, got `dictionary | real` `` and was
  not defined; now `f(1, {->})` is `True`. After `||`, the operands have the
  type of the `else` branch (`radius is real || shape(w, radius) > 0`). In a
  `match`, the body of a case `d: dictionary => shape(w, radius)` or
  `_ if radius is dictionary => …` reads `radius` as a `dictionary`, and a later
  case reads it with the types left:
  `match radius { d: dictionary => shape(w, radius); _ => w + radius }` gave an
  `incompatible-type` error when it ran, and now `f(1, {->})` is `1` and
  `f(1, 2)` is `3`.

- **A white space in the script of a signed number set does not stop it**
  (CE-2555). `\mathbb{R}_{> 0}` and `\mathbb{R}^{> 0}` gave an
  `expected-closing-delimiter` error, and `\mathbb{R} ^{>0}` too, although
  `\mathbb{R}_{>0}` and `\mathbb{R} _{>0}` are `PositiveNumbers`. A white space
  before a `^`, between a `_` or a `^` and its `{`, or inside its braces now
  does not change which LaTeX dictionary entry matches, as a white space before
  a `_` already did: `\mathbb{R}_{> 0}` and `\mathbb{R} ^ {> 0}` are
  `PositiveNumbers` and `\mathbb{N} ^{\geq 1}` is `PositiveIntegers`, as without
  the spaces.

- **A method that takes a function accepts a function literal with no parameter
  type and a library function** (CE-1965). With a protocol member
  `function eased(self: Self, ease: (real) -> real) -> Self`,
  `u.eased((t) => t + 1)` and `u.eased(cos)` gave the error
  ``expected `(real) -> real`, got `(t: unknown) -> number` ``. The arguments of
  a member call are now checked as the arguments of a function call: a function
  is accepted when it is compatible with the parameter type, and a function with
  too many parameters gets the `callback-arity` error.

- **An infinite multiple of a sum is kept whole** (CE-2602). The product of `−∞`
  and `x + 1` was distributed to `−∞·x − ∞`, so adding `+∞` gave `NaN`, although
  the value is `+∞` for each `x < −1`. Now
  `ce.expr(['Add', 'x', 1]).mul(ce.NegativeInfinity)` is `−∞·(x + 1)`, and its
  sum with `+∞` stays `−∞·(x + 1) + ∞`. A finite factor is still distributed:
  `2·(x + 1)` from `mul()` is `2x + 2`.

- **`simplify()` of a quotient in two unknowns is fast again**
  ([#705](https://github.com/cortex-js/compute-engine/issues/705), CE-2630).
  Since 0.212.0, `\frac{3xy^2+6+2x}{9x+3x^2}` took about 30 s to simplify (50 ms
  in 0.211.0); it now takes under 100 ms, with the same result
  `\frac{3xy^2+2x+6}{3(x^2+3x)}`. `Together` of
  `\frac{xy^2}{x^2+3x}+\frac{2x}{3(x^2+3x)}+\frac{2}{x^2+3x}` now cancels the
  whole common factor: its result is `\frac{3xy^2+2x+6}{3(x^2+3x)}`, not a
  quotient with a denominator of degree 4.

- **`Histogram` and `BinCounts` with a number of bins count the largest value**
  (CE-2616). The last bin edge was a rounded sum that could fall below the
  largest value, so that value was in no bin. Now `BinCounts` of 20 values from
  2.4 to 15.2 with 5 bins is `[7, 7, 3, 1, 2]`, not `[7, 7, 3, 1, 1]`.

- **A substitution keeps the target of an assignment** (CE-1029). `subs()`
  replaced the target of an `Assign` with its replacement, which is not a valid
  target: `["If", ["Greater", "z", 0], ["Assign", "z", 5], 0]` with `z` replaced
  by `7` gave an `incompatible-type` error in place of the assignment. It now
  gives `["If", ["Greater", 7, 0], ["Assign", "z", 5], 0]`. A replacement that
  is the name of a variable still renames the target, and a wildcard target
  (`_x`) of a rule is still replaced.

- **The derivative of a call of `Expand`, `Simplify`, `Factor` or another
  expression transformer is computed** (CE-1640). `D` differentiates the
  transformed expression:
  `["D", ["Expand", ["Power", ["Add", "x", 1], 2]], "x"]` was returned
  unevaluated and is now `2x + 2`. The variable of differentiation stays a
  symbol when it has a value, as in `Integrate` and `Limit`.

- **A loop that writes the elements of a variable that holds a long range no
  longer ends with the error "Maximum call stack size exceeded"** (CE-1832).
  With `let xs: list<integer> = 1..20000`, the loop
  `for k in 1..3000 { xs[k] = 0 }` gave this error. A range with more than
  `maxCollectionSize` elements is not listed, so each write was one more view
  over the last one, and a read went through every view. Now, after 32 writes,
  the writes over a range of integers go into one `Join` of ranges and of lists:
  each write lists the 64 elements of the range around its position.

- **`\max_{1 \le i \le n} a_i` is the largest of `a_1` to `a_n`** (CE-2126). In
  the subscript of `\max`, `\min`, `\sup` and `\inf`, an inequality
  `a \le i \le b` gave an `expected-set-membership` error. It is now the integer
  range from `a` to `b`, as `i=a` with the superscript `b` is, when the index is
  named `i`, `j`, `k`, `m` or `n`: `\max_{1 \le i \le 3} i` is
  `Max(Map(i ↦ i, Range(1, 3, 1)))` and evaluates to `3`. With another index
  name it is still an error, because `\sup_{0 \le x \le 1} x(1-x)` is usually
  over the real interval, and the integers 0 and 1 would give a wrong value. The
  index name alone decides: `\sup_{0 \le n \le 1} n(1-n)` is over the integers 0
  and 1, and is `0`. An inequality with one bound (`\min_{i \le n}`) is still an
  error.

- **`EllipticPi(n, φ, m)` with a complex `n` and `φ` for which `1 − n·sin²φ` is
  a negative real number no longer jumps between the two sides of a branch cut**
  (CE-2396). The computed imaginary part of `1 − n·sin²φ` was rounding noise,
  and its sign chose the side, so the value changed by a constant from one
  argument to the next. An antiderivative from the integration rules, such as
  the one of `√(a + b·x² + c·x⁴)/√(d + e·x²)`, had an imaginary part that jumped
  between two values, and a definite integral computed from it had a wrong
  imaginary part. Such an argument now always takes the side `+ i0⁺`. A value of
  `1 − n·sin²φ` with a true imaginary part smaller than the rounding error of
  the product also takes this side.

- **`StringJoin` of a list that holds a number is an `incompatible-type` error
  again** (CE-2598). `StringJoin(["a", 1])` gave the call back unevaluated:
  since 0.212.0 the list, typed `list<integer | string>`, is admitted when it is
  boxed, because a value of that type may hold only strings, and the handler
  left the call unevaluated for an element that is not text. It now gives the
  error that `StringJoin([1, 2])` gives, when it is evaluated. The same holds
  for the characters to strip of `Trim`, `TrimStart` and `TrimEnd`:
  `Trim("xax", ["x", 1])` is an error. An element that may still be text, such
  as a symbol with no value, leaves the call unevaluated.
- **`evaluateAsync()` awaits the elements of a `Map` whose function or source
  applies an operator that has only an `evaluateAsync` handler** (CE-111.4,
  stage 1). With `AsyncOnly` such an operator that returns `x + 5`,
  `Map(y ↦ String(AsyncOnly(y)), [1, 2]).evaluateAsync({ materialization: true })`
  gave `["AsyncOnly(1)", "AsyncOnly(2)"]`: each element was computed
  synchronously, and only evaluated again afterwards. It now gives `["6", "7"]`.
  A `Map` that applies no such operator, in its function or its source, is read
  as before, with its compiled path and its element memo. Stage 2 (the entry on
  `Filter` and `Tabulate` below) extends this to more views and lists what is
  still computed synchronously.
- **`evaluateAsync()` awaits the predicate of a `Filter` and the function of a
  `Tabulate`** (CE-111.4), when it applies an operator that has only an
  `evaluateAsync` handler. With `AsyncOnly` as above,
  `Filter([1, 2, 3], y ↦ AsyncOnly(y) > 7).evaluateAsync()` stayed unevaluated;
  it now gives `[3]`. `Tabulate(i ↦ String(AsyncOnly(i)), 2)` gave
  `["AsyncOnly(1)", "AsyncOnly(2)"]` with the `materialization` option; it now
  gives `["6", "7"]`. A `Map` reads such a `Filter` with its predicate awaited:
  `Map(y ↦ String(AsyncOnly(y)), Filter([1, 2, 3], y ↦ AsyncOnly(y) > 7))` gives
  `["8"]`. With the `materialization` option, the emptiness and the count of
  such a view are read from the same walk as its elements, so each predicate is
  applied once (`Filter([1, 2, 3], y ↦ AsyncOnly(y) > 0)` calls `AsyncOnly`
  three times); this also lists a `Map` whose source has no known count or no
  known emptiness, which stage 1 left with the synchronous elements. A `Map`
  over such a `Filter` is listed with `materialization: true` only: asked for a
  head and a tail, it stays a view, as its count is not known without applying
  its function to every element. A function call that returns such a view is
  listed as asked: with `g` declared `(integer) -> list<number>` and assigned
  `k ↦ Map(y ↦ AsyncOnly(y + k), [1, 2])`,
  `g(10).evaluateAsync({ materialization: true })` gave the view, which printed
  `[AsyncOnly(11), AsyncOnly(12)]`; it now gives `[16, 17]`. Still computed
  synchronously: a comprehension (the next entries cover the other views that
  apply a function, the views over a source, such as `Take`, a `Filter` over a
  string, and the readers, such as `Sum`, `Length` and `At`); and a `Map` that
  gives a set.
- **`evaluateAsync()` awaits the function of a `Scan`, a `TakeWhile`, a
  `DropWhile`, a `FlatMap`, an `Iterate` and a `ChunkBy` view** (CE-111.4, stage
  3), when it applies an operator that has only an `evaluateAsync` handler. With
  `AsyncOnly` as above,
  `Scan([1, 2, 3], (a, b) ↦ a + AsyncOnly(b)).evaluateAsync()` gave the view,
  which printed `[1, 1 + AsyncOnly(2), 1 + AsyncOnly(2) + AsyncOnly(3)]`; it now
  gives `[1, 8, 16]`. `TakeWhile([1, 2, 3, 1], y ↦ AsyncOnly(y) < 8)` stayed
  unevaluated; it now gives `[1, 2]`, and
  `DropWhile([1, 2, 3, 1], y ↦ AsyncOnly(y) < 7)` gives `[2, 3, 1]`.
  `Iterate(x ↦ AsyncOnly(x), 0)` with `materialization: 3` gave
  `[5, 10, 15, ...]` by evaluating the nested held calls again (six calls); each
  element is now computed once from the awaited one before it (four calls). A
  `ChunkBy` over more than 100 elements, which stays a view, gives its runs with
  the key function awaited. Each function is applied at the positions that
  `evaluate()` reads, and at no other: `TakeWhile` stops at the first element
  for which the predicate is not `True`, and `DropWhile` does not apply its
  predicate after it (2 calls for the example above). The walk of `FlatMap`
  reads its source and each inner result with their own walk, and so does the
  listing of its `evaluateAsync` handler: a `FlatMap` whose source or inner
  result is such a view is listed, where it stayed a view.
  `Sum(FlatMap([1, 2], x ↦ Map(AsyncOnly, Range(1, x))))` stayed unevaluated; it
  is now `19`, and `Count`, `Mean`, `MaxBy`, `ArgMin`, `Sort`, `ListFrom` and
  `IsEmpty` of such a view give their value too. An inner result whose elements
  would still be computed synchronously (a `Reverse` of a `Filter` whose
  predicate applies such an operator) keeps the view. The display head of a
  `FlatMap` reads one element after the head, to know that the view goes on, as
  `evaluate()` does; that element is now computed with the function awaited:
  `FlatMap(Range(1, 3), slowF)` with `materialization: 1` and
  `maxCollectionSize` 2 calls `slowF` for 1 and 2, where it called it for 1.
  Still computed synchronously: a comprehension, whose index values are written
  in its scope, which an awaited body would need across the `await`.
- **`evaluateAsync()` reads the source of `Take`, `Drop`, `Rest`, `Most`,
  `Slice`, `Reverse`, `RotateLeft`, `RotateRight`, `Join`, `ListJoin`,
  `Partition`, `SlidingWindow`, `Differences`, `Cycle` and `Zip` with its
  callbacks awaited** (CE-111.4), when the source applies an operator that has
  only an `evaluateAsync` handler. With `AsyncOnly` as above,
  `Take(Map(y ↦ String(AsyncOnly(y)), Range(1, 100)), 2).evaluateAsync()` stayed
  a view; it now gives `["6", "7"]`, and so does
  `Map(s ↦ s, Take(Map(y ↦ String(AsyncOnly(y)), Range(1, 100)), 2))`.
  `Take(Apply((y: broadcastable<real>) ↦ String(AsyncOnly(y)), Range(1, 100000)), 2)`
  gave `["AsyncOnly(1)", "AsyncOnly(2)"]` with the `materialization` option; it
  now gives `["6", "7"]`. `Reverse(Map(AsyncOnly, [1, 2, 3]))` gives
  `[8, 7, 6]`, `Join(Map(AsyncOnly, [1, 2]), [0])` gives `[6, 7, 0]` and
  `Zip(Map(AsyncOnly, [1, 2]), [7, 8])` gives `[(6, 7), (7, 8)]`. Each function
  is applied at the positions that `evaluate()` reads, and at no other:
  `Take(Reverse(Map(AsyncOnly, Range(1, 100000))), 1)` calls `AsyncOnly` once,
  and a head and a tail of two elements each, of a `Take`, a `Reverse` or a
  `Join` of such a `Map`, call it four times. A `Take` or a `Drop` whose count
  is a non-negative integer literal, or a `Join`, of a `Filter`, a `TakeWhile`
  or another view whose count applies such an operator reads that view in order,
  without its count: with `above8` the predicate `y ↦ AsyncOnly(y) > 8`,
  `Take(Filter(Range(1, 5), above8), 2)` stayed unevaluated; it now gives
  `[4, 5]`. The other views over such a source stay views:
  `Reverse(Filter(Range(1, 5), above8))` is a view. A view over a symbol whose
  value is such a view reads it with its callbacks awaited (see the entry on the
  readers of such a view). Still computed synchronously: `Insert`, `Append`,
  `DeleteAt`, `ReplaceAt`, `Dedup`, `DictionaryFrom`, the restriction view of
  `When`, the set operations, `CartesianProduct`, `Permutations`, `Combinations`
  and `PowerSet` of such a view; a `Join` or a `ListJoin` that gives a set or a
  dictionary; a `Partition` or a `SlidingWindow` whose size or step is not a
  positive integer literal; a view over a source of 2^53 elements or more
  (`Take(Map(y ↦ String(AsyncOnly(y)), Range(1, 10^20)), 2)`); and a view over a
  source that draws when it is evaluated (`RandomShuffle`). `evaluate()` is
  unchanged.
- **`evaluateAsync()` reads the elements of a view with its callbacks awaited in
  `Sum`, `Mean`, `At`, `First`, `Length`, `Any`, `Sort` and the other readers**
  (CE-111.4, CE-2622), when the view applies an operator that has only an
  `evaluateAsync` handler. With `AsyncOnly` as above,
  `Sum(Map(AsyncOnly, [1, 2, 3])).evaluateAsync()` gave
  `AsyncOnly(1) + AsyncOnly(2) + AsyncOnly(3)`; it now gives `21`, and `Mean` of
  that view gives `7`. `At(Map(AsyncOnly, [1, 2, 3]), 2)` gave `AsyncOnly(2)`;
  it now gives `7` and applies `AsyncOnly` once. With `above8` as above,
  `First(Filter(Range(1, 5), above8))` stayed unevaluated; it now gives `4`, and
  `Length` of that view gives `2`. The same holds for `Second`, `Third`, `Last`,
  `Count`, `IsEmpty`, `All`, `Find`, `CountIf`, `IndexWhere`, `Reduce`,
  `Ordering`, `MaxBy`, `ArgMax`, `GroupBy`, `Position`, `ChunkBy`, `Partition`,
  `SlidingWindow`, `Unique`, `ListFrom`, `Product`, `Max`, `Median` and
  `Variance`. A reader that returns or keeps an element returns the awaited
  element: `Find` and `Sort` give the values, not the calls. Each function is
  applied at the positions that `evaluate()` reads, and at no other:
  `First(Filter(Range(1, 5), above8))` calls `AsyncOnly` 4 times, and `Mean` of
  a view whose second element is an error stops after that element, as
  `evaluate()` does. A reader that reads every element, such as `Sum` or `Mean`,
  receives the list of the awaited elements of a view of at most
  `maxCollectionSize` elements, so each function of the view is applied before
  the reader starts; a larger view is read as before
  (`Mean(Map(AsyncOnly, Range(1, 10^6)))` stays unevaluated). A count that
  applies no such operator is read with no call:
  `Length(Map(AsyncOnly, Range(1, ∞)))` is `+∞`. A read past the end of the view
  gives what `evaluate()` gives: `First` of a `Filter` that keeps no element of
  `Range(1, 5)` is `NaN`, and `First` of it with the default `0` is `0`. A read
  that cannot be completed stays unevaluated: a position past the end of a view
  whose elements are not known to be numbers, or that a local declared `any`
  holds, or of a `Map` over a `Filter`, and a `Sort` or an `Ordering` of a
  `Filter`-like view of more than `maxCollectionSize` elements. A symbol whose
  value is such a view, also a parameter of a function or a local of a `Block`,
  is read the same way (CE-2622): with `v` assigned
  `Map(y ↦ String(AsyncOnly(y)), [1, 2, 3])`, `First(v)` gave `"AsyncOnly(1)"`
  and now gives `"6"`, and `Map(s ↦ s, v)` gives `["6", "7", "8"]`, with or
  without the `materialization` option (it gave the strings `"AsyncOnly(1)"`, …,
  or the view). A view whose value is a string gives its string from the awaited
  walk: `Filter("hello", y ↦ AsyncOnly(1) > 5)` stayed a view; it now gives
  `"hello"`. `Contains(Map(AsyncOnly, [1, 2, 3]), 7)` gave `False` and `IndexOf`
  gave `0`; they now stay unevaluated. Still read synchronously: `Dedup`,
  `StringJoin`, `Dot` and `IsSame` of such a view; the count and the emptiness
  of a view over a `Filter`-like view other than a `Take` or a `Drop`
  (`Length(Map(Negate, Filter(Range(1, 5), above8)))` stays unevaluated); and a
  `Partition` or a `SlidingWindow` of at most 100 elements over a `Filter`-like
  view, which stays unevaluated. `evaluate()` is unchanged.

### Performance

- **Reading the elements of an `Iterate` in order applies its function once per
  element** (CE-2620). The element `k` of `Iterate(f, x0)`, read by position,
  applied `f` `k` times, and `Take`, `Drop`, `Rest` and `Slice` read their
  source by position: reading `Take(Iterate(x ↦ x + 1, 0), 2000)` element by
  element took 1.3 s, and now takes about 25 ms. The read of an element now
  starts from the element before it when the engine kept it, which it does when
  the function is pure.

## 0.215.0 _2026-12-08_

### New Features

- **`ce.declare(name, { evaluate, calculus: 'inherit' }, { extend: true })`
  keeps the library calculus of the operator.** An extension that replaces
  `evaluate` is a user definition for `D`, `Series` and `Integrate`, which read
  the library by name and would bypass the new `evaluate`: after
  `ce.declare('Sin', { evaluate, compile: 'inherit' }, { extend: true })`,
  `D(Sin(x), x)` is `Apply(Derivative(Sin, 1), x)` and `Integrate(Sin(x), x)`
  stays unevaluated. With `calculus: 'inherit'` the host says that its
  `evaluate` agrees with the library on what these read, and they give `cos(x)`,
  the Taylor polynomial and `-cos(x)`, as without the extension. The same holds
  for `Gamma`, `Erf` and every head with a `derivative` or an antiderivative
  rule, and for the definite, discrete and piecewise integration paths
  (`Integrate(Sin(x)^2, x)`, `Integrate(Floor(x), [x, 0, 3])`), and for
  differentiation under the integral sign (the Leibniz rule:
  `\frac{d}{dx}\int_0^1 \sin(x e^t)\,dt` is `-sin(x)/x + sin(ex)/x`). A later
  extension that keeps the `evaluate` keeps it. The option throws when the
  definition would not keep the library `derivative`, `canonical` or flags
  (replaced by the patch or by an earlier extension), and on an operator that
  extends no library definition. Without the option nothing changes (#678,
  contributed by [enumeratio](https://github.com/enumeratio)).

- **`ce.withDerivativeBudget({ nodes, label }, fn)` limits the search for the
  closed form of a derivative** (CE-1287). The search takes time in proportion
  to the nodes it builds (measured on one machine: 0.1 s for 2,000 nodes, 0.4 s
  for 8,500), and a closed form repays it only when it is evaluated often
  enough. Inside the span, a differentiation that needs more nodes than the
  budget has left declines: `D(…)` stays unevaluated, and a compilation to
  JavaScript uses a numeric derivative. Nothing is thrown.
  `ce.derivativeBudgetSpent` tells this decline from "no closed form", and
  `ce.derivativeNodesLeft` gives what remains, so that
  `nodes - ce.derivativeNodesLeft` in a span with a large budget is the budget
  that a derivative needs. The budget is one total for the span, spans nest, and
  the count is the same on every machine. A budget does not raise the engine's
  own limit of 25,000 nodes for one differentiation. A decline that a budget
  caused is not kept in a memo: the same derivative closes outside the span.
  With a budget of 1,000 nodes, the derivative of `√(x + √(x + …))` of depth 12
  (1,921 nodes) declines; with 2,000 it closes.

### Behavior Changes

- **A function declared with a bounded type variable takes an argument whose
  type overlaps the bound, and checks the value when it is evaluated**
  (CE-2590). With `g` declared `(T, T) -> T where T: integer` and `r: real`,
  `g(n, r)` was an `incompatible-type` error when it was boxed; it is now a
  valid call, as with `(integer, integer) -> integer`. When such a call is
  evaluated, an argument whose value is outside the bound gives an
  `incompatible-type` error before the `evaluate` handler runs: with `h`
  declared `(x: T) -> T where T: number`, `h(u)` with `u` assigned `"hello"`
  gives `Error(ErrorCode("incompatible-type", "number", "string"), "hello")`,
  where the handler got the string before. The `NaN` policy derived from such a
  signature reads the result at the bound, as the ground signature does:
  `(x: T) -> T where T: real` propagates a `NaN` argument, as
  `(x: real) -> real` does: a function `fT` declared so gives `NaN` for
  `fT(NaN)`, where it was an `incompatible-type` error.

- **The LaTeX of `Triangle`, the color heads, `ColorDelta`, `Distance`, `Apply`
  and `Chop` is written under the head's own name,** as a head with no entry is
  (#670, contributed by [enumeratio](https://github.com/enumeratio)). This
  changes the printed LaTeX. `Triangle(1)` was `\operatorname{triangle}(1)` and
  is `\operatorname{Triangle}(1)`; likewise `Rgb`, `Hsl`, `Hsv`, `Oklab`,
  `Oklch` (was `\operatorname{rgb}(1)`...), `AsRgb`, `AsHsl`, `AsHsv`,
  `AsOklab`, `AsOklch` (was `\operatorname{asRgb}(1)`...), `ColorDelta` (was
  `\operatorname{colorDelta}(1)`), `Distance` (was `\operatorname{distance}(1)`)
  and `Apply` (was `\operatorname{apply}(f_{(k)}, x, y)`). `Chop(1)` was
  `\mathrm{chop}(1)` and is `\mathrm{Chop}(1)`. Every lowercase spelling (the
  Desmos-style `\operatorname{rgb}(...)` and the rest) still parses to the same
  head, and so does the own-name form. A host that wants the lowercase output
  replaces the `serialize` of the entry: map `LATEX_DICTIONARY` to a copy whose
  `Rgb` entry has
  `serialize: (s, e) => '\\operatorname{rgb}' + s.wrapArguments(e)`, and pass it
  to `new LatexSyntax({ dictionary })`.

### Resolved Issues

- **In the JavaScript `bigint` compile mode, an exact quotient whose dividend is
  itself a number minus its remainder compiles** (CE-2575, #638). With `n` and
  `m` declared `integer`, `Divide((n - Mod(n, m)) - Mod(n - Mod(n, m), m), m)`
  declined with "`Divide` of `integer`, `integer`, whose value is not an integer
  (the bigint mode)": the canonical form flattens the dividend into a sum with
  two terms `-Mod(…)`, and only a sum with one such term was read as
  `a - Mod(a, m)`. It now compiles to the floor division of `n - Mod(n, m)` by
  `m`, as `Divide(n - Mod(n, m), m)` compiles to the floor division of `n` by
  `m`.

- **`Chop` and `Conjugate` of a product of matrices keep the expression** (#685,
  CE-2590). `Chop(Dot(q, Transpose(q)))` for an undeclared `q` gave
  `Chop(Error(ErrorCode("incompatible-type", "number", "value"), …))`, where
  `Floor`, `Abs` and `Sqrt` of the same operand kept it. A parameter whose type
  is a type variable with a bound (`(x: T) -> T where T: number`) now admits an
  operand whose type overlaps the bound, as a parameter `number` does, and the
  value is checked against the bound when the call is evaluated: with `M`
  assigned a matrix, `Chop(Dot(M, M))` evaluates. An operand whose type has no
  value in common with the bound (`Chop("abc")`) is still an error, and so is a
  list whose cells can be tuples (`list<real | tuple<real, real>>`). This holds
  for every operator and function declared with such a signature.

- **A function with a parameter declared as a list of lists compiles on
  JavaScript when it is called with an empty list** (CE-2571, #638).
  `Apply((d: list<list<integer>>) ↦ Length(d), [])` declined ("not a list of
  lists of run-time length") and ran in the interpreter; so did
  `function g(d: list<list<integer>>) -> integer { Length(d) }` called as
  `g([])`, and a `Fold` whose seed is such a parameter. The empty list is now a
  list of no row: the first gives `0`. At a parameter of a matrix type the
  interpreter gives an error, and the compilation still declines.

- **A function with a parameter declared as a list of lists compiles on
  JavaScript when it is called with a written list whose rows have different
  lengths** (CE-2610).
  `Apply((d: list<list<integer>>) ↦ Length(d), [[1, 2], [3]])` declined ("not a
  list of lists of run-time length") and ran in the interpreter; so did
  `function g(d: list<list<integer>>) -> integer { Length(d) }` called as
  `g([[1, 2], [3]])`. The first now gives `2`. At a parameter of a matrix type
  the interpreter gives an error, and the compilation still declines.

- **A conditional that gives an empty list in one case and a list of lists in
  the other compiles on JavaScript** (CE-2569, #638). With `n: integer`,
  `If(n < 0, [], [[1], [2]])` declined ("arms of two types") and ran in the
  interpreter; so did the same form with the arms exchanged, with an input
  `L: list<list<integer>>` in the other arm, and under `Length`. It now
  compiles: at `n = 1` it gives `[[1], [2]]`, and at `n = -1` it gives `[]`. The
  value is a list of lists of run-time length, so an operation that reads it as
  a matrix (`If(…) + 1`) still declines. A function with such a body and a
  literal in the other arm compiles when its result type is declared
  (`-> list<list<integer>>`).

- **The derivative of a function declared with a `broadcastable<number>`
  parameter is found from its body** (#699, CE-2588). With `RA` declared
  `(broadcastable<number>) -> number` and an `evaluate` handler that returns
  `|x|`, `D(RA(x), x)` stayed unevaluated, where the same function declared
  `(number) -> number` gave `Sign(x)`. The variable then has the type of the
  parameter, and `Abs` of an operand of type `broadcastable<number>` was read as
  the norm of a vector. It is now read as a number or a list of numbers, over
  which `Abs` maps, and `D(RA(x), x)` is `Sign(x)`.

- **A value typed `dictionary` compiles on JavaScript as the same value typed
  `any` does** (CE-2580). `N(o, 15)` of a parameter `o: dictionary` declined
  ("`N` of a value of type `dictionary`"), and so did a local
  `let o: dictionary = x` ("a local of type `dictionary`"). A function such as
  `canvas(shapes, options: dictionary)` that calls `N(options, 15)` then ran in
  the interpreter. Both now compile, also with `dictionary<T>`: `N` gives the
  dictionary when each value is its own `N`, and the local holds the record of
  its value.

- **The printed partial derivative of a polylogarithm parses back to
  `PolyLog`.** `\frac{\partial\operatorname{Li}_{n}(z)}{\partial z}`, which is
  how `D(PolyLog(n, z), z)` is written, read as the derivative of an unknown
  function `Li_n`. After a bare `\partial`, a name that an entry of the LaTeX
  dictionary reads as a function (`\operatorname{Li}_{n}`, `\operatorname{erf}`,
  an entry that a host adds) is now read by that entry, as after `\mathrm{d}`:
  the result is `D(PolyLog(n, z), z)`, and
  `\frac{\partial\operatorname{erf}(z)}{\partial z}` is `D(Erf(z), z)` (#702,
  CE-2582).

- **`EllipticPi` with the characteristic 0 is the integral of the first kind**
  (#701). `EllipticPi(0, φ, m)` and `EllipticPi(0, m)` stayed as written, so
  `EllipticPi(0, ∞, 0)` and `EllipticPi(0, x, 0)` did not give `∞` and `x` as
  `EllipticF(∞, 0)` and `EllipticF(x, 0)` do. They now evaluate as
  `EllipticF(φ, m)` and `EllipticK(m)` (DLMF 19.6.1): `EllipticPi(0, x, 0)` is
  `x`, `EllipticPi(0, 0)` is `π/2`, and `EllipticPi(0, x, m)` is
  `EllipticF(x, m)`. The compiled JavaScript of `EllipticPi(0, x, m)` gives the
  value of `EllipticF(x, m)`, also `±∞` at an infinite `x` with `m = 0`, where
  it gave `NaN`.

- **Adding `−∞` to a sum that holds `∞·c`, with `c` of unknown sign, no longer
  gives `−∞`.** `(∞·c + x).add(−∞)` was `−∞`, and `(∞·c + ∞).add(−∞)` was `−∞`.
  They now give what the same terms give in one sum: `∞·c + x − ∞` and `NaN`.
  The same holds for a multiple of such a sum: `2(∞·c + x) − ∞` is
  `∞·c + 2x − ∞` (CE-2579).

- **`Length` of a tuple input whose parts have different types compiles on
  JavaScript.** With `T` declared `tuple<string, integer>` or
  `tuple<list<integer>, list<integer>>`, `compile(Length(T))` declined ("`T`, a
  tuple whose parts have different lanes, other than in a read of a part at a
  constant index"). It now compiles to the number of parts that the type states,
  `2`, as the interpreter gives (#638, CE-2573).

- **`\imaginaryJ` reads as the imaginary unit with every parse option, as
  `\imaginaryI` does.** `toLatex({ imaginaryUnit: '\\imaginaryJ' })` writes
  `3+2i` as `3+2\imaginaryJ`, but the parser gave an `unexpected-command` error
  for it unless the parse option was also `\imaginaryJ`. A document that parses
  with `imaginaryUnit: 'j'` now reads both `j` and the `\imaginaryJ` that the
  engine writes (CE-2546).

- **An overload added with `addSignature` maps over a list at the positions it
  declares `broadcastable<T>`** (#700). After
  `ce.declare('IsPrime', { addSignature: '(broadcastable<number>, any*) -> boolean' }, { extend: true })`,
  `IsPrime([5, 7])` was `False`: the handler received the list whole. It is now
  `[True, True]`, and `IsPrime([5, 8], x)` is `[True, False]`: the first operand
  maps and the trailing operands are taken whole. A position maps when an
  overload declares it `broadcastable<T>` and no other overload can take a list
  there whole. With `(number, any*) -> boolean` a list is an `incompatible-type`
  error, as before.

- **`MinimalPolynomial` of a sum, product, quotient or rational power of
  radicals of different bases is its polynomial, not left unevaluated** (#697,
  contributed by [enumeratio](https://github.com/enumeratio)). An argument that
  no one generator holds stayed `MinimalPolynomial(…)`.
  `MinimalPolynomial(√2 + √3, x)` is `x⁴ − 10x² + 1`,
  `MinimalPolynomial(√2 · ∛3, x)` is `x⁶ − 72`, and
  `MinimalPolynomial(⁶√2 + ∛3, x)` is
  `x¹⁸ − 18x¹⁵ + 129x¹² − 1440x⁹ − 6387x⁶ − 10278x³ + 343`. A sum or product
  takes the resultant of the operands' minimal polynomials, a power the
  resultant of `x − yᵏ` or the substitution `xⁿ`; the irreducible factor that
  vanishes at the number is the answer, and the call stays unevaluated when two
  factors can't be told apart there, when the engine's value of the argument
  isn't the number built (a branch of a root), or past a degree of 24. The sum
  of two roots of one quartic with group S₄ (`PolynomialRoot(x⁴ + x + 1, x, 1)
  - PolynomialRoot(x⁴ + x + 1, x, 3)`) was unevaluated and is `x⁶ − 4x² − 1`.

- **A list type and the negation of a list type with a fixed length share the
  lists of another length** (CE-2557). `BoxedType.couldMatch()` said that
  `list<integer>` and `!list<integer^3>` share no value, and the narrowest
  common type of the two was `never`, although `[1, 2]` is in both. The two now
  share a value, and their common type is `list<integer> & !vector<integer^3>`,
  as the intersection of the two types reduces to. The same holds for `range`,
  for two lengths (`list<integer^3>` and `!list<integer^4>`), for two matrix
  shapes, and for two lists whose elements differ (`list<integer>` and
  `!list<string>` share `[1]`). The common type of a type and a negation, or of
  two negations (`!integer` and `!string`), is their intersection when they
  share a value; it was `never`.

### Performance

- **`Arctan`, `Arcsin` and `Arccos` evaluate faster from about 150 digits.** The
  series sums four terms with one division. On an ARM64 Mac, a warm
  `Arcsin(0.3)` fell from 28 µs to 19 µs at 150 digits, from 44 µs to 26 µs at
  200 digits and from 88 µs to 49 µs at 300 digits (CE-2436). `Arctan(0.4)` fell
  from 81 µs to 42 µs at 300 digits.

## 0.214.0 _2026-12-07_

### New Features

- **`IsSame` compares the value of an operand wrapped in `Evaluate` or
  `ReleaseHold`** (CE-2438). `IsSame` compares its operands as written; an
  operand wrapped in `Evaluate` or `ReleaseHold` is now evaluated in the current
  scope before the comparison. With `a` assigned `0`,
  `["IsSame", ["Evaluate", "a"], 0]` and
  `["IsSame", ["ReleaseHold", ["Add", 1, 1]], 2]` are `True`; they were `False`.
  In Epsil, `filter(all, t => !isSame(evaluate(t[2]), 0))` now drops the pairs
  whose second element is `0`. Only the operand itself is forced, not an
  expression nested in it. The other lazy operators do not change: a `Block`, a
  `Sum` or `WithRandomSeed` evaluates such an operand itself, after the
  statements before it, for each index, or under its seed.

- **Epsil: a `hold` marker on a parameter holds only that parameter** (CE-2530).
  In `function plot(hold series, options: record{title: string?} = {}) { … }`,
  `series` receives the expression as written, and `options` is an ordinary
  parameter: its argument is evaluated before the body runs and is checked
  against its type. `plot(x => x^2, {title -> 5})` with the `hold` prefix gave
  no diagnostic, and the error only when the call ran; with the marker it is the
  static error `incompatible-type` ("expected `record{title: string?}`, got
  `record{title: integer}`"), as for a function without `hold`. A variable of
  the wrong type, `let o = {title -> 5}; plot(x => x^2, o)`, gave the record
  unchanged and is the `incompatible-type` error when the call runs. In
  MathJSON, `DefineFunction` carries the names of the held parameters:
  `{hold: ["series"]}`. The `hold` prefix still holds every parameter. An
  ordinary parameter of such a function cannot be declared `broadcastable<T>`
  (the error `hold-unsupported`): its calls take every argument whole.

- **The diagnostic of a compilation that declines gives the two types and the
  MathJSON of the expression** (CE-2538). When a value has a type that its place
  does not accept (a store in a cell of a typed array, an argument of a typed
  parameter, a write to a typed local), `diagnostic.expected` is the type that
  the place requires and `diagnostic.actual` is the type of the value: for
  `b[i] = if x > y { "red" } else { "blue" }` with `b` an `array<color>`,
  `'color'` and `'string'`. A host writes its own message from them ("expected a
  `color` but got a `string`") without parsing `diagnostic.message`.
  `diagnostic.expression` is the MathJSON of the expression that declined, which
  a host writes in its own syntax (`serializeEpsil(diagnostic.expression)` gives
  `b[i] := if y < x {"red"} else {"blue"}`).

- **Epsil: a static diagnostic gives the operands of its engine error in
  `args`** (CE-2462). Next to `code`, the diagnostic of `checkEpsil()` and
  `executeEpsil()` has `args`, the operands of the engine error after its code,
  as strings: for `let a1 = 1; let (a1, c1) = (3, 4)`, `code` is
  `'variable-redeclaration'` and `args` is `['a1']`. A host gets the name of the
  variable of `variable-redeclaration`, `read-before-declaration`,
  `assignment-to-undeclared-variable`, `constant-assignment` and
  `read-only-import`, and the expected and the actual type of
  `incompatible-type`, without reading the source at `range` or the description
  in the message.

- **The global slot carries `mapsEveryOperand`** (CE-2542). A page that loads
  the Compute Engine with a `<script>` tag, or a component that finds the engine
  through `globalThis[Symbol.for("io.cortexjs.compute-engine")]`, can now ask
  whether an operator maps over every collection operand:
  `global.mapsEveryOperand(ce.lookupDefinition("Sin").operator)` is `true`. The
  function reads a field of the definition, so it works on a definition made by
  another copy of the bundle. `ComputeEngineGlobal` has the new member.

- **A function whose parameter is declared with a union type compiles to
  JavaScript** (CE-2544). A parameter such as `radius: real | dictionary` or
  `k: real | tuple<real, real>` made the compilation decline ("the parameter
  `radius` of `r` is not a scalar"), where the same function with the parameter
  declared `any` compiled. It now compiles as the `any` function does: one copy
  of the function for the type of the argument of each call, with each test of
  the type of the parameter (`radius is dictionary`) decided in that copy, and
  no test of a type in the code. With
  `function r(w: real, radius: real | dictionary = 0) { if radius is dictionary { w } else { w + radius } }`
  and `t` declared `real`, `r(t, 2) + r(t, {a -> 1})` compiles and gives `4` for
  `t = 1`. So a function can declare the types that it accepts, and a call with
  another type (`r(t, "round")`) is a static error, without losing the
  compilation. The static type of each argument must prove the union: an
  argument that can be outside it (`sqrt(t - 5)` at `real | string`) declines. A
  test of the type of a parameter declared with a union of scalar types
  (`v: integer | boolean`, `if v is boolean { … }`) compiles too; it declined.
  The `interval-js` and GLSL targets and the `bigint` mode still decline such a
  parameter, and an input of the compiled expression declared with a union still
  declines.

- **A conditional whose arms are a number, a boolean or a string compiles to
  JavaScript when the program moves or tests its value** (CE-2563, GitHub #638).
  `If(n < 0, False, If(n < 3, 0, True))` and
  `function g(x: real) { if x > 0 { 1 } else { true } }` declined ("arms of two
  types"). They now compile: the value in the code is the value of the arm
  taken, and `g(x)` gives `1` at `x = 2` and `true` at `x = -2`. The value can
  be the result, the value of a local, the result of a user function (also one
  declared `-> integer | boolean`), an argument of a parameter of no stated
  type, of type `any` or of a union type, and the value of a local declared with
  the union (`let v: real | string = 0`). A test of its type compiles to one
  `typeof` test, and each arm of the conditional reads the value with the type
  that the test leaves: `let v = g(x); if v is boolean { 0 } else { v + 1 }`
  gives `2` at `x = 2` and `0` at `x = -2`. Every other read still declines, and
  the diagnostic says to test the type first: `g(x) + 1`, `[g(x), 2]`,
  `sin(g(x))`. An arm that is a list, a tuple, a record or `Nothing` still
  declines, and so do the `interval-js` and GLSL targets and the `bigint` mode.
  A `Which` of boolean clauses with no `True` clause now compiles too, and gives
  `NaN` where no clause holds (the interpreter gives `Missing`).

### Behavior Changes

- **A declared name that is a word of the LaTeX dictionary is read as that
  name** (CE-2536). The dictionary reads some upright words as a library
  function: `\mathrm{gcd}(x, y)` and `\operatorname{gcd}(x, y)` are `GCD`,
  `\mathrm{max}` is `Max`, `\operatorname{mean}` is `Mean`. A declaration now
  shadows that reading. After `ce.declare('gcd', 'function')`, both forms are
  `["gcd", "x", "y"]`, and `ce.box(['gcd', 'x', 'y']).latex` reads back as the
  same expression. After `ce.declare('max', 'real')`, `\mathrm{max}+1` is
  `["Add", "max", 1]`; it was `["Max", 1]`. The command is not shadowed:
  `\gcd(x, y)` and `\max(a, b)` are the library functions in every scope. Only
  an explicit declaration counts (`ce.declare()`, `ce.assign()`, a fact of the
  `resolveSymbol` handler), not a name that an earlier expression only used. A
  name declared with a type that is not a function does not take the call form:
  with `max` declared as a number, `\mathrm{max}(a, b)` is still
  `["Max", "a", "b"]`. A subscript belongs to the declared name: with `log`
  declared, `\operatorname{log}_2(8)` is `["log_2", 8]`, and `\log_2(8)` is
  still `["Log", 8, 2]`. A custom dictionary entry is kept when its `name`, or
  its `parse` when that is a name, is the word itself. A limitation: a library
  function that has no command is written with its word (`Mean` is
  `\operatorname{mean}(x)`), so in a scope that declares `mean` as a function
  that LaTeX is read as a call of the declared function.

- **`StandardDeviation` is written `\operatorname{stddev}(…)`** (CE-2577). It
  was written `\operatorname{StandardDeviation}(…)`, which is still read.

- **A closing delimiter command that no enclosure opened gives the same error as
  a bare `)`** (CE-2534). This applies to `\rparen`, `\rbrack`, `\rbrace`,
  `\rangle`, `\rceil` and the other closing commands. `x\rparen` was
  `InvisibleOperator(x, Error("unexpected-command"))`; it is now `x` followed by
  the error `unexpected-delimiter`. In a braced group, `{x\rparen}` now gives
  the error `expected-closing-delimiter`.

- **A function with no effect specifier that changes a variable outside it or
  makes an assumption is the error `scope-not-declared`** (CE-2520), not
  `incompatible-type`. The payload is the name of the function. In Epsil,
  `let a = 1`, `function f(x) { a = 2; x }`, `map(f, [1, 2])` gives the message
  "`f` changes a variable outside it or makes an assumption: declare the `scope`
  effect, `function f(…) scope { … }`". It was an `incompatible-type` message,
  "expected … got `scope effects`", that did not say what to write and whose
  nested backticks broke its code spans. In MathJSON, the `Assign` of such a
  function gives `["Error", ["ErrorCode", "'scope-not-declared'", "'f'"]]`.

- **Epsil: `message[2]` of an `evaluation-canceled` diagnostic is the
  description of the error value** (CE-2522), as `message[1]` of a
  `runtime-error` is: `'Recursion limit exceeded'`, not the error in Epsil
  syntax, `Error("Recursion limit exceeded", "recursion-depth-exceeded")`. The
  cause stays in `message[1]`.

- **Epsil: three parse errors name what is missing** (CE-2466). They gave
  `symbol-expected` ("Expected a name") where a name was not what was missing:
  - a destructuring pattern with fewer than two elements, `let (a) = (1, 2)` or
    `for (a) in xs`, is the new error `pattern-too-short`: "A destructuring
    pattern must have at least two elements, as in `(a, b)`";
  - `v.(P q)` is "Expected `.`" (`literal-expected`);
  - `v.(P.q r)` is "Expected closing bracket `)`" (`closing-bracket-expected`),
    on `r`.

  In the argument of a call, `f(v.(P q))`, the error is also the only one: the
  `,` that the argument list expected is no longer reported.

- **Epsil: a variable made with a dictionary merge or with `dictionaryFrom` of a
  list of pairs has the type of its values** (CE-2440), as a variable made with
  a dictionary literal has. After `let opts = {...defaults, "b" -> 2}` with
  number values in `defaults`, `opts = {...opts, "color" -> "red"}` and
  `opts["color"] = "red"` were accepted, and are now the error
  `assignment-type-mismatch`: `opts` is a `dictionary<number>`. The same is true
  after `let d = dictionaryFrom([("a", 1)])`. Declare the variable with the type
  of all its values (`let opts: dictionary<number | string> = …`).

### Resolved Issues

- **Adding a term to a sum keeps the exact coefficients of the sum** (CE-1287).
  When a sum had an exact coefficient and a float coefficient with an integer
  value, `add()` of that sum and another term turned the exact coefficient into
  a float. With
  `s = ce.expr(['Add', ['Multiply', 6, 'x'], ['Multiply', {num: '4.0'}, 'y']])`,
  `s.add(ce.expr('z'))` gave `6.0x + 4.0y + z`. It now gives `6x + 4.0y + z`, as
  the evaluation of the three terms in one `Add` does. The sum is also no longer
  factored before its terms are added, so the derivative of a deeply nested
  radical takes less time.

- **`\operatorname{stddev}(…)` is the standard deviation** (CE-2577).
  `ce.parse('\\operatorname{stddev}([1, 2, 3, 4])')` gave the unknown function
  `StandarDeviation`, which no evaluation reduced. It is now
  `["StandardDeviation", ["List", 1, 2, 3, 4]]`, which evaluates to
  `["Divide", ["Sqrt", 15], 3]`.

- **An expression of known sign is ordered against zero in each order**
  (CE-2559). With `a > 0` assumed, `["Less", ["Sqrt", "a"], 0]` stayed
  unevaluated, although `["Less", 0, ["Sqrt", "a"]]` gave `True`. It now gives
  `False`, and `["Less", ["Negate", ["Sqrt", "a"]], 0]` gives `True`.
  `["Less", ["Abs", "y"], 0]` now gives `False` too. With `a > 0` and `x > 0`
  assumed, `ce.parse('x^2 = a').solve('x')` now gives `[sqrt(a)]`, not `null`.

- **An assumption on the unknown no longer keeps a root that can violate it**
  (CE-2551). With `x > 0` assumed, `ce.parse('x^2 = a').solve('x')` gave
  `[sqrt(a), -sqrt(a)]`, and `-sqrt(a)` is never positive. A root is kept only
  when each assumption on the unknown is true at the root, and removed when one
  is false. When an assumption is not decided at a root, there is no answer:
  `solve()` returns `null`, and `["Solve", …]` stays unevaluated. `x^2 = 4`
  still gives `[2]`.

- **An assumption on the unknown no longer removes the roots of a periodic
  equation** (CE-2561). With `x > 0` assumed,
  `["Solve", ["Equal", ["Cos", "x"], 1], "x"]` gave the empty list, and
  `ce.box(["Equal", ["Sin", "x"], 0]).solve("x")` gave `[pi]`: the assumption
  removed the principal root `0`, but its family of roots holds `2π`. An
  assumption on the unknown now applies to the families of roots, and an
  assumption that is not decided for a family gives no answer: `solve()` returns
  `null`, and `["Solve", …]` stays unevaluated. With `x > 0`, `solve()` still
  gives one root of each family when each family keeps a root: `sin(x) = 1/2`
  gives `[π/6, 5π/6]`, and `sin(x) = -1` gives `[3π/2]` (`-π/2` is removed, and
  `3π/2` is in the same family).

- **A capture of a `match` case keeps its value when a function returns the
  case** (CE-2547). The pattern `k` of a case binds `k` in its guard and its
  body, but when a function with a parameter `k` returned the case (held, or in
  a function literal), the `k` of the guard and of the body was replaced by the
  value of the parameter. In Epsil,
  `function f(k) { Hold(match 3 { k if k > 1 => k * x; _ => 0 }) }; f(5)` gave
  `Hold(Match(3, MatchCase(_k, 5 > 1, 5x), …))`, which released to `5x`; it now
  keeps `k`, and releases to `3x`, the value of the same `match` with no `Hold`.
  `function c(k) { x => match 3 { k => k * x } }; c(5)(2)` gave `10` and now
  gives `6`. A hold function that receives such a `match` no longer gives the
  error `held-argument-reads-caller-local` for a capture. A pin in a pattern
  (`== k`) still reads the parameter.

- **A half-open interval at the end of a tuple or a list reads back** (CE-2534).
  `(\lbrack0, 1\rparen,\lbrack0, 1\rparen)`, the LaTeX of
  `["Tuple", ["Interval", 0, ["Open", 1]], ["Interval", 0, ["Open", 1]]]`, was
  the error `unexpected-delimiter`; it is now that tuple. The same applies to
  `[2, \lparen0, 1\rbrack]`.

- **The type `range` can match a list type with a fixed length** (CE-2528).
  `ce.type('range').couldMatch('list<integer^3>')` was `false`, although
  `Range(1, 3)` is the list `[1, 2, 3]`; it is now `true`. The intersection of
  the two types was `never`, and a membership test against a list type of fixed
  length could refuse a range of that length. A list type that no non-empty list
  of positive integers is a value of still does not match `range`:
  `list<string^3>`, `list<integer^0>` and `list<integer<..0>^3>` give `false`.

- **A number set with a relation and a bound in its superscript reads as the
  set** (CE-2526). `\mathbb{R}^{>0}` was `Power(RealNumbers, Error)`, while
  `\R^{>0}` and `\mathbb{R}_{>0}` were `PositiveNumbers`. Now each of `>`,
  `\gt`, `<`, `\lt`, `\geq`, `\ge`, `\geqslant`, `\leq`, `\le` and `\leqslant`
  with the bound `0`, in the subscript or the superscript of `\mathbb{R}`, `\R`,
  `\mathbb{Z}` or `\Z`, reads as the named set. After `\mathbb{N}` or `\N`, `>0`
  and `\geq1` read as `PositiveIntegers` and `\geq0` as `NonNegativeIntegers`,
  in either script. A space between `>` or `<` and the bound
  (`\mathbb{R}_{> 0}`) still gives an error (CE-2555).

  ```
  \mathbb{R}^{>0}      // was Power(RealNumbers, Error), now PositiveNumbers
  \mathbb{R}^{\geq 0}  // was Power(RealNumbers, Error), now NonNegativeNumbers
  \Z^{>0}              // was Power(Integers, Error), now PositiveIntegers
  ```

- **A function with a list parameter refuses a mapped or filtered list, and a
  long reversed range, that holds an element of another type** (CE-2463). With
  `h` declared `(list<integer>) -> integer` and `h := x ↦ x[1]`,
  `h(Map(y ↦ y/2, [1, 2]))` ran the body and gave `1/2`, and
  `h(Reverse(Range(0.5, 200)))` gave `199.5`, while `h([0.5, 1])` is an
  `incompatible-type` error. When the call is evaluated, a `Map` or a `Filter`
  whose sources have at most 100 elements is now read once, its elements are
  checked as the elements of a list are, and the body receives the list of its
  elements: each element is computed once, at the call, also an element that the
  body does not read. A `Range`, or a `Reverse`, `Take` or `Drop` of a range, of
  more than 100 elements is checked at its first, second and last elements,
  which decide a numeric element type such as `integer`.

  ```
  h(Map(y ↦ y/2, [1, 2]))       // was 1/2, now Error(incompatible-type, "list<integer>", "vector<rational^2>")
  h(Reverse(Range(0.5, 200)))   // was 199.5, now Error(incompatible-type, "list<integer>", "list<real>")
  h(Map(y ↦ y/2, [4, 2]))       // 2, as before
  ```

- **Epsil: a variable of the calling function in a bound of a sum, or in the
  order of a derivative, is the error `held-argument-reads-caller-local`**
  (CE-2523). With `hold id(e) = e`,
  `function f(k) { id(Expand(Sum(k, (k, 1, k)))) }; f(3)` gave
  `Sum(k, Limits(k, 1, k))`, with the name `k` of the parameter in the upper
  bound, and `function f(p) { id(Expand(D(p*x^3, [x, p]))) }; f(2)` kept the
  name `p`. Each call is now this error, as for a bound with another name
  (`Sum(k, (k, 1, n))`). Where the index is in scope, as in the body of its sum,
  the name `k` is the index and not the variable.

- **Epsil: the type error of a sum of a point and a number has no note about the
  call that holds the sum** (CE-2518). For `let r = (1, 2) + 3`, the diagnostic
  "expected `tuple`, got `number`" had the note "`KeyValuePair` has signature
  `(key: string, value: T) -> …`", a function that the program does not call. In
  `f((1, 2) + 3)`, the notes named the signature and the definition of `f`,
  which did not refuse its argument. An error that the check of an operator
  makes on its own operands (here, `Add`) now gets no note on the signature or
  the definition of another function.

- **Epsil: a statement that a limit stops gives a sentence, not the internal
  form of the error** (CE-2522). For `function f(n) { f(n + 1) + 1 }` then
  `let r = f(1)`, the `evaluation-canceled` diagnostic read
  `Evaluation canceled (recursion-depth-exceeded): Error("Recursion limit exceeded", "recursion-depth-exceeded")`.
  It now reads "Recursion limit exceeded: a function calls itself without end,
  or deeper than the recursion limit allows". The iteration limit, the time
  limit and the step budget have a sentence of their own too. When the engine
  gives more detail (the value of the limit, the operator, the option that sets
  it), the text is that detail: "Compiled code ran more than 10 `Loop` passes in
  one call, the limit that the `iterationBudget` option sets".

- **An index whose body starts with `\ldots` reads as an index again inside an
  open interval written with reversed brackets** (CE-2540).
  `\rbrack 0, v[\ldots]\lbrack` gave a sequence with `unexpected-command`
  errors; it is again an open interval whose upper bound is
  `["At", "v", "ContinuationPlaceholder"]`. In a group or parentheses inside the
  interval, a malformed index keeps its error in the index: in
  `\rbrack 0, x_{v[\cdot]}\lbrack`, the index of `v` was an
  `expected-closing-delimiter` error and is again an `At` with an
  `unexpected-command` error for `\cdot`.
  `\rbrack a, b\lbrack\cup\rbrack c, d\lbrack` is still the union of two
  intervals. `\rbrack a, b\lbrack\ldots\rbrack c, d\lbrack` is no longer a
  `Range` of two intervals.

- **In Epsil, a local annotated with `Self` in the initializer of another local
  of a conformance member no longer makes the call an error** (CE-2473). In
  `type real is Sized { function size(self: real) -> string { let b = if (true) { let s: Self = self; s } else { self }; "ok" } }`,
  `size(1.5)` gave the error `invalid-type-declaration` (`Unknown type "Self"`).
  It now gives `"ok"`, as when `let s: Self = self` is directly in the body.

- **A string numeral in a base that is not an integer from 2 to 36 is an
  `invalid-base` error** (CE-2524). `"12"_{99}` in LaTeX gave
  `["Baseform", "'12'", ["Error", ["ErrorCode", "'invalid-base'", "'99'"]]]`,
  with the unknown function `Baseform` and a warning "Unknown function
  `Baseform`". Now it is
  `["Error", ["ErrorCode", "'invalid-base'", "'99'"], "'\"12\"'"]`, as for a
  digit that is not valid in the base (`unexpected-digit`).

- **`Solve` gives the roots of a polynomial with parameters for an unknown
  declared `real`** (CE-2458). After `ce.declare("x", "real")`,
  `Solve(x^2 + a x + b = 0, x)` stayed unevaluated, and `expr.solve("x")` was
  `null`: a root that is real only for some values of the parameters was
  removed, and the list was then no answer. Now each such root has the condition
  where it is real, as for `x ∈ RealNumbers`:
  `If(0 <= a^2 - 4b, (-a ± sqrt(a^2 - 4b))/2)`. An assumption decides the
  condition: with `a < 0`, `Solve(x^2 = a, x)` is `[]`. A root with no such
  condition (`x^4 = a`) still gives no answer.

- **Epsil: a dictionary variable can take a merge of itself with a new entry**
  (CE-2440). After `let d: dictionary<integer> = {"a" -> 1}`, the assignment
  `d = {...d, "b" -> 2}` gave the error `assignment-type-mismatch` ("the value
  has the type `dictionary`"), and `d` kept `{"a" -> 1}`. Now `d` is
  `{"a" -> 1, "b" -> 2}`, also when `d` has no declared type and in a loop. A
  merge has the type `dictionary<V>`, with `V` the join of the value types of
  its parts, in place of `dictionary`.

- **A space after a set operator is not its right operand** (CE-2514).
  `A \setminus\, B` and `A \backslash\, B` gave a tuple with an
  `incompatible-type` error, and now give `["SetMinus", "A", "B"]`, as
  `A \setminus B` does. A bracket pair after a space is read as an interval, as
  without the space: `x \in\, [0, 1)` gave an `unexpected-operator` error, and
  now gives `["Element", "x", ["Interval", 0, ["Open", 1]]]`. The same is true
  for `\cup`, `\cap` and the other set operators.

- **Epsil: a declaration whose value has a type error gets one diagnostic**
  (CE-2468). `let n: string = "a" * 2` gave the error "expected `number`, got
  `string`" on `"a"`, and a second error on the statement that showed the
  internal form of the first: "The value `error(ErrorCode(…` of type `error` is
  not compatible with the declared type `string`". The second error is no longer
  given: the value has no type to compare with the declared type until its own
  error is corrected.

- **The messages about mutable arrays and colours write their types between
  backticks too** (`array<integer<0..255>>`, `real<0..1>`, `sampler2D`), as the
  other messages do since 0.213.0.

- **Epsil: a string interpolation without its `)` gives one error, on its
  `\(`,** where it gave two or three: `"n = \(n"` gave "Expected `)`", an
  unclosed string and an unexpected `"`, because the hole ran over the closing
  quote. The hole now ends before the last `"` of the line, and the fixit
  inserts the `)` when the brackets inside the hole are balanced.

- **Epsil: a call of a hold function in the argument of another hold function
  gives the value of the same call alone** (CE-2545). With `hold id(e) = e`,
  `function f(p) { id(id(Numerator(p/x))) }; f(2)` gave the error
  `held-argument-reads-caller-local` and is `2`, as `id(Numerator(p/x))`. The
  same holds for `Head`, `N`, `Evaluate`, `Residue` and `TrigReduce` in the
  argument. A variable of the calling function in the operand of `Expand`,
  `Simplify` or another operator that holds its operands is still that error, in
  a nested call as in a single one.

- **With the integration rules loaded, the antiderivative of
  `√(a + a sech(c + d x))` has a value where `c + d x = 0`** (CE-2455). For
  `∫√(1 + sech(x)) dx` it had the factor `√(cosh(x) − 1)/√(cosh(x)² − 1)`, which
  is `0/0` at `x = 0`, so its value there was `NaN`; it is now `0`, with the
  factor reduced to `1/√(cosh(x) + 1)`.

- **Epsil: an assignment in the condition of an `if`, a `while` or
  `a if c else b`, or in a guard, gives one diagnostic** (CE-2464).
  `if flag := true { … }` gave the warning `assign-in-condition`, which said
  that the assigned value is the test, and the error `assignment-in-operand`.
  The assignment does not happen: an assignment is a statement, not a value. The
  warning `assign-in-condition` is removed, and the sentence of the error says
  to write `==` to compare in a condition.

- **Epsil: a `while` loop whose condition is not a boolean gives one
  diagnostic** (CE-2549). `let n = 3` then `while n { break }` gave the static
  error ``expected `boolean`, got `number` at `n` `` and, when the program ran,
  the same error again as a `runtime-error` with the range of the whole loop.
  The run no longer repeats it, as for an `if`. The same applies to every
  `runtime-error` whose error value names the operand that a static error
  reports, with the same code and description: the call `take([1, 2, 3], "a")`,
  a `for` header such as `[1, 1/"a", 3]`, the definition of a function whose
  body has a static type error, and `a(x, y) = x + y` after `g(t) = 2a(t)`.

- **Epsil: a function whose `while` or `if` condition is not a boolean gives one
  diagnostic** (CE-2553). With `let n = 3`, the definition
  `function h() { while n { break } }` gave the static error
  ``expected `boolean`, got `number` at `n` `` and a second error,
  `Invalid function () => Loop(…)`, that showed the internal form of the loop. A
  definition that cannot be installed because its body holds an error now gives
  that error as its value, also when the error is in the condition of an `if` or
  a `while`, or in a list literal, so the run does not report it a second time.
  Such a function is not defined, as before.

- **In Epsil, a call of a hold function whose argument reads a variable of the
  calling function in the operand of `Expand`, `Simplify`, `N` or another
  operator that holds its operands is the new error
  `held-argument-reads-caller-local`** (CE-2521). The result kept the name of
  the variable. With `hold id(e) = e`,
  `function f(p) { id(Expand(p*(x+1)^2)) }; f(2)` gave `p·x^2 + 2·p·x + p`; it
  now gives this error, which names `p`. `function f(p) { id(Head(p + x)) }`
  gives `Add` as before, but `id(id(Head(p + x)))` is the error too. Evaluate
  the expression into a local first (`let e = Expand(p*(x+1)^2); id(e)`), or
  give the variable as an argument of the hold function. A variable in the
  operand of `Hold` is not this error.

## 0.213.0 _2026-12-06_

### Breaking Changes

- **`ExtendedGCD(a₁, …, aₙ)` is `(g, [x₁, …, xₙ])`: the GCD and a `List` of the
  Bézout coefficients, typed `tuple<integer, list<integer^n>>`** (#672,
  contributed by [enumeratio](https://github.com/enumeratio)). It was the flat
  tuple `(g, x₁, …, xₙ)`; Wolfram nests the coefficients too,
  `{g, {x₁, …, xₙ}}`. `ExtendedGCD(12, 18)` was `(6, -1, 1)` and is
  `(6, [-1, 1])`; `ExtendedGCD(12, 18, 27)` was `(3, 4, -4, 1)` and is
  `(3, [4, -4, 1])`. One operand is accepted: `ExtendedGCD(-12)` was a `missing`
  error and is `(12, [-1])`. When every operand is 0, every coefficient is 0:
  `ExtendedGCD(0, 0)` was `(0, 1, 0)` and is `(0, [0, 0])`. Read the GCD with
  `First` and the coefficients with `Second`. Compiled code still declines
  `ExtendedGCD`.

- **The `broadcastable` flag of an operator definition is removed: the signature
  alone says which parameters map** (CE-2510). The flag was deprecated in
  0.209.0; it mapped every parameter.
  - A definition or an extension (`{ extend: true }`) that gives the key
    `broadcastable` throws an error, with `true` and with `false`. Declare each
    parameter that maps over a collection as `broadcastable<T>` instead: with
    `signature: '(x: broadcastable<number>, L: list<number>) -> number'`, a list
    at `x` maps the call and `L` is taken whole.
  - A boxed operator definition has no `broadcastable` property. To ask whether
    an operator maps every collection operand element by element, call the new
    function `mapsEveryOperand(def)`: it is `true` for `Add`, `Sin` and `Less`,
    `false` for `Max` and `Take`, and gives the value that the property had for
    every definition.
  - A copy of a boxed definition (`{ ...ce.lookupDefinition('Sin').operator }`)
    and an extension map as the original while the types of the parameters are
    the same. When they differ, the new signature decides: a copy of `Sin` with
    `signature: '(number) -> number'` takes its argument whole, and a list is an
    `incompatible-type` error. To use a library handler without the mapping,
    declare a new definition with that handler instead of a copy. An extension
    that adds an overload (`addSignature`) keeps the mapping when no parameter
    of the added overload takes a list or a tuple whole
    (`'(string) -> number'`). An added overload that takes one whole
    (`'(list<real>) -> real'`) ends it: the handler receives each collection
    argument whole.
  - The declared signatures of twelve operators now show `broadcastable<T>`:
    `Add`, `Equal`, `NotEqual`, `Less`, `Greater`, `LessEqual`, `GreaterEqual`,
    `String`, `Remainder`, `Conjugate`, `Chop` and `Symbol`. For example `Add`
    is `(broadcastable<value>+) -> value` and `Remainder` is
    `(broadcastable<T>, broadcastable<T>) -> T where T: number`. Their values
    and the types of their calls are unchanged. The type of the symbol `Symbol`
    (`ce.box('Symbol').type`) was `function` and is `(any*) -> unknown`.
  - The two defects of the flag on a host operator end with it: a call typed as
    a list that gave one value (CE-2492), and the type of a call with a generic
    `broadcastable<T>` parameter that did not hold its value (CE-2043).

### New Features

- **The option `containWrites` of `executeEpsil()` and `executeEpsilAsync()`
  keeps the writes of a program in the scope of the run** (CE-2488), for a host
  that runs a program it did not write, such as an answer check or a tool of an
  assistant. The program reads the names of the scopes around it, and a write to
  them changes nothing and gives the error value
  `["Error", ["ErrorCode", "write-outside-run", name]]`: with `let draw = 1`
  outside the run, `Evaluate(Parse("\\mathrm{draw} := 43"))`, `draw = 2` and
  `L[1] = 9` are refused, also in a function of an outer scope that the program
  calls. A `type`, `protocol` or conformance statement is refused, and so is a
  store into an array or an object that existed before the run. A `let` of the
  program declares a name of the run, which it can change. The option requires
  the `interpret` mode.

- **`IsExpanded`, `IsCollected`, `IsFactored` and `IsLowestTerms` test the
  written form of an expression**, for example the form of an answer to
  "expand", "factorise" or "reduce the fraction". Wrap the expression in `Hold`
  to read it as written, from a parse with `form: "raw"`:
  `["IsLowestTerms", ["Hold", ["Divide", 2, 4]]]` is `False`, and
  `IsExpanded(Hold((a + b)^2))` is `False` while
  `IsExpanded(Hold(a^2 + 2a*b + b^2))` is `True`. `IsFactored` accepts
  `(x - 1)(x + 1)` and `2(3x + 2)`, and refuses `x^2 - 1`, `6x + 4` and
  `(x + 1)(x + 1)`. An operand that is not held is read in its canonical form,
  which already reduces `2/4` to `1/2`.

- **The method `expr.checkIdentity(other)` tells two expressions that differ at
  a point from two that the engine could not decide.** For both,
  `isIdenticallyEqual()` gives `undefined`, since an assumption could make the
  two equal. `checkIdentity()` gives `{ result: 'identical' }`,
  `{ result: 'undecided' }`, or `{ result: 'different', at }`, where `at` is a
  point of the free variables at which the two expressions have finite values
  that differ: `ce.parse('x+1').checkIdentity(ce.parse('x+2'))` gives
  `{ result: 'different', at: { x: 0 } }`. A point is in the type of each
  variable (with `n: integer`, `(-1)^{2n}` against `1` is `'undecided'`), and an
  assumption on a free variable gives `'undecided'`. Use it to check the answer
  of a reader.

- **The option `allocationLimit` of `executeEpsil()` and `executeEpsilAsync()`
  stops a program that allocates without bound** before it exhausts the memory
  of the host, which a time limit cannot do: a browser tab can run out of memory
  in a few seconds. The limit is the number of elements that the collections
  made during the run may have in total (the operands of a list or another
  expression, the code units of a string, the cells of an array, the entries of
  a dictionary, the fields of an object). Over it, the run ends with the error
  value `["Error", message, "allocation-limit"]`, as it does with `"timeout"`
  for `timeLimitMs`. With `{ allocationLimit: 1_000_000 }`, a program that sets
  `let xs = [1, 2, 3, 4]` and then runs
  `for i in 1..30 { xs = sort(join(xs, xs)) }` ends with this error after about
  a million elements; with no limit, it goes on to make a list of 2³² elements.
  The count is the total of what the run makes, also of the collections that it
  drops. A collection is counted when it is made, so one operation can make one
  collection past the limit before the run ends, and the collections made by the
  code of a compiled statement are not counted.

### Improvements

- **In Epsil, a sum of strings names `join`.** `"hello" + "world"` gave the
  diagnostic
  ``Type error: expected `number`, got `string` at `hello` in `"hello" + "world"` ``.
  It now gives ``Use `join` to concatenate strings``, with the code
  `add-of-strings`, the range of the sum and the fixit `join("hello", "world")`.
  For `s += "b"` on a string, the fixit is `s = join(s, "b")`. A sum with an
  operand that is not a string (`"n = " + n`) keeps its type error.

- **More common LaTeX notations are read, and more written forms read back as
  the same expression** (CE-2512).
  - `A^*` and `A^{*}` are `ConjugateTranspose(A)`, as `A^\ast` is; they were
    `Superstar(A)`. On a number set, `\mathbb{Z}^*` stays `Superstar` and is
    written `\mathbb{Z}^*` (it was `\mathrm{Superstar}(\mathbb{Z})`).
  - `A^{\mathsf{T}}` and `A^{\mathrm{T}}` are `Transpose(A)`. They were a power
    of `True` and of the unit tesla.
  - A spacing command after the variable of a quantifier separates it from the
    body: `\forall x\; P(x)` and `\exists x \quad P(x)` read as with a comma.
    They were a product `P·x`. After a condition (`\forall x \in S\; P(x)`), a
    spacing command is not a separator: write a comma.
  - In a set, a bar after the element is the set-builder separator when the
    condition reaches the closing brace: `\{x \in \mathbb{R} | x > 0\}` reads as
    with `\mid`. It was the error `expected-set-builder-separator`, which is no
    longer reported.
  - `\norm{x}` is `Norm(x)`, as `\|x\|` is; it was an error.
  - `\Pr(A)` is the function `Pr`, as `\operatorname{Pr}(A)` is, and is written
    `\Pr(A)`. `\subsetneqq` and `\varsubsetneq` are `Subset`; `\supsetneqq` and
    `\varsupsetneqq` are `Superset`. They were errors.
  - A comma at the end of the input (`a^2+b^2=c^2,`) is ignored, as a period is.
    It gave a tuple of one element; write `(x,)` for one.
  - `BigO(n)` is written `\mathcal{O}\left(n\right)`. It was written
    `O\left(n\right)`, which reads back as a call of a function `O`.
  - `Norm(x, 2)` is written `\left\Vert x\right\Vert_2`, and `Norm(x)` without a
    subscript. Both were written without one.
  - The first derivative of an expression that has another variable than the one
    of the derivative is written with `\partial`: `D(f(x, y), x)` is
    `\frac{\partial f(x, y)}{\partial x}`. It was written with `\mathrm{d}`.
    Both spellings read back as the same `D`.

- **A new operator `MatrixSpace(F, m, n)` is the set of the m×n matrices with
  entries in the number set `F`** (CE-2512). `\mathbb{R}^{2\times 2}` is
  `MatrixSpace(RealNumbers, 2, 2)`, of type `set<matrix<real^(2x2)>>`, and is
  written back with the `\times`. It was `Power(RealNumbers, 4)`, written
  `\mathbb{R}^4`, and `\mathbb{R}^{m\times n}` was a power with the exponent
  `mn`. Only one `\times` between the dimensions gives a matrix space:
  `\mathbb{R}^n` and `\mathbb{R}^{m\cdot n}` are vector spaces (see below), and
  `A^{m\times n}` keeps its reading. A dimension is a positive integer or a
  symbol. `Element` decides the membership of a matrix literal from its shape
  and its entries (`[[1, 2], [3, 4]] \in \mathbb{R}^{2\times 2}` is `True`, a
  2×3 matrix or a complex entry gives `False`), and of a symbol from its
  declared type (`A` of type `matrix<real^2x2>` is a member). `MatrixSpace` does
  not compile.

- **A new operator `VectorSpace(F, n)` is the set of the vectors of n entries in
  the number set `F`.** `\mathbb{R}^n` is `VectorSpace(RealNumbers, n)`, of type
  `set<tuple | vector<real>>`, and `\mathbb{C}^2` is
  `VectorSpace(ComplexNumbers, 2)`, of type
  `set<tuple<complex, complex> | vector<complex^2>>`. They were
  `Power(RealNumbers, n)` and `Square(ComplexNumbers)`, whose evaluation is an
  error. The exponent is a positive integer, a symbol, or a sum, a difference or
  a product of those (`\mathbb{R}^{n+1}`, `\mathbb{R}^{2n}`). The other
  superscripts of a set keep their reading (`\mathbb{R}^1`, `\mathbb{R}^+`,
  `\mathbb{Z}^*`, `\R^c`, `\R^T`, `\R^{-1}`), and `\mathbb{R}^{2\times 3}` is a
  matrix space. `Element` decides the membership of a list or a tuple literal
  from its length and its entries: `[1, 2, 3] \in \mathbb{R}^3` and the point
  `(1, 2) \in \mathbb{R}^2` are `True`; a list of another length, a matrix or a
  complex entry gives `False`; a column vector is not decided. A symbol is
  decided from its declared type (`v` of type `vector<real^2>` or
  `tuple<real, real>` is a member of `\mathbb{R}^2`). `VectorSpace` does not
  compile.

- **Popular notations that had another meaning use the type of their operand**
  (CE-2512). Each reading of before stays for the operands it was made for.
  - `\bar{z}` is `Conjugate(z)`, as `\overline{z}` is. It is `Mean(x)` only over
    a list: a symbol declared as a list, a vector or a tuple, or a list literal
    (`\bar{[1, 2, 3]}`). It was `Mean(z)` over every symbol.
  - `\mathbb{P}(A)` is an application of the function `P_doublestruck`; it was
    `Primes(A)`. A bare `\mathbb{P}` is still `Primes`. `\mathbb{E}[X]` is
    `E_doublestruck(X)`, as `\mathbb{E}(X)` is; it was the index
    `At(E_doublestruck, X)`, which it stays when `E_doublestruck` is declared.
  - `A^c`, `A^{c}` and `\overline{A}` are `Complement(A)` when `A` is a set: a
    symbol declared as a set, a number set such as `\mathbb{Q}`, or a set
    expression (`(A \cup B)^c`). Otherwise they are a power and a conjugate, as
    before. A braced number set with a closure, `\overline{\mathbb{R}}`, keeps
    the conjugate reading. `Complement` of a compound set is written with
    parentheses, `(A\cup B)^\complement`; it was written `A\cup B^\complement`,
    which reads back as the union of `A` and the complement of `B`.
  - The new parse option `bareLogBase` gives the base of a `\log` with no
    subscript: `10` (the default, `Log(x)`) or `"e"`, with which
    `ce.parse("\\log x", { bareLogBase: "e" })` is `Ln(x)`. The serialize option
    `bareLogBase` is its counterpart: with `"e"`, `Log(x)` is written
    `\log_{10}(x)`, which reads back as `Log(x)`, and `Ln(x)` is still written
    `\ln(x)`. A host that parses the LaTeX it stores again passes the same value
    to both (CE-2532).
  - With a ComputeEngine, `\text{Var}(X)` is `Var(X)`, as
    `\operatorname{Var}(X)` is: a word in `\text{…}` that starts with an
    uppercase letter and is directly followed by a parenthesis is the name of a
    function. It was the text `Text('Var', X)`. A lowercase word
    (`\text{when}`), a keyword, a word with a reading of its own, the name of a
    library operator (`\text{If}`, `\text{Hold}`), a symbol declared as a value
    that is not a function, and a word followed by a space keep the text
    reading. A parser with no engine (`parse()` from the LaTeX syntax module)
    keeps the text reading for every word.
  - `\mathbf{u} \cdot \mathbf{v}` is `Dot(u_bold, v_bold)` when both bold
    symbols are declared as vectors (`ce.declare("u_bold", "vector")`).
    Otherwise it is a product, as before.

- **The LaTeX that the engine writes uses the forms that most writers use**
  (CE-2512). Each new form reads back as the same expression, and each old form
  is still read.
  - An exponential is written `\exponentialE^{2x}` for every exponent; it was
    `\exp(2x)` when the exponent was not a symbol or a number. The round trip
    holds after canonicalization: a non-canonical parse, or a standalone
    `LatexSyntax`, reads `\exponentialE^{2x}` as `Power(ExponentialE, 2x)` and
    `\exp(2x)` as `Exp(2x)`.
  - A function without a notation of its own is written with `\operatorname{…}`:
    `\operatorname{Variance}(X)`, `\operatorname{mean}(X)`,
    `\operatorname{artanh}(x)`, `\operatorname{ceil}(x, 2)`, and a function of
    the user with a name of several letters, `\operatorname{speed}(t)`. They
    were written with `\mathrm{…}`. A name of one letter, and a name whose
    `\operatorname{…}` reads as another function (a function of the user named
    `mod` or `var`), keep `\mathrm{…}`.
  - The first subscript of a symbol name is upright when it is a word of three
    or more letters: `v_out` is written `v_{\mathrm{out}}`; it was `v_{out}`.
    `x_ij` is still written `x_{ij}`.
  - An absolute value is written `\left|-x\right|`; it was `\vert-x\vert`, which
    TeX spaces as a subtraction.
  - A proper subset is written `A\subsetneq B`, and a proper superset
    `A\supsetneq B`; they were `\subset` and `\supset`.
  - An assignment is written `x\coloneqq 5`, in a `where` clause and after `let`
    too; it was `x\coloneq 5`, which is still read.
  - A bold symbol is written `\boldsymbol{v}` (bold italic); it was
    `\mathbf{v}`.
  - The differential of an integral is written `\differentialD x`; it was
    `\mathrm{d}x`. A derivative keeps `\frac{\mathrm{d}}{\mathrm{d}x}`.
  - New serialization style options, each with the previous form as its default,
    except `absoluteValueStyle`: `absoluteValueStyle` (`"left-right"`, `"lvert"`
    or `"bar"`), `differentialSpaceStyle` (`"thin-space"` or `"none"`),
    `openIntervalStyle` (`"parentheses"` or `"reversed-brackets"`:
    `x\in\rbrack a, b\lbrack` for an open interval; a half-open interval keeps a
    parenthesis), `inequalityStyle` (`"le"` or `"leqslant"`), `emptySetStyle`
    (`"emptyset"` or `"varnothing"`) and `impliesStyle` (`"implies"` or
    `"Rightarrow"`).

### Behavior Changes

The text of an Epsil diagnostic (`epsilDiagnosticMessage()`) changed. The codes,
the arguments and the ranges of the diagnostics did not, except where stated. A
host that compares the text must read the code instead.

- **The text of a type error or a runtime error no longer quotes the source that
  the range of the diagnostic names.** For `let x = 5; x + "a"`, the text was
  ``Type error: expected `number`, got `string` at `a` in `x + "a"` `` and is
  now ``Expected `number`, got `string` ``; the range is `"a"`. The text names
  an operand only when the range is wider than the operand: `let t = 1; t()`
  gives ``Expected a function, got `number` at `t` ``, with the range `t()`. The
  `message` of the diagnostic keeps the description with the operand and the
  call in error (`message[1]`, `message[2]`); when the range is the operand, it
  has the shorter description as `message[4]`.
- **The text of an error has no label.** It started with `Type error:`,
  `Static error:` or `Runtime error:`; it now starts with the description, with
  a capital. A message that the program wrote (`Error("n is negative")`) is
  unchanged. The code of the diagnostic (`static-type-error`, `runtime-error`)
  tells an error of the static check from an error of the run. The `epsil`
  command line prints the error of the last statement in the same way.
- **The run no longer reports an error that the static check reported.** A
  `runtime-error` diagnostic with the engine code and the range of a diagnostic
  of the check is left out: `let s = "x"; print(s * 2); 1` gave two diagnostics
  on `s` and now gives one. The same holds for a sum of strings and for
  `xs.push(3)`.
- **Code in the text of a diagnostic is between backticks.** Names, types and
  fragments of source were between double quotes in most sentences
  (`Unknown function "foo"`) and between backticks in the others. The messages
  of the type parser, which `ce.type()` throws, changed in the same way:
  `Unknown type "T"` is now ``Unknown type `T` ``.
- **Many sentences are reworded.** A sentence says what is wrong and then what
  to write; the reason is in the explanation of the code (`epsil doc <code>`).
  For `let x = 1; let x = 2`, the text was
  `Static error: variable redeclaration: x` and is now
  `` `x` is already declared in this scope. Choose another name. To change the value of a variable, write `x = …` ``.
  The sentences no longer say "host", "conformance" or "lambda".
- **Every diagnostic code has a sentence.** 41 codes had none and were shown as
  the code with spaces: `match irrefutable case: x` is now
  ``The pattern `x` matches every value, so the cases after it never run. Move this case to the end, or write `== x` to compare with the value of `x` ``.
- **The Epsil guides and the explanations of the codes say "function literal"**
  for a function written with `=>`, where they said "lambda" or "anonymous
  function".
- **The text of the engine's error messages changed; the codes did not.** A
  name, an operator, a type, a library name, an option name or a fragment of
  source in a message is now between backticks, as in the Epsil diagnostics,
  where it was between double quotes or single quotes
  (`Cannot assign a value to the constant "Pi"` is now
  ``Cannot assign a value to the constant `Pi` ``). A string value that a
  message quotes keeps its double quotes inside the backticks (`` `"srgb"` ``).
  This covers the messages of `ce.declare()`, `ce.assign()`, the libraries and
  operator definitions, the compiler (`compile()`, the broadcast runtime),
  `canCompile()` diagnostics, the options of `ce.parse()` and of the LaTeX
  serializer, and the `epsil` command line and MCP server. A program that
  compares the text of a message must read the error class, the error `code` or
  the `ErrorCode` instead. The reason of a compile decline and the errors of
  mutable arrays now also write each type, operator and name between backticks:
  `an argument of sq that is not real` is now
  ``an argument of `sq` that is not `real` ``, and
  `a store of a value of type string in an array<color>` is now
  ``a store of a value of type `string` in an `array<color>` ``.

- **A list that holds a character is refused at a parameter whose element type
  is `string`** (CE-2331), as a character is refused at a parameter of type
  `string`. With `function first(xs: list<string>) -> string { xs[1] }`,
  `first(["x", "ab"[1]])` is now an `incompatible-type` error; in 0.211.0 it
  gave `"x"`, while `first(characters("ab"))` was already an error. Since
  0.210.3, a local whose first value is a list of characters has the type
  `list<character | string>`, so a callback that `map` applies to the chunks of
  that local accepts chunks of characters and strings without this exception.
  Convert the characters first: `map(c => String(c), xs)`.

- **`simplify()` puts a sum of polynomial quotients over one denominator only
  when a common factor cancels** (CE-2451). In 0.212.0, `(1/x + 1/y).simplify()`
  was `(x + y)/(xy)` and `(1/x - 1/y).simplify()` was `(-x + y)/(xy)`, while
  `2/x + 3/y` and `1/x + 1/y + 1/z` were unchanged. `1/x + 1/y` and `1/x - 1/y`
  now stay sums. `simplify()` of `(a^2 - b^2)/(a + b) - (a^2 - b^2)/(a - b)` is
  still `-2b`.

### Resolved Issues

- **Epsil: a missing closing bracket inside a block is one error, not two.** In
  `function f(x) { let y = (1 + x }` the unclosed `(` took the `}` of the block,
  and the `{` of the function was reported as unclosed too. The `}` now closes
  the block, and "Expected closing bracket `)`" is the only error. A closer that
  no open bracket expects (`(1 + 2]`) is still skipped.

- **Epsil: one mistake gives one error, at the place of the mistake.**
  - A function body written with braces and no `do`,
    `timer(100, t => { let s = 0 … })`, gave five errors. It gives one, "Write a
    block as `do { … }`", at the `{`, with a fixit that inserts `do`.
  - A missing operand or value before the next line (`let a = 1 +` or `let a =`,
    then `let b = 2`) was reported on the next line, as an unexpected `b`. The
    error is at the `+` or the `=`, and the next statement parses. So is a dot
    with no field name at the end of a line (`[1, 2].`).
  - A missing comma between two elements (`[1 2, 3]`, `max(1 2)`) gave "Expected
    closing bracket" and "Unexpected symbol". It gives "Expected `,`", with a
    fixit that inserts the comma, and the list keeps its elements. A `;` between
    elements (`[1; 2; 3]`) gives the same error, with a fixit that replaces it.
  - A second, generic error at the place of an error is no longer reported:
    `1 + * 2` gives "Expected an expression" once.

- **Epsil: the habits of other languages get a message that gives the Epsil
  spelling,** where they gave "Unexpected symbol" (new code
  `other-language-syntax`): `return x` ("a function gives the value of its last
  expression"; the fixit removes `return` when it ends a function body), `i++`
  and `i--` (fixit `i += 1`), `elif` (fixit `else if`), a `#` comment (fixit
  `//`), `def f(x):` (with its indented body, one error), `function(x) { … }` as
  a value (fixit `(x) => do { … }`) and `for (let i = 0; i < 3; i++)`. A missing
  `=` (`let a 3`) and a missing `in` (`for i 1..3`) give "Expected `=`" and
  "Expected `in`", with a fixit. `return(1)` was read as a call of an unknown
  function `return` and gave the wrong value with no error.

- **In Epsil, a `hold` function defined in a function body or a block is a hold
  function** (CE-2517). It was an ordinary local function: its arguments were
  evaluated before the call, and a `bind` parameter bound nothing. With
  `let a = 3`, `do { hold f(e) = head(e); f(a + 1) }` gave `Integer`; it now
  gives `Add`, as at the top level. With
  `function f(q) { hold g(body, bind i, n) = sum(body, (i, 1, n)); g(q^2, q, 3) }`,
  `f(2)` gave `12`; it now gives `14`. The body can also read a parameter of the
  function that the call binds (CE-2519): with `sum(body, (i, 1, n)) + q` as the
  body, `f(2)` gives `16`.

- **`subs()` renames a function parameter that would capture the variable of a
  derivative** (CE-2505). With `x` assigned `5`,
  `["Function", ["D", ["Multiply", "x", ["Power", "y", 2]], "y"], "x"]` with `y`
  replaced by `x` gave a function whose value at `2` was `8`; the parameter is
  now renamed to `x_1`, and the value is `20` (`2·x·y` at `x = 2`, `y = 5`). The
  same applies to the expansion variable of `Series` and to the variable of an
  indefinite `Integrate`. `D(x²y³, x, y)` with `x` replaced by `2`, and then `y`
  replaced by `x`, gave `24x`; it now gives `12x^2`.

- **A function defined as a determinant, applied to a symbol with no value,
  gives the polynomial** (CE-2501). After
  `f(x) := \det\begin{pmatrix}2-x&1\\1&2-x\end{pmatrix}`, `f(y)` gave
  `Determinant([[2 - y, 1], [1, 2 - y]])`; it now gives `y^2 - 4y + 3`, as the
  same determinant written with `y` does.

- **An integer is its own `Floor`, `Ceil`, `Round` and `Truncate`, a real is its
  own real part, and a factor divides a product** (#694, contributed by
  [enumeratio](https://github.com/enumeratio)). These expressions stayed as
  written. With `a` and `b` declared `integer`, `Floor(a)`, `Ceil(a)`,
  `Round(a)` and `Truncate(a)` now give `a`, `Fract(a)` gives `0`, and
  `Divides(a, a·b)`, `Divides(a, a^2)` and `Divides(3, 6a)` give `True`. With
  `r` declared `real`, or after `ce.assume(r > 0)`, `Re(r)` and `Conjugate(r)`
  give `r` and `Im(r)` gives `0`. `evaluate()`, `.N()` and `simplify()` give the
  same result. `simplify()` also moves an integer term out of `Floor` and
  `Ceil`, and drops it from `Fract`: with `y` declared `real`, `Floor(y + 1)`
  simplifies to `Floor(y) + 1` and `Fract(y + 1)` to `Fract(y)`, while
  `evaluate()` keeps them as written. `Round(y + 1)` and `Truncate(y + 1)` are
  not rewritten: a tie that goes to the even integer, and a truncation across 0,
  do not follow an integer shift.

- **`subs()` that replaces the variables of a derivative or of an indefinite
  integral by values one at a time gives the same value as one `subs()` that
  replaces them together** (CE-2475). With `d = D(x²y³, x, y)`,
  `d.subs({x: 2}).subs({y: 3}).evaluate()` gave `54x`, not `108`. The same error
  occurred for a derivative in the body of a function literal, a `Sum` or a
  `Block`: in a `Block` with a local `a`, the value was an error that `a` is
  read before its initialization.

- **In Epsil, a set-builder that stays symbolic keeps its variable when a
  parameter or a variable has the same name** (CE-2483).
  `function f(k) { Set(k, Condition(k > 0)) }; f(5)` gave
  `Set(5, Condition(5 > 0))`; it now gives `Set(k, Condition(k > 0))`, as
  `function f(p) { Set(k, Condition(k > 0)) }; f(5)` does. The same applied to a
  set-builder stored by `let`: `let k = 5; let s = Set(k, Condition(k > 0))`
  stored `Set(5, Condition(k > 0))`. The domain of a membership still reads the
  parameter: `function f(k) { Set(k, Condition(Element(k, [1, k]))) }; f(3)`
  gives `Set(1, 2, 3)`.

- **In a function, an integral with no limits, inside the argument of a nested
  call of a hold function, integrates in the variables that the same integral
  gets outside a nested call** (CE-2479). A local of the function was a variable
  too:

  ```
  hold id(e) = e
  function f(p) { id(id(Integrate(p * x^2))) }
  f(2)  // was an integral in p and x, now Integrate(Function(2x², x))
  ```

  This is the value of `id(Integrate(p * x^2))`. A local of the function has a
  value there, so it is not a variable: with `function f(x)`,
  `id(id(Integrate(x^2)))` at `f(5)` gave an integral in `x` and now gives the
  integral of `25` with no variable, as `id(Integrate(x^2))` does. A shorthand
  integrand with `_` reads the locals too (CE-2495): `id(id(Integrate(_ * p)))`
  at `f(2)` gave `Integrate(Function(_1·p, _1))` and now gives
  `Integrate(Function(2·_1, _1))`.

- **In a function, a call of a function that is not declared, inside the
  argument of a nested call of a hold function, reads the locals of the
  function** (CE-2511):

  ```
  hold id(e) = e
  function f(q) { id(id(g(q, x))) }
  f(2)  // was g(q, x), now g(2, x)
  ```

  This is the value of `id(g(q, x))`. The same for `id(id(1 + g(q)))`, which
  gave `g(q) + 1` and now gives `1 + g(2)`, and for
  `id(id(Integrate(g(q, x))))`, which gave `Integrate(g(q, x))` and now gives
  `Integrate(g(2, x))`. A call of a function that a block in the argument
  declares reads the locals too: `id(id(do { function g(x) { x * 10 }; g(q) }))`
  gave `10q` and now gives `20`.

- **In a function, a function that a block declares, inside the argument of a
  nested call of a hold function, reads the locals of the function** (CE-2509):

  ```
  hold id(e) = e
  function f(p) { id(id(do { function g(x) { p * x^2 }; g(3) })) }
  f(2)  // was 9p, now 18
  ```

  This is the value of `id(do { function g(x) { p * x^2 }; g(3) })`, and of the
  same block with `let g = (x) => p * x^2`. With `D(p * x^2)` as the body of
  `g`, the value was `6p` and is now `12`. A return type, an effect or a type
  parameter of `g` (`function g(x) -> real { p * x }`), and a type ascription
  (`Typed(p + 1, "integer")`), read the local too.

- **In a function, a derivative or a series with no variable whose formula has a
  local of the function and an unknown, inside the argument of a nested call of
  a hold function, reads the local** (CE-2507):

  ```
  hold id(e) = e
  function f(p) { id(id(D(p * y))) }
  f(2)  // was D(p·y), now 2
  ```

  This is the value of `id(D(p * y))`: the variable is chosen with the local
  replaced by its value. `id(id(D(p * t^2 + Length("ab"))))` gave
  `D(p·t^2 + Length("ab"))` and now gives `4t`. When no variable can be chosen,
  the local is read too: `id(id(D(p * y * z)))` gave `D(p·y·z)` and now gives
  `D(2·y·z)`.

- **In a function, an integral with no limits of a call of a local that holds a
  function, inside the argument of a nested call of a hold function, reads the
  local** (CE-2499):

  ```
  hold id(e) = e
  function f(p) { id(id(Integrate(p(x)))) }
  f((t) => t^2)  // was Integrate(p(x)), now Integrate(Function(x², x))
  ```

  This is the value of `id(Integrate(p(x)))`.

- **In a function, a derivative, an integral or a limit that writes no variable
  and names a local of a block or the index of a sum, inside the argument of a
  nested call of a hold function, reads the locals of the function** (CE-2493):

  ```
  hold id(e) = e
  function f(p) { id(id(do { let x = 3; D(p * x^2) })) }
  f(2)  // was 6p, now 12
  ```

  This is the value of `id(do { let x = 3; D(p * x^2) })`. The same applies to
  `Integrate(p * x)` in the block, to a function literal in a local of the
  block, and to `id(id(Sum(D(p * k * x^2), k, 1, 2)))`, which gave `6px` and now
  gives `12x`.

- **In Epsil, a call of a hold function in the argument of a call of a hold
  function is evaluated when its value has a variable with no value** (CE-2477).
  With `hold id(e) = e`, `id(id(x + 1))` stayed `id(id(x + 1))`; it now gives
  `x + 1`, as `id(x + 1)` does. The same applied to two functions with the same
  body, such as `id(g(x + 1))` with `hold g(e) = e`, on the synchronous and the
  asynchronous routes. A recursive hold function called with a variable with no
  value still stays unevaluated: with `hold r(e) = r(e + 1)`, `r(x)` is `r(x)`.

- **`simplify()` simplifies a square root or an n-th root that is a term of a
  sum** (CE-2481). With `x > 0` assumed, or `x` declared `real<0..>`,
  `√(x²) + 1` stayed `√(x²) + 1` although `√(x²)` alone gave `x`; it now gives
  `x + 1`, and `x − √(x²)` gives `0`. Without a sign for `x`, `√(x²) + 1` gives
  `|x| + 1`.

- **`simplify()` simplifies an absolute value or a root that is a term of the
  numerator or the denominator of a quotient** (CE-2489). With `x > 0` assumed,
  `(|x| + 1)/y` and `(√(x²) + 1)/y` stayed as written although `|x| + 1` alone
  gave `x + 1`; they now give `(x + 1)/y`, and `(|x| + 1)/(x + 1)` gives `1`.

- **`simplify()` gives `x^n` in place of `|x|^n` when it takes a perfect power
  of a real `x` out of an even root, if `x ≥ 0` or `n` is even** (CE-2491). For
  a real `x`, `√(x⁵)` gave `|x|²·√x` and now gives `x^{5/2}`, with or without
  `x > 0`, and `√(x⁵) − x²·√x` gives `0`. `√(x⁴y)` gave `|x|²·√y` and now gives
  `x²·√y`. When `n` is odd and `x` has no sign, the factor stays in an absolute
  value: `√(x³)` gives `|x|·√x` and `√(x⁷)` gives `|x|³·√x`.

- **`simplify()` and a product keep `√(x·y)` as one root when two factors can be
  negative** (CE-2503). For a real `x` and `y`, `√(x³y)` gave `|x|·√x·√y` and
  `x·√(xy)` gave `x^{3/2}·√y`, which have the wrong sign at `x = y = -1`. They
  now give `|x|·√(xy)` and `x·√(xy)`. A root of a product is split into a
  product of roots only when all the factors but one are `≥ 0`: with `p > 0`,
  `√(px)·√x` still gives `x·√p`.

- **The complex `EllipticPi` is accurate when a branch point of the integrand of
  R_J is next to the integration path** (CE-2443).
  `EllipticPi(2 − 10⁻¹⁵i, π/2 + i, 0.3)` gave `-0.151894 - 2.540937i` and now
  gives `-0.15182298474781 - 2.54101664107880i`, as mpmath gives; the error was
  the same for `2 − 10⁻⁶i`. The integration segment of the complex R_J is now
  split at each singularity of the integrand.

- **The derivative of the absolute value of an expression with a non-real part
  stays unevaluated** (CE-2449). The rule `d|g| = Sign(g)·dg` holds only for a
  real `g`: `D(Abs(Sin(x) + ImaginaryUnit), x)` gave `cos(x)·Sign(sin(x) + i)`,
  which is `i` at `x = 0`, where the derivative of `√(sin(x)² + 1)` is `0`. The
  rule now applies only when no part of `g` is provably non-real (a complex
  literal, `i`, or a symbol declared `complex` or `imaginary`). `D(Abs(x), x)`
  is still `Sign(x)`.

- **`Factorial` folds at a half-integer, as `Gamma` does** (#686, contributed by
  [enumeratio](https://github.com/enumeratio)). `Factorial(1/2)` and
  `Factorial(-1/2)` stayed as written while `Gamma(3/2)` gave `√π/2`; they now
  give `√π/2` and `√π`, and `Factorial(-3/2)` gives `-2√π`, the values of
  `Gamma(x + 1)`. A float operand and `.N()` take the numeric path, and
  `Factorial(1/3)` stays exact.

- **`EllipticF(φ, 0)` and `EllipticE(φ, 0)` are `φ`, the infinities included**
  (#688, contributed by [enumeratio](https://github.com/enumeratio)).
  `EllipticF(∞, 0)` and `EllipticE(−∞, 0)` stayed as written, `EllipticF(x, 0)`
  stayed symbolic, and the compiled JavaScript gave `NaN` at an infinite
  amplitude; they now give `∞`, `−∞` and `x` (DLMF 19.6.1), on `evaluate()`,
  `.N()` and the compiled code.

- **The inverse circular functions fold a radical denominator at the special
  angles** (#690, contributed by [enumeratio](https://github.com/enumeratio)).
  `Arccsc(2/√(2+√2))` and `Arccsc(2/√(2−√2))` were left as written and now give
  `3π/8` and `π/8`; `Arcsec` of the same arguments gives `π/8` and `3π/8`,
  `Arctan(1/(√2−1))` gives `3π/8`, and the negative arguments reflect as for the
  table's own spellings. The table matched `√(4−2√2)` but not `2/√(2+√2)`, the
  same number, because the squares `4/(2+√2)` and `4−2√2` differ as written.

- **`simplify()` reduces `Tan`, `Sec`, `Cot`, `Csc` and `e^(2πim)` at an integer
  multiple of π** (#692, contributed by
  [enumeratio](https://github.com/enumeratio)). With `m` declared or assumed an
  integer, `Sin(πm)` and `Cos(πm)` already gave `0` and `(-1)^m`, but `Tan(πm)`,
  `Sec(πm)`, `Cot(πm)`, `Csc(πm)`, `e^(2πim)` and `e^(πim)` stayed as written.
  They now give `0`, `(-1)^m`, `~oo`, `~oo`, `1` and `(-1)^m`. `evaluate()` is
  unchanged: it does not read the declared integer.

- **`PolynomialGCD` of a polynomial with a product of sums inside a sum is
  correct** (CE-2445). Such an operand was read as the zero polynomial, so the
  GCD was the other operand, also when it did not divide the first:
  `PolynomialGCD((a+b)((a+b)a+b)+a, (a+b)^3, a)` gave `(a + b)^3`. Now the
  operand is expanded first, and this GCD is `1`.

- **A symbol declared again in a nested scope does not take the assumptions of
  the symbol of the same name in the enclosing scope** (CE-2235). After
  `ce.assume(x > 0)`, `ce.pushScope()` and `ce.declare('x', 'real')`, the inner
  `x` was positive: `\sqrt{x^2}` simplified to `x`, `x > 0` evaluated to `True`,
  and `ce.assume(x < 0)` was refused as a contradiction. Now the inner `x` has
  no sign, `\sqrt{x^2}` simplifies to `|x|`, and `ce.assume(x < 0)` gives
  `'ok'`. The assumptions of the inner `x` are not merged with those of the
  outer `x`, and the outer assumptions apply again after `ce.popScope()`. A
  declaration that replaces a symbol in the same scope (`ce.assume(x > 0)`, then
  `ce.declare('x', 'real')`) keeps its assumptions, as does a new declaration
  after `ce.undeclare()`.

- **A function whose parameter maps one level of a list gives the same cell for
  a symbol with no value, whatever the length of the list** (CE-2403). With
  `G := (a: broadcastable<number | list<number>>) ↦ 2a`, a short list gave a
  call or an error for each symbol, and a long list, which is mapped lazily,
  gave `2w`, the body applied to the symbol. Each cell is now the application of
  the function to the symbol, which waits for its value:

  ```
  w: number | string        G([w, w])  // now [ApplyWhole((a) => 2a, w), …], was [G(w), G(w)]
  v: list<number> | string  G([v, v])  // now [ApplyWhole((a) => 2a, v), …], was an error
  ```

  When the symbol gets a value, the cell binds it whole: with `v := [1, 2]`, the
  cell is `[2, 4]`, and with `v := "ab"` it is an `incompatible-type` error.

- **In Epsil, a set-builder in the argument of a hold function keeps its
  variable when the calling function has a parameter with the same name**
  (CE-2401). With `hold id(e) = e`,
  `function f(k) { id(Set(k, Condition(Element(k, [1, 2])))) }; f(100)` gave
  `Set(100, Condition(Element(k, [1, 2])))`; it now gives `Set(1, 2)`, as the
  same function without `id` does. The domain of the membership still reads the
  parameter: `function f(k) { id(Set(2 * k, Element(k, Range(1, k)))) }; f(3)`
  gives `Set(2, 4, 6)`.

- **`subs()` of the variable of an indefinite integral whose limit names no
  variable gives the antiderivative at that value** (CE-2397). With
  `e = ce.box(['Integrate', ['Multiply', 'y', 'z'], ['Limits', 'Nothing', 'Nothing', 'Nothing']])`,
  `e.subs({ y: 'b' }).evaluate()` gave `b·y·z`: the integrand was changed and
  then integrated in `y`. It now gives `z·b²/2`, as `Integrate(y·z, y)` does. In
  the structural and raw forms of an integrand that is a function literal,
  `Integrate(Function(y·z, y), Limits(Nothing, Nothing, Nothing))`, the variable
  is now free too: `freeVariables` lists `y`, and `subs()` gives the
  antiderivative at the value.

- **In Epsil, a local of a member of a conditional conformance can have the type
  of a clause variable or `Self`** (CE-2391). With
  `type list<T> is Sized where T is Sized { function size(self) -> string { let a: T = self[1]; a.size() } }`,
  each call of `size` gave the error `invalid-type-declaration`
  (`Unknown type "T"`). In the body, each clause variable is now the type that
  it has at the receiver, and `Self` is the head with these types: for
  `[1.5, 2.5].size()`, `T` is `real`, `Self` is `list<real>`, and `a` holds
  `1.5`. This applies to the annotation of a local (`let a: T`, `let s: Self`)
  and to a type test (`x is T`), not to a parameter of the member.

- **A function that assigns a list to its own parameter is no longer typed as
  returning a number** (CE-2389). With `K: (broadcastable<unknown>) -> number`,
  the function `x ↦ Block(x := [0, 0], K(x))` was typed
  `(x: unknown) -> number`, but its call gives the list `[1.5, 1.5]`. Its result
  type is now `list<list<any> | number | tuple> | number | tuple`, which admits
  a list. The same applies to `x + 1`, `2x` and `Sin(x)` after such an
  assignment. A parameter that the body assigns has the type `unknown`, so an
  operator that maps over lists reads it as a value that can be a list.

- **Under `.N()`, a rounding function or a comparison in a user function gives
  the exact result for a local copy of the argument, an argument that the body
  changed, and the argument of a deeper recursive call** (CE-2385). With
  `r := x ↦ Block(If(x < 30, Return(Floor(2x))), r(x − 1))`,
  `r((25! − 1)/(2·24!) + 18).N()` gave `59`; it now gives `58`, as `evaluate()`
  does. With `p := x ↦ Block(x := x − 10, If(x < 30, Return(Floor(x))), p(x))`,
  `p((25! − 1)/24!).N()` gave `15`; it now gives `14`. With `k := x ↦ h(x + 1)`
  and `h := x ↦ Block(If(x > 1, Return(Floor(x))), 0)`, `k((25! − 1)/24!).N()`
  gave `26`; it now gives `25`. The condition of an `If` in such a body reads
  the exact argument too.

- **A read of one element of a list comprehension at a positive index evaluates
  its collections once** (CE-2377). In Epsil, with `let c = 5`, the program
  `let L = [b for a in [1], b in (do { c = c + 1; [c] })]`, `let n = L[1]`,
  `[n, c]` gave `[7, 7]`: the read evaluated the collection one time more to
  count the elements. It now gives `[6, 6]`. The same applies to a list of one
  positive index, `L[[1]]`.

- **The last element of a list comprehension over a collection that draws random
  numbers is its last element, not `NaN`** (CE-2471). In Epsil, with
  `let L = [x for x in 1..5 if random() < 2]` and `let M = [x^2 for x in L]`,
  `last(M)` and `M[-1]` gave `NaN`, and `M[-2]` too. They now give `25`, and
  `M[-2]` gives `16`: a read from the end, a mask or a list of several indices
  of a comprehension whose collection or condition is not pure walks it once,
  and reads the elements of that walk. When the collection cannot be walked, the
  read stays unevaluated: with `let c = 5` and
  `let L = [b for a in [1], b in (do { c = c + 1; [c] })]`, `[L[-1], c]` gave
  `[NaN, 8]`, and gives `[L[-1], 5]`.

- **An element of a list, or the result of a call, piped into a protocol member
  named as a library function reaches the member** (CE-2335). With a type
  `Stack` that has a member `map`, `function f(s) { s[1] |> map(k => k) }` gave
  an `incompatible-type` error for `f([Stack(1, [])])`, and
  `same(s) |> map(k => k)` stayed unevaluated, where `s[1].map(k => k)` calls
  the member. The pipe now places such an expression by its value: a `Stack` is
  the receiver of the member, and a list goes to the library function `map`. An
  expression with an effect is evaluated once.

- **A function that adds up the rest, the first elements or the reverse of a sum
  of its list parameters gives the value** (CE-2333). With parameters `u` and
  `v` with no declared type, `((u, v) ↦ Sum(Rest(u + v)))([1, 2], [3, 4])`
  returned `Sum(Rest([1, 2] + [3, 4]))` unevaluated. It now gives `6`. The same
  applies to `Take`, `Drop`, `Most` and `Reverse` in place of `Rest`, to
  `Reduce` and `Product` in place of `Sum`, and to a `Map` over such a view:
  `Max(Map(x ↦ 2x, Take(u + v, 1)))` gives `8`.

- **A function call refused for the value of a variable is checked again after
  the variable gets a new value** (CE-2323). With `d` declared
  `(integer) -> integer`, `d := k ↦ 2k` and `n := 1.5`, the expression `d(n)` is
  an `incompatible-type` error. After `n := 2`, the same expression still
  evaluated to that error; it now evaluates to `4`. This applies to a function
  declared with a signature, to an operator declared with a signature, to a
  library function checked by its signature (`Sin`), to a function literal
  applied to the variable, and to a call inside a larger expression. It does not
  apply yet to arithmetic (`n - 1`, `\sqrt{n}`) or to `Lb`. The `isValid` flag
  and the type of the expression still describe the call as it was when the
  expression was made.

- **A function with a list parameter refuses a reversed or truncated list that
  holds an element of another type** (CE-2321). With `h` declared
  `(list<integer>) -> integer` and `h := x ↦ x[1]`, `h([1.5, 2])` is an
  `incompatible-type` error, but `h(Reverse([2, 1.5]))` ran the body and gave
  `1.5`: the argument evaluates to a lazy view, whose elements were not checked.
  When the call is evaluated, the elements of a view of at most 100 elements (a
  `Range`, or a `Reverse`, `Take` or `Drop` of a list) are now checked as the
  elements of a list are. A longer view, and a view that computes its elements
  (`Map`, `Filter`), are not checked.

  ```
  h(Reverse([2, 1.5]))   // was 1.5, now Error(incompatible-type, "list<integer>", "vector<real^2>")
  h(Take([1.5, 2], 1))   // was 1.5, now Error(incompatible-type, "list<integer>", "list<real>")
  h(Reverse([2, 1]))     // 1, as before
  ```

- **The type of a call of a function with a `broadcastable<T>` parameter holds
  its value when the argument can be a list or a value that the call does not
  map** (CE-2319). Three cases were typed as the list map only:
  - A signature that is not generic. With
    `f: (x: broadcastable<value>) -> tuple<value, value>` and
    `u: list<integer> | set<integer>`, `f(u)` was typed
    `list<tuple<value, value>>`, but the value for `u := Set(1, 2)` is one pair.
    The type is now `list<tuple<value, value>> | tuple<value, value>`.
  - A `T` that cannot hold a list, with a set or a string arm, which the
    parameter refuses. With
    `f: (x: broadcastable<T>) -> tuple<T, T> where T: number` and
    `u: integer | list<integer> | set<integer>`, `f(u)` was typed
    `list<tuple<integer, integer>>`, but the value for `u := 5` is `(5, 5)`. The
    type is now `list<tuple<integer, integer>> | tuple<integer, integer>`, and
    with `u: list<list<integer>> | set<integer>` it is
    `list<list<tuple<integer, integer>>>`.
  - An argument of type `indexed_collection<E>`, which can hold a tuple that the
    call binds whole. With `f: (x: broadcastable<T>) -> tuple<T, T>`, `f(u)` is
    now `list<tuple<integer, integer>> | tuple<tuple, tuple>` for
    `u: indexed_collection<integer>`.

- **The type of a call of a function with a parameter declared
  `broadcastable<number>` holds its value when the argument can hold a tuple
  that its type does not state** (CE-2315): a union with a tuple arm, an
  abstract collection such as `collection<integer>`, or `any`. The call maps
  such a tuple over its components. With
  `g: (x: broadcastable<number>) -> tuple<number, number>` and
  `b: list<real | tuple<real, real>>`, `g(b)` was typed
  `list<tuple<number, number>>`, but the value for `b := [1, (1, 2)]` is
  `[(1, 1), ((1, 1), (2, 2))]`. The type is now
  `list<tuple<number, number> | tuple<tuple<number, number>, tuple<number, number>>>`.
  Over an argument typed `any`, `value` or `expression`, the call is typed
  `R | tuple | list<R | tuple | list<any>>`, with `R` the result for one number,
  as over an argument of type `unknown`; over an abstract collection of elements
  `E`, it is a list of the results for `E` or a tuple.

- **In a function, a `let`, an assignment, a dictionary, a `Limit`, and a `D`,
  `Series` or `Integrate` whose variable is not written, inside the held operand
  of a nested call of a hold function, read the function's locals** (CE-2399).
  The call stayed unevaluated:

  ```
  hold id(e) = e
  function f(p) { id(id(do { let q = p; q * 3 })) }
  f(2)  // was the call id(id(…)), now 6
  ```

  `function f(p) { id(id(Limit(p * x, x, 1))) }; f(2)` now gives `2`, and
  `function f(p) { id(id(D(p * x^3))) }; f(2)` gives `6x²`. A variable that is
  not written is the one that the same node chooses outside a nested call:
  `function f(p) { id(id(Integrate(p * 3, Limits(Nothing, 0, 2)))) }; f(2)`
  integrates in `p` and gives `6`; it gave `12`. The target of an assignment,
  the key of a dictionary entry and the variable of a `Limit` stay names. An
  `Integrate` with no limit, and a `Limit` with a `To` operand, still keep the
  locals as names.

### Performance

- **Code compiled with `to: 'interval-js'` runs faster when it is mostly
  arithmetic, `Abs`, powers and comparisons.** This applies to sums,
  differences, products, quotients, absolute values, squares, integer powers and
  comparisons. For example, for a sum of 44 piecewise polynomial terms such as
  `x · c · Which(1 < |x|, 0, True, 3(1 − |x|)² − 2(1 − |x|)³)`, 10,000 intervals
  took about 179 ms and now take about 148 ms (one machine). The enclosures are
  the same.

## 0.212.0 _2026-12-05_

### New Features

- **The serialization option `tupleStyle: 'parentheses'` spells every tuple as a
  parenthesized list.** By default, a tuple with a list operand is spelled
  `\operatorname{Tuple}(…)`, because the parenthesized list parses back as a
  list of points (`PointList`). Use the new option for a display that is not
  parsed back: `ce.expr(['Tuple', ['List', 1, 2], ['List', 3, 4]])` gives
  `\operatorname{Tuple}(\bigl\lbrack1, 2\bigr\rbrack,\bigl\lbrack3, 4\bigr\rbrack)`
  with `toLatex()`, and
  `(\bigl\lbrack1, 2\bigr\rbrack,\bigl\lbrack3, 4\bigr\rbrack)` with
  `toLatex({ tupleStyle: 'parentheses' })`.

- **`IsTrue(p)` (Epsil `isTrue`) is `True` when `p` evaluates to `True`, and
  `False` otherwise** (Mathematica's `TrueQ`). A test that is neither true nor
  false gives `False`: with `y` and `z` that have no value,
  `filter([(x, z^2 + y), (x, 0)], t => !isTrue(t[2] == 0))` keeps
  `(x, z^2 + y)`, which is not known to be 0, and
  `filter(…, t => isTrue(t[2] != 0))` keeps only the pairs whose second element
  is known not to be 0.

- **In Epsil, `d["k"] = v` writes an entry of a dictionary.** As `xs[i] = v`
  does for a list, the assignment rebinds `d` to a copy with the entry `k -> v`:
  the entry is added when `d` has no key `k`, and its value is replaced
  otherwise. Another name that holds the old dictionary keeps it.
  `let d = {"a" -> 1}; d["b"] = 2; d["b"]` is `2`; before, it was the error
  `assignment-to-list-element`. The key can be a variable that holds a string
  (`d[k] = v`). `ReplaceAt(d, key, value)` (Epsil `replaceAt`) gives the same
  copy. Each write copies the dictionary, so a write costs time in proportion to
  the number of entries.

  The type of a local whose first value is a dictionary, or a record whose
  values widen to one type, is now a dictionary of that type:
  `let d = {"a" -> 1}` gives `d` the type `dictionary<number>`, not
  `record{a: integer}`, as a list loses its length. So the local can hold a
  dictionary with other keys later (`d = deleteAt(d, "a")`, `let d = {}` then
  `d = {"a" -> 1}`), and a read of a key that it does not have is the absent
  value of a read (`NaN` here), not the error `unknown-field` before the program
  runs. Such a local passed to a parameter of a record type is checked against
  the value it holds when the call runs. A record with values of several types
  (`{ok -> true, x -> 1}`, the result of `findRoot`) keeps its fields. Declare
  the type (`let d: record{a: integer} = …`) to keep the keys as a contract.

### Improvements

- **An Epsil program warns when the test of `filter`, `count` or `countIf` is
  neither true nor false for an element.** `filter([y, 0, 3], t => t > 0)` is
  `[3]`, as before, and now gives the warning `undecided-predicate`: the test
  gives `0 < y` for the element `y`, so the element is not kept. The warning
  names the first such element and its test, and proposes `isTrue(…)`. A `count`
  or a `countIf` that stays unevaluated for this reason gives the same warning.

- **The description of `IsSame` says that its operands are not evaluated.**
  `isSame(1 + 1, 2)` is `False`, because `1 + 1` and `2` are not written the
  same. To compare the values, write `isTrue(1 + 1 == 2)`.

### Behavior Changes

- **A recursive function that passes a name with no value on to its recursive
  call gives a value when that value holds no such name.** With
  `function h(n, s) { if n == 0 { 1 } else { h(n - 1, s) } }`, `h(1, p)` now
  gives `1`, and with
  `function cnt(ps) { if length(ps) == 0 { 1 } else { 2 * cnt(rest(ps)) } }`,
  `cnt([p1])` gives `2`. Before, both stayed as written. A recursive call whose
  value holds such a name still leaves the outermost call as written:
  `R(8, x, y)` with `R(i, x, y) = R(i - 1, x, y) + 0.5 S(x, y, R(i - 1, x, y))`
  stays `R(8, x, y)`, but `R(1, x, y)`, whose recursive call `R(0, x, y)` is a
  number, now gives its closed form. Because each recursive call now runs, a
  recursion that branches costs time in proportion to its number of calls:
  `fib(n, s) = if n < 2 { 1 } else { fib(n - 1, s) + fib(n - 2, s) }` takes
  about 1 s for `fib(20, p)` and grows about 1.6 times for each step of `n`. A
  recursion that still stays as written now runs its bodies before it declines,
  so their effects happen: with
  `function f(n, s) { print(n); if n == 0 { s } else { f(n - 1, s) } }`,
  `f(2, p)` prints `2`, `1` and `0` and stays `f(2, p)`.

- **A number followed by a unit in three more LaTeX forms is a quantity.**
  `9.8\,\mathrm{m\,s^{-2}}` (a spacing command between two units in one
  `\mathrm{…}`), `9.8\,\mathrm{m}\,\mathrm{s}^{-2}` (a run of units) and
  `15.9\,\frac{\mathrm N}{\mathrm m}` (a fraction of units) now give
  `["Quantity", 9.8, ["Divide", "m", ["Power", "s", 2]]]` and
  `["Quantity", 15.9, ["Divide", "N", "m"]]`. Before, the first gave an
  `invalid-symbol` error, the third an `unexpected-command` error, and the
  second the product `["Multiply", 9.8, "m", ["Power", "s", -2]]` of a number
  and two symbols: a number followed by several units, such as
  `2\,\mathrm{N}\,\mathrm{m}`, is now a quantity and no longer a product.
  `\mathrm N`, with no braces, is now the unit `N`, and a spacing command is a
  product also in the unit argument of `\qty` and `\unit`
  (`\qty{9.8}{m\,s^{-2}}`). A plain space in `\mathrm{…}` is still not a
  product: TeX does not show it, so `\mathrm{m s}` is the millisecond `ms`.

- **`simplify()` cancels the common factor of a quotient in several unknowns,
  and puts a small sum of polynomial quotients over one denominator when the
  result is smaller** (CE-2422). `((x^2 - y^2)/(x + y)).simplify()` was
  unchanged and is now `x - y`; `simplify()` of
  `(a^2 - b^2)/(a + b) - (a^2 - b^2)/(a - b)` is now `-2b`, and
  `(1/x + 1/y).simplify()` is now `(x + y)/(xy)`. A sum whose quotient is not
  smaller stays a sum: `1/(x + 1) + 1/(x + 2)`, `a/b + c/d`.

### Resolved Issues

- **A function with a `broadcastable<T>` parameter, applied to a list that holds
  the same symbol with no declared type twice, gives the value of the body in
  each cell** (CE-2303). With `T := (a: broadcastable<number>) ↦ 2a`,
  `T([m, m])` and `Apply(T, [m, m])` were `[2m, T(m)]`; they are now `[2m, 2m]`.
  With `y` declared `unknown`, `T([y, 1])` evaluated a second time was
  `[T(y), 2]`; it is now `[2y, 2]`, and `y` keeps the type `unknown`.

- **In Epsil, `quantity(121, min)` is 121 minutes** (CE-2428). A unit name that
  is also the name of a library function (`min`, `lb`, `arcsec`) became the
  function (`Min`, `Lb`, `Arcsec`), so the quantity had an unknown unit and
  `unitConvert(quantity(42.195, km) / quantity(121, min), "km/h")` was an error.
  In the unit operand of `quantity`, `unitConvert`, `isCompatibleUnit` and
  `unitDimension`, such a name is now the unit.

- **With the integration rules of `loadIntegrationRules()`, an integral of a
  square root of `a + a sech(c + d x)` or `a + b cosh(c + d x)` has an answer**
  (CE-2426). `∫√(a + a sech(c + d x)) dx` and `∫√(a + b cosh(x)) dx` stayed
  unevaluated. The substitution `u = cosh(v)` gave an answer that is even in
  `v = c + d x`, which is the negative of an antiderivative where `v < 0`, and
  the check of the answer rejected it. The answer is now multiplied by
  `sign(v)`, after its value at `v = 0` is subtracted, and is correct on both
  sides of `v = 0`.

- **In Epsil, a declaration typed `real` accepts a remainder by a non-zero
  constant of a variable that has no type annotation** (CE-2412). With
  `let d = 3`, the declaration `let a: real = Mod(d, 29.53)` (and the same with
  `clamp(d, 0, 1)`) was refused before the program ran, because `d` has the type
  `number` and can hold `NaN`, so the value has the type `nan | real`. But
  `let a: real = d` was accepted for the same `d`. Now a `NaN` that can only
  pass through from such a name is not reported, as the name alone is not. When
  the value is `NaN`, the declaration is still the run-time error
  `incompatible-type`, also for a `NaN` that a user function makes in its body.
  A possible `NaN` that an operation of the library makes is still reported:
  with `m` declared `real`, `let a: real = Mod(d, m)` is refused because `m` can
  be 0, and `let a: real = fract(d)` because `d` can be infinite, and
  `let a: real = If(d > 0, NaN, 1)` because the value holds `NaN`.

- **`FlatMap`, `Scan`, `ChunkBy`, `GroupBy` and `Iterate` give the `Error` value
  when their function refuses an argument** (CE-2387), as `Map` does since
  0.211.0. With a function such as `(k: integer) ↦ [k]` and the list
  `[1, 2.5, 3]`, the result held the unevaluated `Apply((k) => [k], Error(…))`
  in place of the error, and `ChunkBy` and `GroupBy` used that form as the key
  of `2.5` and gave no error. Now:
  - `FlatMap` has the error in place of the inner result of `2.5`:
    `[1, Error(…), 3]`.
  - Each element of `Scan` and of `Iterate` that `at()` and `each()` read is the
    error that the printed form already showed.
  - `ChunkBy([1, 2.5, 3], (k: integer) ↦ 2k)` is `[[1], Error(…), [3]]`: the
    element has no key, so the error takes its place between two runs.
  - `GroupBy` with the same function is the error, because a dictionary has no
    position for it.

  The `ErrorTrace` of the error names the operator and the position of the
  operand that supplied the argument, for example
  `["ErrorFrame", "'FlatMap'", 1]`.

- **`PolyGamma` of an even order keeps all its digits very close to a negative
  half-integer** (CE-2374). Near such a point, the terms of the recurrence
  nearly cancel in pairs, and more digits cancelled than the fixed guard digits
  held: at a precision of 100,
  `PolyGamma(100, -1.5000000000000000000000000000001)` had four wrong last
  digits. The evaluation now measures the digits lost to cancellation and runs
  again with more guard digits when needed.

- **In Epsil, a local function with parameter types can be partially applied,
  and a named call of it can skip a parameter that has a default** (CE-2371). In
  `do { function g(x: real, y: real) { x + y }; let h = g(1); h(2) }`, the call
  `g(1)` was the error `missing`; it is now the function of `y`, and the block
  gives `3`. In
  `function outer(a) { function f(x: real, k = 1, y = 2) { x + k + y }; f(a, y: 5) }`,
  the call `f(a, y: 5)` was the error `argument-optional-skipped`; it now uses
  `k = 1`, and `outer(3)` gives `9`. A function with a parameter that has a
  default, or with a rest parameter, is not partially applied: a positional call
  must supply each parameter that has no default. A named call can skip a
  parameter whose default is a value (`k = 1`), but not a parameter whose
  default names a constant (`k = pi`), nor a parameter after it.

- **`D`, `Expand`, `Solve`, `Integrate` and `Limit` reduce a determinant in
  their operand to its closed form** (CE-2410). With
  `m = [[2 - x, 1], [1, 2 - x]]`, `D(det(m), x)` stayed `D(Determinant(m), x)`;
  it is now `2x - 4`. `expand(det(m))` is `x^2 - 4x + 3`,
  `solve(det(m) == 0, x)` is `[3, 1]`, and `integrate(det(m), x)` is
  `x^3/3 - 2x^2 + 3x`. The same applies to `Trace`, `Dot`, `Norm`, `Mean` and
  `Sum` of a list, when their value is a number expression:
  `D(sum([x^2, x]), x)` is `2x + 1`. `D` does not use the closed form of `Norm`,
  so its derivative stays unevaluated. A call whose value keeps the operator,
  such as `Mean([x, 3x])`, stays as it is. In a math cell, after
  `f(x) := \det(…)`, the integral and `Solve` of `f(x)` now evaluate, and so
  does the derivative: `f'(2)` stayed `Apply(Derivative(f, 1), 2)`; it is now
  `0` (CE-2447). `D` reads its variable as a number in such a call, so a cell
  that is the bare variable keeps the shape of the matrix:
  `D(det([[x, 1], [1, x]]), x)` is `2x`, and `D(dot([x, 1], [x, 1]), x)` is
  `2x`. A cell that is another symbol declared as a list (`list<number>`) still
  gives no closed form.

- **`Correlation`, `Covariance` and `PopulationCovariance` accept a column of
  rows that also hold strings** (CE-2408). With `rows` set to
  `[["a", 1, 2], ["b", 2, 4.1], ["c", 3, 5.9]]`, the column
  `map(r => r[2], rows)` has the type `list<number | string>`. `Mean` and
  `LinearRegression` accepted it, but `correlation(xs, ys)` was a type error; it
  is now `0.99902`. A string in the data is an error of that element, as it is
  for `Mean`.

- **`Together` puts a product with a sum of fractions over one denominator**
  (CE-2422). `Together(x(1/x + 1/(x + 1)))` stayed as it was; it is now
  `(2x + 1)/(x + 1)`, and `Together((a^2 - b^2)(1/(a + b) - 1/(a - b)))` is
  `-2b`. `Together` also reduces a sum with a repeated denominator: `Together`
  of
  `(ba^2 - a^3)/(a - b) + (a^3 - ba^2)/(a + b) + (ab^2 - b^3)/(a + b) + (b^3 - ab^2)/(a - b)`
  kept the denominator `(a + b)^2 (a - b)^2`; it is now
  `-2(b^3 + ba^2)/(a + b)`. With the Rubi rules loaded, the antiderivative of
  `sqrt(a + bx)/sqrt(1 + x^2)` has 375 nodes, not 1,065.

- **In Epsil, a type error in one of two calls of a function underlines the
  argument at fault, not the whole statement** (CE-2393). In
  `function f(a: string) -> string { g(a); g(3) }`, with
  `function g(x: string) -> string { x }`, the error
  ``expected `string`, got `3` at `3` `` now underlines the `3` and quotes
  `g(3)`, as for a body with one call of `g`. Before, it underlined the whole
  definition of `f`. The same is true in a member of a conformance block.

- **In the Epsil editor, a rename of a list renames its read in the formula of a
  `limit` in a function written above the `let` of the list** (CE-2375). In
  `function g() { limit(sum(L), 1) }` followed by `let L = [1, 2]`, the `L` of
  `sum(L)` is the list, as the engine reads it, and no longer the variable of
  the limit. In `function g() { limit(a + h, 1) }` followed by `let a = 5`, the
  variable of the limit is `a`, as the engine chooses it.

- **The absolute value of a decimal complex number is a decimal** (CE-2388).
  `abs(-2.0 + 2.0i)` and `abs(N(-2 + 2i))` now give `2.8284271247461900976`, not
  the exact `2 * sqrt(2)`. The absolute value of an exact complex number stays
  exact: `abs(-2 + 2i)` gives `2 * sqrt(2)`.

- **A substitution into a raw `Limit`, `NLimit`, `ND`, `NIntegrate` or
  `Integrate` that writes no variable no longer captures a name of the
  replacement** (CE-2395). The variable of `Limit(y·z, 1)` is `y`, so with `z`
  replaced by `y`,
  `ce.expr(['Limit', ['Multiply', 'y', 'z'], 1], { form: 'raw' }).subs({ z: 'y' })`
  was `Limit(y·y, 1)`, whose value is `1`. It is now
  `Limit(Function(y_1·y, y_1), 1)`, whose value is `y`, as in the canonical
  form.

- BigDecimal powers with other fractional exponents round correctly near a
  decimal midpoint (CE-2376). The logarithm and exponential are evaluated again
  with more guard digits until the rounding is certain, and a power that is
  exactly a midpoint rounds to even. For a 101-digit `x` whose power `x^0.3` is
  1.245 + 2.7·10⁻⁴⁶, `x.pow(0.3, 3)` was `1.24`; it is now `1.25`.

### Performance

- **A compiled definite integral of a user function, or of an integrand with
  `If`, `Which`, `ElementMax`, `ElementMin` or a `Sum` to a symbolic bound,
  compiles faster.** The search for a closed form of such an integral now stops
  after a short budget, and the integral then compiles to numeric quadrature.
  For example, with `K(x) = If(|x| ≤ 1, ½cos(3.14x) + ½)` and
  `s(x) = (½cos(3.14(x − t)) + ½)·K(x)`, `compile()` of `s(x) / ∫₋₁¹ s(x) dx`
  took about 1 s and now takes about 60 ms, with the same code. A closed form
  that the short search finds is still compiled (`∫₀^π f(x) dx` with
  `f(x) = x sin x` gives `π`); one that needs a longer search
  (`f(x) = arctan x`) compiles to quadrature, with the same value within the
  precision of the target. `evaluate()` is not changed.

- **A half-integer power of a long decimal number is faster at a precision below
  about 500 digits.** For a 101-digit `x` such as
  `1.0296491062501188680516924448512481301774162511263944629722496697205611576088334813716417337857853769`,
  `new BigDecimal(x).pow(7.5, 50)` took about 12.8 µs and now takes about 7.9
  µs; at 200 digits, about 20.2 µs and now 13.4 µs (one machine). The value is
  the same, correctly rounded.

## 0.211.0 _2026-12-04_

### Breaking Changes

- **`ce.verify()` returns an object, `{ value, counterexample?, example? }`
  (`VerifyResult`).** Read `.value` for the former result: `ce.verify('x > 0')`
  was `true` and is now `{ value: true }`. `value` keeps its meaning and its
  three-valued `And`/`Or`/`Not`.

### New Features

- **`ce.verify()` gives a counterexample and an example when it cannot decide a
  predicate.** When `value` is `undefined`, the engine tries a fixed list of
  small exact values of the free variables, each a member of the variable's type
  and satisfying the assumptions about it. `counterexample` is the first point
  where the predicate is exactly false, and `example` the first where it is
  exactly true. A point where the predicate can only be decided with
  floating-point numbers, or where it is not defined, is neither. With `x`
  declared `real`, `ce.verify('\\sqrt{x^2} = x')` is
  `{ value: undefined, counterexample: { x: -1 }, example: { x: 0 } }`, and
  `ce.verify('\\sin^2 x + \\cos^2 x = 1')` has an example and no counterexample.

- **`MatrixExp(A)` is the matrix exponential e^A of a square matrix** (CE-2364).
  `Exp` of a matrix stays element-wise. `evaluate()` gives an exact value for a
  diagonal matrix, for a triangular matrix with equal diagonal entries, and, for
  a matrix of rational numbers or an expression times one, for a 2×2 matrix, a
  triangular matrix with distinct diagonal entries and a nilpotent matrix plus a
  multiple of the identity: `matrixExp([[0, 1], [-1, 0]])` is
  `[[cos(1), sin(1)], [-sin(1), cos(1)]]`, and
  `matrixExp(t * [[0, 1], [-1, 0]])` is `[[cos(t), sin(t)], [-sin(t), cos(t)]]`.
  Any other matrix of exact numbers stays unevaluated, and `N` computes it in
  machine precision by scaling and squaring with a Padé approximant, for real
  and complex matrices; a matrix with a float entry gets that value from
  `evaluate()` too. A matrix that is not square is an `expected-square-matrix`
  error. The JavaScript target compiles `MatrixExp` for square matrices,
  including matrices of run-time size.

- **Discrete Fourier transform** (CE-2366). `Fourier(list)` and
  `InverseFourier(list)` (Epsil `fourier`, `inverseFourier`) compute the
  discrete Fourier transform of a list of real or complex numbers, and the 2D
  transform of a matrix, by an FFT in O(n log n) for every length (radix 2, and
  Bluestein's method for the other lengths). The default convention is
  Mathematica's (`1/√n`, `e^(+2πi…)`); the option `{parameters -> (a, b)}`
  selects another one, as `FourierParameters` does: `(1, -1)` is the convention
  of `numpy.fft.fft`. The transform is computed in machine precision: a list of
  exact numbers stays unevaluated, and `N` computes it. Both transforms compile
  to JavaScript for vectors and matrices, including expressions with complex
  entries and literal Fourier parameters.

- **Associated Legendre functions and spherical harmonics** (CE-2368).
  `LegendreP(n, m, x)` is the associated Legendre function Pₙᵐ(x) of an integer
  order, with Mathematica's argument order and the Condon–Shortley phase:
  `legendreP(2, 1, 0.5)` is −1.299038, and `legendreP(2, 1, x)` is
  `-3x * sqrt(1 - x^2)`. `LegendreP(n, 0, x)` is `LegendreP(n, x)`, a negative
  order gives Pₙ⁻ᵐ = (−1)ᵐ (n−m)!/(n+m)! Pₙᵐ, and an order m > n gives 0.
  `SphericalHarmonicY(l, m, θ, φ)` is the spherical harmonic Yₗᵐ(θ, φ), with θ
  the polar angle and φ the azimuth, in radians in every angular unit:
  `sphericalHarmonicY(1, 0, 0.5, 0)` is 0.428789, and
  `sphericalHarmonicY(2, 1, theta, phi)` is
  `(-sqrt(30) * sin(theta) * cos(theta) * e^(i * phi)) / (4sqrt(pi))`. Both
  compile to JavaScript and GLSL for real arguments; `SphericalHarmonicY` gives
  a complex value, so `abs(sphericalHarmonicY(2, 1, theta, phi))^2` plots the
  angular density of a hydrogen orbital.

- **`FindFit` reports the uncertainty of the fitted parameters** (CE-2370). The
  record that `FindFit` returns has three more fields: `standardErrors` (one per
  parameter, keyed as `parameters`), `covariance` (the covariance matrix of the
  parameters, `s² (JᵀJ)⁻¹`, with `J` the Jacobian of the residuals at the
  returned point and `s² = Σr² / (n − p)`, as a list of lists in the order of
  the parameter list) and `rSquared` (`1 − Σr² / Σ(y − ȳ)²`). A field is `NaN`
  where its value is not defined: no more data points than free parameters, a
  Jacobian that is numerically rank-deficient, a fit that timed out or has no
  residual. A parameter held fixed by its bounds has a standard error of 0. The
  static type of the record has the three fields. The `FindRoot` record is
  unchanged, and `LinearRegression` still returns the pair `(b0, b1)`: for the
  standard error of a slope, fit `FindFit(data, a x + b, [a, b], [x])`. For x =
  [1..5] and y = [2.1, 3.9, 6.2, 7.8, 10.1] the slope is 1.99 ± 0.0597.

### Behavior Changes

- **An integral of a sum whose body ends with the differential inside braces is
  an `unexpected-differential` error, not a wrong value.**
  `\int_1^2 \sum_{k=1}^{3} {k\,dx}` gave `9x` and now gives the error; write
  `\int_1^2 \sum_{k=1}^{3} k\,dx` (value `6`) instead. The same applies to
  `\int_1^2 \sum_{k=1}^{3} dx`, which gave `9/2 x`, and to a sum in parentheses
  or in an exponent whose body ends with the differential, when the integral has
  fewer differentials than integral signs.

- **`Expand` expands a power of a sum of up to 8192 terms** (was 4096), so
  `(x+y+z+w)^{32}` (6545 terms) is expanded. A power whose term count times its
  exponent is more than 4096² is left as it is, because the coefficients of a
  binomial grow with the exponent: `(x+1)^{4095}` is expanded, `(x+1)^{4096}`
  stays a power, as before.

### Resolved Issues

- **Real `Digamma` preserves significant digits near negative zeros** (CE-2430).
  At 50 digits, a decimal close to the first negative zero previously gave
  `3.58…e-74` and now gives `4.1352332661…e-80`. Exact rational arguments are
  reread when the reflection formula needs more digits.

- **Real `Digamma` preserves the sign and significant digits near its positive
  zero** (CE-2362). A decimal input just below the zero previously returned
  `+1.2117288e-74` at 50 digits. It now gives `−9.6769576714…e-78`.

- **With the integration rules, an antiderivative found by a substitution is
  checked for more values of its parameters** (CE-2424). The numeric check that
  accepts such an answer gave the parameters one set of positive values in one
  order. It now also checks the values in the reverse order and with the sign of
  every second parameter changed, wherever the integrand is real.
  `integrate(sqrt(a + a*sech(c + d*x)), x)` stays unevaluated: its former answer
  was the negative of an antiderivative where `c + d*x < 0` (CE-2426).

- **The type of an element-wise operator over a variable declared
  `broadcastable<list<integer>>` holds a list with rows of different lengths**
  (CE-2313). Such a variable can hold `[[1, 2], [3]]`, and `v < 2` evaluates to
  `[[True, False], [False]]`, which is not a value of the type
  `broadcastable<boolean>` that it had. The type is now
  `boolean | list<boolean | list<any>>`, as for a variable declared `any`. The
  same change applies to every element-wise operator whose result for one
  element is not a list: a comparison, a predicate, `Sin`, `Sqrt`, `Abs`, `Mod`,
  `Round`, `v^2`. For example, `Sin(v)` is now typed
  `list<list<any> | number> | number`. `-v`, `v + 1` and `2v` keep their types,
  which hold the value. A variable whose rows have a fixed length
  (`broadcastable<list<integer^2>>`) keeps `broadcastable<boolean>`.

- **A function declared with a `broadcastable<T>` parameter and a bound on `T`
  maps over a tuple, and with the bound `value` over a list whose type does not
  state its elements** (CE-2311). These calls were an `incompatible-type` error
  for the argument, while the same function declared with the bound in place of
  `T` mapped over it. The two declarations now give the same value:

  ```
  g: (x: broadcastable<T>) -> tuple<T, T> where T: number
  p: tuple<integer, integer> := (1, 2)    g(p)   // now ((1, 1), (2, 2))
  h: (x: broadcastable<T>) -> tuple<T, T> where T: value
  b: list<any> := [1, 2]                  h(b)   // now [(1, 1), (2, 2)]
  ```

  The same holds for a list of tuples and for an argument declared `any`.

- **A function with a `broadcastable<T>` parameter, applied to a list of symbols
  with no value, keeps a call for each symbol in three more cases** (CE-2301).
  The cell was an `incompatible-type` error, while the call on the symbol alone
  stays unevaluated:

  ```
  P := (p: broadcastable<tuple<real, real>>) ↦ PointX(p)
  y: number | tuple<real, real>    P([y, y])  // now [P(y), P(y)]
  G := (a: broadcastable<number | list<number>>) ↦ 2a
  w: number | string               G([w, w])  // now [G(w), G(w)]
  T := (a: broadcastable<number>) ↦ 2a
  q: tuple<real, real>             T([q, q])  // now [T(q), T(q)]
  ```

  When the symbol gets a value, each call gives the value of the function for
  it: with `q := (1, 2)`, `T([q, q])` is `[(2, 4), (2, 4)]`. At a parameter
  whose type can hold a list, such as `G`'s, an element whose type can hold a
  list or a tuple is still an error.

- **In a function, a block, an `If` or a `D` inside the held operand of a nested
  call of a hold function reads the function's locals** (CE-2294). A local or a
  parameter of the function in such a node stayed a name in the result:

  ```
  hold mySum(body, bind i, n) = Sum(body, (i, 1, n))
  function f(p) { mySum(mySum(do { p * j }, j, 2), k, 2) }
  f(2)  // was 6p, now 12
  ```

  The same applies to `Which`, a comparison, `And`, `Or`, and to `D`, `Series`
  and an indefinite integral whose variable is written:
  `hold id(e) = e; function f(p) { id(id(D(p * x^2, x))) }; f(5)` gave
  `id(id(D(5x², x)))` and now gives `10x`. A name that a statement of the block
  declares or assigns, and the variable of the `D`, stay names.

- **`subs()` no longer changes the variable of a non-canonical limit, numeric
  derivative or integral that writes no variable** (CE-2274). The raw
  `Limit(y·z, 1)` with `z` replaced by `a` gave `Limit(y·a, 1)`, which takes the
  limit in `a` (value `y`); it is now `Limit(Function(y·a, y), 1)`, with value
  `a`, as for the canonical form. The same applies to `NLimit`, `ND`,
  `NIntegrate`, and to `Integrate` with limits that name no variable:
  `Integrate(y·z, Limits(Nothing, 0, 1))` with `z` replaced by `a` gave `y/2`;
  it is now `Integrate(Function(y·a, y), Limits(Nothing, 0, 1))`, with value
  `a/2`.

- **A derivative or an integral no longer reads a name of a formula as the index
  or the parameter of an inner binder** (CE-2266). With `G := sin(x)` and one
  literal `f = x ↦ G` used twice, the integral of
  `Apply(f, 2) + NIntegrate(f, 0, 1)` for `x` from 0 to 1 was
  `sin(2) + 1 - cos(1)` (1.369); it is now `2(1 - cos(1))` (0.919). With
  `m := w ↦ D(Sum(Apply(u ↦ w(u), x), Limits(y, 1, 2)), x)`, `m(t ↦ t·y)` was
  `3`; it is now `2y`. The same applies to a call in a `Block` of the summand,
  to `Integrate` and `Series`, and to the index of a held `Sum`.

- **The Epsil static check reports a type error in a member of a conditional
  conformance block** (CE-2264). In
  `type list<T> is Sized where T is Sized { function size(self) -> string { g(3) } }`,
  with `function g(x: string)`, the check gave no diagnostic, and the error
  showed only as the value of a call `[1.5, 2.5].size()`. It now gives
  ``static-type-error: expected `string`, got `3` at `3` ``, as for a member of
  a conformance with no `where` clause.

- **With the identities loaded, the derivative of the Weierstrass zeta or sigma
  function at a point assumed outside the lattice simplifies again** (CE-2245).
  After `assume(NotElement(z, Lattice(1, tau)))`,
  `Apply(Derivative(Function(WeierstrassZeta(z, tau), z), 1), z)` simplifies to
  `-WeierstrassP(z, tau)` and the derivative of `WeierstrassSigma(z, tau)` to
  `WeierstrassZeta(z, tau) WeierstrassSigma(z, tau)`. A pattern variable that
  matches both the parameter of a function literal and a symbol of the same name
  outside it now holds the symbol outside, so the conditions of a rule read the
  assumptions about it.

- **A call at a `broadcastable<T>` parameter whose argument is the variable of
  an integral, a derivative or a limit has the result type of the signature**
  (CE-2191). With `K` declared `(broadcastable<unknown>) -> number`, the `K(x)`
  of `\int_{-1}^{1} K(x)\,dx`, of `D(K(x), x)` and of `\lim_{x \to 0} K(x)` had
  the type `list<list<any> | number | tuple> | number | tuple`, as if `x` could
  hold a list. It now has the type `number`: the variable takes one number at a
  time.

- **`Solve` finds the root of an equation that calls a user function named as a
  library function** (CE-2162). In a scope that defines a function `Divide` as
  `(u, v) ↦ 1000`, `Solve(y + Divide(y, 2) = 1003, y)` gave `[]`, because the
  root was built as a call of the user `Divide`. It now gives `[3]`. When the
  call of such a user function is not inlined (a recursive function), `Solve`
  stays unevaluated and `expr.solve()` gives `null`, also when the call does not
  hold the unknown.

- **`expr.solve()` no longer states that an equation with a call of a user
  function named as a library function has no solution** (CE-2160). In a scope
  that defines a function `Sqrt` as `u ↦ u + 1`, `(Sqrt(x) = 3).solve('x')` gave
  `[]`, because the root finder read the call as a square root. It now gives
  `null`, as it does for a call of any other user function. The `Solve`
  operator, which inlines the call, still gives `[2]`.

- **Under `.N()`, a rounding function or a comparison in a recursive or looping
  user function gives the exact result for a value computed from the argument**
  (CE-2150). With `r := x ↦ Block(If(x < 30, Return(Floor(2x))), r(x − 1))`,
  `r((25! − 1)/(2·24!)).N()` gave `25`, the floor of twice the approximated
  argument; it now gives `24`, as `evaluate()` does.

- **An arithmetic operation with an operand that is a set has the type `error`,
  as its value has** (CE-2327). `2·{1, 2}` had the type `number`, and
  `2 + {1, 2}` had the type `integer | set<integer>`, but the value of each is
  an `incompatible-type` error, because an operator does not map over a set. Now
  both have the type `error`. The same applies to `Sin`, `Sqrt`, `Power` and the
  other operators that map over their operands, at a parameter that takes a
  number: with `S` declared as `set<number>`, `Sin(S)` has the type `error`. A
  call of a function whose body does such an operation has the type `error` too.
  `Abs` of a set is the number of elements of the set, and is not changed.

- **No regular expression of the library uses a lookbehind assertion** (#683,
  contributed by [nathan-ed](https://github.com/nathan-ed)). Safari supports
  lookbehind assertions only from version 16.4. In a bundle built for Safari 15
  (iOS 15), a range type with a hexadecimal bound (`integer<0xA<..0x10>`), the
  units of a siunitx command (`\qty{3}{m.s^{-1}}`) and the code spans of an
  Epsil description threw "Invalid group specifier name". The three expressions
  give the same results as before.

- **With the integration rules, the integral of `sqrt(a + b*x)/sqrt(1 + x^2)`
  has the right sign for every `a` and `b`** (CE-2390). For symbolic `a` and `b`
  the result was the negative of an antiderivative when `a > b`: at `a = 1.7`,
  `b = 0.6`, `x = 0.21` its derivative was `-1.32245` and the integrand is
  `1.32245`. The integrals that reduce to it were wrong in the same way, among
  them `integrate(sqrt(a + b*sinh(x)), x)`,
  `integrate(sinh(x)/sqrt(a + b*sinh(x)), x)` and
  `integrate((A + B*sinh(x))/sqrt(a + b*sinh(x)), x)` (casbench bench F, case
  485). A rule gave two square roots of one complex value, written in two forms,
  and one of them was split into a product of the roots of its factors, which is
  the other branch of the root for some values of the parameters. A root of a
  product with a factor that is not real is now kept whole.

- **An operator that holds its operand reads a dictionary field as its value**
  (CE-2386). With `let d = {"value" -> 3*(x-1)*(x-2)*x}`,
  `polynomialGCD(d.value, (x-1)*(x-2), x)` gave `1`, and
  `polynomialDegree(d.value, x)`, `expand(d.value)`, `D(d.value, x)`,
  `integrate(d.value, x)` and `solve(d.value, x)` stayed unevaluated; each now
  gives the value it gives for a name bound to `d.value`. The same applies to
  `d["value"]`, `first(l)`, `last(l)` and an index of a tuple, and to
  `integrate(l[1], x)`. The element is read, not evaluated, so a variable of the
  operator keeps no value.

- **`\rule[raise]{width}{height}` parses as spacing, as `\hspace`** (CE-2325).
  In the raw form, `y=x\rule{0pt}{3ex}` was
  `Equal(y, InvisibleOperator(x, Error("unexpected-command", "\rule"), 0, p, t, 3, e, x))`:
  the command was an error and its lengths became numbers and symbols of the
  formula. Now it is `Equal(y, InvisibleOperator(x, HorizontalSpacing(0)))`, and
  the canonical form is `Equal(y, x)`. The raise and the lengths are read as
  text, so a length such as `\linewidth` does not stop the parse, and the
  command serializes to nothing.

- **An operator applied element-wise to a list of more than 100 elements adds
  its frame to the error of a failed element, as for a short list** (CE-2309).
  With `L` a list whose second element is `"b"`, the second element of
  `Sin(L) + 1` has an `ErrorTrace` that names `Sin` and then `Add`. For a list
  of more than 100 elements, the trace named only `Sin`. The same applies to
  `2 * f(L)` and `Sin(f(L))` for a function `f` with a `broadcastable<T>`
  parameter, and to a list that holds an `Error` value.

- **A cell of a `Map` whose function refuses the element is the `Error` value**
  (CE-2307). With `m = Map((n: integer) ↦ n + 1, [1, 2.5, 3])`, `m.at(2)` and
  the second element of `m.each()` were the unevaluated
  `Apply((n) => n + 1, Error(…))`. Now they are the
  `Error(ErrorCode("incompatible-type", "integer", "2.5"), 2.5)` that the
  printed form of `m` already showed. The `ErrorTrace` of the cell names `Map`
  and the position of the list (`["ErrorFrame", "'Map'", 2]`), as `Apply` of the
  same function to `2.5` names `Apply` and the position of `2.5`. `At(m, 2)`
  gives the same error, with the frame `Map` in place of `At`.

- **`formatEpsil()` breaks after `=` when the first operand of a long chain does
  not fit on the line of `=`** (CE-2306). In a deep body,
  `let neighborSum = neighborTemperature(H, c - 1, r, …) + neighborTemperature(…) + …`
  had the arguments of its first call on six lines, and each other call on one
  line. Now the line breaks after `=`, and each operand is on a line of its own,
  one level in:

  ```epsil
  let neighborSum =
    neighborTemperature(H, c - 1, r, center, boundary, obstacle)
    + neighborTemperature(H, c + 1, r, center, boundary, obstacle)
  ```

  When the first operand fits after `=`, it stays there, as before.

- **`formatEpsil()` and `fixEpsil()` take the `typeNames` option of
  `parseEpsil()`** (CE-2302). A program whose annotation names a type that the
  host declares, such as `let t: Timer | nothing = nothing`, was not formatted:
  the result was `ok: false` with `type-annotation-error` (Unknown type
  "Timer"). With `{ typeNames: ["Timer"] }` it is formatted and fixed, as
  `parseEpsil()` with the same option parses it. With `typeNames` and
  `loops: true`, `fixEpsil()` keeps a loop as written when an annotation names a
  type of `typeNames`, because the check of that rewrite knows only the types of
  `ce`.

- **The MathJSON of a dictionary keeps a decimal with an integer value as a
  decimal** (CE-2298). `{dict: {value: {num: "2.0"}}}` serialized to
  `{dict: {value: 2}}`, which reads back as the exact integer `2`. It now keeps
  `{num: "2.0"}`. So the `functions[].clauses` of `executeEpsil()` keep a
  `let s = 0.0` of a function body as a decimal, and a function defined again
  from them computes with decimals, as the program's own function does:
  `w([1, 2, 3]) / 7` gives `0.857…`, not `6/7`. A host that reads the values of
  the `.json` of a dictionary as JavaScript numbers now also receives
  `{num: "…"}` for such a value, as in the `.json` of a list.

- **`MaxBy` and `MinBy` give the value of the winning element, not the element
  as written** (CE-2258). With `a` assigned `5`, `MaxBy([a + 1, 2], x ↦ x)` gave
  `a + 1` and now gives `6`. Each element is evaluated once, and the key
  function receives its value: with an operator that is not pure, such as a
  counter, the result is the value that won the comparison, and a later
  evaluation of the result does not compute the element again. `ArgMax` and
  `ArgMin` with a key function also evaluate each element once.

- **`Mean` of a list of points is the point of the means of the coordinates**
  (CE-2253). `Mean([(44, 201, 180), (247, 225, 20)])` was the error
  `incompatible-type`; it now gives `(291/2, 213, 100)`, of type
  `tuple<nan | rational, nan | rational, nan | rational>`. Each coordinate
  follows the rules of `Mean` (`NaN`, complex, symbolic and empty data), and
  several operands form one sample. The signature of `Mean` is now
  `((collection<number> | collection<tuple> | distribution | number)+) -> number | tuple`,
  so a function `(xs) ↦ Mean(xs)` now has the parameter type
  `collection<number> | collection<tuple> | value`. Points mixed with numbers in
  one list (`Mean([(1, 2), 3])`) are still a static `incompatible-type` error.
  Points of different dimensions (`Mean([(1, 2), (1, 2, 3)])`), and points and
  numbers in separate operands (`Mean([(1, 2)], 3)`), have the static type
  `number | tuple`, and their evaluation is the error `incompatible-type`.
  Compiled code does not compile the mean of points, and falls back to the
  interpreter.

- **Half-integer powers of long decimal inputs now round correctly near a
  midpoint.** For a 100-digit input `x` whose 7.5th power lies just above 1.245,
  `x.pow(7.5, 3)` now returns 1.25 (previously 1.24).

- **Expanding the product of two large sums no longer runs out of memory**
  (CE-2378). The product of two sums of 969 terms each ran for minutes and then
  stopped the process. A product of sums is now kept as a product when one step
  of its distribution, after the like terms of the earlier steps are combined,
  would make more than 16384 products of terms.

- **In Epsil, the `argument-name-unknown` diagnostic lists only the parameter
  names that the program writes** (CE-2282). With `function f(0) { 1 }` and
  `function f(n) { n }`, the call `f(m: 4)` gave "declared parameter names:
  `literalParam_1`, `n`", with the generated name of the literal parameter `0`;
  it now gives "declared parameter names: `n`". A named self-call in a later
  clause (`function f(n) { n * f(n: n - 1) }` after `function f(0) { 1 }`) now
  gives one diagnostic, `argument-names-unavailable`, and no
  `argument-name-unknown` that names `literalParam_1`.

- **`Cancel` reduces a quotient of polynomials to lowest terms when its variable
  has a value** (CE-2278). With `x := 5`, `Cancel((x^2 + 2x + 1) / (x + 1), x)`
  stayed `(x^2 + 2x + 1) / (x + 1)`; it is now `x + 1`, as when `x` has no
  value.

- **In Epsil, an assignment in the collection of a `for` loop or of a
  comprehension clause changes the variable that the collection reads, also when
  the loop variable has the same name** (CE-2256). With `let c = 5`,
  `for c in (do { c = 3; [c] }) { s = c }` left `c` at `5`, and the loop read
  `5` as its element; `c` is now `3`, and the element is `3`.

- **High-precision `HurwitzZeta(s, a)` and two-argument `Zeta(s, a)` preserve
  shifts close to a positive integer** (CE-2372). At 100 digits, a shift of
  `1 − 10⁻²³` previously gave the value at exactly `1`.

- **`epsil format` spaces the index of an assignment target as any other
  expression** (CE-2304). `L[2*k] = L[2*k] + 1` gave `L[2*k] = L[2 * k] + 1`,
  with the source spacing kept on the left side only; it now gives
  `L[2 * k] = L[2 * k] + 1`.

- **`epsil check` reports a type error in the body of a function with a declared
  signature that reads the value of a call of a function defined later**
  (CE-2268). With a host function `draw` of result `nothing`,
  `let g: (real) -> nothing`, then
  `function g(t: real) -> nothing { if t > 0 { let y = h(t); draw(y + 1) } else { draw(0) } }`,
  then `function h(t: real) -> nothing { draw(0) }`, gave no diagnostic, and the
  call `g(1)` stayed unevaluated with no error. `checkEpsil` and `executeEpsil`
  now give the `static-type-error` "expected `number`, got `nothing` at `y`" at
  `y + 1`, as without the `let` declaration.

- **In the Epsil editor, a rename of a local variable of a function body or a
  block renames its read in the formula of a `limit` that does not name its
  variable** (CE-2290). In `function f() { let L = [1, 2]; limit(sum(L), 1) }`,
  the `L` of `sum(L)` is the local list, as the engine reads it, and no longer
  the variable of the limit.

- **In Epsil, a local function with no parameter types accepts named
  arguments.** In `function outer(a) { function pw(x, n) { … }; pw(a, n: 2) }`,
  the call `pw(a, n: 2)` was the error `argument-names-unavailable`; it now
  calls `pw` with `n = 2`, and gives `9` for `outer(3)`. A named call can skip a
  parameter that has a default value, and a positional call with fewer arguments
  is still a partial application (CE-2280).

- **A function with a record parameter keeps a call with a symbol that has no
  value yet** (CE-2270). With `r` declared `record{x: unknown}`, the call of
  `(x: record{x: integer}) ↦ 7` with `r` was an `incompatible-type` error. It
  now stays unevaluated, and a later evaluation checks the value: after
  `r := {x: 2}` the call gives `7`. A field declared `unknown` stands for a real
  number, as a tuple component declared `unknown` does, so the same call at
  `record{x: real}` gives `7` at once. A record with a key that the parameter
  does not have, or a field of another declared type (`record{x: string}` or
  `record{x: real}` at `record{x: integer}`), is still an error.

- **`compile()` compiles a recursive function whose body builds a list of its
  recursive calls.** With `M` declared `(integer) -> list<number>` and
  `M(n) := If(n = 1, [1], [2·M(n − 1)[1] + i for i = 1..n])`, `compile(M(4))`
  declined with "a Comprehension with an effect"; it now compiles, and gives
  `[15, 16, 17, 18]`, as the interpreter does. A `Comprehension` of the
  recursive calls of a function whose body draws (`Random()`) still declines
  (CE-2255).

- `PolyGamma(1024, 1024.125)` now preserves all 1,000 requested digits. The
  previous asymptotic series stopped after about 763 correct digits.

- BigDecimal powers with a bounded half-integer exponent and coefficient now use
  an integer square root and round decimal midpoints to even.

- High-precision Hurwitz zeta retains correction terms when the distance from
  the order to an integer is too small for a JavaScript number. At 350 digits,
  `HurwitzZeta(1e-330, 2)` now preserves the linear term at zero.

### Performance

- **High-precision real `Digamma` uses narrower products for the smaller terms
  of its series.** On an ARM64 Mac, warm 1,000-digit evaluations of
  `Digamma(7.4)` fell from 1.73 ms to 0.88 ms and `Digamma(1040.25)` from 1.22
  ms to 0.43 ms.

- **Real `Trigamma` uses narrower products as its high-precision series terms
  decrease.** On an ARM64 Mac, warm 1,000-digit evaluations of `Trigamma(7.4)`
  fell from 1.67 ms to 0.82 ms and `Trigamma(1040.25)` from 1.21 ms to 0.37 ms.

- **High-precision real `Trigamma` evaluates faster for small arguments.** On an
  ARM64 Mac, a warm evaluation of `Trigamma(7.4)` fell from 232 µs to 79 µs at
  200 digits and from 3.78 ms to 2.05 ms at 1,000 digits. For the recurring
  decimal in `Trigamma(1/3)`, a further improvement reduced a warm evaluation
  from 230 µs to 174 µs at 200 digits and from 9.94 ms to 8.25 ms at 1,000
  digits.

- **`isSame()` compares a node that an expression holds at many places once, not
  once for each path to it.** A loop that reads its variable twice in each pass,
  run on whole-number inputs, makes an exact value with 2^n paths, and the time
  of a call doubled about every pass. With this Epsil function, `f(5, 24)` under
  `.N()` fell from 7.4 s to 0.4 s on a Windows PC, and `f(5, 80)` takes 7 s:

  ```
  function f(x: real, n: integer) -> real {
    let r = x
    for k in 1..n {
      let c = sqrt(1 + 1/r)
      r = max(sqrt(r + c), 1.01)
    }
    r
  }
  ```

- **High-precision `Gamma` and `LogGamma` build long Bernoulli tables with a
  tangent-number recurrence.** On an ARM64 Mac the first 5,000-digit evaluation
  of `Gamma(1/3)` on a fresh engine fell from 1.80 s to 1.40 s. Later calls
  reuse the exact Bernoulli numbers. The engine releases the temporary tangent
  column after each evaluation. On the same machine, raising precision from
  2,000 to 5,000 digits now takes 1.42 s for the next evaluation of
  `Gamma(1/3)`, down from 1.78 s.

- **High-precision `Gamma` and `LogGamma` multiply four consecutive shift
  factors at a time.** On an ARM64 Mac, a warm 1,000-digit evaluation of
  `Gamma(1/3)` fell from 1.79 ms to 1.45 ms and `Gamma(7.4)` from 1.59 ms to
  1.22 ms.

- **High-precision Gamma builds its Bernoulli table faster on first use.** On an
  ARM64 Mac, the first 1,000-digit evaluation on a fresh engine fell from 20.95
  ms to 9.38 ms for `Gamma(1/3)` and from 10.63 ms to 8.04 ms for
  `Gamma(1250.25)`.

- **High-precision `Gamma` and `LogGamma` use narrower multiplications for the
  smaller terms in their Stirling series.** On an ARM64 Mac, a warm 1,000-digit
  evaluation of `Gamma(1/3)` fell from 2.50 ms to 1.65 ms, and `Gamma(1250.25)`
  fell from 1.33 ms to 0.61 ms.

- **High-precision `Gamma` and `LogGamma` evaluate long shift products in
  pairs.** On an ARM64 Mac, boxing and evaluating `Gamma(1/3)` at 1,000 digits
  fell from 3.47 ms to 2.52 ms on a warm engine.

- **Numerical evaluation of `Zeta(3)` uses a faster series.** On an ARM64 Mac,
  boxing and evaluating `Zeta(3)` at 200 digits fell from 108 µs to 37 µs on a
  warm engine. At 1,000 digits it fell from 1.34 ms to 0.17 ms.

- Real noninteger Riemann zeta uses Euler–Maclaurin up to 2,048 working digits.
  On an ARM64 Mac, warm `Zeta(1.2)` fell from 525 ms to 72 ms at 1,200 requested
  digits and from 2.26 s to 0.47 s at 2,000 digits.

- **Higher derivatives of polygamma share the binary Stirling series.** On an
  ARM64 Mac, warm 1,000-digit `PolyGamma(2, 1.23456789)` fell from 7.33 ms to
  2.28 ms. At 200 digits, `PolyGamma(10000, 50.125)` fell from 205 ms to 8.14
  ms.

- High-precision real zeta reuses powers of prime factors when summing its
  Euler–Maclaurin series. Warm 1,000-digit `Zeta(1.2)` fell from 130 ms to 48 ms
  on an ARM64 Mac.

- **Large positive integer zeta orders use a short direct sum.** On an ARM64
  Mac, warm 200-digit `Zeta(501)` fell from 2.63 ms to 0.006 ms.

- **High-precision zeta is faster at positive noninteger orders.** On an ARM64
  Mac, warm evaluations of `Zeta(1.5)` fell from 5.9 ms to 1.05 ms at 200 digits
  and from 297 ms to 31 ms at 1,000 digits across the three zeta and power
  changes.

- **A call with two lists of a function that reads one of them only in a branch
  of a conditional compiles in a time that grows with the number of the
  functions that it calls, not with the number of the calls** (CE-2317). With
  `g_0 := (a, b) ↦ If(a > 0, b, 0)` and each `g_j` a function whose body calls
  `g_{j-1}(a, b)` five times, `compile()` of `g_9(L, M)` for two lists `L` and
  `M` took 9 s, and `g_12(L, M)` did not end. Both now end in less than 0.1 s.
  The result does not change: the compilation declines, because the interpreter
  compares the lengths of the lists only where an element selects the branch.

- **A loop that sets an sRGB colour local to a colour variable of the engine
  compiles with the variable as a reference** (CE-2292). With the option
  `references`, the local was held in OKLCh, so its store in an `array<color>`
  declined and the compiled code held the value of the variable: the host had to
  compile again at each new value. The local is now held in sRGB, as a colour
  input is, and `ink` is a reference in:

  ```
  let c = rgb255(0, 0, 0)
  for i in 1..n { c = if i > 1 { ink } else { c } }
  out[k] = c
  ```

  An operator whose value depends on the space of the colour (`asHsv`, the field
  `hex`) declines on the local, as on a colour input.

### Benchmarks

Median time of `.N()` at 200-digit precision, in microseconds (lower is better),
compared with 0.210.0:

| Expression         | Current | CE 0.210.0 | Speedup |
| ------------------ | ------: | ---------: | ------: |
| $\pi^2$            |     8.8 |        8.7 |   0.99× |
| $\sin 1$           |      11 |         14 |    1.3× |
| $\cos 1$           |      11 |         14 |    1.3× |
| $\ln 2$            |     9.3 |         11 |    1.1× |
| $e^{\pi}$          |      12 |         14 |    1.1× |
| $\zeta(3)$         |      17 |      1,140 |     65× |
| $\Gamma(\tfrac13)$ |      86 |        139 |    1.6× |
| $\psi(\tfrac13)$   |     136 |        567 |    4.2× |

Both versions ran in one process on an ARM64 Mac, on a warm engine, with a
freshly boxed expression for each call. Boxing is not timed, so these times are
lower than those of the 0.210.4 table. At 1,000 digits, `ζ(3)` is 244× faster
and `Γ(1/3)` and `ψ(1/3)` are 2.8× faster. The first evaluation of `Gamma`,
`LogGamma`, `Digamma` or `Trigamma` on a new engine, or after the precision is
raised, fell from 0.5 s to 8 ms at 1,000 digits and from 184 s to 1.3 s at 5,000
digits. At 5,000 digits, sine, cosine and tangent are 6× faster, and `Arctan`
and `Arcsin` 13 to 17× faster. Two cases are slower: a half-integer power of a
100-digit decimal takes about twice as long at 50 and 200 digits (CE-2434), and
`Arcsin` takes 15 to 20% longer at 150 to 200 digits (CE-2436).

## 0.210.4 _2026-12-04_

### Behavior Changes

- **High-precision `Trigamma` preserves relative accuracy for large positive
  arguments.** At 200 digits, `Trigamma(1.1e47)` now rounds correctly through
  the last digit. It previously lost about ten digits.

- BigDecimal `asin` preserves the requested precision for decimal inputs very
  close to `1` or `−1`, including `1 − 10⁻⁸⁵` at 50 digits (CE-2358).

- Numeric scaling preserves fractional coordinates inside nested points. For
  example, `3 · ((1/3, 2/3), (1, 1))` now gives `((1, 2), (3, 3))` (CE-2360).

- Numeric point scaling preserves fractional coordinates read from variables or
  selected by a conditional. With `a = 1/3`, `3 · (a, 2/3)` now gives `(1, 2)`,
  including when the point is passed to a scaling function (CE-2356).

- Scaling a point with literal fractional coordinates in a function now combines
  them with the scalar before rounding. Applying `p ↦ 3p` to `(1/3, 2/3)` now
  gives `(1, 2)` under numeric evaluation (CE-2350).

- With `d = 2/3`, numeric evaluation of `(2/7)/d` now rounds the exact quotient
  `3/7` to `0.428571428571428571429` at 21 digits (CE-2354).

- Dividing a point held in a variable by a scalar preserves its exact fractional
  coordinates until division. For `t = (2/7, −2)`, the first coordinate of `t/3`
  now rounds to `0.0952380952380952380952` at 21 digits (CE-2352).

- Multiplying a point held in a variable by a fraction now gives the same
  rounded coordinates as multiplying the point written out (CE-2260).

- Numeric evaluation preserves small differences between large exact terms in
  sums that also contain a decimal literal. For example,
  `(10³⁰ + 1) − 10³⁰ + 1.5` now gives `2.5` at 21 digits (CE-2276).

- BigDecimal sine and cosine preserve the sign and significant digits of small
  results for decimal angles very close to their roots (CE-2348). For π/2
  rounded to 220 digits, `cos(15)` now gives `6.42378241168934e-221`.

### Performance

- **High-precision zeta is faster at small positive odd integers.** On an ARM64
  Mac, the warm 200-digit benchmark for `Zeta(3)` fell from 1.31 ms to 0.11 ms.
  The series now uses exact integer weights and skips the π lookup.

- **Higher-order `PolyGamma` is faster at high precision.** On an ARM64 Mac, a
  1,000-digit evaluation of `PolyGamma(5, x)` near `x = 1.23457` fell from 177
  ms to 19 ms on a fresh engine and from 88 ms to 9 ms on a warm engine.

- **High-precision `GammaLn`, `Digamma` and `Trigamma` build their shared
  coefficients as needed.** On an ARM64 Mac at 5,000 digits, a fresh-engine
  `GammaLn` call near 1 fell from 16.7 s to 3.5 s. Near 1,000,000, where fewer
  terms are needed, it fell from 16.6 s to 0.12 s.

- High-precision real `Digamma` reuses the binary Stirling series and cached
  coefficients used by `GammaLn`. It also sums the reciprocals used to shift
  small arguments in fixed-point arithmetic. On an ARM64 Mac, these changes and
  the faster Bernoulli table reduced a 1,000-digit `Digamma(1.2345678)` call on
  a fresh engine from 545 ms to 67 ms. Subsequent calls at nearby inputs fell
  from 8.7 ms to 2.0 ms.

- High-precision gamma, digamma and related functions build their shared table
  of exact Bernoulli numbers using Ramanujan’s recurrence. Raising engine
  precision reuses the entries already computed.

- BigDecimal `atan` and `asin` reuse powers across blocks of their Taylor
  series. At 5,000 digits this cut the time for `atan(0.4)` from 40 ms to 7.1 ms
  on an ARM64 Mac. Arguments to `atan` with magnitude at most one also skip the
  fixed-point π calculation.

- BigDecimal `atan` and `asin` use a shorter Taylor series at high precision.
  Small reduced arguments skip the extra square roots.

- High-precision real exponentials and trigonometric functions now use
  rectangular splitting. Sine and cosine reuse the same powers when evaluating
  their Taylor series, which also speeds up tangent.

- High-precision `DedekindEta` now generates the powers of the nome needed by
  Euler’s pentagonal series at the working precision. This cuts both runtime and
  the size of intermediate values for long sums.

- High-precision `Digamma` at negative arguments, `JacobiTheta`, `DedekindEta`,
  and the incomplete elliptic integrals F, E, and Π now compute sine and cosine
  together when they need both for the same angle. For half-integer real parts
  of the reduced argument, `DedekindEta` also evaluates its series with a real
  nome.

### Benchmarks

Median time per call at 200-digit precision, in microseconds (lower is better),
compared with 0.128.10, the last release measured:

| Expression         | CE 0.210.4 | CE 0.128.10 | SymPy | math.js |
| ------------------ | ---------: | ----------: | ----: | ------: |
| $\pi^2$            |         10 |         7.9 |   107 |      55 |
| $\sin 1$           |         14 |          17 |   149 |     136 |
| $\cos 1$           |         14 |          16 |   142 |     218 |
| $\ln 2$            |         10 |          13 |   401 |   4,115 |
| $e^{\pi}$          |         15 |          12 |   128 |   4,199 |
| $\zeta(3)$         |         86 |       1,099 |   196 |       — |
| $\Gamma(\tfrac13)$ |        131 |         592 |   209 |       — |
| $\psi(\tfrac13)$   |        150 |         499 | 3,189 |       — |

`ζ(3)` is 13× faster than in 0.128.10, `Γ(1/3)` 4.5× and `ψ(1/3)` 3.3×. The
current build and 0.128.10 solve the same symbolic cases (antiderivatives,
simplification, limits, definite integrals, equation solving). Mathematica was
not available for this run, so there is no comparison with it.

### Resolved Issues

- BigDecimal tangent preserves small nonzero results on both sides of a multiple
  of π (CE-2346).

- **High-precision `DedekindEta` preserves exact quarter turns.** For example,
  `DedekindEta(6 + i)` now has an exactly zero real part, and
  `DedekindEta(12 + i)` has an exactly zero imaginary part.

- **User-defined functions again reject a list of ranges at a `matrix`
  parameter** (CE-2272). In 0.210.3, passing `[1..2, 3..4]` could succeed. Pass
  the rows as lists, such as `[[1, 2], [3, 4]]`.

## 0.210.3 _2026-12-03_

### Behavior Changes

- A block local initialized with a character now infers `character | string`.
  The same rule applies to collection elements, so a local initialized with
  `Characters(s)` infers `list<character | string>`. The compiler recognizes the
  inferred union as text.

- A parameter with no declared type, piped into a call of a protocol member that
  no library function shares the name of, is placed by the value that it
  receives (CE-1973). A value of a type that conforms to no protocol of the
  member is no longer the receiver: with a type `Grid` that has a member `tint`,
  `function r(g) { g |> tint(Grid(1, [])) }` gave a
  `protocol-implementation-missing` error for `r(2)`, and now gives the value of
  `2 |> tint(Grid(1, []))`.

### Resolved Issues

- **A `Map` nested three levels deep reads a parameter of the outer function
  when the middle function does not read its own parameter** (CE-1331). With
  `P = [(0, 0), (3, 4)]`,
  `Sum(Map(q0 ↦ Sum(Map(q1 ↦ Sum(Map(q2 ↦ Distance(q0, q2), P)), P)), P))` gave
  an `incompatible-type` error, and
  `ListFrom(Map(k ↦ Max(Map(j ↦ Max(Map(i ↦ i·k, [1, 2])), [1, 3])), [2]))` gave
  `[max(max(2, 4), max(2, 4))]`. They now give `20` and `[4]`.

- **A parameter with no declared type, piped into a protocol member named as a
  library function that takes its collection last, reaches the member**
  (CE-1973). With a type `Stack` that has a member `map`,
  `function f(s) { s |> map(k => k) }` gave an `incompatible-type` error for
  `f(Stack(1, []))`, where `s.map(k => k)` and a parameter declared `s: Stack`
  call the member. The pipe now places such a parameter by the value that it
  receives: `f(Stack(1, []))` calls the member, and `f([1, 2])` calls the
  library function `map`.

- **A function that adds up a mapped or filtered list of arithmetic on its
  parameters gives the value when it is called with lists** (CE-2261). With
  `f = x ↦ 2x` and parameters `u` and `v` with no declared type,
  `((u, v) ↦ Sum(Map(f, u + v)))([1, 2], [3, 4])` returned
  `Sum(Map(f, [1, 2] + [3, 4]))` unevaluated, and a second evaluation gave `20`.
  It now gives `20`. The same applies to `Reduce` and `Product` (for `Reduce`,
  also with parameters declared `any`), and to `Filter` in place of `Map`, where
  `Reduce(Filter(u + v, p), Add)` was an `incompatible-type` error.

- **A list of characters is accepted where the element type holds `string`**
  (CE-2272). In 0.210.2 a local whose value is a list of characters is typed
  `list<string>`, and the element check of 0.210.2 refused each character at
  `string`, so a `Map` over chunks of such a list stayed unevaluated. The Epsil
  solution of the Exercism exercise "atbash cipher" gave no value in 0.210.2 and
  gives its value again.

- **A function with a list parameter reads the list that a symbol holds when the
  call is evaluated, and accepts a `NaN` element where it accepts a `NaN`
  argument** (CE-2272). With `h` declared `(list<integer>) -> integer` and
  `h := xs ↦ xs[1]`, a call `h(L)` built while `L` held `[1.5]` kept its
  `incompatible-type` error after `L := [2]`; it now gives `2`, and gives the
  error only while `L` holds `[1.5]`. A list with a `NaN` element was refused at
  `list<real>` and `list<integer>`, although a `NaN` argument is accepted at
  `real` and `integer`. It is now accepted, so a list that holds `0/0` or a read
  past the end of a list of numbers can be passed:

  ```
  S: (list<real>) -> unknown,  S := xs ↦ xs,  L := [1, 2]
  S([1, 0/0])         // was Error(incompatible-type, "list<real>", "list<integer | nan^2>"), now [1, NaN]
  S([L[1], L[5]])     // was the same error, now [1, NaN]
  h([1.5, NaN])       // Error(incompatible-type, ...), as before
  ```

## 0.210.2 _2026-12-02_

### Behavior Changes

- `.add()` and `.mul()` of a finite collection beside an operand that is not
  pure (a call of an operator declared `pure: false`, `Random()`, a call of a
  function whose effects are not known, such as an undeclared function or one
  declared without a body, or a symbol whose value is such a call) return the
  sum or product as written, not a list (CE-2286): `[1, 2].add(f(x))` was
  `[f(x) + 1, f(x) + 2]`, and is now `Add(f(x), [1, 2])`. The evaluation gives
  the same list.

### Resolved Issues

- **A broadcast of an operand that is a number or a list of numbers, beside an
  operand that can hold a matrix, is typed with a tensor** (CE-2248). With
  `s: number | list<number>` and `b: broadcastable<number>`, `s / b` was typed
  `list<number> | number`, but for `s := [1, 2]` and `b := [[1, 2], [3, 4]]` its
  value is a matrix. It is now typed `number | tensor`. The same applies to `+`,
  `-`, `·` and `^`, and to an operand typed
  `indexed_collection<number> | number`, which is now typed
  `indexed_collection<number> | number | tensor`; under `·` and `/` the type
  also holds the list of points that the operand gives when it holds a point.

- **A call of a generic function that has a body, with a collection argument,
  has a precise type** (CE-2175). A function declared with a type variable that
  is not `broadcastable<T>`, such as `(x: T) -> tuple<T, T> where T`, receives a
  list argument whole. When the function had a body, the call was typed `any`.
  The call is now typed from the body, with the parameter typed as the argument:

  ```
  ce.declare('f', '(x: T) -> tuple<T, T> where T')
  ce.declare('L', 'list<list<real>>')
  ce.assign('f', ce.box(['Function', ['Tuple', 'x', 'x'], 'x']))
  ce.box(['f', 'L']).type
  // was any, now tuple<list<list<real>>, list<list<real>>>
  ```

- **The methods `.add()` and `.mul()` keep a value that changes at each
  evaluation** (CE-2286). With `Tick` an operator declared `pure: false` that
  returns 1, 2, 3, … at its successive calls, `.add()` and `.mul()` of a
  collection computed each element when the method was called, so each
  evaluation of the result gave the same numbers. When an operand is not pure
  and an operand is a finite collection, the methods now return the sum or
  product as written, and each evaluation computes the elements again.

  ```
  r = ce.box(["Repeat", ["Tick"], 3])
  r.add(1)              // was [2, 3, 4], now Add(1, Repeat(Tick(), 3))
  r.add(1).evaluate()   // [2, 3, 4], then [5, 6, 7] at the next evaluation
  [1, 2].add(Random())  // was a list of two numbers, now Add([1, 2], Random())
  ```

- **An arithmetic operation on a part of a shuffled list gives the elements of
  the part** (CE-2284). A view that reads its source by position (`Take`,
  `Drop`, `Rest`, `Most`, `Reverse`, `Slice`, `RotateLeft`, `RotateRight`,
  `Cycle`, `Insert`, `DeleteAt`, `ReplaceAt`, `Partition`, `Permutations`,
  `Combinations`, `Differences`, `SlidingWindow`) read no element of a
  `RandomShuffle`, so a broadcast over the view gave an empty list. The view now
  reads one shuffle for each walk.

  ```
  Take(RandomShuffle([1, 2, 3, 4, 5]), 2) + 10   // was [], now two elements, such as [13, 11]
  Reverse(RandomShuffle([1, 2, 3])) + 1          // was [], now a permutation of [2, 3, 4]
  ```

- **A function with a list parameter refuses a list that holds an element of
  another type** (CE-2272). With `h` declared `(list<integer>) -> integer`,
  `h([1.5])` ran the body and gave a value, because the type of `[1.5]`,
  `vector<real^1>`, shares the empty list with `list<integer>`. The elements
  that the list holds are now checked against the element type of the parameter.
  The call is an `incompatible-type` error when the list is written in the call
  or held by a symbol, and when the argument evaluates to such a list. A
  function literal with an annotated parameter and an Epsil `function` do the
  same.

  ```
  h := x ↦ x[1]
  h([1.5])      // was 1.5, now Error(incompatible-type, "list<integer>", "vector<real^1>")
  h([1, "a"])   // was 1, now Error(incompatible-type, "list<integer>", "list<integer | string>")
  h([7, 2])     // 7, as before
  ```

  The same holds for a parameter declared `vector<T>`, `matrix<T>`, `tensor<T>`,
  `indexed_collection<T>` or `collection<T>`, for each level of a nested list,
  and for a union parameter when each of its members refuses the list. A list
  with a `NaN` element is refused at `list<real>` and `list<integer>` and fits
  `list<number>`: `[1, NaN]` was refused at `list<real>` already, and
  `[1.5, NaN]` now is too. A `Missing` element, an element with no value and a
  lazy collection such as `Range(1, 3)` are not refused. Library operators do
  not change: they check the elements when they run.

- **The type of a call of a generic function with a `broadcastable<T>` parameter
  holds the value for an argument that is not a list** (CE-2189). With `f`
  declared `(x: broadcastable<T>) -> tuple<T, T> where T` and `u` declared
  `list<integer> | set<integer>`, `f(u)` maps over a list and takes a set whole,
  but its type described only the call over a list. The call is now typed once
  for the values that it maps and once for the values that it takes whole, and
  the type is the union.

  ```
  f(u).type   // was list<tuple<integer | set<integer>, integer | set<integer>>>
              // now list<tuple<integer, integer>> | tuple<set<integer>, set<integer>>
  u := Set(1, 2)   f(u)   // (Set(1, 2), Set(1, 2)), which the type now holds
  ```

  The same holds for an argument declared `collection<integer>`, which can be a
  list or a set: the type of `f(c)` was
  `broadcastable<tuple<collection<integer>, collection<integer>>>` and is now
  `list<tuple<integer, integer>> | tuple<collection<integer>, collection<integer>>`.
  With several such arguments, the type is the union over the combinations, and
  `any` for more than 8 combinations.

- **A function declared with a `broadcastable<T>` parameter and a bound on `T`
  maps over a list whose type does not state its elements** (CE-2187). With `g`
  declared `(x: broadcastable<T>) -> tuple<T, T> where T: number` and `b`
  declared `list<any>`, `g(b)` was an `incompatible-type` error for `b`, while
  the same function declared
  `(x: broadcastable<number>) -> tuple<number, number>` mapped over `b`. The two
  declarations now give the same value and the same type: each element is
  checked when the function is applied to it.

  ```
  b := [1, 2]     g(b)   // was Error(incompatible-type), now [(1, 1), (2, 2)]
  b := ["a", 2]   g(b)   // was Error(incompatible-type), now [Error(…), (2, 2)]
  ```

  The same holds for an argument declared `any`, `collection<any>`,
  `list<integer> | set<integer>`, or a list of a type alias that names itself
  (the elements of an alias that nests itself in a list are read as `any`). An
  argument whose declared type has no element inside the bound (`list<string>`)
  is still refused, and so is an argument whose element type names a tuple
  (`list<real | tuple<real, real>>`).

  The type of a call of a function declared with a `broadcastable<number>`
  parameter, over an argument declared `broadcastable<list<integer>>` or
  `collection<list<integer>>`, now holds a list with rows of different lengths.
  For the result `tuple<number, number>` it was
  `broadcastable<tuple<number, number>>`, which does not hold
  `[[(1, 1), (2, 2)], [(3, 3)]]`, and is now
  `list<list<any> | tuple<number, number>> | tuple<number, number>`.

- **The series of a user function named like a library function is the series of
  the user function** (CE-2316). With `Zeta := t ↦ 42`,
  `Series(Zeta(x), x, 1, 2)` was the Laurent series of the library `Zeta`,
  `1/(x-1) + EulerGamma - …`; it is now `42`. The same held at a pole of
  `Gamma`, `Digamma`, `Trigamma` and `PolyGamma`, and for a user `Root` and
  `Beta`: with `Root := (a, b) ↦ 42`, `Series(Root(1 + x, 3), x, 0, 2)` was
  `1 + x/3 - x²/9 + …`. Such a call is now expanded as a call of the user
  function, or, for a user `Beta` or `PolyGamma` of two operands, the series
  stays unevaluated.

- **A function with a `broadcastable<T>` parameter, applied to a list of symbols
  whose declared type is wider than `T`, reads the value of each symbol**
  (CE-2115). With `T := (a: broadcastable<number>) ↦ 2a` and `y` declared
  `number | tuple<real, real>`, `T([y, y])` was a list of two
  `incompatible-type` errors, also after `y := 4`, while `T(y)` and `Apply` of
  the same function gave the value. Each element is now decided by its value,
  and an element with no value stays as a call of the function, as `T(y)` does:

  ```
  y := 4       T([y, y])   // was [Error, Error], now [8, 8]
  y unset      T([y, y])   // was [Error, Error], now [T(y), T(y)]
  ```

  An element whose value the parameter refuses (`y := "ab"` for `y` declared
  `number | string`) is still the `incompatible-type` error of its cell. So is
  an element with no value at a parameter whose `T` can hold a list, such as
  `broadcastable<number | list<number>>`.

- **The error of a refused element of a `broadcastable<T>` argument is the same
  for a list of any length** (CE-2118). A list of more than 100 elements is
  mapped lazily. The error of a refused element of such a list had no
  element-wise entry, so it did not say which element failed, and for a
  parameter such as `broadcastable<list<integer>>` it named the operator that
  read the element, not the call. With
  `wh := (v: broadcastable<list<integer>>) ↦ Length(v)` and a list `L` whose
  second element is `"b"`:

  ```
  At(wh(L), 2)   // L has 3 elements
  // Error(…, ErrorTrace(ErrorFrame("wh", 1), ErrorBroadcast("wh", 2, 3)))

  At(wh(L), 2)   // L has 101 elements
  // was Error(…, ErrorTrace(ErrorFrame("At", 1)))
  // now Error(…, ErrorTrace(ErrorFrame("wh", 1), ErrorBroadcast("wh", 2, 101)))
  ```

  `Apply` of a function literal to a long list gets the element-wise entry too.
  The values of the cells that succeed do not change.

- **`PolyLog(s, 1)` is `ζ(s)` only for `Re s > 1`, and a complex infinity for
  `Re s < 1`** (#680, contributed by
  [enumeratio](https://github.com/enumeratio)). As `z → 1`,
  `Liₛ(z) ~ Γ(1 − s)(−ln z)ˢ⁻¹` diverges for `Re s < 1`; `PolyLog` answered
  `Zeta(s)` for every order `s`. `PolyLog(-1/2, 1)` was `Zeta(-1/2)`
  (`-0.2079`), `PolyLog(0.5, 1)` was `-1.4604`, `PolyLog(-4.038, 1)` was
  `-0.000299` and `PolyLog(0.5 + 2i, 1)` was `0.4405 − 0.3116i`; all are now
  `ComplexInfinity`, as `PolyLog(0, 1)` and `PolyLog(-1, 1)` already were
  (`PolyLog(1, 1)` stays `+∞`). `PolyLog(1.5, 1)`, `PolyLog(2, 1)` and
  `PolyLog(3 + i, 1)` are still `Zeta(s)`. On the line `Re s = 1`, `s ≠ 1`, the
  function is bounded near `z = 1` and has no limit: `PolyLog(1 + 2i, 1)` was
  `Zeta(1 + 2i)` and now stays unevaluated. So does a symbolic order whose real
  part is not known to exceed 1. The compiled JavaScript and GLSL code give
  `Infinity` at `z = 1` for `Re s < 1`, as for the orders 1, 0 and −1, and `NaN`
  on `Re s = 1`, `s ≠ 1`.

- **The `bigint` compile mode lowers `Floor(a/b)` of two integers, a sum over a
  literal divisor, `Floor` of an integer and `(-1)^j`** (#676, contributed by
  [enumeratio](https://github.com/enumeratio)). `Floor(a/b)` with a run-time `b`
  declined ("whose value is not an integer") and is now the floor division,
  rounding toward -infinity (`Floor(-7/2)` is `-4`), with a zero divisor a pole
  as for `Mod`. `(x - 1 - Mod(x - 1, 2))/2` declined because the canonical form
  flattens the sum to `1/2 (x - Mod(x - 1, 2) - 1)`; it is now the floor
  division of `x - 1` by 2. `Floor(2n/2)`, whose canonical form is `Floor(n)`,
  threw "Floor ... in the bigint mode" and is now `n`, as are `Ceil`, `Round`
  and `Truncate` of an integer. `Power(-1, j)` of an integer `j` declined and is
  now `1 - 2 Mod(j, 2)`, which is `1` or `-1` also for `j < 0`. `Power(2, n)` of
  an `integer` `n` still declines: its value is a rational at `n < 0`. All agree
  with `evaluate()`.

### Performance

- **The time to compile a call of a function grows with the number of the
  functions that it calls, not with the number of the calls** (CE-2305). With
  `c_0 := x ↦ Sin(x) + 1` and each `c_j` a function whose body calls `c_{j-1}`
  five times, each function of the chain multiplied the time of `compile()` of
  `c_j(x)` by about five: `c_9(x)` took 8 s, and `c_12(x)` did not end.
  `c_12(x)` now compiles in less than 0.1 s. The compiled code does not change.

## 0.210.1 _2026-12-02_

### Performance

- **Writing a point with a range coordinate as LaTeX no longer computes the
  bound of the range** (CE-2295). `toLatex()` of
  `PointList(0, Range(1, Length(L)))` evaluated `L`, three times for each point,
  to learn whether the range is finite: a regression of 0.209.0 for `PointList`,
  and the behavior of earlier releases for a `Tuple` with such a coordinate. A
  range is now infinite only when a bound is written as an infinity, and nothing
  is evaluated.

## 0.210.0 _2026-12-02_

### New Features

- **Epsil warns about a local variable whose value is never read** (CE-2186).
  `checkEpsil`, `epsil check` and a program run give the warning
  `unused-variable` for a `let` or `const` of a block, of a loop body or of a
  function body whose name nothing reads, and `overwritten-before-read` for a
  value that the next statement that uses the name replaces:

  ```epsil
  function f(n: integer) -> integer {
    let unused = n * 2   // unused-variable: "unused" is never read
    n + 1
  }
  function g(n: integer) -> integer {
    let s = 0            // overwritten-before-read
    s = n * n
    s
  }
  ```

  A binding at the top level of a program, which another cell can read, and a
  name that starts with `_` get no warning. The program still runs.

- **Epsil imports a source as a whole: `import "…" as name`** (CE-2296). A
  notebook cell can now use a block that has one value and no exported names,
  such as a picture or a table, by its label:

  ```epsil
  import "Sales 2026" as sales
  from "primes" import sieve
  ```

  It is the same import as `from "Sales 2026" import default as sales`: the
  resolver receives `{ specifier, name: "default", whole: true }`, so a resolver
  that answers the export `default` serves both spellings. `programInterface()`
  marks the import with `whole: true`, and gives every import with a specifier a
  `specifierRange`, the range of the string, so that a host that renames a block
  can rewrite it.

### Behavior Changes

- **`Negate` and `Add` of a union of lists are typed one list at a time**
  (CE-2154). With `y: list<number> | list<tuple>`, `Negate(y)` was typed
  `list<number | tuple>`, which also holds a list that mixes numbers and points,
  and is now `list<number> | list<tuple>`. With
  `a: list<number> | list<tuple<number, number>>`, `a + 2` was typed
  `list<number | tuple<number, number>>` and is now `list<number>`, because a
  point plus a number is an error.

- **The result type of a generic signature counts an argument whose type is not
  known yet** (CE-1798). Such an argument (a symbol with no declared type, or a
  parameter of a function literal) at a parameter declared as a bare type
  variable gives no type to the variable, so the variable was solved from the
  other arguments only, and the result type was too narrow:

  ```js
  ce.declare('ff', '(indexed_collection<T>, T) -> list<T> where T: any');
  ce.declare('t', 'unknown');
  ce.box(['ff', ['List', 1, 2], 't']).type; // was list<integer>, now list<unknown>
  ```

  `t` can hold `0.5`. In the result type the variable is now read as the join of
  its solution and its bound (`real` for `where T: real`), or as `unknown` when
  it has no bound or the bound `any` (an absence arm of the solution stays:
  `missing | unknown`). A variable that occurs in a parameter of a result
  function, in an `array`, in a field of an object type, under a negation or in
  an argument of a named type keeps its solution.

- **A `Limit` kept as written binds the variable written after its formula also
  when the formula does not contain it** (CE-2211). In `Limit(t^2, x, 0)` boxed
  with `form: 'raw'` or `form: 'structural'`, or below a `Hold`, `x` was a free
  variable, so `subs()` replaced the variable of the limit and made it the limit
  as `t` approaches 3:

  ```js
  const e = ce.box(['Limit', ['Power', 't', 2], 'x', 0], { form: 'raw' });
  e.freeVariables; // was ['t', 'x'], now ['t']
  e.subs({ x: 3 }).evaluate(); // was 9, now t^2
  ```

  The canonical form already gave `['t']` and `t^2`. A formula that names a
  function (`Limit(Sin, x, 1)`) or that is not a number (`Limit([1, 2], x, 1)`)
  still makes `x` the point, as in the canonical form.

- **A call of a function at a list or a tuple parameter stays unevaluated for a
  symbol with no value whose type does not fit** (CE-2119). With
  `F = (x: list<real>) ↦ x` and `s` with no value, `F(s)` gave `s`, and after
  `s := 3` that result gave `3`, where `F(3)` is an `incompatible-type` error.
  The call now stays `F(s)`, as at a scalar parameter, and its later evaluation
  checks the value. A call of a member of a protocol stays by its name in the
  same case: `U("a", 1).move(q)` stays `move(U("a", 1), q)`, where it gave an
  `Apply` of the function literal of the implementation. This applies to a
  symbol with no declared type and to one typed `real | list<real>`. A symbol
  whose type is an alias of a union, such as `U = real | list<real>`, is no
  longer refused at a `list<real>` parameter before it has a value: its value
  decides. A component of a tuple or an element of a list declared `unknown`
  stands for a real number, so `q: tuple<unknown, unknown>` fits
  `tuple<real, real>`.
- **The Epsil debugger shows the signature of a function without the marker
  `[elementwise]` or `[binds whole]`.** Since 0.209.0 the declared type of each
  parameter says where a function maps over a list: only at a parameter declared
  `broadcastable<T>`, which the signature shows. The VS Code extension did not
  build against 0.209.0, because its debugger read a function of the engine that
  0.209.0 removed.
- **A completion no longer offers a name whose letters only appear somewhere in
  it** (CE-2244). The word matches a name when the name starts with it, or when
  each run of the word starts a hump of the name: its first character, a capital
  after a character that is not a capital, the last capital of an acronym before
  a lowercase letter, the first digit of a number, or a character after `_`.
  Before, `fte` offered `filter` and `flatten`, and `sn` offered 29 names such
  as `scan` and `sign`; now they offer none. `idM` still gives `identityMatrix`,
  and `parFr` still gives `partialFraction`.
- **A broadcast of an indexed collection beside a list of a higher rank is typed
  with the rank of that list** (CE-2156). With `u: indexed_collection<number>`,
  `u / [[1, 2], [3, 4]]` was typed `list<number> | matrix<tuple^(2x2)>`, but for
  `u := [1, 2]` its value is a matrix. It is now typed
  `matrix<tuple^(2x2)> | tensor`. With `n: list<list<number>>`, `u / n` is now
  typed `list<list<number>> | list<list<tuple>>`, not
  `list<list<tuple>> | list<number>`. Beside `b: broadcastable<number>`, which
  can hold a matrix, `u + b` is now typed `indexed_collection<number> | tensor`,
  not `indexed_collection<number>`. The same applies to a `range` and to a union
  of numbers and lists of rank 1 beside a list of a higher rank: with
  `s: number | list<number>`, `s / [[1, 2], [3, 4]]` is now typed `tensor`, not
  `list<number>`. A product or a quotient of an operand typed
  `indexed_collection<number> | number` and a list now also holds the list of
  points that it gives for a point: with `a := (1, 2)`, `a · [1, 2]` is
  `[(1, 2), (2, 4)]`, and it is now typed
  `indexed_collection<number> | list<tuple^2>`, not
  `indexed_collection<number>`.

### Resolved Issues

- **`ce.withTimeLimit()` stops a sum or a product of large exact terms near the
  limit** (CE-2134). Before, the limit was checked once every 1,024 evaluated
  nodes, and an evaluation of few nodes, each a sum of many large terms,
  returned a value with no error several seconds after the limit. This
  evaluation returned a value after 6.3 s at `k = 60`, and now throws a
  `CancellationError` within a few tens of milliseconds of the limit at
  `k = 80`:

  ```js
  const c = () => ['f', ['Subtract', 'k', 1]];
  ce.declare('f', '(integer) -> real');
  ce.assign('f', ce.box(['Function',
    ['If', ['Equal', 'k', 0], 1,
      ['Add', c(), ['Multiply', ['Sin', c()], ['Cos', c()]]]], 'k']));
  ce.withTimeLimit({ ms: 500 }, () => ce.box(['f', 80]).evaluate());
  ```

  The canonical form of such a sum is also faster: a term shared by several
  operands is read once at each level, not once for each path to it. At `k = 60`
  the evaluation takes about 0.5 s.

- **A hold function whose argument changes a variable of the calling function
  gives an error, not a wrong value** (CE-2168). Before, the change was lost:
  each read of the variable in the argument gave its value before the call, and
  the caller kept that value. This program gave `[3, 3]`, and now gives the
  error `held-argument-writes-caller-local`:

  ```epsil
  hold id(e) = e
  function f() { let q = 3; let r = id(do { q = q + 1; q }); [r, q] }
  f()
  ```

  The call is an error also when the body of the hold function does not read the
  argument. An argument that does not change a variable of the caller, and a
  variable that the hold function can see (of the top level, or of the function
  where the hold function is defined), and a store into a cell of an array or a
  field of an object, are not changed. Write the change before the call:
  `q = q + 1; id(q)`.

- **An `if` of a colour input and an sRGB colour compiles with no colour
  conversion** (CE-2078). The compiled code holds a colour input in sRGB, but
  the join of such an input and an `Rgb` colour converted both arms to OKLCh, as
  for colours of two spaces. So a store of the result in an `array<color>`
  declined when the colour was a local of compiled code; a colour variable of
  the engine was held by value, not as a reference, with the option
  `references`; and with `asRgb` at the store each pixel converted the colour to
  OKLCh and back, about 18 times slower. The compiled loop of a Tycho `fill` now
  compiles with `ink` as a reference and runs at about the speed of the same
  loop with a variable in each arm:

  ```
  picture.fill((x, y) => if x > y { ink } else { rgb255(0, 0, 0) })
  ```

  The join is in sRGB, and an operator whose value depends on the space of the
  colour (`asHsv`, the field `hex`) declines on it, as on a colour input.

- **In a function, a sum inside the held operand of a nested call of a hold
  function reads the function's locals** (CE-2142). A local or a parameter of
  the function below a `Sum`, a `Product`, a comprehension, a definite integral
  or a function literal in that operand stayed a name in the result:

  ```
  hold mySum(body, bind i, n) = Sum(body, (i, 1, n))
  function f(p) { mySum(mySum(Sum(p * i, (i, 1, 2)), j, 2), k, 2) }
  f(2)  // was 12p, now 24
  ```

  A bound of a clause (`(i, 1, p)`) is read too. A name that such an operator
  binds (the index of the `Sum`, a parameter of the literal) stays a name. Below
  a block, `D`, `Series`, `Limit`, an indefinite integral or another held
  operator, such as `Hold`, the name stays a name, as before.

- **The type of an element-wise function of a union of lists holds each list**
  (CE-2154). For an operand declared `list<number> | list<tuple>`, the type was
  read from the first list only, so a list of points gave a type that does not
  hold its value:

  ```js
  ce.declare('y', 'list<number> | list<tuple>');
  ce.box(['Sin', 'y']).type; // was list<number>, now list<number> | list<tuple>
  ```

  `Sqrt`, `Power`, `Multiply` and the other element-wise functions are typed in
  the same way, one list at a time. A list with a length keeps it:
  `Sin(u · [1, 2])` with `u: indexed_collection<number>` is
  `indexed_collection<number> | list<tuple^2>`. The types of `Negate` and `Add`
  of such a union are narrower now (see Behavior Changes).

- **An expression that reads a symbol whose value is a call of a function
  compiles also when the engine types the call more narrowly than the function's
  result** (CE-2193). The engine types the call `f(2)` from its argument, so its
  cells are integers, but the compiled code builds the value through the
  declared `real` parameter, and the compilation declined:

  ```js
  ce.declare('f', {
    type: '(real) -> list<real^2>',
    value: ['Function', ['Block', ['List', 'x', ['Add', 'x', 1]]], 'x'],
  });
  ce.declare('L', { value: ce.box(['f', 2]) });
  compile(ce.box(['At', 'L', 1])).success; // was false, now true
  ```

  A value that the engine does not type as an integer still declines where the
  symbol is declared `integer`.

- **`Complex` with one operand that is not pure calls that operand at each
  evaluation** (CE-2148). With `Tick` declared `pure: false`,
  `["Complex", ["Repeat", ["Tick"], 3]]` called `Tick` three times when the
  expression was boxed and became a list of three fixed numbers, so each
  evaluation gave the same list. The expression is now
  `["Multiply", ["Complex", 0, 1], ["Repeat", ["Tick"], 3]]`, and each
  evaluation calls `Tick` again.

- **An arithmetic operation or a function over a view of a `Sort` that cannot
  order its elements stays unevaluated** (CE-1982). `Sort([3, x, 1])` cannot
  order `x` and stays unevaluated, and a view that reads it by position
  (`Reverse`, `Most`, `Take`, `Insert`, …) had no element to give, so the result
  was empty:

  ```js
  ce.declare('x', 'real');
  const r = ['Reverse', ['Sort', ['List', 3, 'x', 1]]];
  ce.expr(['Add', r, 1]).evaluate(); // was [], now Reverse(Sort([3, x, 1])) + 1
  ce.expr(['Sum', ['Insert', ['Sort', ['List', 3, 'x', 1]], 1, 0]]).evaluate();
  // was 0, now unevaluated
  ```

  `Sin`, `Multiply`, `Less` and the other element-wise operators gave `[]` too,
  and `Add(r, [1, 2, 3])` gave a list of three errors. `Sum` over
  `Most(Sort([3, x, 1]))` threw an exception.

- **A series keeps the function that each call of its expression was written
  with** (CE-2128). A `Series` boxed before a scope that declares another
  function of the same name was the series of the new function:

  ```js
  ce.declare('h', 'function');
  ce.assign('h', ce.box(['Function', ['Power', 't', 2], 't']));
  const s = ce.box(['Series', ['h', 'x'], 'x', 0, 3]);
  ce.pushScope();
  ce.declare('h', 'function');
  ce.assign('h', ce.box(['Function', ['Multiply', 't', 100], 't']));
  s.evaluate(); // was 100x + BigO(x^4), now x^2 + BigO(x^4)
  ```

  The same applies to a library function, such as `Sin`, in a scope that
  declares a user function `Sin`. When calls of one name in the expression have
  two definitions, the series stays unevaluated.

- **In Epsil, a function can call itself with named arguments** (CE-2219). When
  the function declares no signature before its definition, the named self-call
  was an `argument-names-unavailable` error, and the definition was refused:

  ```epsil
  function pw(x: real, n: integer) -> real { if n == 0 { 1 } else { x * pw(x, n: n - 1) } }
  pw(2, n: 3) // was an error, now 8
  ```

  The names of a self-call are now matched against the parameters of the
  function being defined. A self-call in a later clause of a function with
  several clauses still gives the error: call it positionally.

- **A polynomial operator keeps its variable symbolic inside a producer of an
  operand, and `PolynomialGCD` finds a common factor in several variables when
  its variable has a value** (CE-2124). With `x := 5`, an `Expand(…)` in an
  operand of `PolynomialDegree`, `PolynomialQuotient`, `PolynomialGCD` and the
  other polynomial operators replaced `x` by 5:

  ```js
  ce.assign('x', 5);
  ce.box(['PolynomialDegree', ['Expand', ['Power', ['Add', 'x', 1], 2]], 'x'])
    .evaluate(); // was 0, now 2
  ```

  `PolynomialGCD(Expand((x + y + 1)^3 (x - y)), Expand((x + y + 1)^2 (x + 2y)), x)`
  gave `1` and now gives `x^2 + y^2 + 2xy + 2x + 2y + 1`, as when `x` has no
  value.

- **The evaluation of a sum with a decimal term adds its exact terms first**
  (CE-2223). Each exact term was rounded to the working precision when it was
  added to the decimal term, so two large exact terms that nearly cancel lost
  their difference:

  ```js
  const n = { num: '1000000000000000000000000000001' }; // 10^30 + 1
  ce.box(['Add', n, ['Negate', ['Power', 10, 30]], 1.5]).evaluate();
  // was 1.5, now 2.5
  ```

  At machine precision, the last digit of such a sum can change, because the
  terms are added in another order. `.N()` of the sum above still gives `1.5`
  (CE-2276).

- **A `Limit`, `NLimit`, `ND` or `NIntegrate` that is kept as written and writes
  no variable binds the variable of its formula** (CE-2209). Boxed with
  `form: 'raw'` or `form: 'structural'`, or below a `Hold`, the variable that
  the canonical form chooses from the formula was a free variable, so `subs()`
  replaced it:

  ```js
  const e = ce.box(['Limit', ['Divide', ['Sin', 'y'], 'y'], 0], {
    form: 'raw',
  });
  e.freeVariables; // was ['y'], now []
  e.subs({ y: 3 }).evaluate(); // was sin(3)/3, now 1
  ```

  `ND(y^2, 1)` with `y` replaced by 3 was about `0`, and is now `2`. The
  variable is the first symbol of the formula in sorted order, as in the
  canonical form. The other symbols of the formula, and a symbol of the same
  name in the point or the bounds, stay free.

- **`.N()` of a sum of large exact numbers whose value is exactly 0 gives `0`**
  (CE-2221). With `y` assigned the integer `10^30 + 1`, `(y - 10^30 - 1).N()`
  was `-1`, the rounding error of the terms at 21 digits, so
  `(y - 10^30 - 1 = 0).N()` was `False` and `Sign(y - 10^30 - 1).N()` was `-1`.
  The sum is now the float `0`, the comparison is `True` and the sign is `0`, as
  with `evaluate()`. The same holds for a sum with no variable, such as
  `√(10^60 + 2·10^30 + 1) - 10^30 - 1`.
- **A function whose parameter is declared `broadcastable<A | B>` compiles for
  each shape of argument that is an arm of the union** (CE-2239). With
  `m := (a: broadcastable<number | tuple>, b: broadcastable<number | tuple>) ↦ (a + b)/2`,
  `m(t, 2)` for `t: real` declined ("the parameter a of m is not a scalar"); it
  now compiles and gives `3` at `t = 4`, and `m((1, 2), (3, 4))` still gives
  `(2, 3)`. A list of numbers or of points at such a parameter maps, one element
  per call, as the interpreter does. A list of points at a parameter declared
  `broadcastable<unknown>` or `broadcastable<any>` also maps now: with
  `f := (p: broadcastable<unknown>) ↦ p^2`, `f([(1, 2), (3, 4)])` gives
  `[(1, 4), (9, 16)]` in compiled code, where it declined. A parameter declared
  with a union of shapes and no `broadcastable` still declines.
- **`epsil check` reports a type error in a function body that reads the value
  of a call of a function defined later in the program** (CE-2217). With a host
  function `draw` of result `nothing`, `checkEpsil` gave no diagnostic for
  `function g(t: real) -> nothing { if t > 0 { let y = h(t); draw(y + 1) } else { draw(0) } }`
  followed by `function h(t: real) -> nothing { draw(0) }`, and the error showed
  only when the program ran. `checkEpsil` now gives the `static-type-error`
  "expected `number`, got `nothing` at `y`" at `y + 1`, as when `h` is defined
  before `g`. The same applies to two functions that call each other.
- **A derivative, an integral or a series of a sum whose summand calls a
  function argument keeps the names of the argument apart from the index of the
  sum** (CE-2207). With `g := w ↦ D(Sum(w(x), Limits(y, 1, 2)), x)`,
  `g(t ↦ t·y)` was `3`: the `y` of the argument was read as the index `y`. It is
  now `2y`. `Integrate` and `Series` read such a sum the same way.
- **An Epsil constructor function can declare its own type as its result**
  (CE-2199). With `type P = tuple<x: real, y: real>` and
  `function P(r: real) -> P { (r, 2 * r) }`, `P(3)` was an `incompatible-type`
  error, because the tuple that the body returns was checked against `P`. The
  body returns the payload, which the constructor checks against the definition
  of the type: `P(3)` is now `P(3, 6)`, as without the declared result. Compiled
  code of such a constructor function no longer declines.
- **Simplifying a quotient or a product of two powers of 0 keeps the two
  powers** (CE-2201). `simplify()` gave `0^(x-y)` for `0^x / 0^y`, and `0^(x+y)`
  for `0^x · 0^y`. At `x = 2, y = 1` the quotient is `0/0`, which is `NaN`, but
  `0^(x-y)` is `0`. A quotient of two powers of 0, or of a constant whose value
  may be zero, now stays as written, and so does a product of such powers unless
  every exponent is positive (`z·z` with `z` a constant of value 0 is still
  `0`). Powers of a free symbol still combine: `a^x / a^y` is `a^(x-y)`.
- **The Epsil static check reports a type error in a member of a conformance
  block** (CE-2197). In
  `type S is P { function on(self: S, h: any) -> string { g(3) } }`, with
  `function g(x: string)`, the check gave no diagnostic, and the error showed
  only as the value of a call `S(1).on(2)`. It now gives
  ``static-type-error: expected `string`, got `3` at `3` ``, as for the same
  body in an ordinary function. A member of a whole-sum conformance is checked
  at each variant. A member of a conditional conformance (`where`) is not
  checked yet (CE-2264).
- **A sum or a product written with `\limits` or `\nolimits` has its value**
  (CE-2233). `\sum\limits_{k=1}^{3} k` was an `unexpected-command` error: the
  parser read `\limits` as the body of the sum. It is now `6`. The parser skips
  `\limits` and `\nolimits` after `\sum`, `\prod` and `\int`, because these
  commands change only where TeX draws the bounds.
- **A function defined by clauses has the type and the derivative of a call that
  takes a list whole** (CE-2177). After
  `ce.declare('f', '(broadcastable<number>, number) -> number')` and two clauses
  for `f`, the call `f([0, 2], 3)` takes the list whole, as the clauses of one
  name do unless every parameter is `broadcastable<T>`, but it was typed
  `vector<2>`, and `D(f([x, x^2], 3), x)` gave the list of the derivatives at
  each element. The call is now typed `unknown`, and its derivative stays
  unevaluated. The same applies to one clause defined with `DefineFunction` on a
  name declared so.
- **An integral of a sum whose differential is in the last factor of the body of
  the sum has its value** (CE-2231). `\int_1^2 \sum_{k=1}^{3} \frac{k\,dx}{x}`
  was `9`: the integral found no differential and took the `d` of the numerator
  as its variable. It is now `6 ln(2)`, as
  `\int_1^2 \sum_{k=1}^{3} \frac{k}{x}\,dx` gives. The same holds for `\prod`,
  and for `\int_1^2\int_1^2 \sum_{k=1}^{3} k\frac{dx}{x}\,dy`, where the inner
  integral is over `x` and the outer one over `y`. A `d` before a variable at
  the end of the body of the sum (`\sum_{k=1}^{3} d k`) is still a factor.
- **The numeric value of a point symbol scaled by a list symbol has the scaled
  point in each cell** (CE-2152). With `t := (1, 2)` and `w := [1, 2]`,
  `(t·w).N()` was `[t, (2, 4)]`: the cell for the factor 1 kept the name of the
  point. It is now `[(1, 2), (2, 4)]`, as `evaluate()` gives.
- **`ArgMax` and `ArgMin` with no key function compute each element once**
  (CE-2146). With `Tick` an operator declared `pure: false` that returns 1, 2,
  3, … at its successive calls, `ArgMax([Tick(), Tick(), Tick()])` called `Tick`
  14 times and stayed unevaluated; it now calls it 3 times and gives `3`. The
  same holds for `ArgMax(Repeat(Tick(), 3))`.
- **A pipe into a user function has the type of the call of that function**
  (CE-2116). `x |> f` is `f(x)`, but when `f` was a function of the program or
  of the host, the pipe had the type `unknown`, and its value was not checked
  where it is used. With `function nr(t: real) -> nothing {…}` in Epsil,
  `(t |> nr) + 3` now gives the error "expected `number`, got `nothing`", as
  `nr(t) + 3` does, and so does `y + 3` after `let y = t |> nr`. After
  `ce.assign('f', ce.parse('x \\mapsto x^2'))`, `ce.box(['Pipe', 3, 'f']).type`
  was `unknown` and is now `number`. A stage that is a parameter or a variable
  that holds a function is still not typed.
- **A multiple of a list joined with a list gives one flat list** (CE-2195).
  With `k := a ↦ Join(2a, [0])`, `k([1, 2])` was `[[2, 4], 0]` and is now
  `[2, 4, 0]`; `k(3)` is still `[6, 0]`. The same holds for a symbol with no
  type that is assigned a list after the join is built, and in compiled
  JavaScript. A function whose parameter is declared a list now accepts such an
  argument: with `g := (l: list<number>) ↦ Length(l)`, `h := a ↦ g(2a)` was
  refused when it was defined, and `h([1, 2])` is now `2`.
- **An assignment to a constant in the collection of a `for` loop is reported**
  (CE-2176). The collection is read outside the scope of the loop variable, so
  in `const c = 1` then `for c in (do { c = 3; [1] }) { c }` the assignment
  `c = 3` is an assignment to the constant. The static check and the run gave no
  message; they now report "cannot assign a value to the constant `c`"
  (`constant-assignment`), as for the same assignment outside the loop.
- **A quotient by a product with the number 0 as a factor no longer simplifies
  to 0** (CE-2203). `1 / (0·x)` and `y / (0·x)` simplified to `0`, and
  `y.div(0·x)` gave `0`, but the value of `1 / (0·x)` is `~oo`. The simplified
  quotient is now kept, and `y.div(0·x)` gives `~oo·y / x`. The product
  `0·x · 1/(0·x)` now simplifies to `NaN`, its value, not to `0`.
- **`Sinc` evaluates an operand that is not pure once** (CE-2144). Its operand
  was evaluated a second time, to find an exact value such as `Sinc(π) = 0`.
  With a host function `Tick` declared `pure: false` that returns 1, 2, 3, … at
  each call, `Sinc(Repeat(Tick(), 3))` called `Tick` six times and gave
  `[Sinc(1), Sinc(3), Sinc(5)]`. It now calls `Tick` three times and gives
  `[Sinc(1), Sinc(2), Sinc(3)]`.

### Resolved Issues

- **A function whose body reads the elements of an arithmetic expression over
  its parameters is no longer an error.** With parameters that have no declared
  type, `(u, v) ↦ First(u + v)` was an `incompatible-type` error for every call,
  because `u + v` was read as a number when the function was made. A parameter
  with no declared type takes a list whole, so `u + v` can be a list: the
  function applied to `[1, 2]` and `[3, 4]` now gives `4`. The same holds for
  the other operators that require a collection (`Last`, `At`, `Rest`, `Sort`,
  `Reverse`, `Take`, `Reduce`, `Map`, `Filter`) and for the other operators that
  work element by element (`-u`, `2u`, `Sin(u)`). With number arguments the call
  gives the error when it is evaluated. A parameter declared `number` or
  `broadcastable<number>` is a number in the body, and the function is refused
  as before. For the same reason, `(u, v) ↦ Join(u + v)` applied to `[1, 2]` and
  `[3, 4]` gave `[[4, 6]]` and now gives `[4, 6]`, and so does a spread in a
  list or a set (`[...(u + v)]`)
  ([#665](https://github.com/cortex-js/compute-engine/issues/665)).
- **The same holds when the arithmetic expression is stored in a local, or is a
  branch of a conditional** (CE-2259). With parameters `u`, `v` and `w` that
  have no declared type, each of these was an `incompatible-type` error when the
  function was boxed, and now gives its value for the arguments `[1, 2]`,
  `[3, 4]` and `1`: in Epsil, `function f(u, v) { let s = u + v; first(s) }`
  gives `4`; `First(If(w > 0, u + v, u - v))`, the same with `Which`, and
  `First(Block(u + v))` give `4`; `First(Filter(u + v, x ↦ x > 4))` gives `6`.
  With number arguments the call gives the error when it is evaluated. For the
  same reason, a `Join` of such a local no longer wraps it in a list:
  `let s = u + v; Join(s, [9])` gave `[[4, 6], 9]` and now gives `[4, 6, 9]`,
  and so does a spread of the local in a list or a set (`[...s, 9]`).

### Performance

- **A document with many rows that call a function defined by cases is prepared
  faster** (CE-2257). The type of a call of a function is derived from its body
  with the types of the arguments, and that derivation runs again after each
  declaration. In 0.209.0 two reads made it slow: each call read the type of the
  whole function to test for a partial application, also when it had an argument
  for each parameter, and the derivation computed the type of each list in the
  body although it reads only its shape. A graph of 66 rows that took 2.0 s to
  build on 0.208.0 and 3.4 s on 0.209.0 now takes 2.4 s.

## 0.209.0 _2026-12-01_

### Breaking Changes

- **A function maps over a list only at a parameter declared
  `broadcastable<T>`.** A function called with a list used to be applied to each
  element unless one of several rules said otherwise. Now the declared type of
  each parameter decides
  ([#665](https://github.com/cortex-js/compute-engine/issues/665)):
  - A parameter with no declared type takes its argument whole, and the
    operators of the body decide what happens to it. With `g(A) := A^2`,
    `g([[1, 2], [3, 4]])` was `[[1, 4], [9, 16]]` and is now the matrix power
    `[[7, 10], [15, 22]]`. `Apply(Function(s, s, r), [1, 2, 3], [])` was an
    `incompatible-dimensions` error and is now `[1, 2, 3]`. A body whose
    operators work element by element gives the same value as before:
    `f(x) := x^2 + 1` gives `[2, 5, 10]` for `f([1, 2, 3])`.
  - A parameter declared with a type other than `broadcastable<T>` accepts only
    that type. `((u: real) ↦ 2u)([1, 2])` was `[2, 4]` and
    `((u: real) ↦ 2u)((1, 2))` was `(2, 4)`; both are now `incompatible-type`
    errors. A parameter declared as a point, `tuple<number, number>`, does not
    map over a list of points. In Epsil, with
    `let f = (p, x: real) => p[1] + x`, `f([1, 2], [10, 20])` was `[11, 21]` and
    is now an `incompatible-type` error. The error is the same when the list
    arrives through a symbol that is assigned after the call is written, and
    beside a list at a `broadcastable<T>` parameter: with
    `f(a: broadcastable<number>, b: number) := a + b` and `u := [3, 4]` assigned
    later, `f([1, 2], u)` was `[4, 6]`. A user function used as a callback
    follows the same rule: in Epsil, with `function f(x: number) { 2 * x }`,
    `map(f, [[1, 2], [3, 4, 5]])` was `[[2, 4], [6, 8, 10]]` and is now an
    `incompatible-type` error; declare `x: broadcastable<number>`, or leave it
    undeclared, to get the old value.
  - A parameter declared `broadcastable<T>` maps: over the cells of a list at
    every depth when `T` cannot hold a list, one level down when it can, over
    the components of a tuple when `T` cannot hold a tuple, and one point per
    call for a list of points at `broadcastable<tuple<number, number>>`. The
    other parameters of the function are passed whole to each call. Two lists at
    mapped parameters must have the same length. In Epsil, with
    `let f = (p, x: broadcastable<real>) => p[1] + x`, `f([1, 2], [10, 20])` is
    `[11, 21]`. With `let k = (x: broadcastable<number>) => [x, x]`, `k((1, 2))`
    was an `incompatible-type` error and is now `([1, 1], [2, 2])`. A partial
    application of a function literal, also through a `let`, does not map: with
    `let L = (x: broadcastable<real>, y: real) => x + y`, `L([1, 2])` was a list
    of two functions and is now one function that holds the list, and
    `L([1, 2])(10)` is `[11, 12]`.
  - A function defined by several clauses takes its arguments whole, also when a
    clause declares `broadcastable<T>`. In Epsil, with `function f(0) { 1 }` and
    `function f(n) { n * 2 }`, `f([0, 3])` was `[1, 6]` and is now `[0, 6]`;
    `map(f, [0, 3])` is `[1, 6]`. A signature declared on the name still maps:
    after `ce.declare('fib', '(broadcastable<integer>) -> integer')`, the
    clauses of `fib` are selected for each element of a list. A call that passes
    a collection to a clause at a parameter declared `broadcastable<T>` is typed
    `unknown` when the collection is not a `T`: with
    `m(x: broadcastable<number>) := x + 1` and `m(s: string) := s`, `m([1, 2])`
    is `[2, 3]` and was typed `broadcastable<number>`.
  - The derivative of a call follows the same rules. With `f` declared
    `(broadcastable<number>) -> number`, `D(f([x^2, (x-1)^2]), x)` is still
    `[2x·f′(x^2), (2x − 2)·f′((x-1)^2)]`. With `u` declared
    `(number) -> number`, `D(u([x^2, (x-1)^2]), x)` was the same list with `u′`
    and is now an `incompatible-type` error. With a function `F` that is not
    declared, `D(F([x^2, (x-1)^2]), x)` was the same list with `F′` and now
    stays unevaluated.

  To keep the old result, declare the parameter, or map explicitly. In LaTeX,
  `g \coloneq (A\colon broadcastable<number>) \mapsto A^2`; in Epsil,
  `g(A: broadcastable<number>) = A^2`; with either, `g([[1, 2], [3, 4]])` is
  `[[1, 4], [9, 16]]`. `Map(g, L)` applies `g` to each element of `L`. In Epsil,
  a lambda stage of a pipe takes the whole list: `[1, 2, 3] |> (x => length(x))`
  is `3`, and `[[1], [2, 3]] |> map(x => length(x))` is `[1, 2]`.

- **An operator defined with an `evaluate` handler maps at the parameters that
  its signature declares `broadcastable<T>`, and the `broadcastable: true` flag
  is deprecated.** The flag still works (it maps every parameter), and the
  engine warns once for each operator that sets it. Without the flag, such an
  operator received a list whole: with `k` declared
  `(a: broadcastable<value>) -> value`, `k([1, 2])` called the handler once with
  the list, and now calls it once for each element; its type was `value` and is
  now `list<value^2>`. A parameter of another type receives its argument whole.
  `Mandelbrot` and `Julia` declare plain parameters: `Mandelbrot([0, 1], 100)`
  was `[1, 0.0376…]` and is now an `incompatible-type` error. Map explicitly:
  `Map(c ↦ Mandelbrot(c, 100), [0, 1])`.

- **A tuple beside a list is repeated whole in each element of the result.** An
  element-wise operator applied to a tuple and a list does not pair the
  components of the tuple with the elements of the list: each element of the
  result is the operator applied to the whole tuple and one element of the list,
  and the lengths of the tuple and the list are not compared.
  `Power((1, 2), [3, 4])` was `[1, 16]` and is now `[(1, 8), (1, 16)]`;
  `Power((1, 2), [3, 4, 5])` and `Arctan2([3, 4, 5], (1, 2))` were
  `incompatible-dimensions` errors and are now lists of three points;
  `Mod((5, 7), [2, 3])` was `[1, 1]` and is now `[(1, 1), (2, 1)]`. The type of
  such an expression is the list of points: `Power((1, 2), [3, 4])` was typed
  `vector<2>` and is now typed `list<tuple<number, number>^2>`. The same holds
  for a function whose parameters are declared `broadcastable<number>`. A
  comparison keeps the point whole in each element, which stays unevaluated:
  `Less((1, 2), [3, 4])` was `[True, True]` and is now
  `[(1, 2) < 3, (1, 2) < 4]`. Operators applied to tuples only are unchanged:
  `Sin((1, 2))` is `(sin(1), sin(2))` and `Power((1, 2), (3, 4))` is `(1, 16)`.
  Compiled code declines a tuple beside a list.

- **A LaTeX point built from a parameter is a list of points when the parameter
  may receive a list.** In a function body, `(a, b)` parses to `PointList(a, b)`
  when a coordinate reads a parameter of the function with no declared type, or
  with a declared type that admits a list (`real | list<real>`, `list<number>`,
  `any`), as it already did when a coordinate is a list of numbers. Since a
  parameter with no declared type takes a list whole, this keeps the value of
  `f(t) := (t, t^2)`: `f([1, 2])` is the list of points `[(1, 1), (2, 4)]`,
  typed `list<tuple<integer, number>^2>`, and `f(3)` is `(3, 9)`. With
  `h := (t\colon real | list<real>) \mapsto (t, t^2)`, `h([1, 2])` was the pair
  of lists `([1, 2], [1, 4])` and is now `[(1, 1), (2, 4)]`. A coordinate that
  is a parameter with no declared type counts whatever the body reads it as:
  with `f(t) := (t, \operatorname{Sum}(t))`, `f([1, 2, 3])` was `([1, 2, 3], 6)`
  and is now `[(1, 6), (2, 6), (3, 6)]`, as in Desmos, and `f(3)` is `(3, 3)`.
  Lists of different lengths pair up to the shorter one, as in `PointList`. A
  parameter declared with a scalar type (`(t\colon real) \mapsto (t, t^2)`), a
  free symbol, and a point written outside a function keep `Tuple`, and so does
  a MathJSON `Tuple`. At a parameter declared with a type that admits a list,
  the type of a call is computed from the argument: `h([1, 2])` is typed
  `list<tuple<integer, number>^2>` and `h(3)` `tuple<integer, integer<0..>>`; an
  argument whose type is `real | list<real>` gives the type `any`. A point that
  parses back as a list of points is serialized as written: `t \mapsto (t, t^2)`
  is `t\mapsto(t, t^2)`, and any other `PointList` is
  `\operatorname{PointList}(…)`. A `Tuple` that a re-parse of the serialized
  text would read as a list of points is serialized as
  `\operatorname{Tuple}(…)`: `t \mapsto \operatorname{Tuple}(t, t)`. The
  re-parse reads only the annotation that the serialized literal shows: with `F`
  declared `(real) -> unknown`, the body of `F(t) := (t, t^2)` is a `Tuple`, and
  `F` is serialized as `t\mapsto\operatorname{Tuple}(t,t^2)`. Compiled
  JavaScript gives the list of points for a list argument. A call whose argument
  cannot be a coordinate (`f("s")`) is still typed `error`, and its value is now
  the error of the cell instead of a tuple that holds it.

- **A `PointList` with no list component is the tuple of its components,
  whatever they are.** `PointList((5, 6), 3)` was an `incompatible-type` error
  and is now `((5, 6), 3)`, typed `tuple<tuple<integer, integer>, integer>`;
  `PointList(P, Q)` with two points is the pair of points. A point is refused
  only beside a list component: `PointList([1, 2], (5, 6))` is still an error.
  So with `Q := a \mapsto (2a, 3a)`, `Q((1, 2))` is `((2, 4), (3, 6))`, as it
  was when the body was a `Tuple`. With no list component and a component that
  may be a list (`z` declared `real | list<real>`, a symbol declared `any`), the
  value is a tuple, a list of points or an error, and `PointList(z, (5, 6))` is
  typed `any`. A component typed `unknown` is read as a coordinate, and so is
  the result of an operator that maps, applied to a value typed `unknown`: with
  `X` declared `(unknown) -> unknown`, `PointList(X(x), 1)` and
  `PointList(X(x) + 1, 1)` are typed as a point. `count` and `at()` of a
  `PointList` read it as `evaluate()` does: `PointList([(1, 2), (3, 4)], 7)` was
  an `incompatible-type` error and is now the pair `([(1, 2), (3, 4)], 7)`, and
  its element 2 is `7`.

### New Features

- **The result of `executeEpsil()` describes the run statement by statement.**
  `values` lists each top-level name that the program declares or assigns, with
  its value after the run, the type of its binding, whether it is a `const` and
  its annotation as written. `functions` gives the clauses of each function as
  canonical `DefineFunction` MathJSON, the attributes of a `hold` function
  included, so a host can declare the function again on another engine.
  `statements` has one report for each statement that ran: its range,
  `declaration` or `interpreted`, the names it declares or assigns, and its
  time. `executeEpsilAsync()` gives the same fields. The option `timeLimitMs`
  bounds the whole run, without a `ce.withTimeLimit()` span around the call.

- **`executeEpsil()` runs a program as compiled JavaScript with
  `mode: 'compile'`.** Each statement that is not a declaration is compiled on
  its own and run; a statement that does not compile runs with the engine, and
  its report says why (`declined`: the code of the compiler, or `symbolic-input`
  for a name with no value, `unknown-input-type`, `stale-read` for a name that a
  function the statement calls reads while the statement assigns it,
  `unsupported-type` for a string, a record or a function value). The next
  statement is compiled again. Every number is a float: `const t = 1/3` is
  `0.3333333333333333`, also when the statement ran with the engine. Values pass
  from one compiled statement to the next as JavaScript values, and each
  top-level name is bound in the scope of the program when the run ends;
  `values[].js` gives the JavaScript value of a name that a compiled statement
  wrote last. A program of 50 statements with ten loops of 100,000 passes ran in
  about 70 ms against 33 s in the interpret mode; each statement adds about 0.4
  ms of compilation. `iterationBudget` limits the loop passes of each compiled
  statement (over it, the run stops with an error), and `parallel: true` runs
  the `parallel for` loops of `executeEpsilAsync()` on `ce.workers`.
  `mode: 'compile-only'` makes a statement that does not compile an error, for
  tests.

- **A statement that reads the result of a failed statement gives one
  diagnostic.** In the program `let a = g("s")`, `let b = a + 1`,
  `let c = b * 2`, `0`, where `g` refuses a string, the statements of `b` and
  `c` each give `depends-on-failed`, which points at the statement that set the
  name they read, instead of a `runtime-error` that repeats the first failure. A
  read through a function of the program counts too. The last statement keeps
  its error as the value of the program.

- **Epsil has `-=`.** `s -= e` subtracts `e` from a variable or an element
  (`L[i] -= 1`): it is `s += -e` (`["AddTo", s, ["Negate", e]]`), also in a
  `parallel for` loop. Before, `-=` was a syntax error, and a program that used
  it ran without that statement.

- **`epsil format` and `formatEpsil()` write a program in the Epsil style.** The
  style is fixed: an indent of two spaces, lines within 80 columns, `x^2` and
  `1..10` tight and the other operators spaced, one element per line (with a
  trailing comma) for a list that does not fit, except a list of literals, which
  fills its lines. Comments, names, numbers, strings and operator spellings are
  kept. `f(x)=x^2+2*x+1` becomes `f(x) = x^2 + 2 * x + 1`.
  `epsil format --write` rewrites files in place, `epsil format --check` lists
  the files that are not formatted. From JavaScript,
  `formatEpsil(source, { margin, cursor })` returns the text, or the syntax
  errors of a program it does not format, and maps an editor cursor to the same
  place of the formatted text. When the last argument of a call is a list or a
  function with a body, it opens on the line of the call: `map(isValid, [` …
  `])`. In VS Code, the Epsil extension formats with **Format Document** (and
  `editor.formatOnSave`), and the `epsil mcp` server has a `format` tool.

- **`// epsil-format: off` and `// epsil-format: on` keep a layout as written.**
  The statements between the two comments are not formatted: a matrix written as
  aligned rows stays aligned. A directive that changes nothing, such as a
  misspelled value, is reported as a warning.

- **`epsil fix` rewrites a call written in its MathJSON spelling to the Epsil
  spelling.** `And(p, Not(q))` becomes `p && !q`, `Mod(a, b)` becomes `a % b`,
  `Length(xs)` becomes `length(xs)` and `Range(1, 5)` becomes `1..5`; then the
  program is formatted. A call is rewritten only when the program keeps its
  meaning: `String(n)` and `Range(5, 1)`, which counts down, stay as written.
  `epsil fix` takes the options of `epsil format`. A host calls `fixEpsil()`, or
  `epsilIdioms()` for the list of calls; the `epsil mcp` server has a `fix`
  tool; in VS Code, the light bulb on such a call offers its rewrite. With
  `--pipes`, a chain of three or more nested calls becomes a pipeline:
  `sum(map(f, integerDigits(n)))` becomes
  `integerDigits(n) |> map(f, _) |> sum`. With `--loops`, a loop that builds a
  list or counts becomes a comprehension: `let out = []` followed by
  `for x in xs { out = append(out, x^2) }` becomes
  `let out = [x^2 for x in xs]`. The VS Code light bulb offers the same rewrite
  on such a loop.

- **Epsil has `import` and `export`.** A program imports a name that its host
  supplies and exports the names that it makes available to other programs:

  ```epsil
  import samples, gain as g

  export const threshold = 0.5
  export function scale(xs: list<real>) { xs |> map(x => g * x) }
  ```

  An import with no `from` asks the host for the name: a notebook supplies the
  names that its other cells export. An imported name is a read-only view of the
  definition: a read gives its current value, and an imported function runs in
  the scope where it was defined. An assignment to it is the error
  `read-only-import`. Only a `const` and a function are exported
  (`invalid-export` otherwise). Every import is resolved before the program
  runs: a name that does not resolve is the error `unresolved-import`, and no
  statement runs. The list form `export a, b as c` exports names declared
  elsewhere in the program, and re-exports an import. `from "…" import …` passes
  its string to the host; a file cannot be imported yet (`unsupported-specifier`
  with no host), and types and protocols are not exported yet
  (`unsupported-export`).

  For a host: `programInterface(source)` lists the imports and the exports of a
  source with no evaluation; the option `resolveImport` of `executeEpsil()` and
  `checkEpsil()` gives, for each import, the scope that holds the definition;
  `ce.bindImport(name, { scope }, target)` binds a read-only view of a
  definition of one scope in another scope, `ce.unbindImport(name, target)`
  removes it, and `ce.importResolver` is the resolver of the `Import` statements
  of a `Program`. The MathJSON forms are `["Import", source, …items]` and
  `["Export", …items]`.

### Behavior Changes

- **A derivative and an indefinite integral do not use the assumptions about
  their variable while they are computed** (CE-2225). The variable is bound in
  the body, as it is for a symbol with a declared type such as `real<0<..>`.
  After `ce.assume(ce.parse('x > 0'))`, `\frac{d}{dx} |x|` evaluates to
  `Sign(x)` (before, `1`) and `\int \frac{1}{x} dx` to `ln(|x|)` (before,
  `ln(x)`). The result is an expression of the symbol `x`, so `simplify()` of
  the result gives `1` and `ln(x)`. `\int \sqrt{x^2} dx` now stays as written
  (before, `x^2/2`).

- **A `ReplaceAll` rule for a sum or a product replaces some of the terms of a
  longer sum, or some of the factors of a longer product** (CE-2060). A sum and
  a product take their operands in any order and grouping, so the rule
  `a*b -> z` applies to the factors `a` and `b` of `a*b*c`.
  `ReplaceAll(t(1, 12)*t(12, 11)*u(5), Rule(t(_x, _a)*t(_a, _w), t(_x, _w)))`
  was returned unchanged and is now `u(5)*t(1, 11)`;
  `ReplaceAll(x + 1 + y, Rule(x + 1, z))` was `x + y + 1` and is now `y + z`.
  The other rules still apply to the terms and factors that the rule leaves.
  Each call replaces one group of terms or factors of a sum or product, so a
  chain of contractions takes one call for each step. A rule that has a wildcard
  as a term or a factor (`2*_x`, `a*b*__c`) matches a whole sum or product only,
  as before, and so does a rule applied to a product that has a matrix factor,
  because a matrix product keeps the order of its factors.

- **`import` and `export` are keywords of Epsil.** They were reserved and not in
  use, so each was an ordinary name. A statement that starts with `import` or
  `export` is now an import or an export (`import = 3` is a syntax error), and a
  use of the name in an expression is reported as `reserved-word`. Write such a
  name in its verbatim form: `` `import` ``.

- **An Epsil program whose parse has an error does not run.** `executeEpsil()`
  returns the diagnostics and the value `Nothing`, and runs no statement. The
  tree that the parser recovered is a guess at the program:
  `while n < 100 { n *= 2 }` lost `n *= 2` and never ended. This includes the
  errors that recover with a meaning, which ran before: a wrong lambda arrow
  (`x -> x + 1`), `break` or `Break()` outside a loop (the next statements ran),
  a library name as the head of a definition (`Sin(x) := 5`), `xs["a"] = 1`,
  `(a, b) = (b, a)`, a `type` in a block, `{1, 2}` and `{a: 1}`. A warning does
  not stop the run. `checkEpsil()` and the editor functions keep the recovered
  tree (CE-2182).

### Improvements

- **An Epsil default parameter can name a literal `const` written later.** A
  default may name a top-level `const` of the same program whose value is a
  number, a string, a boolean, `[]` or `{}`, also when the `const` is written
  after the function, and the default is that value:
  `function f(k = c) { k + 1 }; const c = 2; f()` gives `3`, and a call made
  before the `const` statement runs gets `2` too. Before, the default was the
  static error `expected-a-literal-default` and the call failed. Any other
  `const` written after the function, a `let`, and a `const` of an inner block
  written after the function are still refused, and the statements still run in
  their order.

- **Epsil reports the JavaScript and Python ways of adding to a list.**
  `xs.push(e)` and `xs.append(e)` on a list are the static error
  `list-changed-in-place`: a list does not change in place. `xs += [e]` on a
  list is the warning `add-to-one-element-list`: `+` on lists adds element by
  element, so `out = [1]; out += [5]` gives `[6]`; it is an error after
  `let xs = []`, where the addition fails. The errors have the fixit
  `xs = append(xs, e)` when the call or the `+=` is a statement of its own
  outside a function, or on a list that the function declares (CE-2174).

- **An Epsil program with a syntax error still gets its type errors.**
  `checkEpsil()`, `executeEpsil()` and `epsil check` type-check the top-level
  statements that hold no parse error, and report those errors with the parse
  error. Before, one unclosed bracket hid every type error of the program. A
  statement that reads a name that a statement with an error may bind is not
  checked, since the type of that name is a guess (CE-2184).

- **Compiled JavaScript passes a list that `listFrom` builds to a function of
  the host.** A timer callback that draws a polyline through computed points,
  with the coordinates collected by
  `listFrom(flatten(map(p => [p[1], p[2]], points)))`, declined ("a list or a
  tuple that the interpreter can hold as a lazy collection … or that the code
  does not know as a List or a Tuple literal") and ran in the interpreter. It
  now compiles, and the host receives the `List` that the interpreter gives,
  also through a function of the program, inside a tuple or a record, and for a
  list of a length known only at run time. This applies to `ListFrom` of one
  list of real numbers, booleans or strings; of another list (of lists, of
  tuples, of complex numbers), the call still declines (CE-2170).

- **A constructor function takes the record itself with a field of the type
  `any` or `unknown`.** After
  `type S = record{fill: string | nothing, size: real}` with its constructor
  function, `S({fill -> v, size -> 1})` was the static error `incompatible-type`
  ("expected `record{fill: nothing | string, size: real}`, got
  `record{fill: any, size: integer}`") when `v` is a parameter declared `any`,
  the result of a function `(any) -> any` or the result of a function with no
  declared result, and so was `S({fill -> nothing, size -> later()})` when
  `later` is declared below the caller, although `S(v, 1)` and
  `S(nothing, later())` were accepted. Such a field is now accepted, and the
  constructor checks its value when the call runs: when `v` holds `42`,
  `S({fill -> v, size -> 1})` is the error `incompatible-type`, as `S(v, 1)` is.
  The keys and the fields of a known type must fit the definition as before
  (CE-2172).

### Resolved Issues

- **A pattern for a product of matrices matches the matrices in their written
  order only** (CE-2227). The product of two matrices does not commute, but a
  pattern for `A*C` matched `C*A`, so a rule replaced `C*A` by the value given
  for `A*C`. With `A`, `C` and `D` declared as `matrix`,
  `ReplaceAll(C*A, Rule(A*C, D))` was `D` and is now `C*A`, and
  `ce.expr(['Multiply', 'C', 'A']).match(['Multiply', 'A', 'C'])` was `{}` and
  is now `null`. This holds for `match()`, `replace()` and `ReplaceAll`. A
  scalar factor still matches at any place: the pattern `A*2*C` matches `2*A*C`.
  A wildcard in a product with a matrix keeps its place: `A*_x*C` matches
  `A*B*C` with `B` for `_x`, and `_x*A` does not match `A*B`. A sequence
  wildcard takes matrices that follow each other: `A*__x` matches `A*B*C`, and
  `B*__x` does not.

- **An assumption about a symbol does not apply to a bound variable of the same
  name** (CE-2225). The index of a sum or of a product, the parameter of a
  function and the variable of a limit are other variables than the symbol.
  After `ce.assume(ce.parse('k > 0'))`, `\sum_{k=-3}^{3} |k|` simplified to `0`,
  because `|k|` was rewritten to `k`. It now stays as written, and evaluates to
  `12`. After `ce.assume(ce.parse('x > 0'))`,
  `ce.expr(['Apply', ['Function', ['Abs', 'x'], 'x'], -2]).simplify()` was `-2`
  and is now `2`, and `\lim_{x \to 0} \frac{|x|}{x}` evaluated to `1` and now
  stays a limit: the function has no limit at `0`. This holds for the sign, the
  bounds, the comparisons and the memberships of the variable, and for
  `ce.ask()`. A symbol that is free in the body keeps its assumptions:
  `\sum_{k=1}^{3} |x| k` is still `6x`.

- **An integral of a sum or a product written without parentheses takes the
  differential after the sum** (CE-2205). `\int_0^1 \sum_{k=1}^{3} k x \, dx`
  read `dx` as the factors `d` and `x` of the body of the sum, took `d` as the
  variable of integration and evaluated to `3x^2`, with no error. It is now the
  integral over `x`, `3`, as with `\left(\sum_{k=1}^{3} k x\right)`. The same
  holds for `\prod`, for one differential per integral sign
  (`\int_0^1\int_0^1 \sum_{k=1}^{3} k x y \, dx \, dy` is `3/2`), and the terms
  after the differential stay outside the integral
  (`\int_0^1 \sum_{k=1}^{3} k x \, dx + 1` is `4`). A coefficient named `d`
  before the differential stays a symbol: `\int_0^1 \sum_{k=1}^{3} d x^k \, dx`
  is `13/12 * d`.

- **`.N()` of a sum with a variable that holds a large exact number gives the
  correct digits when the terms cancel** (CE-1979). With `y` assigned the
  integer `10^30 + 1`, `(y - 10^30).N()` was `0`, so `(y - 10^30 = 1).N()` was
  `False`. The difference is now `1` and the comparison is `True`, as with
  `evaluate()`, also for an operand computed from such a variable and for a
  parameter of a function that is bound to such a number.

- **`epsil check` reports a type error in a function body that reads the value
  of a call of the function itself** (CE-1933). With a host function `draw` of
  result `nothing`, `checkEpsil` gave no diagnostic for
  `function rec(t: real) -> nothing { if t > 0 { let y = rec(t - 1); draw(y + 1) } else { draw(0) } }`,
  and the error showed only when the program ran. `checkEpsil` now gives the
  `static-type-error` "expected `number`, got `nothing` at `y`" at `y + 1`, as
  when `rec` calls a function defined before it. `executeEpsil` gives that
  diagnostic too, before the `runtime-error` of the definition that it refuses.
  A call of the function that only another clause of the function accepts, and a
  call of the function over a list, give no error.

- **`let xs:list<real>=[]`, with no space before `=`, is a declaration.** The
  lexer read `>=` as one token, and the parser dropped the `=` with it.

- **A variable that holds a call of a constructor function follows the variables
  that the function reads.** With `let q = 2`, `type scaled = record{x: real}`,
  `function scaled(n: real) -> scaled { {x -> n * q} }` and
  `ce.assign('L', ce.box(['List', ['scaled', 3]]))`, the value of `L` was
  computed once: after `q` changed from 2 to 5, `L` was still
  `[scaled({x -> 6})]`. It is now `[scaled({x -> 15})]`.

- **A product, a quotient, a power, a negation, a square root or a root that
  holds the number 0 as a factor is not read as a nonzero value** (CE-2130). The
  rules `0/a = 0`, `a/a = 1` and `a^0 = 1` read `0·x` and `0^n` as nonzero
  values:

  ```js
  ce.box(['Divide', ['Multiply', 0, 'x'], ['Multiply', 0, 'x']]).evaluate(); // was 1, now NaN
  ce.box(['Divide', 0, ['Multiply', 0, 'x']]).evaluate(); // was 0, now NaN
  ce.box(['Power', ['Multiply', 0, 'x'], 0]); // was (0x)^0, which simplify() gave as 1; now NaN
  ```

  `0^n/0^n` was `1`; it stays a quotient until `n` has a value, and `evaluate()`
  then gives `NaN`.

- **A program that runs in a child scope and defines a function no longer
  changes a function of the same name of an enclosing scope.** With
  `function scale(x) { 2 * x }` defined in a scope, a program that ran in a
  child scope (`ce.createScope({}, scope)`) and defined
  `function scale(x) { 5 * x }` replaced the function of the enclosing scope:
  `scale(3)` evaluated there afterwards was `15`. It is now `6`, and `15` in the
  child scope. The statement defines a function of the child scope, which has
  only the clauses of that scope: a clause is no longer added to the function of
  the enclosing scope. A function with the `scope` effect that is defined this
  way no longer gives the diagnostic `incompatible-type`.

- **`D`, `Integrate`, `Limit`, `Series`, `ND`, `NIntegrate` and `NLimit` of a
  sum over an index that has the name of their variable read a variable that
  holds a formula as the sum does** (CE-2138). With `G := sin(x)`,
  `Sum(G, Limits(x, 1, 3))` is `3sin(x)`: the index does not capture the `x` of
  `G`. In the operand of a calculus operator over `x`, the index captured it:

  ```js
  ce.assign('G', ce.box(['Sin', 'x']));
  const sum = ['Sum', 'G', ['Limits', 'x', 1, 3]];
  ce.box(['Integrate', sum, ['Limits', 'x', 0, 1]]).evaluate();
  // was sin(1) + sin(2) + sin(3), now 3 - 3cos(1)
  ce.box(['D', sum, 'x']).evaluate(); // was 0, now 3cos(x)
  ```

  The same holds for a `Product`, for the parameter of a function literal that
  is called (`Apply(Function(G, x), 2)`) and for another name of the formula
  (`y` in `G := y·sin(x)` below a sum over `y`). A sum that stays symbolic shows
  a new name for its index: `D(Sum(G·x, Limits(x, 1, n)), x)` is
  `Sum(x_1·cos(x), Limits(x_1, 1, n))`.

- **A `Limit` that is kept as written binds the variable written after its
  formula** (CE-2140). In `Limit(f, y, a)`, `Limit(f, y, a, direction)` and
  `Limit(f, To(y, a))` boxed with `form: 'raw'` or `form: 'structural'`, or
  below a `Hold`, `y` was a free variable, so `subs()` replaced the variable of
  the limit:

  ```js
  const e = ce.box(['Limit', ['Divide', ['Sin', 'y'], 'y'], 'y', 0], {
    form: 'raw',
  });
  e.freeVariables; // was ['y'], now []
  e.subs({ y: 3 }).evaluate(); // was sin(3)/3, now 1
  ```

  The canonical form already gave `[]` and `1`. A `y` in the point or in the
  direction is the `y` of the enclosing scope, and `subs()` replaces it. The
  formula must contain the variable: in `Limit(t^2, x, 0)` kept as written, `x`
  is still a free variable.

### Performance

- **Declaring a large numeric list with a type no longer boxes its elements.**
  `ce.declare(name, { type, value: ce.list(values) })`, and a typed assignment
  of such a list, checked each element for a failed element and boxed all of
  them to do so. A list of machine numbers cannot hold a failed element, so the
  check now answers at once: declaring a list of 484,000 reals with the type
  `list<real>` takes about 8 ms instead of about 500 ms.
- **A call of a protocol member no longer scans every protocol.** The engine
  keeps an index from a member name to the protocols that declare it, rebuilt
  after a protocol is declared. With 200 protocols declared, a loop of member
  calls and property reads takes about 15% less time, and declaring 20 types
  again takes 58 ms instead of 150 ms; with a few protocols the time is
  unchanged.

- **`simplify()` simplifies each subexpression once, so a deep expression no
  longer takes minutes.** The antiderivative that the integration rules give for
  `f = (a + b sin(e+fx))^m (c + d sin(e+fx)) (A + C sin²(e+fx))`, an expression
  of about 500 nodes and 18 levels, took about 6 minutes to simplify and now
  takes about 5 s. A product of sums nested 6 levels deep,
  `(a₀ + 1)(b₀ + (a₁ + 1)(b₁ + … sin x))`, took about 2 s and now takes about
  0.13 s. The results of these two are the same. Before, each pass over a level
  simplified the operands of that level again, so the time grew by a constant
  factor with each level. `ce.expr(['Integrate', f, 'x']).evaluate()` now
  returns the antiderivative of `f` simplified; before, it was returned
  unsimplified.

- **`MinimalDNF`, `MinimalCNF`, `PrimeImplicants` and `PrimeImplicates` no
  longer take seconds or minutes for an expression of 10 to 12 variables.**
  `MinimalDNF(Or(a, b, c, d, e, f, g, h, i, j, k, l))`, with 12 variables, took
  about 31 s and now takes about 0.2 s. `MinimalDNF` of an `Or` of the 515 true
  rows of a truth table of 10 variables took about 20 s and now takes about 0.13
  s. The results are the same. Before, the expression was evaluated again for
  each assignment of truth values to its variables, and each round of the
  Quine-McCluskey algorithm compared its terms two by two.

- **`IsTautology`, `IsSatisfiable` and `TruthTable` no longer take seconds or
  minutes for an expression of many variables.** `IsTautology` of De Morgan's
  law for 16 variables,
  `Equivalent(Not(And(a, b, …, p)), Or(Not(a), Not(b), …, Not(p)))`, took about
  20 s and now takes about 3 ms; for 20 variables, the most that `IsTautology`
  and `IsSatisfiable` accept, it takes about 5 ms. `TruthTable` of an `Or` of
  the 515 true rows of a truth table of 10 variables took about 20 s and now
  takes about 0.09 s. The results are the same. Before, the expression was
  evaluated again for each assignment of truth values to its variables.

- **A value of a record type with a constructor function is no longer built
  again at each use.** With a type `Shape` of 10 fields and
  `function Shape(kind: string, geom: list, …) -> Shape { {kind -> kind, …} }`,
  a read of a field of a variable that holds a `Shape` took about 70 µs and now
  takes about 18 µs, and a call of a function with such a value as its argument
  took about 195 µs and now takes about 50 µs. The call `Shape("segment", …)`
  took about 165 µs and now takes about 90 µs, and the call
  `Shape({kind -> "segment", …})` about 65 µs and now about 50 µs. Before, each
  read of the variable evaluated the record and checked it against the type
  again, and each call of the constructor function parsed the type annotations
  of its parameters again.

### Improvements

- **Compiled code follows the new binding rules, and more calls with a list
  compile.** A call that declined and ran on the interpreter now compiles to
  JavaScript and `interval-js` and gives the interpreter's value: with
  `f(t) := (t, t^2)` and `L: list<real>`, `f(L)` is the list of points
  `[(1, 1), (2, 4)]` for `L = [1, 2]`; with `p := (a, b) ↦ If(a > 0, b, 0)`,
  `p(L, b)` is `[7, 0, 7]` for `L = [1, -2, 3]` and `b = 7`; a list of points at
  a parameter declared `broadcastable<tuple<real, real>>` maps one point per
  call; and `Apply(k ↦ Which(k = m, 10^9, True, k), L)` maps over `L`, also on
  GLSL for a list of a constant length. A list at a parameter declared with
  another type (`(x: real) ↦ x + 1`) declines, as the interpreter gives an
  `incompatible-type` error.

### Resolved Issues

- **A name with no definition that is passed to a parameter declared
  `broadcastable<T>` gets the type `T`** (CE-1962). It got the type
  `broadcastable<T>`, the type of a value that may be a list, so each operator
  applied to the name was typed as a result that may be a list. With `f`
  declared `(broadcastable<number>) -> number`, in `f(n) = n + 1` the sum
  `n + 1` was typed `broadcastable<number>` and is now `number`. With `f`
  declared `(broadcastable<unknown>) -> unknown`, the sum was typed
  `list<list<any> | number | tuple> | number | tuple` and is now `number`: the
  parameter requires nothing of `n`, and the uses of `n` give its type. A list
  that the name holds later still maps, and a later use in the same expression
  that requires a list of numbers gives the name that type: in `f(n) + n[1]`,
  `n` is an `indexed_collection<number>`, as in `Sin(n) + n[1]`. A parameter of
  a function that is passed on to such a parameter keeps the type
  `broadcastable<T>`.

- **A local declared `unknown` whose first value is of a union type is typed
  with one arm for the arms that widen to the same type** (CE-1962). In a
  function with `u: tuple<E, E, E>`, where `E` is
  `real | signed_infinity | nan`, the local `q` of
  `Declare(q, 'unknown', PointZ(u))` was typed
  `number | number | number | number`, and the function that returns
  `(PointX(u), PointY(u), q)` had that type as its third component. The local is
  now typed `number`.

- **A function held by a declared symbol maps a `broadcastable<T>` parameter
  over a collection whose length is not known yet** (CE-1962). With `X` declared
  `(broadcastable<number>) -> unknown` and assigned
  `(i: broadcastable<number>) ↦ Sum(n, Limits(n, 1, i))`, and `N` an integer
  with no value, `X(Range(1, N))` was an `incompatible-type` error: the range
  was bound whole and reached the bound of the sum. The same call of the literal
  itself (`Apply`) gave the same error. Both are now the lazy `Map` of the
  function over the range, as `Sin(Range(1, N))` is, and `[1, 3, 6]` once `N` is
  `3`. A function defined with `ce.assign()` alone or with `DefineFunction`
  already gave the lazy `Map`.

- **The lazy `Map` of a function with a point parameter over a list of points is
  typed with the result of the function** (CE-1962). With `l` declared
  `(broadcastable<tuple<real, real>>) -> real` and `P` a list of points longer
  than the eager limit, or of unknown length, the value of `l(P)` was typed
  `list<broadcastable<real> | missing>`: the element function tested each
  element for an absent point, and was typed for an argument of any type. A
  source whose element type is a point type now gets no such test, and the value
  is typed `list<real>`, as the call is. A source whose elements may be absent
  keeps the test: an absent point still gives `Missing`.

- **The point of `NaN` coordinates is accepted at a parameter declared
  `broadcastable<tuple<…>>`, as at one declared `tuple<…>`** (CE-1962). That
  point is the value of a false restriction of a point and of a read past the
  end of a list of points. With
  `l := (A: broadcastable<tuple<real, real>>) ↦ PointX(A)`, `l((NaN, NaN))` was
  an `incompatible-type` error and is now `NaN`, also when the signature is
  declared on the name `l`, and in the cell of a list that holds that point. The
  number `NaN` is still refused there: it is not a point.

## See CHANGELOG-2026.md for previous entries
