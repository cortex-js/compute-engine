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

A limit asks what a function approaches. The quotient below is undefined
at zero, but approaches 1 from either side.

```epsil
limit(x => sin(x)/x, 0)
// ➔ 1
```
