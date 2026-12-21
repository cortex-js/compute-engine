# Standalone machine programs, 2026-12-20

[Phase C](whole-program-phase-c-2026-12-20.md) tracked first declines and
individual helper probes. Here the unit of coverage is a complete, unchanged
application. The original census uses the 40 top-level Epsil files at
`c2dc426fa`. Directory applications need a module loader and are outside
this denominator.

| Application | Checks per invocation |
| --- | ---: |
| bioinformatics | 42 |
| calendar-and-scheduling | 89 |
| graph-algorithms | 64 |
| monkey-interpreter | 30 |
| text-and-data | 47 |
| **Total** | **272** |

Each source is compiled once, linked once with a recording log service and
run twice. Each run must return the exact expected success summary and emit
no failure lines. The Jest test pins the counts independently and spies on
engine boxing during link and execution. A partial program, a decline or an
exception earns no credit. The harness reads the expected result from a
comment solely for comparison after execution.

Run under the box lock from the repository root. With no arguments the
script surveys all top-level files. Named runs fail if any selected file
does not pass.

```sh
node --import tsx scripts/epsil-structured.mts
node --import tsx scripts/epsil-structured.mts graph-algorithms bioinformatics calendar-and-scheduling monkey-interpreter text-and-data
```

## Architecture and limits

The private `compileEpsil(source, { structured: true })` entry opts into a
JavaScript target for closed programs. It shares parsing, library resolution,
diagnostics, machine precision and input capture with the existing compiler.
The default profile and notebook cells retain their previous admission rules.
The structured profile declines checkpoints and unsupported symbolic calls.

The earlier scalar entry required the final result and intermediate helpers
to fit its static profile. Here the statement layer emits one lexical JS
entry from resolved MathJSON. Functions, closures, loops, pattern guards and
assignments become native control flow. It does not walk an expression tree
at run time. Type annotations are erased. Runtime data retains observable
constructor identity, field layout and the distinction between persistent
lists, tuples and mutable arrays.

Numerical kernels use the shared expression IR, its JavaScript printer and
runtime, with folding disabled and no host calls in the IR. The statement
layer emits calls to these kernels and native services for collections,
text, units, random draws and logging. It does not represent the whole
statement graph in the numerical IR. This trades some call overhead and
dynamic shape checks for support for heterogeneous data and lexical state.
Each invocation gets fresh storage and random state. There is no interpreter
retry. Unsupported dynamic shapes can throw. This experimental path has no
general coverage guarantee for overloaded library operations. For example,
decimal formatting supports 0 to 100 fractional digits, matrix products
need a product service, and explicit broadcastable parameters decline.

Machine comparisons remain strict. A compensated sum and balanced product
reduce rounding drift in longer reductions without changing comparison
thresholds. A multiply-add modulo a literal power of two up to 2^32 can use
the low product bits for safe integer operands. No check or expected value
enters code generation.

## Remaining first barriers

The original survey gave 5 passes, 32 declines and 3 parse failures.
The concurrent checkout grew to 42 top-level files, with the same 5 passes,
33 declines and 4 parse failures. The updated calendar and text applications
also exercised dictionary counts and decimal formatting. These figures count
the first blocker only. Removing one may expose more.

| First diagnostic or binding | Original applications |
| --- | --- |
| LaTeX unavailable | analysis-notebook, engineering-units, mathematical-physics |
| i | circuits-and-control, quantum-computing, signal-processing |
| Dot | computational-geometry, ode-solvers, rendering-and-color |
| Mean | discrete-event-simulation, machine-learning, statistics |
| DeclareProtocol | automatic-differentiation, sparse-matrices |
| x | interpolation-quadrature, polynomial-algebra |
| Kernel | chemistry |
| Permutations | combinatorics-and-sequences |
| Log2 | compression-codecs |
| Dictionary | data-structures |
| CharacterFrom | data-wrangling |
| Generic type layout | generic-algebra |
| BitShiftLeft | hashes-and-ciphers |
| Transpose | linear-algebra |
| Implies | logic-and-sets |
| PrimePi | number-theory |
| Derivative | optimization |
| Evaluate | orbital-mechanics |
| Norm | pde-and-structures |
| BitXor | probability-and-simulation |
| Partition | quantitative-finance |
| Simplify | rewrite-rules-and-transforms |
| Intersection | search-and-puzzles |
| ReplaceAll | symbolic-calculus |
| Enclosure | verified-numerics |
