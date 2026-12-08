# CE-1287: the cost of the search for a closed form of a derivative

Status: measurements and options, for a decision of the board. No design is
approved.

## The question

The closed form of a derivative is worth its search when the compiled closed
form is cheaper to evaluate than the numeric derivative, over the evaluations
that the host makes. On JavaScript the numeric derivative is the stencil
`centeredDiffHigherOrder` (`src/compute-engine/numerics/numeric.ts`), which
`_SYS.nd` calls.

## Measurement (2026-12-07)

Commit `2df52a2cda20c375381c5f0d6e779462bd5f8c2a`, the Windows box, load 0, one
`npx tsx` process, a new engine per depth. `f` is the radical
`√(x + √(x + … √x))`. Each time is the least of 7 runs of at least 40 ms over
200 points of `[0.5, 3]`, less the time of the `run()` wrapper (measured on
the compiled expression `x`). The search is
`ce.box(['D', f, 'x']).evaluate()`.

```
depth | nodes f | nodes f' | calls of f | f ns | closed | stencil | stencil / | search
      |         |          | per point  |      | ns     | ns      | closed    | ms
    1 |       2 |        6 |       12.5 |    5 |      7 |     816 |       110 |     12
    4 |      11 |       97 |       12.5 |   18 |     24 |    1016 |        43 |     33
   10 |      29 |     1141 |       12.2 |   44 |     60 |    1284 |        21 |     96
   16 |      47 |     4417 |       12.1 |   73 |     95 |    1659 |        17 |    239
   20 |      59 |     8481 |       12.1 |   89 |    115 |    1827 |        16 |    402
   24 |      71 |    14497 |       12.1 |  106 |    151 |    2026 |        13 |    607
```

The largest relative difference between the two values over the points is
about `1e-6` at every depth.

The compiler shares the repeated subexpressions of the closed form. At depth
20 the closed form has 8,481 nodes, 102 distinct subtrees, and 2,727
characters of JavaScript (375 for `f`); its compilation takes 19 ms.

## What the measurement shows

1. The number of nodes of a closed form does not measure the cost of its
   evaluation. The closed form costs about 1.3 to 1.4 times `f` at every
   depth; the stencil costs 12 calls of `f` and about 0.8 µs of its own.
2. A limit of the form "the closed form has at most c times the nodes of
   `f`" removes closed forms that are 13 to 20 times faster than the stencil.
   This criterion is withdrawn.
3. The search is the cost: 40 to 85 µs for each node of the result, because
   the differentiation builds the result as a tree, with no sharing. The
   saving per evaluation pays it back after about 78,000 evaluations at depth
   10, 235,000 at depth 20 and 324,000 at depth 24. A search that fails pays
   nothing back.
4. Only the host knows how many evaluations a row makes.

Limits of the measurement: one family of functions, one machine, one run.

## Options

- (e) A limit that the host sets for one differentiation, in nodes built
  (deterministic; the host converts it to a time with the figure above). The
  default stays 25,000. A host that draws a row once sets it low and takes the
  stencil; a host that redraws sets it high. Size S to M. It needs a public
  option, so a design of its form (an option of `evaluate()`, a span like
  `ce.withStepBudget`, or an engine setting) and the answer of Tycho.
- (f) The compiler computes `f′(x)` in forward mode: exact, a small multiple
  of the cost of `f`, and no search. `compilation/jet-derivative.ts` records
  that the previous compiler had this lowering ("the jet is 670 B" where the
  closed form of a radical of depth 20 was a 376 KB kernel); the current
  compiler keeps only its size rule, to decline at an order of 3 or more.
  It replaces the stencil, on every target that can run it. Size L, not
  estimated further. Tycho evaluates the derivative before it compiles
  (`lowerDerivatives` in `tycho/src/plot/ce-compile.ts`), so it would have to
  leave the node to the compiler.
- (g) The differentiation shares its subexpressions (the note in
  `symbolic/derivative.ts`, at `MAX_DERIVATIVE_NODES`). The result of depth 20
  has 102 distinct subtrees, so the work could follow that number. It changes
  the form of the results of `evaluate()`. Size L, a design.

(e) bounds the loss now. (f) or (g) removes the trade between the search and
the stencil.

## Open, with Tycho (asked 2026-12-07, session tycho-desk)

- The number of evaluations of a row with a derivative over its life.
- The search time Tycho accepts at the opening of a document.
- Whether Tycho can leave a derivative node to the compiler under (f).
