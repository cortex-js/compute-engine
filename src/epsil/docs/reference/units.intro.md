The **units** library holds quantities (a value with a physical unit) and
the functions that convert, compare and inspect units. This introduction
gives the concepts you need before you read the entries.

## Writing a unit

Separate a number from its unit with a space. The unit keeps its meaning
even if a variable has the same name. With no space, `2m` multiplies by
the variable `m`, as does `2 * m`.

```epsil
2 m + 30 cm
// ➔ 2.3 m
```

Keep the factors of a compound unit together. In `3 kg*m/s^2` all three
names are units. In `36 km / h` the divisor is a variable. Use one factor
after the slash, with an integer power if needed. Write `9.81 m/s^2` or
`9.81 m/s²` for acceleration. In `2 m^2` the power applies to the unit.
To square the quantity, write `(2 m)^2`.

```epsil
unitConvert(36 km/h, "m/s")
// ➔ 10 m/s
```

Use `quantity` for a computed magnitude or a unit whose spelling is a
keyword. For instance, `quantity(2, "in")` gives two inches. The word
`in` in `2 in [1, 2]` still tests membership.

A unit is a name such as `m`, `km` or `h`, or a product, quotient or power
of names. Each unit operand of `quantity`, `unitConvert`, `isCompatibleUnit`
and `unitDimension` also accepts a string, which is read as a unit:
`"km/h"`, `"m/s^2"`, `"kg*m"`.

In a unit operand, a name is the unit also when it is the name of a
function, such as `min` (minute) or `lb` (pound). In another place, a bare
`min` is the function `min`.

```epsil
unitConvert(quantity(2, h), min)
// ➔ 120 min
```
