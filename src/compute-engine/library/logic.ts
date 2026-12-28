import {
  registerResultStorage,
  registerValueFamily,
} from './machine-alternatives.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import type { Type } from '../../common/type/types.js';
import type {
  Expression,
  OperandDescriptor,
  SymbolDefinitions,
  IComputeEngine as ComputeEngine,
  Scope,
  EvaluateHandlerOptions,
  EvaluateOptions,
  ParameterDocumentation,
} from '../global-types.js';
import {
  acEquivalentBoolean,
  evaluateAnd,
  evaluateOr,
  evaluateNot,
  evaluateEquivalent,
  evaluateImplies,
  evaluateXor,
  evaluateNand,
  evaluateNor,
  toCNF,
  toDNF,
} from '../symbolic/logic-utils.js';
import { isSubtype } from '../../common/type/subtype.js';
import {
  isAbsentSymbol,
  isSymbol,
  isFunction,
  sym,
} from '../boxed-expression/type-guards.js';
import { recordPendingValues } from '../boxed-expression/pending-values.js';
import { CLAUSE_ROLE, RAW_ROLE, operandRolesFrom } from './operand-roles.js';
import {
  nonBooleanOperandError,
  validateArguments,
} from '../boxed-expression/validate.js';
import { flatten } from '../boxed-expression/flatten.js';
import { markErrorFramedByNode } from '../boxed-expression/error-value.js';
import { canonicalOperandsAfterTests } from '../boxed-expression/type-test-narrowing.js';
import { withCallableBinding } from '../boxed-expression/binders.js';
import { isOperatorDef } from '../boxed-expression/utils.js';
import { runWithEvaluationEffects } from '../effects-registry.js';
import {
  isCollectionShaped,
  isFiniteBroadcastParticipant,
  isUnresolvedCollectionOperand,
} from '../collection-utils.js';
import {
  extractFiniteDomainWithReason,
  bodyContainsVariable,
  evaluateQuantifierOverDomain,
  substituteElement,
  isSatisfiable,
  isTautology,
  generateTruthTable,
  findPrimeImplicants,
  findPrimeImplicates,
  minimalDNF,
  minimalCNF,
} from './logic-analysis.js';

/**
 * The quantified variable is the first operand — either a bare symbol
 * (`ForAll(x, P)`) or the index of an `Element` domain spec
 * (`Exists(Element(x, {1,2,3}), P)`). Both shapes are what
 * the `clause` role recognizes.
 *
 * Before this, the quantifiers were `scoped: true` with a `localScope` that was
 * created and stayed EMPTY forever, so the quantified variable was bound
 * wherever the caller had it: `∀x. x > 4` with `x := 5` assigned evaluated to
 * `True`, the bound occurrence having resolved the global's value
 * (`docs/SCOPING-MODEL.md` stage 8).
 */
const QUANTIFIER_OPERANDS = operandRolesFrom([CLAUSE_ROLE], RAW_ROLE);

/** The documentation of the two parameters of a quantifier. */
const QUANTIFIER_PARAMETERS: ReadonlyArray<ParameterDocumentation> = [
  {
    description:
      'The bound variable, or an `Element` clause that gives it a domain; over a finite domain the quantifier tests each value, otherwise it stays unevaluated unless the predicate decides it.',
    sample: 'x in [1, 2, 3]',
  },
  {
    description: 'The predicate on the bound variable.',
    sample: 'x > 0',
  },
];

/**
 * The quantifiers are `lazy`, so their operands arrive RAW — unbound and
 * uncanonicalized — on the `ce.box()` and `ce.parse()` routes (see the
 * "`lazy: true` operators with no `canonical` handler are inert" trap in
 * ARCHITECTURE.md). Without this handler a *parenthesized* body kept its parse
 * sugar: `\forall n, (a, b)` came back as
 * `ForAll(n, Delimiter(Sequence(a, b)))` instead of `ForAll(n, Tuple(a, b))`,
 * and the serializer therefore could not delimit the body with parentheses
 * at all (the body is truncated at the first low-precedence operator without
 * them — see `serializeQuantifier`).
 *
 * `.canonical` is value-safe: it binds structure but does NOT substitute
 * assigned symbol values. The handler runs inside the quantifier's own scope,
 * with the bound variable already declared by the binder hook in `box.ts`.
 */
function canonicalQuantifier(
  name: string
): (
  ops: ReadonlyArray<Expression>,
  options: { engine: ComputeEngine; scope: Scope | undefined }
) => Expression {
  return (ops, { engine: ce, scope }) =>
    ce._fn(
      name,
      ops.map((x) => x.canonical),
      { scope }
    );
}

/**
 * `And` and `Or` are SHORT-CIRCUIT operators: their operands are evaluated
 * left to right, in the order written, and evaluation stops at the first
 * operand that decides the result (`False` for `And`, `True` for `Or`). The
 * remaining operands are never evaluated — no side effect, no error, no
 * random draw is produced by them. This is what the Epsil `&&`/`||`
 * operators lower to, what the JavaScript compilation target emits, and what
 * `docs/RANDOMNESS-MODEL.md` (draw order) and the left-to-right ruling of
 * `docs/TYPE_SYSTEM_ROADMAP.md` (ruling B8) promise.
 *
 * Two definition choices follow from this, both load-bearing:
 *
 * - The operators are `lazy`, so the driver hands the handler its operands
 *   UNEVALUATED and the handler evaluates them one at a time. Before this
 *   they were strict — every operand was evaluated before `evaluateAnd` saw a
 *   `False` — so `false && f()` still ran `f()`, and `i <= n && xs[i] > 0`
 *   still read `xs[i]` out of range.
 * - The operators are NOT declared `commutative`/`associative`: those flags
 *   sort the operands at canonicalization (`And(q, p)` boxed as
 *   `And(p, q)`), which destroys the written order that short-circuiting is
 *   defined over. Nested same-operator operands are still flattened
 *   (`And(And(a, b), c)` → `And(a, b, c)`, which preserves the order) by the
 *   canonical handler below, and the symbolic reducers in
 *   `symbolic/logic-utils.ts` (duplicate removal, `A ∧ ¬A → False`,
 *   absorption) are order-independent, so nothing symbolic is lost.
 *
 * The lazy route needs a `canonical` handler (a lazy operator without one
 * receives RAW, unbound operands — see the "inert on box/parse" trap in
 * ARCHITECTURE.md). Framework validation deliberately does not bind or type-check
 * lazy operands, so the handler runs `validateArguments` with the now-bound
 * operands itself: `And(1, 2)` still reports `incompatible-type`, an unknown
 * symbol operand is still inferred `boolean`, and a possibly-absent operand
 * (`boolean | missing`, e.g. a comparison on an indexed read) is still
 * admitted through the strip-before-validate gate that
 * `missingBehavior: 'handle'` enables.
 */
function canonicalShortCircuit(
  name: ShortCircuitOperator,
  /** Splice nested same-operator operands (`And(And(a, b), c)` →
   * `And(a, b, c)`)? True only for the associative connectives `And`/`Or`;
   * `Nand`/`Nor` are NOT associative (`Nand(Nand(a, b), c) ≠ Nand(a, b, c)`)
   * and `Implies` is binary. */
  flattenNested: boolean
): (
  ops: ReadonlyArray<Expression>,
  options: { engine: ComputeEngine; scope: Scope | undefined }
) => Expression {
  return (ops, { engine: ce }) => {
    // Canonicalize (value-safe: binds structure, does not substitute values)
    // and, for `And`/`Or`, flatten nested same-operator operands, preserving
    // the written order.
    let args: ReadonlyArray<Expression> = flatten(
      narrowedShortCircuitOperands(ce, name, ops) ?? ops,
      flattenNested ? name : undefined
    );
    // While `ce._libraryCall()` boxes the qualified call `std::And(…)` in a
    // scope with a user `And`, the call is bound to the library definition
    // (`ce._qualifiedHead`), and the arguments are checked against its
    // signature, not the signature of the user definition.
    const head = ce._qualifiedHead;
    const def =
      head?.name === name ? head.definition : ce.lookupDefinition(name);
    if (def && isOperatorDef(def)) {
      const opDef = def.operator;
      const adjusted = validateArguments(
        ce,
        args,
        opDef.signature.type,
        false,
        // Every parameter is `broadcastable<T>`: every position threads
        // element-wise.
        true,
        (i) => opDef.stripsMissingAt(i)
      );
      if (adjusted) args = adjusted;
    }
    return ce._fn(name, args);
  };
}

/**
 * The canonical operands of `And`/`Or`, each with the narrowing that a type
 * test before it proves when it is evaluated (`canonicalOperandsAfterTests()`),
 * or `undefined` for another operator or when an operand is
 * collection-shaped: the application can then be element-wise and evaluate
 * every operand (`evaluateShortCircuit`), whatever the test gives.
 */
function narrowedShortCircuitOperands(
  ce: ComputeEngine,
  name: ShortCircuitOperator,
  ops: ReadonlyArray<Expression>
): Expression[] | undefined {
  if (name !== 'And' && name !== 'Or') return undefined;
  // The test reads the operands that the evaluation sees: after `flatten()`,
  // which splices a `Sequence` operand. When it fails, the operands after a
  // type test are canonicalized a second time, without narrowing; a nest of
  // `&&` and `||` with a type test and a list operand at each level repeats
  // this at each level (a known cost, for programs that no corpus has).
  const xs = flatten(
    canonicalOperandsAfterTests(ce, ops, name === 'And' ? 'then' : 'else'),
    name
  );
  return xs.some(isCollectionShaped) ? undefined : xs;
}

/**
 * The evaluate handler of a short-circuit operator (see
 * `canonicalShortCircuit`), and its async twin (`evaluateShortCircuitAsync`,
 * which mirrors it step for step so that an operand with only an
 * `evaluateAsync` handler is awaited rather than left inert, and a
 * cancellation `signal` reaches the operands).
 *
 * SCALAR application (the value of no operand is a list): evaluate the operands left to right and stop at
 * the first `decider` (`False` for `And`, `True` for `Or`). An operand that
 * evaluates to an error, or to a value that is not a boolean (`g(5)` with
 * `g: (any) -> any`), does NOT stop the walk: the result does not depend on
 * the order of the operands (three-valued, Kleene logic), so a decider after
 * the failed operand still decides (`Or(err, True)` is `True`, as
 * `Or(True, err)` is). When no operand decides, the result is the error of
 * the first failed operand, also beside an unknown or absent operand
 * (`Or(err, A)` and `Or(A, err)` are `err`). The consequence is that the
 * operands after a failed one are evaluated, with their side effects.
 * Otherwise the survivors are handed to the order-independent
 * symbolic reducer (`reduce`: `evaluateAnd`/`evaluateOr`), which folds
 * `True`/`False`, duplicates, contradictions and absorptions, and keeps the
 * rest symbolic.
 *
 * The TYPE of an operand can be a list when its value is one boolean
 * (`v == [1, 2]`, which is `False` for a list of another length). So the value
 * settles an operand that was evaluated, and the type settles the operands
 * after it: in `v == [1, 2] && g()`, a `False` comparison ends the walk, and in
 * `And(False, L())` the list `L()` is evaluated.
 *
 * ELEMENT-WISE application (the value of some operand is a list): the result is
 * a list, cell by cell, and EVERY operand is evaluated once, left to right —
 * there is no per-cell short-circuit. This is the documented exception to the
 * short-circuit rule: an operand with a list type is evaluated also after a
 * decider (`And(False, L())` with `L : () -> list<boolean>` is typed `list<boolean>`,
 * so it must return a list, which requires `L()`), and it is what every other
 * broadcastable operator, and the driver's own pre-evaluation broadcast (step
 * 2 of `_computeValue`, which intercepts a LITERAL or symbol-bound collection
 * before this handler runs and evaluates each lifted operand once), already
 * do. Only when a collection is produced by evaluation (a call, as `u > 0`
 * with `u` a list) does this handler see it: it then rebuilds the call over
 * the evaluated values so the driver zips them. This also holds beside an
 * operand that was a collection value on entry (`And(u > 0, c)` with `c` a
 * list symbol): the driver did not map that call, because `u > 0` had no
 * value yet. The rebuild is guarded against re-entry: see
 * `finishShortCircuit`.
 */
function evaluateShortCircuit(
  name: ShortCircuitOperator,
  decide: Decider,
  reduce: Reducer
): (
  ops: ReadonlyArray<Expression>,
  options: EvaluateHandlerOptions
) => Expression | undefined {
  return (ops, options) => {
    const ce = options.engine;
    const evalOptions = evaluateOptionsOf(options);
    const lastList = ops.map(isCollectionShaped).lastIndexOf(true);
    let elementwise = false;
    const values: Expression[] = [];
    const endRecord = recordPendingValues(ce, values);
    try {
      for (let i = 0; i < ops.length; i++) {
        const v = ops[i].evaluate(evalOptions);
        values.push(v);
        elementwise ||= isCollectionShaped(v);
        if (elementwise || i < lastList) continue;
        const decided = decide(ce, v, i);
        if (decided) return decided;
        // An operand before the last list is not tested when it is evaluated,
        // and an assignment that this operand made can decide an earlier one.
        if (i === lastList || endRecord !== undefined)
          for (const [j, earlier] of values.entries()) {
            const decidedNow = decide(ce, earlier, j);
            if (decidedNow) return decidedNow;
          }
      }
    } finally {
      endRecord?.();
    }
    return finishShortCircuit(
      ce,
      name,
      ops,
      values,
      elementwise,
      decide,
      reduce,
      evalOptions,
      options.expression
    );
  };
}

/** The async twin of `evaluateShortCircuit` — see there. */
function evaluateShortCircuitAsync(
  name: ShortCircuitOperator,
  decide: Decider,
  reduce: Reducer
): (
  ops: ReadonlyArray<Expression>,
  options: EvaluateHandlerOptions
) => Promise<Expression | undefined> {
  return async (ops, options) => {
    const ce = options.engine;
    const evalOptions = evaluateOptionsOf(options);
    const lastList = ops.map(isCollectionShaped).lastIndexOf(true);
    let elementwise = false;
    const values: Expression[] = [];
    const endRecord = recordPendingValues(ce, values, {
      stack: options._contextStack,
    });
    try {
      for (let i = 0; i < ops.length; i++) {
        const v = await ops[i].evaluateAsync(evalOptions);
        values.push(v);
        elementwise ||= isCollectionShaped(v);
        if (elementwise || i < lastList) continue;
        const decided = decide(ce, v, i);
        if (decided) return decided;
        // An operand before the last list is not tested when it is evaluated,
        // and an assignment that this operand made can decide an earlier one.
        if (i === lastList || endRecord !== undefined)
          for (const [j, earlier] of values.entries()) {
            const decidedNow = decide(ce, earlier, j);
            if (decidedNow) return decidedNow;
          }
      }
    } finally {
      endRecord?.();
    }
    return finishShortCircuit(
      ce,
      name,
      ops,
      values,
      elementwise,
      decide,
      reduce,
      evalOptions,
      options.expression
    );
  };
}

/**
 * The error of the first operand, in the written order, that failed, or
 * `undefined` when none did. `values` are the evaluated operands. An operand
 * failed when `isFailed` accepts its value, which is then the answer, or when
 * its value cannot be a boolean (`nonBooleanOperandError`). `node` is the
 * connective that is evaluated (the `expression` option of the handler).
 */
function firstFailure(
  name: ShortCircuitOperator,
  values: ReadonlyArray<Expression>,
  isFailed: (v: Expression) => boolean,
  node: Expression | undefined
): Expression | undefined {
  for (let i = 0; i < values.length; i++) {
    if (isFailed(values[i])) return values[i];
    const err = nonBooleanOperandError(values[i], name, i);
    if (err === undefined) continue;
    // The error has the frame of the connective, a selecting operator, so its
    // evaluation adds no second frame.
    if (node !== undefined) markErrorFramedByNode(err, node);
    return err;
  }
  return undefined;
}

type ShortCircuitOperator = 'And' | 'Or' | 'Nand' | 'Nor' | 'Implies';

/** Does the evaluated operand `v`, at position `i`, decide the result by
 * itself? Returns the result if so, `undefined` otherwise. */
type Decider = (
  ce: ComputeEngine,
  v: Expression,
  i: number
) => Expression | undefined;

/** The order-independent symbolic reducer applied to the surviving values. */
type Reducer = (
  args: ReadonlyArray<Expression>,
  options: { engine: ComputeEngine }
) => Expression | undefined;

/** Is `v` `False`, or an absent value (`Missing`), which a
 * connective reads as `False`? The logic is two-valued: an absent value is
 * not a third truth value (user decision 2026-11-02, `docs/ERROR-MODEL.md`,
 * two-valued comparisons). */
function readsFalse(v: Expression): boolean {
  const s = sym(v);
  return s === 'False' || s === 'Missing';
}
/** `And` stops at the first `False` (result `False`). */
const decideAnd: Decider = (ce, v) => (readsFalse(v) ? ce.False : undefined);
/** `Or` stops at the first `True` (result `True`). */
const decideOr: Decider = (ce, v) => (sym(v) === 'True' ? ce.True : undefined);
/** `Nand` = ¬`And`: stops at the first `False` (result `True`). */
const decideNand: Decider = (ce, v) => (readsFalse(v) ? ce.True : undefined);
/** `Nor` = ¬`Or`: stops at the first `True` (result `False`). */
const decideNor: Decider = (ce, v) =>
  sym(v) === 'True' ? ce.False : undefined;
/** `Implies(p, q)`: a `False` antecedent decides (`True`) without evaluating
 * the consequent — `False ⇒ q` is `True` for every `q`. A `True` consequent
 * decides too (`p ⇒ True` is `True` for every `p`), so a failed antecedent
 * does not make `Implies(err, True)` an error. */
const decideImplies: Decider = (ce, v, i) =>
  (i === 0 && readsFalse(v)) || (i === 1 && sym(v) === 'True')
    ? ce.True
    : undefined;

/** The `EvaluateOptions` to hand to an operand: everything the caller passed
 * (`numericApproximation`, `materialization`, the cancellation `signal`, and
 * the host capability registry an asynchronous evaluation carries in
 * `_effects`) minus the handler-only fields (`engine`, `expression`). */
function evaluateOptionsOf(
  options: EvaluateHandlerOptions
): Partial<EvaluateOptions> {
  const {
    numericApproximation,
    materialization,
    signal,
    _effects,
    _contextStack,
    _precisionWindow,
  } = options;
  return {
    numericApproximation,
    materialization,
    signal,
    _effects,
    _contextStack,
    _precisionWindow,
  };
}

/**
 * Shared tail of the sync/async short-circuit handlers, once every operand has
 * been evaluated into `values` (on the scalar path, `elementwise` is false and
 * a decider has already returned early). When an operand failed and none
 * decides, the result is the error of the first one that failed
 * (`firstFailure`). A collection produced by evaluation is
 * handed back to the driver's broadcast by rebuilding the call over the
 * values (see the element-wise paragraph of `evaluateShortCircuit`); a value
 * that is not a boolean is then refused in each cell that no operand decides,
 * not for the whole list. Anything else goes to the symbolic reducer. When the
 * reducer has no answer, the result is the connective over the values. `node`
 * is the connective that is evaluated (the `expression` option of the handler).
 */
function finishShortCircuit(
  ce: ComputeEngine,
  name: ShortCircuitOperator,
  ops: ReadonlyArray<Expression>,
  values: ReadonlyArray<Expression>,
  elementwise: boolean,
  decide: Decider,
  reduce: Reducer,
  evalOptions: Partial<EvaluateOptions>,
  node: Expression | undefined
): Expression | undefined {
  // On the element-wise path, only an operand that evaluates to an error VALUE
  // (an `Error` node, not a list with error cells) is the answer, unless an
  // operand decides the result by itself (`And(False, e)` is `False`, as
  // the symbolic reducer absorbs it). Broadcast, the one error was copied
  // into every cell: `Or(Sin(P) < [1, 2], Sin(P) > 0)` with `P = [5, 6, 7]`
  // was a list of three `incompatible-dimensions` errors.
  const isFailed = (v: Expression) =>
    elementwise ? v.operator === 'Error' : !v.isValid;
  const decided =
    elementwise && values.some((v, i) => decide(ce, v, i) !== undefined);
  if (!decided && values.some(isFailed))
    return firstFailure(name, values, isFailed, node);
  // On the asynchronous path this function runs after an `await`, so a
  // rebuild of the call must be given the registry and the context stack of
  // its evaluation explicitly: the engine does not keep them installed.
  const inEvaluation = <T>(build: () => T): T =>
    evalOptions._effects === undefined
      ? build()
      : runWithEvaluationEffects(
          ce,
          evalOptions._effects,
          build,
          evalOptions._contextStack,
          evalOptions._precisionWindow
        );
  // A connective built here is bound to the definition of `node`, also where
  // the program shadows its name.
  const withBinding = <T>(build: () => T): T =>
    node === undefined ? build() : withCallableBinding(node, build);
  // The driver maps a call when an operand is a list value and no operand is
  // a list by type that has no value yet. It did not map this call (the
  // handler would not run otherwise). Evaluation brings the call nearer to
  // that state in two ways: an operand becomes a list value (`u > 0`), or an
  // operand that held the driver back becomes a scalar (a read out of range
  // that gives `Missing`). `listReadiness` counts both, and the call is
  // rebuilt only when the values score higher than the operands did:
  // `And(c, L)`, with `c` a list and `L` a list symbol that has no value, is
  // not rebuilt and stays symbolic. The operands of the rebuilt call are
  // the values, and evaluating a value again gives the same value, so the
  // handler of the rebuilt call finds the same score and does not rebuild a
  // second time.
  const listReadiness = (xs: ReadonlyArray<Expression>) => {
    let score = 0;
    for (const x of xs) {
      if (isFiniteBroadcastParticipant(x)) score += 1;
      else if (isUnresolvedCollectionOperand(x)) score -= 1;
    }
    return score;
  };
  if (
    values.some((x) => isFiniteBroadcastParticipant(x)) &&
    listReadiness(values) > listReadiness(ops)
  ) {
    return inEvaluation(() =>
      withBinding(() => ce.function(name, values)).evaluate(evalOptions)
    );
  }
  return inEvaluation(() => {
    if (!decided) {
      const refused = firstFailure(name, values, isFailed, node);
      if (refused !== undefined) return refused;
    }
    const reduced = withBinding(() => reduce(values, { engine: ce }));
    if (reduced !== undefined) return reduced;
    // No operand decides, and the reducer keeps the connective. The operator
    // is lazy, so with no answer from the handler the driver would build the
    // result from the operands as written: `Nand(f(1), f(2))` would keep its
    // calls. The result has the evaluated operands, as for a connective that
    // is not lazy (`Xor`). An absent operand is written `False`, as in a held
    // `Equivalent`.
    const operands = values.map((v) => (isAbsentSymbol(v) ? ce.False : v));
    if (operands.every((v, i) => v === ops[i])) return undefined;
    return withBinding(() => ce.function(name, operands));
  });
}

/** The boolean VALUE an operand's type proves: `true`/`false` for a value
 * type, `undefined` otherwise (boolean value types,
 * `docs/plans/2026-08-29-boolean-value-types.md` §3.1). */
function booleanClaim(x: OperandDescriptor): boolean | undefined {
  const t = x.type;
  return typeof t === 'object' &&
    t.kind === 'value' &&
    typeof t.value === 'boolean'
    ? t.value
    : undefined;
}

/** Result type of a connective from its operands' claims by the truth
 * table: `And` is `false` as soon as one operand is, `true` when all are;
 * `Or` the dual; `Not` flips; `Xor` folds when every operand is decided.
 * Anything undecided keeps `boolean`. An operand whose type is not a plain
 * `boolean` (it may be absent, or a collection) keeps the head's declared
 * answer: this refines only a result that is already the bare `boolean`.
 *
 * Reads operand DESCRIPTORS: everything it needs is in the operand's type,
 * so the derivation touches no engine state. */
function connectiveType(
  head: 'And' | 'Or' | 'Not' | 'Xor',
  ops: ReadonlyArray<OperandDescriptor>
): Type {
  if (!ops.every((x) => isSubtype(x.type, 'boolean'))) return 'boolean';
  const claims = ops.map(booleanClaim);
  const verdict = (v: boolean): Type => ({ kind: 'value', value: v });
  if (head === 'Not') {
    const c = claims[0];
    return c === undefined ? 'boolean' : verdict(!c);
  }
  if (head === 'And') {
    if (claims.some((c) => c === false)) return verdict(false);
    if (claims.every((c) => c === true)) return verdict(true);
    return 'boolean';
  }
  if (head === 'Or') {
    if (claims.some((c) => c === true)) return verdict(true);
    if (claims.every((c) => c === false)) return verdict(false);
    return 'boolean';
  }
  if (claims.every((c) => c !== undefined))
    return verdict(claims.filter((c) => c === true).length % 2 === 1);
  return 'boolean';
}

export const LOGIC_LIBRARY: SymbolDefinitions = {
  True: {
    description: 'The boolean truth value true.',
    wikidata: 'Q16751793',
    type: 'boolean',
    isConstant: true,
  },
  False: {
    description: 'The boolean truth value false.',
    wikidata: 'Q5432619',
    type: 'boolean',
    isConstant: true,
  },

  // @todo: specify a `canonical` function that converts boolean
  // expressions into CNF (Conjunctive Normal Form)
  // https://en.wikipedia.org/wiki/Conjunctive_normal_form
  // using rules (with a rule set that's kinda the inverse of the
  // logic rules for simplify)
  // See also: https://en.wikipedia.org/wiki/Prenex_normal_form
  And: {
    type: (ops, context) =>
      BoxedType.forResult(
        connectiveType('And', ops),
        context.engine._typeResolver
      ),
    description:
      'Logical conjunction (AND): true when all operands are true. ' +
      'Short-circuits: operands are evaluated left to right and evaluation ' +
      'stops at the first `False`.',
    wikidata: 'Q191081',
    // Not `associative`/`commutative`/`idempotent`: see
    // `canonicalShortCircuit` — those flags would sort the operands and are
    // incompatible with a `canonical` handler; flattening and the symbolic
    // folds are done by the handlers instead.
    lazy: true,
    complexity: 10000,
    signature: '(broadcastable<boolean>+) -> boolean',
    // A possibly-absent operand (`boolean | missing`, e.g. an indexed read
    // `bs[j]`) validates — the strip-before-validate gate (§3.B) removes the
    // `missing` arm — and an absent operand reads as `False`. Without this, a
    // guarded loop condition `j <= n && cs[j] == "a"` was REJECTED at
    // canonicalization with `incompatible-type`.
    missingBehavior: 'handle',
    // The operands are boolean values, never applied as functions: like the
    // other held-operand selectors (`If`, `Which`, `Block`), no position
    // invokes, so effects inference does not project a held operand's latent
    // effects through the conjunction.
    invokes: false,
    // "Option B" (user-ruled 2026-08-16): the VALUE is commutative even
    // though the tree stays ordered. Permutation matching is restored via
    // `commutativeMatch` (decoupled from the canonical sort `commutative`
    // would impose), and `isEqual`/`isIdenticallyEqual` compare modulo
    // permutation and nesting via the `eq` handler. `isSame` stays strictly
    // syntactic and evaluation still short-circuits left to right.
    //
    // The commutativity this restores is a claim about VALUES, and it extends
    // to a failed operand (three-valued, Kleene logic): a `False` operand
    // decides wherever it is, so `And(False, 1)` and `And(1, False)` both
    // answer `False`, although canonicalization mints an `incompatible-type`
    // diagnostic on the `1` in both trees. When no operand decides, the answer
    // is the error of the first failed operand (`And(1, True)` is the error).
    // Both trees stay INVALID and keep the diagnostic in place for static
    // analysis (the demanded-operands rule, `docs/ERROR-MODEL.md` §3;
    // `selectsOperands` below is what implements it). Evaluation still stops
    // at the first decisive operand, so the operands after it are not
    // evaluated; a failed operand does not stop it.
    commutativeMatch: true,
    eq: (a, b, prover) => acEquivalentBoolean('And', a, b, prover),
    // Selects among its operands, so an error in an operand it does not
    // choose does not bubble (`docs/ERROR-MODEL.md` §3).
    selectsOperands: true,
    canonical: canonicalShortCircuit('And', true),
    evaluate: evaluateShortCircuit('And', decideAnd, evaluateAnd),
    evaluateAsync: evaluateShortCircuitAsync('And', decideAnd, evaluateAnd),
  },
  Or: {
    type: (ops, context) =>
      BoxedType.forResult(
        connectiveType('Or', ops),
        context.engine._typeResolver
      ),
    description:
      'Logical disjunction (OR): true when at least one operand is true. ' +
      'Short-circuits: operands are evaluated left to right and evaluation ' +
      'stops at the first `True`.',
    wikidata: 'Q1651704',
    // See `And` above.
    lazy: true,
    complexity: 10000,
    signature: '(broadcastable<boolean>+) -> boolean',
    // As for `And`: an absent operand reads as `False`.
    missingBehavior: 'handle',
    invokes: false,
    // "Option B" — see `And` above.
    commutativeMatch: true,
    eq: (a, b, prover) => acEquivalentBoolean('Or', a, b, prover),
    // Selects among its operands, so an error in an operand it does not
    // choose does not bubble (`docs/ERROR-MODEL.md` §3).
    selectsOperands: true,
    canonical: canonicalShortCircuit('Or', true),
    evaluate: evaluateShortCircuit('Or', decideOr, evaluateOr),
    evaluateAsync: evaluateShortCircuitAsync('Or', decideOr, evaluateOr),
  },
  Not: {
    type: (ops, context) =>
      BoxedType.forResult(
        connectiveType('Not', ops),
        context.engine._typeResolver
      ),
    description: 'Logical negation (NOT).',
    wikidata: 'Q190558',
    involution: true,
    complexity: 10100,
    // @todo: this may not be needed, since we also have rules.
    signature: '(broadcastable<boolean>) -> boolean',
    // As for `And`/`Or`: a possibly-absent operand validates, and an absent
    // operand reads as `False`, so `Not(Missing)` is `True`.
    missingBehavior: 'handle',
    evaluate: evaluateNot,
  },
  Equivalent: {
    examples: ['Equivalent(True, False)', 'Equivalent(p, p)'],
    type: (ops, context) =>
      BoxedType.forResult('boolean', context.engine._typeResolver),
    description:
      'Logical equivalence (if and only if): true when both operands have the same truth value.',
    wikidata: 'Q220433',
    complexity: 10200,
    signature: '(broadcastable<boolean>, broadcastable<boolean>) -> boolean',
    parameters: [
      { description: 'The first proposition.', sample: 'x > 0' },
      { description: 'The second proposition.', sample: 'x >= 1' },
    ],
    // As for `And`/`Or`/`Not`: a possibly-absent operand (`boolean |
    // missing`) validates through the strip-before-validate gate, and an
    // absent operand reads as `False` (see `evaluateEquivalent`).
    missingBehavior: 'handle',
    canonical: (args: ReadonlyArray<Expression>, { engine: ce }) => {
      const lhs = sym(args[0]);
      const rhs = sym(args[1]);
      if (
        (lhs === 'True' && rhs === 'True') ||
        (lhs === 'False' && rhs === 'False')
      )
        return ce.True;
      if (
        (lhs === 'True' && rhs === 'False') ||
        (lhs === 'False' && rhs === 'True')
      )
        return ce.False;
      return ce._fn('Equivalent', args);
    },
    evaluate: evaluateEquivalent,
  },
  Implies: {
    examples: ['Implies(True, False)', 'Implies(False, x)'],
    type: (ops, context) =>
      BoxedType.forResult('boolean', context.engine._typeResolver),
    description:
      'Logical implication: false only when the antecedent is true and the ' +
      'consequent is false. Short-circuits: a `False` antecedent decides ' +
      '(`True`) without evaluating the consequent.',
    wikidata: 'Q7881229',
    // As for `And`/`Or`: a possibly-absent operand (`boolean | missing`)
    // validates through the strip-before-validate gate, and an absent
    // operand reads as `False` (see the reducers).
    missingBehavior: 'handle',
    lazy: true,
    invokes: false,
    complexity: 10200,
    signature:
      '(antecedent: broadcastable<boolean>, consequent: broadcastable<boolean>) -> boolean',
    parameters: {
      antecedent: {
        description:
          'The condition; when it is `False`, the result is `True` and the consequent is not evaluated.',
        sample: 'x > 1',
      },
      consequent: {
        description: 'The proposition that must hold when the antecedent does.',
        sample: 'x > 0',
      },
    },
    // Selects among its operands, so an error in an operand it does not
    // choose does not bubble (`docs/ERROR-MODEL.md` §3).
    selectsOperands: true,
    canonical: canonicalShortCircuit('Implies', false),
    evaluate: evaluateShortCircuit('Implies', decideImplies, evaluateImplies),
    evaluateAsync: evaluateShortCircuitAsync(
      'Implies',
      decideImplies,
      evaluateImplies
    ),
  },
  Xor: {
    examples: ['Xor(True, False)', 'Xor(True, False, True)'],
    type: (ops, context) =>
      BoxedType.forResult(
        connectiveType('Xor', ops),
        context.engine._typeResolver
      ),
    description: 'Exclusive or: true when an odd number of operands are true',
    wikidata: 'Q498186',
    associative: true,
    commutative: true,
    complexity: 10200,
    signature: '(broadcastable<boolean>+) -> boolean',
    parameters: [
      {
        description: 'A proposition; an absent operand reads as `False`.',
        sample: 'x > 0',
      },
    ],
    // As for `And`/`Or`/`Not`: a possibly-absent operand (`boolean |
    // missing`) validates through the strip-before-validate gate, and an
    // absent operand reads as `False` (see `evaluateXor`).
    missingBehavior: 'handle',
    evaluate: evaluateXor,
  },
  Nand: {
    examples: ['Nand(True, True)', 'Nand(True, False)'],
    type: (ops, context) =>
      BoxedType.forResult('boolean', context.engine._typeResolver),
    description:
      'Logical NAND: the negation of AND (n-ary). Short-circuits: operands ' +
      'are evaluated left to right and evaluation stops at the first `False`.',
    wikidata: 'Q3874243',
    // Not `commutative` — the flag sorts the operands, and a short-circuit
    // form is defined over the WRITTEN order (see `canonicalShortCircuit`).
    // As for `And`/`Or`: a possibly-absent operand (`boolean | missing`)
    // validates through the strip-before-validate gate, and an absent
    // operand reads as `False` (see the reducers).
    missingBehavior: 'handle',
    lazy: true,
    invokes: false,
    complexity: 10200,
    signature: '(broadcastable<boolean>+) -> boolean',
    parameters: [
      {
        description:
          'A proposition; the operands after the first one that is `False` are not evaluated.',
        sample: 'x > 0',
      },
    ],
    // Selects among its operands, so an error in an operand it does not
    // choose does not bubble (`docs/ERROR-MODEL.md` §3).
    selectsOperands: true,
    canonical: canonicalShortCircuit('Nand', false),
    evaluate: evaluateShortCircuit('Nand', decideNand, evaluateNand),
    evaluateAsync: evaluateShortCircuitAsync('Nand', decideNand, evaluateNand),
  },
  Nor: {
    examples: ['Nor(False, False)', 'Nor(False, True)'],
    type: (ops, context) =>
      BoxedType.forResult('boolean', context.engine._typeResolver),
    description:
      'Logical NOR: the negation of OR (n-ary). Short-circuits: operands are ' +
      'evaluated left to right and evaluation stops at the first `True`.',
    wikidata: 'Q574946',
    // As for `And`/`Or`: a possibly-absent operand (`boolean | missing`)
    // validates through the strip-before-validate gate, and an absent
    // operand reads as `False` (see the reducers).
    missingBehavior: 'handle',
    lazy: true,
    invokes: false,
    complexity: 10200,
    signature: '(broadcastable<boolean>+) -> boolean',
    parameters: [
      {
        description:
          'A proposition; the operands after the first one that is `True` are not evaluated.',
        sample: 'x > 0',
      },
    ],
    // Selects among its operands, so an error in an operand it does not
    // choose does not bubble (`docs/ERROR-MODEL.md` §3).
    selectsOperands: true,
    canonical: canonicalShortCircuit('Nor', false),
    evaluate: evaluateShortCircuit('Nor', decideNor, evaluateNor),
    evaluateAsync: evaluateShortCircuitAsync('Nor', decideNor, evaluateNor),
  },
  // Quantifiers return boolean values (they are propositions)
  // They support evaluation over finite domains (e.g., ForAll with Element condition)
  // The first argument can be:
  // - a symbol (e.g., "x") for symbolic quantification
  // - an Element expression (e.g., ["Element", "x", ["Set", 1, 2, 3]]) for finite domain evaluation
  Exists: {
    examples: ['Exists(Element(x, [1, 2, 3]), x > 2)'],
    description:
      'Existential quantifier (there exists): true when the predicate holds for at least one value.',
    signature: '(value, boolean) -> boolean',
    parameters: QUANTIFIER_PARAMETERS,
    lazy: true,
    operands: QUANTIFIER_OPERANDS,
    canonical: canonicalQuantifier('Exists'),
    evaluate: evaluateExists,
  },
  NotExists: {
    examples: ['NotExists(Element(x, [1, 2, 3]), x > 5)'],
    description:
      'Negated existential quantifier (there does not exist): true when the predicate holds for no value.',
    signature: '(value, boolean) -> boolean',
    parameters: QUANTIFIER_PARAMETERS,
    lazy: true,
    operands: QUANTIFIER_OPERANDS,
    canonical: canonicalQuantifier('NotExists'),
    evaluate: (args, options) => {
      const result = evaluateExists(args, options);
      if (sym(result) === 'True') return options.engine.False;
      if (sym(result) === 'False') return options.engine.True;
      // A failed answer is the answer of the negation too.
      if (result !== undefined && !result.isValid) return result;
      return undefined;
    },
  },
  ExistsUnique: {
    examples: [
      'ExistsUnique(Element(x, [1, 2, 3]), x > 2)',
      'ExistsUnique(Element(x, [1, 2, 3]), x > 1)',
    ],
    description:
      'Unique existential quantifier (there exists exactly one value satisfying the predicate).',
    signature: '(value, boolean) -> boolean',
    parameters: QUANTIFIER_PARAMETERS,
    lazy: true,
    operands: QUANTIFIER_OPERANDS,
    canonical: canonicalQuantifier('ExistsUnique'),
    evaluate: evaluateExistsUnique,
  },
  ForAll: {
    examples: [
      'ForAll(Element(x, [1, 2, 3]), x > 0)',
      'ForAll(Element(n, Range(1, 10)), n^2 >= n)',
    ],
    description:
      'Universal quantifier (for all): true when the predicate holds for every value.',
    signature: '(value, boolean) -> boolean',
    parameters: QUANTIFIER_PARAMETERS,
    lazy: true,
    operands: QUANTIFIER_OPERANDS,
    canonical: canonicalQuantifier('ForAll'),
    evaluate: evaluateForAll,
  },
  NotForAll: {
    examples: ['NotForAll(Element(x, [1, 2, 3]), x > 1)'],
    description:
      'Negated universal quantifier (not for all): true when the predicate fails for at least one value.',
    signature: '(value, boolean) -> boolean',
    parameters: QUANTIFIER_PARAMETERS,
    lazy: true,
    operands: QUANTIFIER_OPERANDS,
    canonical: canonicalQuantifier('NotForAll'),
    evaluate: (args, options) => {
      const result = evaluateForAll(args, options);
      if (sym(result) === 'True') return options.engine.False;
      if (sym(result) === 'False') return options.engine.True;
      // A failed answer is the answer of the negation too.
      if (result !== undefined && !result.isValid) return result;
      return undefined;
    },
  },

  // Predicate application in First-Order Logic.
  // ["Predicate", "P", "x"] represents the predicate P applied to x.
  // This is semantically different from a function application: predicates
  // return boolean values and are used in logical formulas.
  // In LaTeX, P(x) inside a quantifier context parses to ["Predicate", "P", "x"].
  Predicate: {
    description: 'Apply a predicate to arguments, returning a boolean',
    signature: '(symbol, value+) -> boolean',
    lazy: true,
    // Predicates remain symbolic unless explicitly defined
    evaluate: (args, { engine: _engine }) => {
      if (args.length === 0) return undefined;
      const pred = args[0];
      if (!isSymbol(pred)) return undefined;
      // Could check if the predicate has a definition and evaluate it
      // For now, predicates remain symbolic
      return undefined;
    },
  },

  KroneckerDelta: {
    examples: ['KroneckerDelta(2, 2)', 'KroneckerDelta(2, 3)'],
    description:
      'Return 1 if the arguments are equal, 0 otherwise. With a single ' +
      'argument n, this is δ_{n,0}: 1 if n = 0, 0 otherwise.',
    signature: '(value+) -> integer',
    parameters: [
      {
        description:
          'A value compared with the others; the result stays unevaluated when the difference of two values is not a constant.',
        sample: '2',
      },
    ],
    evaluate: (args, { engine: ce }) => {
      // Three-valued equality of two arguments: 1 if equal, 0 if their
      // difference is a non-zero *constant*, and symbolic if the difference
      // still contains free variables (undetermined). Using `isEqual` directly
      // is wrong here: it reports two distinct free symbols as *unequal* even
      // though `x = y` is undetermined.
      const kron = (a: Expression, b: Expression): 0 | 1 | undefined => {
        if (a.isSame(b)) return 1;
        const diff = a.sub(b).simplify();
        if (diff.isSame(0)) return 1;
        // `isConstant` (lexical), not the dynamic-scope `unknowns`: inside a
        // function application a bound parameter counts as known to
        // `unknowns`, so `KroneckerDelta(w)` in a body wrongly returned 0
        // for a symbolic `w` (see the D2 comment on `Add` in arithmetic.ts).
        if (diff.isConstant) return 0; // non-zero constant
        return undefined; // depends on free variables → stay symbolic
      };

      if (args.length === 1) {
        // Unary KroneckerDelta(n) = δ_{n,0}: 1 if n = 0, 0 otherwise
        // (standard convention; matches Mathematica's KroneckerDelta[n]).
        const r = kron(args[0], ce.Zero);
        return r === undefined ? undefined : r === 1 ? ce.One : ce.Zero;
      }

      if (args.length === 2) {
        const r = kron(args[0], args[1]);
        return r === undefined ? undefined : r === 1 ? ce.One : ce.Zero;
      }

      // More than two arguments: they should all be equal. A definite
      // inequality gives 0; an undetermined comparison keeps it symbolic.
      let undetermined = false;
      for (let i = 1; i < args.length; i++) {
        const r = kron(args[0], args[i]);
        if (r === 0) return ce.Zero;
        if (r === undefined) undetermined = true;
      }
      return undetermined ? undefined : ce.One;
    },
  },

  // Iverson bracket
  Boole: {
    examples: ['Boole(3 > 2)', 'Boole([True, False, True])'],
    description:
      'Return 1 if the argument is true, 0 otherwise. Also known as the Iverson bracket',
    signature: '(broadcastable<boolean>) -> integer',
    parameters: [
      {
        description:
          'The proposition; one that is neither `True` nor `False` leaves the result unevaluated.',
        sample: 'x > 0',
      },
    ],
    // `Boole([True, False])` is `[1, 0]`: the bracket applies to each
    // element of a list of booleans. No other operator reads a boolean as a
    // number.
    evaluate: (args, { engine: ce }) => {
      // Only a definite truth value resolves; an undetermined predicate
      // (e.g. `Equal(x, y)` with free symbols) stays symbolic instead of 0.
      const s = sym(args[0]);
      if (s === 'True') return ce.One;
      if (s === 'False') return ce.Zero;
      return undefined;
    },
  },

  // Mathematica: `TrueQ`
  IsTrue: {
    examples: ['IsTrue(1 + 1 == 2)', 'IsTrue(x == 0)'],
    description: [
      'Return True if the argument evaluates to True, and False otherwise.',
      'A test that is neither True nor False, such as `x == 0` for an `x` with no value, gives False, so `Filter(xs, t => not IsTrue(t == 0))` keeps every element that is not known to be 0.',
      'For "not known to be false", write `not IsTrue(not p)`.',
    ],
    signature: '(any) -> boolean',
    parameters: [
      {
        description: 'The test, evaluated first.',
        sample: 'x == 0',
      },
    ],
    // An absent argument is not `True`: `IsTrue(Missing)` is `False`.
    missingBehavior: 'handle',
    evaluate: ([p], { engine: ce }) =>
      p !== undefined && sym(p) === 'True' ? ce.True : ce.False,
  },
};

/**
 * The options a quantifier evaluates its body with: the numeric request of
 * the quantifier, or nothing (an exact evaluation).
 *
 * The body is held, and a quantifier under `.N()` evaluates it with the
 * request, so that a comparison or a `Floor` in the body reads an exact
 * operand exactly, as it does at the top level.
 */
function numericRequest(
  numericApproximation: boolean | undefined
): { numericApproximation: true } | undefined {
  return numericApproximation ? { numericApproximation: true } : undefined;
}

/**
 * Evaluate ForAll over a finite domain.
 * ∀x∈S. P(x) is true iff P(x) is true for all x in S.
 *
 * Symbolic simplifications:
 * - ∀x. True → True
 * - ∀x. False → False
 * - ∀x. P (where P doesn't contain x) → P
 *
 * Nested quantifiers:
 * - ∀x∈S. Q(x) evaluates the inner quantifier Q once for each value of x,
 *   so ∀x∈S. ∃y∈T. P(x,y) is not the same as ∃y∈T. ∀x∈S. P(x,y)
 */
function evaluateForAll(
  args: ReadonlyArray<Expression>,
  {
    engine: ce,
    numericApproximation,
  }: { engine: ComputeEngine; numericApproximation?: boolean }
): Expression | undefined {
  if (args.length < 2) return undefined;
  const evalOptions = numericRequest(numericApproximation);

  const condition = args[0];
  const body = args[1];

  // Symbolic simplification: check if body is constant (doesn't depend on the variable)
  // A finite domain with no value makes `∀` true whatever the body.
  const canonicalBody = body.canonical;
  if (sym(canonicalBody) === 'True') return ce.True;
  if (sym(canonicalBody) === 'False')
    return hasEmptyFiniteDomain(condition, ce) ? ce.True : ce.False;

  // Check if body doesn't contain the quantified variable
  const condOp1 = isFunction(condition) ? condition.op1 : undefined;
  const variable = sym(condition) ?? (condOp1 ? sym(condOp1) : undefined);
  if (variable && !bodyContainsVariable(canonicalBody, variable)) {
    if (hasEmptyFiniteDomain(condition, ce)) return ce.True;
    // Body doesn't depend on x, so ∀x. P ≡ P. A quantifier is two-valued:
    // an absent body (`Missing`) is `False`, as the body of
    // a quantifier over a finite domain is (user decision 2026-11-02,
    // two-valued comparisons).
    const value = canonicalBody.evaluate(evalOptions);
    return isAbsentSymbol(value) ? ce.False : value;
  }

  // Try to extract a finite domain from the condition
  // An `Interval` is a set of real numbers: it is not enumerated
  const domainResult = extractFiniteDomainWithReason(condition, ce, 'reals');

  if (domainResult.status === 'success') {
    // A domain of one dimension: a nested quantifier in the body is
    // evaluated for each value of the variable. A counterexample decides
    // wherever it is; otherwise a failed answer is the result; otherwise an
    // undetermined answer keeps the quantifier unevaluated
    // (`foldQuantifierAnswers`).
    return evaluateQuantifierOverDomain(
      'ForAll',
      domainResult.variable,
      domainResult.values,
      body,
      ce,
      evalOptions
    );
  }

  // No finite domain - try evaluating the body
  const bodyEval = canonicalBody.evaluate(evalOptions);
  if (sym(bodyEval) === 'True') return ce.True;
  if (sym(bodyEval) === 'False') return ce.False;

  return undefined;
}

/**
 * Evaluate Exists over a finite domain.
 * ∃x∈S. P(x) is true iff P(x) is true for at least one x in S.
 *
 * Symbolic simplifications:
 * - ∃x. True → True
 * - ∃x. False → False
 * - ∃x. P (where P doesn't contain x) → P
 *
 * Nested quantifiers:
 * - ∃x∈S. Q(x) evaluates the inner quantifier Q once for each value of x
 */
function evaluateExists(
  args: ReadonlyArray<Expression>,
  {
    engine: ce,
    numericApproximation,
  }: { engine: ComputeEngine; numericApproximation?: boolean }
): Expression | undefined {
  if (args.length < 2) return undefined;
  const evalOptions = numericRequest(numericApproximation);

  const condition = args[0];
  const body = args[1];

  // Symbolic simplification: check if body is constant (doesn't depend on the variable)
  // A finite domain with no value makes `∃` false whatever the body.
  const canonicalBody = body.canonical;
  if (sym(canonicalBody) === 'True')
    return hasEmptyFiniteDomain(condition, ce) ? ce.False : ce.True;
  if (sym(canonicalBody) === 'False') return ce.False;

  // Check if body doesn't contain the quantified variable
  const condOp1 = isFunction(condition) ? condition.op1 : undefined;
  const variable = sym(condition) ?? (condOp1 ? sym(condOp1) : undefined);
  if (variable && !bodyContainsVariable(canonicalBody, variable)) {
    if (hasEmptyFiniteDomain(condition, ce)) return ce.False;
    // Body doesn't depend on x, so ∃x. P ≡ P. An absent body is `False`,
    // as for `ForAll` above.
    const value = canonicalBody.evaluate(evalOptions);
    return isAbsentSymbol(value) ? ce.False : value;
  }

  // Try to extract a finite domain from the condition
  // An `Interval` is a set of real numbers: it is not enumerated
  const domainResult = extractFiniteDomainWithReason(condition, ce, 'reals');

  if (domainResult.status === 'success') {
    // A domain of one dimension: a nested quantifier in the body is
    // evaluated for each value of the variable. A witness decides
    // wherever it is; otherwise a failed answer is the result; otherwise an
    // undetermined answer (a body with a free symbol, `x > n`) keeps the
    // quantifier unevaluated (`foldQuantifierAnswers`). Before, every answer
    // that was not `True` counted as `False`.
    return evaluateQuantifierOverDomain(
      'Exists',
      domainResult.variable,
      domainResult.values,
      body,
      ce,
      evalOptions
    );
  }

  // No finite domain - try evaluating the body
  const bodyEval = canonicalBody.evaluate(evalOptions);
  if (sym(bodyEval) === 'True') return ce.True;
  if (sym(bodyEval) === 'False') return ce.False;

  return undefined;
}

/** True when the condition of a quantifier gives a finite domain with no
 * value (`Element(x, Set())`, `Element(x, EmptySet)`). */
function hasEmptyFiniteDomain(
  condition: Expression,
  ce: ComputeEngine
): boolean {
  if (isFunction(condition, 'Element') && sym(condition.op2) === 'EmptySet')
    return true;
  const domain = extractFiniteDomainWithReason(condition, ce, 'reals');
  return domain.status === 'success' && domain.values.length === 0;
}

/**
 * Evaluate ExistsUnique over a finite domain.
 * ∃!x∈S. P(x) is true iff exactly one x in S satisfies P(x).
 */
function evaluateExistsUnique(
  args: ReadonlyArray<Expression>,
  {
    engine: ce,
    numericApproximation,
  }: { engine: ComputeEngine; numericApproximation?: boolean }
): Expression | undefined {
  if (args.length < 2) return undefined;
  const evalOptions = numericRequest(numericApproximation);

  const condition = args[0];
  const body = args[1];

  // Try to extract a finite domain from the condition
  // An `Interval` is a set of real numbers: it is not enumerated
  const domainResult = extractFiniteDomainWithReason(condition, ce, 'reals');

  if (domainResult.status === 'success') {
    let count = 0;
    let failed: Expression | undefined = undefined;
    let undetermined = false;
    // Evaluate body for each value in the domain using substitution
    for (const value of domainResult.values) {
      // Substitute the variable with the value, canonicalize, then evaluate
      // Note: body may be non-canonical due to lazy evaluation, so we need
      // to canonicalize the substituted expression before evaluation
      const substituted = substituteElement(
        body,
        domainResult.variable,
        value
      ).canonical;
      const result = substituted.evaluate(evalOptions);
      // An absent answer (`Missing`) reads as `False`, as for
      // `ForAll`/`Exists` (`foldQuantifierAnswers`): the logic is two-valued.
      const s = sym(result);

      if (s === 'True') {
        count++;
        if (count > 1) return ce.False; // More than one witness
      } else if (s !== 'False' && s !== 'Missing') {
        // A second witness after this answer still decides (`False`), so
        // the walk goes on. Otherwise the first failed answer is the result,
        // and an undetermined answer keeps the quantifier unevaluated, as
        // for `Exists` (`foldQuantifierAnswers`).
        if (!result.isValid)
          failed ??= result.operator === 'Error' ? result : result.errors[0];
        else undetermined = true;
      }
    }
    if (failed !== undefined) return failed;
    if (undetermined) return undefined;
    return count === 1 ? ce.True : ce.False;
  }

  return undefined;
}

export const LOGIC_FUNCTION_LIBRARY: SymbolDefinitions = {
  /**
   * Convert a boolean expression to Conjunctive Normal Form (CNF).
   * CNF is a conjunction (And) of disjunctions (Or) of literals.
   * A literal is either a variable or its negation.
   *
   * Example: (A ∨ B) ∧ (¬A ∨ C)
   */
  ToCNF: {
    examples: ['ToCNF((a and b) or c)', 'ToCNF(Implies(p, q))'],
    description:
      'Convert a boolean expression to conjunctive normal form (CNF), an AND of ORs.',
    signature: '(boolean) -> boolean',
    parameters: [
      {
        description: 'The boolean expression to convert.',
        sample: '(a and b) or c',
      },
    ],
    evaluate: ([expr], { engine: ce }) => {
      if (!expr) return undefined;
      return toCNF(expr.evaluate(), ce);
    },
  },

  /**
   * Convert a boolean expression to Disjunctive Normal Form (DNF).
   * DNF is a disjunction (Or) of conjunctions (And) of literals.
   * A literal is either a variable or its negation.
   *
   * Example: (A ∧ B) ∨ (¬A ∧ C)
   */
  ToDNF: {
    examples: ['ToDNF((a or b) and c)'],
    description:
      'Convert a boolean expression to disjunctive normal form (DNF), an OR of ANDs.',
    signature: '(boolean) -> boolean',
    parameters: [
      {
        description: 'The boolean expression to convert.',
        sample: '(a or b) and c',
      },
    ],
    evaluate: ([expr], { engine: ce }) => {
      if (!expr) return undefined;
      return toDNF(expr.evaluate(), ce);
    },
  },

  /**
   * Check if a boolean expression is satisfiable.
   *
   * Returns `True` if there exists an assignment of truth values to variables
   * that makes the expression true, `False` if no such assignment exists.
   *
   * **Performance**: Computes the truth table, 32 rows with one bitwise
   * operation, with O(2^n) complexity (`isSatisfiable()`).
   * Limited to 20 variables; larger expressions return unevaluated.
   */
  IsSatisfiable: {
    examples: [
      'IsSatisfiable(p and not p)',
      'IsSatisfiable(p and (q or not p))',
    ],
    description: [
      'Return `True` when some assignment of truth values to the variables of a boolean expression makes it true, `False` otherwise.',
      'The search tries every assignment: O(2^n) for n variables, at most 20 variables.',
    ],
    signature: '(boolean) -> boolean',
    parameters: [
      {
        description:
          'The boolean expression; with more than 20 variables, or with an operand that is not a symbol or a connective (a comparison such as `x > 0`), the result stays unevaluated.',
        sample: 'p and not q',
      },
    ],
    evaluate: ([expr], { engine: ce }) => {
      if (!expr) return undefined;
      return isSatisfiable(expr, ce);
    },
  },

  /**
   * Check if a boolean expression is a tautology.
   *
   * Returns `True` if the expression is true for all possible assignments
   * of truth values to variables, `False` otherwise.
   *
   * **Performance**: Computes the truth table, 32 rows with one bitwise
   * operation, with O(2^n) complexity (`isTautology()`).
   * Limited to 20 variables; larger expressions return unevaluated.
   */
  IsTautology: {
    examples: ['IsTautology(p or not p)', 'IsTautology(p or q)'],
    description: [
      'Return `True` when a boolean expression is true for every assignment of truth values to its variables, `False` otherwise.',
      'The search tries every assignment: O(2^n) for n variables, at most 20 variables.',
    ],
    signature: '(boolean) -> boolean',
    parameters: [
      {
        description:
          'The boolean expression; with more than 20 variables, or with an operand that is not a symbol or a connective (a comparison such as `x > 0`), the result stays unevaluated.',
        sample: 'p or not p',
      },
    ],
    evaluate: ([expr], { engine: ce }) => {
      if (!expr) return undefined;
      return isTautology(expr, ce);
    },
  },

  /**
   * Generate a truth table for a boolean expression.
   *
   * Returns a `List` of `List`s, where the first row contains column headers
   * (variable names followed by "Result") and subsequent rows contain the
   * truth values for each assignment.
   *
   * **Performance**: Generates all 2^n rows with O(2^n) time and space.
   * Limited to 10 variables (stricter than SAT/tautology checks due to
   * memory requirements); larger expressions return unevaluated.
   *
   * @example
   * TruthTable(["And", "A", "B"]) returns:
   * [["List", "A", "B", "Result"],
   *  ["List", False, False, False],
   *  ["List", False, True, False],
   *  ["List", True, False, False],
   *  ["List", True, True, True]]
   */
  TruthTable: {
    examples: ['TruthTable(p and q)'],
    description: [
      'Return the truth table of a boolean expression, as a list of rows.',
      'The first row holds the names of the variables and `"Result"`; each other row holds one assignment of truth values and the value of the expression.',
      'O(2^n) rows for n variables, at most 10 variables.',
    ],
    signature: '(boolean) -> list',
    parameters: [
      {
        description:
          'The boolean expression; with more than 10 variables, or with an operand that is not a symbol or a connective (a comparison such as `x > 0`), the result stays unevaluated.',
        sample: 'p and q',
      },
    ],
    evaluate: ([expr], { engine: ce }) => {
      if (!expr) return undefined;
      return generateTruthTable(expr, ce);
    },
  },

  /**
   * Find all prime implicants of a boolean expression.
   *
   * A prime implicant is a minimal product term (conjunction of literals)
   * that implies the expression. Uses the Quine-McCluskey algorithm.
   *
   * **Performance**: O(3^n) worst case, limited to 12 variables.
   *
   * @example
   * PrimeImplicants(["Or", ["And", "A", "B"], ["And", "A", ["Not", "B"]]]])
   * → [A] (both AB and A¬B simplify to just A)
   */
  PrimeImplicants: {
    examples: ['PrimeImplicants((a and b) or (not a and c) or (b and c))'],
    description: [
      'Return the list of the prime implicants of a boolean expression: the minimal conjunctions of literals that imply it.',
      'Uses the Quine-McCluskey algorithm, at most 12 variables.',
    ],
    signature: '(boolean) -> list',
    parameters: [
      {
        description:
          'The boolean expression; with more than 12 variables, or with an operand that is not a symbol or a connective (a comparison such as `x > 0`), the result stays unevaluated.',
        sample: '(a and b) or (a and not b)',
      },
    ],
    evaluate: ([expr], { engine: ce }) => {
      if (!expr) return undefined;
      const result = findPrimeImplicants(expr, ce);
      if (result === null) {
        return ce._fn('PrimeImplicants', [expr]);
      }
      return ce._fn('List', result);
    },
  },

  /**
   * Find all prime implicates of a boolean expression.
   *
   * A prime implicate is a minimal sum term (disjunction of literals)
   * that is implied by the expression. These are the minimal clauses in CNF.
   *
   * **Performance**: O(3^n) worst case, limited to 12 variables.
   *
   * @example
   * PrimeImplicates(["And", "A", "B"])
   * → [A, B] (the expression implies both A and B separately)
   */
  PrimeImplicates: {
    examples: ['PrimeImplicates((a or b) and (not a or c))'],
    description: [
      'Return the list of the prime implicates of a boolean expression: the minimal disjunctions of literals that it implies.',
      'Uses the Quine-McCluskey algorithm, at most 12 variables.',
    ],
    signature: '(boolean) -> list',
    parameters: [
      {
        description:
          'The boolean expression; with more than 12 variables, or with an operand that is not a symbol or a connective (a comparison such as `x > 0`), the result stays unevaluated.',
        sample: 'a and b',
      },
    ],
    evaluate: ([expr], { engine: ce }) => {
      if (!expr) return undefined;
      const result = findPrimeImplicates(expr, ce);
      if (result === null) {
        return ce._fn('PrimeImplicates', [expr]);
      }
      return ce._fn('List', result);
    },
  },

  /**
   * Convert a boolean expression to minimal Disjunctive Normal Form (DNF).
   *
   * Uses the Quine-McCluskey algorithm to find prime implicants, then
   * selects a cover. The result is a disjunction of conjunctions
   * of literals built from the prime implicants, with the fewest terms
   * (`findMinimalCover()` in `logic-analysis.ts`).
   *
   * **Performance**: O(3^n) worst case, limited to 12 variables.
   *
   * @example
   * MinimalDNF(["Or", ["And", "A", "B"], ["And", "A", ["Not", "B"]], ["And", ["Not", "A"], "B"]])
   * → ["Or", "A", "B"] (simplified from 3 terms to 2)
   */
  MinimalDNF: {
    examples: ['MinimalDNF((a and b) or (a and not b) or (not a and b))'],
    description: [
      'Return a minimal disjunctive normal form (DNF) of a boolean expression: an OR of ANDs of its prime implicants with the fewest terms (for a large expression, the search for the fewest can stop at a budget and give a few more).',
      'Uses the Quine-McCluskey algorithm, at most 12 variables.',
    ],
    signature: '(boolean) -> boolean',
    parameters: [
      {
        description:
          'The boolean expression to minimize; with more than 12 variables, or with an operand that is not a symbol or a connective (a comparison such as `x > 0`), the result stays unevaluated.',
        sample: '(a and b) or (a and not b) or (not a and b)',
      },
    ],
    evaluate: ([expr], { engine: ce }) => {
      if (!expr) return undefined;
      const result = minimalDNF(expr, ce);
      if (result === null) {
        return ce._fn('MinimalDNF', [expr]);
      }
      return result;
    },
  },

  /**
   * Convert a boolean expression to minimal Conjunctive Normal Form (CNF).
   *
   * Uses the Quine-McCluskey algorithm to find prime implicates, then
   * selects a cover. The result is a conjunction of disjunctions
   * of literals built from the prime implicates, with the fewest clauses
   * (`findMinimalCover()` in `logic-analysis.ts`).
   *
   * **Performance**: O(3^n) worst case, limited to 12 variables.
   *
   * @example
   * MinimalCNF(["Or", ["And", "A", "B"], ["And", "A", ["Not", "B"]]])
   * → A (the expression simplifies to just A)
   */
  MinimalCNF: {
    examples: ['MinimalCNF((a or b) and (a or not b))'],
    description: [
      'Return a minimal conjunctive normal form (CNF) of a boolean expression: an AND of ORs of its prime implicates with the fewest clauses (for a large expression, the search for the fewest can stop at a budget and give a few more).',
      'Uses the Quine-McCluskey algorithm, at most 12 variables.',
    ],
    signature: '(boolean) -> boolean',
    parameters: [
      {
        description:
          'The boolean expression to minimize; with more than 12 variables, or with an operand that is not a symbol or a connective (a comparison such as `x > 0`), the result stays unevaluated.',
        sample: '(a or b) and (a or not b)',
      },
    ],
    evaluate: ([expr], { engine: ce }) => {
      if (!expr) return undefined;
      const result = minimalCNF(expr, ce);
      if (result === null) {
        return ce._fn('MinimalCNF', [expr]);
      }
      return result;
    },
  },
};

registerResultStorage([LOGIC_LIBRARY], { IsTrue: 'boolean' });

// Exhaust the concrete boolean domain. Symbolic propositions and lists
// have different representations and cannot use this value contract.
const truthCases = [
  { args: [false], expected: false },
  { args: [true], expected: true },
];
registerValueFamily([LOGIC_LIBRARY, LOGIC_FUNCTION_LIBRARY], {
  Not: [
    { args: [false], expected: true },
    { args: [true], expected: false },
  ],
  ToCNF: truthCases,
  ToDNF: truthCases,
  IsSatisfiable: truthCases,
  IsTautology: truthCases,
  MinimalCNF: truthCases,
  MinimalDNF: truthCases,
});
