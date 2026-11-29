# Phase 1 of the parameter-binding model: the flag becomes the type

**Status: READY.** Implements phase 1 of
`2026-11-28-parameter-binding-model.md` (sections 4a and 7). Phase 2 is
`issues/CE-1962.md`. Read sites measured at `d145ae26d`.

## Goal

The 232 built-in definitions that set `broadcastable: true` declare their
mapped parameters `broadcastable<T>` instead. No value changes. The
`broadcastable` property of a boxed definition stays, derived from the
signature, so hosts (Tycho, `at-index-semantics.ts:1352`) keep reading it.
`broadcastable: true` on an external `OperatorDefinition` keeps working; its
deprecation moves to phase 2 (step 4).

## The key simplification

In phase 1 every position that the flag maps is declared
`broadcastable<T>`, so no built-in has a mapped position next to a position
that binds whole. "The operator is broadcastable" and "every position is
`broadcastable<T>`" are then the same fact, and the 83 read sites of the
flag can keep reading one boolean. The per-position plan for built-ins
(`threadableGate` stops letting the flag override the plan, `box.ts:2660`)
is needed only when a built-in has mixed positions, which first happens in
phase 2 (`Mandelbrot`, `Julia`). It moves to phase 2. The spec's phase 1
text is amended to say so.

Census of the read sites (83 real reads in 27 files, classified by hand):
45 need positions (fan-out, length checks, result-type lift, NaN and absence
gates), 19 only ask whether the operator maps, 16 declare or copy the flag,
3 other. One of the "other" is not about collections:
`liftsConditionalOperands` (`boxed-function.ts:14404`) threads a conditional
operand (`Sin(If(c, 3))`) for every flagged operator. It keeps reading the
derived boolean in phase 1; phase 2 must give it a home of its own (added to
the spec).

Compiled code does not read the flag: `OperatorRow.threads`
(`compilation/ir/operators.ts:147`) decides mapping. Phase 1 does not touch
compilation.

## Steps

### 1. Derive the boolean

In `boxed-operator-definition.ts` `_update` (`:2163`): for a definition that
is not a user function literal (`_isLambda` false), `broadcastable` is

```
def.broadcastable === true  ||  signatureHasBroadcastableParam(signature)
```

where `signatureHasBroadcastableParam` is true when some argument, optional
or variadic slot is `broadcastable<T>` (the test that
`broadcastableParamSlots()` already makes before it returns a plan,
`boxed-function.ts:20126`). A user function keeps its own setting
(`engine-declarations.ts:5310`, `paramsAreScalar`, and the reset at
`boxed-operator-definition.ts:2712`): deriving it there would give a user
function with a `broadcastable<value>` parameter the leaf mapping of the
flag.

**Measured in the probe (step 2):** derived for every non-lambda
definition, the boolean changed external values (an operator with a
JavaScript handler, `(a: broadcastable<number>, L: list<number>)`, mapped
its `L`: `h(1, [1, 2, 3])` went from `103` to `[99, 99, 99]`). So it is
derived for **library definitions only**, marked by the existing
`_standardLibrary` property of the definition. The probe also found that code
reading a built-in's parameter types changes with the wrapper: the numeric
collection check (`validate.ts:412`, `broadcastable<…>` is not a subtype of
`number`), the result type of `And` (`broadcastable<boolean>`), and error
texts that name the wrapper. Remedy (chosen): **a library definition keeps
two signatures** — the declared one, with `broadcastable<T>`, for printing
(`OPERATORS`, Epsil signature help, hover and completion detail; not
`ce.box('Sin').type`, which feeds typing: `Composition(Sin, Exp)` and
callback error texts read it), and a
working one with each `broadcastable<T>` unwrapped to `T` for validation,
operand and result typing and error texts. Values and error texts then
match the flag by construction. Phase 2 removes the working signature when
the per-position plan reads `broadcastable<T>` directly. Pre-existing
type/value mismatch found on the way: `issues/CE-1966.md`.

### 2. A probe before the migration

Migrate five definitions by hand: `Sin`, `Factorial`, `And`, `BesselJ`,
`Ceil`. Run the files that test them, and the acceptance tests of step 6.
The risk is the 13 callers of `broadcastableParamSlots()` (`box.ts:2642`;
`boxed-function.ts:7760, 16509, 16525, 16574, 17231, 17919, 17936, 18156,
20366, 25247`; `lower-functions.ts:768, 787`): for a built-in they returned
`undefined` and now return a plan. For a `T` that cannot hold a list the
plan maps to the cells, as the flag does; read each caller and confirm that
a plan on a built-in gives the same result. If a caller changes a value,
gate it on "user function" and record the gate as phase 2 work. Stop and
report if more than a few callers need a gate.

### 3. Migrate the library

A codemod (in `scripts/`, deleted after use, or kept in the scratchpad)
rewrites each definition whose `broadcastable` is `true`:

- each argument, optional and variadic slot type `T` becomes
  `broadcastable<T>`: `x: real` → `x: broadcastable<real>`, `real?` →
  `broadcastable<real>?`, `boolean+` → `broadcastable<boolean>+`;
- the `broadcastable: true` line is removed; a shared flags object that sets
  it (24 definitions, the gap between the text count 208 and the load
  count 232) loses the key;
- the result type is unchanged.

It works on the signature strings with the type parser and prints with the
type serializer, then checks that each new signature parses and that
`broadcastable<T>` wraps exactly the old slot types.

Not rewritten, keep `broadcastable: true` (their slot type can hold a list,
and `broadcastable<T>` would map one rank instead of the cells): `Add`,
`Equal`, `NotEqual`, `Less`, `Greater`, `LessEqual`, `GreaterEqual`,
`String`, `Remainder`, `Conjugate`, `Chop`, `Symbol`. The census file lists
them; the codemod refuses any slot type that can hold a list and prints it,
so the list is checked, not assumed. Phase 2 decides each.

`Mandelbrot` and `Julia` are rewritten like the others; phase 2 removes
their mapping.

### 4. The deprecated flag on external definitions

**Moved to phase 2 (implemented, then removed):** in phase 1 an operator
with a JavaScript handler maps only through the flag; a `broadcastable<T>`
parameter alone does not map it (`issues/CE-1966.md`). A warning telling
hosts to replace the flag would break their operators. The text below is
the design for phase 2.

In `_update`, for a definition that is not from a standard library and not
a user function literal, `broadcastable: true` logs one deprecation warning
per definition (through the engine's existing warning channel; find it, do
not add `console.warn`). The flag keeps working unchanged, so external
values do not change either. The signature rewrite of the spec (section
4a) is dropped from phase 1: it changes only the printed signature, and for
`any`, `value`, generic or absent signatures it has no equivalent. The spec
is amended. Phase 3 makes the flag an error.

### 5. Documentation

- The doc comment of `OperatorDefinitionFlags.broadcastable`
  (`types-definitions.ts:2895`): deprecated on input, derived on a boxed
  definition, no "equations" (the flag never mapped them: `Sin(x = 1)` is
  `incompatible-type`).
- `CHANGELOG.md`: the new printed signatures; the flag is still needed for
  a handler operator.
- The `OPERATORS` docs (`generate_OPERATORS.ts`), `src/epsil/docs/` pages
  that print signatures, the cortexjs.io pages that print them or describe
  the flag. Run every example against the source before writing it.

### 6. Tests

New file `test/compute-engine/broadcastable-signature-migration.test.ts`,
eager and lazy:

- `Sin((1, 2))` is `(sin 1, sin 2)`; `Power((1, 2), [3, 4])` is `[1, 16]`.
- `Add(Equal(x, 1), 2)` and `Multiply(Equal(x, 1), 2)` stay
  `incompatible-type`.
- `Sin(Range(1, 1e8))` is a lazy `Map` of count `1e8`.
- `Sin(If(c, 3))` threads as before.
- `ce.lookupDefinition('Sin').operator.broadcastable` is `true`; for
  `Mandelbrot` too.
- An external definition with `broadcastable: true` warns once and maps.
- A user function `(x: broadcastable<value>) ↦ …` keeps one-rank mapping.

Then the full suite under the box lock. The invariant is "no value
change": every failing test is either a printed type or signature (list it,
update it, report the count) or a defect of the migration (fix it).

## Out of phase 1

The per-position plan for built-ins and the `threadableGate` flip, the
review of `Mandelbrot`, `Julia` and the 12 list-capable definitions, a home
for conditional threading, P1, P2, points, compiled-code changes: phase 2
(`issues/CE-1962.md`). The shorthand: phase 3.

## Size

Medium. Step 2 decides whether it stays medium: a few gated callers keep it
so; many mean the derived boolean is not enough and phase 1 needs the
per-position plan after all, which is a new estimate for the user.
