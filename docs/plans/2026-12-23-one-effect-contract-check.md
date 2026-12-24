# One check of the effects that a function states

Status: a plan; no code is written. The numbers are measured at
`743e6b3001b2aa0dd29553502b479c636b48964a`.

## The problem

A function can state its effects (`function f(n: integer) pure -> integer`).
When it is defined, the engine finds the effects of its body
(`inferFunctionLiteralEffects()`) and compares them with the stated ones. The
rule of `docs/EFFECTS-MODEL.md` ("Definition-annotation check", "Dependency
order", "Scope is opt-in") has three parts:

1. stated effects: the function is refused when its body has other effects;
2. except that, when the body calls a name with no definition yet, the check
   cannot decide: the stated effects are trusted;
3. no stated effects: the function is refused when its body is proven to write
   outside the function.

The rule is written in eleven places:

| Place                                                             | Follows the rule |
| ----------------------------------------------------------------- | ---------------- |
| `boxed-operator-definition.ts`, the constructor and `_update()`     | yes              |
| `literal-installation.ts`, `installRebuiltLiteral()`                | no: forgets that a contract was trusted |
| `multi-clause.ts`, `clauseExceedsRow()`                             | yes              |
| `multi-clause.ts`, `assertClauseWithinDeclaredEffects()`            | yes              |
| `multi-clause.ts`, the check of a write before `installClauseList()` | yes             |
| `library/core.ts`, `localEffectContractRefusal()`                   | yes; part 3 does not apply to a local function |
| `engine-protocols.ts`, `exceededContract()`                         | yes; part 3 does not apply |
| `engine-protocols.ts`, the members of an implementation             | yes; part 3 does not apply |
| `epsil/static-diagnostics.ts`, `effectsWithoutConstantWrites()`     | part 2 is not read |
| `engine-declarations.ts`, `assertScopeCeiling()`                    | no: part 2 is missing |
| `engine-declarations.ts`, `assertDeclaredEffects()`                 | no: part 2 is missing, and it reads the type of the literal, not its body |

`compile-program.ts` and `prepare-document.ts` also compare effects, but those of
two definitions, not those of a body. They are not part of this plan.

## What disagrees today

Sixteen ways to define a function (the JavaScript API, the MathJSON operators and
Epsil), each with five contracts (none, a bare arrow, `pure`, `random`, `scope`)
and eight bodies: 640 cases.

**A body that calls a name with no definition yet, under stated effects:**

| Trusted, as documented                               | Refused                                         |
| ---------------------------------------------------- | ----------------------------------------------- |
| `ce.assign()` and `Assign` of a literal              | `ce.declare()` then `ce.assign()`                 |
| `ce.declare()` with `evaluate` and `signature`       | `ce.declare()` with a value                       |
| a second clause                                      | `Declare`                                         |
| a local function                                     | `DefineFunction`, and an Epsil `function`         |
| a member of an implementation                        | an Epsil `let` with a type                        |

So `function f(n: integer) pure -> integer { g(n) }` is refused when `g` comes
from a later cell, and the same function is accepted inside a block.

**Three more differences, with the same cause:**

- `ce.declare('f', { type: '(integer) pure -> integer', value })` refuses a
  recursive function: the call of `f` itself is read as a call of an unknown name.
- `["Declare", "f", {"str": "unknown"}, literal]` accepts a recursive literal that
  states `pure`, and gives `f` the effects `any`.
- `["Declare", "f", {"str": "function"}, literal]` does not read the effects that
  the literal states: it accepts one that states `pure` and draws a random number,
  and refuses one that states `scope` and writes.

## The design

One function in `boxed-expression/effects-inference.ts`:

```ts
checkEffectContract(name, literal, contract): {
  walk: InferredLiteralEffects;     // what the body does
  trusted: boolean;                 // part 2 applied
  refusal?: EffectContractError;    // returned, not thrown
}

type contract = {
  declared?: EffectSet;     // the effects that the declaration states
  stated: boolean;          // true also for a stated empty set
  scopeDefault: boolean;    // part 3 applies
  declaredAt?: Expression;  // for the message
};
```

- When the declaration states no effects and the literal does, the effects of the
  literal are the contract.
- When both state effects, those of the literal must also be within the declared
  ones, as `assertClauseWithinDeclaredEffects()` requires.
- Each place keeps its own way to report the refusal (an exception, an error
  value, the message of a protocol) and its own state. Only the decision moves.

The helper alone does not fix the refusals. A prototype showed that three more
changes are necessary:

1. **The type check that follows.** After the effect check, the value is compared
   with the declared type, effects included, and a trusted function is refused
   there with another message. For a function literal, that comparison leaves the
   effects out: the effect check has decided them (`matchesDeclaredTypeAxes()`,
   and the constructor of `BoxedValueDefinition`).
2. **The type of a trusted literal.** `functionLiteralArrowEffects()` gives `any`
   for it. It gives the stated effects.
3. **A record that a contract was trusted, on a value definition too.** An
   operator definition has one (`_contractTrusted`). Without it, defining `g` after
   `let f: (integer) pure -> integer = (n) => g(n)` is refused when `g` is random,
   where the document says that a trusted contract is not checked again.
   `installRebuiltLiteral()` and `contractViolation()` read it.

## Stages

| Stage | Work                                                                                         | Behavior that changes |
| ----- | -------------------------------------------------------------------------------------------- | --------------------- |
| 0     | A test with the table of the 640 cases, as they are today                                      | none                  |
| 1     | `checkEffectContract()`, read by the eight places outside `engine-declarations.ts` and `literal-installation.ts` | none |
| 2     | The other three places, with the three changes above. Closes CE-3984                           | 90 of the 640 cases, listed in the table of stage 0 |
| 3     | A proven effect is refused also when the body calls an unknown name (the decision below)       | to be measured        |

In stage 1, `effectsWithoutConstantWrites()` still reports an error for a body that
calls an unknown name: it reads `trusted` and keeps its answer. Stage 2 decides
whether it should.

Stage 1 comes first so that the decision is in one place before it changes. Each
stage stops staged.

## The decision

The walk of a body keeps two facts even when it meets an unknown name: the body is
proven to write outside the function (`escapingWrite`), or to draw a random number
(`draws`). Part 2 of the rule ignores them:

```epsil
let w: integer = 0
function f(n: integer) pure -> integer { w = n; g(n) }
```

`f` states `pure` and writes `w`, whatever `g` is. Today this statement is
refused, but only because the missing `g` is read as `any`. With stage 2 alone it
is accepted, as `ce.assign()` accepts it today.

**Recommended: stage 3**, which refuses it on every route. The document changes by
one sentence: the stated effects are trusted for the unknown name, not for what
the rest of the body is proven to do. Stages 2 and 3 should then land together, so
that no version accepts this program. Without stage 3, the document stays as it is
and the program is accepted.

## What the prototype showed

The prototype did stage 2, without the trust record that
`installRebuiltLiteral()` needs.

- The 90 cases changed as intended; no other case changed.
- `let f: (integer) pure -> integer = (n) => g(n)`, then `g(n) = n + 1`, then
  `f(3)` gives 4.
- 6 test files on effects ran: 212 tests pass and 2 fail, both in
  `effects-provenance.test.ts`. The two tests assign a body that calls
  `RandomInteger`, which is not a library function. They expect a refusal for a
  random body and get it today only because the name is unknown. They must call
  `Random`.
- The rest of the suite was not run.

## Checks

- The table of stage 0 after each stage. After stage 1 it is identical.
- The full suite after stage 1 and after the last stage.
- The time to define a function: `assertDeclaredEffects()` now walks the body,
  where it read a type that is often cached.
- Reviews by Claude and Codex of the stages that change behavior.

## Not proposed

- **Fewer places that call the check.** Each one has its own state and its own
  report. The copies of the rule are the problem, not the calls.
- **The static check of a `let`** (CE-3867), and of a function whose callee is
  defined later (CE-3865). They can call the new function, but each needs its own
  work in the Epsil checker.
- **Effects that change after the definition** (CE-3887).

## What this gives

- One place for the rule, so that a new route or a new exception is not written
  eleven times.
- The documented behavior on every route.
- Few lines removed: the prototype of stage 2 added as many as it removed, and
  stage 1 replaces short tests by calls.
