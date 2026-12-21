# Whole-program JavaScript declines in the Epsil applications

## Method

Run `node --import tsx benchmarks/epsil-programs.mts` at the checkout root under the
box lock. The instrument emits one JSON line per program and mode, including
the full diagnostic and the checked-out revision. On December 19 we used
`2f7408afbc49ed9f50d852f8fe886e67db311db7` with the added benchmark files,
Node 26.13.0 and default engine precision. One process probed each case once
in a fresh engine, with no warmup or timing. We compiled without fallback
and never ran the applications.

The baseline follows the CLI through parsing, name resolution, diagnostics,
boxing and JavaScript compilation. Both controls prepare the entire program
in the same way and then omit selected top-level statements just before
compilation. The aliases control omits structural aliases. The types control
omits all `DeclareType` and `DeclareSumType` statements, including nominal
types. These are diagnostic experiments only. Omitting a statement does
not establish that its behavior was preserved.

As a positive control we used the [first example](../plans/2026-12-19-epsil-program-compilation.md)
with `3` in place of `offset`. It declined on the alias in the baseline
and compiled after alias removal.

## First decline in each application

Offsets are zero-based UTF-16 ranges in the unmodified
[application sources](../../test/epsil/applications/README.md), end excluded.
The instrument matches the diagnostic's MathJSON against the canonical tree,
giving the nearest enclosing range if necessary. Multiple matches are
candidates. An empty match list means the compiler supplied no locatable
expression.

| Application | Baseline | Omit aliases | Omit types | Prototype |
| --- | --- | --- | --- | --- |
| bioinformatics | DeclareType 1723..1798 | DefineFunction 14723..14844 | DefineFunction 14723..14844 | If 1117..1278 |
| chemistry | Solve 14983..15039† | Solve 14983..15039† | Solve 14983..15039† | g 11238..11239 |
| circuits-and-control | Solve 18057..18091 | Solve 18057..18091 | Solve 18057..18091 | resistor 3471..3479 |
| compression-codecs | DeclareType 2961..2999 | DeclareType 2961..2999 | DefineFunction 2009..2143 | leaf 4274..4278 |
| computational-geometry | DeclareType 2145..2177 | DeclareProtocol 4109..4254 | DeclareProtocol 4109..4254 | disk 5015..5019 |
| data-structures | DeclareProtocol 2214..2269 | DeclareProtocol 2214..2269 | DeclareProtocol 2214..2269 | size 2324..2328 |
| graph-algorithms | DeclareType 1800..1852 | DeclareType 1800..1852 | DefineFunction 2116..2229 | unreachable 11116..11127 |
| hashes-and-ciphers | DeclareType 16755..16849 | DefineFunction 1790..1820 | DefineFunction 1790..1820 | ws 1885..1887 |
| interpolation-quadrature | DeclareSumType 4866..4928 | DeclareSumType 4866..4928 | DefineFunction 1860..2124 | x 3676..3677 |
| linear-algebra | DeclareType 3781..3895 | DeclareSumType 4921..4988 | DefineFunction 1592..1647 | singular 5126..5134 |
| machine-learning | DeclareSumType 1955..2001 | DeclareSumType 1955..2001 | DefineFunction 1513..1778 | setosa 2119..2125 |
| monkey-interpreter | DeclareType 1406..1452 | DeclareType 1406..1452 | DefineFunction 1899..3016 | letStmt 3972..3979 |
| number-theory | DeclareType 12094..12161 | DeclareSumType 19669..19717 | DefineFunction 1844..2137 | zero 19763..19767 |
| ode-solvers | JacobianMatrix 19237..19289† | JacobianMatrix 19237..19289† | JacobianMatrix 19237..19289† | rising 10425..10431 |
| optimization | JacobianMatrix 12862..12910† | JacobianMatrix 12862..12910† | JacobianMatrix 12862..12910† | converged 2166..2175 |
| orbital-mechanics | DeclareType 2131..2193 | DeclareSumType 6726..6842 | DefineFunction 2429..2490 | circle 6910..6916 |
| pde-and-structures | Solve 15469..15496† | Solve 15469..15496† | Solve 15469..15496† | upwind 9206..9212 |
| polynomial-algebra | DeclareType 2034..2064 | DefineFunction 3867..3931 | DefineFunction 3867..3931 | x 3904..3905 |
| quantitative-finance | D 13408..13432 | D 13408..13432 | D 13408..13432 | S 12398..12399 |
| quantum-computing | DeclareSumType 4008..4132 | DeclareSumType 4008..4132 | DefineFunction 1653..1699 | single 4305..4311 |
| search-and-puzzles | DeclareType 5339..5410 | DeclareSumType 25525..25573 | DefineFunction 25686..25792 | sat 26047..26050 |
| signal-processing | DeclareSumType 8037..8111 | DeclareSumType 8037..8111 | DefineFunction 1750..1799 | rectangular 8171..8182 |
| sparse-matrices | DeclareType 1831..1882 | DeclareProtocol 3103..3231 | DeclareProtocol 3103..3231 | apply 5301..5306 |
| statistics | DeclareSumType 9420..9582 | DeclareSumType 9420..9582 | DefineFunction 3197..3239 | gauss 9717..9722 |
| symbolic-calculus | D 4362..4389 | D 4362..4389 | D 4362..4389 | x 2132..2133 |
| text-and-data | DeclareSumType 1834..1986 | DeclareSumType 1834..1986 | DefineFunction 2656..3231 | jstr 3849..3853 |

† We matched the reported calls manually to unique source text. They had
no exact match in the canonical traversal. The harness now also checks the
resolved source tree in raw form. We verified this addition on chemistry
(`Solve` at 14983..15039) without repeating the full census.

All 78 direct compilation attempts declined with `outside-profile`. Of 26
baseline declines, 18 concerned types (12 ordinary declarations, 6 sums),
one a protocol and seven a symbolic formula. After dropping aliases, 13
still concerned types, three protocols and three function definitions.
After dropping all type statements, 16 reported that a function definition
was not the binding of its calls. All seven symbolic and three protocol
declines remained. The order of checks determines the first decline.
These counts cannot predict how many programs one extension would enable.

## Prototype

On the same baseline we added only the private prototype to the engine
(`src/epsil/compile-program.ts`, SHA-256
`2c3003f44e982e097e3e42d838b43afce9582362a370aa92bd35240c34215595`).
The final column gives the first failing declaration, operation or name
and its diagnostic range. All 26 declined, with no invalid results or
throws. One encountered `If` and 25 could not resolve a name as a local or
real input. For example `resistor` and `singular` are sum constructors,
`size` names a protocol method and the `x` in interpolation is symbolic.
These are limitations of the prototype's input model. Supplying extra real
inputs would change the programs.

```sh
node --import tsx --input-type=module <<'JS'
import {readFileSync, readdirSync} from 'node:fs';
import {compileEpsil} from './src/epsil/compile-program.ts';
const dir = 'test/epsil/applications';
for (const file of readdirSync(dir).filter(x => x.endsWith('.epsil')).sort()) {
  const source = readFileSync(dir + '/' + file, 'utf8');
  const r = compileEpsil(source);
  console.log(JSON.stringify({file, kind: r.kind, range: r.range, message: r.message}));
}
JS
```

## Cost of reusing the standalone example

We used the same baseline plus prototype as above. Under the same box lock
run the following two commands in separate processes on the same checkout.

```sh
node --import tsx benchmarks/epsil-program-runs.mts artifact
node --import tsx benchmarks/epsil-program-runs.mts statements
```

Both used machine precision and verified every result for alternating
inputs 3 and 5 against four times the input. Each process made one cold
observation after imports, warmed up with one batch, then measured 11
batches. Setup for the artifact includes compilation and linking. Setup for
the statement runner creates an engine and declares the input. Each
statement run sets the input, enters a new scope for the type declaration,
prepares and executes the source, checks reports and exits the scope.

| Route | Setup (ms) | First call (ms) | Batch size | Median µs per call | Range of batch means (µs per call) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Artifact | 76.718 | 0.027 | 10,000 | 0.028 | 0.019–0.120 |
| Statements | 26.386 | 59.296 | 10 | 4,493.7 | 4,113–6,578 |

In a separate untimed run at 3, Node inspector precise call coverage around
`executeEpsil` showed three calls to `runOf`, one to `jsOfValue` and two to
`boxJs` in `compiled-statements.ts`. The report showed two declarations and
three compiled value statements. The standalone code passes numbers directly
and needs no such conversions or runtime helpers.

Load averages on 18 cores were 30.1/19.9/13.1 at lock acquisition following
a suite, 15.54/17.54/12.59 at timing and 14.5/17.3/12.5 at release. No Jest
runner or workers were present at timing. This small calculation principally
measures the cost of preparing a program again. The artifact has fewer
responsibilities and JavaScript optimization affects a loop this short.
Do not extrapolate a speedup for a full application or notebook.
