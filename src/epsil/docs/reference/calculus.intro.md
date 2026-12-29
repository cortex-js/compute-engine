Choose the form of a derivative by what you want to do with it.
Use `D` to get an expression in a variable.

```epsil
D(x^3 + 2*x, x)
// ➔ 3x^2 + 2
```

Use `derivative` to get a function you can call at different points.
Here `apply` evaluates the same slope at 2.

```epsil
apply(derivative(x => x^3 + 2*x), 2)
// ➔ 14
```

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

`D`, `integrate`, `limit` and `solve` also accept a function alone. The
function supplies the variable, so you do not write it. The derivative and the
antiderivative of a function are functions, which you can call.

```epsil
let f = t => t^2
(D(f), D(f)(3), integrate(f), integrate(f, 0, 1), limit(f, 2))
// ➔ ((t) => 2t, 6, (t) => 1/3 * t^3, 1/3, 4)
```

```epsil
solve(t => t^2 - 4)
// ➔ [2, -2]
```

A single name supplies its stored formula. Function parameters also supply
their arguments inside compound formulas. Other coefficients stay symbolic
unless you insert their values with `evaluate`. The mathematical variable
keeps its name.

```epsil
let p = x^2
(D(p, x), D(evaluate(p), x), integrate(p, x), integrate(evaluate(p), x))
// ➔ (2x, 2x, 1/3 * x^3, 1/3 * x^3)
```

The point a limit approaches, the center of a series and its order are
values. The first argument remains a formula in each case.

```epsil
let p = x^2
let a = 3
let n = 2
(limit(p, x, a), limit(evaluate(p), x, a),
 series(p, x, 0, n), series(evaluate(p), x, 0, n))
// ➔ (9, 9, x^2, x^2)
```

When you omit the variable, `D` infers it from the formula after processing
the stored formula. Both calls below differentiate with respect to `x`.

```epsil
let p = x^2
(D(p), D(evaluate(p)))
// ➔ (2x, 2x)
```

Use `ReleaseHold` to insert a quoted formula without evaluating it. Here
the stored formula and both results keep `x` symbolic.

```epsil
let p = Hold(x^2)
let x = 5
(D(ReleaseHold(p), x), integrate(ReleaseHold(p), x))
// ➔ (2x, 1/3 * x^3)
```

A limit asks what a function approaches. The quotient below is undefined
at zero, but approaches 1 from either side.

```epsil
limit(x => sin(x)/x, 0)
// ➔ 1
```
