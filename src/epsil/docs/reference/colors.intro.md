The **colors** library holds the color values and the functions that
convert, mix and compare them. This introduction describes what a color
value is and what you can read from it.

## A color value

A color has the type `color`. You make one with a constructor in one of five
color spaces (`rgb`, `hsl`, `hsv`, `oklab`, `oklch`), with `rgb255` for sRGB
channels from 0 to 255, or with `color` from a CSS string. A color keeps the
space it was written in, and an optional alpha (opacity) from 0 to 1.
A channel or opacity with a nonzero imaginary part gives an
`incompatible-type` error. A list of channel values produces a list of colors.

```epsil
(rgb(1, 0.5, 0), rgb255(255, 128, 0), color("#ff8000"), color("hsl(120 100% 50%)"))
// ➔ (Rgb(1, 0.5, 0), Rgb(1, 128/255, 0), Rgb(1, 0.5019607843137255, 0), Hsl(120, 1, 0.5))
```

`color` of a string answers in the space of the string: an `Rgb` color for a
hex code, an `rgb()` spelling or a color name, an `Hsl` color for an `hsl()`
spelling, and an `Oklch` or `Oklab` color for an `oklch()` or `oklab()`
spelling. The channels of a hex color are whole levels: the green channel of
`"#ff8000"` is 128/255.

## The fields of a color

Every color has the same fields, whatever space it was written in:

| Field | Value |
| --- | --- |
| `r`, `g`, `b` | The sRGB channels, from 0 to 1 for a color in the sRGB gamut. A color outside the gamut has a channel under 0 or over 1. |
| `l`, `c`, `h` | The OKLCh lightness (0 to 1), chroma (0 to about 0.4) and hue (degrees, in [0, 360)). The hue of a gray is 0. |
| `alpha` | The opacity, from 0 to 1; 1 for a color with no alpha. |
| `hex` | The string of `colorToString`: `"#rrggbb"`, or `"#rrggbbaa"` with an alpha. |

```epsil
let c = hsl(0, 1, 0.5)
(c.r, c.g, c.b, c.alpha, c.hex)
// ➔ (1, 0, 0, 1, "#ff0000")
```

A field of the space the color is written in is the channel as you wrote it,
so an exact channel stays exact. A field of another space is a number.

```epsil
(rgb(1/3, 0, 0).r, rgb(1, 0, 0).l)
// ➔ (1/3, 0.6279553606145515)
```

The channels of the other spaces (the `a` and `b` of OKLab, the saturation of
HSL and HSV) have no field, because their names are taken. Read them with
`colorToColorspace(c, "hsl")`.

## Changing a channel

`c.update(…)` gives a copy of a color with some channels replaced. The keys
are of one model: `r`, `g`, `b` give an `Rgb` color, and `l`, `c`, `h` an
`Oklch` color. `alpha` goes with either, or alone, and then the color keeps
its space.

```epsil
let c = rgb(1, 0, 0)
(c.update({g -> 0.5}), c.update({alpha -> 0.5}), c.update({l -> 0.8}).hex)
// ➔ (Rgb(1, 0.5, 0), Rgb(1, 0, 0, 0.5), "#ff9989")
```

Keys of the two models in one call are an `expected-value` error, and a key
that is not a channel is an `unknown-field` error.

## Comparing two colors

`a == b` is true when the two values are the same color, whatever spaces
they are written in: each sRGB channel and the alpha differ by at most
0.000001. That is much less than one step of an 8-bit channel (1/255), so two
different hex colors are never equal.

```epsil
(rgb(1, 0, 0) == hsl(0, 1, 0.5), rgb(1, 0, 0) == color("#ff0000"), rgb(1, 0, 0) != rgb(0, 1, 0))
// ➔ (true, true, true)
```

`c.matches(d, tolerance)` is the same test with a tolerance that you choose.
A color with no alpha has the alpha 1.

```epsil
let c = rgb(1, 0, 0)
(c.matches(rgb(0.96, 0, 0), 0.05), c.matches(rgb(0.9, 0, 0), 0.05), c.matches(rgb(1, 0, 0, 0.5), 0.05))
// ➔ (true, false, false)
```

`matches` compares numbers. For a perceptual difference, use `colorDelta`,
the distance in OKLab: `colorDelta(a, b) <= 0.02` is true for two colors that
look almost alike.

`matches` and `update` are members of a color: you call them with a dot. They
are also the library functions `colorMatches(c, d, tolerance)` and
`colorUpdate(c, {…})`. They work on a color also when your program declares
a protocol function named `matches` or `update` for its own types: in a
function whose parameter has no type, `c => c.update({alpha -> 0.5})` reaches
the member of a color for a color, and the protocol function for a value of
one of your types.
