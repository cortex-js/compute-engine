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
// ➔ 205/9 degC
```

```epsil
unitConvert(10 deltaC, deltaF)
// ➔ 18 deltaF
```

Adding readings on offset scales still gives a sum in kelvin.
For conversion, `K` can describe a reading or a difference. Use
`deltaK` to keep a difference explicit. Converting it directly to
`degC` or `degF` gives an error.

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

Use `quantity` for a computed magnitude. In a unit argument, a local
binding takes precedence over an alias. A quoted unit such as `"inches"`
or a literal such as `2 inches` works even with a variable named `inches`.

In `unitConvert`, `isCompatibleUnit` and `unitDimension`, a variable or a
parameter whose value is a string gives the unit that the string names,
also when its name is the name of a unit, such as `t` (tonne). A function
can so take its target unit from its caller:

```epsil
function inUnit(q, target: string) { unitConvert(q, target) }
inUnit(2 km, "m")
// ➔ 2000 m
```

A variable whose value is not a unit, such as `m` after `let m = 3`,
leaves the call unevaluated. A quoted unit never reads a variable, so
`unitConvert(2 km, "m")` gives `2000 m` also then.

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
