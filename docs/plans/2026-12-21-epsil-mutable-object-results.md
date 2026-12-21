# Returning mutable Epsil objects from compiled JavaScript

**Draft for discussion · December 21, 2026 · checked against `0c9dbadf0`**

## Decision

Should JavaScript callers be able to keep using an object created by a
compiled Epsil factory? If so, what should they receive?

I recommend an **explicit, local reference result** for callers that
want to keep working with the object in the same compute engine. Keep
ordinary `compile()` behavior unchanged. Use the existing engine object
at runtime and expose it through the public expression API. Publishing
the concrete `BoxedObject` class as the required result type would
couple callers to more of the implementation than they need.

If the goal is to plot, inspect or transmit the fields, a detached
snapshot is a better fit. That is a different operation with its own
copy and serialization rules. The choice depends on what the caller
intends to do **after** the factory returns.

**Approval needed before implementation.** [Appendix B, ruling
B9](../TYPE_SYSTEM_ROADMAP.md) requires compiled object results to
decline. The [mutable object plan](2026-08-13-mutable-objects-implementation-plan.md#phase-4--compilation-boundary)
applies that rule to every target. The proposed amendment is narrow.

> A local, synchronous JavaScript runner may return one fresh Epsil
> object by reference when explicitly requested and when the compiler
> proves ownership. All other compiled object results still decline.

The [compilation contract](../COMPILATION-MODEL.md) remains unchanged
while this decision is open. No new coverage is counted.

## A heap makes the difference observable

The [data structures application](../../test/epsil/applications/data-structures.epsil)
defines a heap with a mutable array of cells and an integer count.
Consider two calls to `binaryHeap(4)`. A host saves the first heap,
pushes 7 into it and later pops the item. The second heap must stay empty.

| Observation | Live reference | Detached snapshot |
| --- | --- | --- |
| The host reads the initial count | 0 | 0 |
| A helper pushes 7 into the original heap | The saved reference sees count 1 | The saved copy still shows 0 |
| The host passes the result to Epsil `heapPop` | It returns 7 and empties that heap | A copy lacks the original identity and nominal type |
| The host sends data to another engine | Requires an explicit export | Possible with a specified data format |

The snapshot column assumes the caller also kept the original heap.
A snapshot alone cannot perform the push on the original.

**Verified today.** With JIT off and the application's definitions loaded,
the following code works when the interpreter creates the heaps. The
compiled push sees the same object as the interpreted pop. Compiling
the factory itself with fallback disabled currently declines with
`a local object as a compiled result`.

```ts
const call = ce.box(['binaryHeap', 4]);
const a = call.evaluate();
const b = call.evaluate();
const size = (h: Expression) =>
  ce.function('Field', [h, ce.string('n')]).evaluate().re;

const push = ce.function('heapPush', [a, ce.number(7)]);
compile(push, { fallback: false, constantFold: false }).run!({});
// size(a) === 1, size(b) === 0

const item = ce.function('heapPop', [a]).evaluate();
// item.re === 7, size(a) === 0, size(b) === 0
```

The proposed change replaces only the two calls to `evaluate()` that
create the heaps. The push and pop use the existing calling convention.

## Proposed API

**Illustrative syntax, not implemented.** The option requests a specific
result contract. An unsupported result must decline before execution.

```ts
const make = compile(call, {
  to: 'javascript',
  objectResult: 'reference',
  fallback: false,
});
const a = make.run!({});
const b = make.run!({});
if (!isObject(a) || !isObject(b)) throw new Error('Expected heaps');
```

- Give this option a dedicated overload. Initially require
  `fallback: false` so a caller cannot silently receive an interpreter
  conversion. A successful runner returns an `Expression` guaranteed to
  satisfy `isObject()`. A scalar or record result with the option set
  declines. Check the same eligibility in `canCompile()`.
- Keep the default `CompiledValue` union and all existing overloads
  unchanged. Choosing a TypeScript result parameter alone cannot opt in.
  Add a declaration test for each form, including a caller that passes
  options through a variable.
- Use the existing `isObject()` guard and the object's pinned type.
  Consumers can use `Field`, pass the expression to engine functions and
  inspect `typeName`. They should never need `instanceof`, `_slots`,
  `_field`, `_store` or knowledge of the constructor's memory layout.
- The result belongs to the originating engine. Keep it local and
  synchronous. Report `shippable: false` and reject loading stored code,
  worker execution, batch, broadcast and async execution before any
  factory allocation. Leave automatic JIT, standalone program compilation and
  other targets unchanged.

### Why leave the option off by default?

A live result retains access to its engine and can keep its engine and
reachable values alive. It can also carry mutations into later evaluations.
Passing an ordinary JavaScript object back to the compiler does not
provide these semantics. An explicit option makes the lifetime and
authority of the reference visible at the call site. It also avoids
widening the result type for every existing numeric caller.

Under the existing lifetime rule (B12), the host controls how long it
keeps a result. The compiled runner and its caches must never retain a
previous result for reuse. A separate helper deliberately compiled with
that object as a direct argument keeps its reference as it does today.

| Alternative | Benefit | Cost or limitation |
| --- | --- | --- |
| Automatically return `BoxedObject` | Smallest runtime change | Changes default behavior and exposes a concrete class with internal state |
| Explicit engine reference via `Expression` | Preserves identity, aliases and existing helper calls | Keeps the engine alive and requires narrowing for object-specific operations |
| Opaque handle with `get` and `call` | Could restrict access to the engine | Needs a second object API, lifetime rules and a bridge back to expressions |
| Plain JavaScript fields | Convenient for display and export | Requires rules for copying arrays, shared children, cycles, non-finite values and nominal types |
| Keep the boundary closed | No API change | Use the interpreter for creation or consume the object inside a compiled helper |

A type-only export of `BoxedObject` already exists. The question is
whether the compiler should promise that class to callers. Returning
an expression leaves room to change the representation. If callers
must be isolated from the engine, an expression is too powerful.
Choose a snapshot or a restricted handle for that use case. The
existing export rules (B5) already provide a starting point for a
snapshot. Reloading a serialized object yields a record and cannot
restore the original mutable identity.

## What can safely leave the compiled call?

Start with a direct call of a named factory that returns one fresh,
present, non-generic object. Permit the factory to initialize it in a
loop or through helpers that mutate its fields. The returned identity
must still be the one allocated in that invocation.

1. **Prove the source.** Follow the single entry result to its factory
   and the factory's final value back to one `obj.new` allocation.
   A local alias is fine if it is the same IR value. Counting allocation
   sites alone cannot prove which value reaches the output.
2. **Prove ownership.** Initially allow scalar numeric fields and fresh
   arrays with supported numeric cells. Require each mutable field to
   originate in that call, including replacements. Decline captures of
   mutable state, borrowed arrays, external object references and stores
   that could publish the object elsewhere. A helper with an unknown
   escape or write effect prevents the proof.
3. **Limit the exit.** Keep the existing checks for an object returned
   through a branch, collection, record, child field, host callback or
   assignment to an engine binding. Decline optional results, recursive
   factories and unproved layouts. A successful path has one object
   result and no other exported reference.
4. **Preserve allocation and stores.** Check before optimization and
   verify the surviving allocation after passes. Repeated calls must
   allocate independent objects and storage. Never hoist an allocation
   into the compiled runner's initialization. Preserve store order,
   failure behavior, dependency invalidation and nominal type identity.
5. **Return the object directly.** The JavaScript runtime already
   constructs the object with the engine's pinned declaration. Avoid
   reconstructing it from its fields or serializing it through MathJSON.
   A caller can explicitly export a snapshot under the existing
   serialization rules.

A factory returning a caller-owned object is a useful negative test.
Even a function that allocates a temporary heap and then returns its
input must decline. A fresh wrapper around a borrowed array also fails
the ownership test.

## Evidence and rollout

The [application census](../epsil/application-census-2026-12-18.md#integrated-comparison-through-bd1e87fd2-december-21)
found seven factories across two programs. An isolated experiment
observed fresh outer identities on two runs and matching type names and
stored field values on sample inputs. It did not establish exclusive
ownership of every nested value, typed execution or safe optimization.

| Candidates | What to prove |
| --- | --- |
| `binaryHeap`, `deque`, `minHeap`, `disjointSets` | Each result owns its arrays. Mutating one result leaves the next call independent. |
| `heapify`, `segmentTree` | Initialization stores survive optimization. Changing the input list later cannot change the result. |
| `lruCache` | The factory also creates a dictionary. Keep it outside the first version until the dictionary has its own ownership proof. |

The first version therefore has **at most six candidates**. A candidate
can still decline. An opt-in result does not reduce the default decline
count. Publish the two measurements separately.

### Implementation and acceptance criteria

- Add the overload and option validation in
  [compile-expression.ts](../../src/compute-engine/compilation/compile-expression.ts)
  and [types.ts](../../src/compute-engine/compilation/types.ts). Pass the
  explicit request through the JavaScript adapter. Check that no other
  invocation path can implicitly enable it.
- Extend [the object usage check](../../src/compute-engine/compilation/ir/lower-objects.ts)
  only for the proved result. Audit [object construction](../../src/compute-engine/compilation/ir/print-js.ts)
  and [runner creation](../../src/compute-engine/compilation/ir/adapter.ts)
  for identity, mode restrictions and engine lifetime.
- Run the heap sequence above with both factories compiled. Test
  mutation in both directions between interpreted and compiled helpers,
  duplicate aliases, two independent factories, repeated calls, type
  redefinition, foreign engines and attempts to serialize or transfer
  the result. Compare behavior through public operations. Equal JSON
  alone cannot establish identity.
- Replay every original factory invocation against an independent
  interpreter instance with folding on and off. Compare fields and
  subsequent mutation traces. Count typed gains only after running
  the typed wrapper with no fallback or free symbols. Rerun the default
  26-program census and require unchanged default behavior.
- If approved, amend B9 and update the compilation model, the public
  compile guide and the mutable-object plan together. If the proof cannot
  distinguish a fresh array from a borrowed one, retain the decline.

## Decision requested

Is the intended host operation **continue using the same Epsil object**
or **consume a detached value**? For the heap and related factories I
recommend the live, opt-in expression result. For data export I would
keep factory results closed and design an explicit snapshot operation
around the existing serialization contract.
