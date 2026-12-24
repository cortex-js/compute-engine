# Phase AB — Symbolic values and numerical consumers

## Choosing a representation

The [polynomial application work](machine-phase-z.md) exposed a distinction
that also matters for circuits and symbolic calculus. A numerical consumer
can often use a compiled scalar function. A structural consumer needs the
expression itself. A single lexical value can have both kinds of consumer.
For example, this program returns `[[1,2,1],16]` in the JIT-off interpreter
and the structured machine target.

```epsil
let p=polynomial([1,2,1],x)
let q=simplify(expand(p))
[coefficientList(q,x),replaceAll(evaluate(q),Rule(x,3))]
```

The compiler at 58787445f declined this program. The new
[tests](../../test/epsil/machine-symbolic.test.ts) also exercise a captured
polynomial sampled at two different points, a comprehension and a fractional
result. These are small language witnesses, counted separately from complete
applications.

| Existing representation | Evidence and owner |
| --- | --- |
| Numerical formulas | Closed coordinates and captures allow preparation through the shared optimizing IR. Ordinary scalar substitution keeps this route. |
| Straight-line symbolic results | The caller's Core Engine owns expressions and checks that their free names stay free when unwrapped. |
| Structured polynomial values | A private machine-precision engine owns values at each link. Data-dependent coefficients and mixed numerical calls can share a lexical helper. |
| Logical propositions | The existing logical service retains its own truth and equality semantics. |
| LaTeX islands | The raw expression, source range and binding identities survive parsing. Numerical admission alone cannot authorize arbitrary symbolic calls. |

The two runtime paths share a [token store](../../src/epsil/symbolic-store.ts).
Only the issuing runtime can read an expression. Each domain supplies the
observable operations on its frozen tokens. Sharing an engine across links
would also share ambient names and assumptions.

The [library registrations](../../src/compute-engine/library/machine-alternatives.ts)
identify construction, coefficient extraction, outer expansion and recursive
transforms. The planner checks the resolved library binding and the provider
checks the installed definition again at link time. Expand stops at an outer
list. ExpandAll and unary Simplify descend into it. Arithmetic still uses
ordinary linked implementations for numerical calls. The existing degree
bounds and held coefficient semantics remain in force.

The [planner](https://github.com/cortex-js/compute-engine/blob/da97bf9316e408249ac1049213ca51aaa4a39bc3/src/epsil/machine-polynomial-plan.ts) follows a single
coordinate by binding identity through immutable aliases and direct calls.
Polynomial or CoefficientList supplies evidence for materialization. Only a
complete set of single-coordinate substitutions can join this route. Each
requires an explicitly evaluated target and a passive real point. The emitted
call passes the target and point once, in order. The provider substitutes
into an owned value and returns machine numbers or lists, checking that the
point is finite. It never executes Epsil syntax. Unsupported effects, escaping
handles and assumptions decline before entry. Exact and arbitrary precision
stay interpreted. Host admission is unchanged.

## Measuring barriers

Run `node --import tsx scripts/epsil-structured.mts --barriers` under the box
lock. Each standalone record contains source reads resolved to library or
unresolved bindings, island reads and individual island admission failures,
and either the first compilation refusal or the selected implementations.
Ranges use half-open UTF-16 offsets. A read is evidence of demand only.
Downstream refusals after a failed whole-program proof remain unknown.
Removing statements to continue the survey would change lexical scope and
the proof of complete uses.

Of 79 islands, 72 fail island admission. Analysis notebook accounts for
63 of 66, mathematical physics for five of five and tensor calculus for
four of four. All four engineering units islands pass this gate. Of the
72 refusals, 22 first encounter InvisibleOperator and 18 first encounter
Sum. These counts assign one reason per island. A sum can also contain
implicit multiplication and unresolved bounds.

The nine other compiler declines fall into the following groups.

| First barrier | Applications |
| --- | --- |
| Symbolic closure or Rule values | Circuits and control, polynomial algebra, rewrite rules and transforms |
| Type or layout | Engineering units, generic algebra, symbolic calculus, verified numerics |
| Dynamic matrix product | Linear algebra |
| Unresolved PowerMod | Number theory |

Geodesy and robot kinematics need module linking. Optimization compiles
and stops at the existing real substitution guard.

Among declined standalone programs the resolver finds 67 Simplify, 33
ReplaceAll, 32 Expand and nine CoefficientList library reads. Counting
these as opportunities for one service would overstate the likely gain.
Circuits needs a symbolic linear solve and complex sampling. Polynomial
algebra needs a rational denominator inside a mapped helper and Apart.
Rewrite rules passes patterns as values, including conditional rules.
All three require evidence beyond the unary transform contract.

## Coverage and cost

The two `--json` surveys (ordinary and `--words`) on the application
sources at 58787445f match that commit's output byte for byte, including
diagnostics, ordered logs and replay. This phase changes no fixture.

| Application sources | Profile | Compile / 44 | Finish twice | All checks | Checks passed |
| --- | --- | ---: | ---: | ---: | ---: |
| Original 2236a9df9 | Ordinary | 30 | 29 | 10 | 1,929 / 2,153 |
| Original 2236a9df9 | Bounded integers | 30 | 29 | 10 | 1,991 / 2,153 |
| Portable 58787445f | Ordinary | 30 | 29 | 19 | 2,047 / 2,153 |
| Portable 58787445f | Bounded integers | 30 | 29 | 19 | 2,111 / 2,153 |

The same Phase AB compiler ran both source revisions. To repeat the
original checks, run the current script by absolute path from a checkout
of 2236a9df9. Totals include only completed applications. Every completion
repeated its summary and ordered log. The nine additional all-pass results
come from the portable assertions. The compiler change adds no complete
application beyond [Phase AA](machine-phase-aa.md).

The [structured benchmark](../../benchmarks/epsil-structured.mts) ran on
Node 26.13.0 under the box lock, once to warm up and five times for the
median. Each cell gives baseline → Phase AB in milliseconds. Generated
body bytes including helpers were unchanged. The interpolation control
uses the baseline survey trace to check repeatability, including 11 failed
checks. It supplies no independent correctness verdict.

| Control | Bytes | Compile | Link | First | Replay |
| --- | ---: | ---: | ---: | ---: | ---: |
| Loop | 598 | 11.34 → 10.76 | .0028 → .0030 | .032 → .033 | .0157 → .0169 |
| Orbital mechanics | 29,953 | 253.49 → 245.44 | .0043 → .0043 | 7.55 → 7.31 | 6.45 → 6.30 |
| Interpolation and quadrature | 36,406 | 330.74 → 328.13 | .0064 → .0043 | 32.15 → 32.55 | 30.49 → 30.13 |

These short runs provide regression controls. The newly admitted example
has no compiled baseline for a speed comparison.

## Next milestone

Separate admission by connected sets of uses. Today an unrelated rule
or a second coordinate can prevent an otherwise closed value from using
the provider. Prove the binding set, observable consumers and numerical
exit for each set independently. Start with two independent polynomials
and a numerical kernel in one program, then exercise the separate Laplace
and gain models in circuits. Verify that a shared alias or an unsupported
effect still causes a whole-program decline before entry. Measure progress
by the number of verified consumers and the next refusal in the unchanged
applications, alongside completion and original check counts.
