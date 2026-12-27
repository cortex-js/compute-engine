# What should a name carry when an expression moves?

26 December 2026 · Design investigation · No change to the language or implementation

**After the [bounded comparison](#bounded-comparison-on-662bd4823),
keep the existing architecture.** Pursue a narrow repair at transfer and
return. Both prototypes fixed the primary examples and broke a rule
match. Earlier binding added machinery and missed three transfers.
Neither patch is suitable for production.

The [design questions for the board](#design-questions-for-the-board)
separate the parts that can proceed independently. The issue files
record which parts the board has approved.

**Initial hypothesis. Preserve the binding of a read when its lexical scope is
known, even when the enclosing operation still needs raw syntax.** Start
with delayed transformer operands crossing a call. Reuse the engine's
bound symbols, callable definitions and free-name homes. Keep ordinary
evaluation and the activation model. Share the decision about which
occurrences are reads between the existing walks. Do not merge the walks
or add an environment to every expression.

The smallest reason is a sum of two names. A caller supplies one `k`, the
receiver writes the other. At demand the caller's variable holds 4 and the
receiver's 9. Resolving both in either scope gives 8 or 18. A snapshot
taken when the caller held 2 gives 11. **Existing bound leaves inside the
same raw sum give 13.** This experiment works today. It proves that this
representation suffices for this case. It says nothing about whether all
rewriters preserve it, or which reads a language construct should freeze.

Compare with a local repair first. Adopt the shared change
only if it removes a source of guessing at both argument transfer and
scope exit. Most of A2–A4 would still need separate work.

## Evidence and scope

I refreshed `node scripts/issues.mjs backlog` and read the headers for the
73 IDs in the [original groups](2026-12-26-backlog-architecture-review.md#appendix-complete-pool-at-the-snapshot)
before tracing. At `2a695519c`, A1 (7), A2 (26) and A3 (28) were open.
A4 had seven open and five under investigation (5175, 5177, 5179, 5181,
5183). Four P2s (5185, 5221, 5251, 5301), 69 P3s, 12 plausible witnesses
and 61 crafted. The counts describe the search, not user frequency.
CE-4561 remains under investigation with a review flag. The older P4s
below are controls.

The [Brief 1 pilot](codex://threads/01a2b619-2100-7ff3-8598-d267c356409d)
at `4cf7614f5` reproduced all seven A1 cases, reserved 5223 and 5253,
and separated operand meaning from lexical origin. Its estimate was five
direct candidates, one partial and one separate. I use its results as
prior evidence. Those two cases are no longer blind tests. **The ledger
has moved.** CE-5257 now records decision (a), avoid capture for user
patterns and keep library rules. CE-4090 (a) preserves implicit variables
across cells. CE-4963 (A) keeps the called body's reading of a constant
list. All three files were open with decisions dated December 26. None is
an invitation to choose again.

I ran the examples below against source with `node --require tsx/cjs`
on the shared checkout. Concurrent edits included calculus, parameter
lists, collections, tensor views, sets and Epsil previews. HEAD advanced
to `232381758` with two plans only. These are working-tree observations,
not a clean-commit certification. The [assumption audit](2026-12-26-assumption-audit.md#2-live-redeclaration-across-cells)
is complementary. These initial observations predate the prototypes.

### Repeat the probes

Run from the repository root. Wrap examples using top-level await in
an async function when using CommonJS. Each table program starts fresh unless it
specifies two cells. Pass the guard name for a delayed result, or `'-'`
for a second read without assignment. Compare the first result too.
Outputs below use mathematical notation for the returned trees. Both
routes agreed except where marked. A second evaluation is a diagnostic,
never a proposed automatic repair.

```js
const { ComputeEngine } = require('./src/compute-engine')
const { executeEpsil, executeEpsilAsync } = require('./src/epsil/execute-epsil')
async function probe(source, guard) {
  for (const run of [executeEpsil, executeEpsilAsync]) {
    const ce = new ComputeEngine()
    const { value, diagnostics } = await run(ce, source)
    console.log(JSON.stringify(value?.json), diagnostics)
    if (!guard || !value) continue
    if (guard !== '-') ce.assign(guard, 1)
    const next = run === executeEpsil ? value.evaluate() : await value.evaluateAsync()
    console.log(JSON.stringify(next.json))
  }
}
```

### A discriminating experiment with existing representations

```js
const ce = new ComputeEngine()
ce.assign('k', 2)
const outer = ce.box('k')
const r = ce.box('k', { form: 'raw' })
const raw = (op, ...xs) => ce.function(op, xs, { form: 'raw' })
ce.assign('k', 4)
ce.pushScope()
ce.declare('k', 'real')
ce.assign('k', 9)
const inner = ce.box('k')
for (const pair of [[r,r], [outer,inner], [ce.number(2),inner], [outer,outer]]) {
  const e = raw('Simplify', raw('Add', ...pair))
  console.log(e.json, pair[0].isSame(pair[1]), e.canonical.evaluate().json)
}
ce.popScope()
console.log(raw('Simplify', raw('Add', r, r)).canonical.evaluate().json)
```

Measured in order, 18, 13, 11, 8, then 8. Repeating with
`await e.canonical.evaluateAsync()` gave the same numbers. Pairs one,
two and four serialize identically. Pair two alone among those three
has distinct bindings. The third pair simulates freezing the first read.
In a separate product probe with outer 2 and inner 9, `Simplify(k*x)`
gave `9x` with raw `k` and `2x` with the outer leaf. No algebraic change to
the enclosing syntax was necessary.

A single saved scope works for a homogeneous subtree. After composition
it needs a boundary at each imported part or an equivalent per-use map.
A shared closure walk starting with only the first tree and the receiving
scope cannot distinguish these histories. A walk given the original
bindings can. That is the minimum information at stake.

### Independent checks reserved before choosing the design

I reserved two products of one closure factory, one shared raw sum
symbol, held data beside an escape and a redeclared callee. The first
two test different meanings of sharing. The last two constrain the
scope of the recommendation.

```js
await probe(`function make(a) { z => if q > 0 { simplify(D(a*x^2,x))*z } else { 0 } }
let f = make(3)
let h = make(5)
[h(2),f(2)]`, 'q')
await probe(`function make(a) { if q > 0 { Hold([a,evaluate(a)]) } else { 0 } }
make(7)`, 'q')
```

- Both delayed products retained `a` and gave `[4ax,4ax]`. Removing only
  `simplify` gave `[20x,12x]`. An address for the parameter in the static
  body is insufficient. Each escape needs the activation of its own
  `make`. A repair that only changes the immediately executing derivative
  misses both. This extends CE-5221.
- With `const x = ce.box('x',{form:'raw'})`, then `ce.assign('x',3)`,
  `ce.box(['Sum',x,['Limits',x,1,x]]).evaluate()` gave 6. The same object
  is a read of the index, its declaration and an outer read. A mutable
  mark or a map keyed solely by input object cannot express all three.
- The held branch contained `Hold([a,Evaluate(7)])` before selection and
  produced `Hold([a,7])`. Binding every raw leaf would damage data.
  Skipping everything below Hold would lose the escape.
- For the redeclaration check I used CE-4549 below. The old caller kept
  stale purity even when a newly boxed call of the callee reported the
  right effect. This negative result rules out treating lexical identity
  as a replacement for dependency tracking.

## Proposed semantics and their limits

A read keeps **which binding** it denotes. The enclosing operation
determines **what it does with that binding** and **when it does it**.
Passing a value preserves the reads it still contains. A mathematical
operator may explicitly interpret eligible symbols of a formula as its
variables. A quote can instead preserve spelling. These operations apply
to occurrences, including heads of calls.

| Invariant to preserve | Counterexample to a stronger rule |
| --- | --- |
| Resolve an ordinary read at its lexical origin. Keep a free name's home and namespace until resolution. | Never freezing an unresolved lookup is essential. Box `w+1`, assign 4 in a child and it stays `w+1`. Explicit `ce.rebind(e)` there gives 5. Pop and assign 8 at home and the original gives 9. |
| Separate a static declaration from a particular invocation or iteration. Preserve a live cell where a writer can reach it. | One definition for both calls of `make` cannot supply both values. Copy every value and a predicate that reads a later assignment breaks. Keep every cell live and a saved derivative changes after assignment (4951). |
| Preserve the source role through preparation. A demand decides evaluation, including order, repetitions, errors and effects. | A lazy operator can compute a polynomial, select a branch, or quote data. An eager operator can have a held position. Neither laziness nor canonical form classifies a read. |
| An ordinary argument evaluates first. A surviving formula participates in the nearest eligible mathematical binder, through ordinary lexical binders without capture by them. | Always avoid capture and the energy integral below becomes a constant integral. Always capture by spelling and the lambda, loop and caller closure below change. A valued lazy argument may still read a valued name later. |
| A selected mathematical variable is local to its documented region. Keep its outside point separately when required. | In `D(x^2,x)` in a call at 3, replacing both x's by 3 first destroys the derivative. In a sum the upper bound can read the outer x. In an indefinite integral with no closed form the point can survive as `EvaluateAt`. |
| Preserve the phase of quotation and ownership of inserted parts. A match supplies its own bindings. | `Hold(If(False,Evaluate(tick()),0))` demands one tick during construction. `If(False,Hold(Evaluate(tick())),0)` demands none. A nested quote owns its escapes. Rewalking inserted syntax could run a second tick. |
| Moving or copying an already prepared computation preserves its meaning under the same demands and writes. | Extracting written formula syntax into a stored function can change its role. Reboxing JSON is a new resolution. Neither operation is a transparent copy. |

Here and below the [scoping model](../SCOPING-MODEL.md),
[operand model](../OPERAND-EVALUATION-MODEL.md) and
[architecture](../../ARCHITECTURE.md#binding-and-runtime-boundaries) are
the baseline. Binding identity, call order, mathematical interpretation,
quoting, mutation and the observable result of delaying a call are
language requirements. The implementation may choose storage and
traversal. The following distinctions are particularly easy to confuse.

### From spelling to a later read

| Stage | Information available and where it goes |
| --- | --- |
| Parse and lower | Epsil `resolveLibraryNames()` distinguishes a program spelling from library notation. Program hoisting, block order, import views and host scopes determine where to look. MathJSON alone usually specifies spelling. A macro expands at its use during eligible boxing. Structural parsing and partial canonical forms must neither declare nor resolve an index such as `i` to a constant. |
| Select the head and sites | [box.ts](../../src/compute-engine/boxed-expression/box.ts) resolves applicable definitions. `operandRoleSites()`, `binderShadowAt()` and `canonicalizeBinder()` can identify site paths and regions before folding operands. A computed variable or unknown callee can still prevent a decision. `deferFormula()` keeps a pending binder. A raw child of a canonical lazy call may never acquire the binding visible here. |
| Canonicalize | A canonical symbol can carry a definition or a free home. A call can keep its own definition, including a value used as a head. `homeChainBinding()`, `bindingInContext()` and `currentDefinition()` answer different questions. Folding can erase the written root or combine terms. `carryParameterFormula()` and `parameterFormula()` keep written material that preparation will need again. |
| Enter a call | `holdMap` and `holdMapAsync` leave lazy operands to handlers. Application evaluates ordinary arguments in the caller. `heldArgumentValue()` uses `bindHeldOperands()` and `inlineFrameLocals()`. Canonicalizing a held root still leaves raw descendants. The callee's activation links to its defining activation. A missed caller read cannot generally be recovered there. |
| Prepare a formula | `formulaParts()`, `formulaNames()`, `requestsBelow()` and `prepareFormulaRequest()` separate literal coefficients, supplied values, function bodies, waiting requests and variables. For `Evaluate(v)` the variable becomes known only after the request. Insertion can mix two origins under one operator. Name-based algebra still needs separation before it combines terms. |
| Store, return or yield | Assignment can give `snapshotRunVariables()` the original code (CE-4697). Return uses `bindingKeyedSubs()`, then `resultOverRunLocals()` without that code. The former consults writes and nodes of other calls. The latter tries to recover raw reads from enclosing scopes, argument membership and operator lists. `foldReplacedValue()` may then simplify changed parts under shielding. A raw read can be lost before any later consumer runs. |
| Rebuild and demand | Preserve scope with `scopeForRebuild()` and `rebuildCall()`, construction with `preserveConstruction()`, and view context with `carryLazyViewContexts()`. A fresh parent disconnects nested binders. `_elementForReader()` must close an escaping element too. A later evaluator cannot undo a wrong number already substituted. |

**How early?** Earlier than canonicalization of each operand, after the
head, site and lexical declarations for that occurrence are known.
Independent of arithmetic folding and of reading assigned values, but
not universally decidable at parse time. A host can wrap an already boxed
Block in a Function that introduces a parameter. This is a new binding
operation under the current contract. A computed variable, a match, a
forward declaration and an activation each settle a different remaining
question. Do not run code, resolve unknown call arguments, or expand a
macro during evaluation to fill a gap.

## Decision table

Use `await probe(source.replaceAll('↵', '\n'))` in an async function or
REPL after loading the helper. Each row is a
separate program. The recommendations in the first table preserve the
baseline, including several surprising distinctions.

| Executable Epsil | Observed | Recommendation and alternative |
| --- | --- | --- |
| `function g(p) { [D(2*p,x),(x => p+x)(3),sum(p,(x,1,3)),Hold(p)] } ↵ g(x^2)` | `[4x,x²+3,3x²,Hold(p)]` | Keep all four. Uniform textual substitution would give 12 in the lambda, 14 in the sum and change the quote. Pure lexical isolation from the math variable would give derivative 0. |
| `let x = 5 ↵ function g(p) { D(2*p,x) } ↵ g(x^2)` | 0 | Keep. Treating ordinary arguments as syntax would differentiate a formula where the caller supplied 25. |
| `function energy(p) { integrate(p^2,(x,0,1)) } ↵ energy(x^2)` and `function slope(p) { [D(p,x),D(p,y)] } ↵ slope(x^2*y)` | `1/5` and `[2xy,x²]` | Keep. Requiring explicit functions everywhere would lose ordinary mathematical formula passing. Treating the supplied symbols as distinct constants gives `x⁴` and two zeros. |
| `function g(p) { D(sum(t*evaluate(p+x),(x,1,2)),t) } ↵ g(x)` | `2x+3` | Keep. The two x's in one addition have different eligibility for the index. Capturing both gives 6, protecting both gives `4x`. Once folded into `2x` the distinction cannot be recovered. |
| `let a = x^2 ↵ [D(a,x),D(2*a,x),D(2*evaluate(a),x)]` | `[2x,0,4x]` | Keep the bare-name convention (CE-3188) and explicit value request. Reading every coefficient gives `4x` in the middle but loses symbolic coefficients. With `a=3,x=5`, `D(a*x^2,x)` gives `2ax`. |
| `function g(p) { let r = p; D(2*r,x) } ↵ g(x^2)` | 0, versus `4x` with `p` directly | Keep for compatibility. A local in compound syntax is a written coefficient. Making immutable aliases transparent requires distinguishing aliasing from intentional coefficients through later assignments. Write `evaluate(r)` to request its value. |
| `let v = x ↵ D(x^3,evaluate(v))` | `3x²` | Keep computed names, bind after validating once. Treating the request as the written variable v would give 0. |
| `function g(p) { let f = x => p; [nIntegrate(x => p,0,1),nIntegrate(f,0,1)] } ↵ g(x^2)` | `[1/3 approximately,NaN]` | Keep the written literal as binder syntax and the stored callback as a closure. Opening every callback would give approximately 1/3 in both positions but could capture a caller's free x. |
| `let f = z => 5*z ↵ D(f,x)` versus `D(z => 5*z,x)` versus `function g(f) { D(f,x) } ↵ g(z => 5*z)` | 5, 0, 0 | Preserve the named application in the third case (5185), giving 5 as with `D(f(x),x)`. Uniform literal interpretation loses the first 5. Making all literals applications changes differentiation with respect to an external variable. |
| `ReplaceAll(Sin(t),Rule(Sin(_x),map(t => t+_x,[1])))` | `[2]` | `[t+1]` per 5257. Keep intentional library capture separate. A wildcard in a binding site still needs validation of the supplied site. |
| `let k = 2 ↵ let r = Rule(Sin(_x),0,t => t > k) ↵ let before = ReplaceAll(Sin(5),r) ↵ k = 9 ↵ (before,ReplaceAll(Sin(5),r))` | `(0,Sin(5))` | Keep the predicate's live read. Freezing everything when making a rule would give `(0,0)`. |

### Decisions that need approval before behavior changes

The trial can avoid all these decisions. The alternatives here are
language choices, including possible reductions in shorthand. They are
not prerequisites for preserving ordinary reads.

| Program | Current | Recommended disposition and cost |
| --- | --- | --- |
| `let e = n^2+1 ↵ evaluateAt(e+1,3)` (4092) | 4 here, `n²+2` in a later cell per filing | Prefer a diagnostic asking for an explicit binder when interpretation depends on expanding a stored formula. `evaluateAt(n => n^2+2,3)` spells 11. Alternative (a) infers n after expansion and gives 11 implicitly, but adds another search through stored values. Keep the decided single numeric candidate of 4090. This proposal breaks ambiguous shorthand. |
| `let g = [1,r^2] ↵ let d = D(g[2],r) ↵ [d,D(g,r)[2]]` (4237) | `[0,2r]` | Prefer retaining the written-expression rule and recommending `D(evaluate(g[2]),r)`. Reading an accessor as a bare name gives `[2r,2r]` but changes the CE-3938 curvature test and requires decisions for fields, First and nested indexes. |
| `let k = 2 ↵ function g(k,r) { ReplaceAll(q,r) } ↵ g(7,Rule(q,D(k*x^2,x)))` (5255) | `14x`. Rename the parameter to j or apply the rule directly and the first answer is `2kx`, then `4x` on another evaluation. | Preserve direct application, including its symbolic first result. The filing asks for immediate `4x`. Decide that demand separately before accepting a changed direct result. Writing `D(evaluate(k)*x^2,x)` in this rule gave `4x`. Forcing the entire replacement again risks repeated effects. |
| `hold function g(k,e) { e }` with `let k = 2` before it and `g(7,Simplify(k*x))` after it (5253) | Sync returns `Simplify(k*x)` then `2x`, async gives `7x`. Renaming the parameter j gives immediate `2x` on both. | Prefer the renamed control's demand on both routes when the body reads e. Preserving the delayed wrapper on both is a distinct observable choice. Never force an unused argument. Broadening the documented `held-argument-reads-caller-local` error into success also requires approval. |
| `ce.assign('a',ce.box(['Subtract',1,'x']))` then `ce.box(['Integrate',['Function',1,'x','y'],['Limits','x',0,1],['Limits','y',0,'a']])` (4383) | Filing reports exact `1/2`, numeric unresolved | Prefer caller bounds (A), both unresolved with free x. Write a function of x for a dependent bound. B gives both `1/2` by extending mathematical capture into stored bounds. |
| `g(a) = a / x^2 ↵ series(g(2),x,0,3)` (4693) | Filing reports `g(2)` | Prefer including Series in the existing called-body rule for supported bodies, giving `2/x²`. Leaving the call opaque is cheaper but disagrees with D. Preserve the decided CE-4963 treatment of constants. |

A more radical simplification would make every ordinary name in a
compound formula literal, including parameters, with explicit splicing
for all values. This would remove many parameter-path tests but also
break both energy and slope. It would leave the distinction between a
literal and a function value, computed sites, captures in inserted
expressions and delayed raw operands. I would not trade away the two
programs for that reduction.

## What the failures actually share

These are the first **observed** differences and likely source boundaries.
Source inspection and paired probes establish a missing distinction.
They do not establish a shared patch. For A1 run the source with the
indicated guard assigned only after return.

| CE | Epsil and guard | Observation and boundary | Expected reach |
| --- | --- | --- | --- |
| 5221 | `function g(a) { if q > 0 { simplify(D(a*x^2,x)) } else { 0 } } ↵ g(7)`, q | Returned formula still contains a, then `2ax`. In `rewriteQuotedOperand()` an unchanged raw formula can count as fully handled. `readsUnboundNames()` also loses the scope at D. Direct D works in the factory control. | Needs traversal of eligible coefficients as well as preserved origin. Expect `14x`. |
| 5251 | `let m = 1 ↵ function g(k) { let m = k ↵ If(u > 0,Simplify(m*x),0) } ↵ g(7)`, u | Returned m, then x. With braces the Block supplies a scope, 7 survives, then `7x`. Return lacks the assignment walk's code argument. | Direct trial. Separately `let x = 9 ↵ function g(x) { if u > 0 { replaceAll(x^2+y,Rule(y,3)) } else { 0 } } ↵ g(5)` gives 84 instead of 28. The target and pattern need distinct treatment. |
| 5249 | `let k = 2 ↵ function h(k,e) { e } ↵ function g(k) { h(9,If(u > 0,Simplify(k*x),0)) } ↵ g(7)`, u | Already 9 in the returned tree, then `9x`. Rename h's k to j and the tree contains 7. The argument crosses into h with an unresolved read and parameter substitution can take it. | Direct trial. A return-only repair in g is too late. A stored argument and a top-level free k must also work. |
| 5223 | `function g(a) { let f = z => z*a; if q > 0 { polynomialDegree(f(x),x) } else { 0 } } ↵ g(7)`, q | Returned head still f, then `PolynomialDegree(f(x),x)`. Same raw descent test as 5221. The polynomial handler separately knows which operand is the variable. | Share descent for the target and bind its call head. Expect 1. Do not treat the variable as a coefficient. |
| 5253 | Held program above | First results already differ. The raw child survives caller preparation. The exact first async force is unproven. | Origin should protect k. Demand parity needs an independent trace. |
| 5255 | Rule above | The replacement crosses the same formula boundary as 5221. The filing's `k(1)` variant also loses a callable head. | Partial. Preserve origin, then check demand against the direct control. |
| 5259 | `let k = 2 ↵ function g(k,r) { ReplaceAll(Sin(3),r) } ↵ let v = g(7,Rule(Sin(_x),map(t => { k = k+t+_x; k },[1]))) ↵ (v,k)` | `([11],2)`. `ruleLiteral()` must wait for _x and cannot snapshot the write. | Separate. Need the rule creator's mutable k plus the match and callback parameter. Expect `([6],6)`. Avoiding wildcard capture alone cannot restore the write destination. |

Two variants of 5249 narrow the point of repair. With the same outer
`let k = 2`, replace h by `function h(e) { let r = e ↵ r }` and remove
the 9 argument. The saved tree contains 2, giving `2x` instead of
`7x`. Call the original h directly at top level with
`h(9,If(u > 0,Simplify(k*x),0))` and it gives `9x` instead of `2x`.
Skipping the receiving parameter and looking one scope further out
would repair only the second case.

Negative controls on both routes keep the distinction between a
pattern, a replacement and an iteration variable. With
`function g(k) { if u > 0 { ReplaceAll(x+y,Rule(k,3)) } else { 0 } } ↵ g(x)`
the pattern remained k and the result was `x+y`. Changing the rule to
`Rule(x,k)` and calling `g(7)` put 7 in the delayed replacement and
gave `y+7`. In `function g(p) { [p+x for x in 1..2] } ↵ g(x^2)` the
result was `[x²+1,x²+2]`. In 5253, removing Simplify alone gave
`2x` immediately on both routes.

CE-4697 remains a positive assignment control. In
`let k = 2 ↵ function g(k) { let r = if u > 0 { Expand(k*(x+1)) } else { 0 } ↵ r } ↵ g(7)`
the stored branch already has 7 and gives `7x+7`. With
`function g(x,e) { D(x*e,x) } ↵ g(3,If(u > 0,Simplify(x^2),0))`
the delayed answer is 27. Skipping all argument subtrees to fix 5249
would prevent the mathematical interpretation. I could **not** reproduce
the recursive variant as a useful discriminator. The `g(4,0)` program in
5249 remained an unevaluated call on both routes. Do not count the
filing's historical experiment as a current pass.

### Where the generalization stops

| Case | Measured pair or control | Consequence |
| --- | --- | --- |
| A2, 4951 | `function g(x) { let r = Rule(q,D(x^2,x)); x = 5; ReplaceAll(q,r) } ↵ g(3)` gives 10 instead of 6. | Right binding, wrong time. Closing the outside point of a raw derivative needs the store event. |
| A2, 5301 and 4797 | `function g(y) { let m = z => z*x*y; if q > 0 { D(m(1),x) } else { 0 } } ↵ g(8)` gave 8 with q known and 0 later. The delayed tree differentiated `8xz` applied at 1 against `x_1`. The 4797 test `function g(x,y) { let f = z => z*x*y; if q > 0 { D(D(f(1),x),y) } else { 0 } } ↵ g(7,8)` still gave 1. | The function was found. Its free x was protected as if from a caller closure. Preserve eligibility when opening a locally called body. Simply eliminating renaming would capture real caller closures. 5185 instead loses the named application form. |
| A3, 5101 | `function g(p) { limit(p,j,2) } ↵ g([z => z*j])` gives `[z => 2z]` instead of retaining j. | The opposite error to 5301. A contained function value is not a written body. `formulaParts()` and `closeFormula()` need the same distinction. Shape remains a separate concern. |
| A3, 5283 | `let a = t ↵ D((j => t*evaluate(sum(k*a*j,(k,1,2))))(2),t)` gives `6a` instead of `12t`. | The request waits for j. Preserving a's identity cannot ensure its request actually runs. |
| A4, 4935 and 5175 | `hold function h(e, bind v) { let r = 0; for t in 1..v { r = r + t }; r } ↵ function g(x) { h(x^2,x) } ↵ g(3)` gives 0 instead of 6. `hold dd(e, bind v) = D(e,v) ↵ hold total(e, bind i, n) = sum(e,(i,1,n)) ↵ function g(p) { total(dd(k*k*p,k),k,2) } ↵ g(k*t)` gives `10t`, direct sum gives `15t`. | A loop count needs a value while the formula needs the variable. Keep `callVariablesScope()`, pending values and `leavingBindScope()`. Nested forwarding cause remains open. |
| A4, 5305 | `function times(e, hold f, bind v) { e*D(f,v) } ↵ [times(3,k^2*x,k),D(times(3,k^2*x,k),x)]` gives `[6kx,0]`. | Differentiation through a held call needs a valid expansion or an unevaluated answer. No coverage claimed. |
| Older 3545 and 4561 | Running the [3545 block](../../issues/CE-3545.md) then setting C true gave `read-before-initialization` for k instead of 3. The [4561 factory](../../issues/CE-4561.md) with q set later gave `3x²` instead of `9x²`. | A sibling writer can require a surviving cell. A nested function can lose a formula even with a known head. Treat both as falsifiers for wider closure claims. |
| Adjacent 5001 | `function g(p,x) { let c = p; NIntegrate(2*c*x,0,3) } ↵ g(x^2,3)` gives 40.5 instead of 54. | Implicit variable inference can conflate the caller's x with the parameter. Extending substitution to all locals broke inner operators in the issue's experiment. |

The plausible A1 cases justify a trial. Crafted cases above constrain
invariants and give no estimate of savings.

## Options and the cost of each

| Option | What could go away or stay | Evidence against it |
| --- | --- | --- |
| Local repair | Extend `readsUnboundNames()`, `writtenVariables()` and the return walk's code argument. Distinguish a skipped formula from an unchanged rewrite. Keep the current caches and make a separate argument fix. Smallest initial surface. | Helps 5221, 5223 and 5251. At 5249 a receiver still needs to distinguish its argument from its own code. Polynomial variables occupy different positions for Degree and Resultant. Another list has to mirror the handlers. |
| Consolidate substitution and closure | Factor site traversal, head and symbol selection, quote boundaries and capture avoidance out of `snapshotRunVariables()` and `bindingKeyedSubs()`. Keep separate policies for writes, point values and scope exit. Can reduce duplicated tests without changing representation. | A single traversal over the raw pair still yields 18. A return walk may have no access to a caller activation. A universal walker would combine the state of both walks, including assignment order and kept nodes. Share the per-position decisions first. |
| **Bind selected occurrences earlier** | Reuse bound leaves and heads in raw containers. Resolve on entry to a known operand, or immediately before a still homogeneous piece crosses a scope. Copy only changed paths. Remove origin inference for migrated operands. | The 13 experiment works. The mixed escape, 5101 and 5301 require additional information about mathematical participation. A raw observer may distinguish a bound leaf, a canonicalized constant or a changed head. Every rebuild must preserve the distinction. |
| Explicit environments or delayed substitutions | Carry code with a lexical environment, extend it on call and use a slot lookup when forced. Could defer `inlineFrameLocals()`, some closure reconstruction, and substitutions into unselected branches. A projected environment could serve an opaque deferred computation. | One environment gives 8 or 18. Composition requires nested environments or substitutions with their own origins. 4951 needs a frozen point, 3545 a live cell. To expose a symbolic value to equality, JSON, algebra or compilation one still has to close it. A chain can retain unrelated state indefinitely. |
| Simpler language | Make every delayed arm a thunk that has to be forced before crossing a scope, or reject an unresolved branch with local reads. Could drop many branch-specific capture and refolding paths. | The factory and CE-4697 lose ordinary symbolic conditionals. Eager forcing can run both effects or traverse an endless source. Explicit thunks move the burden to users and still need lexical capture. Reject. |

**Strongest objection to the preferred option.** The existing bound
representation works for the sum precisely because its leaves are
simple. A second interpretation stored beside a raw tree could be lost
by every rewrite that now loses the written formula. If we must carry a
second tree through arithmetic, comparison and every handler as well as
keep today's recovery logic, this is a net increase. Prefer the local
repair in that case. The trial specifically tests whether existing
binding objects survive the real paths without that shadow tree.

### How to try it without a second registry

1. At the point that knows the source scope, ask the **resolved**
   definition for the role of each position in this form. Reuse
   `OperandRole` (value, held, statement, raw, opaque, bound, clause),
   `operandRoleSites()`, clause visibility, `isLiteralUnitOperand()` and
   the quotation walk. A lazy `PolynomialDegree` has no site telling
   the generic walk what `polynomialOperands()` knows. Factor the pure
   selection of target and variable positions out of that handler for
   use by its definition. Do the same for a transformer only where
   needed. No head-name fallback for a shadowed operator. A custom lazy
   operator without a contract stays on its existing path.
2. Traverse only exposed **syntax**, never collection elements. At a
   read, reuse an existing bound occurrence or supply the origin's
   definition or free home, including for a head. Do not use unrestricted
   `.canonical` on the subtree. In particular do not replace a spelling
   by a library constant, validate an unselected branch or run a
   canonical handler with effects. If a leaf cannot be represented
   without changing observable syntax, leave that form outside the
   trial. Binding positions introduce sites, targets identify cells,
   and literal units, pattern data and constructed quotes stay intact.
   Visit only active request arguments in a deferred Hold. A formula
   requires a distinct visit for eligible lexical reads even if it has
   no active escapes.
3. Keep the original region for any undecided site. At demand, run the
   existing ordered request protocol once, validate the site, then bind
   the newly exposed region under its lexical parent. Never put a
   speculative binding on the shared template. A caller-supplied value
   arriving at a parameter use brings its own reads. Record the mode of
   insertion at **that use**, before any combining fold. A parameter
   formula can join the nearest mathematical variable, a written
   coefficient can stay symbolic, and a passed closure retains its own
   variables. Applying a locally written function inside the formula
   can expose its body under the called-body rules. Keep these cases in
   formula preparation. An origin alone cannot classify them.
4. On transfer, select by static binding **and** active instance. In
   5249 the k under Simplify belongs to g. Preserve that fact before
   entering h. If inaccessible there, close the eligible read over 7
   while g is available. A top-level k keeps its home, even if still
   free. Substitution for h's k then has no match. In 5251 the same
   operation selects m in the ending block. Writes and live captures
   delegate to existing activation handling. A point snapshot uses the
   store's time. Do not convert an lvalue to its current number.
5. Rebuild with structural sharing. Reuse a result only for the same
   source, position meaning, lexical region and phase. Keep dynamic
   captures out of cached static plans. A changed path gets a fresh
   parent preserving its scope, callable and quotation state. If shared
   raw x in the Sum probe is encountered in three positions, handle each edge
   independently. No engine-wide map from a raw object to its origin.

For the first trial only steps 1, 2, 4 and 5 for plain transformer reads
are needed. Leave pending formulas and the existing machinery in step 3
alone. A later extension must pass the mixed-escape case before any
temporary-name mechanism is removed.

### Deletion ledger

The [call machinery](../../src/compute-engine/function-utils.ts) is the
largest opportunity. The list below is conditional on migrating every
consumer of a particular branch. No source lines have been removed.

| Candidate | Retirement condition or reason to retain |
| --- | --- |
| `unboundScope`, `unboundDefinition`, `unboundVariable`, `inCode`, `isInCode`, `innermostBinding`, `argumentsOf()`, `hasRawName()` | Bypass for migrated reads. Delete after assignments, constructors, rules, arguments and returns no longer need the guess. Then `functionNodesOf()` and its `FUNCTION_NODES` WeakMap lose their purpose. Remove the scope component of the walk memo only if no remaining case depends on it. |
| `readsUnboundNames()`, `TRANSFORMING_OPERATORS`, polynomial part of `writtenVariables()`, `POLYNOMIAL_OPERATORS`, `TABLE_ITERATORS` | Replace duplicated classification only where the definition supplies the same site and scope facts. Table's iterators need their own validation. `EVALUATING_OPERATORS` also governs literal acceptance and `NUMERICAL_CALCULUS` has other uses. No credit for deleting those lists wholesale. |
| `parameterSubVisitors()`, `headValue`, `current`, `rewriteQuotedOperand()` | Share the lookup and decision to descend. Preserve separate write analysis, application replacement, explicit structural `.subs()`, constructed quotation barriers and `rewriteWithBinders()`. An unchanged subtree is not proof that all lexical reads were visited. |
| `closeFormula()`, `freeNamesOfOthers()`, `withTemporaryNames()`, `renameCapturingIndexes()`, `withCoefficientsApart()`, `carryParameterPath()`, `spliceNestedFormulas()` | Possible later reductions in reconstructing origin. Keep today. Algorithms that still identify symbols by spelling require distinct spellings before folding. Keep `CALLS_ITS_LITERALS` and `HOLDS_LOCAL_FUNCTION` until a definition can express whether an operator calls or stores a literal. |
| `scopeActivation()`, `activationValues`, `functionOverScope()`, `fixedVariablesOf()`, `recordPendingValues()`, `viewOverSavedValues()`, `adoptHeldLazyViews()`, `BODY_NODES`, `CANONICALIZED_IN` | Keep. They address invocation identity, writes, ordered storage and view lifetime. The trial adds no permanent runtime cache. Its costs are pure operand classification, resolving selected leaves and copying changed paths. |

### Costs and other consumers

- **Ordinary evaluation and memory.** Target zero extra traversal or
  allocation on eager scalar calls and data-only results. For a delayed
  region of n syntax edges, a full extra pass is O(n) visits plus lookup
  cost, with up to O(n) copied edges per distinct context. On a DAG count
  uses, not unique nodes. Repeated closure under successively larger
  wrappers can be quadratic. Integrate selection into existing visits
  and count revisits before caching. A retained bound leaf can itself
  retain a scope. A weak key does not free an environment while its
  expression lives. Measure reachable parents and captured payloads.
- **Views.** Preserve the distinction between a live callback and an
  assigned view with saved operands, including writer and random-draw
  rules. Keep numeric stores and `_isValueData()` fast paths. In
  [lazy-view-scope](../../test/compute-engine/binding/lazy-view-scope.test.ts)
  the two maps of `Range(1,Infinity)` escaping iterations 3 and 6 gave
  `[[4,5],[7,8]]` for two demanded elements each in my replay. A
  million-element comprehension `function scale(a) { [a*k for k in 1..1000000] } ↵ let v = scale(7) ↵ [v[1],v[1000000]]`
  gave `[7,7000000]`. Neither output proves bounded space. A projected
  environment may save memory only if the retained cells themselves
  exclude unrelated parents and effectful sources stay shared.
- **Equality and transport.** Preserve `sameBinding()`, `sameOperator()`
  and host `.isSame()` for binding-sensitive keys. Keep `Same`'s spelling
  comparison inside library Hold and `IsSame`'s raw input contract.
  Identical JSON cannot be a closure cache key. Preserve existing
  Module qualifiers for library and file definitions. Ordinary JSON
  resolves names again, has no activation identity and cannot distinguish
  source Hold from loaded data. Do not promise a closure round trip or
  serialize private IDs. Test raw structure, library shadowing and
  `ce.hold()` separately.
- **Compilation.** Preserve [compilationScope()](../COMPILATION-MODEL.md#the-scope-a-compilation-reads).
  It looks for one scope consistent with all reads, including called
  bodies. If no such scope exists, decline. Never lower the two k's to
  one target variable. Reusing identities may simplify that check later
  but does not give the IR closure support. Check interpreted results
  against supported targets with fallback disabled, record declines and
  emitted differences. Aim for zero emission changes in the first trial.
- **Sync and async.** Both paths must consume the same prepared operand
  and agree on first result, later demand, writes, errors and escape
  count. Keep separate stacks across suspension. Never retain the
  current ambient stack in a cached plan. Trace the first force of e in
  5253 across `heldArgumentValue()`, statement evaluation and result
  substitution before attributing the difference to a specific handler.

### Redeclaration is a separate dependency problem

On both routes I ran two programs on one engine. First
`function f(x) { x+1 } ↵ function g() { f(1) } ↵ let h = f`, then
`let f = x => x+100 ↵ [g(),h(1),f(1)]`. Result `[101,2,101]`.
A direct call follows a replacement in the same program scope. A saved
function value stays saved. An unrelated child declaration cannot
redirect either. Permanently fixing each call to the original declaration
would give `[2,2,101]`. It could simplify `currentDefinition()` and
rederivation but require replaying dependent cells, possibly repeating
effects. Keep live replacement.

- CE-4549. Run `function f(x: real) { x+1 } ↵ function g(u: real) { f(u) }`
  then `function f(x: real) { x+Random() }`. Newly boxed calls reported
  `g(1).isPure` true and `f(1).isPure` false. Installing the second f
  with g on a fresh engine gave false for g. The old caller's derived
  effects outlasted the fact on which they depended.
- CE-3675. Replaying the [two cells](../../issues/CE-3675.md) changed
  b's result to `list<number>` while a's stayed `number`. The checker
  refused the list assignment and z stayed `[1]`. CE-3673's recursive
  alternating types are a further filing, not rerun. A dependency edge
  alone cannot guarantee convergence of recursive inference.

Keep the state-event funnel and home-chain invalidation. Any reusable
role decision depends on the resolved head, declaration and relevant
assumptions, including a previously absent name becoming defined.
Assignment changes live values without creating new lexical sites.
For future comparison, contrast refreshing the missed effect in place
with using `indexReaders()`, `rederiveWave()` and its component ordering
for effects as well as types. Compare incremental results with fresh
installation, retaining original initializer bindings and saved values.
Exclude that work from the operand trial.

## Reversible validation plan

1. **Freeze the observations on a clean baseline.** Check the ledger
   again. Pin raw and evaluated results for the paired cases, including
   errors, diagnostic types and effect counts. Record the current
   failures separately from expectations. Reserve a further wrapper
   and an unrelated callback from the regression suite before coding.
   Do not edit existing snapshots to establish the baseline.
2. **Measure a local repair and an independent trial on the same base.**
   In the local version extend the scope argument and targeted operator
   handling. In the other instrument plain Simplify and Expand reads at
   transfer, assignment and return. Compare selected definition, home,
   site and activation with the old walk without evaluating either
   operand twice. Enable the new path only for known plain reads. Keep
   each version independently removable. Require both 5249 and the
   no-braces 5251 to yield `7x`, including the stored and top-level
   variants with their own caller values. Require unchanged 4697, the
   mixed pair, shared Sum, Hold, loop and library-shadow controls.
3. **Test transfer to a different operator.** Try 5223 with the existing
   polynomial position logic and 5221 with formula traversal. Require
   the closure factory, nested 4797, computed names, pattern and escape
   controls. No new operator list in the closure code. Count new
   branches, deleted branches, extra traversals, remaining fallback
   hits, changed tests, snapshots and emissions. Separate formula,
   held-demand and writer fixes into later decisions. Do not count an
   expected fix until both first and final results pass.
4. **Test costs before expanding.** Use matched runs on an idle locked
   box with the same engine settings, warmup and repeated samples.
   Compare plain numeric calls, a shared deep formula, recursion and
   repeated assignment. Count visits and copies, inspect retained
   objects after discarding all but a short prefix of escaping maps
   with large unrelated locals, vary source size through endless, and
   count callback executions. Reject growth with unconsumed length,
   retained unrelated frames or a repeatable ordinary-call slowdown
   outside baseline variation. Include interleaved async calls, a
   throwing escape and skipped and repeated effects.
5. **Remove the competing path or stop.** Run the focused
   [quotation](../../test/compute-engine/evaluation/quotation-replacement.test.ts),
   [formula](../../test/compute-engine/binding/formula-operator-reads-called-body.test.ts),
   [assigned view](../../test/compute-engine/binding/assignment-stores-lazy-collection.test.ts)
   and held-function suites, then core, typecheck and appropriate full
   and compilation checks under the shared-box rules. Roll back the
   opt-in path if it changes observable syntax, needs a parallel tree,
   requires general activation retention, or cannot eliminate a repeated
   decision across two boundaries. If local fixes pass the same matrix
   with less machinery, keep them. Otherwise remove the superseded
   guesses as each form migrates. Over the next 100 first-parent commits
   distinguish recurrence of the same lost fact from unrelated discoveries.

## Bounded comparison on 662bd4823

**Prefer a narrower return repair as the next candidate. Do not
merge either trial patch.** Both reproduced the four primary expected
answers on both evaluation routes. Both broke a rule match. The local
version passed three additional transfers that early binding missed.
Early binding removed none of the recovery machinery in
the deletion ledger. The experiment changes the recommendation at the
start of the investigation. Keep occurrence identity as a requirement,
and establish it at a known transfer boundary where possible.

I used three detached trees of the same commit with the main checkout's
dependencies. The four issue files were open. The findings above are the
original baseline. The measurements here supersede estimates for the two
specific patches only. I ran source via Node 26.13.1 on Windows, synchronously
and asynchronously with a fresh engine per program and route.

### What was compared

- **Local, 37 additions and 6 deletions in two files.** Pass
  `activationCodeOf(scope)` to the existing return walk. Recover the
  ending scope when the walk recognizes code there. In `makeLambda`,
  snapshot an ordinary argument whose evaluated result is a library If,
  before changing frames. Bind remaining raw reads there. Preserve
  program variables as references. This trial uses the returned If as
  evidence of origin, a shortcut that needs scrutiny for forwarded and
  computed values. It does not change every call entry point.
- **Early, 84 additions and 10 deletions in five files.** Extend
  `bindHeldNames()` for selected transformer operands during boxing.
  Its existing type-oriented walk already binds some symbols but stops
  at lazy operations, including Add and Multiply. Visit those two library
  heads, bind free leaves, bind a fresh raw copy of a value call head,
  and keep formula variables separate. Use the existing Simplify handler
  and trial canonical handlers for Expand and eight polynomial operators.
  The latter bypass parts of normal validation. A raw head with
  `_bind()` also challenges code that assumes a raw node is unbound.
  Keep these shortcuts out of the production API.
- **Shared costs included in both counts.** Expose raw formula bodies and
  eligible ReplaceAll targets to the existing walks. Preserve the rule
  construction boundary and protect polynomial variables in both
  `writtenVariables()` and `parameterSubBinds()`. Four operators have a
  third operand for the variable. Four more use the second. Both
  patches duplicate position knowledge. The early
  version also repeats it in the canonical handlers.

The unformatted diffs add/remove 10/2 lines containing an `if` in
local and 17/3 in early, including edited conditions. Neither version deleted a
traversal, cache or operator list. The local patch itself uses bound leaves
at transfer. The distinction tested was **when and where** to bind.

### Results that distinguish the options

The main driver collected 56 paired programs including controls. Both
final variants gave identical first and later results to each other in
that driver. In 24 programs the serialized observations differed from
the baseline. This includes a regression. The
separate controls below matter more than this agreement.

| Check | Baseline | Local | Early |
| --- | --- | --- | --- |
| 5249 forwarding, stored argument, top-level caller and free name | `9x, 2x, 9x, 9x` | `7x, 7x, 2x, kx` | Same |
| 5251 bare local, with outer m = 1, nested block, rule replacement, rule target | `mx, x, x, y+1, 84` | `7x, 7x, 7x, y+7, 28` | Same |
| 5223 degree with outer cubic f and seven sibling operators in filing order | 3 and seven unresolved | `1` and `[7,0], x, 49x, 0, Set(1), 196, 7` | Same |
| 5221 derivative, definite integral and limit | `2ax, a/2, 2a` | `14x, 7/2, 14` | Same |
| Independent closure factory | `[4ax,4ax]` | `[20x,12x]` | Same |
| 5249 with an extra forwarding call with k equal to 8 | `8x` | `7x` | `7x` |
| Replace Simplify in 5249 by `Factor(k*(x+1))` | `9(x+1)` | `7(x+1)` | `9(x+1)` |
| Replace it by `Hold(evaluate(k))` | `Hold(9)` | `Hold(7)` | `Hold(9)` |
| Replace it by `ReplaceAll(x+y,Rule(x,k))` | `y+9` | `y+7` | `y+9` |

For the last two rows the immediate guard gave the local answer on all
three trees. Across 15 independent immediate versus delayed comparisons
(`stress.cjs`), baseline differed in eight, local in zero, early in two.
Plain Hold kept k, a sum and a lambda kept their own k, and a change to
a after storing a branch did not change its result. Both trials kept
the shared sum's 6, the mixed escape's `2x+3`, CE-4797's 1, the delayed
derivative at 3 giving 27, and the two endless prefixes. The tick control
gave cumulative counts 0, 1, 1 for a skipped quote, an escape inside
quoted control flow and an inner quote. No claim about all quotations
follows from these checks.

**Counterexamples that changed the patches**

1. Assign k = 4 after the top-level call of 5249, before u = 1. Renaming
   the receiving parameter j gives `4x` on the baseline. The first local
   patch froze 2 even with j. Preserving a `_programVariable` read made
   both versions give `4x` with either spelling.
2. `hold id(e) = e; function f(p) { id(Expand(p)) }; f(2)` must produce
   `held-argument-reads-caller-local`. Unconditional early binding gave 2
   and changed three other such controls. Restricting early preparation
   using `evaluationInProgress()` restored all four errors but lost its
   apparent fix of 5253. Both final trials retain the baseline sync/async
   divergence in 5253. A phase test is another proxy for operand intent.
3. With `function g(x) { let f = z => z*7; if u>0 { polynomialDegree(f(x),x) } else { 0 } } ↵ g(3)`,
   early binding preserved f but both trials initially rewrote the
   variable to 3. Sharing the exclusion with parameter substitution
   recovered the immediate result 1. Binding the head alone was
   insufficient.
4. In 5221 use `simplify(D(a*evaluate(b)*x^2,x))` with b = 2. Skipping
   bodies with requests gave `4ax` instead of `28x`. Allowing the
   ordinary traversal into the raw formula fixed this pair. The earlier
   broad change also affected CE-5255 during rule construction. Both
   trials now exclude that path and leave 5255 at `14x`. Request
   ownership, especially with computed names and nested formulas, needs
   regression checks before using that traversal in production.


**A failing negative control on both final patches.** Run
`function g(k) { if u>0 { ReplaceAll(k+y,Rule(k,3)) } else { 0 } } ↵ g(7)`.
With u already 1, all three give `y+3`. With u set to 1 afterwards, the
baseline still gives `y+3`. Both trials give `y+7` on both routes. The
first result explains why. The subject is already `7+y` but the pattern
is still k. In contrast, `ReplaceAll(x^2+y,Rule(y,3))` in 5251 needs
the 5 of the call for the **unmatched** x. Preserve what matching sees
and carry the read for later use. Replacing every read with its current
value destroys that distinction. Split subject handling out of the
local repair. Retain this pair as a veto on a future implementation.

### Evidence at the boundary

I logged entry to `snapshotRunVariables()` in memory with object IDs
per process for the context, current and closing scopes, code, definition,
home and same-name lookup. I inspected the first child of the product inside the true arm of
the If (zero-based path 1.0.0) without a second evaluation.

- In 5249 the baseline never entered this walk with the If. Its result
  already had 9 under Simplify. Local saw a raw k with no definition
  or home and a successful caller lookup, and saved 7. Early saw a
  definition and a home. The definition differed from the current lookup
  at scope exit. It still saved 7.
- In 5251 the baseline saw raw m, a successful lookup and the closing
  scope, without code. Local also saw the code. Early had a definition
  identical to the lookup and a home, without code. Both changed the
  first arm from `Simplify(m*x)` to `7*x`, dropping the wrapper before
  demand. Check that refolding separately before accepting either.
- In the assignment variant with Expand, baseline and local had code
  and raw k. Early received a bound k. All saved 7. This trace samples
  one boundary. It does not verify every activation selected by subsequent
  substitutions.

The computed derivative site gave `14x`. Locally defined Simplify and
PolynomialDegree both gave 8 immediately and after delay. Three concurrent
calls of g on one engine with 7, 11, 13 and reverse-order async demand
gave `[9x,9x,9x]` on baseline and `[13x,11x,7x]` in both trials.
Demanding the same `Hold(Evaluate(Boom()))` twice called Boom twice,
also when each demand threw. A subsequent addition gave 3 throughout.
An attempted impure call under unresolved If produced a type error on
all versions. It cannot establish effect safety there.

### Work and retention

Inspector call counts after three warmups. Each cell gives baseline /
local / early. The first four rows include boxing and one call. The last
boxes Simplify over twelve raw Add levels sharing both children at
each level. The transfer uses h(j,e) to compare the same branch without
a spelling collision.

| Operation | lookupDefinition | _fn | snapshotRunVariables | readsUnboundNames | rewriteQuotedOperand |
| --- | --- | --- | --- | --- | --- |
| a+1 | 3/3/3 | 0/0/0 | 0/0/0 | 0/0/0 | 0/0/0 |
| Transfer | 186/129/84 | 12/12/12 | 0/1/0 | 0/4/0 | 32/16/32 |
| Return local | 48/171/126 | 3/17/17 | 3/3/3 | 4/5/4 | 16/16/16 |
| Store twice | 219/219/150 | 13/13/13 | 4/4/4 | 8/8/8 | 32/32/32 |
| Shared | 3/3/81 | 1/1/13 | 0/0/0 | 0/0/0 | 0/0/0 |

Local exchanged one `bindingKeyedSubs` call for a snapshot at transfer
and added one `functionNodesOf` call at local return. Early visited
`bindRead` once on the shared graph but rebuilt a path of twelve nodes.
These counters measure calls. They cannot count every allocation, visited
edge or successful fallback. The baseline does less useful work on the
broken local return.

All three versions agreed on retention. Give 24 calls unrelated, distinct
8,193-number payload lists. Keep the engine alive and count weak references
to the list wrappers after four forced collections on successive turns,
then again after clearing the results.

| Kept | Alive with results | Alive after release |
| --- | --- | --- |
| Payload itself | 24 | 0 |
| Scalar or unresolved If reading only n | 1 | 1 |
| Map(t => t+n, Range(1,size)) after two reads | 24 | 1 |
| Only the two numeric results from each view | 1 | 1 |

Sizes 10,000, 1,000,000 and infinity agreed. **Whole views still retain
unrelated inputs.** The one survivor also occurs for the scalar control.
This test measures wrapper reachability, leaving the retaining path,
heap size and reason for the last survivor open. In a separate impure
identity callback probe, construction ran zero callbacks. Reading
positions 1 and 2 ran 10,000 callbacks for size 10,000 and two for each
larger source, on both routes throughout. Neither trial improves that
existing eager work or adds length-dependent work in this probe.

### Can the return repair stand alone?

**Yes, for a subset of CE-5251.** In a fourth tree on 662bd4823 I removed
the call, polynomial, rule and formula changes. Passing the original code
alone left the bare m unresolved. Supply the closing scope when the
existing walk recognizes a library Simplify or Expand in that code,
outside an argument root and without a nearer scope. This takes six
added lines and one deletion in function-utils.ts in the trial. The two
operator names limit the experiment. They would be another maintenance
cost if more such pairs accumulate.

Only two of the 56 observations changed. The local with outer m and
nested block now give `7x`. The separate bare local without outer m
also gives `7x`. Its first arm is already `7*x`. The match above stays
`y+3` immediately and after delay. The 15 stress cases match baseline,
including its failures. The repair leaves 5249, both rule problems in
5251, 5223 and 5221 open.

A separate test illustrates why even this fix has a boundary. Set u and
v to 1 after obtaining the expression. Compare with setting u before
the call and v after it.

```epsil
let m = 1
function g(k,p) { let m = k; If(u>0,Simplify(m*x+p),0) }
g(7,If(v>0,Simplify(m*x),0))
```

Both baseline and narrow give `2x` after delay versus `8x` when u is
known. Replacing the arm with just `Simplify(p)` gives x either way.
The caller's m must survive alongside the local 7. A check for membership
in the original code can fail after rewriting. This pair does not isolate
which rewrite lost that membership. Avoid broadening the guard until
that step is traced. In the same harness the narrow repair brings
`Expand(m*(x+1))` and `Hold(evaluate(Simplify(m*x)))` into agreement
with immediate demand. Plain Hold, nested lambda and Sum controls
stay unchanged.

### Timings

Microseconds per operation, median (minimum–maximum) from eight batches
after three warmup batches per row. One fresh Node process per variant,
precision 21, under the shared lock. The narrow column uses the fourth
tree. The first five operations include boxing. Deferred results are
left undecided. I checked later demand separately for arguments
10, 11, 12, 10. Only the baseline local return failed that check.

| Operation and batch size | Baseline | Local | Early | Narrow |
| --- | --- | --- | --- | --- |
| a+1, 700 | 13 (12–15) | 12.5 (12–14) | 12.5 (12–19) | 12 (11–13) |
| Transfer, 90 | 516.5 (461–576) | 600 (545–810) | 18 (14–23) | 472 (391–613) |
| Return local, 100 | 191.5 (168–213) | 707 (650–808) | 859.5 (745–1091) | 653.5 (604–756) |
| Store twice, 90 | 578 (529–639) | 608 (535–746) | 645.5 (587–746) | 799 (527–951) |
| Recursion depth 4–6, 45 | 19 (16–31) | 16.5 (15–22) | 18.5 (15–24) | 17 (16–37) |
| Shared, 100 | 2 (2–2) | 2 (2–2) | 12 (11–18) | 2 (2–2) |

An initial single-process run interleaved four engines with balanced
batch order but a fixed load order. The first engine had a plain-call
advantage (12–17 versus 15–18 across the others). This did not repeat
in isolated processes. Early's transfer advantage and shared-tree cost
did repeat. The size of the transfer gain warrants profiling repeated
calls and cache hits before attributing it to fewer lookups. The slower
return accompanies actual replacement and refolding in all three trials.
Narrow also takes 171 lookups and 17 calls to `_fn` there. The curves
still drifted during measurement. These are short trials with rounded
batch means, one process per variant and no estimate of variation across
machines or sessions.

### Validation and disposition

Both broad patches passed 1,206 tests each across eight suites on
662bd4823. These covered quotation replacement, CE-1330, formula reads
in called bodies, lazy view scope, assignment of lazy collections,
held functions, assigned polynomial symbols and async block closures.
The independent matching failure survived them all.

I checked the narrow change again with comments, formatting and 18
additional sync/async cases in quotation-replacement.test.ts on
8507a7d9f (including CE-5257). All 1,287 tests in those suites plus
replace-all.test.ts passed. The separate held, shadowing, match and
mixed-return probes agreed with the narrow tree. Native TypeScript
checks and diff whitespace checks passed on all patched trees. No
snapshots changed. Compilation, emissions, the core and full suites,
and long-term recurrence were outside this experiment. No production
or issue changes are part of the comparison.

The timing workloads used these Epsil definitions. Box and evaluate
each call with arguments starting at 10 and increasing by one per
iteration, restarting each batch. For rec cycle through 4, 5, 6. For
the sharing test start with raw z and build twelve raw Add nodes,
each taking the preceding node twice. Box Simplify over that root
on every iteration without demanding it. The temporary trees, patches
and drivers were discarded. Repeating the comparison requires rebuilding
the variants described above.

```epsil
function step(a) { a+1 }
function h(j,e) { e }
function g(k) { h(9,If(u>0,Simplify(k*x),0)) }
function r(k) { let m=k; If(u>0,Simplify(m*x),0) }
function w(k) { let r=If(u>0,Simplify(k*x),0); let s=r; s }
function rec(n: integer) { if n<=0 { 0 } else { 1+rec(n-1) } }
```

**Decision.** Stop the broader migration. The strongest reason to
reconsider is the cheap repeated transfer in the early trial and the
ability to carry a read without changing the spelling needed for a
match. This trial demonstrated only the former on that path. Neither
design retired recovery logic. Review the small return repair separately,
including early refolding, retention of caller names and the mixed case.
Keep rule subjects separate from replacements and from ordinary formula
operands. Reopen a structural trial when it can preserve a match and
remove an existing recovery decision across two boundaries. No language
change is required for this recommendation.

## Design questions for the board

**Proposed scope after the trials, 27 December.** Keep the call rules.
Review the following changes independently. For each, name the first
operation that loses the read, what must survive that operation and who
eventually reads it. Prefer an existing binding or a change to one walk
when that suffices. A change in one row need not fix the other rows.

| Where to intervene | Proposed design and test of its limits |
| --- | --- |
| Wrapped formulas (CE-5221, CE-5223) | Let the formula walk distinguish an untouched quotation from a handled escape. Identify the callable head, coefficient reads and the written variable by position before either substitution walk runs. Compare a wrapped derivative with its bare form, and degree with resultant. A parameter named x must leave the written x intact. Check two calls of the same factory, a shadowed operator and an active escape. |
| Argument transfer and return (CE-5249, CE-5251) | Preserve each read before mixing caller and body syntax. Trace the [mixed return](#can-the-return-repair-stand-alone) before widening the return walk. Keep program reads live, preserve the local 7 and postpone evaluation of the arm. A rule target must still match before an unmatched name reads its value. |
| Held calls (CE-5253) | Trace the first asynchronous demand and compare it with forcing the synchronous result. Give a permitted read the caller's binding at that boundary. Keep the error for a prohibited read of a caller local. Eager binding lost that error. |
| Rule construction (CE-5255) | Preserve the rule creator's free reads and callable heads while leaving the written variable, pattern and match slots intact. Compare a closed replacement with one that needs a wildcard. Evaluating the replacement at construction would run code even on a failed match. |
| A callback that writes (CE-5259) | Keep the creator's writable binding until the callback runs. Supply the matched part separately. Compare a write with a free name that could be captured by the callback. A snapshot can supply a number but cannot identify a destination. Check sequence wildcards and callback arity before introducing a function over the match. |

For changes to shared walks, retain the [paired rule targets](../OPERAND-EVALUATION-MODEL.md#delayed-operands),
the delayed derivative giving 27 and the [quotation and activation controls](#independent-checks-reserved-before-choosing-the-design).
Run the relevant comparisons immediately and after delay on both routes.
Distinguish a pre-existing miss in a different row from a regression.
For example, the named function and renaming problems in CE-5185 and
CE-5301 can be addressed independently under the existing call rules.
