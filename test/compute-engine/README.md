# Compute Engine tests

Put a test in the suite that owns the behavior it checks. Name the file and
the test for the current contract. Keep issue numbers beside the cases they
explain.

| Directory | Contracts |
| --- | --- |
| `numerics/` | Direct numeric kernels, accuracy and enclosures |
| `boxing/` | MathJSON admission, expression forms and canonicalization |
| `evaluation/` | Operator results, numeric dispatch, exactness and errors |
| `compilation/` | Lowering, emitted code and execution on a target |
| `binding/` | Argument admission, application, declarations and scope |
| `types/` | Compute Engine type declarations, inference, and result typing |
| `latex-syntax/` | LaTeX syntax and engine integration |
| `collections/`, `calculus/`, `combinatorics/`, `symbolic/`, `assumptions/` | The corresponding domain contracts |
| `internals/`, `concurrency/` | Engine services, caching, workers and cancellation |

## Calculus and symbolic algebra

- Use `calculus/integration/` for the behavior of `Integrate`, `NIntegrate`,
  and `ContourIntegrate`, including exact forms, divergence, numerical
  fallback, and methods specific to integration. Use
  `calculus/integration/rubi/` for the optional Rubi provider and its rule
  tooling.
- Use `calculus/differentiation/` for the behavior of `D`, `Derivative`, and
  `ND`, including higher orders, numeric fallback, and the derivative of an
  integral. Checking an antiderivative by differentiating it belongs with
  integration.
- Use `calculus/limits/` for `Limit` and `NLimit`, including one-sided
  behavior, limits at infinity, and symbolic points. Keep series and
  shared calculus contracts directly under `calculus/`, including bounds
  and index syntax shared by `Sum`, `Product`, and `Integrate`.
- Use `symbolic/solve/` for equation solving, solution families, domain
  constraints, and solver-specific rules. Solving a polynomial system
  belongs here. Tests of the Gröbner basis algorithm itself belong in
  `symbolic/polynomial/`, alongside factoring, polynomial arithmetic,
  and number fields.
- Use `symbolic/rules/` for shared matching, replacement, rule indexing
  and dispatch, and the Fungrim identity provider. Use
  `symbolic/simplify/` for simplifier results, exactness, and
  simplifier-specific rules. For example, simplifying the body of an
  unevaluated `Integrate` or `D` belongs with simplification.
- Keep suites for standalone transforms such as `Expand` and
  cross-operation tests such as `explain()` directly under `symbolic/`.
- Use `numerics/` for direct quadrature kernel tests, `compilation/` for
  lowering and compiled execution, and the appropriate syntax or binding
  suite when parsing, serialization, or scope is the contract under test.
  A case that checks an interaction can stay with the contract it protects.

Add cases to the existing topic file and put the issue ID in the test name
or a nearby comment. Before adding a case, search the topic for the same
input and assertion. Keep repeated inputs when they verify distinct
contracts, such as LaTeX and MathJSON admission or exact evaluation and
numerical fallback.

## Compilation

Put shared compiler tests in the topic folder for the contract they protect.
Keep compiler entry points, end-to-end cases, and suites that span several
topics directly under `compilation/`.

| Directory under `compilation/` | Contracts |
| --- | --- |
| `binding/` | Scope, free inputs, references, and definition identity |
| `calls/` | Parameters, defaults, callbacks, dispatch, and specialization |
| `collections/` | Collection shapes, indexing, broadcasting, and reductions |
| `control-flow/` | Branches, loops, destructuring, and execution budgets |
| `values/` | Records, strings, colors, absence, and other value kinds |
| `numerics/` | Arithmetic, special functions, and calculus lowering |
| `optimization/` | Folding, sharing, hoisting, and bounds on compiler work |

Tests for how `Map` binds its callback belong in `calls/`. Tests for how it
chooses the result length belong in `collections/`.

Use `declines/` for shared admission, decline diagnostics, and interpreter
fallback. Use `javascript/` for JavaScript code generation and runtime
behavior, including bigint mode, `interval-js/` for interval compilation
and execution, and `gpu/` for shader compilation and validation. Keep a
target's acceptance and decline cases together when they exercise the
same contract.

## Types

Test the shared type system directly in `test/common/type/`. Supply a small
type resolver when a case needs named types. Put tests of Compute Engine's
use of those types in `test/compute-engine/types/`.

| Directory under `types/` | Contracts |
| --- | --- |
| `declarations/` | Named types, aliases, constructors, type values, annotation validation, and user type resolution |
| `inference/` | How types are inferred, revised, and cached for symbols and expressions |
| `calls/` | Inferred signatures, overload resolution, generic instantiation, callbacks, effect contracts, and recursive function results |
| `collections/` | Element and cell types, dimensions, indexing, broadcasting, and collection result types |
| `numerics/` | Numeric result types, bounds, exactness, and non-finite values |
| `protocols/` | Conformance, dispatch, member and property types, and property effects |

A test of the parameter type inferred for a `Map` callback belongs in
`calls/`. A test of the element type or dimensions of the result belongs in
`collections/`. Keep suites that cover several typing contracts, such as
`derive-application-type.test.ts` and `type-handler-parity.test.ts`, directly
under `types/`.

Put polynomial lattice algorithms in `symbolic/polynomial/`, direct interval
kernel tests in `numerics/`, and string operator evaluation in `evaluation/`.
The `Type` operator's inspection of an operand belongs with type values in
`types/declarations/`. For regressions that share a contract and fixtures,
add the cases to the existing topic suite and keep the issue ID next to the
cases it explains.

## Other suite conventions

Put Epsil language and integration tests in `test/epsil/`. Keep editor
services such as completion, hover, go-to-definition, and signature help in
`test/epsil/editor/`.

Call kernels directly against stored reference values. Use representative
inputs in boxed and compiled tests to exercise the adapter, including its
error and decline behavior. Compiler tests can box the input program and
use an independently calculated expected result. Keep integration tests
when their assertions exercise the interaction between layers. Reuse one
`ComputeEngine` for cases with the same configuration and independent inputs.
For a loop that parses independent fragments, use a fresh lexical scope per
fragment and pop it in `finally`. Use separate engines when the test needs
engine-wide isolation or different configuration.

Use the nightly tier for large grids and the performance tier for timing
assertions. See the [coding style guide](../../CODING-STYLEGUIDE.md#behavior-and-tests)
and [build instructions](../../BUILD.md) for details.
