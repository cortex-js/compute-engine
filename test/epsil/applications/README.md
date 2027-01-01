# Epsil application programs

Each file is a program of 500 lines or more that uses Epsil the way a user does:
an algorithm library, a port of a known Python, Julia or Mathematica example, or
the calculations of a science notebook. The programs test the interpreter and
the library together, and they show what is easy and what is hard to say. The
results of the first run are in
[`docs/epsil/usability-test-2026-12-15.md`](../../../docs/epsil/usability-test-2026-12-15.md).

## File format

- A program checks itself. It ends with the string `"<n> passed, <m> failed"`,
  and the last `// ➔` line repeats that string with 0 failed.
- A check compares with `isTrue(actual == expected)`. A comparison that stays
  unevaluated is then a failed check. With `if actual == expected`, it is an
  `incompatible-type` error, which ends the call of the check.
- For numerical results where the engine's absolute tolerance fits the scale,
  use `isTrue(actual ≈ expected)` in a separate `checkApprox` helper. Use a
  stated absolute or relative bound for other scales. Keep exact comparisons for
  identities that demonstrate exact arithmetic, counts and discrete answers. See
  the
  [numerical comparison examples](../../../docs/epsil/machine-numerical-portability-2026-12-23.md).
- A list of failures uses `if not isTrue(a == b)` for the same reason.
- An expected value comes from another source: numpy, scipy, sympy, a published
  table or an exact identity. A comment names the source.
- A comment `workaround (CE-<n>): …` marks code that an open issue makes
  necessary. Write the natural code when the issue is closed. A `workaround`
  comment with no number marks a rule of the language.
- The interpreter reads the formula in a variable or a parameter without
  `evaluate`: `replaceAll(e, Rule(x, 3))`, `D(g[i], x)`. The standalone compiler
  (`compileEpsil`) accepts some of these calls only with `evaluate(e)`. Before
  you remove an `evaluate`, check that the program still compiles there
  (`test/epsil/machine-*.test.ts`). A variable operand that is not itself the
  name, as in `D(f, evaluate(xs[i]))`, needs `evaluate` in both.
- Call a library function by its own name. Do not define a function that only
  renames one (`xor(a, b) = bitXor(a, b)`): it hides the library from the
  reader, and an untyped one can stop the compilation of its callers. A helper
  is for what the library does not have, such as `add32`, the sum modulo 2^32.
- A program is in the style of `epsil fix`:
  `npx tsx src/cli/epsil.ts fix --write <file>`.
- A program made of several files is a folder: `main.epsil` and the modules it
  imports, next to it. `main.epsil` holds the checks and the final string, and
  the size of the program is the size of its files together.
  `benchmarks/epsil-applications.mts` measures the one-file programs only.

## Running

One program:
`npx tsx src/cli/epsil.ts --time-limit 0 test/epsil/applications/<name>.epsil`
(`<name>/main.epsil` for a folder). `discrete-event-simulation`,
`monkey-interpreter`, `ode-solvers`, `polynomial-algebra` and `tensor-calculus`
can take more than the default time limit of 10 seconds.

All of them, in the nightly run:
`CE_NIGHTLY=1 npx jest --config ./config/jest.config.cjs -w 2 -- test/compute-engine/nightly/epsil-applications.test.ts`.
