# One `color` type: fields, equality and a four-byte cell (CE-1952)

Status: APPROVED by the user on 2026-11-28, with the choices C1 to C9 of
section 9. Stage 1 (sections 4.1 to 4.6) is implemented, with the choices of
section 4.7. The implementation plan of stage 2 is
`docs/plans/2026-11-28-ce1952-stage2-implementation-plan.md`; stage 3 is
implemented, with the choices and the measurements of section 6.7. Written by session `ce-desk` on 2026-11-28 at
`5114cb4e3c1af77ba1af2943748ff92778b98835` (the 0.204.5 release commit), for
`issues/CE-1952.md`, with the review of Tycho's session `tycho-e5`. Section 3
lists what the user decided; section 9 lists the choices of this plan, each
with the alternative that was not taken.

A statement marked (ran) was run at that commit by `ce-desk`. A figure marked
(Tycho) was measured by `tycho-e5` in plain JavaScript, without the engine.

## 1. Purpose

A program reads and writes the pixels of a raster as values of the type
`color`, the type that `rgb()`, `hsl()` and `oklch()` give. The user's two
criteria (2026-11-28):

1. a storage of colors that compiles efficiently;
2. computations on these same colors: a lightness, a red channel, how close
   two colors are.

Today the pixel is a second type, `Pixel`, a tuple of four bytes that Tycho's
prelude declares, with channels from 0 to 255. A color has no channel to
read, two colors cannot be compared, and an array cannot hold colors in a
form that compiled code or a texture reads. `Pixel` is removed on the Tycho
side when this plan is done.

## 2. What exists

**The interpreter keeps the space of a value; the operators go through
OKLCh.**

- A color is a call of one of five heads, `Rgb`, `Hsl`, `Hsv`, `Oklab`,
  `Oklch`, of three channels and an optional alpha. Its type is `color`; the
  space is not part of the type. `rgb(1, 0, 0)` stays `Rgb(1, 0, 0)` (ran).
- `Color` of a string answers OKLCh whatever the string: `color("#ff0000")`,
  `color("rgb(255 128 0)")` and `color("hsl(0 100% 50%)")` are `Oklch(…)`
  (ran). So do `ColorMix` and `Colormap`. `GamutMap` and `ContrastingColor`
  of one color answer `Rgb(…)` (ran).
- `ColorDelta` is the distance in OKLab. It ignores alpha:
  `colorDelta(rgb(1, 0, 0, 0.5), rgb(1, 0, 0))` is 0 (ran).
- A color has no field: `rgb(1, 0, 0).r` is `incompatible-type` (ran;
  `Field` in `library/collections.ts`).
- No color head has an `eq` handler (`library/colors.ts`), so `eq()` of
  `boxed-expression/compare.ts` decides: two colors of the same structure are
  equal, and every other pair is undecided. `rgb(1, 0, 0) == rgb(0, 1, 0)`
  and an `if` on it stay unevaluated, with no diagnostic (ran).
- `colorToString` rounds a channel half up: `colorToString(rgb(0.1, 0.3,
  0.7))` is `"#1a4db3"`, the bytes 26, 77, 179 of 25.5, 76.5, 178.5 (ran).

**Compiled JavaScript holds an object in OKLCh.** A color is
`{space, c0, c1, c2, alpha}` (`docs/COMPILATION-MODEL.md`, "Color values").
Each constructor converts to OKLCh at once (`_SYS.rgb` of
`compilation/javascript-runtime.ts`) and allocates an array and two or three
objects; each operator reads `space` at run time. One color costs about
0.34 µs (ran, an estimate on a loaded machine). An alpha (a fourth operand),
a color input, a color parameter of a user function, `Field` of a color and
`Equal` of two colors decline (ran).

**GLSL holds an OKLCh `vec3`**, with no alpha and no space. A conversion
(`AsRgb`, `AsOklab`, …) compiles only as the result of the program, because
the `vec3` does not say which space it holds
(`compilation/ir/README.md`, "The colour lane").

**The cost of the OKLCh form shows as special cases.** `ColorToString`
declines for every color that the compiled code holds in OKLCh and the
interpreter in its own space; `AsHsv` and `AsHsl` of their own constructor
have rows of their own (`ashsv.own`, `ashsl.own`); the result-only rule of
GLSL above.

**Arrays.** `array<T>` (released in 0.202.0) stores machine cells in a typed
array: a bounded integer, `real`, and one tuple, the tuple of four bytes
(`arrayStorageKind()` of `common/type/array-storage.ts`). Every other cell
type has expression cells, which compiled code declines. `array<color>` has
expression cells today: it keeps each color as written, it is not the bytes
of an image, and `ce.array(new Uint8Array(16), "color")` throws (Tycho).
Decision U5 of `docs/plans/2026-11-25-mutable-arrays-spec.md` took the tuple
cell and left the `color` cell for "when the color lane has alpha and keeps
an sRGB color as it is".

## 3. Decisions of the user

Recorded in `issues/CE-1952.md`, "Decision", on 2026-11-28.

- **D1.** Design B2: one type `color`; in compiled code a space known when
  the code is compiled, an alpha, and no allocation; `array<color>` on the
  four-byte storage of the tuple cell. The protocol design (B1) is not taken.
- **D2.** The fields `r`, `g`, `b` are sRGB from 0 to 1. `l`, `c`, `h` are
  OKLCh.
- **D3.** The library gets a constructor `rgb255` on the scale of 0 to 255;
  its alpha is from 0 to 1. `rgb()` does not change.
- **D4.** `matches(d, tol)` is the numerical test: each sRGB channel and the
  alpha differ by at most `tol`. `colorDelta` stays the perceptual distance;
  no other function is added for a perceptual match.
- **D5.** The speed bar: a compiled pass that computes on the channels of
  each cell costs at most 2 times the same pass on bytes today; Tycho's Game
  of Life of 1024 × 1024 keeps about 60 pictures a second on GLSL.
- **D6.** `==` of two colors is `matches` with a tolerance of 1e-6, and `!=`
  is its negation.
- **D7.** A color input to compiled code is part of stage 2 (5.6).

## 4. Stage 1: the interpreter

Every item of this stage is useful without stages 2 and 3, in code that the
interpreter runs.

### 4.1 Fields

A value of the type `color` has these fields, whatever head it was written
with. Each is a `real`, except `hex`.

| Field | Value |
| --- | --- |
| `r`, `g`, `b` | the sRGB channels, from 0 to 1 for a color in the gamut; a color outside the gamut gives the value as it is (`oklch(0.7, 0.4, 30).r` is about 1.32) |
| `l`, `c`, `h` | the OKLCh channels; `h` in degrees, in [0, 360) |
| `alpha` | from 0 to 1; 1 for a color with no alpha |
| `hex` | the string of `colorToString(c)`: `"#rrggbb"`, or `"#rrggbbaa"` with an alpha |

`c.r` is `Field(c, "r")`. `Field` gets the type and the value of each name
for an operand of the type `color`; another name is the static error that an
unknown field of a record is. A field of a color with a symbolic channel
stays unevaluated.

A field of a color of the same space is the channel as written:
`rgb(1/3, 0, 0).r` is `1/3`. A field of another space is a machine number.

The `a`, `b` of OKLab and the `h`, `s`, `l`, `v` of HSL and HSV have no
field: their names collide with the fields above. `colorToColorspace` gives
them.

### 4.2 `update`

`c.update({l -> 0.8})` is a copy of `c` with the named channels replaced.
The keys are of one model: `r`, `g`, `b`, or `l`, `c`, `h`; `alpha` goes
with either, or alone. Keys of two models, or a key that is no channel, are
an error. The result is in sRGB for the keys `r`, `g`, `b`, in OKLCh for
`l`, `c`, `h`, and in the space of `c` for `alpha` alone.

### 4.3 `matches` and `==`

- `c.matches(d, tol)` is `True` when the sRGB channels and the alphas of `c`
  and `d` each differ by at most `tol`, and `False` otherwise. An absent alpha
  is 1. The channels are compared as they are, also outside the gamut.
- `c == d` is `c.matches(d, 1e-6)`, and `c != d` its negation (D6). One
  handler, set as the `eq` of the five heads, decides both.
- A color with a `NaN` channel matches no color.
- With a symbolic channel, the comparison stays unevaluated, as a comparison
  of two numbers does.
- A color and a value of another type are not equal; no rule changes there.

The tolerance 1e-6 is above the difference of a conversion and back in
doubles (1e-15 to 2e-15 for an sRGB channel, ran) and below half a step of 8
bits (1/510).

### 4.4 Where the members live (choice C1)

The fields are read by `Field`. `matches` and `update` are functions with a
dot form. In Epsil a dot reaches a field, a property or a protocol function
(`src/epsil/docs/protocols.md`, "The dot form"), and the library declares no
protocol today. Proposed: the engine holds one table of the built-in members
of the type `color`; `Field` reads a field of it and `MemberCall` a function
of it. A built-in member wins over a protocol member of the same name that a
program declares on `color`, as a field of a record does. The functions are
also library operators, for MathJSON and for a call with no dot:
`ColorMatches(c, d, tol)` and `ColorUpdate(c, dictionary)` (`colorMatches`,
`colorUpdate` in Epsil).

A built-in member adds no global function of its name: there is no library
function `update` or `matches`. A program that declares a protocol with a
member `update` on another type keeps both of its spellings: with Tycho's
prelude, `update(fig, opts)` and `fig.update(opts)` reach its protocol
`Drawable`, and `c.update(…)` on a color reaches the built-in member. A test
with a figure and a color in one program pins this.

### 4.5 `rgb255`

`Rgb255(r, g, b, alpha?)` (`rgb255` in Epsil) is `Rgb(r/255, g/255, b/255,
alpha)`. From this definition and the contract of `Rgb`:

1. a channel outside 0 to 255 is kept;
2. a channel is a `number`, and a `NaN` channel gives what `rgb()` gives;
3. exact operands stay exact (`128/255`), and `N()` gives machine numbers;
4. the result has the type `color`;
5. it compiles where `Rgb` does.

Tycho declares `rgb_255`, `Rgb_255` and `rgb255` itself today
(`src/plot-core/ce-aliases.ts`) and makes them aliases of the library
function at adoption. Which definition wins when a host declares a name that
the library has is tested in this stage.

### 4.6 A color from a string (choice C2)

`Color` of a string answers OKLCh today, so a hex color does not have whole
levels: `colorToColorspace(color("#ff8000"), "rgb")` is `(1,
0.5019607843137233, 0)`, where 128/255 is 0.5019607843137255 (ran).
Proposed: `Color` of a string answers in the space the string is written in,
as a constructor does: `Rgb` for a hex string and for `rgb(…)`, `Hsl` for
`hsl(…)`, `Oklch` for `oklch(…)`, and for a name the space of its
definition. This changes a value of the interpreter. Tycho found no reader
of the `Oklch` head of `color("…")` in its `src`, `tests` and `playground`
(Tycho); it reads a color string itself.

### 4.7 Stage 1 as implemented

The members are the table `COLOR_MEMBERS` of `library/colors.ts`; the tests
are `test/compute-engine/color-members.test.ts`. The choices that the
sections above left open, each with the alternative:

- **An `hsl(…)` string** (4.6) is an `Hsl` head of the 8-bit sRGB color that
  every color operator reads from the string, converted to HSL:
  `color("hsl(30 100% 50%)")` is `Hsl(30.1176…, 1, 0.5)`, because the green
  channel 127.5 is read as the level 128. So `color(s)` and `s` are the same
  color at every color parameter. Alternative: the arguments of the string
  as written, `Hsl(30, 1, 0.5)`; then `asRgb(color(s))` and `asRgb(s)` differ
  by up to half a level, unless every operator reads an `hsl(…)` string from
  its own arguments, as it reads an `oklch(…)` string.
- **A color with a channel that has no value** (4.1): every field stays
  unevaluated, also the field of a channel that has a value
  (`rgb(x, 0.5, 0).g`). A constant expression has a value
  (`rgb(sqrt(2)/2, 0, 0).r` is `sqrt(2)/2`).
- **`update` in the space of the color** (4.2) copies the operands, so it
  needs no value: `rgb(x, 0, 0).update({g -> 1})` is `Rgb(x, 1, 0)`. An alpha
  that reads as opaque is left out of the result.
- **`ColorMatches` and `ColorUpdate` take a color** (4.4), not a color string
  or a tuple of channels, which the other color operators take: a string is
  not equal to a color either (4.3). Alternative: `color | string | tuple`.
  The second parameter of `ColorUpdate` is a `dictionary`, not a
  `dictionary<number>`: a function that passes on its own `opts: dictionary`
  must be able to call it, and a value that is not a number is an
  `incompatible-type` error when the update is evaluated.
- **`hex`, `matches`, `update` and an unknown name.** A read of a name that
  is not a member is `unknown-field`, refused when the expression is boxed
  for a receiver of the static type `color`. An unknown key of `update` is
  `unknown-field`, and keys of two models are `expected-value`.
- **A receiver with no static type** (`c => c.matches(d, 0.1)`). The member
  call is `Apply(Field(c, "matches"), d, 0.1)`, and the read of a function
  member of a color value is a function of its other arguments, so the call
  works. When the program declares a protocol function of the same name, the
  call was the call of the protocol function, which refused a color
  (CE-1956). It now keeps the head `MemberCall` and is decided when the
  receiver has a value: the built-in member for a color, the protocol
  function for another value (user decision 2026-11-28;
  `canonicalMemberCall()` of `library/collections.ts`). Its type is
  `unknown`, and its effects are those of the protocol function.
- **Compiled code** still holds `Color` of a string in OKLCh. With 4.6 the
  interpreter holds it in sRGB or in HSL, so a compiled `ColorToString` of it
  could print another digit at a rounding boundary
  (`ColorToString(Color("#100100"), "hsl")`: `hsl(3.7 …)` against
  `hsl(3.8 …)`). It declines until stage 2, except for an `oklch(…)` or an
  `oklab(…)` string. The other compiled operators on such a color agree with
  the interpreter within 1e-10 (measured on 15 strings and 13 operators).
  `Rgb255`, `ColorMatches`, `ColorUpdate`, a field and `Equal` of two colors
  decline in compiled code until stage 2.

## 5. Stage 2: the compiled color

### 5.1 The rule

In compiled code, a color has a space that the compiler knows, the space of
the operation that makes it. No code reads a space at run time.

| The operation | The space |
| --- | --- |
| `Rgb`, `Rgb255`, a read of a cell, `GamutMap`, `ContrastingColor` of one color, `AsRgb` | sRGB |
| `Hsl`, `AsHsl` | HSL |
| `Hsv`, `AsHsv` | HSV |
| `Oklab`, `AsOklab` | OKLab |
| `Oklch`, `AsOklch`, `ColorMix`, `Colormap` | OKLCh |
| `Color` of a string literal | the space that the interpreter gives (C2) |
| `ColorUpdate` | as section 4.2 |

This is the space of the interpreter's value in each row, so a compiled color
and the interpreter's color have the same head.

The lowering inserts a conversion where an operator needs another space, and
only there: `c.l` of an sRGB color converts to OKLab; `c.r` of an sRGB color
converts nothing; `ColorMix` converts its operands to OKLCh; a store in a
cell converts to sRGB.

A color always has an alpha in compiled code; it is 1 for a color made with
three channels. `Rgb(r, g, b, a)` and the four-operand form of the other
constructors compile.

### 5.2 Where two spaces meet (choice C3)

The two arms of an `If`, the clauses of a `Which`, a local that statements
assign, the elements of a list of colors: when every arm has one space, the
value has it; otherwise each arm is converted to OKLCh. `ContrastingColor`
of three colors, whose interpreter value is one of two operands as written,
follows the same rule. With arms of two spaces the interpreter's color has
the space of the arm taken and the compiled color is in OKLCh: the same
color within the precision of the target, with another head at the boundary.
That is the value of every compiled color today.

### 5.3 The form

- **JavaScript.** Inside the code a color is four numbers in locals: three
  channels and the alpha. No object is made for a color that is made, read,
  converted, compared or stored inside one function. The object
  `{space, c0, c1, c2, alpha}` is the form at the boundary: the result of
  `run()`, a value of `vars`, an argument of a function of the host, an
  element of a list of colors. Its `alpha` is `undefined` for an alpha
  within 1e-9 of 1, as today.
- **GLSL.** A `vec4`: the three channels of its space and the alpha.

### 5.4 Conversions (choice C4)

Proposed: the conversions among sRGB, OKLab and OKLCh are written once, as
operations of the IR, in the order of operations of the interpreter's kernel
(`@arnog/colors`, `numerics/color-conversion.ts`). Three things follow:

- the passes fold a conversion of a constant when the code is compiled, in
  doubles, on both targets. A color that the code reads as a constant (a
  literal, a name with a value) is then a constant of the space its use
  needs: Tycho's `let live = color("white")`, stored in a cell or compared
  with a cell, costs no conversion for each pixel;
- JavaScript and GLSL have one definition;
- no object is made.

The other kernels stay calls of the runtime and can allocate: HSL and HSV,
`GamutMap` (a search of at most 64 steps), `Colormap`, `ColorContrast`,
`ContrastingColor`, `ColorToString`. The rows `Power`, `Root` and `Arctan2`
of `compilation/ir/operators.ts` exist; that they give the kernel's doubles
(a cube root as `Math.cbrt`) is for the implementation plan to verify.

### 5.5 Fields, `matches`, `==` and `update`

- A field is the channel, after the conversion that its space needs. `hex`
  is a string, so it compiles on JavaScript only and under the rule of
  `ColorToString`.
- `matches` and `Equal` are four comparisons of numbers, after the
  conversion of each operand to sRGB. A `NaN` channel makes them false.
- `update` with a dictionary literal whose keys are literals compiles to the
  channels replaced; any other dictionary declines.

### 5.6 Functions and inputs

- A user function with a color parameter is compiled once for each space of
  its argument, as a function is compiled once for each type of its
  arguments today (`docs/COMPILATION-MODEL.md`, "Tests decided from types").
  A parameter declared `color` compiles.
- A function result has the space of its body, by the rule of 5.2.
- A color input of the root (a declared name with no value, a root
  parameter) compiles. The type `color` does not name a space, so the code
  holds an input in sRGB (choice C9), the space of a cell and of a
  framebuffer.
  - **GLSL.** One `vec4` uniform: the sRGB channels and the alpha. The host
    converts its color to sRGB before it binds the uniform, and binds 1 for a
    color with no alpha. The input report gives the type `color` for it.
  - **No clipping.** The host passes the channels as they are, and the code
    does not clip them: a color outside the sRGB gamut has a channel under 0
    or over 1, as the field `r` of 4.1 has, so that an operator on an input
    gives the interpreter's value.
  - **How the host gets the channels.** It reads the fields `r`, `g`, `b`
    and `alpha` of stage 1 in the interpreter.
  - **JavaScript.** The host passes the object `{space, c0, c1, c2, alpha}`
    in any of the five spaces, the form of a result (5.7), so a result can be
    passed back as an input. The code converts it to sRGB once, at the entry
    of the function, with one call of the runtime that reads `space`. This is
    the only read of a space at run time. An `alpha` of `undefined` is 1, as
    in a result.
  - A conversion of an input that an operator needs (the OKLab form for
    `ColorMix`) is computed where the operator is. On GLSL that is once for
    each pixel, next to the conversion of the cell operand, which is for each
    pixel anyway. On JavaScript the target is that such a conversion is
    computed once for each call and not for each cell of a loop: Tycho read
    7.2 ms for 64,000 cells through an OKLCh lightness against 0.2 ms for a
    channel read (Tycho). The implementation plan says how, or gives the
    cost for the user to decide.
  - A result that is the input itself is an `rgb` object, where the
    interpreter keeps the head of the value: the same color within the
    precision of the target, with another head, as in 5.2.
  - Witness (Tycho, plausible): a color that a timer assigns at each tick and
    that a pixel function reads, `let tint = hsl(t / 10, 1, 0.5)` with
    `board.map(c => colorMix(c, tint))`. With `tint` as a constant the host
    compiles the shader again at each tick; with `tint` as an input it
    compiles once and binds one uniform for each picture. `tint` is a name
    of the top level that the callback assigns. A local of the callback that
    the pixel function captures is not an input: a function literal that
    reads a local of an enclosing block declines on JavaScript today, with
    or without `inputs` (ran, see below; section 10).
  - **What exists for a number input** (ran at
    `f52f2b685d94c47590247894d0b8200f4234ab29`). With `let k = 6` and
    `function g(x: real) -> real { x + k }`, the expression `g(y) * 2`
    compiled with `inputs: { y: 'real', k: 'real' }` reads both inputs on
    both targets, through the user function (`u0_g(_.y, _.k)`,
    `_fn_ir_u0_g(y, k)`), and `freeSymbolTypes` gives `number` and `float`
    for each. The same body as the root function literal `(y) => g(y) * 2`
    with `inputs: { k: 'real' }` declines on JavaScript: "a Function literal
    that reads the free name `k`: its code is called with its arguments
    only" (`entryInputs()` of `compilation/ir/adapter.ts`: the engine calls
    a compiled function literal with its arguments only). A function literal
    declines on GLSL.
  - **The root that Tycho compiles on JavaScript** is a function literal
    today, one row of the raster, `(y, out, in) => for x …`. For an input,
    Tycho compiles the body of that literal as an expression, with the row,
    the arrays and the value in `inputs`. Tycho measured it on 0.204.5 with
    `inputs: {Yq: "integer", OUTq: "array<Pixel>", INq: "array<Pixel>", t:
    "integer"}`: it compiles, one compiled function called with two values
    of `t` stores the two results, and a pass of 320 × 200 costs 0.21 ms
    against 0.32 ms with the literal for a compute, and 0.41 ms against
    0.37 ms for an adjust (Tycho). So the decline of a function literal
    stays, and stage 2 needs only that a name of the type `color` works in
    `inputs` of an expression root as that number does.
  - A number input and a color input compile together, and
    `freeSymbolTypes` gives the form of each.
  - The names that a function reads are known after a compilation
    (`symbolDeps`), so Tycho's host compiles once to learn them and once
    more with `inputs`, once for each function (Tycho accepts this). Whether
    the engine can give them without a compilation is for the implementation
    plan to say.
  - A list of colors as an input declines, as today. An `array<color>` input
    is stage 3.

### 5.7 The boundary

- **JavaScript.** The object has the space of the value: `Rgb(x, y, 0)`
  gives `{space: 'rgb', c0: x, c1: y, c2: 0, alpha: undefined}`, where it
  gives an `oklch` object today. This is the object that the interpreter
  fallback gives today for the same expression. Tycho reads `space` in two
  places (`channelsToColor` of `src/graph-paper/graph/style-expressions.ts`,
  `src/graph-paper/notebook/drawing/bitmap.ts`); neither breaks (Tycho).
- **GLSL.** The result of a shader is a `vec4` in the space of the result
  expression, and the compile result names that space in a new field. The
  rule that admits a conversion only as the result goes away: `AsRgb` and the
  others compile anywhere. Tycho's color terminal takes an OKLCh `vec3`
  today and changes at adoption.
- **A host that needs one space.** Tycho's raster host writes the result of
  a pixel function to a normalized `RGBA8` framebuffer, so it needs an sRGB
  `vec4` with its alpha. It wraps the result in `AsRgb(…)`: `AsRgb` keeps the
  alpha, compiles at the root of a shader, and costs nothing for a result
  that is already sRGB. No compile option is added for this.

### 5.8 What this removes

To verify in the implementation, and to count in its report: the rows
`ashsv.own` and `ashsl.own`; the result-only rule of GLSL and
`Profile.resultOnly` for colors; the declines of an alpha, of a color
parameter, of `Field` and of `Equal` of colors; the run-time reads of
`space` by `toOklch()` inside compiled code; the members of `_SYS` that only
build the object of a constructor. `ColorToString` keeps its rule in this
plan; with a static space equal to the interpreter's, more of its operands
could compile, as a later item.

### 5.9 Emissions

Every compiled color changes its emitted code and its result object. The
implementation counts the changed tests, snapshots and pinned emissions and
reports them; the count is a cost to report, not a reason to choose
(`AGENTS.md`). Tycho's codegen audit moves at adoption.

## 6. Stage 3: the `color` cell

### 6.1 Storage

`array<color>` is an array of machine cells: four bytes for each cell, R, G,
B, A, sRGB of 8 bits, alpha not premultiplied, in one `Uint8Array`. It is
the storage of the tuple cell of four bytes: the bytes of an `ImageData` and
of an `RGBA8` or `RGBA8UI` texture. `arrayStorageKind()` gets one row,
`color`; the table of section 3 of the arrays spec gets the same row.

This changes a released behavior: since 0.202.0 an `array<color>` has
expression cells and keeps each color as written. A program that needs that
declares `array<any>`. A `real` cell is the precedent: it holds the machine
number of the value, not the value as written (decision U2 of the arrays
spec).

### 6.2 The read

A read of cell `i` gives `Rgb(r/255, g/255, b/255, a/255)` as machine
numbers, with no alpha operand when the byte is 255. In compiled JavaScript
it is four byte reads, each times 1/255, into four locals. A read out of
range (choice C5) gives a color of `NaN` channels, which matches no color,
as a tuple cell gives a tuple of `NaN`.

### 6.3 The store (choice C6)

A store converts the color to sRGB, then stores for each channel and for the
alpha the byte `floor(255 × v + 0.5)`, clipped to 0 to 255; a channel that
is not a number stores 0.

- These are the bytes of `colorToString(c)`, which rounds half up (ran): after
  `a[i] = c`, `a[i].hex` is `c.hex` for a color in the gamut.
- A read then a store keeps the byte, for each of the 256 values, in doubles
  and in 32-bit floats (computed). So `a[j] = a[i]` copies the cell.
- A store changes a channel in the gamut by at most 0.5/255: after
  `a[i] = c`, `a[i].matches(c, 1/255)` holds, and `a[i] == c` holds when `c`
  has an 8-bit form.
- A color outside the gamut is clipped channel by channel, with no gamut
  mapping: the search of `GamutMap` costs too much for each pixel. A program
  that wants it writes `a[i] = gamutMap(c)`.
- The interpreter and compiled code store the same byte. In compiled
  JavaScript the store goes through a `Uint8ClampedArray` view of the same
  buffer, which clips and stores 0 for a `NaN` with no test in the code.

### 6.4 Rules of the compiled code for cells

The measurement of section 7 shows that the arithmetic of the scale costs
1.8 to 2.6 times a pass on bytes. Three rules keep a program that moves and
tests pixels at the speed of bytes. Each gives the value of the rule it
replaces.

1. **A cell stored unchanged** (`a[j] = a[i]`, `screen.set(x, y,
   walls.get(u, v))`): the four bytes are copied.
2. **`==` and `!=` of a cell with a constant**: a test of the four bytes
   when each channel of the constant is within 1e-6 of a multiple of 1/255,
   and the constant `False` (`True` for `!=`) otherwise. Two levels are 1/255
   apart, so at most one is within 1e-6 of the constant.
3. **A constant stored in a cell**: its bytes, computed when the code is
   compiled.

### 6.5 The host

`ce.array(bytes, "color")` adopts a `Uint8Array` of four bytes for each
cell, with no copy. `cells` is that `Uint8Array`, with `version`,
`noteStore()`, `markStale()`, `swapCells()` and the reference form of
`toMathJson({ objects })`, as the tuple cell has. `ArrayFrom(colors,
"color")` stores each color by the rule of 6.3.

### 6.6 GLSL

An `array<color>` is an input that a shader reads, on the terms of an array
of tuple cells (`docs/COMPILATION-MODEL.md`, "On GLSL"). With a normalized
texture (`RGBA8`, `storage: 'sampler2D'`) the read is the texel, an sRGB
`vec4`, with no arithmetic. With `RGBA8UI` it is the texel divided by 255.
A pixel function whose result is an sRGB color writes it as it is to a
normalized framebuffer.

Tycho's acceptance test is that its Game of Life gives the same pixels on
GLSL and on JavaScript. It holds for every channel that is a multiple of
1/255 (the read then store above). For a channel at an exact half between
two levels, the byte of a framebuffer was not checked, and a 32-bit float
rounds such a value to one side or the other (0.3 is above its level in
32 bits, 0.7 below). Tycho's Game of Life stores white and black, the
channels 0 and 1, and no acceptance of Tycho stores a half level on both
routes (Tycho); its spec says that a function whose channels are not whole
levels can differ by one step between the routes.

### 6.7 Stage 3 as implemented

- **The byte rule** is `channelByte()` and `colorCellBytes()` of
  `numerics/color-conversion.ts`, which the interpreter, the host interface
  and the fold of compiled code call. The alpha of a store is the alpha as
  written; the three channels are converted to sRGB.
- **The read divides by 255** (`CHANNEL_MAX`), in the interpreter and in
  compiled code, as 6.2 says. The product by `1/255` was tried and
  dropped: it has another last digit for 24 of the 256 bytes, and
  `floor(c.r * 255)` in compiled code is then one under the byte. The
  division costs nothing that the instrument measures.
- **The interpreter multiplies with more digits than a double.**
  `px[i].r * 255` is `76.99999999999999485` for the byte 77 in the
  interpreter, and 77 in compiled code: the precision of the target, with
  either read.
- **The rules of 6.4** are in the fold (`colorCellRule()` of
  `compilation/ir/passes.ts`), on the operators `cbyte` (the level of a
  channel) and `arr.setcb` (the store through the clamped view). They apply
  where the read of the cell is in the function of the test or of the
  store. A cell that a user function returns is a color object there,
  because the compiler does not inline a function that reads an array, so
  Tycho's `get(x, y) == live` is the four tests within 1e-6, not the test
  of four bytes that section 7 assumed. The measured step is under the bar
  without the rule (below).
- **Declines:** a store of a color that can be of two spaces at run time
  (the remedy is `AsRgb` of each arm; a color input is stored, with the
  interpreter's bytes); `At` with a range or a list of indexes, and
  `ListFrom`, of color cells. `AddTo` of a color cell is an
  error of the canonical form.
- **The color object of a call.** `_SYS.color` read the channels with
  `readColorChannels()`, which makes an array at each call: Tycho's Game of
  Life step, which reads each cell through a protocol method, took 24
  times the step on bytes (75.8 ms against 3.1 ms at 256 × 256). It now
  asks `admitsColorChannels()`, which allocates nothing and gives the same
  answer (a test compares the two).
- **Measured** (compiled JavaScript, a shared machine, load average 5 to
  8):
  - the invert pass, `scripts/repros/2026-11-26-array-compiled-store-cost.mts`,
    cases (5) to (7): 1024 × 1024, 2.5 to 2.6 ms on bytes and 3.6 to 3.9 ms
    on colors, a ratio of 1.40 to 1.50; 320 × 200, 0.111 ms and 0.189 ms,
    a ratio of 1.70 to 1.73 (four runs of 400 frames). `inv` is inlined, and
    no color object is made;
  - Tycho's Game of Life step through `get` and `set` of a raster,
    `scripts/repros/2026-11-28-ce1952-life-color-raster.mts`: 1024 × 1024,
    49 to 68 ms on bytes and 58 to 77 ms on colors, a ratio of 1.13 to
    1.21; the two boards hold the same bytes after 25 steps;
  - Tycho's instrument (`2026-11-28-ce1952-color-fields.mts` of its
    repros) reads `READY`, its case B2 `ok`, and its invert of 320 × 200
    0.21 ms for bytes and 0.21 ms for colors.
  The bar D5 (at most twice the byte pass) holds for each. The Game of
  Life on GLSL was not run here: the shader reads the cells with one fetch
  on both cell types (a test compares the read of each cell with the
  JavaScript read, on a normalized and on an integer texture).

## 7. Speed

Tycho's instrument (`scripts/repros/2026-11-28-ce1952-color-loop-arithmetic.mjs`
in Tycho, plain JavaScript, 1024 × 1024, Node v26.13.0, M5 Max, a shared
machine):

| Loop | bytes today | color, 0 to 1 |
| --- | --- | --- |
| Invert, the store with `Math.round` and a clip | 1.07 ms | 2.57 to 2.74 ms |
| Invert, the store through a `Uint8ClampedArray` | 1.07 ms | 1.98 to 2.08 ms |
| Game of Life, one generation, four tests within 1e-6 for each `==` | 14.8 to 16.0 ms | 27.3 to 28.6 ms |
| Game of Life, the constants folded to bytes (rules 2 and 3) | 14.8 to 16.0 ms | 14.9 to 16.0 ms |

`ce-desk` timed the store of 6.3 in the same kind of loop (two runs, the
minimum of 41 passes, load average 5): bytes 1.14 to 1.17 ms; `Math.round`
and a clip 2.71 to 2.79 ms; a clamped view, half to even, 2.26 to 2.28 ms;
a clamped view with `floor(255 v + 0.5)` 2.34 to 2.76 ms. Tycho timed the
same four in its instrument (mode `invert-clamped-half-up`; three runs, one
process for each mode, load average 4.3): bytes 1.00 to 1.08 ms; a clamped
view, half to even, 1.94 to 1.95 ms; a clamped view with `floor(255 v +
0.5)` 2.13 to 2.14 ms; a clip and `Math.round` 2.55 to 2.60 ms. The rule of
6.3 is 2.0 to 2.1 times the byte pass: at the bar of D5, not under it. Stage
3 measures it in
the code that the compiler emits, on a quiet machine; if it is above 2
times, the user chooses between the bar and the rounding (C6).

## 8. Stages

| Stage | Content | Size (estimate) |
| --- | --- | --- |
| 1 | Sections 4.1 to 4.6 in the interpreter; the reference pages | M |
| 2 | Section 5 on JavaScript and GLSL; `Rgb255`, the fields, `matches`, `Equal` and `update` compiled; a color input (5.6) | L |
| 3 | Section 6: the cell, the host interface, the three rules, GLSL | M |

Each stage is a set of commits with its tests and its documents. Stage 1 can
be released alone. Tycho asks for stages 2 and 3 in one release: the user
wants the final raster API before the first release of rasters, and Tycho
documents the fields for rasters only when a pixel function that reads them
compiles. `array<Pixel>` and the tuple cell stay as they are; this plan
removes nothing from the arrays spec.

An implementation plan for stage 2 comes before its code, as for the arrays
(`docs/plans/2026-11-25-mutable-arrays-implementation-plan.md`): it names the
type of a color in the IR, the rows, and the passes that keep a color in
locals.

**Tycho half, at adoption.** In `src/graph-paper/notebook/drawing/prelude.ts`:
remove `Byte`, `Pixel`, `rgba` and `pixel`; `Raster.pixels` is an
`array<color>`. In `src/graph-paper/notebook/drawing/raster.ts`: remove
`figureColorPixel`. In `src/plot-core/ce-aliases.ts`: `RGB_255_NAMES` become
aliases of `rgb255`. The color terminal of its shaders reads the space that
the compile result names. A color that changes between two pictures is
declared as an input and bound as a `vec4` uniform in sRGB (5.6). No raster
function is released, so no document migrates.

## 9. Choices of this plan

The user approved each as written on 2026-11-28.

- **C1. Built-in members of `color` in one table of the engine** (4.4).
  Alternative: the library declares a protocol and makes `color` conform, with
  implementations of the host. Not taken: compiled code declines an
  implementation of the host, and a member named `update` or `matches` would
  be ambiguous with a protocol of a program that declares the same name on
  `color`.
- **C2. `Color` of a string answers in the space of the string** (4.6).
  Alternative: keep OKLCh; then `color("#ff8000").g` is not 128/255, and the
  fold of 5.4 still makes a compiled constant exact enough for the byte test
  of rule 2 (it is within 1e-6). This is the one choice that changes a value
  of the interpreter that programs can read today.
- **C3. Arms of two spaces are converted to OKLCh** (5.2). Alternative: a
  decline. Not taken: OKLCh is the value of today, so nothing gets worse.
- **C4. Conversions among sRGB, OKLab and OKLCh as operations of the IR**
  (5.4). Alternative: calls of the runtime that write three numbers in a
  buffer of the module; then a constant is not folded by the passes and
  needs a rule of its own, and GLSL keeps its own helpers.
- **C5. A read out of range gives a color of `NaN` channels** (6.2).
  Alternative: `Missing`, the value of a read out of range of expression
  cells and of `array<color>` today (ran).
- **C6. The store rounds half up**, `floor(255 v + 0.5)` (6.3), the bytes of
  the hex string. Alternative: half to even, the plain store of a
  `Uint8ClampedArray`, about 0.1 ms faster for each pass over 1024 × 1024;
  then `rgb(0.3, 0.3, 0.3)` stores 76 where its hex string says `4d` (77),
  and so for a channel of 0.7.
- **C7. The hue of a gray.** `asOklch("#808080")` has the hue 89.88 of a
  chroma of 2.2e-8 (ran). Proposed: `c.h` is 0 when `c.c` is under 1e-6, the
  test that the mix of two colors already makes
  (`numerics/color-conversion.ts`). In 32-bit floats the chroma of a gray is
  larger than that; the known-limitations line of
  `docs/COMPILATION-MODEL.md` for the hue of a gray on GLSL stays.
- **C8. Operator names**: `Rgb255`, `ColorMatches`, `ColorUpdate`; the fields
  are `Field(c, name)`.
- **C9. A color input is held in sRGB** (5.6). Alternatives: OKLCh, the form
  of today's compiled color; not taken, because a cell and a framebuffer are
  sRGB, so an input that is stored or shown would be converted twice. A
  space in the declaration of the input (`color<rgb>`); not taken, because
  it adds a parameter to the type `color`, which D1 keeps as one type. On
  JavaScript, an input that must be an `rgb` object; not taken, because a
  result in another space could not be passed back.

## 10. Not in this plan

- A space in the type of a color (`color<oklch>`), and so an input that the
  code holds in a space other than sRGB.
- A list of colors as an input of compiled code.
- A local of an enclosing block that a compiled function literal captures,
  as an input or as a constant, and an input of a root function literal
  (5.6). Both are `issues/CE-1954.md`, which does not depend on colors.
- A byte constructor for a cell (a program that needs whole levels writes
  `round(255 * c.r)`), and fields on the scale of 0 to 255 (D2).
- Fields for OKLab, HSL and HSV.
- `ColorToString` of more operands; a filtered `sample`; premultiplied alpha;
  a cell of more than 8 bits for each channel; `interval-js` and the `bigint`
  mode, where a color declines today.
- Gamut mapping in a store.

## 11. Documents that change

- `docs/COMPILATION-MODEL.md`: "Color values" is written again (the form,
  the space, the alpha, the boundary); "Arrays" and "On GLSL" get the color
  cell; the known-limitations lines on `ColorToString` and on the hue of a
  gray are read again.
- `src/compute-engine/compilation/ir/README.md`, "The colour lane".
- `docs/plans/2026-11-25-mutable-arrays-spec.md`: section 3 gets the row, and
  U5 a line that says this plan takes its later step.
- `docs/TYPE-SYSTEM.md`, the section on `array<T>`.
- `CHANGELOG.md`: the fields, `rgb255`, `matches`, the equality of colors;
  the changes of behavior (C2, the cell of `array<color>`, the space of a
  compiled color at the boundary).
- `src/epsil/docs/`: the library page for the functions, and the page that
  describes fields for the fields of a color.
- `~/dev/cortexjs.io/docs/compute-engine/86-reference-colors.md`, and the
  pages that describe `array<T>` (`08-guide-types.md`, `13-guide-compile.md`).
- `issues/CE-1952.md`: `fixed` when stage 3 is committed; Tycho verifies with
  its instrument and deletes the file.

## 12. Acceptance

**Stage 1.**

- Each row of the witness table of `issues/CE-1952.md` that names the
  interpreter gives the value asked; Tycho's instrument
  (`scripts/repros/2026-11-28-ce1952-color-fields.mts`) reads READY for
  those rows.
- `rgb(1, 0, 0) == hsl(0, 1, 0.5)` and `rgb(1, 0, 0) == color("#ff0000")`
  are `True`; `rgb(1, 0, 0) == rgb(0, 1, 0)` is `False`; an `if` on each
  takes a branch.
- `colorToString(rgb255(255, 128, 0))` is `"#ff8000"`; `rgb255(128, 0, 0).r`
  is `128/255`.
- A property test: for colors of each space, `c.r`, `c.g`, `c.b` equal
  `colorToColorspace(c, "rgb")`, and `c.l`, `c.c`, `c.h` equal
  `colorToColorspace(c, "oklch")` outside the gray rule of C7.

**Stage 2.**

- Each compiled row of the witness table compiles on JavaScript; the fields
  other than `hex`, `matches` and `Equal` compile on GLSL.
- For a corpus of colors of each space, each compiled field equals the
  interpreter's within the precision of the target; on JavaScript the
  conversions give the interpreter's doubles.
- The emitted JavaScript of a function that makes, converts and compares
  colors makes no object: a test reads the emitted code, and a benchmark
  compares it with the same arithmetic written by hand.
- The witness of 5.6 compiles once on each target with `tint` as an input,
  and gives the interpreter's color, within the precision of the target, for
  a `tint` of each of the five spaces, for one with an alpha and for one
  outside the sRGB gamut. On GLSL the input is one `vec4` uniform. A number
  input compiles in the same code. On JavaScript the root is the form that
  Tycho's host compiles: an expression with an `array<Pixel>` input that it
  stores into (an `array<color>` in stage 3), a number input and a color
  input, the color read through a user function.
- The count of changed tests, snapshots and pinned emissions is in the
  report.

**Stage 3.**

- `ce.array(new Uint8Array(16), "color")` is an array of 4 colors on those
  bytes; a store through the engine shows in the bytes, and the reverse.
- A read then a store keeps each of the 256 values of a byte, in the
  interpreter and in compiled JavaScript; the interpreter and compiled code
  store the same bytes for a corpus of colors, at the halves included.
- The speed bar of D5, measured by the instrument of the arrays
  (`scripts/repros/2026-11-26-array-compiled-store-cost.mts`) extended with
  an invert pass on an `array<color>`, and by Tycho's Game of Life on
  JavaScript and on GLSL.
- Tycho's Game of Life gives the same pixels on GLSL and on JavaScript.
- The three rules of 6.4 show in the emitted code: a copy of a cell and a
  test against a constant with an 8-bit form make no multiplication.
