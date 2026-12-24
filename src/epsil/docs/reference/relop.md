---
title: Relations Reference
sidebar_label: Relations
slug: /epsil/reference/relop/
description: "The relations library of Epsil: every definition with its Epsil spelling, MathJSON name, signature, and full description."
hide_title: true
date: Last Modified
# GENERATED FILE — do not edit. The entries come from the library
# definitions (src/compute-engine/library/) as `epsil doc` describes them;
# the introduction comes from relop.intro.md when that file exists.
# Regenerate with `npm run doc` (scripts/build-library-reference.ts).
---
# Relations

The 30 definitions of the relations library, each with its Epsil spelling, its MathJSON name, its signature and its full description.

Each definition is listed under its Epsil spelling (the MathJSON name when
it has none), with its signature in the engine's type syntax. The
[Standard Library](/epsil/library/) page is the one-page index of every
category.

## Definitions

### Approx

`(any, any*) -> boolean`

Approximate-equality relation (approximately equal).

### ApproxEqual

`(broadcastable<any>, broadcastable<any>*) -> boolean`

Approximate equality.

Two numbers are approximately equal when `chop(a - b)` is 0: the real and the imaginary part of the difference are at most the tolerance of the engine (1e-10 by default).

Two lists or two tuples are approximately equal when they have the same length and corresponding elements are approximately equal.

```epsil
ApproxEqual(0.1 + 0.2, 0.3)
// ➔ true
```

```epsil
ApproxEqual([1, 2], [1, 2 + 1e-12])
// ➔ true
```

### ApproxNotEqual

`(any, any*) -> boolean`

Approximately-not-equal relation.

### congruent

MathJSON `Congruent` · `(number, number, modulo: number) -> boolean`

- argument 1 — One side of the congruence, an integer, or an integer expression such as `2^(3^20)` that is reduced without being computed; a symbolic side, or a side that is not an integer such as `1/2`, leaves the call unevaluated. Sample: `17`.
- argument 2 — The other side of the congruence. Sample: `5`.
- `modulo` — The modulus; its sign does not count, and 0 or a value that is not an integer leaves the call unevaluated. Sample: `3`.

Indicate that two expressions are congruent modulo a number

```epsil
congruent(17, 5, 3)
// ➔ true
```

```epsil
congruent(-1, 6, 7)
// ➔ true
```

### Equal

`(broadcastable<any>, broadcastable<any>, broadcastable<any>*) -> boolean`

Equality comparison (equal to).

### Greater

`(broadcastable<any>, broadcastable<any>*) -> boolean`

Greater-than comparison (strictly greater than).

### GreaterEqual

`(broadcastable<any>, broadcastable<any>*) -> boolean`

Greater-than-or-equal comparison (greater than or equal to).

### identicallyEqual

MathJSON `IdenticallyEqual` · `(any, any) -> boolean`

- argument 1 — One side; a list is compared as a whole, not element by element. Sample: `(x + 1)^2`.
- argument 2 — The other side. Sample: `x^2 + 2x + 1`.

Identity comparison (`\equiv`).

True iff the operands are equal for every value of their free variables.

```epsil
identicallyEqual((x + 1)^2, x^2 + 2x + 1)
// ➔ true
```

### isSame

MathJSON `IsSame` · `(any, any) -> boolean`

- argument 1 — One expression, compared as written, before it is put in canonical form. Sample: `x + 1`.
- argument 2 — The other expression. Sample: `1 + x`.

Compare two expressions for structural equality Compare the written trees after explicit escapes. `evaluate` inserts a value and `ReleaseHold` splices quoted syntax. For example, `isSame(1 + 1, 2)` is False and `isSame(evaluate(1 + 1), 2)` is True.

```epsil
isSame(x + 1, x + 1)
// ➔ true
```

```epsil
isSame(x + 1, 1 + x)
// ➔ false
```

```epsil
isSame(1 + 1, 2)
// ➔ false
```

```epsil
isSame(evaluate(1 + 1), 2)
// ➔ true
```

### Less

`(broadcastable<any>, broadcastable<any>*) -> boolean`

Less-than comparison (strictly less than).

### LessEqual

`(broadcastable<any>, broadcastable<any>*) -> boolean`

Less-than-or-equal comparison (less than or equal to).

### NotApprox

`(any, any*) -> boolean`

Negated approximate-equality relation (not approximately equal).

### NotApproxEqual

`(broadcastable<any>, broadcastable<any>*) -> boolean`

Negated approximate equality.

In a chain, each adjacent pair is tested.

```epsil
NotApproxEqual(1, 1.001)
// ➔ true
```

### NotApproxNotEqual

`(any, any*) -> boolean`

Negated approximately-not-equal relation.

### NotEqual

`(broadcastable<any>, broadcastable<any>*) -> boolean`

Inequality comparison (not equal to).

### NotGreater

`(any, any*) -> boolean`

Negated greater-than relation (not greater than).

### NotGreaterNotEqual

`(any, any*) -> boolean`

Neither greater than nor equal to.

### NotLess

`(any, any*) -> boolean`

Negated less-than relation (not less than).

### NotLessNotEqual

`(any, any*) -> boolean`

Neither less than nor equal to.

### NotPrecedes

`(any, any*) -> boolean`

Negated precedes relation (does not precede).

### NotSucceeds

`(any, any*) -> boolean`

Negated succeeds relation (does not succeed).

### NotTilde

`(any, any*) -> boolean`

Negated similarity relation (not similar).

### NotTildeEqual

`(any, any*) -> boolean`

Negated approximately/asymptotically-equal relation (not approximately equal).

### NotTildeFullEqual

`(any, any*) -> boolean`

Negated isomorphism/congruence relation (not isomorphic or congruent).

### Precedes

`(any, any*) -> boolean`

Precedes relation in an ordering (comes before).

### Same

`(any, any*) -> boolean`

Structural identity of evaluated values (Epsil `===`).

Evaluate each operand once and compare adjacent values without numeric tolerance. Lists are compared as a whole. Use `isSame` to compare expressions as written.

### Succeeds

`(any, any*) -> boolean`

Succeeds relation in an ordering (comes after).

### Tilde

`(any, any*) -> boolean`

Generic similarity relation (`\sim`): similar geometric figures, asymptotic equivalence, or "is distributed as". Inert: stays symbolic.

### TildeEqual

`(any, any*) -> boolean`

Approximately or asymptotically equal

### TildeFullEqual

`(any, any*) -> boolean`

Indicate isomorphism, congruence and homotopic equivalence
