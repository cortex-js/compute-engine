# Epsil machine compiler review after Phase I

Reviewed the standalone compiler at bb42efb7f. This is a design review.
The [Phase I measurements](machine-phase-i-2026-12-21.md) remain the
execution baseline. The probes below exercise the expression compiler
separately from the standalone program path.

## Decision

Keep lexical JavaScript for structured control, mutable storage, calls
and host interactions. Keep the shared numerical IR for computation.
Finish deciding what each operation means before emitting JavaScript.
The next increment should change no numerical results. A later experiment
can then select BigInt for bounded integer computations without changing
the precision policy for the rest of the program.

## Where decisions are made today

| Question | Current owners | Consequence |
| --- | --- | --- |
| Which operation runs? | `machine-plan.ts` checks bindings and signatures. `machine-program.ts` resolves globals, runtime members, random draws and special forms. | The emitter calls `plan.service()`, which allocates slots and mutates required kernels and call metadata. The host planning pass runs before those calls have been recorded. |
| Is a kernel safe? | `machine-slices.ts`, `machine-formulas.ts`, `machine-integrals.ts` and `machine-solver.ts` check different subsets of the source. | Each needs some of the same information about lexical identity, captures, domains and effects. A rule replacement may be lazy. A solver may sample its callback repeatedly. Those use-specific obligations differ. |
| Which arithmetic implements it? | `machine-program.ts` recognizes products inside Mod and rotations. `machine-runtime.ts` chooses between Math.imul and ordinary arithmetic. `machine-math.ts` prepares scalar IR kernels. | Once either the literal or an earlier operation is rounded, a wider implementation at the final consumer cannot recover lost bits. |
| What may cross a boundary? | `machine-host.ts`, the emitter and the individual services check observations, values and failures. | A valid internal result may have no supported host representation. The host must be able to decline before entry. |

The verification pass already has source occurrences, checked expressions,
binding identities and write information. Retain these. A second optimizer
or a new untyped expression tree would duplicate the shared IR and risk
losing the correspondence to the checked source.

## First increment with unchanged behavior

1. Describe a service once. Record supported signatures, scalar or
   whole-collection arguments, broadcast axes, result shape, effect and
   failure behavior, required kernels and runtime lifetime. Keep the
   activation's random stack separate from immutable linked services.
   Represent unsupported and unknown cases explicitly.
2. Resolve each call by source occurrence and binding. Preserve operand
   evaluation order, lazy arguments and source sites. Mark whether the
   occurrence is consumed by a prepared kernel, an ordinary service, or
   structured control. Only retained runtime calls need linked slots.
   Plan the complete set of dependencies before printing. Split host
   eligibility from final instrumentation so unsupported code can still
   decline cheaply.
3. Make the emitter consume a read-only plan. It should have no API for
   registering new services. Test that repeated emission leaves the plan
   unchanged and that every referenced slot is linked. Preserve the
   existing no-retry rule after entry.
4. Start with Quantile and NIntegrate. Quantile consumes the data as
   one sample but broadcasts over probabilities. NIntegrate can sample
   its integrand repeatedly, so an ordinary eager scalar call contract
   would be insufficient. Then move the existing word-product reduction
   decision into planning, preserving its current semantics.

Share queries for the identity of a binding, whether it can change,
known scalar or aggregate shape, real versus integer domain, known range,
and whether a read can move or repeat. Keep proofs specific to the use
site. In particular, an integer type gives no width bound, rational
provenance gives no storage guarantee, and a pure expression may read
a mutable capture. Erase these facts after choosing code and storage.

## A bounded integer experiment

The probability application's constants reach MathJSON intact. For
example, the hexadecimal increment parses as decimal digits
`11400714819323198485`. Both the general emitter and the scalar slice
reader use `machineValue` for numeric literals. Select an integer
representation before that conversion. Do not reconstruct source integers
by converting an already rounded double to BigInt.

I compiled the generator's arithmetic as five separate expressions with
`mode: 'bigint'`, `fallback: false`, `constantFold: false`, a declared
integer input and JIT off. The stages were the counter update, each of
the two multiply-and-reduce rounds, final xor-shift, and the stream-seed
reduction. A direct unsigned 64-bit implementation using BigInt.asUintN
provided an independent check. The five published words for seed 1234567
matched. All 22 distinct stream seeds in the application matched the
independent words and gave 22 distinct reduced states. All 22 words lost
bits when converted to Number.

| Where rounding occurs for seed 2026 | Initial Park–Miller state |
| --- | ---: |
| Existing standalone binary64 path | 1 |
| After the final xor-shift, before the caller's remainder | 386673 |
| After the caller's remainder and increment | 385940 |

This establishes kernel feasibility. It does not establish a new
whole-program check count, automatic selection or performance.

### Selection rule

- Start from an operation that observes integer bits, such as a remainder
  or a shift. Trace its integer operands back to their definitions and
  forward through all uses. A large literal alone is insufficient.
- Keep the current number path when bounds prove it exact, including
  the existing low-word optimization where applicable. For a bounded
  computation that can lose bits, admit the wider path only if every
  operation, write and boundary is accounted for. Keep original literal
  digits, prove exact inputs and bound intermediate widths and shift counts.
  Limit the pilot to nonnegative operands with positive constant moduli.
- Use the existing BigInt IR for supported arithmetic. Preserve the
  original positions of writes and effects. For the generator, the
  counter update must happen exactly once per call. The stored state,
  both mixing rounds and the returned word must retain all 64 bits.
  A product of two unsigned 64-bit words can need 128 bits. Truncate only
  at a reduction the source actually specifies.
- Prove the representation of every read and write of a private field,
  including construction and aliases. Require known callees and compatible
  uses of the result. The caller's remainder modulo 2147483646 and
  subsequent increment give a safe conversion point. The later Park–Miller
  product is below 2⁴⁶ and can stay on the number path.
- There is a second consumer. The application compares the five full
  output words with a list of large decimal literals. That comparison
  must retain exact values on both sides. Two equally rounded lists
  would be a false positive. Preserve ordinary binary64 behavior for
  unrelated calculations and decimal inputs. Do not let internal BigInts
  escape through the current scalar host contract.
- If a proof fails, refuse the optimization under the existing machine
  policy. For a future explicitly exact integer contract, decline the
  program before entry when the proof fails. Avoid runtime promotion
  after overflow, general tagging of numeric values and retry after effects.

### Validation before widening coverage

First preserve all 25 Phase I summaries and ordered logs on both activations,
including every recorded strict failure. Recheck the public host subset,
source locations, seeded draws, cancellation and service failures. Compare
generated bytes and preparation and replay costs on the same ten controls.

Then test a private, opt-in integer path with pure expressions, a local
recurrence, a private mutable field and a direct call boundary, in that
order. Include adjacent integers above 2⁵³, products of safe factors that
exceed 2⁵³, a decimal control, mixed uses, shadowed operations, escaped
aliases and unsupported shifts. Check the five full words independently,
all 22 reduced seeds, the state after repeated calls and the original
application without edits. Report changed diagnostics individually.
Measure seeding cost separately from repeated draws. Keep the general
machine path and Tycho defaults unchanged during the experiment.
