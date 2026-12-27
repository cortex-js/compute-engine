# Mathematical expressions as values

27 December 2026 · Language design and implementation trial

**Implementation status.** The [trial](#implementation-results) adopted
the whole-name input rule for direct replacement and known rule stages.
Both result representations failed the rollback criteria below. The
first implementation of the third approach covers scalar polynomial
factorization and explicit opening. Other result and storage changes
remain proposals.
The examples marked “today” record the baseline before the trial.
The [unbound construction experiment](#unbound-construction-experiment)
tests a third approach on the committed whole-name implementation.

**Rollout boundary.** With `let k=7`, `let p=factor(k+1,k)` and
`let q=factor(p^2-1)`, the interpreter keeps k+1 and k(k+2), then
`evaluate(q)` gives 63. This includes factors reconstructed by spelling.
Passing through the original occurrences alone would miss those factors.
The [scope model](../SCOPING-MODEL.md#mathematical-letters-in-scalar-polynomials)
specifies eligibility. Validation and mapping cost linear time and space
in the arithmetic graph. Opening walks only arithmetic paths. No scope
is allocated per answer, and the ordinary number path needs no walk.
MathJSON round trips lose identity. A new serialization format and
mathematical assumptions remain open.

**Comparison and execution.** Subtracting the result of
`factor(x^6-1,x)` from its expansion written with a program x no longer
cancels. The rewrite application now opens the result before comparing
it. This exposed an independent shortcut in the rewrite compiler, which
erased `evaluate`. The compiler now supplies the lexical values of
explicit variables on demand. The interpreter and rewrite machine both
give 11 after storing `factor(k+1,k)` at k = 7 and changing k to 10.

**Why stop here.** The broad derivative trial failed 197 tests in 16
of 113 suites. A narrower attempt to infer completion from stored numbers
still failed nine tests in three suites, including quotation, derivative
lowering and hold functions. For instance, a loop index can be a number
and still belong to the loop. Neither trial ships. Keep the coordinate's
role through operand preparation before changing how derivatives escape.
For replacement, first separate template requests from surviving program
calls. Using a mathematical scope alone cannot enforce their timing.
Neither consumer needs a change to accept the polynomial as an operand.

**Store the answer, and run a computation only where the program asks
to run it.** A mathematical expression can be a finished answer even
when it contains letters and calls. Reading, returning, indexing or
passing that answer should never look up those letters again. Algebra
can use the answer as an operand. Explicit evaluation interprets its
free names in the lexical context of the request.

Start with `ReplaceAll`, known rule stages and completed derivatives.
Make them use the same representation and ordinary arithmetic before
extending the change. Keep the current engine for executable code.
Do not rebuild the general binder first.

The first acceptance test is [storage followed by algebra](#the-test-a-user-should-be-able-to-apply).
The [operator comparison](#where-the-principle-applies) identifies where
input rules still differ. The [implementation trial](#smallest-implementation-worth-trying)
has a [stop condition](#reversible-plan) even if all examples pass.

This is a new design direction following the
[binding trials](2026-12-26-binding-and-scoping.md#bounded-comparison-on-662bd4823).
Current behavior below is evidence of what the engine does. Compatibility
has zero weight in the choice. The
[operand](../OPERAND-EVALUATION-MODEL.md) and
[scoping](../SCOPING-MODEL.md) contracts remain in force until a language
decision and implementation replace them.

## The test a user should be able to apply

```epsil
let k = 7
let r = replaceAll(k+y, Rule(y,3))
[r, r+1, evaluate(r)]
```

Today this gives `[10,11,10]`. The proposal gives **`[k+3,k+4,10]`**.
After assigning 100 to k, the first two answers stay the same and the
last becomes 103. A function that returns r need not keep a dead k alive.
To put today's 7 into the expression, write
`replaceAll(evaluate(k)+y, Rule(y,3))`. Exact arithmetic gives 10.

There is a second, equally important test.

```epsil
let x = 5
let p = D(x^2,x)
[p, p+1, evaluate(p), D(p,x)]
```

Today this gives `[10,11,10,0]`. Yet `D(x^2,x)+1` directly gives
`2x+1`. Proposed **`[2x,2x+1,10,2]`**. Introducing a variable for a
completed answer in a value position must preserve that answer. Writing
a variable inside a *pattern* or other syntax need not preserve the
pattern formerly written there.

### Four things the engine must keep distinct

| Kind | What a read does | Example and lifetime |
| --- | --- | --- |
| Ordinary value, including a mathematical expression | Return the value. Free mathematical letters have no program binding. | `2x+1` can live beyond any activation. A number already is a value. |
| Quoted source | Keep the written tree and its quotation boundary. | `Hold(x+0)` preserves syntax that algebra can discard. Only its active construction requests run. |
| Pending computation | Resume according to its existing demand contract, using its own lexical reads. | An undecided branch can later choose an arm. A numerical integral can still need a bound. |
| Function, rule or lazy view | Invoke, apply or demand it using the bindings it actually needs. | A captured counter has a destination. An endless map has a producer. Neither is a formula to reopen in the reader's scope. |

These are semantic distinctions. Three already have dedicated facilities.
The proposed addition is a way to recognize a completed mathematical
answer, including a **single symbol**. The same printed `x` can be a
program read, a formal letter or a binder occurrence. The same printed
`f(x)` can be an application in source or mathematical data. Neither
the head, the absence of a value today, purity nor canonical form
establishes which it is.

### Rules for constructing and using an answer

1. **Ordinary code still runs.** With x assigned 5, `let p=x^2` stores
   25. With x unassigned, ordinary mathematical arithmetic can finish
   with the polynomial x². A later assignment does not revise that
   result. Re-executing the source can. Reject uninitialized program
   reads as before. Keep explicitly delayed definitions and program
   dependencies executable.
2. **Decide the operand's job before folding.** For a rewrite target,
   a whole name supplies its stored value once, or its symbol when
   unbound. A compound input supplies the written mathematics, with
   explicit escapes prepared once in source order. Parentheses alone
   have no effect. Match canonical structure. A literal pattern keeps
   its names. Neither the rules nor the presence of a match can change
   how the target is prepared. Use the same preparation for a known
   rule stage. A previous stage supplies its result directly.
3. **Finish the rewrite as data, including a miss.** No final ordinary
   evaluation. Retain first-match order, one pass, wildcard scope and
   capture avoidance. A replacement template supplies mathematical
   structure. A captured part is inserted as data. A matched call does
   not run just because it occurs in the result. Predicates and explicit
   computations are separate demands. An error in an executed request is
   still an error.
4. **Compose values.** In `p+x` with p the derivative above, the ordinary
   read of x gives 5 and the letter inside p stays formal. Combine to
   `2x+5`. In `p+p`, algebra may give `4x`. In `p-p`, zero can be a
   number. The same decisions apply inside a list, a map and a returned
   function. A symbolic part does not turn the other operands into syntax.
5. **Interpret only on explicit demand.** In a value position
   `evaluate(e)` obtains e once. If that value is a formula, open one
   layer in the lexical scope of this request. Protect internal binders.
   Thus `evaluate(D(x^2,x))` gives 10 with x = 5. A formula obtained
   from reading another name during that run is again a value. Do not
   iterate to a fixed point. With no value for x, it stays a symbol.
   No search through the dynamic caller stack. A request inside a
   delayed branch belongs to the branch's lexical scope.
6. **Preserve quotation as a separate operation.** Inside a syntax
   operand, the existing `evaluate(e)` escape asks for the ordinary
   value of e to insert, once. In particular `Hold(evaluate(D(x^2,x)))`
   still holds `2x`. To request numerical substitution before insertion,
   use an ordinary value binding first. `ReleaseHold` removes a quotation
   layer. It does not recursively strip formula boundaries. Keep the
   current rule for escapes under an inner quotation. Test the two
   positions explicitly. An alternative of always opening the result
   also inside quotation would lose this simple way to insert a formula.

The last two rules are the one context distinction I would keep for
`evaluate`. The syntax escape already has an owner. If users need a
single meaning everywhere, give insertion its own spelling before
changing both meanings at once. Nested explicit requests must not be
collapsed if they can open successive layers.

## Where the principle applies

**Use the same rule for results. Choose the input rule by the work
the operator performs.** Applying the whole-name exception indiscriminately
would erase the distinction between a pattern, a formula and a calculation.

| Surface | Proposed reading | Stress case |
| --- | --- | --- |
| Direct replacement and known rule pipe | Same whole-name or compound target. Match first, return data. | With k = 7, `k` supplies 7, while `k+0` can match k after canonicalization. A literal `Rule(k,3)` never changes into `Rule(7,3)`. |
| Arithmetic and ordinary function calls | Evaluate ordinary arguments once. A formula argument is already a value. Operate on it algebraically where supported. | `g(x^2)` passes 25 for x = 5. Passing a stored polynomial whose letter is x supplies the polynomial. |
| Simplify, Expand, Factor | Prefer value-taking transformations on an already computed argument. Return a formula when there is symbolic work left. Keep explicit assumptions separate. | `simplify(D(x^2,x))` must process the derivative. Treating every compound input as syntax could leave the D call inert. `simplify(x+x)` with x = 5 still gives 10. |
| D, Integrate, Limit, Series, Solve | A written coordinate binds. A stored whole formula supplies its body. Ordinary arguments of a formula function still supply values inside the body. Return completed symbolic answers, including solution elements, as values. | `function f(p) { D(2*p,x) } ↵ f(x^2)` needs `4x` with x unassigned. A rule leaving every compound parameter symbolic would give 0. Bounds and points remain computations. |
| Polynomial operations | Preserve written variable positions, including a third operand. Accept a stored formula directly. Return numbers normally and polynomials as values. | Degree of a stored x² stays 2 when x later becomes 4. A local callable coefficient is still a read when the algorithm calls it. |
| Sums, products, loops, numerical sampling | Bind the index, evaluate bounds and run the body on demand. Completed elements may be formulas. | With x = 5, `sum(x,(x,1,x))` is 15. Sampling must actually supply a coordinate, even when the sampled body came from a formula. |
| Lists, records, matrices, lazy views | Preserve each value in storage, selection and transport. Never force elements to classify a container. | A prefix of an endless map must compose a formula with two numbers without reading the rest. A list may also contain a closure or pending work. |
| N, equality, assumptions, units | Approximate numeric parts without resolving free program names. Compare formal structure separately from mathematical equivalence. Keep unit syntax, declared domains and explicit assumptions distinct from assigned values. | `N(ln(2))` computes. `N(p)` for the derivative p need not substitute x. Use `N(evaluate(p))` for that. An assumption used to transform a formula must be valid for that transformation. |
| Hold, IsSame, patterns, declaration and assignment sites | Keep their existing syntax contracts. | `Hold(x+0)` keeps the addition. `IsSame(x,5)` remains false even if x holds 5. A write requires a binding. |

There is a real cost to the whole-name convention. With k = 7 and
`r=Rule(k,3)`, the current pipe gives 7 for `k |> r` and 3 for
`(k+0) |> r`. The proposed direct call agrees. A simplifier must
therefore never decide the input contract *after* removing the zero.
For a lone literal symbol use a syntax splice such as
`replaceAll(ReleaseHold(Hold(k)),r)`. Decide the operand mode before
splicing too. If this distinction proves harder to teach than an
explicit value request, the simpler alternative is uniform syntax for
both pipes and direct calls with explicit insertion of stored expressions.
That alternative also gives up `rewrite(e) = replaceAll(e,r)` as a
straightforward function on expressions.

### Three boundaries that still need a decision

- **Mathematical variables versus program slots.** A formal x in a
  polynomial is available to a mathematical binder for x. It is never a
  lambda parameter or loop counter by accident. In `(x => p+x)(3)` the
  result with p = x² must be x²+3. In `D(p,x)` it is 2x. Keep the
  existing calculus parameter convention for this trial. Investigate
  a separate reduction of that convention only with the `4x` example.
  Make loop coefficients and local parameters needed by calculus
  available during formula preparation, before returning a finished
  expression. Check `[D(k*x^2,x) for k in 1..3]` against `[2x,4x,6x]`.
- **Replacement templates.** Prefer literal free letters and explicit
  insertion in the replacement too. With k initially 2,
  `let r=Rule(q,k+1)`, then k = 9, today's replacement gives 3.
  A purely symbolic template gives k+1, and evaluating it now gives 10.
  For a frozen 2 use an explicitly constructed template at rule creation.
  For a computed replacement at match time keep a separate demand with
  match slots and lexical captures. Decide the spelling and timing
  before migrating executable replacements. Do not run an effect on
  a miss. The first pilot admits literal templates and captures only.
- **Program names in mathematical calls.** A formal f in a returned
  `f(x)` is a mathematical head. A function value explicitly inserted
  into a formula remains a closure. A known library head retains its
  library identity even under user shadowing. An operation that needs
  to call a local helper to compute the answer must do so in its own
  scope. If it cannot yet run, preserve pending work. Erasing that
  helper's binding would change the program.

## Evidence and counterexamples

I ran read-only probes against the source at e5eb68f8b on Windows with
Node 26.13.1 and `tsx/cjs`. HEAD advanced to 69e52984a with no source diff.
The [latest delayed operand examples](../OPERAND-EVALUATION-MODEL.md#delayed-operands)
state the old expectations precisely. In particular, **28 is an answer
the proposal deliberately changes**. For outer x = 9 and parameter x = 5,
`replaceAll(x^2+y,Rule(y,3))` should return x²+3 both immediately and
later. Explicit evaluation inside the function gives 28. Explicit
evaluation outside with x = 9 gives 84. The old accidental 84 on
delayed demand is still wrong under this proposal.

For reproduction use the [earlier probe](2026-12-26-binding-and-scoping.md#repeat-the-probes).
Use a fresh engine per row and route. ↵ separates lines. For a second
cell run the executor again with the same engine. For a second host
evaluation assign the indicated value on the engine and call
`.evaluate()` or `.evaluateAsync()` on the first result. Both routes
agreed on the observations reported here. The proposed column is a
prediction, unless a separate experiment below says otherwise.

| Program or operation | Current observation | Proposed ordinary demand |
| --- | --- | --- |
| `let r=x+3`, next cell `let x=7`, next cell `[r,r+1,evaluate(r)]` | `[10,11,10]` | `[x+3,x+4,10]` unless the host explicitly reruns the first cell |
| `let x=5 ↵ [D(x^2,x),evaluate(D(x^2,x)),D(x^2,x)+1]` | `[2x,2x,2x+1]` | `[2x,10,2x+1]` |
| `let x=5 ↵ let p=D(x^2,x) ↵ replaceAll(p,Rule(x,3))` | 10 | 6 |
| `let x=5 ↵ let p=D(x^2,x) ↵ let q=p+1 ↵ [q,D(q,x),evaluate(q)]` | `[11,0,11]` | `[2x+1,2,11]` |
| `let x=5 ↵ function g(p) { D(2*p,x) } ↵ [g(x^2),g(D(x^3,x))]` | `[0,0]` | `[0,12x]` |
| `let a=3 ↵ let x=5 ↵ [D(a*x^2,x),D(evaluate(a)*x^2,x),integrate(a*x,(x,0,1)),limit(a*x,x,2)]` | `[2ax,6x,a/2,2a]` | Keep all four, including after storage |
| `let p=D(x^2,x) ↵ let a=Map(t=>p+t,Range(1,Infinity))`, next cell `let x=5`, next cell `ListFrom(Take(a,2))` (also probed inside a list) | `[11,12]` | `[2x+1,2x+2]` |
| `solve(x^2-a,x)`, then a = 9 and a second host evaluation | `[√a,−√a]` then `[3,−3]` | Keep the roots on retrieval. Explicit evaluation of the result may produce numbers. |
| `If(u>0,a+1,0)`, then u = 1 and a = 4 | undecided, then 5 | Still 5 on resumption. Freezing all residual trees fails here. |
| `let k=100 ↵ function g(k) { if u>0 { replaceAll(k+y,Rule(y,3)) } else { 0 } } ↵ g(7)`, then u = 1 | 103. Changing the pattern to k gives y+3. | k+3 and y+3. A separate run with `evaluate(k)` in the target and no outer k already gives 10. |

### Three tests reserved before choosing a representation

1. **Same spelling, different roles.** With x = 5, `D(x^2,x)+x` already
   gives `2x+5`. In a child scope with x = 11, directly evaluating the
   previously boxed derivative, evaluating the child of a host Hold
   around it and releasing that Hold each gave **10**. Reboxing its
   MathJSON there gave **22**. For raw x+3 the corresponding reads all
   gave 14, for an already canonical x+3 the first three gave 8.
   A wrapper alone does not remove source bindings. A flag on an
   interned symbol cannot distinguish the two occurrences.
2. **Endless map.** Passing the unwrapped derivative to the actual
   engine's `Map(t => t + …, Range(1,Infinity))` gave 11 and 12.
   Passing the host Hold gave additions containing `Hold(2x)`.
   Neither gives the required ordinary mathematical operands.
3. **An effect in a rewrite.** Declare a host integer operator Bump with
   `pure:false` that increments a counter. A rule replacing x by
   `Bump()` ran it once. Replacing `Bump()` by 42 ran it zero times.
   A miss against `Bump()` ran it once. A Hold around the target kept
   both residual calls inert. A skipped quotation ran no escape.
   The new result must run none of these residual calls during construction
   or retrieval. Explicit evaluation of a retained call runs it once
   per demand. Keep matching predicates separate from this count.

### Small experiment with a value outside the engine

I also tested a deliberately limited representation in memory. This
excerpt runs inside an async function with the earlier probe's imports.
Use the alternate ev definition for the async route. The generator is
a host control for incremental composition. It does not replace the
engine Map test.

```js
const c = new ComputeEngine()
c.assign('x', 5)
c.assign('k', 7)
let ticks = 0
c.declare('Bump', {
  signature: '() -> integer', pure: false,
  evaluate: () => c.number(++ticks)
})
const ev = v => v.evaluate() // also ran with v => v.evaluateAsync()
const seal = v => Object.freeze({ body: v.json })
const open = v => c.box(v.body)
const add = (v, n) => seal(c.box(['Add', v.body, n]))
const rewrite = async (t, l, r) =>
  seal((await ev(c.box(['ReplaceAll', c.hold(t), ['Rule', l, r]]))).op1.canonical)
const d = seal(await ev(c.box(['D', ['Power', 'x', 2], 'x'])))
const m = add(d, (await ev(c.box('x'))).json)
const r = await rewrite(['Add', 'k', 'y'], 'y', 3)
const e = await rewrite('z', 'z', ['Bump'])
function* mapped() { for (let i = 1; ; i++) yield add(d, i) }
const it = mapped()
console.log(r, add(r, 1), m, it.next().value, it.next().value, ticks)
console.log((await ev(open(r))).json, (await ev(open(m))).json,
            (await ev(open(e))).json, ticks)
c.pushScope()
c.declare('x', 'real')
c.assign('x', 11)
console.log((await ev(open(d))).json, (await ev(open(m))).json)
c.popScope()
```

I observed k+3, k+4, 2x+5, 2x+1, 2x+2 and zero ticks. Opening
gave 10, 15, 1 and one tick. The inner reads gave 22 and 27.
This demonstrates a separation of operations on small scalar examples.
The wrapper is shallowly frozen. JSON loses sharing, types, lexical
captures and distinctions between executable and mathematical heads.
Matching under Hold may see different structure. Even ordinary boxing
can consult definitions. **Do not implement the experiment as a
serialization round trip or an engine per value.**

## Where the architecture could get smaller

Follow a derivative or a rewrite result through the following points.

| Current mechanism | Proposed responsibility and removal test |
| --- | --- |
| [core.ts](../../src/compute-engine/library/core.ts) `ruleStageCall`, `ReplaceAll`, `replaceAllSteps` | Replace the pipe's implicit Evaluate around a symbol with shared target preparation. A preceding stage already has a value. Keep `knownRuleStage` for dispatch. Replace the final `yield result` with completion of mathematical data. Preserve provider order, predicates, binder hygiene and the mixed matcher. |
| [prepareQuotation](../../src/compute-engine/boxed-expression/prepare-quotation.ts) and [quotation.ts](../../src/compute-engine/boxed-expression/quotation.ts) `rewriteQuotedOperand`, `parameterPaths`, `parameterReads` | Collect reads only for the whole-name input, active escapes, computed sites and real computations. No read for an ordinary free letter of a compound pattern or target. Retain construction state for Hold and calculus requests. Remove no parameter tracking until binder and nested-request tests prove it redundant. |
| `assignedValue` and [function-utils.ts](../../src/compute-engine/function-utils.ts) `snapshotRunVariables`, `bindingKeyedSubs`, `resultOverRunLocals`, `functionOverScope` | A completed answer stops the automatic closing walk, including under another value. Move the check before searching source nodes or inspecting children. Still close a pending read or callback. Explicit mathematical substitution must still enter the body. |
| `readsUnboundNames`, `writtenVariables`, `TRANSFORMING_OPERATORS`, `functionNodesOf` | Avoid adding rule targets to these recovery paths. Test deleting individual entries as operations migrate. These helpers still handle delayed code. A new list with the same names in a different file counts as no simplification. |
| [replaced-formula.ts](../../src/compute-engine/boxed-expression/replaced-formula.ts) `foldReplacedValue` and `withValueShield` | No second evaluation with ambient values hidden for a completed answer. Retain necessary substitution and algebra while forming it. A deferred integral, bound index or unfinished derivative may still require the current retry. |
| [boxed-symbol.ts](../../src/compute-engine/boxed-expression/boxed-symbol.ts) `_dereferenceMemoized`, `_evaluateAsyncValue`, `_N` and [document preparation](../../src/compute-engine/document-preparation/value-pass.ts) | Short-circuit a completed answer before repeated exact evaluation. Numeric traversal approximates the payload without looking up changed assignments. Remove the corresponding generation and dependency work for that path. Keep memoization for pending values, definitions, numeric precision and other users until measured. |
| `Evaluate` and [boxed-function.ts](../../src/compute-engine/boxed-expression/boxed-function.ts) | Share one operation for explicit interpretation on both routes. Revisit collapsing nested Evaluate and the distinction between request, ordinary read and `.N()`. Reuse existing operand scheduling, cancellation and effects. Do not make every recursive evaluator call an explicit request. |

### Representation choices

| Option | Advantage | Failure or cost |
| --- | --- | --- |
| Repair the current walks | Smallest code change for an isolated missing read. | Cannot deliver stable formula reads by fixing origin alone. The prior narrow trial still returned 2x instead of 8x for the mixed case. |
| Require Hold and ReleaseHold everywhere | Existing explicit syntax and request handling. | The map experiment exposes Hold as an operand. A prebound payload still uses the old x. Additional unwrapping at every operator would be pervasive. |
| Bind every occurrence earlier or store an environment | Appropriate for genuine code, keeps closures lexical. | Retains precisely the bindings a free mathematical letter should lack. The earlier trial rebuilt twelve nodes in a shared graph and removed no walk. |
| Make every unevaluated result inert | One apparent universal rule. | Breaks pending If, unknown callees awaiting dispatch and delayed work. Source and answers still need distinguishing. |
| **Return a distinct mathematical value at completion** | Localizes the decision to the producing operation. Existing consumers can share one algebraic view. | A new representation is worthwhile only if matching, algebra, substitution, types and serialization can use that view without a parallel evaluator. |

**Strongest objection.** The engine already uses the same boxed tree as
code, mathematical input and a result. A new wrapper can multiply special
cases across all arithmetic, predicates, collection access, and the host
API. Even `p+1` can accidentally embed the wrapper or lose it during
flattening. The experiment exposed both hazards. Reject this design
if a common operand path cannot preserve the distinction.

### Smallest implementation worth trying

Use a **distinct immutable result root over a shareable mathematical
body**. Prototype one private representation. Benchmark against an
alternative using dedicated formal atoms in ordinary boxed trees.

- Complete at the producer, while its operand roles and binder sites
  are still known. Identify ordinary reads, coordinates and data
  before losing their distinction. A successful symbolic producer
  explicitly returns an answer. A handler that declines or leaves
  operational work pending keeps its current outcome. Do not infer
  completion from `result === input` or a list of operator names.
- In the first trial accept scalars, exact arithmetic, inert formal
  names and vetted mathematical heads. A formal leaf carries its
  mathematical identity and any required domain, with no lexical
  home, cell or activation. A protected coordinate keeps its binder
  relationship. Keep source and result roots distinct, even for x.
  No mutation of shared children and no global mark on a cached symbol.
  Reject copying a source node wholesale if it pins a scope. Share safe
  subgraphs and rebuild only changed paths. Memoize conversion per
  operation and binder context if needed. A global per-node answer is
  unsound for the same x used as index and bound.
- During ordinary evaluation, return the root itself. For algebra or
  matching, expose the body through one common path. It must be safe
  even if a helper evaluates a child. Reuse existing mathematical
  operations on inert leaves. Preserve the result boundary on rebuild,
  including when selecting one term or returning just a letter.
  `p+q` with q pending must preserve p as data in pending code.
  An internal evaluator that can accidentally execute an unknown
  mathematical head is a failed experiment.
- Compare **formal atoms only** on the same tests. They could remove the
  root if every operation preserves inertness. The hard case is a
  zero-argument application such as Bump with no symbolic leaf. Even
  `Sin(0)` can be data awaiting an explicit request. Atoms alone need
  inert heads or another completion boundary. Prefer them if they
  cover this case with less machinery. Do not ship both.
- On explicit demand resolve just the formal free sites in the
  request's lexical context using the normal binder machinery. No
  rewriting an opaque closure, no implicit assignment, no implicit
  execution of a newly declared function with the same spelling as
  a library head. Apply current type, effect and permission checks.
  If interpreting a residual call could execute arbitrary host code,
  treat the request as potentially effectful. Never infer that an
  unknown call is safe to execute because its storage was pure.

For plain arithmetic with an unassigned name, distinguish a completed
mathematical unknown from a reference waiting for initialization or
a declaration. Trial ordinary source reads **after** explicit producers.
Use the existing declaration and pending-call information. Require
`let r=x+3` with a genuinely free x to keep x+3, while a deferred
function call that cannot yet be dispatched remains pending. If the
engine cannot tell which without guessing, stop at explicit producers
and present the language choice. One alternative is to require a
declaration for pending functions and treat other unknown mathematical
calls as formal. That changes notebook forward references.

### Costs and failure modes

- **Time and sharing.** Numeric reads should add no walk, allocation
  or lookup. Returning a finished formula should be constant time
  independent of its size. One-time conversion can cost a walk over
  distinct changed nodes and binder contexts. Explicit opening can
  require another walk. A small subtree must not cause inspection of
  an entire collection. A root that copies its full payload on every
  addition risks quadratic work in a fold.
- **Retention.** A formula should retain only the mathematical graph.
  Opaque inserted values may legitimately keep state. Measure separately.
  The [earlier view experiment](2026-12-26-binding-and-scoping.md#work-and-retention)
  retained 24 unrelated payloads with 24 views, one with prefixes only.
  This design cannot by itself trim a live callback's activation.
- **Identity and caches.** [BoxedSymbol.isSame](../../src/compute-engine/boxed-expression/boxed-symbol.ts)
  distinguishes bindings. [Terms](../../src/compute-engine/boxed-expression/arithmetic-add.ts)
  uses hashes and identity. Equal formal x from two scopes can combine.
  Never combine it with a program slot before the slot is read. Preserve
  binder hygiene and distinguish domain-dependent assumptions. Keep
  structural comparison separate from mathematical equality. Only
  explicit opening depends on current assignments. Precisions, operator
  definitions and proofs used in algebra still matter. Do not cache a
  reopened result across contexts or cache an effect.
- **Effects.** An inert call written twice and one shared occurrence
  used twice need tests for execution count. Do not combine, cancel,
  duplicate or reorder a possibly effectful call as if it were a pure
  mathematical quantity. Test `0*Bump()` and `Bump()+Bump()` before
  admitting such bodies. The first production subset can exclude them.
  Explicit evaluation must never invoke an unselected arm.
- **API and interchange.** Keep ordinary mathematical printing. Give
  hosts a way to inspect whether an object is source, a finished answer
  or pending. Prefer a distinct explicit host operation to open a
  formula, leaving recursive `.evaluate()` on a finished value inert.
  Keep ordinary MathJSON as structural export. A stored-value round trip
  needs an explicit data import or tagged envelope, including inside
  lists. Reboxing ordinary JSON as program source can run it. Reject
  unrepresentable closures and opaque captures on portable export.
  Do not serialize activation identities. Keep the first trial private.
- **Compilation.** A formal letter cannot quietly become an input
  variable. Lower a numeric calculation only when all openings and
  binders map to known inputs or constants. Otherwise decline. Test
  `evaluate(p)` in two scopes, a shadowed parameter, a vector of
  roots and a symbolic return. A different finite value or shape
  disqualifies the change. No runtime tag checks inside numeric kernels.
- **Concurrency.** Share the preparation and completion steps across
  sync and async. Test interleaved openings with different x, a throwing
  escape, cancellation and a second demand. No global switch to suppress
  evaluation and no dynamic scope installed across an await.

## Expected coverage

The [board questions](2026-12-26-binding-and-scoping.md#design-questions-for-the-board)
describe repairs under the existing contracts. This proposal changes the
answer for rule subjects. It does not license dropping a binding needed
under the current contract. Keep those two sets of expectations separate
in the trial.

| Evidence | Consequence |
| --- | --- |
| Direct versus stored derivative, re-reading a result after assignment, and the explicit final yield in replacement | Demonstrated second evaluation. The new result boundary directly targets it. The host experiment only demonstrates selected outputs. |
| CE-5251 compound rule subject | Removing the automatic final evaluation removes the need to preserve an ordinary read of unmatched x. This changes the question. It leaves explicit escapes, replacement reads, bare m and the mixed return to solve. |
| CE-5249, other CE-5251 arms | `Simplify(m*x+p)` still needs the local m and caller p before it can finish. The proposed value can protect a completed p. It cannot recover m after a rewrite lost it. Require the previous 8x versus 2x pair. |
| CE-5221, CE-5223, CE-5301, CE-5101 | A completed result cannot restore a missed coefficient, a local callable head or an incorrectly captured variable. The proposed boundary may simplify refolding after the real fix. No demonstrated common fix. |
| CE-5255, CE-5259, CE-4951 | Literal replacement data could remove some reads. Actual match-time calls, write destinations and the time when a value is captured are separate. Keep rule predicates and callbacks executable. |
| CE-5253, CE-5177, CE-5181 | A held argument is deferred work. Its first demand, original scope, loop iteration and errors still matter. Making it inert would hide the error or suppress required evaluation. |

### When has the engine actually produced an answer?

Four further probes agreed on both routes. They are useful controls
for the point at which the engine can commit to a mathematical value.

- **CE-4092, composition before choosing a variable.** With
  `let e=n^2+1`, `evaluateAt(e+1,3)` gave 4 in the same program
  and n²+2 in a second cell. Storing `let h=e+1` first and using
  `evaluateAt(h,3)` gave 11. Prefer 11 for a value-taking operation
  that evaluates a polynomial at a point. Compose e+1 before choosing
  the remaining unknown. An explicit lambda can name the coordinate.
  This is an input decision. Stable storage alone cannot settle it.
- **CE-4237, selecting a formula.** With `let g=[1,r^2]` and
  `let d=D(g[2],r)`, `[d,D(g,r)[2],D(evaluate(g[2]),r)]` gave
  `[0,2r,2r]`. The last two demonstrate that a stored element can
  supply the formula. Test taking a whole projection as a value in
  calculus against keeping the explicit escape. Include an index that
  prints or writes and a dynamic accessor. Do not silently generalize
  the exception to matching, where an access can itself be the pattern.
- **CE-4707, unknown shape.** Substituting a 2×2 matrix for Y declared
  `any` after boxing Y/Y and 0/Y or simplifying Y−Y gave scalars
  1, 0 and 0. No value representation can reconstruct a discarded
  shape. Require a valid scalar or shape proof before that fold, or
  keep the operation available for substitution.
- **CE-5331, unresolved membership.** For a nested filter of [1,2,3]
  by x ≤ n with n declared integer, the stored first element stayed
  empty after setting n to 2. Running the source again gave [1,2].
  Under a policy that waits for the predicate, keep the filter pending
  and test a second demand. Treating an empty list as a formula cannot
  recover candidates already dropped.

CE-4809 concerns installing a later function declaration. A decision
about how to store mathematical answers need not change that lookup.

## Reversible plan

1. **Freeze outputs and demands.** Use one clean commit and a fresh
   engine per program and route. Record first tree, second read,
   selected definition, errors and effect counts. Include the two
   opening scopes, map prefix, pending If and stored-rule example.
   Before implementing, reserve an unknown head later declared, a
   two-coordinate binder with a shared child and a rule matching a
   collapsed singleton. Keep a separate column for changed semantics.
2. **Isolate the return decision.** In disposable trees compare the
   current walks, the distinct root and formal atoms. Start with literal
   replacement and a derivative in a restricted test entry point.
   Include a miss, a bare result x, a number and a compound formula.
   Test retrieval, explicit evaluation, `p+1`, `p-p`, `D(p,x)`,
   selection and two calls in reverse order. No new syntax or public
   flag. Roll back by dropping the trial. Reject any variant requiring
   repeated serialization, a second arithmetic engine, or global state.
3. **Unify direct and pipe inputs independently.** Compare four
   combinations of old/new input and old/new result behavior to identify
   which change matters. Pin k, k+0, k+y, explicit insertion, list access,
   prior stage, dynamic rule provider, predicate, wildcard and shadowed
   library controls. Require the existing matching order, no implicit
   effect on a miss and no repeated requests. Isolate changes to
   replacement templates in a later decision.
4. **Cross real boundaries.** Move the same value through assignment,
   a closure, a held argument, a list element, a record and a lazy map.
   Require no reads of a finished payload by scope closing. Check
   delayed versus immediate computation separately. Try polynomial
   results, integration and solver roots before ordinary free arithmetic.
   For each surface remove its redundant walk or branch in the same
   experimental change. Keep an independent revert for each family.
5. **Measure and decide.** Reuse the [earlier workloads](2026-12-26-binding-and-scoping.md#timings)
   under the shared lock in separate processes. Add storage and 1,000
   reads of a shared graph, opening under two assignments, long repeated
   addition and prefix-only demand at 10,000, one million and infinity.
   Count visits, allocations, calls, retained payloads, cache dependencies,
   operator exceptions and deleted branches. Require zero payload visits
   on ordinary retrieval, no work proportional to unconsumed length
   introduced by the change, no new retained unrelated scopes, and no
   repeatable ordinary numeric slowdown outside baseline variation.
   Reject a design that relocates the old lists or cannot retire recovery
   work at both storage and return. If neither variant qualifies, keep
   explicit quotation and local repairs. Do not migrate by inertia.
6. **Seek approval by language decision.** Separate stable results,
   whole-name inputs, template timing, explicit opening and nested
   requests, notebook forward references, and host import/export.
   Publish worked examples for approved choices. Only then replace
   contracts and update user guides. Before integration run quotation,
   rule, held function, derivative, polynomial, lazy view, document and
   compilation tests, typecheck, core and full validation. Report changed
   outputs and declines. Roll back a family on capture, wrong numeric
   results, accidental execution or retention.

## Implementation results

Trials started at `a743d7f58`. The whole-name change is independent of
the result representation. With `let k=7` and `let r=Rule(k,3)`, both a
direct call and a known rule stage match against 7 for k, and against k
for k+0. The choice precedes canonicalization. A literal pattern keeps k.
`replaceAll(ReleaseHold(Hold(k)),r)` gives 3. The machine compiler reads
the operand before matching and drops its former lookup on a miss.

The four combinations below use `Rule(k,3)` for the name and
`Rule(y,3)` for the sum. Results are for direct calls.

| Input | Result | k | k+y |
| --- | --- | --- | --- |
| Written | Evaluated | 3 | 10 |
| Whole name by value | Evaluated (retained) | 7 | 10 |
| Written | Mathematical data (predicted from the separate steps) | 3 | k+3 |
| Whole name by value | Mathematical data | 7 | k+3 |

### Why the result changes were rolled back

- **Formal leaves alone.** An unmatched zero-argument `Bump()` has
  no leaf to protect it. Reading the result ran the call. A separate
  result node prevented this and allowed explicit opening.
- **Completion during storage.** The two opening examples worked, but
  routing the same derivative through `function f() { D(x^2,x) }`
  and storing `f()` produced 10 with x = 5. A list and the expression
  `D(x^2,x)+1` had the same problem. Storage cannot infer completion
  from the outer source operator.
- **Completion in the calculus producer.** Closing the result of D
  before returning fixed the function, list and arithmetic cases.
  It also lost r in the CE-4357 comprehension in
  `ce-4194-locals-in-a-returned-formula.test.ts` (8s instead of 8rs).
  The CE-4761 open list case retained 0W+2x after W acquired a shape.
  Compiling a derivative could also lose the input type. Reconstituting
  source for each mathematical consumer restored a stored integral of
  x² over [0,1] from 0 to 1/3, but requires recognizing the same
  occurrence again.
- **Completion in replacement alone.** With the derivative change
  removed, run the following on the distinct-root prototype.

```epsil
let k=7
let p=replaceAll(k+1, Rule(y,3))
let q=factor(p^2-1)
[q,evaluate(q)]
```

The prototype gave [63,63]. A correct first answer still has k, for
example k(k+2). Expansion and addition preserved k. The factoring
code builds expressions from symbol names and MathJSON in multiple
places. The private distinction does not survive that interface.
Repairing each consumer by inferring the role of k afterwards would
violate the removal criterion. No changes to templates, ordinary
arithmetic, calculus, evaluation, serialization or compiler input
types from these experiments remain.

The optimization application provided another independent check.
`Rule(evaluate(vars[i]), p[i])` in the trial left a symbolic access
in the interpreter while compiled code substituted a number. An
explicit request around p[i], closing that request over its lexical
inputs, and requiring it in the indexed-rule compiler restored
agreement on the coefficient test. That change depends on the
template decision and was rolled back with it.

### Cost and limits of the measurements

Short separate-process samples on the shared machine gave about 11–14
microseconds per numeric step before and 11–13 during the trial.
Opening a stored derivative took about 32–46 microseconds versus 9–11
for the baseline read and evaluation. These operations do different
work. The separate-root rewrite trial recorded zero operand getter
visits on 1,000 ordinary reads. The returned root had no local scope
and its letter had neither a home scope nor a definition. This is a
direct reference check, not a heap retention proof. Demanding two
elements of an effect-counting map called its callback twice at a
million and infinity, and 10,000 times at 10,000 in both the numeric
control and the formula trial. The correctness failures stopped
expansion before a full allocation and retention study.

**Decision.** Keep explicit quotation for inert results. With k = 7,
`replaceAll(Hold(k+y),Rule(y,3))` gives `Hold(k+3)` and releasing it
gives 10. This does not supply ordinary algebra on inert results.
Before another migration, demonstrate a way for mathematical helpers
to build a factor from the original variable and domain, and for a
producer to distinguish a completed coordinate from a pending read.
Require the factoring, local coefficient and open shape controls
before broadening the producer set.

## Unbound construction experiment

27 December 2026, `b3e48e3a0`. Investigation only. The changes below ran
in individual Node processes. They did not change the checkout's engine.

**Use unbound mathematical names. Keep the decision to run code separate.**
A letter in a finished polynomial has a mathematical identity and possibly
a domain. It has no path to a program variable. A binder can introduce a
coordinate. A program read can supply an operand. An explicit request can
interpret a free letter in the requesting scope. None of those operations
requires putting a program binding back on the stored letter.

This solves a real problem with the previous representation. A factor
created from the string `"k"` can have the right identity from birth, even
in an algorithm that never saw the original occurrence. But where a name
resolves and whether a call runs are independent. A library-only scope
still knows how to execute `Random()`.

### Reproduce the decisive comparison

Run this JavaScript with `node --require tsx/cjs` from the repo root.
The experiment makes a sibling of the global scope with the system
library as parent. It uses the same engine, operators and arithmetic.
The private scope here is deliberately just a probe.

```js
const { ComputeEngine } = require('./src/compute-engine')
const { factorExpression } = require('./src/compute-engine/boxed-expression/factor')
const { reduceTransformerOperand } = require('./src/compute-engine/boxed-expression/utils')
const ce = new ComputeEngine()
const system = ce._evalContextStack[0].lexicalScope
const home = { parent: system, bindings: new (system.bindings.constructor)() }
const math = f => ce._inScope(home, f)
ce.assign('k', 7)
const p = math(() => ce.box(['Add', 'k', 1]))
ce.assign('p', p)
for (const a of ['p', ['Add', 'p', 'k'], 'k']) {
  const input = ce.box(['Subtract', ['Power', a, 2], 1])
  const arg = reduceTransformerOperand(input)
  const q = math(() => factorExpression(arg))
  console.log(q.evaluate().toString(), ce.rebind(q).evaluate().toString())
}
```

| Operand a in a²−1 | Stored result on a read | Explicitly rebound |
| --- | --- | --- |
| p | k(k+2) | 63 |
| p+k | (k+7)(k+9) | 224 |
| k | 48 | 48 |

Remove the scope change around `factorExpression` and the first
factorization still prints k(k+2) but reads as 63. Alternating the
two contexts on the same prepared input repeated the difference.
Move the switch out around the whole handler and p itself becomes a
letter, giving (p−1)(p+1). Wrapping an already bound child also fails.
With program x = 5, boxing x+1 first and then constructing twice that
expression in the sibling still gave 12. A scope controls **new**
occurrences.

The useful boundary is after the program has supplied its operands and
before mathematics constructs new variables. This is an existing seam
between [operand preparation](../../src/compute-engine/boxed-expression/utils.ts)
and [factoring](../../src/compute-engine/boxed-expression/factor.ts).
It is not a switch for the duration of a user call.

### Transfer to real programs

I changed the following paths in memory during module loading and
overrode handlers on fresh engines. I ran Epsil in interpret mode through
both `executeEpsil` and `executeEpsilAsync`. Both routes agreed on the
rows below, including the failures.

1. Keep target requests, provider reads and predicate preparation in
   program scope. In `replaceAllSteps` canonicalize the prepared target
   and rule sides and construct the matched result in the sibling.
   Return the result without the final evaluation. Treat the second slot
   of Rule as syntax during scope closing. This last change matters
   independently. Without it the stored template below gave 8 instead
   of k+1. The experiment did not isolate callbacks inside the matcher.
2. Run only the one-argument factoring algorithm in the sibling after
   `reduceTransformerOperand`. The probe bypassed normal error and
   tensor handling. Keep both checks in any implementation.
3. In [rebindEscapingBinderResult](../../src/compute-engine/library/calculus-formulas.ts)
   retain point substitution and the binder walk. For a non-point result
   create the escaping coordinate in the sibling. Also try this for
   coefficients with assigned nonconstant definitions outside an
   activation. Preserve locals and pending declarations. Changing a
   letter's home alone must not trigger the final numerical fold.
4. For ordinary `Evaluate`, obtain the operand then use `ce.rebind` and
   evaluate in the requesting context. Remove the canonical shortcuts
   that erase nested requests and `N(Evaluate(...))`. Keep insertion
   inside quotation separate. This deliberately broad rebind is an
   oracle for scalar examples only.

| Program or control | Observed in the narrow experiment |
| --- | --- |
| `let k=7`, `let p=replaceAll(k+y,Rule(y,3))`, then `k=100` | `[p,p+1,evaluate(p)]` gave [k+3,k+4,103]. |
| `let x=5`, `let p=D(x^3,x)`, `let q=factor(p-3)` | `[p,p+x,q,D(p,x),evaluate(p)]` gave [3x²,3x²+5,3(x−1)(x+1),6x,75]. After x = 10 the derivative still read as 3x² and opened to 300. |
| Same p, `function g(x){evaluate(p)}` | `[g(3),g(2)]` gave [27,12]. `(x=>p+x)(1)` gave 3x²+1. |
| x = 5, `let p=D(x^2,x)` | `[N(p),N(evaluate(p)),evaluate(N(p))]` gave [2x,10,10]. Before removing the shortcut the second element was 2x. |
| x = 5, `let y=replaceAll(x+1,Rule(z,3))`, `let r=replaceAll(y+1,Rule(z,3))` | `[r,evaluate(r),evaluate(evaluate(r))]` gave [y+1,x+2,7]. Collapsing nested requests gave x+2 twice. |
| `let k=2`, `let r=Rule(q,k+1)`, then `k=9` | Replacing q gave k+1 and opening gave 10. |
| `let x=9`, `function g(x){If(u>0,replaceAll(x^2+y,Rule(y,3)),0)}`, `g(5)`, then u = 1 | x²+3 on resumed demand. This changes the CE-5251 expectation. It does not establish general closure correctness. |
| `function f(p){D(2*p,x)}`, `f(x^2)` | 4x. Moving the entire D handler to the sibling gave 0. |
| `function g(x,e){D(x*e,x)}`, `g(3,If(u>0,Simplify(x^2),0))`, then u = 1 | 27. Moving the derivation alone gave 2x·x+9. Rebinding the entire answer left a pending If. |
| `let r=3`, `function h(){D(r^2,r)}`, `[D(k*s^2,s)*h() for r in 1..1,k in 2..2]` | [8rs] (CE-4357). Rebinding the entire answer lost k's value and gave [4krs]. |
| CE-4761 in `collections-and-points.test.ts`, W declared `list<number>`, D of W+x², later W = [5,6] | Returning every coefficient as a letter gave scalar 2x and second derivative 2. Preserving the pending declaration gave [2x,2x] and [2,2]. The scalar-or-list coefficient u also followed 3 and then [3,4] correctly. |

### What remains unsolved

- **Execution.** An unknown program `tick()` survived a miss and two
  explicit demands ran it once each. A system `Random()` ran on ordinary
  reads. A miss on cos(0) yielded 1. With
  `Rule(q,evaluate(bump()))` the miss correctly ran nothing but the hit
  could return the unevaluated request with zero calls. A scope cannot
  identify an executable request in an otherwise inert tree. Process
  requests at their owning template sites, never by scanning the
  substituted result. Keep arbitrary executable residuals out of a first
  scalar implementation. Do not silently fall back to executing them.
- **Facts and identity.** Two k occurrences from the same sibling compared
  equal. Another sibling's k and the program's k each compared unequal.
  A later program declaration of real y left the mathematical y typed
  unknown. With a program assumption z > 0, a previously constructed
  |z| evaluated to z outside the sibling and stayed |z| inside it.
  [inScope](../../src/compute-engine/engine-scope.ts) copies assumptions.
  Assigning z inside the sibling also changed an old z+1. A writable
  scope is unsuitable as a permanent identity. Require a read-only
  mathematical namespace per engine with explicit domain and assumption
  identity. Do not equate a same-spelled program read with that letter.
- **Completion.** In the trial a mutable a = 5 in `D(a*x^2,x)` left
  2ax, a constant a gave 10x, and a local j = 7 gave 14x. The trial
  guessed from definition state. It cannot tell a declared mathematical
  unknown from a program awaiting initialization. Decide this from
  the operand role and declaration at preparation. Preserve shape
  dependencies even when a coefficient cancels. Ordinary forward
  references remain outside this trial.
- **Transport.** A thousand host reads of the stored derivative entered
  the sibling zero times. A lazy map over 1 to infinity supplied z+2 and
  z+3. This does not measure retained heap or establish constant-time
  reads. An async continuation after `await` was already back outside
  `_inScope`. Pass the factory explicitly or re-enter for synchronous
  construction blocks. Never leave a scope pushed across suspension.
- **Opening and compilation.** [rebind](../../src/compute-engine/boxed-expression/box.ts)
  uses a shared MathJSON intermediate. Applied indiscriminately it can
  reinterpret closures and pending work. In a separate host probe with
  x declared real, compiling the sibling's 3x² succeeded and returned 27
  for x = 3 without an explicit opening. Compilation needs a deliberate
  input contract before this representation becomes public. A finite
  numeric answer is wrong when a symbolic return was requested.

### Decision and next gate

Prefer **one mathematical construction path using existing boxed
expressions**. Local repairs to the factoring constructors would help
that algorithm alone. An isolated second engine would separate facts
but require translation at every boundary. Explicit Hold protects
syntax but cannot participate in ordinary algebra. The strongest case
against a shared mathematical namespace is that every consumer must
respect its identity, including assumptions, optimizers and compilation.
The sibling experiment proves those consumers do not all do so today.

First test a read-only factory on prepared scalar polynomials with no
program calls. Make explicit opening substitute formal free sites only.
Keep the ordinary number path unchanged. Compare the factory with
passing the original variables to the same factor constructors. Reject
either design if it needs per-consumer repair after serialization,
loses a coordinate or depends on a program assumption accidentally.
Only after those checks attempt a producer change. Replace the
outward rebind for a completed coordinate at its original escape site,
instead of rebinding twice as this probe did. Retain point substitution,
shape dependencies, predicate environments and pending work. Do not
remove closure machinery on the strength of the scalar results.

One language choice remains especially important. I recommend permitting
exact mathematical reductions such as cos(0) → 1 on finished values,
while requiring explicit demand for any effect or program lookup.
If every surviving call must remain structurally unchanged, even cos(0),
a separate inert call representation or quotation boundary is necessary.
No change to that contract is implied by these measurements.
