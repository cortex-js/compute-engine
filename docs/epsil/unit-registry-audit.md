# Epsil unit registry audit

11 December 2026 · Compute Engine `e64ad527581a` · Findings and recommendations

**Start with spellings for conversions that already work.** A driver can
convert `60 mi/h` today, but entering `60 mph` fails. A battery capacity
written `1 mA*h` works, while `1 mAh` fails. Both gaps can be closed without
adding a dimension or changing arithmetic. The highest-value first change
is to share a small set of unambiguous input names between Epsil and LaTeX.
The rankings below reflect implementation cost, ambiguity and usefulness
across applications. They are not usage statistics.

## What the engine recognizes

| Measure | Result |
| --- | --- |
| Direct entries in [the registry](../../src/compute-engine/numerics/unit-data.ts) | 78 |
| Generated spellings | 25 prefix spellings × 30 prefixable symbols = 750 |
| Distinct spellings | 827. The direct and generated forms of `kg` coincide. |
| Epsil literals | 826. Membership reserves `in`. Use `quantity(1, "in")` for inches. |
| SI derived units with special names | 21 of 22 represented, counting `degC` for °C. The missing unit is `sr` ([NIST Table 3](https://www.nist.gov/pml/special-publication-811/nist-guide-si-chapter-4-two-classes-si-units-and-si-prefixes)). |
| Distinct dimension vectors | 28, each with seven SI exponents and a currency exponent. Some units with equal vectors have different meanings. |
| LaTeX input aliases | 61 entries. Of these, 55 are additional single words naming units. All 55 give `unknown-unit` as Epsil literals. |

The prefix count includes both micro characters, `µ` and `μ`. The alias
count excludes the identity entries `cup` and `cent`, the punctuation forms
`$`, `ft.` and `in.`, and the operator word `per`. Several aliases denote the
same unit. The 55 words cover 25 targets, including one compound target,
`mi/h`. The LaTeX input `2\\text{inches}` already produces a quantity in
inches. Giving Epsil `2 inches` would preserve the membership syntax
`2 in [1, 2]`.

## First choice — aliases and abbreviations

These are measured results from the current engine. The first column
contains proposed spellings that the literal parser rejects today.

| Proposed input | Working Epsil today | Result |
| --- | --- | --- |
| `1 inch` | `unitConvert(quantity(1, "in"), "cm")` | 2.54 cm |
| `1 foot` | `unitConvert(1 ft, "m")` | 0.3048 m |
| `1 litre` | `unitConvert(1 L, "mL")` | 1000 mL |
| `60 mph` | `unitConvert(60 mi/h, "km/h")` | 96.56064 km/h |
| `1 Wh` | `unitConvert(1 W*h, "J")` | 3600 J |
| `1 MWh` | `unitConvert(1 MW*h, "kWh")` | 1000 kWh |
| `1 mAh` | `unitConvert(1 mA*h, "C")` | 3.6 C |
| `1 rpm` | `unitConvert(1 turn/min, "deg/s")` | 6 deg/s |

1. Start with explicit singulars and plurals for length, mass, time and
   metric volume from the existing [LaTeX alias table](../../src/compute-engine/latex-syntax/dictionary/definitions-units.ts).
   Keep the table case-sensitive. Include `inch` and `inches` first.
   Prefer explicit aliases over removing every final `s`. The latter
   risks changing `ms`, which is a millisecond. Accept lowercase `l` and
   `ml` as input for `L` and `mL` under the
   [BIPM litre convention](https://www.bipm.org/documents/20126/41483022/SI-Brochure-9.pdf#page=149).
2. Expand `mph` to `mi/h` and `rpm` to `turn/min`. The latter preserves the
   distinction between a turn and a radian. Group expansions before applying
   powers or division. Squaring a speed must square both the distance and
   the reciprocal time. Start with whole-unit aliases if grouping cannot be
   guaranteed in compound expressions.
3. Add common energy and charge spellings such as `Wh`, `MWh`, `GWh`,
   `Ah` and `mAh`. Apply the prefix to the watt or ampere. Preserve the
   existing direct `kWh` spelling and its output. The working conversions
   above agree with [NIST's energy and charge tables](https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b9).

**Boundary to preserve.** Resolve aliases only in unit positions. Leave
ordinary identifiers, `2m`, `2 * m` and `36 km / h` alone. Share the alias
data below the syntax layers so that the Epsil parser need not import a
LaTeX dictionary. Preserve the user's literal in the formatter and emit a
canonical quantity in serialization. Make suggestions use the same names.
Test both source units and target strings. Today
`unitConvert(1 m/s, "mph")` gives an incompatible-type error. Extending
the meaning of arbitrary strings in MathJSON could change existing custom
unit names, so settle that compatibility question before broadening string
lookup. Leave multiword phrases and punctuation to their existing parsers.

## Second choice — units with independent definitions

| Candidate | Conversion or behavior to require | Reason to keep it separate |
| --- | --- | --- |
| Pound-force `lbf` and kilogram-force `kgf` | 1 lbf = 4.4482216152605 N and 1 kgf = 9.80665 N | Keep `lb` and `kg` as mass. Check exact conversions against [UK regulations](https://www.legislation.gov.uk/uksi/1995/1804/schedule/made?view=plain) and [NIST](https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b9). |
| US fluid ounce and imperial gallon | 128 US fluid ounces = 1 US gallon. 1 imperial gallon = 4.54609 L. | Keep `oz` as mass and `gal` at its current 3.785411784 L. Use explicit regional names. See [NIST Handbook 44](https://www.nist.gov/system/files/documents/2026/12/08/appc-27-HB44-20261202.pdf#page=25) and [UK volume definitions](https://www.legislation.gov.uk/uksi/1995/1804/schedule/made?view=plain). |
| Steradian `sr` | Preserve the solid-angle symbol, and test luminous flux against candela times steradian. | A zero dimension vector alone cannot distinguish plane angle, solid angle and a plain ratio. Keep `sr` out of the [trigonometric angle list](../../src/compute-engine/library/trigonometry.ts). |
| Milliradian and kilodalton | Check `mrad` against `rad` and `kDa` against `Da`. | Both base units exist. Extend the prefix allowlist deliberately. Test angular functions for `mrad` and preserve the registry's measured dalton scale. |

## Cases that need a design decision

- **Temperature differences.** Today `unitConvert(20 degC, "degF")` gives
  `68 degF`, and `20 degC - 10 degC` gives `10 K`. A difference of ten
  Celsius degrees is eighteen Fahrenheit degrees. Decide how to express an
  interval before adding names such as `deltaF`. An interval must never
  receive the absolute temperature offset. [NIST distinguishes both conversions](https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b9).
- **Information.** A byte is eight bits. A megabyte is 1,000,000 bytes and
  a mebibyte is 1,048,576 bytes ([NIST binary prefixes](https://pml.nist.gov/cuu/Units/binary.html)).
  Decide how to keep data sizes distinct from ordinary ratios without
  changing the public eight-entry dimension vector. Restrict binary
  prefixes to information units. Preserve `dB` for decibel.
- **Unqualified names.** Avoid an unqualified `ton` or `BTU`. Require a
  convention where several definitions are in use. Keep calendar months
  and exchange rates out of the fixed-scale registry. The current `yr`
  is a Julian year, verified as 365.25 days.

## Prefix collisions and verification

A prefix policy must be attached to each eligible unit. A local comparison
of proposed prefix expansions with the 827 existing spellings found these
collisions. None requires changing an existing meaning.

| If every prefix were permitted on… | Existing spellings that must win |
| --- | --- |
| `t` (tonne) | `ft` foot, `pt` US pint, `qt` US quart |
| `in` (inch) | `min` minute |
| `d` (day) | `cd` candela, `yd` yard |
| `B` (proposed byte) | `dB` decibel |
| `Wh` or `cal` | `kWh` and `kcal` already have direct entries with the intended scale |

For each addition, check parsing, completion, formatting twice, raw MathJSON
serialization and reparsing, LaTeX round trips, conversion in both directions,
comparison and factor cancellation. Test one incompatible unit per family.
Keep exact factors as ratios where needed. Keep measured data and its
reference edition distinguishable from defined values.

## Evidence and scope

This is a targeted coverage review. [Frink's catalog](https://frinklang.org/frinkdata/units.txt)
suggested comparison topics including prefix eligibility, named speed
conversions, regional measures and temperature intervals. No Frink data,
definitions or source files were imported. The counts come from this
repository. Proposed physical relationships were checked against the
standards linked above.

To reproduce the inventory from the repository root, run the following
with `node --import tsx --input-type=module` on standard input.

```js
import {
  getUnitDimension, getUnitScale, unitRegistrySymbols,
} from './src/compute-engine/numerics/unit-data.ts'
import { parseEpsil, serializeEpsil } from './src/epsil.ts'

const raw = unitRegistrySymbols()
const names = [...new Set(raw)]
const failures = names.filter(name => {
  const [tree, diagnostics] = parseEpsil('1 ' + name)
  return diagnostics.length > 0 ||
    serializeEpsil(tree) !== 'std::quantity(1, "' + name + '")'
})
console.log(raw.length, names.length, failures)
console.log(new Set(names.map(name => getUnitDimension(name)?.join(','))).size)
console.log(names.filter(name => !getUnitDimension(name) || !(getUnitScale(name) > 0)))
```

Expected output is 828 enumerated spellings, 827 unique, only `in` excluded
from literal syntax, 28 vectors and no missing dimensions or nonpositive
scales. This checks recognition and metadata. It does not establish the
physical accuracy of every scale. The worked conversions above were run
with `executeEpsil` on fresh engines. For the alias count, filter the
LaTeX table to letter-only keys whose value differs from the key and is
not `/`, then parse each key after `1 `.

Since this audit, CE-2886 fixed canonically equivalent Unicode unit input
and CE-2888 corrected the guide's currency dimension. The [units reference](../../src/epsil/docs/reference/units.md)
lists the input aliases now supported. Adding `Wh` and `Ah` with SI prefixes
raised the registry to 878 distinct spellings. The direct `kWh` entry keeps
its original scale. The force units `lbf` and `kgf` and the volume units
`flOzUS` and `galImp` raised the count to 882. SI prefixes on `rad` and
`Da` bring it to 932. The measurements above describe the revision
named at the top.
