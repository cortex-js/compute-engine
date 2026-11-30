# `epsil fix`: rewrites that change the structure of a program

**Status: APPROVED by the user on 2026-11-30 (section 4) and implemented
the same day: pipelines (section 2) and loops (section 5).**

`epsil fix` (`docs/plans/2026-11-30-epsil-fix.md`) rewrites one call into its
Epsil spelling, and keeps a rewrite only when the program parses to the same
MathJSON. This note covers rewrites of several calls or statements, whose
MathJSON differs.

## 1. Census

A script parsed the 107 programs of `test/epsil/corpus/` and the 1,780
` ```epsil ` blocks of `src/epsil/docs/`, with the library names resolved:

| Pattern                                         | Corpus | Docs |
| ----------------------------------------------- | -----: | ---: |
| 3 or more nested calls, one call operand each    |     24 |    3 |
| 2 nested calls                                  |     67 |  206 |
| a loop that sums or counts into a variable      |      1 |   12 |
| a loop that appends to a list                   |      0 |    0 |
| `if c { true } else { false }`                  |      0 |    0 |

Both sources are written by the authors of Epsil, so they do not show what a
user coming from JavaScript or Python writes. The 12 loops of the docs are in
pages that show a loop on purpose (`from-python.md`, `examples.md`), and the
corpus loop tests the iteration limit. The absence of loops in the census is
not evidence that users do not write them.

## 2. Pipelines (implemented)

`fixEpsil(source, { pipes: true })`, `epsil fix --pipes`, the MCP `fix` tool
with `pipes: true`. A chain of three or more nested calls, each with exactly
one call among its operands, becomes a pipeline:

```epsil
sum(filter(takeWhile(map(fibonacci, 1..100), f => f <= 4000000), isEven))
```

becomes

```epsil
map(fibonacci, 1..100)
  |> takeWhile(_, f => f <= 4000000)
  |> filter(_, isEven)
  |> sum
```

- **Shape.** The innermost call starts the pipeline. Each call around it is a
  stage with `_` in the place of the inner call, or its bare name when the
  inner call is its only operand. The other operands keep their text.
- **The slot is always explicit.** A stage with no `_` fills the last operand
  whose type fits (`operators.md`, "Pipe"; CE-1974 records that the guide says
  "first"). Writing `_` removes the type question.
- **The guard.** A pipeline stays `Pipe` in the MathJSON, also after
  canonicalization, so the guard of `fix` would refuse every one. The guard now
  compares both programs with each pipeline whose stage has one `_` (or is a
  name) written as the call it stands for (`expandPipes()` in
  `src/epsil/fix-epsil.ts`). A lambda stage, which maps over a list, stays a
  pipeline in that form, so a rewrite never produces one.
- **What the guard cannot see**, found by the review and refused by the rule
  itself (`findChains()`):
  - a placeholder `_` anywhere in the chain: a stage binds every `_` it holds,
    so `map(first(sort(reverse(_))), xss)` would make the shorthand lambda's
    `_` the piped value;
  - a lazy function above the innermost call (`head`, `type`, `expand`):
    the pipeline evaluates the inner call first, and such a function reads its
    operand as written. The lazy collection functions that evaluate their
    collection first (`map`, `filter`, `sum`, `takeWhile`, …) are allowed;
  - an operand before the piped slot that is not a literal, a name or a
    function literal: the call evaluates it before the inner call, the
    pipeline after (`abs(k(g(1) + 0, abs(h(2))))`).
  A function that is not in the library of `ce` is a stage `f(_)`, never a
  bare `f` (`e` alone is Euler's number). The option needs `ce`.
- **What stays.** Two nested calls (user decision: `max(primeFactors(n))`
  reads as mathematics, not as a pipeline); a call with two call operands; a
  pipeline that would need parentheses around it (inside a comparison); calls
  under `Hold` or in a program that declares a `hold function`.
- **The corpus is not rewritten** (user decision): it keeps both styles, so
  that `fix` stays tested on nested calls. The nightly suite runs `fix`
  without `pipes`.
- **Measured.** Of the 107 corpus programs, 17 change with `pipes`; each gives
  the same value before and after (`executeEpsil`).

## 3. Loops

### 3.1 The forms

The forms a user coming from JavaScript or Python writes, with their parse
(probed 2026-11-30):

| Written                                                   | Today            | Rewrite                                  |
| --------------------------------------------------------- | ---------------- | ---------------------------------------- |
| `let out = []` + `for x in xs { out = append(out, e) }`   | runs             | `let out = [e for x in xs]`              |
| the same with `out = [...out, e]`                         | runs             | the same                                 |
| the same with `if p { … }` around the statement           | runs             | `let out = [e for x in xs if p]`         |
| `let s = 0` + `for x in xs { s += e }` (or `s = s + e`)   | runs             | `let s = sum([e for x in xs])`           |
| `let c = 0` + `for x in xs { if p { c += 1 } }`           | runs             | `let c = length([x for x in xs if p])`   |
| `out.push(e)`, `out += [e]`                               | run-time error   | none: a diagnostic, CE-2174              |

The last row is the one a JavaScript or Python user meets first, and it is a
broken program, not a style. It is CE-2174 (a static diagnostic with a fixit),
not a rewrite.

### 3.2 Why the guard cannot check them

The loop and the comprehension parse to different MathJSON
(`["Loop", ["Block", ["Assign", out, ["Append", out, e]]], ["Element", x, xs]]`
against a `List` comprehension), and no expansion like `expandPipes()` maps one
onto the other without being the rule itself. Each rule needs its own proof,
written as conditions that the rule checks.

### 3.3 The conditions of a rule

A rule applies only when all of these hold:

1. `let v = <init>` is the statement just before the loop, in the same block,
   and `v` is not assigned anywhere else in the program (a later write would
   be checked against another inferred type: `[]` gives `list<never>`).
2. The loop is `for x in xs { S }` with one statement `S`, or one `if p { S }`
   with no `else`; no `break`, `continue` or `return` in it.
3. `e` and `p` do not mention `v`, and contain no assignment and no call that
   may have an effect: only operators and library functions without effects
   (the effect sets of `docs/EFFECTS-MODEL.md`). A call of a user function
   refuses the rule in the first version (the simple, sound version).
4. `x` is not read after the loop (the loop variable is local to the loop, so
   this holds by scope; the rule checks it anyway).

The order of evaluation is the same in both forms (left to right over `xs`),
and with condition 3 no step can observe the other steps.

### 3.4 Open points to measure before building

- **Sums of floats** (settled: no sum rule). `Sum` adds with compensated summation
  (`src/compute-engine/library/arithmetic.ts`, `SumTerms.compensation`); the
  loop adds one term at a time. Two probes gave the same value
  (`[1e16, 1.0, -1e16, 1.0]` gives `2` both ways; 2,000 terms of
  `sqrt(k) * 1e15` differ by `0`; `0.1` added 11 times gives `1.1` both ways),
  because those additions are exact. `Sum` compensates each big-float
  addition that rounds (`SumTerms.compensation`), and `s += x` does not, so
  the two differ when a rounding occurs. A sum is sound only for terms that are
  integers, which `fix` cannot know without static types: the sum rule is not
  built.
- **The iteration limit** does not differ: a program has none
  (`test/epsil/corpus/language/loop-iteration-limit.epsil`), and a loop and a
  comprehension over `1..2000` both give 2,000 elements.
- **An infinite collection** (`1..oo`): the loop does not end; a
  comprehension may be lazy. Refuse a collection whose type is not finite.

## 4. Decisions

The user chose, on 2026-11-30: L1 (a) and (b), L2 as recommended, L3 (b).


- **L1. Build the loop rules?** (a) Build them behind `epsil fix --loops`,
  with the conditions of 3.3, after the measurements of 3.4. (b) Offer them
  only in the editor, as a `refactor.rewrite` action the user applies by hand,
  never with `--write`. (c) Do not build them; a user who writes a loop gets a
  loop. Recommended: (b) first. The rewrite cannot be checked by the guard,
  so a person should see each one; and the editor is where a newcomer writes
  the loop. (a) can follow when (b) has run on real programs without a wrong
  rewrite.
- **L2. Which rules?** Recommended: the list rules (append, with and without
  `if`) and the count rule; the sum rule after the float question of 3.4 is
  settled.
- **L3. A source of real programs.** The census cannot measure these forms.
  Options: (a) collect the programs that the playground, the MCP server or
  Tycho users run (needs consent and a place to keep them); (b) write a set of
  programs in the style of JavaScript and Python translations, as a test
  corpus for the rules; (c) none. Recommended: (b), as the test set of the
  rules; (a) is a product question for the user.

## 5. Loops as implemented

- `fixEpsil(source, { loops: true, ce })`, `epsil fix --loops`, the MCP `fix`
  tool with `loops: true` (L1 a), and `epsilIdioms()` with `ce`, which the
  VS Code light bulb offers on such a loop (L1 b). `findLoops()`,
  `tryLoopRewrite()` in `src/epsil/fix-epsil.ts`.
- The rules (L2): `let v = []` followed by a loop whose one statement is
  `v = append(v, e)` or `v = [...v, e]`, with or without `if p { … }`, becomes
  `let v = [e for x in xs if p]`; `let v = 0` followed by
  `for x in xs { if p { v += 1 } }` (or `v = v + 1`) becomes
  `let v = length([x for x in xs if p])`. No sum rule (section 3.4). Not
  `count(xs, x => p)`, as section 3.1 planned: `count` stays unevaluated when
  `p` cannot be decided for an element (`e * 1 > 1` for `x + 1`, or a name
  with no value), where the loop and the comprehension skip the element
  (found by the review).
- A comprehension can be evaluated later than the loop, and once per read: with
  `print` in a `do` block of the element, the output came after the next
  statement (probed). So `e` and `p` may call only library functions whose
  definition is `pure`, and a name of the program may not be an operand of a
  library function where it could be called (a parameter of a function type,
  `any` or `unknown`, except the accessors and the constructors: `At`,
  `Tuple`, `List`, …). The simple, sound version: a call of a function of the
  program refuses the rewrite, and so does `map(ys, y => y + x)`, whose
  signature puts the function first.
- The collection has no effect either, by the same test as `e` and `p`: the
  comprehension reads it when it is read, maybe more than once. Where a
  library function could call an operand, the operand must be a function of
  the library or a function literal; an expression such as `[g][1]` is
  refused too.
- Known limit: a loop over an infinite collection held in a variable
  (`let ys = 1..oo`) does not end, and its rewrite does: the rule reads only
  the text of the collection. The original program has no value, so no value
  changes.
- The other conditions of 3.3, plus: the collection is not an infinite range
  written in the loop (`1..oo`: the loop does not end, the comprehension is
  lazy); a program that defines `append` or names something `count` keeps its
  loop; the rewritten program has no static error that the original did not
  have (the declaration's inferred type changes).
- The guard checks the text: the new program must parse to the old one with the
  two statements replaced by a declaration of exactly
  `["Comprehension", e, ["Element", x, xs, p]]` or
  `["Count", xs, ["Function", p, x]]`, with `e`, `p` and `xs` unchanged.
- The test set (L3 b): `test/epsil/corpus/translated/`, 16 programs written as
  a programmer coming from JavaScript or Python writes them first. They run in
  the corpus suite with their expected values; `test/epsil/fix-epsil.test.ts`
  rewrites each with `loops` and checks that the value does not change. 10 of
  the 16 are rewritten.
- Found while writing the set: `n -= 1` was a syntax error, and the program
  then ran without that statement and did not end (CE-2182). Epsil has `-=`
  since; a program with another syntax error still runs (CE-2182).
