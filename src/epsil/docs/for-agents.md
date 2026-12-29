---
title: Epsil for AI Agents
sidebar_label: For AI Agents
slug: /epsil/for-agents/
description: "A condensed, machine-verified reference for AI agents writing Epsil: core semantics, syntax, and a table of the ways Epsil differs from Python and JavaScript reflexes."
hide_title: true
date: Last Modified
---
# Epsil for AI Agents

A condensed reference for language models and coding agents writing Epsil.
Every code fence on this page is executed by the test suite and its `// ➔`
output verified — the examples cannot drift from the implementation. Epsil is
**experimental**: syntax and semantics may change between releases.

This card names the `epsil` command for each task: running a program, checking
it, looking up the library. When you have no shell, use what your host gives
you for the same task. The Epsil MCP server has the tools `evaluate`, `check`
and `doc`; a host that embeds Epsil can give its own tools; on the web, the
[Standard Library](/epsil/library/) page lists every function.

## What Epsil Is

Epsil is a programming language for scientific computing built on the Compute
Engine. It is **symbolic and exact by default**: `1/3` is the rational one
third, not `0.333…`, and `ln(2)` or `sqrt(2)` stay symbolic. Ask for a decimal
explicitly with `N(expr)`. A program is a sequence of statements (separated by
newlines or `;`); its result is the **value of the last statement**, so
produce the value you want as the final statement. `print(…)` writes to the
host console (the `evaluate` MCP tool returns those lines as `output`), and
evaluates to `nothing`. Runtime
problems (a `const` reassignment, a type mismatch) become ordinary
`Error(...)` **values**, not thrown exceptions; malformed source produces
**diagnostics** with source locations.

**Run it**: `npx epsil file.epsil`, `npx epsil --eval 'expr'`, stdin, or a REPL
(`npx epsil`). Diagnostics go to stderr; exit code 0 = success, 1 = error.
**Validate without evaluating**: `npx epsil check file.epsil --json` emits
structured diagnostics (positions, fix-its). **Look up the library**:
`npx epsil doc Mean`, or search by concept — `npx epsil doc "standard
deviation"`. Add `--diagnostics json` to a run for machine-readable runtime
diagnostics. Embed via `executeEpsil(ce, source)` from
`@cortex-js/compute-engine/epsil`. See [CLI](/epsil/cli/).

**Naming convention**: library operators are written in lowercase (`sin`,
`map`, `simplify`, `pi`) and also answer to their MathJSON names (`Sin`,
`Map`, `Simplify`, `Pi`). Your variables and functions are lowercase too and
shadow a library name by scope (`let sum = 0` makes `sum` a variable).
Operators with their own syntax have no lowercase spelling (`Add` is `+`,
`If` is `if`, `List` is `[…]`). Calling an unknown function is not an
error — the call stays symbolic (a warning diagnostic with a did-you-mean
suggestion fires when a close library name exists, e.g. `len` → `length`).

## Core Syntax

```epsil
let x = 5                 // mutable declaration
const tau = 6.28          // immutable; reassigning yields an Error value
x = x + 3                 // assignment: a bare `=` assigns only as a STATEMENT
f(x) = x^2                // function definition, math style
let square = x => x^2    // function literal ("=>" is its arrow)
cube : (x: number) -> number = x^3   // a named function-type annotation binds x
function g(n) {           // function definition, block style
  let t = n + 1           // blocks are lexically scoped
  t * 2                   // a block's value is its last expression
}
hold h(e) = head(e)       // hold: arguments arrive UNEVALUATED (h(x + 1) ➔ Add)
hold mySum(body, bind i, n) = sum(body, (i, 1, n))  // bind: a bound-variable slot; mySum(k^2, k, 3) ➔ 14
p(hold e, n) = [head(e), n]  // hold marker: only e is held, n is evaluated and type-checked; p(x + 1, 1 + 1) ➔ [Add, 2]
function op(a, b) commutative associative -> number { a + b }  // algebraic words in the specifier slot
/// A doc comment right before a definition is its description (About, hover)
let parity = "even" if x % 2 == 0 else "odd"  // conditional expression; if is also an expression: if c { a } else { b }
g(x) + f(2)
// ➔ 22
```

- **Comments**: `// line` and `/* block */`. NOT `#` (that starts a pragma).
- **Statements**: one per line, or separated by `;`. Two expressions on one
  line with no separator is a diagnostic. A line ending in an infix operator
  continues onto the next line, and so does a line that starts with `.` (a
  chain broken before its dots: `b.grow(2)` then `  .grow(3)`).
- **Whitespace rule**: an infix operator has spaces on both sides or neither
  (`a + b` or `a+b`; `a +b` is a diagnostic). Prefix `-x`/`!x` and postfix
  `n!` must touch their operand. An infix operator may touch a following
  prefix `-` or `!`: `10^-3` is `10 ^ -3`, `x=-1` is `x = -1`.
- **Types** (optional) use the Compute Engine type language:
  `let n: integer = 4`, `f(x: real) -> real = x^2`. Parameter types are
  enforced at call time.
- **Collections**: list `[1, 2, 3]`, set `set(1, 2, 3)`, tuple `(1, 2)`,
  dictionary `{one: 1, two: 2}`, empty dictionary `{}` (`{1, 2, 3}` is
  an error: write `set(1, 2, 3)`). In literals, `{color}` means `{color: color}`
  and `{[key]: value}` evaluates `key` to a string. Access dictionaries with `d["key"]`; identifier-shaped keys also
  have the shorthand `d.key`. Tuples index like lists (`p[1]` is the first
  component); a matrix (list of lists)
  indexes as `m[2, 1]` or `m[2][1]`.
- **Objects**: every value above is immutable. A type declared
  `object{…}` (`type Account = object{owner: string, balance: real}`, then
  `let a = Account(owner: "Ada", balance: 10)`) has fields that are
  assigned in place (`a.balance = a.balance + 5`, not `+=`); every name that
  holds the object sees the change, and `==` is identity. A field of a
  record cannot be assigned (`immutable-value-assignment`).
- **Spread**: in a call argument list, `...t` splices the elements of a
  **tuple** or of a finite **list** in as positional arguments (`f(...p)`,
  `max(...t)`, `g(1, ...p, ...q)`, `(...args) => g(...args)`); another
  value is an `incompatible-type` error. In a list literal, `...xs` splices
  a collection; a tuple is a `spread-tuple` error there.
- **Destructuring**: `let (q, r) = divmod(17, 5)` binds a tuple's components
  (`const` makes them constants; `_` skips a position; patterns nest). Tuples
  only, ≥ 2 elements, initializer required; a shape mismatch is an Error
  value. For conditional destructuring use `match`. The same pattern assigns
  to EXISTING bindings with `:=`, evaluating the right side once before it
  writes anything, so `(a, b) := (b, a)` swaps. In an assignment, a position
  can also be an element or a field: `(a[i], a[j]) := (a[j], a[i])`,
  `(p.x, p.y) := (p.y, p.x)`. The indexes are evaluated before the right side
  and before any write. A `let` pattern takes names only. It must be `:=` — a
  statement-leading `(a, b) = …` is a comparison, and is diagnosed.
- **Block in expression position**: `do { … }` (a bare `{ … }` in expression
  position is a dictionary, except after `=>` where it opens a block).
- **LaTeX islands**: `$\frac{1}{2}$` splices parsed LaTeX into the expression
  (available in the CLI and any host that injects a LaTeX parser).

**Operator precedence**, loosest → tightest: `:=` · `=>` · `??` (coalesce) ·
`|>` (pipe) · `->` (rewrite rule in a stage, key-value elsewhere) ·
`a if c else b` (conditional) · `or` · `and` · `not` ·
comparisons
`== != ~= !~= < <= > >= === in not in is is not` (chainable: `1 < 2 < 3`) · `..` (range) ·
`+ -` · `* / %` · unary `- !` · `^`/`**` (right-associative) · postfix `!`.
Calls `f(x)` and indexing `xs[i]` bind tightest of all. A bare `=` has no
fixed tier: it binds like `:=` when it assigns and like `==` when it compares.

## If You Know Python or JavaScript

Epsil deliberately diverges from these reflexes. **Wrong-by-instinct → what
actually happens → write instead:**

| Reflex | What happens in Epsil | Write instead |
|:--|:--|:--|
| `xs[0]` for first element | **Silently** yields `NaN` — indexing is **1-based** | `xs[1]`; negative indices work: `xs[-1]` is the last element |
| `7 // 2` floor division | **Silent wrong value**: `//` starts a comment, so this is just `7` | `floor(7 / 2)` |
| `7 / 2` integer division | Exact rational `7/2`, not `3` or `3.5` | `floor(7 / 2)` for `3`; `N(7 / 2)` for `3.5` |
| `range(1, 5)` excludes end | Inert call + did-you-mean; `Range(1, 5)` **includes** 5: `[1,2,3,4,5]` | `1..n` for 1…n inclusive (empty when `n < 1`) |
| `isSame(a, 1)` to compare values | Compares the name `a` as written. With `let a = 1` the answer is `false` and `epsil check` warns | `a === 1` for structural identity of values, `a == 1` for mathematical equality |
| `x = 5` at top level | Assigns — `=` assigns only as a whole statement with a name on the left | `x == 5` for the equation |
| `# comment` | Diagnostic (`#` introduces pragmas) | `// comment` or `/* … */` |
| `def f(x):` / `(x) => …` / `lambda x: …` | Parse diagnostics; `(x) -> …` is recovered with a did-you-mean-`=>` fixit | `f(x) = expr`, `x => expr`, or `function f(x) { … }` |
| `cond ? a : b` | Parse diagnostic | `a if cond else b`, or `if cond { a } else { b }` — both are expressions |
| `elif` | Parse diagnostic | `else if` |
| `return` | Reserved word, **not implemented** | A block's value is its last expression |
| `break` / `continue` | Work as expected inside a `while`/`for` body; the loop context resets at every function and function literal boundary | *(nothing to change)* |
| `print(x)` to give the result | Prints `x` to the host console; its value is `nothing` | End the program with `x`: the program's value is its **last statement** |
| `len(xs)` | Inert + did-you-mean | `length(xs)` |
| `s[0]` / `len(s)` on a string | Works — a string is a collection of its characters (grapheme clusters), 1-based | `s[1]`, `length(s)` |
| `"a" + "b"` | Error values inside an `Add` | `"{a} and {b}"` interpolation, or `join(a, b)` |
| `xs[2] = 9` | Works, as a rebinding: `xs = replaceAt(xs, 2, 9)`. Collections are immutable values, so another name that holds the old list keeps it | *(nothing to change)* |
| `d["k"] = 9` | Works, as a rebinding: `d = replaceAt(d, "k", 9)` adds the entry or replaces its value. Each write copies the dictionary | *(nothing to change)* |
| A buffer written in place (`bytearray`, a NumPy array) | A list is rebuilt at each element write | An array: `let a = arrayFrom(repeat(0, n), "integer<0..255>")`, then `a[i] = v` stores in place, and every name that holds `a` sees it. Not a collection: `sum(listFrom(a))` ([Arrays](/epsil/evaluation/#arrays)) |
| `and` / `or` / `not` | Work as in Python | `and`, `or`, `not` |
| `x**0.5` habits: `x^1/2` | Parses as `(x^1)/2` — precedence, not a root | `sqrt(x)` or `x^(1/2)` |
| `math.floor`, `np.mean` | No namespaces; the library needs no import | Everything is global: `floor`, `mean`, `sin`, … |
| `for` loop building a value | Loops are for **effect**; their value is `nothing` | Use a comprehension such as `[x^2 for x in xs]` or a pipeline |
| f-strings / template literals | Backtick is the verbatim-symbol quote; `${}` invalid | `"x is {x}"` works in any string |

Comfortable habits that **do** transfer: `**` is an accepted alias of `^`
(both right-associative, `2^3^2` → `512`); `%` is `Mod` with the sign
convention of Python (`-7 % 3` → `2`); `xs[-1]` is the last element; `0.1 +
0.2 == 0.3` is `True` (decimal arithmetic); chained comparisons `1 < 2 < 3`
work; `2 in [1, 2, 3]` works; lowercase `true`/`false` are accepted
(canonically `True`/`False`).

## Order of Preference

Prefer a library function, then broadcasting, then a pipeline or comprehension.
Before writing a loop, search the library with `epsil doc <keywords>` or
your host’s lookup. For example, `nthPrime`, `primeFactors`, `gcd`, `mandelbrot` and `julia` are library
functions, and a hand-written loop for one of them is longer and slower.

1. **A library function**: `gcd(1071, 462)`, `nthPrime(100)`,
   `count(xs, pred)`, `sum`, `mean`, `max`.
2. **Broadcasting**: arithmetic (`+ - * / ^`), the ordering comparisons
   (`< <= > >=`) and a library function whose parameters are numbers
   (`sqrt`, `sin`, `abs`, `floor`, `Mod`, `isPrime`, `nthPrime`, …) apply to
   each element of a list or a range, and give a list. A function you write
   does so only at a parameter declared `broadcastable<number>`: at
   `x: number`, a list is an `incompatible-type` error. An aggregate (`sum`, `max`, `length`,
   `gcd`) takes the whole list. When you are not sure that a function
   broadcasts, evaluate it on a short list.
3. **A pipeline**: `map(f, xs)` and `filter(xs, pred)` (note the argument
   order of each), `count`, `fold`, `reduce`, chained with `|>`. A pipe stage
   that is a function (a name or a one-parameter function literal) is used as
   its type says. A function that takes the list as one value is called with
   it (`xs |> sum`, `xs |> l => length(l)`, `xs |> (l: list) => …`). A
   function of one element is applied to each element: it filters when it
   returns a boolean (`xs |> x => x > 2`, `xs |> isPrime`) and maps otherwise
   (`xs |> x => x^2`, `xs |> _^2`). A parameter with no declared type that
   the body does not use as a collection is a parameter of one element. To
   say which one you mean, write a call stage: `xs |> map(f)`,
   `xs |> filter(f)`, or `xs |> f(_)` for the whole list. In an
   operator-written stage (`_^2`, `_ + 1`) `_` is the parameter of that
   function literal; in a call stage (`take(_, 10)`, `length(_)`) `_` is the whole piped
   value.
4. **A comprehension** for a formula with named indices or a condition.
   A list comprehension can be lazy. Limit an unbounded input before
   collecting it, as in `[n^2 for n in 1..oo] |> take(_, 5) |> listFrom`.
5. **A loop**, for an effect (a `print`, a write to an array) or for a state
   whose next value depends on the previous one and whose number of turns is
   not known in advance.

```epsil
(sqrt([1, 4, 9]) + 1, (1..5)^2, isPrime(1..6), Mod(1..6, 3) == 0)
// ➔ ([2,3,4], [1,4,9,16,25], [false,true,true,false,true,false], [false,false,true,false,false,true])
```

```epsil
(1..5 |> _^2 |> sum, [[1, 2], [3]] |> length(_))
// ➔ (55, 2)
```

Instead of this loop, which sums the first 100 primes:

```epsil
let total = 0
let found = 0
let n = 2
while found < 100 {
  if isPrime(n) {
    total = total + n
    found = found + 1
  }
  n = n + 1
}
total
// ➔ 24133
```

write the library function, broadcast over a range:

```epsil
nthPrime(1..100) |> sum
// ➔ 24133
```

More pairs:

| Instead of a loop that… | Write |
|:--|:--|
| builds the list of the squares of 1…10 | `(1..10)^2` |
| adds `1/k` for `k` from 1 to 10 | `sum(1 / (1..10))` |
| counts the primes `p ≤ 100` with `p % 4 == 1` | `count(1..100, p => isPrime(p) and Mod(p, 4) == 1)` |
| keeps the multiples of 3 up to 20 | `(1..20)[_ % 3 == 0]` |

```epsil
(sum(1 / (1..10)), count(1..100, p => isPrime(p) and Mod(p, 4) == 1))
// ➔ (7381/2520, 11)
```

## Verified Idioms

The [Style Guide](/epsil/style/) states each idiom with its reason; this
section is the short form.

Exactness and numeric approximation:

```epsil
let exact = 1/3 + 1/6      // stays the exact rational 1/2
let sym = sqrt(2) * sqrt(2) // symbolic radicals reduce exactly
"{exact}, {sym}, {N(pi, 10)}"
// ➔ "1/2, 2, 3.141592654"
```

`N(expr)` can round intermediate values. When the result depends on a rounding
function or a comparison, use `N(evaluate(expr))`: it computes exactly first,
and rounds only the result.

Functions, recursion (self-reference works in a one-step definition, with
any number of recursive calls — `fib(n-1) + fib(n-2)` is fine), and closures:

```epsil
fact(n) = 1 if n <= 1 else n * fact(n - 1)
makeAdder(k) = x => x + k     // closures capture lexically
let add10 = makeAdder(10)
add10(fact(5))
// ➔ 130
```

Use brackets to select elements and [pipelines](/epsil/pipelines/) to chain
steps. Parenthesize a range before indexing. The first `_` tests one input
at a time. The second squares each selected number.

```epsil
(1..10)[_ % 2 == 0] |> _^2
// ➔ [4, 16, 36, 64, 100]
```

A set tests a scalar for membership or filters a sequence. A tuple or a
nonempty dictionary of functions gives each function the whole result.

```epsil
[12, 250, 18, -4, 15] |> interval(0, 100) |> (min, mean, max)
// ➔ (12, 15, 18)
```

Each key in `by` describes one row. Reverse the ordering to sort descending
and keep ties in input order. In the last stage `_` is the sorted list.
Use `rows[["name", "score"]]` to keep several fields per row.

```epsil
let rows = [{name: "Bo", score: 5}, {name: "Ada", score: 9}, {name: "Cy", score: 9}]
rows |> reverse(by(_.score)) |> _["name"]
// ➔ ["Ada", "Cy", "Bo"]
```

A dictionary of prices looks up keys, as in
`["pear", "apple"] |> {pear: 2, apple: 3}`. A unit converts a quantity,
as in `2 feet |> inches`. Use `=>` for a function and `->` to rewrite a formula.

```epsil
x^2 + 1 |> x -> 3
// ➔ 10
```

In the final bracket of a mutable list or matrix, select distinct positions
to update together. A scalar fills the selection. A list must match its
shape. The swap reads both old values before writing either. Omit a bound
for a prefix or suffix and use `by` for a stride.

```epsil
let xs = [-2, 4, 1, -3]
xs[_ < 0] = 0
xs[[1, 2]] = xs[[2, 1]]
(xs, xs[-2..], xs[1..4 by 2])
// ➔ ([4, 0, 1, 0], [1, 0], [4, 1])
```

Use `reduce` when the next value depends on the running result.
Here each digit shifts the preceding digits one place to the left.

```epsil
[1, 2, 3, 4] |> reduce(_, (acc, digit) => 10 * acc + digit, 0)
// ➔ 1234
```

Use a loop when the next step depends on the previous one and the
number of steps is unknown. For example, the Collatz path of 6 ends
when it reaches 1. Spreading the path copies it at each step, which
is practical for a short path.

```epsil
let n = 6
let path = [n]
while n != 1 {
  n = n / 2 if n % 2 == 0 else 3 * n + 1
  path = [...path, n]
}
path
// ➔ [6, 3, 10, 5, 16, 8, 4, 2, 1]
```

Structural `match` (an expression; `_` is the wildcard; a bare name **binds**
— use `= expr` to pin a value, `:integer` to test a type and `in xs` to test membership):

```epsil
classify(n) = match n {
  0 => "zero"
  k if k > 0 => "positive"
  _ => "negative"
}
classify(-5)
// ➔ "negative"
```

Symbolic computation:

```epsil
let poly = simplify(2 + 3x^3 + 2x^2 + x^3 + 1)
let roots = solve(x^2 + x - 6 == 0, x)
let deriv = D(x^3 + x, x)
let area = integrate(sin(x), (x, 0, pi))
(poly, roots, deriv, area)
// ➔ (4x^3 + 2x^2 + 3, [2,-3], 3x^2 + 1, 2)
```

Lists, slices, and common operators (all indexing is 1-based):

```epsil
let xs = [10, 20, 30, 40]
(xs[1..2], first(xs), last(xs), sort([3, 1, 2]), indexOf(xs, 30))
// ➔ ([10,20], 10, 40, [1,2,3], 3)
```

Dictionaries (string keys; dot access is shorthand for identifier-shaped
keys):

```epsil
let d: dictionary<number> = {one: 1, two: 2}
(d.two, d["two"], isMissing(d.missing), Coalesce(d.missing, 0))
// ➔ (2, 2, true, 0)
```

An absent numeric field evaluates to `NaN`; an absent nonnumeric field remains
`missing`. `isMissing` recognizes both forms.

## Library Quick Roster

Verified operator names, so you don't have to guess. The complete index, by
category with signatures, is the [Standard Library](/epsil/library/) page;
search by concept with `epsil doc <keywords>`.

- **Numbers**: `abs`, `floor`, `ceil` (not `Ceiling`), `round`, `sqrt`,
  `max`, `min` (each takes a list or varargs), `Mod`, `gcd`, `lcm`,
  `isPrime`, `random(a..b)`.
- **Lists**: `length`, `first`, `last`, `rest`, `take`, `drop`, `reverse`,
  `sort` (optional comparator — see below), `indexOf`, `join`, `append`,
  `sum`, `mean`, `standardDeviation` (sample, n−1), `map`, `filter`,
  `count(xs)` / `count(xs, v)` / `count(xs, pred)`,
  `reduce(list, f, init)`, `a..b` inclusive and counting up,
  `Range(a, b, step)`.
- **Strings**: `characters`, `stringSplit(s)` (splits on whitespace by
  default), `String(x)`, `join(a, b)` to concatenate strings,
  `StringJoin(xs, sep?)` to join ONE list with an optional separator (a
  string subject is a type error, so `stringJoin("ab", "cd")` is refused —
  use `join` or `"{a}{b}"` to concatenate, and
  `stringJoin(characters(s), sep)` for the characters of `s`).
  Substring search is `rangeOf(s, needle)` (a span, or `missing`),
  `containsSequence`, `startsWith`, `endsWith` — `c in s` is *character*
  membership. Also `StringReplace(s, target, replacement, count?)`,
  `trim`/`trimStart`/`trimEnd`, `stringRepeat`, `padStart`/`padEnd`,
  `toUpperCase`/`toLowerCase`/`caseFold`, `stringCompare(a, b)` (`-1/0/1`,
  code-point order) and `NumberFrom(s, base?)`. `s[i]` is a character; every
  string operation, and a dictionary lookup `d[c]`, accepts a character as the
  one-character string (`toUpperCase(s[1])`, no `String(c)` needed).
- **Dictionaries**: `keys`, `values`.
- **Absence**: `missing` preserves a missing position; `nothing` is the value
  of an empty block, kept as an element like any other value; `isMissing`,
  `Coalesce`. A variable with no value yet: `let best: integer = missing`
  (with the type; `let best = missing` can hold only `missing`), then
  `isMissing(best)` or `best ?? 0`, not `best == missing`.
- **Symbolic**: `simplify`, `HoldValues(body)` (evaluate `body` with its
  assigned symbols kept symbolic), `solve(eq, x)` for a stored equation,
  `solve(x-evaluate(a), x)` for a stored coefficient, `D(expr, x)`,
  `derivative(f)`, `integrate`, `N`, `type`, `isError(x)` (true for an error
  value, or an expression carrying one).

Caution: `head` and `tail` exist but are **structural** operators
(`head([1,2,3])` is the *operator name* `"List"`, not the first element) —
for elements use `first`/`rest`. They read the argument as written:
`head(eqs[1])` is `At`. To inspect a value, store it first:
`let eq = eqs[1]`, then `head(eq)`.

```epsil
sort([3, 1, 4, 1, 5], (a, b) => a > b)
// ➔ [5,4,3,1,1]
```

## Watch Out For

- **Comparisons have no tolerance**: `==`, `<`, `<=`, `>`, `>=` and `!=`
  compare two numbers exactly, at the working precision, so `1e-11 > 1e-12`
  is `true` and `sqrt(3.5) * sqrt(3.5) == 3.5` is `false`. Compare two
  computed values with `a ~= b` (`≈`), whose negation is `a !~= b` (`≉`): the
  difference is at most `1e-10`, an absolute tolerance. It also compares two
  lists or matrices as a whole. For another tolerance, write
  `abs(a - b) <= eps`.
- **`a..b` counts up, `Range(a, b)` counts toward `b`**: `1..n` is empty when
  `n` is 0, so `for k in 1..n { … }` then runs zero times. The call
  `Range(1, n)` with no step is `[1, 0]` when `n` is 0. To count down, write
  the step: `Range(5, 1, -1)`.
- **Laziness**: `Range`, `map`, `filter`, `take`, `drop`, `join` are
  generators — they enumerate when materialized (indexed, aggregated, or
  iterated), and a deferred mapping function reads variables **at
  materialization time**. Collection *literals* snapshot their element values
  immediately (`(take(xs, 3), 1)` holds the list of the three elements), and
  so does an **assignment**: `let ys = filter(xs, p)` and
  `xs = filter(xs, p)` store the list of the elements when the generator is
  finite and reads a variable. A generator with no last element
  (`filter(1..oo, p)`) stays lazy when it is assigned: a variable operand
  gives its value at the assignment, and the inline function reads its
  variables when an element is computed. List a finite part with `listFrom`
  to keep the elements of that time. The **value of a program** (its last
  statement) is listed too when it is a finite generator:
  `map(u => u + 1, [5, 6])` gives the list `[6, 7]`, in the text, the
  MathJSON and the LaTeX of the value. A range stays a range.
- **Console output.** `print` shows the first 100 elements of each list or
  range, including nested lists, with `...` if more follow. `listFrom` does
  not bypass that limit.
- **The final CLI value is the engine's textual form, with Epsil symbols**: a string
  prints in quotes (`"florb"`), a boolean as `true`/`false`, the absence
  markers as `nothing`/`missing`, and a symbol unquoted (`a1`). A value that
  is still a lazy collection (a `Range`, a generator with no last element)
  preview-elides above 10 elements (`[1,2,3,4,5,...,26,27,28,29,30]`,
  `[2,4,6,8,10,...]`); the value is complete — the CLI's `--json` output
  materializes the full elements (up to 10,000). Literals print in full,
  and so does a finite `map`/`filter` result that is the value of the
  program, because that value is a list.
- **Arguments are evaluated before a call** — `f(a + 1)` receives the value
  — except for a `hold` function (`hold f(e) = …`), which receives the
  expression as written and evaluates it wherever the body reads it
  (call-by-name: `hold twice(e) = e + e` evaluates `e` twice; `let v = e`
  once). The prefix holds every parameter; a `hold` marker on a parameter
  (`f(hold e, n) = …`) holds only that one, and the other arguments are
  evaluated and type-checked as in an ordinary function.
- **A single name supplies a stored formula** to `D`, `integrate`, `limit`,
  `series`, `jacobianMatrix`, `solve` and `nSolve`. Ordinary parameters also
  supply their arguments inside compound formulas. Other coefficients stay
  symbolic unless wrapped in `evaluate`. The bound variable keeps its name.
  For a quotation, use `ReleaseHold(expr)`
  to insert the formula without evaluating its contents.
  A loop variable is a name too. To read the symbol it holds, write
  `[polynomialDegree(x^3 * y, Evaluate(v)) for v in [x, y]]` for `[3, 1]`.
  With bare `v` the result is `[0, 0]`.
  A sum or a product binds its index only in the written expression.
- **Interpolating a collection broadcasts**: `"{expr}"` with a list-valued
  `expr` maps the string over the elements, yielding a *list of strings*
  (`"n = {[1, 2]}"` → `["n = 1", "n = 2"]`), not one string containing the
  list. Interpolate scalars only.
- **Only the last statement's value is returned.** An error value in an
  earlier statement also emits a `runtime-error` diagnostic so it can't vanish
  silently.
- **Boolean inference is sticky**: using a bare undeclared symbol as a
  boolean operand (`and`/`or`/`not`) types it `boolean` for the engine's
  lifetime; a later numeric use of the same symbol errors.
- **`3!^2` is a diagnostic** — the lexer reads `!^` as one operator token.
  Space it: `3! ^ 2`.
- **`match` binds bare names**: `match x { Pi => … }` does not compare with π
  — it binds a new variable named `pi`. Pin values with `=`, as in
  `match x { = Pi => … }`.
- **A program cannot redefine an operator**: `function Add(a, b)` defines a
  function that only the written call `Add(…)` reaches, and `+` stays the
  library operator. For a type of your own, define functions with ordinary
  names, such as `add` and `scale`
  ([Operators and types of your own](/epsil/operators/#overloading)).
- **The dot calls protocol functions only**: `c.area()` is `area(c)` when
  `area` is a `protocol` function the type of `c` conforms to. A library
  function is not reached that way — `xs.Sort()` is the error
  `dot-call-not-a-protocol-function`; write `sort(xs)` or `xs |> sort`.

For the full reference start at [Epsil](/epsil/), the complete grammar in
[Syntax](/epsil/syntax/), and ~70 more verified programs in
[Examples](/epsil/examples/).
