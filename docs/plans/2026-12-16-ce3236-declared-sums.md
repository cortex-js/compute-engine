# CE-3236. Declared sums and constructor patterns in compiled JavaScript

**Approved 2026-12-16 with flattened fields.** A host passes and receives
the representation that compiled functions use. A host can pass one result straight to another function of the
same declared type, even for a list of trees. No conversion walks the tree.

## What a host sees

```epsil
type shape = circle(r: real) | square(s: real)
function f(x: shape) -> real {
  match x { circle(r) => 3 * r^2; square(s) => s^2 }
}
```

For a compiled function literal taking a shape, the calls are
`run({ _tag: "circle", r: 2 })` and
`run({ _tag: "square", s: 2 })`. They give 12 and 4 respectively.
The two variants have identical payloads. A branch that returns either
constructor must preserve which one it chose.

Retain the erasure policy of [the type system](../TYPE-SYSTEM.md#protocols-sums-and-objects) and
[the August design, B1](2026-08-12-sum-type-sugar-and-compilation.md).
Replace B1’s operand array with direct properties and extend B2 for explicit JavaScript compilation only. Use one layout for
the whole declaration, including a call that sees only one constructor.

| Declaration | JavaScript value | Reason |
| --- | --- | --- |
| `shape` above | `{ _tag: "circle", r: 2 }` | Both payloads are tuples, even with one named field |
| `window` in signal-processing | `{ _tag: "hann" }` or `{ _tag: "kaiser", beta: 2 }` | Several constructors have zero fields, so every variant carries a tag |
| `avl<integer>` in data-structures | `null` or `[2, null, null, 1]` | A leaf and a node can be told apart directly |

Use the exact constructor name as `_tag`. A nullary variant has only this
property. Reserve all declared field names except `_tag`. Each positional
field and any field named `_tag` takes `_i` for its zero-based position i,
prepending underscores until the key is free. Use computed property names
so even `__proto__` defines an own data property. Emit fields in operand
order. Thus a tagged `some(real)` becomes `{ _tag: "some", _0: 4 }`.
Flattening saves an allocation and gives hosts named access. When tags erase, use `null` for a
nullary constructor, the operand itself for a value payload and an array
for a tuple. Read the raw declaration for arity. A unary value that aliases
a tuple still has one operand. A list of shapes is an ordinary array of
these values. Locals, arguments, record fields and returns use the same
layout. Treat all these values as immutable. Inputs are finite, may share
children and must satisfy their declared types. A host needs the declaration
to decode a result. Adding a variant can change the layout, so recompile
both producers and consumers and rebuild saved values after such a change.

A uniform tagged layout would make schema changes easier for hosts but
allocate a wrapper for every AVL node and leaf. Converting at the boundary
instead would charge a traversal even for `height`, which reads one field.
Keeping the August restriction on results would rule out returning a
rotated tree of tagged nodes or a list of mixed instructions. Specializing
each call on a known constructor alone would miss typed inputs and lists.

## Lowering and verification

1. **Identify the declaration.** In `compilation/ir/lower.ts`, recognize a
   minted constructor before the general user-definition refusal. Check
   the resolved operator binding and the variant declaration together.
   Use `sumVariantInfo` and `variantOfSum` in `sum-representation.ts` to
   establish current membership. A spelling, an orphaned declaration, a
   shadowing function or a hand-written union cannot establish it. For
   typed inputs retain the alias before expansion, or prove exact membership
   of the complete family from the resolved references. Never infer a
   family from a subset of unrelated types. Keep the exclusions in
   `lower-records.ts` so a constructor cannot lose its identity there.
2. **Give each family a finite description.** Intern by the owner's scoped
   registry key and concrete type arguments. Register a placeholder before
   visiting fields. A recursive field refers back to that entry, including
   through `list<node>` in the Monkey syntax tree. Resolve generic fields
   by substitution, preserving the declaration's layout policy. Decline
   unresolved parameters, growing instantiations, or fields without a
   supported JavaScript representation. A closed `leaf()` may need its
   expected type from the enclosing node. Preserve the distinction between
   a present erased leaf and absence throughout indexing and discharge.
3. **Carry the identity in the IR.** Add a declared-variant lane in
   `ir.ts` with a family reference and a set of possible constructors.
   Shape `[]` holds one value and `[n]` holds a list. Follow the
   [held lane](../../src/compute-engine/compilation/ir/README.md#immutable-recursive-values)
   for identity and length. Leave `sumOf()` for structural unions. Two
   array arms of `shape` would collapse there. Join constructor sets only
   within one instantiation, check subset inclusion at calls and loop
   edges, and include the family in specialization and optimization keys.
   A declared function result supplies the recursive call's invariant.
   Apply existing call recursion limits. Representing a recursive value
   alone requires no recursive function or traversal.
4. **Construct and inspect.** Lower operands once in source order. Verify
   arity, presence and each field's type, including integer evidence and
   list dimensions. Reuse the existing field proofs. Emit construction,
   a variant test and a field projection in `print-js.ts`. For erased
   variants the test uses the proven representation bucket. Require the
   emitted representation to agree with that bucket across all variants.
   For tagged values compare `_tag`. Read the assigned property, an array element or
   the value itself according to layout. Verify that the same subject is
   narrowed to that constructor on every path reaching a projection.
   Keep projections inside the tested branch through optimization. Restore
   a dynamic list length from the selected field only there.
5. **Match in order.** Extend `lower-match.ts`. Bind the subject once.
   Test the outer constructor before its children, left to right. Bind
   captures in a case-local scope, then evaluate the existing pure boolean
   guard once. A failed inner test or guard proceeds to the next case with
   the original subject and scope. In `rotateRight`, a root node with a
   leaf on the left must reach `_ => t`. Share the continuation for failed
   tests so nested patterns do not duplicate the remaining cases. Reuse
   existing literal and wildcard handling. Decline unsupported patterns,
   effectful guards or incompatible body joins. Require a catch-all or
   proof of coverage of all possible variants. Only unconditional cases
   remove variants from the uncovered set. A guarded or refutable nested
   pattern alone cannot justify omitting the final test.
6. **Constrain the boundary.** Admit positional and named inputs in
   `adapter.ts`. Keep variant arrays out of numeric broadcasting, batch
   execution and vector conversion, including in stored runners. Preserve
   the declared layout in the stored plan or decline storage. Do no deep
   input validation. Do not interpret an arbitrary record with a `_tag`
   field as a variant. Keep implicit JIT paths that would have to rebox
   such results on the interpreter until they can recover the declaration.
   Decline unsupported consumers such as structural equality, arithmetic
   on an unnarrowed sum and dynamic protocol dispatch. Reject this lane
   before printing GLSL, interval JavaScript or bigint code, even when
   a particular constructor could erase. Leave ordinary unions unchanged.

## Delivery and measurement

On `1030125a8`, with automatic compilation off and fallback disabled, I
probed the example above and extracted the declarations and functions at
`signal-processing.epsil` lines 211–221 and `data-structures.epsil` lines
216–218. Each closed call declined at its constructor. The typed wrappers
declined at their input. These are interpreter controls for the implementation.

| Function | First operand and result | Second operand and result | Wrapper parameter |
| --- | --- | --- | --- |
| `f` | `circle(2)` → 12 | `square(2)` → 4 | `shape` |
| `cosineTerms` | `hann()` → [½, ½] | `kaiser(2)` → [] | `window` |
| `height` | `leaf()` → 0 | `node(2, leaf(), leaf(), 1)` → 1 | explicit `avl<integer>` |

The last wrapper deliberately supplies a type for an unannotated parameter.
Keep it separate from the benchmark's inferred wrapper.

- First implement the shape and window cases through `run()`, including
  a function returning either shape, a local, a list with both variants,
  a mixed list read and an exhaustive match without a wildcard. Pass a
  result to a separately compiled consumer. Test an ordinary record with
  identical keys, shadowing, redeclaration and unsupported targets.
- Then exercise `height`, `rotateRight`, guarded `rebalance` and a Monkey
  `program` containing multiple node kinds. Test successful and failing
  nested matches, a pure guard whose operand would be invalid on a different variant, one evaluation
  of the subject, a leaf at a valid index and an absent element. Check
  both optimization settings and the IR verifier. Include negative tests
  for cross-family joins, wrong projections and incomplete coverage.
  Compare values by decoding with the expected declaration, recursively
  checking constructor identities and fields against the interpreter.
- For each stage run `npx tsx benchmarks/epsil-applications.mts --no-timing
  --json <file>` under the box lock before and after, on the same programs.
  Pair by program and function. Replay identical operands when the slowest
  call changes. Report new successes, regressions, unchecked results,
  mismatches and remaining first declines separately for closed and typed
  calls. Show the original self-time share of verified gains and time the
  successful calls separately. Require zero new wrong values or shapes.
  Update the compilation model, IR guide and public compile guide with
  the supported boundary and tested examples.

The [initial count](../epsil/compile-benchmark-2026-12-15.md) of 107 of
735 includes other program types. The [follow-up](../epsil/compile-declines-2026-12-15.md#how-to-read-the-evidence)
kept four additional functions and found 96 first declines on variant
constructors, accounting for 15,775.80 ms of 109,497.18 ms of interpreter
self time. Only a paired run can establish the gain. For example, Monkey's
`evalNode` still needs a mutable environment object. Count a gain only
when the whole call compiles and its value checks out.
