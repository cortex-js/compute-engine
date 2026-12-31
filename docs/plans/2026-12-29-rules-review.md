# Review of the rules

29 December 2026 · Step 1 of the rules review: what the documents say, and what should change

Source: `ARCHITECTURE.md`, `docs/TYPE-SYSTEM.md`, the eleven `docs/*-MODEL.md` files and
two sections of `AGENTS.md`, about 24,000 lines. The reading found 101 rules, 329
exceptions (171 of them are the known limitations of compiled code) and 56 places where
two passages seem to disagree. The programs shown below as "now" were run on
`a95f799e7`. The rules are proposed as a summary: the documents stay the reference
until the user approves a change.

## Disposition

The [language rules](../../ARCHITECTURE.md#language-rules) replace the draft
summary below. A sum introduces an index. A mathematical variable selects a
name in a formula. Shapes may be checked at run time under the compilation
model. A direct error argument stops an ordinary call.

- A. Check the present parts of arguments, including at clause selection.
  A literal pattern still needs a match. Keep the numeric policy for
  `NaN` separate from admission of `Missing`.
- B. Preserve bounded collection values at calls and across broadcasts.
  An endless stream invokes a named callback on demand.
- C. Keep `bind` for now. The two application examples inspect the name
  as well as forwarding it. Standard operators do not require a mutable
  user-defined name parameter.
- D. Keep the current selection behavior. Tycho uses `Which` in
  `src/plot-core/classify-formula.ts`. A scalar selection without a
  match gives `Missing`. A numeric mask uses `NaN` for a masked cell.
- Require functions in callback positions, including factory results.
  Keep explicit variable forms. The operator no longer has to infer
  intent from free names.

The review grouped 338 open reports by their main subject. There were
49 about names, 29 about calls, 26 about formulas, 11 about values,
67 about types, 13 about errors, 19 about collections, 14 about effects,
17 about comparisons, 51 about arithmetic, 19 about limits, 19 about
compilation and 4 about tooling. Only selected examples were replayed.

In the backlog review, CE-5197, CE-5199 and CE-5201 showed intermediate
rounding allowed by the numerical model. CE-3909 kept each tuple whole
(two items). CE-4289 still reproduces for the host map and remains open.
CE-2846 now has passing controls for the types of present arguments.
These observations leave board dispositions unchanged. The historical
draft below records the alternatives before the reset.

## Original draft of the rules

**Names and calls**

1. An argument is evaluated in the caller, before the call. Only a `hold` parameter
   receives it as written.
2. An argument that has a name with no value is a formula, an ordinary value. Its names stay
   names of the caller.
3. An operator that names its variable (`D(e, x)`, `sum(e, (x, 1, 3))`) is about that name.
   The other names have their values.
4. Where an operator expects a function, an expression is read as a function of the names
   written in it. A wrong number of names is an error.
5. `let` makes a variable. An assignment changes one that exists, and is an error otherwise.
6. A value does not change after it is computed. A later assignment to a name that it read
   has no effect on it. A function is different: it reads its outer names when it runs.

**Values**

7. While a name has no value, a result is given only when it is right for every value.
   Otherwise the expression stays unevaluated.
8. `evaluate()` is exact. `N()` calculates numerically and may round at each step.
   `N(evaluate(e))` rounds only the result.
9. A type describes successful values. Any expression can also be absent or an error.
10. An absent value or an error spreads when an operation needs the value, not when the value
    is stored or passed on.
11. A comparison is true or false. An absent value makes it false.
12. A pole is an infinity. A form with no value (`0/0`) is `NaN`.

**Collections**

13. An operation on lists works on each element, and the lengths must be equal. Only an
    operation that pairs (`zip`, `map` with several lists) stops at the shortest.
14. A tuple is one value, not a list.
15. A parameter with no type receives its argument whole. A typed parameter accepts only its
    type, and `broadcastable<T>` maps the function over a list.
16. A collection with an effect is computed once, in order. An endless one is computed as it
    is read.

**Compiled code**

17. Compiled code gives the interpreter's value at the precision of the target, or it
    declines. Where the interpreter has no value, the result is not specified.
18. The shape of each value must be known when the code is compiled.

## Where the engine does not give what these rules predict

### A. What a declared type accepts (rules 9 and 10)

The answer depends on where the type is written.

| Program | Now |
| --- | --- |
| `let s: string = Missing` | accepted |
| `f(s: string) = 7`, `f(Missing)` | error |
| `f(p: tuple<number, number>) = 7`, `f(Missing)` | `Missing`, the body does not run |
| `f(x: real) = 7`, `f(Missing)` | `Missing`, the body does not run |
| `f(x: real) = 7`, `f(0/0)` | 7 |
| `f(0) = 1; f(x: real) = 7`, `f(0/0)` | error |
| `let x: real = 0/0` | error |

**Proposal.** One test for a variable, a parameter and a clause: a declared type accepts
its values, an absent value and `NaN` at a numeric type. The body runs, and an operation that
needs the value gives the absent value. Each call above is then 7, and both `let` lines
are accepted. This replaces the decision of 2026-09-30 (an absent argument at an annotated
parameter) and the rule that a `real` variable refuses `NaN`.

*Lost:* a program that relies on the error to find an absent argument has to test it with
`isMissing`. The parameter types of library operators (`toUpperCase(Missing)` is an error)
are a separate question: they need the value, so rule 10 gives `Missing`.

### B. A returned view changes later (rule 6)

    let k = 1
    function g() { [x + k for x in 1..3] }
    function r(v) scope { k = 5; v[1] }
    r(g())

This is 6. By the rule it is 2, and it is 2 when the list is stored first
(`let v = g()`). On the host route, `L + 1` over a list of exact fractions keeps its values
at 50 elements and follows a later assignment to `L` at 200.

The rule is recorded (`AGENTS.md`, "What a call does with its arguments", 5), so this is a
defect and needs no decision. `SCOPING-MODEL.md`, "Lazy view context lifetime", describes the
current behavior and has to change with it. The cost of saving the values at the end of a
call is not measured.

### C. `bind` parameters

`hold dd(e, bind v) = D(e, v)` lets a program write its own `D` or `sum`. The scoping
document names ten functions of the source for it, most of them to give the right answer when
the body assigns `v`, or stores a value that names it. It lists six open defects there. Two
of the 201 `.epsil` files of the repository use `bind`, and neither was written by a user:
both are tests.

**Proposal.** `v` stands for a name. It can be used only where an operator takes a
variable, and in the formulas that such an operator reads. An assignment to it is an
error. *Lost:* programs such as `{ [D(e, v), do { v = 5; D(e, v) }] }`, which the
documentation shows today. How much code this removes has to be measured in a trial.

### D. The value of a selection with no match

| Program, with `t = -1` | Now |
| --- | --- |
| `if t > 0 { 5 }` | `NaN` |
| `Which(t > 0, 5)` | `Missing` |
| `if t > 0 { "a" }` | `Missing` |
| `[1, 2][5]` | `NaN` |
| `[1, "a"][5]` | `Missing` |

One value for all kinds, `Missing`, would be the simplest rule. It is not recommended:
compiled code and plots hold numbers as doubles, which have only `NaN`. `isMissing` and `??`
already read both.

**Proposal.** `Which` gives what `if` gives. Tycho reads the `Missing` of a `Which`, so its
code has to be checked first.

## The documents

The interpreter was run on most of the disagreements about evaluation, types and
collections. It follows one of the two passages each time, usually the newer one: the older one was kept as history
without a mark. Examples: `ARCHITECTURE.md` says that `s: string` refuses `Missing`,
`ERROR-MODEL.md` that `Length(Missing)` is `NaN`, `BROADCAST-MODEL.md` that `Sin` maps over
points, `COMPILATION-MODEL.md` that a conditional on a list condition declines.

**Proposal.** A model document states the current rule only. History moves to the plans, which
already hold it. This needs no decision about behavior.

The 171 known limitations of compiled code include 41 that are rounding, which rule 17
already covers. Those lines can go.

## Order of work

1. Decide A, then C, then D, one at a time.
2. Fix B. Measure the cost first.
3. Remove the superseded passages, and put the rules above at the head of `ARCHITECTURE.md`.
4. Test the rules on a sample of open issues of each area. Then review the backlog.
