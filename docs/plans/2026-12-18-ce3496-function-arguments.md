# CE-3496 — Functions passed to user functions

**Status:** approved 2026-12-18, with the three recommendations of "Decisions
for the user": CE-3496.2 first, the local helpers included, and `solveIVP` with
events a decline. Steps 1 to 4 are done. Step 5 is not started: a record passed
directly compiles no function of the corpus (`ROADMAP.md`, CE-3496.4).
**Target:** JavaScript, outside the bigint and interval modes. Other targets do
not change.
**Contract that changes:** `docs/COMPILATION-MODEL.md`, "Function values".

## What the corpus shows

Measured with `npx tsx benchmarks/epsil-applications.mts --no-timing --json
<file>` at `ef76bd3f54ee880008ec11e2fc9712f9c02bdbe4`. 36 functions decline with
a message about a function value. Each was sorted by reading its source. The
percentages are of the interpreter time of all the functions.

| Group | Functions | Time | Example |
| --- | --- | --- | --- |
| A. A local helper, called in its own block | 12 | 0.66% | `let sub = (i, j) => sc.same if a[i] == b[j] else sc.mismatch` |
| B. A local helper passed to a user function | 2 | 0.00% | `bisect(balanceAt, 0, 14, 1e-12)` |
| C. A literal that reads a name of its caller, or the function that receives it | 4 | 0.36% | `bisect(r => N(npv(r, flows)), -0.9, 1)` |
| D. A named function | 5 | 2.04% | `solveFixed(tab, decay, 0, 1.0, 1, n)` |
| E. A function in a field of a record | 7 | 7.26% | `ev.g(t, y)` |
| F. A function that a function returns | 5 | 0.29% | `(row) => (row - mu) / sigma` |
| G. A function given to `replaceGroups` | 1 | 0.00% | `renderTemplate` |

This differs from the ROADMAP entry in two ways:

1. **An annotated parameter is rare.** The entry gives CE-3496.1 the 27
   functions that have the message "a function value that is not the program or
   the literal of a `Map`…". Most of those are group A. One function of the
   corpus has a parameter of a function type (`chemistry/channel`), and it
   stores the function in a record (group E).
2. **The largest cause is not in the entry.** The body of a function argument
   or of a helper may call library operators only. `ap(t => h(t), c)` declines
   when `h` is a user function, and so does `ap(k, c)` when `k` calls one. This
   blocks functions in groups A, B, C and D.

Two narrower causes were found with programs of one or two lines:

- A helper that reads a parameter of the function being compiled declines, and
  compiles when that function is called from another one.
  `function top(c: real) { let f = t => t + c; f(1) + f(2) }` declines;
  with `let d = c` first and `f` reading `d`, it compiles.
- A named function whose body binds names with a pattern (`let (r, c) = p`)
  declines with "reads r, a name of the compiled code or an input": the walk
  that collects the names that a function binds (`binders()` in
  `engineArgument()`, `lower.ts`) does not read patterns.

## Design

**One rule replaces three.** Today a function reaches a call by three separate
paths, each with its own list of what the body may read: a parameter
(`resolveCallback()`), a local helper (`localHelper()`), and a field of a record
(`callbackField()`). The proposal is one compile-time value, a *known function*:

- the literal, or the literal of the named user function;
- its *captures*: each local or parameter of the enclosing code that the body
  reads, with the IR value that holds it at the call.

No function value exists in the emitted code. A callee is specialized for the
known function that it receives, as today.

**Captures are extra arguments.** A specialized callee gets one hidden parameter
for each capture, and passes it on when it passes the function on.

```
function bisect(f, lo, hi) { … f(m) … }
function root(c: real) { bisect(t => t * t - c, 0, 10) }
```

compiles to a `bisect` with the parameters `lo, hi, c1`, in which `f(m)` is
`m * m - c1`. The specialization key holds the literal and the IR types of its
captures, not their values, so a recursive callee makes a finite number of
copies.

**When a capture is read.** The interpreter reads a captured local when the
function is called. The caller waits while the callee runs, so the local cannot
change in between, unless the body of the function writes it. So the capture is
read after the last argument is evaluated, and a body that writes a capture
declines. A helper called in its own block reads its captures at each call, so a
local written between two calls is correct.

**Names are resolved where the literal is written**, not in the callee: a callee
with a local `d` must not change the `d` that the literal reads.

**What a body may read:** its own names, library operators, captures of any type
that a user function accepts as a parameter, numeric constants, and calls of
user functions. A user function is called through the ordinary lowering of
calls.

**Annotations.** A parameter type `(real) -> real` gives the types of the
literal's parameters. The argument of each call is checked as for an `Apply` of
the typed literal, and the result against the stated result. A call whose
argument is not proved to have the stated type declines, because the interpreter
gives an `incompatible-type` error: `(integer) -> real` called at `2.5`.

## Steps

Each step is one commit, with its own measurements. Stop after a step if the
next one needs a change of this design.

| Step | Work | Corpus functions it concerns |
| --- | --- | --- |
| 1 | The known function with its captures, for a literal passed to a user function (**CE-3496.2**). Calls of user functions in the body. | C |
| 2 | A parameter with a function type, and annotated literals (**CE-3496.1**) | none alone; needed by E |
| 3 | Named functions inside a user function, and the pattern fix (**CE-3496.3**) | D |
| 4 | Local helpers use the same rule, called or passed on | A, B |
| 5 | A function in a field of a record of known construction (**CE-3496.4**) | part of E |

A function listed in a step can still decline for another reason. The benchmark
reports only the first reason it finds, so the table does not predict the number
of functions that will compile. Step 1 reports that number before step 2 starts.

**Step 5 has an open limit.** `solveIVP`, 6.25% of the time, reads `ev.g` for
each `ev` of a *list* of events. The functions in a list differ from element to
element, and a list of functions stays a decline by the ROADMAP entry. Step 5
can compile a record passed directly (`orthogonal`), and a call of `solveIVP`
with `events = []`, whose body never calls `ev.g`. It does not compile
`solveIVP` with events, so most of the time of group E stays interpreted.

## What stays a decline

- A function that a function returns, a list of functions, and a function
  chosen at run time (groups F and G).
- A body that assigns a captured local. A body that writes a field of a captured
  object is accepted: the object is shared, and the local is not assigned.
- A function that calls itself through a local (`let recurse = …`), so
  `adaptiveSimpson` stays interpreted.

## Risks

- **Size of the code.** Each call site with another literal makes a copy of the
  callee. The existing limits on emitted nodes apply. Step 1 reports the size of
  a callee with 1, 5 and 20 call sites.
- **Two copies of a literal under one key.** The key must use the identity of
  the literal and the types of the captures. Two calls with the same literal and
  other captured values share one copy, and the values are arguments.

## Tests

Each case is compared with the interpreter:

- a capture that is a parameter, a local, a list, a string and a record;
- a local written before, between and after two calls;
- an argument that writes the captured local (`ap(t => t + d, do { d = 10; c })`
  gives 13 with `c = 3`, and may keep its present decline);
- a callee with a local of the captured name
  (`function ap(g, x) { let d = 100; g(x) + d }` gives 104 with `d = 1`, `x = 3`);
- two literals at one callee, one literal at two callees, a function passed
  through two levels, and a recursive callee;
- a random draw in the body, called the same number of times and in the same
  order;
- each decline above, with its message.

For each step: the benchmark's compile count, 0 changed values, and the size of
the emitted code.

## Decisions for the user

1. **The order of the steps.** Recommended: the order above, with
   CE-3496.2 first, because the typed parameter alone compiles no function of
   the corpus. Alternative: CE-3496.1 first, as the ROADMAP entry lists it.
2. **Step 4, local helpers, which the ROADMAP entry does not name.**
   Recommended: include it. It is the largest group by count (12 functions), and
   it replaces `localHelper()` and its separate rules. Alternative: leave the
   helpers as they are.
3. **`solveIVP` with events.** Recommended: keep the decline. Alternative: allow
   a list of records written as a literal, each with a known function, and
   compile the call as a branch on the index. That is a separate design.
