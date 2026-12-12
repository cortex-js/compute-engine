# Epsil unit literals

**Implemented, 2026-12-11.** A horizontal space introduces the unit.
This uses the distinction Epsil already makes between `2m` (a product)
and `2 m` (previously a syntax error). The original proposal used an
`@` marker. The space makes the same distinction while preserving the
usual printed form of a quantity.

| Input | Equivalent Epsil | Value |
| --- | --- | --- |
| `2 min` | `std::quantity(2, "min")` | 2 min |
| `2.1e-3 kg` | `std::quantity(2.1e-3, "kg")` | 0.0021 kg |
| `unitConvert(36 km/h, "m/s")` | `unitConvert(std::quantity(36, "km/h"), "m/s")` | 10 m/s |
| `unitConvert(20 degC, "degF")` | `unitConvert(std::quantity(20, "degC"), "degF")` | 68 degF |
| `(2 m)^2` | `std::quantity(2, "m")^2` | 4 m² |
| `2 m^2` | `std::quantity(2, "m^2")` | 2 m² |

The [language model](../EPSIL-LANGUAGE-MODEL.md#quantity-literals) defines
the lowering and the [units reference](../../src/epsil/docs/reference/units.md)
shows when to call `quantity` directly. The regression tests are in
`test/epsil/unit-literal.test.ts`.
