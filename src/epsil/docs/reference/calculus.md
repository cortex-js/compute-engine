---
title: Calculus Reference
sidebar_label: Calculus
slug: /epsil/reference/calculus/
description: "The calculus library of Epsil: every definition with its Epsil spelling, MathJSON name, signature, and full description."
hide_title: true
date: Last Modified
# GENERATED FILE — do not edit. The entries come from the library
# definitions (src/compute-engine/library/) as `epsil doc` describes them;
# the introduction comes from calculus.intro.md when that file exists.
# Regenerate with `npm run doc` (scripts/build-library-reference.ts).
---
# Calculus

Choose the form of a derivative by what you want to do with it.
Use `D` to get an expression in a variable.

```epsil
D(x^3 + 2*x, x)
// ➔ 3x^2 + 2
```

Give `D` a function alone to get a function you can call at different points.
A function has its own variable, so a value of `x` in your program does not
matter.

```epsil
let x = 5
D(x => x^3 + 2*x)(2)
// ➔ 14
```

When you name a variable and give a function, the engine calls the
function at that variable. For example, `D(z => 5*z^2, t)` gives `10t`.
For a named function `f`, `D(f, x)` means `D(f(x), x)`.

For an antiderivative, give `integrate` the variable alone. For a definite
integral, supply the variable and both bounds as a tuple. In the second
example the answer is the change in the first result, `3^2 - 1^2`.

```epsil
integrate(2*x, x)
// ➔ x^2
```

```epsil
integrate(2*x, (x, 1, 3))
// ➔ 8
```

For a function, supply the bounds alone. The function can be a name.

```epsil
f(t) = 2*t
(integrate(f, 1, 3), integrate(x => 2*x, 1, 3))
// ➔ (8, 8)
```

The formula is about the name `x`, also in the formulas that it reads. The
other names have their values.

```epsil
let p = x^2
let a = 3
(D(p, x), D(a*p, x), integrate(p, x))
// ➔ (2x, 6x, 1/3 * x^3)
```

The point a limit approaches, the center of a series and its order are
values.

Even a familiar constant can be the variable in a formula.
`limit(i^2, i, 2)` gives 4. With a function, the point can be a constant.
`limit(cos, pi, 1)` approaches π from above and gives −1.

```epsil
let p = x^2
let a = 3
let n = 2
(limit(p, x, a), series(p, x, 0, n))
// ➔ (9, x^2)
```

When you omit the variable, pass a function. For a stored formula, name
the variable even if the formula has only one unknown. To update an older
call such as `D(x^2)`, use `D(x => x^2)` to get a function or `D(x^2, x)`
to get a formula.

```epsil
let p = x^2
let square = x => x^2
(D(p, x), D(square)(3))
// ➔ (2x, 6)
```

The derivative and the antiderivative are formulas in `x`, so they have the
value of `x` when it has one. `ReleaseHold` inserts a quoted formula.

```epsil
let p = Hold(x^2)
let x = 5
(D(ReleaseHold(p), x), integrate(ReleaseHold(p), x))
// ➔ (10, 125/3)
```

A limit asks what a function approaches. The quotient below is undefined
at zero, but approaches 1 from either side.

```epsil
limit(x => sin(x)/x, 0)
// ➔ 1
```

Each definition is listed under its Epsil spelling (the MathJSON name when
it has none), with its signature in the engine's type syntax. The
[Standard Library](/epsil/library/) page is the one-page index of every
category.

## Definitions

### bigO

MathJSON `BigO` · `(value) -> number`

- argument 1 — The order of the remainder, usually a power of the variable. Sample: `x^3`.

Landau big-O remainder term. Inert; a numeric approximation (.N()) keeps the term and approximates its operand. Strip it with Normal.

```epsil
N(x / 3 + bigO(x^2))
// ➔ 0.333333333333333333333 * x + BigO(x^2)
```

```epsil
normal(1 + x + bigO(x^2))
// ➔ x + 1
```

### circleContour

MathJSON `CircleContour` · `(center: complex, radius: real, orientation: integer?) -> expression`

- `center` — The center of the circle. Sample: `0`.
- `radius` — The radius of the circle; a radius that is not positive leaves the integral unevaluated. Sample: `1`.
- `orientation` — 1 for counterclockwise, -1 for clockwise; by default, 1. Sample: `-1`.

Closed circle: center, positive radius, optional orientation (+1 or -1).

```epsil
contourIntegrate(1/z, z, circleContour(0, 1))
// ➔ 2i * pi
```

```epsil
contourIntegrate(1/z, z, circleContour(0, 1, -1))
// ➔ -2i * pi
```

### circularIntegrate

MathJSON `CircularIntegrate` · `(function, limits+) -> number`

- argument 1 — The integrand. Sample: `z => 1 / z`.
- arguments 2, … — The variable and the contour, as `(z, contour)` or `(z, contour, Nothing)`; a limit of another shape leaves the integral unevaluated, and an operand that is not a limit is an error.

Closed-path integral. Evaluates supported explicit contours by the residue theorem.

```epsil
circularIntegrate(1/z, (z, circleContour(0, 1)))
// ➔ 2i * pi
```

### contourIntegrate

MathJSON `ContourIntegrate` · `(expression, variable: symbol, contour: expression) -> number`

- argument 1 — The integrand. Sample: `1 / z`.
- `variable` — The variable of integration. Sample: `z`.
- `contour` — The path: `CircleContour`, `RectangleContour`, `PolygonContour` or `RealLineContour`. Sample: `circleContour(0, 1)`.

Symbolic integral over an explicit closed contour or the real line (`realLineContour`), using the residue theorem.

```epsil
contourIntegrate(exp(z)/z, z, circleContour(0, 1))
// ➔ 2i * pi
```

```epsil
contourIntegrate(1/(x^2 + 1), x, realLineContour())
// ➔ pi
```

### D

`(expression, variables: symbol*) -> expression`

Differentiate a formula with respect to one or more variables.

D(e, x) is the derivative of the expression e with respect to x. The formulas that e reads are formulas in x; the other names have their values. For a function f, D(f, x) means D(f(x), x).

D(f) returns the derivative as a function.

D(x =&gt; x^2)(3) gives 6.

### dSolve

MathJSON `DSolve` · `(equation: expression, dependent: symbol, variable: symbol) -> expression`

- `equation` — The differential equation, or a list of the equation and its initial conditions; without initial conditions the solution has arbitrary constants. Sample: `[D(y(x), x) == y(x), y(0) == 2]`.
- `dependent` — The unknown function, or a list of them for a system. Sample: `y`.
- `variable` — The independent variable. Sample: `x`.

Solve a differential equation symbolically. The independent variable stays symbolic even if it has an assigned value.

```epsil
dSolve([D(y(x), x) == y(x), y(0) == 2], y, x)
```

```epsil
dSolve(D(y(x), x, x) == -y(x), y, x)
```

### derivative

MathJSON `Derivative` · `(function, order: integer<0..>*) -> function`

- argument 1 — The function to differentiate. Sample: `sin`.
- `order` — The nonnegative integer order of the derivative. With several orders, give one for each argument of the function (`1, 0` is the partial derivative in the first argument); by default, 1. Sample: `2`.

Derivative operator that returns a derivative function.

```epsil
derivative(sin)
// ➔ (x) => cos(x)
```

```epsil
apply(derivative(x => x^3, 2), 1)
// ➔ 6
```

### integrate

MathJSON `Integrate` · `(function, limits*) -> function | list<tuple> | number | tensor | tuple`

- argument 1 — The integrand. Sample: `x => x^2`.
- arguments 2, … — The variable of integration, alone for an antiderivative or with its bounds as `(x, a, b)`; several limits give a multiple integral.

Integrate a formula with respect to the named variable.

Integrate(e, (x, a, b)) integrates the expression e over x. The formulas that e reads are formulas in x; the other names have their values.

Integrate(f, a, b) integrates a function, as in Integrate(x =&gt; x^2, 0, 1).

Integrate(f) returns an antiderivative as a function.

```epsil
integrate(x^2, x)
// ➔ 1/3 * x^3
```

```epsil
integrate(sin(x), (x, 0, pi))
// ➔ 2
```

### interpolatingFunction

MathJSON `InterpolatingFunction` · `(list<any>, number?) -> number`

- argument 1 — The coefficient table, one row `[x0, h, r1, r2, r3, r4, r5]` per step: its start, its width and the five coefficients of its interpolant. Sample: `[[0, 1, 1, 2, 0, 0, 0]]`.
- argument 2 — The point where the solution is evaluated; a point outside the covered interval is clamped to it. Sample: `0.5`.

Piecewise-quartic dense-output interpolant of a numeric ODE solution (produced by `ndSolveFunction`). The first operand is the per-step coefficient table; applied to a number, it evaluates the solution there (clamping to the covered interval outside it). Stays symbolic for a non-numeric argument.

```epsil
interpolatingFunction([[0, 1, 1, 2, 0, 0, 0]], 0.5)
// ➔ 2
```

### jacobianMatrix

MathJSON `JacobianMatrix` · `(fs: any, variables: any?) -> value`

- `fs` — The list of expressions to differentiate, one row each, or a single expression for its gradient. Sample: `[x * y, x + y]`.
- `variables` — One variable per column. Omit this list to use the parameters of a function `fs`. Sample: `[x, y]`.

JacobianMatrix(fs, variables): the matrix of partial derivatives ∂fᵢ/∂xⱼ, one row per function and one column per variable.

`fs` is a list of expressions, or an expression whose value is a list. Any other expression is the gradient case: the result is the flat vector [∂f/∂x₁, …, ∂f/∂xₙ].

For a formula, give `variables` as a list of symbols. A function supplies its own parameters in declaration order. A list of functions can omit the variables when all share the same parameter names and order.

Use `evaluate(vs)` for a stored list of columns or `[x, evaluate(v)]` for a computed column.

```epsil
jacobianMatrix([x^2 * y, x + z], [x, y, z])
// ➔ [[2x * y,x^2,0],[1,0,1]]
```

```epsil
jacobianMatrix(x^2 * y, [x, y])
// ➔ [2x * y,x^2]
```

### limit

MathJSON `Limit` · `(function, point: number, direction: number?) -> number`

- argument 1 — A function, or a formula with an explicit variable. Sample: `x => sin(x) / x`.
- `point` — The point that the variable approaches, possibly `Infinity` or `-Infinity`; in the form `Limit(f, x, a)`, the variable. Sample: `0`.
- `direction` — 1 for the limit from above, -1 for the limit from below; by default, the two-sided limit, which stays unevaluated when the one-sided limits differ (its numeric value is `NaN`); in the form `Limit(f, x, a)`, the point, and the direction is a fourth argument. Sample: `1`.

Limit of a function.

Limit(e, x, a) is the limit of the expression e as x approaches a. The formulas that e reads are formulas in x; the other names have their values. Limit(f, a) takes a function, as in Limit(x =&gt; x^2, 3).

The point and direction are values in the enclosing scope.

The variable is bound: it never takes the value assigned to a symbol of the same name.

The limit does not use the value 1 of 0^0: in a limit, 0^0 is an indeterminate form. The limit of x^x as x approaches 0 from above is 1, and the limit of 0^x is 0. A limit that does not exist is NaN under N().

```epsil
limit(sqrt, 3)
// ➔ sqrt(3)
```

```epsil
limit(sin(x)/x, x, 0)
// ➔ 1
```

```epsil
limit(x => 1/x, 0, -1)
// ➔ -oo
```

### Limits

`(index: symbol, lower: value, upper: value, step: value?) -> tuple`

Limits of a function

### nd

MathJSON `ND` · `(function, at: number) -> list<number> | number | tuple`

- argument 1 — The function to differentiate, given as a function value. Sample: `x => x^3`.
- `at` — The point where the derivative is evaluated; a symbol with no value leaves the call unevaluated. Sample: `2`.

Numerical derivative evaluated at a point.

Supply a function, as in ND(x =&gt; Sin(x), 1) or ND(Sin, 1).

ND(e, x, a) names the variable: the formulas that e reads are formulas in x.

```epsil
nd(sin, 1)
// ➔ 0.5403023058595877
```

```epsil
nd(x => x^3, 2)
// ➔ 12.000000000000004
```

### ndSolve

MathJSON `NDSolve` · `(equation: expression, dependent: symbol, limits: symbol | tuple, initial: number, steps: number?) -> list`

- `equation` — The differential equation, or a list of first-order equations for a system. Sample: `D(y(x), x) == y(x)`.
- `dependent` — The unknown function, or a list of them for a system. Sample: `y`.
- `limits` — The independent variable and the interval of integration, as `(x, start, end)`; `end` may be below `start`. Sample: `(x, 0, 1)`.
- `initial` — The value of the solution at the start of the interval, or a list of values for a system. Sample: `1`.
- `steps` — The number of intervals between the sample points of the result, a positive integer; by default, 100. Sample: `4`.

Numerical differential equation solver.

```epsil
ndSolve(D(y(x), x) == y(x), y, (x, 0, 1), 1, 4)
```

### ndSolveFunction

MathJSON `NDSolveFunction` · `(equation: expression, dependent: symbol, limits: symbol | tuple, initial: number) -> function`

- `equation` — The differential equation. Sample: `D(y(x), x) == y(x)`.
- `dependent` — The unknown function. Sample: `y`.
- `limits` — The independent variable and the interval of integration, as `(x, start, end)`. Sample: `(x, 0, 1)`.
- `initial` — The value of the solution at the start of the interval. Sample: `1`.

Numerically solve an ordinary differential equation and return the solution as an applicable function (a `Function` literal wrapping an `interpolatingFunction`), usable at any point of the integration interval. Same arguments as `ndSolve`, without the sample count.

```epsil
apply(ndSolveFunction(D(y(x), x) == y(x), y, (x, 0, 1), 1), 0.5)
```

### nIntegrate

MathJSON `NIntegrate` · `(function, lower: number, upper: number) -> number`

- argument 1 — The integrand, given as a function value. Sample: `x => x^2`.
- `lower` — The lower bound, possibly `-Infinity`; a lower bound above the upper bound gives the negated integral. Sample: `0`.
- `upper` — The upper bound, possibly `Infinity`. Sample: `1`.

Numerical approximation of a definite integral.

NIntegrate(f, a, b) integrates a function, as in NIntegrate(x =&gt; x^2, 0, 1).

NIntegrate(e, (x, a, b)) names the variable of the expression e.

```epsil
nIntegrate(x => exp(-x^2), 0, 1)
// ➔ 0.7468241328124271
```

### nLimit

MathJSON `NLimit` · `(function, point: number, direction: number?) -> number`

- argument 1 — The expression, function literal or function name whose limit is approximated. Sample: `x => sin(x) / x`.
- `point` — The point that the variable approaches, possibly `Infinity` or `-Infinity`. Sample: `0`.
- `direction` — A positive number for the limit from above, a negative number for the limit from below, 0 for both sides (`NaN` when they differ); by default, from above. Sample: `1`.

Numerical approximation of the limit of a function.

NLimit(f, a) is the limit of a function at a, as in NLimit(x =&gt; x^2, 3).

NLimit(e, x, a) names the variable of the expression e.

```epsil
nLimit(x => (1 + 1/x)^x, Infinity)
// ➔ 2.718281828459045
```

```epsil
nLimit(x => abs(x)/x, 0, -1)
// ➔ -1
```

### normal

MathJSON `Normal` · `(value) -> value`

- argument 1 — The series; a value with no `BigO` term is returned unchanged. Sample: `series(sin(x), x)`.

Strip Big-O remainder terms from a series, yielding the truncated polynomial.

```epsil
normal(series(sin(x), x))
// ➔ 1/120 * x^5 - 1/6 * x^3 + x
```

### polygonContour

MathJSON `PolygonContour` · `(vertices: list<complex>, orientation: integer?) -> expression`

- `vertices` — The vertices of the polygon, in traversal order. Sample: `[1, i, -1, -i]`.
- `orientation` — 1 for counterclockwise, -1 for clockwise; by default, the orientation of the traversal order of the vertices. Sample: `-1`.

Simple closed polygon: a list of complex vertices in traversal order, with optional orientation override (+1 or -1).

```epsil
contourIntegrate(1/z, z, polygonContour([1, i, -1, -i]))
// ➔ 2i * pi
```

### rSolve

MathJSON `RSolve` · `(equation: expression, dependent: symbol, index: symbol) -> expression`

- `equation` — The recurrence, or a list of the recurrence and its initial values; without initial values the solution has arbitrary constants. Sample: `[a(n + 1) == 2 * a(n), a(0) == 3]`.
- `dependent` — The unknown sequence. Sample: `a`.
- `index` — The index of the sequence. Sample: `n`.

Symbolic recurrence equation solver.

```epsil
rSolve([a(n + 1) == 2 * a(n), a(0) == 3], a, n)
```

```epsil
rSolve(a(n + 2) == a(n + 1) + a(n), a, n)
```

### realLineContour

MathJSON `RealLineContour` · `(principalValue: boolean?) -> expression`

- `principalValue` — Whether the integral is a Cauchy principal value, which admits a simple pole on the real axis; by default, false. Sample: `true`.

The real axis from minus infinity to infinity. Pass True to explicitly request a Cauchy principal value.

```epsil
contourIntegrate(1/(x^2 + 1), x, realLineContour())
// ➔ pi
```

```epsil
contourIntegrate(1/x, x, realLineContour(True))
// ➔ 0
```

### rectangleContour

MathJSON `RectangleContour` · `(lowerLeft: complex, upperRight: complex, orientation: integer?) -> expression`

- `lowerLeft` — The lower-left corner of the rectangle. Sample: `-1 - i`.
- `upperRight` — The upper-right corner of the rectangle. Sample: `1 + i`.
- `orientation` — 1 for counterclockwise, -1 for clockwise; by default, 1. Sample: `-1`.

Closed rectangle: lower-left and upper-right complex corners, optional orientation (+1 or -1).

```epsil
contourIntegrate(1/z, z, rectangleContour(-1 - i, 1 + i))
// ➔ 2i * pi
```

### residue

MathJSON `Residue` · `(expression, variable: symbol, point: value) -> number`

- argument 1 — The function. Sample: `1 / (z^2 + 1)`.
- `variable` — The variable.
- `point` — The point; the residue is 0 at a point where the function has no pole. Sample: `i`.

Residue of a function at a point (the coefficient of (x-a)⁻¹ in its Laurent expansion)

```epsil
residue(1/(z^2 + 1), z, i)
// ➔ -i/2
```

```epsil
residue(exp(z)/z^2, z, 0)
// ➔ 1
```

### series

MathJSON `Series` · `(expression, variable: symbol?, point: value?, order: number?) -> function | number`

- argument 1 — The expression. The formulas that it reads are formulas in the variable; the other names have their values. Sample: `sin(x)`.
- `variable` — The variable of the expansion. Without it, the first operand is a function, and so is the result.
- `point` — The point of the expansion, possibly `Infinity`; by default, 0. Sample: `0`.
- `order` — The order of the last term kept, in powers of the distance to the point (of `1/x` at infinity), after which a `BigO` term stands; by default, 5. Sample: `3`.

Taylor series expansion of an expression about a point (or an asymptotic expansion at ±∞), including Laurent, Puiseux (fractional-power), and log-aware expansions at poles and branch points. Only essential singularities, irrational exponents, and nested/reciprocal logarithms are left unevaluated.

```epsil
series(sin(x), x)
// ➔ x - 1/6 * x^3 + 1/120 * x^5 + BigO(x^7)
```
