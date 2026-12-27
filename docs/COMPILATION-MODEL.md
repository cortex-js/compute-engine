# Compilation Model

**Status:** normative internal reference for implemented compilation behavior.

## Caveats of compiled code

Compiled code is a fast numeric approximation of the interpreter, not a
second implementation of it. A host that needs the interpreter's exact
result calls the interpreter. The host accepts the differences listed here
when it compiles. A difference that this list does not name is a defect.

**Allowed differences.**

- The precision of the target: `f32` arithmetic on `glsl`, a
  different order of summation, a different library routine for `Sin`,
  `Exp` or `Gamma`. Rounding can change the outcome of an exact zero
  test and even the shape of a result (CE-3254). In polynomial division
  the exact coefficients 8/9 and −8/9 cancel, but their computed sum
  can be nonzero. Use the interpreter for exact polynomial GCDs.
  The same applies to exact Runge–Kutta order tests (CE-3252).
  The RK4 weights sum to 1 exactly. A double dot product with a vector
  of ones can leave a residual of −1.1102230246251565e−16 after
  subtracting 1. Testing that residual for equality to zero can give
  order 0 in place of 4. An observed order is a quotient of two errors
  near the rounding of a double: for Dormand–Prince compiled code gives
  4.79005 and the interpreter 4.79000.
- A value where the interpreter stops at `ce.iterationLimit`. With no
  `iterationBudget`, a compiled `Loop` counts no passes and gives its value
  where the interpreter throws `iteration-limit-exceeded` (see "A limit on
  `Loop` passes").
- A run that goes past a time limit. Compiled code does not promise to stop at
  a deadline while it runs, because the check would cost time in every pass. A
  host that needs a bound runs the code in a worker (user decision of
  2026-11-16). A compilation that does not end is a defect.
- The last digits from one run to the next on the asynchronous, parallel and
  shader routes, which promise no order of operations (user decision of
  2026-11-12). Only the interpreter, run without concurrency, promises the
  same digits for the same program and inputs.
- A value where the interpreter gives no number. Where `evaluate()` gives
  `Missing`, `Nothing`, an unevaluated form or an error,
  the compiled code can give `NaN`, `0`, `±Infinity`, `undefined` or
  `null`, can throw, or can decline. With `q` holding `Missing`, `Sqrt(q)`
  can give `0` on `javascript` where the interpreter gives `Missing`.
  In default JavaScript a final `If` can select `RuntimeError("code")`
  as one arm. That arm throws a JavaScript `Error` with the given
  message. The conditional or the direct call that contains it must
  return its result to the host. A caller that could use the error
  as a value still declines. A written `Error` remains invalid.
- **Everything computed from an absent value, except at a discharge.** An
  absent value is specified at three kinds of places only. Its producers: a
  read past the end (`At`, `First`, `Last`), a cell of an element-wise
  `If`, `Which` or `When` that no clause selects, a scalar selection that
  takes no arm, the written symbol `Missing`; the producer gives `NaN` for
  a numeric type, a point whose coordinates are all `NaN` for a point type
  (`At([(1, 2), (3, 4)], 5)` is `(NaN, NaN)` on every route), and the
  target's absent object (`undefined` on `javascript`) otherwise. A declared type cannot name `missing` (user
  decision of 2026-11-02, `docs/ERROR-MODEL.md`, "`Missing` is a result
  only"), so an input is never declared absent. The structure that moves it without computing on it:
  `At`, `First`, `Last`, `Rest`, `Length`, `Reverse`, and the binding of a
  callback parameter by `Map` and its relatives (`Length([1, Missing])` is 2
  on every route). Its discharge: `IsMissing`, `Coalesce` (`??`),
  `AssertPresent` (`?!`), which give the
  interpreter's value for an absent operand of any spelling (`Missing`,
  `NaN`, `undefined`). A parameter default is not a discharge: it
  fills only an argument that the call leaves out (see "Function values").
  The discharges compile on `javascript` (`AssertPresent` of an absent
  value throws an `Error` whose message starts with `expected-present`) and
  on `glsl`, except `AssertPresent` of a value that can be absent, which
  declines there; and on `interval-js`, where the test is a verdict over the
  box: `'maybe'` where the operand is absent over part of it, where
  `Coalesce` gives the hull of its operands, and `AssertPresent` of a value
  absent over the whole box throws, which `run()` answers with `entire`. A
  kernel gives the same `empty` at a pole (`1/x` at the box `[0, 0]`), so
  `empty` is surely absent only for an operand that no kernel makes `empty`
  where the interpreter has a value, and `'maybe'` for another:
  `IsMissing(1/x)` at `[0, 0]` is `'maybe'` (the interpreter gives
  `False`), `Coalesce(1/x, 0)` there is `entire` (the interpreter gives
  `~oo`), `IsMissing(At(L, k) + 1)` out of range is `'true'`. An enclosure
  of NaN is absent (`IsMissing(∞ - ∞)` is `True`), and `entire` can be. In
  `mode: 'bigint'` they decline on a number, whose absent value is a pole
  there, and compile on a string as on `javascript`. A discharge declines when
  its operand is computed on the real lane and its static type admits a
  complex value: `Coalesce(Sqrt(x), 0)` with `x: real` declines, because
  the `NaN` of `Sqrt(-4)` there (the caveat "`NaN` for a complex value on
  the real lane") is the interpreter's `2i`, not an absent value. An input
  is not checked (a `number` input must be real in `strict`). The written
  `Missing` is `NaN`; as a coordinate of a tuple it declines
  (`IsMissing(Tuple(Missing, Missing))` is `False` in the interpreter, and
  a point of `NaN` coordinates is absent). No compiled list is absent, nor
  a boolean on `glsl` (their producers decline): a discharge reads such a
  value as present. The one exception is the row `g[i]` of a
  `list<list<integer>>` or `list<list<real>>` input (or of such a list that
  the program makes) at an index known at run time, whose `Length` is `NaN` out of range, the absent value that the
  discharges test (see "Lists of two run-time lengths"). Such a row as an
  element of a list of rows that the program makes (a `List` literal, a
  `Map` whose value is the row, `Append`, `Join`) is the row there, and
  where it is absent it is the empty row, where the interpreter keeps
  `Missing` (user decision of 2026-11-28, #638): with `L = [[1, 2], [3]]`,
  `List(L[k], [1])` at `k = 5` is `[[], [1]]`, `IsMissing` of its first
  element is `False` and `Length(Flatten(…))` is 1, where the interpreter
  gives `[Missing, [1]]`, `True` and 2. A row of a list of
  lists of numbers of stated lengths (`P: list<list<real^2>>`) at an index
  that can be out of range compiles on `javascript` only when the `At` is
  the whole program (`At(P, i)`, `First(P)`, `Last(P)`, or the body of a
  root function literal):
  it is `undefined` out of range, and every other read of it declines
  (`IsMissing(P[i])`, `Length(P[i])`, `P[i] + P[j]`, `(P[i], 1)`). A colour read out
  of range refuses after the passes, so `IsMissing` of a colour declines,
  while `Coalesce` and `AssertPresent` keep the colour as their value. A
  string read out of range is `undefined` on `javascript`. A discharge
  or the result can read it. A text search can use it as the needle,
  directly or through a helper that only searches for it. As with other
  absent operands, the search result in that case is unspecified.
  Equality and inequality can also use a
  character read from a string or its grapheme clusters. A compiled
  helper can take that read when it uses the parameter only for direct
  text equality or inequality, including inside a loop. The result of
  a comparison involving an absent character is unspecified.
  In default JavaScript, a direct character read can also supply
  `ToUpperCase`, `ToLowerCase` or an integer dictionary lookup.
  Case conversion can throw on absence. Lookup treats an absent
  character as a missing key. After an integer literal supplies the
  default, `String` can format the result. A local initialized with a
  nonempty list of strings can grow by concatenating string lists.
  An indexed string can also reach interpolation or `StringCompare`.
  A comprehension or map can collect indexed text, including through
  conditional arms, if the only use of its list is `StringJoin` or
  another indexed read. The latter preserves absence. An initially
  empty list can also collect single characters and strings at the
  front, as in `out = [s[i], ...out]`, when the only reader is
  `stringJoin(out)`. The compiler follows all branches and loop
  iterations to rule out another use of a possibly absent character.
  Comparing or joining an absent string can throw, so guard the
  operation. In the
  true arm of `1 <= i <= n`, an integer index into a literal list of
  constant strings is in range if the constant upper bound fits the
  list. Other uses of a possibly absent string decline after the passes
  (CE-1556). A point (a
  tuple of numbers, `tuple<real,
  real>` included) is tested at a discharge with the point
  test, which also reads the point of `NaN` coordinates as absent: no point
  is proved present by its type, as no `real` is, because a read out of
  range gives that point whatever the type says. The test is chosen from
  the static type; the emitted code tests no type at run time. A false
  restriction of a point, `If(c, (1, 2))`, is the point of `NaN`
  coordinates (user decision of 2026-11-03) on `javascript` (`[NaN, NaN]`),
  the shader targets (a `vec2` of
  `NaN`) and `interval-js` (a point of `empty` coordinates).
  Every other operator over an absent operand
  (arithmetic, a point operation, a comparison, `Not`, `And`, `Or`, a branch
  condition, a reducer, a string operation, the body of a user function) is
  unspecified in compiled code: the value can be `NaN`, `false`,
  `undefined`, a throw or a decline, and everything computed from that
  value is unspecified too, `IsMissing` and `Coalesce` of it included. With
  `w` holding `Missing`, `If(IsMissing(w), 1, 0)` is 1 on
  every route; `If(w > 0, 1, 0)` is 0 in the interpreter (a comparison with
  an absent operand is `False`, user decision of 2026-11-02, two-valued
  comparisons) and `NaN` on `javascript` (the compiled condition takes no
  arm). The host discharges a possibly absent value before it computes on
  it. The interpreter keeps its own rules (`Missing + 1` is `Missing`,
  `Less(Missing, 1)` is `False`, `If(Missing, 1, 2)` is `2`) as a
  convenience, not as a guarantee that compiled code follows. The only
  absent object a host passes to compiled JavaScript is `undefined`; a
  `null` input is a value outside the declared type (JavaScript reads
  `null` as `0` in arithmetic). The decision record is
  `docs/plans/2026-11-01-absent-value-contract.md`.
- **`NaN` for a complex value on the real lane.** In the `strict` mode, the
  default of every target, the lane of a value follows its static type. An
  operation whose exact value is complex but whose operands are on the
  real lane gives the target's `NaN` on every target: `Sqrt(x)` with
  `x: real` at `x = -4` is `NaN`, where the interpreter gives `2i`. This
  is the model of the shader targets, applied to every target. The host
  gets the complex value with `mode: 'complex'` or by declaring the input
  `complex`. A complex value passed at an input or a parameter declared
  real is a value outside its declared type (next item). This also holds
  where the static type of the node is complex: `Arcsin(u)` with `u: real`
  at `u = 2` is `NaN`, where the interpreter gives `1.5708 − 1.3170i` (user
  decision of 2026-11-15).
- **In `strict`, a value of type `number` must be real.** The type
  `number` admits a complex value, but the `strict` mode compiles a binding
  typed `number` (an input, a parameter, a `number` element of a
  collection, a `number` component of a tuple) on the real lane. A complex
  value given there gives an unspecified result, as a value outside its
  type does. With `L: list<tuple<number, real>>` at `[(1 + i, 2)]` and
  `hr = (p: tuple<real, real>) ↦ p[1] + p[2]`, `hr(L[1])` gives the string
  `"[object Object]2"` on `javascript`, where the interpreter gives
  `3 + i`. The host that passes complex values compiles with
  `mode: 'complex'`, which gives `3 + i`, or declares the binding
  `complex`. The compiler does not test the value at run time (rule R5 of
  "Shapes are settled at compile time"), and it does not decline a
  `number` binding: measured on the Tycho corpus, a decline of every
  `number` binding adds 62 JavaScript declines, and the complex lane for
  every `number` adds 70 and changes 103 values, most of them at a point
  typed `tuple<number, number>` (user decision of 2026-11-04,
  CE-751; the measure is in
  `docs/plans/2026-11-02-compiler-contraction-plan.md`, "The result of
  step 4, row 6").
- A value for an input that holds a value outside its declared type, for an
  input left out, or for an error that the static type does not show.
  "Shapes are settled at compile time" (R5) and "Fail closed" below list
  these cases.
- A store to a machine cell of a mutable array that the interpreter refuses
  ("Arrays" below). A store at an index that is 0, not an integer or out of
  range writes nothing, where the interpreter gives `out-of-range`. A store
  of a value outside the cell type writes what JavaScript writes in the
  typed array (a `Uint8Array` cell keeps the low 8 bits of 300), where the
  interpreter gives `incompatible-type`. Both are errors that the static
  type does not show, and the code makes no test for them. One store has a
  test, because the interpreter has a value there: the store of a remainder
  whose dividend is lost ("Integer operations beyond the safe integer
  range").

**Not allowed.** For a program with inputs of their declared types, a finite
number that differs from the interpreter's by more than the precision of the
target, or a result of another shape (a number for a list, a list of another
length, a real for a complex). A `Sum` that skips a term, or `[1, 2] + 1`
that gives `3`, is a defect on every target.

**A decline is always allowed.** A target that cannot give the value within
these caveats declines, and the host gets the interpreter (with fallback) or
the diagnostic. A decline is the preferred fix for a case that would need a
handler of its own: it costs the host speed on that expression and nothing
else. "The decline stays" is a valid resolution of a reported difference,
recorded with its witness in the known-limitations list below or as an issue
file in `issues/`.

**Witness.** A reported difference names the program that shows it and the
strength of that witness, `corpus`, `plausible` or `crafted`, as
`docs/ISSUE_TRACKING.md` defines them.
A `crafted` witness of an allowed difference is not a defect and is not
recorded. A `crafted` witness of a wrong finite value or shape is one line
in the known-limitations list below, not an issue: it is fixed,
by a decline or a handler, when a stronger witness appears. A `corpus` or
`plausible` witness of a wrong finite value or shape is a defect: fixed at
once, or an issue file.

### Known limitations

One line each: the target, the program, the compiled value, the
interpreter's value. A line is removed when the case declines or is fixed.

- structured Epsil program (`compileEpsil(source, { structured: true })`)
  (crafted): `print(quantity(4, "m")^0.5)` prints `quantity(2, sqrt(m))`, and
  the interpreter prints `quantity(2, m^0.5)`: the program holds the exponents
  `1/2` and `0.5` as the same number. A fraction with a denominator above 12
  prints as a decimal: `quantity(1, "m")^(5/17)` prints
  `quantity(1, m^0.29411764705882354)`, and the interpreter prints
  `quantity(1, m^(5/17))`.
- structured Epsil program (plausible?): `let u = "km"; print(quantity(3, u))`
  prints `3 km`, and the interpreter, which reads `u` as the name of a unit,
  prints `3 u`. Write `quantity(3, Evaluate(u))`.
- structured Epsil program (crafted): a sum of two units of the same scale has
  the unit of the first term: `print(1 kg*m/s^2 + 1 N)` prints `2 kg⋅m/s^2`, and
  the interpreter, which orders the terms, prints `2 N`.
- structured Epsil program (plausible): with `let xs = listFrom(1..110)`,
  `print(xs - mean(xs))` prints all 110 elements, and the interpreter prints
  only the ends, because an element of the result is an exact fraction or root
  and the program holds doubles. The same applies to `xs / 3`, `sin(xs)` and
  `sqrt(xs)`, to `sin(xs) * (1, 2)`, and to `v / mean(v)` in a function that
  receives `xs`.
  `print(listFrom(xs - mean(xs)))` prints every element in both.
- structured Epsil program (crafted): with `let xs = listFrom(1..110)`,
  `print(xs * (0.5 + 1i) / 2)`, a list of complex numbers divided by an integer,
  prints every element, and the interpreter prints only the two ends. The same
  applies to `abs(zs)`, with `zs` a list of more than 100 complex numbers.
- structured Epsil program (crafted): with a list `xs` of more than 100 decimal
  numbers, `print(log(xs, b))` with `let b = 3`, and `print(xs^b)` with
  `let b = 1/3`, print every element, and the interpreter prints only the two
  ends: the program does not know the value of `b`. The same applies to
  `function f(v, k) { v^k }` that receives two lists. The opposite difference
  exists for `print(b^xs)` with `let b = e`. `print(log(xs, 3))` and
  `print(e^xs)` agree.
- structured Epsil program (crafted): with `function show(xs) { print(xs) }`,
  `show` prints every element of a list, and the interpreter prints only the two
  ends, for the result of a function `app(f, x) { f(x) }` that the program calls
  both with `abs` and with a function of its own; of `app(abs, app(abs, 1..110))`;
  of `12 |> mk(3)` with `function mk(m) { n => map(k => k + m, 1..n) }`; and of
  `let y = mk(3)(12)` when `mk` assigns `m`. The opposite difference exists for
  `let y = 1..110 |> abs(_) |> abs`. `show(listFrom(…))` prints every element in
  both.
- structured Epsil program (crafted): with
  `let y = 11..14 |> map(n => map(k => k + 1, map(k => k + 2, 1..14)))` and
  `let z = y[2]`, `print(z)` prints every element, and the interpreter prints
  only the two ends. The rows do not use the parameter `n`.
- structured Epsil program (crafted): with `function f(z) { let a = z * 1; print(a) }`,
  `f(1..110)` prints every element, and the interpreter, where `z * 1` is `z`,
  prints only the two ends. The opposite difference exists for
  `let q = xs * 1 % 7`, and for `let q = xs / 2 % 7`, where the elements of
  `xs / 2` are exact fractions, with `xs` a list of more than 100 integers:
  `print(q)` prints only the two ends, and the interpreter prints every element.
  With `let r = 1..110`, `let q = r - 0` and `let q = r / 1` have the first
  difference.
- structured Epsil program (plausible?): with `let xs = listFrom(1..110)` and
  `let q = xs / 3 + (1..110)`, `print(q)` prints only the two ends, and the
  interpreter, which keeps the exact fractions of `xs / 3` in a view that reads
  `xs`, prints every element. The same applies to `sqrt(xs) + (1..110)`. The
  opposite difference exists for `let q = xs^2 / 2 + rs` with `let rs = 1..110`,
  and for `let q = rs - pi`.
  `print(listFrom(q))` prints every element in both.
- structured Epsil program (crafted): with a list `ds` of more than 100 decimal
  numbers and `function f(v) { let w = append(v * 2, 1); w * 2 }`,
  `print(f(ds))` prints every element, and the interpreter prints only the two
  ends. For `map(w => w * 2, [v, reverse(v)])`, the interpreter prints every
  element of the first list and the two ends of the second. The program prints
  every element of both when `v` is `ds`, and the two ends of both when `v` is a
  table. `append(v * 2, v[1]) / 2` and `map(w => w * 2, [v, v])` agree.
- structured Epsil program (crafted): with a list `n` of more than 100 points and
  `function f(v) { let q = append(v, (1, 2)) * 2; print(q) }`, the program
  `f(n * 2); f(n)` prints every point two times, and the interpreter prints only
  the two ends for `f(n)`. The opposite difference exists when the function copies
  its parameter, as in `let u = v; let q = append(u, (1, 2)) * 2`. A parameter with
  the type `list<tuple<number, number>>` has neither difference.
- structured Epsil program (crafted): with `let xs = listFrom(1..110)` and
  `let q = xs % (insert(xs, 1, 1) |> rest)`, `print(q)` prints every element, and
  the interpreter prints only the two ends. `xs % rest(insert(xs, 1, 1))` agrees.
- structured Epsil program (crafted): with a list `n` of more than 100 points and
  `function f(w) { let q = append(n, w) + w; print(q) }`, `f((1, 1))` prints every
  point, and the interpreter prints only the two ends. The same applies to
  `append(n, (1, 2)) + append(n, (3, 4)) + w` when one call of the function gives a
  point and another gives a list of points. `append(n, (1, 2)) + w` agrees, and so
  does a parameter `w` with the type `tuple<number, number>` in `append(n, w) + w`.
- structured Epsil program (plausible?): with `let xs = listFrom(1..110)` and
  `function g() { xs * 2 }`, `let q = xs > g()` and `print(q)` print every element,
  and the interpreter prints only the two ends. The same applies to
  `append(xs, 1) > h(append(xs, 2))` with `function h(v) { v }`: the type of the
  call does not tell that it gives a list. `xs > g()` agrees when `g` gives
  `listFrom(xs * 2)`.
- structured Epsil program (plausible?): with a list `n` of more than 100 points,
  `function f(z, d) { let w = z + (1, 2); print(w); if d > 0 { f(map(x => x * 2, z), d - 1) } }`
  and `f(n, 1)` print every point two times, and the interpreter prints only the
  two ends. The same applies to `f(reverse(q) * 2)`, `f(append(q * 2, (1, 2)))` and
  `f(if length(q) > 2 { q * 2 } else { n * 2 })` in a function `g(q)` that is called
  with `n`, to `f(reverse(q))` when the program calls `g(n)` and `g(n * 2)`, and,
  for these two calls, to `f(q * 2)` after `q = q * 2`. `f(z * 2, d - 1)` agrees.
- structured Epsil program (crafted): with `let m = tabulate(i => [i, i], 110)`,
  `print(map(v => v * (1, 2), [m, m]))` prints every row, and the interpreter
  prints only the two ends of each table. `[v * (1, 2) for v in [m, m]]` agrees.
- structured Epsil program (crafted): `print(regExp("a"))` prints
  `{"source":"a","flags":"u"}`, and the interpreter prints `RegExp("a")`.
- structured Epsil program (plausible?): `groupBy([1, 2], x => x / 4)` has the
  keys `"0.25"` and `"0.5"`, and the interpreter has `"1/4"` and `"1/2"`: the
  key of `groupBy` and `counts` is the text of the double. The same applies to
  a root, to a multiple of `Pi` and to an integer above 2^53.
- structured Epsil program (plausible?): `groupBy(["ab", ""], x => x[1])` names
  the group of the empty string `"NaN"`, and the interpreter names it
  `"Missing"`: a read out of range gives `NaN`. `x => first(x)` gives the
  interpreter's name.
- structured Epsil program (crafted): `arrayFrom([numberFrom("bad"), 2], "any")`
  is an array that holds the error, and the interpreter gives the error.
- structured Epsil program (plausible?): `print(set("b", 2, "a"))` prints
  `Set("b", 2, "a")`, and the interpreter puts the number first:
  `Set(2, "b", "a")`.
- structured Epsil program (crafted): `append("ab", numberFrom("bad"))` puts the
  error in the list, where the interpreter gives the error.
- structured Epsil program (crafted): `print(append(append(s, "c"), "d"))` with a
  string `s` of 12 letters prints every element, and the interpreter prints the
  first five, `...` and the last five. The same applies to
  `join(join(s, ["c"]), ["d"])`, and to `append(s, "c")` in a function whose
  parameter `s` has no type. The value is the same.
- structured Epsil program (crafted): a program that gives as its result an
  object that holds a character, and a function that reads the character: the
  function reads a string after the program ends. With
  `let q = Q(c: "ab"[1])` and the result `[q, () => join(q.c, "x")]`, a call of
  the function by the host gives `"ax"`, and `["a","x"]` inside the program.
- structured Epsil program (crafted): `join("ab", set("x"))` gives the list
  `["a","b",Set("x")]`, and the interpreter gives a set of the three characters.
- structured Epsil program (crafted): a pattern that repeats a name matches two
  lists that hold the same error. With
  `function f(xs, ys) { match (xs, ys) { (a, a) => "same"; _ => "other" } }`,
  `f([numberFrom("bad")], [numberFrom("bad")])` is `"same"`, and the interpreter
  gives `"other"`.
- structured Epsil program (crafted): a tuple or a dictionary that holds `NaN` is
  equal to itself when it is the same value: with `let t = (NaN, 1)`, `t == t` is
  `true`, and the interpreter gives `False`. A list of numbers is not.
- structured Epsil program (crafted): `filter("ab", c => c == numberFrom("bad"))`
  is a list of two errors, as in the interpreter, but its comparison with `"ab"`
  is also a list of two errors, where the interpreter gives `False`.
- structured Epsil program (crafted): `groupBy([1, 2], x => [i for i in 1..12])`
  has the key `"[1,2,3,4,5,6,7,8,9,10,11,12]"`, and the interpreter shortens the
  key of a lazy list of more than ten elements:
  `"[1,2,3,4,5,...,8,9,10,11,12]"`.
- structured Epsil program (crafted): `a[1] += v` with `a` an array and `v` an
  expression that assigns `a`: `a` holds the first array after the statement,
  and in the interpreter it holds the new value. The same applies to
  `m[1][1] += v` with an array on the path and `v` an expression that assigns
  `m`. Neither has this difference as the last statement of a body.
- structured Epsil program (crafted): `s[i] += v` with an index that changes
  `s`. `let s = [1, 2]; s[do { s[2] = 20; 1 }] += 5; s` gives `[6, 2]`, and the
  interpreter, which reads `s` after the index, gives `[6, 20]`.
- structured Epsil program (crafted): an index that replaces a row of an array.
  With `let r = arrayFrom([1], "any")`, `let m = arrayFrom([r], "any")` and
  `reset(m)` a function that assigns another array to `m[1]` and gives 1,
  `m[1, reset(m)] = 9` stores 9 in the new row, and the interpreter stores it
  in `r`: the compiled code computes all the indices before it reads the row.
- structured Epsil program (crafted): `print` or a comparison of nested lists
  whose elements have an effect and are more than `ce.maxCollectionSize` in
  total. With `t` a function that counts its calls,
  `map(i => map(t, 1..150), 1..150) == [1]` calls `t` 22500 times, and the
  interpreter, which stops the listing at the limit, 9750 times.
- structured Epsil program (crafted): an array inside a tuple of a list literal.
  With `let a = arrayFrom([1, 2], "any")` and `let m = [(a, 0)]`,
  `m[1][1][1] = 9` stores 9 in the array, and the interpreter gives the error
  `incompatible-type`.
- structured Epsil program (crafted): a function that changes an element of an
  array which its own recursive call returns, in a list with a `map` that reads
  the array. With `let rows = [arrayFrom([1, 2], "number")]`,
  `function bump(w) { w[1][1] = 9; w[1][1] }` and
  `function f(v, n) { if n == 0 { v } else { bump(f(v, 0)) } }`,
  `[map(k => rows[1][k], [1, 2]), f(rows, 1)]` gives `[[1, 2], 9]`, where the
  interpreter gives `[[9, 2], 9]`.
- `javascript` (crafted): the option `inputs` with a name that the program
  declares: `let k = 2; function p(x: real) = x + k; p(u) * k` with
  `inputs: { u: 'real', k: 'real' }`, run with `u = 4` and `k = 100`, gives
  208: the function reads the input and the statement reads the local. The
  interpreter gives 12.
- `javascript` (crafted): `At(s, 10) == At(s, 11)` at `s = "ab"` compares two absent characters. JavaScript gives `true` for two `undefined` values and the interpreter gives `False`. Use `IsMissing` to test absence.
- `javascript` (crafted): `function idle(t: integer) { let y = modularInverse(t, 6); if t == 2 { 42 } else { y } }` at 2 throws on the eager binding where the interpreter gives 42.
- `javascript` (crafted): `do { let t = dropWhile(1..oo, n => n % 7 < 9); if k > 0 { first(t) } else { 5 } }` at `k = 0` does not end (a time limit stops it): the search of a `Drop` or a `DropWhile` of an endless list runs at the declaration. The interpreter gives 5.
- `javascript` (crafted): the derivative, with no closed form, of a function
  whose parameter is named `e`: `Apply(Derivative(e ↦ e·D(e^3, e)), 2)` gives
  `-1.9e-14`. The numerical derivative reads `e` as the constant. The `N()` of
  the interpreter gives 36.
- `javascript`, `bigint` mode (crafted): an integer past the engine's BigInt
  size limit (V8: about 2^30 bits). Every operation there throws a
  `RangeError`, also `+`, `*` and `Lcm`, which the passes treat as unable to
  throw: one that a pass computes before its guard, or out of a loop that
  runs no pass, throws where the code with no pass gives a value. With
  `If(m > 0, n * n, 0)` at `m = 0` and an `n` of more than 2^29 bits, the
  product that `hoist` computes before the test throws; the interpreter
  gives `0`. Not run: it follows from the size limit of the engine.
- `javascript`, `bigint` mode (crafted): `MatrixPower(m, p)` by a negative
  `p` known at run time throws a `RangeError`, also where the inverse is a
  matrix of integers: at `m = [[1, 1], [1, 0]]` and `p = −1` the interpreter
  gives `[[0, 1], [1, −1]]`. A power with an entry past 1,000,000 digits
  throws too (`MatrixPower([[10^6]], p)` at `p = 200000`); the interpreter
  computes it.
- `javascript` (crafted): a float literal and an integer literal of the same
  value of 2^53 or more in one function are one constant, an integer. With
  `function f(n: integer) { let a = 1.0e17; let b = 100000000000000000; a = a * n; b = b + n; (a % 7, b) }`,
  the first element of `f(1)` is `NaN`; the interpreter gives `5`.
- `javascript` and `glsl` (crafted): `Root(x, n)` at `x = 0` with an
  infinite `n` gives `1` (it computes `x^(1/n)`, which is `0^0`); the
  interpreter gives `NaN`.
- `glsl` (crafted): an array input of more than 16,777,216 cells. The index
  is a float, exact only to that count: with `A: array<integer<0..255>>` of
  16,777,218 cells, `At(A, i)` at `i = 16777217` reads the cell 16,777,216;
  the interpreter gives the cell 16,777,217. The host guarantees the count,
  and uses JavaScript for a longer array. Not run: it follows from the
  arithmetic of 32-bit floats.

- `javascript` (crafted): a user function with a constrained declared result
  is not checked against it. With
  `function f(t: real) -> real<0..5> { t + 1 }`, `f(x + 7)` at `x = 3` gives
  `11`; the interpreter gives the error `incompatible-type`.

- `javascript` (crafted), `n: integer`, `x: real`: `ExpIntegralE(n, x)` gives
  `NaN` for every `x < 0`, also at an order `n <= 0`, where the value is
  real: `ExpIntegralE(0, x)` at `x = -1` gives `NaN`; the interpreter gives
  `-2.71828...` (`e^(-x)/x`).
- `javascript` and `glsl` (crafted), `x: real`: `Pochhammer(x, k)` of a `k`
  that is not an integer, or is past 20 in size, where `x + k` is next to a
  non-positive integer. The sum `x + k` is rounded to a double, and its
  distance to the pole of Γ loses digits: `Pochhammer(x, -25)` at
  `x = 10^-8` gives `-6.446949996974386e-26` on `javascript`; the interpreter
  gives `-6.446950530397405e-26`.
- `glsl` (crafted), `x: real`: `Pochhammer(x, k)` where `x` or `x + k` is 33
  or more in size is the exponential of a difference of two logarithms of Γ,
  each a float, so its relative error is about 1e-7 times the larger
  logarithm: `Pochhammer(x, 1/2)` at `x = 1000` gives `31.6144`; the
  interpreter and the `javascript` target give `31.6188`.
- `javascript` and `glsl` (crafted), `x: real`: the CDF of an exponential
  distribution compiles as `1 - e^(-λx)` and that of a geometric one as
  `1 - (1 - p)^(k + 1)`, which cancel next to 0:
  `CDF(ExponentialDistribution(1), x)` at `x = 10^-10` gives
  `1.000000082740371e-10`; the interpreter gives `9.9999999995e-11`.
- `javascript` (crafted), `a: real`, `b: real`, `x: real`: the `PDF` of a
  gamma or an F distribution is `NaN` where the quotient of the point and a
  parameter is outside the doubles: `PDF(GammaDistribution(a, b), x)` at
  `a = 0.5`, `b = 10^200`, `x = 10^-200` gives `NaN`; the interpreter gives
  `0.5641895835477563`. So is the `CDF` of a gamma distribution there, where
  the interpreter gives `1.1283791670955126e-200`.
- `glsl` (crafted), `a: real`, `b: real`, `x: real`: the same `PDF` is `NaN`
  where the quotient of the point and the scale is below the smallest normal
  float: `PDF(GammaDistribution(a, b), x)` at `a = 0.5`, `b = 10^30`,
  `x = 10^-10` gives `NaN`; the `javascript` target gives
  `5.641895835477569e-11`.
- `plausible?` — `javascript`, `n: integer`: a local declared with a union
  that has a bounded arm keeps a written value outside the bound.
  `Apply(Function(Block(Declare(u, 'integer<0..5> | string', 3), Assign(u, Max(4, n) + 3), u), n), 3)`
  gives `7`; the interpreter gives `incompatible-type`. A written local of a
  union keeps its sum type and its writes are checked by lane, not by range,
  and the static proof of the records, lists and sums branch of `statement()`
  (`src/compute-engine/compilation/ir/lower.ts`) does not widen the type.
- `plausible?` — `interval-js`, `r: real`: `Real(r)`, `Imaginary(r)` and
  `Conjugate(r)` decline (`cplx (the operation cplx) on interval-js`). Their
  compiled form takes a complex operand, also for an operand of type `real`,
  and `interval-js` has no complex lane. `javascript` and `glsl` compile them
  and give the interpreter's values `r`, `0` and `r`.
- `plausible?` — `javascript` and `glsl`, `p` with `ce.assume(p > 0)` and no
  declared type: `Real(p)` and `Abs(p)` decline
  (`the input p of type complex | infinity`). The type of an input comes from
  its declaration or from the parameter that reads it, not from an
  assumption; the interpreter reads the assumption and gives `p`. `Floor(p)`,
  `Sqrt(p)` and `p + 1` compile. The host declares `p` as `real`.

- `javascript` (crafted: a host that runs the fallback of a body taken out
  of its function), the interpreter fallback: the body of a
  function literal compiled alone, with `inputs` that names a parameter of
  the literal, when the body declines. With
  `f = (k: integer) => k + hostApply1((x: real) => x + k)` (a host function
  that can keep its argument, so the body declines),
  `compile(f.op1, { inputs: { k: 'integer' } }).run({ k: 2 })` gives `NaN`;
  the fallback of the whole function gives `5`, and a body that compiles
  gives its value. The fallback assigns `k` in the scope of the caller, and
  the body reads the definition of the parameter. A host that checks
  `success` does not run this fallback. Instrument:
  `scripts/repros/2026-11-29-fallback-body-out-of-function-input.mts`.

- `javascript` (crafted): a `Match` case of a number that is not an integer
  compares the subject exactly; the interpreter compares with the tolerance of
  `isEqual`. `Match(x, MatchCase(0.3, 1), MatchCase(_, 0))` at
  `x = 0.1 + 0.2` gives `0`; the interpreter gives `1`. CE-1652.
- `plausible?` — `javascript`, `n, m: integer`: a matrix operator of a
  table that the program builds, when the table has no row or its rows have
  no element. With `T = Map(i ↦ Map(j ↦ i + 10j, Range(1, m, 1)), Range(1, n, 1))`,
  `Transpose(T)` at `n = 0`, `m = 3` gives `[[], [], []]`, and with
  `S = Map(i ↦ Map(j ↦ i + j, Range(1, n, 1)), Range(1, n, 1))`,
  `MatrixMultiply(S, S)` at `n = 0` gives `[]`; the interpreter (of the
  tables in `ListFrom`) leaves both unevaluated. CE-1736. The same holds
  for an input of a matrix type whose rows have no element: with
  `M: matrix<real>`, `Transpose(M)` at `M = [[]]` (a `matrix` of the engine)
  gives `[]`, and the interpreter leaves it unevaluated. `Shape` and `Rank`
  of a table of no row are `(0, m)` and 2, where the interpreter's empty
  list of rows has the shape `(0)` and rank 1: `Shape(T)` at `n = 0`,
  `m = 3` gives `[0, 3]` and `Rank(T)` gives 2, and so does a list of rank 2
  whose number of rows is known at run time only,
  `C = Map(i ↦ Map(j ↦ i + 10j, Range(1, 3)), Range(1, n, 1))`, at `n = 0`,
  and an input of a list type of a stated row length: with
  `P: list<list<real^2>>`, `Shape(P)` at `P = []` gives `[0, 2]`,
  `Rank(P)` gives 2 and `Transpose(P)` gives `[[], []]`, where the
  interpreter leaves the transpose unevaluated.
  Such a table at a parameter of a matrix type, which takes it as its rows:
  with `tr := m ↦ Transpose(m)` declared `(matrix<real>) -> list<list<real>>`,
  `tr(C)` at `n = 0` gives `[]`, and the interpreter leaves the `Transpose`
  unevaluated. `Inverse(S)` and `Diagonal(S)` at `n = 0` give `[]`, where
  the interpreter gives `incompatible-type` and leaves `Diagonal`
  unevaluated, and `Diagonal(M)` at `M = [[]]` gives `[]`, where the
  interpreter leaves it unevaluated. An input of a matrix type always has a row (the engine
  refuses `[]` as its value), so its `Shape` and `Rank` are the
  interpreter's.
- `javascript` (crafted), `M, A: matrix<real>`: the run-time comparison of
  two lengths of `MatrixMultiply` or `Trace` is the start value of the
  operator's sums, so it does not run when no element of the result is
  read. `Length(MatrixMultiply(M, A))` at `M = [[1, 2, 3], [4, 5, 6]]`,
  `A = [[1, 0], [0, 1]]` gives `2`, and `Map(r ↦ 1, MatrixMultiply(M, A))`
  gives `[1, 1]`; the interpreter gives the error `incompatible-dimensions`.
  The squareness comparison of `Determinant`, `Inverse` and `MatrixPower`
  is read by the kernel and by the lengths of its result, so it does not
  run where neither is read: `Rank(Inverse(M))` gives `2` and
  `Block(Determinant(M), 5)` gives `5` at that `M`, where the interpreter
  gives `expected-square-matrix`. The comparison of the lengths of two lists
  (`D, E: list<real>`) is read by the length of the result, so it does not
  run where nothing reads the result: `Block(D + E, 5)` at `D = [1, 2]`,
  `E = [1, 2, 3]` gives `5`, where the interpreter gives
  `incompatible-dimensions`. The comparison of the sizes of two matrices
  under an operation on their elements is read by the two lengths of the
  result, each by one length: `Length(M + A)`, `Count(M + A)` and
  `Map(r ↦ 1, M + A)` at that `M` and `A`, which have two rows, give `2`,
  `2` and `[1, 1]`, and `Rank(M + A)`, which reads no length, gives `2`,
  where the interpreter gives `incompatible-dimensions`. So does a reader
  of the length of `Sum(M + A)`, the list of the sums of the columns, which
  reads the row length only: `Length(Sum(M + A))` gives `2` at an `M` of
  three rows and an `A` of two, of two columns each.
- `javascript` (crafted), `M: matrix<real>`: the inverse of a singular
  matrix is a matrix of NaN of the order of `M`, so a reader of its lengths
  only gets a finite value: `Length(Inverse(M))` gives `2`,
  `Shape(Inverse(M))` gives `[2, 2]`, and `Length(LinearSolve(M, [1, 1]))`
  gives `2` at `M = [[1, 2], [2, 4]]`, where the interpreter gives
  `singular-matrix`.
- `javascript` (crafted), `A, B: matrix<real>`, `x: real`: the comparison of
  the row lengths of two matrices under an operation on their elements
  reads the row lengths of the inputs, also where a `Filter` kept no row of
  either. `Filter(A, r ↦ Sum(r) > x) + Filter(B, r ↦ Sum(r) > x)` at
  `A = [[1, 2, 3], [4, 5, 6]]`, `B = [[1, 2], [3, 4]]`, `x = 100` throws
  `RangeError: incompatible-dimensions: lists of lengths 3 and 2`; the
  interpreter gives `[]`.
- `javascript` (crafted): a selection at each position compares the lengths
  of the lists of an element-wise arm, and the length of the mask with the
  length of each list arm and later list condition, once, before it
  selects. With `L, M, N: list<real>` and `x: real`, `If(L > 0, L·M, 0)` at
  `L = [-1, -2]`, `M = [3, 4, 5]` throws
  `RangeError: incompatible-dimensions: lists of lengths 2 and 3`; no
  position selects the arm, and the interpreter gives `[0, 0]`
  (`Sum(If(L > 0, L·M, 0))` gives `0`). So does `If(N > 0, L, 0)` at
  `N = [-1, -2, -3]`, `L = [1, 2]` (the interpreter gives `[0, 0, 0]`) and
  at `N = []`, `L = [1]` (`[]`), `If(N > 0, L, Range(1, 1/x))` at
  `N = [1]`, `L = [2]`, `x = 0` (`[2]`), and a later list condition after a
  scalar condition that holds, which the interpreter does not evaluate:
  `Which(N > 0, 1, x > 0, 2, L > 0, 3, True, 0)` at `N = [1, -1, 1]`,
  `L = [1, 2]`, `x = 1` (`[1, 2, 1]`).
- `javascript` (crafted): a structural tree that holds calls of one name
  boxed in two scopes. With `g(t) = t + 1` outside and `g(t) = 10t` in a
  pushed scope, `Add` (structural) of `g(x + 0.5)` boxed in each scope gives
  `17.5` at `x = 1`: each call keeps the binding it was boxed with, as in
  the canonical form. The interpreter of the same structural tree reads both
  calls as the outer `g` and gives `5`.
- `javascript` (crafted): a structural `Floor(Multiply(x, Power(49, -1)))`
  folds the constant `49^-1` to its double, so the product misses the exact
  quotient: at `x = 49` it gives `0`, where the interpreter gives `1` (the
  canonical form divides by 49 and gives `1`). `interval-js` gives a
  `singular` enclosure that holds the value.

- `javascript` and `interval-js` (crafted): an input declared again in a
  nested scope. With `x: real`, `k(v) := v + x`, then in a pushed scope
  `x: real` again and `g(v) := v + 1000x`, `k(0) + g(0)` with
  `inputs: { x: 'real' }` at `x = 10` gives `10010`; the interpreter gives
  `x + 10000` (the outer `x`, which `k` reads, has no value). The compiled
  code passes one input per name; so does a call inside a function whose
  parameter is `x` (`u(x) := k(0) + g(0) + 100x`, CE-1502).
- `javascript`, `interval-js` and `glsl` (crafted): an expression that a host
  keeps after an Epsil program declares a constant of it again. With
  `const c = 1`, then `f = ce.box(['Function', ['Add', 'a', 'c'], 'a'])`, then
  a program with `const c = 10`, `Map` of `f` over `[1, 2]` gives `[11, 12]`,
  and `c + x` boxed with `f` gives `11` at `x = 1`; the interpreter gives
  `[2, 3]` and `2`. The compiler reads the value of a constant by its name.

- `plausible?` — `javascript`, `t: real`: a real-lane argument at a `real`
  parameter of a function, whose static type is `complex`.
  `function h(r: real) { if r > 0 { 1 } else { 2 } }` with
  `(t: real) => h(sqrt(t))` at `t = -4` gives `2`; the interpreter gives an
  `incompatible-type` error. A protocol member declines the same argument.
  CE-2104.
- `interval-js` (crafted): `y^x` over `y = [-1, 0]`,
  `x = [-1.5, -0.5]` gives the interval `[-∞, +∞]` with no mark, where the
  base 0 is a pole (`0^-1` is `~oo` in the interpreter). The enclosure holds
  every value; the neighbouring boxes are marked (`y = [0, 2]` with
  `x = [-1, -0.5]` is `partial`).
- `interval-js` (crafted), an operand that is the point `∞` or `-∞`:
  `x + y`, `x - y`, `x / y`, `x^y`, `Remainder(x, y)` and `LCM(x, y)` can
  give an interval with one `NaN` end, where an operand box holds a point
  with no value (`∞ − ∞`): `x = [-∞, -∞]` with `y = [-∞, ∞]` gives
  `x + y = [-∞, NaN]`, and `Remainder(x, y)` at `x = [-∞, -∞]`,
  `y = [-2, 0]` gives `[-∞, NaN]`. `Remainder(x, y)` at `x = [1, 2]`,
  `y = [∞, ∞]` gives `[1, 2]`, where the interpreter gives `NaN`. From a
  finite box no sub-expression reaches these.
- `interval-js` (crafted), `x`, `y` of a box with an infinite end:
  `IsMissing(x*y)` at `x = [∞, ∞]`, `y = [0, 0]` gives `'false'` (the kernel
  of `mul` gives `[0, 0]`); the interpreter gives `True` (`∞·0` is `NaN`).
- every target (crafted), `x: real`: a derivative or an
  integral whose body is reached through a user function, with a `compile`
  handler of `Sin` that returns `Cos(args[0])` and `g(u) = Sin(u)`:
  `D(g(x), x)` gives `cos(x)`, the closed form of the library's `Sin`. The
  program the handler describes, `D(Cos(x), x)`, gives `-sin(x)`. Written
  without the function, `D(Sin(x), x)` declines.
- `javascript` (crafted), `z: complex`:
  the complex `Cot` kernel loses precision near 0, off the pole: `Cot(z)` at
  `z = 1e-8 + 2e-8i` gives `1.8014e7 − 3.6029e7i`; the interpreter gives
  `2e7 − 4e7i` (relative error 8e-8 at `|z|` about 1e-5, 5e-12 at 1e-3,
  below 2e-15 from 0.03 up).
- `javascript`, `x`, `s: real`: the closed form of a
  definite integral is the difference of the antiderivative at its bounds in
  doubles, so its error is absolute (about one ulp of the larger term):
  `(1/(s√(2π)))·Integrate(e^(−Z²/(2s²)), Limits(Z, −∞, x))` at `s = 1` gives
  `7.0866e-16` at `x = −8` and `0` at `x = −9`; the interpreter gives
  `6.2210e-16` and `1.1286e-19`.
- `glsl`, `x: real`: a definite integral is its closed form, the difference
  of the antiderivative at its bounds in single floats, so its error is
  absolute: `Integrate(sin(t), Limits(t, 0, x))` is `1 − cos(x)`, which
  gives `0.0312545` at `x = 0.25` in SwiftShader (whose `cos` is off by
  about 2e-4); the interpreter gives `0.0310876`. An integral with no
  closed form declines (CE-1467).
- `glsl` (plausible?), `a: real`: where the closed form of a definite
  integral is `NaN`, at a bound where the integrand has an integrable
  singularity, the compiled code gives `NaN`:
  `Integrate(ln(t), Limits(t, a, 2))` at `a = 0`. The interpreter (and
  `javascript`, which runs the quadrature there) gives `−0.6137`
  (CE-1467).
- `javascript` (crafted), `x: real`: `Zeta(x)` at
  `x = -171.5` gives `Infinity` (the machine kernel overflows below about
  `-171`); the interpreter at the default precision gives `4.739e172`.
- `javascript` (crafted), `x: real` or `z: complex`: `Zeta` near its pole
  loses relative precision, about the square root of the machine epsilon
  divided by the distance to 1: at `1 + 10⁻¹²` the relative error is
  `8.9e-5`, at `1 + 10⁻⁹` it is `8.3e-8`.
- `javascript`, `interval-js` (crafted): a sum that overflows the double
  range is `Infinity` (on `interval-js`, once one end is `∞` the interval
  `add` rounds the other end to `∞` too), also inside `Mean`, which sums
  before it divides: at `L = [1e308, 1e308, 1e308]`, `Sum(L)` gives
  `Infinity` (`[∞, ∞]`) and `Mean(L)` gives `Infinity` (`[∞, ∞]`); the
  interpreter gives `3e308` and `1e308`.
- `javascript` (crafted): an intermediate product overflows
  or underflows where the value is finite. With `p`, `q: tuple<real, real>`,
  `Abs(p)` and `Distance(p, q)` are `Math.sqrt(x*x + y*y)`, which squares
  the coordinates: at `p = (3e200, 4e200)`, `q = (0, 0)` both give
  `Infinity`, and at `p = (3e-200, 4e-200)` both give `0`; the interpreter
  gives `5e200` and `5e-200`. `Norm` of a list, a point or a list of points
  squares its elements the same way: `Norm(L)` at `L = [1e-200, 1e-200]` is
  `0` (the interpreter gives `1.414e-200`) and at `[3e160, 4e160]` is
  `Infinity` (`5e160`). `Variance`, `StandardDeviation` and their
  population forms square the deviations the same way: `StandardDeviation(L)`
  at `L = [1e200, -1e200]` is `Infinity` (the interpreter gives
  `1.414e200`) and at `[-1e-200, 3e-200]` is `0` (`2.828e-200`); on
  `interval-js` (crafted) the first is `[∞, ∞]`, and `Variance(L)` at
  `[1e300, -1e300, 1e300]` is empty (an overflow of both terms of the
  corrected sum); neither contains the interpreter's value. With
  `x: real`, `\frac{2x}{3}` is
  `(2 * x) / 3`: at `x = 1e308` it gives `Infinity`; the interpreter gives
  `6.666666666666666e307`.
- `javascript` (crafted): `Range(0, 9999999999999/10^12)`
  has 11 elements (the count of a bound that is not an integer is read
  with a tolerance, as a double); the interpreter gives 10 (`0` to `9`).
- `glsl` (crafted), `x: real`, `y: real`: `Power(x, y)` with a
  negative `x` and a `y` that is not an integer gives `NaN` (`pow()` is
  undefined there in GLSL ES 3.00), also where the interpreter has a real
  value: at `x = -8`, `y = 2/3` the interpreter gives `4`. A single-float
  exponent cannot be read as a rational of odd denominator.
- `glsl` (crafted), `x: real`, `y: real`: `Hypot(x, y)` is
  `length(vec2(x, y))`, which squares its operands: `Hypot(1e20, 1e20)` gives
  `Infinity` and `Hypot(1e-25, 1e-25)` gives `0`.
- `glsl`, `z: complex`: `Zeta(z)` for Re z >= 0, `HurwitzZeta(z, a)` and
  `PolyGamma(n, z)` of an order n >= 1 are an Euler-Maclaurin sum in single
  floats, exact to about 1e-5 of the sum of the sizes of its terms
  (CE-1600). The error is absolute at that scale, not relative to the
  value. Next to the zero `1/2 + 21.022039i` of ζ (at the single float
  `21.02203941`), `Zeta(z)` gives `-6.4e-7 + 2.0e-7i`, where the
  interpreter gives `-5.6e-8 - 2.5e-7i`; at `1/2 - 25i` the relative error
  is `2.7e-4` (a value of `0.0149`). For Re z < 0 the terms grow as
  |a + N|^(1 - Re z), with N about 1.1(|z| + 32)/(2π):
  `HurwitzZeta(z, 0.25 + 0.5i)` at `z = -4 - 5i` gives `0.01500 - 0.01917i`,
  where the interpreter gives `0.01606 - 0.01961i`. `Zeta(z)` for Re z < 0
  takes the functional equation: from Re z = -4 to 0 and |Im z| <= 40, its
  error is at most `2.2e-5` of the larger of the value and 1.
- `glsl`, `z: complex`, `a: real`: `Zeta(z, a)` for `a < 0` adds the terms
  `|a + k|^(-z)` left of 0 to `HurwitzZeta(z, c)` at the first `c > 0`, or to
  `Zeta(z)` when `a` is an integer. As for `HurwitzZeta(z, a)` above, the
  error is about 1e-5 of the sum of the sizes of all these terms, not of the
  value, so it is large where the terms cancel: at `z = 1/2 + 25i`,
  `Zeta(z, -15/2)` is `0.1236 - 0.0224i` and the terms left of 0 have a
  size of about 5. It gives `NaN` for `a < -4200` (CE-1732). A complex `a`
  declines.
- `glsl` (crafted), `n: integer`, `z: complex`: `PolyGamma(n, z)` at the
  order `-1` gives `NaN` off the positive real axis (at `z = -2.5`, where
  the interpreter and the `javascript` target give `-0.0562 - 9.4248i`, the
  value of `LogGamma(z)`). On the real axis `PolyGamma(n, z)` and
  `HurwitzZeta(z, a)` give `NaN` where the real helper does (its terms
  cancel: `PolyGamma(2, -0.5)`), also under `mode: 'complex'` (CE-1600).
- `glsl`, `z: complex`: `LerchPhi(z, s, a)` gives `NaN` past the unit circle
  unless `a = 1` (`LerchPhi(1.5i, 2, 1/2)`), where `|ln z| < (|s| + 24)/1400`
  (`LerchPhi(0.999 + 0.001i, 2, 1/2)`), and where the sizes of its terms pass
  100 times the value, mostly for `Re s < 0`: `LerchPhi(z, -2, 1/2)` at
  `z = -0.9 + 0.3i`, a quarter of the unit disk for `s = -1`, `a = 1/2`, and
  half of it for `s = -5/2`
  (CE-1600). The interpreter gives a value at each of these points.
- `glsl`, `z: complex`: `PolyLog(s, z)` gives `NaN` where `|ln z| > 3.5` for
  an order `Re s > 1` that is not an integer, or an integer above 24
  (`PolyLog(5/2, -6 + 0.75i)`), where the sizes of its terms pass 100 times
  the value, and where a term overflows (`PolyLog(-20, -2 + 0.1i)`, where
  ζ(-20 - k) passes the largest float). The sizes count `1 + |Im s|` times
  in the expansion in `ln z`, so a large `|Im s|` gives `NaN` in more of the
  plane: 55 of the 289 points of a grid of step 0.75 on the square
  `-6 <= Re z, Im z <= 6` for `s = 4 + 10i`,
  none for `s = 1/2 + 3i`. An order next to an integer `m >= 1` gives `NaN`
  for `1/2 < |z|` and `|ln z| <= 3.5`, where the first term and the term
  `ζ(s - m + 1)` cancel: 158 of the 169 points of a grid of step 0.5 on
  the square `-3 <= Re z, Im z <= 3` for
  `s = 1.005`, 4 for `s = 1.02` (CE-1600). The interpreter gives a value at
  each of these points.
- `glsl` (plausible?), `x: real`: `HurwitzZeta(s, x)` of a negative order is
  off by more than single-float precision: `HurwitzZeta(-1.5, 1/2)` gives
  `0.0164797` where the interpreter gives `0.0164748` (`2.9e-4` relative),
  `HurwitzZeta(-1, 1/2)` gives `0.0416714` for `1/24`, and
  `HurwitzZeta(-2.5, 1/2)` gives `-0.0070074` for `-0.0070113`; `LerchPhi(1, s,
  a)` gives the same values (`_gpu_ir_hurwitz_zeta`, found by CE-1600).
- `glsl` (crafted), `x: real`: `PolyLog(-20, x)` is `1.9e-4` off at `x = -2`
  (`105957176` where the interpreter gives `105977187`), the real helper
  `_gpu_ir_poly_log` (found by CE-1600).
- `glsl` (crafted), `x: real`, `y: real`: `GCD(x, y)` and `LCM(x, y)` at
  two integers of which one is 2^31 or more give `NaN` (the shader computes
  the divisor of two integers on `int`s): at `x = 2^31`, `y = 3` the
  interpreter gives `1` and `6442450944`.
- `plausible?` — `glsl`, `x: real`, `y: real`: `GCD(x, y)` and `LCM(x, y)`
  of two operands with no common divisor above 1e-6 of the larger one. The
  interpreter's value is then the remainder at which its loop ends, and it
  changes with the last bit of an operand; the shader computes the
  remainders in single floats and can end on another one. At the single
  floats `x = 1.715306043624878`, `y = 8.980745315551758`, `GCD(x, y)` gives
  `5.6028e-5` and `LCM(x, y)` gives `274945.1` (SwiftShader); the
  interpreter gives `1.5497e-5` and `994032.4`. Operands that hold integers,
  and operands with a common divisor far above that bound (`GCD(7.5, 2)`),
  give the interpreter's value.
- `glsl` (crafted): a `Which` of 126 clauses or more compiles
  to a shader that WebGL 2 refuses ("Expression too complex"; 124 clauses
  pass), where the interpreter has the value.
- `glsl` (crafted): a user function with a list parameter of
  a stated length of 90,001 and no `storage` compiles to an array parameter
  that WebGL 2 refuses ("Size of declared private variable exceeds
  implementation-defined limit"). With `storage` the parameter is a
  `sampler2D` and the shader is valid.
- `javascript` (crafted), `x: real`, `k(v) := v + x` defined at the top
  level, compiled with `inputs: { x: 'real' }` in a user scope that declares
  `x` again (`ce.pushScope(); ce.declare('x', 'real')`): the code passes the
  input `x` to `k`, whose body reads the global `x`, which has no value.
  `Add(x, k(1))` gives 21 at x = 10, where the interpreter gives `x + 11`
  (and `Add(x, Sum(k(1), Limits(x, 1, 3)))` 43, where it gives `3x + 13`).
  Without `inputs`, the compilation declines.
- `plausible?` — `javascript`, `s: array<real>`, `a: array<integer<0..255>>`,
  `n: integer`: the `NaN` of a remainder whose dividend is past 2^53 is not
  followed through a cell of an array, a field of an object or a function
  of the host. `do { s[1] = (1103515245 * n) % 256; a[1] = floor(s[1]); a[1] }`
  at `n = 900000001` stores and gives 0; the interpreter gives 109.
- `plausible?` — `javascript`, `s: integer`, `r` a recursive function of
  depth `i` (`r(i) := Which(i <= 0, 0, True, r(i - 1) + s)`): a
  `Comprehension` computes every element, where the interpreter computes
  only the elements read. `At(Comprehension(r(i), Element(i, Range(0,
  100000))), 2)` at `s = 2` throws a `RangeError` (the recursion of the
  last elements overflows the stack); the interpreter gives `2`.
- `plausible?` — `glsl`, `mode: 'complex'`, `x: real`:
  `Power(x, 0.2)` at `x = -8` gives the principal value `1.226 + 0.891i`;
  the interpreter and the `javascript` target give the real root `-1.5157`.
- `plausible?` — `javascript` and `glsl`, `x: real`,
  `y: real`: `Floor(x/5 + y/10)` at `x = 24`, `y = -98` gives `-6`: each
  quotient is rounded, and their sum falls just under `-5`. The interpreter
  gives `-5`. A single quotient is exact (`Floor(x/49)`); a sum of two is
  wrong at about one integer point in 10,000, and
  `Floor(j/3 + n + 1/3)` at about one in 20 (`j = -46`, `n = -16` gives
  `-32`, the interpreter `-31`).
- `javascript` and `glsl` (crafted), `x: real`:
  `Sum(1, Limits(k, 1, Sqrt(x)^2))` at `x = 3` gives `2`: the bound is
  floored, and doubles compute `Sqrt(3)^2` just under 3. The interpreter
  gives `3`.
- `javascript` (crafted), `n: integer`: a jump function
  (`Floor`, `Ceil`, `Round`, `Sign`, a comparison) of an exact rational
  constant that no double holds takes the jump of the nearest double:
  `Floor(n + (25! − 1)/24!)` at `n = 1` gives `26`; the interpreter gives
  `25`.
- `plausible?` — `javascript`, `s: real`, `P: real`: a
  comparison of a computed value that is zero in exact arithmetic follows
  its rounding: `If(Sin(2πs/P) > 0, 1, 0)` at `s = 2`, `P = −2` gives `1`
  (the sine is `2.449e-16` in doubles); the interpreter gives `0`.
- `plausible?` — `javascript`, `L: list<real>`, `a: real`: an order of keys
  is the order of their doubles (`ArgMin`, `ArgMax`, `MinBy`, `MaxBy`,
  `Ordering` and `Sort` by a key). Keys that are equal in exact arithmetic
  can round to two doubles: `ArgMin(L, t ↦ |t − a|)` at `L = [0.5, 0.1]`,
  `a = 0.3` gives `2`, and `MinBy` gives `0.1` (the keys are `0.2` and
  `0.19999999999999998`); the interpreter computes with the decimals and
  gives the first of the two equal keys, `1` and `0.5`. Keys that differ can
  have one double: `ArgMax(L, Tanh)` at `L = [20, 30]` gives `1` (both keys
  are the double `1`); the interpreter gives `2`.
- `javascript` and `glsl` (crafted), `L: list<real>`: a value computed from
  the `0` of `ArgMax` and `ArgMin`, or from the `NaN` of `MaxBy` and `MinBy`,
  where the interpreter leaves them unevaluated (no element, a `NaN` key):
  `IsMissing(MaxBy(L, t ↦ −t) + 1)` at `L = []` gives `true`; the interpreter
  gives `False`. A discharge of `MaxBy` or `MinBy` itself declines.
- `glsl` (crafted), `x: real`, `y: real`: `Arctan2(y, x)` with
  an operand that is a zero computed as `-0` (`Arctan2(Negate(0·x), y)`) is
  off by π in the software renderer, and has the other sign on a GPU for
  `x = -0`. The complex lane compares its parts with 0 first.
- `javascript` and `glsl` (crafted), `x: real`: `Log(x, b)` with
  a base other than 2 and 10 is `Ln(x)/Ln(b)`: `Ceil(Log(x, 5))` at `x = 125`
  gives `4`; the interpreter gives `3`.
- `plausible?` — `javascript`, `k: integer`:
  `Comprehension(2k, Element(k, Range(1, k)))`, whose index shadows a name
  that its own range reads, gives `[2, 4, 6]` at `k = 3`; the interpreter
  leaves the form unevaluated.
- `javascript` (crafted), `D: list<real>`:
  `WithRandomSeed(1, Tuple(Length(Map(Function(Random(), z), D)), Random()))`
  at `D = [1, 2, 3]` gives `[3, 0.4613875814927787]`; the interpreter gives
  `(3, 0.9834569781146947)`. Its `Map` is a lazy view and `Length` draws
  nothing, where the compiled `Map` builds every element. The result carries
  the warning `seeded-draw-order`. An inline comprehension of draws declines.
- `javascript` (crafted: the host changes a setting after the compilation),
  `hostSum` a function of the host: the code passes `hostSum(1..6)` a `List`
  when `ce.maxCollectionSize` was at least 6 at the compilation; the
  interpreter reads the setting at the call, and passes the `Range` when it
  is then below 6 ("Functions of the host").
- `javascript` (crafted: an argument of a function of the host assigns a
  variable that an earlier lazy argument reads), `t: real`, `host2` a
  function of the host: the Epsil callback
  `(t: real) => do { let u = 0; host2(map(x => x + u, [1, 2, 3]), do { u = 2; 1 }) }`
  passes `List(1, 2, 3)`; the interpreter lists the `Map` after it evaluated
  all the arguments, and passes `List(3, 4, 5)` ("Functions of the host").
- `javascript` (crafted: an expression boxed with no binding, then a
  variable of the same name declared in an inner scope): with `g = 2`,
  `expr = ce.box(['Add', 'g', 1], { form: 'raw' })` compiled, then
  `ce.pushScope()` and a new `g = 10`: `run()` gives `3`, with the option
  `references` or without it; the interpreter binds the name where it
  evaluates and gives `11`. An expression in canonical form reads the
  definition it was boxed with, and both give the same value. CE-1988.
- `javascript` (crafted: a function of the host that assigns a variable
  which the code then reads), `t: real`, `setSpeed` a function of the host
  that assigns the variable `speed` of the engine: the code reads `speed`
  when it is compiled (or, with the option `references`, once before each
  run), not after the call. With `let speed: real = 2`,
  `(t: real) => do { let a = setSpeed(t); a + speed }` at `t = 7`, where
  `setSpeed` returns 0, gives `2`; the interpreter gives `7`. A variable
  that the code itself assigns is read again after each call of the host
  ("Variables that a function assigns").
- `javascript` (crafted: a view with an effect held in a local, then given
  to a function of the host beside another effect), `tick` and `hostPair`
  functions of the host:
  `Block(Assign(s, Map(x ↦ tick(x), [1, 2, 3])), hostPair(s, tick(0)))`
  calls `tick` with 1, 2, 3 at the assignment, then with 0; the interpreter
  keeps `s` as a view and calls `tick` with 0 first, then lists `s`
  ("Functions of the host").
- `plausible?` — `javascript`, `t: real`, `L: list<integer>`, `show` a
  function of the host,
  `type Q = record{kind: string, xs: list<integer>}` with the constructor
  function `function Q(kind: string, xs: list<integer>) -> Q`:
  `show(Q("c", Filter(L, x ↦ x > t)))`, where the `Filter` keeps more than
  `ce.maxCollectionSize` elements (10,000 by default), passes the record
  with the `List` of the kept elements; the interpreter keeps the `Filter`
  in the field `xs` ("Functions of the host").
- `javascript` (crafted), `D: list<real>`: the root `Tuple` is
  recognised by node identity, so one node `t = Tuple(D, a)`, made with
  `ce.function()`, that is both the root result and an operand in the block
  (`Block(Declare(a, real, 1), Assign(a, Length(t)), t)`) reads `Length(t)` as
  the length of its first element: at `D = [1, 2, 3]` it gives `[[1, 2, 3], 3]`
  where a tuple of two elements has length 2. `ce.box()` of JSON never shares
  nodes.
- `javascript` and `interval-js` (crafted), `x: real`:
  `Block(Declare(s, 'unknown', x), Declare(t, 'real', Add(s, 1)))`, whose
  static type is `nothing`, gives `3` at `x = 2` (the point `[3, 3]` on
  `interval-js`); the interpreter gives `Nothing`.
- `interval-js` (crafted), `x: real`, `n: integer`:
  `Sum(If(x > 1, Ln(k + x), If(x > 1, Ln(x - 1), Arccos(x))), Limits(k, 1, n))`
  over `x = [0.5, 1.5]`, `n = 2` gives
  `{ kind: 'partial', value: [0, 2.2999605196919664], domainClipped: 'both' }`:
  the inner `If` is not narrowed to `x ≤ 1`, so `Ln(x - 1)` and `Arccos(x)`
  are each read over the whole box. Every point of the box has a value, so
  the exact answer is an `interval` result, not a `partial` one.
- `javascript`, `seven` and `tenth` assigned `7/10` and `1/10` with no
  declared type: `x + Mod(seven, tenth)` compiles to
  `_.x + 0.09999999999999992`, the remainder of the doubles `0.7` and `0.1`.
  The interpreter gives `x`.
- `javascript`, `complex` mode, `t` with no declared type: `-1/(t·ln t)`,
  `1/(t·ln(t)^2)` and `sin(ln t)/t` at `t = ±Infinity` give `NaN`. The
  interpreter gives `0`.
- `javascript`, `complex` mode, `t` with no declared type: `ln(t)^1.6` at
  `t = 0` gives `NaN` (the complex power of `-Infinity`). The interpreter
  gives `+Infinity`.
- `javascript`, `x: real`, `z: complex`: `x·z` at `x = +Infinity`, `z = 1`
  gives `{ re: Infinity, im: NaN }`. The interpreter gives `+Infinity`.
- `javascript`, `L: list<real>`: the simplified form of `Sqrt(L - L) + 1` at
  `L = [-1, 0, 2]` gives `[NaN, 1, 1]`. `simplify()` takes the zero out of the
  root and gives `0·Sqrt(L) + 1`, so the code computes `0 * Math.sqrt(-1)`. The
  interpreter, and the compiled form that is not simplified, give `[1, 1, 1]`.
- `plausible?` — `javascript`, `n: integer`: in
  `function g(n: integer) { sum(map((x) => sum([random() for j in 1..2]), 1..n)) }`,
  `WithRandomSeed(7, (g(m), random()))` at `m = 2` gives `[1.2722…, 0.2160…]`;
  the interpreter gives `(0.5609…, 0.2415…)`. The interpreter evaluates the
  comprehension in the function literal as one instance, so the two calls read
  one draw set (`docs/RANDOMNESS-MODEL.md` §6, "One instance, one draw set");
  the compiled code draws at each call.
- `plausible?` — `javascript`, `Z: complex`, `x: real`: the
  entry check copies the inputs object with its own properties when it
  converts a value, so an inherited input or a getter of a class instance is
  lost. `Z + x` with the inputs `Object.create({ Z: 1.5, x: 2 })` gives
  `NaN`; the interpreter gives `3.5`. `If(B, 2Z, 3)` with `B: true` on the
  prototype and `Z: 3` gives `3`, not `6`.
- `javascript`: in a loop with an outer `a = 100`, `function f() { a }` and
  `let (a, b) = (k, f())`, the compiled `b` is `k`; the interpreter gives
  `b = 100` (was CE-756).
- `javascript` (crafted): a node shared by both arms of an
  `If`, nested: `e_k = If(x > k, e_(k-1) + 1, 2·e_(k-1))` over `Sin(x)` is
  copied into each arm, so the code doubles with each level (930,611
  characters at depth 12); past 50,000 nodes the compilation declines
  (CE-1199).
- `javascript` (crafted): a root function literal whose
  untyped parameter is read as a number by its type (`unknown`) but whose
  body threads a list there: `w ↦ Sum(List(w))` applied to `[3, 1, 2]`
  gives the string `"03,1,2"`; the interpreter gives `[3, 1, 2]`.
- `javascript` (crafted): a `Range` whose exact rational
  bound is within about 10^-12 of an integer is counted on the double of the
  bound: `Length(Range(0, 9999999999999/1000000000000, 1))` gives 11, where
  `evaluate()` gives 10 (and `N()` 11); `Sum`, `Max`, `At(…, -1)` and the
  list operators (`Last`, `Mean`, `Reverse`, `Take`, ...) of it likewise.
- `plausible?` — `javascript`, `y: real`, `g(t) := t^{100} e^{-t}`:
  `\int_0^y g(x)\,dx` at `y = 1500` gives `NaN` (the quadrature meets
  `∞·0` in the integrand, and the log-space form of a sample is not
  taken through a call of a user function); the interpreter's
  `evaluate().N()` gives about `100!`, and its `.N()` also gives `NaN`.
  With the integrand written inline, the fallback gives the value.
- `plausible?` — `interval-js`, `x: real` over the interval `[-1, 1]`:
  `Block(Declare(t, real, 0), If(x > 0, Assign(t, 2x), Assign(t, -1)), t)`
  gives the interval `[-1, -1]` (where the condition is undecided the code
  evaluates both arms in turn, each arm writes the local, and the local
  keeps the value of the second arm); the interpreter gives `1` at
  `x = 0.5`.
- `interval-js` (crafted: a box of width 10⁻⁶ across the edge of the
  domain), `x: real` over `[-1.0000005, -0.9999995]`: `Arcsec(x)` gives a
  lower end of `3.1405926537980786`, and the interpreter gives
  `3.14059265379812650` at `x = -1.0000005`, below it by about 5·10⁻¹⁴.
  `Arccsc(x)` and `Arcoth(x)` miss the value at the same point in the same
  way. The kernels `_IA.asec`, `_IA.acsc` and `_IA.acoth` take one outward
  step for the rounding of `1/x`, and the derivative there is about 1,000.
- `interval-js` (crafted: a point box at `x = 10¹⁰` or beyond), `x: real`:
  `Power(x, Rational(5, 6))` over the point box at `x = 10¹⁰`. The exponent
  has two readings, which differ there by about 3·10⁻¹⁵ relative: the
  rational 5/6, which the interpreter takes at the default precision
  (`215443469.00318837`), and the double nearest to it, which the
  interpreter takes at machine precision (`215443469.003189`). The code
  encloses the root then the power and misses the second. The same holds for every exponent whose
  denominator is even and not a power of 2 (`7/6` at `x = 10¹⁰⁰`). An odd
  denominator (`_IA.powRational`) and a power of 2 (the double is exact)
  contain both.
- `javascript`, `interval-js` (crafted: a base near 10⁻²⁰⁰), `x: real`,
  `y: real`: `Power(x, y)` at `x = 10⁻²⁰⁰`, `y = 0.2`. The exponent is known
  at run time, as a double. At the default precision the interpreter reads
  it as the decimal `1/5` and gives `1e-40`; the code computes the power of
  the double (`9.999999999999948e-41`, about 5·10⁻¹⁵ below), and
  `interval-js` encloses that number (`[9.999999999999946e-41,
  9.99999999999995e-41]`). At machine
  precision the interpreter gives the code's number.
- `javascript` (crafted: a boolean mask over a base that draws), `A:
  list<real>`: a mask or a base of a mask with an effect declines, except
  through a parameter: with `sel(u, c) = At(u, u > c)`,
  `WithRandomSeed(3, sel(Map(k ↦ k + Random(), A), 2.5))` at
  `A = [1, 2, 3, 4, 5]` gives `[3.7936…, 4.0769…, 5.7640…]`, and the
  interpreter gives `[3.3489…, 4.6413…, 5.1639…]`: the interpreter reads the
  lazy `Map` at the kept positions only, and the code builds the whole list
  first.
- `glsl` (crafted: a negative operand beside a large one), `x: real`,
  `y: real`: `Beta(x, y)` takes the logarithm of Γ only when both operands
  are positive; otherwise it divides Γ values, which overflow single
  precision: `Beta(-0.5, 35.2)` is `-Infinity` and `Beta(-0.5, 40)` is
  `NaN`, where the interpreter gives `-20.8068` and `-22.2090`.
- `javascript` (crafted: an element of a list read twice that fails after
  the element that decides), `L`, `M: list<real>`: `TakeWhile` of numbers
  or booleans reads its list once and stops at the first element that fails
  its predicate, as the interpreter does, but `TakeWhile` of other elements
  (points, strings, lists) reads its list twice, so a `Map` whose callback
  can fail is made first:
  `TakeWhile(Map(a ↦ Tuple(AssertPresent(At(M, a)), 1), L), b ↦ First(b) < 1)`
  at `L = [1, 2, 5]`, `M = [0, 3]` throws `expected-present`; the
  interpreter gives `[(0, 1)]`.
- `javascript` (crafted: compiled code run inside a random frame of the
  interpreter): a compiled `parallel for` (whose program has no draw)
  consumes no draw index of the frame, where the interpreted loop consumes
  one (`docs/RANDOMNESS-MODEL.md`, "Pass frames of a parallel loop"), so a
  later draw of the interpreter in that frame differs.
- `javascript` (crafted: a count that is NaN), `x: real`:
  `Linspace(0, 1, x)` at `x = NaN` (or `Linspace(0, 1, NaN)`) gives the 50
  elements of the default count; the interpreter leaves it unevaluated.
  CE-1531.
- `javascript` (crafted), `A: matrix<real^2x2>`: `RowReduce(A)` at
  `A = [[1e11, 1], [1, 0]]` gives `[[1, 0], [0, 0]]`: the second pivot,
  `-1e-11`, is under the tolerance `1e-10` of the numeric row reduction.
  The interpreter reduces an exact matrix in rationals and gives
  `[[1, 0], [0, 1]]`. For the same reason `MatrixRank(A)` gives 1, where the
  interpreter gives 2.
- `javascript` (crafted), `A: matrix<real>`: `LUDecomposition(A)` at
  `A = [[3, 1, 3], [-1, 1, 2], [-2, -2, -4]]` exchanges the last two rows, as
  the interpreter's `.N()` does: the two candidates for the second pivot are
  equal in rationals and differ by rounding in doubles. `evaluate()` exchanges
  no row. Both triples satisfy `P·A = L·U`. `QRDecomposition` of a matrix
  whose rank is below its number of rows differs from `evaluate()` in the same
  way.
- `javascript` (crafted), `H: matrix<real^11x11>`: `Inverse(H)` of the
  Hilbert matrix of order 11 (`H[i][j] = 1/(i + j - 1)`) gives a matrix of
  NaN: its elimination in doubles is not told apart from that of a
  singular matrix. The interpreter gives the exact inverse (`121` at
  `(1, 1)`).
- `javascript` (crafted), `P: list<list<real^2>>`: `Diagonal(P)` at
  `P = []` gives `[]`; the interpreter leaves `Diagonal(List())`
  unevaluated.
- `glsl` (crafted: the hue of a grey or a near-grey), `x: real`: in single
  floats the chroma of a grey through OKLCh is rounding error, and its hue
  is arbitrary: `ColorToColorspace(Rgb(x, x, x), "oklch")` at `x = 0.5` has
  the hue 18.43 (of a chroma of 9.4·10⁻⁸), where the interpreter gives
  89.876 (of a chroma of 2.2·10⁻⁸). `AsHsv`, `AsHsl` and `ColorToColorspace` to `hsv` or `hsl` read
  a colour whose sRGB channels differ by at most 1e-6 as grey (the
  interpreter: 1e-9): `ColorToColorspace(Rgb(0.5, 0.5, 0.5000005), "hsv")`
  is `(0, 0, 0.5000006)`, where the interpreter gives `(240, 1.0·10⁻⁶, 0.5000005)`.
- `javascript`, `s: string`: the elements of a list of strings that is the
  result (`Characters(s)`, `Reverse(["a", s])`) are JavaScript strings,
  where the interpreter's are character or string values (CE-1548).
- `javascript` (plausible), `L: list<string>`, `i: integer`, `n: integer`:
  a read of a list of strings that can be out of range (`At`, `First`,
  `Last` of an index that is not a constant in range of a constant length)
  can supply the result, a discharge, a text search needle, interpolation,
  `StringCompare` or a map consumed as described above. Other uses
  still decline, including `ToUpperCase(At(L, i))`, `At(L, i) == "a"`,
  `Length(First(L))`, `StringJoin([At(L, 1), "x"])`, `[First(L), Last(L)]`,
  `Map(k -> At(L, k), Range(1, n))`, and a user function that is not
  inlined whose value is such a read. The remedy is the discharge:
  `ToUpperCase(Coalesce(At(L, i), ""))`, inside the function for a call.
  CE-1556.
- `javascript` (plausible), `s: string`, `L: list<string>`: `Max(L)`
  declines; so does `Find` of a
  list of strings, and `Reduce` or `Fold` of `String` over `Characters(s)`
  (the reductions read real numbers only). `Sort(L)`, `Unique(L)` and
  `Less(s, "b")` compile (CE-1574); an order of a character and a string
  (`Map(c -> c < "b", Characters(s))`), a chain of three or more strings
  (`Less(s, t, "z")`) and `Sort` of a list of characters and strings
  decline, as the compiled code holds both as strings and the static type
  picks the order.
- `javascript` (crafted), `L: list<string>`, `i: integer`, `j: integer`:
  `Coalesce(At(L, i), At(L, j))` declines (its second read can be absent);
  `Equal(L, "a")` of an input or a list of run-time length declines (an
  element-wise operation on a list of strings), while `Equal(["a", s], "a")`
  compiles through the passes and declines with `constantFold: false`.
- `javascript` (crafted), `L: list<string>`, `b: boolean`: a list of strings
  built inside a function can pass through a branch, loop or helper
  result. Forwarding an input list or a record field directly can expose
  unnormalized host text and declines (`If(b, L, ["x"])`, `L`). A list of
  lists of strings (`Chunk(L, 2)`) also declines.
- `javascript` (crafted), `f: string`: `ColorToString(c, f)` of a format that
  is not a string literal declines, as the other colour operators read a
  space, a gamut or a palette as a literal.
- `javascript` and `glsl` (crafted), `x: real`: an operator whose value
  depends on the head of its operand declines a colour that can be of
  several spaces at run time: `GamutMap(If(x > 0, Rgb(x, 0, 0), Oklch(0.5,
  0.1, 3)))` declines ("a colour that can be of several spaces at run
  time"); the interpreter gives `Rgb(0.5, 0, 0)` at `x = 0.5`, and maps an
  OKLCh colour and an sRGB colour with two algorithms. `AsHsv`, `AsHsl` and
  `ColorToString` of it decline too (the interpreter gives `Hsv(0, 1, 0.5)`,
  `Hsl(0, 1, 0.25)` and `"#800000"`), and so do its field `hex` and
  `ColorUpdate(…, {l: 0.8})`, which keeps the chroma and the hue of the arm
  taken (the interpreter gives `Oklch(0.8, 0.1541…, 29.23…)`). A
  `ColorUpdate` that replaces `l`, `c` and `h` compiles. The remedy is an
  explicit conversion, whose head is known: `GamutMap(AsRgb(If(…)))` gives
  `Rgb(0.5, 0, 0)` at `x = 0.5`, as the interpreter does.
- `javascript` and `glsl` (plausible: a tint that the host assigns, then
  `tint.hex`), `tint: color`: the same operators decline a colour input,
  whose head the host chooses, and a parameter that holds one: `AsHsv`,
  `AsHsl`, `ColorToString`, `GamutMap`, the field `hex` (JavaScript) and an
  argument of a function of the host (JavaScript). `Field(tint, "hex")`
  declines, where the interpreter gives `"#400080"` for the value
  `Hsv(270, 1, 0.5)`; `AsHsv(tint)` declines, where the interpreter gives
  `Hsv(270, 1, 0)` for the value `Hsv(270, 1, 0)` (the sRGB form of that
  colour is black, `Hsv(0, 0, 0)`). The remedy is `AsRgb(tint)`:
  `Field(AsRgb(tint), "hex")` gives `"#400080"`, and
  `GamutMap(AsRgb(tint))` and a call of the host with `AsRgb(tint)` compile.
- `javascript` and `glsl` (crafted), `n: integer`: a recursive function with a
  colour result declines, as the space of the recursive call is not known
  while the body is lowered: with `function rec(n: integer) -> color { if
  n <= 0 { rgb(0.5, 0, 0) } else { colorMix(rec(n - 1), oklch(0.5, 0.1,
  30)) } }`, `rec(n)` declines; the interpreter gives
  `Oklch(0.4689…, 0.1135…, 29.81…)` at `n = 2`.
- `javascript` and `glsl` (crafted), `x: real`: an `If` of two tuples or
  records whose colour fields have two spaces declines ("arms of two
  types"): `If(x > 0, Tuple(Rgb(x, 0, 0), 0), Tuple(Hsv(120, 1, 1), 0))`; the
  interpreter gives `(Rgb(0.5, 0, 0), 0)` at `x = 0.5`. A list of colours of
  two spaces converts each element to OKLCh; a tuple and a record do not.
- `javascript` (crafted), `x: real`, `type P = tuple<c: color, w: real>`,
  `function mk(x: real) -> P { P(rgb(x, 0, 0), 1) }`: a read of a record
  field declared `color`, whose type states no space, declines:
  `Field(Field(mk(x), "c"), "r")` declines ("a colour whose space is not
  known"); the interpreter gives `0.5` at `x = 0.5`. `Field(mk(x), "c")` as
  the result compiles.
- `javascript` (crafted), `x: real`, `function f(t: real) -> color { rgb(t,
  0, 0, 0.9999999995) }`: the alpha of a colour read back from an object (the
  result of a call, an element of a list, a field of a record) is the alpha
  of the object, 1 for an alpha within 1e-9 of 1 or not finite:
  `Field(f(x), "alpha")` gives `1`; the interpreter's field `alpha`,
  `ColorMatches` and `==` read the operand as written, `0.9999999995`.
- `javascript` (crafted), `mode: 'complex'`, `x: real`: a field that is a
  channel as written (`r` of an `Rgb` colour, `h` of an `Oklch` colour)
  declines when the channel is computed from a real part, or when the
  constructor is not in sight (a colour of a call, of an `If`, of a list),
  since the interpreter's field is the complex operand:
  `Field(Rgb(Sqrt(x), 0, 0), "r")` declines, where the interpreter gives
  `0.5i` at `x = -0.25`, and `Field(If(x > 0, Rgb(x, 0, 0), Rgb(0, x, 0)),
  "r")` declines, where it gives `0.5` at `x = 0.5`.
- `javascript` and `glsl` (crafted), `x: real`, `d: dictionary<real>`:
  `ColorUpdate(Rgb(x, 0, 0), d)` of an operand that is not a dictionary
  literal declines (the keys are read when the code is compiled); the
  interpreter gives `Rgb(0.2, 0, 0)` at `x = 0.5`, `d = {r: 0.2}`.
- `javascript` and `glsl` (crafted), `x: real`, `function g(c: color) ->
  color { c }`: `ColorToColorspace` of a colour whose alpha is not known
  when the code is compiled declines, since the interpreter's tuple has a
  fourth element, the alpha, when the colour is not opaque:
  `ColorToColorspace(g(Rgb(x, 0, 0)), "rgb")` declines ("whose alpha is
  known at run time only"), where the interpreter gives `(0.5, 0, 0)` at
  `x = 0.5`; so does `ColorToColorspace(tint, "rgb")` of a colour input.
- `javascript` (crafted), `px: array<color>`, `i: integer`, `x: real`: a
  store in a `color` cell of a colour that can be of several spaces at run
  time declines:
  `px[i] = if x > 0 { rgb(x, 0, 0) } else { hsl(120, 1, 0.5) }`; the
  interpreter stores the bytes 0, 255, 0, 255 at `x = 0`. With
  `asRgb(hsl(120, 1, 0.5))` in the arm it compiles and stores those bytes.
- `javascript` (crafted), `px: array<color>`, `n: integer`: `px[1..n]`,
  `At` of `px` with a list of indexes, and `listFrom(px)` decline ("it
  compiles for cells of one number"); the interpreter gives the list of the
  colours. A loop over the indexes compiles.
- `javascript` (plausible: Tycho's raster; a cost, not a value),
  `px: array<color>`: the test of a cell against a constant colour is a test
  of its four bytes only where the cell is read in the function of the
  test. A cell that a user function returns
  (`function get(x, y) -> color { px[…] }`, which the code does not inline)
  is a colour object, and `get(x, y) == live` is four tests within `1e-6`.
  A Game of Life step of 1024 × 1024 cells written that way takes 1.13 to
  1.21 times the step on tuples of four bytes
  (`scripts/repros/2026-11-28-ce1952-life-color-raster.mts`).
- `javascript` (crafted), `x: real`, `probe` a function of the host of the
  signature `(any) -> real`: an argument that is a colour that can be of
  several spaces at run time, or a list of colours, declines:
  `probe(If(x > 0, Rgb(x, 0, 0), Hsv(10, 0.5, 0.5)))` and
  `probe([Rgb(x, 0, 0), Rgb(0, x, 0)])` decline; the interpreter passes
  `Rgb(0.5, 0, 0)` and the list at `x = 0.5`. `probe(AsRgb(If(…)))`
  compiles.
- `javascript` and `glsl` (crafted), `L: list<color>`: a list of colours as
  an input declines ("the input L of type list<color>"): `Length(L)`
  declines; the interpreter gives the length.
- `javascript` (plausible: Tycho's raster pass; a cost, not a value),
  `px: array<Pixel>`, `n: integer`, `t: real`, `tint: color`: the conversion
  of a colour input that an operator needs is moved out of a loop only when
  the operator is in the body of the loop. Through a user function that is
  not inlined it runs at each call: with
  `function shade(c: color, t: real) -> color { colorMix(c, tint, t) }`, a
  pass of 64,000 cells `px[x] = toPixel(shade(cell, t))` takes about
  11 ms, and 8 ms with `colorMix(cell, tint, t)` written in the loop (one
  machine). The values are the interpreter's.
- `javascript` (crafted), `t: real`, with `hostApply` declared
  `keeps: false` and `hostKeep` keeping its function value: a function
  that the function value makes while the host applies it, kept after the
  call, reads the record of the next run.
  `(t: real) => do { let k = t; hostApply((x: real) => hostKeep((y: real) => y + k)) }`
  run at `t = 2` and then at `t = 7`, with each kept function applied to 0
  after the second run, gives `7, 7`; the interpreter gives `2, 7`. The
  declaration `keeps: false` also says that no such function is applied
  after the operator returned. CE-1988.

- `plausible?` — `javascript`, `x: real`, `y: real`, `z: real`:
  `List(List(x, y), List(z))` as the result declines ("elements of two
  types"); the interpreter gives `[[x, y], [z]]`.
- `plausible?` — `javascript`, `P: list<tuple<real, real>>`: `Chunk(P, 2)`
  declines ("Chunk of a list of other than numbers or booleans"); the
  interpreter gives the rows of points. Of a list of complex numbers or of
  colours it declines too (crafted).
- `plausible?` — `javascript`, `x: real`: `ListFrom` of a tuple,
  `Reverse(ListFrom((x, 2)))`, declines ("`ListFrom` of other than one
  list"); the interpreter gives `[2, 3]` at `x = 3`. `Sum` and `Max` of
  `ListFrom((x, 2))` decline the same way. `Length((x, 2))` compiles.
- `plausible?` — `javascript`, a prepared Document revision with the row
  `g = Q + 1` or the function row `f(x) = x + Q`, and no declaration of `Q`:
  the interpreter fallback of a declined compilation substitutes a run
  argument for a free name into the expression only, so `run({ Q: 4 })` of
  `Expand(g)` or `Expand(f(2))` gives `null`, where the compiled `g` gives
  `5` and the compiled `f(2)` gives `6`. The remedy is to declare `Q` as an
  input of the imports (`input('Q', 'real')`): the fallback then gives `5`
  and `6` (CE-1666).
- `plausible?` — every target: a matrix at a parameter of no stated type,
  `g := A ↦ A^2` with `g([[1, 2], [3, 4]])`, declines ("a list argument of g
  that is not a flat list"); the interpreter binds the matrix whole and
  gives `[[7, 10], [15, 22]]`.
- `plausible?` — every target: a `Which` mapped over a list with a
  condition on a scalar parameter,
  `f := (a, b, c) ↦ Which(a > 0, b, c > 0, 1, True, 0)` with
  `f([1, -2, 3], 7, 5)`, declines (on JavaScript, "a list where a scalar is
  required"); the interpreter gives `[7, 1, 7]`.
- `plausible?` — every target: lists of run-time lengths at two parameters
  of no stated type, one of them read only in an arm of a conditional,
  `p := (a, b) ↦ If(a > 0, b, 0)` with `L, M: list<real>`, `p(L, M)`
  declines ("whose lengths are not settled equal"); the interpreter gives
  `[7, 0, 9]` for `L = [1, -2, 3]` and `M = [7, 8, 9]`, and `[0, 0, 0]` for
  `L = [-1, -2, -3]` and `M = [7, 8]` (it compares the lengths only where
  an element selects the arm). Inputs declared `list<real^3>` compile.
- every target (crafted): a body with an effect at a parameter of no stated
  type, `g := (x: broadcastable<real>) ↦ x + Random()` and
  `f := t ↦ If(t > 0, g(t), 0)` (or `t ↦ g(t)`), `f(L)` declines; the
  interpreter draws for each element of `L`.
- JavaScript and GLSL (crafted): a `Which` whose first condition is `True`,
  `f := t ↦ Which(True, 0.5, t > 0, t)` with a list `L`, declines (on
  JavaScript, "a list where a scalar is required"); the interpreter and
  `interval-js` give `0.5`.
- every target (crafted): a body that builds a list of a list parameter,
  `f := t ↦ [t, t]` with `f([1, -2, 3])`, declines; the interpreter gives
  `[[1, -2, 3], [1, -2, 3]]`.
- every target (crafted): a recursion with a list argument,
  `r := (t, n) ↦ If(n ≤ 0, t, 2·r(t, n − 1))` with `r([1, -2, 3], 3)`,
  declines ("arms of two types"); the interpreter gives `[8, -16, 24]`.
- every target (crafted): a reduction of a scalar argument,
  `f := t ↦ Sum(t)` (or `Max(t)`, or `t ↦ t/Sum(t)`) with `a: real`,
  `f(a)` declines ("the parameter t of f is not a scalar"); the interpreter
  gives `3` for `a = 3`.
- every target (crafted): a matrix at a `broadcastable<number>` parameter,
  `g([[1, 2], [3, 4]])` with the `g` above, declines ("a list argument of g
  that is not a flat list"); the interpreter maps over the cells and gives
  `[[2, 3], [4, 5]]`.
- every target (crafted): a parameter declared `broadcastable<value>` or
  `broadcastable<number | list<number>>`: `(x: broadcastable<value>) ↦ 2x`
  of `L: list<real>` declines ("the parameter x of g is not a scalar"), and
  the interpreter gives `[2, 4]` for `L = [1, 2]`;
  `(x: broadcastable<value>) ↦ Length(x)` of `[[1, 2], [3, 4, 5]]` declines,
  and the interpreter gives `[2, 3]`.
- every target (crafted): `(s: broadcastable<string>) ↦ (s, s)` of `"abc"`
  declines ("the result of h is not a scalar"); the interpreter gives
  `("abc", "abc")`.
- every target (crafted): an empty list at a `broadcastable<integer>`
  parameter, `(s: broadcastable<integer>) ↦ 5` of `[]`, declines; the
  interpreter gives `[]`.
- every target (crafted): an overload set of `DefineFunction` whose clause
  has a `broadcastable<value>` parameter, `m := (x: broadcastable<value>) ↦
  (x, x)` and `m := (s: string) ↦ s`, with `m([1, 2])`, declines ("m is not
  the library operator here"); the interpreter gives `([1, 2], [1, 2])`.
- every target (crafted): a point at a function whose body builds a point
  of its parameter, `f(t) := (t, t^2)` with `f((1, 2))` (or
  `Q := a ↦ (2a, 3a)` with `Q((1, 2))`), declines ("a component that is a
  point or a list of lists"); the interpreter gives `((1, 2), (1, 4))`.
- `interval-js` (crafted): a tuple of a list and a number,
  `f(t) := (t, \operatorname{Sum}(t))` with `L: list<real>`, `f(L)`,
  declines ("elements of two types"); the interpreter gives
  `([1, 2, 3], 6)` for `L = [1, 2, 3]`, which JavaScript gives too.
- every target (crafted): a function passed to itself as an accumulator,
  `f := (g, L, a) ↦ If(Length(L) = 0, a, g(g, Rest(L), [First(L), a]))`
  with `f(f, [1, 2, 3], [])`, declines ("g is not the library operator
  here"); the interpreter gives `[3, [2, [1, []]]]`.
- `plausible?` — `javascript`, and every other target that compiles the
  closed form, `t: real`: `Apply(Derivative(EllipticK), t)` and
  `Apply(Derivative(x ↦ EllipticK(2x)), t)` at `t = 0` give `NaN`, the `0/0`
  of the closed form `(E(t) − (1 − t)K(t))/(2t(1 − t))`; the interpreter gives
  `π/8` and `π/4`, from the series at 0 (`symbolic/removable-points.ts`,
  `seriesDerivativeOfApply()`). The same holds for a formula of `EllipticE`,
  `LambertW`, `PolyLog(s, x)` and `LerchPhi(x, s, a)` at the point where
  their operand is 0. CE-1298, CE-1353.

## `parallel for` and `runAsync()`

On all targets a `parallel for` (`ParallelLoop(body, Element(x, coll))`)
compiles as the `Loop` of the same operands: its passes run in order, on one
thread, as the interpreter runs them, so its values are the interpreter's,
also where a pass reads an accumulator (`parallel for k in 1..3 { s += k;
t += s }` gives `[6, 10]`). It declines when the body assigns a variable
declared outside the loop other than with `AddTo` (`s = s + k`:
`parallel-outer-write`), when the body has a `Break` or a `Continue` of the
loop itself (`parallel-exit`; those of an inner `Loop` compile), and when the
program draws or has a `WithRandomSeed` frame: inside a frame the
interpreter runs each pass in a random frame of its own, which compiled code
does not have. GLSL and the interval mode apply their usual loop and body
limits. For example, both support a scalar reduction `s += k * x`.

A `javascript` result called with an object of variables
(`calling: 'expression'`) has `runAsync(inputs, options?)`, a promise of the
value of `run(inputs)` that sends a `parallel for` to the engine's worker
pool (`ce.workers`) when it can (design note
`docs/plans/2026-11-18-ir-parallel-for-and-list-locals.md`, section 6).
`run()` and its text do not change: `runAsync()` runs a second,
asynchronous text of the same IR, which awaits at such a loop.

- **Which loops.** The compiler reads the IR after its passes. A loop goes
  to the pool when each value that it carries is a number to which the
  passes only add (`s += e`, also under an `if`, in an inner `for`, or twice
  in a pass), each list that it writes is a list of numbers declared outside
  the loop to whose elements it only adds (`L[i] += e`, the in-place list
  local of "List updates"), and no pass reads an accumulator otherwise
  (`t += s`, `L[i] += L[j]`, `M = L`); when it has at least one
  accumulator; when the loop is at a statement of the program, or of a user
  function that the program calls outside a callback, a comprehension or
  another `parallel for`, also inside an `if` or the body of a `for` (not
  itself inside one of those); when its body reads no name of the `vars`
  option (a worker has no inputs object) and computes no numeric integral,
  which samples the engine's random stream (`isShippableCode()`); and in the
  default mode, with no `iterationBudget`.
  Every other loop runs in order, with the code of `run()`. No condition
  makes a compilation decline.
- **At run time.** The loop goes to the pool when the pool is usable, the
  call is not inside `ce.withStepBudget()` (a worker cannot charge the
  caller's steps), the dispatch policy selects the pool, and the private
  lists of all workers (each list accumulator, and
  each list that the passes read, once per sub-range) hold at most 16 million
  numbers. Otherwise it runs in order, and `onLoop` reports the reason
  (`'no-pool'`, `'pool-unusable'`, `'step-budget'`, `'below-threshold'`,
  `'too-large'`, `'estimated-cost'`).
- **Automatic dispatch.** With `minPasses` omitted, dispatch starts from an IR
  estimate of the work per pass, the size of the data copied, and whether the
  pool and kernel are warm. It learns from successful runs of the same loop
  and pool at comparable pass and data sizes. Worker timings include queueing,
  copying and merging. Cold-pool, cold-kernel and warm-kernel samples are
  kept separately. The policy favors the calling thread near the crossover
  and occasionally samples the other route. An explicit positive
  `minPasses` uses the stated cutoff. `onLoop` supplies `dispatch.warmth`
  and `dispatch.basis` for automatic cost decisions.
- **The merge.** The passes are split into one sub-range of consecutive
  passes per worker. Each worker runs a program of the IR of the loop body
  from `-0` (the identity of `+`, so a cell that no pass writes adds
  nothing), and the calling thread adds the partial sums to the
  accumulators in the order of the sub-ranges. An integer accumulator whose
  values stay within 2^53 has the value of `run()`; a real one can differ
  from it by the grouping of the sum (a different order of summation, a
  caveat above). Pooled runs at one pool size use the same grouping.
- **Errors.** An error of a pass on a worker, a failed worker or a pool that
  turns out unusable sends the sub-range back to the calling thread, which
  runs it again in the order of the sub-ranges, so the error is the one
  `run()` throws (`onLoop` reports `'pool-declined'`). A deadline frame
  current at the call (`ce.withTimeLimit()`) bounds the workers too: the
  promise then rejects with that frame's `CancellationError` (its
  attribution and spans), and no sub-range runs again. The deadline settles
  the promise before any grace period for worker replacement elapses. A `signal` already
  aborted rejects before any statement runs; an abort during a wait rejects
  at once (the queued sub-ranges are dropped, and a running worker is
  replaced after the pool's grace period); an abort while statements run is
  seen at the next pool loop.
- **State.** The program keeps its reconstruction digits and its deadline
  frame across each wait, and the caller's are current whenever the
  program does not run, also after the promise settles. `onLoop` runs with
  the caller's.
- **Inputs.** The host must not change `inputs`, or an array that it holds,
  until the promise settles: the program reads them after a wait, and the
  value is otherwise unspecified.

`willParallelize()` checks whether the program has a pool loop, the pool
is usable and no step budget is current. With `passes`, it also estimates
the cost decision for any eligible loop without knowing the input sizes.
Pass `minPasses` to check an explicit cutoff. A stored result loaded with
`createJavaScriptRuntime()` has no asynchronous text: its `runAsync()` is
`run()`.

A compiled JavaScript expression exposes `parallelLoopFallbacks` when a
surviving loop or comprehension has a compile-time reason to stay serial, such as
`'accumulator-dependency'` or `'unsupported-position'`. This list describes
the compiled program, including branches a given call may skip. `onLoop`
reports the runtime route of loops eligible for the pool.

JavaScript also compiles a `ParallelComprehension` with one unguarded
`Element` clause that binds a single name and a pure real scalar body, as
in `[k^2 parallel for k in 1..n]`. It builds a list in domain order.
`runAsync()` uses the same pool rules as a loop, with one output slice per
worker and the total output size counted toward the 16 million number
limit. The calling thread joins the slices in domain order. Guards,
additional clauses, random effects, and other result shapes decline in
this implementation. GLSL and `interval-js` decline parallel comprehensions.

```js
const ce = new ComputeEngine({ workers: createKernelPool({ create }) });
executeEpsil(ce, `function f(n: integer) -> integer {
  let s: integer = 0
  parallel for k in 1..n { s += k * k }
  s
}`);
ce.declare('n', 'integer');
const code = compile(ce.box(['f', 'n']));
await code.runAsync({ n: 100000 }, { onLoop: (r) => console.log(r) });
// { passes: 100000, route: 'pool' }
// → 333338333350000, the value of code.run({ n: 100000 })
```

## The scope a compilation reads

A compilation reads each name from the scope the expression was boxed in,
as its evaluation does (`docs/SCOPING-MODEL.md`). It does not read the scope
that is current when `compile()` is called.

Before it compiles, `compileExpression()` chooses the scope
(`compilationScope()`, `compilation/compile-scope.ts`). It walks the
expression, the bodies of the user functions that the expression calls and
the values of the variables that it reads, and compares, for each
occurrence of a name, the definition that a lookup from a scope gives with
the definition that the occurrence is bound to:

- When the current scope gives each name its own definition, the
  compilation runs as it is called, and the emitted code is that of a
  compilation in the scope of the expression.
- Otherwise the whole compilation runs in the scope of an occurrence that
  does (`ce._inScope()`). A scope that was popped qualifies: it keeps its
  definitions.
- When no scope does, the compilation declines with the code
  `compile-error` and the name in `binding`.

```js
ce.declare('x', 'real');
ce.declare('a', 'real');
ce.assign('a', 10);
const expr = ce.parse('x + a');
ce.pushScope();
ce.declare('a', 'real');
ce.assign('a', 1);
compile(expr).code;               // '10 + _.x'
compile(ce.rebind(expr)).code;    // '1 + _.x'

// Operands boxed in two scopes that define `a` differently: a decline, and
// the interpreter gives 13 for x = 2 (10 for the first `a`, 1 for the
// second).
compile(ce.function('Add', [expr, ce.parse('a')])).success; // false
```

What the walk does not compare: a parameter, the variable of a binder and
the local of a block (they are bound inside the expression); a symbol bound
to a definition of the standard library; a name that the `vars` option
maps. Such a name is an input of the code wherever it is read by its name,
in the expression and in the bodies of the functions it calls, and its
stored value is not read: with `a := 2`, `f(x) := a x` and `f(x) + a` bound
in a scope that declares `a` again with no value,
`compile(expr, { vars: { a: '_.a' } })` reads `_.a` beside the call of `f`,
and the compiled function of `f` receives `_.a` as an argument. Without
`vars` the same compilation declines: the
interpreter reads 2 in the body of `f` and the `a` of the inner scope
beside it. A scope other than the current one is chosen only when it reads
each name of `vars` as the current scope does. For the time of the
compilation the stored value of a `vars` name with a declared type is
hidden on every definition that an occurrence of the name reads
(`withVarsValuesHidden()`, `compilation/vars-inputs.ts`), so no analysis of
the compiler reads it: `f(x) := |a| x` with `a: real` holding 4 compiles to
a function that computes `x * Math.abs(a)` of the `_.a` it receives, not
`x * a`. A held
(non-canonical) name is compared with the scope `compile()` is called in,
where an evaluation binds it. The interpreter fallback of a result
evaluates in the scope `compile()` was called in.

The option `symbolic` names inputs with no source text
(`compile(expr, { symbolic: ['a', 'x'] })`). A name in it is read as a name
of `vars` is: it is an input wherever the compilation reads its name, it
takes no part in the choice of the scope, and its stored value is hidden on
every definition that an occurrence reads. It is emitted as any plain input
of the target. Its type is the one that the scope of the compilation
declares for the name, so a host that declares an axis or a kernel
parameter in a scope pushed around the compilation names it in `symbolic`:
a function defined outside that scope, whose body reads the name as a free
name or as a library operator of the same name, then reads the input. A
name whose value cannot be hidden (a constant, a function, a type inferred
from an assigned value) makes the compilation decline
(`withSymbolicInputs()`, `compilation/vars-inputs.ts`). For a type inferred
from a value, the message gives that type and the `inputs` option, which
takes the name with a type that holds that type or is held by it (any
numeric type for a numeric one); the example of the message has `real` for
each real scalar, element of a tuple or element of a list (a point row `S = (1, 2, 3)`, of type
`tuple<integer, integer, integer>`: `inputs: { S: "tuple<real, real, real>" }`,
CE-3036). A name of the
option that the compilation does not read (in the expression, in the bodies
it calls, in the values it reads) has no effect: it is not refused, and it
takes no part in the choice of the scope. A host can list every name that
its scopes declare with no value.

The option `inputs` gives the type of an input at the call, with no scope:
`compile(expr, { inputs: { x: 'real', n: 'real' } })`. The compilation
pushes a scope of its own, as a child of the scope that the other names of
the expression are read from, declares each name there with its type and no
value, replaces the occurrences of the name in the expression by
occurrences bound to that declaration (`subs()`: an occurrence that a
binder, a block or a function literal of the expression binds is left), and
compiles with the names in `symbolic` (`withCompileInputs()`,
`compilation/compile-expression.ts`). So the given type wins over a
declaration and over a stored value, for that compilation only: with
`n := [1, 2, 3]`, `n x` compiles to a broadcast over the stored list, and
to `_.n * _.x` with `inputs: { n: 'real' }`. The other names keep the
definitions they were boxed with. A free name of an assigned expression that
had no binding when boxed can take its type from `inputs`. A body that the
expression calls reads the input too; when the body was written with a declaration of the name, it
keeps the type of that declaration (a slider declared `real<-10..10>` and
given as `real` is typed with the range inside the body). When the body
reads a definition whose type was inferred from its value (a Document row
bound to a formula, `k = 2x_w`, typed `real`), that value is hidden for the
compilation and the type kept, if the given type is a subtype of it: with
`X(x, y) = kx/y`, `X(x, y)` with `inputs: { k: 'real' }` reads the input
`k`; with `inputs: { k: 'list<real>' }` it declines (CE-1706). A name of
`inputs` that such a body reads as a constant, or that is a function,
declines, as a name of `symbolic` does: a constant has no value to leave
out. The message names the option `inputs`, and `diagnostic.binding` is the
name; without the name in `inputs`, the compilation reads the constant. One
constant is an input, on `glsl` only: a named tuple with a mutable-array
field (a raster, "Arrays", "On GLSL") given in `inputs` with its own type is
lowered as that input and its value is hidden, because the cells of the
array change after the compilation, so the binding being constant leaves
nothing to fold.

The option does not make the expression canonical again. The canonical form
was chosen with the types that the names had when the expression was boxed,
and a rewrite that is right for those types stays. With `k` declared
`integer`, `(x^2)^k` is boxed as `x^(2k)`; compiled with
`inputs: { k: 'real' }` and run with `x = -3` and `k = 0.5`, it gives -3,
and `(x^2)^k` is 3. So the result is the interpreter's when the given type
is the type at boxing or a subtype of it (`list<real>` for a list, a range
for `real`). For a wider or another type it is the interpreter's only when
no rewrite used the type (`n x` above), which a host cannot tell in
general: box the expression in a scope that declares the name with that
type. A pushed scope with a second boxing of the canonical tree gives the
same code as `inputs`; only a second parse differs. The interpreter
fallback of the result evaluates the expression as it was given, in the
scope of the call, where a run gives each input its value: the bodies that
the expression calls read that value too (with `a` holding 4 and
`f(t) := a t`, the fallback of `f(2) + h(a)` run with `a = 3` gives `f` the
3). `canCompile()` takes the option, and gives `ok: false` for a type
string that is not a type, where `compile()` throws.

The option `references` (the `javascript` target, CE-1988,
`docs/plans/2026-11-29-ce1988-function-value-bindings.md`, section 5)
reads a local of a function value at each run. A function value keeps the
record of the locals of the block that made it (`captureNestedLocals()`):
without the option, a compilation that reads such a local through the
function value puts its value in the code (the root `compile(g)`, or the
value of a name that the code calls, `kernelFn(x, y)` in a host loop), so a
new value of the local needs a new compilation. With
`references: true`, a local whose definition a record on the chain of the
scopes of the function body holds, of the type `real`, `integer`,
`boolean` or `color`, is a `local` reference: the code reads it as an input
of that type (`_.turn`), bound by its definition, not by its name
(`compileWithReferences()`, `compilation/compile-expression.ts`;
`localReferences()`, `compilation/references.ts`; `referenceTypeOf()` in
`nameValue()` and `free()` of `compilation/ir/lower.ts`). A local of a wider numeric type that holds a
real number (`let turn = t / 10` is a `number`) is a `real` reference. A
local whose value is a tuple of two or more real numbers (a point,
`let p = (cos(t), sin(t))`, of a tuple type that names no element) is a
`tuple` reference (`tupleReference()`, CE-2066), of the type
`tuple<real, real>` (of `integer` when the declared type holds only
integers): the code reads it as an array of numbers, and on `glsl` as a
uniform `vec2` to `vec4` (a longer tuple declines there). A later value of
another length or that is not a tuple of real numbers fails the check of
`readReferences()`. A tuple that holds another value (a string, a list) and
a tuple with named elements are not references. On
`javascript`, a local whose value is a non-empty list of real numbers, or
of tuples of one length of real numbers, is a `list` reference
(`listReference()`, CE-2100): `let sites = [(1 + cos(t), 2), (3, sin(t))]`
is of the type `list<tuple<real, real>>` (`list<integer>` and tuples of
integers when the declared type holds only integers), with no stated
length, `lowered` `array`. The code reads it as an array of numbers, or of
arrays of numbers, and reads its length at each run; a function that the
code calls and that reads it takes its length and the list as two
parameters (`capture()` of `compilation/ir/lower-functions.ts`). A later
value of another tuple length, a list of lists in place of a list of
tuples, and a value that is not a list of real numbers fail the check of
`readReferences()` (`listValueMatches()`, `checkedReferenceValue()`); a
later empty list passes. A list of lists, an empty list and a list
of other values are not references. On `glsl` a `list` reference declines:
a shader has no uniform of a length known at run time. The
result lists the references in `references`; a reference is not in
`freeSymbols` nor in `symbolDeps`. `readReferences(functionValue)` reads
each one from the record of the function value that the host received at
this call (the definition of the local, not the literal, is the key: a copy
of the function value compiled in its stead reads the same records), and
converts and checks it as `run()` reads a variable of `assigns`; `run()`
throws a `StaleReferenceError` (a `TypeError` with the field `reference`)
when its inputs object does not give a reference, and `readReferences()`
throws it when no record of the function value holds the local, or when a
value is not of the type of the reference. `functionLiteralKey(value)` is
an object that is the same for every function value of one literal, to key
the compiled code of a host:

```js
const key = functionLiteralKey(callback);       // a WeakMap key
let row = rows.get(key);
row ??= compile(loop, { references: true, inputs: { y: 'integer' } });
const refs = row.readReferences(callback);
for (let y = 0; y < height; y++) row.run({ ...refs, y });
```

A reference is read only in the text of one function value, the primary:
the root, when it is the function that reads the locals, otherwise the one
function value that is the value of a name that the text of the root
reads (`kernelFn`). A root is the primary only when it reaches each record
through the body scope of a function value: it is a function value, or a
copy boxed in the body scope of one. A loop that the host boxes during an
interpreted call, and whose own text reads a local of that call (written
there, or added by the canonical form as the default value of a parameter
of the kernel), declines: `readReferences(fv)` reads the chain of `fv`,
and a function value kept from an earlier call keeps another record.
`readReferences(fv)` accepts only a function value of the literal through
whose body scope the primary reads its records (`chainKeyOf()`), and throws
a `StaleReferenceError` for a value of another literal. The
text of a function is its body and the function
literals written in it, the values of a `Declare` and of a record literal
included. With the option, a local of a record is a reference or the
compilation declines; its value is never put in the code. The compilation
declines when two function values read locals; when a function that the
compilation reaches other than through the text of the primary (the value
of another name, `G` holding the function value of an earlier run; the
body of a named function; through the graph that `inputs` follows) reads
a local of a record; when the primary reads a local of another type (a
list that is not a `list` reference, a string, a tuple, a `number` whose
value is not real) or calls a
function value held by a local (`let wave = (z) => z * t` in the callback,
or a `function` declared in its block: the local can hold another function
at the next run); when the name of a reference is also read as another
variable; when a reference has the name of a name of `inputs`, `symbolic`
or `vars`; when the code writes a reference; and on a target other than
`javascript` and `glsl`. On `glsl` each reference is an input of the
shader: the code reads it by its name, the host declares a uniform of the
type `lowered` (`float`, `bool`, `vec4` for a colour) and sets it from
`readReferences(fv)`, which gives a colour as the array of its sRGB
channels and its alpha. The
search only finds the references: while the option is in force, the
lowering declines each free name whose definition is a local of a record
and not a reference (`referencesInForce()`), and each call of a function
value held by such a local (`userBinding()` of `lower-context.ts`), so a
node that the search misses gives a decline, never a value in the code. For
the time of the compilation, the value of every local of the records on the
chain of the primary is hidden (`chainLocals()`, `withShieldedValues()`),
so that no evaluation of a sub-expression of references (`i * t`,
`sin(turn)`) puts the values of the current call in the code.

**A variable of the engine as a reference** (`kind: 'variable'`). With the
option, a variable of the engine whose value a compilation would put in the
code (a name of its `symbolDeps`) is a reference when it is not a constant,
no record holds its value, its scope is on the chain of the scope that
`compile()` is called from, and its value is a real number, an integer, a
boolean or a colour that depends on no other name: a number, `True` or
`False`, a colour constructor of numbers; or, on `javascript`, a list of
real numbers or of tuples of real numbers (a `list` reference, as a local
above), whose elements are numbers and pure operators of the library
applied to them (`[(0, 0), (1 + cos(2), 1)]`; not a symbol, not
`Random()`; CE-2100); on
`glsl` such a list stays in the code. A variable that holds a formula
(`gain = 2 * x`) is not a reference: the interpreter evaluates the formula
where the code reads the variable, with the inputs of the run, so the
formula stays in the code, and `x` can be the reference. A reference that
later holds a formula is stale. Its type is its declared type; a numeric type that the
value gave (`ce.assign('u', 4)`), and a wider type that holds a real number
(`let n = 3` is a `number`), is `real`. The code is compiled a second time
with these names as inputs of the option `inputs`, which hides their values
and reads them wherever the compilation reaches them (the body of a helper
that the code calls); when that compilation declines, the first one stands.
`run()` reads the current value of each one from its definition, unless the
inputs object gives it, and `readReferences()` returns them too. It throws a
`StaleReferenceError` when the value is not of the type of the reference,
when the scope that bound the name no longer binds it to that definition (a
variable declared again), or when that scope is not on the chain of the
current scope (a scope that a host pushed for one call). The value is read
as a machine number, where a compilation without the option folds an exact
value (`sqrt(2)`, an integer beyond 2^53) exactly; and it is read once
before the code runs. A name of `inputs`, `symbolic` or `vars`, a
variable that the code assigns (`assigns`) and a variable of another type
(another list, a string, a function) are not references: they keep the
rule of a compilation without the option. A list variable of a declared
type that does not state its elements (`let sites: list = …`) read by a
function that the code calls stays in the code: the body reads the
declared type.

A result with references has `run` and `readReferences` only: no
`broadcast`, `broadcastAsync`, `runAsync`, `batch`, `willUsePool` or
`entryPlan`, and it is not `shippable`. A declined result has no
`readReferences`: a host checks `success` before it keeps the result, and
after a decline it compiles without the option, which puts the value of the
local in the code and its name in `symbolDeps` (the behaviour without the
option), or it applies the function value on the interpreter.

The value of a `Declare` that reads the name of its own local reads the
enclosing binding of that name, as in the interpreter: with an outer `k`,
`Block(Declare(k, 'real', k + 1), 2k)` gives 8 for `k = 3`. The value is
lowered against the enclosing binding: `3z with z = z + Z` compiles to
`3 * (_.Z + _.z)`, and such a `Declare` in the body of a `Loop` compiles
too.

## Shapes are settled at compile time

The compiler settles the shape of a value by static analysis wherever it can,
so that the code needs no run-time check. A run-time check is not forbidden on
a target that supports it, but it has a cost, so it is for what the analysis
cannot settle. When neither settles the shape, the compilation declines. This
section describes what the compiler does today. Its limits are the current
state, not a goal: a limit can be lifted by more analysis or, where the target
supports it, by a check.

The shape of a value is the form of its
representation: a number, a complex number, a string, a list, a point (a
tuple), a matrix or a record (on JavaScript, "Records" under "User functions
and dispatch"). It comes from the declared or inferred static type of the
value and from the literal structure of its operands. The compiler does not
follow the paths of control flow to find a shape. The rule has six parts.

On JavaScript the code can test a type where the program writes the test.
This applies to a conditional that selects a number, boolean, string,
flat list of scalars, tuple or dictionary (`v is boolean`) and to a present tree
built by a fold (`root is list`). No operator chooses its code from a
run-time type. See "Building a recursive value in a fold" and "A value of
a type known only when the code runs" below.

A check of a value is a different thing from a test of a shape, and it is
judged by its cost. An operation that costs one or a few machine operations
(arithmetic, a comparison, a boolean operator, a string operation, one read
of an element) gets no check that the interpreter's value does not require:
the check would be most of the cost of the operation. An operation that
already costs a loop over its operand (a matrix product, a determinant, an
inverse, an element-wise operation of two lists) may compare two lengths
once, outside its loops, where that removes a decline or a wrong value: with
`M, A: matrix<real>`, `MatrixMultiply(M, A)` compares the row length of `M`
with the number of rows of `A` once and throws a `RangeError` where they
differ, and with `L, M: list<real>`, so do `L + M` and `Dot(L, M)` with the
lengths of `L` and `M` ("Lists of two run-time lengths"). Such a check
compares values of a settled shape.

**R1. Every input has a type.** An input is a free symbol of the compiled
code, as `freeSymbols` lists it. An input whose static type is `unknown` or
`any` declines on every target, with the diagnostic code `'untyped-input'`
and the name of the input in `unsupported`: with `m` undeclared,
`If(m < 3, m, 0)` declines, and `unsupported` is `["m"]`. When the program
declines for another reason, `unsupported` also names such inputs: with `u`
undeclared, `u := If(x < 0, u, 0)` gives `["Assign", "u"]`. An input with no
declared type has the type that the compiled expression requires of it
(below). A declared union of
shapes (`real | list<real>`) is a type, and declines (R4). "An input with no
type declines", under "Fail closed", gives the details.

**R2. The declared types of the parameters and the static types of the
arguments select the code of a call.** They decide, at compile time,
whether a call maps over a list or binds it whole, by the binding rules of
the interpreter (`docs/plans/2026-11-28-parameter-binding-model.md`, P1 to
P3; `compilation/ir/README.md`, "User functions"):

- P1: a parameter of no stated type (or of type `unknown`) binds its
  argument whole, and the body is lowered for the static type of the
  argument at that call. With `f := t ↦ 2t`: with `u: real`, `f(u)` is a
  call of the compiled function of `f`; with `L: list<real>`, `f(L)` is
  `2L`, `[2, 4]` for `L = [1, 2]`; with `P: tuple<real, real>`, `f(P)` is
  `[2, 4]` for `P = (1, 2)`. With `g := t ↦ Sum(t)`, `g(L)` is `2` for
  `L = [1, -2, 3]`. When the body reads the parameter only point-wise and
  has no effect, the code is a loop over the elements, with the same value.
  On JavaScript, `function read(v) { v[2] }` can take both `(true,n)`
  and `("a",n)`. Each call supplies the full layout even when the body
  only reads one field. Dictionary keys and their order also come from
  the argument. A fixed numeric matrix at an unannotated or `any`
  parameter binds whole, with a specialization for each element lane
  and pair of dimensions. A recursive call that would introduce a new
  matrix shape declines.
- P2: a parameter of another declared type is strict. A list at
  `(x: real) ↦ x + 1` is a call of the static type `error` (the interpreter
  gives an `incompatible-type` error), and the compilation declines with
  `static-type-error`.
- P3: a parameter declared `broadcastable<T>` maps, from the plan of each
  position (`broadcastableParamSlots()`): one call for each element of a
  flat list at `broadcastable<real>`, one call for each point of a list of
  points at `broadcastable<T>` where `T` holds a point
  (`tuple<real, real>`, `unknown`, `any`, `number | tuple`). With
  `f := (p: broadcastable<unknown>) ↦ 2p`, `f(P)` gives `[(2, 4), (6, 8)]`
  for `P = [(1, 2), (3, 4)]` (`p^2` of a point is an `incompatible-type`
  error: no function maps over a point). Lists at two such
  parameters are zipped, and an argument at another parameter is bound
  whole. With `h := (a: broadcastable<real>, b: broadcastable<real>) ↦
  a + b`, `h(L, M)` gives `[11, 22]` for `L = [1, 2]` and `M = [10, 20]`.
  For lists of the lengths 3 and 2 the interpreter gives an
  `incompatible-dimensions` error, and the JavaScript code throws
  `incompatible-dimensions`; `interval-js` and GLSL decline two lists of
  run-time lengths.
  In `P(x, y) = f([x, y])`, a nonempty list literal whose lowered elements
  are scalar numbers maps over a numeric broadcastable parameter of `f`
  even when the formal types of `P` leave the element type unsettled.

No test of a shape runs in these calls. An input that the host declares
with an ordinary union of shapes declines (R4): an input declared
`real | tuple<real, real>` or `real | list<real>` declines with
`outside-profile`. A parameter of a user function declared with a union
(`real | dictionary`), or `broadcastable<A | B>`, takes the type of the
argument of each call, one function per type (R4). A union of tuples of one length is read as one tuple
(`compilation/ir/README.md`, "Tuples").

**R3. A value with no settled shape declines.** When the program makes a
value whose shape depends on a run-time value, the compilation declines with
the code `'unsettled-shape'`, and `unsupported` holds the node: with
`x: real`, `If(x > 0, [1, 2], 3) + 1` declines, and `unsupported` is
`["If", "If(Less(0, x), List(1, 2), 3)"]`. This is the simple, sound version: it can decline
where the interpreter has a value, but it never gives a different value. "A
value with no settled shape declines", under "Fail closed", gives the
details.

For example, in Tycho's `neyret/7vqnkhdhoj` a sum runs over `i = 0..o-1`
and the phase is a number for `i < N` and a list of 400 numbers otherwise.
The sliders allow `0 ≤ N ≤ o`. At `o = 0` the sum gives scalar zero, at
`N = o > 0` it adds only numbers, and at `N < o` it can give a list.
The host can specialize the bounds before compilation or use the interpreter.
Replacing the scalar arms with constant lists would change the result shape.

On GLSL the length of a list is part of its shape: a shader has no array
of a length known only at run time, as a result or as a value inside the
program. A list whose length comes from an input declines, with the
operation `rangecount` named in the error (a scalar reduction of such a
list can compile, under "The compiler"). In Tycho's `neyret/2iywqrrvuz`,
with `N: integer` (a slider from 0 to 5) and `a, t: real`, the family
`(cos(a), 0) + (3·Range(−N, N) + cos(t))·(cos(a), sin(a)) + (0, sin(t))`
is a list of `2N + 1` points. JavaScript compiles it, and GLSL declines. A
bound on `N` does not settle the length: at `N = 3` the interpreter gives
7 points, and a list of 11 points, the length at `N = 5`, is not its
value. The host has two remedies. It can replace
`N` with its current value and compile again when the slider changes the
count. Or it can compile one element, with the range variable as an
input: `(cos(a), 0) + (3j + cos(t))·(cos(a), sin(a)) + (0, sin(t))` with
`j: integer` compiles on GLSL, and the host draws it once for each `j`
from `−N` to `N`, with no new compilation when `N` changes. At `j = −1`,
`a = 0.3` and `t = 0.5` it gives `(−1.0723, −0.1478)`, the first point
of the interpreter's list at `N = 1`.

A fold of the elements of a collection (a `Sum` or a `Product` of
one collection, a `Reduce` or a `Scan` by `Add` or `Multiply`) declines in
the same way when the type does not settle the shape of the elements: the
element type is `any`, `unknown`, `expression`, a `broadcastable<T>`, or a
union of a number and a collection, or the source is typed `any`,
`unknown` or `value`. Such a value can be a number or a list, and the interpreter adds
two lists element by element. With
`L: list<unknown>`, `Sum(L)` declines with `unsettled-shape`, and
`unsupported` is `["L"]`; the interpreter gives `[4, 6]` for
`L = [[1, 2], [3, 4]]`. A declared element type does not make this case
compile: `Sum(M)` of an input `M: list<list<real>>` declines with
`outside-profile` ("Lists of two run-time lengths"). When the type settles the shape of the
elements, the fold reads the array with no test of its shape, on
JavaScript and on `interval-js`: with `L: list<real>`, `Sum(L)` is a loop
that adds `_.L[i]`. No operator
chooses its code from a run-time shape today, so a value that could be a number
or a list declines where an operator reads it with no test:

- an input declared with a union of a number and a list
  (`U: real | list<real>`) or with `broadcastable<real>` (`Max(2b)`);
- `Max` or `Min` of an operand that can be a number or a list: with
  `S: indexed_collection`, `Min(Distance(S, (1, 2)))` declines;
- an indexed `Sum` or `Product` whose term is a list, over bounds that can
  give no term, when the type of the sum states no length: at an empty
  range the interpreter gives the number `0` (or `1`), and a list
  otherwise. With `L: list<real>` and `n: integer`, `Sum(L·i, i, 1, n)`
  declines, and so does the corpus case
  `\sum_{i=1}^{\mathrm{Length}(U)} \begin{cases}i & C=U[i]\\0 &
  \top\end{cases}` with `C` and `U` lists. Over two integer constant bounds
  with at least one term, from a constant at most 0 to a length
  (`Sum(L·i, i, 0, Length(L))`, CE-1567), or with a term of a stated length (`L: list<real^2>`), the
  terms are added element by element and the sum compiles
  (`compilation/ir/README.md`, "Lists", CE-1470); so are terms that are
  tuples or lists of tuples (`Sum(P_k·k, k, 1, 4)` with
  `P: list<tuple<real, real>>`, CE-1568). In a function, a declaration settles
  the shape (CE-3202). Declare `f(n) = Sum((j, 2j), j, 1, n)` as
  `(integer) -> tuple<number, number>`: `f(2)` is `[3, 6]` on JavaScript, and
  `f(0)` throws, where the interpreter gives an `incompatible-type` error. Or
  declare the parameter `n: integer<1..>`: the range then has a term. With the
  result `number | tuple<number, number>` and `n: integer`, `f(n)` declines;
- a fold of a list of points of unknown length (`Sum(L)` with
  `L: list<tuple<real, real>>` gives 0 when empty and a point otherwise).
  On JavaScript a positive stated length such as `list<tuple<real, real>^3>`
  settles the shape for both `Sum` and `Mean` of real points. A tuple-typed
  `Mean` also compiles for a variable length, giving a tuple of NaNs
  when empty.
- a recursive function whose list or tuple result has no stated element
  type (the point function `Q(i) = \operatorname{PointList}(1, 0)` for
  `i ≤ 0` and
  `\operatorname{PointList}(Q(i-1).x + Q(i-1).y, Q(i-1).x - Q(i-1).y)`
  otherwise, whose inferred result is a union). Declared
  `(real) -> tuple<real, real>`, `Q` compiles on JavaScript and `Q(3)` is
  `(2, 2)`; GLSL, which has no recursion, declines it.

`Max` or `Min` of one operand typed as a list compiles:
`Min(P·(1 − v) + Q·v)` with `P, Q: list<real>` gives `1` at `P = [1, 2]`,
`Q = [3, 0]`, `v = 0.5`.

On JavaScript, a nonrecursive function with a stated integer result can
return `Max` or `Min` of one flat list with integer elements. The result
uses the real lane because the empty list gives `NaN`. For instance,
`nodeCount` in `circuits-and-control.epsil` takes the maximum of the
flattened pairs of integer endpoints. The result alone gives a caller
no proof of a present integer.

On JavaScript outside bigint mode, a literal set in brackets or as a
pipe stage filters a flat list of strings or real numbers in input order.
A numeric pipe topic gives a boolean. An interval can have open or closed
finite numeric endpoints. Set size is bounded by `SCALARIZE_LIMIT`.
Numeric membership requires proof that the input and the literals
compare as machine numbers. For example, `[1/3][set(0.3333333333333333)]`
declines because rounding would keep an element the interpreter drops.
Filtering the characters of a scalar string also stays with the interpreter.

A literal field name selects a column of like dictionaries. A nonempty
literal list of distinct field names projects one dictionary or every
row, in selector order. A full span or an in-bounds prefix of these rows
can compile. A prefix that needs a bounds check compiles only for a
final column projection. A short input throws there because the
interpreter gives `Missing` for the entire projection. An enclosing
discharge must be able to observe that absence and therefore declines.

A bracket span on a flat list of real numbers or integers has a list
result even when its length depends on the input. JavaScript resolves
signed integer endpoints and a nonzero integer step once. The count
is checked against the compilation engine's `maxCollectionSize` before
the walk, including when a reduction consumes it. Static violations
decline and a dynamic violation throws. Out-of-range positions give
`NaN`. A complete unstepped range still gathers its literal indices.
For example, `xs[2..-1]` is empty and `xs[2..-1 by 1]` reads a suffix.

A full row span and a scalar numeric index project one column of a
numeric matrix or list of numeric tuples. JavaScript also accepts rows
of unequal length, resolving negative column indices per row. A partial
row span with a column index and a lazy source with observable effects
decline. For span assignments see “List updates” below. The interval and shader targets require a
static walk and their usual supported shapes. For example, with
`vec: list<real^3>`, both accept `vec[..2]` and `vec[..1 by -1]`.

JavaScript can sort by a literal `By` with up to 64 pure real or
integer keys, including a key read from a tuple or a record. The
result has the input element shape. `Ordering` with the same keys
gives one-based indices. Nested `Reverse` changes the direction of
each affected key. Equal keys keep their input order, including ties
between NaN keys. `Missing` elements come after all keyed elements.
When a program spells `Missing`, a literal numeric list can establish
the absent positions. An unresolved alias or computed list can decline.

A local such as `let rank = by(abs(_))` can be reused when its
functions are closed, the binding stays unchanged and all reads use
the ordering in a sort or permutation. A single key followed by
`first` can use a scan. An empty input gives the ordinary absent first
element. When every key is NaN, the earliest element wins.
Two-argument comparators inside `By`, keys with effects, nonnumeric
keys, shaders, interval and bigint modes decline.

**R4. A declared union of shapes declines at an input; at a parameter of a
user function, the argument of each call settles it.**
Compiled code does not test the shape of an input today: with
`y: real | tuple<real, real>` and `f := t ↦ 2t`, `f(y)` declines with
`outside-profile` ("the input y of type real | tuple<real, real>"), and so
does `Sum(U)` with `U: real | list<real>`. The host compiles one function
for each shape. A type that settles no shape is not such a union: at a
parameter of a function literal that `Apply` applies where it is written, a
declared type of no settled shape (`any`, `unknown`, `value`, `expression`,
`broadcastable<T>`, a bare collection, or a collection whose elements have no
settled shape, as in R3), or a union of such types and tuples
(`collection<any> | tuple`, the type that the document preparation infers for
a parameter read as a point), is read as no stated type, and the argument, of
a shape settled in the same program, gives the shape of the parameter
(CE-1909). Another union (`real | list<real>`, `real | tuple<real, real>`,
or `collection<number> | collection<tuple> | value`, as the document
preparation can write for a parameter that `Mean` reads) is settled on
JavaScript by the argument, as at a parameter of a named function (below;
CE-2876): the static type of the argument must prove the union, a list
binds whole, and `v is T` in the body is decided by the static type of the
argument. With `a: real`, `Apply((i: real | list<real>) ↦ i + 1, a)` gives
`5` at `a = 4`, and with `L: list<real>`,
`Apply((v: real | list<real>) ↦ If(v is real, v, Sum(v)), L)` gives `9` at
`L = [2, 3, 4]`. An argument whose static type does not prove the union
declines: with `x: real`, `Apply((v: real | string) ↦ v + 1, Sqrt(x - 5))`
declines, as the argument has the static type `complex`. The other targets
decline such a parameter.

A parameter of a user function whose stated type is a union
(`radius: real | dictionary`, `k: real | tuple<real, real>`,
`about: tuple<real, real> | string`) is compiled on JavaScript as a
parameter of type `any` is (CE-2544; "Parameters" and "Tests decided from
types", under "Records"): the function is compiled once for the type of the
argument of each call, a test of the type of the parameter
(`radius is dictionary`) is decided in each copy, and no test of a type is
emitted. With

```
function r(w: real, radius: real | dictionary = 0) {
  if radius is dictionary { w } else if radius is real { w + radius } else { 0 }
}
```

and `t: real`, `r(t, 2) + r(t, {a -> 1})` compiles to two functions
(`u0_r`, `u1_r`), the code of the same program with `radius: any`, and
gives `4` at `t = 1`. These rules apply:

- The union is a type that the program states, which the function literal
  holds as an annotation of the parameter. A union that the engine infers
  for a parameter of no stated type (`L` in `(L, n: integer) ↦ Mean(L) + n`)
  types the body only (P1), and the parameter is one of no stated type.
  On JavaScript this includes a parameter beside an annotated one.
  In `scale(p: poly, c) = trim(p * c)` the inferred `poly | value`
  leaves the shape of `c` open. A numeric scalar and a whole list at
  different calls get distinct copies. An annotation on `c` still applies.
- The static type of the argument must prove the union, as the interpreter
  checks the argument at the call. `sqrt(t - 5)`, of type `complex`, at
  `v: real | string` declines ("an argument of `inner` of type `complex` for
  the parameter `v` of type `real | string`, which does not prove an arm of
  the union"). An argument of another type (`r(t, "round")`) is a static
  error.
- The parameter holds what a parameter of type `any` holds, and its body
  compiles as the body of that function does: an operator applied to the
  parameter with no test compiles for the type of the argument of that copy
  (`v + 1` of `v: real | string` given a real), and declines where the
  interpreter gives an error (given a string).
- The body is lowered from the function literal boxed again with the
  parameter declared `any` (`asAny()` of `lower-functions.ts`), so that a
  node that reads the parameter has no static type of the union. When that
  literal is not the same program (its canonical form has another
  structure, or a name that it does not bind has another definition), or
  when the literal is too large to write out (more than 20 000 nodes as a
  tree), the literal is lowered as written, and a node that reads the parameter can
  decline where its static type proves no type that a field or a parameter
  requires.
- On JavaScript, a list type with unknown elements together with a flat
  numeric IR value proves `list<number>` for a union parameter. For example,
  `M - [0, 0, Y]` in a wrapper can have type `list<any^3>`. This proves the
  collection arm of `indexed_collection<number> | tuple` but proves no
  narrower numeric subtype. A host compile handler sees `list<number>` for
  the parameter through `context.typeOf` in that copy (CE-2756).
- A host compile handler sees, through `context.typeOf`, the type that the
  argument proves in that copy, also for a node that reads the parameter
  (CE-3238). With `f := (n: real | list<real>) ↦ Which(n < 3, …)` and
  `x: real`, `n` is `real` for `f(x)`, `integer` for `f(2)` and `list<number>`
  for `f([x, 1])`, and `n < 3` is `boolean`, `boolean` and `list<boolean>`. When
  `f` has no stated result type and the handler gives an expression for the
  value of the body of the copy, the type of that expression is the result of
  that copy.
- A union of scalar types with `nothing`, a string, a colour or a boolean
  (`fill: string | nothing`; CE-1949, "Declared record types") keeps its
  static type in its body: that type proves the type of a field that the
  body copies the parameter to.
- A value whose type is known only when the code runs
  (`if x > 0 { 1 } else { true }`) declines where it is made (R3), also as
  the argument of such a parameter.
- `interval-js`, GLSL and the `bigint` mode decline such a parameter ("the
  parameter `v` of `tot` is not a scalar").

An input declared with a union still declines: no call settles it.

A parameter declared `broadcastable<A | B>` is settled in the same way, on
every target: the host that
declares the union pays for it with one function per shape, and no test of
a shape is emitted. At each call the argument gives the shape of the
parameter when its shape is settled and is an arm of the union: a real or
integer scalar where the union holds `real` or `integer`, a point where it
holds a tuple. A list maps, one element per call, as P3 says: a flat list
of such scalars, and a list of points where the union holds a tuple. With
`m := (a: broadcastable<number | tuple>, b: broadcastable<number | tuple>)
↦ (a + b)/2` and `t: real`, `m(t, 2)` gives `3` at `t = 4`,
`m((1, 2), (3, 4))` gives `(2, 3)`, and with `P: list<tuple<real, real>>`,
`m(P, P)` gives `P`. The static type of a point argument, or of a list of
points, must prove that each point is an arm: at
`broadcastable<number | tuple<real, real, real>>`, a point of two numbers
declines (the interpreter gives an `incompatible-type` error). An argument of
another shape, a complex scalar, and a mix of a number and a point
(`m(t, (1, 2))`, an `incompatible-type` error in the interpreter) decline.

**R5. The compiler assumes that every value holds its static type.** It
emits no test of it, for the values of the program and for the values of the
host.

- A value of the program: where the static type of an assigned value, or of
  the result of a call, does not prove the declared type, the compilation
  declines. With `x: real`, `Block(Declare(p, "real"); p ≔ (x, 2); p)`
  declines with `'unsettled-shape'`. With `h` declared `(number) -> number`
  and `h := t ↦ [t, t]`, every call of `h` declines; the interpreter gives
  an `incompatible-type` error for `h(3)`. An argument is not such a value:
  an argument value outside its parameter's type is unspecified (see
  "Caveats of compiled code"), so `Apply((t: integer) ↦ 2t, y)` with
  `y: real` compiles and gives 4 at `y = 2`. A call of a named function still
  declines an argument of another lane: with `g` declared
  `(integer) -> integer`, `g := t ↦ 2t` and `y: real`, `g(y)` declines with
  `outside-profile` ("an argument of g that is not integer"), since the
  compiled function has an integer parameter.
- A condition: compiled code does not test at run time that a condition
  of `If` or `Which` is a boolean. A condition whose static type admits
  another value declines: with `c: boolean | integer`, `If(c, 1, 2)`
  declines. The interpreter gives an unevaluated form for such a value. A
  predicate has no run-time check either: `Filter(L, t ↦ t)` is an error
  of the canonical form (`static-type-error`), and a predicate whose arms
  have two types (`t ↦ If(t > 0, True, 0)`) declines.
- A value that the host gives outside the declared type of an input: the
  result is undefined. It can equal the value of the interpreter, differ
  from it, throw or not end, and it can differ between targets. With
  `x: real`, `x + 1` gives `2` for `x = true` and `"ab1"` for `x = "ab"` on
  `javascript`. An `At` read of a list input with a run-time index is the
  helper `_at` of the code, which gives `NaN` for an index out of range and
  does not test the shape of the element it reads. With
  `h := v ↦ v[1] + 1` and `xs: list<real>`, `h(xs)` declines ("an argument
  of h that is not tuple<real>"). With `M: matrix<real>`, whose rows have
  one length, `Transpose(M)` reads the length of the first row as the
  length of every row: at `M = [[1, 2], [3]]` it gives
  `[[1, 3], [2, undefined]]` on `javascript`.
- An input that the host leaves out: the result is undefined in the same
  way. On `javascript`, `x > 0` compiles to `0 < _.x` and gives `false` for
  `run({})`, and `If(x > 0, 1, -1)` compiles to an `if` on `0 < _.x` and
  gives `-1`. With `L: list<real>`, `Sum(L)` compiles to a loop over
  `_.L.length`: `run({})` throws a `TypeError` on `javascript`, and gives
  `{ kind: 'entire' }` on `interval-js`.
- A non-finite value (`NaN`, `±Infinity`) for an input declared `real` is a
  value outside its type (`real` holds only finite values). Today the
  `javascript` target computes with the IEEE value (`x + 1` gives `Infinity`
  for `x = Infinity`), and a GPU target can assume a finite value (it can
  fold `a - a` to `0`). This is an observation of the current code, not a
  guarantee. A host that needs a defined result for such a value declares
  the input `real | signed_infinity | nan`, where `NaN` and `±Infinity` are
  values of the type.

**R6. The runner converts few values, and checks few.** The checks that R5
makes unnecessary are removed: compiled code does not test an input for
absence, an argument against the declared type of its parameter, or the
width of a point. On `javascript`, `run()` and `runtime.load()` keep these
entry steps, one constant-time step for each binding:

- a number given for a binding read as complex is lifted to `{re, im: 0}`;
- the unsigned pole `~oo` (a `{re, im}` value with a nonzero imaginary part
  and an infinite part) given for a binding read as real is projected to
  `Infinity`;
- any other `{re, im}` value given for a binding read as real is refused with
  a `TypeError` that names the binding;
- a string or a typed array (`Float64Array`, …) given for a binding that the
  code reads as an array is refused with a `TypeError` that names the
  binding.

The two refusals are kept because the refused values are values of some
declared types (`number`, `indexed_collection`) that compiled code cannot
read correctly: it would read a string as UTF-16 code units, not as
characters. Each other value outside its type gives an undefined result.
`broadcast()` does not refuse a boolean for a number binding, or any value
for a `string` binding. The entry check of a value kind (see "Value kinds")
and the integer checks of the `bigint` mode (see "Compile modes") are
separate, and stay. `compile(expr, { entryChecks: false })` turns the entry
steps off.

**Guidance to hosts.**

- Declare the type and the shape of each input that you will pass:
  `ce.declare("x", "real")`, `ce.declare("L", "list<real>")`,
  `ce.declare("P", "tuple<real, real>")`. An input with no type declines
  (R1). An undeclared input has only the type that the compiled expression
  requires of it; `ce.infer(exprs)` declares the types that several
  expressions require.
- When an input can have two shapes, compile one function for each shape.
  An input declared with the union (`real | tuple<real, real>`) declines
  (R4).
- Supply every input that `freeSymbols` lists, with a value of its declared
  type. `freeSymbolTypes` gives the type and the form that the code reads
  for each one. When a value can be missing, test it before the run: the
  compiled code does not test it, and the result for an input left out is
  undefined (R5).
- A value outside its type gives an undefined result. To get a defined
  result for `NaN` or `±Infinity`, declare the input
  `real | signed_infinity | nan`.

### Building a recursive value in a fold

On JavaScript outside the bigint and interval modes, a `Fold` from `[]`
can carry an immutable stack of trees (#638). Declare
`type alias tree = integer<0..0> | list<type tree>` and give the callback
a first parameter `s: list<tree>`. A step can push a zero with
`Join([0], s)` or group the first d children with
`Join([Take(s, d)], Drop(s, d))`. The brackets keep the prefix as one
child. Starting with an empty stack, the steps for `[0, 0, 2, 0, 2]`
give a stack whose first element is `[0, [0, 0]]`.

The stack has a known list shape. A child has the declared alias and
can move as one value. To use a child read at a possibly absent position
in a constructor, write `AssertPresent(At(s, 1))`. An unchecked read,
a leaf of 1 in this example, arithmetic on a child or spreading the child
itself declines. The program can return the stack or a child. Declaring a
host input of the recursive type still declines. There is no run-time
choice of implementation based on a child's type. A flat fold such as
`Join([d], s)` can still use the integer lane if the alias accepts every
integer. Recursive results have no numeric batch form.

An immutable local with inferred type can hold a present tree. Bind
`root` to `AssertPresent(At(stack, 1))`. For the example above,
`if root is list { length(root) } else { 0 }` gives 2. Only the arm where
the test proves a list can read the children. Bind another local to
`AssertPresent(At(root, 1))` there and test it independently. A leaf and
an empty node both have degree zero, but only the node passes the test.
This requires an alias with an integer leaf and a list of the same alias.
A possibly missing child, a mutable local or an unguarded `Length(root)`
still declines.

A named JavaScript function can take a present tree and return one
under the same declared alias. This includes a recursive call. For
example, given a binary tree, these functions pass it through and
count its leaves.

```epsil
function echoTree(t: tree) -> tree { t }
function leaves(t: tree) -> integer {
  if t is list { leaves(t[1]?!) + leaves(t[2]?!) } else { 1 }
}
```

The alias does not promise two children. Each `?!` asserts presence at
the read. An unchecked call such as `leaves(t[1])` declines.

A tuple or dictionary literal can hold a present tree in a field. For
example, `function annotate(t: tree, cost: integer) { {root:t, cost:cost} }`
lets a caller pass `annotate(t, 10).root` to `leaves`. A pair `(t, t)`
holds two trees. Nested records and fold accumulators keep the alias.
Both arms of a conditional and every step of a fold must use the same
alias for that field. A possibly absent child needs a presence assertion
before storage. To inspect a field, bind it first, as in
`let node = info.root; if node is list { length(node) } else { 0 }`.
The compiler narrows the local. A test directly on `info.root` can decline.

At a typed argument or result, a list of trees can stand for one node.
The compiler checks each child against the same alias and each constant
leaf against the declared refinement. This applies separately in each
arm of a conditional. For the binary tree above, the following function
returns `[[0, 0], 0]`.

```epsil
function mirror(t: tree) -> tree {
  if t is list { [mirror(t[2]?!), mirror(t[1]?!)] } else { 0 }
}
```

The result `[t, t]` can share a child. An unproven leaf, a possibly
absent child, a distinct alias with the same definition or a recursive
host input still declines.

### A value of a type known only when the code runs

On `javascript` (not in the `bigint` mode), an `If` or a `Which` whose arms
belong to distinct kinds compiles when the program moves its value, tests
it or reads a field or length common to all alternatives. The kinds are number (integer or real), boolean, string, flat
list of scalars, tuple and dictionary. The code uses the value of the arm
taken. With `x: real` and

```
function g(x: real) { if x > 0 { 1 } else { true } }
```

`g(x)` gives `1` at `x = 2` and `true` at `x = -2`, as the interpreter does.
The MathJSON form `If(n < 0, False, If(n < 3, 0, True))` with `n: integer`
(GitHub #638) gives `false`, `0` and `true` at `n = -1`, `1` and `5`.

**A choice in a field.** A positional tuple or dictionary literal can
store a present choice. With `g` above, both `(3, g(x))` and
`{score: g(x)}` compile. Read the field into a local and test it before
arithmetic. Each position can hold its own choice. When two records
join, corresponding choices must have the same alternatives, including
list lengths and nominal identities. A list of choices as a field declines.
An absence test of a positional tuple declines when every position can
select a number and a choice leaves it unclear whether all are NaN.

**A record as an alternative.** A tuple literal has positional fields,
a dictionary has named fields and a nominal tuple retains its declared
type. In a record used as an alternative each field must be a number,
boolean or string. A choice can carry one positional tuple
layout per arity, one dictionary layout and several distinct nominal types
with named fields. Two such types can have identical fields. For example,
`v is Pt` distinguishes `Pt(1, 3)` from `Vec(1, 3)` even when both types
declare `x` and `y`. The compiled program tracks the constructor identity
privately when a test needs it. The result is an ordinary JavaScript object.

When the alternatives are a pair and a triple, a test that selects the
pair compiles to a length comparison. The static type must establish that
the fields match. For example, a pair of reals could contain integers,
so a test for a pair of integers declines if the field types leave that
question open. No test inspects the coordinates to decide their types.

A positional tuple and a list both return ordinary JavaScript arrays.
When a test must tell them apart, the compiled program privately tracks
tuple identity. For example, `v is tuple` distinguishes `(1, 3)` from
`[1, 3]`. A missing-value test also needs the distinction because a
nonempty tuple of NaNs is absent and a list of NaNs is present.

**Shared reads.** When every alternative is a positional tuple or flat
list, `Length` reads the array length directly. `At` with a constant integer
index, `First`, `Second`, `Third` and `Last` compile if the index is in
range on every branch and the selected fields have compatible scalar
types. Negative indices count from the end of each alternative. A pair
and a triple both have a last field, but only the triple has a third field.

`Field` can read the same name from different named tuples and dictionaries
even when the field positions differ. The field types must agree, with
integers and reals allowed together. These reads require a present value.
A selection that can miss needs `AssertPresent` or a present fallback
before the read.

**Moved.** The value can be:

- the result of the compiled expression, of a block or of a user function,
  with no declared result or with one declared as the union
  (`-> integer | boolean`);
- the value of an arm of another conditional that is moved;
- the value of a local of no stated type that no statement writes
  (`let v = g(x)`), or of a local declared with the union
  (`let v: real | string = 0`), which an arm of a conditional can write
  (`if x > 0 { v = "pos" }`);
- an element of a flat `List` or the result of a callback of a one-source
  `Map`. For example, `Map(i ↦ If(i < 2, 0, True), Range(1, n))` gives
  `[0, true, true]` at `n = 3`. The list can be returned, held in a local,
  passed to a function that holds it whole, mapped over, counted with
  `Length` or read at one position with `At`, `First`, `Second`, `Third`
  or `Last`. `Reverse`, `Take`, `Drop`, `Rest` and `Most` move whole elements
  and preserve their alternatives for a later test. A list-valued element
  stays in one position. A selection outside the list gives `undefined`. A selection
  that can miss needs `AssertPresent` or a present fallback with `Coalesce`
  before a type test. `IsMissing` tests for absence directly.
- an argument of a parameter of a user function that holds the type of its
  argument: a parameter of no stated type, of type `any`, or of a union type
  (R4). The function is compiled once for the value.

For the mixed list `L` produced by the `Map` above at `n = 3`,
`Filter(L, v ↦ v is boolean)` gives `[true, true]` and
`Fold((a, v) ↦ a + If(v is boolean, 1, 0), 0, L)` gives `2`.
With `p = v ↦ v is boolean`, `Count(L, p)` and `CountIf(L, p)` give 2,
`Any(L, p)` gives true, `All(L, p)` gives false and `IndexWhere(L, p)`
gives 2, the first matching position. `Count(L)` and `IsEmpty(L)`
read only the length. Without a predicate, `Any` and `All` still require
boolean elements. The predicate must return a boolean. The filtered list keeps the input
element type, so a subsequent callback must still test an element before
using it as a number. A seeded fold can bind a mixed element. A seedless
reduction over the same list still declines.

**A choice in a fold.** On JavaScript a seeded fold can carry one present
choice across iterations. The seed can already be a choice, or the type
inferred for the accumulator can establish its alternatives.

```epsil
function sample(n: integer) {
  fold((a,i) => if i > 3 { i } else { a }, false, 1..n)
}
```

At `n = 0` the range is empty and the result is the seed. The result
remains `false` through 3, then equals 4 at 4 and 5 at 5. The inferred
accumulator type is `boolean | integer`. The same rule accepts scalar
alternatives with one flat list arm, or a choice of named tuples with
scalar fields. The step can test the accumulator with `is`.

The seed and step must both fit the chosen representation. A step that
adds an arm to an existing choice or changes a promised list width
declines. So do possibly absent choices and host list arms. A broad
numeric type such as `number` alone cannot establish a real arm.

On JavaScript, `Find(L, p)` on a mixed list returns the first matching
element, or `undefined` when nothing matches. A materialized list can
happen to contain only numbers, in which case the interpreter can report
the miss as `NaN`. Both spellings denote absence. A type test on the result
requires a present fallback with `Coalesce` or a check with `AssertPresent`.
The predicate does not narrow the result type.

A list arm can be a literal or an array the compiler builds, including a
numeric `Range`, `Map` or `Filter` of variable length. For example, after
`let v = if n == 1 { false } else { 1..n }`, the expression
`if v is list { length(v) } else { 0 }` gives 0, 2 and 3 at integer inputs
1, 2 and 3. Only the list branch reads the array length.

The list can contain numbers, booleans or text. For example,
`function items(n: integer) -> integer | list<string> { if n == 1 { 0 } else { ["a", "b"] } }`
returns `0` at 1 and `["a", "b"]` at 2. After a test of `v is list`,
the ordinary rules for string list reads apply. All list branches must
have compatible element types. An empty list gives no evidence of its
element type at run time.

Lists of different lengths can share one list arm.
For example, `If(n == 1, False, If(n == 2, [1, 2], [1]))` gives
`false`, `[1, 2]` and `[1]` at the same inputs.
A named function can return the same choice, with an inferred result or
a declaration such as `boolean | list<integer>`. A fixed width in the
declaration still requires proof of that width in the body. The declaration
can be wider than the value: with `a, b: real`, a body that gives `[a, b]` or
`-1` compiles with the result
`integer | list<list<number> | nan | real | signed_infinity>`.

A list arm takes one position in the enclosing list. For example,
`If(n == 0, 0, [1])` gives `0` or `[1]`. A copying `ReplaceAt` can introduce
this choice, and `Join` can concatenate lists with compatible elements.
The replacement list of such a `ReplaceAt` is a list literal or a list of no
element: with `L = [1, 2, 3]`, `ReplaceAt(L, 2, [])` gives `[1, [], 3]` (#638).
A replacement list of a run-time length (`Range(1, n)`) declines ("a
replacement of unknown representation"). `Join` takes each element of a list
literal of elements of two types as an element of the result:
`Join([1, []], Range(1, n))` gives `[1, [], 1, 2]` at `n = 2` (#638). Such a
literal nested in another (`[1, [2, []]]`) still declines ("arms of two
types").
An empty-seed fold that appends one such conditional per step compiles
when the item is pure and independent of the accumulator. Building a
deeper tree from the previous element still declines.

**Tested.** `v is T` of a name `v` that holds such a value compiles to one
test of the kind of the value (`typeof v === 'boolean'` or `Array.isArray(v)`), when `T` holds
every value of some kinds and no value of the others. In the arm of the
`If` or of the `Which` that the test selects, `v` is a value of those kinds;
in the other arm, of the other kinds. A value of one kind is read as any
value of that type:

```
function h(x: real) { let v = g(x); if v is boolean { 0 } else { v + 1 } }
```

`h(x)` gives `2` at `x = 2` and `0` at `x = -2`. The condition can be the
test, its `Not`, an `And` of tests and other conditions (which says nothing
in the `else` arm), or an `Or` of them (which says nothing in the `then`
arm). This is the one place where the compiler reads a path of control
flow: the condition of the conditional whose arm it lowers. It does not
follow an assignment or a test stored in a local:
`let b = v is boolean; if b { 0 } else { v + 1 }` declines.

In a callback over mixed elements, `v is string` selects the string forms of
`Length`, `StartsWith` and `EndsWith` in the matching branch. For example,
`if v is string { length(v) } else { 0 }` gives 3 for `"a🌱b"`.

**Every other read declines**, so the program can compile where it tests the
value first: an operand of an operator (`g(x) + 1`, `g(x) == 1`, `!g(x)`,
`sin(g(x))`), a condition, an index, an argument of a parameter of a declared scalar type
or of a function of the host. The cause names the type and the remedy: "a
value of type `integer | boolean`, known only when the code runs, read by an
operator: test its type first (`if v is boolean { … }`)". A conditional
whose value is an operand is not made such a value at all, and keeps the
cause "arms of two types". These cases decline too:

- an arm that is a host list, a nested list, a nested record, a complex
  number, a colour or `Nothing` (R3);
- `v is integer` where the number can be a real (`if x > 0 { x } else
  { "neg" }`): one test does not tell an integer from a real;
- a write of `v` in the arm that a test of `v` selects, a loop that writes a
  local declared with the union, and a local of no stated type that a
  statement writes;
- a recursive function whose declared result is the union;
- an input declared with the union (R4), `glsl`, `interval-js` and the
  `bigint` mode ("arms of two types").

A `Which` with no `True` clause whose clauses are booleans gives `NaN` where
no clause holds, as a conditional of numbers does; the interpreter gives
`Missing` ("Caveats of compiled code").

A result of such a type is not a number of a batch: `broadcast()` refuses
it as it refuses a string result, and `runAsync()` runs it in the calling
thread.

### Constant lists and matrices

JavaScript compiles `Zeros(d1, …)`, `Ones(d1, …)`, `Fill(v, d1, …)`,
`IdentityMatrix(n)`, `ZeroMatrix(m, n)` and `OnesMatrix(m, n)` (`n` is `m` when
it is left out) to a loop for each axis. Each extent has the integer lane and
is evaluated once, and so is the value of `Fill`: `Fill(Random(), 3, 4)` is one
draw. An extent of 0 or less is an empty axis for the first three
(`Zeros(2, 0)` is `[[], []]`). For the other three it is an error of the
interpreter: a constant one declines, and one known at run time throws
`RangeError: expected-positive-integer: a matrix of 0 rows or columns`. The
ordinary list size limit applies. These decline: an extent that is known only
to be real, three axes or more unless each extent is a constant, two axes of
a run-time length whose elements are booleans, points or lists, the interval
mode, and the shaders. The `bigint` mode compiles them with `bigint`
elements, also where the rows have a run-time length (`IdentityMatrix(n)`,
`Zeros(2, n)`; "The `bigint` mode", "Lists of lists of run-time length").

### Bounded row indices

On default JavaScript, a numeric matrix with a known row count can
supply a row inside a loop or comprehension over `1..n` when the
positive integer end is known and fits the matrix. A forward scan
starting at 1 can also prove its final index. With three rows, after
`while k < 2 and k < n { k = k + 1 }` both `A[k]` and `A[k+1]` are
in range if `k` started at 1. The test must bound every increment.
Replacing `and` with `or` loses that proof.

### Distinct numbers and strings

Default JavaScript can bind a local `SetFrom(…)` once if every use lists
its elements with `ListFrom` or performs a supported membership test.
Reassigning that set, indexing it or passing it to another function
declines. An integer membership test can use a set of bounded integer
array cells collected by a comprehension. `SetFrom` enumerates the cells
before a later store. A lazy comprehension on its own has no such
guarantee.

A set of integers compiles on JavaScript, the `bigint` mode included:
`Set(a, b, …)` of integers (`set()` too), `Union` of such sets, and a
local of no stated type whose value is one. The code holds the ascending
list of the distinct elements. Only `Element(x, S)` and `NotElement(x, S)`
of an integer `x`, `Length(S)`, `ListFrom(S)` and `Union` read it, and a
write of the local replaces it with another such set, also in a loop:

```epsil
f(n: integer) = do {
  let seen = set()
  let m = n
  while m != 1 and m not in seen {
    seen = union(seen, set(m))
    m = integerDigits(m) |> _^2 |> sum
  }
  m == 1
}
```

`ListFrom(S)` gives the elements in ascending order: the interpreter
evaluates each of these sets to a `Set`, which lists its elements in that
order.

Every other read of such a local declines (`sum(s)`, `for x in s`, the
set as the value of the program), and so does a set with an element that
is not an integer, a tested value that is not an integer (`1.5 in s`;
also `n in s` for a parameter `n` of no stated type that reads an element
of `1..oo` in the default mode, where that element is a real number), a
local declared `set<integer>`, and `Intersection`, `SetMinus` and the
other set operators.

In default JavaScript mode an unfiltered comprehension over numeric
pairs can ignore either coordinate with `_` when the body does not
read it. The last clause of a two-clause comprehension can bind one
integer pair from `[xs[i]]` after `i in 1..length(xs)`. The same list
must supply the length and the item.

The interpreter can evaluate the bounds of a range repeatedly when
enumerating a comprehension. A clause source with writes or without a
purity proof declines, including a call to a helper that builds a local
array. To compute such a bound once, bind the result before the
comprehension and use the name in the range.

For a `list<string>`, the compiler normalizes each element, orders the
strings by descending UTF-16 code units and removes adjacent duplicates.
An outer `Sort` gives ascending order. A local list made from such a set
can grow by joining lists of strings. A pure two-argument comparator
can sort strings. In a comprehension, a count of one can prove the
first filtered string is present. Both calls must use the same list
name, parameter and pure predicate.

`SetFrom(L)` can also be a program result (an array for the host) or
the argument of `ListFrom`. It takes one source. For a
literal list of finite real numbers, the engine determines equality and
order before conversion to JavaScript. Even when two values round to the
same number, both positions survive if the engine considers them distinct.
A pure real `Repeat(v, n)`, `Zeros(n)` or `Ones(n)` with an integer count
builds zero or one element. A repeated draw still runs once per copy.

An integer list input compiles in canonical order. Default JavaScript also
handles the average ranks used by the statistics application's Mann-Whitney
test. A rank is half a sum of positions, counts and integer offsets. When
the sum fits a safe integer and the literals survive conversion, the set
lists whole ranks first and half ranks second, each in ascending order.

For a real list input
use `Sort(ListFrom(SetFrom(xs)))`. A numeric sort puts the values in a
single order, whereas a set groups them by kind. A column read from a
list of real lists also works. The compiler follows reads through function
calls and declines if rounding could change the number of distinct values.
For example, `[0.1 + 0.2, 0.3]` can give two distinct machine numbers
where the interpreter has one. A matrix as the source, multiple sources
and other targets decline.

### Lists of numeric tuples

On JavaScript, a local declaration such as
`let pairs = [(random(), random()) for k in 1..n]` draws twice per
iteration at the declaration, even if the list is never read (CE-3190).
The local must stay unchanged after the declaration. The range must
have no effects and the comprehension must have no guard. An inline
comprehension of draws can be lazy and still declines. Seeded code
retains the `seeded-draw-order` warning.

JavaScript follows transparent aliases of a list and its tuple element for
a local written whole and for a function result. The list has a variable
outer length and a fixed tuple width. An initializer can also establish
that layout. See [List updates](#list-updates) for indexed replacement.

In default JavaScript, an inferred local can also hold a list of
tuples whose components are all numeric vectors of one fixed width.
An inferred result with unknown tuple components can return this list.
For example, the Kepler trajectory contains pairs of position and
momentum vectors. Each write must preserve the tuple arity and vector
width. Replacing the list with an empty list declines.

In a loop carrying such a list, other numeric lists that start at the
vector width must retain that width on the next iteration. An unrelated
list growing from the same width can therefore cause a decline.

## Fail closed

Lowering declines symbolic calculus and equation solving with pending
formula requests, including those inside another closed form. A stored
formula (`D(a, x)`) and a parameter in a formula (`p ↦ D(2p, x)`) need
the value from the caller. Evaluating the request while
lowering could run user code too early. A quoted body with known effects
also declines because a numerical kernel could run a call that symbolic
evaluation preserves.

Compilation is an optional acceleration route. A target emits code only when
it can give the interpreter's value within the caveats above, with the
interpreter's effects and evaluation count. Unsupported heads,
representations, guards, or numeric lanes decline with a structured
diagnostic. They never emit code that gives a wrong finite value or a wrong
shape for a program with inputs of their declared types.

A structured Epsil program computes the elements of a `map`, a `filter` or a
comprehension at once. The interpreter computes them when they are read: after
the other operands of a list or a call, and never when nothing reads them.
`checkViewEffects()` (`src/epsil/machine-view-effects.ts`) declines the program
when that difference can change a result: an element changes a variable or an
object, prints, or draws a seeded random number, and something else reads or
changes the same state in the meantime. With `t` a function that counts its
calls, `[map(t, [1, 2]), t(9)]` declines, and
`[listFrom(map(t, [1, 2])), t(9)]` compiles.

The interpreter evaluates an expression that gives the function of a `map`, a
`filter`, a `scan`, a `flatMap`, a `tabulate`, a `takeWhile`, a `dropWhile`, a
`reduce`, a `fold`, a `maxBy`, a `minBy`, an `any` or an `all` again for each
element, and the compiled program would evaluate it once. `checkViewEffects()`
declines when the number of evaluations can change a result: the evaluation
prints, draws a random number or changes a variable, makes a function that
changes a variable which is new at each call, or reads a variable that the
function changes (`map(if n > 0 { f } else { g }, xs)`, where `f` changes `n`).
With `function acc() { let s = 0; k => do { s = s + k; s } }`,
`map(acc(), [1, 2])` declines, and `listFrom(…)` around it does not help.
`map(x => acc()(x), [1, 2])` compiles and gives the interpreter's value,
`[1, 2]`. After `let g = acc()`, `map(g, [1, 2])` compiles too, and gives
`[1, 3]` in both.

For a call, for `print`, or for a comparison, the interpreter does not list a
view longer than `ce.maxCollectionSize` (10,000 by default). If computing the
elements has an effect, the compiler needs an upper bound on the length. For
example,
`print(map(t, linspace(0, 1, 10001)))` declines, as does
`print(map(t, 1..k))` when the program changes `k`. To run the callback
for every element, write `print(listFrom(map(t, 1..k)))`.

In a structured Epsil program, a statement whose value is an error ends the
body of its function, as in the interpreter: the compiled function returns the
error, and an assignment stores nothing. As in the interpreter, a failed
assignment of one element of a list or a dictionary (`xs[1] = numberFrom(s)`)
does not end the body. Only `RuntimeError` and `numberFrom`
make an error value, so `machineErrors()` (`src/epsil/machine-errors.ts`) finds
the statements that can have one, and only those get a check. For a statement
of the program, the interpreter reports the error and runs the next statement.
A compiled program cannot report it: the program declines when the statement
calls a function whose last expression can be an error, and otherwise throws
the error when it occurs. The error of the last statement is the result of
the program.

A call with an argument that is an error has that error as its value, and does
not run: with `function f(s) { print("in"); 3 }`, `f(numberFrom("bad"))` is the
error and prints nothing. All the arguments are computed first, and the first
error is the value. The same rule applies to a constructor, a pipe, `print`,
`==`, `!=` and the other functions of the runtime, except `isError` and the
functions that make a collection of their arguments (`append`, `set`). An `if`,
a `while` and a `for` with an error as the condition or the domain have that
error, and `and` and `or` give it unless another operand decides the result.
`machineErrors()` finds the operands that can be an error, and only those get a
test. When a collection can hold an error, a function used as a callback tests
its parameters. Arithmetic, the comparisons of order, the functions of one
number, `implies`, `nand` and `nor` have no test: they throw for an error.

A function of the runtime that compares the elements of a list, or that calls a
predicate on them, does not take an error for another element. `contains`, `in`,
`any`, `all`, `==` and `!=` give the answer that a valid element decides, as in
the interpreter (`contains([numberFrom("bad"), 2], 2)` is `true`), and otherwise
throw the error. `indexOf`, `indexWhere`, `count` of a value, `unique`, `tally`,
`dedup`, `union`, `intersection`, `sort`, `minBy` and `maxBy` throw it too.
`machineErrors()` does not follow such an error, so an operand after it cannot
decide: `contains([numberFrom("bad"), 2], 5) or true` throws, where the
interpreter gives `True`. `find`, `max`, `min` and `median` have the error as
their value. For `filter`, `takeWhile`, `dropWhile` and `chunkBy`, an error of
the callback is an element of the result:
`length(filter([1, 9], x => x == numberFrom("bad")))` is 2.

An assignment to an element (`b.xs[1] = 9`, `m[1][1] += 9`) whose target does
not start with a variable, or meets an array on its path, stores a cell of an
array in place. When the last collection of the path is a list, a dictionary or
another value, the compiled program throws `immutable-value-assignment`, where
the interpreter gives that error. The array is found before the value is
computed. In an assignment to a tuple of targets, the objects and the indices of
all the targets are computed before the values, as in the interpreter.

The value of `a[1] += 5` as the last statement of a body is the new value of the
cell when `a` holds an array, and the changed list when it holds a list. The type
of `a` does not always tell which, so the compiled code reads it from the value
of `a`, once, and only for the last statement.

With fallback enabled, a decline returns an interpreted runner. With fallback
disabled, the decline is visible to the caller. Runtime exceptions from
successfully compiled user code are not silently reinterpreted.

**What is guaranteed.** For a well-typed expression whose inputs are
supplied and hold values of their declared types (or, for an input with no
declaration, the type that the engine infers), the compiled value is the
interpreter's value within the caveats above. An expression that has a sub-expression that is invalid,
or whose static type is `error`, declines on every target: `"ab" + u` and,
with `ADD = (x, y) ↦ x + y`, `ADD("ab", u)` both decline. The result of the
decline has the token `ErrorCode` in `unsupported`, which a host reads to tell
an error in the expression from an operator that has no lowering; its
diagnostic has the code
`'static-type-error'` and the kind `'correctness'`. The check walks into every
operand, which includes every `If`/`Which` branch, the bodies of function
literals and the values of a dictionary: `If(u > 1, ADD("ab", u), 1)` declines,
also when the branch is not taken. It also walks into the body of each user
function, and into the stored value of each symbol, that the code reaches by
a name that is free where it occurs (the compiler emits that body and
inlines that value). A name bound where it occurs (a parameter, the index of
a `Sum`, a name that a `Block` statement assigns, after that statement, a
`vars` key, a function or an operator that the caller replaces) is not
followed to its global definition. Every node, a bound symbol and a call of
a bound name included, still declines when its own static type is `error`.
Type inference can read that type from the global definition of the name, so
this simple version can decline where the interpreter has a value: with a
global `G` whose body has the type `error`, `G() + u` declines; a symbol that a `Block` assigns, such as `v` in
`Block(v := 1, v + 1)`, declines in the same way when its stored value has
the type `error`. The value of an assignment reads the outer name:
`Block(G := Equal(G(), 1), G)` calls the global `G`. The check does not go
into a `Hold`.
Every other case is unspecified: the compiled code can give any value,
`NaN`, or throw, and the host validates its inputs if it needs to.

- An error that the static type does not show: `If(u > 1, "ab", 1) + 1` (its
  static type is `integer`) can give `"ab1"` on `javascript`;
  `Sum(p, k = 1..u)` with `p: boolean` can give `2`.
- An input value outside its declared type: `"ab"`, `true`, `[1, 2]` or
  `{re, im}` for an input declared `real`.
- An argument value outside the declared type of the parameter that it
  binds (user decision 2026-11-19, CE-1503). The interpreter checks the
  argument at the binding; the compiled code does not. With `E:
  list<nan | real>`, `((H: list<real>) ↦ Length(H))(E)` at `E = [NaN]`
  gives `1` on `javascript`, where the interpreter gives
  `Error(incompatible-type, list<real>, vector<nan^1>)`. The host keeps the
  arguments within the parameters' types if it needs the interpreter's
  value.
- A non-finite value for an input declared `real` (`real` holds only finite
  values). Today the `javascript` target computes with the IEEE value, as it
  would for an input declared `real | signed_infinity | nan`, and a GPU
  target can assume a finite value (`a - a` is `0`, `a/a` is `1`). This is
  an observation, not a guarantee. `NaN` and `±Infinity` keep their meaning
  in an input declared `real | signed_infinity | nan`.

  On GLSL a call of `sin`, `cos`, `max`, `min` or `clamp` is the built-in,
  whose value for a non-finite or `NaN` argument the GPU decides: the
  compiler has no NaN-safe helpers.
- A value outside a declared range (`7` or `-2` for `real<0..5>`): every
  target may use the range. `javascript` and GLSL drop `|x|` for `x` in
  `real<0..5>`
  (`Abs(x)` at `x = -2` gives -2), takes the real function of it in the
  complex mode, and GLSL drops the domain guard of a logarithm of an input
  declared `real<1..9>`.
- An input left out: with `x: real`, `x > 0` gives `false` on `javascript`
  for `run({})` (see R5 in "Shapes are settled at compile time", and
  `docs/ERROR-MODEL.md`, "An unsupplied variable").

**One exception: a `number` result of the `bigint` mode.** In the `bigint`
compile mode of the JavaScript target, a `bigint` or a `boolean` result is
the value of `evaluate()`. A `number` result (`NaN` or `Infinity`) means
that a sub-expression had no finite value, and it need not equal the value
of `evaluate()`: with `n: integer`, `n! > 5` at `n = −1` gives `Infinity`,
and the interpreter gives `False`. A `bigint` cannot hold a non-finite
value, and the one catch that returns the `number` skips every operator
between the pole and the result. In the same mode, a quotient or a power
whose value the code needs as an integer and that is not one (`n/2` at an odd
`n`, `2^m` at `m < 0`) throws a `RangeError` at run time, where the
interpreter gives the rational: the code gives no value there, never another
value. A quotient under `Floor`, `Ceil`, `Round` or `Truncate`, or in a
comparison with a constant, is computed exactly and does not throw. See
"Compile modes", "The `bigint` mode".

**An input with no type declines.** The compiled code reads each input (a
free symbol of the code, as `freeSymbols` lists it) in one shape, and the
shape comes from the type of the input. An input whose static type is
`unknown` or `any`, because nothing declares it and the compiled expression
requires no type of it, declines on every target: with `M` undeclared, `If(M < 3, M, 0)`
declines, where the code read `M` as a number and gave `0` for `M = [1, 5]`
(the interpreter gives `[1, 0]`). The `unsupported` list of the result has
the name of each such input (`["M"]`), and the diagnostic has the code
`'untyped-input'` and the kind `'correctness'`. A host declares the input
(`ce.declare("M", "real")`), or commits the types that its expressions
require with `ce.infer()`, before it compiles.

An input with no declared type has the meet of the types that its
occurrences require: the occurrences in the compiled expression, in the
assigned values that the code folds, and in the bodies of the functions that
the code calls. A type that only another expression requires is not used,
because boxing writes no definition: after `a = ce.parse('x + 1')`,
`compile(ce.parse('x > 1'))` declines with `'untyped-input'`, and compiles
with `x: number` after `ce.infer([a, b])`, where `b` is the second
expression. The result of an operation (`subs()`, `simplify()`, …) does not
carry the types that the operation required of a symbol that the host made
before it: with `q = ce.symbol('q0')`,
`compile(ce.parse('a \\cos(x)').subs({ a: q }))` declines, and
`ce.infer()` of that result does not type `q0`; the host declares `q0`. A
name of the library that an expression reads as a variable (`N` in `N + 1`)
has no type until it is declared, so `compile(ce.parse('N + 1'))` declines.

A declared union of shapes
(`real | list<real>`) is a type: it is not named in `unsupported`, and the
compilation declines (R4). A parameter of a
function literal, of a user function or of the root function is not an input
and is not refused for its type alone: `t ↦ 2t` compiles, and a list passed
to its untyped parameter is a value outside the type that the body implies
(`2t` reads a number), so the result is unspecified. The same holds for a
positional parameter of a root function literal whose uses give it a number
type (`x ↦ Sin(x)`, `(x, y) ↦ x + y`) or no type (`unknown`: `x ↦ x`,
`x ↦ f(x)` with `f` a user function of an untyped parameter). When its uses
give it a type that admits a list, the compilation declines with
`'untyped-input'` and the name of the parameter in `unsupported`, as for an
input: `A ↦ Transpose(A)` (`A` is `value`) and `v ↦ Norm(v)` (a union of a
number and a tensor) decline, where the code read a list there as a number
(`v ↦ Norm(v)` gave `NaN` for `[3, 4]`; the interpreter binds a list at an
untyped parameter whole and gives `5`). The host declares the parameter:
`(A: matrix<real>) ↦ Transpose(A)` compiles and gives `[[1, 3], [2, 4]]`
for `[[1, 2], [3, 4]]`. When its uses give it the type `matrix`
(`A ↦ Determinant(A)`, `A ↦ Inverse(A)`: the type of the literal is
`(A: matrix) -> …`), the parameter is an input of that type on
`javascript`, a matrix of real numbers of run-time size, as an input of no
declared type has the type that its occurrences require:
`A ↦ Determinant(A)` gives -2 for `[[1, 2], [3, 4]]`, and
`A ↦ 2·Inverse(A)` gives `[[-4, 2], [3, -1]]`. Uses that give it a union
that holds a matrix (`A ↦ Trace(A)`: `tensor | value`;
`A ↦ MatrixMultiply(A, A)`: `matrix | vector`) or a collection
(`A ↦ Sum(A)`) decline. A transparent alias of `unknown` or
`any` (`ce.declareType("U", "unknown", { alias: true })`) is that type, so
an input declared `U` declines. A local of a block or of a function body
(a name that it declares, or assigns first at its own level) is not an
input. The variable of an indefinite integral (`\int x^2 dx`) is an input,
with the type of its declaration outside the integral. The compiled code
never writes an input: a write to a name that the code does not declare
declines (see "Block locals" below). The
check runs after the code was generated: when the expression also declines
for another reason (an operator with no lowering, a value with no settled
shape, a timeout), that reason is the `error` and the diagnostic, and
`unsupported` also has the names of the inputs with no type. In both cases
the compilation declines.

**A value with no settled shape declines.** The compiled code gives each
value one shape, which its static type settles. An `If`, a `Which` or a
`Match` whose branches have conflicting shapes (a number and a list, a point
and a list of points) declines outside the JavaScript exception above.
For example, `If(x > 0, [1, 2], 3) + 1`
declines, also when the conditional is in the
body of a user function that the code calls. The `unsupported` list has the
conditional as `toString()` writes it, and the diagnostic has the code
`'unsettled-shape'` and the kind `'capability'`. The values that a function
body or the root can give (the value of each `Return` that belongs to it,
also through a `Loop`, and its last value) are compared in the same way,
and a `Return` of a
nested function literal belongs to that literal: with `M: list<real>`,
`At(Apply(a ↦ Block(If(Length(a) > 1, Return(First(a))), Reverse(a)), M), 1)`
declines, because the body gives a number or a list. This simple version
compares only the branches whose type settles a shape: a branch of type
`unknown`, `any`, `broadcastable<T>` or a union of shapes is not compared,
and a
conditional over a collection condition, which selects element by element,
is not checked when its branches change nothing. When a branch of such a
conditional assigns a name or has a `Return`, a `Break` or a `Continue`, it
declines with the code `'unsettled-shape'`: the compiled code cannot run a
branch for some elements only. With `L: list<real>`,
`Block(p ≔ 0; If(L > 0, p ≔ 5); 2p)` declines. A condition of type `any`
can be a list, and the interpreter then selects element by element: with
`M: list<any>`, `Block(p ≔ 0; If(M[1], p ≔ 5); 2p)` declines. A condition
of type `unknown` (an untyped parameter of a function literal) declines on
JavaScript, which does not test at run time that it is a boolean (R5); on
the other targets it is read as a boolean, so the branches of its
conditional are compared as alternatives.
On the targets that are not shaders, a conditional whose
value the code discards is not checked: a statement of a `Block` that is not
its last one, the body of a `Loop`, and a branch of such a conditional:
`Block(Declare(n, "real", 0); If(x > 0, [1, 2], 3); n)` compiles on
JavaScript. A conditional whose condition is a list (an element-wise
selection) declines: with `F: list<boolean>`, `If(F, (1, 2), (0, 0))`
declines ("a list where a scalar is required"). An input whose type admits a
point and another shape declines (R4): `Abs(q)` with
`q: list<number> | tuple<number, number>`, and, with `p` undeclared,
`PointList(p.y, p.x)`, which infers `collection<any> | tuple` for `p`.

The compiled code gives each variable one representation, which its type
selects. So, in one scope, the values that the code assigns to a name, and
the type of the name (declared, or inferred from its uses), must have one
shape class: a number, a complex number, a string, a list, a point or a
matrix. The length of a list is not part of its shape, so a local assigned
`[1, 2]` and then `[1, 2, 3]` compiles. Otherwise the compilation declines
with the code `'unsettled-shape'`. A reassignment with a value of another
type is a static error of the language (`assignment-type-mismatch`), so
`Block(p ≔ 0; p ≔ [1, 2]; p)` and `Block(Declare(p, "real", 0); p ≔ (x, 2);
p)` decline as invalid expressions. A number and a complex number are both
of the type `number`, so the static error does not separate them, and
this check does: with `x: real`, `Block(p ≔ 1; If(x > 0, p ≔ √(-x)); p)`
declines in mode `strict` (see "Block locals" below). A type that a `Declare` states and that admits
several shapes (`real | list<real>`, `broadcastable<number>`) is not
checked, as a declared union of an input is not refused. The parameter of a
function literal has the type of the parameter (and, for a literal that
`Apply` applies where it is written, the type of each scalar argument), so
`p ↦ Block(Loop(p ≔ [i, i], i ∈ [1, 2, 3]); 2p)` declines. A name is a new
variable only where it is certainly one: a parameter of a function literal,
a name that a `Declare` of a `Block` declares (in that block), and the index
of a clause. Every other occurrence of a name is the same variable, so two
locals of the same name with no `Declare`, in two function bodies, are
compared as one. This is the simple, sound version of the rule (ROADMAP
CE-724 lists what a precise version would accept).

A local whose first value has the type `unknown` (an untyped parameter of
a function literal) keeps the type `unknown`: a later value does not narrow
it. Such a local selects no representation, and the compiled code reads
each use of it as a number. So when the code also gives it a value of
another shape (a list, a point, a matrix, a string), the compilation
declines with the code `'unsettled-shape'`: with `t` untyped,
`t ↦ Block(Declare(q, "unknown", t); If(t > 0, q ≔ [2, 3]); 2q)` declines.

Some assignments decline with the code `'unsettled-shape'` whatever their
shapes, because the interpreter and the compiled code do not agree on their
effect:

- In the body and in the clauses of a `Comprehension` (except the source of
  its first clause), in the clauses of a `Sum` or a `Product`, and in the
  integrand and the bounds of an `Integrate`, an assignment of a name of an
  enclosing scope, a `Return`, a `Break` or a `Continue`. The interpreter
  evaluates the body of a `Comprehension` in a scope of its own, so
  `Block(p ≔ 0; Comprehension(Block(p ≔ 5, i), i ∈ [1]); p)` is `0`; the
  compiled code of the integrand of an `Integrate` is a function of its own,
  where the interpreter changes the outer name. A name that the part binds
  (a name that a `Block` of the part declares, a parameter or a loop index of
  the part) is not a name of an enclosing scope. A local that a block of the
  part assigns with no `Declare` counts as one (ROADMAP CE-721). A `Return`, a
  `Break` or a `Continue` in the body of a `Sum` or a `Product` declines too:
  the compiled body is an expression, not a loop body (CE-721).
- In a function literal, an assignment of a name of an enclosing scope (or
  of an element of one), or a `Break` or a `Continue` that leaves it. In a
  callback (`Filter`, `Map`, `Tabulate`, `Limit`, …) the two do not agree:
  for `Filter` the interpreter does not run the callback when the result is
  not used, and for `Limit` the compiled code does not change the outer name
  (CE-720). A function can reach a callback operator in many ways (stored
  and passed by name, behind an `If`, returned by another function), so
  every such literal declines: a callback, the value of a `Declare` or an
  `Assign`, a function returned by another one, and the body of a user
  function that the code calls. Two are exempt: the root of the
  compilation, and a function that `Apply` applies where it is written,
  whose body runs once as inline code. That one still declines when a
  `Break` or a `Continue` leaves it, or when an argument is not known to be
  a scalar (it can then map over the argument and run its body zero or more
  times) and it assigns a name of an enclosing scope. A local of a function
  or of a block (a name that it declares or assigns first, with a binding
  of its own) is not a name of an enclosing scope: two user functions that
  each assign a local `t` compile.
- In a function literal, an assignment of the index of a `Loop`, a `Sum`, a
  `Product`, a `Comprehension` or an `Integrate` that encloses the literal
  (CE-723).
- In a branch of an `If` or a `Which` whose condition can be a collection,
  an assignment, a `Return`, a `Break` or a `Continue` (CE-722). When the
  static type of the condition is a list of booleans, the canonical form is
  the `incompatible-type` error (a branch with an action needs a boolean
  condition, CE-739), so the compilation declines as for any invalid
  expression.
- A `Return` inside a `Loop`, unless that loop is the only loop around it, is
  the last statement of the function (or of the root), and has no indexing
  set: the compiled loop is a function of its own, so the `Return` ends only
  the loop, and the code after the loop would still run (CE-719). A loop
  with an indexing set declines also when it is the last statement, because
  it gives `Nothing` when it ends with no `Return` (see "`Nothing` in a
  value position declines" below).

**Block locals.** The rules of the language (`src/epsil/docs/declarations.md`)
make a local simple to compile, and compiled code adds three declines:

- A declaration has a value: `Declare(x, type, v)` at the block's own
  level. A `Declare` with no value, a `Declare` inside a branch, a loop body
  or a `Match` case, an `Assign` to a name that no scope declares, and a use
  of a local before its declaration are static errors
  (`declaration-without-value`, `declaration-below-statement`,
  `assignment-to-undeclared-variable`, `read-before-declaration`), so the
  compilation declines. No compiled code
  reads a local that has no value.
- A local can be assigned again anywhere after its declaration (a branch, a
  loop body, a nested block) with a value whose static type is a subtype of
  the type of the local (its declared type, or the type of its first value,
  where every numeric type widens to `number`). Another type is the static
  error `assignment-type-mismatch`.
- An assignment is a statement of a block, never an operand:
  `Assign(t, Assign(u, v))` and `f(a ≔ 2)` are the static error
  `assignment-in-operand`.
- A compiled block writes only the locals that it declares and the locals
  of an enclosing compiled block. A write to a symbol of the engine (a
  symbol declared with `ce.declare()` or `ce.assign()`, or a free symbol
  that the engine has already seen), an input or a `vars` name declines.
  The interpreter changes the binding of the engine, and compiled code has
  no binding of the engine to change. Return the value and let the host
  assign it, or declare a local and read the local.
- A `Block` with an assignment (or a loop) is a statement, or the body of
  a function literal, of the compiled expression or of a binder (the body
  of a `Sum`, a `Product`, an `Integrate` or a `Comprehension`), or the
  last value of one of these (the last statement of a block, a branch of a
  conditional). As any other operand it declines:
  `1 + Block(Assign(b, x), 2b)` declines. Assign the value to a local
  declared before the block.
- A block whose statements before the last are only declarations with a
  value is a value expression, and it compiles as an operand. The `where`
  clause and the `;` parse give such a block: `P + PointList(a - ⌊a⌋ where
  a ≔ 3.7x, 0)` is `P + PointList(Block(Declare(a, "unknown", 3.7x),
  a - Floor(a)), 0)`, and it compiles. Each declaration binds a new name,
  and no statement changes it after its declaration.
- A block whose last statement is an assignment or a declaration has the
  value `Nothing`, which compiled code has no form for: where its value is
  used, it declines. The JavaScript code of `[1, Block(b ≔ 2)]` gave
  `[1, 2]`, where the interpreter gives `[1, Nothing]`. A `Loop` or a
  `While` is a statement with no value: see "`Nothing` in a value position
  declines" below.
- A `vars` entry is a value, the same at each read. A string entry is
  source that the JavaScript code splices in at each read of the name
  (`x + 2x` with `vars: {x: 'q'}` is `q + 2 * q`), so it must be a plain
  read of a value (`'_.s'`, a name). An entry with an effect
  (`{W: 'nextValue()'}`) runs once for each read, or not at all; the result
  is then unspecified.

| Input                                                         | Compiled code                                      |
| ------------------------------------------------------------- | -------------------------------------------------- |
| `Block(Declare(a, 1), Assign(b, a + 1), b)`                   | compiles                                           |
| `Block(Assign(s, 0), Loop(Assign(s, s + f(i)), i ∈ 1..n), s)` | compiles                                           |
| `Block(Assign(a, 1), If(c, Assign(a, 2)), a)`                 | compiles (JavaScript, GLSL)                        |
| `Block(Declare(a), If(c, Assign(a, 1)), a)`                   | static error: `a` has no value                     |
| `Block(Assign(a, 1), Assign(a, "x"), a)`                      | static error: `"x"` is not a `number`              |
| `f(a ≔ 2) + a`                                                | static error: an assignment is a statement         |
| `c ≔ n + 1` with `c` a symbol of the engine                   | declines                                           |
| `y ≔ Loop(…)`                                                 | declines: a loop has no value                      |
| `1 + Block(Assign(b, x), 2b)`                                 | declines: a block with an assignment is not an operand |
| `1 + (a - ⌊a⌋ where a ≔ 3.7x)`                                | compiles: a block of declarations is a value       |
| `[1, Block(b ≔ 2)]`                                           | declines: the value of the block is `Nothing`      |

The lane of a local follows its declaration: a local declared `real`,
`integer` or `boolean`, or with no stated type, holds that lane. A stated
type that the value satisfies never makes a compilation decline that the
same program without the type does not have (CE-2726): a local declared with
a type that states no lane (`number`, `any`, `tuple`, `collection`,
`string`, `color`) is a local of no stated type when the static type of its
value is a subtype of the stated type, so `let u: number = x + 1` compiles as
`let u = x + 1`. A local that a later statement writes is one only when the
stated type also holds every value of the type that a local of no stated
type takes from the value (`number` for `x + 1`): `let u: integer<0..5> = 3`
followed by `u = u + 4` declines, because the interpreter refuses the write.
A list type, a tuple type with element types, a record or dictionary type
and a union of scalar types keep their own lowering, below
(`compilation/ir/README.md`, "The contracts"). A local declared with
a list type that no later statement writes (`let b: list<real> = [1]`,
`let b: list<string> = []`) is its value, as a local of no stated type, and the
type of the value must be a subtype of the declared one (CE-1922). A local
declared `dictionary` or `dictionary<T>` (`let o: dictionary = x`) holds the
record of its value, as a local of no stated type, under the same condition
(CE-2580). With `c: real` and
`x: real`, `Block(Declare(a, "unknown", 1); If(c > 0, a ≔ √(-x)); a)`
compiles in mode `strict` (the local is a real, NaN for `x > 0`), and
declines with `lane-mismatch` in mode `complex`, where `√(-x)` is complex.

**`Nothing` in a value position declines.** `Nothing` is the value of an
empty block or of a statement with no value. A direct JavaScript procedure
call on a live object can report completion with `NaN` (see below).
That exception does not give a value to a block or loop. These decline on every
target where their value is used (the root, the last statement of a block
whose value is used, the body of a function, an operand): an empty block, a
block whose last statement is a declaration with no value
(`Block(Declare(t, "integer"))`), and a `Loop`. The value of a loop is
`Nothing` when it ends at the end of its indexing sets or with a `Break`
with no value, and the compiled loop does not carry the value of a
`Break(v)`, so every loop whose value is used declines:
`Loop(k + x, k ∈ 1..3)` declines, where the JavaScript code gave
`undefined`. Put the loop in a statement position and end the block with
its value: `Block(s ≔ 0; Loop(s ≔ s + k, k ∈ 1..3); s)` compiles. A loop
with no indexing set declines there too (`Loop(Return(x))`: "the value of a
Loop"), and `Return` has no compiled form, so a search loop that returns what
it finds declines: with `x: real`, `((p) ↦ Loop(If(k > p, Return(k)), k ∈
1..5))(x)` gives `3` for `x = 2` and `Nothing` for `x = 9` in the
interpreter. To compile a search loop, put the loop in a statement position,
store the value that it finds in a local, and end the block with that local:
`Block(r ≔ 0; Loop(If(k > x, Block(r ≔ k, Break())), k ∈ 1..5); r)` compiles
on JavaScript, and gives `3` for `x = 2` and `0` for `x = 9`, as
the interpreter does for this block. No compiled form gives `Nothing` when
no value is found: the initial value of the local (here `0`) takes its
place, and `r ≔ Nothing` declines. A loop in a case of a `Match` whose value
is used is checked in the same way.

On JavaScript a call used as a statement can discard the inferred result of
a user function, including a recursive one. For example, a tree visitor can
end a `Match` case with a loop over children and another with a call that
emits a leaf and returns its position. The caller can then read the object
the visitor changed. A call that uses the visitor's result still needs a
compiled value on every reachable path. The statement form does not relax
declared result types, map a call over a list or change the iteration budget.

**A possible `Nothing` element declines.** The interpreter keeps `Nothing`
as an element where it appears (`[1, Block()]` is `[1, Nothing]`), and
compiled code has no representation of it. A compilation declines with the
diagnostic code `'possible-nothing'` when the symbol `Nothing` is read as
an operand (`[1, Nothing]`, `If(c, Nothing, 7)`), and when a static type has
an explicit `nothing` arm: `nothing`, `real | nothing`,
`list<real | nothing>`. The types that the compiler reads are the type of a
coordinate of a `Tuple`, the element type of a source of a collection
operation that reads elements one by one (`Map`, `Tabulate`, `Scan`,
`Zip`, `Filter`, `Count` with a predicate, a `Reduce` by `Multiply`, the
aggregates such as `Sum`, `Mean` and `Max`, and the paired statistics),
the result type of the callback of `Map`, `Tabulate` and `Scan`, the type
of the operand of `IsMissing`, `Coalesce` or `AssertPresent`, and the type
of the value of a dictionary entry. `any` and `unknown` have no explicit
`nothing` arm, and do not decline here. The reason: compiled code produces
`Nothing` only from the symbol `Nothing` read as a value, or from a
statement read as a value (a loop, a block that ends in a declaration), and
both decline where they occur. A `Nothing` that the host supplies for a
value typed `any` is a value outside its type, and the result is
unspecified. A value typed `any` or `unknown` can still decline for another
rule: an input typed `any` (R1) or a value with no settled shape
(R3), such as `Sum(w)` with `w: collection<any>`. So
`Map(u ↦ If(c, Nothing, 7), [1, 2])` declines at the symbol `Nothing`.

The arms of a conditional are compared on every target, also where the
condition is known when the code is generated: the compiler keeps both arms
of `If(2 < 3, …)` (its code tests `true`). The one exception is a conditional
with an `else` arm whose arms all have a static type of one scalar kind
(integer, real or boolean): then the compiler lowers only the arm that is
taken, as the interpreter evaluates only that arm, and an arm that is not
taken does not decline the program
(`Which(1.2 <= 1, Which(x < -Sqrt(1 - 1.2^2), 1, True, 0), True, 1)` is `1`).
A second exception is a condition made only of tests that the IR types of a
function compiled for its argument types decide (`x is T` of a parameter of
type `any`, of a union type or of no stated type, `==` of a string and a value that is never a
string, `==` of two strings whose values are known, a comparison of a
`length` that the IR type states with a number literal, `k in keys(d)` of a
string of a known value and a dictionary literal; `And`, `Or`, `Not` of
them; CE-1652): the compiler lowers only the
arm taken, so `if x is Figure { … } else { reduce(x, …) }` compiles for a
figure. Such a condition declined before. When such a condition is false,
the `if` has no other arm, and its value is not read (a statement in a
loop), nothing is lowered.
A name read only in the arm that is not taken is then not an input, and is
not in `freeSymbols` (`If(1 < 2, x, y)` with `x, y: real` reads `x` only).
So points of different sizes
(`If(x > 0, (1, 2), (3, 4, 5))`), a `NaN` arm beside a point
(`If(c, (x, y), NaN)`) and `If(2 < 3, (1, 2), 0)` (on `glsl`) decline
with the cause "arms of two types". JavaScript can return the choice
in `Which(2 < 3, [1, 2], True, 0)` and `If(2 < 3, 0, If(x > 0, [1, 2], 3))`. A name read only in such
an arm is an input: with `z` undeclared, `If(2 < 3, 0, z)` declines with
`untyped-input`. These are rules R1 and R3 of "Shapes are settled at
compile time" above; the design record is
`docs/plans/2026-10-31-static-shape-compilation.md`.

A typed array for a `list` input and a string for a bare
`indexed_collection` input are values of their types. Compiled code cannot
read them correctly, so the JavaScript runner refuses them with a
`TypeError` that names the binding (see "Target boundaries"). The other
checks, which existed only for the unspecified cases, are removed (R6 in
"Shapes are settled at compile time"); the decision and the survey of these
checks are in `docs/plans/2026-10-31-compiled-code-contract-for-errors.md`.

One value carve-out is ruled (pole-encoding ruling): where the interpreter
answers the projective infinity `~oo` at run time — a division pole, a Gamma
or Factorial pole — a float-only target answers the IEEE `Infinity`. The
projection keeps the infinite magnitude and drops the direction `~oo` never
had. A pole that the compiler finds at compile time (an embedded `~oo`
constant, a constant `1/0`) declines: `x + 1/0`, `x = 1/0` and `x < 1/0`
decline. `NaN` remains reserved for the
genuinely indeterminate (`0/0`, `0 · ∞`) and for NaN propagation under
Contract B's `propagate` policy.

For a form with no value (`0/0`, `0 · ∞`, `∞^0`, `Mod(x, 0)`) the
interpreter answers `NaN` on the exact route, with a float operand and
under `.N()`, and every compiled target answers the IEEE `NaN`: `NaN` in
JavaScript and `uintBitsToFloat(0x7fc00000u)` in GLSL. On `interval-js`, `0/0`
at a box that is that one point is `empty` (`x/y` at
`x = y = [0, 0]`), and a comparison with an `empty` operand is `'false'`,
except `NotEqual`, which is `'true'`; `Mod(x, 0)` is `singular`. A box that
holds such a point and others encloses the values at its other points.

`0^0` is `1` on every target, as in the interpreter (`docs/ERROR-MODEL.md`,
"Zero to the power zero"): `javascript` and `bigint` give `1`, GLSL gives
`1.0` (also in `_gpu_ir_pow_nonnegative` and the complex power, where the
builtin `pow` is undefined at `0^0`). On `interval-js`, `x^0` with the
exponent the point 0 is `[1, 1]` for every base box, the point `[0, 0]`
included, with no mark: `x^0` is continuous, and `Σ_{k=0}^{n} x^k` has no
break at `x = 0`. The point base `[0, 0]` with an exponent box `[0, d]`,
`d > 0` (`0^x` over `x = [0, 1]`, a slider at 0 in `T^x`) is a `singular`
jump with the enclosure `[0, 1]` and `at: 0` in the coordinate of the
exponent (`atOperand: 1`); an exponent that is itself a jump (`0^{⌊x⌋}`)
keeps its own location. A base box that holds 0 and other points with an
exponent box that holds 0 and positive values (`x^y` over
`[0, 2] × [0, 1]`) gets the enclosure only (`[0, 2]`), with no mark: the
kernel cannot tell `x^y`, which jumps at the origin, from `x^x` or
`(x² + y²)^{xy}`, which are continuous there, and a mark on those would
stay at every subdivision of a box that touches 0. The input
spelling `Indeterminate` is `NaN` (user decision of 2026-11-02,
`docs/ERROR-MODEL.md`, "One static error, one dynamic non-value per
domain").

The projection is applied where the pole is spelled, not at the result
boundary, so a SIGNED cofactor can give the two routes different signs:
`-2 · (-1)!` folds as a whole to the interpreter's `~oo` and embeds
`+Infinity`, while the structural lowering computes `-2 · Infinity` and
answers `-Infinity`. Both agree on the infinite magnitude, which is the
promise; the sign is the direction `~oo` does not have, and a float lane
may report either. Code that must not see a signed answer at a pole should
test `Number.isFinite`, never the sign.

The carve-out also covers the ARGUMENT boundary (extension ruled
2026-08-30): a `~oo` value passed INTO compiled code projects to
`+Infinity` at entry (`isUnsignedPole`, `compilation/javascript-runtime.ts`), so one
pole has one spelling on both the produced and the boundary routes. A
genuine complex value with a nonzero imaginary part still rejects at a
real-lane entry; only the unsigned pole projects.

The projection does NOT make non-finite clause guards compilable. Float
arithmetic can degrade one non-finite class into another before a guard
runs — compiled `1/w - 1/w` at `w = 0` computes `Infinity - Infinity =
NaN` while the interpreter's operand stays `~oo` — so a parameter guard
typed `infinity` or `nan`, and a clause guarded on a non-finite VALUE
literal or their unions (`oo`, `-oo`, `NaN`, the signed pair
`+oo | -oo`), each decline the whole function. This was measured, not assumed: re-admitting the `infinity`
and `nan` guards under the boundary projection made each diverge from
the interpreter through the degradation route. Restoring compilability
here requires a tagged pole representation (a full pole lane), not a
cheaper encoding. The divergences that the projection itself causes are
accepted; the next section lists them.

### Divergences of the `Infinity` projection (user decision 2026-10-17)

Compiled code on a real target has no value for `~oo`, so it uses the IEEE
`Infinity` (above). A function of the SIGN of its operand then answers as if
the operand were `+∞`, where the interpreter has no sign to use. These
differences are accepted; they are not defects:

| Expression | Input | Compiled (JavaScript) | Interpreter |
|---|---|---|---|
| `Heaviside(x)` | `x = ~oo` | `1` | `Error(incompatible-type, "real \| signed_infinity", "~oo")` |
| `x > 0` | `x = ~oo` | `true` | `False` (`~oo` has no order, user decision 2026-10-21; before, `0 < ~oo`, not decided) |
| `\{1/x > 0: 1, 0\}` | `x = 0` | `1` | `0` (`~oo` has no order, user decision 2026-10-21) |
| `Sign(1/x)` | `x = 0` | `1` | `NaN` |
| `Floor(1/x)` | `x = 0` | `Infinity` | `~oo` |

In the first two rows, the argument `~oo` (`{re: Infinity, im: Infinity}`)
becomes `Infinity` at the entry of the compiled function. In the third
row and the last two rows, the pole is computed inside the compiled code:
`1/0` is the double `Infinity`, and the comparison, `Sign` and `Floor` read
it as `+∞`.

A CONSTANT pole in a comparison is not a divergence. A closed comparison is
evaluated by the interpreter when the code is generated, so `0 < 1/0` and
`1/0 = 1/0` are `false` on `javascript` and `glsl`, and `'false'` on
`interval-js`, as the interpreter answers (`~oo` has no order, user decision
2026-10-21). An operation of an input and an operand whose exact value is
`~oo` (`1/0`) declines, with the cause "a complex number with an infinite
part", so the interpreter gives its value: `x < 1/0` declines on the three
targets, and `x = 1/0` and `x + 1/0` on `javascript`.

A point (a tuple of numbers) divided by zero is the same case, coordinate by
coordinate. The interpreter gives `~oo` for each nonzero coordinate, and the
compiled code gives the IEEE infinity of each coordinate, with the sign of the
coordinate: with `t = 0`, `(3, 4)/t` is `[Infinity, Infinity]` compiled and
`(~oo, ~oo)` interpreted, and `(-3, 4)/t` is `[-Infinity, Infinity]`
compiled. A list of points is divided point by point:
`[(1, 2), (3, 4)]/t` is `[[Infinity, Infinity], [Infinity, Infinity]]`
compiled and `[(~oo, ~oo), (~oo, ~oo)]` interpreted. On a real target, this
is the spelling of the complex infinity, as for the scalar `1/0`. Code that
must not see a sign at a pole tests `Number.isFinite`, as above.

### A complex result with an infinite real part (user decision 2026-10-18)

The interpreter boxes a complex value with an infinite real part and a
finite imaginary part as the real infinity of the sign of its real part:
`∞ + i` is `+oo` and `-∞ + 2i` is `-oo`. Compiled code does not apply this
rule. The JavaScript complex lane adds and multiplies the two parts
separately, and returns them as they are:

| Expression | Input | Compiled (JavaScript) | Interpreter |
|---|---|---|---|
| `(1 + i) + x` | `x = Infinity` | `{re: Infinity, im: 1}` | `+oo` |

This difference is accepted; it is not a defect. The two answers have the
same real part, and the imaginary part of the compiled answer is finite, so
`Number.isFinite(result.re)` is `false` for both. Code that must treat such
a result as `+∞` tests the real part, not the imaginary part.

### Lists of two run-time lengths

The rows of an input of type `list<list<real>>` or `list<list<integer>>` can
have different lengths. On `javascript` (not in the interval mode; in the
bigint mode, of integers, other than as a part of a tuple input: "The
`bigint` mode", "Lists of lists of run-time length") such an input, a
positional parameter of a root function literal or a parameter of a user
function of that type is the host's array of arrays. So
is such a list read by a user function as a free input, a part of a tuple
input (`G: tuple<integer, list<list<integer>>>`, `At(G, 2)`) and a typed
parameter of `Apply` (`Apply((m: list<list<integer>>) ↦ Length(m), L)`), whose
argument can also be a list of rank 2 (`[[1, 2], [3, 4]]`, read as its rows;
#638). It
is read in five ways: the element `g[i][j]` or `g[i, j]` with scalar numeric
indices (`At(At(g, i), j)` or `At(g, i, j)`), which is
`NaN` where an index is out of range of the list or of its row; row by row,
by a reader of a list that reads each row where it reads it (`Map` whose value
for a row is not a list, `Length`, `Count`, `IsEmpty`, `IndexWhere`, `Fold`,
`Reduce`; #638); the row `g[i]` at an index known at run time, negative from
the end, read by a reader of a list (#638, #639); `Flatten(g)`, a new list of
the elements of its rows in order, which every reader of a list reads
(`Flatten(g, 0)` preserves the rows, including empty ones); and an
argument of a call at a parameter of that type, which takes it whole. Out of
range the interpreter's
row is `Missing`: compiled, `Length(g[i])` is `NaN`, `First`, `Last` and an
element of the row are `NaN`, `IsMissing(g[i])` is `True` and
`Coalesce(Length(g[i]), -7)` is -7, as the interpreter's; a reducer of the
row (`Sum(g[i])` gives 0) and every other operator over it are unspecified.
`IsMissing` and `Length` of `If(c, g[i], g[j])` and of
`Coalesce(g[i], g[j])` give the interpreter's values: the value keeps the
absent value of the operand taken. The same holds for `At(T, k)` of a tuple input whose parts are
all flat lists of numbers (`T: tuple<list<integer>, list<real>>`), at a `k`
known at run time (#638): with `T = [[1, 2], [0.5]]`, `Length(At(T, k))` is 2
at `k = 1` and at `k = -2`, and `NaN` at `k = 3`, where `IsMissing(At(T, k))` is
`True`. `AssertPresent(g[i])`, the row as the
result of the program or of a user function, and the row carried by a loop (a
local that a `Loop` assigns it, the accumulator or the initial value of a
`Reduce` or a `Fold`) decline: `fr := (g, k) ↦ g[k]` declared
`(list<list<integer>>, integer) -> list<integer>` declines in
`IsMissing(fr(L, n))`, so the interpreter evaluates it. Every other read
declines with `outside-profile`, so the interpreter evaluates it:
with `g: list<list<integer>>`, `(g) ↦ g[2][1]` at `g = [[1, 2, 3], [4]]` gives
`4`, `g[2][3]` gives `NaN`, `Length(g)` gives 2, `Map(r ↦ Reduce(r, Add, 0), g)`
gives `[6, 4]`, `Sum(g[1])` gives 6 and `Length(g[3])` gives `NaN`. The size of a tree from its
adjacency list compiles as the recursive
`sz := (g, v) ↦ 1 + Reduce(Map(c ↦ sz(g, c), g[v]), Add, 0)` with `sz`
declared `(list<list<integer>>, integer) -> integer`: `sz(A, 1)` at
`A = [[2, 3], [4], [], []]` gives 4. A user function whose result
type is such a list compiles when its body is a list of rank 2 of lengths that
the body settles: with `n = 32`,
`step(g: list<list<integer>>) = map(i ↦ map(j ↦ f(g, i, j), Range(1, n)), Range(1, n))`
compiles as `(g: list<list<integer>>) ↦ step(g)` and as `step(G)` with `G`
declared `list<list<integer>>`, and `run()` returns an array of 32 arrays of
32 numbers. A nonrecursive function can also return a numeric matrix
with a fixed width and a fixed or variable row count. The compiler checks
the inferred or declared dimensions against the body. For example,
`function f(n: integer) { [[n], [n+1]] }` returns a 2×1 matrix directly.
An element type `number` is read as `real` (`list<list<number>>`, the type of
`let g = map(i ↦ map(j ↦ Mod(i + j, 2), Range(1, n)), Range(1, n))`), except in
the mode `complex`, where such an input declines. A parameter of a user function
declared `list`, or of no declared type, takes such a list whole where the
interpreter binds it whole, and reads it in the same ways (CE-1721):
`count(g: list, i: integer, j: integer) = g[i][j]` and
`step(g: list) = map(i ↦ map(j ↦ 1 - count(g, i, j), Range(1, n)), Range(1, n))`
compile in `(g: list<list<number>>) ↦ step(g)`. A root function literal that
assigns a variable of the engine of such a type compiles too (the grid of the
Game of Life in a timer callback, `(t: real) ↦ do { g = step(g) }`): the code
takes the host's array of arrays after the arguments, a statement of the body
writes a list of rank 2, and `run()` writes it back to the engine as a `List` of
`List`s. A write of the variable in a branch, in a loop or in a function
literal, an `AddTo` of it, and a write of a value that is not a list of rank 2
of numbers of its element type decline; after the write the name holds that
list of rank 2, which a second call `step(g)` takes as its rows, so
`g = step(g); g = step(g)` compiles (#638).

On JavaScript, a nonempty literal of numeric rows can also supply the
element type at a whole binding to `list` or to an unannotated parameter
when the body maps over the rows or indexes them with a variable
(CE-3268). A copy or a constant projection can instead keep each row's
fixed length. For example, `function sums(a) { map(p => sum(p), a) }`
accepts `sums([[1,2],[3]])`. The compiler distinguishes integer and real
rows across calls. It does not infer a common width from ragged rows
or a numeric cell type from a list of pairs. A flat numeric list passed
whole to an untyped parameter can also initialize a local that is
reassigned as a list, as in the state vector of an ODE step.

An untyped parameter can bind a matrix of run-time size whole, even
when the same parameter can accept a record. For nonrecursive calls
the proof of a nonempty rectangular layout selects a separate version
from a general list of rows. A uniform width without proof of a first
row also has its own version. It supplies a row length to readers while
leaving the outer count open. This lets the Cholesky example use
`N(A)` as a numeric matrix. A fixed numeric matrix also keeps
both dimensions at a bare `collection` parameter. For a loop over
`1..rows(A)`, the compiler can prove the bound from the constant
returned by the helper when the number of rows is fixed. An inferred result with no type constraint
can return a local table or a comprehension of numeric rows, including
rows of unequal lengths.

An index list selects a list, even when the element type is open.
A function that returns a list local updated in place also returns a
list. Either can supply a list for a local update in a nonrecursive
helper, as in `backSub(f.U, forwardSub(f.L, c[f.perm]))`. This proof
does not establish a numeric type for a missing element.

In default JavaScript mode, a `List` literal supplied to a parameter
declared `list` can also provide rows of integer pairs. At least one
row must establish the pair layout. Other rows can be empty. The
compiler uses the tuple mark and the width of every nonempty row.
Two-element lists in place of pairs, mixed widths and real weights
do not qualify. The parameter declaration alone proves no such layout.

A function can iterate over the rows or read a row at a variable index.
For example, the graph application uses `for (v, _) in adj[u]` to read
each neighbour of vertex `u`. An empty row has length zero. The length
of an absent row is `NaN`. Returning a dynamically selected row still
declines. Numeric matrix operations do not acquire a pair cell type.

A list of lists of real or integer numbers that the program makes, whose
rows have a run-time length, is such a value too, on `javascript` outside the
interval mode (CE-1736, #638; of integers in the bigint mode): a `Map` or a `Comprehension` whose
value is a list of a run-time length, a `Filter` that keeps rows, a user
function whose body is one, an `If` or a `Coalesce` of two such values, and a
local that holds one. With `g: list<list<integer>>` at `g = [[1, 2, 3], [4]]`,
`Map(r ↦ 2r, g)` gives `[[2, 4, 6], [8]]`, `Filter(g, r ↦ Length(r) > 1)`
gives `[[1, 2, 3]]`, and with
`step(g: list<list<integer>>) = map(r ↦ map(x ↦ x + 1, r), g)`,
`step(step(g))` gives `[[3, 4, 5], [6]]`; `Map(i ↦ Range(1, i), Range(1, n))`
at `n = 3` gives `[[1], [1, 2], [1, 2, 3]]`. It is read as an input is read,
and as the result of the program `run()` returns the array of arrays with
`rows: true`. A row at an index known at run time is an element of such a
list (`Map(i ↦ g[i], Range(1, n))`), the empty row where it is absent (see
"Caveats of compiled code"). Elements of another type (booleans, complex numbers, points),
a list of such lists, `Scan` of one, a `List` literal of a row and a scalar,
and a `Join` of such a list and a flat list decline with `outside-profile`,
so the interpreter evaluates them. A `List` literal of flat lists of numbers, one of
them of a run-time length, is such a list (with `P: list<integer>` at
`P = [4, 5]`, `List(Map(i ↦ i + 1, P), List(Length(P)))` gives
`[[5, 6], [2]]`; a literal whose rows all have constant lengths compiles as
before), and so are `Join`, `ListJoin` and `Append` of such lists and rows
(at `g = [[1, 2, 3], [4]]` and `n = 2`, `Append(g, Range(1, n))` gives
`[[1, 2, 3], [4], [1, 2]]`; a literal operand of `Join` whose lists have
constant lengths, equal, different or zero, gives its lists as rows:
`Join(g, [[]])` gives `[[1, 2, 3], [4], []]`, #638) and a `Fold` from `List()`
whose step gives one:
`Fold((a, i) ↦ Join(a, [Range(1, i)]), [], Range(1, n))` at `n = 3` gives
`[[1], [1, 2], [1, 2, 3]]`. A `Loop`, a `Reduce`
and a `Fold` carry such a list, and a local that holds one can be written
again: at `g = [[1, 2, 3], [4]]`, `let t = g` followed by three passes of
`t = step(t)` gives `[[4, 5, 6], [7]]`, and `Fold((a, i) ↦ step(a), g,
Range(1, 2))` gives `[[3, 4, 5], [6]]`. A write or a step that gives reals
where the list held integers gives reals, as the interpreter's.

JavaScript can also use this representation for a numeric table stored
in a record (CE-3248). For a field declared as nested numeric lists the
compiler checks the individual row layouts. A positional list of flat
numeric lists then supplies the same arrays, without copying or assuming
a common width. A single empty row passed to a nested list parameter
is one row (CE-3262). A local rebuilt by whole writes can start with
a rectangular numeric literal such as `[[x]]` and grow longer rows,
or start with `let a:list<list<real>> = []` or its integer counterpart
(CE-3244, CE-3246). The integer declaration rejects a real row. A bare
`[]` still starts a flat integer list.

A matrix operator reads a list of lists of run-time length only when its
rows have one length: a `Map` (or a `Filter` of one) whose row length does
not depend on the element, read directly or through a local, a `Map` of each
element of it, a `Transpose` of it, and an input or a parameter of a matrix
type of no stated dimensions (`matrix`, `matrix<real>`, `matrix<integer>`).
Such an input, a typed parameter of a root function literal or of `Apply`, a
parameter of a user function and an input that a user function reads are the
host's array of arrays, read in the ways above, and the compiled code takes
the length of the first row as the length of every row: the type states it,
and a value with rows of different lengths is outside the type (R5; the
engine refuses one as the value of such a variable, and the interpreter gives
`incompatible-type` for one at such a parameter, so a call whose argument is
a `list<list<real>>` input or a value whose rows can differ declines there).
On JavaScript a named function with a `list<list<real>>` or
`list<list<integer>>` parameter can use the argument's matrix shape.
The compiler must prove that the argument has at least one row and
that all rows have one length. For example, with
`function mv(a: list<list<real>>) { matrixMultiply(a, [1,2]) }`,
`mv([[1,2],[3,4]])` gives `[5,11]`. The proof belongs to that call.
`mv([[1],[2,3]])` still declines, as does a call on an input known
only as `list<list<real>>`. An empty outer list has rank one. A
recursive function, including one that calls itself through another
function, keeps the general list binding because the next call may
drop or exchange rows. Declare a matrix parameter when
every recursive call supplies a matrix.

A nonrecursive JavaScript call preserves a uniform width proved by its
body, even for a result declared `list<list<integer>>`. For example,
`map(i => 1..n, 1..n)` has this proof and `map(i => 1..i, 1..n)` lacks it.
The caller reads the first row's length, or zero for an empty table.
This also works for matrices in a tuple returned by the function. A loop
can carry a rectangular value of changing dimensions if both the initial
value and the value after every pass have uniform rows. A branch can
join two rectangular values of different widths. Each reader uses the
dimensions of the selected value. Two range indices select a submatrix
in row order and then column order, with the same absent-row convention
as a map of row reads (#638).
A result annotation alone does not establish uniformity.
Such a parameter also takes a list whose rows have one
stated length, as its rows: a matrix of stated size (`matrix<real^2x3>`), a
literal and a build of a constant row length. With
`tr := m ↦ Transpose(m)` declared `(matrix<real>) -> list<list<real>>`,
`tr([[1, 2], [3, 4]])` gives `[[1, 3], [2, 4]]`. The element type
`number` is a real outside the mode `complex`; a matrix of one stated
dimension (`matrix<real^2x?>`), of complex numbers or of booleans, GLSL and
the interval mode decline such an input, and the bigint mode one of reals
(it compiles `matrix<integer>`). With
`M: matrix<real>` at `M = [[1, 2, 3], [4, 5, 6]]`, `Transpose(M)` gives
`[[1, 4], [2, 5], [3, 6]]`, `MatrixMultiply(M, Transpose(M))` gives
`[[14, 32], [32, 77]]`, `Map(r ↦ Sum(r), M)` gives `[6, 15]` and
`Length(M)` gives 2.

On JavaScript, `Dot` of two real matrices or of a real matrix and a
real vector in either order uses the same product and inner dimension
check as `MatrixMultiply`. With the same `M`, `Dot(M, [[1], [0], [2]])`
gives `[[7], [16]]`, `Dot(M, [1, 0, 2])` gives `[7, 16]` and
`Dot([1, -2], M)` gives `[-7, -8, -9]`. Lists of points still pair
their elements. A matrix paired with a tuple declines.

`At(M, i, j)` reads one cell of a real matrix with two scalar numeric
indices. The row and column count from 1 or from the end when negative.
`At(M, -1, 2)` gives 5. Zero, a noninteger or an index outside either
axis gives `NaN`. A collection index in a two-index read still declines.

`Transpose`, `ConjugateTranspose`, `MatrixMultiply`, `Trace`, `Rank` and
`Shape` then compile: `Shape(M)` gives `(2, 3)` (`run()` returns `[2, 3]`)
and `Rank(M)` gives 2, also for a list of rank 2 whose number of rows is
known at run time only (a known limitation where it has no row). An `Apply`
of a function literal whose body is such a list gives it whole:
`Apply((m: matrix<real>) ↦ Transpose(m), M)` gives
`[[1, 4], [2, 5], [3, 6]]`. Two lengths that must be equal (the inner lengths of
`MatrixMultiply`, the numbers of rows and of columns of `Trace`) and that the
compiler does not prove equal are compared once at run time, and the compiled
code throws a `RangeError` where they differ, where the interpreter gives
the error `incompatible-dimensions` or `expected-square-matrix` (user
decision 2026-11-25; a comparison of two lengths, not a test of a type). The
comparison runs when an element of the result is read ("Known limitations"
has the case where none is). This
holds for a list of rows of a constant length and a run-time count too. With
`M, A: matrix<real>`, `MatrixMultiply(M, A)` at the `M` above and
`A = [[1, 0], [0, 1]]` throws
`RangeError: incompatible-dimensions: lists of lengths 3 and 2`,
and `Trace(M)` throws
`RangeError: expected-square-matrix: Trace of a matrix of 2 rows and 3 columns`;
`MatrixMultiply(M, Transpose(M))` has nothing to compare. At `n = 2`
and `m = 3`, `Transpose(Map(i ↦ Map(j ↦ i + 10j, Range(1, m)), Range(1, n)))`
gives `[[11, 12], [21, 22], [31, 32]]`, and with
`T = Map(i ↦ Map(j ↦ i + j, Range(1, n)), Range(1, n))`,
`MatrixMultiply(T, T)` gives `[[13, 18], [18, 25]]`. `Diagonal`,
`Determinant`, `Inverse` and `MatrixPower` compile too, also for a list of
rank 2 of a run-time number of rows (`Determinant`, `Inverse`, `MatrixPower`
and `Trace` of `P: list<list<real^2>>`): the number of rows and the length
of the rows are compared at run time where the compiler does not prove them
equal, and the compiled code throws a `RangeError` where they differ (the
interpreter's `expected-square-matrix`), also where only a length of the
result is read (`Length(Inverse(M))`, `Shape(MatrixPower(M, 2))`). At `M = [[1, 2], [3, 4]]`, `Determinant(M)` gives -2,
`Inverse(M)` gives `[[-2, 1], [1.5, -0.5]]` and `MatrixPower(M, 2)` gives
`[[7, 10], [15, 22]]`; at `M = [[1, 2, 3], [4, 5, 6]]`, `Diagonal(M)` gives
`[1, 5]`, and `Determinant(M)` and `Length(Inverse(M))` throw
`RangeError: expected-square-matrix: a matrix of 2 rows and 3 columns`.
`Inverse` of a singular matrix is a matrix of NaN, as for a matrix of
stated order, where the interpreter gives the `singular-matrix` error. `Reshape` of such a list of
rank 2 declines; its transpose compiles (with `P: list<list<real^2>>` at
`P = [[1, 2], [3, 4], [5, 6]]`, `Transpose(P)` gives `[[1, 3, 5], [2, 4, 6]]`).
On JavaScript, these compile for a matrix of reals of a stated or of a run-time
size, with the kernels of the interpreter's numeric evaluation
(`numerics/matrix-decompositions.ts`), so the value is that of `.N()` up to
rounding:
`RowReduce`, `MatrixRank`, `SingularValues`, `AdjugateMatrix`,
`CholeskyDecomposition`, `LUDecomposition`, `QRDecomposition`, `SVD`, and `Norm`
of the orders 1, 2, `Infinity` and `"Frobenius"` (the default). At
`M = [[4, 2], [2, 5]]`, `CholeskyDecomposition(M)` gives `[[2, 0], [1, 2]]` and
`Norm(M)` gives 7. `AdjugateMatrix`, `CholeskyDecomposition` and
`LUDecomposition` check the order as `Determinant` does.
`CholeskyDecomposition` throws `RangeError: expected-symmetric-matrix` or
`RangeError: expected-positive-definite-matrix` where the interpreter gives
that error, where an element of the result is read: `Length` and `Shape` of it
read the order only and do not throw. `IsSquareMatrix`, `IsSymmetric` and `IsDiagonal` compare the
entries exactly, and are `False` for a number, a list and a matrix of no row.
`HadamardProduct` multiplies two lists or two matrices element by element, and
compares their lengths as `L + M` does.

The value of `LUDecomposition`, `QRDecomposition` and `SVD` is a tuple of
matrices. It compiles as the value of the program, at a constant index
(`At(SVD(M), 2)`), and as the value of a pattern
(`let (q, r) = qrDecomposition(a)`). A variable or the result of a function
that holds the whole tuple declines where the size of the matrix is known only
at run time (`let d = svd(a); d[2]`): write the pattern. `Eigenvalues`,
`Eigenvectors` and `Eigen` decline: whether the eigenvalues are real is known
only at run time, and their order in the interpreter's list differs between a
matrix of exact numbers and a matrix of doubles. `PseudoInverse`, `Kernel`
and `CharacteristicPolynomial` decline too.

On JavaScript, `LinearSolve(A, b)` uses the same inverse and product as
the interpreter, in machine arithmetic. Both operands are evaluated once
before inversion. The coefficient matrix must have a uniform row width.
The real vector or matrix on the right determines the rank of the result.
The inverse checks squareness and the product checks the inner lengths
when the dimensions are unknown. A singular pivot gives NaN entries.

Default JavaScript can extract `Diagonal` from numeric rows without
a static proof of equal lengths. It checks each row length against
the first, throwing `RangeError` for unequal lengths. For a matrix
whose width is proved it skips that pass. This lets the LU determinant
read the diagonal of a field returned by the factorization.

Other operators requiring a common width can decline a
`list<list<…>>` input, a value after an `If` or a `Coalesce`, a value
that a loop carries, a call with no proof of uniform width, a join
or a literal, since their rows can have different lengths:
with `g: list<list<integer>>`, `Transpose(g)` and
`Transpose(Map(i ↦ Range(1, i), Range(1, n)))` decline with
`outside-profile`, so the interpreter evaluates them.
Two flat lists that an operation reads at each index, whose lengths the
compiler does not prove equal (one value, or equal constants), are compared
the same way on `javascript` (not in the interval mode; in the bigint mode
the check is `_bagree`, with the same `RangeError`): an
element-wise operation (`L + M`, `L < M`, `Arctan2(L, M)`, `L + [1, 2, 3]`),
`Dot(L, M)`, and a user function mapped over two lists at its
`broadcastable<real>` parameters (`h(L, M)`). The comparison runs once, before the loops of the operation,
also where a reduction reads its result (`Sum((L − M)^2)`, `Mean(L·M)`), and
the later operations on the two lists read it again: `(L + M)·(L − M)`
compares the lengths once, `L + M + N` twice. With `L, M: list<real>`,
`L + M` at `L = [1, 2]`, `M = [1, 2, 3]` throws
`RangeError: incompatible-dimensions: lists of lengths 2 and 3`, where the
interpreter gives `incompatible-dimensions`, and at `M = [3, 4]` gives
`[4, 6]`. A length proved equal to a constant by a comparison is that
constant: `[1, 2, 3]·D + [4, 5]` declines, as two stated lengths do.
`Map((x, y) ↦ x + y, L, M)` is over the shorter list, as the interpreter's,
and compares nothing. A selection at each position compares the length of
its first condition (the mask) with the length of each list arm and of each
later list condition that the compiler does not prove equal to it, once,
before it selects: with `N: list<real>`, `If(N > 0, L, 0)` at
`N = [1, -1, 1]`, `L = [1, 2]` throws
`RangeError: incompatible-dimensions: lists of lengths 3 and 2`, where the
interpreter gives `incompatible-dimensions`, and at `N = [1, -1]`,
`L = [5, 6]` gives `[5, 0]`; so do `If(N > 0, L, M)` (two comparisons),
`Which(N > 0, L, True, 0)`, `Which(N > 0, 1, L > 0, 2, True, 0)` and an arm
or a mask of a stated length beside one of a run-time length.
`If(L > 0, L, 0)` compares nothing. An `If` with no else and a list arm
reads the shorter of the mask and the arm, as the interpreter, and compares
nothing. The comparison runs also where no position selects the arm (a
known limitation). In the interval mode, and for lists of points of
run-time lengths (`P, Q: list<tuple<real, real>>`), the result is
unspecified: `P + Q` at lengths that differ gives a list as long as `P` on
`javascript`, or throws a `TypeError` when `Q` is the shorter list.

Arithmetic and the functions of a number apply to each element of a matrix
of run-time size, as they do for a matrix of stated size: an input or a
parameter of a matrix type of no stated dimensions, and a value that the
program makes whose rows have one length (a `Transpose`, a product, an
`Inverse`, a `Map` whose row length does not depend on the element). With
`A, B: matrix<real>` at `A = [[1, 2], [3, 4]]` and `B = [[0, 1], [1, 0]]`,
`A + B` gives `[[1, 3], [4, 4]]`, `2A + 1` gives `[[3, 5], [7, 9]]` and
`Transpose(A) + B` gives `[[1, 4], [3, 4]]`. The result is a matrix of
run-time size, which the readers of the rows and the matrix operators read
(`Determinant(A + B)` gives -8). Two matrices whose
sizes the compiler does not prove equal are compared as two flat lists are,
the number of rows and the length of the rows, once, before the loops. At
`B = [[1, 2, 3]]`, `A + B` throws
`RangeError: incompatible-dimensions: lists of lengths 2 and 1`.
`A + A` and `A + 2A` compare nothing. These decline: a matrix with a list
(`A + v` with `v: list<real>`, where the interpreter adds `v[i]` to the row
`i`), a `list<list<real>>` input (`g + g`: its rows can have different
lengths; declare it `matrix<real>`), a row of the result as the value
(`(A + B)[1]`), and a matrix
operator of an `If` whose arms are two such results of two sizes. An element of the result compiles
(`(A + B)[1][2]`, NaN out of range), and so does such an `If` as the value
of the program or of a local.

The reductions of a matrix, of a stated or of a run-time size, give the
interpreter's value. `Sum` and `Product` add (multiply) the rows element by
element, so their value is the list of the sums (products) of the columns:
with `A: matrix<real>` at `A = [[1, 2, 3], [4, 5, 6]]`, `Sum(A)` gives
`[5, 7, 9]`, `Product(A)` gives `[4, 10, 18]` and `Sum(Sum(A))` gives 21.
`Max` and `Min` read every element: `Max(A)` gives 6, `Max(A, 10)` gives 10,
and NaN for a matrix of no element. These compile on `javascript`, outside
the `bigint` mode; GLSL and `interval-js`
decline them. Of a list of no row, the interpreter's
`Sum` is the number 0 and not a list, so `Sum` and `Product` compile only
for a matrix whose number of rows the compiler proves at least 1: an input
or a parameter of a matrix type (the engine refuses `[]` as its value, and
the interpreter gives `incompatible-type` for it at such a parameter), a
matrix of a stated number of rows (`matrix<real^2x3>`, a literal), and a
value that has the number of rows of one of these (an operation on its
elements, `Inverse(A)`, `MatrixMultiply(A, B)`, `Transpose(K)` of a `K` of
stated size). They decline for a table of a run-time number of rows
(`Sum(Tabulate(f, n, 3))`), a `Filter` of the rows, the transpose of a
matrix of run-time size (its rows can have no element) and an input of type
`list<list<real^3>>` ("Sum of a list of lists that can have no row");
`Map(r ↦ Sum(r), A)` gives the sums of the rows. With
`sm := m ↦ Sum(m)` declared `(matrix<real>) -> list<real>`, `sm(A)` gives
`[5, 7, 9]`. `Mean`, `Median` and `Variance` of a matrix are errors of the
static type and decline, as does a `Product` whose canonical form is a
`Reduce` (`Product(2·A)` compiles; `Product([[1, x], [3, 4]])` declines).

Compiled `Equal` and `NotEqual` on numeric operands are the IEEE 754
comparison (`===` on JavaScript, `==` on the shader targets), with no
tolerance, as in the interpreter, which compares two numbers exactly at its
working precision (CE-1603). The values differ only by the precision of the
target: with `x, y: real`, `x + y = 0.3` evaluates to `True` at `x = 0.1`,
`y = 0.2`, because the interpreter adds the decimals at 21 digits, and the
compiled code gives `false`, because the double sum is
`0.30000000000000004` (a closed `0.1 + 0.2 = 0.3` is evaluated by the
interpreter when the code is generated, and gives `true`). The same rule
covers the element-wise `Equal`
of a list (`L = 1` with `L: list<real>` compares each element with
`===`), and the `Equal` of two lists or of two tuples of real numbers,
which is one boolean as in the interpreter (the same length, and each element equal to the
element at its index): with `L: list<real>` and `x: real`,
`x·L = [0.1, 0.2, 0.3]` at `x = 0.1`, `L = [1, 2, 3]` evaluates to `True`,
and the compiled code gives `false`, since `0.1 · 3` is
`0.30000000000000004`. `NotEqual` is the
negation of the `Equal` test, so it answers `true` on a `NaN` operand, as the
interpreter does. The value of a comparison over an absent operand is not
specified in compiled code (see "Caveats of compiled code"): with `x, y: real`,
`x = y` compiles to `(_.x === _.y)`, which is `true` when the caller
leaves out both, where the interpreter has no value.

`ApproxEqual` compiles to `|a − b| ≤ t`, where `t` is the engine's tolerance
when the code is compiled: a later change of `ce.tolerance` does not change the
code. The test of a complex difference is the conjunction of the tests of its
two parts. Two integers compare with `Equal` when `t` is less than 1, also in
the `bigint` mode. Two lists or two tuples give one boolean, and matrices do
too. A list and a scalar thread. Operands that are not numbers, a tuple with
another value and two lists of different depths decline. Next to the boundary,
rounding can give another answer than the interpreter. On GLSL, a `highp` float
has about 7 digits, so for operands larger than about 0.001 the default
tolerance is less than one rounding step, and the test is almost `==`. The
standalone Epsil compiler makes the same test. It reads the values at run time,
so untyped operands compile, and it throws a `TypeError` for the values that the
interpreter leaves unevaluated (strings, sets, records, quantities and values of
a nominal type).

A comparison whose value is the result (not a branch condition) is the plain
comparison, with no test for an input that the caller leaves out: with
`x: real`, `x > 0` compiles to `0 < _.x`, which gives `false` for `run({})`.
The interpreter has no value for `x > 0` while `x` has none, and the compiled
result for an input left out is undefined (R5 in "Shapes are settled at
compile time"). A `NaN` operand decides the comparison (`false`, or `true`
for `NotEqual`), as in the interpreter. See `docs/ERROR-MODEL.md`, the "An
unsupplied variable" item.

A compiled comparison is two-valued, also element-wise: each cell of a
compiled `Equal` or `NotEqual` of a list is a boolean. With
`Equal([1, Missing], 1)`, the compiled code gives `[true, false]` and the
interpreter gives `[True, False]`; the compiled cell is a value computed from
an absent operand, which the caveats of compiled code leave unspecified. A
branch condition compiles to the same code as the comparison. A condition
whose static type admits a value that is not a boolean declines (R5), and so
does a condition that is a list (an element-wise selection). `Boole` of a
boolean gives 1 or 0: with `x: real`, `Boole(x < 1)` compiles to
`((_.x < 1) ? 1 : 0)` on JavaScript and to `((x < 1.0) ? 1.0 : 0.0)` on GLSL,
and `Boole` of a list of booleans gives a list. `KroneckerDelta(a, b)` of two
scalars compiles as `Boole(Equal(a, b))`, and `KroneckerDelta(n)` as
`Boole(Equal(n, 0))`. A list operand of `KroneckerDelta`, three operands or
more, and both operators on `interval-js` decline. The rule is in
`src/compute-engine/compilation/ir/README.md`, "The contracts".

A consumer that needs tolerant equality evaluates through the interpreter, or
asks for a compile option; none exists today.

### Integer operations beyond the safe integer range

Compiled arithmetic is machine arithmetic. Every number is a double, so a
compiled `1/3` is `0.333…` and a compiled `2^1000` is `1.07e301`, where the
interpreter keeps exact values. A float result where the interpreter answers
an exact number is expected, and a sum that overflows the double range is
`Infinity`. The text that `String` gives of an integer is the text of the
double (CE-2080): `"\(n^5 + 1)"` at `n = 100000` is `"1e+25"`, where the
interpreter writes every digit (`"10000000000000000000000001"`); the `bigint`
mode writes the interpreter's text ("The `bigint` mode"). `String` of a number that is not an
integer compiles only for a literal and for an input of the compiled function,
and declines for another one: the interpreter writes an exact value as a
fraction or a radical (`"\(t / 1000)"` is `"2/125"` at `t = 16`).

JavaScript can format an integer captured by a constructor pattern
and the elements of a captured `list<integer>`. In a program without
entry parameters or host calls, it can also format a captured
`number` when every construction of that field supplies an integer
literal. A second call with a fraction rules out this proof, even if
the first call has already been lowered.

JavaScript recognizes the integer digit in `String(Floor(m / 2^k) % 2)`
for integer `m` and `k` even when the remainder has type `real | nan`.
A right shift preserves the sign for large positions where the power of
two would overflow. Any negative position gives an even quotient and
therefore the digit zero. Other computed operands of type `real | nan`
still need a proof that they can be formatted.

JavaScript also accepts the whole part and remainder in a helper
that sets `cents = round(abs(x) * 100)` and formats
`floor(cents / 100)` and `Mod(cents, 100)`. Every call sharing the
body must supply a real number literal whose scaled magnitude gives
the same integer below 2^52 in both the engine and JavaScript.
For example, 38.25 gives 3825 cents. The double product at 1.005
falls below the tie, so the call declines. A real input declaration
alone cannot prove the product.

An operation that reads every digit of its operand is different. A double
beyond `±(2^53 − 1)` (`Number.MAX_SAFE_INTEGER`) is the rounding of the value
that produced it: `2^60 + 1` is held as `2^60`. The remainder or the common
divisor of that double is a different number, not a less precise one:
`Mod(2^60 + 1, 10)` on the double is `6`, and the interpreter answers `7`.
On the JavaScript target, `Mod` and `Remainder` give `NaN` for a dividend of
magnitude 2^53 or more whose static type is an integer (or an integer or an
infinity, the type of `n!`), or that the program computes from integers only
(a local, whose static type is `number`, or the result of a recursive
function): `Mod(n!, 7)` at `n = 25` is `NaN`, where the interpreter gives
`0`. In a local, a float literal of 2^53 or more (`1.5e20`) is not an
integer; one below it with a whole value (`1.0`) is, so `1.0` doubled 70
times has the remainder `NaN`. The static type of a whole float literal is an
integer, so `(1.0e17 * n) % 7` is `NaN` too, also where the double is exact.
A comparison with `NaN` is false, so a test of the remainder takes its other
arm with no sign of the loss: `If(Mod(n·n, 2) = 0, 1, 2)` at
`n = 1000000002` is `2`, where the interpreter gives `1`. The generator
`x = (1103515245 * x + 12345) % 2147483648` is `NaN` from the first product
past 2^53 on. The code does not test whether the double is exact, so
`Mod(2^p, 7)` of `p: integer<0..>` is `NaN` at `p = 80` too. The remainder by
1 is `0`. The comparison costs about 0.6 ns, and it is left out where the
static type or the program bounds the dividend: an input
`n: integer<0..1000>`, the index of a loop, a length, `Min(Max(n, 0), 63)`, a
product of the index and a constant. Only the dividend is tested: the double
of `n·n − n·n + k` can be small and have lost digits, an unspecified value.
Any other dividend is the double that the code computed
(`Mod(x, 7)` of a real `x`, `Mod(2^n, 7)` of an integer `n`, whose power is a
rational at `n < 0`). An array of integers holds no `NaN`: the store
`a[i] = (1812433253 * a[i - 1]) % 4294967296` of a lost dividend throws
`incompatible-type`, in an `array<integer>` and in machine cells of a ranged
integer (`integer<0..32767>`, a byte of a tuple cell), whose typed array would
store `0`. A channel of a `color` cell is tested only when its value is
computed from such a remainder, which the code follows through arithmetic,
locals, branches, loops, calls of user functions and lists. The bytes of one
cell are tested before the first one is written, so a store that throws leaves
the cell as it was. On GLSL and on the interval target there is no test:
the value is the remainder of the float or of the double, an unspecified
value. On the JavaScript target, `GCD` and `LCM` of two
integers, one of them of magnitude 2^53 or more, give `NaN`; an operand
that is not an integer keeps the tolerant float GCD (`GCD(1e30, 0.5)` is
`0.5`). The runtime calls `realGcd` and `realLcm` (`numerics/numeric.ts`),
which the interpreter also uses for a float operand: there the `NaN` sends
a fold of `LCM` at machine precision to the exact fold (CE-1774). The
interpreter's value for exact integers is exact, so compiled `GCD(n!, 7)`
at `n = 25` is `NaN` where the interpreter gives `7`. The interval target
calls the integer `gcd` and `lcm`, with no such test: its value is the
value of the double. A closed node keeps the interpreter's value
(`Mod(2^60 + 1, 3)` is `2`). The remedy for the host is the `bigint` mode.
`BitAnd`, `BitOr`, `BitXor`, `BitNot`, `BitShiftLeft`, `BitShiftRight`,
`BitGet`, `BitLength`, `BitCount`, `BitRotateLeft` and `BitRotateRight` on the
JavaScript target compute on the integer that
the double holds, in two's complement, with no guard either: an operand of 32
bits takes the native operator, a larger one the `bigint` operator, so
`BitAnd(2^40 + 7, 6)` is `6`, not cut to 32 bits; a result past 2^53 is
rounded to a double, and a shift to the left past the doubles is `±∞`. A
real operand (a local of no stated type that a loop writes) that is not an
integer gives `NaN`. `BitGet(n, k)` is the parity of `⌊n / 2^k⌋`, which is
exact for every integer that a double holds; a negative index, an error of
the interpreter, gives `NaN`, and throws a `RangeError` in the `bigint` mode.
`BitLength` is exact for every integer that a double holds: it counts the
bits of the double's integer, not of a logarithm; `BitCount` counts its
1 bits by the `bigint` operator, also exact. `BitRotateLeft` and
`BitRotateRight` read the low `width` bits of the double's integer, with the
native operators for a `width` of 32 or less and the `bigint` operators
above it; a `width` that is not positive, an error of the interpreter, gives
`NaN`, and throws a `RangeError` in the `bigint` mode.

`IsPrime`, `IsComposite`, `MoebiusMu`, `PrimeNu`, `PrimeOmega`, `Totient`,
`Sigma0`, `Divisors` and `PrimeFactors` read the factors of their operand, and
`IsOdd`, `IsEven`, `IsSquare`, `IsTriangular`, `IsCenteredSquare`,
`IsOctahedral`, `IsHappy`, `IsPerfect`, `IsAbundant`, `IsPerfectPower`,
`IsSquareFree`, `Divides`, `Congruent`,
`DigitSum`, `IntegerDigits`, `IntegerString` and
`PowerMod` read its digits, so they throw a `RangeError` for an operand
beyond that range instead of answering for the double: compiled
`IntegerDigits(2^1000)` throws, where the interpreter lists the 302 digits
(CE-233). JavaScript accepts a third operand of `IntegerDigits`, a
width from 0 through 1,000,000 (CE-3258). The result contains the
least significant digits of the absolute value, padded on the left
with zeros. An invalid literal width declines and an invalid computed
width throws. The third operand of `IntegerString` follows the same rules
(CE-3398), and a negative integer keeps its sign before the digits
(CE-3864): `IntegerString(-5, 2, 4)` is `"-0101"`. `PowerMod` and
`ModularInverse` compute on `bigint` values.
Only the operands must be safe integers. `ModularInverse` accepts a
coefficient on the real lane and checks its value. The residue follows
the sign of the modulus. A fractional literal or a literal zero modulus
declines. A computed operand outside the domain or a pair with no
inverse throws a `RangeError`. A `NaN` coefficient could keep polynomial
division from reducing the degree of the remainder. `PrimePi` and
`NthPrime` throw past 20,000,768, where the interpreter gives an error (it
scans at most 10⁷ odd numbers, checked every 1,024). Where the interpreter
leaves the call unevaluated (`MoebiusMu(0)`, `NthPrime(0)`,
`PowerMod(2, -1, 4)`), the compiled value is `NaN`; `Divisors(0)` and
`PrimeFactors(0)`, whose value would be a list, throw, and so does
`Congruent(a, b, 0)`, whose value would be a boolean.

`IntegerSqrt`, `Sigma1`, `NextPrime`, `LucasL`, `CatalanNumber`,
`Subfactorial`, `BellNumber`, `NPartition`, `Stirling`, `Eulerian`,
`JacobiSymbol` and `FactorInteger` compute on `bigint` values for operands of
the safe range, and give the nearest double of the exact value: compiled
`BellNumber(60)` is `9.769393074670076e+59`. They are `NaN` where the
interpreter leaves the call unevaluated (`BellNumber(-1)`, or a result of more
than a million digits). `BellNumber(n, x)`, `CatalanNumber` of a real and
`FactorInteger` of a rational decline.

The `bigint` mode computes the operators of this section, but `PrimePi`,
`NthPrime` and `IntegerString`, with no limit of range. A call with no value is
`NaN` there, also for a list: `Divisors(0)`, `ModularInverse(2, 4)`.

In default JavaScript mode, `FromDigits` has an integer result when the
list elements and the base have the integer lane. The default base is
10. A helper with an untyped parameter can retain the integer lane of
a whole list even when its static element type is broader. A real base
or real digits keep the result on the real lane. The computation uses
JavaScript numbers and has their usual precision limits.

The `bigint` mode of the JavaScript target (`compile(expr, { mode:
'bigint' })`, "Compile modes") is exact beyond this range. It computes every
integer value of an integer-typed expression as a `bigint`, so `Mod(n, 10)`
at `n = 2^60 + 1` gives `7n`, and `Mod`, `Remainder`, `GCD` and `LCM` do not
throw. It has a size limit: `Power`, `Factorial`, `Factorial2`, `Binomial`,
`Fibonacci`, `BitShiftLeft` and `BitShiftRight` throw a `RangeError` when
their result would have more than
1,000,000 decimal digits, and `BitRotateLeft` and `BitRotateRight` when
their word would, where the interpreter leaves the expression
unevaluated. Both mean that there is no value, but the host receives a
different answer from each.

A closed node (no input, no local, no effect) is evaluated once with
`N()` and becomes a literal; a throw of `N()` means that the node is lowered
as written (`src/compute-engine/compilation/ir/README.md`).

## Running stored JavaScript

The code of a JavaScript compilation result reads only `_SYS` and `_`.
`@cortex-js/compute-engine/runtime` exports `createJavaScriptRuntime(options)`,
the `_SYS` that `run()` uses, with no engine behind it, so code compiled in one
place (a worker, a build) runs in another with only the numerics it calls. Its
type exposes `load`, `frame` (set with `setFrame`), `iterationLimit`, `deadline`
and `runtimeVersion`. The module also exports `sysHelpers`, the stateless
helpers that compiled code calls as `_SYS.<name>` (a runtime inherits them), so
that a host can lower its own operators the same way: the names and signatures
of its members follow the code of a compilation, and may change in any release
(compare `runtimeVersion`). `load()` evaluates
the definitions that read nothing per call (`preambleOnce`) once, as `run()`
does, and the rest (`preamblePerCall`) on every call, and applies the input
conversions of `run()` from `entryPlan`: a number given for a symbol read as
complex is lifted, the unsigned pole `~oo` given for a symbol read as real is
projected to `Infinity`, any other `{re, im}` value given for a symbol read
as real is refused, and a string or a typed array given for a symbol read as
an array is refused. Any other value outside the type of its symbol gives an
undefined result, as with `run()` (R6 in "Shapes are settled at compile
time"). The
engine-bound helpers take their state as options: `random` (draws outside a
`WithRandomSeed` frame and the integrals' Monte-Carlo samples; `null` denies),
`frame` (the enclosing frame, set with `setFrame()` and read back from
`runtime.frame.next`) and `deadline`. The option and the property
`iterationLimit` are deprecated and have no effect: `ce.iterationLimit` applies
to the interpreter only, and the passes of compiled code are bounded by the
compile option `iterationBudget` ("A limit on `Loop` passes"). A denied draw
throws a `CapabilityDeniedError`, a different class in each bundle: test
`e.name`, not `instanceof`. Tolerance, angular unit and the digits a negative
base's float exponent is read to (`reconstructionDigits`, 15 to 17 by the
engine's precision) are fixed at compile time, and compiled code always uses
machine floats.

The result and the runtime both carry `runtimeVersion`; a mismatch means the
code was compiled by another release, and `runtime.load()` refuses it, as it
refuses code with no `runtimeVersion`.

`runtime.load()` and `runtime.loadBroadcast()` also refuse code whose
`valueKinds` field names a kind type (see "Value kinds" below): such code
reads a host value for a symbol of a kind type through a check that is a
function of the host that compiled it, and stored code cannot carry a
function.

`compilation/javascript-runtime.ts` holds the helpers and imports no engine
code (`test/compute-engine/compilation/javascript/js-runtime.test.ts` bundles
the entry point and checks it). `run.SYS` is built from the same factory.

## Target boundaries

The JavaScript target supports the broadest dynamic representation. The
GLSL and interval targets expose narrower capabilities and must
decline outside them. A feature implemented for JavaScript is not implicitly a
cross-target promise.

Values crossing the compiled boundary use the target ABI. Complex values use
the documented scalar-or-`{re, im}` convention; nested collections retain
their shape. The entry steps of the JavaScript runner refuse only two kinds of
value, which compiled code cannot read correctly: a `{re, im}` value other
than `~oo` at a binding read as real, and a string or a typed array at a
binding read as an array. Every other value outside its type gives an
undefined result (R5 and R6 in "Shapes are settled at compile time").

The list carrier of the JavaScript target is the plain `Array`, in both
directions, and the contract of `run()` is: **inputs of the shape the
compiled code reads, results read-only** (decided by the user, 2026-10-13).
The runner does a constant amount of work per binding on each call — one
`typeof`, to refuse a `{re, im}` object in a real slot, lift a plain number
into a complex slot, project the unsigned pole, and refuse a string for a
binding the code reads as an array, and one brand check to refuse a numeric
typed array (`Float64Array`, `Int32Array`, …) there — and nothing whose cost
grows with an input. On a binding whose declared type proves a JS array, the
value passes as it is: its entries are never read, and a typed array is not
converted but refused with a `TypeError` that names the binding, so a host
converts it to a plain `Array` once, on its side (a typed array nested as a
row is an entry, and is not read). A
`{re, im}` object or a string at an entry of a list read on the real lane
computes with that value, as it would in plain JavaScript; the interpreter
is the route that validates. The `strict` mode, the default, reads the
entries of a `list<number>` on the real lane; the `complex` mode reads them on the complex lane (see "Complex
modes"). Any other value passes untouched, and the code reads it in the
shape of its declared type: a value of another shape (a number for a
binding declared `list<real>`) gives an undefined result. When the code then
throws, and a binding read as an array holds a number, the runner throws a
`TypeError` that names the binding and keeps the error of the code as its
`cause`: with `S: list<number>`, `Sum(S)` at `S = 5` throws
``"S" (type `list<number>`) received a number …``. A
collection, a `{re, im}` or a colour result comes back as the code built it,
with no copy: it may be a value the runner keeps for every later call (a
hoisted constant list literal, a bound symbol value, a colour of constants,
which is one object for every call), so a caller that writes to a
result changes what the next call answers. The result convention is kept —
a `{re, im: 0}` cell reads as a plain number — and a collection is copied
only when such a cell has to be rewritten, never in place. That walk, one
`typeof` per cell of a returned collection with no allocation, is the one
per-call cost at the boundary that grows with the data.

Before 2026-10-13 the runner walked every entry of a list input read on the
real lane on every call (to refuse a complex or non-numeric entry), copied a
typed-array input to a plain array on every call, and returned every
collection as a fresh array. For a kernel called 1.2 million times with a
9 801-element list input, the entry walk was the whole per-call cost (Tycho
ledger row 371, filed 2026-10-12); the typed-array copy and the result copy
were as long as the data. The engine-initiated compilations already ran with
`entryChecks: false`.

In JavaScript machine mode, `Take`, `Drop`, `Rest` and `Most` on a
statically known string slice its grapheme clusters and return a string.
A list of strings keeps its list shape. String reversal can change
cluster boundaries and still declines on a variable input.

A string is the one value the entry refuses for a binding whose declared type
is a list, an indexed collection or a `collection`, bare (`indexed_collection`)
or with an element type (`list<number>`, `list<string>`). The engine reads a
string as an indexed collection of its grapheme clusters, so the bare
`indexed_collection` and `collection` types admit one, but the compiled code
reads such a binding as an array and would read the string as UTF-16 code
units: `Length(S)` of `"😀a"` would be 3, where the interpreter gives 2. The
entry throws a `TypeError` that names the binding and its declared type
instead (decided by the user, 2026-10-07). A string does not inhabit
`list<string>`, `list<character>` or `list<list<string>>`, and the
interpreter refuses it there too. A type alias is read as the type it names.
A declared type and an inferred one are checked alike: an annotated
parameter and a declared symbol, and also an unannotated parameter or an
undeclared symbol whose collection type the engine inferred from its uses,
because the compiled code reads the binding as an array in every one of
these cases. A type that a string inhabits through a text member is not
affected: `string` itself is compiled as text, and a union with a string
member (`string | list<number>`) does not compile and runs on the
interpreter. `indexed_collection<character>` and `collection<character>` are
an open case: a string inhabits them, the entry does not refuse it, and the
compiled code still reads it as UTF-16 code units. Typed arrays
are not used inside the artifact: a typed pipeline measured no faster than the
plain one on the witness that asked for it, so the container would add
per-helper result-kind rules for no gain. The measurements and the decision
are in
`docs/plans/2026-09-07-numeric-list-store-and-typed-array-boundary.md`.

### The compiler

`compile()` to `javascript`, `glsl` and `interval-js` uses the compiler of
`src/compute-engine/compilation/ir` (its `README.md` has the contracts and,
under "Options and results", the options it maps or declines). A program or
an option outside it declines with `outside-profile`, and `fallback` applies
as for any other decline: on `javascript` the result runs the interpreter,
on `glsl` the result has no code, and on `interval-js` it runs the interval
fallback ("Interval results"). An internal error is a `compile-error`. The
options `target`, `functions`, `operators`, `imports`, `preamble`,
`strictTypes` and `broadcast` throw an error that names the option;
`profile: 'ir'` and `callerLocals` are accepted and have no effect. An operator's
`compile` handler returns an `Expression`, which is lowered in place of the
node, or `undefined` to defer; a handler that returns code text declines.
The result of a function with no stated result type is the type of the
expression that a handler gives for the value of its body, not the type
that the engine gave the body before the rewrite, and `context.typeOf` of a
call of the function gives that type (CE-3046). With a `Which` handler that
rewrites the arm `-1` to `[-1, -1]`, `C(u, 4)` and `C(u, 4)[1]` of
`C := (a: real, b: real) ↦ Which(b < a, [a, b], True, -1)` compile; a
result type stated with the body (`integer | list<real>`) is checked as it is
written, and the call declines.

In JavaScript a direct call at the program result can have an inferred
result of a string or a flat list with a literal `Missing` alternative.
When the lowered body proves both alternatives, the host receives the
string or array on the present branch and `undefined` on the other.
This rule gives no nested reader permission to assume a present value.

An input of type `unknown` or `any` is refused, on `javascript`, `glsl` and
`interval-js`, with the `untyped-input` diagnostic (all such names in
`value`); an input of type `number` is a `real`, or a `complex` in
`mode: 'complex'`. On JavaScript, `Mod` of an integer of 2^53 or more is
`NaN` ("Integer operations beyond the safe integer range"). The code reads the
runtime `_SYS`, and the result has the fields of stored code
(`runtimeVersion`, `preambleOnce`, `entryPlan`):
`createJavaScriptRuntime().load()` and a worker of the kernel pool load it,
and `run()` is built by the same loader. `shippable` is `false` for code
that draws or integrates.

An integral calls the quadrature of the runtime (`_SYS.irIntegrate`) and its
Monte-Carlo fallback. On JavaScript, a scalar integrand with a scalar lower
bound and a flat numeric list of upper bounds reads both bounds once. The
compiler searches once for a scalar closed form and evaluates it in list
order. The scalar guards apply to each element, including the fallback to
quadrature where the formula gives `NaN`. Without a suitable closed form
each upper bound gets its own quadrature. A JavaScript definite
integral with real bounds also admits a short literal list or a supported
call mapped over a short fixed-length numeric list. It reads the bounds
once and integrates each
element separately. An integrand that is a list of a length known only when
the program runs (`∫₀¹ x/ElementMax(E, x) dx` of `E: list<real>`) is a loop
over the elements of its lists, one quadrature per element, when the body is
element by element in lists that do not read the variable: each node of list
type that reads the variable is a row of the library that threads over its
operands, a `Block` of one expression, an `If` or a `Which` of scalar
conditions, an `Integrate` of such a body (a nested integral), or a call of
a user function that the interpreter maps over each list argument (only a
parameter declared `broadcastable<T>`: `∫₀¹ y·c(y, E) dy`; CE-3038), whose element
is the call with the element of each list. The variable is a scalar there,
also when the engine types it `broadcastable<number>` from its use as such
an argument. A parameter that takes the list whole declines. The lists
and the bounds are read once; lists of different lengths throw, where the
interpreter leaves the integral unevaluated. A scalar part that reads one of
the lists (`Sum(E)` beside `Sin(x + E)`) declines. A sample that is not finite of a product with an exponential
factor of the variable is its value in log space when that is finite, as in
the interpreter: `∫₀^∞ x^100·e^−x dx` (its integrand is `∞·0` past about
x = 1,200) is 100!. On JavaScript, an integral with one bound a literal
infinity whose integrand is a product of sines and cosines of linear
arguments and an envelope (`sin t·cos(√2·t)/t`) integrates each frequency
on its own when its lobes give no value, as in the interpreter
(`_SYS.irIntegrateTrig`): `∫₀^∞ sin t·cos(√2·t)/t dt` is 0. Each
coefficient, frequency and phase is computed before the quadrature, so it
can read an input or a name bound in the program (an index of `Sum`, a
parameter): `∫₀^∞ sin t·cos(a·t)/t dt` with the input `a = √2` is 0
(CE-2912).
The fallback's estimate changes between runs, as in the
interpreter (`∫₀^1000 Mod(t, 1) dt` is about 500). A product with a
rational constant `p/q` whose denominator is not a power of two is
`(p · factors) / q`, so a quotient that is an integer in exact arithmetic is
that integer (`Floor(x/49)` at 49 is 1); on GLSL the division is a helper
that gives an integer or a half-integer quotient exactly for a dividend
below 2^23. A product of a matrix (a list of rank 2 or more) with another
list, and a power of a matrix, decline: the interpreter's value is the
matrix product or power, or element by element for some operands. The
matrix operators (`MatrixMultiply`, `MatrixPower`, `Determinant`,
`Inverse`, `Transpose`, `Trace`, `RowReduce`, ...) compile on JavaScript
for a matrix whose rows have a stated length (`matrix<real^2x3>`,
`list<list<real^3>>`, a literal), and `Cross` also on GLSL and
`interval-js` (`ir/README.md`, "Matrices"): `A^2` of
`A: matrix<real^2x2>`, whose canonical form is `MatrixPower(A, 2)`,
compiles.
The result of an expression has `broadcast()`, `broadcastAsync()`,
`willUsePool()`, `runAsync()` and `willParallelize()`: each cell of a batch
is the value of `run()` at that cell, a batch has no batch body, and
`runAsync()` runs `run()` (no loop goes to the pool). With `mode: 'bigint'` it computes every integer as a `bigint`, with the
helpers, the inputs, the results and the pole of "The `bigint` mode"; a
program with a real or complex value anywhere (`n + x` of a real input `x`,
`Sqrt(n)`) declines with `bigint-lane`, and the option `vars` with
`outside-profile`. A colour result (`Rgb`, `Hsl`, `Hsv`,
`Oklab`, `Oklch` of three or four operands, the five `As*` conversions,
`ColorMix`, …) is a `CompiledColor` object in the space of the
interpreter's value, and a colour input is such an object of any space
("Color values"; `compilation/ir/README.md`, "The colour lane").
`ColorToString` of a colour whose space is known when the code is compiled,
in a format that is absent or a string literal, is the interpreter's string;
a list of colours as an input, `ColorToString` of a colour that can be of
several spaces or of a colour input, and `ColorFromColorspace` decline.

**Frame inputs.** `frameInputs` is an optional array of names. In strict
JavaScript, `broadcast()` and `broadcastAsync()` may share pure
numeric work across a batch. The compiler ignores hints outside the entry
parameters, including unused names and names read only through `vars`.
Every remaining name must have a scalar number in the validated layout.
A grid index is varying even though the host gives its length as a number.
Missing parameter values, varying hinted inputs, unsupported shapes
and modes, and nested batches all retain ordinary evaluation. A prepared
call keeps the same iteration budget per cell. A new batch always reads the current numbers.
An empty hint permits tables indexed only by a bounded loop variable.
The compiler may decline the optimization without declining compilation.
Each async slice prepares its own values, whether on the calling thread
or a worker. A smaller `chunk` can repeat more preparation. No table stays
active across a yield. The hint leaves `run()`, stored and reloaded code,
GLSL and interval results unchanged. See the IR README, “Batch preparation”.

With `to: 'glsl'` the compiler takes a scalar
or a list result of stated length (a point `vec2(cos(t), sin(t))`; a list of
2 to 4 numbers is a `vecN`, another length a `float[n]`) of real, integer or
boolean inputs and of inputs that are tuples or lists of a stated length
(`At(L, k)` with a run-time index is NaN outside the list), to
a result with no `run`: `code` is an expression, or statements that
end in `return`, in which an input is its bare name, or its `vars` text (a
name, a member or an element of one, such as `u_x`, `u.P` or `u[0]`; the
name stays in `freeSymbols`). A scalar reduction such as `Sum(Filter(L, p))`
can scan a list of stated length when the predicate and reduction body are
pure. It updates the accumulator only where the predicate is true.
A scalar reduction can also consume a one-clause comprehension over a
bounded integer range, optionally scaled by a numeric literal. For example,
`Min([Sin(i) for i in 2 * Range(0, Ceil(t/4))])` with `t: real<0..5>`
visits at most three elements. Its source count can vary while the result is
always scalar.
`preamble` holds the helpers (`_gpu_ir_…`) and
the user functions (`_fn_ir_…`); `freeSymbolTypes[name].lowered` is `float`,
`bool`, `vecN` or `float[n]`. A shader cannot throw, so the pass cap is
the option `iterationBudget` (10,000 by default), counted
by loop: a `Sum` or a `Product` of more passes is `NaN` (a list of `NaN`
of the term's length for a list term), and a program
whose loops can run more passes in all, bounded at compile time (a constant
count multiplied down the nesting, a run-time count as one pass), declines.
Loops of run-time counts, nested or one after the other, compile; when they
can run more passes in all than the cap, the code counts every pass in one
counter and gives `NaN` past the cap. It has no NaN-safe helpers and no
exact sine hash: an operand of `Mod` or `Fract` in which a constant of
magnitude 1000 or more amplifies a trigonometric value has the warning
`float32-unsafe-argument`.
A nonrecursive function can return a numeric matrix as an array of
vectors when both dimensions are fixed and the width is 2, 3 or 4.
A user function can return a point or a list of a stated length, and read
an input that is a point, a list in storage or a list of at most 4
elements; materializing an element-wise operation over a list of more than
64 elements declines. A supported reduction can consume its elements
directly. A list parameter declared with no length (`list<integer>`) takes
the stated length of the argument of the first call of its function; a call
whose argument has another length, or no stated length, declines. With `storage: { S: 'sampler2D' }` the list input `S`
is read from the host's texture (a single-channel float texture, one
element per texel, row-major from texel (0, 0), read at level 0 with no
filtering; `_gpu_ir_texel`), by `At`, by a reduction or an element-wise operation, and
in a user function, which takes a `sampler2D` parameter; `S` as a value
declines. A user function takes every input that its body reads as a
parameter. A direct recurrence can compile to a loop when every call has
finite integer depth bounds and the upper bound is at most 64. Its state
is a real or integer scalar or a fixed vector of two to four numbers.
The base case is chosen at zero, and each step reads only the preceding
state with every other argument unchanged. For a `depth == 0` base case,
callers must prove the depth is nonnegative. A `depth <= 0` base case also
admits negative depths.
A colour is a `vec4` of its three channels and its alpha, in the space of
the interpreter's value, and `resultColorSpace` names the space of a colour
result; a colour input is a `vec4` of its sRGB channels and its alpha
("Color values"). The five `As*` conversions compile anywhere in the
program, and so do `ColorMix`, `ColorContrast`, `ColorDelta`,
`ContrastingColor`, `GamutMap`, `ColorToColorspace`, the fields of a colour
other than `hex`, `ColorMatches`, `==`, `ColorUpdate` with a dictionary
literal and `Color` of a string literal (`compilation/ir/README.md`, "The
colour lane"). A name whose value is a colour constructor of numbers, with
an alpha or not (`Hsv(270, 0.4, 0.95)`), is that constructor of literals, on
both targets, as a name that holds a number. A user function may take a
colour parameter and return a colour (declared `color` or inferred).
Anything else, and the options it does
not map (the README lists them), decline with `outside-profile`; with
`fallback`, the result has no code.

**The predicate.** `canCompile(expr, options)`, exported from
`@cortex-js/compute-engine/compile` beside `compile()`, tells whether
`compile(expr, options)` gives code, on each of the three targets. It runs the
whole compilation with `fallback: false`, emission included, so it costs as
much as `compile()`, and answers `{ ok: true, shippable }` when it gives
code, or `{ ok: false, diagnostic }` with the diagnostic of the decline. It
never throws: an invalid expression or an invalid option gives `ok: false`
with the message of the error. Its answer depends only on the expression,
the options and the declarations that the expression reaches (the types of
its free symbols, the definitions of the functions it calls), so a host can
keep it until one of those declarations changes.

### `PDF` and `CDF` of a distribution

`PDF(dist, x)` and `CDF(dist, x)` compile to the closed form that the
interpreter gives for the application at compile time, or to a call of a
kernel of the runtime: with `m`, `s` and `x` declared `real`,
`PDF(NormalDistribution(m, s), x)` is the code of
`e^(-(x - m)^2 / (2 s^2)) / (s sqrt(2 pi))`. The distribution is a
constructor written as the first operand, or a symbol that holds one, whose
value is read at compile time as the value of any other symbol is. The
parameters and the point are numbers or expressions of the inputs. A
distribution in any other place declines (`Mean(NormalDistribution(m, s))`,
a distribution as the result).

| Distribution                                                          | `PDF`               | `CDF`    |
| --------------------------------------------------------------------- | ------------------- | -------- |
| `Normal`, `Uniform`, `Exponential`, `Geometric`, `StudentT`           | closed form         | closed form |
| `Poisson`, `Binomial`, `NegativeBinomial`, `Beta`, `FRatio`           | kernel              | closed form |
| `ChiSquare`, `Gamma`                                                  | kernel              | kernel, `javascript` |
| `Hypergeometric`                                                      | declines            | declines |

The closed form of the `PDF` of the seven distributions of the second and
third rows multiplies and divides factors that leave the doubles where the value does
not: the Poisson mass `λ^k e^(-λ) / k!` is `0.0326` at `λ = k = 150`, and
`λ^k` is then above the largest double. Their `PDF` is a call of a kernel
of the runtime (`numerics/densities.ts`, the saddle-point form of Loader),
which the interpreter's `PDF` calls too at `precision: 'machine'`:
`PDF(PoissonDistribution(a), k)` is `_SYS.ir.poissonmass(_.k, _.a)`. The
kernel is within a few ulps of the value next to the mode. In a tail its
error is about `1e-16` times the larger term of the deviance
`x ln(x/m) + m - x`, which grows with the parameters: at most `3.5e-13` on
the points of `test/compute-engine/numerics/densities.test.ts`, and
`1.6e-12` for `PDF(ChiSquareDistribution(34347), 28084)`, whose value is
`6.1e-145`. With parameters above about `10^7` the rounding of the centre
`m` (`n p`, `x/θ`) adds an error of about `1e-16 |x - m|`, also next to the
mode: `PDF(BinomialDistribution(33333333333333, 0.3), 10000021166010)` is
`1.9096047077e-21`, and the value is `1.9096046999e-21`. It gives 0 off
the support, as the interpreter does. The
`CDF` of a normal distribution is written with `Erfc`, which keeps the
digits of the lower tail.

The closed form of the `CDF` of a gamma or a chi-square distribution,
`1 - GammaRegularized(α, x/θ)`, has no digit left where the value is below
`2^-53`. That `CDF` is a call of a kernel too, the lower regularized
incomplete gamma function that the interpreter computes at a literal point:
`CDF(GammaDistribution(a, b), x)` is `_SYS.ir.gammacdf(_.x, _.a, _.b)`, and
at `a = 2`, `b = 1`, `x = 10^-10` it gives `4.9999999996666536e-21`.

Each closed form compiles on the targets that have its operators: all of
them on `javascript`; on `glsl` and `interval-js` those of elementary
functions and `Erfc` (the `PDF` and `CDF` of the normal, uniform,
exponential and geometric distributions), and on `glsl` the `PDF` of the
Student t distribution. A `CDF` that is a regularized incomplete gamma or
beta function declines there, and so does a `CDF` that is a kernel.

A `PDF` that is a kernel compiles on `glsl` and on `interval-js` too, and
declines in the `bigint` mode.

On `glsl` the kernels are ports of the saddle-point form to single floats
(`print-glsl.ts`): `PDF(PoissonDistribution(a), k)` is
`_gpu_ir_poissonmass(k, a)`. The error is a few times `6e-8` times the size
of the logarithm of the value plus the condition of the value in its
operands: within `4e-6` at small parameters and within `1e-4` at parameters
of a few thousand on the points of
`test/compute-engine/compilation/gpu/ir-glsl-special.test.ts` (measured in
SwiftShader). A value below the smallest normal float, about `1.2e-38`, is
0.

On `interval-js` each kernel is a function of the interval library
(`interval/densities.ts`): `PDF(PoissonDistribution(a), k)` is
`_IA.poissonMass(_.k, _.a)`. The result holds the value of the double
kernel at every point of the box, widened by a bound of the error of that
kernel that is measured, not proven. At a box that is a point the relative
width is about `3e-12` at parameters of `1000`, and `4e-7` at parameters
of `10^13`. With a box in the point alone, or in one parameter
alone, the bounds are the extreme values over the box: the densities are
unimodal or monotone in the point, and the largest value in a parameter is
at a known point or is bounded by tangents of the logarithm of the density.
With boxes in the point and in a parameter, the upper bound is the
logarithm of the density computed in intervals, which is wide at large
parameters: for `PDF(GammaDistribution(a, 1), x)` with `a` in
`[199.9, 200.1]` and `x` in `[198.9, 199.1]` the result is
`[0.0283, 0.0995]`. A mass over a box that holds an integer and other
points is `singular` with a value whose lower bound is 0, as a jump is. A
box that reaches a pole of the density (a gamma distribution of shape below
1 at 0) is `singular` with no value. A box of a parameter that is outside
the domain is `empty`; one that is partly outside it gives a `partial`
result, or a `singular` one where the result is a jump or a pole.

Compiled code does not give the interpreter's error for a parameter outside
the domain of its distribution (`s <= 0`, a probability outside `[0, 1]`),
which the static type does not show: the value is not specified. A closed
form does not test its parameters: `PDF(NormalDistribution(m, s), x)` at
`s = -1` gives the negative of the density at `s = 1`. A kernel gives
`NaN`. A literal parameter outside the domain is an error of the canonical
form, and the compilation declines. An application that compiles to a
closed form declines with a draw as an operand: the closed form reads the
point more than once. A call of a kernel reads its operands once, the
parameters and then the point, as the interpreter does. An application
declines when a name that it reads holds a draw (`a` with the value
`1 + Random()`, or a symbol that holds `GammaDistribution(1 + Random(), 1)`):
the value of the name is read when the code is compiled. The angular unit
does not matter: the angles are in the operands, which are compiled as
anywhere else.

### Interval results

The `run` of an `interval-js` compilation gives one shape for each kind of
value (decided by the user, 2026-10-18):

- A scalar value is always a kinded `IntervalResult`:
  `{ kind: 'interval', value: { lo, hi } }`, `{ kind: 'empty' }` (no value
  over the cell), `{ kind: 'entire' }` (no bound is known), a `singular`
  result (a pole, or a jump with its enclosure), or a `partial` result (a
  value over part of the cell only). The runner never gives a bare
  `{ lo, hi }`. A constant (`5`, `π`), a bare variable (`x`) and a block that
  returns a local gave one before 2026-10-18, while a computed value
  (`x + 1`) gave the kinded form; the runner now wraps such a value. An
  enclosure whose lower bound is `NaN` is the absent marker of the compiled
  code, bare or carried by an `interval` or `partial` result (an operation
  over an absent operand), and the runner gives `{ kind: 'empty' }` for it:
  `Min(L)` with `L = []` gives `empty`. A broadcast over lists whose lengths
  differ at run time is an error that the static type does not show, so its
  value is unspecified: with `L`, `M: list<real>`, `Sum(L + M)` at
  `L = [1, 2]`, `M = [1, 2, 3]` gives the point `6`. Lists of two lengths
  that the types state (`[1, 2, 3] + [1, 2]`) decline, and so does a
  conditional whose undecided arms are a number and a list
  (`unsettled-shape`).
- A collection value (a list, a range) or a tuple (a point) is an array of these
  values, nested as the collection is. Each element is wrapped in the same
  way: `[x, 3]` over `x = [−1, 1]` gives
  `[{ kind: 'interval', value: { lo: −1, hi: 1 } }, { kind: 'interval', value: { lo: 3, hi: 3 } }]`.
- A relation is a tri-state verdict: the string `'true'`, `'false'` or
  `'maybe'`. An ordered comparison or an `Equal` with an `empty` operand
  (no value over the cell) is `'false'`, as the scalar targets answer
  `NaN > 0` with `false`; with a `partial` operand it is at most `'maybe'`.
  A `NotEqual` is the negation of `Equal`, so with an `empty` operand it is
  `'true'`, as the scalar targets answer `NaN ≠ 0` with `true` (user
  decision 2026-10-25, ROADMAP CE-396). With a `partial` operand it is
  `'true'` only when the enclosures do not overlap, since `≠` holds where
  the operand is undefined. An absent operand is an `empty` result, and the
  verdict of a relation over it is unspecified.

The interpreter fallback (`success: false`, with `fallback` not `false`)
gives the same shapes. It evaluates at the midpoint of each input, so it
gives a bound only when every input is a point: then a number is the
`interval` result of a point only when the interpreter's value is exactly
that double (an integer, `1/4`), and otherwise `entire` (`Gamma(0.3)`, a
quadrature, `1/3`: no double is the value); a boolean is `'true'` or
`'false'` only when every number it is computed from is exact (an input
counts as the double it was given), and otherwise `'maybe'`, since the
interpreter compares the values at its working precision, not their doubles
(`Gamma(0.3) < 2.991568987687591` is `True` at 21 digits); and an absent
value is `empty`. Over an input wider than a point,
and for an expression that draws a random number, a number is `entire` and
a boolean `'maybe'`.

A root whose value is a function (a `Function` literal, a block whose value
is one, a symbol whose value is one) is never given as a function value.
The result has `calling: 'lambda'`, as a root `Function` literal has on
the JavaScript target: `run` takes the arguments of the function, each converted as a variable of a vars object is (a number
is a point interval), and gives one of the shapes above. `x ↦ 2x` with
`run(3)` gives `{ kind: 'interval', value: { lo: 6, hi: 6 } }`, and with
`run({ lo: 1, hi: 2 })` the enclosure `[2, 4]`. There is no vars object, so
such a root declines when it reads a free symbol (`x ↦ a·x`), and the
result has no `broadcast()`. The root must be a literal, a symbol or a block
whose value is one of these: the interval lowering of an `If` takes the hull
of its arms and `When` wraps its value as an interval result, so neither
gives a function. A function-valued `If` or `When` at the root reads no free
symbol, so its condition is a constant: it is evaluated at compile time, and
the function it selects is the root (`If(1 > 0, x ↦ 2x, x ↦ 3x)` is
`x ↦ 2x`; a nested `If` is selected in the same way). The root declines when
the condition is not decided: it has an effect (`If(Random() > 2, x ↦ 2x,
x ↦ 3x)`, where the interpreter draws on each call), it does not evaluate to
`True` or `False`, or it is the `False` condition of a `When` (the
interpreter gives no function). The branch that is
not selected is still checked: when it is invalid or has a sub-expression of
static type `error`, the root declines for it. An `If` that is the last
statement of a block is not selected, since its condition can read a local
of the block, and declines. A function whose value is a function
(`x ↦ (y ↦ x + y)`) declines too: the runner converts the arguments of the
outer function only. The interpreter fallback of a declined function-valued
root has `calling: 'lambda'` as well: it evaluates `Apply(expr, …)` with
each argument boxed by the type of its parameter (an array for a `tuple`
parameter is a point; `'true'` and `'false'` are booleans for a boolean
parameter only), and a function value gives `{ kind: 'entire' }`. Before 2026-10-31 `run` gave the compiled
JavaScript function over enclosures, which a caller could not call with
numbers (ROADMAP CE-726).

A conditional whose condition is undecided over the cell gives the hull of
its arms. When one arm is `empty` — the missing default of a `Which`, or an
arm with no value, such as an `At` out of range — the other arm is present
over part of the cell only, and the hull is that arm clipped as an undecided
`When` clips it: an `interval` becomes `partial`, and a list is clipped
element by element. `Which(x < 0, 1)` over `x = [−1, 1]` gives
`{ kind: 'partial', value: { lo: 1, hi: 1 }, domainClipped: 'both' }`; before
2026-10-18 it gave an `interval` result, a value claimed over the whole cell
(`hullValues`, `interval/comparison.ts`).

## A limit on `Loop` passes

A compiled `Loop` has no count of its own. On JavaScript,
`Block(k := 0, Loop(k := k + 1), k)` (the loop in a statement position)
compiles to a loop of 2^53 passes, which in practice does not return: only a
deadline of the engine (`ce.withTimeLimit({ ms: 500 })`) stops it, and GLSL
and `interval-js` decline it. The interpreter stops the same loop at
`ce.iterationLimit`. A host that runs an imported document sets a limit when
it compiles the code:

```js
const { run } = compile(expr, { iterationBudget: 1e6 });
run({}); // throws a CancellationError with the cause `iteration-limit-exceeded`
```

**What counts.** Each iteration of a `Loop` adds one to one total for a call of
the compiled code. The three shapes of the loop count the same way: no indexing
set, a counted range and a for-each over a collection. The total covers nested
loops and the loops in the bodies of user functions, because a limit for each
loop would allow the budget squared for two nested loops. `Loop(body,
Element(i, I), Element(j, J))` counts as the two nested loops that it is equal
to: one for each element of `I`, and one for each element of `J` under it. A
guard counts its element also when it refuses it, and an outer clause counts
when its inner source is empty. Otherwise `Element(i, 1..4e9, i < m)` with `m` at
0 would run for all of its elements with no check. A budget that is not an
integer is floored. One exception: a `for k in keys(d)` of a dictionary
literal that writes a local list of pairs (`pairs = [...pairs, (k, v)]`,
"Dictionary literals") is lowered as its passes one after the other, with no
loop, and they count none; their number is the number of keys of the literal.

**Over the limit.** The code throws a `CancellationError`, with the cause
`iteration-limit-exceeded`. A `Loop` has no value to replace, and the statements
after it would read partial state, so the `NaN` of an over-budget `Sum` does not
apply. No compiled `catch` takes the error, and it does not start the
interpreter fallback (see "Fail closed"). On `interval-js`, `run()` and `load()`
throw it too, and they do not answer `{ kind: 'entire' }`: the call stopped, and
that says nothing about the inputs.

**A batch.** `broadcast()` keeps its rule that a cell catches its own error: the
cell over the limit gives `NaN` (on `interval-js`, an `error` cell), and the next
cell starts at 0. The budget applies to each cell, so a batch costs up to the
number of cells times the budget. Only the slice form counts the failures
(`BroadcastSlice.failures`): a synchronous `broadcast()` gives the `NaN` with no
report.

**A function value.** The total is for one call, so the code needs a place to
start it in each call of a function. A `Function` literal at the root has one,
and so has a function-valued root on `interval-js`. Any other code whose value is
a function declines when it counts passes, with an error that names
`iterationBudget`: with `countTo` a user function, `compile(ce.symbol('countTo'),
{ iterationBudget: 5 })` and `Block(f := Function(…), f)` decline. Without this
rule the reset would run once, when the value is made, and later calls would
share one total, so a valid call would throw. A `Function` literal whose body
gives a function declines for the same reason.

**A count, not a time.** The limit is deterministic: a test and two machines
stop at the same pass, and the check reads no clock. A host that wants a time
limit measures the cost of a pass.

**With no limit, no check.** Without the option, the emitted code has no count.
With the option and no `Loop`, the code of a `Sum` or a `Product` keeps its
own rule and the code has no reset.

**The mechanism.** Each iteration starts with `_SYS.countLoopPass(n)`, or
`_IA.countLoopPass(n)` on `interval-js`, and the code resets the total first:
`_SYS.resetLoopPasses()` is the first statement of the body of each call of
the entry (`ir/print-js.ts`), and `_IA.resetLoopPasses()` runs at each call
on `interval-js` (`ir/print-interval.ts`). The total is on the runtime and
not in a local of the code, because the definition of a user function lives
outside the entry, and stored code reads only `_SYS` and `_` (see "Running
stored JavaScript"). The runtime of `createJavaScriptRuntime()` and the
interval runtime both carry the counter (`makeLoopPassCounter()`).

**Targets.** A shader cannot throw, so GLSL has a cap of its own, with a default
of 10,000 passes and `NaN` over it ("The compiler"); a `Loop` with no
indexing set declines there.

**Not covered.**

- A `Sum` or a `Product` keeps its own rule: the loop gives `NaN`, or the
  `entire` interval on `interval-js`, before its first pass.
- A `Comprehension` has no count, and a guard that keeps few elements can run
  over a long range: `Comprehension(1, Element(i, 1..m, i < 0))` with `m` at 3e7
  runs all of its elements.
- A helper of the runtime over a list that exists is finite, and one long call
  inside a pass is not interrupted.
- On the JavaScript target, a `Loop` over `Element(i, Range(lo, hi))` of more
  than 2^32 passes stops on the budget's `CancellationError` when the budget is
  below 2^32. With a larger budget, such a loop throws a `RangeError` before its
  first pass, or, for a loop with a `Break`, past 2^53 passes. A `Range` held as
  a list value of more than 2^32 elements throws the `RangeError` too, with or
  without the option. On `interval-js`, the count of a `Range` of 2^32 elements
  or more gives `entire` before the first pass, with or without the option: the
  mode computes no length of 2^32 or more (`_IA.rangeCount()`).
- A call that the compiler folds at compile time runs no pass: with
  `g(n) := Block(s := 0, Loop(s := s + 1, Element(i, 1..n)), s)`, the code of
  `g(3)` is `3`, whatever the budget.
- The expression of a decline runs in the interpreter, which applies
  `ce.iterationLimit` and not this option.
- The fill of a parameter default in the `run()` of a `Function` literal has a
  total of its own, before the total of the body.
- A host function that calls compiled code on the same runtime from inside a
  pass resets the total of the outer call.

The numeric ladder of `Limit` compiles its samples with this option
(`LIMIT_PROBE_ITERATION_BUDGET`), and the host has not set it. So a compiled
sample over that budget reads as `NaN`, the signal at which the ladder stops, as
for a `Sum`: the limit of `n ↦ Block(s := 0, Loop(s := s + k^(-3), Element(k,
1..n)), s)` at infinity gives about 1.2020569, and does not throw. A host that
compiles the same function with the option itself gets the throw.

## Compile modes

The `mode` option selects how the compiled code computes numeric values:
`strict`, `complex` or `bigint`. The `javascript` target offers the three
modes, and `interval-js` offers `strict` only. `glsl` offers `strict` and
`complex` (an input of type `number` is a `vec2`). A request for a mode that the target does not offer
declines with the code `'unsupported-mode'`. The default is `strict` on
every target. The first two modes select how the code handles complex
values (below). The `bigint` mode selects how it computes integers ("The
`bigint` mode", at the end of this section).

The mode `auto` was removed in the release after 0.177.0 (user decision of
2026-11-02, `docs/plans/2026-11-02-language-axes-options.md`, §6). A
request for it declines with `'unsupported-mode'` on every target, with a
message that names `complex` as its replacement. The result fields
`promoted` and `escalation` were removed with it.

| Input                                                            | 0.177.0 (default `auto`)            | Now (default `strict`)                         |
| ---------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------- |
| `Sqrt(x)`, `x: real`, at `x = -4`                                | promoted; `{re: 0, im: 2}`           | `NaN`; `{re: 0, im: 2}` with `mode: 'complex'` |
| `x + 2i`, `x: real`                                              | complex, static                      | complex, static, unchanged                     |
| `h = (p) ↦ p[1] + 1`, `P: list<tuple<complex, real>>`, `h(P[1])` | lane recorded, restart               | `lane-mismatch` decline; compiles with `mode: 'complex'` or `(p: tuple<complex, real>)` |
| `f = (x) ↦ x^2` compiled real, called with `2i` by the host      | restart in complex mode              | outside the type, unspecified                  |
| `compile(e, {mode: 'complex'})`                                  | complex                              | complex, unchanged                             |
| `compile(e, {mode: 'auto'})`                                     | `strict` plus promotion and redo     | `unsupported-mode` decline                     |

`strict` is the only discipline that the default uses. The lane of a value
is complex when its static type is complex (a declared `complex` input or
parameter, a complex literal, an operation whose result type is complex),
and real otherwise. A binding typed `number` is real: the value given
there must be real (see "Caveats of compiled code"). An operation whose exact value is complex on a real lane
gives `NaN` (see "Caveats of compiled code"). A complex-shaped value that
reaches a binding the compilation shaped real declines with
`'lane-mismatch'`; the compilation is not redone in another mode.
`complex` compiles wide numeric scalar bindings through the complex
functions of the runtime (`_SYS.ir`, `COMPLEX_FUNCTIONS`;
`compilation/ir/README.md`, "The complex lane"). A list input whose cell
type admits a complex value (`list<number>`, `list<complex>`) declines in
the `complex` mode: a run-time test would be needed to tell a number cell
from a `{re, im}` cell.
In the `complex` mode an unknown-sign radical or logarithm (`Sqrt`, `Ln`,
`Log`, an even `Root`, a non-integer `Power`) is promoted to the complex
kernel. A kernel compiled in the `complex` mode returns a JavaScript
number when its value is real and a `{re, im}` object only when the
imaginary part is nonzero: `Sqrt(x)^2` at `x = -4` is the number `-4`,
`Sqrt(x)` at `x = -4` is `{re: 0, im: 2}`. The result records its mode and,
on a decline, its diagnostic.

So `Mean`, `Variance` and the other statistics of data that may hold a
complex entry run on the interpreter in the `complex` mode. In the `strict`
mode a `list<number>` input is read on the real lane: `Mean(L)` compiles,
and a complex cell is a value outside the type.

A `Power` or a product of a matrix declines ("The compiler"): an input of
type `list<list<real>>` (read only by `M[i][j]`) or `tensor<number>` is outside the profile
(`outside-profile`), and an input of the bare type `list` or `list<unknown>`
declines with `unsettled-shape` (R3). The interpreter gives the matrix power
or product.

A function declared with a real result type (`p: (real) -> real`) whose
body is complex on its lane declines with `outside-profile` ("a body of p
that is not real"). With `p := k ↦ sin(2.4k)·√((k − 0.5)/16)`, `p(x)`
declines in the `complex` mode, where `√` of an operand of unknown sign is
complex; in the `strict` mode the body is real, computes
`Math.sin(2.4 * k) * Math.sqrt(0.0625 * (k + -0.5))`, and is `NaN` at
`x = 0`. A body that is real in the `complex` mode keeps its complex
operations: with `p := k ↦ |√k|`, `p(x)` at `x = -4` is `2`, as the
interpreter computes it. An argument on the complex lane at a parameter
declared `real` declines with `lane-mismatch`: with `p` declared
`(real) -> real`, `p(√y)` declines in the `complex` mode.

A function whose result jumps at a point (`Floor`, `Ceil`, `Round`,
`Sign`, a comparison) of an exact rational constant that no double holds
takes the jump of the nearest double: `Floor(n + (25! − 1)/24!)` at `n = 1`
gives 26, where the interpreter gives 25 (see "Known limitations"). A
product with a rational constant `p/q` whose denominator is not a power of
two is `(p · factors) / q`, so a quotient that is an integer in exact
arithmetic is that integer ("The compiler").

A real-only head (an ordering comparison, `Floor`, `Mod`, `Max`, `Min`,
`Erf`, …) of an operand on the complex lane declines in the `complex` mode:
`Floor(Sqrt(x))` declines ("Floor of complex"), and so does
`Floor(Sqrt(L))` with `L: list<real>` ("Floor of list<complex>"). In
`strict` mode such an operand is real, and a real operation outside its
domain is `NaN`. The options `complexPromotion` and `realOnly` are not
options of `compile()` and have no effect: `Sqrt(x)` compiled with
`complexPromotion: true` is the `strict` code, `NaN` at `x = -4`. A compiled
value whose imaginary part is exactly zero is returned as a plain number, so
a consumer tests `typeof v === 'number'` per sample and maps a `{re, im}` at
its own value boundary.

The remaining quiet-machine performance measurement is tracked in
`plans/2026-08-16-compile-complex-mode.md`.

### The `bigint` mode

**What it is for.** In the other modes every number is a double, so an
integer past `2^53 − 1` is rounded: `Mod`, `Remainder`, `GCD` and `LCM` of
such an operand give `NaN` ("Integer operations beyond the safe integer range"). The `bigint` mode
computes every integer value as a JavaScript `bigint`, so a counting
function (a binomial sum, a ballot number, the unranking of a Dyck path) is
exact at any size. With
`n: integer`, the Catalan form `Binomial(2n, n) − Binomial(2n, n + 1)` at
`n = 40n` gives `2622127042276492108820n`, and `Mod(n, 10)` at
`n = 2^60 + 1` gives `7n` (GitHub issue #503).

**How to request it.** `compile(expr, { mode: 'bigint' })`. Only the
`javascript` target offers it; another target declines with
`'unsupported-mode'`. The mode is used only when a host requests it: no
compilation detects an integer past `2^53` and changes to `bigint`, and a
request for `bigint` compiles once, with no retry in another mode. The
result reports `mode: 'bigint'`. The lowering is the one of the `strict`
mode, with a signature of each operation whose result is an integer, a
boolean or an element, and a printer that spells each operation exactly on
`bigint` values (`compilation/ir/README.md`, "The `bigint` mode", which
lists the operations).

**Which nodes compile.** Every value is an integer, a boolean or a text
(below). The
arithmetic of integers (`Add`, `Subtract`, `Negate`, `Multiply`, `Divide`,
`Abs`, `Mod`, `Remainder`, `Max`, `Min`, `Sign`, `Power` of any integer
exponent, `Factorial`, `Binomial`, `Choose`, `GCD`, `LCM`, `Fibonacci`,
`BitAnd`, `BitOr`, `BitXor`, `BitNot`, `BitShiftLeft`, `BitShiftRight`,
`BitGet`, `BitLength`, `BitCount`, `BitRotateLeft`, `BitRotateRight`),
`IsPrime`, `IsComposite`, `IsOdd`, `IsEven`, `IsSquare`, `IsTriangular`,
`IsCenteredSquare`, `IsOctahedral`, `IsHappy`, `IsPerfect`, `IsAbundant`,
`IsPerfectPower`, `IsSquareFree`, `Divides`, `Congruent`, `IntegerSqrt`, `Totient`, `MoebiusMu`, `PrimeNu`,
`PrimeOmega`, `Sigma0`, `Sigma1`, `NextPrime`, `FactorInteger`,
`PrimeFactors`, `Divisors`, `LucasL`, `CatalanNumber`, `Subfactorial`,
`BellNumber`, `NPartition`, `Stirling`, `Eulerian`, `JacobiSymbol`,
`PowerMod`, `ModularInverse`, `DigitSum`, `IntegerDigits`, `FromDigits`,
the comparisons (also a chain, `0 < n < m`), `And`, `Or`, `Not`, `Xor`,
`Equivalent`, `Nand`, `Nor`, `Implies`, `If`, `Which`, `Block`, `Sum` and
`Product`, `List`, `Range`, `Length`, `At`, `Sort`, `Map`, `Filter`,
`Reduce`, `Differences`, `ReplaceAt`, `Unique`, `Contains`, `IndexOf`,
`Element`, `StartsWith`, `EndsWith`, `ContainsSequence`, `Max` and `Min` of
a list, `Find`, `Loop` and user functions with integer parameters compile.
A list local that its block writes compiles as in the default JavaScript
mode ("List updates"): in place (`xs[i] = v`, `xs[i] += v`, a selection),
where an index 0 or out of range throws `out-of-range`, and whole
(`xs = [...xs, v]`), where an append in a loop adds to one array.
Two lists of lengths known at run time only (`L + M`, `Dot(L, M)`) are
compared once, before the loops, as in the default JavaScript mode: with
`L, M: list<integer>`, `L + M` at `L = [1, 2]`, `M = [10, 20, 30]` throws
`RangeError: incompatible-dimensions: lists of lengths 2 and 3`, where the
interpreter gives `incompatible-dimensions`.
The absent value of a number, where the interpreter gives `NaN` or
`Missing` (an `If` with no else at a false condition, a `Which` with no
`True` clause where no condition holds, `Max` and `Min` of an empty list, a
`Find` with no match), is the pole `NaN` (`_SYS.babsent()`), and the result
is that `number`; `IsMissing`, `Coalesce` and `AssertPresent` of a number,
which read the absent value, decline. A root tuple of integers, booleans and
texts is an array of them (`(a, a^2 == 9)`). A loop and a build count their
passes with a JavaScript number (a loop has at most 2^32 passes, 2^53 with an
exit), and the index is the `bigint` of the first index plus the count, so
`Sum(Mod(k, 7), k = 1..n)` is exact at any `n`; a read of an element at a
count reads the number. A power by a literal exponent from 2 to 8 is a
product (`n^2` is `n * n`); another exponent calls `_SYS.bpow`, whose value at a
negative exponent is `±1` for a base `±1`, the pole `Infinity` for the base
`0`, and a `RangeError` for any other base (below). `(-1)^j` of any integer
`j` is `1 − 2·Mod(j, 2)`.

A quotient of integers is one checked exact division (`_SYS.bexactDiv`),
whose value that is not an integer throws a `RangeError` (below). The
quotients and the rational constants of a sum, a difference, a negation, a
product or a quotient are taken together over one common denominator, so the
check is on the whole value: `n(n + 1)/2`, whose canonical form is
`Multiply(1/2, n, n + 1)`, is `bexactDiv(n * (n + 1), 2)`;
`(n^2 + n)/2` is an integer at an odd `n` although `n^2/2` is not; and
`n/m + k/j` is `bexactDiv(n·j + k·m, m·j)`, `1` at `n = k = 1`,
`m = j = 2`. A divisor 0 is the pole of the division (`n/0` gives
`Infinity`, `0/0` gives `NaN`). Another node between the quotients ends the
common denominator: in `Max(n/2, m)`, `n/2` is checked alone. A power by
a literal exponent from 2 to 8 of a quotient is the quotient of the powers:
`(n/2)^2 + n/4` is `bexactDiv(n * n + n, 4)`, `3n` at `n = 3`, and
`(n/2)^2` throws there, where the interpreter gives `9/4`; `4(n/2)^2` is
`n * n`, with no division.

`Floor`, `Ceil`, `Round` and `Truncate` of such a quotient are the
rounded division of integers, with no check: `Floor(n/2)`,
`Ceil((n + 1)/3)`, `Round(3n/4)` (with the default `roundingTies`, ties
away from zero: `Round(−5/2)` is `−3`), `Ceil(n/m)`, `Truncate(n/m)`, and
each of the four of an integer is that integer. The quotient
`(a − Mod(a, c))/c` of integers `a` and `c` with no effect is the floor
division `⌊a/c⌋`, also of a constant `c` and of a sum `a`
(`(n − Mod(n, m!))/m!`, `(n − Mod(n, 3))/3`, `(n − 1 − Mod(n − 1, 2))/2`).
`Floor`, `Ceil`, `Round` and `Truncate` of `Sqrt(t)` of an integer `t` are
computed from the integer square root `s` of `t`: `Floor` and `Truncate`
are `s`, `Ceil` adds 1 when `s² < t`, and `Round` when `s² + s < t`. At
`t < 0` they give the pole `NaN`, where the interpreter leaves the
expression unevaluated. A comparison with a quotient by a constant compares
integers: `n < 7/2` is `2n < 7`, and `n = 1/2` is `2n = 1`, `false` at
every `n`. A comparison of quotients by values known at run time divides
nothing: `a/c < b/d` is `(a·d − b·c)·s < 0`, where `s` is the sign of the
product of the divisors known at run time, computed as the floor division
`⌊D/|D|⌋` of that product `D`, so that a divisor 0 is the pole of that
division: `n/m < 3` at `m = 0` gives `NaN`, whatever `n`, where the
interpreter gives `False`.
`n/m < 3` is `false` at `n = 7`, `m = 2`, and the middle operand of a chain
(`1 < n/m < 3`) is computed once. A bound of a `Sum` or a `Product` that is
a quotient is its floor, as the interpreter reads it: `Sum(i, i = 1..n/2)`
at `n = 5` gives 3 (the `bigint` `3n`). Of a `Range` of an integer start
and an integer step (a literal, or none), an end that is not an integer is
its floor for a positive step and its ceiling for a negative one; with no
step, its floor where that is not below the start, else its ceiling:
`Range(1, n/2)` at `n = 7` is `[1n, 2n, 3n]`, as the interpreter's.

**Text.** A text is a JavaScript string and a list of texts an array of
strings, as on `javascript`, and each text operator that compiles there,
except `ColorToString`, compiles in the mode: `Length`, `At` and the reads of a
list of strings, `Characters`, `StringSplit`, `StringJoin`, `ToUpperCase`,
`Trim`, `StringReplace`, `PadStart`, `StringRepeat`, `StartsWith`,
`StringCompare`, the comparisons of texts, `Sort` and `Unique` of a list of
strings, `String`, `IntegerString`, `NumberFrom` and `UnicodeScalars`. Where a
text meets an integer, the integer is a `bigint`, with `s: string` and
`n: integer`:

- An integer that a text operator gives is a `bigint`: `Length(s)`,
  `StringCompare(s, t)`, a code point of `UnicodeScalars(s)`, and
  `NumberFrom(s)` of an integer numeral, exactly:
  `NumberFrom("123456789012345678901234567890")` is
  `123456789012345678901234567890n`, and `NumberFrom("12e3")` is `12000n`.
  `NumberFrom` of a numeral with a decimal point or a negative exponent
  (`"1.5"`, `"1e-2"`), which the interpreter reads as a decimal, throws a
  `RangeError`; `"oo"` and `"NaN"` are the poles `Infinity` and `NaN`.
- An integer that a text operator reads (an index of `At`, the count of
  `StringRepeat`, the width of `PadStart`, a base) is read at any size:
  `At(s, 10^20)` is `undefined`, the interpreter's `Missing`, and
  `StringRepeat(s, 10^20)` throws a `RangeError` where the interpreter gives
  an error.
- `String` of an integer writes the interpreter's text, which writes an
  integer beyond `2^53 − 1` with more than five trailing zeros with an
  exponent: at `n = 10^15`, `String(n^2)` is `"1e+30"`,
  `String(1000003 n)` is `"1000003e+15"`, and `String(n^2 + 1)` writes its
  31 digits. `IntegerString(n, base)` writes every digit
  (`IntegerString(n^2)` is a 1 and 30 zeros). `String(n/2)` is the text of
  the integer, and throws the `RangeError` of the quotient at an odd `n`,
  where the interpreter writes `"5/2"`.

The text operators that decline on `javascript` decline in the mode, and so
do a colour (`ColorToString`) and `String` of a `real` input.

**Records and dictionaries.** A record and a dictionary are the object of
their fields (an array for a record with no names), as on `javascript`
("Records", "Dictionary literals"), and a field that holds an integer holds
a `bigint`: `{a: 2^70, b: 3}` gives `{ a: 1180591620717411303424n, b: 3n }`.
A field read, a value of a nominal tuple type of integers or of a declared
record type, a record that a user function makes or reads, a list of records
(a filter on a field, a sort by the keys of `By` or by a comparator, the
projection `xs["v"]`, a reduction over a field), `Keys`, `DictionaryFrom`
and a dictionary of pipe branches (`xs |> {count: length, total: sum}`)
compile. A key known only at run time reads a dictionary of integers with
`_SYS.blookup`: with `d = {a: 1, b: 2}`, `["a", "c"] |> d` gives the pole
`NaN`, where the interpreter gives `[1, NaN]`. A dictionary of strings gives
the absent string `undefined` for a key it does not hold, as on `javascript`.
A field that holds a real
(`{a: 1.5}`) declines, and so does a record of a type that declares a real
field (`P(2, 3)` of `type P = tuple<x: real, y: real>`), as a real does.

**Matrices.** A matrix of integers of a stated size (a literal, a
constructor of constant extents, an operation on the elements of one, an
input of a type of stated dimensions as `matrix<integer^(3x3)>`) is an array
of arrays of `bigint`, and each matrix operation that the default JavaScript
mode writes as builds and sums compiles: `MatrixMultiply`, `Transpose`,
`Trace`, `Diagonal`, `Flatten`, `Reshape`, `Shape`, `Rank`, the operations
on the elements (`a + b`, `3a`), `IdentityMatrix`, `ZeroMatrix`,
`OnesMatrix`, `Zeros`, `Ones` and `Fill`. The element `a[i, j]` (and
`a[i][j]`) is read at any integer index, also one known at run time, from the
end when negative; an index out of range is the pole `NaN`, as the
interpreter's `NaN`. The row `a[i]` at an index that can be out of range, for
which the interpreter gives `Missing`, compiles only as the whole program, where
it is the pole `NaN`; elsewhere (`IsMissing(a[i])`, `Length(a[i])`,
`Coalesce(a[i], [0, 0])`) it declines, as in the default mode, and so does a
part of such a row other than one element (`a[i][[1, 2]]`).
`Determinant` is exact (the fraction-free
elimination of Bareiss, `_SYS.bdet`), and so is `MatrixPower(m, p)` by an
integer `p ≥ 0` (`_SYS.bmatrixPower`, by squaring; `p = 0` is the
identity). With `q = [[1, 1], [1, 0]]`, `MatrixPower(q, 90)[1, 2]` gives
`2880067194370816120n`, `F(90)`, where the default mode gives the double
`2880067194370816000`, and `Determinant([[n, 1], [2, n]])` at `n = 2^70`
gives `1393796574908163946345982392040522594123774n`.

The interpreter's value of `MatrixPower` by a negative exponent is the
inverse of a power, whose entries are rationals unless the determinant is
`±1`, and the mode computes no inverse: a negative literal exponent
declines, and one known at run time throws a `RangeError`, also where the
interpreter's value is a matrix of integers (`MatrixPower(q, p)` at
`p = −1` throws, and the interpreter gives `[[0, 1], [1, −1]]`). An
exponent past 1,000,000, where the interpreter keeps the power, is the pole
`NaN`, and an entry of more than 1,000,000 decimal digits in a product that
the power computes throws a `RangeError` (the size limit, below). These
decline: `Inverse` and `LinearSolve`, `Norm`, the numeric kernels
(`RowReduce`, `MatrixRank`, `AdjugateMatrix`, the decompositions),
`HadamardProduct` of two matrices, a matrix of a stated size that is not
square under `Determinant` and `MatrixPower`, and a real entry.

**Lists of lists of run-time length.** A list of lists of integers whose
rows have a length known at run time only is an array of arrays of `bigint`,
as in the default JavaScript mode ("Shapes are settled at compile time"), and
each length, count and index read from it is a `bigint`. What the default
mode compiles of such a list compiles in the mode where its elements are
integers:

- A list that the program makes: a comprehension or a `Map` whose element
  is a list of a run-time length, also with a condition on the rows, a
  `Join` of such lists, `IdentityMatrix(n)`, `ZeroMatrix(n)`, `Chunk(L, k)`
  and `Partition(L, n)` of a list of integers. With `m: integer`, Pascal's
  triangle `[[binomial(n, k) for k in 0..n] for n in 0..m]` at `m = 4` gives
  `[[1n], [1n, 1n], [1n, 2n, 1n], [1n, 3n, 3n, 1n], [1n, 4n, 6n, 4n, 1n]]`,
  and its row sums `t |> map(r => sum(r))` at `m = 70` end with
  `1180591620717411303424n`, `2^70`.
- An input of type `list<list<integer>>` (rows of any lengths) or
  `matrix<integer>` (rows of one length, of no stated dimensions), whose
  cells the host gives as `bigint` values or safe-integer numbers, and a
  parameter of a user function or of `Apply` of such a type.
- The readers: `Length`, `Count`, the element `g[i][j]` and `g[i, j]`, the
  row `g[i]` under `Sum`, `Length`, `First` and `Last`, `Map`, `Filter`,
  `Fold`, `Flatten` and an `If` beside a literal list of lists; of a matrix,
  `Transpose`, `MatrixMultiply`, `Trace`, the operations on the elements
  (`M + N`, `2M - N`, two sizes throw a `RangeError`), `Determinant`
  (`_SYS.bdet`) and `MatrixPower` (`_SYS.bmatrixPower`). An element out of
  range, and the `Length` of a row out of range, is the pole `NaN`, where the
  interpreter gives `NaN` or `Missing`; another reader of a row out of range
  (`Sum`, `Map`, `Fold`) reads the empty row, as in the default mode
  (`sum(t[i])` is `0n`); two lengths that must agree (`MatrixMultiply`, `Trace`,
  `Determinant` of a matrix that is not square) are compared at run time and
  throw a `RangeError`, the interpreter's error.

A list of lists of reals (an input of type `list<list<real>>`, a row that
holds a real) declines, as a real does, and so do `Inverse`, `LinearSolve`,
`Norm`, the numeric kernels, such a list as a part of a tuple input
(`G: tuple<integer, list<list<integer>>>`), and each case that the default
JavaScript mode declines.

**What declines.** A real or a complex node declines with the code
`'bigint-lane'`; an operator that the mode does not spell declines with
`'outside-profile'`. The expression then runs on the interpreter, as every
decline does. Examples, with `n`, `m: integer` and `x: real`:

| Expression                                    | Reason of the decline                                         |
| --------------------------------------------- | ------------------------------------------------------------- |
| `n + x`, `n + 10π`                            | a real value                                                  |
| `1/2`, `If(n > 0, 1/2, n)`                    | a rational constant has no `bigint` value                     |
| `n + 1/3`                                     | a sum that is not an integer at any `n` (`(3n + 1)/3`)        |
| `Sqrt(n)`                                     | a square root other than under a rounding                     |
| `Factorial2(n)`                               | its value is not an integer (`(−5)!! = 1/3`)                  |
| `h(x: real) = x + 1`, `h(x: number) = x + 1` | a declared real or number type keeps its lane                 |
| `NthPrime(n)`                                 | an operator that the mode does not spell                      |

A `Sum` or a `Product` with an `iterationBudget`, a draw, an integral and
the option `vars` decline too.

**A value of no declared type is an integer.** A name, a parameter of a
user function and the result of a user function whose type neither the
program nor the host declares are integers in the mode, whatever reads them
(`n > 5`, `Max(n, m)`, `GCD(n, m)`, a bound of a `Sum`, an arm of an `If`,
an element of a `List`, `Abs(n)`, a bare `n`): the type that the engine
infers (`unknown`, `real` for `n` of `n + 1`, `number` for `x` of
`f(x) = x / 2`, `complex | infinity` for `n` of `Abs(n)`) is a number type
or no type, and the default type of the mode is `integer`. A use that makes
the name another kind keeps that kind: `p` and `q` of `And(p, q)` are
booleans, and `L` of `Length(L)`, which has no settled shape, declines as in
the other modes. A list of numbers of no declared type is a list of
integers; a parameter of no
declared type also takes the shape of its argument, as in the other modes
(`h(x) = 2x` maps over `h([1, 2])`). So `isLeap(y) = y % 4 == 0 and (y % 100
!= 0 or y % 400 == 0)`, `f(n) = n * (n + 1) / 2` and the recursive
`fact(n) = 1 if n <= 1 else n * fact(n - 1)` compile, as does a recursive
function whose list result has no declared type, such as a quicksort of
`xs: list<integer>` (a list of integers), and the free name `n`
of `n * (n + 1) / 2` is an integer input (`BigInt(_.n)`), which
`freeSymbolTypes` reports as `integer`, `provenance: 'inferred'`. A use that
is not an integer still declines (`h(x) = sqrt(x)`, `x + 1.5`), and a body
of a recursive function that is not an integer declines (`half(n) = 0 if n
== 0 else half(n - 1) + 1/2`). A parameter declared a list whose elements
have no declared type (`bubbleSort(xs: list)`) is a list of integers. A type
that the program declares keeps its lane (`xs: list<number>` declines):
`real`, `number`, `rational` and `complex` decline, and a boolean is a
boolean. The other modes do not change: there, a name of no type
(`unknown`) is refused, and one whose uses make it a number is a real.

**A value that is not an integer throws.** Where the code needs the value
of a quotient or of a power as an integer, and that value is a number but not
an integer, the interpreter gives that rational, and the compiled code throws
a `RangeError` that names the operation and its operands: it gives no value
there, never another value. A quotient (`_SYS.bexactDiv`) and a power by a
negative exponent (`_SYS.bpow`) are the operations that check. A quotient
that the code does not need as an integer has no check: under `Floor`,
`Ceil`, `Round` or `Truncate`, in a comparison with a constant, and as a
bound of a `Sum` or a `Product` (above). With `n`, `m: integer`:

| Expression       | Inputs          | `evaluate()` | Compiled                                                            |
| ---------------- | --------------- | ------------ | ------------------------------------------------------------------- |
| `n(n + 1)/2`     | `n = 5`         | `15`         | `15n`                                                               |
| `n/2 + 1/2`      | `n = 4`         | `5/2`        | `RangeError: The quotient 5/2 is not an integer (the bigint mode)` |
| `n/m`            | `n = 7`, `m = 0` | `~oo`        | `Infinity` (the pole)                                               |
| `2^m`            | `m = −1`        | `1/2`        | `RangeError: The power 2^-1 is not an integer`                      |
| `(-1)^m`         | `m = −3`        | `−1`         | `-1n`                                                               |
| `Floor(n/m)`     | `n = 7`, `m = 2` | `3`          | `3n` (no check)                                                     |

A host that needs the value at such an input evaluates the expression with
the interpreter, as for a pole. A function declared `-> integer` whose body
divides (`function half(n: integer) -> integer { n / 2 }`) throws at an odd
`n`, where the interpreter gives an `incompatible-type` error.

**Inputs.** An integer input takes a `bigint`, or a `number` that is a safe
integer. The emitted code converts a `number` with `BigInt()` at each read,
also with `entryChecks: false`. With the entry checks on (the default), a
`number` that is not a safe integer throws a `TypeError` that names the
input: `"n" was compiled in mode 'bigint' as an integer, and received the
number 1.5. Pass a bigint, or a number that is a safe integer.` With the
checks off, a `number` that is not an integer throws the `RangeError` of
`BigInt()`, and another value outside the type gives an unspecified result.
An input of no declared type is an integer input (above). A `list<integer>` input is an array of `bigint`. With the entry checks on,
its `number` cells are converted in a copy, and a cell that is not an
integer throws a `TypeError` that names the cell; with the checks off, the
host must give `bigint` cells.

**Results.** A result on the lane is a `bigint` for every finite integer,
also a small one, and a list result is an array of `bigint`. A boolean
result is a `boolean`. A result is a `number`, `NaN` or `Infinity`, when a
sub-expression had no finite value (a pole): a helper at a pole throws a
`NonFiniteValue` that carries the `number`, and one catch around the
compiled entry returns it. `Infinity` is the value for a `~oo` of the
interpreter (`(−1)!`), and `NaN` for a form with no value (`Mod(n, 0)`, an
index out of range). A pole in one cell of a list makes the whole result a
`number`.

A `number` result has no defined relation to the value of `evaluate()`.
This is the exception to the rule of "Fail closed". The compiler does not
test where a pole can occur: the throw ends the whole computation, so no
operator receives a non-finite value and no finite result is computed from
one, but the operators between the pole and the result do not change the
`number`. Examples at `n = −1`:

| Expression                   | `evaluate()`                | Compiled                   |
| ---------------------------- | --------------------------- | -------------------------- |
| `n! > 5`                     | `False`                     | `Infinity` (not a boolean) |
| `Map(k ↦ k!, Range(−1, 1))`  | `[~oo, 1, 1]`               | `Infinity` (the whole list) |
| `If(n < 0, 0, n!)`           | `0`                         | `0n`                       |

A host that needs the value at such an input evaluates the expression with
the interpreter.

**The size limit.** `Power`, `Factorial`, `Binomial` and `Fibonacci`
estimate the number of decimal digits of their result before they compute
it, and `MatrixPower` measures each product that it computes. Past
1,000,000 digits, the limit of the interpreter, they throw a
`RangeError` that names the operation: `Fibonacci(n)` at `n = 10^9` throws
"Fibonacci(1000000000): the result has about 208987640 decimal digits, more
than the limit of 1000000 of the bigint mode". The interpreter leaves such
an expression unevaluated. Both mean "no value", but the host receives a
`RangeError` from the compiled code and an unevaluated expression from the
interpreter. The interpreter's `MatrixPower` has no such limit (only its
exponent cap of 1,000,000): there the code gives no value where the
interpreter computes one, `MatrixPower([[10^6]], p)` at `p = 200000` (a
"Known limitations" line). The loops, the `*` operator and a power by a
literal exponent from 2 to 8, which is a product, have no limit:
`Product(k, k = 1..n)` computes `n!` with no limit. A host that compiles
expressions it does not trust limits its inputs.

**Constant folding.** A closed node on the lane is the exact value of
`evaluate()`: `Mod(2^60 + 1, 10)` compiles to `7n`, and no rounding occurs.
A closed node whose value is not an integer (`(−1)!`, `Mod(5, 0)`) is
lowered as written, so its helper throws the pole where it is evaluated. The
optimization passes fold exactly too, with the helpers of the mode, and leave
an operation that would throw where the program evaluates it; no pass
evaluates an operation that can throw before its guard, in a loop that runs no
pass, or before another operation that can throw.

**The batch runners refuse the mode.** `broadcast()` and `broadcastAsync()`
call the code for each element and write `Float64Array` outputs, which
cannot hold a `bigint`. In the `bigint` mode they throw an error whose
message starts `Code compiled in mode 'bigint' cannot be broadcast`. The
code that `load()` rebuilds gives the same values as `run()`, because the
conversion of the inputs and the catch are in the emitted code.

Design and the deferred shapes (ROADMAP CE-715.3 to
CE-715.8): `docs/plans/2026-10-31-ce715-bigint-compile-mode.md`.

## User functions and dispatch

A user function is lowered once per compilation, keyed by its definition
(`compilation/ir/README.md`, "User functions"). A compiled artifact contains
each user function as it was defined when `compile()` ran. Assigning a new
definition later does not change an artifact that is already compiled. The
public `compile()` keeps no cache: each call compiles again and reads the
current definitions.

A call through a variable of a program is compiled with the function that the
interpreter calls, also when a later program declared the variable again
(CE-4225). After `let f = (x: real) => x + 1` and
`function g(u: real) { f(u) }`, a later `let f = (x: real) => x + 100` makes a
new definition, and the call in `g` stays bound to the first one. For the time
of one compilation, the first definition holds the function of the new one
(`withCurrentCallees()`, `compilation/replaced-callees.ts`), so the call is
compiled as after the assignment `f = (x: real) => x + 100`. The compilation
declines when the new definition is not one function (`let f = 3`, a function of
several clauses), or has another declared type than the first
(`let f: (real) -> real = …` after a `let f` with no annotation): the types of
an annotated variable are not in its function literal. A constant that holds a
function is kept (`docs/SCOPING-MODEL.md`).

After a `function` definition of `f`, a later `let` or `const` of `f` needs no
such step: a call boxed with the first definition has the new one
(`currentDefinition()`, `boxed-expression/binders.ts`), and is compiled with it.
The compilation declines when the operands of the call were put in order for
the first definition and the new one needs others (another default, named
arguments in another order): with `function f(x: real, k: real = 2) { x * k }`
and `function g(u: real) { f(u) }`, a later `let f = (x: real) => x + 100`
declines `g(t)`. The same holds after a second `function` definition. Define
`g` again to compile it.

A recursive or mutually recursive user function compiles to real recursion on
the JavaScript target, with no depth guard: a runaway recursion throws a
`RangeError` from the JavaScript stack, as an unbounded `Loop` already runs
without a guard. The shader targets cannot recurse, so a recursive function
declines there ("a recursive function (…) on glsl").

In ordinary JavaScript mode, a recursive function can return an unsized
list of a declared sum such as `list<node>`. This also works across
mutually recursive calls. The declaration supplies the constructor family
before the compiler visits the body. Every returned element must belong
to that family. An empty branch can take its element type from the other
branch, and `items = []` can clear a local declared as `list<node>`.

A recursive function whose signature gives a list of no stated length
(`(number) -> list<tuple<number, number>>`) takes the constant length of its
body, when all its arms have that length: with
`p(n) := Which(n = 0, [(1, 2), (3, 4)], True, [p(n - 1)[2], p(n - 1)[1]])`,
`p(3)` is `[(3, 4), (1, 2)]` (CE-3054). A body that is always the empty list
declines, and so does a program with more than 16 such functions: state the
length in the result type (`list<real^2>`) there.

A declared result type that states no element types (`-> tuple`,
`-> collection`) gives the compiled function no shape. When the static type of
the body is narrower, the compiled function has the type of the body, as with
no declared result: `function f(t: real) -> tuple { (t, 2 * t) }` returns a
point of two reals. A declared result that states a numeric type (`-> real`,
`-> list<real>`, `-> tuple<real, real>`) or names a type (`-> Point`) keeps
its type with two exceptions.

JavaScript also follows transparent aliases of numeric tuples for named
function parameters and positional function inputs. The tuple mark, width
and numeric lane come from the declaration. A call must prove them, so a
real coordinate cannot stand in for a declared integer. The host passes a
positional tuple as one array of the declared length and element types.
A free name of such an alias supplied through `vars` still declines.

On JavaScript, a transparent alias of a list, tuple or record gives
the same outer layout as its definition (CE-3240). This applies both
to a written result and to an inferred result that retains the name
of a parameter type. With `type alias poly = list<number>`, both
`function pass(p: poly) -> poly { p }` and `function pass(p: poly) { p }`
return a list. The same applies when the body narrows an open result
such as `-> collection` to `poly`, or when a result of type `list<poly>`
contains rows with different lengths. At a vector parameter an alias
such as `type alias vec3 = list<real>` can keep the length proved by the
argument, so `cross(r,v)` can use two vectors of length three.
The body must still satisfy the declared result. Nominal
types and recursive tree aliases keep their identities.

On JavaScript the compiler keeps a scalar integer proved by the lowered
body of a nonrecursive function with an inferred result or a checked
plain `-> real` declaration. For example, `degree(p: list<number>) =
length(p) - 1` gives an integer, so the difference of two degrees can
supply an integer shift. Both arms of a conditional must prove the
integer when the choice is only known at run time. An integer parameter
can therefore accept the result of
`function next(n: integer) -> real { n + 1 }`. The public signature stays
the same. A complex declaration still selects complex arithmetic, so
`sqrt` of a declared complex result of −1 gives i. An open result such
as `-> any` can also carry a numeric matrix of fixed width or a flat list
of strings. A declared `list<string>` still requires string elements.

A destructuring declaration such as `let (u,v) = (x,y)` can bind
lists that the block replaces whole (CE-3242). A simultaneous write
such as `(u,v) := (v,u)` reads all the sources before it changes either
binding. In the default JavaScript mode the right side may also
compute a tuple of the same length, as in `(n, j) := readCount(cs, j, 1)`.
The compiler evaluates the call once and checks each component against
its destination. This form requires distinct local names holding integers
or reals. Computed list replacements in simultaneous assignments still
decline, including the polynomial remainder in `pgcd` (CE-3254).

For a JavaScript local without a type annotation the compiler tries the
integer lane when the initializer is an integer. A loop carries that
lane from the first test through the last pass only if every write
preserves it. This includes both branches, simultaneous assignments and
`+=`. A real write restarts lowering with that binding on the real lane,
including earlier uses. Each name in a destructuring declaration can
widen separately. If the widening budget runs out, the compiler retries
without these scalar trials. For example, `let x = 0` followed by
`while x < n { x = x + 1 }` can return an integer. In the default JavaScript
mode, the test in `while x % 2 == 0 { x = x / 2 }` proves that the
quotient is an integer. The proof applies to the tested value only.
An unguarded division can widen the local even on a call with no passes.

The `bigint` mode computes no real value. There a
declared `-> real` (or `-> complex`) over a body of a numeric type states no
lane, and the body decides (a constrained type such as `-> real<0..5>` keeps
its declaration), so
`function f(t: integer) -> real { t + 1 }` returns a `bigint`, as with no
declared result (CE-2726). A result that the engine infers as a number
wider than `integer` over a body on the integer lane is an integer too:
`triangle(n: integer) = n * (n + 1) / 2`, whose inferred result is
`rational`, returns `500000007500000028n` at `n = 1000000007` (a recursive
function keeps the inferred result, and declines).

On JavaScript a list bound whole to a collection parameter can also
settle an inferred collection result (CE-3026). For example, with
`q: (collection<unknown>) -> unknown` and `q(v) = Map(Sin, v)`, the
body compiled for `N: list<real>` returns a list of reals. The length
can vary between calls. An explicit result type still applies.

On JavaScript a caller can prove a fixed result length through a call
whose body preserves an argument's length. For example, with
`function flip(xs: list<integer>) { reverse(xs) }`,
`function sample(n: integer) { flip([n,n+1]) }` compiles and returns
`[4,3]` at 3. A nested call can carry the same proof. A function that
filters its argument cannot prove a fixed result length this way.

### A string at a collection parameter

A string is a collection of its characters, so a parameter that the body
reads as a collection has a collection type: in `s ↦ Length(s)`, `s` is a
`collection`. Compiled code on JavaScript holds a scalar string (an input of
type `string`, a literal, the text operators: "The string lane" of
`src/compute-engine/compilation/ir/README.md`) and a list of strings (a
literal, `Characters(s)`, a list operation or an input, read by `StringJoin`,
an element read, `Sort` or as the result). On a string, `At(s, i)`
reads one grapheme cluster, counting from 1 or from the end for
negative indices. The result can participate in equality and
inequality comparisons. To test absence use `IsMissing`.
A general collection parameter still cannot take a string, so `g(t)` with
`g := s ↦ Length(s)` and `t: string`,
and `g("abc")`, decline (`outside-profile`) and run on the interpreter;
`Length(t)` compiles. Every other target declines a string.

### Function values

A lazy collection or a function value keeps the activation of the call that
made it. The compiler reads a name by its spelling, so an expression that holds
such a value declines when a local or a parameter that the value reads is
another variable, or has another value, in the scope of the compilation
(`misreadKeptName()`, `compile-scope.ts`): with `w = 7`, the `w` of a
`Map(x ↦ x·w, [1, 2])` made where a local `w` is 5. A function value that is
the whole expression reads its locals as described below.

Compiled code calls a function only when it can see the callee (user decision
of 2026-11-02, options page 5, option B, in
`docs/plans/2026-11-02-language-axes-options.md`). A call of a defined
function compiles, and so does a function literal at the call site: the
callback of `Map` or `Filter` written as a literal of one parameter
(`Map(x ↦ 2x, L)`), and an `Apply` of a literal. A library operator given
by its name to `Map` compiles (`Map(Sin, L)`). A derivative callee,
`Apply(Derivative(f, n), x)` (the parse of `f'(x)`), compiles when `f` is a
defined function: the code is the closed form of the derivative
(`f := t ↦ t^3` gives `3 * (_.x * _.x)` for `f'(x)`).

On JavaScript, a user function can call a parameter directly when the
argument identifies a function literal, a user function or a library
function. For example, `function invoke(f, x) { f(x) }` accepts
`invoke(t => t*t, 3)`, `invoke(h, 3)` for a function `h` of the program, and
`invoke(sin, 3)`, also when the call is in a user function. A call through the
parameter of a function given by its name is a call of that function: its
signature and its default values are those of a direct call. It can read a
variable of the program that the compiled program does not assign. A function
that reads or writes an assigned variable declines at such a call. A literal can read its parameters, system
definitions and the numeric constants described below, and can call user
functions. A literal with an explicit result annotation declines.
Arguments are evaluated once, in order, even unused ones. Passing
a callback through another such parameter preserves its identity. Calls
with different callbacks specialize separately. A callback chosen at run
time, or a variable holding a function, declines.

The receiving parameter can have a function type, and a literal can annotate
its parameters (CE-3496). In `function slope(g: (real) -> real, x: real)`, the
call `g(x)` needs an argument that is a `real`. Where both the parameter and
the literal state a type, the narrower one applies. A call whose argument is
not proved to have that type declines, because the interpreter gives an
`incompatible-type` error: `(integer) -> real` called at 2.5. A number type of
the result is not checked, as in the interpreter. An argument that is not a
known function declines.

A callback written as a literal can also read the locals and the parameters
of the code around it, its captures (CE-3496). In
`function root(c: real) { bisect(t => t * t - c, 0, 10) }`, the call passes
`c` to the copy of `bisect` made for this literal, as an argument after its
own. The code holds no function value. A capture has any type that a
parameter of no stated type takes. It is read after every argument of the call
is evaluated, so `invoke(t => t + d, do { d = 10; c })` reads the new `d`. Two
calls with one literal whose captures have the same types call the same copy;
each other literal makes a copy of the function that receives it. A name is the
one of the place where the literal is written, also where the function that
receives it has a local of that name. These decline:

- a callback that assigns a capture, or a program that writes in place a list
  that a callback reads (`xs[1] = 5`, with `t => t + xs[1]`);
- a callback that reads a variable of the program that is not a constant;
- a recursive function that passes itself a callback that holds the one it
  received (`w(t => f(t) + n, n - 1)` in `w(f, n)`): each level would be
  another function.

For a single list of real or integer elements, `Map` can use such a
parameter as a pure unary callback. The list expression sees the
caller's bindings. Each callback sees its own argument and its defining
scope. An impure body or an unknown callback still declines.

A local function of a block follows the same rule (CE-3496): `let f = x => …`,
or a `function f(x) { … }` inside a function, that no other statement writes.
It can be called, given to a user function, given to `map`, and called by
another local function. Each call reads the captures at that call, so in
`let d = 1; let f = t => t + d; d = 5; f(1)` the value is 6. A name is the one
of the block that declares the function: in
`let size = t; let f = x => size * x; [f(size) for size in 1..3]`, the body
reads the `size` of the block and the argument reads the index. These decline:

- a local function that calls itself, or that assigns a name of the code
  around it;
- one declared with a type, a result annotation or a default value;
- one read as a value (`let g = f`), or given to a function of the host;
- one that reads a list that the block writes in place, or a variable of the
  program that is not a constant.

When a function joins comprehensions that call local helpers, the
inferred result can be `list<unknown>`. JavaScript can return numeric
rows if lowering proves their element types. This does not prove that
the rows have equal lengths, as a matrix operation may require.

JavaScript also accepts an already constructed nominal record passed
to a user function, alone or in a list. A field of the type `function`, or of
a signature type, can hold a pure function literal with no result annotation.
It may read its parameters, system definitions
and the same stored numeric constants as a callback passed directly.
Each function field must be called directly at its stated arity.
For example, `function sample(m: model, x) { m.force(x) }` can use a
record with `force` equal to `q => -2*q`. The caller evaluates the
arguments once in order. Its locals cannot shadow the callback's bindings.
A record input supplied at run time and a read of
the function as a value still decline. This case gives no JavaScript
representation to a function that leaves the compiled call.

A program can also make such a record with a constructor function, as
in `function channel(g: (real) -> real, k: integer) { {g, k} }`. The record
can be held in a local, given to and returned by a user function,
and put in a list. In a list written as a literal, such as
`[channel(x => x + 1, 1), channel(x => x^2, 2)]`, each record can hold another
function: the code stores the index of the function, and a call
(`map(c => c.g(u), channels)`, `channels[j].g(u)`) is a branch on that index.
The arguments are evaluated once. These decline:

- a function that reads a name of the code around it, that calls a user
  function, or that binds a name other than its parameters
  (`x => { let t = 2 * x; t * t }`, `x => sum(map(i => i * x, 1..3))`), and
  one given by its name (`channel(sin, 1)`);
- a function field read other than as the head of a call, two such records
  compared, and one given to a function of the host or returned to the host;
- functions whose results have two shapes, or that take another number of
  arguments than the call gives;
- more than 16 different functions in one field of a list, because each call
  holds the body of every one, and calls in the arguments of other ones
  (`c.g(c.g(x))`) with more than 256 branches in all;
- two lists of different functions in the arms of a conditional.

A list that a variable of the program holds is read when the code is compiled,
as any list that the program does not assign (`symbolDeps` names the variable).

With an index out of range (`channels[3].g(u)` of two records), the operand is
absent and the value is unspecified: it can be the one of the last function.

A callback may read a finite real number stored in a constant such as
`const gain = 2` in `invoke(x => gain * x, 3)`. The lexical occurrence
and the scope of compilation must name the same definition. A constant
local to a call, a host input or reference, a symbolic expression and a
mutable binding decline. The callback identity is part of the receiving
function's specialization. The callback body is keyed by its literal,
so calling through the same parameter with another callback preserves
the second callback's bindings. `symbolDeps` records the actual named
callback and the values embedded in the code. The formal parameter
alone contributes no dependency.

When a local initialized by such a call is replaced whole, the static
list type of the callback body can supply the missing proof at
the formal parameter. For a call through a record field, mapping over
a vector or ending in an element-wise operation can also prove that
the result is a list. For example, a derivative `fy = f(t, y)` can be
replaced by another vector. The local still checks the rank, element
lane and tuple positions of every write. A range or tuple does not
establish a list merely by having the same storage.

On JavaScript, a function value given to a function of the host compiles
(CE-1911): a name bound to a function (`inc = (i: integer) => i + 1`), a user
function, or a function literal. The host receives the engine's value of the argument, as from
the interpreter, and the compiled code does not call it. The argument can also
go through a parameter of no stated type or of type `any` of a user function
or of a protocol method that passes it on to the host
(`function apply(self: Box, f: any) -> nothing { hostApply(self.cells, f) }`,
`box.apply(inc)`), also in a loop or a condition. The engine evaluates the
function when the host calls it, so the function reads only names that the
engine holds: a name of the engine with a value, read at that time (a variable
that the compiled code assigns is published before the call), its own
parameters and locals, and the functions it calls: a user function, or a
protocol method (`src.get(x, y)`, CE-2112) when the body of each
implementation that the call can select by the static type of its receiver
(each one, for a receiver of no stated type) reads only such names. An
implementation of the host is held by the engine; a call that can select an
implementation whose body the compiler does not read (a conditional
conformance) declines. A function that reads a parameter or a local of the
compiled code (`box.apply((i) => i + t)` in `(t: integer) => …`) declines,
unless the host declares the position
`keeps: false` (below). A function that reads an input of the compilation (a
name with no value) declines, and so does arithmetic on a parameter
that holds a function value (`f + 1`).

A function literal that reads a parameter or a local of the compiled code
compiles on plain JavaScript when each position of the host that it reaches
is declared `keeps: false` (CE-1988; the flag of an operator definition,
`docs/EFFECTS-MODEL.md`): the host applies the function only before it
returns. The code gives the host a function value over the *record of
compiled code*, one slot for each local or parameter that a literal reads,
made once when the code is loaded with the activation and the function
value: a run allocates no object of the engine. The function value is the
one that the interpreter makes for the same literal (its type, its `json`),
and the same object at each run. The code stores each name in its slot
after the last argument of the call that receives the literal, immediately
before the call (`_SYS.slots.store`), and after a call of the host that
receives the literal it reads back the slot of each local that the literal
writes (`_SYS.slots.read`). The interpreter reads a slot as the engine's
value of the local, and its write is kept in the slot. A store that changes
a slot advances the version of the definition of the local, as its setter
does, so the memo of an application of the function value does not give the
value of an earlier run. With `hostApply` declared `keeps: false`,
`(t: real) => do { let turn = t / 10; hostApply((x: real) => x + turn) }`
compiles to
`const v3 = null; const v5 = _SYS.slots.store(0, (a0 / 10)); const v6 = _SYS.hosts[0](v3);`,
and `do { let turn = t; hostApply((x) => do { turn = turn + x; turn }); turn }`
gives 11 at `t = 10`, as the interpreter does. A run of the code that starts
while another run is in a call of the host (a function of the host that runs
the code that called it) runs another instance of the code, with a record of
its own. Each of these declines, with a reason that names it:

- a position that can keep the function (the default): a record for each run
  is not built;
- a literal in a body that is evaluated several times (a callback of `Map`
  or `Filter`, the body of a `Sum`);
- a literal that writes a parameter of the compiled function, a local of
  another lane than `real`, `integer` or `boolean`, or that is given to a
  user function or a protocol method and writes a local (the code reads a
  local back only after the call of the host that receives the literal);
- a call whose other argument writes a name that the literal reads;
- a literal that calls a function (directly or through the functions that
  it calls) whose body reads or writes a parameter or a local of the
  compiled code: a name is captured only in the text of the literal;
- a literal in a user function that is on a cycle of calls: the function
  can be entered again between the store and the application by the host;
- a name that the literal reads whose type is not of a reference lane: a
  string, a list of lists, a tuple that holds another value than numbers,
  a record or a mutable array. Only a `real`, an `integer`, a `boolean`, a
  colour of one space, a tuple of reals or integers (a point,
  `let p = (cos(t), sin(t))`, CE-2066) and a list of reals or integers or
  of points of them (CE-2100) is captured (a local of an inferred type
  `number` that the code holds as a real counts as `real`): the host that
  compiles the function value can read only those from the record. A
  string is crafted;
- a program with a `parallel for`; the targets `glsl` and `interval-js`
  and the `bigint` mode, which do not call the host;
- a function literal inside a list given to the host, as before
  ("a function value that is not the program or the literal of a Map, a
  Filter or an Apply").

A compilation by the host of a function value that compiled code gave it
(as the root, or as a name that a loop calls) declines when it reads a
local of a record of compiled code: no scope of the engine holds the local
during the call, so a value put in the code could not be seen to change. The
reason names the option `references` for a local of the lane `real`,
`integer`, `boolean` or `color`, a point, or a list of numbers or of
points, and the type otherwise.

A direct factory call in default JavaScript mode can return a native
function from `run()`. The factory has an inferred result and a block of
declarations ending in a literal with one `list<real>` parameter. The
literal computes a real vector using addition, negation, multiplication
and division of the parameter, numbers and local numeric scalars or
vectors. Captured vectors are copied when the factory runs. Each call
to the returned function accepts a JavaScript array. Combining vectors
of unequal lengths throws an incompatible-dimensions error. The caller treats
its result as read-only. Writes and reads of live engine variables in
the literal decline. This result is local to a synchronous call. It
has no batch or worker interface and a stored copy cannot be loaded.

Every other function value declines, with a reason that names the form:

- a partial application or a curried call: `Apply(Apply(f, 1), u)`;
- a function value outside the cases above, such as a callback that reads
  a free input (`h(x ↦ x + u)`), or one held in a block local
  (`Declare(h, "function", t ↦ 2t)`);
- a parameter of the root declared with a function type
  (`(h: (real) -> real) ↦ Map(h, [1, 2])`);
- `Sort` with an ordering function;
- a function literal applied to itself, `Apply(f, f, L)` with
  `f = (self, t) ↦ If(Length(t) = 0, 0, First(t) + self(self, Rest(t)))`
  (#639): the argument `self` is a function value passed to a function.

A recursion compiles written as a named user function with a declared
signature (see "User functions and dispatch": real recursion on JavaScript,
no depth guard, a decline on the shader targets). With `T: list<integer>`,
`ce.declare("s", "(list<integer>) -> integer")` and
`s := t ↦ If(Length(t) = 0, 0, First(t) + s(Rest(t)))`, `s(T)` compiles and
gives 6 at `T = [1, 2, 3]`, as the self-application above does in the
interpreter. Without the signature the parameter `t` has the type
`indexed_collection<number>` and the call declines ("the parameter t of s is
not a scalar"). A recursion into a tree whose depth is not stated (a list of
lists of lists...) has no settled shape and declines in either form.

A function value that a host compiles as the root (CE-1954) is called with
its arguments, `run(a0, a1, …)` (`calling: 'lambda'`). The names that its
body reads from outside itself are of three kinds:

- A name of the engine with a value is that value in the code, as in an
  expression, and the name is in `symbolDeps`: with `k = 6`, `(x) => x + k`
  compiles to `6 + a0`.
- A local of the block that made the function value is the value that the
  run of the block gave it, when the text of the block writes the local only
  by its declaration. After `let f = do { let k = 2 * t; (x) => x + k }` with
  `t = 3`, `compile(f)` gives `6 + a0`. The same holds for a local of the
  body of a function that returns the value
  (`function mk(a) { let k = 2 * a; (x) => x + k }`: `mk(3)` and `mk(10)`
  compile with 6 and 20). The name is not in `symbolDeps`. A local that the
  block writes again declines, whatever the order of the statements: an
  `Assign` or an `AddTo` of the name after the function is made
  (`do { let k = 2; let g = (x) => x + k; k = 5; g }`), or in another
  function value of the block (`let inc = () => do { k = k + 1 }`), which can
  run after the compilation; the interpreter's function reads the last value.
  The variable of a loop declines too
  (`for d in [3, 6] { if d == 3 { f = (x) => x + d } }`), and so does a local
  that holds a mutable array. The check reads the names in the text of the
  block, so a local of an inner block with the same name counts as a write.
  A variable of the engine with the name of the local is another variable:
  with `let k = 6` around `do { let k = 2; (x) => x + k }`, the code holds 2,
  and a user function of the body that reads the outer `k` holds 6.
- A name that the host gives in `inputs` (or in `symbolic`) is an input, on
  JavaScript: the host passes an object of the inputs after the arguments,
  `compile(f, { inputs: { k: 'real' } }).run(1, { k: 10 })`, also for a name
  that a user function of the body reads and for a captured local. The
  object is checked as the inputs object of an expression is (a complex
  number for a `real` input throws a `TypeError` that names the input), and
  code that is stored and loaded takes the same arguments. A call that
  leaves the object out reads no value for the input, and the result is
  unspecified. The interpreter fallback of a function that declines takes
  the same arguments, and gives a captured local that is an input its value
  for every function of the block that reads it, for the time of the run.
  For a function with a rest parameter or a parameter with a default value,
  the fallback reads the last argument after the required ones as the inputs
  object when it is an object that is not a list, a complex number or a
  color: `run(1, { k: 10 })` for `(x, y = 2) => x + y + k` gives `y` its
  default. On interval-js a function that reads an input declines.

Any other name that the body reads (a name with no value that is not in
`inputs`) declines, with the name in `diagnostic.binding`: the engine itself
calls a compiled function with its arguments only.

The interpreter keeps first-class functions: lambdas, closures, currying,
partial application and function values.

### Parameters with a default value

A parameter with a default value (`(x, k = 2) => x * k`, the MathJSON
parameter `["Optional", "k", 2]`) is filled when a call leaves its argument
out, and only then. A call written with fewer arguments is completed at
canonicalization: its canonical form already holds the default (`f(3)` is
`f(3, 2)`).

Compiled code has no default parameter. A function literal with a parameter
that has a default declines ("a parameter that is not a name"), also as the
root of the compilation and as the callback of `Map`, and so does a call of
a user function that has one (`g(x)` and `g(x, 4)` with
`g := (y, k = 2) ↦ y k`). Such a program runs on the interpreter. The rest of this section is the interpreter's rule.

An absent value supplied at a defaulted position, written or computed, is
passed through as the argument. The interpreter then applies the rule of
`Missing` (`docs/ERROR-MODEL.md`): `g(First([]))` with
`g = (k: real = 2) ↦ k + 1` passes `Missing` to `g`, and the call is
`Missing`. This reverses the "or absent" half of rule R6 of
`docs/plans/2026-11-01-absent-value-contract.md` (user decision of
2026-11-02).

A default is a constant: a number, a boolean, a string, `[]`, `{}`, or a
constant symbol. A constant symbol is one of two kinds
(`isConstantSymbolDefault()`):

- a constant: a symbol that the scope of the declaration binds to a constant
  value definition. This is a constant of the standard library (`Integers` in
  `over: set = Integers`, `Pi`), or a symbol that the host or the program
  declared constant (`ce.declare('W0', { isConstant: true, value: 5 })`, an
  Epsil `const`);
- a symbol that the parameter type lists as a literal symbol type: `Auto` in
  `mode: symbol<Auto> | symbol<Manual> = Auto`.

The default is boxed once, where the function is declared, and a call that
leaves out the argument receives that symbol, as if the call had written it.
Nothing is read where the call is made: a local of the same name in the scope
of the call does not change the default. A default that names a variable
(`(k = n) ↦ k` with `n` a user symbol), or a symbol that is not declared and
that no `symbol<…>` parameter type lists, is a static error whose message
says to write a constant or to pass the argument. A default on a function
with a rest (variadic) parameter is a static error too
(`boxed-expression/parameter-defaults.ts`,
`canonicalFunctionLiteralArguments()` in `function-utils.ts`, and the Epsil
parser's `default-value-invalid`).

### Variables of a program that a function reads

A function of a compiled `Program` can read a variable that the program
declares at its top level (CE-3754). Each call passes the value of the
variable as an argument after those of the call, so the variable is not in
`freeSymbols`:

```epsil
const EPS = 1e-4
function f(x: real) -> real { x + EPS }
f(1.0)     // u0_f(1, 0.0001): 1.0001
```

The variable is found by its definition: a parameter, a local or a loop
variable of the same name where the call is made is another variable. These
decline:

- a variable that the program writes again after its declaration, at any
  depth (`E = 5`, `T[1] = 7`, a write in a loop): two equal calls of the
  function would have two values, and the compiler gives two equal calls one
  value. Give the value to the function as an argument;
- a call before the declaration of the variable: the interpreter keeps the
  name symbolic there;
- a variable that holds a matrix, a string, a record, a range or a function;
- two functions that call each other and read a variable.

### Variables that a function assigns

A function literal compiled to JavaScript can assign a variable of the
engine that it closes over, such as the state of an animation:

```js
executeEpsil(ce, `let s = 0.5
let advance = (t: real) => do { s = s + t / 1000 }`);
const result = compile(ce.box('advance').evaluate());
result.assigns;            // ['s']
result.run(16);            // NaN: the body ends in an assignment (Nothing)
ce.box('s').evaluate();    // 0.516
```

Each call of `run()` reads the value of each variable of `assigns` in the
engine, runs the code, and writes the new values back to the engine as
machine numbers, as an evaluation of the call writes them. An exact value
(`1/30 * pi`, which an interpreted call can write) is read as its machine
number. A call that throws writes nothing more: the engine keeps the
values that the code wrote at the last call of a function of the host
before the throw, and the values that such a function assigned ("Functions
of the host"); with no such call, it holds the values before the call. A
variable that holds no value,
or a complex number for a variable of type `number`, throws a `TypeError`
before the call, as an input of type `number` does. The `code` takes the value of each variable
after the arguments and returns an array of the value of the function and
the new value of each variable: `load()` of the code gives
`f(16, 0.5)` → `[NaN, 0.516]` and reads no engine. Such a result is not
`shippable`, and the engine's own compilations (`Map`, the quadrature and the
other implicit callers) interpret the function: they can compute an element
a second time.

The variable is a variable of the scope of the compilation, not a local or a
parameter of the literal, with a declared type whose lane is `real`,
`integer` or `boolean` (`let s = 0.5` in Epsil declares `s`), an array of
machine cells ("Arrays": `board = next` writes the reference), a `color`
(CE-1987: `tint = rgb255(t / 16, 10, 20)`; the code reads the value in
sRGB, as a colour input, and `run()` writes back the head of the space of
the new colour with machine numbers, `Rgb(0.0098…, 0.039…, 0.078…)` where
the interpreter writes `Rgb(1/102, 2/51, 4/51)`), or a list of
such values of no stated length (`let L = [0, 0, 0]` declares
`list<number>`). A list variable is a list local that the body writes whole,
and its length can change at each call: `L = L + [1, 2, 3]`,
`L = Append(L, t)`, `M[2] = M[2] + 1` and `M[2] += 1` compile. The code takes it as an
array and returns its new value as an array; `run()` reads its elements in
the engine (also a list that an interpreted call holds lazily, such as
`Rest(List(1, 2, 3))`) and writes back a `List` of machine numbers or of
booleans. These decline:

- another target, `interval-js` and the `bigint` mode;
- a variable whose type is inferred from its value (`ce.assign('u', 1)`
  with no declaration): declare its type;
- a constant, a tuple, a string or a complex variable, a list of lists
  (`let g = [[1, 0], [0, 1]]`), a list of a stated length and a list of
  points;
- a variable with no value at the compilation, and a name of the `vars`,
  `symbolic` or `inputs` option: it is an input of the host;
- a value of another lane: `n = n + 0.5` for `n: integer`;
- a write of a colour variable whose value can be the colour that the code
  read (`if (t > 1) { tint = rgb255(t, 10, 20) }`, `tint = tint`, a write in a
  loop): the code reads it in sRGB, and the interpreter keeps its head
  (`Hsl(120, 0.5, 0.5)`); assign a colour of the body on every path;
- an expression that is not a function literal and assigns a variable
  (`Block(Assign(s, s + 1))`).

A user function that the body calls can read and assign such a variable,
itself or through the user functions that it calls (CE-1776):

```js
executeEpsil(ce, `let ballX: real = 0.5
function moveBall(dt: real) scope { ballX = ballX + dt; ballX }
let tick = (dt: real) => moveBall(dt)`);
const result = compile(ce.box('tick').evaluate());
result.assigns;            // ['ballX']
result.run(2);             // 2.5
result.run(3);             // 5.5
ce.box('ballX').evaluate(); // 5.5
```

The function takes the value of each such variable that it reads or writes
at the call, and the call rebinds each variable that it writes, in the order
of the program: two calls, a call in an arm of an `If`, a call in a `for` or
`while` loop (with `break` too) and a write in an arm or in a loop of the
function give the interpreter's values. So does a function that reads the
variable and is given by name to an operator (`map(getX, L)`, `filter`,
`reduce`): the code reads the value where the operator stands. A lazy
collection compiles so only when it reads a variable of the engine
(`map(getX, L)` with `L` a variable of the engine), which the interpreter
lists when it is assigned, wherever that is (`docs/SCOPING-MODEL.md`,
"Callable resolution").
A name in the body of the
function counts only where it is the variable of the engine, not a local or
a parameter of the same name. These decline:

- a call of such a function in a `Sum`, in a callback of `Map` or of another
  operator that evaluates its body several times, and a write of the
  variable in such a body in the function: that body does not carry the
  value that the function returns;
- a call that maps the function over a list (`moveBall([dt, dt])`);
- a function that reads the variable and is given as a value, not by its
  name (`let g = getX; map(g, L)`);
- a lazy collection whose callback reads the variable through a user
  function and that reads no variable of the engine itself
  (`map(getX, [1, 2])`, `tabulate(getX, 2)`, `map(i => getX(i), 1..2)`, a
  view over a parameter or a local, `map(getX, [dt])`): the interpreter can
  keep it lazy and compute an element when it is read, with the value of
  the variable then (`let A = map(getX, [1, 2]); ballX = 5; A[2]` reads 5; a
  view over a local, or one that a function returns, stays lazy where it is
  assigned);
- a recursive function, or a cycle of functions, that assigns the variable;
- a list variable that the function assigns.

A function that only reads a variable still holds its value at the
compilation as a literal (`pure = (t: real) => s + t` gives `0.5 + a0`).

On `javascript`, a variable whose value is the empty list compiles too
(CE-1808). `[]` has no type of its own, so it takes the type of its place:
the declared type of the variable when that is a list of integers, reals,
booleans or strings of no stated length (`let x: list<string> = []`), the
type of its position in a tuple (`let fig = ("circle", [])`, read with
`fig[2]`), or the type of its field in a value of a named tuple type
(`Figure("circle", [])`), including a record inside a captured list
(CE-1891). With no stated element type (`let pts = []`) it is
an empty list of integers: `length(pts)` and `[...pts, t]` compile, and
`[...pts, "a"]` declines, since the two lists are of two types. A `[]` in
the compiled code itself takes the type of its place the same way (CE-1918):
a field of a constructor of a named tuple type (`Figure(kind, geom, [])` in
the body of a function, of the field `badOptions: list<string>`), and the
value of a block local (`let b = []`, an empty list of integers).
For flat lists the expected type follows the result of a block, the arms
of a scalar conditional and the list operands of a join. In a fold from
`[]` the accumulator parameter's declared list type gives that context
to the step. Each use of a literal has its own context, so
`let p: tuple<list<string>, list<real>> = ([], [])` gives the first list
string elements and the second real elements. The existing restrictions
on joining two arms of different lengths still apply. Any other `[]`
of the program, which no place types, is an empty list of integers too (#638):
`First(Tuple(List(), n))`, and an argument of a function
(`g(xs: list<integer>) = length(xs)` in `g([]) + t`). An empty list of points
(`let x: list<tuple<real, real>> = []`, or as the argument of a parameter of
that type) and one at a union type (`list<string> | nothing`) still decline,
and so do GLSL and `interval-js`. A `[]` in one arm of a conditional whose other
arm is a list of lists of numbers (`if n < 0 { [] } else { [[1], [2]] }`, an
input of type `list<list<integer>>`, or a `Map` whose rows are lists) is a list
of no row on `javascript` (CE-2569). A literal whose rows have different
lengths (`[[1, 2], [3]]`) in the other arm still declines. A literal of flat
lists of numbers in one arm, of one length or of different lengths
(`[[1, 2], [3, 4]]`, `[[], []]`, `[[1], [2, 3]]`), where the other arm is a
list of lists of run-time length (an input of type `list<list<integer>>`, a
`Map` whose rows are lists), gives its lists as the rows (#638): with
`m: list<list<integer>>` at `m = [[5], [6, 7]]`,
`If(n < 1, [[1, 2], [3, 4]], m)` gives `[[1, 2], [3, 4]]` at `n = 0` and
`[[5], [6, 7]]` at `n = 2`. The value is read as
a list of lists of run-time length, so an operation on it as a matrix
(`If(…) + 1`) declines. A function
whose body is such a conditional, with a literal of rows of one length in the
other arm, declines when its result type is not declared; declare it
(`function f(k: integer) -> list<list<integer>> { … }`). A `[]` given to a
parameter declared a list of lists of integers or reals of no stated lengths
(`function g(d: list<list<integer>>)` in `g([])`, or a parameter of a function
literal applied to `[]`) is a list of no row on `javascript` (CE-2571). At a
parameter of a matrix type the interpreter gives an error, and the compilation
declines.

### Functions of the host

Compiled JavaScript calls a function that the host declared with
`ce.declare()` and an `evaluate` function, such as the `draw` of a notebook:

```js
ce.declare('hostDraw', {
  signature: '(real) -> nothing',
  evaluate: (ops) => { record(ops[0].re); return ce.symbol('Nothing'); },
});
executeEpsil(ce, 'let tick = (t: real) => hostDraw(t / 1000)');
const result = compile(ce.box('tick').evaluate());
result.hostCalls;          // ['hostDraw']
result.run(16);            // NaN: the value Nothing; record(0.016) ran
```

Each call in the code evaluates the call in the engine, as the interpreter
evaluates it, at each evaluation and in the order of the program: two equal
calls are two calls, a call in a `Sum` is made at each pass, and a call
with constant arguments is made when the code runs, not when it is
compiled. One exception: a `Map` builds every element, so a call in its
callback is made for each element, also where the interpreter's lazy `Map`
reads fewer positions (`First`, `At`, `Length` of the `Map`; "Known
limitations"). The value is read on the lane of the static type of the
call: a machine number (an exact value such as `Sqrt(3)` is read as its
number; NaN for a value that is not a real number, and for a call that
`evaluate` leaves unevaluated, which is not evaluated again), a boolean (a
`TypeError` for another value), or nothing. The code calls the definition
that the call was bound to, also where the engine holds another definition
of the name when the code runs (a scope pushed later). The `code` calls the
engine, so `load()` and the batch loaders refuse it with an error that names
the functions, and the result is not `shippable`. The
engine's own compilations (`Map`, the quadrature and the other implicit
callers) interpret the function, as for `assigns`.

A function of the host that applies a function argument only before it
returns declares it with the flag `keeps: false` (all positions) or
`keeps: { 0: false }` (by operand), beside `signature` and `evaluate`
(`docs/EFFECTS-MODEL.md`). A function literal that reads a local of the
code compiles only at such a position ("Function values").

A function of the host is a definition with an `evaluate` function that is
not of the library, not lazy, and not a function literal, a definition with
clauses or a method of a protocol (those are the program's own functions).
These decline:

- another target, `interval-js` and the `bigint` mode;
- an argument that is not a real, an integer, a boolean, a string, or a
  list, a tuple or a record that the interpreter passes as the literal that
  the code makes of it (below; a complex number, a colour that can be of
  several spaces or a colour input, a list of colours, an endless `Range`),
  and more than four arguments;
- a static type of the call other than `real`, `integer`, `boolean` or
  `nothing`: `(real) -> any` gives no settled shape (R3);
- a value `nothing` read anywhere but as the value of the root function
  literal (`[hostDraw(t)]`, `'possible-nothing'`); a statement is not read.
  The last statement of the body, and the last statement of an arm of an
  `If` or a `Which` that is the last statement, is the value of the root
  function literal: `t => do { if k < 3 { k = k + 1; hostDraw(t) } }`
  compiles, and `run()` gives `NaN`.

A call in a function that assigns variables of the engine ("Variables that a
function assigns") publishes the assignments that have executed since the
previous call. After the call, the code reloads each variable because the host
function can assign it. At successful return, it publishes any remaining
assignments. A variable that then holds no value of its lane throws the
`TypeError` of `run()`. So a `Loop` around the call carries each variable,
the two arms of an `If` give each one, and a user function that calls the
host, itself or through its calls, takes and returns each one:

```js
ce.declare('hostDraw', {
  signature: '(real) -> nothing',
  evaluate: (ops) => { record(ops[0].re, ce.box('s').evaluate().re); return ce.symbol('Nothing'); },
});
executeEpsil(ce, `let s = 0
let f = (t: real) => do { s = s + t; hostDraw(s) }`);
const result = compile(ce.box('f').evaluate());
result.assigns;            // ['s']
result.run(1);             // record(1, 1): the host reads the new s
result.run(2);             // record(3, 3)
```

In such a function these decline:

- a list variable, or a list of lists, in `assigns` (`do { L = L + [t];
  hostDraw(t) }`): a list is not carried as a number is;
- a call, or a call of a user function that calls the host, in a body that
  is evaluated several times (the body of a `Sum`, a callback of `Map` or
  `Filter`, a user function given by its name to `Map`): that body carries
  no variable;
- a user function that calls the host and is mapped over a list
  (`g([1, 2])`), and a recursive function or a cycle of functions that calls
  the host.

A function whose one parameter is a rest parameter
(`function draw(...args) -> nothing { figureDraw(listFrom(args)) }`)
compiles on JavaScript (CE-1652): `args` is the `List` of the arguments of
each call, as in the interpreter, whose number and types are known there, and the function is
compiled once for each list of argument types. `listFrom(args)`,
`length(args)`, `length(listFrom(args))` (CE-1971) and `args[k]` of a
constant `k` read it; another reader
declines, and so does a rest parameter beside other parameters. A function of
result `nothing` normally has the same restrictions as a host function
of that result. JavaScript also accepts a user procedure as the entire
expression when an operand is a live engine object. The call runs for
its effects and returns `NaN`, as for a function literal ending in the
same call. An enclosing expression that reads the value still declines.
A function of the host takes a list, a tuple or a record ("Records" below:
one of a named tuple type, the arguments of a rest parameter, or a `Tuple` or
`List` literal of several types), and receives the engine's value, as the
interpreter passes it: with Tycho's drawing prelude,
`t => draw(circle((cos(t), 0), 0.1))` calls `figureDraw` with
`List(Figure("circle", List(0.5403…, 0, 0.1), Tuple(1, 0, 0, 1, 0, 0),
Nothing, Nothing, Nothing, Nothing, Nothing))`. A number is passed as its
machine number, as for a scalar argument (the interpreter's `N(x, 15)` keeps
15 digits).

An argument that evaluates to a finite lazy indexed collection (a `Range`,
a `Linspace`, a `Reverse`, a `Map`, a `Filter`, a `Take`, a comprehension)
reaches the function of the host as the `List` of its elements, in the
interpreter and in the code (CE-1807): with
`hostSum: (indexed_collection<real>) -> real`, `hostSum(1..3)`,
`hostSum(reverse([1, 2]))`, `hostSum(map(x => x * 2, [1, 2]))` and
`hostSum([1, 2] + 1)` each pass a `List` (`List(1, 2, 3)`, `List(2, 1)`,
`List(2, 4)`, `List(2, 3)`), and so does a list constant (`const L = [1, 2,
3]`, `figureDraw(L)`). The interpreter lists the arguments after all of them
are evaluated and before `evaluate` is called, so a `Map` callback with an
effect runs once for each element, in order, before the call and after the
other arguments. A list argument whose expression has an effect where it
stands declines in the code (`hostSum(map(x => tick(x), [1, 2, 3]))`), which
would compute it there. An argument stays as it is in the interpreter when it is endless or
its count is not known (`1..oo`), when it has more than
`ce.maxCollectionSize` elements (10,000 by default), when it is a set or a
dictionary, when it is a view with an effect whose count has no bound
without a call that has an effect (`tabulate(i => tick(i), tick(3))`), and
when the function is `lazy` (it receives its operands as written). A view nested in the
argument follows the rule of a list literal: a `Range` element stays a range.
So the code takes a list that the interpreter can hold as a lazy collection
only at the top of an argument, of scalars, and of a length known when the
code is compiled and at most `ce.maxCollectionSize`; elsewhere a list is
taken only where the compiler knows that it is a `List` or a `Tuple` literal
of the program (also through a record field, a parameter and the result of a
function), or the value of a `Reduce` by a function literal written in the
call whose step the interpreter lists (CE-2086), from a listed initial value:
a step that joins the accumulator, at most once, with `List` literals
(`reduce(points, (acc: list, p: any) => [...acc, p[1], p[2]], [])`), a step
that is such a join of literals only, or a step whose value is a `List` or a
`Tuple` literal of scalars. A named function as the reducer declines there. The interpreter lists the
join when it adds at most `ce.maxCollectionSize` elements to its longest
`List` operand (CE-3633). The accumulator is a `List` at each step, so a
fold whose step adds at most that many elements is taken, whatever the
length of the list; a step that adds more declines. `draw(1..3)` declines: the interpreter passes
`List(Range(1, 3, 1))` to `figureDraw`, a range in the list of the arguments
of `draw`; `hostSum(filter([1, 2, 3], x => x > 1))` and `hostSum(1..n)`
decline, lists of a run-time length.

`ListFrom` of one list of real numbers, booleans or strings is taken too, at any
place of an argument and of any length, a run-time one included (CE-2170).
The interpreter's value of `ListFrom(L)` is the `List` of the elements of
`L`, whatever their number (`ce.maxCollectionSize` does not apply), so
`show(("polyline", listFrom(flatten(map(p => [p[1], p[2]], points)))))`
passes `Tuple("polyline", List(…))`, and so does `show(("r", listFrom(1..n)))`.
The operand of `ListFrom` stays what it was: in
`do { let r = map(x => x + t, L); show(("a", listFrom(r))); show(("b", r)) }`
the second call declines. `ListFrom` of a list of lists or of a list of
tuples declines there (`show(("s", listFrom(map(x => (x, t), L))))`): the
interpreter keeps each element as it is, and the code does not know whether
an element is a lazy collection. `ListFrom` of every other list (of complex
numbers, of colours, of records) gives no more than its operand does.

The constructor function of a declared type
(`function E(kind: string, bad: list<string>) -> E { {kind -> kind, bad -> bad} }`
of `type E = record{kind: string, bad: list<string>}`) is a function of the
host for the interpreter, which lists its arguments in the same way:
`E("c", reverse(["x", "y"]))` holds `List("y", "x")`. The code takes such an
argument by the rule above (a list of scalars with no effect, of a length
known when the code is compiled and at most `ce.maxCollectionSize`), so
`show(E("c", reverse(["x", "y"])))` and `show(Q("c", 1..3))` compile, and the
function of the host `show` receives the record with the `List` (CE-1958).
It also takes the result of a `Filter` of the library whose predicate is
pure, of a run-time length: `E(e.kind, filter(e.bad, s => s != k))`. The
interpreter lists it up to `ce.maxCollectionSize` kept elements and keeps a
longer one as a lazy collection in the record, where the code has the list
("Known limitations"). The argument is the `Filter` itself: one held in a
local (`let r = filter(…); show(Q("c", r))`), one whose predicate draws a
random number or calls a function of the host, and every other list of a
run-time length (`Q("c", 1..n)`) decline at the call of `show`. The
interpreter lists an argument after it evaluated all the arguments of the
call, so no argument is taken when one of them has an effect or assigns a
variable: `P(filter(L, x => x > u), do { u = 2; 1 })` declines there too,
since the interpreter's predicate reads the assigned `u`. An empty list
literal is a `List` literal as one with elements is, so `show(E("c", []))`
compiles.

A colour is the head of its space, the
expression that the interpreter passes (`Rgb(t, 0, 0)`, with the alpha when
it is not 1), so `draw(circle((0, 0), t).fill(rgb(t, 0, 0)))` compiles; a
colour that can be of several spaces at run time (an `If` of an `Rgb` and an
`Hsv`), a colour input and a list of colours decline ("Color values").

### Records

A value of a named tuple type of the program is a record on JavaScript
(`compilation/ir/README.md`, "Records"; CE-1652): each field has a settled
shape, from its declared type, or, for a field typed `any`, `list` or
`string | color | nothing`, from the value that the constructor receives. With
`type P = tuple<x: real, y: real>` and `f(t: real) = P(cos(t), sin(t))`,
`f(t)` compiles, and `run({ t: 1 })` gives the object `{ x: 0.5403…,
y: 0.8414… }`; a `Nothing` field is `null`, and a colour field holds the
compiled colour. In the code, too, a record with names is an object of its
fields in declaration order, and a field is read by its name (`v1.x`); the
result of `run()` is that object, rewritten only where a field can hold a
complex number, which follows the result convention. A field named
`__proto__` declines, in a named tuple, a declared record type and a
dictionary: in an object literal it sets the prototype. A `Tuple` or a
`List` of elements of several lanes (`[t, "a"]`) is a record with no names,
an array at `run()`. A record is read
at a constant position only (`p.x`; `q[1]` of a record with no names). Two
records of one engine type whose fields have different shapes are two
shapes, so an `If` with a run-time condition whose arms give them declines
(R3). A field declared with a union type (`fillPaint: string | color |
nothing`) is the exception (user decision, 2026-11-27): on JavaScript it
holds a string, a boolean, `Nothing`, a number, a flat list of numbers,
whose JavaScript value is the engine's value, or a colour of one known space,
whose object carries the space of the engine's colour (CE-2084), and its
value is not part of
the shape of the record. So a filled and an unfilled `Figure` are one
shape: a local, a loop and an `if` can hold either. Where the program can
hold records whose values at such a field differ, the code only copies the
field into another record (`Figure(self.kind, …, self.fillPaint, …)`);
any other read declines, also a return of the field or a call of the host
with it ("a read of the field fillPaint of Figure, of a union type"). The
record itself is returned and given to the host as any record. A colour
that can be of several spaces, a list of colours, or a record at such a field
keeps the shape of today. `interval-js` declines a record (user
decision), and so does GLSL, but for a vector ("On GLSL" below). The
`bigint` mode compiles records, whose integer fields are `bigint` values
("The `bigint` mode").

When the static type of a constructor argument leaves its shape open,
lowering can prove the field declaration from the shape of the argument,
as for a local. A numeric lane alone cannot prove a scalar shape. A point
returned from a function declared to return `number` also declines.

A list field whose length is not a constant has a carried length (approved
by the user on 2026-11-27, plan
`docs/plans/2026-11-27-records-objects-and-held-lengths.md`): the array of
the field holds the length, and a read of the field in any function reads
it with `.length` first. Tycho's `dash(self, pattern: list<real>)` stores
`N(pattern, 15)`, so `circle((0, 0), 1).dash([t, 2])` compiles. With
`type T = tuple<kind: string, geom: list<real>>` and
`function first(r: T) { r.geom[1] + length(r.geom) }`, `first(T("a", g))`
of `g: list<real>` compiles, and the code of `first` reads
`r.geom.length`. Such a
record is a parameter and a result of a user function, a local, an arm of
an `if` or a `match` and the `self` of a protocol method. Two records that
differ only in the first length of a list field are one record type where
they meet: `if c { T("a", [1, 2]) } else { T("b", [1, 2, 3]) }` compiles.
An operation on two such fields checks their lengths once, as for two
lists of run-time lengths: `f.geom + h.geom` throws a `RangeError`
(`incompatible-dimensions`) where the lengths differ, where the
interpreter gives that error. A field declared `list<real>` holds reals,
also of an operand of integers. The lane and the rank of a field stay
settled at compile time; only the first length is read at run time, and
that read is not a test of a type.

The accumulator of a `Reduce` or a `Fold` can be such a record, of the type
that a block local written whole has (below), on JavaScript outside the bigint
mode (#638): with `P: list<integer>` at `P = [1, 2]`,
`At(Fold((a, b) ↦ (a[1] + b, Append(a[2], b)), (0, P), Range(1, n)), 1)` at
`n = 4` gives 10, and the whole `Fold` gives `[10, [1, 2, 1, 2, 3, 4]]`. A
step whose value has another lane (`a[1] / 2` where the seed holds an integer)
or another field declines.

A block local that holds a record can be written with whole values
(CE-1919): `let out: U = f; for k in 1..2 { out = U(out.kind, out.n + 1)
}; out` compiles, with or without the stated type, also in an `if` and in
a loop that the local crosses. Each value written is of the record type of
the first value, where a list field can have another length (it is
carried), a string field another value, and a field that is an integer
in the first value a real (CE-1953: with `let c = R([0, 1], nothing)`, a
loop that writes `out = R(out.geom, "blue")` through a parameter
`geom: list` compiles; the local then holds every integer field as a
real). A string field that every
write copies (`out.kind` above) keeps its value at compile time, so a
`match` or an `if` on it compiles only the arm it selects.

In default JavaScript a dictionary literal can hold numeric lists of
lists of run-time size, including in a declared record result. The
linear algebra application returns `{L: L + identityMatrix(n), U, perm, sign}`
from `luFactor`. A reader across a function boundary can read a row or
a cell. The field alone proves neither a common width nor integer cells.

These decline:

- outside this case, a field whose inner length is not a constant (a matrix of run-time
  size `M: matrix<real>` in a field declared `list`), and a field of the
  lane `rows` (`(chunk(L, 2), t)`, whose rows can have two lengths);
- a record in a local that a statement writes other than with a whole
  value (`out.n = 4`, or a parallel assignment), a record made in a random
  frame, and the arguments of a rest parameter of a run-time length;
- a whole value written to a record local whose fields have other lanes or
  ranks than its first value (`let out = V("c", Nothing); out = V("c",
  "red")` of a field `fill: any`): the local would hold two shapes (R3);
- an integer field of such a local, once a write has put the local's
  integer fields on the real lane, read where an integer is required
  (`let out: N = m; for k in keys(o) { out = N(out.geom, out.n + 1,
  o[k]) }` with `n: integer`, where `m` holds `[0, 1]`): `out.n + 1` is a
  real at the parameter `n: integer`;
- a held list that the declared list type does not admit, and a `Length`
  of a list of several lanes (`length(geom)` of `geom` given `[t, 2, "a"]`);
- a recursive function with a record parameter or a record result whose
  layout is unknown at the recursive call. Default JavaScript permits a
  direct self-call with scalar parameters that passes a dictionary
  parameter unchanged in the same position.

In default JavaScript, a function can declare a result such as
`Entry | missing` and return a named tuple in one arm of an `if`
and `missing` in the other. The compiler knows the layout before
a recursive call. As for a dictionary entry, the tuple must be
non-generic with named string or integer fields, including at least
one string. A hit returns an object with the field names. A miss
returns `undefined`. Use `isMissing`, `??` or `?!` before reading a field.

A dictionary literal is a record of its keys, and a key of the value
`Nothing` is a field that is `null`: `{a -> t, alpha -> nothing}` gives
`{ a: 2, alpha: null }` at `t = 2`, as the interpreter keeps the key.

**Lists of records** (stage 3 of the plan above). A list of records of one
record type is a value of the program on JavaScript, the array of its
records at `run()`. With `type P = tuple<k: integer, x: real>`,
`[P(k, t * k) for k in 1..3]` gives
`[{ k: 1, x: 2 }, { k: 2, x: 4 }, { k: 3, x: 6 }]` at `t = 2`. A build, a
filter and a literal list of records of one type make one; the elements
join as the arms of an `if` do, so `[circle(1, 2), poly(g)]` of Tycho's
`Figure`, whose `geom` fields have two lengths, is one list. A literal
list of records of several types (a `Polygon` and a `Marker`) is a record
with no names, the array of its records. A program reads a list of records
with `At` (also at a run-time index), a loop over it (a `Comprehension`, a
`Map`, a `Filter`), `Length`, the list operations that move elements
(`First`, `Last`, `Take`, `Drop`, `Rest`, `Reverse`, `Join`), a parameter
of no stated type or of type `any` (bound whole), the result of a user
function or of the entry, and a field of a record (`{a -> figs(n)}`).

A parameter declared `list<P>` also binds the list whole when the lowered
elements carry the identity of that same named tuple or record declaration.
This rule covers a single list axis without a declared length and a
non-generic declaration. The static argument type must also agree when
known. A host input declared `list<P>` still declines. For a parameter
declared simply `list` that receives numeric tuples, JavaScript specializes
the body by tuple width and numeric lane. Destructuring integer pairs
therefore preserves both integer endpoints.

A call `area(figs)` of
`function area(f: broadcastable<Fig>)` maps over the list, as the
interpreter does. At `function area(f: Fig)` the parameter is strict (P2 of
the parameter-binding model): the interpreter's value is
`incompatible-type`, and compiled code declines (a static type `error`, or
"a list of records given to the parameter f of area, of type Fig" where the
static type of the argument does not decide). A complex field of each record
of the result follows the result convention. The tagged dictionaries of a
host's `compile` handler (a string `__tag`, CE-1904) are ordinary
dictionaries: the program can read them (`At(HostPath(…), "coordinates")`),
one with the keys `re` and `im` declines (the result convention would read
it as a complex number), and its empty `List()` is the empty list of reals.
These decline:

- `IsMissing`, `Coalesce` and `AssertPresent` of a record in a program that
  reads an element of a list of records at an index that can be out of
  range (`isMissing(figs(n)[i])`): out of range the interpreter's value is
  `Missing`, and compiled code does not recognize that list element as
  absent. A direct dictionary lookup has its own absence marker and can
  still be tested in such a program. An optional tuple can also be
  tested when every unchecked read is of a different named record type.
  The value of an element that no discharge reads is unspecified;
- a list of lists of records (`[figs(k) for k in 1..n]`), and a list of
  records given to a function of the host other than a literal list (the interpreter can hold
  a comprehension as a lazy collection; `draw([P(1, t), P(2, t)])` gives the
  host the `List` of the records);
- a sort of records without a supported key, `Max` and arithmetic on records;
- a field of rank 2 or more whose inner length is a run-time value, also in
  a tagged dictionary, which the return-only tagged result of CE-1904
  admitted; no test and no handler of Tycho used one.

**Declared record types** (CE-1914). A value of a record type that
`type Fig = record{…}` declares compiles on JavaScript when its constructor
function makes it:

```js
// type Fig = record{__tag: string, kind: string, geom: tuple<real, real>}
// function Fig(kind: string, x: real, y: real) { {__tag -> "Figure", kind -> kind, geom -> (x, y)} }
// function useFig(t: real) { Fig("dot", t, 0) }
compile(ce.box(['useFig', 't'])).run({ t: 2 });
// { __tag: 'Figure', kind: 'dot', geom: [2, 0] }
```

The call is compiled as a call of a user function whose result is the
dictionary of its body. The interpreter checks that value against the type
when it makes it, so the call declines unless the static type of the body
proves the type, with no key that the type does not have. The raw payload
`Fig({…})` does not run the body: it compiles when the operand is a
dictionary literal that proves the type. A host function receives the
interpreter's value, `Fig(Dictionary(…))`. A `Fig` and a dictionary of no
declared type are two types, so an `if` with a run-time condition whose arms
give one of each declines. The spread copy `{...f, kind -> "x"}` of a `Fig`
declines (the interpreter gives an error there, CE-1913). A parameter
declared `f: Fig` takes a `Fig` (`function g(f: Fig) { f.geom[1] }`), and
another record declines there. A nominal tuple type with its own
constructor function (`type V2 = tuple<x: real, y: real>` with
`function V2(r: real) { (r, 2 * r) }`) compiles the same way: the call is a
call of a user function whose body is the tuple of the fields, which must
prove their declared types, and the raw arm `V2(x, y)` is the constructor
of the named tuple.

The fields of a declared record compile as the fields of a named tuple do
(CE-1949). With `type R = record{__tag: string, kind: string, bad:
list<string>, fill: string | nothing}` and its constructor function
`function R(kind: string, bad: list<string>, fill: string | nothing) -> R
{ {__tag -> "Figure", kind -> kind, bad -> bad, fill -> fill} }`, the calls
`R("c", ["x"], "red")`, `R("c", [], nothing)` and an `if` whose arms give
one of each compile. These rules make that work:

- A field declared with a union type is opaque, as in a named tuple (R3).
- A parameter declared with a union of scalar types that includes
  `nothing`, a string, a colour or a boolean (`fill: string | nothing`,
  `w: real | nothing`, `dash: list<real> | nothing`) takes the lane of its
  argument, one function per lane, where the static type of the argument
  proves the union. `sqrt(t - 5)` at `w: real | nothing` declines, because
  the interpreter refuses it there. A test of the type of such a parameter
  (`if c is string`) is decided in each function by the type that the
  parameter holds there, where its static type does not decide it (CE-2544).
- In JavaScript a local declared `list<string>` can start at `[]` and
  accumulate strings with list joins. A replacement by a different
  operation still declines. `String` can format an integer local plus a
  constant integer and elements mapped from a declared integer list
  built in a loop. An absent numeric element throws during formatting.
- `[]` given to a parameter of a flat list type (`list<string>`,
  `list<real>`) is the empty list of that lane, and a list of strings can be
  an argument of a user function.
- A field that holds a value of either lane (`f.fill` of a value that an
  `if` gives) can be copied into a call of the constructor function, for a
  parameter that the body only places in its dictionary, or into the
  payload of the type (`R({…, fill -> f.fill})`), at a key declared with a
  union type that the static type of the field proves. Any other read of
  it declines.

The host receives the interpreter's value `R(payload)`, where the payload
is the `{"dict": {…}}` shorthand when each value is plain data. Otherwise
(a value `Nothing`, or an expression), the payload is
`["Dictionary", ["KeyValuePair", {"str": "kind"}, "'c'"], …]`
(`BoxedDictionary.json`). A host accepts both forms.

A named tuple of two to four fields declared as real or integer numbers
can also be a host input. On JavaScript, the input is an object keyed by
the field names, which the code reads by name with no copy. With `p: P`,
`run({ p: { x: 3, y: 4 } })` supplies the same object shape as a compiled
`P` result. A field that the host leaves out reads `undefined`: an input
left out is unspecified. The input report spells the lowered
type `record`. Code with a record input uses `run()` for each value.

**On GLSL.** A value of a nominal tuple type of two to four fields, each
declared a real or an integer number (`type P2 = tuple<x: real, y: real>`,
`type C3 = tuple<r: real, g: real, b: real>`, a field type through a
transparent alias, an integer of any range, as for an integer input), is a
`vec2`, a `vec3` or a `vec4`. The fields can mix integers and reals, as an
unnamed tuple `(i, x)` is one `vec2`. The constructor is the vector of its
operands, a field read by name is one element, and a parameter or the result
of a user function (typed or not), a block local and the two arms of an `If`
of one type are the vector; the result of such a program is a `vecN`
(`returnType` of the slice). `Equal` and `NotEqual` of two values of one
type compare the elements. A real field of such a value is never NaN in the
interpreter (`P2(NaN, 1)` is an `incompatible-type` error), so `IsMissing`
of it is `false` and `Coalesce` and `AssertPresent` give it, as on
JavaScript. The value keeps its type: `Equal`, `NotEqual` or an `If` of two
nominal types, also of the same fields (`P2` and
`type V2 = tuple<x: real, y: real>`: "Equal of P2(x: real, y: real),
V2(x: real, y: real)"), or of such a value and an unnamed tuple ("Equal of a
tuple: its value on a tuple is not its value on a list", "arms of two
types") decline on GLSL, and so do arithmetic on a whole value
(`p + 1`, an `incompatible-type` error in the interpreter), a list of such
values ("a list of records") and a dictionary. A host input of such a type
with named fields is one uniform of the corresponding `vecN` type. Its
components follow the order of the fields in the declaration, and the input
report retains the nominal type. Every other constructor declines with its cause: with
`type B2 = tuple<x: boolean, y: boolean>`, `B2(c, c)` gives "a value of the
type B2, a record whose field x is of type boolean, not a real or an integer
number: on glsl a record is a value of a nominal tuple type of two to four
real or integer numbers (a vec2 to a vec4)"; a string, a list, an array, a
complex number or a record in a field, and one field or more than four,
alike. The nominal pixel of an array is one such type ("Arrays", "On GLSL").
A host input of a named tuple whose fields are numbers and arrays (a
raster, `tuple<width: integer, height: integer, pixels: array<Pixel>>`) is
not a vector: it is one uniform, or one sampler and its count, per field,
and a function takes its fields as separate parameters ("Arrays", "On
GLSL").

```js
// type P2 = tuple<x: real, y: real>
// function mid(a: P2, b: P2) -> P2 { P2((a.x + b.x) / 2, (a.y + b.y) / 2) }
const r = compile(ce.box(['mid', ['P2', 'x', 'y'], ['P2', 'y', 'x']]), { to: 'glsl' });
r.preamble;
// vec2 _fn_ir_u0_mid(vec2 v4, vec2 v5) {
//   return vec2((0.5 * (v4[int(0.0)] + v5[int(0.0)])), (0.5 * (v4[int(1.0)] + v5[int(1.0)])));
// }
r.code;
// vec2 v18 = _fn_ir_u0_mid(vec2(x, y), vec2(y, x));
// return v18;
```

**Parameters.** A parameter of a user function of no stated type, of type
`any` or of a named tuple type takes a record (one of no stated type or `any`
also a string or a colour), and the function is compiled once for each type
of record it is given: with `shift(p: P, d: real) = P(p.x + d, p.y)`,
`shift(P(cos(t), sin(t)), 1)` compiles. A parameter of a named tuple type
takes a record of that type only (R5). A parameter of a stated union type
(`radius: real | dictionary`) holds what a parameter of type `any` holds,
where the static type of the argument proves the union (R4). A parameter or a result declared
`list` (or a list type whose elements admit the elements, `list<real | string>`)
takes a list of elements of several lanes and a list of records (CE-1921):
with `figureOf(kind: string, geom: list) = Figure(kind, geom)`,
`figureOf("label", [t, 2, "a"])` compiles. A parameter of no stated type
takes such a list whole too (P1, R2): with `tag(x) = ("sample", x)`,
`tag([t, "a"])` gives `("sample", [t, "a"])`, and `tag((t, "a"))` passes the
tuple whole. A local declared with no type widens a real
to `number` (`docs/TYPE-SYSTEM.md`, "Initialization-defined Program and Block
contracts"), so `let m = fig.matrix` is a `tuple<number, …>`, and a field
typed `real` given `m[1]` declines (R5). A local declared `tuple` is such a
local too (CE-2726); read the field where it is used (`fig.matrix[1]`), or
declare a local of each element (`let a: real = fig.matrix[1]`).

On JavaScript a structural tuple or record parameter can bind a positional
tuple or dictionary when the argument's static type proves the declaration.
A transparent alias of the record uses the same check (CE-3232).
For example, `function read(r: record{a: integer}) { r.a }` accepts
`read({a:n})` for integer `n`. The compiler specializes the function for
the actual field order. An argument typed `any` cannot establish that
proof. The rules for nominal types, automatic mapping and recursive calls
with records still apply.

On JavaScript an untyped parameter can retain a proven integer element
type. For example, `function inc(x) { x + 1 }` maps over `[n,n+1]` for
integer `n` using the same specialization as `inc(n)`. A function
that reads `x[1]` instead binds the whole list or point and can retain
the integer type when all elements are proven integers. The first
coordinate of `(n,n+0.5)` alone does not establish that proof. A caller
that needs an integer result from this read can still decline.

**Protocol methods.** JavaScript can dispatch a method at compile time
on a named record (`circle((2, 0), 0.2).rotateAbout(t, (0, 0))`), a
string, a boolean or a number. The receiver type `T` must overlap exactly
one implementation, which must cover all of `T`, have no condition and
be written in Epsil. A record keeps its nominal identity. A numeric lane
proves only `number` for dispatch. An integer proof or the static type
can narrow it to `integer` or `real`. For example, a `number` and a
`string` implementation of `compare` let a numeric list element select
the former. Adding an `integer` implementation makes a `real` receiver
decline because some inputs select that implementation.

For a function with one protocol-bound type parameter shared by a
declared sum and a key (`avl<T>`, `T`), a call can settle the type
parameter to `integer`, `real`, `boolean` or `string`. The same substitution
applies to the recursive result. Each call in the compilation must fit
the same instantiated signature. An open key type still declines.

A parameter that the call leaves out takes the default of the requirement
when present. A constant default is in `symbolDeps`. A symbol default
with no value declines, as does a body that fails to prove its declared
result. An argument at a parameter declared `integer` must be proven an
integer: by its static type, or as a parameter of no stated type given a
proven integer, an integer constant, or a sum, difference, product, negation
or absolute value of such values (`x + 1`; CE-2050). `x / 2` and
`floor(ln(t))` there decline: on JavaScript the floor is `-Infinity` at
`t = 0`, where the interpreter gives an error. An argument at another
parameter must have a static type that proves the parameter's. On
JavaScript, a parameter of no stated type that holds a real for every input
has the static type `real` there: a positional parameter of the root
function literal outside the complex mode, and a parameter of a user function
whose argument has a static type that proves `real` (CE-2104). So
`(t) => s.rot(t / 100)`, `sin(t / 100)`, `floor(t / 16)` and `t^2` at a
parameter `real` compile as they do for `t: real`, and so does
`(u: real) => turn(u)` with `let turn = (t) => s.rot(t / 100)`; `sqrt(t)`
declines, of type `complex`. Two protocols that implement
the member for `T`, a conditional conformance, an implementation of the host,
and records with no nominal type or with type parameters decline.

**Tests decided from types.** A function is compiled once for each type of
its arguments, so inside one copy a parameter of no stated type, of type
`any` or of a stated union type (R4) that holds a record, a string or a
colour (and, of type `any` or of a union type, a real
or an integer whose static type proves it, a boolean, or `Nothing`; of no
stated type, a proven integer, on JavaScript (CE-2050); and a point, a list
of points or a flat list at a parameter that takes the shape of its argument)
has a settled type: `x is T` of it is `true` or `false` when that type
decides it (`x is Figure` of a `Figure`, `c is string` of a colour,
`box is nothing` of a box `((x0, y0), (x1, y1))`, `x is tuple` of a point or
of a list). A flat list or a point given to a parameter of type `any` has
the static type of the argument too, when it proves a list or a tuple of
numbers: `p is tuple<real, real>` of `(t, 1)` with `t: real` is `true`
(CE-1968), as `v is list<real>` of `[t, 2]` is (CE-1923). Otherwise the test
declines (`k is integer` of a real; `p is tuple<real, real>` of
`(t, sqrt(t - 5))`, whose second coordinate is complex in the interpreter;
`x is tuple` of `(t, "a")`, which compiles as `[t, "a"]` does). A parameter
of type `any` takes a real or an integer, and one whose type settles no shape
(no stated type, `any`, `list`) a point or a flat list of a stated length,
one copy per type and shape. `a == b` and `a != b` of a string and a real,
an integer, a boolean, `Nothing` or a point are the interpreter's `False` and
`True` (`(0, 0) == "default"`); of a string and a record or a colour (which
the interpreter leaves unevaluated) they decline. `N(x, 15)` of a list or a
tuple of reals is the list or the tuple, and of a dictionary literal whose
values are numbers, strings, booleans, `Nothing`, lists or tuples of them, or
dictionaries of them, the dictionary (`N(options, 15)` of
`{bounds -> ((0, 0), (t, 1)), grid -> true}`; CE-1970). A condition made only of such tests
lowers only the arm taken (the second exception to the comparison of the
arms of a conditional, under "Fail closed").

**Numeric approximation.** The static type of `h * f(h)` can include
numbers, lists and tuples. For `N(h * f(h), d)`, JavaScript can use the
argument and callback at the call site to prove a real scalar or a list
or tuple of reals. The proof uses the same value the code returns, so
the product runs once. A union that still has an unknown layout declines.

A broadcast such as `sin(pi * x)` over a grid can have type
`list<number>`. In JavaScript machine mode `N` accepts it when the
lowered value proves one list dimension and real or integer elements.
Tuples, opaque elements and potentially absent values cannot supply
that proof.

For a matrix of type `matrix<number>`, JavaScript accepts `N` when
the lowered operand proves a rank-two list of real or integer cells.
For example, `N(IdentityMatrix(n))` keeps the dimensions and the check
that the integer extent is positive.

**Precision arguments.** On JavaScript, `N(x, d)` can use an integer
parameter when every call to that specialization supplies a literal integer
of at least 15 for `d`. The code keeps the actual argument for other uses
of `d`. A smaller or unknown precision declines, including on a recursive
call. A precision of 40 still gives a machine approximation.

**String constants.** On JavaScript, a program that declines where a string
of a known value was (a literal, a protocol default, a parameter given such a
string, a field of a record made from one) is compiled again with these
values kept: `==` and `!=` of two such strings and a `match` on one are
decided, and the conditional lowers only the arm taken, so
`rotate(self, a, about: any = figureDefault)` with
`if about == figureDefault { … } else { about }`, and
`match fig.kind { == "group" => figureBox(g, m); … }` on a circle, compile. A
function is compiled once per value only at a parameter or a field whose
value such a test reads (two fill colours make one copy). A program that
compiles without the values keeps its code, and a string computed at run time
(an `if` of two literals with a run-time condition) is compared at run time.

With these rules, Tycho's drawing prelude (version 25) compiles a timer
callback that builds and draws figures: `t => draw(circle((t, 0),
1).rotate(t))`, with `.scale(2)` or `.stroke("blue")` in place of
`.rotate(t)`, two figures in one `draw`, `circle((t, 0), 1).center()`, and the
orbit
`draw([orbit, sun, earth.rotateAbout(t / 1000, (0, 0))])` with the three
figures built by `let`s before the callback
(`test/compute-engine/compile-records-acceptance.test.ts`). A callback that
assigns a variable of the engine and calls the host (the Game of Life,
`do { g = step(g); draw(bitmap(g, …)) }`) declines by the rule of "Functions
of the host" above (user decision); the assignment alone compiles ("Lists of
two run-time lengths").

## Collections

Compiled broadcasting preserves the interpreter's strict lifted regime.
Compiled pairing preserves shortest-input semantics. `PointList`, elementwise
selection, Map lowering/fusion, exact-map proof, and collection callbacks must
retain evaluation-once and effect ordering.

On JavaScript outside the bigint mode, an ordering chain of pure real
scalars and flat numeric lists compares adjacent operands and combines
their masks element by element. Each operand is lowered once. With
`L = [-1, 0, 1, 3, 4]`, `0 <= L <= 3` gives
`[false, true, true, true, false]`. Equality of lists compares whole values,
so a chain of equality comparisons with a list still declines. A scalar
condition can select between flat boolean masks of different lengths,
including an empty mask. The selected length travels with the mask.

On JavaScript, a conditional or a pattern match can select between
lists of numeric points of different counts. Both arms must agree on
the number of coordinates. The result carries the selected count,
including through a recursive call.

In a function that returns a numeric point or an explicit `Missing`,
JavaScript can represent the missing arm of an `If` by a point of
NaNs when no reader can observe its width or test for absence. This
uses the same check as a partial `Which`. A list of NaNs would be
present, so this rule does not extend to a list or `Missing`.

On JavaScript, a pure two-argument comparator can sort a list of
numeric tuples. It receives the two tuples, so it can order distances
by the first coordinate and break ties with the second. A scalar
`NaN` sorts last. A tuple with a `NaN` coordinate still goes to the
comparator.

In default JavaScript, `Element(s, L)` and `Contains(L, s)` compare
a character or string with whole elements of a flat list of characters
or strings. A string used as the collection supplies grapheme clusters.
For example, `"ab" in "ab"` is false and `"ab" in ["ab"]` is true.
A character and a string with the same normalized text match, including
when the needle has type `character | string`. A search can read a
literal character and a flat literal list of text, including a list held
by a constant such as Monkey's `letters`. The compiler preserves each
element boundary. A character selected from `Characters(s)` can serve
as the needle or be converted with `String`, including in interpolation.
An absent character renders as `"missing"`.

Default JavaScript also joins a range of positions in a flat text list
directly. Monkey uses `stringJoin(cs[i..j - 1])` for the word starting at
`i` and ending just before `j`. Negative positions count from the end.
An empty range returns the empty string. A missing position throws.

In JavaScript, including bigint mode, `IndexOf(L, s)` accepts a flat
list of strings or characters and a text needle. It reads the list in
order, normalizes each element as the interpreter does and stops at
the first match.
The result is its one-based position or zero. An empty list literal
also gives zero. Effectful searches and nested string lists decline.
The needle can be an indexed text element, including one passed to a
helper whose only use of the parameter is as a search needle. Check
the index first if absence matters.

In default JavaScript, a literal list of boxed characters can supply a
`list<character>` parameter when the function reads the length or
indexes the list and uses the elements only as search needles. Chemistry's
`readCount` checks a digit through `isDigit` and finds its position
with `indexOf`. Each character keeps its position, even when joining
two adjacent characters would form a single grapheme cluster. The
compiler declines a return of the list or its elements and a call that
would expose them to a host function.

In default JavaScript, `Count(xs, v)` of a numeric list and a numeric
value counts every structural match, including matches of NaN. It uses the
numeric search proofs below. A predicate still selects elements as in
`Filter`. The value form declines effects and unsupported element types.
A parameter declared `list` can keep the integer lane of a whole argument
proved to be a flat list of integers. This lets `frequencies` in the
compression application enumerate the set and count each integer in the
original list. Calls with real elements cannot reuse that proof.

For `IndexOf`, `Contains` and `Element`, JavaScript can establish that
a local numeric list has integer elements from the compiled list.
A search value can also be the minimum or maximum of an integer list.
For example, `indexOf(votes, max(votes))` finds the first class tied
for the most votes. A search that would equate an exact fraction with
its rounded approximation still declines.

In default JavaScript, `IndexOf`, `Count`, `Contains` and `Element` can
also search numeric values traced through helper calls to host numbers
or literals that survive conversion. Sorting a copy, reading an element
in a map and joining two such lists preserve this property. For example,
the statistics application searches a sorted copy for each observation
to compute its average rank among ties. Every call must preserve equality.
Arithmetic on the inputs can change equality and prevent compilation.

`IndexOf(xs, t)` can also search through two
function parameters supplied as a literal numeric list and a literal
number. Each number must compare equal to its conversion to a JavaScript
number. Each call that shares the function body must supply such literals.
A recursive call before the search can prevent the proof. A declaration
such as `list<real>` alone leaves the precision unknown. This extension
does not apply to `Contains` or `Element`.

The compiler also checks literals in direct searches and in mapped
rows. For example, a search with folding disabled for 0.54 in a list containing
0.54000000000000000001 must decline if the interpreter distinguishes
them. The same issue arises for integers beyond the safe integer range.

A tuple is a value, not a collection (`docs/TYPE-SYSTEM.md`), and compiled
code reads it as the interpreter does. `At`, `First`, `Second`, `Third`,
`Last` and the member reads read a component, an element-wise function maps
over the components (`Sin((x, 2))`), and `Length((x, 2))` is `2`. The
reductions (`Sum`, `Product`, `Max`, `Min`, `Mean`, …) and the list heads
that read a source (`Reverse`, `Sort`, `Take`, `Count`, …) decline a tuple
operand ("a tuple where a list is read", or a sub-expression of the static
type `error`): the interpreter's value is an `incompatible-type` error. The
arguments of a rest parameter are a `List` ("Functions of the host").

A `PointList` with list components compiles on the JavaScript target to a
map over the shortest component, scalar components repeated in each point.
The `iterationBudget` option is not applied to the length of the list: the
code builds every point, also past the budget (at `L = [1, 2, 3, 4]`
with `iterationBudget: 2`, `PointList(L, 2L)` gives four points). Compiled
code need not cap its iterations: "Hosts that care about this can run in a
worker to avoid blocking the main thread" (user ruling of 2026-11-16, which
replaces the truncation of the user decision of 2026-07-31).

A restriction `value\{conditions\}` (`If(conditions, value)`, or
`Which(conditions, value)`, the form that the LaTeX `\{c: value\}` gives) whose
condition is a scalar compiles: its value is `NaN` where the condition is
false (`x\{y > 0\}` at `y = -1`). The value of a restriction of a flat list
of numbers or of a list of points (`(x·L)\{x > 0\}` with `L: list<real>`)
is then the list of `NaN` (of points of `NaN`) of the length of the list,
where no operator can tell that list from an absent one: as the result of
the program; as the list that `At`, `First` or `Last` reads
(`At((x·L)\{x > 0\}, 1)` is `NaN`, the absent element; an `At` with a list
or a `Range` as index gives a list of `NaN`, which must be read in one of
these ways too); as the argument of `PointX`, `PointY` or `PointZ` when the
coordinate result is read in one of these ways (a point gives `NaN`, a list
of points gives a list of `NaN`); as an operand of
`Max`, `Min`, or of a `Sum` or a `Product` with no index (`NaN` where the
interpreter gives `Missing`); and as an operand of arithmetic whose own value
is read in one of these ways (`2·(x·L)\{x > 0\}` as the result,
`At(2·(x·L)\{x > 0\}, 1)`). A compiled list is never absent, and the
interpreter's value is `Missing`: a restriction of a list that another
operator reads declines (`IsMissing`, `Coalesce`, `AssertPresent`, `Length`,
`Rest` and the other list operators, a binding, an argument of a function, an
element of a list, also through arithmetic: `Length(2·(x·L)\{x > 0\})`),
because the list of `NaN` would give a finite value there (`Length` gives 3
where the interpreter gives `Missing`). A restriction that is the value of a
name (`C` declared with the value `If(0 ≤ x ≤ 6, x + [0, 4, 2])`) compiles
where each occurrence of the name in the program is in one of these places
(`At(C, 1)` is `NaN` at `x = 7`); it declines when the program also reads the
name in another way (`At(C, 1) + Length(C)`), and when the value of another
name or the body of a user function that the program reaches has the name
(`M` with the value `At(C, 1)`, `g(t) ≔ t + At(C, 1)`). The closed form of a
derivative has the places of the derivative that it replaces, and the body of
a function literal applied to arguments that it is not mapped over has the
places of the `Apply`: with `f(u) = (u·L)\{u > 0\}`, `D(f(x), x)`, `f'(x)`
and `f(x) / f'(x)` compile, and `Length(f'(x))` declines. On JavaScript,
`If(c, L + K)` and `Which(c, L + K)` with a scalar condition and two real
input lists use an input length for the list of `NaN`. Only the selected
sum checks that the lengths agree. The input length also suffices for
`Which(c, Range(1, n) * L)` and `Which(c, L * Range(1, n))`. The range
`Range(1, Length(L), 1)` has exactly the input length, even for an empty
list. Omitting the step would count down from 1 to 0 in that case.
A length that the restricted value makes itself
(`Range(1, ⌊x⌋)\{x > 0\}`) declines too. A
restriction of one point gives the point of `NaN`; written as an `If`, the
interpreter gives that point too, and written as a `Which`
(`\{x < 0: (x, 1)\}`), it gives `Missing`, so the point of `NaN` is then read
only in the places above (`First` of it is `NaN`, `Length` of it declines). A restriction whose condition is a list (an
element-wise selection, `x\{L > 0\}` with `L: list<real>`) selects position
by position, as the interpreter (`docs/BROADCAST-MODEL.md`); a restricted
list is read to the shorter of the condition and the list.

`Chunk(L, k)` and `Partition(L, n)` whose rows can have different lengths
(`L: list<real>` of run-time length, a last row that is shorter), and the two
groups of `Partition(L, p)`, compile on the JavaScript target when `L` is an
input or a literal list of numbers or booleans: as the result of the program,
`run()` returns an array of plain arrays and the compilation result has
`rows: true` (no batch form: `broadcast()`, `broadcastAsync()` and the batch
loaders throw); a consumer that reduces each row, `Map(r ↦ Sum(r), Chunk(L, k))`,
`Length(Partition(L, n))` or `At(Partition(L, p), 1)`, reads the rows one by
one. Where the interpreter leaves the form unevaluated (a count below 1, a
count of `Chunk` above 10,000), a constant count declines and a count known at
run time throws a `RangeError`. A consumer whose value holds a row,
`Map(r ↦ r, Chunk(L, 2))` (`[[1, 2], [3]]` at `L = [1, 2, 3]`), makes a list of
lists of run-time length ("Lists of two run-time lengths"). Any other use of the
value declines, and so does
`Chunk` of a computed list (a `Range`, a `Map`): the interpreter leaves it
unevaluated past `maxCollectionSize` (`compilation/ir/README.md`, "The rows
lane").

**Endless lists.** A collection with no end is never a list of the code. On
JavaScript outside the interval mode, also in the `bigint` mode, the code reads
a `Range` whose end is `+oo` and whose step is a constant integer of at least 1,
under any number of `Map`, `Filter`, `Drop`, `DropWhile` and comprehensions of
one clause (`[f(k) for k in 1..oo if p(k)]`), in the reads that stop: `Find(S,
p)` and `First(S)` are a loop that ends at the element found, `Any(S, p)`,
`All(S, p)` and `IndexWhere(S, p)` one that ends at the element that decides,
`S[i]`,
`Second(S)` and `Third(S)` are the element at an index, `Take(S, m)` and
`S[..m]` are the list of the first `m` elements, `S[lo..hi]` is the list of the
elements at those positions, and `TakeWhile(S, p)` is the list of the elements
before the first that `p` fails for
(`find(map(triangle, 1..oo), t => sigma0(t) > 100)`,
`(1..oo)[isHarshad][..20]`, `filter(1..oo, isPrime)[10]`,
`sum(takeWhile(filter(1..oo, isPrime), p => p < 100))`). A local that a block
writes once, by its declaration, can hold such a list
(`let primes = filter(1..oo, isPrime)`), and so can a local of the program
itself; it is read in the same ways. Its
start is the value at the declaration, as in the interpreter. A function of
the list may read a name of the block that holds a number, a boolean or a
string; a read of the list declines where that name has since been assigned
or is another name there (the interpreter reads the value at the
declaration), and so does a function that calls a local function. A name
that the function binds itself (its parameter, the index of a sum in it) is
not such a name. As in the interpreter, a search that finds no
element does not end: a time limit stops it. The search of a `Drop` or a
`DropWhile` runs where the list is lowered, also when no element is read after
it. The list of a `TakeWhile` is built whole, by a search of its end, so a
`TakeWhile` of an endless list compiles only as the operand of an operator that
reads every element (`Sum`, `Product`, `Reduce`, `Length`, `ListFrom`, `Last`,
`Max`, `Min`), also under a `Map` or a `Filter`:
`sum(map(n => n^2, takeWhile(filter(1..oo, isPrime), p => p < 100)))`. Under
any other reader it declines (`find(takeWhile(k..oo, n => n > 0), n => n > 3)`,
a local that holds it, a `for` loop over it): the interpreter applies the
predicate to the elements read, and gives 4 there. A span that is empty makes
no search. A function with an effect declines (the interpreter computes the elements
lazily), and so do a negative constant count and a constant index below 1. A
negative count at run time throws (in the `bigint` mode the result is the
number `NaN`), where the interpreter leaves the form unevaluated; an index
below 1 at run time is `NaN`, where the interpreter gives `NaN` at 0 and leaves
a negative index unevaluated; a span `S[lo..hi]` whose `lo` is below 1 at run
time throws (`NaN` in the `bigint` mode), where the interpreter gives a list
with `NaN` at the position 0 and leaves a negative `lo` unevaluated. The
interpreter searches the end of a `TakeWhile` of an endless list up to a limit
(`iterationLimit` and `maxCollectionSize`), and leaves the form unevaluated past
it, where the compiled search goes on. Every other read of such a range declines ("a Range of an operand that is a constant
infinity or NaN"; for a local, "the endless list read other than up to an
element"): `Sum`, `Length`, `Last`, a span with no end or with a step
(`S[3..]`, which is an error in the interpreter), an index `Range(lo, hi)`
with no stated step (it counts down where `hi < lo`), `Contains`, `Any` of a
list of booleans with no predicate, a
local that the block writes twice, a range that goes down, whose start is not
finite or whose step is not an integer, and every read on GLSL and in the
interval mode. An `Iterate` is read through `Take`, `At` and `First`
(`compilation/ir/README.md`, "Lists", lists the list operators that compile).

On JavaScript a comprehension can bind the two coordinates of a
numeric point of known length two (CE-3250). With a filter the compiler
requires integer coordinates. In particular the guarded comprehension
over real residuals in `algebraicOrder` still declines (CE-3252).
In ordinary JavaScript mode, an unguarded `Match` case can join string
literals or exact safe integers with `|`. The subject is evaluated once
and the first matching case wins. Fractional alternatives decline because
the interpreter can use a tolerance when comparing numbers. Patterns
that bind names inside alternatives also decline.

With an explicit base, `numberFrom(text, 10)` accepts only integer
numerals. This lets JavaScript pass the result to an integer field.
The usual target precision applies even to an integer result. For example,
`"9007199254740993"` gives `9007199254740992` as a double and
`9007199254740993n` in `bigint` mode. The one-argument form can also
parse fractions and exponents.

A `Match` can bind a number or unpack a tuple before testing a pure
boolean guard (CE-3260). A failed guard continues to the next case.
A later guard runs only if the earlier cases fail. A case that covers
every remaining value is still required. An unguarded name covers
every remaining real scalar and binds the subject, including when the
subject is a computation.

JavaScript also compiles `xs |> map(x => x+1, _)` as the direct call
with the topic in the second slot (CE-3256). The callback is a unary
literal without another placeholder.

In JavaScript machine mode a text transformation with a leading
placeholder can take literal string or number options. For instance,
`s |> padEnd(_, 4, "0")` lowers as the direct call. An additional
placeholder or a callback is outside this rule.

A `Pipe` compiles as the call that the interpreter evaluates. With a stage
that is a function, the static types select that call: the call of the
function with the piped value, a `Map` or a `Filter`. The interpreter reads the
value of the piped operand when the types do not select one, and compiled code
does not test the shape of a value at run time, so that compilation declines:
`Pipe(L, k ↦ k > 2)` with `L` declared `list<any>`, whose elements can be
numbers (the stage filters) or lists (`k > 2` is then a list, and the stage
maps). The host declares the type of the elements (`list<real>`), or the
program writes `Filter(L, f)`. Of an operand whose type is a union, the types
select the call that each member selects, when it is the same: the digits
`IntegerDigits(m)` of an `m` of no known type are a `list<integer>` or a
`list<list<any>>`, and `Pipe(IntegerDigits(m), k ↦ k^2)` is a `Map` of both.

A literal tuple of branches such as `xs |> (sum, max)` can compile on
all three targets where the corresponding tuple of calls compiles.
JavaScript, the `bigint` mode included, also accepts a literal dictionary
such as `xs |> {count: length, total: sum}`. Each branch receives the same
whole list. The compiler lowers the input once and preserves the order
of the fields. This case requires a flat real or integer list with no
observable effects and branches named by the library's `Sum`, `Min`,
`Max`, `Mean`, `Length`, `First` or `Last`. A tuple with `First` or `Last`
must also include `Length`. Otherwise the tuple of two `Missing` values
from an empty list could appear to be an absent point. The usual target limits on
shapes apply. In the `bigint` mode `First` and `Last` of an empty list
are the pole `NaN`, and a `Mean` that is not an integer throws a
`RangeError`. Shadowed names, computed branches and stored branch
containers decline.

A symbol declared `any` or `value` can hold a number or a list, and compiled
code does not test the shape of a value at run time. The JavaScript
and `interval-js` targets decline an element-wise site, `Max`, `Min`, `Sum` and
`Product` over such a symbol (a parameter declared `any` or `value`, an input
declared `value`, or a symbol declared `any` or `value` that has a value), with
the code `unsettled-shape` and the symbol in `unsupported`, and the interpreter
computes the value: `Function(p + q, p: any, q: any)` declines, and
`run([1, 2], [3, 4])` gives `[4, 6]`. The argument of a call does not change
this: the function has one body for every call, so `((t: any) ↦ 2t)(x)` with
`x: real` declines too. An input declared `any` with no value
is refused before, with `untyped-input`. The host declares the shape
(`real`, `list<real>`) to compile such a program. A shader gives each input one
fixed shape, so the GLSL target does not use this decline. An input
declared `expression` (or with an alias of it) can hold a list too, so the
JavaScript target declines a read of it as an input, and the interpreter computes the value: with
`ce.declare("x", "expression")`, `2x` declines, and `run({ x: [1, 2] })`
gives `[2, 4]`. A symbol declared `expression` with an assigned value is not
an input: its value is folded, and the expression compiles. A parameter
declared `expression` declines in the shapes that ROADMAP CE-693 lists.

**Calls.** A compiled call of a user function or of a function literal
decides at compile time, from the declared types of the parameters and the
static types of the arguments, whether it maps over a list argument or binds
it whole, and emits no run-time test of their shape (R2 in "Shapes are
settled at compile time"; `compilation/ir/README.md`, "User functions").
With `f := t ↦ 2t`:

- An argument of a scalar type calls the compiled function: with
  `a: real`, `1 + f(a)` is `1` plus that call.
- A list at a parameter of no stated type is bound whole (P1), and the body
  is lowered for a list: with `L: list<real>`, `f(L)` is `[2, 4]` and
  `1 + f(L)` is `[3, 5]` for `L = [1, 2]`. With
  `p := (a, b) ↦ If(a > 0, b, 0)`, `p(L, b)` is `[7, 0, 7]` for
  `L = [1, -2, 3]` and `b = 7`: the condition reads the list element-wise,
  and the `If` picks its branch in each element. With two lists `L` and
  `M`, `p(L, M)` compiles only when their lengths are one value or equal
  constants: the interpreter compares them only where an element selects
  the branch that reads `M`. A body that needs a scalar where the list is
  declines with `a list where a scalar is required`.
- A body that builds a point of such a parameter gives a list of points:
  with `f(t) := (t, t^2)`, `f(L)` is `[(1, 1), (2, 4)]` for `L = [1, 2]`.
- A point (a tuple) at a parameter of no stated type is bound whole too:
  with `P: tuple<real, real>` and `g := (p, x) ↦ x + 1`, `g(P, L)` gives
  `[2, 3]` for `L = [1, 2]`.
- A parameter whose type is a collection type (`k := (L: list<real>) ↦
  Sum(L)`) takes the list whole, with no map: `k(L)` is `6` for
  `L = [1, 2, 3]`.
- A parameter declared `broadcastable<T>` maps (P3), zipped with the other
  lists at such parameters, each other argument bound whole: with
  `k := (L: list<real>, n: broadcastable<real>) ↦ Sum(L) + n`, `k(L, N)` is
  `[16, 26]` for `L = [1, 2, 3]` and `N = [10, 20]`. A tuple at
  `broadcastable<number>` is an `incompatible-type` error in the
  interpreter (no function maps over a tuple), and declines.
- A list at a parameter of another declared type (`(x: real) ↦ x + 1`) is
  a call of the static type `error` (P2), and declines with
  `static-type-error`.

**Callbacks.** The callback of `Map` or `Filter` compiles when it is a
literal of one parameter or the name of a library operator (`Map(Sin, L)`);
it is lowered as the body of the loop that builds the result. A defined
function given by its name declines ("Function values"). An input of type
`list<list<real>>` is read only by `M[i][j]` ("Lists of two run-time
lengths"), so `Map(t ↦ 2t, M)` over such an `M` runs on the interpreter.

**Where a view is a list.** The interpreter's `Map` and `Filter` are views,
which compute the positions that are read. On JavaScript (not in the bigint
and interval modes) a `Map` or a `Filter` is an array in the code only where
the program needs the list: the result of the program, an argument of a
function of the host ("Functions of the host"), an element of a list or a
tuple, and a view read more than once (a local read twice).
For a direct read of a numeric or boolean `Map` at a constant index known to
be in bounds, the compiler emits only the selected application, even for a
host call or a random draw. The source is computed first, then the callback
runs once. For example, `First(Map(x ↦ hostSq(x t), [1, 2, 3]))` calls
`hostSq` once. When the bounds are unknown, an effectful callback can still
run for every position instead of just the one read.

On GLSL a pure predicate over a source of known length can feed a count
directly. `Count(A, p)`, `Length(Filter(A, p))`, `Count(Filter(A, p))` and
`IsEmpty(Filter(A, p))` scan the source without allocating the filtered
list. This also works for `Any`, `All`, `Contains` and `Element` on a
fixed-length numeric list. These tests can scan every element. Returning
the filtered list still requires a run-time length and declines.

Where one reader
reads it, a view whose callback has no effect and cannot fail builds no array:
`First`, `Last` and `At` of a `Range`, a `Map`, a `Drop` or a `Reverse` of
numbers compute that one element, with the range check of `At` and NaN out of
range (`first(map(x => x * 2, L))`, `(1..n)[k]`); `Sum`, `Product`, `Min`,
`Max`, `Mean`, `Reduce` and `All` of a `Map` apply it in their loop; `Length`,
`Sum`, `Product`, `Mean`, `Max`, `Min` and `Reduce` of a `Filter` run one loop
over the source; `First` of a `Filter`, `Find` and `Any` stop at the first
element kept, `Last` of a `Filter` at the last one, from the end, `All` at
the first element that fails, and the element of another position of a `Filter`
(`filter(L, p)[k]`, of a constant or an integer `k`) at the `k`-th element kept,
from the end for a negative `k`. The values are the same. A predicate or a
callback that can fail and has no effect (a call of a recursive function) is run
the same way, in the same order up to the element that decides:
`find(1..100, n => fib(n) > 1000)` runs the predicate at 17 elements, and
`find(map(fib, 1..100), x => x > 1000)` calls `fib` at 17 elements, as the
interpreter does. A read of
one element (`First`, `Last`, `At`) of a `Map` whose callback can fail runs the
callback at that element: `map(fib, 1..n)[k]` calls `fib` once. `TakeWhile` of
numbers or booleans
reads its list once and stops at the first element that fails its predicate, so
a `Map` that it reads is not made, and `Length` or a reducer of it is, as of a
`Filter`, one loop, which stops there:
`sum(takeWhile(map(fib, 1..100), x => x < 1000))` calls `fib` at 17 elements
and makes no list. A view whose length is a count known only at run time
(`Map(f, Range(1, n))`, `Tabulate(f, n)`, `Repeat(x, n)`, a `Filter` of
`Range(1, n)`) is read the same way, and where the code reads the count, it
refuses a count of 2^32 or more where the list was, with the `RangeError` of
the list: `Sum(Map(f, Range(1, n)))` and the gather `Sum(At(L, Range(a, b)))`
are one loop.
On JavaScript, outside the bigint mode (CE-3498), a `Map` of a `Filter`, such as
`[x * x for x in xs if x > 0]`, fills one list in one loop. A callback that
holds a loop is applied where its value is read: `sum(map(row => sum(row), A))`
builds no list, and `trace(dot(A, B))`, `diagonal(dot(A, B))` and
`dot(A, B)[i][j]` compute only the elements of the product that they read.
An element-wise operation on a row, or in the second operand of `Dot`, is
computed at the element read: `[sum(row^2) for row in A]` builds only its
result, and `dot(xs - 1, 2 * ys)` builds no list.
A slice whose elements are read one by one is no copy:
`drop(xs, 1) - take(xs, n - 1)` builds only its result.
Two reductions of one list run one loop, `max(xs) - min(xs)` too.
A comprehension of several generators can have a condition after the last
one (`[i * j for i in 1..n, j in 1..n if i < j]`). On JavaScript outside
the interval mode, the `bigint` mode included, the final generator can instead use a range that
reads earlier indices. For example, `[i*j for i in 1..3, j in i+1..3]` gives
`[2, 3, 6]` (`[2n, 3n, 6n]` in the `bigint` mode). It can also read the
corresponding row in `i in 1..length(A), (v, _) in A[i]`. The outer range proves
the row
exists. A generator can bind a pair of integers to two distinct names.
An unused second field in the last generator can be written `_`.
A condition before the last generator, other dependent sources and
effects in the comprehension still decline.
Outside the direct reads above, a view keeps its array where
its callback has an effect or can fail, at another reader
(`Sum` of a `Reverse`), and for `At` of a `Map` of integers or booleans
(`compilation/ir/README.md`, "Lists").

An argument on the complex lane at a parameter declared `real` declines
with `lane-mismatch`: with `p` declared `(real) -> real`, `p(√y)` declines
in the `complex` mode.

The norm of a point is computed from its coordinates: with
`n := p ↦ ‖p‖`, `n((x, 4))` is `5` at `x = 3`. An input of a tuple type
with a coordinate of no settled shape (`tuple<unknown, number>`) declines.

Implicit Map compilation obeys the engine-wide `jit` gate. Exact-mode Map
compilation requires an explicit proof that native-number execution preserves
the requested exact result. Structural or ABI failures are cached at the
appropriate expression-instance boundary.

### List updates

On `javascript` a block local whose value is a list of reals, integers or
booleans of rank 1 can be written with `L[i] = v`, `L = ReplaceAt(L, i, v)`
or `L[i] += e` (`AddTo(At(L, i), e)`). When the type of the parameter in
`let L = c` is open, the call can supply the proof that `c` is a list.
The code writes the element of the array in place, with these rules:

- The local owns its array: the declaration copies its value, so an input
  (`let L = H`) or a constant (`let L = C`) is not changed.
- A read of the whole list (`let M = L`, `f(L)`, `[L, M]`, `sum(L)`, `L` in
  the `Tuple` that a block returns) reads a copy of the array at that point:
  the interpreter's lists are values (`let M = L; L[1] += 5; M` is the old
  list), and compiled code shares no array that a write changes. The value of
  the block (its last statement `L`, also `Typed(L, …)`) is the array after
  the last write. `L` in a function literal (`map(x => L[x], [1, 2])`)
  declines, since the function could run after a later write. A copy has an
  effect, so an operation that declines an operand with an effect
  (`reverse(L)`) declines on such a read.
- In `sum([2 * L[j] for j in 1..i - 1])` the sum consumes the comprehension
  before the next write. Each term can read one numeric element of the
  local as its only effect. The same comprehension stored for later still
  declines because the interpreter can read the elements after a write.
- The element type is the declared type of the local (`let L: list<real> =
  …`) or the type of its value. A real written to a list of integers of no
  declared type (`let L = [0 for k in 1..n]`, then `L[k] = 0.5`) puts the
  list on reals from its declaration, as the interpreter widens it; the
  elements before the write are the same numbers. A written value of
  another lane declines: a real for a declared `list<integer>` (the
  interpreter gives an `incompatible-type` error), a complex number or a
  boolean for a list of integers.
- A list of numeric tuples uses the copying update below for an indexed
  replacement. In-place arithmetic updates of a tuple still decline.
- A negative index counts from the end, as in the interpreter. An index out
  of range, 0 or not an integer throws `out-of-range` at run time, where the
  interpreter gives an error; a constant index out of a stated length
  declines.
- `L[i] += e` evaluates `i` once, before `e`.

On JavaScript outside the interval mode, a materialized flat
numeric list local also accepts a list of positions, a span, a boolean
mask or a pure predicate as its selector. Use `listFrom` if the compiler
cannot establish that the initializer is materialized. A scalar fills the
selection. A flat replacement must have exactly as many elements as the
selection, including zero. A mask stops at the shorter length. The code
checks bounds and uniqueness after resolving negative positions, evaluates
the replacement once and checks its length before the first store.
Invalid constant positions in a fixed list can decline at compile time.
A failed run-time check throws. A gather on the same local reads a snapshot,
so `ys[[1,2]] = ys[[2,1]]` swaps the original values. The `bigint` mode
checks the lengths too.

A parallel loop can add or subtract at positional selections of an outer
numeric list. Positions must be distinct within an update. Across passes
they may overlap. The usual worker eligibility rules apply. A predicate
would read the accumulator and declines. Set selectors, matrix writes
and standalone multi-position `ReplaceAt` calls still use the interpreter.

`ReplaceAt(L, i, v)` used as a value, not as the right side of a write of
`L` (`let M = replaceAt(H, 1, 5)`), is a copy of the list with the element
replaced; `H` is not changed. It takes a list of reals, integers or booleans
and a value of the same kind (a real in a list of integers gives a list of
reals). A constant index that is 0 or out of a stated length declines (the
interpreter leaves `ReplaceAt` unevaluated); an index known only at run time
throws `out-of-range` there, on JavaScript only. GLSL and the interval mode
compile a constant index (GLSL: of a list of a constant length), and decline
an index known at run time.

Default JavaScript also compiles `ReplaceAt(A, i, j, x)` on numeric
matrices and numeric lists of rows. Each scalar index follows the same
rules as for a flat list. The column counts from the selected row's end
when negative. A cell write to a matrix local such as `G[i, j] = x`
can widen inferred integers to reals. For a local of run-time size
with only scalar cell writes and no captures, the compiler can copy
the matrix once and update that copy in place. The copy separates
repeated rows and typed array views. A read of the whole value takes a
snapshot before subsequent writes. Other updates keep the copying path.

`ReplaceAt(A, i, row)` replaces one row with a flat numeric list. Its
length can differ from the old row's length. When the result has no
proven common width, it can still be read as a list of rows. A local
update `M[i] = M[j]` preserves earlier copies, including a row saved
in a temporary variable. The Bareiss determinant uses this form to
exchange rows at a zero pivot. The simultaneous exchange
`(M[i], M[j]) := (M[j], M[i])` reads both positions and both values
before writing. It copies the matrix once, and the second write wins
if both positions select the same row. For a swap with names or literal
indices, each source is a checked target. Through branches and loops
that only exchange such rows or write cells, the result retains the
original matrix width. A general row replacement can lose that proof.
A whole assignment can replace a computed matrix with another one of
different dimensions, including a fixed-size result. For example,
after `M = transpose(M)` the next pass uses the new width.

On `javascript` a block local whose value is a list can also be written
whole, `L = value`, when every write of it in its scope is of that form
(CE-1481): a list of reals, integers or booleans of rank 1, or a list of
points of reals or integers, whose length can change at each write
(`out = [...out, (k, x, y)]`, `out = [...take(out, i), c, ...drop(out, i)]`,
`L = f(L)`). A list of a run-time length is one shape whatever its length
("Shapes are settled at compile time"), so the length can differ between
the passes of a loop and between the arms of an `if`. Each write gives a new
value and no read can see an array change, so any read of `L` is allowed. The type is
the declared one or that of the value (a declared empty list `[]` is the
empty list of that type, and `let L = []` of no stated type an empty list of
integers by default, CE-1918); a written value of another rank, another length
of its points, or a lane that is not a sub-lane declines, except a real list
written to a list of integers of no declared type, which puts the local on
reals as above.

On JavaScript outside bigint and interval modes, appending a numeric
tuple literal to an untyped empty list can establish the width of its
points. For example, `let ps = []` followed by `ps = [...ps, (k, k/2)]`
in a loop produces pairs even when the loop runs only once. Every write
must fit that width. A later triple or a flat list of numbers declines.

In the same modes, an `If` or `Match` can return a tuple of numbers and
points with integral fields in one arm and real fields in another.
For example, `((1, 2), 0.5) if n == 1 else ((n/2, 3), 4)` has a point
and a number in both arms. The positions of the points and their widths
must agree.

A counted loop that appends strings can instead give `let lines = []`
its element type. In the text application, `lines = [...lines, current]`
appends a string. The loop carries the list and its length. The final
conditional can return either `[...lines, current]` or `lines`. Every
write must join the local or lists of strings. A character in place of
a string can change sort order and still declines. Returning a raw
input list through a branch still declines.

In default JavaScript, a local initialized with `[]` can use a declaration
such as `let out: list<lzToken> = []` to set the element type before a
loop. For a non-generic sum, different branches can append different
constructors of that sum. The compiler also accepts named tuples with
string and integer fields, at least one of them a string. Each whole
write must prove the same declared type. A different nominal type with
the same fields declines, as does a literal list containing a variant
read at a possibly out-of-range index.

A counted loop can give an unannotated `[]` a record layout on
JavaScript. In `amortize`, each installment is a dictionary literal
with numeric fields. The field names, order and integer or real lanes
must agree on every write. A conditional append can leave the list
empty. In `cyclotomic`, each pair holds an integer divisor and a list
of real coefficients. The coefficient lists can differ in length.
Each write must append a tuple literal. Replacing the pair with a
two-element list declines.

On JavaScript outside bigint and interval modes, `ReplaceAt` also copies
a list of numeric tuples. The replacement must be a tuple of the same
width. Its coordinates and the original coordinates must fit a common
numeric lane. A local of this shape can mix a write such as
`out[-1] = (i, j, v)` with `out = [...out, (i, j, v)]`. The indexed write
evaluates the index once before the replacement and builds a new list,
so a previous read still gives the old value. A write back to a declared
integer tuple list must still fit the integer lane.

A loop that appends to such a list (`for k in 1..n { out = [...out, k * k] }`)
adds the elements to one array, so its time grows with the length. This
includes an append under a condition, in a nested loop or in a `while`, and
several appends in one pass. The loop copies the list at each append, and its
time grows with the square of the length, when the old list can still be seen
after the append, or when a pass can end with another list: `let o = out` read
after the append, `best = out` in the loop, `out = []` in the loop, two lists
exchanged, or `out` given to a function that returns a list. The value is the
same in both cases.

JavaScript also accepts whole assignments to a local initialized
with a numeric tuple and no type annotation. In `let best = (0, 0)`,
a loop can update `best` with a new pair. Every write must supply the
same number of coordinates. A real coordinate can widen the local.
A list in place of the pair, a tuple of a different length and whole
writes to an explicitly declared tuple still decline.

Every other write to a list local declines: a flat list with both a whole write
and a write in place (`L = [...L, 2]` and `L[1] = 5`), a write in a
`Sum` or a `Product` body to a list local declared outside it, and
`xs = Append(xs, v)` (the operator `Append` is not compiled). GLSL and the
interval mode decline a list local that its block writes.

### Dictionary literals

On JavaScript a dictionary literal is a record (`compilation/ir/README.md`,
"Records"): its values are the fields and its keys the field names.
`d.a` and `d["a"]` read the field `a`. `Length(d)` gives the number of
keys and `Keys(d)` their list in dictionary order. Both evaluate the
dictionary once. A run-time string key can select a field of a nonempty
dictionary literal whose values are all strings or all machine integers
and reals. Only own keys count. An absent key gives `undefined` for strings
or `NaN` for numbers, including for an absent constant string key.
Default JavaScript also compiles two computed string keys in `d[r][c]`
when each row is a nonempty numeric dictionary. Rows can have different
keys. A miss at either level gives `NaN`.
A computed key can select a tagged value from a dictionary of constructors
of one non-generic sum type. A miss gives `undefined`. In a constructor
case guarded by `not isMissing(s[n])`, the body can use the entry as a
present value if the dictionary and the bound key are unchanged. An empty
dictionary with a known sum value type always misses.

A pipe into a dictionary of strings or numbers looks up one string or maps the lookup
over a list of strings. A dictionary of functions follows the branch
rules instead. A numeric index (`d[1]`), arithmetic and `Map` decline. A `for k in keys(d)` is a pass
per key, in the order of the keys, with `k` that key, so `d[k]` reads its
field (Tycho's `figureStyled`, CE-1920). `{->}` has no pass. With a
`break` or a `continue` in the body, or in a `parallel for`, the loop
uses the ordinary list of strings and the run-time key rule above.
A number read from a dictionary in this way, given to a
parameter of type `any`, keeps its lane, as a boolean does, so `v is real`,
`v is string` and `v is boolean` are decided; `v is integer` of a real declines. A string in a list literal
of strings (`k in ["range", "smooth"]`) compiles too. As the result of the code,
`run()` gives an object of the keys (`{a -> x + 1}` at `x = 1`:
`{ a: 2 }`); a function of the host receives the dictionary. A value of the
dictionary that is a `List` or a `Tuple` literal reaches the host as that
literal (`figureDraw({p -> (t, 1)})`); a value that the interpreter can hold
as a lazy collection (`{p -> Range(1, 3)}`, `{p -> [t, 1] + 1}`) declines, as
it does in a tuple given to a function of the host. A parameter of no stated
type, of type `any` or of a `dictionary` type holds a dictionary literal, also
the default of an optional parameter
(`function image(r: Raster, opts: dictionary = {->})`; CE-1911). GLSL and the
interval mode decline a dictionary literal ("records compile on javascript
only"); the `bigint` mode compiles it ("The `bigint` mode").

`DictionaryFrom` of a list of pairs whose keys are strings known when the
code is emitted is the dictionary of these keys (CE-1925): array index keys come
first in ascending order, then other keys in order of first occurrence.
Each key has the value of its last pair, as in the interpreter (`dictionaryFrom([("a", t), ("b", true), ("a", 3)])` is
`{ a: 3, b: true }`). The list is a `List` literal, or a local declared
`let pairs = []` that each write gives such a list: a `List` literal, or a
`ListJoin` of the local and `List` literals (`pairs = [...pairs, (k, v)]`).
The writes are in straight-line code, under a test decided when the code is
emitted, or in a `for k in keys(d)` of a dictionary literal, whose passes are
then lowered one after the other (Tycho's `figureMerge`). A write in another
loop declines, as each pass can give the list another length. A write under a
test known at run time only declines when the arms give lists of two
lengths; otherwise the list is no longer known when the code is emitted, and
a later `DictionaryFrom` or `[...pairs, x]` of it declines. A key that is not
a string known then, an element that is not a pair, and every other target
decline.

Default JavaScript also accepts an unfiltered comprehension of pairs
over the keys of one dictionary, as in
`{codes[s]: numberFrom(s) for s in keys(codes)}`. The compiler must
know the source keys and each resulting string key. It binds each
source key in dictionary order and checks that evaluating the source
and body eagerly is safe. The same last-pair rule applies. For
`NumberFrom` without a base, a constant string of ASCII decimal digits
whose value is a safe integer gives an integer. A run-time string
can still denote a fraction. The comprehension does not permit
arbitrary dictionary inputs, filters or adding keys in a loop.

### GPU `At`

On GLSL, `At` keeps the engine's 1-based indexing. With a run-time index the
code tests the index before it reads the array: an index from the end when
negative, and NaN (`uintBitsToFloat(0x7fc00000u)`) for an index that is 0,
not an integer or out of range (`At(P, i)` with `P: tuple<real, real, real>`).
A constant index (also one that the passes fold) that is 0, not an integer
or past the stated length of its list declines, where JavaScript gives NaN:
with `P: tuple<real, real>`, `At(P, 3)` declines ("the index 3 of At is
outside the 2 elements of its list on glsl"), so that a host can key a retry
on the refusal (`compilation/ir/README.md`, "Options and results").

`At(Map(f, L), i)` and `At(ListJoin(A, B), i)` can read a single element
of a pure, fixed-length real list directly. The bounds test guards the
element computation, which runs only where the index names an element.

`At(A, i)` of an array input `A` (`array<T>`, "Arrays" below) follows the
same rule, with the count of the cells from the uniform `A_count` in place
of a stated length: the test runs in floats, before the conversion to
`int`. A constant index that is 0 or not an integer declines ("the index 0
of At of an array, which names no cell, on glsl"); every other constant
index gets the run-time test, since the count is known at run time only.

## Color values

A color in compiled code has the color space of the interpreter's value,
which the compiler knows when the code is compiled, and an alpha. The space
is that of the operation that makes the color: `Rgb`, `Rgb255`, `AsRgb`,
`GamutMap` and `ContrastingColor` of one color give sRGB; `Hsl` and `AsHsl`
HSL; `Hsv` and `AsHsv` HSV; `Oklab` and `AsOklab` OKLab; `Oklch`, `AsOklch`,
`ColorMix` and `Colormap` OKLCh; `Color` of a string literal the space of the
interpreter's value (sRGB for a hex code or a color name, HSL for an
`hsl(…)` spelling); `ColorUpdate` sRGB for the keys `r`, `g`, `b`, OKLCh for
`l`, `c`, `h`, and the space of its operand for `alpha` alone. No code reads
a space at run time, except the read of a color input on JavaScript (below).

Every color has an alpha: 1 for a color of three channels, the fourth
operand of `Rgb(r, g, b, a)` and of the other constructors, and the alpha of
a color string. An operator reads an alpha within `1e-9` of 1, or one that is
not finite, as 1, as the interpreter's operators do; the field `alpha`,
`ColorMatches` and `==` read it as written.

**The form.** Inside a function a color is four numbers, its three channels
and its alpha: no object is made for a color that is made, converted, read or
compared there, and `(x, y) ↦ Rgb(x, y, 0).l` compiles to arithmetic on `x`
and `y`. A color is one value only where it is used whole: the result of the
program, an element of a list, an argument or a result of a user function
that is not inlined, and an argument of a function of the host. There it is,
on JavaScript, a flat object that carries the color space of its channels,
and on GLSL a `vec4` of its three channels and its alpha (below):

```ts
type CompiledColorSpace = 'oklch' | 'rgb' | 'hsv' | 'hsl' | 'oklab';
interface CompiledColor {
  space: CompiledColorSpace;
  c0: number;
  c1: number;
  c2: number;
  alpha: number | undefined;
}
```

The five keys are always created in that order, so every color shares one
hidden class and a channel read stays monomorphic. `alpha` is present and
`undefined` when the color carries no alpha; it is never omitted. An alpha that
is absent, non-finite, or within `1e-9` of 1 is `undefined`, on the compiled
route and on the interpreter fallback alike.

The channel meaning follows the space. `oklch` holds `L`, `C` and `H` in
degrees; `rgb` holds `r`, `g` and `b` as 0-1 sRGB; `hsv` and `hsl` hold a hue in
degrees and two 0-1 components; `oklab` holds `L`, `a` and `b`.

`Rgb(x, 0.5, 0.2, 0.5)` at `x = 0.3` gives
`{space: 'rgb', c0: 0.3, c1: 0.5, c2: 0.2, alpha: 0.5}`, the object of the
interpreter's `Rgb(0.3, 0.5, 0.2, 0.5)`. A list of colors is an array of
these objects on JavaScript, and declines on GLSL.

**Conversions.** The conversions among sRGB, OKLab and OKLCh, `ColorMix` and
`ColorDelta` compile to arithmetic on the channels: the interpreter's
kernels (`src/compute-engine/numerics/color-kernels.ts`) are written once
for the interpreter and the compiler, so on JavaScript they give the
interpreter's doubles, and a conversion of constants is computed when the
code is compiled. The conversions to and from HSL and HSV, `GamutMap`,
`Colormap`, `ColorContrast`, `ContrastingColor` and `ColorToString` call the
runtime, which calls the interpreter's functions; of constant operands their
value is computed when the code is compiled, or, with `constantFold: false`,
once when the code is loaded. A conversion is made only where an operator
needs another space: the field `r` of an `Rgb` color is its channel, and
`ColorMix` converts both operands to OKLCh.

**Two spaces.** An `If` or a `Which` whose arms are colors of two spaces, a
`Block` local that an `If` or a `Loop` writes with a color of another
space, a list literal of colors of two spaces and `ContrastingColor` of two
candidates of two spaces give the same color in OKLCh, a "mixed" color: the
interpreter's value has the space of the arm taken. With `x: real`,
`If(x > 0.5, Rgb(x, 0, 0), Hsv(10, 0.5, 0.5))` at `x = 0.75` gives
`{space: 'oklch', c0: 0.5057…, c1: 0.2075…, c2: 29.23…}`, where the
interpreter gives `Rgb(0.75, 0, 0)`: the same color with another head. An
operator whose value depends on the head of its operand declines a mixed
color: `AsHsv`, `AsHsl`, `GamutMap`, `ColorToString`, the field `hex`,
`ColorUpdate` of `l`, `c` or `h` that keeps a channel, and an argument of a
function of the host. An explicit conversion has a known head:
`AsRgb(c)`, `AsOklab(c)` and `AsOklch(c)` of a mixed color are colors of that
space, so `ColorToString(AsRgb(c))` and `GamutMap(AsRgb(c))` compile and give
the interpreter's value of the converted color.

**Members.** The fields `r`, `g`, `b`, `l`, `c`, `h` and `alpha` of a color
compile on both targets, `hex` on JavaScript only; so do `ColorMatches`,
`Equal` and `NotEqual` of two colors (each sRGB channel and the alpha within
the tolerance, `1e-6` for `Equal`), `ColorUpdate` with a dictionary literal,
whose keys are read when the code is compiled, and `Rgb255`.
`ColorToColorspace(c, space)` is a tuple of the three channels, and of the
alpha when it is not 1, so it compiles only when the alpha is known when the
code is compiled (R1): of a constructor, a name whose value is a color, a
conversion, or a call of a function whose color the compiler proves opaque.
Of a color parameter or a color input it declines.

`ColorToString` compiles on JavaScript for a color whose head is known when
the code is compiled (not a mixed color, not a color input), in a format that
is absent or a string literal; it formats the channels and the alpha of that
space with the interpreter's kernel (`formatColorString()` of
`numerics/color-conversion.ts`), so the string is the interpreter's:
`ColorToString(Color("#100100"), "hsl")` is `"hsl(3.8 100% 3.1%)"`.

**Functions.** A parameter of a user function that is declared `color`, or
that has no stated type or the type `any`, takes a color: it has the space of
its argument, and the function is compiled once for each space of its
arguments, and once for a mixed color. An argument that is not a color at a
parameter declared `color` declines. A result has the space of the body; a
result declared `color` takes a color of any space. A recursive function with
a color result declines.

**Inputs.** A name declared `color` with no value, or a name of
`inputs: { tint: 'color' }`, is a color input. The code holds it in sRGB, the
space of a cell and of a framebuffer, and does not clip it: a color outside
the sRGB gamut has a channel under 0 or over 1.

- On JavaScript the host passes the object `{space, c0, c1, c2, alpha}` in any
  of the five spaces, the form of a result, so a result can be passed back as
  an input. The code converts it to sRGB once, at the entry
  (`_SYS.colorIn`); an `alpha` of `undefined` is 1. A value that is not such
  an object throws a `TypeError`. `freeSymbolTypes[name].lowered` is
  `color`. Code with a color input has no batch (`broadcast()` throws a
  `TypeError`) and is not shippable to a worker (`shippable` is `false`).
- On GLSL the input is one `vec4` of the sRGB channels and the alpha, which
  the host binds from the fields `r`, `g`, `b` and `alpha` of the
  interpreter's value; `lowered` is `vec4`, and the type is `color`.
- The host chooses the space of the value, so the head of the interpreter's
  value is not known when the code is compiled: an operator whose value
  depends on it declines a color input, and a parameter that holds one, as it
  declines a mixed color (`AsHsv`, `AsHsl`, `ColorToString`, the field `hex`,
  `GamutMap`, `ColorUpdate` of `l`, `c` or `h` that keeps a channel, an
  argument of a function of the host). The fields other than `hex`, `AsRgb`,
  `AsOklab`, `AsOklch`, `ColorMix`, `ColorDelta`, `ColorContrast`,
  `ContrastingColor`, `ColorMatches`, `==` and `ColorUpdate` of `r`, `g`, `b`
  or the alpha compile. The remedy is an explicit conversion: `AsRgb(tint)`
  has the head `Rgb`, so `AsRgb(tint).hex`, `GamutMap(AsRgb(tint))` and a call
  of the host with `AsRgb(tint)` compile. The input itself as the result is an
  `rgb` object, where the interpreter keeps the head of the value.
- A user function that reads a color input takes it as a parameter, on both
  targets.
- A conversion of an input that an operator in the body of a loop needs
  (OKLCh for `ColorMix(cell, tint)`) is computed once, before the loop.
  Through a user function that is not inlined it is computed at each call
  (known limitations).
- A list of colors as an input declines.

**Functions of the host.** A color argument of a function of the host is the
head of its space, with the alpha when it is not 1, the expression that the
interpreter passes: `draw(circle((0, 0), t).fill(rgb(t, 0, 0)))` compiles. A
mixed color, a color input and a list of colors decline there; `AsRgb(…)` of
a mixed color or of an input is passed as an `Rgb`.

`ColorFromColorspace` declines, and so do a tuple of components other than
three real numbers at a color position (`AsRgb((x, 0.5, 0.2, 1))`),
arithmetic on a color (an `error` of the canonical form), the `bigint` mode
and `interval-js`.

A color value whose `space` is not one of the five spellings is not a color:
a color input tagged `srgb` throws a `TypeError` at the entry.

Both routes read the channels of a color by one rule, `readColorChannels` in
`src/compute-engine/numerics/color-conversion.ts`:

- `Rgb` channels are extended sRGB. A finite channel outside `[0, 1]` is a color
  outside the sRGB gamut (a Display P3 screen can show it), and it is kept on
  every route: no clamp, and no gamut mapping in the conversions among `Rgb`,
  `Oklab` and `Oklch`, in `ColorMix`, or in `ColorToColorspace`. Gamut mapping
  is the job of the renderer. The sRGB transfer function is sign-extended
  (`sign(c)·f(|c|)`, as CSS Color 4 does for extended sRGB), so a negative
  channel converts to OKLab and back.
- `Hsv`/`Hsl` describe only the sRGB gamut. Their saturation, value and
  lightness are clamped into `[0, 1]`, an infinite one included (`+∞` reads as 1
  and `−∞` as 0), and the hue is reduced modulo 360. A conversion of an extended
  `Rgb` color to `Hsv`/`Hsl` first maps it into the sRGB gamut with the CSS
  Color 4 gamut mapping (`srgbGamutChannels`): the OKLCh chroma is reduced at
  constant lightness and hue, and a color inside the gamut is not changed.
- A color with a `NaN` channel, or with an infinite channel that is not clamped
  (an sRGB channel, a hue, an OKLab/OKLCh channel), is `incompatible-type` on
  the interpreter. On the JavaScript target it is the same object with `NaN`
  channels, in the space of the value: the numeric projection of that error.

The shader helpers apply the same rule. They do not clamp an sRGB channel (the
canvas clamps at output), they clamp the HSV/HSL channels, and an infinite sRGB
or OKLab channel makes `NaN` channels through the arithmetic of the conversion.

The interpreter FALLBACK answers the same object, and CONSUMES one. A declining
color expression run under `fallback: true` comes back as
`{space, c0, c1, c2, alpha}` read off the interpreter's typed color head
(`Rgb(...)` → `rgb`, `Hsv(...)` → `hsv`, and so on), and a list of colors comes
back as an array of those objects. In the other direction, a color object a
compiled runner produced is boxed back to the head that names its space when it
is passed in as a `vars` value, recursively inside arrays, so a color can cross
from a compiled runner into a declining expression.

On GLSL a color is a `vec4` of its three channels and its alpha, in the space
of the interpreter's value: `Rgb(x, 0.5, 0.2, 0.5)` is
`vec4(x, 0.5, 0.2, 0.5)`. The compile result names the space of a color
result in the field `resultColorSpace` (`oklch` for a mixed color). A host
that needs one space wraps the expression in a conversion: `AsRgb(…)` gives
the sRGB `vec4` with its alpha, and costs nothing for a result that is
already sRGB. The conversions compile anywhere in the program. The
conversions among sRGB, OKLab and OKLCh are the arithmetic that JavaScript
computes, in single precision; HSL, HSV, `GamutMap` and the APCA contrast are helpers of
the shader (`_gpu_ir_hsv_of`, `_gpu_ir_gamut_map`, `_gpu_ir_apca`, …).
`Colormap` of a constant position is the constant color; of a position known
at run time it declines (the shader has no palette table). `ColorToString`
and the field `hex` decline (no strings), and so does a list of colors. The
space is not a type of the engine: there is no `color<space>` in the type
lattice.

## Sums and objects

**Declared sums on JavaScript (CE-3236).** A sum declared with `type` and
`|` has a closed set of constructors. Each declaration has one layout,
including for a call that only constructs one variant. The same layout
applies to host inputs, locals, function arguments, list elements, record
fields and results of `run()` and `load()`.

- When all payloads have distinct, known JavaScript representations, a
  fieldless variant is `null`, a unary positional constructor is its operand
  and a tuple payload is an array in declaration order. A single named
  field is a tuple. A list also occupies the array representation.
- Otherwise every constructor yields an object with the constructor name
  in `_tag` and one own property per field. For `type shape = circle(r: real)
  | square(s: real)`, `circle(2)` gives `{ _tag: "circle", r: 2 }`. A fieldless
  variant has only `_tag`. Positional fields and a field named `_tag` get
  `_0`, `_1`, … by position, prepending underscores until the name is free.
  Reserve every ordinary named field before assigning positional names.
  A variant used as the payload of another sum requires a tag on the outer
  sum because its raw definition alone cannot prove its representation.

The host supplies immutable, finite values of the declared type. Shared
children are allowed. No entry check walks a tree. A change to a declaration
can change the representation, so rebuild saved inputs and compiled code
together. A declared sum at the boundary disables numeric batches and
implicit compilation. GLSL, interval JavaScript and bigint mode decline it.

A named field can be read outside a pattern if the compiler proves
that every possible constructor declares the field, uses the same
JavaScript key and gives a compatible result type. The proof uses the
constructor set at the read. For example, `link(a: integer, b: integer)`
and `ground(a: integer)` share `a`. A read of `b` needs a narrower set.
A tagged field can have different positions when the keys agree. An
erased tuple uses its zero-based index. Generated positional keys and
the constructor tag do not give a value additional Epsil fields.
Scalar integer and real fields can join as real. Flat lists must agree
on the representation of their elements. The receiver must be present
and is evaluated once. No run-time tag test is added.

JavaScript can also match constructors inside a written tuple of
present sum values or nominal tuples. For example, given
`type slot = vacant | full(value: integer)`, the cases `(vacant(), _)`,
`(_, vacant())` and `(full(u), full(v))` cover every pair. The first
failure rules out `vacant` on the left and the second rules it out on
the right. A guard or a second constructor test prevents that inference.
A list with the same fields does not establish a tuple. A nominal tuple
pattern binds names by field position and can ignore fields with `_`.

A constructor pattern tests the tag or the erased representation. A nested
pattern tests children only after matching their parent. A pure boolean
guard runs with the captured fields in scope. If any test fails, matching
continues at the next case. A wildcard, binding or exhaustive unconditional
coverage must close the match. Repeated captures and unsupported tests
decline. A field needs a settled type to be constructed or extracted.
Supported fields include real, integer, boolean, string, declared sums and
flat lists of these. A scalar string captured by a constructor pattern
supports `Length`, `At`, `StartsWith` and `EndsWith` even when the symbol's
provisional type still allows a collection.

A recursive printer can use `stringJoin(map(show, args), ", ")` when
lowering the map proves a flat list of strings. A tagged constructor
can hold a list of strings built by the program. A list of strings
projected from a tagged value follows the input rules. A join conditions
each element, while returning the raw list directly declines.

A JavaScript local can hold successive values of a declared sum. For
example, with `type node = block(stmts: list<node>) | intLit(v: integer)`,
`let left: node = intLit(0)` permits `left = block([left])` in a loop.
Each assignment replaces the whole value. The loop can see any constructor
of the declared type, including the initial one if the loop runs zero times.
With `let left = intLit(0)`, the compiler only accepts replacements that
keep the initial constructor. If it cannot prove a single initial tag for
an inferred mutable local, declare the sum explicitly. Parallel assignments
and a possibly missing replacement decline.

JavaScript can compare a value of a non-generic tagged sum with a
constructor whose only argument is an empty list, as in `e == block([])`.
It checks the tag before reading the length. A different constructor
with an empty list compares unequal. This does not establish equality
of two arbitrary values of the sum.

A real value can initialize a `number` field, but projecting an arbitrary
`number` field as a real declines because the host could supply a complex
number. A pattern can read a `number` or `list<number>` field as a real
or a list of reals if the entry has only numeric inputs on the integer
or real lane (including numeric rows) and there are no host calls.
Then only the program's constructors can supply the variant, and each
constructor checks the operand against the real lane. Formatting a
`number` field still requires a closed program and an integer literal at
every constructor site. Generic applications require
supported concrete scalar arguments. A result combining a declared sum
with complex values that require normalization declines.

The private tuple identity used within a compiled program does not extend
to host inputs. An input whose type is an ordinary union of shapes declines (`real | string`: `outside-profile`; R4). A
parameter of a user function of a union type is not a sum: the argument of
each call settles its type (R4).

## Local mutable objects

Default JavaScript can construct a named, non-generic object within
a run and pass it to compiled helpers. For example, a priority queue
can keep its size in an `integer` field and its keys and vertices in
`array<number>` and `array<integer>` fields. Each constructor call
creates a fresh engine object. A local alias and a helper argument
refer to the same object. A field assignment evaluates the receiver
once before evaluating the new value.

A constructor can initialize a child field with a present object of
the same scoped type. It stores the reference, so two fields can share
one child. Replacing one field leaves the other pointing to the original.
For example, Monkey can construct its compiler with `syms: newSymTab([])`
and compile a parsed tree into instructions in the same call.

A closed call can also supply an existing engine object directly as
an operand. The compiled call keeps the reference and its scoped type
for its lifetime. Each read sees the current field, including an array
that the interpreter replaced between runs. Two arguments can refer to
the same object. Passing an object through a free name or as a parameter
of the entry function still declines.

Both forms support `integer`, `real`, `number`, `array<integer>`
or `array<number>`. An integer field requires proof of an integer at
construction and on each write. The two other scalar fields use the real
lane, including when initialized with an integer. A read of either
requires a numeric literal with zero imaginary part and throws a
`TypeError` for a symbolic or complex value. Initializing or updating
a `real` field with a non-finite value throws before changing the object.
A `number` field admits infinities and `NaN`.

On a live object, a field declared as a named, non-generic object
provides the same reference to a local or helper. Each read follows
the current reference. The runtime checks the child's scoped type before
exposing its fields, since a constructor can admit an incompatible
reference through a list (CE-3606). A mismatch throws a `TypeError`.
An assignment statement may replace the child with a present object
of the same declared type. A saved alias still points to the old child.
A possibly absent reference, such as an unchecked list lookup, cannot
replace the child. An explicit presence assertion such as
`c.syms = c.syms.outer[1]?!` throws before the write on a miss.
Returning the child from the entry still declines.

On a live object, JavaScript can read the length of a `list<integer>` or
a list of named, non-generic objects with no stated length. A scalar integer
index into the latter returns the original object for field access and
helper calls. The list is read before the index, once per access. Negative
indexes count from the end. `IsMissing` recognizes an out-of-range index
and a stored absence marker. Before exposing a mutable reference the runtime
checks the selected object's scoped type because a constructor can admit
an incompatible element (CE-3606). A mismatch throws a `TypeError` before
a write can reach the wrong object. Returning the object or list from the
entry still declines.

A statement can append one present object to a list field, as in
`c.scopes = [...c.scopes, newScope()]`. Both lists and the object must
have the same scoped element type. The append captures the source list
before evaluating the element and stores a new list. The old list keeps
its length and both lists share the original objects. A statement can
also store `take(c.scopes, n)` in a matching object list field. The
integer count selects a prefix or, for negative counts, a suffix.
Other replacements of object lists still decline.

A JavaScript helper parameter declared as an unsized list of a named,
non-generic object accepts an empty list, a singleton of a present
object, a matching list field or another such parameter. The helper can
read the length, index the list and pass it to a constructor. For
example, `newSymTab([c.syms])` stores a reference to the current table
in the new table's `outer` field. A literal with several objects and a
list returned to the host, even inside a tuple, still decline.

An object constructor accepts these same object lists. It also accepts
`[]` for unsized lists of integers, strings, supported named tuples or declared
sums and `{}` for dictionaries of integers or supported named tuples.

For an unsized list of named tuples, a JavaScript object constructor
can take a flat list of the declared tuple type. Monkey uses
`Parser(toks: tokenize(src), pos: 1, errors: [])`. A scalar integer
index reads one tuple from the field or a saved local. Negative positions
count from the end. Zero, out-of-range positions and stored absence markers
give `undefined`, so `isMissing` and `??` work on the read.

JavaScript also accepts length and a single append in statement position,
as in `t.free = [...t.free, original]`.
The source and destination must declare the same non-generic tuple with
named string and integer fields, including at least one string. The new
value must prove that tuple type and be present. A possibly missing lookup
needs a discharge such as `?!`. The append reads the prefix before the
element and preserves earlier references to the list. Returning the whole
boxed tuple list to the host still declines.

A local of inferred type that is never reassigned can save a named
tuple list field. A `for` loop can read the saved list or the field
directly. The loop captures the list once and reads one tuple per pass
in list order. In Monkey, `let free = c.syms.free` keeps the captured
symbols while `leaveScope(c)` restores the parent. The following loop
`for f in free { loadSymbol(c, f) }` writes to the parent scope. A local
initialized from an integer list field such as `let ins = c.scopes[-1].ins`
gets a numeric snapshot that a compiled helper can return.

For an unsized list of a named, non-generic declared sum, JavaScript
can read the length and append one value in a statement such as
`c.consts = [...c.consts, o]`. Both lists and the value must use the
same scoped sum. The append captures the source list before evaluating
the new element, restores its constructor in the declaring scope and
uses the interpreter's snapshot budget for the join.

An append requires a program without entry parameters or host calls.
A helper parameter can name the whole sum, so the compiler checks every
constructor of that sum built in the program. Unused alternatives impose
no payload requirements. A constructor can be fieldless or carry
integers, reals, booleans, strings or flat integer lists. A nested sum
payload such as `branch(leaf(1), leaf(2))` declines. Indexing the list
of sums and returning it directly still decline.

A named tuple constructor can copy a field of an object into an unsized
list field of the same type for integers, strings and non-generic declared
sums. Each argument captures its list before the next argument runs.
For sums the program must also have no external object references, entry
parameters or host calls. This makes every element traceable to an append
with a known constructor layout. Monkey uses
`bytecode(c.scopes[1].ins, c.consts, c.errors)` to return all three lists
from a fresh compiler.

For an unsized `list<integer>` field, JavaScript accepts a replacement in
statement position from another such field or from an expression that
compiles to a flat integer list, including `[]`. In
`s.ins = [...s.ins, ...make(op, operands)]` it captures the previous list
before calling `make`. The two-part join keeps the existing elements boxed.
A non-integer or non-finite machine value in the new elements throws
before the store. Earlier snapshots keep their contents.

An integer list field supports a scalar integer index, a flat list of
integer positions, bracket spans, `Take`, `Drop`, `Rest`, `Most` and
`Reverse`. The read captures the field before evaluating the index or
bounds. Negative scalar indexes count from the end. Zero, out-of-range
positions and absent cells give `NaN` for the missing-value operations.
Slices read the selected cells through the engine list, including when
a previous interpreter call left a view in the field. A bracket span
consumed directly by `Sum` uses one loop. Returning the field itself to
the host still declines.

A direct object argument can also hold real vectors and matrices with
fixed positive dimensions, such as `list<real^2>` and `matrix<real^(2x2)>`.
Each read takes a numeric snapshot of the current list. Exact constants
are approximated and an element without a real numeric value throws a
`TypeError`. A whole-field replacement needs a proven list of the declared
shape with integer or real elements. The store boxes a new list and rejects
non-finite elements before updating the object. Earlier snapshots keep
their values. A field declared `list<real>` or `list<list<real>>` still
declines on access because its initial contents cannot prove its future
dimensions. These list fields still decline in a compiled constructor.

A direct object argument can have additional fields. The compiler
declines if the call accesses an unsupported field. A constructor
still needs proof for every field. A named function can receive a
boxed character at an unannotated parameter used only in string
interpolation, binary equality or inequality against text, or keys of
supported dictionary fields. Passing the character
on to a host function still declines to preserve its type.
A string or character key can read a direct argument's
`dictionary<integer>` field. The dictionary is read
before the key, once per access. A missing key yields `NaN` for
`IsMissing` and `Coalesce`. A present value must be a boxed integer
or the read throws a `TypeError`. JavaScript reads integers as doubles,
so values outside the safe integer range may be rounded. Interpolating an
integer into a key uses the same text as `String` of the double,
including any rounding or exponential notation. The lookup can use a
string that a call proves for an unannotated parameter in an interpolation.
An assignment statement can replace an integer dictionary field with
`ReplaceAt` or `DeleteAt` of an integer dictionary field. It evaluates the
receiver and source first, then the string key and any integer value.
The engine builds the copy before the store. Aliases of the object see
the new field and aliases of the original dictionary keep its entries.
Deleting an absent key leaves the dictionary unchanged. An invalid
replacement such as an empty key throws before the store. Returning a
dictionary or assigning a dictionary directly still declines.

A dictionary field can also hold a named, non-generic tuple with
named fields of type `string` or `integer` and at least one string.
For Monkey's `store: dictionary<sym>`, a lookup such as `t.store[name]`
returns the symbol or JavaScript `undefined` for a missing entry.
`IsMissing`, `Coalesce` and `AssertPresent` recognize that marker.
The read checks the constructor's scoped identity and each field.
`ReplaceAt` and `DeleteAt` follow the same copy and evaluation order
as integer dictionaries. Both dictionaries must have the same value
type. The compiler uses the declaration even for an empty table.
`dictionary<any>` and all-numeric tuple entries still decline.

A statement can append one string to a `list<string>` field of a direct
argument with `t.errors = [...t.errors, msg]`. It reads the list before
evaluating the message. The interpreter's snapshot budget applies to
the join. `Length` counts the strings in the current field. A named tuple
can capture the field as described above. Returning the field directly
still declines.

Both a string append and a dictionary update accept a string field bound
by a constructor pattern or a scalar interpolation such as
`"unknown operator {op}"`. A character alone cannot supply the string
for either store.

A direct argument's `list<character>` field supports `Length`, an integer
index and `StringJoin` of a range of integer indexes. The field must hold
a concrete `List` and each cell read must be a character. Other values
throw a `TypeError`. A single missing cell gives `undefined`. A join
that needs a missing cell throws before any subsequent store.
A character read can reach the result, a missing test or text equality
or inequality through a conditional or helper return. Passing it to
a host function, returning the list and writing the field decline.

Array cells can change through the shared array reference.
An assignment statement can replace an `array<number>` field with
a fresh `ArrayFrom` of a numeric list. An alias of the original array
still refers to that array. Assigning another object's array directly,
using a computed property, passing a host object or returning the
object from the entry function declines.

A ring buffer can copy its cells before replacing the field. A local
comprehension with one unguarded range can read a boxed numeric cell
at each position if the next statement consumes that local as the
source of the replacement or as the first operand of a `ListJoin`
that supplies it. The other operands must be safe to evaluate without
changing the source. A straight-line index helper can read fields and
array lengths. A write in the helper, an intervening statement or a
later use of the local prevents this optimization.
Objects in containers, callbacks and parallel loops also decline.
Other targets still decline object construction and mutation.

A helper can return a numeric point such as a heap entry. When binding
`let (key, vertex) = heapPop(h)`, JavaScript can recover an integer
vertex if that component was an integer before the point widened to
real. An annotation alone cannot prove this. A tuple of two lists
such as `(dist, prev)` can also be unpacked when its origin and arity
are known. Each list keeps its own length.

## Arrays

A mutable array (`array<T>`, `docs/plans/2026-11-25-mutable-arrays-spec.md`)
whose cells are machine cells compiles on `javascript`, in the default mode.
Machine cells are a bounded integer type (`integer<0..255>`), `real`, a
tuple of four bytes, and `color`.

JavaScript also compiles `ArrayFrom(xs, "integer")` when `xs` is an
integer list or a repeated integer. The engine keeps one expression per
cell. Counts can exceed 32 bits and arithmetic has JavaScript number
precision. A compiled function can also capture an `array<integer>`
by name from the engine. It reads the current binding on each call.
The read checks only the cell it accesses. Reading a symbolic integer
throws a `TypeError`, whether the cell was symbolic before compilation
or changed later. An `array<integer>` parameter still declines. A rejected store throws. The engine
reports each effective change as it does in the interpreter.

For a local `arrayFrom(xs, "number")`, default JavaScript accepts a
list or repeat of real scalars, including integers and infinities.
The graph algorithms use `arrayFrom(repeat(oo, n), "number")` for
distances to vertices not yet reached. The array keeps expression
cells. Arithmetic and copies have JavaScript number precision. Each
read requires a numeric literal with zero imaginary part
and throws a `TypeError` on a symbolic or complex cell. Stores use the
engine's checks and version tracking. A complex value or a list as a
single cell declines, as do captures and parameters of type `array<number>`.

A local comprehension over a single finite range can allocate a fresh
`array<number>` or a fresh array of machine integers with a declared
range per row. The outer list stays fixed. A local row alias
refers to the same cells as the table, so a write through either name
is visible through the other. Reading or returning a row as an independent
value declines. To return the contents, map `ListFrom` over the table.

A block-local function with no parameters can supply the test of the
immediately following while loop. It must have that single use and
capture a local array. It can read numeric locals and change array cells,
but it cannot rebind a capture. The test runs again after each iteration,
including the final test that exits the loop. The breadth-first search in
`maxFlow` uses this form.

In default JavaScript mode, `arrayFrom(repeat(false, n), "boolean")`
builds a local table of expression cells. The count runs before the
repeated value, as in a plain `Repeat`. The fill must be a pure scalar
boolean. An empty table skips it. Reading an absent cell gives
`undefined` for `Missing`, reading a symbolic boolean throws, and the
engine checks each store. A named capture or parameter of type
`array<boolean>` still declines.

A single-clause comprehension can filter on one read of that fresh
table, as in `[k for k in 2..n if not isComposite[k]]`. The compiler
checks the enclosing loop and all callers for effects that could change
the table before the interpreter consumes the list. A later store, even
through an alias, or a later allocation that could run a host hook
prevents this optimization. The body still has to be free of effects.

The precision caveat applies even to a copy between cells. With
`a = arrayFrom([9007199254740993, 0], "integer")`, compiled
`a[2] = a[1]` leaves the source exact and writes `9007199254740992`
to the destination. The interpreter copies the exact value. Use the
interpreter to preserve integers outside the safe range.

```js
executeEpsil(ce, `let screen = arrayFrom(repeat(0, 64000), "integer<0..255>")
let frame = (t: integer) => do {
  for k in 1..64000 { screen[k] = (k + t) % 256 }
  hostDraw(screen)
}`);
const result = compile(ce.box('frame').evaluate());
result.arrays;             // ['screen']
result.run(1);             // writes the cells of the engine's array
```

**One storage.** The cells exist once: the interpreter, the code and the
host share the same array. For machine cells this is a typed array. `run()` copies no cell. The code
reads the storage and the count from the array at each use, so an exchange
of two storages (`Swap`, the host's `swapCells()`) between two uses is seen.

**Cells kept elsewhere.** A host that marked an array stale
(`markStale(fetch)`, for cells that a GPU computed) gets its fetch called by
the code before the code reads or stores the cells. The code tests the mark of
each array that it can reach (a parameter, a name of `arrays`, an assigned
name, an array that a value of a name holds) when `run()` starts, after each
call of a function of the host and after each construction of an array (whose
allocation function and `ce.arrayCreated` are host code), the points where it
reads its arrays again, and never in a loop. An array also enters the code
during a call when the code makes it, or when it reads an assigned name again
after a call of the host, which can give another array than the one the name
held at `run()`. The runtime records each such array in a weak set of the
call, so an array that only a local holds is still tested at each of those
points. The emitted code is the same: the tests are in the runtime of `run()`.
When no array of the engine is stale, each point costs one test of the size of
the engine's set of stale arrays, and each array that is made or read again
after a call of the host costs one addition to the weak set. When an array is
stale, the runtime tests the arrays of the inputs and of the values of names,
and, when an array entered the call, walks the set of stale arrays. A stale
array that the code cannot reach stays stale: its cells are not read back.
Code that reads, stores and exchanges no cell (it passes an array to a
function of the host, or returns it) tests no mark at all: the array stays
stale, and the engine calls its fetch at the next access of its cells
(CE-1986). The rule is of the whole program: code that accesses a cell
anywhere, also only before a call of the host, tests at each of those
points.

```js
const run = compile(executeEpsil(ce,
  '(x: array<integer<0..255>>, i: integer) => x[i]').value).run;
board.markStale((a) => a.cells.set(device));
run(board, 1);   // the fetch runs once, then the code reads the device bytes
```

A `markStale()` made while the code runs between two of those points, from
another thread or a timer, is unspecified.

**How an array reaches the code.**

- A parameter of the root function literal declared `array<T>`: the host
  passes an array owned by the engine that compiled the function. The
  entry refuses another value with a `TypeError`. Array entry checks also
  run with `entryChecks: false`.
- A name whose value is an array: `run()` reads the array that the name
  holds at each call, so an assignment of the name between two calls needs
  no new compilation. The name is in `arrays`, not in `symbolDeps`.
- A name whose value is an array and that the function assigns
  (`board = next`, `(cur, next) := (next, cur)`), in the root function
  literal or in a user function where the same assignment of a number
  compiles: a variable of `assigns` ("Variables that a function assigns"),
  not of `arrays`. `run()` reads the array that the name holds at each
  call and writes the reference back when it returns, and the code does
  so around each call of a function of the host ("Functions of the
  host").
- In code that calls a function of the host, itself or through a user
  function, every name whose value is an array and that the code reads is
  read again from the engine after each such call, with the check of the
  entry: a host function that assigns the name another array is seen, and
  one of other cells throws a `TypeError`. The name stays in `arrays`. A
  call of the host in a body that is evaluated several times (a `Sum`, a
  callback) declines in such code.
- A name whose value holds an array (a named tuple with an array field):
  the code holds the reference that the value has when it is compiled; the
  name is in `symbolDeps`.
- A parameter declared `array<T>` of a user function called by its name, a
  field of a record, a block local, and the two arms of an `If` of one cell
  type. An array is one shape whatever its length.
- `ArrayFrom(xs, type)` calls the engine to make the array. For
  `ArrayFrom(Repeat(0, n), "real")` with a positive integer count within
  the default allocation limit, JavaScript can allocate fresh zeroed storage
  directly when every use is a cell read, cell store or length. This requires
  that no allocation or creation hook, deadline frame or allocation budget
  is active when the array is made. The allocation and creation hooks see
  earlier writes. The compiled function reloads its
  array bindings afterward. An expression entry that allocates an array
  and also reads a mutable array binding declines. A root function literal
  can carry the binding across the allocation. The restrictions for host
  calls apply to list variables and to repeated bodies such as a `Sum`
  that cannot carry a binding across the allocation. A parameter that hides
  an engine binding read by a called function also causes a decline.

**What compiles.** `At(a, i)`, the store `Assign(At(a, i), v)`,
`AddTo(At(a, i), e)`, `Swap(a, b)`, `Length(a)`, `ListFrom(a)`, `At` with a
range, a list of indexes or a list of booleans (cells of one number), and an
array, or a record or a list literal that holds one, as an argument of a
function of the host, which receives the engine's value. A tuple cell is read
as a record of its type (`px[i].g` is one read of a byte) and written from a
tuple that the code builds, with no allocation. A destructuring assignment
whose targets are cells or fields, `(a[i], a[j]) := (a[j], a[i])`, compiles
on JavaScript as the interpreter runs it: the array (or the list, or the
object) and the index of each target from left to right, then the values,
then the stores from left to right. Each target is a local, an element of a
list local written in place, a cell of an array or a numeric field of an
object; another target, a selection or a nested pattern declines.

**A `color` cell** (`array<color>`) is four bytes R, G, B, A of sRGB, the
storage of a tuple cell of four bytes
(`docs/plans/2026-11-28-ce1952-color-fields-and-cell.md`, section 6). The
code stores the bytes of the interpreter, for every color:

- A read is an sRGB color of the four bytes, each divided by 255: four
  numbers and no object ("Color values"), so `px[i].r` is one read of a byte
  and one division. Where the index names no cell it is the color of three
  `NaN` channels with the alpha 1, the interpreter's `Rgb(NaN, NaN, NaN)`.
  For each byte `b`, `(b / 255) * 255` is `b` in doubles, so
  `floor(px[i].r * 255)` is the byte of the cell, and the channel is that of
  `Rgb255(b, …)`.
- A store converts the color to sRGB and writes, for each channel and for
  the alpha as written, `Math.floor(255 * v + 0.5)` through a
  `Uint8ClampedArray` view of the cells, which clips to 0 to 255 and writes 0
  for `NaN`. No channel is gamut mapped.
- Three folds keep the speed of bytes, each with the value of the rule it
  replaces. A cell stored unchanged (`px[j] = px[i]`, also through a local)
  is four reads and four stores of a byte. A test of a cell against a
  constant color (`px[i] == live`, `!=`) is a test of the four bytes when
  one byte for each channel is within the tolerance `1e-6`
  (`rgb255(255, 128, 0)`, `color("white")`), and the constant `false`
  (`true` for `!=`) when a channel of the constant is no multiple of 1/255
  (`rgb(0.3, 0.3, 0.3)`). A constant color stored is four byte constants.
  These apply where the read of the cell is in the function of the test or
  of the store: a cell that a user function returns (`get(x, y) == live`
  with a `get` that the code does not inline, as a function that reads an
  array is not) is a color object, and its test is the four tests within
  `1e-6`.
- A store of a color that can be of two spaces at run time (an `If` whose
  arms are an `Rgb` and an `Hsl` color) declines: the code holds such a
  color in OKLCh, where the interpreter converts the arm taken, and a
  channel at a half level could round to another byte. Convert each arm
  with `AsRgb`. A color input is stored with the interpreter's bytes: the
  code holds it in sRGB, converted as the interpreter converts it.
- `At` with a range or a list of indexes, and `ListFrom`, decline for color
  cells.

```js
ce.assign('px', ce.array(new Uint8Array([255, 128, 0, 255]), 'color'));
executeEpsil(ce, 'let dim = (i: integer) => do { let c = px[i]; px[i] = rgb(0.5 * c.r, 0.5 * c.g, 0.5 * c.b, c.alpha); 0 }');
compile(ce.box('dim').evaluate()).run(1);   // the bytes are 128, 64, 0, 255
```

**The values for machine cells.**

- A read gives the interpreter's value for every index: from 1, from the
  end when negative, `NaN` for an index that is 0, not an integer or out of
  range. The code makes no range test: a read outside the cells of a typed
  array is `undefined`, which it converts to a number.
- A store maps a negative index from the end and makes no range test (see
  "Caveats of compiled code"). An index on the real lane is tested for an
  integer, since `n + i` can round to one.
- A store in integer cells, or in a byte of a tuple cell, throws
  `incompatible-type` for a value that is `NaN` or `±∞`, where a typed array
  would store `0`: the `NaN` of a remainder whose dividend the double lost
  (`floor(x / 65536)` after `x = (1103515245 * x + 12345) % 2147483648`), or
  of a read out of range (`a[i] = b[i]`). The test is left out where the
  code proves the value finite: a constant, the index of a loop, a length, a
  parameter of the root function literal of an integer type, an input of a
  declared real type, and sums, products, extrema, roundings, quotients and
  remainders by a constant of such values whose range is finite.
- A value of another lane declines with `lane-mismatch`: a real for integer
  cells, a boolean or a complex number. A parameter with no type is a real,
  so a helper that stores its parameter in integer cells declares it
  (`p: integer`).
- Each store increments the version of its array. A unit that stores
  registers one state event before each call of a function of the host or
  array allocation and when `run()` returns or throws.

A root function literal whose body ends in a store or in a loop
(`t => do { for k in 1..n { screen[k] = t } }`) compiles, and `run()` gives
`NaN`, the value `Nothing`, as for a body that ends in an assignment of a
variable of the engine or in a call of a host function of result `nothing`.
This holds with no array too (`n => do { for k in 1..n { hostDraw(k) } }`).
The loop or the store is the body, the last statement of its block, or the
last statement of an arm of an `if` that is
(`do { if t > 1 { for … } }`, `do { if t > 1 { screen[1] = t } }`): `run()`
gives `NaN` there too, also when no arm is taken.

**These decline:** other arrays of expression cells, and a value typed bare
`array`; an array as the result of the code, alone or in a record or a
list; a host call whose result is an array; a read or a store in the body
of a function literal that is an operand or a value
(`map(k => a[k], 1..n)`: write a loop, or take `listFrom(a)`); a discharge
(`IsMissing`, `Coalesce`, `AssertPresent`) of a value of a declared type that
is a tuple cell; a list of arrays; an array in a `parallel for`;
`interval-js`, and the `bigint` and `complex` modes (GLSL reads an input
only, see "On GLSL" below). `runAsync()` of such
code runs on the calling thread.

The code is not `shippable`, and `load()` refuses it: it reads or writes
values of the engine. The engine's own compilations (`Map`, the quadrature)
interpret a function that reads or writes an array.

A function declared before a global array that it writes
(`function step() { board[k] = 1 }` above `let board = arrayFrom(…)`) is
bound when the global is initialized by a call of `arrayFrom` or is declared
with its type. A global given an array by another call
(`let board = makeBoard(n)`) has no type when the function is checked: the
calls of the function are then not bound in a function literal, and the
code declines. Declare the type: `let board: array<integer<0..1>> = …`.

Measured on the M5 Max (`scripts/repros/2026-11-26-array-compiled-store-cost.mts`,
the box lock held, load average 2.8): 64,000 stores take 0.09 ms, of which
the version increment is 0.02 ms.

**On GLSL.** A fragment shader has no store to a cell, so an array is an
input that the code reads: a name declared with an array type and no value,
or a name of the option `inputs`. `At(A, i)` and `Length(A)` compile, and so
does an array given to a user function as an argument (the function takes
the sampler and the count as two parameters).

```js
ce.declare('A', 'array<integer<0..255>>');
ce.declare('i', 'integer');
compile(ce.box(['At', 'A', 'i']), { to: 'glsl' }).code;
// float v2 = (i == floor(i) && i != 0.0 && abs(i) <= float(A_count) ? _gpu_ir_cell_u(A, i > 0.0 ? int(i) - 1 : A_count + int(i)) : uintBitsToFloat(0x7fc00000u));
// return v2;
```

The host binds two uniforms for `A`:

- a sampler named `A` (`freeSymbolTypes.A.lowered`): `highp usampler2D` for
  `Uint8Array`, `Uint16Array` and `Uint32Array` cells, for a tuple cell of
  four bytes and for a `color` cell, `highp isampler2D` for the signed ones, `highp sampler2D` for
  `real` cells. The texture holds one cell in each texel, row by row from
  texel (0, 0), read at level 0 with no filtering: the red channel for a cell
  of one number (`R8UI`, `R16UI`, `R32UI`, `R8I`, `R16I`, `R32I`, `R32F`),
  the four channels for a tuple cell or a `color` cell (`RGBA8UI`), whose
  read is one fetch and one index test and gives a `vec4`. The width is read in the shader
  (`textureSize`), so the host chooses it; the host pads the last row, and
  uploads 8-bit and 16-bit cells with `UNPACK_ALIGNMENT` 1 and `real` cells
  converted to a `Float32Array`. It uploads again when `version` changed.
- an `int` named `A_count` (`freeSymbolTypes.A.count`), the count of the
  cells. Another input spelled `A` or `A_count` (by its name or by the first
  name of its `vars` text) declines: with `vars: { x: 'A_count' }`,
  `At(A, i) + x` gives "the input x, spelled A_count, which is the name of
  the count of the array A, on glsl".

With `storage: { A: 'sampler2D' }`, an array of `Uint8Array` cells (bytes,
or the tuple of four bytes) is read from a normalized texture (`R8`,
`RGBA8`): the cell is `floor(255 × channel + 0.5)`, which is exact. A
framebuffer of `RGBA8` is read back as the bytes of the cells (`readPixels`
with `RGBA`, `UNSIGNED_BYTE`); an `RGBA8UI` framebuffer is not: WebGL 2
refuses that read (`INVALID_OPERATION`) and reads it only with
`RGBA_INTEGER`, `UNSIGNED_INT`, as 32-bit words
(`scripts/repros/2026-11-26-array-glsl-texel-read.mjs`, run one time on
headless Chromium with SwiftShader). A pixel function whose result is a
tuple of bytes is divided by 255 before it writes a normalized framebuffer.

A read of a `color` cell is an sRGB color, a `vec4` of the three channels
and the alpha (`resultColorSpace` is `rgb` when it is the result): the
texel divided by 255 from an `RGBA8UI` texture, and the texel as it is,
with no arithmetic, from a normalized `RGBA8` texture
(`storage: { A: 'sampler2D' }`). Where the index names no cell it is
`vec4(NaN, NaN, NaN, 1.0)`. A channel is a 32-bit float there: it is the
level of the byte, the value of the JavaScript read within `1e-6`. A pixel
function whose result is that color writes it as it is to a normalized
framebuffer.

A cell of an integer type is a float on GLSL, exact within -16,777,216 to
16,777,216: integer cells whose declared range is wider decline
(`array<integer<0..4294967295>>`: "an array<integer<0..4294967295>> on glsl,
where an integer is exact within -16777216 to 16777216 only"), so a pixel
packed in one number does not compile and a tuple cell of four bytes does.
A field of a tuple cell of a nominal type (`P[i].g` with
`P: array<Pixel>`) is an element of the texel.

A value of a nominal type that is a tuple cell of four bytes
(`type Pixel = tuple<r: Byte, g: Byte, b: Byte, a: Byte>` with
`type alias Byte = integer<0..255>`) is a `vec4` on GLSL, by the rule of
vectors ("Records", "On GLSL"); the read of a whole cell is that `vec4`
(the texel, one fetch). An operand of
the constructor must prove `Byte`, as on JavaScript:
`Pixel(min(max(round(v), 0), 255), 2, 3, 255)` compiles, and
`Pixel(x % 256, 1, 2, 3)` declines ("the field r of Pixel: a value of type
integer, which does not prove Byte"). `Equal` and `NotEqual` of two values
of the type compare the four elements; a read out of range is a `vec4` of
NaN, which equals nothing, as the interpreter's tuple of NaN equals no
pixel. The result of such a program is a `vec4`, as for an unnamed tuple of
four numbers (`returnType` of the slice).

```js
// type Pixel = …; function invert(p: Pixel) -> Pixel {
//   Pixel(min(max(255 - p.r, 0), 255), min(max(255 - p.g, 0), 255),
//         min(max(255 - p.b, 0), 255), p.a) }
ce.declare('src', 'array<Pixel>');
ce.declare('i', 'integer');
const r = compile(ce.box(['invert', ['At', 'src', 'i']]), { to: 'glsl' });
r.preamble; // …
// vec4 _fn_ir_u0_invert(vec4 v3) {
//   return vec4(min(max(((-v3[int(0.0)]) + 255.0), 0.0), 255.0), min(max(((-v3[int(1.0)]) + 255.0), 0.0), 255.0), min(max(((-v3[int(2.0)]) + 255.0), 0.0), 255.0), v3[int(3.0)]);
// }
r.code;
// vec4 v2 = (i == floor(i) && i != 0.0 && abs(i) <= float(src_count) ? _gpu_ir_cell4_u(src, i > 0.0 ? int(i) - 1 : src_count + int(i)) : vec4(uintBitsToFloat(0x7fc00000u)));
// vec4 v26 = _fn_ir_u0_invert(v2);
// return v26;
```

The value keeps its type. GLSL declines `Equal` or
`NotEqual` of a `Pixel` and an unnamed tuple (the interpreter gives `False`
for `px[i] == (255, 255, 255, 255)`, CE-1872: "Equal of a tuple: its value on
a tuple is not its value on a list") or of two nominal types; an `If` of a
`Pixel` arm and a tuple arm, or of two nominal types ("arms of two types");
a `Pixel` for a parameter declared `tuple<…>`, a tuple for a parameter
declared `Pixel`, a tuple returned or held in a local where `Pixel` is
declared (each an error in the interpreter); `IsMissing`, `Coalesce` and
`AssertPresent` of a `Pixel` value; arithmetic on a whole `Pixel`
(`p + 1`) and `p[2]` (the interpreter gives `incompatible-type`); a list of
`Pixel` values ("a list of records");
and every record that is not a vector ("Records", "On GLSL"). Unlike the
other vectors, a `Pixel` can be an out-of-range read, so its discharges
decline.

A named tuple whose fields are each a real or an integer number or an array
of machine cells, one of them at least an array
(`type Raster = tuple<width: integer, height: integer, pixels: array<Pixel>>`),
is an input field by field (CE-1892), on the same terms as an array: a name
declared with the type and no value, or a name of the option `inputs`. Each
number field is a `float` uniform `<name>_<field>`, as an integer input is;
each array field is a sampler `<name>_<field>` and its count
`<name>_<field>_count`, bound as above, and
`storage: { 'board.pixels': 'sampler2D' }` selects the normalized texture of
that field (a hint on the record, on a number field or on a field it does
not have declines). A field read, `At` and `Length` of an array field
compile, and so do they in a user function or a protocol method whose
parameter has the type: the function takes the fields as separate
parameters, in declared order, as it takes the sampler and the count of an
array. `freeSymbolTypes.board` keeps the declared type, has `lowered:
'fields'`, and gives each field in `fields`: its uniform (`name`), its
`lowered` type and, for an array field, its `count`. The value of a name
that holds a raster is never folded into the code: without `inputs` it
declines, and with `inputs` it is the input, a constant too
(`ce.declare('board', { type: 'Raster', value, isConstant: true })`). A new value is
a new binding of the same uniforms, with no new compilation.

```js
// type Raster = tuple<width: integer, height: integer, pixels: array<Pixel>>
ce.declare('board', 'Raster');
ce.declare('i', 'integer');
ce.declare('x', 'integer');
const pixels = ['Field', 'board', "'pixels'"];
const width = ['Field', 'board', "'width'"];
const r = compile(ce.box(['At', pixels, ['Add', ['Multiply', 'i', width], 'x', 1]]), { to: 'glsl' });
r.code;
// float v10 = (((i * board_width) + x) + 1.0);
// vec4 v11 = (v10 == floor(v10) && v10 != 0.0 && abs(v10) <= float(board_pixels_count) ? _gpu_ir_cell4_u(board_pixels, v10 > 0.0 ? int(v10) - 1 : board_pixels_count + int(v10)) : vec4(uintBitsToFloat(0x7fc00000u)));
// return v11;
r.freeSymbolTypes.board.fields;
// { width: { name: 'board_width', lowered: 'float' },
//   height: { name: 'board_height', lowered: 'float' },
//   pixels: { name: 'board_pixels', lowered: 'highp usampler2D', count: 'board_pixels_count' } }
```

These decline for such a record, each with a message that names it: a store
to a cell of an array field or to a field, a store of the whole value, the
whole value as a result, an arm of an `If` or a local assigned in a loop
("a record of the type Raster as a value"), `Equal` of two such values,
another input spelled as the uniform of a field (`board_width`) or as the
count of an array field, and a named tuple with no array field (a vector,
"Records", "On GLSL", or a decline).

These decline on GLSL, each with a message that names it: a name whose value
is an array, a read with a range or a list as the index, a store, `AddTo` of
a cell, `Swap`, `ArrayFrom`, `ListFrom`, an array as a value (a result, an
arm of an `If`, a local assigned in a loop), an array in a record other than
such an input, a `vars`
entry for an array, another input spelled as the sampler or the count,
`storage: 'sampler2D'` on cells that are not bytes, a function called with
arrays in two kinds of texture, and the `complex` mode.

## Value kinds

A value of a value kind (a residue class, an element of a finite field, a
kind declared by a host with the `arithmetic` field of an operator
definition; `TYPE-SYSTEM.md`, "Value kinds and kind types") is not a number,
and the number lowerings compute a wrong value for it with no error: `c - c`
lowered to `0`, `c / c` to `1`. So every target declines it, except an
enclosure on `interval-js` (below). A kind declared by a host has no
compiled form.

The boundary uses the STRICT recognition: an expression that holds a kind
value for certain, or whose result type is a kind type for certain,
declines, with a message that names the kind type ("holds a residue class
(type 'residue')", "holds a value of the kind type 'gf8'"). An expression
that only MAY hold a kind value (a parameter typed `number | residue`, a
symbol of a signature that admits a kind) compiles as a number, as before.

The library kinds `measurement` and `quantity` have no compiled form, and
the library kind `enclosure` has one on the `interval-js` target only
(see "The enclosure on `interval-js`" below). So an expression with a
`Measurement` or a `Quantity` value, or with an `Enclosure` value on any
other target, declines with
the kind message ("holds a value of the kind type 'measurement'"). A
physical constant symbol (`SpeedOfLight`) is declared `value`, so the strict
recognition does not see its quantity: `x · SpeedOfLight` declines at the
`Quantity` call of its value, with the message "Could not compile
`Quantity`".

**The result.** `CompilationResult.valueKinds` lists the kind types whose
representation the code reads or makes: `['enclosure']` on `interval-js`,
absent otherwise. Such code is not `shippable`, and cannot be stored and
loaded again (see "Running stored JavaScript" and "The limits kept from
phase 1" below).

**Limits.**

- An expression that holds a COLLECTION of kind values (`L + L` with
  `L: list<gf8>`, a list literal of kind values) declines on every target:
  the entry check of a kind describes one value.
- On `interval-js`, the only kind with a compiled form is the enclosure; the
  runner checks the inputs of that kind (below). A residue class, a
  measurement and a quantity decline on every target.
- A kind is never compiled through the number rules.

The design is `docs/plans/2026-10-26-value-kinds.md`, section 4.8.

### The enclosure on `interval-js`

`Enclosure(lo, hi)`, an interval that holds one real (`TYPE-SYSTEM.md`,
"Enclosures"), is the one library kind with a compiled form, on the target
`interval-js` only: the interval mode of the IR pipeline lowers it
(`compilation/ir/lower-enclosure.ts`; `compilation/ir/README.md`, "The
interval mode", "Enclosures"). Every other target declines with the kind
message. The design is section 4.9.2 of
`docs/plans/2026-10-26-value-kinds.md`, "Compilation".

**The representation.** An enclosure is the `{ lo, hi }` interval of the
`_IA` runtime
(`freeSymbolTypes.x` is `{ type: 'enclosure', lowered: 'interval',
provenance: 'declared' }`). A literal `Enclosure(a, b)` with endpoints that
are number literals or exact constants lowers to a record whose endpoints
are converted to doubles OUTWARD (`lo` down, `hi` up), the conversion of
the interpreter under `.N()`; when the canonical order of the endpoints was
not decided (`Enclosure(Sin(10^600), 0)`) the record is
`{ lo: min, hi: max }` of the converted endpoints, never reversed. A number
operand beside an enclosure is a point: `_IA.point(c)` when `c` is a
double, else the record of its outward conversion (`0.1` is
`{ lo: 0.09999999999999999, hi: 0.1 }`). A complex literal and an endpoint
with a free variable decline.

**One kernel for each form.** The lowering emits, operation by operation, the
`_IA` call that the `.N()` route of the interpreter makes for the same form
(`enclosure-arithmetic.ts`), so the compiled code and `.N()` give the same
doubles: `add`/`mul` folds, `div`, `sub`, `negate`; for a power, one kernel
for each exponent form (`square` for `2`, `sqrt` for `1/2`, `pow` for
another integer, `powRational` for a rational with an odd denominator,
`powRealBranch` or `pow` for a float exponent by the target's selection
rule, `exp` for the base `e`, `powInterval` for an exponent that is not a
point, only when the base is provably positive); a negative integer power
as `1 / x^|n|`; the step of `Round`/`Floor`/`Ceil`/`Truncate` as
`round(x / k) · k` (an exact step `1/m` or `m` through the point `m`);
`Log(x)` with `log10`, `Log(x, 2)` with `log2`,
another base with `div(ln x, ln b)`; `mod`, `hypot`, `atan2`; the unary
functions of the `apply` table through `ENCLOSURE_UNARY_KERNELS`. Three
run-time helpers of `IntervalArithmetic` (`interval/util.ts`) connect the
library's results to the interpreter's rules:

- `_IA.enclose(r)` wraps every ARITHMETIC result. It removes the metadata
  (`partial`, and `singular` with a value, give the value; `singular` with
  no value and `entire` give the whole line), because the interpreter's
  enclosure has no such marker: `Sqrt(x) < 3` run with `x: [-1, 4]` is
  `'true'`, as the interpreter's `Enclosure(0, 2) < 3` is. It answers
  `empty` (the indeterminate value) for `empty`, for a `NaN` endpoint and
  for an infinite singleton (`[+∞, +∞]` holds no real).
- `_IA.stripEnclosure(r)` is the metadata part only. The comparisons read
  their operands through it, and the extrema (`Max`, `Min`, `Clamp`,
  `ElementMax`, `ElementMin`, through `_IA.max`, `_IA.min`, `_IA.clamp`)
  wrap their result in it. It keeps an infinite singleton (`x < y` run with
  `y: Infinity` is `'true'`, and `Max(x, y)` is `[+∞, +∞]`) and the
  `empty` result, and an interval with a `NaN` endpoint (the numeric
  absence marker) as it is.
- `_IA.finiteOperand(v)` takes each operand of an arithmetic operation
  BEFORE the kernel, and answers `empty` for an infinite singleton: the
  kernels would answer `[0, +∞]` for `[0, 1] · [+∞, +∞]` and `[0, 0]` for
  `[1, 2] / [+∞, +∞]`, where the interpreter answers the indeterminate
  value. So `x + y`, `x · y` and `x / y` run with `y: Infinity` give `empty`.

**A possible enclosure.** On this target only, an operand whose type has
an `enclosure` arm (`real | enclosure`, the value of `If(t > 0, x, 0)` with
`x: enclosure`) is lowered as a certain one, and a free symbol with such a
type is an interval input with its entry check. A number is a point
interval on this target, so the code of the kind is valid for it. The
heads that hold, pass or choose a value (`If`, `Which`, `Block`, `Loop`,
`List`, `Tuple`) are lowered as for an interval. So `Factorial(y)` with `y: real | enclosure` declines, as the
interpreter leaves `Factorial` of an enclosure unevaluated.

**The entry check of the interval runner.** For each free symbol whose type
has an `enclosure` arm, `run()` checks the host value BEFORE it
converts the inputs, and OUTSIDE the `try` whose `catch` answers `entire`,
so a refused value throws. The entry check admits a record `{ lo, hi }`
of two numbers with `lo <= hi`, `±Infinity` allowed but not the same
infinity twice, no `NaN`; or a finite number. A UNION input is checked by
arm: a record by the entry check, a number by the numeric arms
(`NaN` admitted when an arm admits `nan` or `missing`, `±Infinity` when an
arm admits an infinity), so `y: number | enclosure` admits `Infinity` and
`y: enclosure | nan` admits `NaN`. `broadcast()` and `broadcastAsync()`,
which call the compiled body without the `run()` wrapper, check every cell
BEFORE the loop (outside the per-cell `try`): a cell whose two bounds are
the same value is read as that number when the type has a numeric arm, any
other cell by the entry check. One refused cell throws, or rejects the
promise, for the whole call. Every other input keeps the pass-through of
the runner, including a `NaN` input. (A `real | missing` input cannot be
declared since 2026-11-02.)

**No interpreter fallback.** A decline of an expression with an input
whose type has an `enclosure` arm, or whose result type has one, THROWS on
`interval-js`, also with `compile(…, { fallback: true })`. The fallback of
this target collapses each `{ lo, hi }` input to its midpoint
(`collapseIntervalInput()`), which would give a number to a symbol typed
`enclosure`, and reads a scalar result through `.N().re`, which is `NaN`
for an enclosure. `Measurement`, `Quantity` and the `javascript` target keep
the fallback.

**The declines.** The heads of the kind are an allow-list that fails
closed: a node with an operand or a result that may be an enclosure
declines with the kind message when its head is not in the list, and
where the interpreter leaves the call unevaluated: an operator that is not in the `apply` table (`Factorial`),
`Gamma(s, x)` with two operands, `Log` with an enclosure base, `Round`
with an enclosure step, `Mod` with a divisor that is not a point, a power
with a base that is not provably positive and an exponent that is not a
point (`(-2)^Enclosure(1, 2)`), and an integer exponent that is not a safe
integer. `Mean`, `Sum`, `Product`, `Integrate` and `NIntegrate` decline
too when an operand reads an enclosure: the library has no kernel for them,
and the mode's loop would add the terms by the rules of a real. So does a
call of a user function or of a host's `compile` handler with an argument
that may be an enclosure: its body would be lowered by the rules of a real
(`f(t) = t^{-2}` at `x: [-1, 1]` would be `singular`, where `.N()` gives
`Enclosure(1, +oo)`).

**Accepted differences between the interpreter and the compiled code.**

1. **The identity shortcut of the six comparisons.** The interpreter
   decides a comparison of two identical operands before any hook:
   `c = c` and `c <= c` are `True`, `c < c` and `c != c` are `False`. The
   compiled code has no identity information, so `_IA.equal(c, c)` and
   `_IA.lessEqual(c, c)` are `'maybe'` for an enclosure that is not a
   point.
2. **Doubles, not the working precision.** The interpreter compares two
   points exactly at its working precision; the compiled comparisons compare
   doubles exactly, as the `javascript` target does for numbers. Elsewhere the
   compiled answer is the target's three-valued one: `'maybe'` where the
   interpreter stays unevaluated, `'true'` for the touching `LessEqual`
   that the interpreter answers `True` too.
3. **An angular mode other than radians.** The compiled code multiplies
   the operand of a direct trigonometric function by the outward interval
   of the exact factor (`π/180` in degrees), so the result contains the
   true value; the `.N()` route multiplies each endpoint exactly and
   converts the product once. The endpoints of the two routes may differ
   by the rounding of the factor (`Sin(x)` at `x: [30, 30]` in degrees is
   `[0.4999999999999998, 0.5000000000000002]` compiled and
   `[0.4999999999999999, 0.5000000000000001]` under `.N()`). The result of
   an inverse function is multiplied by the same interval on both
   routes.
4. **A non-integer point exponent with a negative base at run time.** An
   exponent that is a free symbol of a number type (`x^n` with
   `n: integer`) lowers to `_IA.powInterval`, whose run-time point shortcut
   covers an integer and, for a negative point base, answers the symmetric
   hull over an exponent interval. At a non-integer point exponent with a
   negative base (`n: 0.5`, `x: [-8, -8]`) it answers `empty`, where the
   interpreter, which sees the value, uses the real branch.

**The limits kept from phase 1.**

- Code that reads or makes an enclosure (`valueKinds: ['enclosure']`)
  cannot be loaded again from its stored form: the loaders of
  `createIntervalRuntime()` (`load()`, `loadBroadcast()`,
  `loadBroadcastSlice()`) refuse code that names a kind type, because the
  entry check is a function, which stored code cannot carry. The `run()`, `broadcast()` and
  `broadcastAsync()` of the result apply the checks and then run a copy
  without `valueKinds`. `shippable` is `false`, so the kernel pool is not
  used and `willUsePool()` answers `false`.
- An input typed `list<enclosure>` declines (the entry check describes
  one value).

Lifting these two limits needs a serializable entry check (ROADMAP
CE-507.12).
