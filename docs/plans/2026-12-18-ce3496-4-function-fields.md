# CE-3496.4 — Functions in the fields of a list of records

**Status:** approved and implemented. The limits in force are those of
`docs/COMPILATION-MODEL.md`, "Function values".
**Target:** JavaScript, outside the bigint and interval modes.
**Contract that would change:** `docs/COMPILATION-MODEL.md`, "Function values",
the part on a record with a field declared `function`.

## The case

```
type channel = record{ propensity: (list<integer>) -> number, change: list<integer> }

gillespie([
  channel(x => 0.005 * x[1] * (x[1] - 1), [-2, 1]),
  channel(x => 0.2 * x[2], [2, -1]),
], [60, 0], 5)
```

`gillespie` (`test/epsil/applications/chemistry.epsil`) calls
`c.propensity(x)` for each `c` of the list. It declines, because the elements
hold different functions and compiled code has no function value.

## What was checked

Measured at `3964207bdb80422ab37227bc0d610ccda873bbb3`, by rewriting the two
corpus functions by hand. Shares are of the self time of the benchmark's
functions. The times were taken without the box lock, so they are approximate.

| Program | Result |
| --- | --- |
| `gillespie` as written | declines |
| `gillespie`, with an integer in place of the function in each record, and a function that branches on it | compiles, 0.02 ms against about 200 ms, same value |
| `gillespie`, taking one function `(j, x) => …` and a list of changes | compiles, 0.02 ms, same value |
| `solveIVP` with no events and no code for events | declines |

- **`gillespie` (1.5% of the time) needs only this change.** The second row is
  the form that the compiler would produce.
- **`solveIVP` (5.5%) would not compile.** Without any event it declines on
  `let status: status = finished()`, a local of a variant type that a statement
  writes. Without that local it declines on `let yi = y`, a list of unknown
  element type. `locate`, which it calls, declines on arithmetic of a tuple and
  a list in some calls. More causes can follow. None of them concerns a function
  in a record, so `solveIVP` is not a goal of this plan.

## Design

**The field holds the index of its function.** Where a list literal has
elements that are constructor calls with a known function in one field, the
code stores the integer 1, 2, … in that field. The compiler keeps, with the
type of the field, the functions that the indexes name.

**A call is a branch.** `c.propensity(x)` becomes a test of the index for each
function, and each branch calls one function as a direct call does. Arguments
are evaluated once, before the branch. With one function there is no test.

**The set of functions is part of the specialization key** of a function that
receives the list, as the single function is today.

**What a function in a field can read** stays as it is for a record passed
directly: its parameters, the library and numeric constants. A name of the
caller declines.

**Field types.** The field can be declared `function`, or with a signature such
as `(list<integer>) -> number`. The rules of CE-3496.1 apply to the arguments.
The results of the branches must have one shape. An integer and a real give a
real.

## What stays a decline

- A list that the host gives at run time.
- A list built by a comprehension, a join or a loop whose records hold
  different functions. One literal in a comprehension is one function, so it
  compiles.
- A function read as a value, a record given back to the host, and a write of
  the field.
- More than 16 different functions in one list, to limit the size of the code.

## Steps

1. The list literal, its type and the branch, with `gillespie` as the test.
2. A field with a signature type, for a record passed directly. Today only
   `function` is accepted.
3. The documentation, the changelog and the compile guide.

## Tests

Each is compared with the interpreter: one, two and three functions; two
elements with the same function; the list passed through two functions; an
element read at an index and in `map`; an argument with an effect, evaluated
once; a seeded random draw in the caller; results of two lanes; each decline
above. For the benchmark: 0 changed values, and `gillespie` compiles.

## Decision

The user chose the first option.

1. **Build it.** The compiler already handles the form that it
   would produce, so the new code is the field type and the branch. It gains one
   corpus function, 1.5% of the time.
2. **Close the entry and document the rewrite.** A program can pass one function
   of the index, `(j, x) => if j == 1 { … } else { … }`, and a list of the other
   fields. This needs no code, and it compiles today.

`solveIVP` would need a plan of its own, starting with locals of a variant type.
