# Should an edit change code that the user has already run?

27 December 2026 · Proposed change for approval. The [current
rules](../SCOPING-MODEL.md#callable-resolution) still apply.

**Give a declaration a fresh binding. Use assignment for a live update.**
Today a new declaration can change both the answer and the inferred type
or effects of an earlier function. This makes editing convenient. The
[previous investigation](2026-12-26-notebook-redeclaration.md) recommended
keeping that convenience because replay can repeat effects. A trial with
explicit assignment provides a third choice. A notebook can keep an input
live without replaying anything, and a declaration that changes the input's
contract can leave earlier results reproducible.

## Proposed rules

1. In a later Epsil program in the same session, a top-level `let`, `const`
   or function declaration introduces a new binding. A newly boxed use
   sees the new binding. Existing functions, callbacks and boxed uses
   retain the binding they saw, including its type and effects. Preserve
   existing initializer order, hoisting, forward references within a program,
   and rollback on a refused declaration. Leave names that were unresolved,
   host declarations, imports, type and protocol rules outside this change.
2. Assignment updates the current writable binding under its existing
   contract. Thus `f = k` changes what earlier callers of that binding call.
   A saved function value retains its body. A call in that body still reads
   the binding it captured, so assignment can change a recursive call.
   Redeclaration cannot. Prefer `let f: (real) pure -> real = x => x + 1`
   for an intentionally live, pure callback. A broad `function` slot still
   needs conservative effect and result checks after writes.
3. A function declaration in a later program starts a fresh family.
   Combine clauses and paired signatures within one program. A notebook
   cell can define several overloads together. No clauses carry over
   from another cell, regardless of whether the old name held a function,
   a literal or an alias such as `let f = k`. Self calls resolve within
   the new family. Earlier callers and their recursive calls keep the old
   binding. This avoids copying old clauses, rebinding their recursive
   references and deciding which prior signatures an edit meant to delete.
4. The host may mark dependent cells stale and offer an explicit rerun.
   Never automatically replay statements, initializers or effects. Fixed
   bindings do not require a host dependency graph. Users wanting fresh
   declarations can rerun the relevant definitions in order. Users wanting
   the same input to change can assign to it. A saved list follows the
   collection rules for actual writes. A redeclaration alone should never
   force a list to be consumed. Explicitly opening mathematical letters
   still uses the requested evaluation environment.

## Experiment

I ran separate `executeEpsil` calls on fresh engines, interpretation with
JIT off and the default precision. The shared checkout moved from
`618c904ee` to `7b0f61dd8` during the probes and included other sessions'
edits. The fixed column uses `ce.pushScope()` immediately before the edit.
This exercises real lexical shadowing in memory. It models how earlier
references behave, without implementing a session or copying overloads.
It would be wasteful to keep a whole parent scope for every edit.

```epsil
// Cell 1
function f(x: real) { x + 1 }
// Cell 2
function g(u: real) { f(u) }
let h = f
let ys = [f(i) for i in 1..3]
let a = map(f, 1..oo)
let b = map(x => f(x), 1..oo)
print(g(1))
// Cell 3
let f = (x: real) => x + 100
// Cell 4
[f(1),g(1),h(1),ys,first(a),first(b)]
```

| Edit policy | Result | Printed lines |
| --- | --- | --- |
| Current declaration | [101,101,2,[2,3,4],2,101] | 2 |
| Fixed trial | [101,2,2,[2,3,4],2,2] | 2 |
| Replace cell 3 with assignment | [101,101,2,[2,3,4],2,101] | 2 |
| Current declaration then replay cell 2 | [101,101,101,[101,102,103],101,101] | 2 and 101 |

For the first two definitions alone, I also compiled `g(t)` and
`g(t)+f(t)` after the edit, targeting JavaScript with fallback disabled
and a declared real input at 1. Live calls gave 101 and 202. Fixed calls
gave 2 and 103. An explicitly typed pure slot in place of the original
function, followed by assignment, gave 101 and 202. Assigning a random
callback to that slot failed with `assignment-type-mismatch` and left
`g(1)` at 101.

Additional observations from separate runs:

- Replacing `f` by a typed function adding `Random()` gave 1.0625 for
  `g(1)` with one draw, despite the caller reporting pure. Assignment
  to the original named function showed the same mismatch. The fixed
  trial gave 2, pure, with zero draws. This is why assignment still needs
  a check even if redeclaration becomes cheaper.
- Saving recursive factorial as `h`, then declaring `fact` to return 10,
  gave `h(3) = 30` today and 6 in the trial. Assignment gave 30.
- For `let x = 3` and `function g() { let a = x; a }`, a later
  `let x = [1,2]` changed `g()` to [1,2] today and left it 3 in the trial.
  An assignment of that list failed the original number contract.
- With `k = 7` and `p = factor(k+1,k)`, redeclaring `k` as 10 gave
  `[p,evaluate(p)] = [k + 1,11]` in both cases.
- Adding a string overload to the real function gave `[2,"a",2]` for
  `[f(1),f("a"),g(1)]` today. The child scope lost the first call with a
  type error. This is the proposed result when the later cell defines
  only the string clause. To accept both inputs, put both clauses in that
  cell. Inheriting clauses would allow incremental extension but would
  make the meaning of a definition depend on prior edits to other cells.

## Cost and alternatives

I wrapped each generated caller's `_followEffectsOfLiteral` and
`_rederiveLambdaResult` and counted `type-write` events on the engine
during cell 3. The chain starts with `g0(x: real)` calling `f(x)` and each
following function calls its predecessor. Counts include checking and
execution. A control introduced `fNext` in the original scope.

| Callers | Live declaration, effects / results / writes | Fixed or fNext | Assignment |
| ---: | --- | --- | --- |
| 1 | 2 / 2 / 4 | 0 / 0 / 2 | 0 / 0 / 0 |
| 8 | 16 / 16 / 18 | 0 / 0 / 2 | 0 / 0 / 0 |
| 32 | 64 / 64 / 66 | 0 / 0 / 2 | 0 / 0 / 0 |

These are method counts on a shared machine. Wall time, retained heap
and net deletions remain unmeasured. Old callers can retain old definitions.
Check memory under repeated edits, especially overload families and closures.

- **Local repairs** can fix alias conversion and a missed effect refresh
  individually. They retain the need to discover and retype earlier readers.
- **Preserve live behavior structurally** by having every installation
  notify the same reader index about changed types, defaults and effects.
  This is the fallback if users require editing declarations to update
  existing callers. Keeping that index consistent across trial scopes,
  failures, recursive groups and changes through aliases is the ongoing cost.
- **Fixed bindings** could retire most of
  [redeclaration.ts](../../src/compute-engine/library/redeclaration.ts)
  (310 lines), the 70 lines starting at `refreshInferredLocals` in
  [local-contract.ts](../../src/compute-engine/library/local-contract.ts),
  and much of [replaced-callees.ts](../../src/compute-engine/compilation/replaced-callees.ts)
  (212 lines). The 592 lines are an inspection budget. Keep the shared
  literal lookup, initial type derivation, assignment invalidation and
  rollback. Audit `noteReplacedFunction`, `currentDefinition`, their
  boxed readers, `withCurrentCallees`, IR lowering, `listCollectionsBeforeClause`
  and [clause installation](../../src/compute-engine/multi-clause.ts).
  Reject a prototype that merely moves equivalent machinery into version
  resolution or silently calls a newer function during compilation.

## Approval and subsequent verification

At least 27 test cases encode different expected behavior by inspection.
In [CE-4249](../../test/compute-engine/compilation/binding/ce-4249-function-declared-again.test.ts)
the first two witnesses and eight variants expect the new function.
In [CE-4225](../../test/compute-engine/compilation/binding/ce-4225-variable-declared-again.test.ts)
the first witness, nine redeclaration variants and seven body variants do
too. Preserve the assignment control. These are predicted changes, not a run.
Check new and precompiled artifacts separately, including mixed versions,
async reads, host references, same-program initialization, saved recursion,
mutual recursion, imports, uninitialized signatures and refused declarations.

Of 14 redeclaration issues in the checkout, 13 were open and CE-4809 was
under investigation. No disposition follows automatically.

- Revisit CE-3603, CE-3661, CE-3673, CE-3675 and CE-4073 against the old
  result contract. In the combined-cell CE-3661 example the trial gave
  `g(1) = 2` and kept the string slot at `"b"` with a valid type diagnostic.
  Today the same diagnostic accompanies a successful write of `"a"`.
- Retest CE-4251 for completion of the new program even with an old
  caller. CE-4253 gave 8 today with replacement and use together, 9 under
  shadowing and 8 after assignment. Preserve the named argument checks.
- For CE-4809, `let f=k` followed by a new typed function gave an invalid
  clause and [7,7,7] today. The fixed trial gave [101,2,7]. Assignment
  of `k` first should instead leave the old caller at 7. This would
  supersede the earlier proposal to copy an alias's clauses.
- Keep CE-4549 for assignment coverage. CE-2457, CE-3315, CE-4341,
  CE-4343 and CE-4695 also concern inference, initial cycles, contracts
  or host updates that survive this choice.

Document the decision once in [Scoping](../SCOPING-MODEL.md#program-bindings)
and align its callable resolution, import and lazy view sections. Record
assignment and overload invariants in [Types](../TYPE-SYSTEM.md#initialization-defined-program-and-block-contracts)
and [Effects](../EFFECTS-MODEL.md). Align [Compilation](../COMPILATION-MODEL.md#the-scope-a-compilation-reads)
including its CE-4225 example. Update the public Epsil pages for
[declarations](../../src/epsil/docs/declarations.md#scoping),
[clauses](../../src/epsil/docs/control-flow.md) and
[session evaluation](../../src/epsil/docs/evaluation.md). Keep the host's
stale-reference contract distinct. The notebook UI owns rerun prompts.
