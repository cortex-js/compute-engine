---
title: Units Reference
sidebar_label: Units
slug: /epsil/reference/units/
description: "The units library of Epsil: every definition with its Epsil spelling, MathJSON name, signature, and full description."
hide_title: true
date: Last Modified
# GENERATED FILE — do not edit. The entries come from the library
# definitions (src/compute-engine/library/) as `epsil doc` describes them;
# the introduction comes from units.intro.md when that file exists.
# Regenerate with `npm run doc` (scripts/build-library-reference.ts).
---
# Units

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
after the slash, with an integer power if needed, or a group of units in
parentheses. Write `9.81 m/s^2` or `9.81 m/s²` for acceleration, and
`8.314 J/(mol*K)` for a molar heat capacity. In `2 m^2` the power applies to the unit.
To square the quantity, write `(2 m)^2`.

```epsil
unitConvert(36 km/h, "m/s")
// ➔ 10 m/s
```

A printed value has a dot between the factors of a unit. You can also write
this dot (U+22C5) after a number, in a unit string and in the unit operand of
a function, between two units with no space: `6 N⋅m` is `6 N*m`. After a pipe,
write the unit as a string.

```epsil
[3 N * 2 m, 6 N⋅m == 6 N*m, quantity(3/2, N⋅m/K), 6 J |> "N⋅m"]
// ➔ [6 N⋅m, true, quantity(3/2, N⋅m/K), 6 N⋅m]
```

A unit with integer powers and no numerator is printed with negative powers.
A power after a number is an integer, so a quantity whose unit has a root or a
fractional power is printed with `quantity()`. So is a quantity whose magnitude
is not a decimal number, such as a fraction, a root or a name. A measurement
keeps the form `(5.10 ± 0.20) cm`.

```epsil
[0.5 / (2 m * 1 s), sqrt(9 Hz), quantity(pi, m)]
// ➔ [0.25 m^-1⋅s^-1, quantity(3, sqrt(Hz)), quantity(pi, m)]
```

## Exact results

A conversion between two units of which one is a whole multiple of the
other, such as `h` and `min` or `ft` and `inch`, keeps an exact value exact.
The result can be a fraction. This also applies to a sum and to a ratio.
Use `N()` to get a decimal number.

```epsil
let t = 2 h + 5 min
[t, t |> "min", (165 min) / (1 h), N(t)]
// ➔ [quantity(25/12, h), 125 min, 11/4, 2.08333333333333333333 h]
```

When the factor has a finite decimal form, as from `cm` to `m`, or when
neither unit is a whole multiple of the other, as from `mi` to `km`, the
result is a decimal number: `2 m + 30 cm` is `2.3 m`. A temperature
difference always converts exactly.

A conversion between radians and another angle unit is also exact, and the
result can hold `pi`. A measured value, or a value with a decimal point,
gives a decimal number.

```epsil
[180 deg |> rad, quantity(pi / 4, rad) |> deg, 1 rad |> deg, 0.5 rad |> deg]
// ➔ [quantity(pi, rad), 45 deg, quantity(180 / pi, deg), 28.6478897565411604384 deg]
```

## Unit names and abbreviations

Use `inch` or `inches` after a number. The word `in` in `2 in [1, 2]`
still tests membership. You can also use an alias as a target unit.

```epsil
unitConvert(2 feet, inches)
// ➔ 24 in
```

```epsil
unitConvert(60 mph, "km/h")
// ➔ 96.56064 km/h
```

```epsil
unitConvert(1 rpm, "deg/s")
// ➔ 6 deg/s
```

| Input spelling | Canonical unit |
| --- | --- |
| `inch` or `inches`, `foot` or `feet`, `yard`, `mile` | `in`, `ft`, `yd`, `mi` |
| `meter`, `metre`, `centimeter`, `centimetre`, `kilometer`, `kilometre` | `m`, `cm`, `km` |
| `liter`, `litre`, `l`, `ml` | `L` for litres and `mL` for millilitres |
| `gallon`, `quart`, `pint`, `cups` | `gal`, `qt`, `pt`, `cup` (US volume) |
| `ounce`, `pound`, `gram`, `kilogram` | `oz`, `lb`, `g`, `kg` |
| `second`, `minute`, `hour`, `day`, `week` | `s`, `min`, `h`, `d`, `wk` |
| `degree`, `dollar`, `cents` | `deg`, `USD`, `cent` |
| `mph`, `rpm` | `mi/h`, `turn/min` |

The English names accept singular and plural forms. Spellings are
case-sensitive. Write `miles/hour` or `mph` for miles per hour. A power
on `mph` or `rpm` applies to the entire rate. The formatter preserves
your spelling and the result uses canonical symbols.

## Temperature differences

Use `degC`, `degF` or `K` for a temperature reading. Use `deltaK` or
`deltaF` for a change in temperature. The spellings `deltaC`, `deltaT`,
`Δ°C` and `ΔK` mean `deltaK`. The spelling `Δ°F` means `deltaF`.

Subtracting two readings gives a difference on the first reading's
scale. Adding or subtracting a difference keeps the reading's unit.
Only the size of a degree matters for a difference.

```epsil
68 degF - 10 degC
// ➔ 18 deltaF
```

```epsil
20 degC + 5 deltaF
// ➔ quantity(205/9, degC)
```

A quantity whose magnitude is a fraction is written with `quantity()`,
because `205/9 degC` is 205 divided by `9 degC`.

```epsil
unitConvert(10 deltaC, deltaF)
// ➔ 18 deltaF
```

Adding readings on offset scales still gives a sum in kelvin.
For conversion, `K` can describe a reading or a difference. Use
`deltaK` to keep a difference explicit. Converting it directly to
`degC` or `degF` gives an error.

A reading in `degC` or `degF` is read in kelvin when it is multiplied,
divided, negated or raised to a power, also by a plain number. Its absolute
value is in kelvin too. A formula with a temperature gives the same value for
a reading on any scale.

```epsil
2 J/K * 100 degC
// ➔ quantity(7463/10, J)
```

```epsil
N(1 - (20 degC) / (300 degC))
// ➔ 0.488528308470731920091
```

```epsil
[1/2 * 20 degC + 1/2 * 30 degC, 1/2 * 68 degF + 1/2 * 86 degF]
// ➔ [quantity(5963/20, K), quantity(5963/20, K)]
```

Convert the result to read it on another scale. To scale the number of
degrees, use `quantityMagnitude()`.

```epsil
let t = 100 degC
[2 * t |> degC, quantity(2 * quantityMagnitude(t), degC)]
// ➔ [473.15 degC, 200 degC]
```

The literal `-5 degC` is a reading below zero. A reading with a minus sign
in front of it is the negated temperature, in kelvin.

```epsil
let t = 5 degC
[(-5 degC) * 2 J/K, -t, -t * 2 J/K]
// ➔ [quantity(5363/10, J), quantity(-5563/20, K), quantity(-5563/10, J)]
```

No temperature is below 0 K, so in a sum a negative number of kelvins is a
subtracted temperature: with `u = -t`, `20 degC + u` is the difference
`20 degC - t`. A weighted sum with a negative weight is a difference too. To
extrapolate from two readings, write `t1 + w * (t2 - t1)`, which is a reading
for every `w`.

```epsil
let t1 = 20 degC
let t2 = 30 degC
t1 + 1.5 * (t2 - t1)
// ➔ 35 degC
```

Attach `degC` to a number with `quantity(x, degC)`. The product `x * 1 degC`
is `x * 274.15 K`, and the quotient `t / 1 degC` is a ratio of two
temperatures in kelvin.

In a compound unit, `degC` and `degF` mean the size of a degree:
`4200 J/(kg*degC)` is `4200 J/(kg*K)`. A product that leaves a degree
alone gives a difference.

```epsil
3 degC/m * 2 m
// ➔ 6 deltaK
```

## Information and data rates

One byte (`B`) is eight bits (`bit`). You can also write `byte`,
`bytes` and `bits`. Case matters. `Mb` means `Mbit`, while `MB`
means a million bytes. Decimal multiples start at `k` (1000) and
binary multiples start at `Ki` (1024). Use `MiB` for 1024² bytes.

```epsil
unitConvert(1 MiB, MB)
// ➔ 1.048576 MB
```

```epsil
unitConvert(100 Mbit/s, "MB/s")
// ➔ 12.5 MB/s
```

```epsil
1 GiB / (128 MiB/s)
// ➔ 8 s
```

Information is the ninth exponent of every dimension vector, after
currency. A data rate therefore has a different dimension from frequency.

```epsil
unitDimension("MiB/s")
// ➔ [0,0,-1,0,0,0,0,0,1]
```

## Radians and daltons

Radians (`rad`) and daltons (`Da`) accept SI prefixes. Case matters.
For example, `mrad` means milliradians and `Mrad` means megaradians.

```epsil
unitConvert(1000 mrad, rad)
// ➔ 1 rad
```

Trigonometric functions scale prefixed angles to radians. Here the angle
is exactly π/2 radians.

```epsil
sin(quantity(500 * pi, mrad))
// ➔ 1
```

Use `kDa` for kilodaltons, a unit of mass.

```epsil
unitConvert(1 kDa, Da)
// ➔ 1000 Da
```

## US and imperial volume

Use `flOzUS` for a US fluid ounce. The symbol `oz` measures mass.
The names `gal` and `gallon` mean the US liquid gallon. Use `galImp`
for the imperial gallon.

```epsil
unitConvert(128 flOzUS, gal)
// ➔ 1 gal
```

```epsil
unitConvert(1 galImp, L)
// ➔ 4.54609 L
```

## Force and mass

Use `lbf` (pound-force) and `kgf` (kilogram-force) for the weight of one
pound or one kilogram under standard gravity. Use `lb` and `kg` for mass.

```epsil
unitConvert(1 lbf, N)
// ➔ 4.4482216152605 N
```

```epsil
unitConvert(1 kgf, N)
// ➔ 9.80665 N
```

For pounds-force per square inch, use `inch` in a literal because `in`
tests membership.

```epsil
unitConvert(1 lbf/inch^2, psi)
// ➔ 1 psi
```

## Energy and electric charge

A watt-hour (`Wh`) measures energy. An ampere-hour (`Ah`) measures electric
charge. Both take SI prefixes, and case matters. A milliwatt-hour is
`mWh`, while a megawatt-hour is `MWh`.

```epsil
unitConvert(1 MWh, "kWh")
// ➔ 1000 kWh
```

```epsil
unitConvert(2500 mAh, Ah)
// ➔ 2.5 Ah
```

To compute energy from charge at a constant voltage, multiply by the
voltage before converting to watt-hours.

```epsil
unitConvert(2500 mAh * 4 V, Wh)
// ➔ 10 Wh
```

## Choosing a conversion target

Omit the second argument of `unitConvert` to use the preferred metric
unit. The source unit determines the target, so a distance in miles
always converts to kilometres, even for a symbolic distance.

```epsil
unitConvert(5 mi)
// ➔ 8.04672 km
```

```epsil
unitConvert(60 mph)
// ➔ 96.56064 km/h
```

Give a target to override the default.

```epsil
unitConvert(5 mi, m)
// ➔ 8046.72 m
```

| Source unit | Default target |
| --- | --- |
| `in` (inch) | `cm` |
| `ft`, `yd` | `m` |
| `mi`, `nmi` | `km` |
| `kn`, `mi/h` (mph) | `km/h` |
| `acre` | `ha` |
| `oz` | `g` |
| `lb` | `kg` |
| `gal`, `galImp`, `qt` | `L` |
| `pt`, `cup`, `flOzUS`, `tbsp`, `tsp` | `mL` |
| `lbf`, `kgf` | `N` |
| `psi`, `atm`, `mmHg` | `kPa` |
| `hp` | `kW` |
| `cal`, `kcal` | `J`, `kJ` respectively |
| `degF` | `degC` |
| `deltaF` | `deltaK` |

In a product, quotient or power, each factor keeps its exponent.
For example, `ft/s` becomes `m/s` and `ft^2` becomes `m^2`.
Other registered units keep their spelling, including `km` and `h`.
Supply a target for currency, compound units containing `degF` or `kn`,
and ratios whose target factors would cancel completely, such as `ft/yd`.
An unknown unit has no default.

## Unit arguments

Use `quantity` for a computed magnitude. In `quantity`, `unitConvert`,
`isCompatibleUnit` and `unitDimension`, a unit name or alias keeps its
meaning even if a variable has the same name. With `let t = "m"`,
`quantity(2, t)` means two tonnes. Write `quantity(2, Evaluate(t))`
for two metres. A function can read a unit from its caller the same way.

```epsil
function inUnit(q, target: string) { unitConvert(q, Evaluate(target)) }
inUnit(2 km, "m")
// ➔ 2000 m
```

The exponent of a unit is a number, and does not read a variable either: with
`let n = 2`, write `quantity(3, Evaluate(m^n))` for `3 m^2`.

A call in a unit operand does not run either. Write `Evaluate` around it
to compute the unit, for example to ask if a quantity is an energy:

```epsil
let work = 3 kN * 2 m
isCompatibleUnit(Evaluate(quantityUnit(work)), "J")
// ➔ true
```

Without `Evaluate`, a call gives an `unknown-unit` error, and the message
says what to write. In `isCompatibleUnit` and `unitDimension`, a name that
is not a unit gives this error too: `unitDimension(work)`.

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

After a pipe, a name of a function is the function: `2 h |> min` gives
`2 h`. Write the unit as a string there.

```epsil
2 h |> "min"
// ➔ 120 min
```

Each definition is listed under its Epsil spelling (the MathJSON name when
it has none), with its signature in the engine's type syntax. The
[Standard Library](/epsil/library/) page is the one-page index of every
category.

## Definitions

### isCompatibleUnit

MathJSON `IsCompatibleUnit` · `(value, value) -> value`

- argument 1 — A unit, a unit name or a string such as `"km/h"`. Sample: `"km"`.
- argument 2 — A unit, a unit name or a string such as `"km/h"`. Sample: `"mi"`.

Check if two units have the same dimension and convert into each other (`dB` and `Np` do, `dB` and `percent` do not)

```epsil
isCompatibleUnit(km, mi)
// ➔ true
```

```epsil
isCompatibleUnit("km", "s")
// ➔ false
```

### quantity

MathJSON `Quantity` · `(magnitude: value, unit: value) -> quantity`

- `magnitude` — The numeric value, in the unit that follows. Sample: `3`.
- `unit` — The unit, a unit name or a string such as `"km/h"`; a compound unit whose factors cancel gives a plain number. Sample: `"m"`.

A value paired with a physical unit

```epsil
quantity(3, m) + quantity(50, cm)
// ➔ 3.5 m
```

```epsil
quantity(30, "km/h")
// ➔ 30 km/h
```

### quantityMagnitude

MathJSON `QuantityMagnitude` · `(value) -> value`

- argument 1 — The quantity; a value that is not a quantity leaves the call unevaluated. Sample: `quantity(3, m)`.

Extract the numeric value from a quantity

```epsil
quantityMagnitude(quantity(3, m))
// ➔ 3
```

### quantityUnit

MathJSON `QuantityUnit` · `(value) -> value`

- argument 1 — The quantity; a value that is not a quantity leaves the call unevaluated. Sample: `quantity(3, m)`.

Extract the unit from a quantity

```epsil
quantityUnit(quantity(3, m))
// ➔ m
```

### unitConvert

MathJSON `UnitConvert` · `(quantity: value, unit: value?) -> value`

- `quantity` — The quantity to convert. Sample: `quantity(5, km)`.
- `unit` — A compatible target unit such as `m` or `"km/h"`. Omit it to use the preferred metric unit for the source, for example `km` for `mi`. Sample: `"m"`.

Convert a quantity to a specified unit or its preferred metric unit

```epsil
unitConvert(quantity(5, mi))
// ➔ 8.04672 km
```

```epsil
unitConvert(quantity(5, km), m)
// ➔ 5000 m
```

```epsil
unitConvert(quantity(1, h), "min")
// ➔ 60 min
```

### unitDimension

MathJSON `UnitDimension` · `(value) -> value`

- argument 1 — The unit, a unit name or a string such as `"km/h"`; the result lists its exponents of length, mass, time, current, temperature, amount, luminous intensity, currency and information. Sample: `"N"`.

Return the dimension vector of a unit

```epsil
unitDimension(N)
// ➔ [1,1,-2,0,0,0,0,0,0]
```

```epsil
unitDimension("km/h")
// ➔ [1,0,-1,0,0,0,0,0,0]
```

### unitSimplify

MathJSON `UnitSimplify` · `(value) -> value`

- argument 1 — The quantity; it is returned unchanged when no named unit has its dimension, or when it is not a quantity. Sample: `quantity(1, kg * m / s^2)`.

Simplify a quantity unit to a named derived unit if possible

```epsil
unitSimplify(quantity(1, kg * m / s^2))
// ➔ 1 N
```
