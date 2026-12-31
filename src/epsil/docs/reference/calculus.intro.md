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
