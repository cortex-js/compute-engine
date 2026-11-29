# The compiled color (CE-1952, stage 2): implementation plan

Status: written by session `compute-engine-a4` on 2026-11-28 at
`0534102570cd4eebc3ca1161c13d7e37657df3e7`. Items A to D are done (A:
`4bf60434914276f9e08b7df255f11d9264345410`; B:
`97b9e6d3a9b42cb0df0837b27337bd7791bb3d82`, section 8; C:
`088fa81c956dc46c5f64934ee2c9771d88218065`, section 9; D:
`f88042a4acf6140e2f4282374a4a7e7cb6d08d53`, section 10) and the documents of
item E are written (`3e3be606859ec0c1333ab6180485b322e6be765b`), with the
benchmark of section 11: stage 2 is complete. It
implements section 5 of `docs/plans/2026-11-28-ce1952-color-fields-and-cell.md`
("the plan"), which the user approved with its choices C1 to C9. The file and
line references below were read at that commit; find each site again by its
function name before an edit. Sizes are estimates of changed source lines.

Section 7 lists the choices of this document, each with its alternative.

## 1. What the compiler has today

Read at the commit above (`src/compute-engine/compilation/ir/`).

- A value has one `IRType`: a lane, a shape, and optional fields (`ir.ts`,
  `IRType`). The lane `color` has no field for a space.
- The color rows (`operators.ts`, 607 to 638) take three reals or a color
  and give a color. No color row has a `fold`, and `Literal` has no color,
  so no pass folds a color.
- On JavaScript a color row is a call of `_SYS` that allocates an object
  (`print-js.ts`, 455 to 482; `colorHelpers` of `javascript-runtime.ts`).
  A constant color is computed once when the code is loaded (`onceLists()`).
  On GLSL it is a `vec3` and helper functions (`print-glsl.ts`, 806 to 976,
  1700 to 1842).
- A complex number is an object `{re, im}` and a tuple is an array: no value
  of several numbers is held in locals by a pass. One mechanism does it in
  the lowering: `records.make()` of `lower-records.ts` emits one `list`
  instruction and keeps the values it was made from (`parts`), and
  `records.field()` of a record made in the same lowering is the value
  itself, with no read. The dead `list` goes with `dce`. A cell of four bytes
  read from an array is made this way, which is why a `Pixel` loop allocates
  nothing.
- An `if`, a `loop` and a `call` carry several values (`outs: V[]`,
  `Region.yields`, `IRFunction.results`).
- A string input is converted once at the entry by `b.entryOp('text.in', …)`
  (`lower.ts`, `input()`).
- A user function is compiled once for each key of `laneKey()`
  (`lower-functions.ts`), a string made of the type that each argument
  holds.
- The GLSL compile result names the lowered type of each input
  (`freeSymbolTypes[name].lowered`) and nothing about the result.

## 2. The design

### 2.1 The type

`IRType` gets two optional fields for the lane `color`:

- `space`: `'rgb' | 'hsl' | 'hsv' | 'oklab' | 'oklch'`, the space of the
  three channels. Every color value has it.
- `mixed`: true for a value that a join converted to OKLCh because its arms
  had two spaces (5.2 of the plan). The interpreter's value then has the
  space of the arm taken.

`typeToString()` prints `color<rgb>`, so the key of a user function
(`laneKey()`) differs for each space. `joinType()` joins two colors of one
space; the lowering converts before a join of two spaces (2.5).

### 2.2 The rows

| Row | Operands, result | JavaScript | GLSL |
| --- | --- | --- | --- |
| `color.rgb`, `color.hsl`, `color.hsv`, `color.oklab`, `color.oklch` | four reals (three channels, the alpha), a color of that space | `_SYS.color('rgb', $0, $1, $2, $3)` | `vec4($0, $1, $2, $3)` |
| `color.c0`, `color.c1`, `color.c2`, `color.alpha` | a color, a real | `$0.c0`, …, `_SYS.alpha($0)` | `$0.x`, …, `$0.w` |
| `color.in` | a color, a color in sRGB | `_SYS.colorIn($0)` | not used |

The five `color.<space>` rows thread, so a constructor of list channels is a
list of colors, as today. The pass `fold` gets one rule: `color.cK` or
`color.alpha` of a `color.<space>` operation is its operand, as `elem` of a
`list` is its element. `_SYS.color()` gives the object
`{space, c0, c1, c2, alpha}` with `alpha: undefined` within 1e-9 of 1.

The rows `rgb`, `hsl`, `hsv`, `oklab`, `oklch`, `asrgb` to `asoklch`,
`ashsv.own`, `ashsl.own`, `colormix`, `colordelta`, `colorcontrast`,
`contrastingcolor`, `contrastingcolor.bw`, `gamutmap`, `gamutmap.p3` and
`colorchannel.*` are removed. What replaces each is in 2.6.

### 2.3 A color in the lowering

A new file `lower-colors.ts`, on the pattern of `lower-records.ts`:

- `make(space, [c0, c1, c2, alpha])` emits one `color.<space>` operation and
  keeps the four values (`parts`).
- `part(v, k)` is the kept value, or the operation `color.cK` when `v` was
  not made in this lowering (a parameter, a result of a call, an element of
  a list, an input).
- `to(v, space)` is `v` when it has that space, else `make(space, …)` of the
  converted parts (2.4).

So a color that is made and read in one function is four real values, and
the `color.<space>` operation is dead and removed. An object is made only
where the value is used whole: the result, an element of a list, an argument
or a result of a function that the pass `inline` did not copy, an argument of
a function of the host. After `inline`, the fold rule of 2.2 removes the
object of an inlined call.

The alpha is the fourth part: the constant 1 for a constructor of three
operands, the fourth operand otherwise.

### 2.4 Conversions, written once

A new file `numerics/color-kernels.ts` holds the conversions among sRGB,
OKLab and OKLCh on the scale of 0 to 1, each written once over a small
arithmetic interface:

```ts
interface Arithmetic<T> {
  constant(x: number): T;
  add(a: T, b: T): T; sub(a: T, b: T): T; mul(a: T, b: T): T; div(a: T, b: T): T;
  abs(a: T): T; sqrt(a: T): T; cbrt(a: T): T; pow(a: T, b: T): T;
  sin(a: T): T; cos(a: T): T; atan2(y: T, x: T): T;
  less(a: T, b: T): Condition<T>; lessEqual(a: T, b: T): Condition<T>;
  select(c: Condition<T>, then: () => T, otherwise: () => T): T;
}
function srgbToOklab<T>(m: Arithmetic<T>, r: T, g: T, b: T): [T, T, T];
function oklabToSrgb<T>(m: Arithmetic<T>, L: T, a: T, b: T): [T, T, T];
function oklabToOklch<T>(m: Arithmetic<T>, L: T, a: T, b: T): [T, T, T];
function oklchToOklab<T>(m: Arithmetic<T>, L: T, C: T, H: T): [T, T, T];
function mixOklch<T>(m: Arithmetic<T>, a: T[], b: T[], t: T): T[];
function deltaOklab<T>(m: Arithmetic<T>, a: T[], b: T[]): T;
```

The interpreter calls them with the arithmetic of doubles. The lowering
calls them with an arithmetic that emits operations of the IR. One text gives
both, so the order of operations is the same by construction, and the passes
fold a conversion of constants in doubles on both targets (C4).

- The kernels keep what the interpreter computes today: the transfer
  function with its sign (`gammaCorrect`, `inverseGammaCorrect`), the
  matrices of `@arnog/colors`, the snap of a channel within 1e-12 of 0 or 1
  (`snappedChannel`), the hue reduced into [0, 360) with `atan2(0, 0)` read
  as 0, the hue rule of the mix (`lerpOklchColor`).
- A cube is written as two products, since the pass `strength` rewrites a
  power of a literal exponent as products. A cube root is a new operation
  `cbrt` (`Math.cbrt`; `sign(x) * pow(abs(x), 1.0 / 3.0)` on GLSL) unless a
  row already gives `Math.cbrt`: the implementer checks `Root`.
- The interpreter converted an `Rgb` channel through the scale of 0 to 255
  (`c * 255`, then `/ 255` in `rgbToOklab`). On the scale of 0 to 1 some
  results change in the last digit, which `CODING-STYLEGUIDE.md` allows.
  Measured in item A: of 7,697 results on a corpus of colors of the five
  spaces, 136 change, by a relative difference of at most 3.3e-15; no exact
  value, `NaN` or error changes. It is in `CHANGELOG.md`.
- Three facts that item A found, which item B keeps. The interface has two
  type parameters, `Arithmetic<T, C>`, a real and the result of a
  comparison. A `NaN` hue is read as 0, as `oklabToOklch` of
  `@arnog/colors` reads it (`H || 0`): `Rgb(1e300, 0, 0)` reaches it, so the
  kernel has a `select` for it, written with no comparison of a value with
  itself. The hue is 360 for an angle a little under 0 (the library adds 360
  to a negative angle and does not reduce the sum); the field `h` reduces
  it.
- Not through the kernels yet: the gamut mapping keeps its own text of the
  OKLab matrices (`oklabToLinearSrgb`, `linearSrgbToOklab` of
  `numerics/color-conversion.ts`), and HSL and HSV from an `Rgb` color still
  go through the scale of 0 to 255 (`rgb255ToHsl`, `rgb255ToHsv`). Both are
  runtime kernels in 2.6, so the compiled code calls the same functions.

HSL and HSV stay calls of the runtime that give a color object (`hsl.rgb`,
`hsv.rgb`, `rgb.hsl`, `rgb.hsv`: three reals, a color; on GLSL the helpers
`_gpu_ir_hsl`, `_gpu_ir_hsv`, `_gpu_ir_hsl_of`, `_gpu_ir_hsv_of` wrapped in
a `vec4`). So do the gamut mapping, the palette and the string
(`gamutmap.oklch`, `gamutmap.srgb`, the two for Display-P3, `colormap`,
`colortostring.*`). The APCA contrast is a call that gives a real
(`apca`: six reals).

### 2.5 Where two spaces meet

`If`, `Which`, a local that a `Loop` assigns: the lowering joins four real
values, not one color. Each arm yields its four parts, the `if` or the
`loop` has four `outs`, and a `make` follows. When the arms have two spaces,
each arm converts its parts to OKLCh before it yields them, and the value is
`mixed`. A list literal of colors of two spaces converts each element to
OKLCh. `ContrastingColor` of three colors is the same join on the two
candidates.

`AsHsv`, `AsHsl` and `ColorToString` of a `mixed` value decline, as they do
today for an `If` of colors: the interpreter answers the arm of that space
unchanged, and OKLCh loses the hue of a black or of a gray.

### 2.6 Each operator

| Operator | Lowering |
| --- | --- |
| `Rgb`, `Hsl`, `Hsv`, `Oklab`, `Oklch`, three or four operands | `make` of the operands as written; a complex channel is read as its real part, as today |
| `Rgb255` | `make('rgb', …)` of each channel divided by 255 |
| `Color` of a string literal | `make` of the head and the channels that the interpreter gives (a function of `library/colors.ts` shared with `Color`); an alpha compiles |
| a name whose value is a color | `make` of constants, for any of the five heads with numeric channels and an optional alpha (`captured()`) |
| `AsRgb`, `AsOklab`, `AsOklch` | `to(v, space)` |
| `AsHsl`, `AsHsv` | of their own space: the channels as the interpreter reads them (the hue reduced, the others clamped), as arithmetic; else `to(v, 'rgb')` and the runtime kernel |
| `ColorMix` | `to(…, 'oklch')` of both, `mixOklch`; the alpha is mixed as the interpreter mixes it |
| `ColorDelta` | `to(…, 'oklab')` of both, `deltaOklab` |
| `ColorContrast` | `to(…, 'rgb')` of both, `apca` |
| `ContrastingColor` | one color: `apca` against white and black, an `if` of two constants; three: 2.5 |
| `GamutMap` | from the OKLCh parts for a color in OKLCh or OKLab, from the sRGB parts otherwise, as the interpreter; the result is sRGB with the alpha of the operand |
| `Colormap` | the runtime call, a color in OKLCh |
| `ColorToColorspace(c, space)` | the three converted parts as a tuple, when the alpha part is the constant 1; another alpha declines, because the interpreter's tuple then has four elements (the shape rule R1) |
| `ColorToString` | today's rule: the parts of a value whose space and channels are the interpreter's (not `mixed`, not converted). `ColorToString(Color("#100100"), "hsl")` compiles again |
| `Field(c, name)` | `r`, `g`, `b`: parts of `to(c, 'rgb')`; `l`, `c`, `h`: parts of `to(c, 'oklch')`, with the hue 0 under a chroma of 1e-6; `alpha`: the fourth part; `hex`: `ColorToString` |
| `ColorMatches(c, d, tol)`, `Equal`, `NotEqual` | `to(…, 'rgb')` of both, four tests `abs(x - y) <= tol` joined with `And`; `Equal` has the tolerance 1e-6 and `NotEqual` is its negation. A `NaN` part makes each test false |
| `ColorUpdate(c, {…})` | a dictionary literal: the keys are read when the code is compiled (`e.keys`), the result is `make` in the space of section 4.2 of the plan; another operand declines |

`COLOR_SAFE`, `CHANNEL_SPACES` as a list of rows, `colorDef()`,
`convertedStringColors`, the rows `ashsv.own` and `ashsl.own`,
`Profile.resultOnly` for colors and the result-position check of
`compileWithIrProfileGlsl()` are removed.

### 2.7 Functions

- A parameter that holds a color has the type of its argument, space
  included: one copy for each space. A parameter declared `color` compiles
  (`inputType()` and `scalarOf()` of `lower-functions.ts` take the lane).
- The result of a function has the space of its body. A declared result
  `color` accepts any space, and the type of the copy is that of the body.
- A recursive function with a color result declines: the space of the
  recursive call is not known while the body is lowered. Known-limitations
  line, `crafted`.
- An argument of a function of the host that is a color is the object, which
  `boxValue()` of `print-js.ts` turns into the engine's color head: the
  space is the interpreter's, so the decline of `unboxable()` goes, except
  for a `mixed` value.

### 2.8 Inputs and the result

- **JavaScript input.** `inputType()` gives `{lane: 'color', space: 'rgb'}`
  for the type `color`. `input()` wraps the parameter in
  `b.entryOp('color.in', …)`, as it wraps a string in `text.in`.
  `_SYS.colorIn(x)` reads `x.space`, converts to sRGB with the kernels of
  doubles, reads an absent alpha as 1, and throws a `TypeError` for a value
  that is not a color object. `freeSymbolTypes[name].lowered` is `color`.
- **GLSL input.** One parameter of type `vec4`, read as sRGB with its alpha;
  `lowered` is `vec4`. The host binds the fields `r`, `g`, `b`, `alpha` of
  stage 1.
- **A conversion of an input inside a loop** (the plan, 5.6). The parts of
  an input and their conversion are pure real operations on entry values,
  and the pass `invariants` moves them out of a loop. A test reads the
  emitted JavaScript of the witness (`board.map(c => colorMix(c, tint))` as
  a loop over an array, with `tint` an input) and requires the conversion of
  `tint` before the loop. If the pass does not move it, the implementer
  reports the cost and stops that item.
- **The names a function reads** (the plan, 5.6). Not in this stage: the
  host compiles once to learn them (`symbolDeps`), as Tycho accepted.
- **JavaScript result.** The object of `_SYS.color()`, in the space of the
  value.
- **GLSL result.** A `vec4`. The compile result gets the field
  `resultColorSpace`, the space of the result when it is a color.
- A list of colors as an input declines, as today; `mode: 'bigint'` and
  `interval-js` decline a color, as today.

## 3. Work items

Each item leaves the tree green and is one commit or a few. An item is one
`implementer` agent in a worktree, with the files named here and its tests
as the definition of done; the orchestrator runs the checks of `BUILD.md`
and the review that `docs/COMPUTE-ENGINE-BOX-SPECIFICS.md` requires.

| Item | Content | Files | Size |
| --- | --- | --- | --- |
| A | The kernels of 2.4 and their use by the interpreter | `numerics/color-kernels.ts` (new), `numerics/color-conversion.ts`, `library/colors.ts` | 400 |
| B | The type, the rows, the fold rule, the printers, the runtime, `lower-colors.ts`, every operator of 2.6 that compiles today, the joins of 2.5 | `ir/ir.ts`, `ir/operators.ts`, `ir/passes.ts`, `ir/verify.ts`, `ir/index.ts`, `ir/lower.ts`, `ir/lower-colors.ts` (new), `ir/lower-strings.ts`, `ir/print-js.ts`, `ir/print-glsl.ts`, `ir/adapter-glsl.ts`, `javascript-runtime.ts`, `types.ts` | 1,800 |
| C | The members of stage 1: `Rgb255`, `Field`, `ColorMatches`, `Equal`, `NotEqual`, `ColorUpdate`; the alpha in every operator | `ir/lower-colors.ts`, `ir/lower.ts`, `ir/operators.ts` | 400 |
| D | Functions, inputs, the result field, the host call | `ir/lower-functions.ts`, `ir/lower.ts`, `ir/adapter.ts`, `ir/adapter-glsl.ts`, `ir/print-js.ts`, `javascript-runtime.ts`, `types.ts` | 500 |
| E | The documents of section 11 of the plan for stage 2, the benchmark | `docs/COMPILATION-MODEL.md`, `ir/README.md`, `CHANGELOG.md`, `~/dev/cortexjs.io/docs/compute-engine/13-guide-compile.md`, `benchmarks/` | 300 |

Order: A, then B, then C and D in either order, then E. B cannot be split:
the old rows and the new ones cannot both give a color.

**Item A, tests.** For a corpus of colors of each space (in the gamut, out of
it, grays, black, white, `NaN`), each conversion of the interpreter before
and after: equal, or different in the last digits only, with the count and
the largest difference in the report. The tests of stage 1
(`test/compute-engine/color-members.test.ts`, `colors.test.ts`) pass.

**Item B, tests.** For the same corpus, each operator compiled on JavaScript
gives the interpreter's doubles for the kernels of 2.4, and its value within
1e-12 for the runtime kernels; on GLSL within single precision (the driver
of `scripts/glsl-check/`). The space of each result object is the head of
the interpreter's value, and `mixed` values are OKLCh. The emitted
JavaScript of a function that makes, converts and compares colors contains
no `_SYS.color(` and no `{`. The count of changed tests, snapshots and
pinned emissions goes in the report (the plan, 5.9), and no test is changed
to another value than the interpreter's.

**Item C, tests.** Each compiled row of the witness table of
`issues/CE-1952.md` compiles on JavaScript; the fields other than `hex`,
`ColorMatches` and `Equal` compile on GLSL; Tycho's instrument
(`scripts/repros/2026-11-28-ce1952-color-fields.mts`, run against the tree)
reads `ok` for its three compiled cases.

**Item D, tests.** The witness of 5.6 of the plan, as its acceptance says:
one compilation on each target with `tint` an input, the interpreter's color
for a `tint` of each of the five spaces, with an alpha, and outside the sRGB
gamut; one `vec4` on GLSL; a number input in the same code; on JavaScript an
expression root with an `array<Pixel>` input that it stores into, a number
input and a color input read through a user function.

**Item E.** A benchmark compares the emitted JavaScript of a function that
makes, converts and compares colors with the same arithmetic written by
hand (the plan, section 12). `docs/COMPILATION-MODEL.md`, "Color values", is
written again; the known-limitations lines on `ColorToString` and on the hue
of a gray are read again.

## 4. What is removed

To count in the report of item B (the plan, 5.8): the rows of 2.2, the
members of `_SYS` that only build the object of a constructor or read a
space (`rgb`, `hsl`, `hsv`, `oklab`, `oklch`, `asRgb` to `asOklch`,
`hsvChannels`, `hslChannels`, `colorChannel`, `toOklch`, `toRgb255` as a
reader of `space`), the GLSL helpers that a kernel of 2.4 replaces
(`_gpu_ir_lch`, `_gpu_ir_lab`, `_gpu_ir_srgb_lab`, `_gpu_ir_lab_srgb`,
`_gpu_ir_mix`), `onceLists()` for colors (a constant color is folded),
`COLOR_SAFE`, `colorDef()`, `convertedStringColors`, `Profile.resultOnly`
for colors, and the declines of an alpha, of a color parameter, of a color
input, of `Field` and of `Equal` of colors.

## 5. Risks

- **The size of the emitted code.** A conversion written as operations is
  about 40 operations where a call was one. On GLSL the text of a shader
  grows; `cse` merges two conversions of one value. Item B reports the
  length of the emitted text of the tests before and after.
- **`constantFold: false`.** Without the passes a conversion of a constant
  is computed at each call. The values are the same.
- **The interpreter's last digits** (item A). Reported, not hidden.
- **Tycho's adoption.** The result object has another `space`, the GLSL
  result is a `vec4` in the space of the expression, and every pinned
  emission of its codegen audit moves. Tycho is told when item B is
  committed; nothing is released before stage 3 (the plan, section 8).

## 6. Not in this stage

The cell of `array<color>` and its three rules (stage 3); a space in the
type `color`; a list of colors as an input; `ColorToString` of more
operands; `interval-js` and the `bigint` mode.

## 7. Choices of this document

- **A color is one value with kept parts**, as a record is (2.3).
  Alternative: four values everywhere, also across a call; then a function
  that returns a color returns four values, and a list of colors has no
  form. Not taken: the plan keeps the object at each boundary.
- **Joins carry four values** (2.5). Alternative: join the object, as a
  record is joined; then `if … { live } else { dead }` makes an object for
  each cell.
- **One lowering for both targets.** Alternative: keep one `vec4` through a
  join on GLSL. Not taken: two lowerings to keep in step; the GLSL text of a
  join is four assignments in each arm.
- **The conversions over an arithmetic interface** (2.4). Alternative: two
  texts, one in the interpreter and one in the lowering, held together by
  the corpus test.
- **`resultColorSpace`** as the name of the new field of the GLSL compile
  result (2.8).
- **`mixed` values decline in `AsHsv`, `AsHsl`, `ColorToString`** (2.5), as
  an `If` of colors does today.
- **A recursive function with a color result declines** (2.7).
- **The interpreter's conversions move to the scale of 0 to 1** (2.4), which
  changes last digits of some results.

## 8. Item B as implemented

Where item B differs from sections 2 to 4, and what it measured.

- **The joins** (2.5) are a pass, `splitColors` of `passes.ts`, not code of
  the lowering: the lowering joins one color value, converted to OKLCh and
  flagged `mixed` when the arms have two spaces, and the pass splits the
  color of an `if` or of a `loop` into four real values.
- **A join of many arms.** Each conversion of an arm is about 40 operations.
  Past 16 conversions in one program (`INLINE_JOINS` of `lower-colors.ts`),
  an arm converts with a call of the runtime (`color.oklch.<space>`), so
  that a `Which` of a thousand arms stays under the size limit of the
  emitted code.
- **The kernels of the runtime of constant operands** are computed in the
  lowering by the function the runtime calls (`runtime()` of
  `lower-colors.ts`), and `constantFold: false` leaves the call, which the
  JavaScript printer then computes once when the code is loaded
  (`onceLists()`). The conversions of 2.4 of constant parts fold through the
  arithmetic of the lowering, also with `constantFold: false`; the
  arithmetic on the parts of a kernel that was not folded is then emitted at
  each call.
- **`ColorDelta`** converted each operand to OKLCh and then to OKLab, as the
  interpreter did; 2.6 said OKLab directly. Since section 11 both convert
  to OKLab directly (user decision 2026-11-28). `ColorToColorspace` to `oklab`,
  `hsl` or `hsv` converts also from the color's own space, as the
  interpreter does.
- **GLSL helpers.** `_gpu_ir_lab`, `_gpu_ir_lab_srgb`, `_gpu_ir_srgb_lab` and
  `_gpu_ir_lch` stay: the gamut mapping and the APCA helpers call them.
  `_gpu_ir_mix` and `_gpu_ir_contrasting` are removed.
- **The heads of the color operators** keep a row with no signature in
  `operators.ts`: `Map(AsOklab, L)` and the facts of a closed value read the
  arity and the effect of a head there.
- **Declines of item B**, each with a `crafted` witness, for the
  known-limitations list (item E):
  - `AsHsv`, `AsHsl`, `ColorToString` and `GamutMap` of a `mixed` value:
    `GamutMap(If(x > 0, Rgb(x, 0, 0), Oklch(0.5, 0.1, 3)))`. The
    interpreter maps an OKLCh color and an sRGB color with two algorithms.
  - a recursive function with a color result;
  - an `If` of two tuples or records whose color fields have two spaces:
    `If(b, Tuple(Rgb(r, 0, 0), 0), Tuple(Hsv(120, 1, 1), 0))`. A list of
    colors of two spaces converts each element to OKLCh; a record does not.
  - a read of a record field declared `color`, whose type states no space.
- **Run time on JavaScript**, before and after, the minimum of 7 batches of
  300,000 calls on one machine (load average 5 to 6): a color distance 832
  to 118 ns for each call, a mix through HSL 1,282 to 672, an `If` of two
  colors 180 to 185, `Rgb(x, y, 0.2)` as the result 219 to 145, one OKLCh
  channel 352 to 66, a mix with a constant color 747 to 237, a contrast 770
  to 338.
- **The length of the emitted text** (the first risk of section 5): the
  JavaScript of four sample programs grew from 81 to 250 characters to
  1,400 to 3,700; the GLSL text with its preamble from 800 to 2,000 to
  2,050 to 4,500.
- **Tests:** 14 test files changed, 1 added (`ir-color-spaces.test.ts`), no
  snapshot changed, about 12 pinned emissions changed.

## 9. Item C as implemented

- **Two readings of an alpha.** The interpreter's field `alpha`,
  `ColorMatches` and `==` read the fourth operand as written; every other
  operator reads it through `normalizeAlpha()` (within 1e-9 of 1, or not
  finite, is no alpha). The lowering does the same (`opaque()` of
  `lower-colors.ts`).
- **`ColorToColorspace`** needs the alpha when the code is compiled, because
  the interpreter's tuple has three or four elements. A proof finds an alpha
  of 1 through the kernels of the runtime, a list, a field, an `if` and a
  `loop` (`opaqueColors()`, on `Builder.producers` of `ir.ts`). A constant
  alpha other than 1 gives four elements. A color of a parameter, of a call
  or of an input is not proved, and declines there: item D follows a call
  to the result of its function.
- **`ColorToString`** passes the alpha to the runtime
  (`channelsColorString()` of `numerics/color-conversion.ts`), so the string
  is the interpreter's for every alpha. The field `hex` takes the same path.
- **The hue rule** needed a truncated remainder: the new operation `rem`
  (`%` on JavaScript, `a - b * trunc(a / b)` on GLSL).
- **Limits of item C**, each with a `crafted` witness, for the
  known-limitations list (item E):
  - the alpha of a color read back from an object (the result of a call, an
    element of a list, a field of a record) is the alpha of the object: 1
    for an alpha within 1e-9 of 1 or not finite, where the interpreter's
    field `alpha`, `ColorMatches` and `==` read the operand as written.
    `f(t) := Rgb(t, 0, 0, 0.9999999995)`, then `Field(f(x), "alpha")`, is 1;
  - in the complex mode, a field that is a channel as written (`r` of an
    `Rgb` color, `h` of an `Oklch` color) declines when the channel is
    computed from a real part or when the constructor is not in sight (a
    color of a call, of an `If`, of a list): the interpreter's field is the
    complex operand;
  - the field `hex` of a `mixed` value, and `ColorUpdate` of `l`, `c` or
    `h` of a `mixed` value with a channel that is not replaced;
  - `ColorUpdate` of an operand that is not a dictionary literal.
- **Tests:** 5 test files changed (declines that became compiles), 1 added
  (`ir-color-members.test.ts`). Tycho's instrument, run against the tree,
  reads READY: its three compiled cases pass.

## 10. Item D as implemented

- **A color input is a value whose head is not known.** The host gives it
  in a space of its choice, the head of the interpreter's value, and the
  code holds its sRGB form (C9). Its type has the flag `mixed`, with the
  space `rgb` (`COLOR_INPUT` of `lower-functions.ts`; a join of two spaces
  is `mixed` with the space `oklch`). So the operators that decline a value
  of several spaces decline an input, and a parameter that holds one:
  `AsHsv`, `AsHsl`, `ColorToString`, the field `hex`, `GamutMap`,
  `ColorUpdate` of `l`, `c` or `h` with a channel not replaced, and a
  function of the host. The witness (`plausible`): `AsHsv(c)` of the input
  `Hsv(270, 1, 0)` is that color for the interpreter and `Hsv(0, 0, 0)`
  from its sRGB form; `tint.hex` of an OKLCh tint outside the gamut is
  mapped by another algorithm. The fields other than `hex`, the conversions
  to sRGB, OKLab and OKLCh, `ColorMix`, `ColorDelta`, the contrast,
  `ColorMatches`, `==` and `ColorUpdate` of `r`, `g`, `b` or of the alpha
  compile on an input.
- **The result of an explicit conversion has a known head**: `AsRgb(tint)`
  is an `Rgb` color for the interpreter too, so it is a value with no flag,
  and `ColorToString(AsRgb(tint))` compiles. This is the remedy for each
  decline of a `mixed` value.
- **The input type** is given by `input()` of `lower.ts` and by `capture()`
  of `lower-functions.ts`, not by `inputType()`, which the fields of a
  record declared `color` also read.
- **A parameter** declared `color`, of no stated type or `any` holds the
  color of its argument with its space and its flag, on both targets: one
  copy for each.
- **The alpha through a call**: `opaqueColors()` follows a call to the
  result of its function. `ColorToColorspace` of a color input or of a
  color parameter declines (the alpha is known at run time only).
- **The host call**: `boxValue()` and `hostCaller()` of `print-js.ts` make
  the engine's color head from the object, for a color whose head is known.
- **Code with a color input** has no batch and no `broadcast`, and is not
  sent to a worker (`adapter.ts`).
- **A conversion of an input inside a loop** (2.8). With the operator in
  the loop body, the pass `invariants` moves the conversion of the input
  before the loop (a test reads the emitted code). Through a user function
  that the pass `inline` does not copy, the conversion runs at each call,
  and the cell crosses the call as a color object: measured on 64,000
  cells, the median of 41 runs, 26.8 ms through `shade(c, t) :=
  colorMix(c, tint, t)` against 15.7 ms with `ColorMix` in the loop.
  Stage 3 made the color object of a call cheaper (`_SYS.color` asks
  `admitsColorChannels()`, which allocates nothing): the same two passes
  then take 10.9 to 11.5 ms and 7.9 to 8.2 ms (the minimum of 7 passes, two
  runs, the old runtime measured between them at 25.3 to 26.5 ms and 14.9
  to 15.8 ms). The parent plan (5.6) leaves the cost that remains to the
  user. Options: (a) accept it;
  (b) raise the size up to which `inline` copies a function called in a
  loop; (c) pass a color to a user function as four numbers, which removes
  the object and not the conversion.
- **Tests:** 5 test files changed (declines that became compiles), 1 added
  (`ir-color-inputs.test.ts`).

## 11. Item E: the benchmark against arithmetic written by hand

`scripts/repros/2026-11-28-ce1952-color-arithmetic-by-hand.mts` times the
compiled JavaScript of `(x, y) ↦ ColorDelta(Rgb(x, y, 0.2), Oklab(x, 0.1,
y))` and of a test made of that distance and of the field `l`, against the
interpreter's arithmetic written as a JavaScript function. Three runs on a
shared machine (load average 7), the minimum of 9 batches of 300,000 calls:

| Function | compiled | by hand | ratio |
| --- | --- | --- | --- |
| the distance | 107 to 111 ns | 88 to 90 ns | 1.20 to 1.23 |
| the test | 111 to 113 ns | 92 to 96 ns | 1.15 to 1.22 |

The emitted code makes no object, and gives the doubles of the function
written by hand on 9,000 points. The distance written with no passage
through OKLCh took 36 to 37 ns and differed from the interpreter in the
last digits: `ColorDelta` converted each operand to OKLCh and back to OKLab
in the interpreter, and the compiled code did the same to give its value.

User decision 2026-11-28: `ColorDelta` is computed in OKLab directly, at the
cost of the last digits. The interpreter (`toOklab()` of
`library/colors.ts`) and the lowering (`lab()` of `lower-colors.ts`) read
the channels of an `Oklab` color as written, convert an `Oklch` color by one
conversion and any other color from its extended sRGB channels. The same
instrument, three runs (load average 3 to 5), where "by hand" is now the
direct arithmetic:

| Function | compiled | by hand | ratio | through OKLCh, by hand |
| --- | --- | --- | --- | --- |
| the distance | 47 to 51 ns | 34 to 37 ns | 1.37 to 1.39 | 82 to 88 ns |
| the test | 62 to 66 ns | 34 to 36 ns | 1.75 to 1.97 | 86 to 92 ns |

The compiled distance went from 107 to 111 ns to 47 to 51 ns, and gives the
doubles of the direct arithmetic on the 9,000 points. The test reads the
field `l` beside the distance; the ratio of its compiled code to the
function written by hand was not looked into.
