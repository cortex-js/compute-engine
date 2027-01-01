# The slice compiler

The compiler of `compile()`: a table-driven compiler with an SSA representation
and thin printers for JavaScript, GLSL ES 3.00 and interval JavaScript ("The
interval mode"). `compile()` uses it on every built-in target ("Options and
results" below). The entry is
`compileSlice(expr, { target, passes, extend, iterationBudget })` in `index.ts`;
it returns the code and its `warnings`. Anything out of scope throws a `Decline`
with the fields `node`, `head` and `cause`, also for a refusal of the target
profile. A failure of the verifier or of the effect-trace check is a
`SliceInternalError`: a defect of the compiler, not a decline. The program is
verified after the passes. The checks of the lowering and of each pass (a
verification after the lowering and after each pass, and the effect-trace check
of each pass) run only when they are on: `setPassChecks(true)` (`verify.ts`), or
the environment variable `CE_IR_CHECKS=1` when the module loads. The Jest setup
(`test/jest-config.ts`) sets the variable, so the test suite runs them; the
library does not, because they take about 40% of the time of a compile of a long
list literal.

## Layers

| File                           | Does                                                                                              | Does not                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `operators.ts`                 | One row per operator (arity, signatures, effect, fold); region rows                               | Name a target                            |
| `lower.ts`                     | The one walk: the head's binding, the constructs, scopes and arms                                 | Optimize; spell                          |
| `lower-assignments.ts`         | Assignments, updates and mutable list locals                                                      |                                          |
| `lower-lists.ts`               | List sources (an input, a `Range`, a build), reductions, `Max` and `Min`, the list operators      |                                          |
| `lower-calculus.ts`            | Integrals, quadrature and numerical derivatives                                                   |                                          |
| `lower-functions.ts`           | User functions by definition, signatures, the fixed point of their effects                        |                                          |
| `lower-matrices.ts`            | The matrix operators ("Matrices"): builds of the elements, or a kernel of the runtime             |                                          |
| `lower-data.ts`                | The operators of a data set ("Data"): the differences, quantiles, fits and bins                   |                                          |
| `lower-arrays.ts`              | The mutable arrays ("Arrays"): the cells, the store, `Swap`, `ArrayFrom`, the names that hold one |                                          |
| `lower-context.ts`             | The types the lowering files share; `Decline`                                                     |                                          |
| `capabilities.ts`              | What each target can do in each mode: the one record that the lowering tests                      |                                          |
| `ir.ts`                        | Types, instructions, functions, the builder, the def-use index                                    | Know a target                            |
| `effects.ts`                   | The effect of an instruction and of a function; the eligibility queries; trace                    |                                          |
| `verify.ts`                    | Definitions, dominance (of values and lengths), types from the tables, calls                      | Re-derive a type rule                    |
| `passes.ts`                    | `scalarize`, `fold`, `strength`, `hoist`, `inline`, `cse`, `invariants`, `dce`                    | Change the effect trace                  |
| `outline.ts`                   | The pool loops of `runAsync()`: their accumulators, worker programs, the functions that wait      | Change the program                       |
| `list-recursion.ts`            | The pass that makes a list-building recursion a loop ("Recursions that build a list")             | Read a source expression                 |
| `sampled.ts`                   | The parts that depend on no sampled input ("Sampled inputs")                                      | Change the program                       |
| `append.ts`, `prefix.ts`       | The lists of a loop that can keep one array ("Appends in a loop", "Fixed prefix updates")         | Change the program                       |
| `print.ts`                     | The shared statement printer and the inline policy                                                | Decide anything that depends on a target |
| `print-js.ts`, `print-glsl.ts` | A `Syntax`: spellings, types, statement forms; the stored code, `run()`                           | Analyse the program                      |
| `index.ts`                     | The target profiles and their one check (`admits()`); the frame warnings                          |                                          |

Every table (`OPERATORS`, `REGION_ROWS`, `REDUCTIONS`, `JS`, `GLSL`, `TARGETS`)
is frozen, and every cache lives in one `lower()` call: the emitted text is a
function of the expression, the options and the definitions it reads, and
nothing persists from one compilation to the next. A test adds rows, spellings
and helpers with the `extend` option.

The head decides first: a head bound to a user function (by its definition, not
its name) is a call, also when it is named `At` or `Sin`; a library head is
compiled only when `isLibraryLowering()` holds; anything else declines. A head
whose operator definition has a `compile` handler other than the standard
library's (`hasOwnLowering()`; a host that sets
`ce.lookupDefinition('At').operator.compile`, or a host operator of its own) is
lowered by that handler's answer (`handlerAnswer()`, called with the node's
operands, a `compile` callback and the context `{ language, typeOf }`,
`language` the name of the target: `'javascript'`, `'glsl'`,
`'interval-javascript'`), except on a control-flow head other than `Which`,
whose handler is ignored. `undefined` lowers the node as the library's; an
expression is lowered in place of the node, in its frames, and each node of it
that the handler created is lowered with no handler consulted: a node under the
operands of a node that a handler was asked about is authored (`authored`, which
canonicalization merging an operand into a new node does not lose), any other
node of an answer is created. The walk ends: created nodes never reach a
handler, and the operands are smaller than the node. Text, a call of the
callback, a throw (other than a cancellation, which propagates) and an answer
that holds the node itself decline. The callback gives `'0'`. No handler is
asked about a node of more than `MAX_FOLD_EXPANDED_NODES` nodes as a tree
(20,000), or about a node under one (`oversized()`): a handler can serialize its
operands, and a value that shares its nodes (a host's height map: 236,663 nodes,
2.5e10 as a tree) has a text of exponential length; such a node declines. A
handler is called once per node of a lowering (the `answers` of `lower()`, which
live in that call only). A user function of an inferred result (no stated
result, `inferredResult` of `signatureTypes()`) whose node of the value of its
body (the last statement of a `Block`) gets an expression from a handler has the
static type of that expression as its result (`answeredResult()`; CE-3046): the
engine types the body before the rewrite, and the code computes the answer.
`typeOf` of a call of such a function gives that result (`answeredCallType`),
except for a call whose argument can be a list at a parameter of no stated type
or at a `broadcastable` one (the call maps the list or binds it whole), for a
function with a rest parameter or the constructor of a declared record type, and
while the signature of the function is computed (a handler of its body that asks
about a recursive call, or about a call of a function whose signature this
computation reaches, sees the engine's type; with mutual recursion, which
handler sees it depends on the order of the lowering). `idOf()` keys a created
node apart, so that it shares no lowering with an authored node of its structure
that consults a handler. `facts()` reads the answer in place of the node (its
names, its loops; `answered`): a node with a handler that does not defer is not
in the slice, so a closed node above it is not evaluated as the library's, a
`Range` above it is not evaluated by the interpreter, and a `D` or an
`Integrate` over it declines (its closed form is computed with the library's
operator). `isLibrary()` is false for such a node, so `literalList()`, a `Range`
read as a list source and `speculatable()` lower it through `value()`; a node
whose handler defers is the library's everywhere. A definition made by
`ce.declare(name, { evaluate, compile }, { extend: true })` from a library
definition is a library head for this test (`isLibraryLowering()`, which also
accepts what `isLibraryOperator()` does) when `compile` is `'inherit'`, or a
handler: a handler that defers (`undefined`) gets the library's lowering, and a
handler gets the `compile` of the extended definition as `context.inherited`. A
patch that replaces `evaluate` and states no `compile` is not a library head: it
declines. `D` and the canonical folds read `isLibraryOperator()`, which does not
see the mark. The standard handler of `PointList` is not such a handler (the
identity of the function in the library table). A call of the library's
`Rational` of two exact integer literals, `q` not 0, in an expression that was
not made canonical (the `structural` form), is read as the exact number `p/q`
that the canonical form makes of it (`exactRational()`, `literalNumber()`,
CE-1499): as a literal, and where the walk reads an operand as a number (the
single quotient of a product: `Floor(Rational(1, 49)·x)` at 49 is 1, also
through a local declared with it; a literal exponent; a negative exponent's
divisor). No node is rebuilt, so each call keeps the definition it was boxed
with. `Rational` of other operands (`1.0`, which the canonical form divides as a
float), a user's `Rational` and one with a host handler decline. Then a
sub-expression that the slice would lower and that has no free name, no name
bound by the walk, no effectful operation and no loop is evaluated once with
`N()` and becomes a literal (`Mod(1, 1/10)` is exactly 0). A closed
`Totient(10)` is not folded, because `Totient` is not in the slice. A
sub-expression whose static type is `error` declines (`Sin(Tuple(w))` of a
vector `w`, `2·Tuple(L, L)`). A throw of `N()` means "not folded": the node is
lowered as written, except a `CancellationError`, which propagates. A row that
depends on an engine setting declines when the setting is not the default,
except the angular unit: under `'deg'`, `'grad'` or `'turn'` the lowering
multiplies each operand of a direct trigonometric row (`Sin`, `Cos`, `Tan`,
`Cot`, `Sec`, `Csc`, `Haversine`) by the radians of one unit, and the result of
an inverse row (`Arcsin`, ..., `Arctan2`, `Argument`, `Degrees`) by the units of
one radian, on both lanes and both targets, as the interpreter converts them
(`ANGLE_FACTORS`, the row field `angle`). Like every engine setting, the
compiled code holds the factor of the unit at the time of the compilation.

`closedValue()` gives a number only. A `Range` lowered as a list value (an
operand of an element-wise row, an argument, the value of a name, an element of
a `List`, the result) whose operands lower to constants (no input, local,
parameter or index; a name with a value is its value, a name of `vars` or
`symbolic` an input), and whose evaluation by the engine is a list of 1 to 4,096
finite real numbers, is the literal list of those numbers, as a `List` of them
would be (`Range(0, 1, 0.1)` is the 11 doubles of the interpreter,
`0.30000000000000004` included; integers on the integer lane): on JavaScript a
literal or, from 16 elements, a list computed once; on GLSL a constant array; in
the interval mode a list of point intervals. A `Range` that a consumer iterates
(`Length`, `Sum`, `Product`, `Max`, `Min`, `Map`, `Filter`, `Reduce`, a
`Comprehension` or a `Loop` clause) is read as a source, its count and the
arithmetic of its elements, with no list, as before; so is a `Range` of more
than 4,096 elements, of an empty list, with `constantFold: false`, and every
`Range` past 4,096 literal elements in the compilation (the elements of all the
literal ranges count). The operands are lowered once: a `Range` whose operands
have an effect or a write is not a literal. Two lists of different stated
lengths under an element-wise operation decline, also where a `Range` had a
length known at run time only before (`Add(Range(1, 3), Range(1, 4))` gave
`[2, 4, 6]`; the interpreter gives `incompatible-dimensions`). A list computed
once that is the result of the program is one array that every call shares
(results are read-only). At 4,096 elements the compilation takes 40 to 75 ms and
the text is 24 to 83 kB.

A root `Function` literal compiles to a function of positional parameters, then
the inputs object for its free names: `run(3, 4, { x: 1.5 })`.

A free name that has a value in the engine (a constant, or a variable) is that
value, lowered at compile time as a literal, only when the value is a number of
the engine (an integer, a rational, a radical such as `Sqrt(2)`, a complex), a
list of such numbers or a tuple of them (a point, `P = (2.64, 17)`, also written
`PointList(2.64, 17)`), or a colour constructor (`Rgb`, `Hsl`, `Hsv`, `Oklab`,
`Oklch`) of three real numbers and an optional alpha (`C = Hsv(270, 0.4, 0.95)`,
which is lowered as that application on the colour lane). The value is read from
the innermost binding of the name (`ce.lookupDefinition`), as the interpreter
reads a symbol that is not a call. Any other value of a name that is not the
library's is its expression, lowered where the name is read (`expression()` in
`lower.ts`): a list computed from constants (`R = Map(t ↦ 2t, Range(0, 100))`),
a list of inputs (`P = (x_1, x_2)`, whose names are inputs of the program),
exact constants (`k = (1, e^(2/5))`, enclosed in the interval mode), a colour of
channels that are not numbers. A mapped input (`vars`) gives the same value at
each read, so a direct read counts as an input in a stored expression
(`Builder.changes()`). The structural memo of `value()` lowers it once for the
reads in one region with the same bindings. It declines when the value reads the
name again (directly or through another name), when its lowering has an effect
such as a draw, when it writes a name, when its rank, a stated length or its
lane does not fit the declared type of the name, and when a name that it reads
(outside a function literal of the value that binds it) is a local, a parameter
or an index where the name is read (`R = (n, 2n)` read in `Sum(…, n, …)`: the
value reads the global `n`), or has another binding there than in the value with
a value in one of the two, since the names in a stored expression have bindings
of their own (an outer `a = 2` and `v := a + 1` give 3 in the interpreter under
a scope that declares `a = 10`). The check of the locals is conservative: a
lowering of an enclosing node reused from the memo (`At(R, 1)` read at the top
level, then in `Sum(At(R, 1) + n, n = 1..3)`) reads the value's own bindings,
the interpreter's, and is accepted. A value of a name of the library that is not
a number (`GoldenRatio`) declines. The program lists the name in `captures`
(`symbolDeps`), unless its binding is the library's. A name with a value read in
the body of a user function is that value, as at the entry, when the innermost
binding of the name is the definition that the occurrence in the body reads
(`resolvedValueDefinition()`): the interpreter reads the binding of the body,
which need not be the one of the name where the call is compiled, and such a
name declines (a function defined outside a scope that declares `a` again).
`compile()` runs a compilation in a scope where each name of the bodies it calls
has the binding of its occurrence (`compilationScope()`), so through `compile()`
that case compiles too, with the body's value; a direct `compileSlice()` in the
scope that declares the name again declines. A name with no value there (an
input, also one of `symbolic` or `inputs`) is an input of the program (see "User
functions"). `Pi` and `ExponentialE` decline when the innermost binding of the
name is not the library constant. A reassignment after the compilation does not
change the code, and the inputs object is not read for that name
(`ce.assign('v', 10)` makes `v + x` the code `10 + _.x`).

A local of a block that a root function value captures (CE-1954,
`capturedLocal()` of `lower.ts`). The value of
`do { let k = 2 * t; (x) => x + k }` is a function value that keeps the
activation of the run of the block (`captureNestedLocals()` of
`function-utils.ts`), and the engine has no binding of `k` outside that run. At
the entry of such a root, an occurrence of a local of a block (or of the body of
the function that made the value:
`function mk(a) { let k = 2 * a; (x) => x + k }`) is the value that the
activation holds for it, lowered as the value of a name of the engine is
(`captured()`), only when the text of the block writes the local once, by its
declaration (`blockLocalWrittenOnce()` of `effects-inference.ts`: no `Assign`,
`AddTo` or second declaration of the name at any depth of the block, so no later
statement and no other function value of the block changes it). The name is not
in `captures`: no host can watch it. A local that the block writes again, a
local with no value yet, a local that holds a mutable array and the variable of
a loop (`for d in [3, 6] { … }`) are inputs as before, so the root declines
unless the host gives the name in `inputs` or `symbolic`
(`isSymbolicCompileInput()` of `vars-inputs.ts`: the value of such a name is in
no definition, so the walk that hides the values of the inputs does not find it,
and the lowering asks by name). A variable of the activation that the root keeps
(`readsKeptActivation()`: a local of the block, the variable of a binder around
it) is never read as the name of the engine: with `let k = 6` around
`do { let k = 2; (x) => x + k }`, the code holds 2, and a `k` that the block
writes again declines; a user function of the body that reads the outer `k`
holds 6. A compilation made while the block runs reads the local as a name of
the engine, as before.

## The contracts

1. **Numbers.** On JavaScript a `real` is an `f64` and an `integer` is exact
   within 2^53; on GLSL a `real` is an `f32` and an `integer` exact within 2^24.
   No rewrite changes the operation of an integer computation (an integer `Mod`
   stays an integer `Mod`); a rewrite of a real computation keeps the value
   within the target's precision.
2. **Agreement.** There is no promise of identical bits across executions or
   compilations: two executions of the same program agree within 1e-12 relative
   on JavaScript, and within single-float precision on GLSL. (A test checks that
   the passes on and off give the same bits on JavaScript; that is a test, not a
   contract.)
3. **Order.** No order of execution is promised for pure operations. An
   operation that is not pure is evaluated exactly once per evaluation that the
   program asks for, in program order: the operands of an operation in canonical
   order, before it; an arm only when taken (also the operands of `And` and `Or`
   after one that decides, the pairs of a chain after a false one); a loop or
   build body once per index, in increasing order; the arguments of a call
   before it. The compiler does not reproduce the interpreter's order between
   operands.
4. **Determinism.** The emitted text is a function of the expression, the
   options and the definitions it reads.

`Power` is on the real lane, except the power of a scalar on the integer lane by
a literal integer exponent `>= 1` (`n^2` of an integer `n` is `integer<0..>`,
CE-1484; a base on the integer lane whose engine type is `number`, the local `c`
of `let c = n^2`, too): it is the product by squaring on the integer lane (`n^5`
is `(n·n)·(n·n)·n`), exact below 2^53 (2^24 on GLSL) as `Multiply`, and past it
under the rule below for an integer value of 2^53 or more. `n^m` stays real (a
rational at `m < 0`). On JavaScript the real power calls the engine's real-power
function (`realPow` of `javascript-runtime.ts`, through `_SYS.ir.pow`), which
the fold also uses: a negative base with a rational exponent of odd denominator
gives the interpreter's real root (`(-8)^(1/3)` is -2), also for a run-time
exponent. On GLSL it is `_gpu_ir_pow`: the exact product for an integer exponent
from 1 to 16, the sign of an integer exponent of a negative base, NaN for a
non-integer one and for a NaN operand (GLSL ES 3.00 leaves `pow()` undefined for
a negative base). A power of a base known `>= 0` (a constant, `Abs`, `Sqrt`, a
square, an input of a declared range at or above 0 (see "Declared ranges"
below), or a value that an enclosing `If` condition bounds below by a constant
`>= 0`) is the builtin `pow()`, exact to a few ulps, so an integer power is not
always the exact product (`10^3` is 999.99994). A real literal at or above 2^53
is a real. An integer value of 2^53 or more is a double and its low digits are
unspecified (`Mod(2^60 + n, 3)`; rule 3 of
`docs/plans/2026-11-12-js-route-course-correction.md`). A closed node keeps the
interpreter's value (`Mod(2^60 + 1, 3)` is 2). `IsPrime`, `Totient` and the
factor readers throw a `RangeError` for such an operand. On JavaScript (not the
bigint and interval modes) `Mod` and `Remainder` of a dividend whose static type
is an integer give NaN there (`dividends.ts`): at the end of the lowering,
`checkDividends()` gives each one the operation `safemod` or `saferemainder`,
which compares the magnitude of the dividend with 2^53 − 1 (`Mod(n!, 7)` at n =
25 is NaN; the interpreter gives 0, and the double has the remainder 6). A
dividend on the integer lane has the check too, but the lane is not necessary:
`n!`, `2^p` and a literal of 2^53 or more are integers on the real lane. A local
has the static type `number`, so `integerValues()` also finds the values that
the program computes from integers only (`let a = 2^60` in `(a + n) % 7`). After
the passes, `dropDividendChecks()` gives back `mod` or `remainder` where an
interval analysis bounds the dividend: a constant, the index of a loop or a
build, a length, an input of a declared range, and sums, products, quotients by
a constant, remainders, roundings and extrema of such values. A remainder that
the lowering makes itself (the index of `RotateLeft`) has no check. Then
`checkStoredRemainders()` gives a test (`arr.stored`, which throws for NaN) to
each store, in a channel of a `color` cell, of a value computed from a remainder
that kept its check: the typed array stores 0 for NaN. It follows the remainder
through operations, locals, branches, loops, calls, lists and regions, not
through a cell of an array or a field of an object. A store in another integer
cell has the test of `dropCellChecks()` (below). On GLSL `mod()` of a value
beyond 2^24 is the remainder of the float, unspecified. The remedy for the host
is the `bigint` mode.

A product with a rational constant `p/q` whose denominator is not a power of two
(the canonical form of `x/49`, `29k/50`) is `(p · factors) / q`: a
multiplication by the integer `p` (a negation for `-1`), then the operation
`div.q` by the integer `q`, so a quotient that is an integer in exact arithmetic
is that integer under `Floor`, `Ceil`, `Round`, `Truncate`, `Mod` or a
comparison (`Floor(x/49)` at 49 is 1; the product by the double of `1/49` gave
0). `p` and the sign multiply the scalar factors first, so a list is passed over
once for the product and once for the division. The constant can be a free name
that holds it (`r49 = 1/49`), lowered and captured as any name that holds a
number, or a local declared with a number literal that no `Assign` of its block
writes (`Block(Declare(q, real, 1/49), Floor(q·k))`); several such constants of
one product are one `p/q` when both stay safe integers. On JavaScript `div.q` is
the division, which IEEE rounds correctly; on GLSL, whose division need not be
(SwiftShader and ANGLE on Metal compute a division by a literal as the product
by the float of its reciprocal), it is the helper `_gpu_ir_quot`, which gives a
quotient that is an integer or a half of one exactly for a dividend below 2^23
in magnitude, where the test `m·q = 2a` is exact. A tuple dividend takes the
rule of `Divide` (`TUPLE_RULES`). A power of two as the denominator (an exact
test over the safe integers) keeps the product by the double `p/q`, which is
exact, and so do a complex factor and the `bigint` mode (a rational declines
there). The rule is the spelling of one product, with no analysis of where the
value is used: a sum of fractions that is an integer only in exact arithmetic
(`Floor(j/3 + n + 1/3)` at j = -46, n = -16) and a comparison at a zero of a
transcendental function (`0 < Sin(2π·s/P)` at s = 2, P = -2) can still give
another value than the interpreter.

The real functions (`Erf`, `Gamma`, `Root`, the inverse trigonometric and
hyperbolic functions, ...) are rows whose operation the JavaScript code calls by
name from `REAL_FUNCTIONS` (`_SYS.ir`), which the fold of the row calls too.
Each gives the interpreter's real value within the precision of a double (`Zeta`
below about -171 is a known limitation, `docs/COMPILATION-MODEL.md`); a pole is
±∞ and a value that is not real is NaN (`Root(-4, 2)`, `Arcsin(2)`). So are the
library's special functions and steps (`Heaviside`, `Remainder`, `Beta`, the
Bessel, Airy, elliptic, hypergeometric and zeta families, `LambertW`,
`Fibonacci`, `IsPrime`, `HarmonicNumber(n)` and `HarmonicNumber(n, r)`, the
generalized `Zeta(s, a)`, the upper incomplete `Gamma(s, z)`, `LogGamma`,
`Pochhammer`, the exponential integrals, ...): a pole where the interpreter
gives `~oo` is +∞ (`Digamma(0)`, `HarmonicNumber(-1)`). `Pochhammer(a, k)` and
`ExpIntegralE(n, x)` of a real order call kernels of
`numerics/special-functions.ts` (`pochhammer()`, `expIntegralE()`): the
interpreter computes `ExpIntegralE` in big decimals only, and its `Pochhammer`
at machine precision is the same `pochhammer()`. `ExpIntegralE(n, x)` is NaN for
`x < 0`. An order or a branch that the library types `integer` is on the integer
lane: `BesselJ(ν, x)` of a real `ν` declines (the kernels are real for an
integer order only). A head of two forms has a row per arity (`AGM(x)` and
`AGM(a, b)`, `EllipticE(m)` and `EllipticE(φ, m)`; `rowOfHead()` takes the count
of operands). A row whose value of real operands can be complex
(`CosIntegral(-1)`, `EllipticK(2)`) has `leaves`: in `mode: 'complex'` it takes
its complex signature, the interpreter's continued kernel (`InverseHaversine`,
`EllipticK`, `EllipticE(m)`, `Hypergeometric2F1`, `HurwitzZeta`, `LerchPhi`,
`PolyLog`, `LambertW(x)`, `Gamma(s, z)`, `LogGamma`), and the others decline
(`CosIntegral`, `CoshIntegral`, `ExpIntegralE`). `Log(x, 10)` is the row `Log`,
a real `Log(x, 2)` the operation `log2` (both exact at a power of the base, as
the interpreter: `Floor(Log(1000, 10))` is 3), and `Log(x, b)` of another base
`Ln(x) / Ln(b)`. On GLSL the inverse trigonometric and hyperbolic functions and
the logarithms write NaN outside their domain, and `tanh` (also in `Coth`) is ±1
for |x| > 20; `sqrt`, a division and `mod` are the bare GLSL operations, whose
result outside the domain is the driver's (no NaN-safe helper is carried over: a
user decision; Tycho's render audit showed no picture change). The domains: `Ln`
and `Log` (`log`, `log2`) of an operand `<= 0` (the interpreter gives a complex
value, or `-∞` at 0), `Arcsin` and `Arccos` outside [-1, 1], `Arcosh` below 1,
`Artanh` outside (-1, 1) (also at ±1, where the interpreter gives ±∞);
`Arctan2(y, x)` is `atan(y, x)`, and 0 at (0, 0) as in the interpreter.
`Root(x, n)` is the helper `_gpu_ir_root`: 0 at x = 0 for a positive index, the
real root of a negative radicand for an odd integer index (`Root(-8, 3)` is -2),
NaN for another index of a negative radicand, where JavaScript gives the real
root of an odd denominator (`Root(-8, 2.5)` is 2.297...), as for `pow`.
`Factorial` of an integer is the helper `_gpu_ir_factorial` (a loop of 33
passes, +∞ for a negative operand and over 34); of a real it is
`_gpu_ir_gamma(x + 1)`. The special functions with a GLSL form (`Erf`, `Gamma`,
`GammaLn`, `Zeta`, `Beta`, `Digamma`, `Trigamma`, `ErfInv`, `BesselJ` of an
integer order, the inverse reciprocal trigonometric and hyperbolic functions,
`Haversine`, ...) are helpers `_gpu_ir_*` ported from the earlier GPU target,
within single-float precision of the interpreter. `LogGamma` of a real
(`_gpu_ir_loggamma`) and `Pochhammer` (`_gpu_ir_pochhammer`) are helpers over
`_gpu_ir_gammaln` and `_gpu_ir_gamma`; where an argument of Γ is 33 or more in
size, `Pochhammer` is the exponential of a difference of two `_gpu_ir_gammaln`,
with a relative error of about 1e-7 times the larger logarithm. The exponential
integrals (`SinIntegral`, `CosIntegral`, `ExpIntegralEi`, `LogIntegral`,
`SinhIntegral`, `CoshIntegral`, `ExpIntegralE`) have no GLSL form and decline.
The helpers' reflections and phases use `_gpu_ir_sincospi` and `_gpu_ir_log1p`,
since a renderer's `sin`, `cos` and `log` near 1 can be wrong by 1e-4
(SwiftShader). For orders −2 through −5 and x > 0, `_gpu_ir_negative_polygamma`
integrates ln Γ reflections and phases use `_gpu_ir_sincospi` and
`_gpu_ir_log1p`, since a renderer's `sin`, `cos` and `log` near 1 can be wrong
by 1e-4 (SwiftShader). For orders −2 through −5 and x > 0,
`_gpu_ir_negative_polygamma` integrates ln Γ from zero with a 16-point
Gauss–Legendre rule. A float32 model over 0.1 ≤ x < 10⁹ gave a maximum observed
relative error of 2.3 × 10⁻⁶ for representable results. `PolyGamma` of other
integer orders, `HurwitzZeta`, `Zeta(s, a)` (Wolfram's generalized zeta; on
JavaScript `zetaGeneralized()`), `LerchPhi` and `PolyLog` of real operands are
the earlier GPU target's helpers (`glsl-zeta-helpers.ts`, with their methods and
measured accuracy in its source at 384222963), NaN where the value is complex
and where their terms cancel or their error estimates exceed 3e-5 of the value:
`PolyGamma(2, -0.5)` (the terms of both signs at a negative half-integer for an
even order), `LerchPhi(-1, -1, 0.5)` (next to a zero), and an order of
`PolyGamma` above 24. `HurwitzZeta(s, a)` of a negative `a` is NaN where its
terms of both signs cancel (`HurwitzZeta(25, -1.5)`, 1.1e-10 from terms of
2^25). `HarmonicNumber(n)` is `_gpu_ir_harmonic`: ψ(n + 1) + γ, its Taylor
series below |n| = 0.1, and below -1 the reflection H(n) = H(-n - 1) - π
cot(πn). `HarmonicNumber(n, r)` is `_gpu_ir_harmonic2`: the sum of an integer n
up to 256; from -256.5 to 256.5 (to 1/2 for r >= 2) the recurrence to n' in
[-1/2, 1/2) and the binomial series of H(n') (`_gpu_ir_harmonic_series`, ζ(r) -
ζ(r, 1 + n') less its cancelling term ζ(r)); else ζ(r) - ζ(r, n + 1). At r = +∞,
`HarmonicNumber(n, r)` is 1 for n > 0 and -∞ for -1 < n < 0. Both are NaN where
the value is complex (n < -1 and an r that is not an integer, also where the
interpreter drops an imaginary part below its tolerance,
`HarmonicNumber(-1.2, -19.5)`) and where their error estimates exceed 3e-5 of
the value: next to the zero of H(n) in each interval (-k - 1, -k), k >= 1, where
|H(n)| is below about 0.8% of |H(-n - 1)| + |π cot πn|
(`HarmonicNumber(-24.78)`; 12 of 2,117 points from -30 to -1 in steps of
0.0137); r next to 1 for |n| > 256 (`HarmonicNumber(300, 1.001)`, where each ζ
is about 1/(r - 1)); the recurrence of a large r below -1
(`HarmonicNumber(-2.5, 25)`), and below -256.5 an odd r >= 7 at a half-integer
n, where the terms ±(1/2)^-r of ζ(r, n + 1) cancel
(`HarmonicNumber(-300.5, 7)`); an even r <= -2 next to n = -1/2, where the value
is 0 or small (`HarmonicNumber(0.5, -10)` is 2^-10); r < -24.5 for an n that is
not an integer from 1 to 256; n below -10^6 for an r other than 1; and where the
value overflows a single float (`HarmonicNumber(1195.5, -13.9)`). The others
decline on GLSL. `GCD` of integers (`GCD(Round(a), Round(b))`) is `_gpu_ir_gcd`
on `int`s. `GCD` and `LCM` of reals are `_gpu_ir_rgcd` and `_gpu_ir_rlcm`, the
interpreter's `realGcd` and `realLcm`: of two operands that hold integers, the
loop on `int`s (NaN when one is 2^31 or more); of other operands, the remainders
down to 1e-6 of the larger operand, in single floats. Operands with no common
divisor above that bound give a remainder of that size, which can be another one
than the interpreter's (`docs/COMPILATION-MODEL.md`, "Known limitations").
`Hypot` is `length(vec2(x, y))`; `Arsinh` is `sign(x)·asinh(|x|)` (the builtin
is wrong for a large negative argument); `Sinh`, `Cosh`, `Tanh`, `Arctan` and
the reciprocal rows (`Sec`, `Csc`, `Coth`, `Sech`, `Csch`) are builtins or their
reciprocals. `FresnelC` and `FresnelS` are the helpers `_gpu_ir_fresnelc` and
`_gpu_ir_fresnels`: the rational approximations of the JavaScript kernels, each
table a `float[12]` padded with zeros (GLSL converts no array size), the phase
πx²/2 reduced mod 2π from x = n + r, and its sine and cosine Taylor polynomials
(a renderer's `sin` can be wrong by 1e-5); ±1/2 from |x| = 10^7. `Sinc` is its
Taylor polynomial of degree 8 below |x| = 0.5 (error 2e-11), and `sin(x) / x`
above. The other real functions (`Erf`, `Gamma`, `Zeta`, `Arccot`, `Arcsec`,
...) decline there.

On GLSL, `Zeta`, `HurwitzZeta`, `PolyGamma` (an integer order), `Gamma`,
`PolyLog` and `LerchPhi` of a complex operand are the helpers of
`glsl-complex-special-helpers.ts` (CE-1600; its header gives the methods and
their regions), and the real helper on the real axis where it has a value. The
Euler-Maclaurin sums are exact to about 1e-5 of the sizes of their terms, not of
the value (`docs/COMPILATION-MODEL.md`, known limitations). `PolyLog` and
`LerchPhi` keep the sizes of their terms and give NaN where those pass 100 times
the value, and NaN in the regions that no method covers (`LerchPhi` past the
unit circle for `a != 1`).

`Mod` on JavaScript is `floorMod()` (the remainder with the sign of the
divisor). For a divisor of 1 it computes `x - floor(x)`, the same double with no
`%`: the remainder of a large operand is slow, and `Mod(10^4·sin(…), 1)` is the
hash of Tycho's noise documents (`neyret/cucxkogo6q` #4: 620 ns a call to 250
ns). A zero has no sign there (`Mod(-3, 1)` is 0, as the interpreter gives,
where the remainder gave -0), and the fold of the row is the same function, so a
constant `Mod(c, 1)` of a negative integer `c` prints `0` where it printed `-0`.

`Boole(b)` is the row `boole`, 1 or 0 on the integer lane (`b ? 1 : 0`; on GLSL
`1.0` or `0.0`, in the bigint mode `1n` or `0n`), and threads over a list of
booleans as the interpreter's. `KroneckerDelta(a, b)` of two scalars is
`Boole(Equal(a, b))` and `KroneckerDelta(n)` is `Boole(Equal(n, 0))`: the
interpreter's 1 for the same value and 0 for a difference that is a nonzero
constant. A list operand (which the interpreter does not thread) and three
operands or more decline; the interval mode has no spelling of `boole`.

Inputs: a union whose every member is a real type (ranged or not), `nan` or an
infinity (`nan | real | signed_infinity`) is a real, also as the element of a
list: a double holds each of its values (a `NaN` or infinite value gives an
unspecified result). A union of one type and `nan` members has the lane of that
type (`integer | nan` is an integer, also in the `bigint` mode; `nan | number`
is a wide input, `complex | nan` a complex one). The same rule types the
parameters and the result of a user function, where a `missing` member is also
removed (`missing | rational` is a real): where the interpreter gives `Missing`,
the compiled code gives NaN. An input of the entry whose type is `unknown` or
`any` (no declaration, no entry of `inputs`, no type from its occurrences) is
refused, in every mode and on every target (`javascript`, `glsl`,
`interval-js`). `lower()` notes each name that it reads as an input of the
compilation (of the entry, lifted into a body, or a `vars` name), and those that
an occurrence or a declaration types (an occurrence takes the type of its
binding unit). A lowering that completes with a name that no occurrence types
throws an `UntypedInputs` with all such names, in the order the lowering reads
them (not always the order of the text: `Sum(w, Limits(k, v, u))` gives
`v,u,w`), which `sliceError()` turns into the `untyped-input` decline
(`throwUntypedInputs()` of `diagnostics.ts`: the code, kind, message and
`value`, the names separated by commas). A decline of the lowering is reported
as it is; a refusal of the target after a completed lowering (recursion, a list
of run-time length on GLSL) comes after the refusal of the input. Until the end
such an input is read as a real. It is not `outside-profile`: with `fallback`,
the interpreter fallback names them in `unsupported` (also after a decline for
another reason, by the type of the name where it is read), and the statistics of
the switch count it `declined`. A name with a value, a local, an index, a
parameter of a user function and a parameter of a root function literal are not
inputs: a parameter of no declared type is a real, and one declared `any` or
`value` declines, as an argument of type `any` does. A positional parameter of a
root function literal of no declared type whose uses give it a type that admits
a list (`A ↦ Transpose(A)`: `value`) declines with `untyped-input` and its name
(CE-1837). One whose uses give it the type `matrix` (`A ↦ Determinant(A)`: the
signature of the literal is `(A: matrix) -> number`) is an input of that type on
JavaScript, a matrix of run-time size ("Matrices"; `program()` of `lower.ts`);
another type that is no scalar declines ("the parameter A of no declared type,
read as …"). A name that only a branch dropped at compile time reads is an input
too (`If(2 < 3, 0, z)` with `z` undeclared is refused). A scalar of type
`number` is a real in the `strict` mode and a complex in the `complex` mode; a
scalar `complex` input is on the complex lane, and a number given for a complex
input is lifted to `{re, im: 0}`, also with `entryChecks: false`. A list of
complex elements declines: an entry of such a list can be a number or a
`{re, im}` object (the ABI of `docs/COMPILATION-MODEL.md`), and only a run-time
test tells them apart. An outer list of no stated length (`list<real>`,
`vector`, `list<list<real^2>>`) has a run-time length (JavaScript only), also as
a parameter of a root function literal: the length is a positional parameter
before the list, read from the argument. A list element of type `unknown` or
`any` declines with the input's name.

A `Declare` in a `Block` has a value, positional or in its attributes
(`Declare(t, {value: 0})`; a declaration with no value is an error of the
canonical form), and a type `real`, `integer` or `boolean`, as a string or a
symbol. With no type or `unknown`, a boolean stays boolean. On JavaScript an
integer initializer starts an integer trial (CE-3230). In the rest of a loop
body after the negated parity test would break, `evenOnPass` identifies the
tested SSA value. For that value `isHalving` recognizes division by two or
multiplication by the exact half. The identity `floor` on this quotient gives it
the integer lane. The same binding supplies each loop parameter and both arms of
a branch. A real write in `writtenScalar()` throws `WidenList` to lower the
program again with that binding real from the start. The key is the declaration,
or the individual name in a pattern. At the retry limit `lowerWide()` falls back
to the `readType()` rule used on other targets. The attribute `constant`
(`Declare(K, {value: 240, constant: True})`) makes a local that an `Assign` does
not write: such an `Assign` declines, as the interpreter refuses it. Another
attribute declines. A local of no stated type whose value is a list or a tuple
(`Declare(H, {value: Comprehension(…)})`) is that value; an `Assign` to it
declines, and so does a list value for a local of a stated type, except for a
list local that its block writes in place ("Lists"), which can also be declared
with a list type (`Declare(L, 'list<real>', …)`). A local of a list type that no
later statement writes (`let b: list<real> = [1]`) is a local of no stated type
whose value must be of the stated type; a `List()` in the value takes the lane
of its place in the stated type (CE-1922).

A destructuring `Declare`, whose name is a pattern
(`Declare(Tuple(a, b), {value: p})`, `let (a, b) = p`), binds its names as the
interpreter does (`destructure()`): a `Tuple` value of the length of a `Tuple`
pattern binds each element to the pattern at its position
(`Tuple(Tuple(a, b), c)` of `Tuple(Tuple(1, 2), 3)`); a point of the length of
the pattern binds a name to the scalar at each index. In JavaScript a positional
record of matching arity with a known `Tuple` origin also binds each field
through `records.field`. In all cases `_` binds nothing. Every element is
lowered, in order, before a name is bound, so an element that reads a name of
the pattern reads its binding from before the statement. Each name is then a
local as above, of no stated type. The interpreter gives an `incompatible-type`
error for a value of another length, a list and a scalar: those decline, and so
do a nested pattern over a point, a name twice in the pattern, a stated type
(the interpreter checks it against every element), a list or a point that the
block then writes, and every pattern in the interval mode. On GLSL a point is a
`vecN`, so the declaration of a point compiles.

JavaScript records these facts by value in `cx.tupleProofs`. A record gets the
marker `record` only from a tuple. A numeric point records the original lane of
each coordinate widened to real or complex. Destructuring and constant indexing
recover that lane with `cre` for a real coordinate stored as complex and
`tuple.int` for a proved integer. A completed nonrecursive helper forwards these
proofs from its result. A conditional record result keeps the tuple marker when
both arms have it. A control flow join drops the coordinate proofs, and dynamic
indexing reads the common lane.

`lower-objects.ts` gives a local JavaScript object its own scalar lane. Its
layout includes the scoped type key and the fields proved at the constructor.
The positional payload feeds an effectful `obj.new`. A direct object operand of
the entry call instead supplies its pinned layout and a live reference in
`ArrayUse.objectRefs`. The `obj.ref` index is constant. Only boxed integer and
number arrays are admitted in those fields, so their reads and writes go through
the engine. A `real` or `number` field takes the real lane even if its initial
value has the integer lane. `obj.real` checks the current boxed value at each
read. Both `obj.new` and `obj.store.real` consult the pinned declaration for a
non-finite value. Only `number` accepts it.

A constructor keeps each child in the positional payload of `obj.new`. It also
records the declaration in `children`, so later reads follow the current
reference even after replacement. Lowering and verification check that the child
is present and has the declared scoped key. An empty `list<string>` field uses
`obj.emptyStrings` to retain its private list type.

The live layout keeps each nested object declaration in `children`. An effectful
`obj.child` read expands one level and checks the scoped type of the reference
with the same runtime helper as `obj.at`. `obj.store.child` requires a present
value with the declared key and stores the reference through the engine. A later
read observes the replacement even if the parent was reached through another
alias.

The private `boxedList` lane holds the engine list between `obj.boxedList` and
`obj.length` or `obj.at`. The element type in `proven` determines the scoped key
for `obj.at`. Build the element layout only at a read, so a recursive type needs
no recursive layout. The returned object can be absent. `obj.absent` tests for
`undefined` after the runtime translates a missing cell or a boxed absence
marker. Object escape rules still apply.

For a variable-length integer list field, `integers.box` boxes a flat integer
list and `integers.append` joins one to a captured boxed prefix. They validate
the new elements before the effectful `obj.store.boxedList`. A store requires
matching element types. A constructor uses its declared field types for
`obj.emptyList`, `obj.emptyStrings` and `obj.emptyDictionary`. The runtime
creates engine collections so later field replacements use the same operations
as on a live argument.

For a declared list of objects, a helper parameter holds a scalar `boxedList`
with the scoped element type in `proven`. A call can supply a field, another
parameter, `obj.emptyList` or `obj.singleton`. The singleton requires a present
reference of the declared type. The list stays boxed through helper calls,
`obj.length` and `obj.at`. Only the positional payload of `obj.new` may pack
these lists in a record. The escape check runs even when the only list is an
empty argument and the program builds no objects.

For a list of objects, `obj.append` joins the captured prefix with a singleton
containing the original object reference. Lowering and verification require a
present object with the scoped key of both list fields. The effectful
`obj.store.boxedList` replaces the field after the join.

`integers.at` reads a one-based position on the boxed list and maps absence to
`NaN`. `integerSource` captures the list before lowering the bounds. It supplies
zero-based offsets to the usual slice operations and one-based reads to
`spanWalk`. A direct `Sum` of such a span passes its source to `reduceItems`
without building the intermediate array.

For a list of named tuples, `records.box` converts a flat record vector into an
engine list for `obj.new`. It checks the scoped tuple type during lowering and
uses the pinned constructor at runtime. An absent element (`NaN` or `undefined`)
keeps its position as `Missing`. A one-based `records.at` read can miss, so a
direct append of its result needs a presence assertion. Both it and the
zero-based loop read use `recordAt`.

`records.append` takes a boxed prefix, a present record and its scoped key. The
verifier checks the prefix and record against the same layout. Lists and
dictionaries share `collectionRecords` so both box the value with the pinned
constructor. The append uses the interpreter’s snapshot join before
`obj.store.boxedList`.

A read-only local can keep the boxed list of named tuples across a field
replacement. `recordSource` supplies a counted loop with the captured length and
a zero-based `records.element` read. The runtime converts to one-based indexing
and shares the dictionary reader’s scoped type and field checks. The list cannot
escape through the result or a record. For an integer list local, the ordinary
list builder reads `integers.at` so that a helper can return the numeric
snapshot.

`obj.take` keeps the engine’s lazy view over the captured list when a statement
replaces an object list with a prefix or suffix. `obj.present` checks the
presence of an indexed object before a child store. Both the input and result
must carry the same scoped object key.

For a list of declared sums, `variants.append` takes a boxed prefix, one sum
value and the scoped owner key. In a program without entry parameters or host
calls, `variantListPlans` collects the constructor layouts before optimization.
A helper can take the entire sum even if the program only builds some of its
constructors. The JavaScript runtime selects a pinned constructor by tag or
erased representation and boxes its fields before `obj.store.boxedList`.
Existing list elements stay boxed.

When a named tuple constructor takes a matching list field, lowering captures
the private list once and builds an ordinary vector. It uses `integers.at` for
integers and the zero-based `strings.element` and `variants.element` for strings
and sums. The last operation requires a closed program without external object
references. The reader uses the scoped constructor key and the same layout as
the append to recover tagged values, erased scalars, nulls and tuples.

For a real vector or matrix of fixed dimensions on a direct operand, the layout
carries the declared shape. Both `obj.list` and `obj.store.list` are effectful.
The former snapshots the boxed list into a numeric list and the latter boxes a
fresh list before replacing the field. The verifier checks the full shape
against the layout on both operations. No length comes from the object contents
at compile time.

The direct argument layout lists just the supported fields of the pinned
declaration. A field omitted here declines at a read or write. For a
`dictionary<integer>`, the effectful `obj.boxedDictionary` reads the boxed
dictionary before evaluating the key. A lookup (`dict.integer`) returns an
integer or `NaN` for an absent key. This producer proves the absence
representation even when the inferred type of the lookup is `number`.

For a named tuple with named string and integer fields and at least one string,
`dict.record` checks the scoped key and unboxes the fields by name. A missing
entry gives `undefined`, tested by `record.absent`. The field declaration
supplies the layout, even for an empty dictionary. `dict.put` boxes the record
with its pinned constructor. All-numeric tuples, which also have array cell
absence rules, still decline.

For a statement assigning a copy, `dict.replace` (integer), `dict.put` (record)
and `dict.delete` use the interpreter's copy functions. The effectful
`obj.store.boxedDictionary` publishes the result only after the copy succeeds.
The boxed value stays private to these operations. A key expression can change
the object without changing the dictionary that supplies the copy.

For a `list<string>` field, the effectful `obj.stringList` captures the source
before evaluation of the singleton suffix. `strings.append` uses the
interpreter's list snapshot operation and keeps a lazy join when the snapshot
exceeds its budget. Only `obj.store.stringList` publishes it.

For a direct argument's `list<character>` field, `obj.characterList` reads the
current boxed list before the index expression. Only `chars.length`, `chars.at`
and `chars.join` use this lane. Length and indexing cost constant time. The join
reads the selected cells in order and uses the usual text normalization. A
single cell can be missing, and a present character would lose its type if
reboxed as a string. Before optimization, `objects.check` follows the cell
through branches and helper returns to restrict its uses to results, text
equality or inequality and missing tests.

A statement can replace a boxed number array with the result of `arr.from.list`.
The effectful `obj.store.array` calls the object's `_store` after allocation. A
previous read of the field keeps the original reference. For a comprehension of
numeric cells, `lists.assignedComprehension` checks the next statement for a
consuming `ArrayFrom` and excludes later references. The emitted build and any
index helper must pass the read-only check. Their reads stay effectful so the
optimizer cannot move them past the store.

All field reads and stores are effectful. The array restrictions apply to these
operations. Before returning the program, `objects.check` walks every function
and region to restrict object uses to field operations and calls between helpers
and to reject escaping references.

A root `Tuple`, or the last operand of a root `Block` that is one, whose
elements are tuples or are not of one shape (`Tuple(H)` of a list of run-time
length, `Tuple(D, x)`) is no value of the program: the entry yields each element
(`IRFunction.tuple`) and the JavaScript code returns the array of them
(`Tuple(x, Less(x, 0), D)` is `[x, boolean, D]`, with `D` the input). Such a
result has no `broadcastOutputs`; GLSL declines it.

## The complex lane

A third lane, `complex`, is a `{re, im}` object on JavaScript; a real or an
integer is converted to it where a complex is read (`cplx`, which `apply()`, the
arms of a conditional, a list, a local and an accumulator insert), so the lane
of every value is settled at compile time and no code tests a value. The rows
`Add`, `Subtract`, `Negate`, `Multiply`, `Divide`, `Power`, `Root`, `Sqrt`,
`Exp`, `Ln`, `Log`, the trigonometric and hyperbolic rows, `Abs` (real), `Real`,
`Imaginary`, `Conjugate`, `Argument` (real), `Equal`, `NotEqual`, `Gamma` (the
interpreter's complex kernel off the real axis) and `Sign` (`z/|z|`, 0 at 0)
have a complex signature, and `Norm` of a complex scalar is its `Abs`; another
row (a comparison, `Floor`, `Mod`, `Max`, ...) declines a complex operand.
`SphericalHarmonicY` reads real operands and gives a complex value (`sphharmy`,
a `vec2` on GLSL), and declines a complex operand. The JavaScript code calls
`COMPLEX_FUNCTIONS` (`_SYS.ir`), which the fold calls too: the engine's machine
complex functions (`SYS_HELPERS` of the runtime), and the ring operations part
by part. The result of `compile()` follows the result convention of every stored
kernel (`normalizeRunResult()`), in both modes: a complex value of imaginary
part exactly 0 is returned as the number, at the root and in the cells of a
list; another complex value is a `{re, im}` object. A program whose root is real
returns a number.

The complex quotient (`cdiv`) is the interpreter's `complexQuotient()`: the
textbook formula `(a·conj(b)) / |b|²` where its intermediate values are ordinary
doubles (`textbookQuotientIsAccurate()`), bit for bit, and the scaled division
with the poles (`cdivedge`) elsewhere. It took the scaled division for every
quotient, about twice the time.

The mode. A row with `leaves` (`Sqrt`, `Ln`, `Log`, `Power`, `Root`, `Arcsin`,
`Arccos`, `Arcsec`, `Arccsc`, `Arcosh`, `Artanh`, `Arcoth`, `Arsech`) takes its
complex signature in both modes when its operands are finite constants on which
its real function is NaN: `Ln(-2)·x` is complex, with and without
`constantFold`, as the `strict` contract says of a logarithm or a radical of a
provably negative operand. In the default `mode: 'strict'` a row with
`leaves.nonnegative` (`Sqrt`, `Ln`, `Log`, `Root`, `Power`) also takes it when
the engine proves that operand negative (`isNegative`), its other operands are
constants and its real function is NaN at -1 there: `Sqrt(-x^2 - 1)` and
`Sqrt(x)` for `x: real<..-1>` are complex, `Root(-x^2 - 1, 3)` stays the real
root. This holds whatever an assumption becomes after the compilation: on a real
that turns out nonnegative the complex function has imaginary part 0, and the
result is that number. No sign fact selects the real signature. Otherwise a row
takes the signature of its operands' lanes: a real operation outside its real
domain is NaN (`Sqrt(x)` at `x = -4` for `x: real`). In `mode: 'complex'` a row
with `leaves` takes its complex signature unless an operand proves the real
value by what cannot change after the compilation: an exponent on the integer
lane (`x^2`, `x^n`), or a base or radicand that is a nonnegative constant, an
input whose declared type is ranged at or above 0 (`k: real<0..5>`), or a value
of `Abs`, `Exp`, an even power, or a sum or a product of such values
(`Sqrt(x^2 + 1)`). `Sqrt(x)` at `x = -4` for `x: real` is then `{re: 0, im: 2}`.

Declared ranges. The range of the declared type of an input proves its sign:
`>= 0` for `real<0..5>` or `integer<0..>`, `> 0` for `real<1..9>` or
`real<0<..>` (`Program.signs`, set in `input()`). An inferred type is not read,
and an assumption does not change a type (`assume(s >= 0)` leaves `s: real`), so
neither proves a sign. A value outside its declared type gives an unspecified
result. The sign removes `Abs` of such an input (or of a sum or product of them,
`nonnegative()`), takes the real function in the complex mode (above), compiles
an integer power in the bigint mode whose exponent is such an input
(`Power(n, m)` for `m: integer<0..10>`, which declines for `m: integer`), spells
a power of it with the builtin `pow()` on GLSL (`pow.nonnegative`), and drops
the domain guard of `ln`, `log10` and `log2` on GLSL for an input `> 0`
(`ln.positive`; `Ln(k)` for `k: real<0..5>` keeps it, since `Ln(0)` is a pole).
The interval mode reads no range: the enclosure of an input is the host's. Not
done: a bound carried through arithmetic (`Abs(x - 1)` for `x: real<1..9>` keeps
its `abs`).

Inputs in the complex mode: an input of type `number` is complex
(`CompileMode`), so a comparison of it declines; an input declared `real` or
`integer` stays real. The strict mode reads such an input as a real.

Declined: `Max`, `Min`, `Floor` and the other integer rows of a complex, a
comparison other than `Equal` and `NotEqual`, the real functions (`Erf`, `Zeta`,
...) of a complex, a complex `Max` or `Min` reduction, and `ComplexInfinity` as
a literal; a real pole (`Gamma(-2)`) stays a real infinity.

On GLSL a complex value is a `vec2` (re, im): a scalar input declared `complex`
is a `vec2` parameter (`freeSymbolTypes[name].lowered` is `vec2`), a complex
result a `vec2`, a complex constant `vec2(re, im)`, a real read as a complex
`vec2(x, 0.0)`. `Add`, `Subtract`, `Negate`, `Real` (`z.x`), `Imaginary`
(`z.y`), `Conjugate`, `Abs` (`length`), `Equal` and `NotEqual` are the
operations of GLSL's vectors. The argument, of `Argument`, `Ln` and `Power`, is
the helper `_gpu_ir_carg`: on an axis it is written (π on the negative real
axis, ±π/2 on the imaginary axis, 0 at 0, as the interpreter), since a part that
`Negate`, `Conjugate` or a product makes -0 is ordinary, and a renderer's
`atan(y, x)` is wrong there (SwiftShader gives `atan(-0, 3)` as π). `Multiply`,
`Divide`, `Exp`, `Ln`, `Sqrt`, `Power` (a real or a complex exponent, as
`exp(b·ln a)`; an exponent that is an integer from 1 to 16 at run time is a
product, as `_gpu_ir_pow` on the real lane, so `z^2 + c` at `z = 0` is `c`),
`Sin`, `Cos`, `Tan`, `Cot`, `Sinh`, `Cosh` and `Tanh` are one helper each
(`_gpu_ir_cmul`, …), written only when used: the textbook formulas of the
principal branch, with no guard (no fidelity at a pole, a branch point or cut, a
signed zero, or on overflow of an intermediate such as `|b|^2` in a division).
`Tan`, `Cot`, `Sec`, `Csc`, `Tanh`, `Sech`, `Csch` and `Coth` divide by a sum of
squares (`|cos z|² = cos²x + sinh²y`), with no cancellation next to a pole, and
take the first term of their expansion in `e^-|y|` past a part of 20, and their
(Laurent) series below |z| = 0.01, where a renderer's `sin` is 0 (`Tan`, `Tanh`,
`Cot`, `Csc`, `Csch`, `Coth`). Next to a real pole the value is that of the
renderer's `sin` and `cos`, and NaN on the float nearest the pole (SwiftShader's
`cos(1.5707964)` is 0: `Tan` and `Sec` there, `Csch` and `Coth` at the float
nearest iπ). `Ln` and `Sqrt` take the modulus with no overflow or underflow of
|z|² (`Sqrt(1e20 + i)` is 1e10); `Power` does not. The inverse trigonometric and
hyperbolic functions (`Arcsin`, `Arccos`, `Arctan`, `Arsinh`, `Arcosh`,
`Artanh`, `Arccsc`, `Arcsec`, `Arsech`, `Arcoth`), ported from the earlier GPU
target, are Kahan's formulas, as the interpreter's, with no cancellation and the
interpreter's side of each cut on an axis; `Log` of base 10 and `Root` take the
modulus with no overflow, and `Root` of a real radicand and an odd integer index
is the real root. `If`, `Which`, a local, a loop's carried value, a `Sum` or a
`Product`, and a parameter or the result of a user function hold a complex
`vec2`. The other complex rows decline with the operation they lack
(`Arccot (the operation cacot) on glsl`): `Arccot`, `Arcsch`; and so does a list
or a tuple of complex numbers (`a list of complex numbers`,
`Profile.scalarLanes`), also an input one or the result of a user function.
`mode: 'complex'` is admitted: an input of type `number` is then a `vec2`, and
the result's `mode` is `'complex'`.

Ill-conditioned points (docs/plans/2026-11-12-js-route-course-correction.md,
rule 1): near a branch point, a pole or a cancellation the lane gives the
function's value at an argument within a few ulps of the given one, which can
differ from the interpreter by more than 1e-12 or be ±∞ or NaN where the
interpreter is finite (`Arctan(Ln(x))` at `x = 0` is NaN, the interpreter gives
`-π/2`; `Ln(x)·y` at `x = 0` is `-∞ + NaN·i`). On a branch cut the side follows
the sign of the zero part, IEEE style (`Argument(-Z)` at `Z = 0` is π), also for
a `-0` part of a complex input (no fidelity is owed at a signed zero).

## The colour lane

A fourth lane, `color`, holds a colour (CE-1952). Its type has the space of the
three channels (`IRType.space`: `rgb`, `hsl`, `hsv`, `oklab` or `oklch`), the
head of the interpreter's value, and every colour value has one;
`typeToString()` prints `color<rgb>`, so the key of a user function
(`laneKey()`) differs for each space. `mixed` marks a value whose head is not
known when the code is compiled: a join of colours of two spaces, held in OKLCh,
and a colour input or a join of a colour input and an sRGB colour, held in sRGB.
`joinType()` joins two colours of one space; the lowering converts the others
first. No code reads a space at run time, except `color.in`.

**The rows** (`operators.ts`). A colour is four parts, three channels and the
alpha:

- `color.<space>` makes a colour of four reals (on JavaScript
  `_SYS.color('<space>', $0, $1, $2, $3)`, the object `CompiledColor`, whose
  `alpha` is `undefined` within 1e-9 of 1 and whose channels are NaN where
  `readColorChannels` refuses them; on GLSL `vec4($0, $1, $2, $3)`). It threads,
  so a constructor of list channels is a list of colours.
- `color.c0`, `color.c1`, `color.c2`, `color.alpha` read a part (`$0.c0`, …,
  `($0.alpha ?? 1)`; `($0).x`, …, `($0).w`).
- `color.oklab.<from>` converts a whole colour, including its alpha, in
  `AsOklab` of a list on JavaScript. One call of `_SYS.colorAsOklab` per element
  keeps the conversion in one pass (CE-2862). The scalar conversion still emits
  the arithmetic of the channels.
- `color.in` reads a colour input on JavaScript (`_SYS.colorIn($0)`,
  `may-fail`).
- `cbrt` (`Math.cbrt`; `sign(x) * pow(abs(x), 1.0 / 3.0)` on GLSL), `select`
  (`c ? a : b`, both computed) and `rem` (`%` of JavaScript, of the sign of the
  dividend; `a - b * trunc(a / b)` on GLSL) serve the kernels.
- The kernels of the runtime, each the interpreter's computation of a colour of
  the space `<from>`, of three reals (six for a contrast): `color.to.hsv.<from>`
  and `color.to.hsl.<from>` (`AsHsv`, `AsHsl`; of the own space the channels
  read, the hue reduced and the others clamped), `color.to.rgb.hsv` and
  `color.to.rgb.hsl`, `color.via.hsv` and `color.via.hsl` (the round trip of
  `ColorToColorspace` of a colour of that space), `color.oklch.<from>` (an arm
  of a join, below), `color.gamut.srgb.<from>` and `color.gamut.p3.<from>`
  (`<from>` also `tuple`), `color.contrast.<a>.<b>` (APCA, not symmetric),
  `colormap` (the index of the palette in `COLORMAP_NAMES` and the position; an
  OKLCh colour) and `colortostring.<space>.<format>` (four reals, a string,
  JavaScript only). On JavaScript they are `_SYS.colorTo`, `_SYS.colorGamutMap`,
  `_SYS.colorContrast`, `_SYS.colormap` and `_SYS.colorToString` of
  `javascript-runtime.ts`, which call the functions of the interpreter
  (`numerics/color-conversion.ts`, `@arnog/colors`); on GLSL the helpers of
  `print-glsl.ts` (`_gpu_ir_hsv_of`, `_gpu_ir_hsl_of`, `_gpu_ir_gamut_map`,
  `_gpu_ir_apca`, …) of the OKLCh of their operand (`lchOf()`), in single
  precision; `colormap` and `colortostring.*` have no GLSL spelling.
- The heads of the colour operators keep a row with no signature, for their
  arity and their effect (`rowOfHead()`: `Map(AsOklab, L)`, the facts of a
  closed value).

**The lowering** (`lower-colors.ts`, `colorLowering()`):

- `make(space, parts)` emits one `color.<space>`; `part(v, k)` is the operand
  `k` of the `color.<space>` that made `v`, and `color.cK` of `v` otherwise (a
  parameter, a call, an element of a list, an input). The alpha part is the
  constant 1 when `opaqueColors()` proves it. So a colour that is made and read
  in one function is four reals, and its `color.<space>` is dead.
- The conversions among sRGB, OKLab and OKLCh, `ColorMix` and `ColorDelta` are
  the kernels of `numerics/color-kernels.ts` (`srgbToOklab`, `oklabToSrgb`,
  `oklabToOklch`, `oklchToOklab`, `mixOklch`, `deltaOklab`), called with an
  `Arithmetic` of IR values (`arithmetic()`): the interpreter calls the same
  text with doubles, so the order of the operations is the same, and an
  operation of constants is the double that `DOUBLES` computes, also with
  `constantFold: false`. `srgb()`, `lab()` and `lch()` give the channels of a
  colour in a space, `convert()` the colour (`As<space>`), which is its operand
  when it has that space and its alpha is read unchanged.
- `runtime(op, args)` emits a kernel of the runtime; of constant operands, when
  constants are folded, it computes the value now with the member of `_SYS` that
  the code would call (`evaluated()`), so a colour of constants is constants.
- `opaque(a)` is the alpha as the interpreter's operators read it
  (`normalizeAlpha()`: 1 within 1e-9 of 1 or not finite); the field `alpha`,
  `ColorMatches` and `==` read the part as written.
- `opaqueColors(v)` proves that every colour that `v` holds has the alpha 1: a
  `color.<space>` of the constant alpha 1, a kernel of the runtime, a list, a
  join of an `if` or a `loop`, a read of an element or a field of such values,
  and the result of a call of a function whose value is such a colour (on
  `Builder.producers`). A parameter, the carried value of a loop and an input
  are not proved.
- A join (`If`, `Which`, a `Block` local that an `If` or a `Loop` writes) of
  colours of two spaces converts each arm to OKLCh (`oklch()`) and marks the
  value `mixed` (`mixed()`); a local that a loop writes with another space, or
  with a `mixed` colour where it starts with one that is not, lowers the program
  again with the local in OKLCh (`WidenList`, `wide`). Past `INLINE_JOINS` (16)
  conversions of arms in one program an arm converts with `color.oklch.<space>`,
  so that a `Which` of many arms grows by a call per arm. An `If` or a `Which`
  of colours of one space, of which one is `mixed` (a colour input and an
  `Rgb`), stays in that space and is marked `mixed` (CE-2078). A list literal of
  colours of two spaces converts each element to OKLCh; one of colours of one
  space, of which some are `mixed`, is a list of that space, marked `mixed`. A
  tuple or a record whose colour fields have two spaces does not join ("arms of
  two types").

**The passes.** `splitColors` (`passes.ts`, after `scalarize`, when an `if` or a
`loop` joins a scalar colour) gives each joined colour as its four parts: each
arm and each pass yields the parts, and `color.<space>` makes the colour after
the `if` and at the start of each pass. The rule of `fold`: `color.cK` or
`color.alpha` of a `color.<space>` is its operand, as `elem` of a `list` is its
element, so a channel of an `If` of two colours or of an inlined call makes no
colour, and `dce` removes the dead `color.<space>`. On JavaScript, `onceLists()`
of `print-js.ts` computes once, when the code is loaded (`preambleOnce`), every
`color.<space>` of constant parts and every kernel of the runtime of constant
operands that the lowering left (with `constantFold: false`, or constants that
`inline` made), with the lists of such colours; every call shares the object.

**The operators**, each read through `operand()`, which also takes a tuple of
three real numbers as the sRGB colour of its channels (`AsOklab((1, 0, 0))`;
another tuple declines):

- `Rgb`, `Hsl`, `Hsv`, `Oklab`, `Oklch` of three or four operands: `make` of the
  operands as written, the alpha 1 when absent. A complex channel
  (`mode: 'complex'`) is its real part (`cre`); a complex alpha declines.
- `Rgb255`: `make('rgb', …)` of each channel divided by 255; the alpha is not
  scaled.
- `Color` of a string literal: the constructor that the interpreter gives
  (`colorStringToExpr()` of `library/colors.ts`), its alpha included.
- A name whose value is a colour constructor of numbers is that constructor of
  constants.
- `AsRgb`, `AsOklab`, `AsOklch`: `convert()`; `AsHsv`, `AsHsl`: the kernel
  `color.to.<space>.<from>`, also of the own space. A literal list of colours
  converts each element in its space.
- `ColorMix`: `mixOklch` of the OKLCh of both, the ratio clamped into [0, 1]
  (0.5 when absent), NaN for a ratio that is not finite; the alphas are mixed as
  the interpreter mixes them.
- `ColorDelta`: each operand to OKLab (`lab()`: the channels of an `Oklab`
  colour, one conversion of another), as the interpreter converts them
  (`toOklab()` of `library/colors.ts`), then `deltaOklab`.
- `ColorContrast(bg, fg)`: `color.contrast.<bg>.<fg>`.
- `ContrastingColor(bg)`: white or black, an sRGB colour of a `select` of two
  APCA contrasts; `ContrastingColor(bg, p, q)`: the candidate of the larger
  absolute contrast, `p` at a tie, as written, or in OKLCh and `mixed` when `p`
  and `q` have two spaces. Two operands decline.
- `GamutMap(c)`, `GamutMap(c, "srgb")`, `GamutMap(c, "display-p3")`:
  `color.gamut.<gamut>.<space>`, which maps a colour in OKLCh or OKLab from its
  OKLCh channels and another from its sRGB channels, as the interpreter; the
  result is sRGB with the alpha of the operand.
- `Colormap(name, t)`: `colormap` of a palette named by a string literal, when
  the shape is settled at compile time (R1 of `docs/COMPILATION-MODEL.md`): `t`
  a literal that is not an integer of 2 or more, or of a static type of a range
  below 2 (`real<0..1>`); otherwise `unsettled-shape`. On GLSL only a constant
  position compiles (folded).
- `ColorToColorspace(c, space)` (`channelsIn()`): the three channels in the
  space named by a string literal (`lab` is `oklab`), and the alpha when it is a
  constant other than 1. An alpha that is not a constant declines
  (`unsettled-shape`): the interpreter's tuple has a fourth element when the
  colour is not opaque.
- `ColorToString(c, format)` (`colorToString()` of `lower-strings.ts`,
  JavaScript only): `colortostring.<space>.<format>` of the four parts
  (`formatted()`), which runs `channelsColorString()` and `formatColorString()`
  of the interpreter and throws a `RangeError` where the channels make no
  colour. The format is absent (`hex`) or a string literal of
  `COLOR_STRING_FORMATS`.
- `Field(c, name)` (`field()`): `r`, `g`, `b` are the parts of an `Rgb` colour,
  else the sRGB channels; `l`, `c`, `h` the OKLCh channels (the lightness of an
  OKLab colour as written), with the hue 0 under a chroma of `ACHROMATIC_CHROMA`
  and reduced into [0, 360) with `rem`; NaN where the channels make no colour
  (`valid()`); `alpha` the fourth part as written; `hex` the row
  `colortostring.<space>.hex`. In the complex mode a field that is a channel as
  written declines when the channel is computed from a real part or the
  constructor is not in sight.
- `ColorMatches(c, d, tol)`, `Equal`, `NotEqual` (`equal()`): the sRGB channels
  of both, NaN where they make no colour, and the alphas as written, four tests
  `abs(x - y) <= tol` joined with `And`; `Equal` has the tolerance 1e-6.
- `ColorUpdate(c, {…})` (`update()`): of a dictionary literal, whose keys are
  read when the code is compiled: `r`, `g`, `b` give an sRGB colour, `l`, `c`,
  `h` an OKLCh colour, `alpha` alone the space of `c`; a channel not replaced is
  the field of `c`. Keys of two models and another operand decline.

**Functions.** A parameter declared `color`, or of no stated type or `any`,
holds the type of its colour argument, its space and `mixed` included (`held()`
of `lower-functions.ts`), so a function is compiled once per space of its
argument; another argument at a parameter declared `color` declines
(`LANE_MISMATCH`). A result has the space of the body; a declared result `color`
takes any space. In such a function, a member call on a parameter of no stated
type, `c.matches(d, tol)` (`Apply(Field(c, "matches"), …)`) or `c.update({…})`
(`MemberCall` where a protocol has a member `update`, CE-1956), is the member's
operator `ColorMatches` or `ColorUpdate` with the receiver first, as the
interpreter calls it on a colour (`colorMemberCall()` of `lower.ts`; CE-2000);
another receiver of a `MemberCall` declines. A recursive call of a function with
a colour result declines: its space is not known while the body is lowered.
Through a call that `inline` copies, `fold` reads the parts of the argument.

**Inputs.** A name declared `color` with no value, or of `inputs` with the type
`color`, has the type `COLOR_INPUT` (`lower-functions.ts`): sRGB and `mixed`,
since the host chooses the head. On JavaScript `input()` of `lower.ts` reads the
parameter with `b.entryOp('color.in', …)`: `_SYS.colorIn` takes the object
`{space, c0, c1, c2, alpha}` of any of the five spaces, converts it to sRGB as
the interpreter does (an sRGB object is not converted, no channel is clipped),
keeps the alpha as written (`undefined` is 1) and throws a `TypeError` on
another value; `freeSymbolTypes[name].lowered` is `color`, and the code has no
batch (`broadcast()` throws) and is not shippable. On GLSL the input is a `vec4`
parameter of the sRGB channels and the alpha, `lowered` `vec4`. A user function
that reads a colour input takes it as a parameter. The parts of an input are
real operations on entry values, so `invariants` moves a conversion of the input
that an operator in a loop body needs out of the loop; in a function that is not
inlined it is computed at each call. A list of colours as an input, the bigint
mode and the interval mode decline it.

**The host.** A colour argument of a function of the host (`unboxable()` of
`lower.ts`) is the object, which `boxValue()` of `print-js.ts` turns into the
head of its space, with the alpha when it is not `undefined`: the head that the
interpreter passes. A `mixed` colour and a list of colours decline.

**The result.** On JavaScript the object of the space of the value; on GLSL a
`vec4`, and `resultColorSpace` of the compile result names its space
(`adapter-glsl.ts`). A colour result has `broadcast()` with no
`broadcastOutputs`: one NaN per cell.

**Declines.** An operator whose value depends on the head of its operand
declines a `mixed` value (a join of two spaces, an input, a parameter that holds
one): `AsHsv`, `AsHsl`, `GamutMap`, `ColorToString`, the field `hex`,
`ColorUpdate` of `l`, `c` or `h` with a channel not replaced, an argument of the
host. `AsRgb`, `AsOklab` and `AsOklch` of it have a known head and no flag, the
remedy. Also declined: a list of colours on GLSL, a read of a record field
declared `color` (its type states no space: "a colour whose space is not
known"), a tuple of components other than three real numbers at a colour
position, arithmetic on a colour (an `error` of the canonical form),
`ColorFromColorspace`, `mode: 'bigint'` and `interval-js`. On JavaScript a list
of colours is an array of the objects, also as the result; an `At` of it that
`fold` does not make an element declines in `admits()`, and `IsMissing` of a
colour declines.

The NaN colour: a colour that is not finite is an error of the interpreter; the
code gives the NaN colour or NaN, and no fidelity is owed there on GLSL. The hue
of a colour whose two chromatic components are 0 is 0 on both targets, as in the
interpreter (the GLSL spelling of `atan2` tests both operands for 0, since GLSL
leaves `atan(0, 0)` undefined). In single floats the hue of a near-grey is
arbitrary, and `_gpu_ir_hsv_of` and `_gpu_ir_hsl_of` read a colour whose sRGB
channels differ by at most 1e-6 as achromatic (the interpreter: 1e-9).

## The string lane

The lane `string` holds a text, on JavaScript only (CE-1530, phase 1; also in
the bigint mode, "The `bigint` mode"): a JavaScript string, conditioned as the
engine boxes a string (NFC, then a lone surrogate replaced with U+FFFD). It
never widens: a value that is a string on one arm and a number on another
declines. A string literal is a constant (`JSON.stringify`); an input of type
`string` (or `character`), also a positional one and a parameter or the result
of a user function, is read once, at the start of the entry, by the operation
`text.in` (`_SYS.ct`: the conditioning, and a `TypeError` for a value that is
not a string); its `lowered` is `string`. A `Block` local of no stated type, or
`unknown`, holds a string, also one that a `Loop` assigns; a local declared
`string` declines. The operators are rows of `operators.ts` that do not thread,
each a helper of `text-runtime.ts` that computes as the interpreter, over
grapheme clusters, and conditions its result: `Length` of an operand of static
type `string` (`text.length`), `ToUpperCase`, `ToLowerCase`, `CaseFold`, `Trim`,
`TrimStart`, `TrimEnd` (with a string of the characters to strip, or none),
`StringRepeat`, `PadStart`, `PadEnd`, `StringReplace` of a string target or of a
literal `RegExp(source, flags)` (one constant: the flags of the host, `u` added
as the interpreter adds it, `/`, the source), `StartsWith`, `EndsWith`,
`StringCompare`, `String` of strings (of none, one, or several: their texts
joined) and of numbers (CE-2080, `stringOf()` of `lower-strings.ts`: a number
literal is the interpreter's text of it, a constant. An integer or an input of
the entry uses `text.num`, `_SYS.tnum`, the text of the double, `+oo` and `-oo`
for the infinities. Besides a static integer type, `binaryDigit()` accepts the
scalar `mod.int(floor(div(m, pow(2, k))), 2)` for integer operands. It reuses
their values in a right shift by `max(k, -1)` before taking the remainder).

A completed call keeps the static type of its record result for a later
structural argument check, even when the local holding it has a wider type. For
a variant pattern, `checkFields()` permits the constructor layout of `number`
and `list<number>` fields when no entry parameter or host call can introduce a
variant. For formatting it requires a closed program and checks every
constructor site at the end of lowering. Only integer literals at that position
support `text.num`. An integer field or a mapped element of a declared integer
list needs no such restriction.

`scaledPart()` follows the argument of `text.num` back through
`floor(div.q(n, k))` or `mod.int(n, k)` to `n = round(abs(x) * k)`. The scale is
the same positive safe integer constant throughout. `exactScale()` checks the
literal argument of the original parameter against the engine product. The
product must be an integer below 2^52 in both representations. The bound keeps
division from rounding up across the next integer. A shared body checks each
scale at subsequent calls. A recursive call before the proof can invalidate the
literal.

The string lane also supports `StringJoin(s, sep)` of a string `s` (its
characters joined by `sep`), and `Equal` and `NotEqual` of two strings
(`text.eq`, `text.ne`: `===` of two conditioned texts, the interpreter's
equality of strings and characters; `KroneckerDelta` is `Boole` of it). `Less`,
`LessEqual`, `Greater` and `GreaterEqual` of two strings compare `text.cmpu`
(`_SYS.cmpu`: UTF-16 code units, the interpreter's `<` of two strings) with 0,
and of two characters `text.compare` (`_SYS.cmpc`: code points, its order of
characters); `textOrder()` of `lower-strings.ts` picks the order from the static
types, as the compiled lane holds both as strings, and a character against a
string, a type that admits both and a chain of three or more decline (CE-1574).
An operand that the interpreter answers with an error value (a count below 0, or
1 for the count of `StringReplace`, or above 1,000,000; an empty pad or target)
declines when it is a literal or when the engine proves it out of the domain
(`TEXT_DOMAINS` of `lower-strings.ts`, which also lowers `StringReplace` of a
pattern; the spellings are in `print-js-text.ts`); another is checked by the
helper, which throws a `RangeError` that names the operator (such rows are
`may-fail`). A node of a text row, or of a row with a string signature whose
operand is text, is never evaluated at compile time (`isTextRow()` makes
`facts().slice` false; `Equal` of numbers is evaluated): `N()` gives the decimal
text of a number (`String(1/3)`), the interpreter its exact text. No pass has a
case of its own for the lane. Declined: a string on GLSL and in the interval
mode; a string of a `vars` name; `String` of another number (the interpreter
keeps an exact value that is not an integer and writes it as a fraction or a
radical: `String(t/1000)` is `2/125` at `t = 16`), of a boolean or of a list; a
function as the replacement of `StringReplace`; a `RegExp` that is not the
library operator.

A tuple input whose parts are strings and numbers or Booleans
(`tuple<string, integer>`, `tupleParts()` of `lower-functions.ts`; #640), or
whose parts include a list of reals or integers of a run-time length or a list
of lists of the lane `rows` (`tuple<list<integer>, list<integer>>`,
`tuple<integer, list<list<integer>>>`; #638), is read part by part on
JavaScript: the entry has a parameter for each part, of the lane of that part,
marked with its index in `IRFunction.partOf` and printed `_.T[j]` (a string part
through `text.in`; a list part has a parameter of its length too,
`_.T[j].length`, and a part of the lane `rows` is read as an input of that lane,
`chunks()` of `lower-lists.ts`). The binding of the name holds the parts
(`Binding.parts`), and `At(T, k)` of a constant `k` (from 1, or from the end
when negative) reads one. When every part is a flat list of reals or integers,
`At(T, k)` of a `k` known at run time is a conditional over the parts
(`listPartAt()` of `lower.ts`), whose arms are lists of two lengths; out of
range it is a build of no element whose `Length` is NaN (`rowLengths`), the
absent row of `At(g, k)` of a `rows` input, so the row as the result declines as
that one does (#638). `Length(T)` reads the declared number of parts of the
tuple (CE-2573). Any other read of the name (`T`, `At(T, n)` of other parts, an
argument of a call, a read in a user function) declines. The entry plan checks
the input once, as a list (`plan.lists`), and its `lowered` is `point`. GLSL,
the interval and the bigint modes, a positional parameter and a parameter of a
user function of that type decline.

On a string, `Take`, `Drop`, `Rest` and `Most` use `textClusters` and the
ordinary list index calculations. `StringJoin` gives the slice back its string
type before any other operation reads it. Reordering can change grapheme
boundaries, so this path excludes rotations and reversal.

A list of strings (CE-1548, CE-1556) is checked by `stringListRefusal()` of
`index.ts` after the passes: it has rank 1; it is made by a `list` instruction,
by a region of `TEXT_LIST_MAKERS` of `lower-strings.ts` (`text.chars`,
`text.split`, `text.split.sep`, `build`, `filter`: `Characters`, `StringSplit`,
`Map`, `Filter`, `Reverse`, `Take` and the other list operators that move
elements), or it is a parameter of the entry; and it is read only as the list
operand of `TEXT_LIST_READS` (`StringJoin`, `text.elem`, `text.at`,
`text.indexOf`, `text.ordering`), or it is a non-parameter entry result. A
string list projected by `variant.field` counts as raw, just like a parameter.
It can be read by a join but cannot be returned unconditioned. A tagged
constructor can store an already conditioned list. When the static type of a
library `Map` does not establish the element type for `StringJoin`, JavaScript
checks the lowered lane, rank and tuple mark. For example,
`StringJoin(Map(show, args))` can use a recursive printer when its lowered
result establishes a string for each element.

`Characters(s)` and `GraphemeClusters(s)` are the region `text.chars`
(`_SYS.tchars`: the grapheme clusters of `s`, each conditioned), whose results
are the count of the clusters and the list of that length, so
`Length(Characters(s))` reads the count. `StringSplit(s)` and
`StringSplit(s, sep)` of strings are the regions `text.split` and
`text.split.sep` (`_SYS.tsplit`, `_SYS.tsplitsep`), and `UnicodeScalars(s)` the
region `text.scalars` (`_SYS.tscalars`, a list of integers), of the same form; a
`RegExp` separator declines. `IntegerDigits(n)`, `IntegerDigits(n, base)`,
`Divisors(n)` and `PrimeFactors(n)` of reals are the regions `int.digits`,
`int.divisors` and `int.primefactors` of that form, JavaScript only (CE-233),
and `FactorInteger(n)` of an integer is `int.factors`, whose elements are pairs;
the helper throws for an operand that is not a safe integer. `int.digits.width`
calls the same helper with a third operand. It adjusts the length before
reversing the least-significant-first digits (CE-3258). `FromDigits` uses the
`numeric-element` result rule. Its Horner sum has the integer lane when both the
digit list and base do. An untyped helper receiving a whole numeric list keeps
its lane and the actual static type of the list separately. `StringJoin(L)` and
`StringJoin(L, sep)` of a list are `text.joinl` and `text.joinl.sep`
(`_SYS.tjoinl`: each element conditioned, then joined). Each read of an element
preserves an absent element and conditions a present string. `text.elem`
(`_SYS.tel`, from 0) is the element of `listSource()`, which every list operator
reads at an index in range (the comment of `listSource()` names each caller),
and `text.at` (`_SYS.tat`) is `At`, `First` and `Last` (`at()` of `lower.ts`) of
an index that is not a constant in range of a constant length: from 1, from the
end when negative, `undefined` when the index is 0, not an integer or out of
range. So an input list is passed as the host gave it, with no walk and no copy
at the entry; a string for it throws (`plan.lists`). A value of `text.at` is
used as the needle of `text.indexOf`, by `text.isundef`, as the operand 1 of
`text.present`, as the yield of the `else` arm of an `if` whose condition is
`text.isundef` of it (`Coalesce`), or as a result of the entry. For `At(s, i)`
on a string, the source of `text.at` is the list from `text.chars`, as for
`At(Characters(s), i)`. These character reads can also feed `text.eq`, `text.ne`
and `text.render` directly. The latter renders an absent character as
`"missing"` before the rest of a `String` call. A compiled helper can also
receive a read when each use of the corresponding parameter is a search needle
or, for a character, a `text.eq` or `text.ne`. The check includes nested regions
and rejects any yield of that parameter, even from a single branch. It does not
follow forwarded arguments. A string read can also feed `text.render` or
`text.compare.read`. A `build` used once by `text.at`, `text.joinl.read` or
`text.joinl.sep.read` can yield such a read. The check walks back through
single-use scalar branches to their arms. It checks all other uses
independently. The second `text.at` preserves absence. Comparison by
`StringCompare` and joining can throw on absent text. Lowering chooses a
`may-fail` row for a comparison with a direct `text.at` operand or a join of a
build yielding a direct read or a conditional. A pass must leave these inside a
guarding branch. The conditional case is conservative: even when both arms
return present strings, the join can lose loop hoisting. The ordinary pure rows
do not accept possibly absent reads after the passes.

For a direct character read, default JavaScript uses `text.upper.read` and
`text.lower.read` to keep case conversion inside its guard. An integer
dictionary lookup accepts that read as a key. The helper checks for `undefined`
before testing ownership, so a missing character cannot select the string key
`"undefined"`. For `String`, an integer lookup tested for NaN and replaced by a
constant safe integer on absence counts as an integer even if the local has a
wider type.

An empty local built only by prepending one character or string at a time can
mix the two when every read joins the list. Lowering checks the uses of the name
and emits `text.joinl.read`. After optimization, `joinedOnly()` works backwards
from other consumers to the lists they read through element reads, branches,
builds and loop carries. A singleton list of a possibly absent character can
feed the join only if this walk finds no other consumer.

After the passes, `stringListRefusal()` also recognizes the true arm of
`1 <= i <= n` for a fixed upper bound and the same integer value `i`. A read
there of a literal list of at least `n` constant strings can feed any consumer,
including `text.chars` for a second index. The length alone cannot prove that an
element such as a dictionary lookup is present. Other uses of a possibly absent
read refuse. Supply a fallback with `Coalesce(At(L, i), "")` when appropriate.
`scalarize` writes an element-wise operation of a short static list
(`Equal(["a", s], "a")`) with `elem` reads, which `fold` replaces with the
elements; with `constantFold: false` they remain and refuse. `ListJoin` of a
string declines: the interpreter spreads its characters, where `source(x, true)`
makes one element. `Sort(L)` of a list of strings is the build of the elements
at the indices of `text.ordering` (`_SYS.tord`: the indices from 0 of the
conditioned elements, sorted stably by `cmpu`), and of characters
(`Characters(s)`) of `text.ordering.cp` (by `cmpc`); a list that holds both
declines. `Unique(L)` is the `filter` that `Unique` of numbers is ("Lists"),
with `text.eq` as its test (CE-1574). The elements of a list result are
JavaScript strings. `IndexOf(L, s)` lowers to `text.indexOf` for a flat list of
text and a text needle. Before the passes, `checkCharacterLists` checks each
call that lowered a boxed character list to a list of strings. A permitted
parameter is indexed with `text.at` or `text.elem` and its elements serve only
as search needles, directly or through one helper. This keeps the list and its
elements away from host calls and results. The length already has its own value.
`_SYS.tindex` conditions each element as it reads it, stops at the first match
and returns the one-based position or zero. Bigint mode converts that position
to a bigint. A search can lower literal characters to their text, also in a
captured list. This conversion stays local to the search so another use cannot
mistake a character for a string. For `StringJoin(At(L, Range(...)))`,
`text.joinl.at` reads the selected positions with `tat` and normalizes the
joined result without building an intermediate list of text.

Default JavaScript uses a positive position for `Contains` and `Element`. A
string collection supplies the list from `text.chars`. A literal list of strings
keeps the disjunction of equalities so constant keys can fold. An effect in a
scanned list declines, as for numeric searches. JavaScript still declines `Max`,
`Find`, `Reduce` and `Fold` of a list of strings, an element-wise operation on
one, a list of lists of strings and an input list returned as the result. A
constructed list can be carried in a loop, joined in a branch or returned from a
helper. Raw parameters and field reads must first pass through a conditioning
read. A field of a record (a `list` instruction of the lane `record`) and an
argument of a function of the host (`call.host<k>`) hold a list of strings as it
is: the host receives its `List` (`boxValue()` of `print-js.ts`; CE-1906).

Code that reads or gives a string, or a list of strings, has `strings: true` and
`shippable: false`: `broadcast()`, `broadcastAsync()` and the batch loaders of
the runtime (`loadBroadcast()`, `loadBroadcastSlice()`, `loadBroadcastAsync()`)
throw a `TypeError` (a batch is of numbers).

## The rows lane

The lane `rows` holds the value of `Chunk(L, k)`, `Partition(L, n)` and
`Partition(L, p)` whose rows can have different lengths ("Lists", the list
operators), on JavaScript only (CE-1549): a JavaScript array of plain arrays of
numbers or booleans, of the shape `[]`, which no numeric row names. It is made
by `rows.chunk` and `rows.partition` (`_SYS.chunk`, `_SYS.partition` of
`javascript-runtime.ts`, which check the count, a `RangeError` where the
interpreter leaves the form unevaluated, and make each row with
`Array.prototype.slice.call`, so that a row is a plain array also of an
array-like input) and by `rows.pair` of the two groups of a predicate (two
filters of the indices, `[$0, $1]`). A signature whose result is the lane gives
`{ lane: 'rows', shape: [] }` and compares the shapes of no operand
(`resultType()`). The list `L` is an input of the entry or a literal `List`
(also a name whose value is one), of reals, integers or booleans: the
interpreter holds it whole. Another list (a `Range`, a `Map`, a `Filter`, a
local, a parameter, a positional input) declines: past `maxCollectionSize` the
interpreter leaves `Chunk` and `Partition(L, p)` of a lazy list unevaluated
(`Chunk(Range(1, 10001), 2)`).

A value of the lane that `Chunk` or `Partition` makes is admitted only as an
entry yield used once (`Profile.resultOnly` of JavaScript; `Profile.scalarLanes`
refuses a list of them): a root `Block` that returns it, a local of type
`unknown` that holds it, `Coalesce` and `AssertPresent` of it, an `If` whose arm
`fold` takes, and a root `Tuple` of it and an element of another shape
(`Tuple(Chunk(L, 2), L)`, a multi-result entry). Every other reader checks its
lane and declines, finds no signature, or makes a value that the use check
refuses: `Rank`, `Shape`, `Flatten`, `Transpose`, `Max`, `Sum`, `First`,
`ListJoin`, `PointList`, `List`, `Length` of a local that holds it, a call of a
user function with it as an argument, arithmetic and comparisons; an `If`
between two values of the lane (`If(x > 0, Chunk(L, 2), Chunk(L, 3))`), a
`Tuple` of it and a scalar (`Tuple(Chunk(L, 2), x)`: "a record with a field of
lists of rows of two lengths") and a `Tuple` of the value twice (`cse` makes one
value used twice). `IsMissing` of it is `False`, the interpreter's value (with
no pass the producer stays, and it declines). No pass has a case of its own for
the lane.

An input of a list of lists of integers or reals whose two lengths are not
stated (`list<list<integer>>`, `list<list<real>>`; `rowsElementLane()` of
`lower-functions.ts`) is of the lane too, on JavaScript only (CE-1607): an input
read by name, a positional parameter of a root function literal, a parameter of
a user function of that type, such an input that a user function reads
(`capture()`, #638), a part of a tuple input read part by part (above), and a
typed parameter of `Apply`, which binds its argument whole as a parameter of a
user function does. An element type `number` is a real, except in the mode
`complex` (`rowsElementLane()` with `wide`). A parameter of a user function
whose type states no lane (`g: list`, or no type: `point` of `signatureTypes()`)
can take a nonempty numeric list of rows before the literal becomes a record of
unequal widths. `readsRows()` selects this layout for a map or a dynamic index.
A copy or constant projection keeps the positional layout. The specialization
key includes the element lane for these open bindings (CE-3268). The parameter
is of the lane when the argument of its first call is (`rowsAt()` of
`lower-functions.ts`, where the interpreter binds the argument whole), with the
lane of the elements of that argument; such a name has no type of rows, so the
readers below take the lane of its elements from the parameter it binds
(`rowsLaneOf()`, `rowsElements`), including a parameter that can hold a record.
Open row bindings specialize by proven matrix width as well as element lane
outside recursive cycles. The key distinguishes a uniform width from a uniform
width with a proven first row. In a loop the lowering tries the initial
uniformity, reads the current width from the loop parameter and checks the back
edge. A failed proof restarts lowering without that trial. A tuple result
carries uniformity per field, so the caller can read each width from its own
field. A completed call can also forward a proof from `provenInteger()`,
including the count of rows. The body can return a local table or a
comprehension as rows when it has no result constraint. In that case the lowered
rows establish the element lane. For flat lists, `listValues` tracks the
container made by a numeric gather or held by a list local written in place. A
completed call forwards that fact. At a nonrecursive untyped parameter it
supplies `list<unknown>` to `heldArgument()` when the argument type is open. A
rank-one value alone can be a range. With a declared type the existing result
checks apply, and a result of type `list<list<any>>` that such a body gives is a
list of rank 2 of reals or integers (`grid` of `signatureTypes()`) (CE-1721). A
variable of the engine of that type that a root function literal assigns is a
positional parameter of the lane (`assignedNames()`, `Program.assigns`). It is
the host's array of arrays, whose rows can have different lengths, and it is
read in five ways: the element `At(At(g, i), j)` (`rows.at`, `rows.at.int` on
the lane of the elements; `_atr` of the JavaScript printer, NaN where `i` is out
of range of `g` or `j` of its row, from the end when negative, as `At` of a
number). The same cell read serves `At(g, i, j)` with scalar numeric indices,
including a numeric matrix presented as rows by `rowsOfMatrix()`. The next way
is row by row, as the rows of a `Chunk` (`chunks()` of `lower-lists.ts`, #638):
the count of the rows is `rows.count` (`g.length`) and the row `i` the build of
`rows.len` (`g[i].length`) elements `rows.get` or `rows.get.int` (`g[i][j]`),
each index from 0 in range, so `Map` whose value for a row is not a list,
`Length`, `Count`, `IsEmpty`, `IndexWhere`, `Fold` and `Reduce` over `g` read
it; the row `At(g, i)` at an index known at run time (`row()` of `chunks()`),
also when the index is fixed by `First`, `Second`, `Third` or `Last`. These
accessors share `readRow()` in `lower.ts`. The operation `rows.row` (`_rowr`) is
the index from 0 of the row, from the end when `i` is negative, -1 out of range,
and the row is the build of `rows.rowlen` (`_lenr`, 0 at -1) elements
`rows.get`, so `At`, `First` and `Last` of an element of an absent row are NaN;
`Flatten` of `g` to a depth other than 0 (`flattenRows()` of
`lower-matrices.ts`, CE-1734): the region `rows.flat` or `rows.flat.int`, whose
results are the count and a new list of the elements of the rows in order, which
every reader of a list reads (depth 0 preserves the rows); and an argument of a
call at a parameter of that lane, which takes it whole. The interpreter's absent
row is `Missing`, and `Length` of it is `Missing`: `rowLengths` of `lower.ts`
maps the count of the build to `rows.rowlen.nan` (NaN at -1), which `Length`
reads (also of a local that holds the row, of its `Reverse`, which keeps the
count, and of its `Rest`, whose count `lower-lists.ts` maps too) and `absent()`
tests, so `IsMissing` and `Coalesce` give the interpreter's value. An `If` or a
`Coalesce` of such a row maps the count that its join makes to the
`rows.rowlen.nan` of the arm taken (`branch()`). `AssertPresent` of the row and
the row as the result (`result()`) or as the value of a user function's body
(`fr := (g, k) ↦ g[k]`), a list of no element where the interpreter gives
`Missing`, decline; so does a row carried by a loop (`carry` of `loop()`,
`start` and the step of `reduceBy()`), whose carried count is a new value that
`rowLengths` does not name; a reducer of an absent row is unspecified (`Sum`
gives 0). A row of a `Chunk` or a `Partition` is read at a constant index in
range of a constant count only. Every other read of the name declines
(`symbol()` of `lower.ts`, which admits only the occurrence that `wholeRows()`
lowers): arithmetic, an argument of a parameter of another type, and a list that
the program makes at such a parameter (`sq(sq(g))`). A value whose rows have one
length is read as a matrix there instead (below, `asMatrix()`). A list of lists
of booleans, the interval mode and GLSL decline the input, and the bigint mode
one of reals (`rowsElementLane` of the lowering context gives no lane for it
there; "The `bigint` mode"). The entry checks it as a list (a string or a typed
array is refused), and a batch shares it between its cells.

A value of a matrix type of no stated dimensions (`matrix`, `matrix<real>`,
`matrix<integer>`; `isFreeMatrix()` of `lower-functions.ts`) is such an input
too at a typed parameter of `Apply`, a parameter of a user function, an input
that a user function reads and a variable of the engine that a root literal
assigns, with one more fact: its rows have one length, the length of its first
row, the operation `rows.width` (`$0.length === 0 ? 0 : $0[0].length`), which
the compiled code does not test (R5: a value with rows of different lengths is
outside the type, and the engine refuses one as its value). It is made where the
parameter is made: in the entry body (`b.entryOp()`, which records a pure
operation so that a later `b.op()` of the same operand is that value, as
`before()` makes it again) or at the start of the body of a user function, and
is the value's `rowWidths`; its `rowCounts` is `rows.count`. So every reader of
the lane reads it, a row read by `chunks()` has that length (a `Map` of each
element keeps the fact), and the matrix operators read it ("Matrices"). An input
of the entry (a name read at the entry, a positional parameter of a root
function literal: `input()` of `lower.ts`) is not a parameter of the lane: it is
a list of rank 2 of reals or integers of the shape `[{v: r}, {v: c}]`, with two
length parameters before it, its number of rows and the length of its first row
("Matrices", a matrix of run-time size). The readers of the lane read it as its
rows, the operation `rows.of` (`$0`: the same array of arrays), whose
`rowCounts` and `rowWidths` are `r` and `c`; that value is the binding of the
name. Its two lengths are parameters, where the count of the other values of the
lane is an operation made where it is read (`rows.count`), so two forms compile
for it that decline for them: an `If` with no else whose list arm reads it
(`If(n > 0, Map(r ↦ Sum(r), M))`, a list of NaN where the condition is false, as
for an input of type `list<real>`), and a `Sum` whose term is a list made from
it (`Sum(k · Map(r ↦ Sum(r), M), k, 1, 200)`).

A read of a value of the lane whose rows have one length (`rowWidths`) and whose
elements are reals or integers (`rowsElements`) that no reader of the lane
admits is a read of a matrix: `symbol()` and `wholeOnly()` of `lower.ts` give
`asMatrix()` of it, a list of rank 2 of the shape `[{v: r}, {v: c}]` of its
number of rows and the length of its rows. For an input of the entry it is the
parameter that `rows.of` reads (`matrixOf`); for another value (a parameter of a
matrix type, a `Transpose`, a product, an `Inverse`, a table that the program
builds, a `Map` or a `Filter` of rows of one length) it is the region
`rows.matrix` (`rows.matrix.int` of integers), whose body is empty: the same
array of arrays (`const v = g;`), the reverse of `rows.of`. So the operations
that thread over a list thread over it ("Matrices", the operations on the
elements), and `Add(Transpose(M), B)` compiles. A value of the lane with no such
fact (an input of type `list<list<real>>`, a join, a value that a loop carries)
still declines. An argument at a parameter of a matrix type, of a user function
or of `Apply`, must have rows of one length (`matrixRows()` of `lower-lists.ts`;
at a parameter of the lane `rows` of another type, `list<list<integer>>`, a list
of rank 2 is taken as its rows the same way, #638; `List()` there is the list of
no row, `rowsList()`, of the lane of the declared elements, CE-2571): a value of
the lane with the fact is taken as it is, and a list of rank 2 of reals or
integers (a matrix of stated size, a literal, a build of a constant row length)
is taken as its rows, a `rows.build` of them (`asRows()`) whose `rowCounts` and
`rowWidths` are its two lengths; a `list<list<real>>` input, a value whose rows
can differ (a `Filter` inside the rows) and a join decline ("…, a matrix, whose
rows can have different lengths"), since the interpreter gives
`incompatible-type` for rows of different lengths.

At a named function's list-of-lists parameter, `matrixAt()` distinguishes
arguments with a proved common width and positive row count in `laneKey()`. The
body reads the width from its own parameter. The key records only the proof, so
different matrix sizes can share the same body. A function on a cycle of named
calls keeps the generic binding (`callsBack()`). Any call that reuses a
specialized body must supply both facts again (`checkRows()`).

A completed nonrecursive JavaScript call preserves the proof of uniform width
when its body has one. The caller uses `rows.width` on the returned value, since
the body's width expression can refer to local values. A result annotation alone
supplies no proof. The element `number` is a real outside the mode `complex`; a
matrix of one stated dimension (`matrix<real^2x?>`), of complex numbers or of
booleans, GLSL and the interval mode decline the input, with its type in the
cause, and so does the bigint mode one of reals. A matrix type of stated
dimensions (`matrix<real^2x3>`) is a list of rank 2, as before.

A list of lists of real or integer numbers that the program makes, whose rows
have a run-time length, is of the lane too, on JavaScript outside the interval
mode (CE-1736, #638; of integers in the bigint mode). A `Map` (also of several
lists, and a `Comprehension`: `over()` of `lower-lists.ts`) whose value is a
flat list of a length that is not a constant (`runTimeRow()`) builds it in the
region `rows.build`, an array of the rows; a `Filter` (or a `Comprehension` with
a condition) that keeps rows is `rows.filter`, which pushes each row kept. The
lane of the elements is in `rowsElements`, not in the op: one region for
integers and reals. The value is gated as an input is (`rowsParams`): it is read
whole only where `wholeRows()` admits it, by a reader of its rows (`chunks()`,
which reads any value of the lane through `rowsOf()`: `Map`, `Filter`, `Length`,
`Count`, `At(At(v, i), j)`, `Flatten`, `Reduce`, `Fold`, `FlatMap`), at a
parameter of that lane, as the value of a local and as the result. A `Block`
(its last statement), an `If`, a `Which`, a `Coalesce`, a `Typed`, a
`WithRandomSeed` and an `Apply` of a function literal (its body, when no
argument is mapped over) pass the admission to the operands that give their
value (`passesWhole()` and `wholeOnly()` of `lower.ts`); every other read is a
read of a matrix where the rows have one length (`asMatrix()`, above), and
declines otherwise ("a list of lists of run-time length read whole other than by
a reader of its rows …"). The join of two arms of the lane (`branch()`) is of
the lane, of reals where one arm is. A call of a user function whose body is
such a list (`step(g: list<list<integer>>) = map(r => map(x => x + 1, r), g)`)
is of the lane, so `step(step(g))` compiles. A local that holds such a list is
written again by an `Assign` of another one (`assign()`, `Binding.rows`), and a
`Loop` carries it as one value (`carry` of `loop()`), whose parameter has the
lane of the elements of the local; a write of reals to a local of integers puts
the local on the real lane from its declaration (`WidenList`). A `Reduce` or a
`Fold` from such a list carries it the same way (`reduceRows()` of
`lower-lists.ts`): each step must give one, and a step from integers that gives
reals puts the accumulator on the real lane (a trial lowering, as for a scalar).
A `List` literal whose elements are flat lists of reals or integers, one of them
of a run-time length (`List(Map(i ↦ i + 1, P), List(Length(P)))`), is of the
lane too (`rowsLiteral()` of `lower-lists.ts`: the `list` instruction of the
lane, `[a, b]`); a literal whose rows all have constant lengths keeps its list
of rank 2 or its record of lists ("Records"). `Join` and `ListJoin` of lists of
lists, one of them of the lane, are the rows of the operands in order
(`rowsJoin()`, the operation `rows.join`, `[...$0, ...$1]`), a list of rank 2 of
numbers read as its rows (a `rows.build` of them) and a literal that is a record
of flat lists of numbers (`[[]]`, `[[1], [2, 3]]`) as the `list` instruction of
them (`besideRows()`, #638); `Append(a, r_1, …)` of such a list `a` and flat
lists is `a` joined with the literal of the `r_i`. A `Reduce` or a `Fold` from
`List()` whose static type is a list of lists of numbers first tries an
accumulator of the lane from an empty list of rows, the lane of its elements the
body's (`reduceRows()`); a body that declines there takes the path of a flat
list (in `cx.attempt()`, as the rows paths of `Join` and `Append` are, so that
an operand is lowered once). A `rows.build` or a `rows.filter` whose row length
is a value made before the region, or made in it by pure operations of such
values and constants, records "every row has this length" in the side table
`rowWidths` (the operations made again after the region, where an equal
operation of equal operands is one value), and a `rows.build` records its count
in `rowCounts`; `rowsOf()` reads both, so a `Map` of each element of such a
value, a `Filter` of it and a local that holds it keep the fact. A join of two
arms, a value that a loop carries, a call, a parameter of a type other than a
matrix type (above), a join of lists and a literal have none. The matrix
operators read the fact ("Matrices"). A row of the lane at an index known at run
time is an element of such a list (`Map(i ↦ At(g, i), Range(1, n))`), the empty
build that `row()` gives out of range where the interpreter keeps `Missing` (a
caveat, #638). Declined: elements that are booleans, complex numbers, points or
strings, a list of such lists (rank 3), a step of a `Reduce` from one that gives
another value, `Scan` of one, a `List` literal of a row and a scalar (a record),
a `Join` of such a list and a flat list, an `Append` of a scalar, a parallel
`Assign` of a local that holds one, the matrix operators of one without the fact
(`Transpose(v)`: "its rows can have different lengths"), GLSL and the interval
mode.

A user function whose result type is such a list (declared, or inferred from a
body `Map(i ↦ Map(j ↦ …, Range(1, n)), Range(1, n))`) has the type of its body,
which must be a list of rank 2 of integers or reals (not of points), of the
lengths that the body settles, or a value of the lane `rows` that the body makes
(above). A `build` whose element is a list of a length value that is a constant
(the count of `Range(1, 32)`, made in the region) has an element of that number
of elements (`region()` of `lower.ts`), so
`Map(i ↦ Map(j ↦ i·j, Range(1, 20)), Range(1, 20))` keeps its two loops and is a
list of 20 lists of 20; an element of a run-time length is `rows.build` (above).
So one step of the Game of Life on a 32 × 32 grid,
`step(g: list<list<integer>>)` with `n = 32`, compiles for a root literal
`(g: list<list<integer>>) ↦ step(g)` and for `step(G)` with `G` declared
`list<list<integer>>`.

Code whose result is of the lane has `rows: true` and `shippable: false`:
`broadcast()`, `broadcastAsync()` and the batch loaders of the runtime
(`loadBroadcast()`, `loadBroadcastSlice()`, `loadBroadcastAsync()`) throw a
`TypeError` (a batch writes numbers); `run()`, `runtime.load()` and `runAsync()`
return the arrays. Declined: the lane on GLSL and in the interval mode; a list
of points, of complex numbers or of colours (`Chunk(P, 2)`). A literal list of
rows of two lengths, `List(List(x, y), List(z))`, is a record of two lists
("Records"), an array of arrays on JavaScript.

### Rows of integer pairs

At a bare `list` parameter, `argument()` can bind a literal list of rows of
integer pairs as a positional `List` record. It reuses the lowered operands,
including for a rectangular literal whose tuple mark is on axis two. The record
fields and marks enter the specialization key. `pairLayout()` checks the fields
again at a read. An unmarked empty list fits alongside a marked row. A
two-element list in place of a pair does not.

Only iteration and indexed reads use the `rows.record` view from `pairRows()`.
The row build reads each cell with `rows.get.pair` (`g[i][j]`, an integer point
of width two) and marks the row as a list of tuples. This view never registers
the table as numeric rows. `readRow()` preserves the length of an absent row
separately from the empty build. When `Rest`, `Most` or `DeleteAt` keeps a field
of a positional list, `records.field()` recovers its carried length or makes an
empty build for a field of length zero.

## The `bigint` mode

`mode: 'bigint'` (JavaScript only) computes every integer as a JavaScript
`bigint`, so a program of integers is exact at any size: `Mod(n, 10)` at
`n = 2^60 + 1` is `7n`. It is not a lane of the IR. The lowering takes, for each
row, a signature whose result is an integer, a boolean, a string or an element
(`signatureOf()`), and the printer is a second `Syntax` (`JS_BIGINT` of
`print-js.ts`) in which an integer literal is `5n` and each operation it spells
is exact on `bigint` values, with the helpers of `bigint-runtime.ts` (members of
`_SYS`): `Add`, `Subtract`, `Negate`, `Multiply`, `Abs` (`babs`), `Mod`
(`bfloorMod`; the truncated remainder `a % c` of JavaScript, `mod.int.trunc`,
where `c` is an integer constant other than 0 and either every read of the value
compares it with 0, as in `Mod(n, 3) = 0`, or `a` is `nonnegative()` and
`c > 0`: `truncates()` of `print.ts`), `Divide` (`bexactDiv`, below), `Max`,
`Min` (`bmax`, `bmin`), `Sign` (`bsign`), `Power` (`bpow`), `Factorial`
(`bfactorial`), `Binomial`, `Choose`, `GCD`, `LCM` (`bbinomial`, `bgcd`, `blcm`,
rows of the integer lane only), `BitAnd`, `BitOr`, `BitXor`, `BitNot` (the
`bigint` operators), `BitShiftLeft`, `BitShiftRight`, `BitGet`, `BitLength`,
`BitCount`, `BitRotateLeft`, `BitRotateRight` (`bshiftLeft`, `bshiftRight`,
`bbitGet`, `bbitLength`, `bbitCount`, `brotateLeft`, `brotateRight`), the tests
of integers `IsPrime`, `IsComposite`, `IsSquare`, `IsTriangular`, `Divides`,
`Congruent` (`bisPrime`, `bisComposite`, `bisSquare`, `bisTriangular`,
`bdivides`, `bcongruent`), `IsCenteredSquare`, `IsOctahedral`, `IsHappy`,
`IsPerfect`, `IsAbundant`, `IsPerfectPower`, `IsSquareFree` (`INTEGER_TESTS`,
`_SYS.btest`, which the default mode calls too, on a `bigint` of its double),
`IsOdd` and `IsEven`, the exact functions of integers (below), `FromDigits`
(`bfromDigits`), the comparisons, `And`, `Or`, `Not` (and the connectives made
of them), `If`, `Which`, `Block`, `Sum` and `Product` with integer bounds,
`List`, `Range`, `Length`, `At` (`bat`), `Sort` (`bsort`), `Map`, `Filter`,
`Reduce`, `ReplaceAt` (`bwix`), `Unique`, `Contains`, `IndexOf`, `Element`,
`StartsWith`, `EndsWith` and `ContainsSequence` (their equality has no test of a
NaN element: no value of the mode is NaN, and `isnan` has no spelling there),
`Max`, `Min` and `Mean` of a list, `Find`, `Loop`, a list local that its block
writes in place or whole ("Lists"), user functions with integer parameters
(declared, as `(integer) -> integer`, or of no declared type), and a root
function literal with integer parameters, the operators of the string lane
(below), records and dictionaries (below), the matrices of integers ("Matrices":
`matdet.int`, `_SYS.bdet`, and `matpow.int`, `_SYS.bmatrixPower`), and the lists
of lists of integers of run-time length (the lane `rows`, below). A closed node
is the exact value of `evaluate()` (`N()` of `2^70 + 1` is rounded); a closed
node whose value is not an integer (`Mod(5, 0)`, `(−1)!`) is lowered as written,
so its helper throws the pole where it is evaluated.

What the mode does not have is tested by `fullRuntime` (`capabilities.ts`). It
is one field, not one for each reason, because the tests have no shared reasons.
Each of the 189 tests was turned on alone in this mode, on the programs of the
compiler and Epsil tests and on 180 Epsil corpus and application programs. No
program of the corpus or of the applications compiled because of one test, or of
a chain of them. 43 tests let a test program compile, most of them one to six
programs each; 5 make programs decline that compile today; and some give wrong
code: a `TypeError` from a mix of `bigint` and double, and, for three tests
together, `Sum(do { q(v) = v + x; q(1) }, x = 1..3)` is 6, not 9. So remove one
of these tests only for a program that needs it, with its own values checked.
Lengths and indices are not JavaScript numbers in this mode: a missed conversion
gives a wrong boolean (`5 === 5n` is false), not an error.

Every number is an integer, also a loop index, a list index and a length, and
the code converts with `Number()` where JavaScript reads a number (an element at
an index, `$0[Number($1)]`, the length of a build) and with `BigInt()` where it
gives one (the length of an array, `BigInt(L.length)`). A loop and a build count
with a number (`counters` of `Syntax`): the guard reads the exact `bigint` count
(`k_c`), which is converted once (`k_n`), and the passes are counted with the
number `k_i`. The index `k` is a value only where the body reads it: the printer
then declares it at the top of the body, `k_lo + BigInt(k_i)` (`BigInt(k_i)`
from 0, and in a short loop of constant bounds, which counts from its first
index), so it is exact at any size. An element read at an index that counts from
0 (`elem`, also in a `map`) reads the number, `L[k_i]`, an `elem` at an integer
constant reads that number, `L[3]` (`print.ts`), and a loop whose index nothing
reads, such as a `while`, declares none.

The mode writes out the sums of constant bounds and the short lists as
JavaScript does ("Lists"; `map(steps, [1, 16, 12])` is three calls, with no
array), and runs the passes of JavaScript, with the effects of its operations
(`bigintRows()` of `print-js.ts`). An operation whose spelling can throw in the
mode is `may-fail` there, where the other modes give NaN and the row says
`pure`; so no pass evaluates it before its guard (`m != 0 ∧ Mod(n, m) = 1` at
`m = 0` is `False`), in a loop of no pass, or where the program does not. The
rule is `bigintFailure()`: a spelling can throw when it calls a helper that can
throw (`HELPER_FAILURES` of `bigint-runtime.ts`), or holds `/`, `%`, `**` or an
element read (`[`, which gives `undefined` out of range, on which the next
operator throws); `+`, `-`, `*`, a comparison, a connective and a bit operator
cannot throw below the engine's BigInt size limit (a known limitation of
`COMPILATION-MODEL.md`). A helper that throws only at a zero divisor
(`bfloorMod`, `bfloorDiv`, `bremainder`, `bcongruent`) is `pure` where the
divisor is a constant other than 0 (`failsAtZero`): the body of
`Filter(1..n, k → Mod(k, 3) = 0 ∨ Mod(k, 5) = 0)` cannot fail. A failure gives a
value (a pole, or a `RangeError`), so two failures keep their order (the pass
option `bigint`), except across a build that `forward` reads at its place
(below): `invariants` moves an instruction that can fail only when no
instruction that can fail stays before it in the body
(`Sum(Mod(k, m) + n!, k = 1..j)` at `m = 0` and `n = −1` is the pole `NaN` of
the first pass, not the `Infinity` of `n!`), and `cse` merges an operation that
can fail with an equal visible one, which failed if it would. `filters` counts
the elements of a filter whose body can fail in a loop at its place
(`CountIf(2..n, d → Mod(n, d − m) = 0)` builds no list), and fuses such a filter
with the loop of a reduction where only pure instructions are between them and
in that loop, as in the other modes ("Lists"). A search stops at the element
that decides: `All(2..IntegerSqrt(n), d → Mod(n, d) ≠ 0)` stops at the first
divisor, and `Find(1..n, a → Mod(c, k − a) = 0)` gives the first match where the
divisor is 0 at a later element, which the code with no pass computes (the
pole). `fold` computes exactly (`bigintFold()`: the spelling with the helpers of
the mode, never a double), and does not fold an operation that would throw; it
folds an operation that can fail where its value on the constants is one of at
most 64 bits (`2^63` of `2^k` written out at `k = 63`, not `2^100`, which keeps
its call, nor `Mod(7, 0)`, which keeps its pole), and computes it only where
each operand is at most 256 in magnitude, or of 64 bits for a division or a
remainder (`cheaply()`): `100000!` keeps its call without being computed. The
pass `loopReads`, of the mode only, writes an `at` at an index that the bounds
of its loop, build or filter prove in range as an `elem`: the first index is a
constant, the last one a constant or a count less 1 (the count of `Range(a, b)`
of a constant `a` too), and the read adds a constant, through a chain of `+` and
`−` of constants (`J[k − 1]` of `k` in `Range(2, Length(J), 1)`). A range of no
step proves nothing: `Range(1, 0)` is `[1, 0]`. `L[i]` of
`for i in 1..length(L)` then reads `L[k_i]`, the number that counts the passes,
with no `bigint` and no call of `bat`. Another read keeps `bat`: no check before
the loop is written. `forward` reads a build at its place also where its body
reads an element of a list at the index of the build, below a length at most
that of the list (`inRange()`: `atMost()`, also through the check of two
lengths), as an `elem` there cannot fail: `Sum(L·M)` of two lists of run-time
lengths builds no list. `forward` also reads at its place a build whose body can
fail but has no effect (`Sum(Map(k → k^k, 1..n))` builds no list: `bpow` is in
the loop of the sum), in every mode ("Lists"), where its one read is an `elem`
at the index of the one loop, build or filter between them (conditionals aside)
that counts from 0 to at most the length of the build (`reads()`), and no
instruction from the build to the read has an effect (`inStep()`). The body then
runs at a subset of the indices of the build, at each at most once and in order,
after the instructions of the reader before it. So the code can only lose a
failure, at an index that the reader does not reach (an exit, a shorter count, a
condition that is false: the interpreter makes the list and does not read that
element, and the value is its value), or report another failure first (the
reader's: both give no value). One read that runs once for each run of the build
(`First`, `Last`, `At` at any index) computes the body at that index in every
mode ("Lists"); out of range, where no body runs, `At` of integers is the pole
of an absent integer (`absent.int`, `_SYS.babsent()`), put where the read was.
Every other read keeps the list: an `elem` at another index of a loop, a view
read twice, and a read after an effect (a write of a list local, which would
then run before the failure). A list local written in place is never read in the
body of a build: its reads and writes are effects, and a function literal that
reads it declines.

The string lane is the one of JavaScript ("The string lane"), with the same
rows, regions and helpers, and the lowering of a user function reads a text
argument and a list of strings as there (`strings` of `functionLowering()`,
where `javascript` stays false for the kinds that the mode declines). The
spellings are `TEXT_BIGINT` and `TEXT_REGIONS_BIGINT` of `print-js-text.ts`,
those of JavaScript except at a boundary with an integer: an integer that a
helper gives (`text.length`, `text.compare`, `text.cmpu`, the indices of
`text.ordering`, the code points of `text.scalars`, the count of a region) is
converted with `BigInt()`, and one that a helper reads (a count, a width, an
index of `text.elem` or `text.at`) with `Number()`, which is exact to 2^53 and
beyond it a number out of every range that the helper reads, so the helper gives
what it gives there (`undefined` for `text.at`, a `RangeError` for a count).
`text.num` (`String` of an integer, `stringOf()` reads every value of the
integer lane, which is exact) is `_SYS.bstr`, the text of `numberToString()` of
`numerics/strings.ts` of the integer as the engine holds it (a machine number in
the safe range, else a `bigint`, which it writes with an exponent past five
trailing zeros: `1e+30`). `IntegerString` is `_SYS.bintstr` and `_SYS.bintstrw`,
every digit of the `bigint`. With a base, `NumberFrom` always returns an integer
(`text.numfromb`). Only the JavaScript representation changes. Without a base,
it has a second signature for an integer result (`text.numfrom.int`), which only
the mode takes (`signatureOf()` refuses a real result there): `_SYS.bnumfrom`
reads an integer numeral exactly (also with an exponent from 0: `"12e3"`),
throws a `RangeError` for a numeral with a decimal point or a negative exponent
(the interpreter's decimal), and the pole for `oo` and `NaN`; `_SYS.bnumfromb`
reads a numeral of a base exactly. A helper of `text-runtime.ts` throws in the
mode where it throws in the other modes, which the effect of its row states:
`bigintFailure()` classes it as one that cannot fail. A discharge of a string
(`text.isundef`, `text.present`) compiles, as on JavaScript: the absent string
is `undefined`, not a pole.

Records and dictionaries are those of JavaScript ("Records"; the field `records`
of `capabilities.ts`; an opaque field and a table of rows need `fullRuntime`,
which the mode does not have): an object of the fields, a field that holds an
integer a `bigint`. The spellings are those of JavaScript (`field`, `field.len`,
`nothing`, `lookup.string`, `span.count`), except `lookup.integer`,
`_SYS.blookup`, whose key that the dictionary does not own is the pole `NaN`
(the double mode gives NaN), and `bigintRows()` classes `field` and `field.len`
as reads that cannot fail: the printer spells them at a constant index of the
record's type. `admits()` refuses a record whose field, at any depth, is of a
lane that the mode does not hold (`refusedField()`), so a field declared `real`
declines as a real does. A list of records sorts by the keys of `By` (`byKeys()`
of `lower-lists.ts`; `precedes()` is `Less`, no value of the mode is NaN): of
one key `ordering` (`_SYS.bordering`, the indices from 1 as `bigint` values), of
several the region `sortby`, whose indices are `bigint` values and whose
comparison `Array.prototype.sort` reads with `Number()`; a comparator of `Sort`
is the same region, with no test of NaN. A membership stage and a dictionary
stage of `Pipe`, a dictionary of pipe branches, `Keys`, `DictionaryFrom` and a
loop over the keys of a dictionary compile as on JavaScript.

The lane `rows` is the one of JavaScript ("The rows lane", "Matrices"), of
integers only: `rowsElementLane` of the lowering context gives no lane for a
list of lists of reals, so an input or a parameter of such a type declines as
another real does, and a row that the program makes of reals has a real element,
which `admits()` refuses. A row is the array of its `bigint` elements; the
count, a length and an index are `bigint` values. The spellings of `JS_BIGINT`
convert at each boundary with JavaScript: `rows.count` and `rows.len` are
`BigInt($0.length)` and `BigInt($0[Number($1)].length)`, the length parameter of
the rows of a matrix input is `BigInt` of the length of its first row (`width`
of the syntax), and `rows.get.int` is `$0[Number($1)][Number($2)]`; at the
counts of a build or a loop (`counters`), `rows.get.int` and `rows.len` read the
numbers. `rows.at.int` is `_SYS.bat(_SYS.bat(g, i), j)`, the pole `NaN` out of
range of the list or of its row, where the interpreter gives `NaN` or `Missing`
(`matrixElement()` of `lower.ts` reads `At(g, i, j)` of a value of the lane with
it); `rows.row` is `_browr`, the position from 0 as a `bigint`, `-1n` out of
range; `rows.rowlen.nan` throws the pole `NaN` (`_SYS.babsent()`) for an absent
row, the interpreter's `Missing`; `rows.chunk`, `rows.partition`, `rows.chunks`
and `rows.size` call the helpers of JavaScript with `Number()` of the count;
`rows.flat.int` gives its count as a `bigint`; `rows.power` is
`_SYS.bmatrixPower`. The entry converts the `number` cells of an input of the
lane in a copy (`bigintLists`), as for a list of integers. The spellings that
hold an element read or a helper can throw (`bigintFailure()`), so their
operations are `may-fail` in the mode. Declined: rows of reals, `rows.product`
(a kernel of doubles, which the mode does not spell: a product of a stated size
is written as builds and sums), the kernels of doubles (`Inverse`,
`LinearSolve`, `Norm`, `RowReduce`, `MatrixRank`, the decompositions), a part of
a tuple input of the lane (`tupleParts()`) and each case that JavaScript
declines.

The exact functions of integers are the functions of
`numerics/integer-functions.ts`, which the interpreter calls too: `IntegerSqrt`,
`Totient`, `MoebiusMu`, `PrimeNu`, `PrimeOmega`, `Sigma0`, `Sigma1`,
`NextPrime`, `Ackermann`, `LucasL`, `CatalanNumber`, `Subfactorial`,
`BellNumber`, `NPartition`, `Stirling`, `Eulerian`, `JacobiSymbol`, `PowerMod`,
`ModularInverse` and `DigitSum` (`INTEGER_FUNCTIONS`, `_SYS.bint`), and the
lists `FactorInteger`, `PrimeFactors`, `Divisors` and `IntegerDigits`
(`INTEGER_LISTS`, `_SYS.blist`). Where the interpreter leaves the call
unevaluated or returns a symbolic tower for `Ackermann`, the value is the pole
`NaN`. On doubles, the ones with no kernel of their own call the same function
(`exactly()` of `javascript-runtime.ts`): the operands must be in the safe
range, and the result is the nearest double. `FactorInteger` is the region
`int.factors`, a list of pairs.

A value of no declared type is an integer. An input whose binding declares no
type (`readAs()`, `integerRead()` of `lower.ts`, the one place where the type of
an input, and so its lane, is derived for every reader) is read as `integer`
when its inferred type is `unknown`, `any` or a number type, and as
`list<integer>` when it is a list of numbers; the report (`Program.inputs`,
`freeSymbolTypes`) gives that type. An inferred type of another kind (a boolean,
a collection of no settled shape) is kept. A parameter of a user function of no
stated type (`signatureTypes()` of `lower-functions.ts`, `untypedAt`) whose lane
is real or complex is on the integer lane, and keeps the shape of its argument
(`point`, `open`); so is a parameter declared a list whose elements have no
stated type (`xs: list`, `untypedElements()`), whose list of numbers is a list
of integers, while `list<number>` keeps its lane and declines; an inferred union
of a parameter, as `collection<any> | value`, is a parameter of no stated type,
as on JavaScript. An inferred result of a real or complex lane, a scalar or a
list, is an integer or a list of integers, which a recursive call takes and
which the body must give, and the first recursive call of a function of no
result type assumes an integer (`fn.guess`). A declared `real`, `number`,
`rational` or `complex` keeps its lane, and declines.

The absent value of a number, where the interpreter gives `NaN` or `Missing` (an
`If` with no else and a `Which` with no `True` clause of an integer arm,
`conditional()`; `Max` and `Min` of an empty list, which fold from the first
element or a scalar operand, `reduceItems()`; a `Find` with no match), is
`absent.int` (`_SYS.babsent()`), which throws the pole `NaN`; its effect is
`may-fail`, so no pass moves it out of its arm. A root tuple of scalars of two
lanes (an integer and a boolean) is the array of its elements (`rootParts`). The
index arithmetic of a build over a product of ranges, of a `Chunk`, a window and
a `FlatMap`, and of a matrix read row by row, is `floordiv.int` where the other
modes write `Floor(k/c)` (`floorDiv()` of `lower-lists.ts`).

Declined, each with its cause: a real or complex value anywhere (an input that
is declared other than a subtype of `integer`, a real literal, `Pi`, a row with
no integer signature such as `Sqrt` or `Hypot`), so also a rational literal read
as a value (`1/2`, `If(n > 0, 1/2, n)`), a sum of quotients by constants that is
not an integer at any value of its operands (`n + 1/3` is `(3n + 1)/3`), and
`Sqrt(n)` other than under a rounding; `IsMissing`, `Coalesce` and
`AssertPresent` of a number, which read an absent value; `Factorial2` (`(−5)!!`
is `1/3`); `Inverse` of a matrix and `MatrixPower` by a negative literal
exponent (rational entries unless the determinant is `±1`); a `Sum` or a
`Product` with an `iterationBudget` (its value over the budget is `NaN`); a
random frame, a draw and an integral; and the option `vars`. A decline of a real
or a complex node has the code `'bigint-lane'`; another decline (`vars`, an
operator outside the slice) is `'outside-profile'`. GLSL has no such mode
(`'unsupported-mode'`).

A value that might not be an integer compiles with a check at run time, which
throws a `RangeError` where the value is not an integer (the code gives no value
where the interpreter has a rational, never another value):

- `Power` of any integer exponent is `pow.int` (`bpow`, which reads a negative
  exponent: `±1` for a base `±1`, the pole `Infinity` for `0`, a `RangeError`
  for another base), except a literal exponent from 2 to 8, the product by
  squaring on the integer lane (`mul.int`), and the base `-1`: `(-1)^j` of an
  integer `j` is `1 − 2·Mod(j, 2)`.
- A node that holds a quotient (`hasQuotient()`: a rational literal that is not
  an integer, or a `Divide`, under `Add`, `Subtract`, `Negate`, `Multiply`,
  `Divide` and a `Power` by a literal exponent from 2 to 8, the quotient of the
  powers) is read whole as a numerator over one common denominator (`ratio()`),
  a positive constant or a value known at run time, and is one `exactdiv.int`
  (`bexactDiv`): `n(n + 1)/2`, the canonical `Multiply(1/2, n, n + 1)`, is
  `exactdiv.int(n·(n + 1), 2)`, and `n/m + k/j` is
  `exactdiv.int(n·j + k·m, m·j)`. Another operator ends the quotient:
  `Max(n/2, m)` checks `n/2`. `(a − Mod(a, c))/c` of pure integers is
  `floordiv.int(a, c)` (and `p/c·(a − Mod(a, c))` of a constant `c` is
  `p·floordiv.int(a, c)`; `a` can be a sum, whose terms the canonical form puts
  on both sides of the `Mod` term), which needs no check.
- `Floor`, `Ceil`, `Round` and `Truncate` of a quotient `a/d` are `floordiv.int`
  with no check: `⌊a/d⌋`, `−⌊−a/d⌋`, `sign(a)·sign(d)·⌊|a|/|d|⌋` and
  `sign(a)·sign(d)·⌊(2|a| + |d|)/2|d|⌋` (the ties of the default `roundingTies`,
  away from zero; another one declines `Round`); of an integer, the integer; of
  `Sqrt(t)` of an integer `t`, the integer square root `s` (`integersqrt`), plus
  `Boole(s² < t)` for `Ceil` and `Boole(s² + s < t)` for `Round`. A value on the
  integer lane whose engine type is not `integer` (a name of no declared type)
  is its own rounding.
- A comparison with an operand that holds a quotient compares the numerators
  over the denominators, with no division (`comparedRatios()`): `n < 7/2` is
  `2n < 7`, and `n = 1/2` is `2n = 1`. With a denominator known at run time,
  `a/c < b/d` is `(a·d − b·c)·s < 0`, where `s` is the sign of the product `D`
  of the run-time denominators as `floordiv.int(D, Abs(D))`, so that a
  denominator 0 is the pole of that division. Each operand of a chain is read
  once.
- A bound of a `Sum` or a `Product` that is not an integer is its `Floor`
  (`lower-lists.ts`, `aggregate()`), as the interpreter counts. The end of a
  `Range` of an integer start and of a literal step, or none, is its `Floor` for
  a positive step and its `Ceil` for a negative one; with no step, the floor
  where it is not below the start, else the ceiling.
- `Mean` of integers is `exactdiv.int` of the sum by the count.

The ABI is in `docs/COMPILATION-MODEL.md`, "The `bigint` mode". An integer input
takes a `bigint` or a safe-integer `number`; the code converts it with
`BigInt()` at each read, also with `entryChecks: false`, and with the checks on,
a number that is not a safe integer (`1.5`, `2^60`) throws a `TypeError` that
names the input (the entry plan field `bigints`, `checkEntry()`). A list of
integers is an array of `bigint`; with the checks on its `number` cells are
converted in a copy (`bigintLists`), and with the checks off the host gives
`bigint` cells. A result on the lane is a `bigint` (also a small one), a list
result an array of `bigint`, a boolean a `boolean`. A helper at a pole throws a
`NonFiniteValue` (`(−1)!`, `Mod(n, 0)`, an `At` out of range), and one catch
around the entry returns its number, `Infinity` or `NaN`: the throw ends the
computation, so a pole under a comparison gives the number where the interpreter
gives a boolean. The helpers' size limit (about 1,000,000 digits) throws a
`RangeError`, and so does a value that is not an integer (`bexactDiv` with a
remainder, `bpow` of a negative exponent). The stored code holds no `bigint`
(its literals are text), and `load()` gives the values of `run()`.

## The interval mode

`mode: 'interval'` (JavaScript only) computes every value as the `_IA` kernel of
the interval library (`src/compute-engine/interval/`) that encloses it: a `real`
or an `integer` is an `Interval` or an `IntervalResult`, a `boolean` a verdict,
`'true'`, `'false'` or `'maybe'`. It is not a lane of the IR: the lowering is
the one of the `strict` mode, and the printer is a third `Syntax` (`JS_INTERVAL`
of `print-interval.ts`), in which each operation is the kernel of its row, with
the operands in the order of the row's `fold` (`atan2(y, x)`). Every kernel
takes and gives the kinds `empty`, `entire`, `singular` and `partial`, so the
code never reads the kind of a value: the marks of a jump and of a clipped
domain travel through every operation. The lanes are `real`, `integer` and
`boolean`, a list or a tuple is a JavaScript array of such values (of arrays for
rank 2). An input of no declaration whose inferred type is a number type that is
not read as a real or an integer (the signature of `Gamma` gives `x` in
`Gamma(x)` the type `complex | infinity`, that of `Erf` and `Sinc` the type
`complex | signed_infinity`) is read as a real, also where a user function reads
it (`readAs()` of `lower.ts`): every value that a host passes is a real
interval, which is within that type. Its entry of `freeSymbolTypes` keeps the
inferred type, with `provenance: 'inferred'` and `lowered: 'interval'`. A
declared `complex` or `imaginary` input declines, and on JavaScript and GLSL the
rule does not apply. In a function on a cycle of calls an `if` runs one arm
(`verdictIf.decided`, `_IA.decided(c)`): an undecided verdict throws the mode's
undecided error, so that a recursion ends where both arms would recurse; the
`if`s of the entry and of a function not on a cycle, also one that a recursive
function calls, keep the three-way form. With every verdict decided, each call
follows the path of every point of the box. A recursion that does not reach its
base case throws a `RangeError` at the end of the JavaScript stack (`s(x, 2.5)`
of "User functions", about 1.5 ms); `run()` answers both errors with `entire`.
The pass `fold` runs only its list rules (an element of a `list` is that
element, an element of an element-wise operation is the operation on the
elements, an `At` of a constant index in range is an `elem`) and its rule of an
exact zero (`zeros()`): an `add` with an exact zero as an operand is its other
operand. An exact zero is a value printed as the point `[0, 0]` or `[-0, -0]`:
the integer literal 0, its `neg`, its `elem` at a constant index of a `list`,
and its `div` by a nonzero integer literal, whose kernel gives `[0, 0]`
(`x + 0/3`, `x - List(0, 1)[0]` and the identity of a sum written out are `x`; a
real literal 0, a `sub` and a `mul` by an exact zero stay, the last since `0·∞`
is not 0). None of these rules computes a number, so each value is the one the
program computed, where an arithmetic fold would give a double, which is not an
enclosure. The kernel of an `add` of an exact zero gives its other operand with
two differences, both of the kernel and not of the value: with `+0` an end `-0`
is `+0`, and a `partial` clipped on one side is marked clipped on both
(`propagatePartial()`); the operand alone keeps its mark. The pass `strength`
(`x·x` is wider than `x^2` over an interval) is off; two passes of the mode run,
`narrow` first and `plain` last. The pass `hoist` is off too: an operand of
`And` or `Or` (and the arm of an `If` of a boolean with no else arm) stays in
its arm, where a kernel costs a call. A boolean `if` whose other arm is the
verdict that decides it is printed
`let v = 'false', v_y; if (c !== 'false') { …; v = _IA.and(c, v_y); }` (for
`Or`, `'true'` and `_IA.or`), `verdictIf.lazy`: the arm runs where the condition
is `'true'` or `'maybe'`, at most once, as the interpreter's `And` evaluates its
operands left to right and stops at the first `False`, and `_IA.and('maybe', y)`
is the hull of `y` and `'false'`. In a function on a cycle of calls this form is
printed when the arm is pure; another arm keeps `_IA.decided()`.

Spelled: the arithmetic (`div.q` is `_IA.div`; an `add` of a `neg` that has no
other use is `_IA.sub`, with the `neg` removed after the passes,
`subtractions()`: `x - y` is `_IA.sub(_.x, _.y)`, `-x + y` is
`_IA.sub(_.y, _.x)`; a `div` whose dividend is such a `neg` is
`_IA.negDiv(a, b)`, the kernel of `div` of `negate` with the same endpoints,
kinds and marks (not a `neg` of a `div`, whose clipped end differs); a product
with a rational `p/q` and a constant marked `inexact` and a factor that is not a
constant, `Rational(2, 3)·π·x`, is one constant, computed once, times the other
factors: the product of the rational and the constant factors folded as a closed
node (`N()` and one ulp, `2π/3`), or, where a closed node is not folded (machine
precision), `(π / q) · p`; with no such constant, or with constant factors only
(a term of a sum written out, computed once anyway), it is `(p·π·x)/q`
(`product()`: `1/3 · 6` stays the point 2)), `Power` (`pow`, also of integers,
is `_IA.powReal`; a power by the exact constant 2 is `_IA.square`, the operation
`square` that the lowering makes; a float literal exponent below), `Root`
(`_IA.nthRootInterval`), `Sqrt`, `Abs`, `Exp`, `Ln`, `Log` of base 10 and 2, the
trigonometric and hyperbolic functions and their inverses (also the reciprocal
ones), `Arctan2`, `Argument` of a real (`Arctan2(0, x)`: the mode has no complex
lane), `Hypot`, `Degrees` (the product by an enclosure of π, then the quotient
by 180), `Floor`, `Ceil`, `Round`, `Truncate`, `Fract`, `Sign`, `Mod`, `Max`,
`Min`, `Erf`, `Erfc`, `Gamma`, `GammaLn`, `Sinc`, `FresnelC` and `FresnelS`
(`_IA.fresnelC`, `_IA.fresnelS`: each computed value is widened by 4·10⁻¹⁵
relative, more than three times the measured error of the double kernel, and the
operand by one ulp, so that the result holds the interpreter's value at the
decimal it reads; exact at 0 and ±∞), `Factorial`, `Factorial2`, `Chop`
(`_IA.chop(x, tol)`, which reads the tolerance as a number: of a constant
tolerance only, `Chop(x)` at the engine's tolerance at compile time; another
tolerance declines), `Heaviside` (`_IA.heaviside`, 1/2 at 0, a jump at 0),
`Remainder` of integers (`remainder.int`, `_IA.remainder`, the quotient rounded
to the nearest integer with a tie toward +∞, as the interpreter's; a jump
located at the half-integer of the quotient `a/b`, not of `a`, as `Floor(2x)`
locates its jump at an integer of `2x`), `Remainder` of reals (`remainder`, the
same kernel: the outward division, multiplication and subtraction around an
exact rounding of the quotient; an undeclared input beside an integer operand,
`x` in `Remainder(x, 3)`, is inferred `integer` and takes the integer operation,
so a box of reals that a host gives it is outside its type and the result is
unspecified: a host declares `x` as `real`), `Binomial` and `Choose` (also of
real operands, `rbinomial`, `_IA.binomial`), `GCD` and `LCM` of integers (of
reals they decline: `_IA.gcd` and `_IA.lcm` round their operands to integers,
where the interpreter's `GCD(7.5, 2)` is 0.5), the comparisons, `And`, `Or`,
`Not` (Kleene logic on verdicts), `If`, `Which`, a `Block` with locals, user
functions, `Sum` and `Product` with `Limits`, `Random()` and `WithRandomSeed` of
a number seed, a root function literal, and the lists below, and integrals
(below). `Haversine`, `Zeta`, the other special functions of the library
(`Smoothstep`, `Beta`, `BesselJ`, ...: no interval kernel) and the complex and
colour operations have no spelling and decline (a cause of the mode ends with
"on interval-js"). A `Loop` is lowered as on JavaScript ("Loops and the
runtime"): its carried values are intervals, a local assigned in an undecided
`If` of a pass holds the hull of both arms (the earlier interval target answers
`entire` there), and one whose values are not read is removed; a `Break` and a
`Continue` compile, and a pass whose flag of a `Break` is undecided throws the
error of `_IA.decided()` (the whole range); a `Return` declines in the slice. A
string seed and `Random` of a domain decline in the lowering.

Lists. What the lowering makes of a list (sections "Lists" and "Tuples") is
printed with the spellings of the mode, and what it declines for JavaScript
stays declined (`Linspace`, `At` of a list of tuples that can be out of range);
`RandomChoice` outside a frame of a constant seed, `RandomShuffle` and a
comprehension of several clauses over a `Range` decline (a length that is not
one number); `ListJoin`, a comprehension of several clauses over lists, and a
`Zip` or a `Map` of several lists of run-time length (the shorter length, a
plain `min.int`; CE-3042) compile. A list literal is the array of its elements
(of two or more points: `_IA.points([4, 4.5, …])`, the array of their numbers,
about as long as on JavaScript, Tycho row 368); an element-wise operation is the
kernel at each index, a loop that fills an array (no `Array.from()`); a
reduction is the loop of the lowering (`Max()` of no element is `empty`);
`build` (`Map`, a comprehension, the elements of a `Range`) is a loop that fills
an array, with no deadline check; the `iterationBudget` does not count the
elements of a list, as on the JavaScript target, and a count of 2^32 or more,
which no array holds, throws the error of `_IA.decided()` before the first
element (`entire`). `filter` keeps an element whose verdict is `'true'`, drops
it for `'false'`, and for `'maybe'` throws the error of `_IA.decided()`: the
length of the result is not one number, and the result is `entire`. `At` is
`_IA.at(list, index)`, the interval extension of the interpreter's rule: the
hull of the elements that the integers of the index select, `partial` when some
select nothing, `empty` when none does (`At(List(x, 2x, x^2), Floor(y) + 1)`).
The pass `plain` writes an `At` of a constant index in range of a stated length
as `elem` (the `at` to `elem` rewrites of `scalarize` and of the list rules of
`fold` run first, for a list of a constant length). A length is a plain integer
of the bound 2^32: the length parameter of an input or of a parameter of a user
function, the length result of a call, the count of a `filter` and of a
`choice.seeded`, and the count of a `Range`, `_IA.rangeCount(lo, hi, step)`, the
engine's `rangeCount()` on numbers, which throws for a count of 2^32 or more; so
are the index of a `build` and of a `filter`, and the index of `elem`
(`$0[$1]`). The operands of a `Range` go through `number`: a bound that is not
one integer in the box (`Range(1, n)` of `n` in `[1, 5]`) gives `entire`; a
`Range` of an operand of a real type declines (its count over an interval is not
one number in general). A comparison of two plain integers (the test of `Max()`
of no element) is a verdict of numbers. A value whose length is not a plain
integer declines. An `if` of two list arms (of one length, as the lowering
requires in the mode) joins element by element (`_IA.hull`). A list result, also
a root `Tuple`, is an array of kinded results; the return writes no copy,
because `run()` copies the inputs and the result and no kernel writes to an
operand. An input of a list or tuple type (`list<real>`, `list<real^3>`,
`tuple<real, real>`, `list<tuple<real, real>>`, `vector<integer^90001>`) is an
array of the inputs object, whose elements `run()` converts (`processInput()`),
and is named in `listInputs`, so that `broadcast()` converts it once and shares
it between the cells.

Decided comparisons. A pure node whose type is the value `true` or `false` is
that verdict: `(x + 1)^2 < 0` and `Equal(x, x)` of a real `x` are `'false'` and
`'true'`, and `x < y` is computed. A condition that is such a verdict, or a
constant, takes its arm in the lowering, and the other arm is not lowered
(`fold` is off in the mode).

Integrals. The region `integrate` (`Integrate` of one `Limits`, `NIntegrate`) is
`_IA.integrate((t) => { …; return y; }, a, b, n)` (`interval/integrate.ts`): `t`
is the interval of one of `n` pieces, the integrand is a region body of the
mode, and the bounds are intervals. `n` is the count of pieces for the
expression (`intervalQuadratureSize()` of `compilation/interval-quadrature.ts`):
the lowering measures it at the outermost integral of a body, from the
`Integrate` nodes of its subtree, and every integral in its bounds and its
integrand takes it (`Instr.pieces`; an `NIntegrate` node is a level); an
integral in a user function has the count of its own subtree, and the library's
run-time budget bounds the integrals nested through calls. A count under 4
declines. A part of the integrand that does not read the variable and whose
heads are all pure rows of the library (no reduction, loop, call, conditional or
integral, which could throw or run where the integrand would not), found through
the operands of rows and of calls, is lowered once before the region (the memo
of `value()` reads it there); unlike a value that reads no input, which the
printer computes once per artifact, such a part can read an input and is
computed once per call. Not with a bound that is a number literal ±∞
(`PositiveInfinity`): `_IA.integrate` then answers `entire` and
`_IA.integrateClosed` the closed form, neither calling the integrand; a bound
that is infinite only at run time keeps the hoisting.

The closed form is the engine's antiderivative (`integralClosedForm()`, which
calls `closedFormIntegral()` of `closed-form-integral.ts`, under the
antiderivative budget of the compilation and with no fold of a `vars` name that
holds a value; none with an angular unit other than radians, because that
function reads operands written in radians and the lowering scales the closed
form again, where an indefinite integral declines with that reason; none when
the operands reach an `NIntegrate`, directly or through the value of a symbol or
the body of a user function, which the engine would evaluate by quadrature to a
number that the closed form holds as exact). A definite integral with a closed
form has a second region, of no parameter, whose yield is the closed form, and
is printed as `_IA.integrateClosed(() => closed, f, a, b, n)`: the library gives
the closed form when its scan of the integrand finds no pole, gap or unbounded
stretch (`∫ dt/t²` from −1 to 1 closes to −2 and is `singular`), and with an
infinite bound, and the enclosure otherwise. A closed form that the lowering
declines (an operator with no row), that is not real, or that holds a loop or a
call (a function lowered in a discarded region would stay defined) is not
lowered, and one that the mode does not print (`SinIntegral`: no interval
kernel) is removed before `admits()` (`dropClosedForms()`): the enclosure, of
the same `n`, stands alone. The reads of `vars` entries in a closed form are not
counted as effects (in the mode they read the inputs object). An integral that
is not pure (`e.isPure`: a draw in a bound, also through a call) has no closed
form, which would hold one draw made at compile time, where the bound encloses
every draw (`Random()` is `[0, 1]`). An indefinite integral (no bounds, or a
bound `Nothing`) is its closed form, and declines with none, and when it is not
pure ("an integrand with an effect"); its variable is then an input of the
closed form, of the type that the closed form's use of it gives
(`Integrate(x^2, x)` of an undeclared `x` compiles as `x^3/3` does). A
compilation takes a fresh budget of the antiderivatives when no compilation is
in progress, and otherwise consumes the budget of the one in progress
(`withIntegralClosedFormBudgets()`), so a public compilation with the shadow
measure or with `fallback` can search twice for one integral, once per target; a
search that timed out is recorded, and the second one ends at once. What the
lowering declines on every target stays declined: several `Limits`, an integrand
of several variables, an integrand that is not real, and an integrand with an
effect. A read of a `vars` name is not counted (`Builder.changes()`): it gives
the same value at each sample, as for a list operator below, so
`∫₀¹ cos(a·t) dt` with `vars: { a: '_.a' }` compiles (CE-2922).

Conditionals. An `if` is printed with each arm once (`Syntax.verdictIf`): the
condition is bound to a name, the first arm runs unless it is `'false'`, the
second unless it is `'true'`, and each result is the first arm's value for
`'true'`, the second's for `'false'`, and `_IA.hull(a, b)` for `'maybe'`. The
text is linear in the program. The missing arm of `If(c, a)` or of a `Which`
with no `True` clause is the NaN constant, `empty`, so the join for `'maybe'` is
`partial`. A local assigned in both arms of an undecided `If` holds the hull of
both values. The pass `narrow` (`narrow.ts`): for an `if` whose condition is one
`lt`, `le`, `gt` or `ge` of a value `v` and a constant `c`, the arm where
`v ≥ c` holds reads `_IA.atLeast(v, c)` in place of `v`, the arm where `v ≤ c`
holds `_IA.atMost(v, c)` (a strict comparison takes the closed bound);
`If(x > 0, Sqrt(x), -x)` over `[-1, 1]` is `[0, 1]`. The two kernels
(`interval/comparison.ts`, the operations `atleast` and `atmost` of the mode)
are clamps: `atLeast` raises the lower end of `v` to the lower end of `c`,
`atMost` lowers the upper end to the upper end of `c`, with no outward step (a
clamp computes no new real number), keeping the kind and the marks of `v`
(`partial` and its clip, a jump's `at` and `continuity`). They return `v`
itself, with no allocation, when nothing changes (every decided condition), and
also for a value with no ends to clamp (`empty`, `entire`, a pole, a NaN bound),
for a `c` without finite ends, and when the clamp would leave no point (the arm
cannot be taken): not narrowing is always sound. `Random()` is the constant
`{ lo: 0, hi: 1 }`, the support of a draw, and a random frame is its body: the
mode draws nothing and gives no `seeded-draw-order` warning, so two evaluated
arms are sound.

Integers and loops. The pass `plain` (`plain.ts`) makes a plain integer a
JavaScript number: an integer constant, the index of a loop, or `add.int`,
`sub.int`, `neg.int`, `mul.int` of plain integers whose static bound of
magnitude (the constant, 2^32 or the bound of a loop for an index, the sum or
the product of the bounds) is below 2^53, and `min.int` and `max.int` of two
plain integers (the larger bound; the length of a zip of two lists of run-time
lengths, of `Rest` or of `Take`, CE-3042). Its operations are spelled as in
JavaScript (`add.num`, `($0 + $1)`; `min.num`, `Math.min($0, $1)`); a plain
constant is a twin literal marked `plain` (`Literal.plain`). Where an interval
operation, an `if` result or a function result reads a plain integer, the pass
adds `point` (`{ lo: n, hi: n }`); where a loop reads an interval as a bound, it
adds `number` (`_IA.number(x)`: the number of a point that is an integer of
magnitude at most 2^32, else a throw of the error of `_IA.decided()`, which
`run()` and `broadcast()` answer with `entire`, and which `broadcast()` does not
count as a failure). A scalar `pow` whose exponent is plain is `_IA.pow($0, n)`
with a number exponent (`x^3` is `_IA.pow(_.x, 3)`), and so is a scalar
`pow.interval` whose exponent is plain; a list power is `_IA.powReal` of each
element; a power by the constant 2 stays `_IA.square`. Every other integer is an
interval: `Floor(x) + 1` is `_IA.add(_IA.floor(_.x), { lo: 1, hi: 1 })`. So the
bounds and the index of every loop are numbers, and no code tests a
representation. A bound that is an interval (a slider `n` given as `[2, 4]`, a
`Floor(n)` that jumps in the box) gives `entire` at run time. A loop writes no
deadline check, and the lowering writes no NaN test of the `iterationBudget`
(NaN reads as `empty`): a loop of more passes than the budget (2^32 without one)
throws the error of `_IA.decided()` before its first pass (`_IA.undecided()`),
so the result is `entire`; so does a `build` or a `filter` of more elements,
before its first element. With a finite budget a pass of a `Loop` is counted
instead: `_IA.countLoopPass(budget)` adds one to the count of the call (nested
loops and the loops of user functions included), and over the budget throws the
`CancellationError` that `run()` rethrows; the count starts again in
`preamblePerCall` (`_IA.resetLoopPasses()`), at each call and for the values
computed at the first call, whose passes no call counts. A sum of constant
bounds of at most 100 passes within the budget is written out ("Lists"), with no
loop and no such test. A sum is a loop from the lower bound up (or, written out,
added in that order), so that its result contains the value that the scalar code
computes by adding upward in doubles (each `_IA.add` rounds outward).

Constants. An integer and a real literal whose double is its value are a point
`{ lo: c, hi: c }`; NaN is `{ kind: 'empty' }`; a boolean is `'true'` or
`'false'`. A real literal whose double is not its value is marked `inexact` in
the IR (`Literal.inexact`, the count of ulps; `literalKey()` tells it from the
unmarked literal of the same double) and printed as the enclosure of that many
ulps on each side, computed when the code is printed. The double is the value
for a number that is not exact (a machine number or a decimal: `0.1`, `1.8`, as
in the JavaScript code: the precision of the target), so the interpreter at the
default precision, which computes with the decimal, can differ: at `x` the
double of 1.8, `Ceil(x - 1.8)` is 0 in the mode and in the interpreter at
machine precision, and 1 in the interpreter at the default precision (`x - 1.8`
is about 4.4e-17 there); and for an exact number that is a double
(`exactDoubleValue()`: `1/2`, `5`); another exact number takes one ulp per
rounding of its double (`exactValueDoubleRoundings()`: `1/3` is
`[0.33333333333333326, 0.33333333333333337]`). `Pi` and `ExponentialE` take one
ulp, and so does every other constant of the library whose value is not exact
(`EulerGamma`, `CatalanConstant`: the engine holds the double nearest to a
number that is not a double; `MachineEpsilon` too, though it is `2^-52`), while
a decimal that a name of the program holds is its double; the factor of an
angular unit takes two. A closed node is the value of `evaluate()` when it is an
exact number that is a double, or a safe integer computed in big decimals
(`Mod(1, 1/10)` is 0, `Floor(100π)` is 314); else the value of `N()` with one
ulp (`Sin(1)`), when `N()` computes in big decimals of more than the 17 digits
of a double (the engine's precision at least 18); else, at machine precision,
the node is lowered as written and the kernels enclose it at run time.

`Power(x, p/q)` with a literal rational exponent, `q > 1`, is lowered as
`Root(x, q)^p`, for any sign of `p`: `x^(2/3)` over `[-8, -1]` is `[1, 4]`. When
`q` is a power of 2, `p/q` is a double and the power has no real value over a
negative base: it is `pow.principal` of that double, one kernel (`(x^2)^(3/2)`
is `_IA.pow` of `_IA.square(_.x)` and 1.5). A float literal exponent that is not
an integer is its double `e`, read when the program is lowered as the
interpreter reads it (`realPowerBranchTerms()`), which takes only the sign from
the reading: over a base that can be negative, a rational `p/q` of odd `q` is
`pow.branch` (`pow.branch.even` for an even `p`), the real root `±|x|^e` with
the double, `_IA.powRealBranch` (`x^0.2`, `x^2.2`, `x^0.6000000000000001`); any
other float, and every float over a base that the lowering proves non-negative
from its operations and constants (`nonnegative()`: `Abs(x - 1)^0.2`; not from
the type, an assumption or a value of an input, which the code does not keep),
is `pow.principal`, `_IA.pow` of the double, which has no value over a negative
base (`x^1.5`, `x^3.87`). At `x = 1e300`, `x^0.2` is `1.0000000000000077e60` in
the mode and in the interpreter at machine precision. An exponent known at run
time is `_IA.powReal(x, e, digits)`, which applies the same reading when `e` is
a point that is not an integer (and keeps the last reading, so a plot with one
exponent reads it once), and is `_IA.powInterval` otherwise; `digits` is
`realPowerReconstructionDigits()` of the engine's precision when the code is
printed, written in the code, so that stored code reads the exponent as the
engine that compiled it. A scalar real exponent known at run time over a scalar
base whose enclosure the lowering proves `>= 0` (`nonnegative()` with
`enclosed`: an integer constant `>= 0`, a real constant of at least 2^-1022
other than `e`, `abs`, `exp`, `square`, `sqrt` of any operand, an even integer
power, a sum of such values and a `max` of one; not a product or `hypot`, whose
outward step can move a lower end 0 to `-5e-324`, nor a real constant printed a
few ulps wide around 0) is `pow.interval`, `_IA.powInterval` as on the earlier
interval target (`2^y`, `Abs(x)^y`, `Max(x, 0)^y`): the reading cannot apply
there. The two kernels differ over such a base only at a negative exponent read
as a rational of odd denominator, where `_IA.powReal` takes the scalar
`_IA.pow`: a base `[0, b]` gives the same `partial` with the other clipped side,
and a base whose upper end raised to the exponent underflows to 0 (an upper end
`+∞` included) the lower end `-5e-324` where `_IA.powInterval` gives 0.

Enclosures (`lower-enclosure.ts`; `docs/COMPILATION-MODEL.md`, "The enclosure on
`interval-js`"). A value of the kind `enclosure` is an interval of the mode: an
input whose type has an `enclosure` arm and whose other arms are numbers
(`enclosure`, `real | enclosure`, `number | enclosure`, `enclosure | nan`) is a
`real` input (`enclosureInput()`, read by `inputIR()`, so also for a name that
holds an enclosure, `c := Enclosure(1, 3)`). A node with an operand or a result
that may be an enclosure, other than a head that holds, passes or chooses a
value (`CONTROL_FLOW_HEADS`, `List`, `Tuple`, `Hold`, `Apply`), is lowered by
the kind before `closedValue()`, with operations of its own rows (`enc.*`,
`ENCLOSURE_ROWS`, of no head, spelled in `JS_INTERVAL`): no pass of the mode
reads them, and the mode's rules for a real (the exact-zero rule of `fold`,
`narrow`, `subtractions()`, the power and constant rules above) never make them,
so a program with no enclosure compiles as before. Each node is the `_IA` call
of the `.N()` route of the interpreter for the same form
(`enclosure-arithmetic.ts`), so the two routes give the same doubles: a number
or a constant of class 2 as an operand is the interval of its outward conversion
(`outwardDoubles()`: `x + 0.1` reads `[0.09999999999999999, 0.1]`; not the
mode's `inexact` literal), an infinite literal is the point `±∞`; an arithmetic
result is `_IA.enclose()` of its kernels (the library's marks removed, `empty`
for an infinite singleton or a `NaN` end); an operand of an arithmetic kernel
that may be infinite is read through `_IA.finiteOperand()`; a comparison reads
its operands through `_IA.stripEnclosure()`, each once, and an extremum wraps
its result in it; a power takes the kind's own exponent table (`_IA.square`,
`_IA.sqrt`, `_IA.pow` of an integer, `_IA.powRational` of `p/q` with an odd `q`,
`_IA.powRealBranch` of a float read as such a `p/q`, `1 / x^|n|` for a negative
integer `n`, `_IA.powInterval` of an exponent that is not a point over a base
proved positive); a rounding with a step is `round(x / k) · k`; `Mod` is `empty`
for a zero divisor; a literal `Enclosure(a, b)` is the interval
`[min(down), max(up)]` of its outward endpoints, and a symbolic endpoint
declines. The heads are an allow-list that fails closed: any other head, and an
operand that the interpreter leaves unevaluated (`Factorial(x)`, `Log(x, c)`
with `c: enclosure`, `Mod(5, c)`), declines with a message that names the kind
type `enclosure`, and so do a collection of enclosures (`list<enclosure>`), a
`Sum`, `Product`, `Integrate` or `NIntegrate` whose operands read an enclosure
(the loop would add the terms by the rules of a real), and a call of a user
function or of a host's `compile` handler with an argument that may be an
enclosure (its body would be lowered by the rules of a real;
`enclosureRefusal()`, before the call is lowered). The program then has
`valueKinds: ['enclosure']`, and the result (`adapter-interval.ts`) checks the
host value of each input of the kind before `run()` and before the loop of
`broadcast()` and `broadcastAsync()` (a record `{ lo, hi }`, or a number by the
numeric arms of a union): a refused value throws. `shippable` is `false`,
`willUsePool()` answers `false`, and the stored form cannot be loaded
(`createIntervalRuntime()` refuses `valueKinds`); `run()` and the batches load a
copy without it, after the checks. A direct trigonometric function under an
angular unit other than radians multiplies its operand by the outward interval
of the factor, where `.N()` multiplies each endpoint exactly: the two can differ
by the rounding of the factor.

Values computed once (`computedOnce()` of `print-interval.ts`). A value that
depends on no input, parameter, loop index or draw is computed when the code is
loaded, in `preambleOnce`, and read by its name: a constant that is not a number
or a verdict and that code run at each call reads (a constant read only by such
values is written in their text); a pure operation or a list of such values, in
any function and any region (no kernel throws, except `_IA.rangeCount()`, which
is not moved); and an operation that can fail (`_IA.number`) or a call of a
function that has no effect (also a recursive one), of such values, only at a
top level that runs at every call: the top level of the entry, and of a function
that such a top level calls (`b(3π)` in the body of `w`, called as `w(x)`).
Nothing that draws or has an effect is moved. The values follow the functions,
those of a function before those of its callers. Those that cannot throw and run
no loop are computed in `preambleOnce`, when the code is loaded. The others (an
operation that can fail, a call, and what is computed from them) are computed at
the first call of the loaded code, in a `try` of `preamblePerCall`, so
`compile()` and a load run no loop of the program; each later call tests a flag,
`_once`, and throws again the error of the first call if there was one: `run()`
and `broadcast()` then answer `entire`, as when the value is computed at the
call (a `Sum` over the `iterationBudget` in `b`). Each load (`run()`,
`broadcast()`, a stored copy on a worker) computes them once. A value computed
once is shared by every call: no kernel writes to an operand (a widened result
is written only into a wrapper that the kernel made, `rounding.ts`), and `run()`
copies its result (`freshIntervalValue()`), so a change of a returned value does
not change the next result.

The result has the stored form `StoredIntervalJavaScript`: `code`, an expression
of the inputs object `_` (the expression itself for a body of one `return`), or
for a root function literal the function of its arguments; `preambleOnce`, the
user functions and the values computed at the load; `preamblePerCall`, the
values computed at the first call, when there are some; `runtimeVersion`
(`INTERVAL_RUNTIME_VERSION`). The code reads `_IA` only. `run()` is
`createIntervalRuntime().load()` of the stored form, so `run()` and stored code
loaded on a worker agree by construction: an input given as a number is a point,
a boolean is a verdict, and the result is a kinded `IntervalResult` or a
verdict, never a bare `{ lo, hi }`; an error of the code other than a
`ReferenceError` or a cancellation is `entire`.

`compile(expr, { to: 'interval-js' })` compiles with the mode
(`adapter-interval.ts`). A decline has the code of its reason ("Options and
results"; a `mode` other than `'strict'` is `'unsupported-mode'`); with
`fallback: false` it throws a `CompileDeclineError`, and otherwise the result is
`success: false` with the interpreter's `run`, which gives interval results
(`interval-fallback.ts`): at a point box a number is a point only when the
interpreter's value is exactly that double, and otherwise `entire`, and a
boolean is decided only when every number it is computed from is exact, and
otherwise `'maybe'`; over a wider box, or with a draw, a number is `entire` and
a boolean `'maybe'`. A decline of an expression with an input or a result of the
kind `enclosure` has no fallback (it would read an enclosure input as its
midpoint): it throws a `KindDeclineError`. The result has
`target: 'interval-js'`, `success`, `runtimeVersion`, `code`, `preambleOnce`,
`preamblePerCall` when there is one, `preamble` (the two, in that order),
`calling` (`'expression'`, or `'lambda'` for a root `Function` literal, which
declines when its body reads a free name), `booleanInputs`, `listInputs`, `run`,
`freeSymbols`, `freeSymbolTypes`, `unsupported` (empty) and `mode` (`'strict'`),
with `freeSymbols` and `freeSymbolTypes` by the rule of every target ("The
report of the inputs", in "Options and results"; `lowered` is `interval` for a
real or integer input), and for an expression `broadcast()`, `broadcastAsync()`,
`shippable` and `willUsePool()`, built by `createIntervalRuntime()`
(`loadBroadcast()`, `loadBroadcastSlice()`) over the stored result. Options:
`inputs`, `symbolic`, `symbolDeps`, `varsObjectRefs` and `cse: false` as on
JavaScript; `constantFold: false`, no closed node evaluated; `vars` only for a
text that reads the inputs object (`readsVarsObject()`: `_.c`, read at each
use), another text declines; a `mode` other than `'strict'` declines;
`entryChecks`, `storage` and `quadrature` have no effect; `iterationBudget`
limits the passes of each `Sum` and `Product`, and those of the `Loop`s of a
call (above).

## Lists

A length is a number or an integer SSA value: the length of an input is a
parameter before it, the count of a `Filter` and of a `Range` an instruction.
Two lists with the same length value have one length (`D + Map(f, D)`,
`Range(1, n) + Range(1, n)`, after `cse`); the verifier checks that a length
value is visible where a type names it. The arms of an `If` or a `Which` that
are flat lists of reals, integers, booleans or strings of two lengths (two
length values, a stated length beside a length value, two stated lengths) give a
list of the length of the arm taken: the `if` has that length as a result before
the list, each arm yields its own, and the verifier reads the list yield of an
arm against that yield (`If(x > 0, List(x, 2), D)` is `[x, 2]` or `D`, and its
`Length` is 2 or the length of `D`). A length value that is a constant at least
1 and equal to the other arm's length is that stated length
(`If(c, Repeat(x, 400), Range(1, 400))` is a list of 400; two empty arms keep
the length result). An arm `List()`, which has no type of its own, is the empty
list (a build of no element) of the lane of the conditional's engine type when
that type is a flat list of integers or reals (`If(n < 1, [], Range(1, n))`, of
type `list<integer>`; arms that are all `List()`, of type `list<never>`, take
the integer lane); so is `List()` at a parameter of `Apply` declared such a list
(`Typed(xs, 'list<integer>')`).

JavaScript also carries the outer count for lists of numeric points with a
common fixed width. Both arms must mark axis 1 as the tuple. For a point beside
an explicit `Missing` outside a sum, `branch()` can build the missing point from
NaNs after `nanForAbsent()` checks the readers. This applies to a single point,
never a list of points.

A `List()` in the value of a free name (`captured()`) takes the lane of its
place in the type of the name (`contextualLane()` in `lower.ts`, CE-1808). The
place can be a flat list of no stated length, of integers, reals, booleans or
strings (`let x: list<string> = []`), an operand of a `Tuple` at the type of its
position, and an operand of the constructor of a nominal tuple type at the type
of its field (`Figure("circle", [])`), even when the constructor is inside a
list literal (CE-1891). A list of no stated element type (`let pts = []`, of
type `list<unknown>`) takes the integer lane.

`value()` takes an optional expected CE type for this use of the expression. A
declaration, a captured name or a nominal constructor supplies it. A tuple
passes each field's own type, and a list passes its element type. A flat list
expectation reaches the last expression of a block, each arm of an ordinary
conditional and the list operands of a join. In a fold from an empty list, the
declared accumulator parameter supplies the expectation for the step. The
expected type guides construction only. The existing checks on nonempty values,
the join of the arms and the loop invariant still apply. When both arms produce
an empty list of the same lane, the result is one empty build outside the
branch. The branch still runs any effects of the selected arm.

The memo compares the expected type by identity. One shared `[]` can occupy both
positions of a `tuple<list<string>, list<real>>` (CE-1918, #638). An operator
that does not use the expectation drops it before memo lookup. This keeps
ordinary subexpressions shareable across typed uses.

No value has a stated length of 0: the result of a function whose length is the
constant 0 keeps its length value, and the read of a record field of the stated
length 0 (the type of a field states a constant length) is an empty build of the
lane of the field. A `List()` at a place whose type gives no such lane (a list
of points, a union type) declines ("an empty list"). A `List()` that no place
reaches (an operand of a `Tuple` of the program, `First(Tuple(List(), n))`, an
argument of `Apply` of no declared type; #638) takes the integer lane, as arms
that are all `List()` do: it has no element to read, and a join with a list of
another lane widens it or declines. An empty list (a value that `emptyList()`
made, `emptyLists`) that `branch()` joins with a list of lists of reals or
integers (a value of the lane `rows`, or a list of rank 2 that is not a list of
points) makes both values of the lane `rows`, on JavaScript outside the interval
mode: the empty list is the list of no row (`rowsList()`), and the list of rank
2 is its rows (`asRows()`; CE-2569, `If(n < 0, List(), [[1], [2]])`). A literal
of rows of different constant lengths (`[[1, 2], [3]]`) is a record of lists,
not a list of rank 2, and still declines beside an empty list. Beside a value of
the lane `rows`, a list of rank 2 is its rows and such a literal gives its lists
as the rows (`besideRows()` of `lower-lists.ts`; #638,
`If(n < 1, [[1, 2], [3, 4]], m)` with `m: list<list<integer>>`). The joined
value has no row length, so a reader of a matrix (`If(…) + 1`) declines; a user
function whose result type the engine infers from such a body
(`list<vector<integer^1>>`) reads its body as a matrix and declines, and one
declared `list<list<integer>>` compiles. On GLSL and in the interval mode,
`List()` declines ("an empty list"). The invariant: a value that a type names
(of a value or of a function's result) is live wherever that type is, so `dce`
keeps it; when `fold` takes the arm of an `if` whose list is the program's
result, the length constant of that arm is read by the result type only. GLSL
and the interval mode decline lists of two lengths ("arms that are lists of two
lengths"): GLSL has no run-time length, and in the interval mode a length is a
plain number that an undecided condition cannot join. Outside JavaScript sum
values, a list arm beside a scalar arm and tuples of two lengths decline with
"arms of two types". So do lists of lists and lists of two lanes that do not
join (booleans and reals). `elem` reads an element from 0; `At` is the
interpreter's rule (from 1, from the end when negative, NaN outside; on GLSL a
conditional that reads the element only in range, with the length as a literal,
`$#0` in the spelling), and the fold turns an `At` of a constant index in range
into an `elem`. Another index can be out of range. On JavaScript, of a list of
booleans it is `atu`, `undefined` out of range where the interpreter gives
`Missing` (`At(X > 0, 5)` of a list `X` of three numbers), a pure read: no
operation on a boolean fails on `undefined`; of a list of real points it is
`atp`, a point of NaN coordinates out of range, the interpreter's value
(`At(P, 0)` is `[NaN, NaN]`). Of a list of lists of numbers of stated lengths
(`P: list<list<real^2>>`) it is `atrow`, the row, or `undefined` out of range
where the interpreter gives `Missing`, only where the `At` (or a `First`, a
`Last`) is the whole program (the root, or the body of a root function literal,
in a `Block` of one expression or not; CE-1540): no operation reads the row, so
none folds it away (`Length` of the row is a constant, a discharge reads a list
as present). Other potentially absent rows and complex elements decline. GLSL,
the interval and the bigint modes decline every such index.

For a numeric matrix with a fixed row count, JavaScript can use `elem` when a
loop proves the index. `bindIndex()` records a positive integral end of a unit
range starting at 1, the index value and the zero-based offset in the active
frame. A read of that value can reuse the offset when the end fits the matrix. A
range ending at 0 can descend and gives no such proof. For a bound such as
`rows(A)`, `returned()` looks through one completed call with a single result.
The proof uses a literal result of the specialized helper and leaves the call in
place.

After a loop, `scanInRange()` checks a counter starting at 1. The back edge must
keep the old counter on a skip and otherwise add one. `testOnPass()` recovers
the test that must hold to take that step. A strict upper bound on the old value
bounds the new value inclusively. A read of the successor needs room for one
more row. Each matrix must have enough rows independently.

`build`, `filter` and `filter.prefix` (a filter that stops at the first element
that it does not keep, JavaScript only) are region rows. A `Length`, a
reduction, a `Map` or a `Filter` of a `Range` reads its count and the arithmetic
of its elements, so `Length(Range(1, n))` makes no list. On GLSL, which has no
build, a `Map` (and a one-clause `Comprehension`) over a source of a constant
length of 1 to 64 (`SCALARIZE_LIMIT`) is the list of its elements, the body
lowered once per element in order: a `vecN` or a `float[n]` (`Map(f, L)` of
`L: list<real^3>`, `Map(f, List(a, b, c))`). A `Range` of integer constant
operands is a source of a constant length, its exact count
(`Min(Comprehension((x - k)², Element(k, Range(1, 16))))` is a `float[16]`); not
with `constantFold: false`. The elements of such builds in one program are at
most 4,096; past that, a `Filter`, a `Range` of a run-time length, of a real
operand or of no element, and a list of a run-time length, the build declines on
GLSL. The short lists: on JavaScript (the interval and bigint modes included;
not in the complex mode), a list of a constant length of 1 to 16 elements
(`MAX_UNROLLED_LIST` of `index.ts`, the option `unrollBuilds` of the lowering
and of the passes; GLSL keeps its 64 for builds) is written out. A build over a
source of such a length, and a list that `built()` makes (a `Range`, a
`Comprehension` of several clauses), is the list of its elements, as on GLSL; on
JavaScript a build whose body has an effect (a draw) keeps its loop, as a sum
written out does, so that a draw stays one site of its frame and the warnings
are the loop's. A reduction of such a list is folded through the sums written
out (below), from the value the loop starts from. One exception: for `Sum`,
`Product`, `Max` and `Min` (`reduction()`), when that value is still the
identity (no scalar operand and no list before this one), and the loop's
accumulator has the lane of the first element, the fold starts at the first
element: in the interval mode `Sum(L)` of `L: list<real^3>` is `(L₁ + L₂) + L₃`.
The identity is an exact point (0 for a `Sum`, 1 for a `Product`, ∓∞ for `Max`
and `Min`), and the kernel on the identity and the first element gives that
element or a hull of it one outward step wider: the fold from the first element
gives the same enclosure or a tighter one, never a value outside it. On doubles
`1 · a`, `max(−∞, a)` and `min(+∞, a)` are `a` (−0 and NaN included), but
`0 + −0` is `0`: outside the interval mode a `Sum` starts from 0, as its loop
(`((0 + L₁) + L₂) + L₃`, so `Sum(L)` of `L = [−0, −0]` is `0`).
`Reduce(L, f, init)` starts from `init`, as its loop does; `f` is a variadic row
or a binary one, a left fold as the interpreter's (`Reduce(L, Subtract, 0)` is
`((0 − L₁) − L₂) − L₃`). A list of one element is that element, and a list of 0
elements keeps the loop (and the value of `Max` and `Min` of no element, NaN).
On JavaScript outside interval and bigint modes, `Sum` and `Mean` of one fixed,
nonempty list of real points use the tuple accumulator of indexed sums. Both the
loop and its unrolled form add corresponding coordinates. An empty sum gives
scalar 0, so a list of unknown length declines for `Sum`. When the type of
`Mean` is a tuple, a list of any length compiles. For an empty list the zero
accumulator divided by zero gives a tuple of NaNs, as in the interpreter.

Builds written out are at most 4,096 elements in a program, the budget of GLSL:
past it, a build keeps its loop in the mode, where GLSL declines. `scalarize`
writes an element-wise operation of such a length one element at a time, the
list rules of `fold` then read an element of its result as the operation on the
elements, and `inline` copies a call whose result is such a list ("User
functions"): `At(S(x), 2)` of `S(t) = Cos(t + List(0, 1, 2))` is `cos(x + 1)`,
and the two other cosines are not computed. A list of a run-time length or of 17
elements or more keeps its loop and its build. `Max` and `Min` fold from -∞ and
+∞ over all their operands, and give NaN when the total count of elements and
scalars is 0; `Max(x)` and `Min(x)` of one real or integer scalar are `x` (of a
boolean or a complex number they decline: the interpreter leaves them
unevaluated). A reduction (`Sum`, `Max`, `Min`) of one literal `List` of at
least one element, each of a number type, is the reduction of its elements, with
no array and no loop: `Max(List(x, y, x·y))` is `Max(x, y, x·y)`, and
`Sum(List(a, b))` is `(0 + a) + b`, the fold of the loop, and `a + b` in the
interval mode, where the `0 +` is an exact zero (`Product(List(…))` is `Reduce`
in the canonical form and keeps the loop). On JavaScript (the interval and
bigint modes included; not in the complex mode, and never on GLSL; the internal
switch `SliceOptions.unrollSums` turns it off for a test), a `Sum` or a
`Product` with `Limits` of two integer constant bounds and 1 to 100 passes is
written out: its body is lowered once per index, the index bound to the
constant, and the terms are folded from the identity in ascending order, the
operations of the loop (`Sum(sin(k·x)/k, k = 1..3)` is
`((0 + sin(1·x)/1) + sin(2·x)/2) + sin(3·x)/3`, with no `0 +` after `fold` in
the interval mode), so that a part that reads only the index is a constant
(`(-1)^i/i`, computed once). One exception to the operations of the loop: a
constant index selects the kernel of a constant operand, so `Log(x, k)` at k =
10 is `log10(x)` and at k = 2 `log2(x)`, where the loop computes `ln(x)/ln(k)`
(`Sum(Floor(Log(x, k)), Limits(k, 10, 10))` at x = 1000 is 3, the interpreter's
value, where the loop gives 2). A term that reads no index is one value, added
once per pass. The sum keeps its loop when its body has an effect (a draw, a
read of `vars`: n copies would be n draw sites), holds a loop (a `Loop`, an
inner sum that is not written out) or calls a function on a cycle of calls, when
a term computes a complex value (`Sqrt(k)` of the constant -1, also under `Abs`,
where the loop's real kernel gives NaN; the complex mode keeps every loop) or
declines (`If(k < 0, x, Floor(Sqrt(k)))` at k = -1, whose comparison of
constants is still an operation), past the `iterationBudget`, and when the
bodies written out in the program would pass 4,096 (the budget of the builds of
GLSL, shared) or half the nodes left to lower: in a nest of constant sums the
inner ones are written out, and the outer one when they all are. The attempt
stops at the first term that holds a loop, and a sum whose term held a loop that
no limit made is not attempted again in the lowering (`looped`); a sum whose
nest of sums of constant bounds (literals, or the values that free names hold)
counts more bodies than are left is not attempted (`bodies()`); after the first
sum refused by a limit, the lowering attempts no more sums (`limited`), so a
small sum that follows it keeps its loop: in a nest of few terms each level
would double the attempts. A nest of fourteen sums of 3 terms or four of 100
compiles in about 0.1 s, where each sum tried at each term of the sums around it
took seconds or the whole memory. The passes written out are not counted by the
deadline or the `iterationBudget`, so a program made of them can run past
`timeLimit`: a host that needs a bound runs the compiled function in a worker
(the user's decision of 2026-11-16). A decline in a term after a user function
began to be lowered is the program's: the function stays registered. When the
lowering declines after it attempted to write a sum or a short list out (that
decline, or the limit of the nodes), `sliceProgram()` lowers the program again
with neither, and with the rule `'loop'` of `inline`: a program compiles when
its loops compile, and the decline reported is the loops'
(`Sum(If(k < 0, g(x), Floor(Sqrt(k))), Limits(k, -1, 3))` with a user function
`g`). An input read for the first time in a term that is refused or declines
stays a parameter of the entry: the loop reads it too; `ElementMax` and
`ElementMin` are rows that thread (`ElementMax(D, 0.3)` is a list). An
element-wise operation of lists of rank 1 has the length of its first list and
reads the others at the same index. Lengths that are numbers and differ decline
(`List(1, 2, 3)·D + List(4, 5)`, below); a length that is a value fits any
length (`resultType()`). On JavaScript, outside the bigint and interval modes,
flat lists whose lengths are not one value or equal constants (`D + E`, an error
of the interpreter that the static type `list<real>` does not show) are a build
of the operation at each index (`apply()` of `lower.ts`), whose length is
`agreedLength()` of `lower-lists.ts`: the first length plus the value 0 of the
check `rows.agree` of the two lengths (`agree()`, "Matrices"), a `RangeError`
where they differ. The build reads the check, and so does every reader of its
length (a reduction, `Length`, `At`), so `dce` keeps it; it is made once, where
the operation is, before the loop. A check of two lengths in an open region has
proved them equal: a later operation on them, or on the length of the build,
reads it again (`(D + E)·(D − E)` makes one; a check of another kind,
`rows.square`, is not read for `rows.agree`). A check of a length that an open
check proved equal to another proves those equal too, and its value 0 reads the
value 0 of that check, so that a reader that relies on both equalities keeps
both checks (`(D + E)·(E − F)` makes two, and the build reads the second only).
`knownLength()` gives the constant a length was proved equal to, so
`List(1, 2, 3)·D + List(4, 5)` still declines. An operand that is an
element-wise operation of its own length, or such a build, is read at the index
as the operation on its elements (`elementAt()`), so the build computes each
element once, as one element-wise operation does with the operations of its
shape (`fuses()` of `print.ts`). In the interval mode the result is unspecified:
a list as long as `D`, NaN where `E` has no element. Lists of rank 2 or more
read their outer length the same way, and their inner lengths must be the same
(`P + Q` of two inputs of type `list<tuple<real, real>>`, CE-1537); when the
outer lengths differ, the JavaScript code gives a list as long as the first
list, or throws a `TypeError` when a later list is shorter. A `Multiply` of a
list of rank 2 or more (a matrix) with another list, and a `Power` of such a
base, decline: the interpreter's value is the matrix product or power (`M·N`,
`M·L`, `M^s` at an integer `s`), measured for every pair of a scalar, a list, a
matrix, a vector and a point; `M^N` and `M^0.5`, element by element in the
interpreter, decline too (the simple rule). A list of points is not a matrix:
`P^2` is the power of each coordinate (CE-1539). A matrix times scalars, and the
other operations of two matrices of one shape, are element by element, as in the
interpreter. The operands of a `Range` are reals or integers: its elements are
`lo + k·step` for `k` from 0, of the count of `rangeCount`, the interpreter's
(`Range(1, N)` at `N = 3.5` is `[1, 2, 3]`, `Range(-h, h)` at `h = 2.5` is
`[-2.5, -1.5, …, 2.5]`), integers when the first element and the step are. GLSL
has no spelling of a run-time count.

A value that is one of its operands. The pass `strength` of `passes.ts` (off in
the interval mode) replaces these values by an operand, with no code: `x·1` and
`x/1` of a real or an integer (`identityOperand()`), `Min(x, x)` and `Max(x, x)`
of a scalar, `And(True, x)` and `Or(False, x)`. A comparison of the length of an
array with itself is a constant (`arrayLengths()`: a length parameter, the count
of a filter, a length read from a list of rows; `x = x` of another value stays,
since it is false for a NaN, which a count that the program computes can be, as
that of `Take(L, k)`). The equality of a list and its `Reverse` compares the two
lengths, which are one value, so its code is the loop over the elements alone. A
build whose body is the element of a list at its index, and whose type is the
type of that list (the lane and the length), is that list where a build or a
filter made it (`copiedList()`, `LIST_MAKERS`): a comprehension with a
condition, `[k for k in 1..n if p(k)]`, is a `Map` of a `Filter` and makes one
list. A copy of an input, or of a row of one, stays: the host can give another
kind of array, and the result of a program is not an array of the host. A list
local that the program writes is the `copy` of its value
(`lower-assignments.ts`), an operation that stays, so a write never reaches the
list that the build would have copied. Two results of a program can then be one
array (`(ys, map(x => x, ys))`), as two reads of one local are (`(ys, ys)`).

Where a view is a list (CE-1806). A `Map` or a `Filter` is an array in the code
only where the program needs the list: the result of the program, an argument of
a function of the host (`hostCall()` of `lower.ts`), an element of a list or a
tuple, a view read more than once (a local read twice), and a reader that the
pass `forward` of `passes.ts` does not rewrite. On JavaScript outside the
interval mode it takes a build whose body has no effect and cannot fail
(`totality()`: pure operations, conditionals and calls, and the loops, builds
and filters of such a body whose count is known to be below 2^32, so that their
guards accept it; not a `Loop`, whose passes are counted) and that one
instruction reads: an `elem` at the index of the one loop, build or filter
between them (the loop of `Sum`, `Product`, `Max`, `Min`, `Mean`, `Reduce`; a
`Map` or a `Filter` of the `Map`) when that loop runs from 0 within the length
of the build (the loop of `Dot` reads its second operand over the length of the
first, which the check `rows.agree` that is its initial value has compared; a
build whose length reads such a check reads both lists, as
`xs[2..n] - xs[1..n - 1]` does), or an `elem` that runs once for each run of the
build (only conditionals between them), is the body at that index; an `At` of a
real or an integer element that runs once (`First`, `Last`, `At` of a constant
or a run-time index) is the body at the index where it is in range, by the rule
of `At`, and NaN elsewhere (`absentNumber()`; in the bigint mode the pole of an
absent integer). A constant index in range of a list whose length is a constant
value is an `elem` first (`atToElem()`): `first(1..1000000)` is `1`. Such a read
that runs once also takes a build whose body can fail and has no effect (a call
of a recursive function, `AssertPresent`), where no instruction from the build
to the read has an effect: the body runs at the one index read, as the
interpreter reads one element of a lazy list, so the code can only drop the
failure of an element that it does not read (`map(f, 1..n)[k]` calls `f` once).
So does the one loop, build or filter that reads such a build at its index, from
0 to at most its length, where no instruction from the build to it has an effect
(`inStep()`): `sum(map(fib, 1..n))` makes no list, and a search of a `Map` calls
its callback up to the element that decides only, as the interpreter does
(`any(map(fib, 1..100), x => x > 1000)`). Its second half, `filters`, takes a
filter of a body that cannot fail, or that can fail and has no effect: when no
instruction reads its list, a loop that counts the elements kept (`Length`), or,
where the count is read only as equal to the length of the source (`All`), a
loop that stops at the first element that is not kept; when one instruction
reads the first element (`First`, `Find`) or none does (`Any`), and only
`0 < count` reads the count, a loop that stops at the first element kept;
`Find`, whose filter keeps an index and reads the element of the list at the
index found, carries that element in the loop (`elementsFound()`), so that the
list is read once, in the loop, and a `Map` or a `Filter` that makes it is read
at its place (`find(map(f, L), p)` makes no list); when one instruction reads
the last element (`Last`), that loop from the last index down (the body runs in
another order, and not before the element read: the interpreter does not keep an
element at which the predicate has no value); when one instruction reads the
element of another integer position, a constant or an integer known at run time
(`filter(L, p)[k]`), that loop with a count of the elements kept, which stops at
the one of that rank, from the last index down for a negative position (no
instruction reads the count, as the loop does not tell whether an element is
kept; a position computed after the filter, `filter(L, p)[k + 1]`, puts the loop
where the read is, when no instruction between them has an effect); a loop that
stops runs a body that can fail in the same order up to the element that
decides, where the interpreter stops (`find(1..100, n => fib(n) > 1000)` of a
recursive `fib` runs the predicate at 17 elements); when one loop of the same
region reduces the list (`Sum`, `Product`, `Mean`, `Max`, `Min`, `Reduce`), that
loop over the source, its body in the arm where an element is kept, counting
them where the count is read after it (the body of that loop has no effect; off
a shader it can fail, as a library predicate or a call does: it runs at the
elements kept, in their order, so `sum(filter(filter(L, p), isEven))` is one
loop); when one build of the same count reads the list at its index (`Map` of a
`Filter`, a comprehension with a condition), one filter that stores the element
of the build (CE-3498). That element is computed in an arm under the condition
of the filter, which the printer joins with the store (`kept` of a
`RegionSpelling`). A list or a record, which has no constant for the other arm,
is written in the body, where it is printed at the store, and only when it needs
no loop, conditional or call. An instruction between the two that the build
reads goes before the filter, so it must be pure and read neither the list nor
the count: `map(x => x / length(v), v)` keeps the list `v`. On GLSL the static
pass also handles a count alone when the source has a known, bounded length. It
leaves searches with an early exit alone. A `filter.prefix` (`TakeWhile`) is
taken by the rules of `All`, of the count, of the reducing loop and of the
build: its loop carries one more value, a flag that the first element not kept
sets, which is its exit (`stopping()`). A loop has one exit, so a search in the
list of a `TakeWhile` and a read of one element of it keep the list, which is
made up to the first element not kept only. `first(map(x => x * 2, L))` is
`2 * L[0]` where `L` has an element, `first(filter(L, x => x > 2))` is a loop
that stops at the first element above 2,
`any(filter(L, x => x > 2), x => x > 4)` is one loop over `L` that stops (the
loop of a search reduces the list of the filter as the loop of a `Sum` does,
where nothing else reads the count), and
`sum(filter(map(x => x * 2, L), c => c > 2))` is one loop over `L`. The guard of
a build refuses 2^32 elements, where the guard of a loop accepts 2^32 passes, so
the program must refuse the length of the view where the build was. A length
that the program knows to be below 2^32 (the length of an input, of a row
(`ARRAY_LENGTHS`), of the list of a call or of another list that exists, a
constant, the count of a filter, a `listlen`) needs nothing. Another one (a
count known at run time: `Range(1, n)`, `Tabulate(f, n)`, `Repeat(x, n)`,
`At(L, Range(a, b))`) is read through the operation `listlen`, put before the
build (`guardFor()`): its value is the count, and it throws the `RangeError` of
the build for a count of 2^32 or more. It is `may-fail`, so `dce` keeps it where
it is read: an `at` reads its value as the length, a loop to the count less 1
runs to it less 1 (a loop changes once: of two such builds that `Dot` reads, the
second keeps its array), and the pass `filters` puts it where the filter was.
The check of two lengths reads the `listlen` of each in the same way. The counts
of `Take` and `Drop` (`Min(Abs(k), n)`, `Max(n - k, 0)`) are known to be below
2^32 from the signs and the bounds of their operands. A build or a filter of the
same count that reads the build, after it in its region with only pure
instructions between them, refuses the count itself, so no `listlen` is put
(`Map(g, Map(f, Range(1, n)))`, the indices of a gather). An `elem` outside a
loop reads no length, and no `listlen` is put: the count is not refused, as
`dce` removes a build that no instruction reads. An `at` at a constant index
that is 0 or not an integer is NaN with no read of the length, so its build
stays. A `listlen` is put only where its build is removed, so a build that stays
keeps its own guard. Only the passes put `listlen`, and only on JavaScript, so
GLSL, the interval mode and the bigint mode have no spelling of it.

On JavaScript, `conditionalReads` runs after the first round of common
subexpression elimination and loop invariant motion. When a flat real list has
one reader immediately after its conditional (apart from constants), the pass
copies the scalar read or reduction into both arms. This lets `forward`
eliminate the arrays for `At(Which(c, L * Cos(K)), j)` and
`Sum(Which(c, L * Cos(K)))`. The joined length remains available to the empty
checks of `Min` and `Max`. Arms that widen integers to reals keep the original
read. For a pure element-wise operation on a list of bounded runtime length,
`forward` also uses `atElement` for a single scalar read, including negative
indices and the out-of-bounds case.

On JavaScript, `forward` can also look through a small numeric list helper that
ends in a pure build. For example, in `west(u) + east(u)` the helpers drop two
entries from opposite ends of `u`. If their only reader is one build, it can
read the two positions of `u` directly. A second round can then forward
`u = pad(xs, a, b)` into those two reads. The pass accepts one or two in-bounds
`elem` reads in that build, at its index or with a slice offset. A checked `At`
or another reader keeps the list. The count must depend on the helper length. A
`listlen` at the call site keeps the original length guard, including when
padding would overflow before a slice shortened the list. Broadcast checks stay
in the count. The copies share the inlining budget and the remaining build keeps
its chunk ticks.

Before these passes, `readMap` and `build` lower a direct JavaScript read of a
numeric or boolean Map at a constant position in bounds to the source and one
callback application. This works for an effectful callback because the effect
trace starts after lowering. The source retains its evaluation order, and the
callback draws or calls the host once. A count of 2^32 or more keeps the build
and its length check.

For other reads a callback with an effect (a draw, a call of a function of the
host) or that can fail (`AssertPresent`) keeps the array, and so do a reader at
an index the pass cannot prove is visited at most once and an `At` of integers
or booleans (its value out of range, NaN or `undefined`, is not a value of the
lane). One body is read at any number of places and at any index: a view
(`isView()`), which reads one element of another list at its own index plus or
minus a value (`Drop(L, 1)`, a row of a list of rows). Each of its reads is then
one read of the other list, so `let t = drop(xs, 1); sum(t) + max(t)` makes no
list. A matrix that the program makes is a value of the lane `rows`, which
`forward` does not read. Where its rows have one length known before it (the
product of two matrices) and only reads of a row, of a length or of an element
read it, the pass `matrixRows` makes it a build of rank 2 first: the index of a
row is then arithmetic on the number of rows, by the rule of `At`, and
`Trace(Dot(A, B))`, `Diagonal(Dot(A, B))` and `Dot(A, B)[i][j]` compute only the
elements they read. The checks of the dimensions stay. The length of a row out
of range is NaN, and in the bigint mode the pole of an absent integer
(`absentNumber()`), as `rows.rowlen.nan` gives. A full reverse traversal of a
bounded build can forward its element computation while preserving the
reduction's reverse order.

On JavaScript outside the interval mode, a pure element-wise operation can
combine several gathers in one build (none in the bigint mode, where a read of
an element can fail). Each list must have one use, the same length value and a
pure body with a checked read or a reindexed element. For example,
`RotateLeft(L, 1) + RotateRight(L, 1)` reads both elements at each position and
allocates only the result. The combined build can feed another such operation. A
possible failure or effect ends the group, including a build whose length can
reach 2^32. That build can start the next group.

On the same target, `forward` can compute a pure element-wise numeric list or
boolean mask at its only indexed read in a build or reduction. The run-time
length must fit an array. A build uses its own index and the same length. A
reduction must visit each index at most once, as in `Sum(Sin(L) + 2)`.
Conditions can guard the read. In `Which(S < 0, -1, S > 0, 1, True, 0)`, the
first read of the element of `S` is visible in the second condition. After `cse`
merges the reads, `forward` can compute even a sum of rotations there once per
position. A mask or sum also returned to the caller keeps its array.

Before GLSL scalarization, the passes forward a single element read of a bounded
build or a pure flat element-wise operation. A pure element-wise operation of a
numeric gather can write its result inside the gather's build when it owns the
only read and keeps the checked index. A reduction over a pure filter of a
stated source length visits the source in order and updates the accumulator
where the predicate holds. Emitting the filtered list itself would require a
shader value of run-time length, so that form declines. A scalar reduction can
also stream a one-clause comprehension of a small integer `Range`, including a
literal scale of it. The bounds of the range must prove at most 64 elements and
endpoint magnitudes below 2^20. The proof uses constants and finite input
declarations through rounding and power-of-two scaling. An `At` of a pure build
of a stated length can read its real element directly, including from a `Map`
that exceeds the unrolling limit or a fixed-length `ListJoin`. An invalid
constant index keeps the target's decline.

On JavaScript and GLSL, independent scalar reductions over the same bounds can
share a loop and the per-index calculations that CSE finds in it. Each
accumulator still receives its terms in order. On JavaScript a pure scalar
conditional between the two loops, such as the NaN that `Max` of an empty list
gives, does not separate them: `Max(L) - Min(L)` runs one loop. A loop that adds
one integer constant at each pass, from 0 to a length less 1, is the product of
the constant and the length (`constantSums()`), so `Sum` of a comprehension of
ones with a condition only counts. On JavaScript a loop whose single result is a
fixed-length list of reals can update its private accumulator in place when the
next value is a pure element-wise operation.

A `Sum` or a `Product` with `Limits` whose term is a flat list of numbers adds
or multiplies the terms element by element, as the interpreter does (CE-1470):
`Sum(X + i, Limits(i, 1, 3))` of `X = [0.25, 0.5]` is `[6.75, 7.5]`, and
`Sum(Which(C = U[i], i, True, 0), Limits(i, 1, 20))` of two lists `C` and `U` is
the sum, for each element of `C`, of the indexes where `U` holds it. A `Sum`
whose term is a tuple or a list of tuples, each tuple of a constant length, adds
the tuples element by element too (CE-1568): the spline
`Sum(P[Mod(k + Range(0, 1), 2) + 1]·k, Limits(k, 1, 4))` with
`P: list<tuple<real, real>>` is a list of two points. The accumulator is a tuple
(a list of tuples) of the identity, since the identity and a tuple have no sum.
A `Product` of tuples declines (`Multiply` of two tuples is not element by
element). A sum written out (above) folds the list terms from the identity with
the element-wise operation; the loop (`accumulate()`) carries a list accumulator
of the length of the term, the identity in each element before the first pass.
The length of the term must be a value made before the loop (a number, the
length of an input, of a list computed outside the sum): a length computed in
each term (`Sum(Range(1, i), …)`, or a `Range(1, u)` lowered in the term)
declines, since the accumulator has one length. As for any element-wise
operation, terms of two lengths are an error of the interpreter
(`incompatible-dimensions`) and the compiled value is unspecified. Over a range
with no term, the interpreter's value is a list of the identity only when the
static type of the sum states the length (`emptyBigOpValue()`): the loop then
gives that list. When the static type states no length and the bounds are not
two constants with at least one term, the shape of the value depends on the
bounds at run time, and the sum declines: `Sum(X + i, Limits(i, 1, N))` with
`X: list<real>` (the interpreter gives `0` at `N = 0`); with `L: list<real^2>`
it compiles and gives `[0, 0]` there. A range from a constant at most 0 to an
integer upper bound that `nonnegative()` proves `>= 0` (a `Length`) has a term:
`Sum(i X, Limits(i, 0, Length(X)))` compiles, and
`Sum(i X, Limits(i, 1, Length(X)))` declines (no term when `X` is empty). A real
upper bound is lowered through `Floor`, which `nonnegative()` does not prove.
Two declarations also settle the shape (CE-3202). A range from a constant to an
integer parameter whose declared type has a lower bound at least that constant
(`n: integer<1..>`, `leastValues`) has a term. And on JavaScript, a sum that is
the value of a function whose declared result is a tuple (`pointResults`: the
body, the last statement of a `Block`, a branch of `If` or `Which`) compiles
over any range: where it has no term, the interpreter's value of the call is an
`incompatible-type` error, and the operation `range.first`, which gives the loop
its first index, throws a `RangeError`. Past the `iterationBudget` a list sum is
a list of NaN (a tuple sum, a tuple of NaN). A list of a run-time length
declines on GLSL, and a selection at each position (`Which` of a list condition)
declines in the interval mode, as elsewhere.

A JavaScript result is read-only, as the contract of `run()` states
(`docs/COMPILATION-MODEL.md`, "inputs of the shape the compiled code reads,
results read-only"): the code returns the value it built, with no copy, so a
result can be an input (`Q` is `_.Q`), hold a part of one (`List(A, B)` holds
the input points), or be a constant that every call shares. A list of at least
16 constants of any lane (counting the constants of the lists it holds) is
computed once, when the code is loaded, in `preambleOnce` (`onceLists()` of
`print-js.ts`); below 16 the array literal at each call is as fast. An
element-wise operation of lists of constants (of any length), of such values and
of constants is computed once there too (`2·List(1, 2, 3)`, `Range(1, 10)/40`),
with the lists it reads, also with `constantFold: false`; not in the `bigint`
mode, whose catch of a pole is in the entry. No code writes to an input or to
such a list: an operation builds a new array, a write to an element is an error
of the canonical form, and a list local that its block writes owns a copy (next
paragraph). GLSL and the interval mode compute no list once this way; the
interval mode's `run()` copies its inputs and its result.

A `List` of at least 128 real number literals (`PACKED_LIST` of `lower.ts`) is
one `numbers` instruction that holds the numbers, not a `list` of one `const`
per element: its cost is a few array operations, not a walk of each pass over
9,801 constants (CE-1946). It is printed as that `list` would be, of the integer
lane when every number is a safe integer, and two such lists of the same numbers
are one value (`numbersOf()`, `cse`). `fold` reads an `elem` of it at a constant
index as the constant of that number; `scalarize`, which writes out lists of at
most 64 elements, does not read it. A list local of known elements (CE-1925)
reads the constants of its numbers where it reads them. Not in the `bigint` and
interval modes, whose numbers are lowered another way.

A list local written in place (JavaScript; CE-1462): a `Block` local whose value
is a list of reals, integers or booleans of rank 1 and that the block writes
with `Assign(L, ReplaceAt(L, i, v))`, `Assign(At(L, i), v)` or
`AddTo(At(L, i), e)` (`L[i] += e`) has the binding role `list`. An open
parameter can leave the indexed target intact at boxing. The held argument's
list type then proves the local can use `listWrite()`. An array binding still
goes to the array store. A direct comprehension operand of `Sum` can have a
single `getat` in the unfiltered build body. The sum consumes it before the next
write and the read stays ordered.

For a selection write, `listWrite()` first requires a host list input or a
materialized initializer, using the same `Listed` evidence as a host call. The
owned copy alone cannot distinguish a lazy collection. `positions()` normalizes
fixed indices at compile time. The JavaScript operation `wixs` checks a dynamic
list with `wix` and rejects duplicates after normalization. Spans use `spanWalk`
and check each position before the update. Masks and pure predicates filter
zero-based positions. The replacement is evaluated once. A length agreement
check precedes the store loop for a list replacement. The loop emits the usual
`set` or `get`, add and `set` instructions, so the outliner can recognize the
same accumulator and check for other reads of it. In the `bigint` mode `wixs` is
`_bwixs`, of `_SYS.bwix`, and the check of the two lengths is `_bagree`
(`lists.agreements`, "Matrices").

The declaration copies the value (`copy`, `$0.slice()`), so the local owns its
array, also when the value is an input (`let L = H`) or a list computed once.
Its writes change that array: `wix` is the index from 0 of the index `i` of a
list of `n` elements (from the end when negative; it throws `out-of-range` for
an index that is 0, not an integer or out of range, where the interpreter gives
an error; a constant index in a list of stated length is a constant, and one out
of range declines), `get` reads the element there and `set` writes it; `AddTo`
evaluates `i`, then `e`, then writes the sum. `At(L, i)` is `getat` (`_at`, of
booleans `getatu`), not `at`. The copy, the reads and the writes are `effectful`
("Effects"): no pass merges, moves or removes them, so no read of the array
crosses a write of it, and the lowering memo never shares a read; the SSA value
of `L` does not change, and a `Loop` or an `if` carries nothing for it.
`inPlace()` checks the scope of the local (the statements after the declaration)
before the copy: no function literal reads `L` ("read in a function literal (a
capture)": the function can run after a later write, which compiled code would
show). `At(L, i)` is `getat` and `Length(L)` the length of the array, which no
write changes. Any other read of `L` (`M = L`, `f(L)`, `List(L)`, `Sum(L)`,
`Tuple(L, s)`, an argument of `Apply`) is a `copy` of the array at the read
(`symbol()`, CE-1485): the interpreter's lists are values, so no later write
changes what was read, and the code shares no array of a written local. The
value of the block, its last statement `L` or `Typed(L, …)`, is the array
itself, after every write (`whole`). A copy is effectful, so an operation that
declines an operand with an effect (`Reverse(L)`, a lazy `Comprehension` body)
declines such a read. Any other write (`Assign(L, Append(L, v))`, a whole list,
a declaration of `L` again in the scope) declines with "a write to a constant …
or to a list local", as before. A written value whose lane is not a sub-lane of
the element lane declines, with one exception; the element lane is the declared
one (`Declare(L, 'list<real>', …)`) or that of the value. The exception
(CE-1480): a real written to a list local of integers of no declared type
(`ReplaceAt(L, 1, 0.5)` of `L = [0 for k in 1..n]`), which the interpreter
widens to a list of reals. `listWrite()` then throws `WidenList`, and `lower()`
lowers the program again with that local on the real lane from its declaration
(the copy is on the real lane): its elements before the write are the same
numbers, so every read gives the interpreter's value, and a read that needs an
integer declines as for any real. A declared `list<integer>` (the interpreter
gives an `incompatible-type` error), a complex and a boolean value still
decline. The declaration also copies a constant (`let L = C` of a
`const C = [1, 2, 3]`, shared through `preambleOnce`), which no write changes. A
write in a `Sum`, a `Product`, a `Map` or a `Filter` body to a list local
declared outside it declines, as for a scalar local. GLSL and the interval mode
decline such a local. The `bigint` mode spells `copy` as JavaScript, `get` and
`set` at the `Number()` of the position of `wix` (`_SYS.bwix`), and `getat` and
`getatu` as `_SYS.bat`, whose pole out of range is the number `NaN` where the
other modes give `NaN` or `undefined`. In a random frame these operations are no
draw sites (`LIST_LOCAL_OPS`, `seededWarnings()`); a call of a function that
writes a list local is `effectful` and counts as one (a warning
`seeded-draw-order` that a frame around such a call can give where its draws are
in order).

`ReplaceAt(L, i, v)` as a value (`replaceAt()`; CE-1487), not the right side of
the write of a list local: of a flat list of reals, integers or booleans and a
scalar `v` of the same kind, the build whose element at `wix(n, i)` is `v` and
whose other elements are those of `L` (an integer list and a real `v` give a
list of reals, as the interpreter's). It is pure: `L` is not changed. A constant
index of a list of stated length is a constant; one that is 0 or out of range
declines (the interpreter leaves `ReplaceAt` unevaluated). An index known at run
time is `wix` (it throws `out-of-range` for an index that is 0, out of range or
not an integer, where the interpreter gives an unevaluated form or an error), on
JavaScript only (`bwix` in the `bigint` mode): GLSL and the interval mode
decline it. On GLSL, which builds no list, a constant index of a list of a
constant length is the list of its elements. A boolean value in a list of
numbers, or the reverse, and a complex value decline.

In default JavaScript, `replaceRow()` lowers both `ReplaceAt(M, i, row)` and
`ReplaceAt(M, i, j, v)` on numeric matrices or lists of numeric rows. It checks
the row with `slot()`, then copies a numeric row or builds it with `replaced()`
for a cell write. The indices and replacement are evaluated before the copy
loop. A local write uses the rows binding, including its integer widening and
loop state. A list of tuples has a different element representation.

For inferred numeric rows, `inPlace()` can prove that all writes are single cell
assignments and that no function literal captures the local. `copy.rows` copies
the input and each row independently. `getat.cell` and `set.cell` are ordered
with that copy and with one another. A cell read does not change state in a
comprehension. Stores use the two checked slots, with the second length taken
from the selected row. The local is outside the loop's carried values. A whole
read copies it unless it ends its block. If ordering these operations prevents a
lazy consumer from compiling, lowering retries with the functional updates.

`parallelAssign()` evaluates the targets and then the values. For two adjacent
row writes to the same local, `withRows()` builds a single copy. It tests the
last position first to preserve write order, and copies the old row only when
neither position matches. For a swap at simple indices, both reads use the slots
already checked for the writes. `preserveRows()` tracks the origin of the row
widths across swaps and cell writes. A branch keeps a shared origin. A loop
recovers the initial width if the yielded value has the loop parameter as its
origin. Other replacements rely on the ordinary branch and list build for a
common width.

A numeric tuple list on JavaScript outside bigint and interval modes uses the
same copying build for `ReplaceAt`. The source has tuple axis 1 and the
replacement must have axis 0 and the same width. The branch joins the numeric
lanes. `tupleListLayout()` follows transparent aliases of the list and its
elements for whole locals and results. For a local with no declared type, the
lowered initializer can prove the tuple axis. This lets `rebuiltOnly()` accept
indexed replacements alongside growth. `fitWhole()` checks the resulting lane,
width and tuple axis at assignment.

An inferred list of tuples of vectors has rank three and tuple axis one.
`fitWhole()` checks both inner widths. A loop that carries this list can carry a
numeric vector of the matching width in one slot. `carry()` checks the width on
entry and on the back edge. A change of width declines, including an unrelated
growing vector of that width. For a callback field, `mappedLists` identifies the
specific mapped result. A threading operation can also prove a list result. The
shape alone cannot distinguish a range.

`emptyListKind()` can take a candidate point width from a single numeric tuple
appended to an untyped empty list. The empty build has that tuple axis and
starts with integer coordinates. `fitWhole()` checks each assignment and can
request the usual retry with real coordinates.

For a conditional returning tuples, `tupleProofs` distinguishes positional
records from heterogeneous lists. If both arms consist of numbers and points
(`pointsOf()`), `branch()` can rebuild the record in each arm that needs an
integer field widened to real. The join checks the field shapes and tuple marks.
A joined tuple keeps the proof for enclosing cases and for destructuring.

`emptyListKind()` can select a whole string list for an untyped `[]` when a
counted loop appends a literal list of strings. This uses the same
representation as a list built from a string set. The initial build has length
zero. Each write must join strings (`assign()` checks the operands to preserve
string ordering). The ordinary rules of `stringListRefusal()` still apply at
branches and loop boundaries. A loop over dictionary keys can still use elements
known at emission.

An explicit `list<string>` on an empty JavaScript local selects the same whole
list without inspecting the loop. It excludes fixed dimensions and character
lists. For `String`, an integer local plus a constant can supply an offset even
when the expression has type `number`. A mapped integer element of a whole list
with a fixed lane uses `present` before formatting because an indexed read can
have stored an absent operand.

For a counted loop that appends a numeric dictionary or a pair of an integer and
a numeric list, `emptyListKind()` proposes field lanes from the literal. The
empty build has a record for its element. `looseRecord()` makes the first length
of a list field variable. `Binding.whole.element` keeps the layout at a loop
parameter and when a branch joins two lengths. `fitWhole()` checks the actual
lowered fields and marks on every write. A positional record can also represent
a heterogeneous list, so `assign()` requires a literal tuple at each append to a
list of pairs.

A list local written whole (JavaScript; CE-1481): a `Block` local whose value is
a list, each write of which in its scope is `Assign(L, value)` (`rebuiltOnly()`:
no flat-list `ReplaceAt(L, …)` value, no indexed target, no `AddTo`, no write in
a function literal, no declaration again), is a `local` binding with `whole`
(`wholeLocal()`): a list of reals, integers or booleans of rank 1, or a list of
points of reals or integers (marked a tuple on its inner axis), of the declared
type or of the type of its value; a declared `List()` is an empty build of that
type (a stated length is at least 1). Each write is a new SSA value, as for a
scalar local (`fitWhole()`): the same rank, the same lengths after the first and
the same tuple mark, of a sub-lane, and any first length; another value declines
("a value of type … written to a list local of type …"). A real list written to
a list of integers of no declared type throws `WidenList`, as above, and the
local is on the real lane from its declaration. No array is written, so the
local has no alias rule and no copy: `M = L` and `f(L)` read the value. A `Loop`
carries two values for such a local, its length (an integer) and the list whose
type names it (the verifier reads the initial value, the yield and the result of
the list at the length carried before it); `branch()` joins two lengths of such
a local's list of points as it joins flat lists (a length result before the
list), and a random frame (`seededFrame()`) gives the length of a list made in
it as a result before the lists. The gasket's `fillGap` and `generations`
(`out = [...out, (…)]`, `out = fillGap(…, out)`,
`out = [...take(out, i), c, ...drop(out, i)]`) compile this way. A local with
both a whole write and a write in place declines with the cause of the paragraph
above. For a numeric tuple local with no type annotation, `wholeLocal()` records
the fixed `tupleLength`. A loop carries one value and preserves its tuple axis.
Each assignment must replace the tuple with one of the same length. An empty
list of no stated type takes the integer lane, which a write of reals widens
(CE-1918). GLSL (no run-time length) and the interval mode decline such a local.
The `bigint` mode compiles it; `emptyListKind()` gives no kind there, as the
mode declines points, strings and records.

For a declared empty list in default JavaScript, `variantType()` or
`namedTupleLayout()` can supply the element type. The initial `list` instruction
has no operands and its length value is the integer zero.
`Binding.whole.element` carries the declared layout through branches and loops.
`fitWhole()` checks the element subtype at each write, so a first write of one
constructor need not fix the tags of the next iteration. The positional tuple
check applies only to unnamed records. A literal list of possibly missing
variants declines before `withShape()` would drop the absence marker.

A list operator that declines an effect in an element, in its function or in a
list operand, because the interpreter evaluates fewer elements, in another order
or lazily (each "with an effect declines" of this section, and `Zip`), does not
count a read of a `vars` name (`Builder.changes()`): a `vars` entry is a value,
the same at each read (the compile guide), and no instruction of the program
writes it, so each read gives the value of the name that the interpreter reads
once (`CountIf(L, t ↦ t > T)` with `vars: {T: …}` compiles; CE-1612). A draw
from the caller's frame, a write and a call of a function of the host still
decline. The text is still read at each use, once per element evaluated; a text
with an effect (`'_.draw()'`) runs that many times, and its result is
unspecified, as the guide says.

`Comprehension(body, Element(i, L))` is a build of `body` over the source of `L`
(a list, a `Range`); with a condition, `Element(i, L, cond)`, it is a `filter`
of `L` by `cond`, then a build of `body` over the elements kept. The
interpreter's list is lazy: it evaluates the condition and the body of an
element only when the element is read (`Length` reads none), so a condition or a
body with an effect declines (`Length(Comprehension(Random(), Element(z, D)))`
draws nothing in the interpreter). A condition can make one stable read of a
local boolean table (see `checkGuards()` below). On JavaScript,
`assignedComprehension` also recognizes the cell copy described under
`obj.store.array` and a pair of zero-argument draws. For the latter,
`hasListingEffect` establishes that the interpreter lists the assigned
collection (CE-3190). The unguarded range build must contain both draws.
Repeated reads reuse the pairs. A call of a user function that has no effect,
also of a recursive one (`may-fail`), is not one: the instructions of the
function's body, among them its recursive call, whose effect is not known while
the body is lowered, are not counted as the caller's (`Builder.define()`), so
`Comprehension(r(i), Element(i, Range(0, 5)))` of
`r(k) := Which(k ≤ 0, 0, True, s + r(k − 1))` compiles. The compiled elements
are computed eagerly, as those of any `may-fail` body: an element that the
interpreter does not read is computed too
(`At(Comprehension(r(i), Element(i, Range(0, 300))), 2)` computes `r(300)`, past
the interpreter's recursion limit), and one past the JavaScript stack throws a
`RangeError`. A call of a function in a `Comprehension` of its own body is taken
as `may-fail`, the least effect of a function on a cycle of calls (CE-2255):
`M(n) := If(n = 1, [1], [2·M(n − 1)[1] + i for i = 1..n])` compiles. When the
program is lowered, a function whose call was taken so and whose final effect is
`effectful` (its body draws) declines the program, and `lowerWide()` lowers it
again with each such call `effectful`, where the `Comprehension` declines; a
decline of the first lowering for another cause also gives the second lowering,
so no program that compiled with `effectful` declines. The cost: a program that
emits a recursive call and declines is lowered twice. Two independent clauses or
more, `Element(i, L)` each, are the interpreter's flat list over the Cartesian
product, the last index the fastest
(`Comprehension(10k + j, Element(k, Range(1, 2)), Element(j, Range(1, 3)))` is
`[11, 12, 13, 21, 22, 23]`): one build over the product of the lengths, whose
index `k` gives the index of clause `j` as `Floor(k / s_j) mod n_j`, with `s_j`
the product of the lengths after it. On JavaScript outside the interval mode,
the `bigint` mode included, the last clause can have a condition (CE-3498): a
`filter` of the index of the product, then the build over the indices kept,
which the pass `filters` makes one loop. A condition of an earlier clause and an
effect in a clause or in the body decline.

In the same JavaScript mode, `product()` can bind an integer pair, checking the
tuple mark and width before reading either coordinate. When the last source
depends on an earlier index, only the independent prefix uses fixed strides. The
`build.flat` region evaluates the final clause inside each outer binding and
appends the elements of its result in order. It yields the total length and the
concatenated list. The tuple axis and record layout of the inner list stay
unchanged. This covers a dependent `Range` and either the row `A[i]` or the
singleton `[A[i]]` after `i in 1..length(A)`. The singleton preserves a pair as
one item for destructuring. A single unguarded clause over numeric pairs can
discard either coordinate when its body does not read `_`. Other dependent
sources decline. A rectangular product could visit indices outside the range or
skip elements of a longer row.

On JavaScript, `prefix-sums.ts` turns a build of consecutive scalar sums into an
`iterate`. In
`Comprehension(Sum(t(p), Limits(p, 1, k)), Element(k, Range(1, n)))`, the term
must read no `k`, including in a nested loop or a conditional. For `k > 1` the
loop starts at `k` with the previous sum, so the terms are still added in order.
Each row starts at `k = 1` with zero. If the range descends, the remaining sums
are empty. The last clause can also use an explicit step of one. With a finite
`iterationBudget`, the guard checks the entire sum before its last pass.

A call of a small user function that returns the sum can use the same carry. The
check follows the actual parameters and captures of the compiled function. Only
this call is copied, under the inlining size and growth limits. Other steps, a
filter, and the interval and bigint modes keep the ordinary lowering.

`ListJoin(L1, …, Ln)` of lists and scalars (a scalar is an element) is a build
over the sum of the lengths, whose element at `k` is read from the first list
whose end is after `k` (a chain of `n − 1` tests per element); its lists are of
numbers, or all of points. On GLSL it declines (a build). `Join` of operands
whose static types are lists is the same build (`Join(L, M)`, `Join(L, x)`,
whose scalar the canonical form puts in a `List`); an operand of another type
declines, since the interpreter's `Join` appends a tuple as one element, and of
sets is a set, of strings a string. On `javascript`, an operand that is a list
literal of elements of two types (`[1, []]`, a record of its elements) gives
each element as one element of the build, whose elements are then sums (`join()`
of `lower-lists.ts`, #638).

On JavaScript, `Zeros`, `Ones`, `Fill`, `IdentityMatrix`, `ZeroMatrix` and
`OnesMatrix` (`CONSTANT_MATRIX_HEADS`, `constantMatrix()` of
`lower-matrices.ts`) are a build for each axis, whose body is the value, lowered
once before the builds. The cell of `IdentityMatrix` at `(i, j)` is a branch on
`i = j`. Each extent is a scalar of the integer lane. For the first three its
count is that of `Range(1, n)`; for the last three it is `rows.extent`, which
throws below 1 (a constant below 1 declines). A square matrix reads one value
for its two lengths, so a kernel needs no check of its order. The heads are
`LOOPS`, so a closed extent does not cause the interpreter to materialize the
list during lowering.

`Repeat(v, n)` is a build of `n` copies of `v`. A pure value is lowered once
before the build. The interpreter evaluates a value that is not pure once per
element, in order, and not at all for a count of 0, in every position (CE-1396),
so such a value is the body of the build, as the body of
`Map(_ ↦ v, Range(1, n))`: `Repeat(Random(), 3)` is three draws, and a short
list keeps its loop on JavaScript. A write to an outer local in the value
declines, as in a `Map` body, and so does a draw on GLSL. The count is that of
`Range(1, n)` (`rangecount`): 0 below 1, the floor of a real count (a count that
is not an integer is an error of the interpreter, unspecified); a constant count
is a stated length, so a short list is written out (`Repeat(-1, 2)` is
`[-1, -1]`). A run-time count that is NaN (a bound with no value:
`Range(1, Ceil(Log(a)))` at a negative `a`, the digits of a number in Tycho's
documents) is an empty list on JavaScript (`rangecount` is
`_SYS.rangeCount(…) || 0`), where the interpreter leaves the `Range`
unevaluated. An infinite count still throws. The length guard of a build applies
to a run-time count: one of 2^32 or more throws on JavaScript and is `entire` in
the interval mode, where the interpreter keeps the list lazy; a constant count
of 2^32 or more throws on JavaScript and declines in the interval mode (a list
whose length is not one number). On GLSL a count known at run time declines
(`rangecount`), as do a count below 1 and one above 64 (a build). `Repeat(v)`
(an unbounded list) and a value of a run-time length (a list of lists of
run-time length) decline.

`Iterate(f, x0)` is an unbounded list, read through `Take(Iterate(f, x0), m)`
(the first `m` elements), `At(Iterate(f, x0), i)`, `First`, `Second` and
`Third`: the region `iterate` (`iterated()` of `lower-lists.ts`), a loop of `m`
passes, or of `Max(i, 0)` for an `At`, whose accumulator is a variable that each
pass sets to its element and writes into the list, from `x0`. Its element `k` is
`f(k, element(k − 1))`, or `f(element(k − 1))` when the value of `f` requires
one argument, the choice of the interpreter's `iterateArgs()`: a literal by its
signature, a user function by the required parameters of its literal (a name
declared `function` that holds a unary literal is unary; `s` declared
`(real, real = 2) -> real` with a literal of two parameters is called with two),
a library operator by its signature (`Sin` is unary). `At` of an index below 1
is NaN, where the interpreter gives `Missing`. The accumulator and the elements
are real or integer scalars: an integer `x0` keeps the integer lane when `f`
gives an integer of an integer (a trial lowering, not emitted, settles it:
`a ↦ a/3` from 1 is real). With no `x0`, a function of two parameters whose body
does not name its second compiles (`Iterate((i, a) ↦ i²)`, the interpreter's
`[1, 4, 9, …]`); another declines (the first accumulator is `Nothing`). A count
or an index that is not an integer declines (the interpreter rounds a real count
of `Take`); a negative constant count declines and a negative count at run time
throws (`_present`), where the interpreter leaves `Take(Iterate(…), −2)`
unevaluated. Declined: an effect in `f` or `x0` (the interpreter's list is lazy
and memoized), a list or a tuple accumulator, a complex or a boolean element,
`Last` and every other consumer (`Drop`, `Length`, `Sum` of the unbounded list),
GLSL and the interval mode. In the bigint mode the region counts its passes with
a number (`counters` of `JS_BIGINT`), its elements are integers, and a negative
count at run time is the pole of an absent integer (`unboundedCount()`).

**Endless lists.** `Range(a, +oo)` and `Range(a, +oo, d)` of a constant integer
`d >= 1`, under any number of `Map` and `Filter` of a function of one parameter,
of `Comprehension` of one clause `Element(k, S)` or `Element(k, S, c)` (a
`Filter` by `c`, then a `Map` of the body), and of `Drop` and `DropWhile`
(`isEndless()` of `lower-lists.ts`), have no length, so they are no source:
`source()` declines them. `endlessRead()` lowers the reads that stop, before
their operand is lowered, on JavaScript outside the interval mode. The element
at the index `j` of the range, from 0, is `a + j·d` through the `Map` functions
(`endlessElement()`). `endlessKeeps()` is the test that every `Filter` keeps the
element at an index: it runs the functions in the order of the interpreter, each
`Filter` in a conditional of the one before. `endlessIndex()` is a `loop` with
an `exit`, from a given index to 2^53 − 1 (the count of a `Loop` with no
clause), whose body is that test and which carries the flag of the exit and the
index (`endlessSearch()` gives both). `Find(S, p)` is the element at the index
found with `p` as a last `Filter` (`endlessWhere()`). `Any(S, p)` is the flag of
that search, and `All(S, p)` the opposite of the flag of the search with `p`
negated: the value reads the loop, so no pass removes a search that does not
end. `IndexWhere(S, p)` is that index plus 1, or with a `Filter` the number of
passes of a loop over the elements kept, each found from the index after the one
before, that stops where `p` holds (`endlessPosition()`). `lastKept()` is the
index of the range of the element at a position `n` of the list: `n − 1`, or
with a `Filter` the index that a loop of `n` passes carries, each pass finding
the next index kept (no list is made, and a constant `n` of 1 is one search with
no loop around it). `At(S, i)` of an integer `i`, and `First`, `Second` and
`Third` (the indices 1, 2 and 3), are the element at that index (`endlessAt()`).
A constant index below 1 declines, and one at run time is the absent value (NaN,
in the bigint mode the pole of an absent integer), where the interpreter gives
NaN at 0 and leaves a negative index unevaluated. `Take(S, m)` and
`At(S, _IndexSpan(Nothing, m, Nothing))` are a build of `m` elements
(`endlessFirst()`): with a `Filter`, the region `iterate` (`scanned()`) first
makes the list of the indices kept, each found from the index after the one
before, and the build reads the elements at these indices. A `Map` therefore
runs once more at each element read; it has no effect (an effect declines, as
the interpreter computes the elements lazily). The count `m` is
`unboundedCount()`, as for an `Iterate`. `Drop(S, n)` and `DropWhile(S, p)` are
the same list over the range from a later index (`endlessFrom()`): the index
after the one that `lastKept()` gives for `n`, and the first index whose element
the `Filter`s keep and `p` fails for (`failing()`: `p` as a last `Filter` that
keeps where it fails). That search is emitted where the list is lowered
(`endless()`). `At(S, Range(lo, hi, 1))`, the form of `S[lo..hi]`, is the first
`max(hi − lo + 1, 0)` elements of the list after its first `lo − 1`
(`endlessSpan()`); a constant `lo` below 1 declines, and one at run time throws
(`unboundedCount()`). A span whose count is 0 makes no search (a constant count,
or a conditional at run time over a list with a `Filter`). The list of a
`TakeWhile` of an endless list is built whole, by a search that may not end, so
it is lowered only for an operator of `WHOLE_READERS`, which reads every element
in the interpreter too: `node()` of `lower.ts` records the `TakeWhile` under
such an operator, also through a `Map` or a `Filter` (`readsWhole()`), and
`endlessRead()` declines one that is not recorded. A `Range` with no stated step
counts down where `hi < lo`, and declines. `TakeWhile(S, p)` finds the index of
the first element that `p` fails for, then builds the elements at the indices
below it, or with a `Filter` at the indices below it that the `Filter`s keep (a
filter build of the indices, `over()`; `endlessWhile()`). The bound of each
search is not below 2^32, so its loop is not `counted` (`totality()`) and no
pass moves it to a place where the program would not run it. Elements that are
not real numbers decline. A local that its block writes once and whose value
`isEndless()` holds the list (`bindEndless()`, from the `Declare` of `block()`
in `lower.ts`): the list is lowered at the declaration, and its `Endless` is
kept by the binding of the name, whose value is a `nothing`. Its functions are
lowered at each read, in the frames of the read, so the declaration records the
binding and the value of each name that they mention and do not bind themselves
(their parameter, the parameter of a function inside, the index of a `Limits`
clause or of an `Element` clause of a comprehension, a loop, a sum or a product,
a local of a block), and `endless()` declines a read where one differs (the
interpreter reads these names at the declaration). A free name with no binding
yet, an input that the code has not read, is read at the declaration so that it
has one. Such a name holds a number, a boolean or a string; a function that
calls a name of a frame (a local function) declines. `nameValue()` declines
every read of the local that `endlessRead()` does not lower. The writes counted
are those of the statements lowered (`writtenOnce()`), so the block can be a
`Program`, which has no scope.

`Map(f, L1, …, Ln)` of two lists or more is the interpreter's list as long as
the shortest list (`Map((a, b) ↦ a + b, [1, 2, 3], [10, 20])` is `[11, 22]`): a
build over the `Min` of the lengths (the least stated length, and the length
values; on GLSL a constant, so the elements are written out as for one list)
whose body binds each parameter to the element of its list at the index. The
callback is a function literal of `n` parameters of distinct names (a named
function such as `Map(Add, A, B)` declines, and so does a name written twice, of
which the interpreter binds the first; the canonical form makes a literal of
another arity and a scalar source an error); a tuple source and a list with an
observable effect decline (the interpreter reads the lists up to the shortest).
On JavaScript, `readToShortest()` accepts a source whose only effect is a draw
site in its own seeded frame, as for a stored value (`drawSites()`). For
example, `Zip(A, WithRandomSeed(7, RandomShuffle(Range(1, n))))` can build the
whole shuffle even when `A` is shorter. A draw in the seed itself still uses the
caller's frame and declines. In the interval mode lists of run-time lengths
decline, as for `Zip`. `ListFrom(L)` of one list (a list of numbers, of points,
of colours; a `Range`, a `Map`, a `Filter`, a `Zip`, a call) is `L`: every list
of the slice is listed. Of a scalar, a tuple, a string or several operands (a
list of one element, of the elements, of the characters, the concatenation, in
the interpreter) it declines. `At(L, I)` of a list of numbers or of points `L`
and a list of numbers `I` (not a tuple) is the build of `At(L, i)` over `I`,
each index under the rule of `At`, as the interpreter's and as
`Map(i ↦ At(L, i), I)` (`At([10, 20, 30], [1, -1, 0, 2.5])` is
`[10, 30, NaN, NaN]`; of points, a point of NaN out of range, on JavaScript
only); of a list of booleans (an index out of range would put `undefined` in a
list of booleans) or of lists it declines, and so does an `At` of two index
operands, one of them a list. `At(L, M)` of a flat list `M` on the boolean lane
(a mask) and a list of numbers or of points `L` is a `filter` over the `Min` of
the two lengths (as for `Map` of several lists), keeping `L[k]` where `M[k]`, as
the interpreter's: a mask shorter than `L` keeps nothing past its end, and a
longer one is read only as far as `L` goes
(`At([1, 2, 3, 4, 5], [True, False, True])` is `[1, 3]`). A list of 0 and 1 is a
list of numbers, not a mask; an index typed as a union declines. A list on the
boolean lane holds only true and false, so no compiled mask has an undefined
member (the interpreter's `Missing` or `NaN` member, which keeps nothing, comes
from forms that decline: a `Which` with no default, a literal `Missing`). On
JavaScript outside bigint mode, a pure ordering chain with flat lists lowers
each operand once, then combines adjacent comparisons by element-wise `And`. The
scalar case keeps its short circuit. The rows that make a mask thread as the
interpreter's: `Equal` and `NotEqual` of a list and a scalar (`L[K = 1]`; of two
lists the interpreter compares the lists, one boolean, `equality()` below;
equality chains with a list decline), and `Not`, `And` and `Or` of lists, with a
scalar broadcast (`And(False, M)` is a list of false); an `And` or an `Or` of a
list lowers every operand, and one with an effect declines. Lists of two
run-time lengths are compared at run time ("Lists"): a `RangeError` where they
differ, the interpreter's `incompatible-dimensions`. In the interval mode such
an `And` or `Or` has the first operand's length. `Not` of a tuple of booleans
(`Not(Tuple(p, q))`) is the tuple of the negations, as the interpreter's. A mask
or a base of a mask with an effect declines: the interpreter reads a lazy base
at the kept positions only (`At(Map(k ↦ k + Random(), A), M)` draws twice for
two kept positions). On GLSL a list of booleans of a stated length is a `bvec`
(`Or(M3, L3 > x)`), and the filter declines; in the interval mode a mask element
undecided over the box gives the whole range, as for `Filter`.
`Clamp(x, lo, hi)` is `ElementMin(ElementMax(x, lo), hi)`, the interpreter's
`min(max(x, lo), hi)`: `hi` when `lo > hi` (on GLSL `min(max(…))`, not
`clamp()`, whose value is undefined there), integers stay integers, and each
operand threads over a list (`At(L, Clamp(Floor(I), 0, +∞))` is the floored
index of each element of `I`, NaN below 1).

`Equal` and `NotEqual` of two lists, of two tuples and of two booleans
(`equality()` of `lower.ts`, CE-1532) have no row signature. Two lists, or two
tuples, of real numbers are compared as the interpreter compares them: one
boolean, true when they have the same length and each element equals the element
at its index. The elements are compared as two numbers are (the exact equality
of compiled code, no tolerance; a NaN element equals nothing, so `Equal(L, L)`
of a list with a NaN is false, as the interpreter's). Two stated lengths that
differ are the constant `false` (`Equal(P, T)` of a point of two and a point of
three coordinates); two equal stated lengths are the conjunction of the
comparisons (`(P[0] === Q[0]) && (P[1] === Q[1])`; a loop on GLSL); with a
run-time length, the code tests the lengths and compares the elements up to the
shorter list in a loop (JavaScript and the interval mode; GLSL has no list of a
run-time length). Two booleans are equal when both hold or neither does,
`(a && b) || (!a && !b)`, with the rows `And`, `Or` and `Not`, so a list of
booleans and a boolean thread (`Equal(B, b)` is a mask) and the interval mode
gives the Kleene verdict (`'maybe'` for an undecided operand). `NotEqual` is the
negation. A chain of booleans is the conjunction of its pairs. Declined: a tuple
and a list, and a tuple and a scalar (the interpreter gives `False` whatever the
elements); lists of lists and lists of points; two lists or two tuples whose
elements are booleans (`Equal(Tuple(True), Tuple(True))`), complex numbers,
strings or colours; a boolean and a number; and a chain of three operands or
more with a list or a tuple, whose value in the interpreter is not the
conjunction of its pairs (`Equal(L, L, 3)` is `False`).

`If` and `Which` of a condition whose static type is a list of booleans
(`Which(3 < L, 1, True, 0)`) are the interpreter's selection at each position
(`numpy.select`, `select()` of `lower.ts`): a build over the length of the first
condition whose element is the first arm whose condition holds there, a list arm
read at the position and a scalar or a point (a condition or an arm) the same at
every position, NaN (a point of NaN) where no condition holds and there is no
clause `True` (`Which([2, 5] > 3, 1)` is `[NaN, 1]`); `If(c, a, b)` is
`Which(c, a, True, b)`, as in the interpreter. An `If` of a list condition with
no `else` is that selection for a scalar or a point arm (`If(3 < L, 1)` is
`[NaN, 1, 1]` at `L = [2, 5, 7]`). For a list arm (of numbers or of points) it
is a restriction, as in the interpreter: the selection ends at the shorter of
the mask and the arm (`If(3 < L, K)` is `[1, 2]` at `L = [5, 5, 5]`,
`K = [1, 2]`). An `If` of a scalar condition with no `else` whose arm is a flat
list of numbers or a list of points has, where the condition is false, the list
of NaN (of points of NaN) of the length of the arm; a length made in the arm
(`If(0 < x, Range(1, Floor(x)))`) is not visible in the other arm, and declines.
For a broadcast such as `If(c, L + K)`, `uncheckedLength()` recovers the input
length for the false arm. If the first operand has a local length,
`agreedInput()` finds an input length among the operands of the same broadcast
check. The check stays in the true arm. The length of an input list is also
available when a user function first reads the input in the arm: it is then a
parameter of the body (`capture()`, `Lowering.inputLengths`; CE-3032). The
interpreter's value there is `Missing`, which `IsMissing`, `Coalesce`,
`AssertPresent`, `Length` and `Rest` read as absent, and a compiled list is
never absent: such an `If` compiles only where no operator can tell the list of
NaN from an absent list (`nanForAbsent()` of `lower.ts`). These places are: the
result of the program (the root, an arm of such an `If` or `Which`, the last
expression of such a `Block`); the list that `First`, `Last`, or `At` with
indexes that are numbers reads (an element is NaN or a point of NaN, the absent
element); an operand of `Max`, `Min`, or of a `Sum` or a `Product` with no index
(the value is NaN); an operand of an operator row, the body of a `Sum` or a
`Product` with an index, the argument of `PointX`, `PointY` or `PointZ`, or the
list that an `At` with a list or a `Range` as index reads, when the value of
that call is in one of these places too (`At(2·If(0 < x, L), 1)`, not
`Length(2·If(0 < x, L))`); and an arm of an `If` or a `Which`, or the last
expression of a `Block`, whose value is in one of these places. In any other
place (a discharge, `Length`, `Rest`, another list operator, a binding, an
argument of a function, an element of a list) it declines. One boxed `If` in
several places must be in such a place each time. The value of a name that the
program reads (`expression()`) is in such a place when each occurrence of the
name in the program is (`readers` holds the symbols too), and no value of
another name and no body of a user function that the program reaches has the
name (`heldAsAbsent()`); a new name that holds the value, or a read of it from
another value, checks again each `If` of the entry whose list of NaN was already
accepted (`nanAccepted`). The conditions, the arms and the default are lowered
once, before the build, all of them: the interpreter evaluates an arm and a
later condition only where the selection reaches it, so one that is not pure (an
effect, a write to a name, an operation that can throw such as `AssertPresent`,
a loop, a recursive call) declines. Two exceptions (CE-1562). A `Range` arm is
read at each position (`lo + k·step`) and is never built. A list that an arm or
a later condition builds (`Map`, `At` of a list of indexes) is accepted when it
has the length of the first condition, or, in a later condition with no scalar
condition before it, the length of that condition: a build fails only at 2^32
elements or more, the first condition exists, and the interpreter evaluates
every list condition up to the first scalar condition that holds. A build of
another length in an arm declines (`Which(3 < L, Max(Range(1, x)), True, 0)`).
The first condition reached must be a list: a scalar condition before it selects
its arm whole when it holds, a value of another shape (its static type is a
union), and declines. Arms are all numbers or booleans (with a clause `True`:
without one, the interpreter gives `Missing`) and flat lists of them, or all
points of numbers and lists of points (on GLSL a list of points of a constant
length is an array of vectors, below; another declines). Stated lengths that
differ decline (the canonical form already gives `incompatible-dimensions` for
most); lists of two run-time lengths are an error of the interpreter
(`incompatible-dimensions` for a later list condition that it evaluates, and for
an arm of another length where a position selects it, of `Which` and of `If`
with an `else`). A condition or an arm that is an element-wise operation of two
lists of run-time lengths compares them ("Lists") once, before the selection,
and its build is accepted (`If(L > 0, L·M, 0)`). On JavaScript, outside the
bigint mode, each list arm and each later list condition whose length, without
such a check, is not proved equal to the mask's (except in a restriction, which
zips them) is compared with the mask by the same `agree()`, before the
selection, and the length of the selection reads that check: `If(N > 0, L, 0)`,
`If(N > 0, 2L, 0)`, `Which(N > 0, 1, L > 0, 2, True, 0)` and an arm or a mask of
a stated length beside a run-time one make one check, `If(N > 0, L, M)` and
`If(N > 0, L·M, 0)` two, `If(L > 0, L + List(1, 2, 3), 0)` reads the one of the
arm, `If(L > 0, L, 0)` none; a check of the same two lengths is read again
(`If(N > 0, L, 0) + If(N > 0, L, 1)` makes one), and a mask and an arm of two
stated lengths decline. A check throws also where no position selects the arm,
and where a scalar condition that holds comes before the later list condition,
where the interpreter has a value (a known limitation). A `Range` arm is
compared too and still never built. A condition after the first that compares
lengths is accepted only when its length, without the check, is the mask's.
Elsewhere the value of lists of two run-time lengths is unspecified: a list as
long as the first condition, never an arm whole (CE-1238). On GLSL a stated
length writes the selection out (`vec3` of three conditionals); a run-time
length declines. In the interval mode the element at each position is the arm
that the verdict of its condition selects, and the hull of the arms (the `if` of
a verdict) where the verdict is `'maybe'`; a list of booleans is a list of
verdicts, and NaN where no condition holds is `empty` (CE-3042). The mode
compares no length: lengths that differ give an unspecified value, as for an
element-wise operation.

`RandomShuffle(L)` of a list of numbers is `_SYS.shuffle`, and
`RandomChoice(Interval(0, 1), n)` (either end open or closed) is the region
`choice`, `_SYS.randomChoice`, whose results are the count and the list: the
draws, their count and their order are the interpreter's (a count that is not
one in 0..10^6 after `Math.round()` throws there; the interpreter gives an
error). Each is one draw site ("Effects"). `RandomChoice` of another domain, and
`RandomShuffle` of a tuple, of a list of points or of booleans, decline; GLSL
has neither.

The list operators (`lists.collection()` of `lower-lists.ts`; `First`, `Second`,
`Third` and `Last` in `lower.ts`) are built from the operations above, with the
interpreter's value for every length, also 0:

- `First(L)`, `Second(L)`, `Third(L)` and `Last(L)` are `At(L, 1)`, `At(L, 2)`,
  `At(L, 3)` and `At(L, -1)`, also of a tuple, under the rule of `At` (NaN out
  of range on JavaScript, where the interpreter gives `Missing` for an empty
  list; a point of NaN of a list of points). `Count(L)` is the length,
  `Count(L, f)` the count of a `filter`, `IsEmpty(L)` the test of a length 0.
  For a numeric value instead of a function, default JavaScript takes the length
  of the index filter shared with `IndexOf` and `Contains`
  (`matchingIndices()`). It evaluates the value once and counts every match. A
  comprehension variable can supply the integer lane even when its source type
  leaves the element unspecified.
- `Rest`, `Most`, `Reverse`, `Take(L, m)`, `Drop(L, m)`, `RotateLeft(L, m)` and
  `RotateRight(L, m)` (`m` 1 by default) are a build of the elements of `L` at
  the indices they keep (`Take(L, -2)` the last two, `Take(L, 7)` of three
  elements all three, `Drop(L, 5)` none, a rotation modulo the length), of a
  list of numbers, of points, or of the elements of a tuple (the interpreter's
  value is a list). A real count `m` of `Take` and `Drop` is rounded as the
  interpreter's `toInteger()` (`Math.round`, the operation `count.round`:
  `Take(L, 2.5)` keeps 3 elements, `Take(L, -2.5)` the last 2; an infinite count
  keeps all or none); GLSL and the interval mode decline a real count known at
  run time. A real count of a rotation (a slider of Tycho, `RotateLeft(S, N)` of
  `N: real`) is tested at run time on JavaScript (`count.int`, the helper
  `_count`): a rotation whose elements are read throws where the count is not a
  safe integer (the interpreter gives `incompatible-type` at 2.4, and leaves the
  rotation unevaluated at 1e20); the test is an effect `may-fail`, so
  `Length(RotateLeft(S, N))` reads the length and tests nothing. The count is
  reduced modulo the length before the build, as in the interpreter. On
  JavaScript outside bigint and interval modes, for a run-time length `n`, the
  index and reduced count are both in `[0, n)`. The loop subtracts `n` once if
  their sum reaches `n` or adds `n` once if their difference is negative. An
  empty list runs no iteration. GLSL and the interval mode decline a real count.
  A list with an effect declines (the interpreter reads the elements it keeps
  only). A constant length and constant indices write a short list out, so GLSL
  compiles them for an input of a stated length (`Reverse(L)` of
  `L: list<real^4>` is a `vec4`); a run-time length declines there, and a
  run-time count of a rotation is a modulo of the index (`RotateLeft(L, n)` of
  `L: list<real^3>`).
- `Mean(L1, …)` is the sum from 0, in order, of the elements and the scalars,
  divided by their count: the interpreter's `mean()`, NaN of no element; of
  complex numbers it declines. `Median(L)`, `Sort(L)` and `Ordering(L)` of one
  list of real or integer numbers are the operations `median`, `sort` and
  `ordering`, the JavaScript helpers `_median` (the interpreter's `median()`,
  NaN when an element is NaN), `_sort` and `_ordering` (NaN last, stable, as the
  interpreter's); `Sort` of a tuple or of several operands declines. A literal
  `By` in `Sort` or `Ordering` flattens into unary numeric keys on JavaScript.
  Negating a reversed key keeps NaN last. One key uses `ordering`. Multiple keys
  use `sortby` over precomputed columns, comparing in order until a key differs.
  Only pure keys admit this schedule. A literal's `Missing` positions form a
  leading column and skip key evaluation. For `First(Sort(L, By(f)))`, `firstBy`
  can carry the best index and key in a loop. A strict improvement replaces
  both. The starting index is zero and the starting key NaN, so all-NaN keys
  leave the first element in place. A closed ordering used only for sorting is
  attached to its lexical binding in `orderings`. `Sort(L, f)` of a function of
  one parameter (a literal, a user function, a library operator of one operand)
  sorts by the key: the elements of `L` in the order of `Ordering(Map(f, L))`,
  each key computed once, in order, as the interpreter's; a key that is not a
  real number declines. Of a function of two parameters (a comparator, also
  `Subtract` or a user function of two parameters) it is the region `sortby`:
  the indices sorted by `Array.prototype.sort` with the comparison the region
  yields, -1 where the comparator gives `True` or a negative number, 0 for 0 and
  NaN, 1 otherwise, and a NaN element last whatever the comparator, so the
  permutation is the interpreter's (`sortedIndicesWalk()`), also for a
  comparator that is not an order (`(a, b) ↦ |a| ≤ |b|`). The choice between a
  key and a comparator is the interpreter's: a key when the value of `f`
  requires one argument (a user function by the required parameters of its
  literal, so `(a, b = 0) ↦ …` is a key, a library operator by its signature), a
  comparator otherwise, so `Sort(L, Floor)` (whose second parameter is optional)
  is a comparator, and declines, since `Floor` does not take two arguments in
  the compiled code. A comparator can also order numeric tuples or strings. The
  same permutation orders them, with no scalar NaN test on a tuple or string.
  Other element types, a comparator with an effect and a variadic library
  operator (`Max`) decline. This support is JavaScript only. `Unique(L)` is a
  `filter` of the elements that no earlier element equals (NaN equals NaN, as in
  the interpreter): a loop over the elements before, quadratic in the length.
  GLSL has none of these four operations.
- `SetFrom(L)` on JavaScript returns an array to the host or to `ListFrom`. For
  an unwritten local, `onlySetReads` checks every use in its block. Listing the
  elements and testing integer membership need only the canonical list. An eager
  set comprehension can read a bounded integer cell per element, including
  through a pair pattern that ignores its second coordinate. The same array read
  in a lazy build still declines. For strings, `orderedText` walks the
  permutation of conditioned elements backwards for the canonical set order or
  forwards under `Sort`. `soleMatch` admits an in-range read of the first
  filtered string when a count of one guards the same predicate and list in a
  comprehension. For a literal list of numbers, use the engine's canonical `Set`
  before conversion. A pure numeric `Repeat` or a one-dimensional `Zeros` or
  `Ones` builds a list of length clamped to 0 or 1. For an integer input, or
  when numeric `Sort` consumes the list, sort a copy once and filter adjacent
  equal values. After lowering, `checkMachineValues()` checks numeric sets and
  searches that need a proof of equality. It follows sorts, element reads,
  builds and both arms of a selection through every call back to host inputs,
  draws or literals that survive conversion. An entry parameter read from an
  assigned variable or a reference can hold an exact value. A computed value can
  round into or out of an equal run and change the length, so it declines. For a
  list built by halving a sum of numeric search results and integer offsets,
  `halfList()` bounds the absolute sum using the maximum JavaScript array
  length. A safe sum gives an exact integer or half-integer. After removing
  duplicates, `keyOrder()` groups the sorted values stably by fractional part
  unless an outer numeric sort consumes the set.
- A set of integers on JavaScript, the `bigint` mode included (`integerSet()` of
  `lower.ts`): `Set(a, b, …)` whose operands lower to the integer lane, `Union`
  of such sets, and a local marked `Binding.integerSet`. The value is the list
  that `lists.integerSet()` makes: a `sort.int` copy filtered of adjacent equal
  elements, ascending as the interpreter's `Set`; `Union` joins its operands and
  does the same, and `Set()` is the empty integer list. Only `Element` and
  `NotElement` of a needle on the integer lane (a search for an equal element,
  `lists.integerElement()`), `Length`, `ListFrom` and `Union` read it.
  `ListFrom` is the only read of the order: the interpreter evaluates each of
  these sets to a `Set`, which lists its elements in ascending order. A
  declaration of no stated type whose value is a `Set` or a `Union` makes such a
  local when `integerSetUses()` finds every later read of the name in one of
  those places and every write an `Assign` of another set; a written local is a
  list local written whole (`wholeLocal()`), which a loop carries, and
  `assign()` writes it with `integerSet()` of the new value. `nameValue()`
  declines every other read of the local. A real needle declines: the
  interpreter can hold it exactly where the double equals an integer.
- `Variance(L1, …)`, `PopulationVariance`, `StandardDeviation` and
  `PopulationStandardDeviation` read the elements and the scalars of `Mean` in
  two passes: the mean, as `Mean`, then, of the deviations `d` from it, the
  corrected sum `Σd² - (Σd)²/n` (it cancels the rounding of the mean: data with
  a large common offset, `[2^52, 2^52 + 1]`, give `0.5`, and constant data give
  exactly 0, as the interpreter), at least 0, divided by `Max(n - 1, 0)` for a
  sample and by `n` for a population, and the square root of that for a
  deviation. No element, and one element of a sample, are `0/0`, NaN, as the
  interpreter's (a divisor that is the constant 0 is the constant NaN); a NaN or
  an infinite element is NaN. The interpreter keeps an exact value of exact data
  (`StandardDeviation([3, 1, 3])` is `2/3·√3`); the compiled value is its
  numeric value. The interpreter scales data whose squares would overflow or
  underflow (`[1e200, -1e200]`), which the compiled code does not: a known
  limitation, as for `Norm`. Complex elements and a distribution decline. GLSL
  compiles them for a list of a stated length.
- On JavaScript, `Median`, `Mode`, `Skewness`, `Kurtosis`, `Quartiles` and
  `InterquartileRange` take one or more real numbers or flat numeric lists.
  `sampleData()` reuses a single list, packs scalar operands into a list and
  concatenates mixed inputs in order with the same code as `ListJoin`. Each
  operand is evaluated once, including for the three quartiles. `Mode(L)`,
  `Skewness(L)`, `Kurtosis(L)`, `Quartiles(L)` and `InterquartileRange(L)` of
  this sample, and `Covariance(L, M)`, `PopulationCovariance(L, M)` and
  `Correlation(L, M)` of two (`statistic()`, CE-1532; JavaScript only), are the
  interpreter's kernels of `numerics/statistics.ts`, one operation each (`mode`,
  `skewness`, `kurtosis`, `quartile1` and `quartile3`, `covariance`,
  `pcovariance`, `correlation`; members of `_SYS`). `Quartiles` is the tuple of
  `quartile1`, `median` and `quartile3` (so `At(Quartiles(L), 3)` reads the
  upper quartile), and `InterquartileRange` is `quartile3 - quartile1`. The mode
  of several values that occur equally often is the smallest one; a quartile is
  the median of the lower or of the upper half of the sorted list, without the
  median of an odd count, and the element itself for a list of one. NaN where
  the interpreter gives NaN or an error: a NaN element (every statistic); no
  element; an infinite element, one element or equal elements for `Skewness` and
  `Kurtosis`; lists of two lengths and fewer than two pairs for the last three;
  a list of equal elements for `Correlation`. An infinite element is ordered and
  counted as a number by `Mode` and by the quartiles, as the interpreter's
  (`Mode([+∞, +∞])` is `+∞`). The interpreter keeps an exact value of exact data
  (`Covariance([1, 2, 4], [2, 5, 9])` is `16/3`); the compiled value is its
  numeric value. One list of pairs for the last three, a tuple, complex elements
  and GLSL (no spelling of the operations) decline, as does the interval mode
  (`<head> on interval-js`).
- `Any(L, p)` and `All(L, p)` (`p` a literal of one parameter, a user function
  or a library operator of one operand), and `Any(L)` and `All(L)` of a list of
  booleans, are the count of a `filter` of `L` by `p` (by its elements),
  compared with 0 or with the length: an empty list is `False` and `True`.
  `Contains(L, v)` and `IndexOf(L, v)` of a list of real or integer numbers and
  a real `v` are a `filter` of the indices whose element is the same double as
  `v` (equal, or both NaN; `-0` is `0`): `Contains` is a count above 0,
  `IndexOf` the first index kept plus 1, or 0. The interpreter compares exact
  values (`1/3` is not its double, `3·0.1` of a `Range` is `0.3`), so the search
  compiles only where the doubles are its values: a list of integers and an
  integer (statically, or a needle of the integer lane: `Mod(i, n) + 1` of the
  parameter of a `Map` over a `Range` is typed `real`; #638), or inputs, float
  literals and lists of them. JavaScript also recognizes a local `list<number>`
  whose compiled elements have the integer lane, and a needle in
  `integerExtrema` (`Min` or `Max` of an integer list, where the real lane
  preserves NaN for the empty case). Other operands decline. The interpreter
  stops at the first element that decides, so a list or a predicate with an
  effect declines; on JavaScript the compiled code stops there too (`filters`,
  "Lists"), also where the predicate can fail, or the callback of a `Map` that
  it searches. GLSL can count matches on a fixed-length list for `Any`, `All`,
  `Contains` and `Element`. `IndexOf` needs the first matching index and still
  declines. The interval mode declines these searches. On default JavaScript,
  `IndexOf` can use the literal arguments of two parameters. `searchProof()`
  checks the binding and each number's round trip through a double. A later call
  to the same specialization rechecks that proof before mapping arguments. An
  earlier recursive call with different arguments invalidates the pending proof.
  The checks on direct literals and mapped elements also cover integer searches,
  where two distinct large values can round to the same number.

- `Contains(L, v)`, `IndexOf(L, v)` and `Element(v, L)` of a list of lists of
  real numbers and a list `v`, and `Unique(L)` of a list of lists (CE-646), are
  the searches above with a row for an element: a row is the same as `v` when it
  has the length of `v` and the same double at each index (`sameList()`), read
  in place for a list of the lane `rows` (`rows.get`, no copy of the row). The
  interpreter does not find a lazy view (a `Map`, a `Reverse`, the element of
  such a list) equal to a list of the same elements, and the compiled code,
  which holds a view as an array, would; so both operands must be lists that the
  interpreter holds (`heldList()`): an input, a `List` literal of numbers or of
  such lists, or the element that a `Map` or a `Filter` of one list binds to its
  parameter. Another operand declines, as does a value that the interpreter may
  hold exactly, under the rule of `Contains` above.
- `Dot(u, v)` of two lists of real numbers or points of one length is the sum
  from 0 of the products of their elements (of two stated lengths that differ it
  declines); of a list of points and a point, or of two lists of points pair by
  pair, the list of those sums, as the interpreter broadcasts. On JavaScript a
  real matrix with another real matrix or a real vector on either side goes to
  `productOf()` in `lower-matrices.ts` with both values already lowered. Neither
  operand may have a tuple mark. Two lengths that are not one value are compared
  by `agree()` ("Matrices") on JavaScript: the sum starts from the value 0 of
  the check, and a stated length beside a run-time one keeps the sum written out
  (`Dot(L, List(1, 2, 3))`). Out of a loop that can run no pass (the body of a
  `Map` over a list, a `Sum` to `n`), `invariants` moves the check under the
  guard that the loop runs a pass, its value 0 elsewhere, and the sum that reads
  it after it, so that `Map(x ↦ x·Dot(L, M), L)` and `Sum(i·Dot(L, M), i, 1, n)`
  compute the sum once; a loop of no pass gives the interpreter's value,
  whatever the lengths. A check in an arm of a conditional or of a short circuit
  stays there. `Norm(x)` of a real or a complex scalar is `Abs(x)`; of a point
  or a list of points, `Abs` (the Euclidean norm); of a list of real numbers, of
  the order 2 (by default) the square root of the sum of the squares (the
  interpreter's sum of squares; it scales a vector whose squares would overflow
  or underflow, which the compiled code does not: a known limitation), of the
  order 1 the sum of the absolute values, of the order `Infinity` their `Max`
  from 0. Another order (an order that is not a positive number also for a
  scalar), a matrix and complex elements decline.

The list operators of CE-1531, on JavaScript (`more()` of `lower-lists.ts`), are
built the same way, with the interpreter's value for every length, also 0:

- `Append(L, x1, …)` is the build of the elements of `L`, then the `x`s: each is
  one element, a number or a boolean of a list of the same kind, or a point of a
  list of points of its dimension (a list or another tuple declines: the
  interpreter appends it as one element).
- `DeleteAt(L, i)` and `Insert(L, i, x)` read `i` as `At` does (from 1, from the
  end when negative; for `Insert` among the `n + 1` positions, so `-1` appends).
  A constant index of a stated length is a constant, one that is 0, out of range
  or not an integer declines; an index known at run time is `wix`, which throws
  where the interpreter leaves the form unevaluated or gives an error
  (JavaScript only). Of a flat list of numbers or booleans.
- `Slice(L, s, e)` is the interpreter's `computeSliceBounds()`: real indices
  rounded (`count.round`), a negative index counted from the end, the start at
  least 1, the end at least 0 and at most the length (`Slice(L, 0, 2)` is the
  first two elements, `Slice(L, 2, 0)` empty). `Slice(L, r)` of a span declines.
- `Linspace(a, b, c)` is the build of `c` elements (`linspace.count`: the floor,
  at least 0, 50 when it is not finite; 50 by default, and `Linspace(b)` is
  `Linspace(1, b)`), the element `k` of the interpreter's `linspaceSample()`
  (`linspace`, the helper `_linspace`).
- `Chunk(L, k)` and `Partition(L, m)` are a list of lists when every row has one
  length: a stated length and a constant count that the rows divide (`chunks()`
  of `lower-lists.ts`). `Partition(L, m, step)` of a constant `m` and a constant
  `step` (one known at run time can be below 1, where the interpreter leaves the
  form unevaluated) is the complete windows, `Max(Floor((n − m)/step) + 1, 0)`
  rows of `m` elements; a size `m` known at run time declines. Rows that can
  have two lengths (`Chunk(L, 2)` of `L: list<real>`, a short last chunk,
  `Partition(L, p)` of a predicate) have no shape: as the result of the program
  they are the lane `rows` ("The rows lane"), and a consumer reads them one by
  one, each row a build over `L` made where it is read (`source()`): `Map` (also
  of several lists), `Comprehension`, `Length`, `Count`, `IsEmpty`, `Reduce`,
  `CountIf`, `Position`, `IndexWhere`, and `At` of a constant index in range of
  a constant count (`At(Chunk(L, 3), -1)`). `Chunk(L, k)` has `k` rows of
  `⌈n/k⌉` elements, the row `i` of `Max(0, Min(⌈n/k⌉, n − i·⌈n/k⌉))`;
  `Partition(L, m)` has `⌈n/m⌉` rows, the row `i` of `Min(m, n − i·m)`. A count
  known at run time is checked where it is read (`rows.chunks`, `rows.size`: a
  `RangeError` below 1, and above `MAX_CHUNK_COUNT`, 10,000, for `Chunk`, where
  the interpreter leaves the form unevaluated); a constant there declines, also
  for rows of one length. The groups of a predicate are read by `Length`,
  `Count` and `At` only: the interpreter leaves `Map` of them unevaluated, so
  every other reader declines. A consumer whose value holds a row
  (`Map(r ↦ r, Chunk(L, 3))`) makes the lane `rows` on JavaScript ("The rows
  lane"); `ListJoin` and `Join` of such rows decline ("a list of lists of
  run-time length"). On GLSL a consumer compiles only when every row has a
  constant length of at least 1 (`Map(r ↦ Sum(r), Partition(L6, 4))` of
  `L6: list<real^6>`).
- `TakeWhile(L, p)` of numbers or booleans is, on JavaScript outside the
  interval mode, the region `filter.prefix`: a filter that stops at the first
  element that it does not keep. It reads `L` once, at its index, so `forward`
  reads a `Map` that makes `L` at its place, and `filters` makes a reducer of it
  one loop that stops ("Passes"): `sum(takeWhile(map(f, L), p))` makes no list
  and calls `f` up to the first element that fails `p`. `DropWhile(L, p)`, and
  `TakeWhile` of other elements (points, strings, lists) or in the interval
  mode, split `L` at the first index of a `filter` of the indices where `p`
  fails, or at the length. `CountIf(L, p)` is the count of the `filter` of the
  indices where `p` holds, `IndexWhere` its first index plus 1 or 0, `Position`
  the indices plus 1. On a numeric list `Find` reads the matching element or
  gives NaN. On a list of sums it applies `At` to the original list
  (`Source.list`) at the index computed for `IndexWhere`. Index zero gives
  `undefined` and the result type carries `mayMiss`. The first-match
  optimization can stop the search early. A predicate or a list with an effect
  declines.
- `ArgMax(L)`, `ArgMin(L)` and, by a key `f` of one parameter, `ArgMax(L, f)`,
  `ArgMin(L, f)`, `MaxBy(L, f)` and `MinBy(L, f)` (`extremum()`): the keys (the
  elements, or the build of `f` over `L`, each key computed once, in order),
  their `Max` or `Min`, then the least index whose key equals it, a `Min` loop
  over the indices: the first of equal keys, as the interpreter's
  `extremumBy()`. `ArgMax` is that index plus 1, `MaxBy` the element there, a
  real number or a point. Where the interpreter leaves the form unevaluated (no
  element, or a NaN key among two elements or more), `ArgMax` is 0 and `MaxBy`
  NaN (a point of NaN): the index loop gives -1 for a key that is neither the
  `Max` nor below it, so the answer does not depend on what the `Max` of the
  target gives for a NaN (GLSL's `max` does not give NaN). That NaN is not an
  absent value, so a discharge (`IsMissing`, `Coalesce`, `AssertPresent`) of
  `MaxBy` or `MinBy` declines (`absent()` of `lower.ts`). A list of one element
  gives that element whatever its key (the interpreter compares no key then). A
  key with an effect compiles, as for `Sort` by a key: where the interpreter has
  a value, it computes each key once, in order. A key that is not a real number
  (the interpreter orders strings) and an element of `MaxBy` that is not a real
  number or a point decline; so does `ArgMax(f, domain)`, the locations of a
  maximum over a set, which the interpreter does not evaluate. No filter is
  used, so GLSL compiles them for an input of a stated length
  (`ArgMin(L, t ↦ |t − a|)` of `L: list<real^4>`).
- `FlatMap(L, f)` of a scalar value is `Map`; of a list of a constant length
  `m`, the build of the `n·m` elements of the rows in order. A row of a length
  known at run time and a tuple decline.
- `Scan(L, f)` and `Scan(L, f, x0)` (an `x0` with an effect declines, as for
  `Reduce`: the interpreter evaluates it only when it reads an element) are the
  region `iterate` over the length of `L`: the element `k` is `f(acc, L[k])`,
  and without `x0` the first element is `L[0]`. `Reduce(L, f, x0)` of a function
  literal or a user function of two parameters is a counted loop of
  `f(acc, L[k])` from `x0`; `Reduce(L, f)` seeds it with `L[0]` and runs from
  the second element (of an empty list it throws `out-of-range`, where the
  interpreter gives `Nothing`). An integer start keeps the integer lane when
  every step gives an integer (a trial lowering, not emitted, as for `Iterate`).
  The accumulator of `Reduce` can also be a Boolean (a boolean carried value), a
  flat list of reals, integers or Booleans, or a tuple of scalars: the loop
  carries it as it carries a list local written whole ("Lists"). On JavaScript
  it can be a record too (`Tuple(0, P)`, a number and a list; `reduceValue()`,
  #638), carried at the type of a record local written whole (`looseRecord()`,
  CE-1919), each list field of a carried length; a step whose value is not of a
  subtype of that type (a real where the seed holds an integer, another field)
  declines. A list of a stated length, a tuple always, is one carried value of
  that length, which every step must keep; otherwise (a `Map` of a run-time
  length, or `List()`, whose element type is the body's, found by a trial
  lowering) it is carried as its length then the list, on JavaScript only (not
  GLSL); in the `bigint` mode the length is a `bigint`. The interval mode
  declines every `Reduce` by a function.
- `Tabulate(f, n1, …, nd)` (also `Table` of one index from 1) is the nested
  builds of `f(i1, …, id)` at the indices from 1; a count below 1 is empty, a
  real count is tested at run time (`count.int`), the inner counts must be
  constants, and a body with an effect declines.
- `Element(x, L)` is `Contains(L, x)`. `StartsWith`, `EndsWith` and
  `ContainsSequence` of two lists of real numbers test the elements of the
  needle with `same()` (NaN matches NaN) at the offset 0, `n − m`, or each
  offset of a `filter`, under the operands rule of `Contains`.
- `Identity(x)` is `x`; `ApplyWhole(f, x1, …)` binds each parameter of a
  function literal of untyped parameters to its argument whole, and of a library
  operator is the call `f(x1, …)`.
- `RandomSample(L, k)` (a draw, so a node that holds one is never closed nor
  evaluated at compile time) is the region `sample`, `_SYS.randomSample(n, k)`,
  the indices that the interpreter's sparse Fisher-Yates draws (`k` draws, in
  order; a count that is not in `0..n` after `Math.round()` throws, where the
  interpreter gives an error), then the build of the elements at them. One draw
  site.

GLSL compiles those of a constant index and a stated length that write a short
list out (`DeleteAt(L, 2)`, `Slice(L, 2, -1)` of `L: list<real^6>`); the
interval mode declines all of them but `Identity` and `ApplyWhole`
(`<head> on interval-js`).

### Data

`Differences(L)` of a list of real numbers is a build of `max(0, n - 1)`
subtractions, on every target and in the `bigint` mode. The other operators of
`lower-data.ts` are kernels, on JavaScript only:

- `Quantile(L, p)` sorts the list once (`sort`) and reads each probability, a
  number or a list of them, with `quantile`. It is NaN for no element, a NaN
  element or a `p` out of range. A distribution declines.
- `LinearRegression(L, M)` and `PolynomialFit(L, M, d)`, or of one list of
  pairs, are the kernel `rows.fit` (`polynomialFit()` of
  `numerics/polynomial-fit.ts`): Householder reflections on the powers of the
  centered and scaled abscissas. The interpreter solves the normal equations on
  the exact rational values of the data (`rationalPolynomialFit()`) and rounds
  the coefficients. At a high degree, for abscissas far from 0, the terms of the
  polynomial cancel: the values of the compiled polynomial are those of the fit,
  but a coefficient can have few correct digits. The form with a variable
  declines: the interpreter refuses a variable that has a value.
- `BinCounts(L, b)` and `Histogram(L, b)`, of a number of bins or a list of
  edges, are the kernels `rows.edges` and `rows.bins`, shared with the
  interpreter (`numerics/statistics.ts`).

A kernel with a list for a value gives it as the one row of a matrix
(`kernelMatrix()`), so its length is stated when the degree or the number of
bins is a constant, and is a value of the program otherwise. It throws a
`RangeError` where the interpreter gives an error or leaves the call
unevaluated: too few points or distinct abscissas, lists of two lengths, a
degree out of 0 to 12, no data, a datum that is not finite, a count below 1.

In the interval mode every list operator of the first list above compiles except
`Median`, `Sort`, `Ordering`, `Unique`, `Any`, `All`, `Contains`, `IndexOf` and
the statistics of `statistic()` (`Mode`, `Quartiles`, ..., `Correlation`), which
decline with `<head> on interval-js` (the operations `sort`, `ordering`,
`median` and those of the statistics, and an equality test of two elements, have
no spelling of the mode). The indices of a build that reorders a list are
machine integers (`_IA.number` of the count), and a built list needs one length,
so `Rest`, `Most`, `Take` and `Drop` compile for a constant count only, of a
list of a stated length (`list<real^3>`) or of a run-time length (CE-3042: the
length is a plain `min` or `max`); of a run-time count of `Take` and `Drop` they
decline (`a list whose length is not one number`); a count that is a box with
more than one integer gives `{ kind: 'entire' }`. `Mean` is the interval sum
divided by the count, and a variance the corrected interval sum of the squares
of the deviations from that mean (an enclosure, wider than the range of the
variance, since each deviation reads its element twice, except where a square
overflows: a known limitation).

`Binomial(n, k)` and `Choose(n, k)` are `_SYS.binomial` on JavaScript (exact
below 2^53, the interpreter's value for every pair of integers: `Choose(5, 7)`
is 0, `Choose(-3, 2)` is 6; of real operands, the interpreter's extension), and
on GLSL `_gpu_ir_binomial` of integers (a real operand declines there). They
thread over a list, as the interpreter's (`Binomial(L, 2)`,
`Choose(n, [1, 2, 3])`), on every target; `GCD` and `LCM`, which the interpreter
does not thread, decline a list.

## Tuples

A `Tuple` is a list of fixed length in the representation, with no type of its
own: a tuple of scalars of one lane (an integer among reals is widened; a
boolean among numbers declines) is the list of its elements, an array on
JavaScript (`Tuple(Cos(t), Sin(t))` is `[0.54, 0.84]` at `t = 1`). On GLSL a
list of 2 to 4 elements, a tuple or not, is a `vec2`, `vec3` or `vec4` (`bvec2`,
... for booleans; `vec2(cos(t), sin(t))`), and another length a `float[n]`. A
tuple of lists is a list of rows (`Tuple(L)` of a list of stated length); a
tuple of tuples is a record ("Records"), except as the element of a `Loop` over
a literal `List` of `Tuple`s of one length (`for gap in [(A, B, C), (B, C, D)]`,
`A` to `D` tuples; JavaScript only, `tupleColumns()`): the loop runs over an
index into one list per position, a list of points where the parts are tuples
(`[A, B]`, `[B, C]`, `[C, D]`), and `At` of the element at a constant index (1
to 3, or −3 to −1) is the part at that index (`gap[1]` is `A`, then `B`); a
`Tuple` pattern binds each name to a part (`for (p, q, r) in …`). Any other read
of the element (`Length(gap)`, `f(gap)`, `gap[k]`) declines, and so does an
effect in the list (the interpreter reads it element by element). `PointList`
with no list component is the tuple of its components; with list components it
is the list of the tuples of their elements at each index, a scalar component in
every tuple, as long as the shortest component, as in the interpreter: a stated
length, one length value (`PointList(D, Map(f, D))`), or the `Min` of the
lengths at run time (`PointList(A1, A2, A3)` of three inputs of type
`list<real>`). `Zip(A, B, …)` of lists of numbers is that value, as in the
interpreter (a list of tuples as long as the shortest list), and is lowered as
`PointList`. The same effect check as for multi-list `Map` applies. A list of
tuples, a build of tuples (`Comprehension(Tuple(f(k), g(k)), Element(k, R))`)
and the element of a list of tuples are tuples at their axis.

The lowering keeps the set of the values that are tuples (`Lowering.tuples`,
with the axis of the tuple in the shape), and an operator reads a tuple only
where its value on a tuple is its value on the list of the same elements, as
probed in the interpreter (`TUPLE_RULES`): `Negate` element by element; `Add` of
tuples only (a difference is an `Add` of a negated tuple); `Multiply` of one
tuple and scalars (`2·Tuple(x, 1)`) and `Divide` of a tuple by a scalar; `At`;
and `Length`, `Sum`, `Max` and `Min`. No function maps over a tuple:
`Sin(Tuple(1, 2))`, `Power(P, 2)` and `Mod(P, 1)` are refused by the
interpreter, typed `error`, and decline (`static-type-error`). A product or a
quotient of two points, and a point plus a scalar or a list of numbers, are
errors of the canonical form, and decline. `Abs` of a tuple of real or integer
numbers is its Euclidean norm (`Abs(Tuple(3, 4))` is 5), the square root of the
sum of the squares of its elements on both targets (`sqrt((u * u) + (v * v))`;
no guard against the overflow of a square); of a tuple of complex numbers it
declines. `Distance(a, b)` of two tuples is `Abs(a + -b)`; of tuples of two
lengths, or of a list of numbers, it declines. A list of points is read point by
point, by a build over it (on GLSL, by the points written out, below): under
`Abs` and `PointX`, and under `Add` with a point, which the interpreter adds to
each point of the list (`P + List(Tuple(1, 2), Tuple(3, 4))`), so
`Distance(P, L)` of a list `L` of points is the list of the distances, and
`Distance(L, M)` of two lists of points the list of the distances pair by pair
(lists of two lengths decline); and under `Multiply` and `Divide` with a list of
numbers of its length, whose element scales the point of the same index
(`(M − P) / D`, as the interpreter gives it). A run-time length fits any length,
as in `resultType()` (`Multiply(D, P)` of two inputs,
`Multiply(PointX(P), PointList(1, D))`): two different lengths are an error of
the interpreter that the static type does not show. Two stated lengths that
differ decline. A point times a list of numbers (or divided by one, as the
dividend) is the same build over the list of numbers: the list of the points
that each element scales (`Multiply(D, Tuple(a, b))`, as the interpreter gives
it). `PointX`, `PointY` and `PointZ` of a tuple of scalars are `At` of index 1,
2 and 3 (`PointZ` of a point of 2 coordinates is an `incompatible-dimensions`
error of the canonical form, and declines); of a list of points, the list of
those coordinates, and of a literal `List` of points (the library's, as
`Max(List(…))` reads one) the list of the coordinate of each point, with no list
of points (so on GLSL too: `PointX(List(p1, …, p9))` is a `float[9]`); of a list
of numbers, they decline. GLSL has no list of rank 2 other than an array of
vectors and no build: there `PointList` of list components of a constant length
of 1 to 64 (`SCALARIZE_LIMIT`) is written out as a `Map` is ("Lists"), a tuple
per index, and each reader above is a `Map` over the points of any list of
points of such a length (a `PointList` or a literal `List` of points), the list
of its values at each one (`Abs(PointList(x - List(1/2, 1), y))` is the `vec2`
of the two distances, and `dce` removes the points); a component of a run-time
length and more than 64 points decline (CE-1474). A list of points that is a
value of the shader (the result, a local, an arm, a `List` of calls that each
give a point) is an array of vectors when its length is a constant and its
points have 2 to 4 coordinates (`Profile.vectorArrays`):
`List(R(x, y), R(x + 1, y))` of a function `R` whose value is a point is
`vec2[2](_fn_ir_u0_R(x, y), …)`, as in 0.193.0 (CE-1538); this holds for any
list of rank 2 of such lengths, a matrix of 2 to 4 columns too (`vec2[3]`). Any
other reader declines a tuple operand: `Equal(Tuple(1, 2), List(1, 2))` is
`False`, a comparison of a tuple stays unevaluated, `Map`, `Filter`, `Reduce`,
`Loop` and `Comprehension` over a tuple, and the arms of a conditional of which
one is a tuple and the other a list. The positions that hold a value (the root,
an element of a `List` or a `Tuple`, the result of a `Block`, an arm of `If` or
`Which`, a build body, a random frame) keep it. The missing arm of an `If` whose
arm is a tuple of numbers is the tuple of NaN of its length, as the interpreter
gives (`If(t ≤ W, Tuple(Cos(t), Sin(t)))` at `t > W` is `(NaN, NaN)`); a list
arm, a boolean tuple and a `Which` with no `True` clause decline, as the
interpreter gives `Missing` there. The missing arm of an `If` whose arm is a
boolean of static type `boolean` is `False`, as in the interpreter
(`maskedValue()`): `If(0 < x, 0 < y)` at `x = -1` is `False`. A tuple result of
the root has `broadcastOutputs` of its type (`broadcastStrideOfType()`), so a
batch with `outputs` gives its elements per cell. An input of a tuple type of
scalars of one lane (`tuple<real, real>`; an integer among reals is a real) is
the list of its elements, marked a tuple, so the rule above reads it: on
JavaScript its value is the array of its elements (`P: [1, 2]`), on GLSL a
`vecN`; so is a parameter of a user function declared such a tuple (see "User
functions"). A union of tuples of one length is the tuple of the lanes at each
position (`tuple<integer, real> | tuple<real, integer>` is a point of two reals,
a `vec2` on GLSL). A tuple of booleans and numbers declines.

An input that is a list of such tuples of real or integer numbers (a list of
points: `list<tuple<real, real>>`, `list<tuple<integer, real, real>^6>`,
extended-real elements `nan | real | signed_infinity` as for a scalar) is a list
of rank 2 marked a tuple on its inner axis, the value that `PointList` of lists
makes, of a stated or a run-time length: on JavaScript an array of arrays
(`P: [[1, 2], [3, 4]]`); on GLSL a stated length with points of 2 to 4
coordinates is an array of vectors (`vec2[3]`), and another declines (a list of
rank 2). The entry check reads the outer value only, as for any list input: a
string and a typed array throw; a row of another length, or a value that is not
an array, gives an unspecified result. `At` of it with a constant index in range
of a stated length is a point; on JavaScript another index is `atp`, a point of
NaN out of range as the interpreter's tuple of NaN, and GLSL and the interval
mode decline it. A list of tuples of other elements, or of tuples of two
lengths, declines.

## Matrices

On JavaScript, `Fourier` and `InverseFourier` preserve vector or matrix
dimensions and return complex cells. The lowering selects the 1D or 2D FFT and
the real or complex input representation from the operand's IR type. Literal
Fourier options use the interpreter's convention parser. `MatrixExp` uses the
interpreter's Padé kernel and preserves the real or complex cell representation.
Dynamic dimension checks survive a read of just the result shape. Complex arrays
constructed in the program can feed any of these kernels. The usual restriction
on complex array inputs applies.

A matrix is a list of rank 2 of real or integer numbers whose rows have a stated
length (`matrix<real^2x3>`, `list<list<real^3>>`, a literal, a build): a list of
lists of a run-time length (an input of type `list<list<real>>`, a build whose
rows have a run-time length) is the lane `rows` ("The rows lane"), which the
matrix operators decline (`docs/COMPILATION-MODEL.md`), except a value whose
rows have one length (`rowWidths`: a build, an input or a parameter of a matrix
type), a matrix of run-time size: the operators read it as a list of rank 2 of
the shape `[{v: r}, {v: c}]` of its number of rows and the length of its rows
(`numbers()` of `lower-matrices.ts`, which gives `asMatrix()` of it), so each
operator has one lowering, which reads the shape of its operand, for a stated
and for a run-time size: `at(at(m, i), j)` is the element, and the lengths are
those of the shape. The two forms of a matrix of run-time size are one array of
arrays: the list of rank 2 (`rows.matrix`, or the parameter of an input of the
entry) and the value of the lane `rows` (`rows.of`), which `rowsOfMatrix()` of
`lower.ts` gives where a value of the lane is read whole (`wholeRows()`: a
reader of the rows, a local, an arm, the result, a parameter of that lane, the
kernels below).

Default JavaScript can also read `Diagonal` of numeric rows without a width
proof. A reduction starts with the first row length and adds the zero from each
successful `rows.agree`. Only the local `rows.matrix` view uses the checked
length. Recording it on the source could let a check in one arm supply the width
in another.

An input of the entry of a matrix type of no stated dimensions (a name read at
the entry, a positional parameter of a root function literal: `input()` of
`lower.ts`) is a list of rank 2 of the lane `real` or `integer` whose two
lengths are values, the shape `[{v: r}, {v: c}]`. Two length parameters come
before it, both `lengthOf`: `r`, the length of the input, and `c`, which is
`widthOf` too, the length of its first row and 0 of no row (`Syntax.width`,
`($0.length === 0 ? 0 : $0[0].length)` on JavaScript, a statement at the start
of the entry when the body reads it, so that it is read once). Both are known
`>= 0` (`inputLengths`). Its run-time form is the host's array of arrays, so the
operation `rows.of` (`$0`) reads it as a value of the lane `rows` at no cost,
with `r` and `c` as its `rowCounts` and `rowWidths`. That value is the binding
of the name: every reader below, and every reader of "The rows lane", reads it,
and a read of the name that no reader of the lane admits reads the parameter
itself. The other values of a matrix type (a parameter of a user function or of
`Apply`, an input that a user function reads, a variable of the engine that a
root literal assigns, a build) are of the lane `rows`, and such a read reads
them as a list of rank 2 too (`rows.matrix`; "The rows lane", `asMatrix()`).
`docs/plans/2026-11-25-matrix-of-run-time-size.md` describes the change that
gives each of them this shape.

The operations on the elements of a matrix of run-time size (CE-1834). An
operation that threads over a list threads over a list of rank 2 of two run-time
lengths as over any list: `2·A`, `A + 1`, `Sin(A)` and `A + 2·A` are one
operation of the shape of `A`. Two matrices whose shapes the type does not prove
the same (`resultType()` gives none: `A + B`, `Transpose(A) + B`, `A + K` of a
`K` of stated size) are lowered by `elementwise()` of `lower-matrices.ts`: the
`build` of the rows, each the `build` of the operation on the elements at one
place and on the scalar operands. An operand is read at that place by
`elementAt()` of `lower.ts`, as for flat lists: an operand that is itself an
operation on elements (a row that threads, with no effect, of operands of its
shape) or a build of `elementwise()` is the operation on its elements there, and
is not built, so `2·A + B` and `(A + B)·2 − C` are one build of builds. If an
earlier operand of a returned tuple or the left operand of a matrix product
already uses that matrix whole, a later element-wise operation reads the
materialized cells. Each of the two lengths of the result is the length of two
flat lists that an operation reads at each index (`agreedLength()` of
`lower-lists.ts`, "Lists"): the length plus the value 0 of the check
`rows.agree`, which throws a `RangeError`
(`incompatible-dimensions: lists of lengths …`) where the lengths of the
operands differ, the interpreter's error. It is made once, before the builds,
which read it as their length, so `dce` keeps it, and a later operation on the
same matrices reads the same check; a reader of one length only
(`Length(A + B)`) runs the comparison of that length only (a known limitation of
`docs/COMPILATION-MODEL.md`). Two lengths that are two constants
(`knownLength()`), a matrix with a list (`A + v`, whose value in the interpreter
adds `v[i]` to the row `i`), a tuple operand, a target where `lists.agreements`
is false (GLSL, the interval mode; the bigint mode compares the lengths with
`_bagree`) and a row that does not thread decline as before ("lists of different
lengths or ranks"). The result is a list of rank 2 of run-time lengths, which
the matrix operators read as any matrix; `Reshape` of it declines. Where a value
of the lane `rows` is read whole (`wholeRows()`), it is its rows (`rows.of`): a
parameter of a matrix type takes it, the body of a user function whose value it
is gives its rows (a call gives one length, `call()` of `lower-functions.ts`:
the result of the call has no row length, so `inc(A) + 1` declines where
`inc := m ↦ m + 1`), an `If` whose arms are two such results of two sizes joins
them as rows, a local holds it and is written again, and an element
`At(At(A + B, i), j)` is read (`rows.at`). The row `At(A + B, 1)` as the value
and a matrix operator of such an `If` decline.

The reductions of a matrix (`reduction()` of `lower-lists.ts`; an operand whose
engine type is a list of lists of numbers, lowered once by `gridOf()`). `Sum(m)`
and `Product(m)` of a matrix (a list of rank 2 of reals or integers,
`asMatrix()` of a value of the lane `rows`) are `columns()`: the interpreter
adds the rows element by element, so the value is a build over the columns of
the fold over the rows from the identity (`0 + m[0][j] + …`), written out for a
short constant size. Of no row the interpreter's value is the number 0 (or 1),
so the number of rows must be proved `>= 1` (`positive()` of `lower.ts`: a
constant, the number of rows of a value of a matrix type, `matrixCounts` for an
input of the entry and `rows.count` of a parameter or of an input that a user
function reads, `matrixValues`; the order `rows.order` of a square matrix of
such a number of rows; and such a value plus the 0 of a check of two lengths);
another matrix declines ("… of a list of lists that can have no row"). The paths
apply on JavaScript outside the interval and the bigint modes, which keep their
declines; GLSL has no list of rank 2. `Max` and `Min` of operands of which one
is a list of lists are `extremes()`: each such operand is the fold over its rows
of the fold over each row, also for rows of different lengths, and with no
scalar operand the value is NaN where no operand holds an element, a test of the
sum of the lengths that is left out for constant sizes. A list of lists that is
no matrix under `Sum` keeps its decline ("a term that is not a number").

Two lengths that must be equal (the inner lengths of `MatrixMultiply`, the
numbers of rows and of columns of `Trace`) and that `same()` does not prove
equal (one value, or equal constants) are compared once at run time on
JavaScript, in one place, `agree()` of `lower-lists.ts` (user decision
2026-11-25), which the element-wise operations of two lists, `Dot` and a user
function mapped over lists read too ("Lists"): the operation `rows.agree` or
`rows.square` (`may-fail`; `_agree`, `_square` of the JavaScript printer, and
`_bagree`, `_bsquare` of the bigint mode, whose 0 is `0n`; `lists.agreements`,
also in that mode, where `lists.checks`, which gates the paths that read
doubles, is false), made once before the builds, gives 0, the initial value of
each sum of the operator, so `dce` keeps it and no count or length changes (a
sum of a constant length stays written out), and it throws a `RangeError`
(`incompatible-dimensions: lists of lengths …`, `expected-square-matrix: …`)
where they differ, the interpreter's error. A check of the same two lengths in
an open region is read again, not made twice. A reader that reads no element of
the result (`Length` of the product) reads no sum, so `dce` removes the check
there: a known limitation of `docs/COMPILATION-MODEL.md`. Two constants that
differ decline. The order of `Determinant`, `Inverse` and `MatrixPower` is the
number of rows where `same()` proves it equal to the length of the rows, and
otherwise the operation `rows.order` (`may-fail`; `_order`), which gives the
number of rows and throws a `RangeError` (`expected-square-matrix: …`) where
they differ. Its value is read by the kernel, so `dce` keeps it before the
kernel: `mdet` of the elements row by row (`rows.flat`) and the order, whose
value at the order 1 is the element (the constant order 1 keeps its read of the
element), and `rows.inverse`, `rows.power` (`_SYS.matrixInverse($0, $1)`,
`_SYS.matrixPower($0, $1, $2)`: the order is the last argument of the kernel,
the order of its matrix of NaN). Their value is of the lane `rows`, of reals,
whose `rowCounts` and `rowWidths` are the order, so a reader that reads no
element (`Length`, `Shape`) reads the check too; `Rank`, a constant, and a
statement whose value is dropped do not (a known limitation). A matrix of which
one length only is known at run time (a build of a constant row length,
`P: list<list<real^2>>`) is read the same way, so its order is checked the same
way (`kernel()`), and its transpose has rows of a run-time length. In the bigint
mode, a matrix of a size known at run time is read as there ("The `bigint`
mode", the lane `rows`): `Trace` and the transpose as above, `Determinant` the
`matdet.int` of `rowsFlat()` and of the order `rows.order`, and `MatrixPower`
`rows.power` (`_SYS.bmatrixPower`), whose rows are integers; `Inverse` declines
first. A matrix of a stated size there is an array of arrays of `bigint`, and
the lowering is the one above, with four differences. A length of a build that
is a constant (the rows of `IdentityMatrix(4)` and of an operation on its
elements) is read as that constant (`stated()` of `lower-matrices.ts`), so the
matrix has a stated order. `Determinant` is `matdet.int` (`_SYS.bdet` of the
elements row by row and the order: the elimination of Bareiss, exact, which
cannot fail) and `MatrixPower` is `matpow.int` (`_SYS.bmatrixPower`, by squaring
with exact products, `may-fail`: a negative exponent known at run time throws a
`RangeError`, as the mode computes no inverse, an exponent past
`MAX_MATRIX_POWER_EXPONENT` is the pole `NaN`, and an entry past the size limit
of the mode throws); a negative literal exponent and `Inverse` decline. The
constructors (`constantMatrix()`) compile, and `rows.extent` is the helper
`_extent` of JavaScript, whose comparison reads a `bigint`. The element
`At(m, i, j)` or `At(At(m, i), j)` of a matrix of integers is the element of the
row `At(m, i)`, read with `at` (`_SYS.bat`) at any integer index, whose index
out of range is the pole `NaN`: the element read reads the row, so `dce` keeps
the row read, and no operation reads an absent row. `matrixElement()` of
`lower.ts` makes the two reads of `At(m, i, j)`. For `At(At(m, i), j)`,
`atCall()` lowers the row as any other operand (its own compile handler, a proof
that `i` is in range) under a mark (`elementRows`) that lets `at()` read it at
an index not proved in range, and declines when the value is then not one
element (`At(At(m, i), [1, 2])`, a part of a stated length whose `Length` reads
no element). A row alone at an index that can be out of range is `at` only when
it is the whole program, where the result reads it; elsewhere it declines, as in
the default mode, because an operation that reads no element of the row
(`Length`, the absence test of `IsMissing` and `Coalesce`) would let `dce`
remove the read and give the value of a present row. The matrix operators
(`lower-matrices.ts`) settle the shape of their value from the shapes of their
operands; a tuple, a list of tuples, complex and boolean elements, a rank above
2 and another number of operands decline. On JavaScript:

- `Matrix(m)` is `m` (`Vector(a, b, c)` is the column `Matrix` of its canonical
  form). `Rank(m)` is the number of axes, a constant (0 for a scalar);
  `Shape(m)` the tuple of the lengths (a run-time length is its value; a scalar
  declines, the empty tuple). Of a matrix whose number of rows is known at run
  time only they are 2 and its two lengths, also where it has no row, where the
  interpreter's empty list of rows has rank 1 and the shape `(0)`: a known
  limitation of `docs/COMPILATION-MODEL.md` (the value of a matrix type has a
  row; `[]` is not one). `Flatten(m)` is the build of the elements row by row (a
  list is itself, a scalar the list of it); with a depth, a constant
  non-negative integer or `+oo`, depth 0 is `m` and any other is the same build,
  as a matrix has one level (another depth declines).
  `Reshape(m, Tuple(d1, …, dk))` of constant positive integers is the nested
  build of the elements row by row, cycled from the first when there are fewer,
  as the interpreter's; another shape (an input, a `List`) declines.
- `Transpose(m)` and `ConjugateTranspose(m)` (of reals) are the build of the
  columns, whose length is the number of rows, a run-time length for
  `Transpose(P)` of `P: list<list<real^2>>`. A scalar and a list are themselves,
  as in the interpreter.
- `Trace(m)` is the sum from 0 of the diagonal of a square matrix (a scalar is
  itself). `Diagonal(m)` of a matrix is the build of its `Min(rows, columns)`
  diagonal elements; of a list of a stated length `n`, the `n × n` matrix with
  the list on its diagonal and 0 elsewhere.
- `MatrixMultiply(a, b)` of matrices and lists is the matrix product, the
  product of a matrix and a list on either side, or the inner product of two
  lists: builds whose elements are sums from 0 of the products in the order of
  the inner index. Two stated inner lengths that differ decline (the
  interpreter's `incompatible-dimensions`); a run-time inner length is compared
  with the other by `agree()` (above), a `RangeError` where they differ; a
  stated inner length beside a run-time one keeps its sum written out, from the
  0 of the check (`MatrixMultiply(K, v)` of `K: matrix<real^2x3>` and
  `v: list<real>`). GLSL has no list of rank 2 and no list of a run-time length;
  the bigint mode compares the lengths of the two lists of `Dot` and of
  `MatrixMultiply` (`_bagree`). On JavaScript outside interval and bigint modes,
  a matrix product with all dimensions stated, inner length above 16 and at
  least eight output columns uses `rows.product`. Its helper reads the original
  rows, updates eight sums together in inner-index order and finishes remaining
  columns one at a time. Each block charges at most 1024 products to the
  deadline.
- `Determinant`, `Inverse`, `MatrixPower` and `RowReduce` are the rows `mdet`,
  `minverse`, `mpower` and `mrowreduce`, the kernels `_SYS.matrixDeterminant`,
  `matrixInverse`, `matrixPower` and `matrixRowReduce` of `matrix-runtime.ts`:
  the interpreter's numeric kernels for the determinant, the power and the row
  echelon form, in the same order of operations, so their value is the value of
  `.N()`. The inverse is not the interpreter's numeric `inverse()`, which tests
  a pivot for an exact 0: `matrixInverse` (`3 × 3` and above) eliminates with
  partial pivoting, makes 0 an entry of at most `1024ε` of its running bound
  (the sum of the magnitudes of the terms that made it), and gives a matrix of
  NaN for a pivot of 0; for `2 × 2` the determinant is 0 at most `1024ε` of the
  larger of its two products. So an exactly singular integer matrix whose
  elimination leaves a rounding residue (`[[3, 2, 1], [1, 1, 1], [4, 3, 2]]`) is
  NaN, where the interpreter's `evaluate()` leaves `Inverse` unevaluated and its
  `.N()` gives entries of about 1e15; a regular matrix as ill-conditioned as the
  Hilbert matrix of order 11 is NaN too (a known limitation). The interpreter's
  `evaluate()` of an exact matrix computes in rationals; the compiled value is
  within the precision of a double of it, except where a value of the kernel is
  discontinuous: a singular matrix (above) and `RowReduce`, whose tolerance
  `1e-10` makes 0 a pivot of an exact matrix (a known limitation). The first
  three read a square matrix: both lengths stated and equal, or a run-time order
  checked by `rows.order` (above); a matrix of two stated lengths that differ
  (the interpreter's `expected-square-matrix`) declines. `Determinant` of a
  `1 × 1` matrix is its element; otherwise `mdet` reads the elements row by row
  (`Flatten`) and the order, so that its result is a real scalar
  (`real-element`). `Inverse` of a singular matrix and `MatrixPower` past
  `MAX_MATRIX_POWER_EXPONENT` are a matrix of NaN, where the interpreter leaves
  them unevaluated. `MatrixPower` takes an exponent on the integer lane (the
  interpreter's power of a real exponent is a root of the matrix at a
  half-integer): `A^2`, whose canonical form is `MatrixPower(A, 2)`, compiles.
  `RowReduce` reads any matrix, with the pivot tolerance `1e-10` of the
  interpreter's `rref()` and its `ce.chop()` at the engine's tolerance at the
  compilation; of a run-time size it is `rows.rowreduce`, the same kernel.
- `MatrixRank`, `SingularValues`, `AdjugateMatrix`, `CholeskyDecomposition`,
  `Norm` of a matrix, and `IsSymmetric` and `IsDiagonal` are the ops
  `rows.rank`, `rows.singular`, `rows.adjugate`, `rows.cholesky`, `rows.norm`
  and `rows.frobenius`, `rows.symmetric` and `rows.diagonal`, of the operand as
  a value of the lane `rows` (`rowsOfMatrix()`), for a stated and for a run-time
  size. Their kernels are those of the interpreter:
  `numerics/matrix-decompositions.ts` holds them, for arrays of doubles and with
  no engine, so `matrix-runtime.ts` can import them. A new numeric kernel of a
  matrix goes there. `kernelMatrix()` gives the two lengths of a result that is
  a matrix. `IsSquareMatrix` compares the two lengths.
- `LUDecomposition`, `QRDecomposition` and `SVD` (`DECOMPOSITION_HEADS`,
  `decomposition()`) have a tuple of matrices for value. `rows.lu`, `rows.qr`
  and `rows.svd` give the rows of all the factors, one factor after the other,
  and `rows.slice` takes each. A factor that the program does not read is not
  sliced. The factors are the parts of the root tuple, and a pattern
  (`destructure()`) and `At` at a constant index (`part()`) take them with no
  tuple (`factorsOf()`); elsewhere they are the fields of a record, which
  declines a field of run-time lengths.
- `HadamardProduct(a, b)` is `Multiply` of the elements through `elementwise()`,
  since `Multiply` of two matrices is the matrix product.
- `Cross(u, v)` of two lists of three numbers, or of two 3-tuples (a tuple, as
  the interpreter's), is the list of the three differences of products; a list
  and a tuple decline. It compiles on GLSL (a `vec3`) and in the interval mode
  too.

GLSL declines a list of rank 2, and the interval mode declines every matrix
operator but `Matrix` and `Cross`; the kernels have no spelling there.

## The discharges

`IsMissing`, `Coalesce` and `AssertPresent` read an absent value as its
producers spell it (`docs/COMPILATION-MODEL.md`, "Everything computed from an
absent value, except at a discharge"). The test (`absent()` of `lower.ts`) is
chosen from the static type, with no test of a type at run time: `isnan` of a
real or an integer; of a complex value, `isnan` of its real part or of its
imaginary part; of a point (a tuple of reals of a stated length), `isnan` of
every coordinate; on JavaScript, `isundef` (`=== undefined`) of a boolean, which
`atu` gives out of range, and `text.isundef` of a string. No compiled list,
boolean on GLSL or tuple of booleans is absent (each producer of one declines),
so its test is `false`. A colour has no absent value either, but its producer
that can give one, an `at` out of range, refuses only after the passes: the
constant `false` of `IsMissing` would let `dce` remove it first, so `IsMissing`
of a colour declines, while `Coalesce` and `AssertPresent` keep the colour as
their value and the producer still refuses. A string read out of range
(`text.at`) is `undefined`. A discharge, the result and, for character reads,
equality and inequality can read it (`stringListRefusal()`). Its test keeps the
read. A point of complex numbers declines. The written symbol `Missing` (of the
library) is the constant NaN, as a selection that takes no arm; a `Tuple` with
it as a coordinate declines (the point of NaN coordinates is absent; the
interpreter's tuple of `Missing` is not). A NaN on the real lane is also the
value of an operation whose exact value is complex (`Sqrt(x)` at `x = -4`),
which is not absent: the test of an operand on the real lane whose engine type
overlaps `imaginary` (`complex`, `number`) declines, except an input of the
program, which is real by its type in `strict`. In `mode: 'bigint'` `isnan` and
`isundef` have no spelling, so the discharges decline there.

`Coalesce(a, b, …)` is a chain of `if`: an operand after the first is lowered in
an arm, only when the operands before it are absent; the last is the value when
all the others are. Operands of two shapes (`Coalesce(At(P, i), 0)` of a list of
points `P`) decline. `AssertPresent(a)` is `a` when its test is the constant
`false`; otherwise on JavaScript it is `present` (`present.int`, `cpresent`,
`present.bool`, `text.present`; per coordinate of a point) of the test and `a`,
a `may-fail` operation that throws an `Error` whose message starts with
`expected-present` where the test is true (the interpreter gives that error),
and on GLSL it declines.

In the interval mode `isnan` is `_IA.isAbsent`, a verdict over the box: `'true'`
for the `empty` result and for an enclosure of NaN (the absent value of the
mode, the NaN of `∞ - ∞`), `'false'` for a present value, `'maybe'` for a
`partial` or a `singular` result, for `entire` and for an enclosure with one NaN
end. `_IA.at` leaves an absent element out of the hull of the elements that it
selects and marks the result `partial`. A kernel gives `empty` at a pole too
(`1/x`, `Gamma(x)` at the box `[0, 0]`), where the interpreter has a value, so
`absenceTests()` of `print-interval.ts` writes `isnan.weak` (`_absentWeak`:
`'maybe'` for `empty`) for an operand not made only of inputs, constants that
are booleans or numbers that are not infinite, the producers (`at`, the constant
NaN, an `if` of such arms and condition), the operations whose kernel gives
`empty` only for an `empty` operand (`ABSENCE_SAFE`: `add`, `mul`, `sin`, `exp`,
`max`, the comparisons, ...) and a `div` by a nonzero constant; each value that
an `if` with such a test in its condition yields is `unpole` (`_unpole`:
`entire` for `empty`, whose pole no bounded interval holds). `IsMissing(1/x)` at
`[0, 0]` is `'maybe'` (the interpreter gives `False`), `Coalesce(1/x, 0)` there
is `entire` (the interpreter gives `~oo`), and `IsMissing(At(L, k) + 1)` out of
range is `'true'`. A boolean is never absent there (`If(c, x < 1)` with no else
arm is `'false'` where `c` fails, as the interpreter's `False`; an `At` of a
list of booleans that can be out of range declines), so its test is `false`.
`IsMissing(At([1, 2, 3], k))` is `'false'` over `k = [1, 2]`, `'true'` over
`[4, 5]` and `'maybe'` over `[2, 4]`. The `if` of `Coalesce` joins its arms
where the verdict is `'maybe'` (`_IA.hull`): `Coalesce(At([1, 2, 3], k), 0)`
over `[2, 4]` is `partial` over `[0, 3]` (the hull with `empty` keeps the mark
`partial`, which `_IA.coalesce` would drop). `present` and `present.int` are
`_present(m, x)` of the mode's own helper: an `Error` whose message starts with
`expected-present` where the verdict is `'true'`, which `run()` answers with
`entire`, and `x` otherwise, already `partial` where it is `'maybe'`.

## Batch preparation

When `frameInputs` is given, the strict JS adapter can request a second emission
for synchronous and asynchronous broadcasts. Intersect the hints with the
optimized entry parameters before checking the batch shape. An empty
intersection permits index-only tables. The synchronous two-axis grid path has
priority. Each eligible batch or slice of at least two cells refreshes its table
after shape validation. A nested broadcast uses the original function. A finally
block releases the table even if a cell throws.

The first inline use or pool dispatch can emit the program. The pool sends it as
an optional field of the kernel load message alongside the original code.
Ordinary and prepared loads have separate cache keys so an initial column batch
cannot disable a later scalar batch. An older worker can ignore the field. No
table crosses threads. Each worker builds its own function and scratch buffer on
first eligible use. It refreshes that buffer from each task's inputs. Inline
slices release it before yielding, including when the pool declines and the
caller finishes the remaining cells. No preparation code or values are added to
the public stored result.

Local motion and frame preparation share `motionInputs()` in `ir.ts`. It reports
operands (including loop bounds, initial values and worker windows), the lengths
named by result shapes and the yields of immediate child regions. A region can
yield an outer value without an instruction that reads it. Local motion checks
these inputs throughout the candidate subtree against definitions that must
remain in the body. Frame preparation walks backwards, marking inputs only after
replacing a live recipe by a slot read, so the original operands of that recipe
need no residual definition. Only explicit arguments participate in ordered
recipe identity and call-site matching. A scalar compile builds no frame graph.

`frame.ts` analyzes the optimized Program after folding, bounded inlining, CSE
and local loop motion. Each scalar recipe has a mask for sample, frame and
individual loop indices. Unknown means immovable. Caller-first intersection
requires identical ordered operands across all calls. A loop carry, branch
result, effect, possible failure or missing value gives no recipe. Only pure
scalar operations with total JS spellings can move from an arm. Calls,
reductions and their guards stay in place. One fixed integer loop index can
address a table. No two-index products are built. The backwards walk
materializes only roots used in the remaining program. The verifier checks that
program and its effect trace is compared with the original. This analysis does
not replace the existing loop pass and its distinct guarantees for instructions
that might fail.

`frame-js.ts` uses the same arithmetic spellings for setup and evaluation. The
JS path requires an expensive math operation in preparation. It skips arbitrary
host text, host calls, mutable arrays, assignments and recursion. A simple
`_.name` read from `vars` stays in the residual code. The table is a
Float64Array, with at most 16,384 elements and 256 roots. A table spans at most
1,024 consecutive indices. Each refresh overwrites all used slots, including
when the host reuses the same inputs object.

## Sampled inputs

With the option `sampled` (`Program.sampled`), the printer writes a second text:
the maker of a function that keeps the parts that depend on no sampled input
(`printSampled()` of `print.ts`). `fixedInstructions()` of `sampled.ts` finds
the fixed instructions: no effect, and no read of a sampled input, of a
parameter of an enclosing loop or of a value that is not fixed. It visits each
function after its callers, and a parameter is fixed when every call gives it
one same value or one same constant.

`keptGroups()` puts the fixed instructions of a region that no effect separates
in one group, before the other instructions. A group with a loop, a call, a
region, a list or a function of the runtime is kept. It is printed where it is,
under a flag that the maker declares:

```js
() => {
  let _kept0 = false, _kept0_v8;
  return (_) => {
    if (!_kept0) { …; _kept0_v8 = v8; _kept0 = true; }
    return _.x + _kept0_v8;
  };
}
```

Nothing moves out of an arm or a loop. Code that counts `Loop` passes keeps
nothing (`iterationBudget`), since a kept part would not count its passes again.
The user functions are printed inside the maker, because they can hold groups.
In the `bigint` mode the first failure decides the value, so no fixed
instruction goes before another one that can fail. A list of a group is not
updated in place by a later loop, which would change it for the next call.

Three passes read `fixedInstructions()` when the program has sampled inputs:
`fuseLoops` does not fuse a fixed loop with one that is not, and `forward` and
`filters` do not move a fixed list into a loop that is not fixed and that reads
all of it (`keptLists()`). They move any other one as they do without the
option: a list read at one index, or by a loop that can stop, and one whose
elements can fail, so `prepare()` builds no element that can fail and that
`run()` does not read. Without the option, no pass and no text changes.

`sampled-calls.ts` has the calls: the inputs of `prepare()` are checked and
converted once, and the sampled ones at each call. A batch takes a new function
of the maker when its columns and index axes are sampled.

## Effects

Default JavaScript lowers a literal string `RuntimeError` in an `If` arm to
`terminal.error`. Its result type is `never` in Epsil. The IR uses the integer
lane for the join because the operation always throws. It is `may-fail`, so it
stays inside the branch. Before optimization, lowering checks that only final
conditionals forward this value and that every call of a function that can
return it is itself a final result of the entry. A loop, a second helper or any
computation that could read the error prevents this lowering.

A call of a function of the host (a definition with an `evaluate` function that
is not of the library, `isHostDefinition()` of `lower.ts`) is the effectful
operation `call.host<k>` (`hostCall()`), whose row and spelling
`_SYS.hosts[k](…)` `sliceProgram()` adds after the lowering (`Program.hosts`);
the lowering reads an operation with no row as effectful. `_SYS.hosts` is bound
to the engine (`runtimeOf()` of `print-js.ts`), so such a program has no pool
loop and is not `shippable` (`docs/COMPILATION-MODEL.md`, "Functions of the
host").

`pure` (merged, removed, moved, folded, evaluated where it was not written),
`may-fail` (removed when unused; shared by the lowering with an evaluation of
the same or an equal node that dominates it, and by `cse` for a call and for an
instruction with regions; nothing else), `effectful` (keeps its place, count and
order). Lowering and optimization both use `ownEffect()` in `effects.ts`. The
builder counts each instruction once as it emits it, including those in child
regions. A pass querying an existing instruction takes the maximum of its own
effect and the effects of its child regions.

The effect of a user function is the least fixed point over its calls, from
`pure`, and from `may-fail` for a function on a cycle of calls: a recursive
function may not terminate, so it and its callers are at least `may-fail`, and a
guarded recursive call is not evaluated before its guard. A node is memoised by
the effect of what it emitted: a node whose lowering emitted an effectful
instruction is lowered again at each use; a `may-fail` lowering (a loop, a
build, a call of a recursive function) is shared, because the evaluation that
dominates the use fails first if it fails. So the budget counts the passes that
run, and a `Loop` whose carried values are not read is removed and counts none.
The memo is keyed by the structure of a node: the operator, the definition that
a name or a head resolves to, the kind and value of a number and the operands,
so a sub-expression that the source writes several times as separate nodes is
lowered once per region; a node of another kind is equal only to itself. The
operands of `And`, `Or` and a chain are lowered lazily, in arms, and so are
those of `Nand`, `Nor` and `Implies`, which are made of them (`connective()`,
with `Xor` and `Equivalent`, which read every operand); the `hoist` pass makes a
speculatable arm a plain `and` or `or` (not in the interval mode). With the
checks on (above), after each pass a check compares the sequence of effectful
instructions (operation, operands, results and region); the same check runs over
the printer's order in any case.

The pass `cse` merges an instruction with an earlier one of the same operation
and operands whose value is visible (written before it in its region or in a
region around it, not in an arm or a loop body that has ended): a `pure`
operation, and a call of a user function that is not `effectful`, with each of
its results (a list and its length). A `may-fail` call, also of a function on a
cycle of calls, is merged because the visible call failed if the second would.
So `a_1(x) = g(a_0(x), a_0(x), …)` calls `a_0` once, and a chain of such
functions runs in a time proportional to its length; a recursive function that
makes the same call twice in its body (`R(i, x) = R(i − 1, x) + S(R(i − 1, x))`)
makes it once, so that `R(20, x)` runs 20 calls, not 2^20. When the function
runs a `Loop`, the passes of the merged call are not counted, so a program that
threw `iteration-limit-exceeded` can give its value, as for a moved call
("Effects"). A function that draws, directly or through a call, is `effectful`
and is called each time, also on a cycle of calls.

An instruction with regions (a `loop`, an `if`, a `build`, a `filter`, a
`seeded`, `integrate` or `derivative` region) that is not `effectful` is merged
by the same rule as a call, `may-fail` included: two are one when they have the
same kind and fields (operation, `passes`, `exit`, `pieces`; not `site`, the
source text for a message: the merged one keeps the first), the same operands,
the same types of their values, and regions that are equal instruction by
instruction, where a value defined in the regions (a parameter, a value of an
inner instruction) is named by its order of definition and a value from outside
by its identity (after the substitutions of the pass). So `X + X·X` with `X` a
`Comprehension` written out three times builds `X` once, and `Min(Map(…))` or a
`Sum` written twice runs one loop. A region with a draw, or with a call of an
effectful function, is `effectful` and is not merged; two `Loop`s that assign
one local are not equal (the second starts from the value that the first
leaves). One of more than 1,000 instructions, nested ones included, gets no key:
the key costs one walk of the instruction per run of the pass for itself and one
for each instruction with regions around it (a chain of 40 nested `Sum`s
compiles about 1.5 times slower). The regions are compared as the pass finds
them, before it rewrites their insides: two that become equal by a merge inside
them are merged in the next round. Two that become equal when `invariants` moves
an instruction out of each are merged in the same round: where `invariants`
changed the program, `cse` runs again before `forward`, which would read each of
the two builds at its place and run its body twice (`Sum(M) + Max(M)` of a `Map`
of a sum builds `M` once).

The pass `invariants` computes once, before the loop, an instruction at the top
level of the body of a `loop`, a `build` or a `filter` that reads no parameter
of the body (the index, a carried value) and no value of the body that stays,
decided in the order of the body, the inner loops first; an inner loop, a build
or an `if` moves as a whole, and an instruction in an arm of the body stays. A
`pure` instruction moves out of every loop, unless it holds a call or an
operation that the pass `plain` of the interval mode makes throw: a `rangecount`
(`_IA.rangeCount()`), and a `rangestep` or an `elem` whose index is not a
constant or a loop index (`_IA.number()` of an interval that is not a point).
Such a `pure` instruction moves also out of the body of an `integrate`, a
`derivative` or a `sortby`, which the runtime calls as a function, any number of
times and possibly never (`CALLBACK_REGIONS`): in
`∫_x^∞ e^{-y/2} y^{k/2-1} / (Γ(k/2) 2^{k/2}) dy` the denominator is computed
once, not at each node of the quadrature; no other instruction moves out of
them. For `inline`, such a body counts as a loop body, so a small user function
that it calls is copied there and its pure part moves out too. A `may-fail`
instruction, or a call of a function that is not `effectful` and not on a cycle
of calls, moves only out of a loop of constant bounds, or a build of a constant
length, of at least one pass, which is not a `Loop` (a `loop` with `passes`),
and only when no effectful instruction of the body is before it: if it fails
before the loop, it failed in the first pass. Out of a loop of a run-time count,
a build with a pure body over the elements of a list that exists (a parameter,
the result of a call or of a `filter`, or the shortest of such lists, the length
of `PointList(A, B)`) moves too, and so does a loop over them, except in the
interval mode with an `iterationBudget` below 2^32, whose limit refuses a loop
over a list longer than the budget (the option `listLoops`); a `filter` does not
(it throws for an undecided condition in the interval mode). Out of a `loop` of
a run-time count that is not a `Loop`, or a `build`, at the place where a
`may-fail` instruction would move, a check of two lengths (`rows.agree`,
`rows.square`: "Lists") moves under the guard that the loop runs a pass
(`lo <= hi`, `1 <= n`), and its value is 0 where it does not; a length plus that
value is the length of a list that exists, so the sum or the build that reads it
moves too (`Sum(i·Dot(L, M), i, 1, n)`). Such a build or loop runs once where
the program ran it no time, no longer than the list took to make; on JavaScript
its passes then tick the deadline. So in `Sum(Max(Max(L), k), Limits(k, 1, n))`
the loop of `Max(L)` runs once, also at `n = 0`, and a call in the loop of
`Sum(f(x)·k, Limits(k, 1, n))` stays there, so that a loop of no pass runs no
call. In Tycho's `voronoi-diagram`, the loop of `B` (`Sum(…, k = 1..16)`) called
`F(x, y)`, `v(x, y)` and `u(x, y)` at each pass; they are called once. A moved
call counts the passes of its `Loop`s once (`iterationBudget`):
`Sum(f(x)·k, Limits(k, 1, 3))`, whose `f` runs a `Loop` of 100 passes, gives its
value under a budget of 150, where it threw. Nothing effectful moves, so the
draws of a seeded frame and its warnings do not change. In the `bigint` mode, an
instruction that can fail moves only when no instruction that can fail stays
before it ("The `bigint` mode").

`WithRandomSeed(537911, Random())`, the random constant of a host (a number as
the seed, one `Random()` as the body), gives one value at every call: the
lowering takes the interpreter's as a literal, and the code has no frame, on
GLSL too (not in the `bigint` and interval modes, not with
`constantFold: false`, and not when a host's handler answers for the frame or
the draw). A seed that is not a number literal
(`WithRandomSeed(Random(), Random())` draws its seed from the frame around it)
and any other body keep the frame, except draws over literals (the rule of the
held value below), which are the interpreter's value as a literal on JavaScript
and in the interval mode, also written in place
(`WithRandomSeed(628117, RandomChoice([0, 1), 6561))`, CE-1943): the frame would
draw its elements again at each call. On GLSL such a frame written in place
declines, as a frame does. The held value of a name is the exception
(`expression()` of `lower.ts`), since it declines with an effect: under a number
as the seed, draws over literals (the library's `Random`, `RandomChoice`,
`RandomSample`, `List`, `Range`, `Interval`, `Open` and `Tuple`, numbers and the
library's constants, with a literal count of a draw or a `Range` of at most
`MAX_FOLD_EXPANDED_NODES`), such as
`a := WithRandomSeed(7, RandomChoice([0, 1), 3))`, a seeded list of Desmos, and
the library's `Add`, `Subtract`, `Negate`, `Multiply` and `Divide` of numbers
and such frames (`C := 2·WithRandomSeed(7, RandomChoice([0, 1), 3)) - 1`, the
Desmos `2random(3)-1`), give their interpreter value as a literal, a real or a
list of reals, under the same conditions, but also in the interval mode, where
the literal is a list of point intervals as a written list is (CE-1947). Every
other held value is lowered as written in place, and of its effects only the
draws of a random frame that it holds are accepted, when the frame has one draw
site evaluated once (a frame of the next paragraph that has no warning):
`H := WithRandomSeed(139128, RandomChoice([0, 1), 4N))`, a seeded list whose
length reads the input `N`, is a function of `N` (`drawSites()` of `lower.ts`).
On JavaScript, a finite constant seed around one built-in choice with a pure
count lowers to `choice.seeded` (CE-2864), and so it does in the interval mode
for an integer seed and an integer count that is not a constant (a slider; a
real count or another seed keeps the frame, which declines), where the region is
`_IA.seededChoice(seed, n)`: the interpreter's draws as point intervals, with
the seed and the count plain numbers (`plain.ts`; a count that is not one
integer in 0..10^6 gives `entire`), and a constant count keeps the literal above
or its decline (CE-3042). This region can throw for an invalid count, but its
private stream has no effect on other draws. A comprehension can therefore read
the list. The first read at each site draws it, and later iterations reuse it
while the count stays the same. The frame starts at its seed, so in the general
case the seed can read an input too (`WithRandomSeed(N, Random())`). A held
value still declines when it draws outside a frame (`L := Random() + N`), draws
its seed, reads a name of `vars`, calls a user function that draws, or holds a
frame of the warning `seeded-draw-order`
(`WithRandomSeed(5, Random() + Random())`), whose draws can differ from the
interpreter's. On GLSL, which has no random frame, the frame declines.
Otherwise:

A `WithRandomSeed` frame whose body has one draw site evaluated once (not under
a loop, a `Map`, `Filter`, `Sum` or `Product` body, or a call of an effectful
function) gives the interpreter's draws bit for bit: its draws start at index 0
on entry of the frame. Any other frame compiles, in the compiler's order,
deterministically, and the result carries a warning `seeded-draw-order` that
names the frame and why. A draw site is a `Random()`, a `RandomShuffle`, a
`RandomChoice` or a `RandomSample` (an effectful operation, or an effectful
region row). A draw is the engine's own (`makeRandomHelpers()` over the engine's
frame slot): a compiled draw reads the frame it runs in. A list of run-time
length made in a frame (`WithRandomSeed(s, RandomChoice(…, n))`) has its length
as a result of the frame too.

## Loops and the runtime

On JavaScript the code reads the runtime `_SYS` (`makeSysHelpers()` of
`javascript-runtime.ts`): the functions of the folds are its member `ir`
(`IR_FUNCTIONS`: `REAL_FUNCTIONS`, `COMPLEX_FUNCTIONS`, `pow`, `mod`), under one
name so that no IR name meets a member of another meaning; a draw, a random
frame, an integral and the length of a `Range` are its members
`drawNextRandomNumber`, `withRandomSeed`, `irIntegrate` (which reads the
engine's live draw, as `integrate` does) and `rangeCount`. A loop counts its
passes from 0 and computes its index as `lo + i`, so it ends for any bounds
(from 2^53, `k++` would not advance; the value there is unspecified); a `bigint`
index is exact. A build is an array of its length filled by a `for` loop in
index order (a `Filter` pushes), and a chain of element-wise operations of one
shape, each value read once and pure, is one such loop (`2·L + 1`). A build of
more than about 2^25 elements is slower: V8 keeps such a `new Array(n)` as a
dictionary. A loop or a build adds its passes to the deadline count of the
runtime with `_SYS.tick(n)`: it runs its passes in blocks of at most 1024, an
inner `for` in an outer one whose update adds the passes of the block, so no
pass makes a call and a nest of short loops counts every pass. Ordinary
JavaScript, and the `bigint` mode, emit one counted loop when literal integer
bounds fix the count at 1024 passes or fewer. This spelling excludes explicit
`Loop` passes, early exits, windows, and parallel execution. It charges the
block after completing it.

The count is on the deadline frame (on the runtime when the deadline is a
number), so it holds across calls and re-entrant calls, and the steps charged to
a step budget do not depend on calls made before the frame. The count is kept
modulo 1024. Each time it crosses a multiple of 1024 (once for a call of more
than 1024 passes), `tick` checks the deadline (`ce.withTimeLimit()`, or the
`deadline` of a runtime without an engine) and charges one step. `_SYS.tick()`
with no argument counts one pass, the spelling of code stored before. A block
left by a throw is not counted. The `iterationBudget` option follows the rule of
`compile()` (`CompilationOptions.iterationBudget`): a pass of a `Loop` (a `loop`
instruction with `passes`) also calls `_SYS.countLoopPass(budget)`, which adds
one to one count for a call, nested loops and the loops of user functions
included; over the budget, the call throws a `CancellationError` with the cause
`iteration-limit-exceeded` (`docs/COMPILATION-MODEL.md`, "A limit on `Loop`
passes"). No pass is counted when the count cannot reach the budget: an infinite
budget, or a program with no recursive function whose bound of the passes of a
call at compile time (`loopPasses()` of `ir.ts`, with a run-time count of a
`Sum` or a `Product` as the budget and of a `Loop` unbounded, and a `Loop` in a
body that runs once per element or sample unbounded too: the callback of a `Map`
or a `Filter`, an integrand) is within the budget (the `Loop` of 128 passes of
Tycho's `showcase/burning-ship` under a budget of 10^6). A bound of a `Sum` or a
`Product` with `Limits` of a real type is its `Floor`, as the interpreter counts
(`normalizeIndexingSet()`): `Sum(k, Limits(k, 0.5, 3.7))` is 0 + 1 + 2 + 3, and
`Limits(k, 1, -0.5)` is empty (the identity); a complex bound declines, and in
the `bigint` mode a real one, and so does a bound that is a constant infinity or
NaN (the interpreter sums a window of an infinite range:
`Sum(x^k/k!, Limits(k, 0, +∞))`), or a constant beyond 2^53 − 1 in magnitude in
the number modes (the interpreter gives `out-of-range` for such a bound of a
range that is not empty); the `bigint` mode counts such bounds exactly. An
operand of a `Range` that is a constant infinity or NaN declines too. A bound
that assigns a name declared outside it (`Limits(i, 1, Block(p := 4, 2))`)
declines: the interpreter does not evaluate a `Sum` or a `Product` over a bound
with an effect, and `p` keeps its value (rule R3 of
`docs/COMPILATION-MODEL.md`). The count is in the runtime; the entry starts with
`_SYS.resetLoopPasses()` when the code counts passes. A `Sum` or a `Product`
with `Limits` whose count of passes is more than the budget is NaN
(`hi - lo < budget` is false), each loop by its own count: the lowering writes
that test as an `if`. A sum written out ("Lists": at most 100 passes, within the
budget) has no loop: its passes are not counted by the deadline or charged to a
step budget. A `Loop` in an integrand counts its passes once per sample of the
quadrature, whose number of samples is unspecified. A build, a `Filter` and a
reduction of a list count no pass. GLSL has no deadline and counts no `Loop`
pass at run time: its budget is the option or 10,000, a `Sum` or a `Product`
over it is NaN as above, and the adapter bounds the passes of every loop
(`Loop`, `Sum`, `Product`, a reduction) at compile time (`loopPasses()`): a
constant count is itself, a run-time count is one pass (it is not known, and the
test above limits that loop alone), multiplied down the nesting and through the
calls, both arms of an `if` added. A program whose bound is over the budget
declines: two nested `Sum`s of 10,000 passes, a reduction of 6 elements that
reads the index of a `Sum` of 2,000 passes (`Sum(Max(L6·j), j = 1..2000)`), a
`Loop` of 10,000 passes around a `Sum` of a run-time count. Loops of run-time
counts, nested or one after the other, compile. When their bound with a run-time
count as the budget is over the budget, the code counts every pass in one
counter, `_gpu_ir_passes` (`counted()` of `adapter-glsl.ts`): a pass past the
budget leaves its loop, and the result is NaN:
`Sum(Sum(i·j·x, j = 1..m), i = 1..n)` at `n = m = 200` (40,000 passes) is NaN,
at `n = m = 50` its value. Each `Sum` or `Product` keeps its own test, so one
whose count is over the budget is NaN without running, and adds no pass to the
counter. The declaration of the counter is guarded (`_GPU_IR_PASSES_DECLARED`).
Such a program whose result is not a `float` or a `vec2` to `vec4` (a boolean, a
list of more than 4 elements) declines. With `iterationBudget: Infinity` there
is no bound and no counter.

`Loop(body, Element(i, L), …)` is a statement whose value is `Nothing`: one
counted loop per clause over the source of `L` (an input list, a list, a
`Range`), a later clause lowered in the body of the one before, so it reads its
index. An index that is a pattern (`Element(Tuple(p, q), P1)`,
`for (p, q) in P1` of a list of points) binds its names to each element as a
destructuring `Declare` binds them to a point ("The contracts"); an element that
is not a point of the length of the pattern declines (a list of points is
JavaScript only). The locals declared outside the loop that the body writes are
its carried values. A `Break` or a `Continue` (with no operand) is a statement
of the body: a statement of a `Block`, or of an arm of an `If` or a `Which` that
is one. A `Break` sets a boolean carried value, false before the loop, which is
the `exit` of the `loop` instruction of every clause: the printer stops the loop
when it is true (`loopOpen()` receives the flag's name: `!done` in the `for`
condition on JavaScript and GLSL, `!_IA.decided(done)` in the interval mode; on
JavaScript the block of passes then charges the deadline count with the passes
it ran, the breaking one included), so a `Break` ends every clause, as in the
interpreter. A `Continue` sets a flag of the pass, false at its start (a `Break`
also sets it; with no `Continue`, the flag is the one of the `Break`). The
statements of a `Block` that follow a statement that set the flag, or may have
set it, are lowered in the arm of an `if` where it is false: after a `Break` the
rest of the pass computes nothing, and every carried value keeps its value at
the break. No instruction jumps. The passes run on such a loop as on any other:
the iteration budget counts the passes that run (an early exit runs fewer). The
guard of the JavaScript loop before its first pass is 2^53 passes for a loop
with a `Break` (an open search over `Range(1, 1e12)` ends at its `Break`), 2^32
for another. A loop that never reaches its `Break` and has no budget runs until
the host's deadline (`docs/COMPILATION-MODEL.md`, "A limit on `Loop` passes").
`Loop(body)`, with no `Element` clause, is on JavaScript one counted loop of
2^53 passes whose `exit` is the flag of a `Break`, made also when the body has
no `Break` (so its guard is the one of 2^53): a `Break` ends it, and with an
`iterationBudget` its passes count, so `Loop(k := k + 1)` throws the
`CancellationError` of the budget, as the interpreter throws at
`ce.iterationLimit`; with no budget it has no count, and it runs until its
`Break` or the host's deadline. GLSL and the interval mode decline it: the bound
of its passes is not a constant within the budget. A `Break` or a `Continue`
that is not such a statement (`If(c, Break(), 1)` read as a value, one outside a
`Loop`, or in a function literal in the body), a `Break` with a value, a
`Return`, a write to the index and a `Loop` whose value is read decline.
`Repeat(v, n)` is the list of `n` copies of `v`, not a loop (see "Lists").

`AddTo(s, e)` of a local `s` is `Assign(s, Add(s, e))`, with the lane rules of
`Assign`, on every target; `AddTo(At(L, i), e)` writes a list local in place
("Lists"). `Assign(Tuple(a_1, …, a_n), Tuple(e_1, …, e_n))` of locals (the Epsil
`(a, b) := (u, v)`) lowers every `e_i`, then writes every `a_i`, on every
target; a name written twice, a target that is not a local, a value that is not
a `Tuple` of the same length, a lane change (a real value for an integer local)
and a read of its value decline. In the default JavaScript mode,
`parallelAssign()` also accepts a computed tuple for distinct integer or real
locals. It lowers the source once, uses `destructure()` to check the arity and
recover component types, and checks every `writtenScalar()` before changing any
binding. `facts()` counts the targets as writes, so a `Loop` carries them.

`ParallelLoop(body, Element(x, coll), …)` (the Epsil `parallel for`) is the
`Loop` of the same operands on all targets (`parallelLoop()`): the passes run in
order on one thread, as the interpreter runs them, so a read of an accumulator
in a pass gives the interpreter's value. It declines when the body assigns with
`Assign` a name declared outside it (`outerWrite()`; `AddTo` is the accumulator:
`parallel-outer-write`), when it has a `Break` or a `Continue` of its own
(`jumps()`, which stops at an inner `Loop` or `ParallelLoop`: `parallel-exit`),
and when the program has a draw (`draw`, `shuffle`), a `choice`, a `sample` or a
`seeded` region in any function (`draws()`, checked in `program()`): inside a
frame the interpreter runs each pass in a random frame of its own
(`docs/RANDOMNESS-MODEL.md`, "Pass frames of a parallel loop"), which compiled
code does not have. On JavaScript, the `loop` of its first clause is marked
`parallel`, which every pass keeps (`cse` keys it); `runAsync()` can send such a
loop to the worker pool ("Batches and `runAsync()`").

A single-clause `ParallelComprehension` with a pure numeric scalar body lowers
on JavaScript to `parallel.build`. This region uses the same serial printer as
`build`. The worker outliner gives each worker a build of its slice length and
adds the slice offset to the body's index. The asynchronous printer uses the
same driver as a parallel loop and joins the returned slices in order. The
caller's memory limit includes the output slices.

`Integrate(f, Limits(t, a, b))` and `NIntegrate(f, a, b)` of real bounds
(infinite ones too) and a real integrand (a function literal of one parameter,
or a body in the name of the `Limits`) are the region `integrate`: the integrand
is an arrow function that `_SYS.irIntegrate` passes to the runtime's quadrature
(`SYS_HELPERS.integrate`: adaptive Gauss-Kronrod, stated tolerance 1e-10
relative and 1e-12 absolute, with a Monte-Carlo fallback that draws from the
engine), as the interpreter's. A sample that is not finite of a product with an
exponential factor of the variable is its value in log space when that is finite
(`logSpaceProduct()`, as the interpreter's `withLogSpaceFallback()`):
`x^100·e^−x` is `∞·0` past x = 1,200, and `∫₀^∞ x^100·e^−x dx` is 100!. The
estimate of the fallback changes between runs, as in the interpreter
(`∫₀^1000 Mod(t, 1) dt` is about 500; `∫₀^∞ sinh x/cosh² x · cos² x dx`, whose
terms overflow past x = 710, about 0.417). Code with an integral is not
shippable (it may draw). As for any pure operation, the number of evaluations of
an integral is unspecified (an unused one is removed), and the fallback's draws
are not the program's. An integrand with an effectful operation declines (the
routine chooses its samples), as do two variables and the option
`quadrature: 'monte-carlo'`. GLSL has no spelling: an `NIntegrate`, and an
`Integrate` with no closed form below, decline there.

On JavaScript and GLSL (the lowering option `closedIntegrals`), an `Integrate`
(not an `NIntegrate`) whose closed form the engine gives at compile time is that
closed form: `∫₀ˣ 0.1·√(t² + 1) dt` is `0.05·(x·√(x² + 1) + arsinh(x))`,
computed with no quadrature. The engine is asked as for the interval mode
(`integralClosedForm()`), under the guards of `closedForm()` for a derivative,
where a failed guard keeps the quadrature in place of a decline: the values of
the `vars` names are hidden (`∫₀ˣ T·t dt` with `vars: {T}` is `T·x²/2` also when
`T` holds 2); a `vars` name of a constant or of an inferred type, an angular
unit other than radians, more than `CLOSED_SIZE` nodes in the node or in the
closed form, and a closed form that reads a name that the walk binds otherwise
(`foreign()`) keep the quadrature. So do a closed form that reads the variable
of the integral when no bound reads it (the variable's value outside: `a` of
`w(t) = a·t` in `∫₀¹ ∫₀ˣ w(t) dt da`), a closed form that holds a NaN
(`∫₀^∞ t·e^(−a·t) dt` is `If(0 < a, NaN)`; `∫₀^∞ t·e^(−t) dt` is 1), and a
closed form with a divisor (the denominator of a `Divide`, the base of a `Power`
of a negative exponent) with a new factor (`divisors()`). The factors of a
divisor are found through a `Multiply`, a `Negate`, a `Sqrt`, a `Root` and a
`Power` of a number exponent; a factor that reads a name other than a library
constant is new unless it is the same expression as a factor of a divisor of the
node. Such a closed form is NaN where the factor is 0 and loses its digits near
it (`∫₀ˣ cos(a·t) dt` is `sin(a·x)/a`, NaN at a = 0; `∫₀ˣ t·cos(a·t) dt` is
134217728 at a = 1e-12 for 2; `∫₀ˣ cos(a·t)/(1 + a²) dt` divides by
`a·(1 + a²)`), where the quadrature is right. A divisor of the node is a pole of
the integrand itself, where nothing is owed; it counts also in the body of a
user function that the node calls (a factor that reads none of its parameters)
and through a value that a name of it holds (`q := 2s` read as `t/q` gives the
factor `s`): the Gaussian divides by `s` (or `s²`) in its integrand or in the
body of the function `G` that it integrates, and keeps its closed form;
`∫₀ˣ h(t) dt` with `h(t) = cos(a·t)` keeps the quadrature; `∫₀ˣ sin(π·t) dt`
divides by `π` and keeps its closed form. The engine's search finds no closed
form across a pole (`∫₋₁² dt/t` is NaN, and so is the quadrature; `∫ dt/t`
between inputs `a` and `b` has none); `∫₋₁¹ dt/t²` is its value `+∞`, where the
quadrature is NaN. A node that is not pure for the engine keeps the quadrature:
a draw, which the engine would read once at compile time, and an integrand that
holds an integral. A closed form that does not lower (an operator with no row),
that is not real, or that holds a loop or a call is not used (`closedRegion()`).
The closed form is computed in doubles: `∫ t dt` from `a` = 1e8 to `b` = 1e8 + 1
is `b²/2 − a²/2`, 100000000 for 100000000.5. Where the closed form is NaN, at a
bound where the integrand has an integrable singularity (`∫ ln(t) dt` from `a` =
0 to 2 is `a − a·ln(a) − 2 + 2·ln(2)`, NaN at a = 0), the code runs the
quadrature (−0.6137); an integral whose quadrature does not lower, and every
integral on GLSL (the lowering option `quadrature` is false), keeps the closed
form alone, NaN there. Its error is therefore absolute, about one unit in the
last place of the larger value of the antiderivative, and where the integral is
much smaller than that value its relative error is large: `∫ sin(t) dt` from 0
to 1e-4 is 5.2e-9 off in relative terms, and the Gaussian distribution function
at `x = −9`, `s = 1` is 0 for 1.13e-19. The values are within 1e-15 absolute of
the integral (docs/COMPILATION-MODEL.md, "Known limitations"). A name that the
closed form absorbs stays a dependency of the code (`symbolDeps`): each name of
the node that holds a value, is not bound in the walk and is not a variable of
the node (of the `Limits`, of a `D`), each name that holds a value in a value
that the node reaches (a function body, an expression a name holds), not a
`vars` name, and each user function that it reaches; this holds for the closed
form of a derivative too. An input that the closed form does not read is not in
`freeSymbols` (`∫ t² dt` from `x` to `x` is 0); `freeSymbols` lists the names
that the code reads from the inputs object, by name, so its order and a name it
leaves out do not change a call.

A function literal integrand whose parameter is not the name of the `Limits`
(`Integrate(Function(u·x, u), Limits(t, 0, x))`) declines on every target: the
interpreter binds the name of the `Limits`, the quadrature bound the parameter.
`NIntegrate(f, a, b)` has no `Limits` and binds the parameter.

## User functions

When a JavaScript statement call discards an inferred result that can come from
a `Loop`, `lower-functions.ts` lowers the body in statement position. The
`effectsOnly` specialization has a separate key and returns the internal
procedure placeholder. A recursive call that resolves directly to a pending
function bypasses the key, so it checks the same restriction on use. The
placeholder never supplies a value to another expression.

A user function is lowered once per compilation, keyed by its definition: the
parameter types from the signature of its binding (`real` when unknown), the
result from the signature or the body. A parameter with a default value
(`Optional(k, 2)` in the literal, `(real, real = 2) -> real` in a declared
signature, Epsil's `function f(x, k: integer = 3)`) is a parameter like the
others, typed by its place in the `optArgs` of the signature: the canonical form
completes a call that leaves it out with the default
(`fillParameterDefaults()`), as the interpreter does, so every call has all its
arguments, and a list argument there maps or binds whole by the same rule as at
any other parameter (`d(L)` is `d(L, 3)`). A call that the canonical form did
not complete declines (another count of arguments). A default is a constant (the
language admits no default that reads an earlier parameter). A root function
literal with a default declines: `run()` takes every positional argument. A
result of no stated type (none, `unknown`, `number`, `any`, `value`, a
`broadcastable` type, or a union that is no IR type, as the engine infers
`list<…> | number | tuple` for `Sqrt(PointX(p)^2 + PointY(p)^2)`) is the type of
the body. An assignment narrows a declared `unknown` result to the type of the
body, `value` for `Dot(p(u, v), PointList(u, v))` with `u, v` of no stated type
(CE-1497). In `mode: 'strict'`, an `unknown` result that an assignment narrows
to a complex scalar (`(real) -> unknown` reports `(real) -> complex` for
`w ↦ sin(w)·√(1 − e²)` with `e: real`) is the type of the body too: a real body
stays on the real lane, as it does in place, so `(F(t), t)` is a point on GLSL
(CE-1588). So is the inferred complex result of a function that declares none:
`f(u)` with `f(t: real) = sqrt(1 + t)` compiles on `interval-js`, which has no
complex lane (CE-3760). A result declared `complex` is a complex. The result is
a scalar, or a point (a tuple of real or integer numbers, or of complex numbers
when it has no stated type, `Function(Block(PointList(x, y)), x, y)`), and the
result of a call is then a tuple; a result that is a tuple of such elements or
of real or integer scalars (`tuple<unknown, unknown>`, `tuple<number, unknown>`,
`tuple<any, any>`) takes a point body of that length. With an unconstrained
result (no result declaration, `any`, `unknown` or `value`), the lowered body
can also settle a list under the same conditions as `list<unknown>` below. So
can a union of shapes whose list arm admits the list
(`list<list<any> | number | tuple> | number | tuple`, the result of a function
of a point or a list of points, at a call that binds a list of points; CE-3032),
and a `broadcastable<T>` where a list of `T` or `T` itself admits it (CE-3414):
a flat list of numbers or booleans, or a list of points. A result declared
`number` still excludes a list. A result declared `tensor` has no stated rank. A
flat numeric list in the lowered body settles the rank and the lane, as in
`G(t) = H(X(t), Y(t)) / g(t)` in `neyret/37c316659d`. The declaration alone does
not settle a recursive call or an input. A result that is a list of elements of
no stated type (`list<unknown>`, `list<unknown^3>`,
`list<tuple<unknown, unknown>^9>`, as the engine infers it for parameters of no
stated type: `v(a, b) := [a, b]`) is the shape of the body, lowered with the
parameter types of the first call: a flat list of numbers or booleans, or a list
of points, of the lengths that the type states (the engine types a call of it as
its body, with the argument types). Elements of a union of a number and a list
(`list<list<any> | number>`) decline (R3: a declaration settles them), as do a
recursive call of such a function and a rank of 2 that is not a list of points.
Elements of a union with an `any` arm (`list<any | list<any> | tuple>`, the type
of the sum of a `collection<any>` and a list, whose other arms record the
structure of a ragged cell) state no more than `list<any>`, and the body settles
the list (CE-3032). A parameter of no declared type, or of a type that is not a
scalar (`collection<any> | tuple`, inferred from `PointX(p)` in the body), takes
the point of its argument at the function's first call: the arguments of that
call are lowered before the function, and a parameter whose lowered argument is
a point (a tuple of real or integer numbers) is a point of its length, whatever
the static type of the argument (a parameter passed on, `(1 − t)·a + t·b`); one
function per binding, as for a list parameter below. `C_mod(C_mul(A, X(x, y)))`
of three functions assigned with no declaration compiles on both targets. A
later call with an argument of another shape declines, naming the function and
the parameter. A call maps over a list argument, binds it whole or declines as
the interpreter decides for that parameter (`listMapsAt()`, read from the
signature of the binding, or of the literal for a name declared with the bare
type `function`, whose annotated parameters then have the type of their
annotation): the interpreter maps a list only at a parameter declared
`broadcastable<T>` (`broadcastableParamSlots()`), and the parameter takes a `T`
(`broadcastable<real>` of a flat list is mapped,
`broadcastable<tuple<real, real>>` of a list of points declines); every other
parameter binds its argument whole (P1 and P2 of
`docs/plans/2026-11-28-parameter-binding-model.md`). In a signature with no
parameter declared `broadcastable<T>`, a flat list at a parameter of no stated
type whose every use in the body is pointwise (`pointwiseUntypedParameters()`),
in a body with no effect, is lowered as a map, which gives the value of the
whole binding. The map binds the other arguments whole in each cell
(`mapOver()`). Lists at two such parameters compile only when their lengths are
one value or equal constants if the body reads one of them only in a branch of a
conditional (`branchOnlyParameters()`): the interpreter compares the lengths
only where an element selects that branch. A list that the interpreter maps
where the parameter is a list or took a point or a list of points at the first
call declines, as does a list of points or a nested list that the interpreter
maps to the leaves (`g(B)` with `g := x ↦ 2x`), and a list of points at a
parameter declared `broadcastable<tuple<real, real>>`. A tuple at a parameter
annotated as a scalar declines (the interpreter maps the function over its
components: `g((3, −4))` with `g := (p: real) ↦ |p|` is `(3, 4)`), also beside a
mapped list. When the interpreter binds the arguments whole, a flat list of
numbers of a stated length as the first argument is a list of that length, and a
later call with another length declines:
`R(p, φ) := [Σ p·[cos φ, −sin φ], Σ p·[sin φ, cos φ]]` of `R([−0.57, 2.8], φ)`.
Otherwise, when the lowered argument of the first call is not a point, a
parameter of no declared type is a real, and one of a type that is not a scalar
declines. A recursive function whose result is not declared (no type, `number`,
`any`, `value`) has a real scalar result: a call of it made while its body is
lowered has a real result (`UserFunction.guess`), and the body must then be a
real or an integer scalar, which is widened; a complex or a boolean body
declines with the cause of that call, and a node that reads the call as another
type declines with its own cause (`If(n = 0, List(1, 2), 2·l(n − 1))`: arms of
two types). No other result is tried. In a cycle of calls, each function called
before its body is lowered has that result, and another the type of its body.
The depth is bounded by the JavaScript stack: with
`s(x, n) := Which(n = 1, Sin(x), True, Sin(s(x, n − 1)))`, `s(x, 2.5)` throws a
`RangeError`, where the interpreter throws a `CancellationError` at its
`recursionLimit` (256 calls), or before it when the JavaScript stack is nearly
full (about 140 levels of `s` in a new Node process); a depth between the two
(`s(x, 200)`) is a value in compiled code. An input of the compilation that the
body reads (a free name with no value, or a name of `symbolic` or `inputs`) is a
parameter after the function's own, in the order of its first read in the body
(lambda lifting; a scalar, a list of reals or integers of a stated length, or a
tuple of them, which stays a tuple; on GLSL, which copies an array argument at
each call, a list of more than 4 elements that is not in storage declines,
`IRFunction.lifted`): each call passes the caller's value of the name, an input
of the entry or, in another function, a parameter of the same kind, so the input
is in `freeSymbols` and a chain of calls passes it down. At the entry the input
has the type that the scope of the compilation gives the name, whichever
occurrence reads it first, and the call checks it against the parameter: with
`f(t) := a·t` and `inputs: {a: 'complex'}`, `f(2)` declines (an integer input
for a real parameter is admitted). An occurrence of an input of another type
than the input's declines. A `vars` name whose text reads the inputs object
(`readsVarsObject()`: `_.P`, `_['Q']`) is passed the same way: each call in the
entry reads the text. A recursive call in the function's own body passes the
function's input parameters, which `define()` adds to each such call
(`UserFunction.self`) when the body is lowered, so the body can read an input
before or after the call (`J(n, x) := Which(n = 0, x, True, I(x, J(n − 1, x)))`,
where `I` reads `a`). Declined: a function that reads an input on a cycle of
calls through another function (`P(j) = If(j > 0, Q(j - 1), n)` and
`Q(j) = If(j > 0, P(j - 1), 1)`); a call where the name has a value; an input of
a list of a run-time length or of booleans; a name with a value read in the body
whose binding where the call is compiled is not the body's (see the values of
free names above); another `vars` name. A call where the name is a local or the
variable of a binder (CE-1479) passes the input, which the body reads: with
`k(v) := v + x`, `Sum(x + k(1), Limits(x, 1, 3))` is `(1 + 2 + 3) + 3·(1 + x)`,
39 at x = 10, as the interpreter gives it. A call where the name is a parameter
of the function whose body has the call (CE-1502) passes the input too: that
function takes the input as a parameter after its own, which its parameter of
the same name does not hide (`UserFunction.hidden`, not a name of the body's
frame), and each call of it passes the input. With `u(x, y) := k(0)^2 + y^2`,
`u(x, y)` is 104 at x = 10, y = 2, as the interpreter gives it, and
`h(x) := k(x)` gives `h(2) = 12`. The binding that the body reads
(`UserFunction.defs`) must be a binding of the name in the scope of the
compilation or in a scope around it (`onScopeChain()`), as the input's is (the
`inputs` option declares the input in a scope of its own, which hides that
binding); a local or a variable of the expression is in a scope inside it, so a
function whose body reads one would decline there. No program reaches that case
with a local binding today (a `DefineFunction(q, …)` in the body of the `Sum`,
whose `q` reads the index, already declines as "a function definition that is
not the binding of its calls"); the check guards a `vars` capture, of no
binding, and stays as a defense. `Apply(Function(body, p1, …), a1, …)` with one
parameter per argument, each a name or a typed name (`Typed(H, 'list<real>')`),
is the body with each parameter bound to its argument, the arguments lowered
once, in order, before the body (as a `Block` of locals); a parameter shadows an
input or a local of its name, and an argument reads the names outside. At a
parameter declared `broadcastable<T>`, a flat list of numbers maps as in the
interpreter (`literalMappedParameters()`). The parameter is one element even in
a condition or a summation bound. For example,
`Apply((k: broadcastable<number>) ↦ Max(0, k), [-1, 2, 3])` gives `[0, 2, 3]`. A
tuple binds whole. Without a declared map, a parameter of no stated type whose
every use is pointwise (`pointwiseUntypedParameters()`) can use the same loop
for a flat numeric list. The loop builds one cell per index, the lists zipped,
each scalar argument bound whole in every cell, the arguments evaluated once, in
order, before the cells, and the body once per cell, in order. So one parameter
is `Map(literal, list)`
(`Apply(k ↦ Which(k = m, 10^9, True, k), List(x^2, (x - 1)^2))`), and
`Apply((a, b) ↦ Max(0, a - b), P, t)` is `[0, 1, 4]` at `P = [-1, 2, 5]`,
`t = 1` (each element, not the maximum of the list);
`Apply((a, b) ↦ a + b, P, Q)` zips the lists. Different stated lengths decline.
A declared broadcast checks dynamic lengths for equality on JavaScript
(`broadcastLength()`), as for a named function. The untyped optimization uses
the shortest length (`shortest()`, as for `Map` of several lists). A list
argument that is a lazy collection with a draw (`Map(u ↦ u + Random(), P)`) is
read by the interpreter one element at a time, each after the cell before it,
where the code builds the argument first: the frame has several draw sites and
carries the `seeded-draw-order` warning. Mapping a nested list, a list of points
or a list of booleans or complex numbers declines. A literal binds a list or a
tuple argument at another parameter of no stated type whole, with the shape of
the argument, as the interpreter does (CE-1909); at an `unknown` parameter
beside one that binds whole, a list argument still declines:
`Apply((a, b) ↦ Length(a) + b, P, t)` is `4` at `P = [-1, 2, 5]`, `t = 1`, and
`Apply(v ↦ PointList(v.x + 1, 2 v.y), PointList(p, q))` is a list of points. A
declared type that settles no shape (`settlesNoShape()`: a type of no settled
shape as R3 of `docs/COMPILATION-MODEL.md` lists them, or a union of such types
and tuples, such as `collection<any> | tuple`, which the document preparation
writes for a parameter read as a point) is read as no stated type; another union
(`real | list`, `collection<number> | value`) still declines (R4 of
`docs/COMPILATION-MODEL.md`). A typed parameter has the type that it declares,
which settles the shape of its argument: a parameter declared a list or a tuple
of numbers binds its argument whole, as the interpreter does, and the argument
must have that type (a list of the declared lane, the same tuple mark, a stated
length where the type states one), so
`Apply(((H: list<real>), (n: integer)) ↦ H[1] + n, L, 5)` is `7` at
`L = [2, 3, 4]`. A list of reals at a list parameter of integers (not of tuples)
is bound whole on its own lane (CE-1483). The interpreter refuses such a list by
its elements (CE-2272), but the static type `list<real>` does not show the
error, so the compiled value is unspecified:
`Apply((H: list<integer>) ↦ H[1], L)` is `2.5` at `L = [2.5, 3, 4]`, also when
the type of `L` admits NaN or an infinity; so is a list of reals at
`list<real<0..1>>`. A parameter declared a scalar takes a scalar of its lane.
The engine type of a scalar argument need not prove the parameter's type: a
value outside it is unspecified in compiled code (user decision 2026-11-19,
CE-1503; "Caveats of compiled code" in `docs/COMPILATION-MODEL.md`), so
`a: real | signed_infinity | nan` binds at `p: real` and a value of the real
lane at `k: integer` keeps its lane (an untyped local, CE-1485), where the
interpreter checks the value at the call. A call of a named function still
declines an argument of another lane. Another argument declines (`L` of no
stated length at a parameter `list<real^3>`, which the interpreter reads whole
with no check; a tuple at a tuple parameter whose type it does not prove; a
complex at `real`), and so does a declared type that is not a scalar, a list or
a tuple of numbers (a union of settled shapes, `real | list<real>`). A parameter
with a default and another count of arguments decline too; `Apply(g, x)` of a
name is the call `g(x)` in the canonical form. `Apply(Derivative(g, n…), a1, …)`
is the application of the function literal that the engine gives for the
derivative at compile time, and `D(f, x, …)` the expression it gives
(`derivativeClosedForm()`; `closedForm()` of `lower.ts`): `D(Abs(x), x)` is
`Sign(x)`, `Apply(Derivative(Sin), x)` is `Cos(x)`. That expression can hold the
derivative of another function (`Apply(Derivative(f, 2), t)` in the derivative
of `F := t ↦ f′(t)/|f′(t)|`) when that derivative has a closed form itself, at
most four levels deep: its application is lowered from that closed form. The
engine computes it with the values of the `vars` names hidden
(`withVarsValuesHidden()`): `D(T·x², x)` with `vars: {T}` is `2T·x` also when
`T` holds 2. That helper hides no value of a constant or of a name whose type is
inferred from its value (`T` assigned and not declared): with such a name in
`vars`, a derivative declines. A variable of a `D` that holds a value, and is
not bound in the walk or a `vars` name, declines (`D(T²·x, T)` with `T = 2`: the
engine reads 2). A `D(f, x)` with no closed form (a derivative head stays in it:
`D(Min(L), x)` of a list) is, on JavaScript, the runtime's numeric derivative:
the region `derivative`, printed as its call
`_SYS.nd((t) => …, 1, 'scalar')(x)`, so the value is its value bit for bit, at
the value of the name `x` outside (`D` binds `x`). Its body is pure, of a real
scalar value; one with an effect (a draw, a write) declines, and so do GLSL and
the interval mode. A read of a `vars` name is not counted (`Builder.changes()`):
it gives the same value at each point of the stencil, so `D(Min(a·x, x²), x)`
with `vars: { a: '_.a' }` compiles (CE-2924); the same holds for `ND` and for
`Apply(Derivative(g, 1), a)` below. The region is `may-fail`, as `integrate`:
`cse` merges it only with an equal visible region, and it moves out of a loop
only as a whole. `ND(f, x)` of a function literal of one parameter is the same
region, the parameter bound at the point: the interpreter's `ND` runs the same
stencil (`stencilDerivativeAt()`).

`PDF(dist, x)` and `CDF(dist, x)` are lowered in the same way, from the closed
form that the application evaluates to at compile time
(`distributionFormInDoubles()` of `library/distributions.ts`, through
`closedForm()` with no bound variable): `PDF(NormalDistribution(m, s), x)` is
the Gaussian in `m`, `s` and `x`, and the support test of a closed form is its
`Which`. That function gives a form only where the closed form is computed in
doubles with no factor outside them, and a hypergeometric distribution declines.
The closed form does not test the parameters: one outside the domain of its
distribution is an error that the static type does not show. An application with
a draw declines: the engine would read the draw once, and the closed form reads
the point more than once. The angular unit does not matter (`closedForm()` with
`anyUnit`): a closed form of a distribution adds no angle to those of its
operands, which the walk converts.

The `PDF` of the Poisson, binomial, negative binomial, chi-square, gamma, beta
and F distributions has no such closed form (`λ^k e^(−λ) / k!` at
`λ = k = 150`). On JavaScript it is a call of a kernel of the runtime, of the
point and the parameters of the constructor (`DISTRIBUTION_KERNELS` of
`lower.ts`, the rows with no head of `operators.ts`, `numerics/densities.ts`):
`PDF(PoissonDistribution(a), k)` is `_SYS.ir.poissonmass(_.k, _.a)`. The kernel
is 0 off the support and `NaN` for a parameter outside the domain. The
parameters are lowered before the point, the order in which the interpreter
evaluates them, so a seeded draw in each has the interpreter's value. A symbol
that holds such a distribution is replaced by its value through `closedForm()`
(`heldDistributionKernel()`), and the application of the constructor is then
lowered as that call. The `bigint` mode declines. On GLSL the row is spelled as
a float port of the kernel (`_gpu_ir_poissonmass` and the helpers
`_gpu_ir_stirlerr`, `_gpu_ir_bd0`, `_gpu_ir_dpois`, `_gpu_ir_dbinom` of
`print-glsl.ts`), and in the interval mode as a kernel of the interval library
(`_IA.poissonMass`, `interval/densities.ts`), which bounds the density over the
box from its shape in each operand. The `CDF` of a gamma or a chi-square
distribution is a call of a kernel in the same way (`gammacdf`, `chisquarecdf`),
on JavaScript only: its closed form `1 - GammaRegularized(α, x/θ)` cancels in
the lower tail. A `PDF` or a `CDF` declines when a name that it reads, itself or
through the values it reaches (`calledNames()`), holds a value that is not pure:
the closed form and the value of the symbol are read at compile time.

For `Apply(Derivative(g, k), a)`, JavaScript can use the same region over `g(t)`
with `k` in place of 1 (CE-1945). The order must be a literal 1, 2 or 3, and `g`
must be a pure user function or function literal of one parameter. The engine
must leave the whole `Derivative(g, k)` unevaluated, as when differentiation
exceeds its size limit. Then `N()` runs the same stencil
(`numericDerivativeOfApply()`). As in any call, free names in the body resolve
where `g` is defined. A partial closed form that still contains
`Derivative(Min, 1, 0)` stays unevaluated in the interpreter and declines. GLSL
and interval mode have no numerical fallback.

`EvaluateAt(f, a)` of a function literal of one parameter is `Apply(f, a)`, and
`EvaluateAt(f, a, b)` is `Apply(f, b) - Apply(f, a)`, on every target; at two
bounds a function with an effect declines (the interpreter applies `f` at `a`
first). A `Limit` compiles only when it is closed (it reads no input, local,
parameter, index or `vars` name, and its body is pure): it is the number that
`N()` gives at compile time, also with a direction. Another `Limit` declines,
and so does every `Limit` in the interval mode: the interpreter computes a
symbolic limit at each point first, which no kernel of the runtime reproduces
(the numeric limit is NaN at a jump near the point: CE-1232). Otherwise the node
declines: with no closed form (`D(f, (x, 2))` has no stencil), under an angular
unit other than radians, when the node or the result has more than `CLOSED_SIZE`
nodes counted on every path, and when the result reads a name that the walk
binds other than as an input and that the node does not read, or that a value
that the node reaches reads: the body of a user function that it calls or names,
an expression that a name of it holds (`foreign()`: `w(t) = a·t²` in
`Sum(Apply(Derivative(w), a), Limits(a, 1, 3))`). An
`Apply(Derivative(g, k…), a…)` of a total order of 3 or more of a body that
`prefersJetDerivative()` selects for forward mode skips symbolic expansion. For
a third derivative, the numerical route first checks that even the first
derivative stays unevaluated. The engine reuses that failed step for higher
orders, as for the 37 nested radicals of `neyret/7kn7eakzkd`. The time of the
engine's differentiation is bounded by its own limit (`MAX_DERIVATIVE_NODES`):
`D(r(x), x, x, x)` of a radical `r` of four levels takes about 4 s, of five
about 10 s, and declines; a function whose body applies its own derivative
declines after about 9 s. There is no forward-mode lowering and no vector
stencil (a body that is a list or a point). On JavaScript, a call through a
parameter can use the function value recorded by `engineArgument()`. The
parameter definition must match the call head. The argument identifies a literal
or a named definition. `capturesOf()` checks what its body reads: its own names,
system bindings, finite real constants verified by `callbackConstant()`, user
functions that it calls, and, for a literal, the locals and parameters of the
code around it, its captures. `Lowering.closures` keeps the captures of each
function value with the value of each one at the call, and `call()` passes them
as arguments after its own, at parameters of no stated type (`passedCaptures()`,
`withCaptures()`): in the call that receives the function value, in the call of
the function itself, and in each call that passes it on. So the lane key holds
their types, and the printed code has no function value. The literals of a call
are lowered after its other arguments, which can write a captured name. A
literal is first lowered for calls only. When it reaches a function of the host,
`NeedsHostFunctions` lowers the program again with each such literal also given
to the engine, with the checks of `hostArgument()`. The argument index
(`IRType.engine`) is part of the caller's lane key. `callbackTypes()` gives the
type that each argument of the call is checked against: the narrower of the one
that the parameter states and the one that the literal states. The literal keys
the callback body, with these types when the parameter narrows them
(`typedKeys`). A result annotation declines. A named function whose signature is
inferred, and that reads only its own names, constants and other functions, is
called as its literal. `namedCall()` rewrites a call of any other named
function, of the library too, as a direct call of it. For a unary `Map` over
numbers, `resolveCallback()` uses the same identity check on the function
parameter. Lower the list in the caller and the pure callback in an isolated
frame.

A local function of a block (`localFunction()`) is bound by `bindHelper()` to
the index of its literal. `resolveCallback()` lowers a call of it as a call of
the literal, and `helperArgument()` passes it on. Both read its captures at that
place (`helperCaptures()`), with the frames inside the declaring block put
aside, so that a name is the one of that block. `readsLate()` makes `call()`
lower such an argument after the others, as a literal. `facts()` gives a call of
it, and the name as an operand, the reads and writes of its literal, and
excludes it and its parents from reuse. For a join of comprehensions of local
calls, `localCallSource()` allows a tentative lowering as rows. The IR must
still prove that every operand supplies numeric rows.

In a raw nominal record argument, a function field carries the index of a pure
literal in `IRType.engine` (`closedLiteral()`). The same `callbackConstant()`
check applies to the constants it reads. The specialization key and
`sameFields()` distinguish those indices even though the run-time slot is
`nothing`. `Apply` evaluates its operands in the caller and lowers the selected
body in an isolated frame, including when it maps over a list.

A parameter that holds a literal can also be the value of a field
(`fieldFunction()`), as in a constructor function. `withFunctions()` makes the
records of a list literal one type: a field whose functions differ has the lane
`integer`, holds the index `engine` of its function, and lists the possible ones
in `IRType.functions`. `applyCall()` reads that index and emits nested branches,
each the `Apply` of one literal. The arguments are lowered in each arm, and one
arm runs. `records.field()` declines any other read of such a field.
`functionFieldRefusal()` runs after the passes and refuses a program that gives
such a record to the host or to an operator that does not only read it.

The usual user call lowering evaluates operands in order and gives the callback
a fresh frame. A recursive call that bypasses lane selection must still pass the
same function value. A name of a library operator of a row in the place of a
literal of a `Map`, a `Filter` or the root is the literal
`(p1, …, pn) ↦ Op(p1, …, pn)`, as the interpreter applies it
(`operatorLiteral()`): at the arity of its row, or for a variadic row the number
of lists of the `Map`, 1 for a `Filter` and 2 for the root (the combiner of the
`Reduce` of the engine: `Reduce(L, Max, 0)` compiles `Max` as
`Math.max(a0, a1)`). A unary collection callback with a dedicated lowering uses
the same literal when its arity permits one argument (`unaryCollection()`). For
example, `Map(Length, g)` counts each row and `Sort(g, Length)` uses its length
as a key. Boxing a library callback by name must still resolve to the definition
on the original symbol. A name of a user function whose literal has as many
parameters as the `Map` has lists (1 for a `Filter`, a `Count`, `Any`, `All` and
a sort key, 2 for a comparator of `Sort`), or more whose parameters after the
`n`th have a default value in the literal, is the literal
`(p1, …, pn) ↦ f(p1, …, pn)`, the call that the interpreter makes, which the
canonical form completes with the defaults, when that call resolves to the same
definition (`operatorLiteral()`); of another arity, at the root, as the combiner
of a `Reduce`, a shadowed name and a `chain` row (`Less`) decline as before. On
JavaScript, `membership()` lowers a small literal set to equalities and an
interval to endpoint comparisons. The numeric search proof prevents rounding
from changing the selected positions. A scalar numeric topic returns the test. A
list uses the ordinary filter region. A uniform data dictionary uses
`records.at` for each string key. The `filters` pass can forward a kept
`text.elem` into a second `text.elem` because the first read already conditioned
the string. This lets a filter, price lookup and sum share a loop. A field
projection reads known fields and builds the requested layout with
`dictionaryOf`.

For a literal tuple or dictionary of supported list functions, `pipeBranches()`
lowers the topic once. Each branch reads the same list value through the
ordinary reductions and accessors. The `fuseLoops` pass can then combine
reductions. For example, in `xs[_ > 0] |> (min, mean, max)`, the extrema share a
test for an empty list. When only the results need that test, `filters` moves it
after the loop that counts the elements kept. The loop needs no filtered list.

For an explicit first slot in a text transformation, `pipeCall()` checks the row
for a string input and output, requires literal trailing operands and verifies
the completed library call in the current scope. The topic occurs once, in its
original position.

For a single function, `Pipe(x, f)` is the call that the interpreter evaluates
(`pipeStep()` of `library/core.ts`), lowered in its place: of a canonical
function literal of one parameter (also Epsil's shorthand `x |> _ + 1`) or of a
name (`x |> Sin`, a user function), the call that the static types select
(`pipeFunctionCall()`; of a union, the call that every member selects):
`Filter(x, f)` or `Map(f, x)` when `x` is a list and `f` takes one of its
elements (`L |> _ > 2`, `L |> _ + 1`), and otherwise `Apply(f, x)` or `f(x)`,
which maps over a list as above; it declines when the static types do not select
one (a piped value typed `list<any>`); of a call that takes the topic as an
implicit argument (`L |> Take(2)`, `L |> Map(g)`) the completed call of
`pipeStageAsCall()`. A chain `Pipe(Pipe(x, f), g)` lowers the inner pipe as the
topic. JavaScript also completes `Map(f, _)` for a unary literal without another
placeholder (CE-3256). Other free slots decline. A list argument of a call of a
function at a parameter where the call is lowered as a map (`listMapsAt()`,
above) is mapped (`mapOver()`): the arguments are lowered once, in order, then a
build over the length of the lists (on GLSL the list of its elements, as `Map`)
calls the function with the element of each list at the index and with each
scalar argument, so a draw in an argument runs once and a draw in the body once
per element, in order: `h(x, List(2, 4, 8, 16))`, `Sum(f(L))`. The function is
defined with its scalar parameters, so a call with a list and a call with a
scalar, in either order, and calls with lists of two lengths call one function.
The lists must be flat and have one length: equal stated lengths, or one
run-time length value (`h(D, D)`); lists of two stated lengths (the interpreter
gives `incompatible-dimensions`) decline. On JavaScript, outside the bigint and
interval modes, lengths that are not proved equal (`h(D, G)`, `h(V, D)` of
`V: list<real^3>`) are compared once before the build (`agreedLength()`,
"Lists"), a `RangeError` where they differ; elsewhere they decline. So do a
nested list (the interpreter maps to the leaves), a list of points at a scalar
parameter, a function whose result is not a scalar or a point (a list of lists),
and a list argument of a recursive call. An argument of such a call whose static
type at the call settles no shape (`unknown`), beside a flat list that the call
maps over, declines with `unsettled-shape`: the interpreter zips it with the
list when it is a list and binds it whole otherwise. An occurrence that the
engine narrows at the call (`t` at a `real` slot) is read by its narrowed type:
a list passed to an untyped parameter of a function literal is a value outside
the type that the body implies, and the result is unspecified
(`docs/COMPILATION-MODEL.md`, "Fail closed"). A result that is a point makes the
call a list of points: with `f := (p: tuple<number, number>) ↦ (p[1] + 1, p[2])`
declared `(tuple<number, number>) -> tuple<number, number>`, `f(P)` is
`[(2, 2), (4, 4)]` at `P = [(1, 2), (3, 4)]`, and so is a flat list mapped at a
scalar parameter (`f((1, 2), L)` of
`f := (p: tuple<real, real>, t: real) ↦ (p[1] + t, p[2])`). On GLSL a list of
points of a constant length is written out (a `PointList` or a literal `List` of
points, "Tuples"): `f` of it compiles when the result of `f` is a scalar, and a
list of points as the result declines. A tuple argument for a scalar parameter
declines (a tuple is atomic). A declared result `complex` of a real body is the
body converted to the complex lane. A declared result `color` takes a body on
the colour lane of any space, and a parameter `color` holds the colour of its
argument, one function per space ("The colour lane").

A parameter declared a list of reals or integers
(`(list<integer>, integer) -> integer`) is a list: of a stated length, which the
argument must have, or of a run-time length, a hidden integer parameter before
it that each call passes (the length of the argument), as the root function
literal does: `f(D) + f([1, 2])` calls one function with lengths `D.length`
and 2. A parameter declared a tuple of reals or integers
(`(tuple<real, real>) -> real`) is the list of its elements, marked a tuple, and
takes a tuple argument only (`pf(P)`, `pf(Tuple(x, Sin(x)))`). A parameter
declared a list of such tuples (`(list<tuple<real, real>>) -> real`) is a list
of points, of a stated or a run-time length as above, and takes a list of points
only; a parameter of no declared type, or of a type that is not a scalar, whose
argument at the first call is a list of points is one, of a run-time length on
JavaScript (`g(L) := Sum(PointX(L))`). A tuple argument for a list parameter, a
list of lists, of booleans or of complex numbers decline, and so does an input
of the compilation that is a list of points read in a body (lambda lifting takes
a list of rank 1 only). On GLSL a parameter of stated length is a vector of 2 to
4 elements (`vec3 B`) or an array parameter (`float B[5]`), or a `sampler2D`
when its argument is a list in storage. For a function with a list parameter of
no stated length, on a target without run-time lengths (`runtimeLengths` of
`capabilities.ts`, false on GLSL), the arguments of the first call are lowered
before the function (any other function is defined before its arguments are
lowered): the parameter takes the stated length of its argument there
(`c(H_1, x)` with `H_1: list<integer^90001>` defines `c` with `H` of 90001
elements), and a later call whose argument has another length declines, naming
the function and the parameter (one function per binding, not one per length).
An argument of a run-time length leaves the parameter of a run-time length,
which declines with the target's rule. A recursive call uses the parameter types
of the function being defined. For such a function the IR out of the lowering
differs between the targets.

A nonrecursive function can return a rank-two list of reals or integers with a
fixed width (#638). The body must match every stated dimension and have no tuple
mark. Only the row count can be a run-time length.

A result declared a list of reals, integers or booleans (`list<integer>`,
`list<real^3>`) has the type of the body, a list of rank 1 of a sub-lane of the
declared one, and is not a tuple; a result declared a tuple of reals, integers
or booleans (`(real) -> tuple<real, real>`, a point) has a tuple body of a
sub-lane, and the result of a call is a tuple; a result declared a list of such
tuples (`(…) -> list<tuple<real, real>>`) has a body that is a list of points of
that tuple length, and the result of a call is a list of points (JavaScript). A
local declared a list of tuples (`Declare(out, 'list<tuple<…>>', [])`, which a
`Loop` grows) declines, as does a write to a list local other than in place
("Lists"). A body of another lane (`tuple<integer, integer>` of a real body), a
tuple body for a list result or the reverse, and complex elements
(`tuple<complex, complex>`) decline. In the mode `complex`, a list whose
elements are declared `number` (`list<number>`, `list<tuple<number, number>>`)
is first taken as a list of reals. When that lowering declines, `define()`
throws `SettleResult` and the program is lowered again with the elements on the
complex lane, against which the body is checked (CE-5504). An inferred point or
list of points can take the complex lane of its body in this mode. The inferred
dimensions still apply, and no recursive call can have assumed a different lane
(CE-5540). A declared positional numeric tuple can take the complex lane on
JavaScript when each coordinate fits its declared type. `tupleProofs` supplies
the original real or integer type of a widened coordinate. Without that proof
the check uses `complex`.

A run-time length of the result is a value of the body: the call has two
results, the length and then the list, and the JavaScript code reads the length
of the returned array (`.length`); the function returns one value, as any other.
The verifier checks that the type of the list result names the length result of
the same call. During JavaScript lowering, `forwardedLengths` records a separate
equality when the completed body returns the length of a parameter. At each call
the source is the actual length argument or its already established source. A
nested call can also establish a constant. Only the fixed dimensions in the
function result check use this evidence. The IR still names the call's own
length output. A result that can be a parameter (`same(L) := L`) is the
parameter. A recursive call (made while the body is lowered, also through
another function on a cycle of calls) of a function with such a result has the
type of the signature, which settles its shape (R1): the stated lane and length,
a tuple mark for a point or a list of points, and for a run-time length a length
result, as any call; the body is then checked against the signature as above,
and the result of the function is on the stated lane (an integer body of
`list<real>`). Where the signature states no length and the body has a constant
one, at least 1, `define()` throws `SettleResult` and `lowerWide()` lowers the
program again with that length as the stated one (`SettledResults`, by binding
and `laneKey()`; CE-3054): the check of the body against it proves the length by
induction on the calls. With `p: (number) -> list<real>`,
`p(n) := Which(n = 0, [1, 2], True, [p(n − 1)[2], p(n − 1)[1]])` is a function
of a result of length 2. The constant length 0, and a program past 16 such
lowerings, decline ("a body of F of a constant length, where its recursive call
takes a list of a run-time length"). An attempt at one form of a node
(`trial()`, the steps of a `Reduce`) rethrows `SettleResult`, as it does
`WidenList` (`LowerAgain`). The signature is the binding's, declared or inferred
by the engine: with no declaration,
`rf(u) := Which(u = N − 1, [u], True, Join([u], rf(u + 1)))` is typed
`(u: unknown) -> list<number>`, a list of reals, and `rf(0)` is `[0, 1, 2, 3]`
at N = 4; so is `F(k, p) := Which(k = 0, p, True, F(k − 1, p) + (1, 0))` of
`(real, tuple<real, real>) -> tuple<real, real>`, `[4, 2]` for `F(3, (1, 2))`.
The arms of a `Which` in such a body follow the rule of the arms ("Lists"): a
list of points and a list of another length in the two arms decline ("arms of
two types"), and so do lists of two lengths on GLSL (which has no recursion
either) and in the interval mode. Declined: a recursive call of a function whose
list or tuple result has elements of no stated type (`tuple<unknown, unknown>`,
`list<unknown>`: its type is the body's), a list of lists, and on GLSL a result
of a run-time length; one of a stated length is a `vecN` or a `float[n]`
(`vec2 _fn_ir_u0_pt(float v0)`).

A scalar parameter of no stated type, or of type `unknown` or `number`, takes
the lane of its argument, not always `real` (CE-1476): a call whose argument
there is complex calls a function of a complex parameter, any other call a
function of a real parameter (an integer argument is widened), so a binding is
lowered once per lane of such parameters (`laneKey()`), in `mode: 'complex'` on
every target that has the complex lane; the strict mode (the default) declines a
complex argument there (a `LaneMismatch`, `compile-mode-strict.test.ts`). With
`f(w) := w^2`, `Arg(f(x + i·y)) + f(x)` calls `f` of a complex `w` and `f` of a
real `w`; the arguments of each call of such a function are lowered before the
function is chosen. A real call keeps the value of the real lane: `Sqrt(w)` at
`w = -1` is `i` in `mode: 'complex'` and NaN in the default mode, as `Sqrt(x)`
is. A parameter declared `real` (or `integer`) declines a complex argument. A
recursive call of another lane calls the function of that lane, which, for a
function with no declared result (a real result, above), declines with its
complex body. A parameter declared a list of integers (not of tuples) takes a
list of reals on the real lane (CE-1483), as an `Apply` of a literal does above:
the interpreter refuses the list by its elements (CE-2272), and the compiled
value is unspecified because the static type does not show the error; a
parameter of an IR function has the lane of its argument, so the function of a
list of reals, its parameter on the real lane, is another version of the binding
(`laneKey()`; the `bigint` mode declines a list of reals), and the arguments of
each call of a function with such a parameter are lowered before the function is
chosen. With `function g(H: list<integer>) -> real { H[1] }`, `g(L)` of
`L: list<real>` and `f(n) = g([n, 1])` at n = 2.5 are `2.5`; `g(L) + g(M)` with
`M: list<integer>` calls two functions. A declared result `integer` declines a
real body ("a body of g that is not integer"). A result `integer` or
`list<integer>` that the engine inferred
(`function g(H: list<integer>) { H[1] }` is typed `(list<integer>) -> integer`)
takes the real lane of a real body (CE-3032), so `g(L)` of `L: list<real>`
compiles. The usual source of such a body is the absent value of an `If` with no
else, of a `Which` with no `True` clause or of a `Max` of a list, which the
engine types as an implicit marker and compiled code gives as NaN:
`S(u) := If(u < 1, 1)` has a real result. A recursive call that took the integer
result keeps the decline, and a recursive call that returns to the lane that
called it declines as above.

The pass `inline` (`passes.ts`, before `cse` and `invariants`) replaces a call
in the body of a `loop`, a `build` or a `filter` with a copy of the callee's
lowered body, so that the passes see the calls it makes; where sums and short
lists are written out (JavaScript, the interval and bigint modes included, not
the complex mode) also a call of a function that its caller calls twice or more
(the pass option `inline`, `'loop'` or `'repeated'`, set in `sliceProgram()`),
and a call whose result is a list of a constant length of at most 16 elements
(the pass option `unrollBuilds`; "Lists", the short lists), under the conditions
below and the budget of the rule `'repeated'`. The rule `'repeated'` does not
copy a function that calls a function twice or more (in the current round of the
passes or an earlier one, `budget.grown`): its callee is copied into it, and its
callers call it, so a chain of functions each calling the next several times
grows with the call counts, not their product; other call graphs (a function
reached by single calls along two paths) are bounded only by `INLINE_BUDGET`.
With `f(a) := Sin(a)`, `g(b) := f(b) + … + f(b + 4)` and
`h(c) := g(c) + … + g(c + 4)`, `h(x)` holds a call of `g` at each term and `g`
the 5 copies of `f`, where copies of `g` were 21 `Math.sin(` sites (CE-1475). A
sum written out takes its calls out of the loop that the rule `'loop'` copies:
with that rule `showcase/voronoi-diagram` #0 of Tycho's corpus is a call of
`n(x, y, k)` at each term, 6.8 times slower than its loop (38 µs a call against
5.6), and 4.4 µs with the rule `'repeated'`. In Tycho's `voronoi-diagram`,
`n(x, y, k)` is called at each pass of the loops of `Z`, `v`, `u` and `H`, and
its copy leaves a call `F(x, y)` of no index, which `invariants` moves before
the loop (from about 40 µs a call to about 6). The callee qualifies when it is
not effectful and not on a cycle of calls (nor, by the rule `'repeated'`, its
caller, whose `if` runs one arm in the interval mode, a rule kept on
JavaScript), its body holds no `loop` and no region instruction (a function that
loops stays a call, which `invariants` can move), it has at most `INLINE_SIZE`
instructions, nested regions included, and one result of the lane of the call's
result, each list argument has the lane of its parameter, and, when an argument
is a constant, neither its body nor the body of a function that it calls holds
an `At` (a constant index out of range declines on GLSL, where the call gives
NaN: `la(A, 5)` of `la := Function(At(L, j), L, j)` and `A: list<real^3>`, and
`nx(A, 4)` of `nx := Function(la(L, j + 1), L, j)`). A scalar integer argument
of a real parameter is admitted: each operation of the copy is the one the
callee selected (`Mod` of a real parameter stays the real `mod` on GLSL), and
reads the integer as its call did. The copy is made after the lowering, so it
has the callee's signatures, the types of its lifted inputs and its effect; each
value of the copy is new, of the type of the original with its lengths renamed,
and each parameter reads its argument. A call that the copy holds is copied in
turn when it qualifies (it is in the loop of the call it replaces); a result
that is a parameter is the argument, and a call stays when that argument has
another lane than the call's result (`id(k)` of an integer index for a real
`id`, whose value a build would read as an integer). The copies grow the program
by at most `INLINE_BUDGET` instructions, 1,000 by the rule `'loop'` and 4,000 by
the rule `'repeated'` (where the sums written out multiply the sites: a function
read at the 16 terms of each of four sums makes copies of about 1,900
instructions before the other passes shrink them); past it, calls stay, so a
chain of functions each calling the previous three times in a loop stops there.
The growth is the size of the program before the pass, in each round, less its
size when the passes started, so a copy that the other passes shrink gives back
its instructions: a copy of `p(k)` of Tycho's `voronoi-diagram` with a constant
`k` folds its square root and one cosine. In one round the copies are at most
the budget that is left. Counted at their size before the fold, the copies of
`F`, `Z`, `u`, `v` and `B` spent the budget, and `H`, reached last, kept 16
calls of `n`, each of which computed `F(x, y)` again, twice the sines and
cosines of the same document with `n` written out (CE-1724). A copied call of a
function that runs a `Loop` can be moved out of the loop by `invariants`, so a
program that threw `iteration-limit-exceeded` can give its value ("Effects" says
it for a direct call): `hh := Function(k·LL(p), p, k)`, whose `LL` runs a `Loop`
of 100 passes (`s := s + p·i`), gives 9090 for `Sum(hh(x, k), Limits(k, 1, 3))`
at x = 0.3 under a budget of 150, where it threw. After the passes, a function
that no call reaches from the entry (its calls were copied, or removed with a
value that nothing reads) leaves the program and is not printed, also when the
pass is off; `symbolDeps` still names it (`captures`).

A statement `DefineFunction(f, Function(…))` of the compiled program (Epsil's
`f(x) = x^2 + 1` at the top level of a `Program`) writes nothing: its canonical
form installed the clause, and a call of `f` is a call of the user function of
that binding (CE-1443). The statement declines when a call of `f` in the program
binds another literal (a second clause, a function of several clauses), and in a
nested block, where the function is a local whose value the statement writes. A
program whose last statement is a definition is `Nothing` and declines.

A function `g` written before `f` can call `f` (CE-4079). The literal in the
statement of `g` keeps that call with no definition, but no code is made from
it: a call of `g` compiles the literal that the engine installed, which it bound
again when `f` was defined. The check of the statement of `f` compares such a
call with the installed `f`. A statement with attributes declines, unless its
only attribute is the description that a documentation comment gives
(`isPlainDefinition()`).

A variable that a `Declare` of the root `Program` makes and that the body of `f`
reads is an input of the function of `f` (`capture()`), as a free name is. At a
call in the program, `programVariable()` of `lower.ts` gives the value of its
local (CE-3754), found by the definition that the body reads, in the frame that
`noteProgramVariables()` recorded. `facts()` does not count the names that a
body reads, so equal calls share one value and no loop carries the variable for
them: a variable with a second write (`writtenOnce()`) declines.

## Match, x is T and N

`lower-match.ts`. None of them emits a test of a type at run time
(`docs/COMPILATION-MODEL.md`, "Shapes are settled at compile time"), except
`x is T` of a name that holds a sum value ("Sum values").

- `N(x)` and `N(x, p)` of a number (an integer, a rational, a real or a
  complex), a string or a boolean is `x`. `p`, when given, is a literal integer
  of at least 15: the interpreter rounds to `p` digits, and `N(1/3, 15)` is
  `0.333333333333333`, 1e-15 from the double. On JavaScript an integer parameter
  can carry this proof from a literal argument. A call with insufficient
  precision revokes the proof before use or declines after use. This also checks
  a recursive call encountered before the `N`. When a union includes a numeric
  arm, JavaScript can also use the lowered operand if it proves a present,
  non-opaque integer or real scalar or array. For example, `h * f(h)` can
  broadcast, but a known callback and scalar argument can settle the product to
  one number (CE-3375). The same value passes through the usual shape check and
  becomes the result of `N`. For `list<number>` the IR must prove a single list
  dimension, no tuple mark and present, non-opaque real or integer elements. A
  matrix with a generic numeric element type can likewise prove a rank-two list
  of real or integer cells in the IR (`N(IdentityMatrix(n))`). On JavaScript,
  `N` of a list or a tuple of real numbers, or of lists and tuples of them (a
  list of points, a pair of points, `N(((-2, -2), (t, 2)), 15)`; CE-2088), is
  `x` too, and so is `N` of a dictionary literal of such values (below,
  "Records"). Another precision, another operand (`N([t, "a"])`), a number in
  the interval mode (the enclosure of `x` need not hold the rounded number) and
  the `bigint` mode decline.
- `MatchesType(x, T)` (`x is T`) is the constant `True` when the static type of
  `x` is a subtype of `T`, `False` when the two types do not overlap
  (`x is string` of `x: real`); otherwise it declines (`x is integer` of
  `x: real`). The subject is held raw: its type is the type of its canonical
  form in the innermost local scope of the walk (`Lowering.scopes`: a `Block`,
  the function literal whose body is lowered, the root literal), and it is
  lowered only for its effect. A local of a block is read by the type of its
  value; a capture of a case is `unknown`, also when it has the name of a
  parameter.
- `Element(x, S)` of a number set that `domainToType()` maps to a type
  (`Integers`, `RationalNumbers`, `RealNumbers`, `ComplexNumbers`,
  `ImaginaryNumbers`, `Numbers` and the extended sets) is decided as
  `MatchesType(x, T)` of that type (CE-1738): `n ∈ ℤ` of `n: integer` is `True`,
  `x ∈ iℝ` of `x: real` is `False`. The interpreter maps the set to the same
  type. A subject typed `nothing`, and a type that does not decide (`x ∈ ℤ` of
  `x: real`) go to the list operators, which decline for a set. Another set
  (`NonNegativeIntegers`) is not decided. `NotElement(x, S)` is the negation of
  the same constant; when it is not decided, it declines.
- `Match(subject, case…)`: the subject is lowered once. A case of a string or a
  real number constant (`== "rect"`, `== 3`) is a clause of a `Which` on the
  subject, compared by `Equal` (exactly: the interpreter compares a number that
  is not an integer with a tolerance, a known limitation of
  `docs/COMPILATION-MODEL.md`); it is decided at compile time when the subject
  is a constant (a `bigint` constant is compared by `Equal`), and not taken when
  the subject has another kind (a number against a string). Ordinary JavaScript
  combines the comparisons of an unguarded `Alternatives` of strings or exact
  safe integers with `Or`. All alternatives share the same case body. `_` takes
  every value. A `Tuple` pattern of distinct names is taken when the subject is
  a tuple of its length, and binds each name to the element at its position; it
  is not taken by a scalar or a tuple of another length, and declines on a list.
  The cases after one that takes every value are not read, so with a constant
  subject one case remains and the shapes of the others do not count
  (`match "rect" { == "circ" => [1, 2]; == "rect" => t }` is `t`). Each body is
  the body of the function literal of its case (`buildCaseClosure()`), made
  canonical in the innermost local scope of the walk and lowered in the scope of
  that literal, as the interpreter runs it. JavaScript lowers a pure boolean
  guard on a numeric binding or tuple pattern in the preceding false branch with
  the same captures as the body (CE-3260). A literal tuple can supply positional
  fields, including two points. On JavaScript a numeric binding can also end the
  match without a guard. For constructors in a literal tuple,
  `constructorMatch()` tracks the remaining tags separately at each position.
  Only an unguarded test of one constructor with no further tests removes a tag
  on failure. A nominal tuple supplies its fields in declaration order. Its
  declared real fields give the case closure the types needed to construct
  another real tuple from their products and sums. Other guards, a `Pin`, a
  list, a range, a `Match` with no case that takes every value, and cases whose
  results have two shapes (`arms of two types`) decline. A string compiles on
  JavaScript only.
- The engine types a `Match` as the join of the types of its case bodies, which
  are raw: a body that is not a literal makes the `Match` `unknown`, and so does
  the lack of a case that takes every value (a wildcard with no guard), since
  the value is then `Error("match-no-case", …)` when no case is taken. A user
  function whose result is inferred from such a body has the result `unknown`,
  and takes its result from the lowered body, as a result of no stated type. A
  declared result (`function f(s: string) -> boolean { match s { … } }`, the
  body `Typed(…, "boolean")`; a signature that the host declares) is kept, and a
  body that contradicts it declines.

## Immutable recursive values

The JavaScript `held` lane keeps a CE alias T folded. Shape `[]` carries a
single opaque T (a leaf or a list of children), and shape `[n]` carries a stack
of n such values. `IRType.proven` records T or list<T>. The length belongs to
the outer stack alone. `heldCell()` recovers the same reference through changes
of shape. Substitution, joining and common subexpression elimination distinguish
aliases by identity, including for two empty seeds.

A tuple or dictionary field can hold a single present T. `initializer()` admits
that value at the field itself, as at an inferred local. A pair of trees uses
two record fields even when the aliases match. A field read and `looseRecord()`
retain `proven` for the held lane because it identifies the alias.
`sameFields()` checks this identity and presence when joining records or
replacing a fold accumulator. No constructor or read walks the tree.

`reduceBy()` introduces this representation for a fold from an empty list whose
accumulator parameter declares an unsized list of an alias. The CE subtype
relation must prove both that the seed fits the parameter and that the parameter
fits the alias. The latter allows a prefix to be one child. The CE type system
owns alias validity. No IR pass walks the alias graph.

The `held-list` expectation follows the same paths as flat list context. Each
nested constructor has to prove each child independently, even if CE widened the
type of the whole literal. `fitsHeldCell()` accepts present values of the same
alias, their stacks and safe integer constants whose singleton types fit.
Lowering and verification use the same rule. A read that can miss carries
`mayMiss` until discharged by `AssertPresent`. The fold step must return a stack
with the original alias.

The outer stack supports slicing, joining and selecting an element. A selected
element can be returned or stored as one child. Directly splicing it declines
because its width is unknown. A tuple, arithmetic on a child or a recursive host
input also declines. Ordinary arrays, builds and counted loops implement both
examples in section 16 of the #638 plan. Updates normally copy the stack so an
earlier stack can escape as a child.

A present T can also bind an immutable local. For `root is list`, `treeCell()`
checks one unfolding of the validated alias, requiring the same child reference
and the CE subtype proofs list<T> ≤ T ≤ integer | list<T>. The test uses
`sum.is.list`. In the list arm, `narrowed()` emits `tree.length` and
`sum.take.list` to view the array as a stack of that length. The verifier ties
the length and the view to the same root. Selecting a child recovers T with the
usual presence obligation. The other arm keeps T folded and the binding is
restored on leaving the arm.

`signatureTypes()` gives a named function's tree parameter or result the scalar
`held` type with its declared alias. This type is available before lowering the
body, including at a self-call. Arguments and results use the child context of a
fold through `Typed`, `Block` and `If`. The usual `isSubType()` checks enforce
presence, rank zero and alias identity. Where the context expects a single T,
`tree.fold` takes a stack or a constant leaf proven by `fitsHeldCell()` and
gives it the scalar type T. Each conditional arm does this before the join. A
concatenation keeps its operands as stacks until it has built the whole list.
The operation emits the operand unchanged. CSE distinguishes the target aliases
even when both take the same constant leaf. A call needs no length parameter or
walk of the tree.

## Fixed prefix updates

On JavaScript, `prefixPlan()` matches the final builds of `joined()` after the
passes have shared values and moved invariant computations. A loop carries a
length and a flat numeric list or stack of held values. Each path must end in a
two-part join of a short literal (1 to 16 items) and the old accumulator,
optionally after a chain of `Rest` or fixed nonnegative `Drop` operations. The
cap bounds emitted push arguments. The proof checks the index and count of each
build it removes. Each removed slice must be local to the path and have exactly
one use.

Only the tail and one-based element reads may use the old list. The count of
these reads must equal the IR use count, including yields. For instance,
`Join([s], s)` would make the list its own child. The extra use rules out the
optimization for the whole loop.

The printer copies the seed into a private array in reverse order, even when two
loops share it. Negating an index reads from the opposite end with the same
absence semantics. Each prefix is already materialized when the update removes
cells and pushes the new items in reverse order. A final reversal restores list
order. The immutable IR and its length computations remain unchanged.

## Appends in a loop

On JavaScript, `appendPlan()` (`append.ts`) lets a list that a loop makes longer
keep one array. The final build of `joined()` for `out = [...out, v]` is
`j < n ? out[j] : tail(j)`, which copies `out` at each pass. The printer writes
a push in its place when nothing can see the old list after it.

An IR list never changes, so another name of it is the same value. The owners
are the values that have the array in turn: the carried parameter, then the
result of each append, `if` and inner loop on the way to the value of the next
pass. A walk of the body in the order of the printed code keeps the current
owner and refuses the whole plan for:

- a read of an owner that is not the current one (the old list after an append);
- a use that can keep a reference to the array: a list, a record, a yield that
  is not the carried one, the start of a loop that does not append to it, an
  effectful operation or call, a result that is not a scalar or an element;
- a pass that ends with another list (`out = []`, an exchange of two lists).

The elements added are computed while the array grows, so they may read the old
list only at an index from 0 (`elem`). `At` counts from the end, and a length
changes: `reads` names each such read, so that the printer does not write it at
a use that comes after the append.

The loop does not own its first list unless it is an allocation of the same
region that only the loop reads. Otherwise the first append copies it, at run
time, so a loop that appends nothing copies nothing. An inner loop on the way
shares the array of the outer one and makes no copy.

In the `bigint` mode (`append` of `JS_BIGINT`) the lengths are `bigint` values.
The loop of the elements added from a list of a run-time length counts with the
number `k_i` from `Number(n)`, and the printer declares the index where the tail
reads it (`count()`), as in a build. The mode spells no `prefix` ("Fixed prefix
updates"): such a loop copies the list at each pass.

## Recursions that build a list

On JavaScript, the pass `list recursion` (`list-recursion.ts`) lowers a function
that builds a list one part at a time to a loop (CE-5504):

```
F(n) = if (n = D − 1) [p(n)] else [...p(n), ...F(n + 1)]
```

The recursion uses one stack frame and one copy of the list for each part. The
loop carries the arguments of the next call and the list made so far, and each
append is a push ("Appends in a loop"). The pass runs before the others, on the
form that `joined()` (`lower-lists.ts`) gives. The body is a conditional, nested
or not, and each arm is a list with no call of the function, or a part followed
by the result of one call that nothing else reads. An argument that a call
changes is a number, a boolean or a point. A list that each call passes on is
read as it is. A body with an effect (a random draw), and a function of another
form, stay recursive.

A recursion that never reaches its last call throws a `RangeError` after 2^20
calls (`recursion.next`), where the recursive form throws when the stack is
full.

## Grouping a variable number of children

For a stack of held values, `Join([Take(s,d)], Drop(s,d))` builds a single child
and keeps the rest. The printer requires both slices to use the same stack and
the same signed count. It checks their clipped lengths, opposite start
conditions and exact index expressions. Each slice must be local to the arm with
one use. Other arms may push without dropping cells. A different count, a
separate element read or a fixed nonzero drop in another arm keeps the whole
loop immutable.

The live stack occupies the last n cells in a reversed private array. The Take
build still allocates a fresh child, in logical order, and checks the deadline
between blocks. Starting at zero, each read pops a cell. This includes a
negative count large enough to take the whole stack. For a partial negative
count the build reads the low end of the live cells. Reducing the logical length
then excludes those cells without shifting the rest. In both cases the printer
omits the Drop build.

When discarded cells outnumber live ones, the next push copies the live suffix
once. This bounds storage and spreads the cost of copying over the discarded
cells. The printer also compacts before a push would exceed the array limit. A
final reversal and truncation expose only the live cells.

## Declared sums

`lower-variants.ts` reads the scoped declaration and its current members. The
`variant` lane records the owner's registry key, concrete scalar type arguments
and possible constructor names. A zero-parameter member such as `leaf` of
`avl<T>` can join a concrete instance. A recursive field refers to a family by
key and expands only when a pattern needs it. Constructor instructions are
scalar `list` instructions carrying the layout and operand types. A list of
variants has a length of its own. The CSE key distinguishes constructors even
for identical operands.

For an unsized `list<node>` result, `signatureTypes()` retains the scoped
element type in `UserFunction.declared`. A recursive call can then use the
existing length and list results. The body still checks the element type against
the declaration. A conditional joins the possible tags independently of the two
lengths. `Builder.emptyListOf()` supplies a typed empty list from the other
branch or the local's element type.

For a mutable scalar variant, `Binding.sum` holds the declared family or the
single inferred tag without the constructor layout. `assign()` checks each whole
replacement against that type. An `if` joins the tags that reach it. A loop
parameter uses the binding type from the first pass, so a match in the body
cannot specialize to the initial constructor. Ordinary scalar unions still
decline as loop variables.

`equalsEmptyVariant()` uses a tag test followed by a length read for a tagged
constructor with one empty list field. The verifier checks that the tag test
dominates the read, just as for a pattern.

`constructorMatch()` builds an ordered chain of conditions. Each conjunction
short-circuits and has one continuation on failure. The verifier follows
successful constructor tests and exclusions through branches, identifying a
nested field by its path from the subject. Projections stay in their branches. A
field of variable length reads its own length on that path. An indexed read can
miss, so the match requires evidence of presence. The absence marker is
`undefined`. A nullary variant can use `null`.

A pattern can read a scalar field declared `number` as real when every value
comes from the compiled program. `constructVariant` checks each operand. After
lowering the entire entry, `checkFields` rejects this projection if the program
has any entry parameters or host calls.

`readVariantField()` resolves the source name in each reachable raw declaration
before comparing storage keys. A positional key cannot prove a source name.
`variant.common` carries the receiver type at the proof, the shared key and the
joined scalar or list element type. The verifier requires the receiver to remain
a subtype of that proof after a pass and checks the key and result.
`variant.commonLength` names the same receiver path and key as its list. Both
operations use the lowered receiver and need no discriminator.

The stored entry plan marks inputs and results containing variants. The result
flag bypasses complex normalization, including inside tuples. See
[Sums and objects](../../../../docs/COMPILATION-MODEL.md#sums-and-objects) for
the public layout.

## Sum values

A value whose type is known only when the code runs (CE-2563; the contract is in
`docs/COMPILATION-MODEL.md`, "A value of a type known only when the code runs").
JavaScript only, not in the `bigint` or the interval mode (`sumValues` of
`capabilities.ts`).

**The type.** The lane `sum`, with `IRType.arms`: two or more arms of distinct
kinds (`sumArm()` of `ir.ts`: `number` for the lanes `real` and `integer`,
`boolean`, `string`, `list`, `dictionary`, then tuple kinds ordered by their
keys, `nominal:<registry key>` or `tuple:<arity>`). A list arm retains its
element lane and either a fixed length or a `carried` length, as for a record
field. A flat list of numbers, booleans or text qualifies when it is a literal
or a plain array produced by `build`, `filter` or a text list maker.
`stringListRefusal()` allows a string list to leave a branch as a sum and checks
its readers after `sum.take.list`. A conditional qualifies when both branches do
(`plainChoices`). Numeric shape alone cannot prove the representation of a host
value. When `sumOf()` merges two list arms it keeps a common width or carries
the length. The element lanes must agree, except that integer and real widen to
real. No test inspects the list elements. A length value local to the producing
branch cannot appear in the sum type. After narrowing, `sum.length` reads the
array length and `sum.take.list` uses it as the dimension. The verifier checks
that both read the same value.

At a join with another kind, a tuple literal becomes a record even if its fields
fit a vector. Each record arm has a single layout of numeric, boolean or string
fields. `sum.take.record` recovers it after a test. With one object arm,
`sum.is.object` recognizes it. When a test must distinguish object arms,
`sum.is.nominal` compares the registry key in a private JavaScript `WeakMap`. A
dictionary has no key (`sum.is.dictionary`). A constructor tags its fresh
object. When a named record from another source enters a sum, `useAsArm` copies
the declared fields before tagging the copy. The host can pass the same object
at two nominal types.

A positional tuple alone among arrays uses `sum.is.list`. With several arities,
the engine decides the test for each field layout. If all arms are present
positional tuples, `tupleArmTest` compares `sum.length` with the selected arity.
Otherwise `sum.is.width` checks that the value is an array of that length. When
a list is also possible, `sum.is.tuple` and `sum.is.untagged` use a private
JavaScript `WeakSet`. The printer marks positional tuples at construction only
in programs with such tests. An explicit discharge tests all coordinates for NaN
in the point arm.

A sum carries the value of its arm unchanged. An arm is a subtype of its sum and
a sum of the sums that have its arms (`isSubType()`), and `joinType()` of a sum
and a subtype is the sum; so a move needs no operation. `sumOf()` makes the sum
of two types that do not join.

Shape `[]` holds one such value and `[n]` holds a flat list of them. The arms
describe one element in both cases. A literal with a sum element joins its
alternatives. A mixed literal without one keeps its positional record. A
one-source Map can yield or read a sum in a build region or an unrolled body.
The JavaScript representation is an ordinary array. A selection (`atu`) can
return `undefined`. The `mayMiss` flag follows a possibly absent selection
through list elements, joins and function specialization. A type test requires a
present value. `sum.absent` tests for `undefined` or NaN, and `sum.present`
asserts presence. A callback parameter uses the arms of its binding even when
the engine initially inferred a numeric parameter.

**The operations** (`operators.ts`, spelled in `print-js-text.ts`):
`sum.is.number`, `sum.is.boolean`, `sum.is.string` (`typeof $0 === '…'`),
`sum.is.list` (`Array.isArray($0)`), `sum.take.<lane>` (the value as its arm of
that lane) and `sum.rest` (the value as the sum of some of its arms); the last
two print their operand. The verifier checks that the operand is a sum or an
arm, and that the result of `sum.rest` is a subtype of its operand.

**Where a sum is made.** `conditional()` passes `makeSum` to `branch()` when the
value of the conditional is admitted (below): `join()` then gives `sumOf()` of
the two arms where `joinType()` gives nothing. A conditional that is not
admitted declines as before ("arms of two types"). A local declared with a union
of scalar kinds (`Binding.sum`, from `declaredSum(t, 'scalar')` in
`lower-context.ts`) joins the same way after a conditional that writes it. For
function results, `declaredSum(t, 'result')` also allows one flat list of
scalars. A plain list or open vector carries its width. The body must prove the
declared element type and any fixed width. A declared union that gives no sum (a
list of numbers or lists) admits a body whose static type, or each of whose arms
(`declaredHolds()`), is of the declared type.

A callback parameter or pattern binding may retain a provisional type. For
`Length`, `At`, `StartsWith` and `EndsWith`, `stringOperand()` recognizes the
`sum.take.string` binding after an explicit test and scalar string fields
extracted by `variant.field` or `variant.value`. The latter prove a string for a
field update too. The shared string lane alone cannot exclude a character. A
scalar library `String` call proves a string even when its expression type still
allows broadcasting.

**Sum fields.** A tuple or dictionary literal admits a present sum with
`moved()`. A tuple with such an element always uses a record, even when every
element has the same alternatives. The regular field read restores the arms. A
positional result that `pointLength()` provisionally treats as a point can prove
its tuple type from the unascribed body. `sameAlternatives()` compares the
ordered layouts of corresponding sum fields and `commonConstants()` drops
evidence that only one arm proves. The scalar-field restriction of `sumArm()`
still applies to a record that is itself an alternative.

**Two nets refuse every other read.**

1. `value()` declines a node whose value is a sum unless its reader admitted it.
   Indexing, Length, Count, IsEmpty, the slices in `SLICES`, Filter, CountIf,
   IndexWhere, Find, Any and All with a predicate, and a seeded fold admit just
   the list with `listOperand(x)`. Indexing and Length also admit a present
   choice of positional tuples or flat lists (`indexedSum`). `sum.length` reads
   their common array representation. `sum.field` reads a constant position,
   zero-based or negative from the end. `sum.named` reads a constant key. The
   lowering and verifier use `commonSumField` to check the position or name in
   each arm and join the scalar field types. A slice uses `reindexed()` to move
   each element with its arms and its `mayMiss` flag intact. A reader admits one
   operand with `cx.moved(x)` before it lowers it (the value of a local, the
   body of a function with an open result, an argument of a parameter that holds
   the type of its argument, the subject of `x is T`), or forwards its own
   admission with `cx.passed(x)` (the arms of a conditional, the last statement
   of a block, the operand of `Typed`). The entry result is admitted. The
   admission is for one node: `value()` clears it.
2. `Builder.check` (`b.check` of `lower.ts`) declines, where an instruction is
   emitted, operations on a sum other than `sum.*`, selection (`atu`) and a read
   in bounds (`elem`). A positional tuple or dictionary may store a present
   scalar sum in its own field. A flat list, a build or a filter can collect
   scalar sums. A filter yields a boolean and the original element, so its
   result keeps every arm. A seeded JavaScript fold can carry one present sum
   through `reduceValue()`. Use the seed's layout without its static proofs, or
   project a bare accumulator binding with `foldSum()`. The engine computes this
   type in `canonicalFoldCombiner()`. The final result type can exclude the seed
   when the source is known to be nonempty. Check the seed and step against the
   same layout, including the ordinary-array requirement for a list arm. Other
   loops still decline a carried sum. A handler that reads a value without
   `value()` meets this net.

**The test.** `matchesType()` of `lower-match.ts` gives `sumTest()` a name whose
value is a sum. The type of the value at each arm is the members of its static
type that match that kind. `IRType.proven` records the type of the producer or
argument and contributes to the function's lane key. When it gives no usable
union, the test uses the subject's type. `value()` records evidence only on
values the expression creates. A read of an existing value may have a narrower
type on its path.

A test decided the same at every arm is a constant. If an arm neither proves nor
excludes the type, compilation declines. Otherwise the test is the `or` of
`sum.is.<kind>` of the arms where it holds, and `Lowering.sumTests` records the
node.

**The narrowing.** `conditional()` reads the condition of each clause
(`narrowing()`: a test of `sumTests`, its `Not`, an `And` where it holds, an
`Or` where it does not) and lowers each arm with the name bound to
`sum.take.<lane>` or `sum.rest` of its value (`narrowed()`), then restores the
binding, so that `branch()` joins no narrowed binding. A write of the name in
the arm declines. The static types in the arm still hold the union: a handler
that selects its code from the static type of the name can decline there
(`length(v)` of a string arm).

**Optional outputs.** A direct call at the JavaScript entry can have an inferred
string or list result with a literal `Missing` branch. `optionalOutput` gives
that specialization its own key and lets the body prove the arms. In a sum of a
string or flat list and a number, the entry uses `sum.output` to convert any NaN
on the number arm to `undefined`. Nested calls retain the usual signature
checks.

**The passes and the adapter.** `hoist` rewrites an `if` to `and` or `or` only
for a boolean result (an arm `false` of a sum is not a boolean operation). A sum
result is not batched nor shipped to a worker (`strings` of `adapter.ts`).

## Records

`lower-records.ts` (CE-1652, step 2; JavaScript only). A record is a value of
the lane `record` and the shape `[]` whose fields each have a settled shape
(`docs/COMPILATION-MODEL.md`, "Shapes are settled at compile time"). Its IR type
holds the IR type of each field (`fields`), the tuple mark of each (`marks`)
and, for a value of a nominal tuple type, the name of the type (`nominal`) and
its field names (`names`); `joinType()`, the type equality of the verifier and
`sameFields()` compare two records by their nominal type and field by field, so
two records of one engine type whose fields have different shapes are two IR
types, and so are records of two nominal types of the same fields. A field is a
scalar of a lane (a colour, a string), a list or a tuple of stated lengths, a
list whose first length is carried (below), a record, or the unit type
`nothing`: a field whose value is `Nothing`. On JavaScript a record with names
(of a named tuple type, a dictionary, a declared record type) is an object of
its fields in the order of its names, a name that is not an identifier quoted
(`{ x: v1, "a b": v2 }`, the `list` instruction of the record type), and a
record with no names the array of its fields; a `nothing` field is `null` (the
operation `nothing`). A name `__proto__` declines, for every record: in an
object literal it sets the prototype. Records compile on JavaScript only (user
decision Q3 of the plan of CE-1652), the `bigint` mode included: in the interval
mode a constructor declines ("records compile on javascript only"), also when a
field read would fold the record away, and a `Tuple` or a `List` of several
lanes is lowered as before ("elements of two types"); `admits()` refuses the
lane there too. GLSL (CE-1870) holds a vector only: the record of a nominal
tuple type of two to four fields, each declared a real or an integer
(`vectorRecord()` of `ir.ts`). The constructor of another nominal type declines
with the cause (`notVector()` of `lower-records.ts`,
`recordLowering(cx, javascript, vectors, records)`), `admits()` refuses every
other record (`Profile.vectorRecords`), and the printer spells the record
`vecN`, its `list` instruction `vecN(…)` and a `field` as an element. The rest
is the lowering of records of JavaScript: the nominal name in `sameFields()`,
the equality of the fields of one nominal type, the declines of a record against
a tuple, the discharges of `absent()`.

- **Host inputs.** `numericRecordInput()` gives a named tuple of two to four
  numeric fields its settled record type (not a field named `__proto__`).
  JavaScript reads the host's object by name, with no copy: a field that the
  host leaves out reads `undefined`, as an input left out is unspecified. GLSL
  reads one vector in declared field order. Both keep the nominal type when the
  value is passed to a function or compared with another record.

- **Making a record.** The constructor of a nominal tuple type that
  `type P = tuple<…>` declares (`recordConstructor()`; not a parameterized or an
  alias type, not a variant of a sum declared with `|`, whose tag is a value at
  run time). Each operand must prove the declared type of its field. When its
  static type leaves the shape open, `loweredTypeOf()` fills in the shape from
  the lowered operand, as for a local. A `Match` with a case that has no static
  type can still decline (CE-1731). Where the declared type settles an IR type
  (`real`, `string`, `color`, `tuple<real, real, real, real, real, real>`), the
  field has it (an integer operand of a real field is read as is); where it
  gives no single shape (`any`, `list`), the field has the shape of the operand.
  A field of a union type (`string | color | nothing`) is opaque on JavaScript
  (`FieldType.opaque`, `opaqueLane()`): it holds a string, a boolean, `Nothing`,
  a number, a flat list of numbers or a colour of one known space (CE-2084),
  `exact` while its lane and shape are those of its value, and `mixed` once two
  records whose values there differ join (the arms of an `if`, a record local
  that statements replace; `sameFields()`, `commonConstants()`). A `mixed` field
  is only copied into a constructor, or into the payload of a declared record
  type at a key of a union type (`payload()`; CE-2092), and proves no type by
  its lane (`laneProves()`); `field()` declines any other read. It is boxed by
  its run-time value at a host call (`boxOpaque()` of `print-js.ts`). So a
  filled and an unfilled `Figure` are one record type, whether the fill is a
  string or a colour; a colour that can be of several spaces at such a field
  still gives two. `Nothing` is a field of the type `nothing`. A `Tuple` or a
  `List` literal whose elements do not make a list (two lanes that do not join,
  lists of two lengths, a tuple and a list, a record) is a record with no names
  (`Tuple("a", t)`, `[t, "a"]`); a `Tuple` or `List` of one lane stays the tuple
  or the list of "Tuples" and "Lists". On JavaScript a `List` of flat lists of
  numbers, one of them of a run-time length, is a list of lists of the lane
  `rows` ("The rows lane"), not a record. A field declared a list of numbers or
  booleans of no stated length (`list<real>`, `list<tuple<real, real>>`;
  `settledList()`) has the declared lane and the length of its operand, and
  `List()` there is the empty list of the lane.
- **Carried lengths** (approved by the user on 2026-11-27, stage 2 of
  `docs/plans/2026-11-27-records-objects-and-held-lengths.md`). The first length
  of a list field that is not a constant is `'carried'` (`FieldLength` of
  `ir.ts`, in `IRType.fields[k].shape[0]` only; `make()`): the length is a value
  of the function that makes the record, which a reader in another function
  cannot name, so the array of the field holds it. A read of such a field
  (`field()`) is the operation `field.len` (`r.geom.length` on JavaScript,
  through the `field` of the `Syntax`), then the `field` read typed with that
  value as its first length, `{ v: n }`; from there the field is a list of a
  run-time length, so `f.geom + h.geom` checks the two lengths once (`_agree`).
  The read of a field of a record made in the same body is still the value it
  was made of, with its own length. `verify()` admits a field value of any first
  length for a carried field type in the `list` of a record, a `field` of a
  carried field only with the length of a `field.len` of the same record and
  index before it, and `'carried'` nowhere but at the first axis of a field (not
  a tuple axis). A pass can put a record of a static field length where a
  carried one was read (a call inlined with a decided `if`): `field.len` of a
  list field of a static length is that length, and the `field` read keeps it.
  `isSubType()` takes a static or a run-time length where a carried one is read,
  and `joinType()` (`sameFields(…, 'join')`) joins two fields of one lane and
  rank whose first lengths differ, with no tuple mark at that axis, to a carried
  length (an `if`, a `match`), so
  `if c { T("a", [1, 2]) } else { T("b", [1, 2, 3]) }` is one record type.
  `typeToString()` spells a carried length `^*`; two calls of a user function
  with records whose field lengths are 2 and 3 lower two functions (the lane key
  holds the type). An inner length that is not a constant declines (a matrix of
  run-time size in a field declared `list`). Default JavaScript can hold a
  numeric table in a dictionary literal on the `rows` lane instead. The field
  carries no lengths. Across a call, `field()` registers the rows as real
  without assuming a common width. Tagged host dictionaries still require static
  inner lengths. A record made in a random frame declines, and so does a record
  in a local that a statement writes.
- **Reading a record.** `Field(r, name)` of a record of a named tuple type and
  `At(r, k)` (`First`, `Last`) of a constant `k` in range give the field (the
  operation `field`, with the field's tuple mark; on JavaScript `field` of the
  `Syntax` spells it `r.name`, or `r["a b"]` for a name that is not an
  identifier, and `r[k]` for a record with no names; GLSL `r[int(k)]`); any
  other index declines. A field of a record made in the same body is the value
  it was made of, so a constant stays a constant: `match fig.kind { … }` keeps
  one case, and an `If` whose condition compares such a field with a literal (or
  whose arms give two record types, or a record and another value) keeps the arm
  taken when the condition is known at compile time (the shapes of the other arm
  do not count). An `If` with a condition known only at run time whose arms give
  two record types declines ("arms of two types", R3; a filled and an unfilled
  `Figure` are one type, see the opaque fields above). `MatchesType(x, T)` of a
  field of a record that the static type of `x` does not decide is decided by
  the lane of the field: a field of the lane `nothing`, `string`, `boolean` or
  `color` is of that engine type (`fig.fillPaint is nothing`), and a field that
  holds a list or a record is of its value's type (`valueTypeOf()`). So are
  `first(xs)` and `last(xs)` of a list of records, and a parameter that holds a
  dictionary literal (`dictionary`). `N` of a dictionary literal is the
  dictionary when each value is its own `N` (`isOwnN()` of `numeric()`): a
  string, a boolean, `Nothing` or a number, a list, a tuple or a list of tuples
  of numbers, or a record of no names (a `Tuple` or a `List` literal of mixed
  lanes, also one that holds its head because it goes to a function of the host;
  CE-2088) or a dictionary literal of such values (CE-1970:
  `N({bounds -> ((0, 0), (t, 1)), grid -> true}, 15)`), also when the static
  type of the operand is `dictionary` or `dictionary<T>` (a parameter
  `options: dictionary`; CE-2580); a complex number, a colour or a record of a
  nominal type declines. `N` of `Nothing` is `Nothing`. A `Tuple` pattern of a
  `Match` does not take a value of a named tuple type (the interpreter's), and
  declines on a record with no names unless a literal `Tuple` proves its head on
  JavaScript (CE-3260). Every other reader declines: arithmetic, `Equal`,
  `Length` (but of the arguments of a rest parameter, below), `Map`. A field of
  a carried length is read with its length first (above).
- **Lists of records** (stage 3 of
  `docs/plans/2026-11-27-records-objects-and-held-lengths.md`; JavaScript only).
  A record is a value of the lane `record` and the shape `[]` (`isRecord()` of
  `ir.ts`); a value of the lane `record` and the shape `[n]` is a list of
  records of one record type, whose IR type holds the record type of its
  elements (`fields`, `marks`, `nominal`, `names`, `head`), and `n` is an
  ordinary `Length`. On JavaScript it is the array of the records. Every helper
  that adds or removes an outer axis keeps the record type (`withShape()`,
  `elementType()`, `mapLengths()` of `ir.ts`, `listOf()` of `operators.ts`, the
  yields of `region()` of `lower.ts`), and `typeToString()` spells a list of
  records `P(k: integer, x: real)[3]`. A build or a filter whose element is a
  record is a list of records (its yields join as an `if` does, so the field
  lengths of the elements widen to a carried length), and so is a literal list
  of records whose types join (`fitsList()` of `lower-records.ts`, `list()` of
  `lower.ts`): `[circle(1, 2), poly(g)]` is one list of `Fig`s. A literal list
  of records that do not join (a `Polygon` and a `Marker`) stays a record with
  no names, the array of the records; so does a `Tuple` of records. Its readers:
  `At` of any index and the element read of a loop over it (`elem`), `Length`, a
  `Comprehension` or a `Map` over it, the list operations that move elements
  (`First`, `Last`, `Take`, `Drop`, `Rest`, `Reverse`, `Join`, `Filter`), a
  parameter of no stated type or of type `any` (`held()` of
  `lower-functions.ts`: the parameter is a list of the record type, of its
  stated length or of a run-time length, which the lane key holds), the result
  of a user function, the entry result, and a field of a record (its first
  length carried where it is not a constant: `Group([leaf])` of
  `type Group = tuple<parts: list>`). A call of a function whose parameter is a
  record (`area(figs)` with `area(f: Fig)`) maps over the list, as the
  interpreter does (`mapOver()`); a list of records at a parameter of a record
  type that does not map declines. A function of the host takes a literal list
  of records (its `Listed` is the `Listed` of each record, `literalListed()` of
  `lower.ts`), as the `List` of the records (`boxValue()` of `print-js.ts`); a
  list that the interpreter can hold as a lazy collection (a comprehension)
  declines there, as a list of numbers does. Every other reader declines: an
  operator whose row takes a number, and a list of lists of records (`verify()`
  refuses rank 2 or more, `region()` declines its build). The verifier checks
  each element of the `list` of a list of records against the record type. A
  direct dictionary lookup has its own absence test. Out of range, `At` of a
  list of records gives a value that no discharge reads as absent, so a lowering
  with an `At` of a list of records whose index is not proven in range (a
  constant in range of a constant length) and a discharge of another record
  (`IsMissing`, `Coalesce`, `AssertPresent`) declines unless the discharge tests
  an optional tuple with a different scoped key. `checkRecord()` in `lower.ts`
  checks both lowering orders before a pass folds the read away. The value of
  such an `At` that no discharge reads is unspecified, as an absent operand is.
  The tagged results of CE-1904 (a dictionary whose `__tag` is a string, often
  from the `compile` handler of a host) are ordinary dictionaries, readable by
  the program: such a dictionary with the keys `re` and `im` declines (the
  result convention would read it as a complex number), and its empty `List()`
  is the empty list of reals (`dictionary()`). A field of rank 2 whose inner
  length is a run-time value declines there too, as in any record; the
  return-only tagged result admitted one.
- **User functions.** A function whose result type is not a scalar (a named
  tuple type, `list<real | string>`) returns the record of its body; a body that
  is not a record declines as before ("the result of f is not a scalar"), and a
  result type with field names requires a record of those names. A declared
  result that settles no IR type and is not nominal (`-> tuple`,
  `-> collection`) is replaced by the static type of the body when that type is
  narrower (`bodyResult()`; CE-2716): `-> tuple` over the body `(t, 2 * t)` is
  the point `tuple<real, real>`. On JavaScript, `define()` checks the lowered
  value against a plain `-> real` or an inferred real result and retains a
  proved scalar integer lane if no recursive call depends on the result
  (CE-3264). Both use a JS number. An open result also accepts a numeric matrix
  with a fixed inner dimension or a flat string list. An explicit string list
  goes through the usual list length and lane checks. In the `bigint` mode, a
  declared `-> real` or `-> complex` over a body of a numeric type is `number`:
  the body decides its lane (CE-2726); a constrained type (`-> real<0..5>`)
  keeps its declaration. A local whose stated type no branch of `Declare` lowers
  (`number`, `any`, `tuple`, `collection`) and that its value satisfies is a
  local of no stated type (CE-2726); one that a later statement writes also
  needs a stated type that holds `widenLocalType()` of the value. A parameter of
  no stated type, of type `any` or of a nominal tuple type holds the type of a
  record argument (`held()` of `lower-functions.ts`; CE-1652, step 3), and one
  of no stated type or `any` also the type of a string (JavaScript only) or a
  colour, and one of type `any` the lane of a boolean (JavaScript only;
  CE-1969): the parameter has the IR type of the argument, with its fields, and
  the lane key (`laneKey()`) holds that type (`typeToString()`: the nominal
  type, the field names, and the IR type and the tuple mark of each field), so
  two calls of records of one IR type call one function and two calls of records
  of two types two. On JavaScript `heldArgument()` uses the complete record
  layout at an unannotated parameter even if inference only saw one field. It
  also keys a whole fixed numeric matrix by lane and both dimensions at an
  unannotated or `any` parameter. `checkCycle()` declines a new matrix shape on
  a cycle before creating another specialization. On JavaScript a stated
  structural tuple or record parameter can use this specialization when
  `staticProves()` establishes the declared type and the argument is a
  positional record or dictionary respectively. Use the argument's field order
  even when the declaration lists keys differently. For a transparent alias of a
  numeric tuple, `signatureTypes()` uses the resolved tuple for both the lane
  and the tuple mark. Positional inputs in `lowerOnce()` use the same layout.
  Keep the call's length specialization for vector aliases and the nominal
  record layout for named tuples. On JavaScript, `heldArgument()` also
  specializes untyped parameters for integer lists and points. It requires the
  integer lane and static proof for the whole collection. For an implicit map,
  the outer call and the scalar call use the same integer key. The original list
  supplies the proof only for its own mapped call, identified by the argument
  array that `mapOver()` passes to `call()`. A flat list of numbers at a
  parameter of type `any` whose static type proves more than its lane (`[5, 4]`,
  `list<finite_integer>`; or the field of a dictionary literal that holds it) is
  held too: its IR type carries that type (`IRType.proven`), the lane key holds
  it, and `x is list<real>` and a field declared `list<real> | nothing` read it
  (CE-1923). So is a point (a `Tuple` literal of numbers, tuple mark 0) whose
  static type proves a tuple of numbers of its length (`(t, 1)`,
  `tuple<real, integer>`): `b is tuple<real, real>` reads it (CE-1968), and a
  point whose static type does not prove it (`(t, sqrt(t - 5))`) keeps the point
  parameter of `define()`, where the test declines. So is a record of no names
  made of numbers and points (the box `((0, 0), (t, 1))`) whose static type
  proves a tuple of that structure:
  `b is tuple<tuple<real, real>, tuple<real, real>>` and `b is list` read it
  (`pointsOf()`; CE-2044), also where the record has the head `Tuple`, in code
  that gives a value to a function of the host (CE-2098). Such a parameter's
  arguments are lowered before the function is chosen at each call. A parameter
  of a nominal tuple type or of a declared record type
  (`isDeclaredRecordType()`, `f: Fig`) takes a record of that nominal type only,
  or of a nominal type that the static type of the argument proves a subtype of
  it; any other record declines (R5). A parameter of a list type that settles no
  IR type (`list`, `list<real | string>`; `listType` of `signatureTypes()`,
  CE-1921) holds the type of a record of no names (a `List` literal of mixed
  lanes, not a dictionary or the arguments of a rest parameter) or of a list of
  records, as a parameter of type `any` does, when the type admits its lanes
  (`listProves()` of `declared-type.ts`: each field a scalar whose lane proves
  the element type, any field for `list`) and the static type of the argument,
  when it has one, is within the declared type: Tycho's `label` passes
  `[x, y, text]` to `figureOf(kind: string, geom: list)`.

  On JavaScript, `heldOf()` also accepts a one-dimensional list of records at a
  parameter declared `list<P>` without a fixed length. The elements must carry
  the exact `recordKey(P)` of the non-generic named tuple or record declaration,
  and the static argument type must agree when known. For a parameter declared
  `list` that takes a list of numeric points, `laneKey()` includes both the
  point width and the numeric lane. The body keeps the argument's lane, so
  unpacking integer pairs yields integers.

  A `Tuple` of mixed lanes has the same IR type as a mixed `List` literal, so
  one held at `any` is admitted where the interpreter gives `incompatible-type`;
  that error is one the static type does not show, and the value is unspecified.
  A result of such a type takes the record of its body, and a flat list of
  numbers, booleans or strings whose lane the type admits
  (`g(geom: list) { geom }` of `[t, 2]`). In a constructor, an operand of no
  stated type or of type `any` (such a parameter) proves the declared type of
  its field by its lane (a string, a colour, a boolean, a number, `nothing`) in
  the function lowered for it, and a field of a list type by `listProves()`. A
  field of a record parameter is read as on a local record (the operation
  `field`), so `x is T` of a field is decided by its lane and a `match` on a
  field compares at run time. `checkCycle()` declines a record parameter, a
  record argument or a record result with no fixed layout. Otherwise a growing
  record could create a new specialization at every call. In default JavaScript,
  a direct self-call with only scalar parameters can pass the same dictionary
  parameter at the same position. Both the initial call check and the pending
  function check compare the IR value with the parameter. For `Entry | missing`,
  `optionalRecord()` derives the same fixed layout as for a dictionary of named
  tuples. A literal `Missing` beside a matching record becomes `record.missing`
  (JavaScript `undefined`). The result retains `mayMiss` across joins, calls and
  list elements. The lowered body must satisfy the assumed layout and scoped
  identity.

- **Record locals** (CE-1919). A block local whose first value is a record, and
  which the later statements write with whole values only (`rebuiltOnly()`), is
  a local of the lane `record` (`Binding.record`): a loop carries it as a value
  of `looseRecord()` of the type of its first value (a carried first length for
  each list field; the constant of a string field and the lane `integer` of a
  field stay, and a write of another string, or of a real where the first value
  holds an integer (CE-1953), lowers the program again without them,
  `WidenList`; every integer field is then on the real lane, and the first value
  and a value written with an integer there are the record of their fields at
  that lane, `asRecordType()`, with no conversion, as both lanes are numbers on
  JavaScript), and `assign()` takes a value of a subtype of that type
  (`isSubType()`); `branch()` joins two arms as it joins two records
  (`joinType()`). A write of a field, a parallel write, and a value whose fields
  have other lanes or ranks decline. A stated nominal tuple type or declared
  record type (`let out: Figure = fig`) is proven by the static type of the
  value.
- **Dictionaries** (CE-1771). A dictionary literal `{w -> t, fill -> "red"}` is
  a record of its values, in the order of its keys (`dictionary()` of
  `lower-records.ts`): its `names` are the keys and its `head` is `Dictionary`
  (`IRType.head`), so two dictionaries of other keys are two record types and an
  `If` whose arms have two sets of keys declines ("arms of two types").
  `Field(d, "w")` (`d.w`) and `At(d, "w")` (`d["w"]`) give the field of that
  name. `Keys` builds a list of the names and `Length` counts the fields. `At`
  of a run-time string uses `dictionaryLane` to prove that every field of a
  nonempty dictionary literal is a scalar with a common representation (strings,
  integers or reals). The verifier checks this proof again. `_lookup` reads an
  own key and returns the lane's absence marker on a miss, including a missing
  constant string key. In default JavaScript, `lookup.nested` combines two reads
  of a numeric table so no missing row escapes. `lookup.variant` returns the
  union of the possible tags with `mayMiss`. A constructor guard testing the
  entry for presence records the dictionary and the position of the key binding.
  Only the matching read in the case body can drop `mayMiss` with `sum.rest`. A
  numeric index (`d[1]`), `First` and `Last` of a dictionary decline, as does a
  dictionary with the key `__proto__` (an object literal of the result would set
  the prototype). `MatchesType` of a dictionary is not decided by its IR type
  (`valueTypeOf()` gives `undefined`). A parameter of no stated type or `any`
  holds a dictionary as it holds another record, and so does a parameter of a
  `dictionary` type (CE-1911), which takes the record of a dictionary literal
  only (`held()`): another record declines there. A `for k in keys(d)` of such a
  record is unrolled, a pass per key with `k` the string constant of the key
  (`loop()` of `lower.ts`; CE-1920), unless the body has a `Break` or a
  `Continue` or the loop is parallel; `d[k]` then reads the field by its
  constant key, and a number read so, given to a parameter of type `any`, keeps
  its lane (`held()`), so a test of its type is decided by the lane as for a
  field itself. `Element` of a string in a `List` literal of strings is the `Or`
  of `Equal`s (`search()` of `lower-lists.ts`). A structural record parameter,
  including a transparent alias, accepts a dictionary whose static type proves
  the fields. The specialization keeps their order (CE-3232). As the result of
  the code a dictionary is an object of its keys, and at a function of the host
  it is the engine's dictionary of its keys (`boxValue()` of `print-js.ts`). The
  values of a dictionary are nodes of the program (`readers` of `lower.ts`, with
  the dictionary as their reader), so a `List` or a `Tuple` literal that is a
  value of a dictionary is listed (`Listed`) and a function of the host receives
  it (`figureDraw({p -> (t, 1)})`). A value of a dictionary is not a place where
  a list of NaN stands for an absent list (`nanForAbsent()`). A value `Nothing`
  is a field of the lane `nothing` (`null`), as in a named tuple: the
  interpreter keeps the key (`{a -> 1, alpha -> Nothing}`). `DictionaryFrom` of
  a list whose elements are known when the code is emitted (`knownElements` of
  `lower.ts`: a `List` or a `Tuple` literal, and the `ListJoin` of
  `knownJoin()`), each a pair whose key is a string known then, is the
  dictionary record of these keys (`dictionaryFrom()` of `lower.ts`,
  `dictionaryOf()` of `lower-records.ts`; CE-1925). A local declared
  `let pairs = []` that a write gives a `List` literal with an element that a
  list local written whole cannot hold (a string, a record, a tuple with an
  element that is not a number) normally holds such a list (`Binding.known`):
  each write rebinds it to the list of the write, of any length. A loop cannot
  carry it (`counted()` declines), except a loop over the keys of a dictionary
  literal, whose passes are then lowered with no loop. An `if` of a test known
  at run time joins the arms as `branch()` joins any value: arms of two lengths
  decline, and the joined value is not known when the code is emitted, so a
  later `DictionaryFrom` or `[...pairs, x]` of it declines. In default
  JavaScript, `dictionaryPairs()` also lowers a single unfiltered comprehension
  of pairs over `Keys(d)` for a dictionary record. Both this path and a loop
  over keys require a scalar dictionary. Each key becomes a string constant in
  its own frame. The source and pair must pass `canReuseValue()` and lowering
  the pairs must add no effects. The existing pair checks then require known
  string keys. In `apply()`, one-argument `NumberFrom` of constant ASCII digits
  in the safe integer range gives an integer constant. This keeps a reverse
  codebook on the integer lane for `IsMissing` and for appending decoded symbols
  to a list of integers.
- **Declared record types** (CE-1914). A record type that `type Fig = record{…}`
  declares, with its constructor function `function Fig(…) { {…} }`
  (`declaredRecord()` of `lower-context.ts`; the literal is on the definition,
  `installConstructorFunction()` of `type-constructors.ts`): a call of the
  constructor function is a call of a user function (`userBinding()`), whose
  result is the dictionary record of its body with the nominal name `Fig`
  (`declared()` of `lower-records.ts`), so a field is read by its key and the
  value is an object at `run()`. The interpreter checks the payload when it
  makes the value, so the static type of the body must prove the definition,
  with no key that it does not have and every key that it requires; otherwise
  the call declines. A call of the raw arm (`Fig({…})`, one operand that can be
  a value of the record type, `rawPayloadCall()`) does not run the body: the
  operand must be a dictionary literal, checked the same way (`payload()`). A
  `Fig` and a dictionary of no declared type are two record types
  (`sameFields()` compares `nominal`), so an `If` whose arms give them declines,
  as the interpreter's value has two types. At a function of the host the value
  is `Fig(Dictionary(…))` (`boxValue()`). The spread of a `Fig`
  (`{...f, kind -> "x"}`) declines, as `DictionaryFrom` does (the interpreter
  gives an error, CE-1913). A nominal tuple type with its own constructor
  function (`type V2 = tuple<x: real, y: real>`,
  `function V2(r: real) { (r, 2 * r) }`) is a `DeclaredRecord` too: a call of
  the constructor function is a call of a user function whose result is the
  record of the elements of its body, a `Tuple` (`declaredTuple()`: a tuple of
  numbers of one lane or a record of no names, whose static type is a tuple of
  as many elements that each prove the type of their field, else it declines),
  of the nominal name and the field names, as `construct()` makes it; the raw
  arm (`V2(x, y)`, `rawPayloadCall()`: one operand per element, each of which
  can be a value of its element) is `construct()` (`recordConstructor()`). Both
  compile on JavaScript only.
- **Returning a vector function.** Only the direct factory call at the
  JavaScript entry can yield the `callable` lane. Its region binds the vector
  length and vector to one JavaScript argument. The factory copies flat vector
  captures before entering the region. Emission builds an arrow function over
  those copies and local scalar values. The optimizer treats the region as a
  callback that might never run. The adapter omits asynchronous and batch
  methods and marks the entry plan so a stored copy cannot load.
- **Function values given to the host** (CE-1911). On JavaScript, an argument of
  a call of a function of the host that is a function value is passed as an
  expression of the engine, which the call evaluates as the interpreter
  evaluates the argument (`engineArgument()` of `lower.ts`, `HostCall.values`,
  `hostCaller()` of `print-js.ts`): a name whose static type is a function type
  and that the program does not bind (`inc`, a user function), or a function
  literal. The function, and each function value that it reads or calls, must
  read only names that the engine holds; one that reads a parameter or a local
  of the program, or an input of the compilation (a name with no value),
  declines. A name of the engine that the literal reads is read when the host
  calls the function; the code publishes an assigned variable before the call.
  The value is of the lane `nothing` with `IRType.engine`, the index of its
  expression: the code holds nothing at run time. A parameter of no stated type
  or `any` of a user function or of a protocol method holds it, one IR function
  per value (`held()`, `laneKey()`), and passes it on to the host or to another
  such function. Any other read of it declines (`nameValue()`), and so does a
  call of it (`f(3)`) and a value of the lane `nothing` that the program reads
  elsewhere (`nothingRefusal()` of `index.ts`). A literal that reads a parameter
  or a local of the program, given to a position of the host declared
  `keeps: false`, is given over the record of compiled code (CE-1988,
  `recordLiteral()` of `lower.ts`): `Program.record` lists a slot for each such
  name (`RecordSlot`) and the literals; the operation `slots.store` stores a
  name before the call (where the literal is lowered, after the other
  arguments), and `slots.read` reads back after the call of the host each local
  that the literal writes. `recordRuntime()` of `print-js.ts` makes the record
  (`CompiledRecord` of `compiled-record.ts`), its activations and the function
  values once when the code is loaded, and `hostCaller()` gives the function
  value in place of the literal. `hostCall()` declines such a value at a
  position that can keep it. A compilation that reads a local of such a record
  declines (`recordLocal()`).
- **Protocol methods.** A call whose head is the dispatcher of a protocol member
  (`rotateAbout(c, a, p)`, and the member call `c.rotateAbout(a, p)`, which has
  the same canonical form) can dispatch at compile time (`lower-protocols.ts`).
  Use the nominal type of a named record for `T`. On JavaScript a primitive
  receiver can also supply `T`, from its string or boolean lane, or from
  `number` narrowed only by `staticType()` or `provenInteger()`. The interpreter
  (`dispatchMember()` of `engine-protocols.ts`) selects the most specific of the
  edges whose target holds the type of the value at run time; the compiler
  requires exactly one edge of `protocolDispatchCandidates()` that overlaps `T`
  (`typesOverlap()`), a target that holds `T`, no condition and an Epsil
  implementation: that edge is then the one selected for every value of `T`. The
  arguments are those that the interpreter passes (`protocolCallArguments()`): a
  parameter that the call leaves out takes the default of the requirement, boxed
  in the scope of the protocol and evaluated at compile time. A symbol default
  (a constant, which a later program can declare again) that is not the
  library's is a capture (`symbolDeps`), as a free name with a value is
  (`captured()`), so a host recompiles when its value changes; a symbol default
  with no value declines (the interpreter reads it in the scope of the protocol,
  the lowering would read it at the call site). Each argument must prove the
  type of the requirement at `Self` = the target, by its static type or, of no
  stated type or `any`, by its lane, as the interpreter checks it. The
  implementation (`implementationLiteralAt()`, `Self` replaced by the target) is
  made canonical once per edge and member and lowered as a user function, so
  each record type lowers it once; the result that its body declares
  (`Typed(body, "boolean")`, at `Self` = the target) is its declared result,
  which the body must prove, as for a user function (`signatureTypes()`). Two
  edges that overlap `T` (two protocols that declare the member), a conditional
  edge, a host callback, a record of no named type and a record of a
  parameterized type decline. The qualified call (`ProtocolMember`) still
  declines.
- **Values settled per lowered function** (CE-1652, step 4b). A user function is
  lowered once per lane key, so in one lowered function a parameter that holds
  the type of its argument (`held()`) has a settled IR type, and the parameter
  is in `Lowering.heldParams`. `held()` takes, at a parameter of type `any` (not
  one of no stated type, which keeps the real lane of today), also a real or an
  integer whose argument's static type proves the lane, or which is itself such
  a parameter (`figureScaling(k)` in `scale(self, k: any)`), and, on JavaScript,
  `Nothing` (written as the argument, or a value of the lane `nothing`). A
  parameter that takes the shape of its argument (a point, a list of points, a
  flat list; below) is in `heldParams` too: every call gives that shape. A
  parameter of a stated union type (`radius: real | dictionary`; CE-2544; a type
  annotated in the literal, `statedAt` of `signatureTypes()`, not one that the
  engine inferred from the body) holds what one of type `any` holds, where the
  static type of the argument proves the union (`isUnionParam()`, `held()`), and
  its function is lowered from the literal boxed again with the parameter
  declared `any` (`asAny()`), so that the body has the static types of the
  function of the `any` parameter: `k * s.x` of `k: real | tuple<real, real>`
  has the static type of the union, which proves no `real` field. `asAny()`
  keeps the literal as written when the copy is not the same program: another
  canonical structure, or a name that the literal does not bind with another
  definition (the copy is boxed in the scope that holds the function, found from
  the scope of the walk), or a literal of more than `MAX_FOLD_EXPANDED_NODES`
  nodes as a tree, which is not written out. The nodes of the copy are nodes of
  the program, as those of the body as written are (`reachBody()`; CE-2734): a
  `List` literal of the copy is held as written (`Listed`), so the host receives
  the interpreter's `List` for a list that the body makes. When a node of the
  body has a host `compile` handler, `Lowering.handlerTypes` maps the definition
  of each such parameter of the copy to the type that its argument proves
  (`list<number>`, or the type of the scalar lane that `held()` gave), so there
  is one copy per such type, and `context.typeOf` reads it there for the
  parameter and for a node over it (`typeGivenParameters()`; CE-3238). The
  answer for the node of the value of the copy gives an inferred result, as the
  answer for the body as written does (`answeredResult()`). A union of scalar
  types (`fill: string | nothing`; CE-1949) is not boxed again: its static type
  proves the payload of a declared record type that its body copies it to. A
  function literal that `Apply` applies, with a parameter of a stated union type
  that no IR type settles (`real | list<real>`; CE-2876), is boxed again in the
  same way on JavaScript (`retypeApplied()`), in the scope that holds the
  literal, after the static type of the argument proves the union; its body is
  lowered in place, with the parameter bound to its argument as one of no stated
  type, and `Lowering.appliedParams` maps the definition of the parameter of the
  copy to that static type, which decides `MatchesType` of it as a held IR type
  does (below), so the arm not taken is not lowered. `MatchesType` of such a
  parameter whose static type does not decide (`any`, `unknown`, a union) is
  decided by its IR type (`engineTypeOf()` of `lower-match.ts`): a scalar of the
  lane `string`, `color`, `boolean`, `integer`, `real` or `nothing` by that
  type; a record, a point or a list by an engine type that holds every value of
  the IR type (`valueTypeOf()`): a record by its nominal type (not a
  parameterized one); a record of no names by the tuple of its fields
  (`tuple<tuple<number, number>, tuple<number, number>>` for a box
  `((x0, y0), (x1, y1))`), or by that tuple or the list of the fields where the
  fields do not join (`(t, "a")` and `[t, "a"]` are one IR type); the axis of
  the tuple mark by a `tuple` of its length, another axis by a `list`; a number
  of any lane by `number` (the interpreter's value can be `NaN`, which is not a
  `real`). The test is decided with `isSubtype()` and `typesOverlap()`, as the
  interpreter decides it on the value (`dynamicTypeTest()`): `box is nothing` of
  a box is `False`, `(t, 1) is tuple` is `True`, `[t, 1] is tuple` is `False`; a
  test that the type does not decide (`k is integer` of a real,
  `(t, 1) is tuple<real, real>`, `(t, "a") is tuple`) declines. A value
  `nothing` is still refused as the argument of a call (`nothingRefusal()` of
  `index.ts`), so `Nothing` as an argument compiles where the passes remove the
  call (`boxCenter(Nothing)`, whose result is the constant `(0, 0)`). `Equal`
  and `NotEqual` of a string and a real, an integer, a boolean, `nothing` or a
  tuple of reals are the constants `False` and `True` (`apart()` of `lower.ts`),
  the interpreter's values for those types (checked: `(0, 0) == "default"`,
  `2 == "a"`, `NaN == "a"`, `True == "a"`, `Nothing == "a"` are `False`); a list
  threads, and a record or a colour with a string is left unevaluated by the
  interpreter, so those still decline. Both kinds of decided test are recorded
  in `Lowering.typeTests`; a condition of an `If` or a `Which` made only of them
  (`And`, `Or`, `Not`; `typeDecided()` of `lower.ts`) takes its arm and the
  other arm is not lowered, as for a decided scalar condition
  (`docs/COMPILATION-MODEL.md`, "The arms of a conditional"): such a condition
  declined before, so no program that compiled changes. A parameter whose type
  settles no shape (`point` of `signatureTypes()`: no stated type, `any`,
  `list`) is lowered once per shape of its argument (a scalar, a point `p2`, a
  flat list `w3` that binds whole, of strings `w1s` on JavaScript; `laneKey()`),
  so its arguments are lowered before the function is chosen at every call, not
  only the first. A list of strings declines in a record field, also as a
  literal (`figureOf("invalid", ["message"])`,
  `Figure("invalid", ["message"], …)`), and where a body reads one given to such
  a parameter (`g[1]` of `g: list` given `["a", "b"]`): "a list of strings other
  than a literal…". `N(x, p)` of a list or a tuple of reals (by its static type,
  or by its IR type when the static type is `any` or `unknown`) is `x`; in the
  interval and the `bigint` mode it declines. A record field from a list
  parameter of a run-time length (`N(pattern, 15)` of `pattern: list<real>`) has
  a carried length ("Carried lengths").
- **String constants** (CE-1652, step 4c). `lower()` lowers a program up to
  three times. The first lowering keeps no string constant, so a program that
  compiles there keeps its code. When it declines and the constants could decide
  a test (`seen`: an `Equal` or a `NotEqual` of two values that each are a
  string constant, a string parameter or the read of a string field
  (`mayHoldKnown()`), or a `Match` on such a parameter or field), the second
  lowering keeps them (JavaScript, not the `bigint` mode): `Lowering.known(v)`
  is the value of a string constant (`b.constants`), of a parameter whose
  argument was a known string (`held()`: at a parameter of no stated type, `any`
  or `string`, the lane key holds the value, so a function is lowered once per
  value; the arguments of a `string` parameter are then lowered before the
  function is chosen), or of the read of a record field whose type holds the
  value (`IRType.constant`, set by `make()` of `lower-records.ts`; two records
  whose constant fields differ are two record types, and `joinType()` makes such
  a field a plain string where they meet, as at an `if` of two). The type of a
  value never holds a constant: the lowering keeps the value of a parameter and
  of a field read aside (`holdKnown()`), so a local written in a loop or an `if`
  of two literals is a plain string. `Equal` and `NotEqual` of two known strings
  are constants recorded in `typeTests`, so a condition of them takes its arm
  (`typeDecided()`, the memo of `value()` keeping the decision), and a `Match`
  on a known subject keeps the one case taken. Each such decision reads its
  operands (`readKnown()`): the third lowering keeps a constant only at the
  places (a parameter `f#i`, a field `T.k`) that a decision read, or through
  which such a value came (`feeds`: the parameter `kind` of `figureOf` into the
  field `Figure.0`), so a fill colour that no test reads does not lower a
  function once per colour. The third lowering takes the decisions of the
  second; if it fails all the same, the second is the program. The decline of
  the second lowering is the program's decline.
- **Rest parameters and the host boundary** (CE-1652, step 5; JavaScript only).
  A user function whose one parameter is a rest parameter
  (`function draw(...args) -> nothing { figureDraw(listFrom(args)) }`, the
  parameter `Spread(args)`) binds it to the record of the arguments of each
  call, each lowered in order (`restRecord()` of `lower-functions.ts`): a record
  of no names whose type holds the head `Tuple` (`IRType.head`), as the
  interpreter binds `args` to the `Tuple` of the arguments. The function is
  lowered once per type of that record, so two calls with arguments of the same
  types call one function. `ListFrom(args)` is the record of the same fields of
  the head `List`; `Length(args)` and `Length(ListFrom(args))` (CE-1971) are the
  number of arguments and `args[k]` of a constant `k` the argument (the record
  rules); any other reader declines as for a record (`listFrom(args) + 1`). A
  rest parameter beside other parameters declines, and so does a call on another
  target. A user function whose declared result is `nothing` has the real lane:
  its body is lowered as a statement and its value is NaN, the `Nothing` of a
  host call of result `nothing`. Its body ends in an `Assign`, a `Declare` or a
  value of the static type `nothing` (a call of such a function, a loop, an `If`
  of such branches), where the interpreter gives `Nothing`; another body
  declines (`define()` of `lower-functions.ts`). The value of a call of it is
  read only where such a host call's is (`nothingPlace()` of `lower.ts`: the
  value of the root function literal, or the last operand of a `Block` or the
  operand of a `Typed` that is). JavaScript also admits a user procedure at the
  root with a direct engine object argument. The result is NaN in both cases.
  The root exception is local to user calls so it cannot admit another consumer
  of the value, a host call or a dispatched protocol method. Other reads decline
  (`possible-nothing`). A function of the host takes, beside a scalar of the
  lane `real`, `integer`, `boolean` or `string`, a list or a tuple of such
  scalars and a record of a named tuple type or of a head whose fields are such
  values or `Nothing` (`unboxable()` of `lower.ts`). `HostCall.types` and
  `HostCall.marks` keep the IR type and the tuple mark of each argument, the row
  takes a list operand whole, and `verify()` checks the operands against those
  types. Before the call, `boxValue()` of `print-js.ts` makes the engine's value
  from them, reading each field of an object by its name: a record of a named
  type is the application of its constructor
  (`Figure("circle", List(…), Tuple(…), Nothing, …)`), a record of a head the
  application of the head, a value of a declared record type the application of
  its constructor to the dictionary (`Fig(Dictionary(…))`), a list a `List`, a
  tuple (the axis of its mark) a `Tuple`, a `nothing` field `Nothing`, and a
  number, a string or a boolean as for a scalar argument (a real is its machine
  number: the interpreter's `N(x, 15)` keeps 15 digits, so the two agree within
  1e-12, and the interpreter's exact `Cos(1)` is a number). The engine's value
  must be the interpreter's, so a list, a tuple or a record is taken only where
  the lowering knows that the interpreter holds a `List` or a `Tuple` literal
  (`Listed` of `lower-context.ts`, `Lowering.listed`): a `List` or a `Tuple`
  literal node of the program of listed elements, a field of a record of listed
  fields, the parameter of a function given a listed argument at its first call,
  and a call of a function whose body is listed. `ListFrom(L)` of one list of
  scalars (the lanes `real`, `integer`, `boolean` and `string`) is listed too
  (`listFromListed()` of `lower.ts`, CE-2170): the interpreter's value is the
  `List` of the elements of `L`, of any length. Its value is a copy of the value
  of `L`, which the other readers of `L` share and which stays as it was. The
  copy costs one loop over the list only where a reader takes the list whole (a
  function of the host) and `L` is not a build: the passes join the copy with
  the build of `L`, and remove it where every reader reads elements
  (`sum(listFrom(g))`). The interpreter holds a `Range`, a `Linspace` or a
  `Reverse` as a lazy collection, which the code holds as the array of its
  elements: such a value inside a list, a tuple or a record declines. At the top
  of an argument the interpreter passes the `List` of the elements of a finite
  lazy indexed collection (`listedHostArguments()` of `listed-element.ts`,
  CE-1807), so there a list of scalars whose static type is a list and whose
  length is a constant of at most `ce.maxCollectionSize` is taken whatever made
  it (`listedByHost()` of `lower.ts`): a `Range`, a `Map`, an element-wise sum,
  a constant, an `if` of two lists. A list of a run-time length there declines.
  The constructor function of a declared type is a function of the host for the
  interpreter (`isHostFunctionDefinition()`), so the interpreter lists its
  arguments too: its parameter is listed where the argument is such a list, or
  the value of a pure `Filter` of the library, of a run-time length
  (`listedByConstructor()` of `lower.ts`, `listedArguments()` of
  `lower-functions.ts`; CE-1958). Above `ce.maxCollectionSize` elements the
  interpreter keeps the `Filter`, a known limitation of
  `docs/COMPILATION-MODEL.md`. A `List()` of the program is listed as a literal
  with elements is (`Lowering.emptyList()`). A function lowered for a listed
  argument declines a later call with an argument that is not
  (`coversListed()`). The tracking runs in a second lowering of a program whose
  first lowering reaches such a host argument (`NeedsListed`), so a program with
  no such argument keeps its code; in it, a `Tuple` or a `List` literal of
  several types holds its head too, so `figureDraw((t, "a"))` and
  `draw([circle(…), circle(…)])` compile. A record of no names that is not such
  a literal (a constant `pair = (1, "a")`), a colour whose head is not known
  (`mixed`: a join of two spaces, an input; "The colour lane"), a list of
  colours, a complex number, a list of a run-time length in a rest argument and
  a lane `rows` decline. The host function's static type still must be `real`,
  `integer`, `boolean` or `nothing`.
- **The result of `run()`.** A record result of the entry is the record as the
  code holds it: a record of a named tuple type is an object keyed by its field
  names (`f(t) = P(cos(t), sin(t))` gives `{x: 0.54, y: 0.84}` at `t = 1`), a
  `nothing` field is `null`, a colour keeps its run-time object, and a record
  with no names is an array, and a list of records the array of its records.
  Only a record that has a field that can hold a complex value is rewritten
  once, at the root (`record` of the `Syntax`, from the IR type of the result):
  that field follows the result convention (`{value: 2}`, not
  `{value: {re: 2, im: 0}}`), at any depth, and of a list of records in each
  element (`.map(…)`). A result is read-only, as a list is. A record result has
  no batch: `broadcast()` and `broadcastAsync()` throw.

## Arrays

A mutable array of machine cells (`array<T>`, `docs/COMPILATION-MODEL.md`,
"Arrays") is a value of the lane `array`, on JavaScript in the default mode, and
read as an input on GLSL (`lower-arrays.ts`). Its IR type holds the cell:
`IRType.array = { cell, type, lane, tuple? }`, the storage kind of
`arrayStorageKind()`, the lane of a cell (`integer` or `real`) and, for a tuple
cell, its tag and field names. An array has no length in its type: it is one
shape whatever its count.

The value is the engine's `BoxedArray`. The code reads its fields at each use:
`_cells` (the typed array), `_count`, `_version`. So every operation of the lane
is `effectful` (`arr.get`, `arr.set`, `arr.byte`, `arr.setbyte`, `arr.len`,
`arr.touch`, `arr.swap`, `arr.from.*`; the forms `.int` for an integer cell and
`.r` for an index on the real lane, which is tested for an integer): they keep
their place, count and order, and no pass moves a read across a store, a `Swap`
or a call of the host. `arr.ref`, the reference of an array that a value of the
program holds, is pure.

How an array reaches the code (`lower-arrays.ts`, `adapter.ts`):

- a parameter of the root function literal: an entry parameter with a check of
  the cell type (`arrayEntryCheck`);
- a name whose value is an array: an input `_.name` that the wrapper of `run()`
  reads in the engine at each call, from the definition of the name at the
  compilation, and checks; the name is in the result's `arrays`, not in
  `captures`;
- a name whose value is an array and that the root function literal assigns,
  itself or through a user function: a name of `Program.assigns`
  (`Assigned.array`), not of `arrays`, which `run()` reads and writes back
  (`assigningRun()`) and the code writes and reads around each call of the host
  (`state.stage.arr`, `state.get.arr`);
- in a program that calls the host, itself or through a user function, a name
  whose value is an array and that the program reads: a name of
  `Program.assigns` with `Assigned.read`, reported in `arrays`, which the code
  reads again after each call of the host (`state.get.arr`, no `state.stage`)
  and `run()` does not write back;
- the fetch of a stale array (`markStale()`): `arraySync()` and `hostCaller()`
  of `print-js.ts` run it when `run()` starts, after each call of the host and
  after each construction, only in a program that reads, stores or exchanges a
  cell (`ArrayUse.cellAccess`, set by `lower-arrays.ts`). A program that only
  passes its arrays to the host or returns them runs no fetch (CE-1986);
- an array inside a value that a name holds (a named tuple):
  `_SYS.arrays.refs[k]`, bound in `runtimeOf()` as `_SYS.hosts` is, with the
  name in `captures`;
- `ArrayFrom`: a call of `_SYS.arrays.make[k]`, which evaluates the engine's
  `ArrayFrom` with the binding of the node. For a private zero fill of literal
  type `"real"`, `privateRealCells()` can supply fresh storage directly.
  `privateZeroFills()` compares all uses of each result with direct receiver
  uses of `arr.get`, `arr.set` and `arr.len`. A yield, alias or call rules out
  the maker site across all copies. JavaScript checks for hooks and budgets at
  construction time. The private storage has the same construction serial cost
  and store notifications as a boxed array. It cannot become stale, so only the
  other arrays need synchronization.

For those private fills, `cellRecurrences()` recognizes a scan over the array's
own count `n`. A store to cell 1 seeds the traversal `2..n`, and a store to cell
`n` seeds `Range(n - 1, 1, -1)`. In a flat serial loop with a single store to
that array at `k`, a read of the preceding cell before the store can use the
value of the last store. Both indices are in range when the private allocation
succeeds. A singleton has no iterations. The proof relies on real cells storing
the full machine value.

The effectful read remains in the IR. The JavaScript printer tests once before
the loop whether the maker returned a boxed array (it has `_store`). The boxed
case reads the cell at the original point, since a creation hook can retain the
array and a host call can change it. On the private path the read takes a local
initialized from the seed and updated at the end of each iteration, across chunk
boundaries. Both paths keep all stores, version increments and ticks.

`scanOutput()` recognizes a complete scan followed by a final `ListFrom`. It
counts five uses of the private array. The seed, the read of the preceding cell
and the store account for three. The count and indexed read in the final copy
account for the other two. No other read can see an unwritten cell. Both
assignments must have unused results, so the printer can apply the same numeric
conversion as a real cell at each store.

JavaScript passes `true` as the third maker argument for direct output. The
private path allocates a fresh ordinary array of the required length, fills it
with the scan and returns it directly. A hook or budget selects the boxed path,
which still copies the cells and charges the copy ticks. The IR retains the full
copy for that path.

`scanScratch()` recognizes private real work arrays in a named function called
directly by a serial loop. A top-level fill and a complete scan must run in the
same function. Through the end of the scan the only read of the array may be the
preceding cell, even in nested regions. Later reads therefore see the current
call's stores. A direct result list is never a work array.

The JavaScript caller reserves a slot per eligible fill at each repeated call
site before the loop. A reentrant call gets its own slots. The maker receives a
slot as its fourth argument and can reuse its typed storage when the length
matches. Every logical construction still checks for hooks and budgets and keeps
its serial and object tracking. A call without slots allocates normally.

A local `ArrayFrom` with the literal type `"integer"` and an integer list or
repeated integer uses expression cells. The effectful operations `arr.get.boxed`
and `arr.set.boxed` call the engine's `_read` and `_store`. The latter owns
version and state changes, so these stores need no bulk notification. On
JavaScript, `namedCells()` selects the same operations for an engine binding of
type `array<integer>`. Each read checks the current cell and throws on symbolic
values. An array parameter of this type still declines.

A local `ArrayFrom(xs, "number")` accepts the same sources as the integer case
with scalar elements on the real or integer lane. `arr.get.number` checks the
current expression on every read because an allocation hook can change a cell.
Infinities are valid. Symbolic values and nonzero imaginary parts throw.
`arr.set.number` shares the boxed integer store helper. Both operations are
effectful. Keeping the cell type `number` distinct from `real` preserves the
storage layout and prevents swaps with machine arrays.

For a list of fresh arrays of numbers or bounded machine integers, `rowList()`
re-enters `value()` to bind the comprehension index in its own scope. Only that
build can allocate a row. Check its yield and effect count before recording the
table. The verifier accepts one outer axis. Neither a table nor a row alias is a
general list operand. A row can be absent, so only a cell access can consume the
alias. To copy the table, map `ListFrom` over it.

`loopTest()` inlines a local nullary function at its single use as the test of
the next while loop. The test reads the bindings of the defining block in an
isolated frame. Its array stores run on every test. The capture check rejects
rebinding and other uses of the function.

A local `ArrayFrom(Repeat(v, n), "boolean")` uses `arr.from.fillbool`. Lower the
count first because it can assign a local read by the fill. For a nonliteral
boolean the positive-count arm evaluates the value. `arr.get.bool` and
`arr.set.bool` use the engine's expression cells and stay effectful. A missing
cell reads as `undefined`.

For one guard read directly from that allocation, `comprehension()` records the
instruction and checks the body separately. After lowering, `checkGuards()`
groups effects by outer instruction. The read must be alone in the final group,
so a write before the read in a repeated loop cannot intervene on the next pass.
Each call up to the entry must also be a final, top-level call. Cycles decline.
This accounts for aliases and host hooks without treating reads as pure or
moving them past writes.

For machine cells a read is `+a._cells[i > 0 ? i - 1 : a._cells.length + i]`:
outside the cells a typed array gives `undefined`, and the unary plus makes it
`NaN`, the interpreter's value. A store is `(a._version++, a._cells[…] = v)`,
with no range test. In integer cells the lowering makes `arr.set.int.chk`, whose
stored value is `_icell(v)`: it throws `incompatible-type` for `NaN` and `±∞`,
which a typed array stores as 0 (the `NaN` of `safemod`, of a read out of
range). A tuple cell tests its four parts with `icell` before `arr.touch`, so a
part that throws leaves the cell as it was. After the passes, `dropCellChecks()`
of `dividends.ts` gives back `arr.set.int`, or `icell.ok` (the value itself),
where the value is finite: a finite constant, the index of a loop or a build, a
length, a parameter of the entry on the integer lane, an input of a declared
real type, and the arithmetic of such values whose range (`rangeAnalysis()`, the
analysis of `dropDividendChecks()`) is finite; a value that depends on itself is
not proved. A tuple cell is four bytes at `4k` to `4k + 3`: the read of one
field is one `arr.byte`, and the read of the cell is a record of its nominal
type (or a tuple of the code for a type with no name). A `color` cell
(`ArrayCells.color`) has the same four bytes. Its read is `color.rgb` of the
three `arr.byte` and of `arr.alpha` (the alpha byte, 255 where the index names
no cell), each divided by `CHANNEL_MAX`, 255 (`cell()` of `lower-colors.ts`); a
field `r`, `g`, `b` or `alpha` of a cell is one byte and one division
(`colorField()` of `lower-arrays.ts`), and another field reads the color of the
cell from the array lowered once. A store is `arr.touch` and four `arr.setcb` of
`cbyte` of the parts of the color in sRGB (`stored()`): `cbyte` is
`Math.floor(255 * v + 0.5)`, of the integer lane, and `arr.setcb` writes through
`_clamped`, the `Uint8ClampedArray` view of the cells that the array keeps on
the buffer of `_cells` (`_aswap` exchanges both). The fold has the rules of a
color cell (`colorCellRule()` of `passes.ts`): `cbyte(byte / 255)` is the byte;
`abs(byte / 255 - c) <= t` of constants `c` and `t` is `byte == k` for the one
byte `k` that passes, `false` when none does, and stays when several do; `cbyte`
of a constant is its byte (`channelByte()` of `numerics/color-conversion.ts`,
the function of the interpreter's store); and a conjunction with a constant
`false` operand is `false`. A unit that holds a store calls `arrayNote` (the
store epoch of the engine and one state event) before each `call.host<k>` and in
a `finally` of `run()`.

The scan `callbackScan()` declines a read or a store in the body of a function
literal that is an operand or a value. `absent()` declines a discharge of a
record of a nominal type that is a tuple cell. The entry plan of such code has
`arrays: true`, and `restoreEntryPlan()` refuses it.

On GLSL (`shaderInputs` of `capabilities.ts`) an array is an input of the entry
and is read only: `lower-arrays.ts` declines every other use (`readOnly()`,
`heldValue()`), and integer cells whose range is outside ±2^24 (`exact()`). A
cell of one number is `arr.get` or `arr.get.int` (`.r` for an index on the real
lane, spelled alike), a tuple cell one `arr.get4` (a list of four integers, one
texel; the verifier knows its type), an element of it an `elem` of that read,
and the count `arr.len`. A `color` cell is one `arr.getcolor`, a color of the
space `rgb` (`colorSpaceOfOp()`): the texel divided by 255, or the texel of a
normalized texture as it is (`arr.getcolor.sampler2D`). For a tuple cell of a
nominal type the `arr.get4` is the record of that type (four integer fields, the
name and the field names), a vector of GLSL ("Records"); the verifier requires
its name to be the tag of the cell, and `absent()` declines a discharge of it.
After the passes, `holdArrays()` (`index.ts`) gives each array input the texture
of its cells in `IRType.storage` when it is not the default one (`isampler2D`
for signed integer cells, `sampler2D` for the names of the option `storage`,
bytes in a normalized texture) and, to a fixed point, to the parameters of the
functions it is passed to; it refuses an array that is not a parameter, a yield,
a read by another operation than an `arr.*`, and a parameter that two calls give
two textures. The printer spells `<op>.<storage>` as for a list in storage: one
helper per texture (`_gpu_ir_cell_f`, `_gpu_ir_cell_u`, `_gpu_ir_cell_i`,
`_gpu_ir_cell_n`, `_gpu_ir_cell4_u`, `_gpu_ir_cell4_n`), with the index test of
`at` against the uniform `$0_count`. An array parameter is declared as its
sampler and its count (`highp usampler2D A, int A_count`), and a call passes
both (`Syntax.call` takes the types of the arguments); `GlslResult.parameters`
lists the sampler, then the count
(`{ input: 'A', name: 'A_count', type: 'int', count: true }`), in the order of
the parameters of `f`. `holdStorage()` leaves an array to `holdArrays()` on GLSL
only; the JavaScript slice keeps its refusal of a `storage` hint on an array.
`adapter-glsl.ts` reports `lowered` (the sampler: `highp usampler2D`,
`highp isampler2D` or `highp sampler2D`) and `count` in `freeSymbolTypes`, and
declines a constant index that is 0 or not an integer, another input spelled as
the sampler or the count of an array, and a `vars` entry of an array.

## How to add

- An operator: one row in `OPERATORS`; a spelling in `JS.ops` and `GLSL.ops` for
  each new IR operation (`op.int` falls back to `op`), in `JS_BIGINT.ops` when
  it is exact on `bigint` values (a new helper of `bigint-runtime.ts` also has
  its entry in `HELPER_FAILURES`, which gives the effect of the operation in the
  mode), and in `JS_INTERVAL.ops` when a kernel of `_IA` encloses it. A target
  with no spelling declines the operation.
- A list-reading operator: a row with a `'list'` operand (as `At`), or a
  reduction in `REDUCTIONS` (it reads its list through a source).
- A construct: one case in `lower.ts`. A construct with a body is a region row
  in `REGION_ROWS` (arguments, parameters, result types) and a region spelling
  per target; no new instruction kind.
- A pass: a function over `rewrite()` that asks `effects.ts` first.
- A target: a `Syntax` (operation spellings, region spellings, types, statement
  forms) and a `Profile` in `TARGETS` (`lanes`, `rank`, `runtimeLengths`,
  `draws`, `frames`, `recursion`, `elementwise`). `admits()` is the one check.
  Also a row in `CAPABILITIES` (`capabilities.ts`) for each of its modes.
- A mode: a row in `CAPABILITIES`. The lowering tests a field of the record
  (`can.records`), never the name of a target or a mode. Use the field that
  states the reason of the test, and add one when no field does.

## Limits

- A program for which the walk lowers more than 50,000 nodes declines
  (`NODE_LIMIT`, `lower.ts`); a list of numbers held whole ("Lists") is one
  node. A shared node is lowered once per region, so the two arms of an `If`
  that both read a shared graph lower it once each: a chain of such `If`s
  (CE-584) would otherwise grow exponentially.
- The printer names a value whose text would nest more than 64 inlined values
  (`INLINE_DEPTH`, `print.ts`): it writes an inlined value by recursion, and
  `Max` of 1,000 operands is a chain of 1,000 `max`. A program on which a walk
  of the pipeline still exceeds the call stack (a tree of depth 20,000)
  declines: "an expression too deep to compile".
- The `fold` pass writes the element of an operation on lists (`elem` of an
  `add` of points) once per list and index in a region and the regions in it,
  not once per path of a shared graph.
- On JavaScript (not in the complex mode) `scalarize` writes an element-wise
  operation of at most 16 elements one element at a time (the short lists of
  "Lists"); a longer one stays element-wise.
- On GLSL, addition, subtraction, negation and multiplication by a scalar can
  use native numeric vector operators for two to four elements when the program
  has no sampler-backed list. Otherwise `scalarize` writes one expression per
  element for a list of at most 64 elements (`SCALARIZE_LIMIT`); over a longer
  list, an array or a list in storage, the operation declines (`2·E` for
  `E: list<real^65>`), as the text would grow with the length. A reduction or an
  `At` of such a list is a loop or a read and compiles.
- A loop or a build of 2^32 iterations or more throws on JavaScript (a build of
  a literal count below 2^32 prints no test); GLSL clamps its `int` bounds to
  ±2^30, and writes a literal bound as that `int`. A scalar sum `a + ((-c) · y)`
  of a negative constant `-c` is printed `a - (c · y)`, the same IEEE value.
  GLSL has no run-time length, region, draw, frame or recursion; a build of a
  constant length is written out (at most 4,096 elements in a program).
- A list of lists of run-time length (other than an input's outer list), a
  string seed and `Random` of a domain decline.
- A `real` local declared or assigned a value outside its type (NaN, a complex
  number) is an error of the interpreter; the compiled code goes on with the
  value, and can overwrite it (`Block(Declare(t, real, Sqrt(x)), t := 2, t)`
  gives 2 at x = -1).

## Options and results

`compile()` compiles every built-in target with this pipeline; all the glue is
in `adapter.ts` (JavaScript), `adapter-glsl.ts` and `adapter-interval.ts`, and
`compile-expression.ts` dispatches to them.

- **A decline** (`Decline`, also a refusal of the target) is a public diagnostic
  with the head in `operator` and the node in `value`. Its code names the reason
  when the `Decline` has one (`lower-context.ts`): `'static-type-error'`,
  `'unsettled-shape'` (a shape not settled at compile time),
  `'possible-nothing'`, `'bigint-lane'`, `'lane-mismatch'` (a complex value
  where a real one is declared), `'unsupported-mode'`; otherwise, for a
  capability the pipeline does not have, `'outside-profile'`. An input with no
  type (`UntypedInputs`) is `'untyped-input'` ("Inputs" above); any other error
  of the pipeline (`SliceInternalError`, a printer error) is a
  `'compile-error'`. Both follow `fallback`: the interpreter, or a throw with
  `fallback: false`. A `CancellationError` is thrown as it is.
- **Options.** One table classifies every option of `compile()` (`IR_OPTIONS` in
  `adapter.ts`; `compile-expression.ts` fails the type check when an option has
  no class). Mapped: `iterationBudget` ("Loops and the runtime"), `vars`
  (below), `quadrature` (`'adaptive'`; `'monte-carlo'` declines), `entryChecks`
  (the entry plan of the runtime, `checkEntry()`: a `{re, im}` value for a
  scalar real or integer input or parameter, and a string or a typed array for a
  list input, throw a `TypeError` that names it; another value outside the
  declared type gives an unspecified result; a number for a scalar complex input
  or parameter is converted to `{re, im: 0}`, also with `entryChecks: false`; a
  conversion copies the own properties of the inputs object, so an inherited
  input or a getter is then lost, a known limitation), `mode: 'complex'` and
  `mode: 'bigint'` (reported in the result's `mode`; "The `bigint` mode"),
  `cse: false` (the passes without `cse`), `constantFold: false` (the lowering
  evaluates no closed sub-expression with `N()`, and the `fold` pass is off),
  `symbolDeps` (the user functions compiled in and the names whose value the
  code holds, `captures`) and `varsObjectRefs` (the inputs read from the inputs
  object, filled also when a literal declines for a free name). Admitted with no
  effect: `storage` on JavaScript (`CompilationOptions.storage`),
  `mode: 'strict'`, `profile: 'ir'` and `callerLocals`. The options `target`,
  `functions`, `operators`, `imports`, `preamble`, `strictTypes` and `broadcast`
  throw an error that names the option. `vars` declines in the `bigint` mode.
- **`vars`.** A mapped name is read as the host's text at each use, in program
  order (an effectful operation, so `w - w` with `w: '_.draw()'` calls `draw`
  twice), in the scope of the entry, where `_` is the inputs object; a list
  operator, an integrand and a numeric derivative do not decline it as an effect
  of an element, a sample or a point of the stencil ("Lists"), so a `vars` text
  must give the same value at each read. The mapping wins over the engine's
  value of the name and is never folded; a local of the same name shadows it.
  Its lane is the name's type (a wide or `any` type is a real). A read in a root
  function literal (no such scope), or in a user function of a text other than a
  read of the inputs object (see "User functions"), a call of a mapped name, a
  list or complex type, and a text with `$` or `$#` and a digit (a placeholder
  of a spelling) decline. A mapped name whose text the code holds is in
  `freeSymbols` ("The report of the inputs").
- **Calling convention.** The result is `calling: 'expression'`, `run(inputs)`,
  or, for a root `Function` literal, `calling: 'lambda'`, `run(a0, a1, …)`, the
  convention of `implicitCompile()`; a literal of no parameter (`Function(42)`)
  is a `lambda` too. A literal whose body reads a free name declines: that
  convention has no object for it (`compileSlice()` itself takes one after the
  arguments). A name that the host gave as an input (a name of `inputs` or of
  `symbolic`, CE-1954, `entryInputs()`) does not decline on JavaScript: that
  host calls `run(a0, a1, …, inputs)`, with the inputs object after the
  arguments (after the arguments of the host too when the literal assigns a
  variable, `assigningRun()`). The entry plan of the arguments holds the plan of
  that object (`EntryPlan.inputs`: its index and a `vars` plan), which `run()`
  and `load()` check as the inputs object of an expression; the interpreter
  fallback of a declined literal takes the same arguments (`interpreterRun()`;
  of a literal with a rest parameter, the inputs object is the last argument
  when it is an object that is not a list, a complex number or a colour). For an
  input that is a captured local of a block, the fallback writes the value in
  the activation that the function value keeps for the time of the run, so that
  every function of the block reads it, and writes the held value back (a
  constant local too: its entry of the activation is emptied before each of the
  two writes). On interval-js a literal that reads an input declines. The inputs
  of an expression are in `freeSymbols` and `varsObjectRefs`. A root literal
  that assigns a variable of the scope of the compilation (`s = s + t` with `s`
  a variable of the engine, not a local or a parameter of the literal;
  `assignedNames()` of `lower.ts`) has the name in `assigns`
  (`Program.assigns`): on the plain JavaScript target, for a variable of a
  declared type of the lane `real`, `integer` or `boolean`, the name is a local
  whose value is a positional parameter after the arguments (a list of such
  values of no stated length, CE-1662: its length and the list, bound as a list
  local written whole, `wholeLocal()`, whose length a write can change; a list
  of lists of two lengths not stated, CE-1721: the host's array of arrays of the
  lane `rows`, bound as a local of the lane of its elements (`Binding.grid`)
  that only an `Assign` that is a statement of the body writes, with a list of
  rank 2 of that lane, which the entry returns and `run()` writes back as a
  `List` of `List`s), its stored value is hidden while the body is lowered
  (`withVarsValuesHidden()`), and the entry returns the array of the value of
  the body (NaN for a body that ends in an assignment) and the value of each
  name after it. `run()` reads each value in the engine before the call and
  writes the new values back after it (`assigningRun()` of `adapter.ts`); the
  result is not `shippable`, and `implicitCompile()` gives no result for it.
  Another target, the interval and `bigint` modes, an inferred type, a constant
  and another lane decline. A user function that the body calls, itself or
  through its calls, can read and write such a scalar name (CE-1776):
  `assignedNames()` scans the body of each user function that is called, where a
  name counts when it resolves to the variable (`definitionIn()`), and
  `Lowering.stateOf()` gives the names that each function reads and writes; the
  `facts()` of a call count them. The function captures each name that it uses
  at the start of its body (so that an arm rebinds a binding of the frame,
  `arm()`), and when it writes one its IR function returns the record of the
  value of the body and of each name it writes; the call reads the fields and
  rebinds the names (`Lowering.stateWrite()`). A `Loop` carries such a name, as
  it carries a local (`loop()`). A function named as an operand (`Map(f, L)`,
  `namedUser()`) is scanned as a call, and the facts of the symbol count its
  names. A call of a protocol method is scanned as a call of each implementation
  that a value of the static type of its receiver can select
  (`implementations()` of `lower-protocols.ts`, with the keys that `dispatch()`
  gives them; CE-1917), and its facts count their names. Of a receiver of no
  stated type, every implementation is scanned, so one that the call never
  selects can make the compilation decline. A call of a function that the scan
  did not reach (a function value) that reads such a name declines (`free()`),
  and so does a lazy collection that reaches such a function (a call of a
  protocol method too) and reads no variable of the engine (`readsVariableIn()`,
  the interpreter's rule of listing, without the names that the program binds).
  A write in a loop frame (a `Sum`, a callback of `Map`), a call that maps over
  a list (`mapOver()`), a recursive writer and a list name written by a function
  decline. A name of type `color` is such a name too (CE-1987): its positional
  parameter is the host's colour object that `readAssigned()` makes of the value
  (the space of its head), read in sRGB by `color.in` (`COLOR_INPUT`, `mixed`),
  and `writeAssigned()` writes back the head of the space of the new value
  (`boxValue()`); around a call of the host, `state.stage.color` and
  `state.get.color` followed by `color.in`. A write of a `mixed` colour (one
  that can be the value read, `mixedWrite()`) declines: the interpreter keeps
  the head of that value. With staged writes the values that the entry returns
  are not written back, so only a staged write is checked. A name that holds an
  array of machine cells is such a name too (`Assigned.array`): a positional
  parameter of its array type, a local that an `Assign` binds to another array
  of the same cells, whose reference the entry returns and `run()` writes back.
  A call of a function of the host or an array allocation in such a literal
  publishes earlier assignments. Each executed assignment stages its value with
  `state.stage`. The runner publishes the staged values before the host call and
  publishes any remaining values at successful return. After the call,
  `state.get` reloads each value that the host could have changed
  (`readAssigned()`). The staging and reload operations are effectful so they
  execute in program order. The `facts()` of the call count every name, so a
  `Loop` carries them and the arms of an `If` give them; a user function that
  calls the host, itself or through its calls (`assignedNames()` records it as
  `host` of `stateOf()`), reads and writes every name that is not a list. A list
  name, and a call in a loop frame (a `Sum`, a callback of `Map`), decline. A
  warning of a random frame is in `warnings` (`kind: 'correctness'`). `profile`
  is `'ir'`.
- **Stored code.** The result has the fields of stored code
  (`StoredJavaScript`): `preambleOnce` (and `preamble`, the same text) holds the
  helpers and the user functions, `code` is the body (an expression of the
  inputs object `_`, or the function of a literal). A body consisting of one
  return uses the returned expression as `code`. Bodies with statements use an
  immediately invoked function. `runtimeVersion` is `RUNTIME_VERSION`, and
  `entryPlan` holds the inputs that a loader checks (`checkEntry()`: the
  conversion of a number for a complex input, and with `entryChecks` the
  refusals above; `lists` and the scalar `booleans` tell a batch loader which
  inputs are shared lists and boolean columns). For a literal with helpers,
  `code` evaluates them and gives the function, and `callCode` is the function
  alone, so a lambda loads from `code` alone. `reconstructionDigits` is the
  count of digits to which the exponent of a negative base is read; a loader
  sets it around each call, and `run()` reads the engine's current count, the
  same unless the precision changes between the compilation and the call.
  `createJavaScriptRuntime().load()` and a worker of the kernel pool load it;
  `run()` is built as `load()` builds it: the same two-stage runner
  (`twoStageRunner()`, over the engine's runtime source), the same entry plan
  (`checkEntry()`) and the same result convention (`normalizeRunResult()`), so
  `run()` and loaded code agree by construction. `shippable` is false for code
  that draws or integrates (`isShippableCode()`) and for a `vars` text that is
  not a read of the inputs object (`readsVarsObject()`: `_.E` is shippable).
  There is no `pure`.
- **The report of the inputs.** The same rule on JavaScript, GLSL and
  interval-js (`inputReport()` of `adapter.ts`). `freeSymbols` holds the names
  that the code reads: the inputs of the entry (a parameter of the entry that is
  not a length or a positional one) and the names of `vars` whose text the code
  holds (`hostReads()`, in a function body too; on GLSL a name of `vars` is a
  parameter), in the order the lowering first reads them (`Program.inputs`), so
  a name read only in the body of a user function comes after the names of the
  expression read before the call. A name whose value the code holds as a
  literal is not read: it is in `symbolDeps`. A program that reads no input, a
  constant predicate too, has `[]`. `freeSymbolTypes` has an entry for each name
  of `freeSymbols`: `type` is the declared type of the binding read at the entry
  (for a name read only in a function body, the binding in the scope of the
  compilation, or the type the `inputs` option gives it) when that binding
  declares one (also a binding of a scope popped before `compile()`:
  `u: real<0..5>` stays `real<0..5>`), with `provenance: 'declared'`, else the
  engine type that the lowering gives the input, with `'inferred'`, spelled as a
  declaration (`declaredTypeText()`); `lowered` is the type that the code reads
  it as, from the IR type of its parameter or the lane of its `vars` read: on
  JavaScript `number`, `boolean`, `complex` (a complex input, in the complex
  mode an input of type `number` too), `color`, `point` for a tuple, `array` for
  another list; on interval-js the same with `interval` for `number`; on GLSL
  the type of the parameter (below).
- **Batches and `runAsync()`.** The result of an expression (not of a literal)
  has `broadcast()`, `broadcastAsync()`, `willUsePool()`, `runAsync()` and
  `willParallelize()`, and `broadcastOutputs` for a type of more than one value
  per cell, built by generic functions (`broadcastNumbers()`,
  `broadcastNumbersSlice()`, `makeBroadcastAsync()`, `makeWillUsePool()`,
  `makeRunAsync()`, `makeWillParallelize()`) over the raw call of the code, its
  entry plan and the result as stored code, which a worker loads. Each cell is
  the value of `run()` at that cell; a list input is shared by the cells, also
  with `entryChecks: false`. In the `bigint` mode a batch is refused with an
  error. A live synchronous strict JavaScript `broadcast()` on a grid of two
  Float64 axes may generate a loop for that axis order on first use. For
  straight-line arithmetic with unary Math calls such as `Sin(x) * Cos(y)`, it
  computes row values once per row and saves at most one array of column values.
  Paired cells, branches, host bindings, stored code and asynchronous calls keep
  the generic path.

  `runAsync()` (`run-async.ts`; design note
  `docs/plans/2026-11-18-ir-parallel-for-and-list-locals.md`, section 6) sends a
  `parallel for` to the worker pool. After the passes, `outline()`
  (`outline.ts`) reads the program, in the default mode with no
  `iterationBudget` and for an expression; it changes nothing, so `run()` and
  `code` are those of a program with no pool. It takes a loop marked `parallel`
  at a waiting position (its enclosing regions, up to its function's body, are
  `if` arms and bodies of loops that are not marked) whose accumulators it
  admits: each carried value a real or an integer to which the body only adds
  (each value of the body has at most one root, the carried parameter from which
  it accumulates through `add`, an `if` whose two arms yield that root, or an
  inner loop whose body yields its own parameter there; any other read of a
  value with a root fails), and each array defined outside the loop that the
  body writes a real or integer list whose only uses are triples
  `set(L, k, add(get(L, k), e))` of one index in one region. Its worker program
  is a root function literal of `i0`, `i1`, `lo` and the values that the body
  reads from outside (a constant is copied), whose body is the same `loop` with
  a `window: [i0, i1]` (the passes `i0 <= i < i1` of `run()`'s count, the index
  of pass `i` being `lo + i`), each scalar accumulator from `-0` and each list
  accumulator a new `Float64Array` of `-0` (the region row `zeros`), and which
  returns the partial sums, then the partial arrays (`tuple`). It is printed by
  `printJavaScript()` with no passes, so a worker runs the IR of `run()`'s pass;
  a loop whose worker program is not shippable (`isShippableCode()`) or reads a
  name of `vars` runs in order. A function waits when it holds such a loop or a
  waiting call of a function that waits (a fixed point); with the entry waiting,
  `printProgram()` prints the asynchronous text (`Wait`): each function that the
  entry reaches through waiting calls as `async <name>$async`, whose waiting
  calls are awaited, and each pool loop as
  `_run.loop(id, lo, hi, [values], [lists])`, then the loop of `run()` when it
  gives `undefined`, else the wait and `_run.addNumber()` / `_run.addList()`.
  Every wait is `_run.r(await _run.s(p).then(_run.ok, _run.fail))`, and every
  `async` function ends with `_run.d()` in a `finally`: the caller's digits and
  deadline frame are current whenever the program does not run. The text is
  built over the same `preambleOnce` at the first call of `runAsync()`. The
  driver (`_run.loop`) checks the pool, a step budget, `minPasses` and the size
  of the private lists, splits the passes into one sub-range per worker, sends
  each with the deadline of the frame current at the call, runs a sub-range that
  a worker did not complete again on the calling thread, and reports the route
  to `onLoop`. `willParallelize()` is true when the program has a pool loop and
  the pool is usable.

`compile(expr, { to: 'glsl' })` (`adapter-glsl.ts`) takes a scalar result (real,
integer, boolean, or complex, a `vec2`: "The complex lane") or a list of stated
length (a point, as `vec2(cos(t), sin(t))`, or a `float[n]`) of inputs that are
scalars or lists of a stated length (`tuple<real, real>`, `list<real^3>`;
`list<real^6>` is a `float[6]`; by a rule of the target, `At` with a constant
index after the passes (a folded one too) that is 0, not an integer or past the
stated length of its list (an input, a list in storage, a literal, in the entry
or in a user function) declines, where JavaScript gives NaN, so that a host can
key a retry on the refusal; a run-time index keeps the read that is NaN
outside), or a colour (a `vec4` of its three channels and its alpha, in the
space that `resultColorSpace` names; "The colour lane"). The result has no
`run`; `code` is an expression, or statements that end in `return …;`, in which
an input is its bare name (the option `bareInputs` of `compileSlice()`; the host
declares the uniform or the parameter); `preamble` holds the helpers and the
user functions, named `_gpu_ir_…` and `_fn_ir_…` in the GLSL syntax (a host that
joins two compilations renames by `_gpu_` and `_fn_`); a float literal is the
shortest decimal that reads back as the same float32 and is not above the
largest float (`0.1`, `250.0`, `1.1754944e-38`; the largest float is
`3.4028234663852886e+38`, since `3.4028235e+38` is above it and a compiler can
read it as Infinity), so a table of 1,024 numbers in [0, 1) takes about 12
characters per element; `freeSymbols` and `freeSymbolTypes` follow the rule of
every target ("The report of the inputs"), with as `lowered` the GLSL type of
the entry parameter, which the host binds the uniform as (`float`, `bool`,
`vec2`, `bvec3`, `float[6]`; `vec2` for a complex input, `vec4` for a colour
input); `warnings` holds the `float32-unsafe-argument` warning
(`kind: 'correctness'`, `value` the operand), once per operand of a `Mod` or a
`Fract` in which a constant of magnitude 1000 or more amplifies a trigonometric
value (the rule of `isAmplifiedTrig()`, with a memo per node:
`amplifiedTrigMemo()`, linear in a shared graph), in the expression and the
bodies of the user functions it calls (each node once); there is no exact sine
hash and no `float32Bounds`, so such an operand warns also where an exact form
exists, except in a `Mod` or a `Fract` that is closed as a whole (numbers and
library constants under library rows that are not effectful,
`Mod(10000·Sin(100000), 1)`), which the lowering folds in doubles: it warns only
with `constantFold: false`. A closed operand of a `Mod` by an input is not
folded and warns (`Mod(10000000·Sin(1), x)`); `unsupported` is empty, `mode` is
`'strict'` (`'complex'` in the complex mode), `profile` is `'ir'`. A name of
`vars` is an input whose read is the host's text (`x + y` with
`vars: {x: 'u_x'}` is `(u_x + y)`, and `x` stays in `freeSymbols` with its
type): a name, a member or an element of one (`u_x`, `u.P`, `u[0]`), which calls
nothing and is spliced at each read; a read in a user function is passed as any
input (see "User functions"). Another text, a text with a name that is a GLSL
word or holds `__` or a `gl_` prefix (`u.sample`, `u.gl_x`), a text whose first
name could not be an input name (below), and a name that has a value in the
engine decline. `storage: { S: 'sampler2D' }`: the list input `S` (of numbers,
of a stated length) is held by the host in a texture (a single-channel float
texture, one element per texel, row-major from texel (0, 0), of any width, read
at level 0 with no filtering; the host declares `uniform sampler2D S;` and
`precision highp sampler2D;`). After the passes, `holdStorage()` (`index.ts`)
marks `S` and, to a fixed point, the parameters of the functions it is passed to
(`IRType.storage`): each read must be the list operand of `elem` or `at`, which
the printer spells `elem.sampler2D` and `at.sampler2D` (one helper
`_gpu_ir_texel(v, k)` for every length; `at` keeps the rule of `At`, NaN
outside), or an argument of a call whose parameter is then a `sampler2D`. An
`At` indexed directly by a loop counter uses the unchecked element read when
positive literal loop bounds prove the index is within the stated list length.
`At(S, k)`, a reduction, an element-wise operation (scalarized to reads) and a
user function that reads `S` or takes it as a list argument compile; `S` as a
value (a result, an arm, a yield), a function called with `S` and with another
list, and a `vars` text for `S` decline. `freeSymbolTypes.S.lowered` is
`float[7]` or `vec3` by its length. A function always takes the inputs that its
body reads as parameters ("User functions"); a call under a binder of the
input's name declines. Declined with `'outside-profile'`: a list result of a
user function of a run-time length, a root `Function` literal, loops whose
passes can exceed the budget ("Loops and the runtime"), and an input name that
is not a plain GLSL identifier, is a reserved word (`gpu-reserved.ts`), can be a
name of the printer (`v<digits>…`, `_gpu_…`, `_fn_…`) or is the name of a
function that the code calls; `mode: 'bigint'` is declined with
`'unsupported-mode'`. `fallback: true` then gives a result with no code, whose
`run` is the interpreter, and logs a warning (the console).
