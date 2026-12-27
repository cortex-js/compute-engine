# LaTeX Dictionaries

This directory holds the LaTeX parsing/serialization dictionaries, one file per
domain (`definitions-arithmetic.ts`, `definitions-calculus.ts`, …). Each entry
maps a LaTeX trigger to a MathJSON head and back.

This README documents the **integral subsystem** (`\int`, `\iint`, `\oint`, …)
specifically: its parse → canonicalize → evaluate → serialize pipeline spans
several modules (`definitions-calculus.ts` here, plus `library/calculus.ts`,
`library/core.ts`, `symbolic/antiderivative.ts`, `boxed-expression/`), and the
pieces have non-obvious invariants that are easy to break in isolation. If you
touch one stage, read this first.

## Triggers and shadowing

A declaration can take a name back from the dictionary only when the special
meaning of the name resolves through `parseSymbol` and the scope. A bare-token
`latexTrigger` claims its tokens before `parseSymbol` runs, and no declaration
and no `resolveSymbol` handler can reclaim them. Before you add a trigger on a
bare letter or a bare Greek command, choose one of two designs:

- **Free the letter.** Use this when the bare spelling is usually a variable.
  The trigger is upright markup only. Example: `CatalanConstant` is
  `\operatorname{G}`; a bare `G` is the symbol `G`. `e` and `i` follow the same
  model (`\exponentialE`, `\mathrm{e}`).
- **Yield to a declaration.** Use this when the bare spelling has a real
  mathematical meaning. The parselet keeps the default reading and declines when
  the user declared the name. Example: `\gamma` is `EulerGamma`, but after
  `ce.declare('gamma', 'real')` it is the symbol `gamma`. Euler `D_x f` is a
  derivative, but `D_x` is a symbol when `D_x` is declared, and `D_x f` is a
  product when `D` is declared with a non-function type. Test for a function
  type, not for any declaration: the library `D` is itself declared.

A parselet that declines returns `null`. It must not return the symbol name:
these parselets run before `parseFunction()`, so a returned name strands a
declared function call such as `\gamma(2, 1)` as an `InvisibleOperator` on the
raw route. Test both `ce.parse(s)` and `ce.parse(s, { form: 'raw' })`.

A command of the `SYMBOLS` table whose word is not its symbol name yields to an
explicit declaration of the word without a parselet (`yieldToCommandWord()` in
`parse-symbol.ts`): `\varepsilon` is `epsilonSymbol`, but `varepsilon` when
`varepsilon` is declared. `\Pi` does not, because `Pi` is the constant π.

An entry that reads a command as another symbol yields to an explicit
declaration with the internal field `_yieldsTo` (`CommandWord` in `types.ts`,
`commandYields()` in `parse-symbol.ts`), also without a parselet: `\varphi`,
`\zeta`, `\gamma`, `\pi` and the `\delta_` of `KroneckerDelta` have it. The
command is always the declared name that it makes with its subscript (`\gamma_1`
is `gamma_1`, and `\gamma^2_1` is `gamma_1^2`). The field `bare` tells whether a
declaration of the word alone is enough. For `\delta_`, it must give a meaning
to a subscript (a list, a defined function), so `\delta_{ij}` is a Kronecker
delta when `delta` is a number. For `\pi`, it is never enough; but the parser
looks for a declared function before it reads a symbol entry, so `\pi` is `pi`
when `pi` is declared as a function.

A `symbolTrigger` word yields to a declaration without a parselet
(`Parser.triggerWordYields()` in `parse.ts`). The entry
`{ symbolTrigger: 'gcd', parse: 'GCD' }` reads `\mathrm{gcd}(x, y)` and
`\operatorname{gcd}(x, y)` as `GCD`. After `ce.declare('gcd', 'function')` both
are a call of `gcd`; the command `\gcd` is still `GCD`. The rule has four
limits:

- The declaration is explicit: `ce.declare()`, `ce.assign()`, a name that the
  expression being parsed binds, or a fact of the `resolveSymbol` handler. A
  name whose type the engine inferred from an earlier use does not count.
- The entry reads the word as another name: its `parse` when that is a name,
  else its `name` (the flag `yieldsToDeclaration` of the indexed entry, set in
  `makeIndexedEntry()`). An entry that reads the word as itself (`GCD`,
  `Heaviside`, or the entry of a host for a function that it declares) is kept,
  also when another entry of the same word yields. An entry with a parse handler
  and no `name` yields: give such an entry the `name` of the word to keep it.
- The entry is a function or an expression. The keyword words (`if`, `for`,
  `where`) are prefix and infix entries and keep their reading.
- A declaration whose type is not a function does not take the word directly
  before an opening parenthesis, in any spelling (`(`, `\lparen`, `\left(`,
  `\bigl(`). With `mean` declared as a number, `\mathrm{mean}+1` is `mean + 1`,
  and `\operatorname{mean}(x)` is still `Mean(x)`, which is what the serializer
  writes for `Mean`. So a product of such a variable and a parenthesized factor,
  `\mathrm{mean}(x+1)`, is read as a call; write `\mathrm{mean}\cdot(x+1)` or
  `\mathrm{mean}\,(x+1)`. A subscript or a superscript after the word gives the
  word to the variable: with `log` declared as a number,
  `\operatorname{log}_2(x)` is the symbol `log_2` applied to `x`, not a
  logarithm (`\log_2(x)` is).

The serializer writes the usual spelling of a library name, and the name itself
when a declaration takes that spelling: `GoldenRatio` is `\varphi`, and
`\operatorname{GoldenRatio}` when `varphi` is declared. `Zeta(3)`,
`KroneckerDelta(1)`, `Mean(x)` and `epsilonSymbol` follow the same rule. The
option `declarationOf` of the serializer gives the declarations. The engine
supplies it (`latexSerializeOptions()`): the current scope, the names that the
expression binds, and the facts of the `resolveSymbol` handler.
`Serializer.isTakenByDeclaration()` asks the parser (`yieldsInLatex()` in
`parse.ts`), so an entry that yields to a declaration needs no `serialize`
handler for this. `LatexSyntax` used without an engine knows no declaration.

Two known limits:

- The LaTeX is correct for the scope that is current when it is written. In
  another scope, which declares `varphi`, a `\varphi` written before is
  `varphi`.
- A name that only the LaTeX introduces is read before anything declares it:
  with no declaration of `max`, the parameter of
  `f(\mathrm{max}) := \mathrm{max} + 1` is `Max`.

Some spellings are fixed on purpose:

- `\operatorname{\alpha}` is the plain symbol `alpha`, so a Greek constant
  cannot use upright markup as its trigger. `\operatorname{EulerGamma}` (any
  MathJSON name inside `\operatorname{}`) round-trips without a dictionary
  entry, which is why `EulerGamma` serializes to that form.
- `\varphi` is `GoldenRatio` when `varphi` is not declared; `\phi` stays a plain
  variable.
- The three-token triggers `\mu_0` and `\varepsilon_0` (`DEFINITIONS_PHYSICS` in
  `default-dictionary.ts`) parse as the constants `Mu0` and
  `VacuumPermittivity`. This is intentional (user decision 2026-06-22). The
  braced form `\mu_{0}` is the plain symbol `mu_0`. Known limit: the plain
  symbol `mu_0` serializes as `\mu_0`, which parses back as `Mu0`.

## The shape of an `Integrate` expression

```
["Integrate", integrand, limit₁, limit₂, …]
```

- `integrand` — a `Function` literal `["Function", body, var]` that binds **only
  the integration variable(s) of that level**, _not_ free coefficients. So
  `∫ a·sin(x) dx` is `Integrate(Function(a·sin(x), x), Limits(x,…))` — `a` stays
  free. (Was a bug: it used to bind `a` too.)
- each `limitᵢ` is `["Limits", var, lower, upper]`. `Nothing` marks a missing
  bound (`∫_0 …`) or a missing variable.
- the order of the limits follows Mathematica (user decision 2026-07-24): the
  **first** limit is the **outermost** integral, and the last limit is
  integrated first. A bound may refer to the variables of the limits before it:
  `Integrate(1, Limits(x, 0, 1), Limits(y, 0, x))` is the area of a triangle,
  `1/2`. A bound that refers to its own variable or to a later (inner) variable
  is a free symbol for the symbolic route, and the numeric route declines it.
  See `nIntegrateMultiple` in `library/integrate.ts`.

`CircularIntegrate` (`\oint`) shares the parser/serializer but is **not**
canonicalized the same way — its body is left as a bare application and its
limits stay `Tuple`, not `Limits`. See the serialization caveat below.

## Parsing (`definitions-calculus.ts`)

**Nested integrals parse by recursion, one integral sign per level — not by a
loop.** `\int_1^2\int_3^4 x·y dx dy` is parsed as the outer `\int` whose
integrand is, recursively, the inner `\int`. The result nests:

```
Integrate(Function(Integrate(Function(x·y, x), Limits(x,3,4)), y), Limits(y,1,2))
```

The load-bearing rule is **`nIntegrals`** (the
`parseIntegral(command, nIntegrals)` argument): it caps how many trailing
differentials a level may consume. A single `\int` claims exactly one
differential; the rest belong to the enclosing integrals.

- `\int` → 1, `\iint` → 2, `\iiint` → 3 (same for `\oint`/`\oiint`/`\oiiint`).
- Without this cap the innermost integral greedily swallowed **all** the
  differentials (`dx dy dz`), leaving the outer integrals with a `Nothing`
  variable — so the expression could not evaluate. This was the original bug.

Convention: the **innermost** differential pairs with the **innermost** integral
(`dx` ↔ `\int_3^4`), the next outward differential with the next integral (`dy`
↔ `\int_1^2`). Verify any change with **distinct** bounds (`\int_1^2\int_3^4`),
never `\int_0^1\int_0^1`, which can't reveal a swap.

`\iint` / `\iiint` are genuine multi-sign-at-one-level notations: they parse to
a single, **flat** `Integrate` with 2/3 limits (`nIntegrals` lets one level bind
several differentials). `\int\int` parses to a **nested** `Integrate`. Both are
correct; they are different expressions.

The sub/superscript-capturing code is straight-line (one set of limits per
sign). An earlier `while` loop gated on `parser.match(command)` where `command`
is the MathJSON head (`'Integrate'`), which never matches a `\int` token — so it
always ran once. It was removed; do not reintroduce it thinking it merges
`\int\int` into one level (that would defeat the nesting above).

## Evaluation (`library/calculus.ts`, `library/core.ts`, `symbolic/antiderivative.ts`)

A definite integral evaluates as: find an antiderivative `F`, then
`["EvaluateAt", F, a, b]` reduces to `F(b) − F(a)`.

Two invariants make nested and parametric integrals work:

1. **`EvaluateAt` reduces _symbolic_ results, not only numeric ones**
   (`library/core.ts`). `∫_3^4 k·x dx` → `7/2·k`, not an inert bracket. The
   guard is "reduce unless the application stalled on an unresolved
   antiderivative" — i.e. unless `F(a)`/`F(b)` still contains an inert
   `Integrate` (`!result.has('Integrate')`). An older guard required a pure
   number and so left every parametric definite integral unevaluated.

2. **`antiderivative()` collapses an inert nested integral before integrating
   it** (`symbolic/antiderivative.ts`). The outer integrand of `∫∫ x·y dx dy` is
   the inner `∫_3^4 x·y dx`, which arrives inert; it is `.evaluate()`d to
   `7/2·y` first, so the outer integration sees a concrete integrand. Together
   with (1), `∫_1^2∫_3^4 x·y dx dy → 21/4`.

`evaluate()` vs `.N()` honors the exactness contract: an exact integrand stays
exact/symbolic; only `numericApproximation` routes to `NIntegrate` (adaptive
quadrature, with a Monte-Carlo fallback). See the project `ARCHITECTURE.md`
"What `.N()` promises" section.

## Serialization (`serializeIntegral`)

- A limit is recognized as a tuple/range only for the heads the serializer
  lists: `Tuple`, **`Triple`**, `Pair`, `Limits`, `Range`. A 3-element `Tuple`
  is emitted to MathJSON as **`Triple`** (arity mapping in
  `boxed-expression/serialize.ts`), so `Triple` must be in that list — omitting
  it made `\oint` (whose limits are `Tuple`→`Triple`) serialize to the literal
  string `\ointundefined`.
- A flat 2-/3-limit integral serializes back to the **compact** sign (`\iint` /
  `\iiint` / `\oiint` / `\oiiint`) via `compactMultiIntegralSign`, so it
  round-trips to the same structure instead of a `\int\int…` stack. This only
  applies when the extra limits are bare (those signs take a single region
  subscript); otherwise it falls back to the iterated form. Nested integrals
  serialize one limit per level and never hit the compact path.
- An integral with no limit takes one bare limit for each parameter of its
  integrand `Function`, so `Integrate(Function(x y, x, y))` serializes to
  `\iint\!xy\, \mathrm{d}y \mathrm{d}x` and a parse gets the variables back. An
  integrand with no parameter (`Integrate(Sin)`) gets one sign and no
  differential: `\int\!\sin`.

## Tests

- `test/compute-engine/latex-syntax/calculus.test.ts` — parse + serialize +
  round-trip snapshots (incl. `MULTIPLE INTEGRALS`, `EXOTIC INTEGRALS`).
  **Snapshot suite — eval tests alone won't catch a broken parse structure.**
- `test/compute-engine/calculus/integration/definite-integrals.test.ts` —
  `DEFINITE INTEGRATION` (resolves symbolically, then applies the limits).
- `test/compute-engine/calculus/integration/rubi/integration-rules.test.ts` —
  rule-driven integration.
