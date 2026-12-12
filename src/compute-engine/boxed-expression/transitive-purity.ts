/**
 * Purity that follows what an expression reads.
 *
 * `isPure` of an expression looks at the expression only: a symbol is pure
 * also when its stored value is an unevaluated impure call (`r` holds
 * `Random()`), and a call of a sequence is pure also when the recurrence of
 * the sequence draws a random number. An evaluation of such an expression
 * can give another value each time. `isTransitivelyPure()` also reads:
 *
 * - the value of each symbol: the value that an evaluation reads now
 *   (through the scope chain, so also the argument of a call frame), and
 *   the value that its definition holds,
 * - the body of each function that has a lambda definition, and the stored
 *   function value of a call such as `h(x)` for `h := z ↦ 2z`,
 * - the expressions that a `subscriptEvaluate` handler evaluates, when the
 *   module that made the handler registered them
 *   (`setSubscriptEvaluateReads()`). A sequence `a_n := …` registers its
 *   recurrence, its base values and its constraints.
 *
 * A `subscriptEvaluate` handler that registered nothing is taken as pure,
 * as the `evaluate` handler of a library function is: its effects are not
 * known here.
 *
 * The values are read, never evaluated. This module imports only the type
 * guards, so that a low-level module (for example `constraint-subject.ts`)
 * can use it without an import cycle.
 */
import type { Expression } from '../global-types.js';
import { isDictionary, isFunction, isSymbol } from './type-guards.js';
import { isPureEffectSet } from '../../common/type/effects.js';
import type { EffectSet } from '../../common/type/types.js';

/**
 * True when a second evaluation of each expression of `roots` gives the
 * value of the first, in the same state of the engine (no value written, no
 * definition changed, the same scope): no expression that it holds, or that
 * a symbol in it holds as its value, states an effect (`random`, `time`,
 * `console`...), which a second evaluation would have again.
 *
 * An expression whose effects are not known (`'any'`) is accepted, unlike
 * `isTransitivelyPure()`, only when they come from its operands, which the
 * walk checks too: it is a call of a name that has no implementation (no
 * definition, or an operator definition with no handler and no body), whose
 * evaluation gives the call again, a call of a pure operator (a `List`
 * that holds such a call), or a dictionary. Any other call whose effects are not known is
 * refused: an operator of the host declared `pure: false`, a function whose
 * body is not known here, a call of a function value (`r(u)`, where the
 * unknown effects of `u` hide the draw of `r`).
 *
 * `checked` holds the expressions already found free of effects: pass the
 * same set to check several expressions in the same state, and each one is
 * read once. The set is cleared when the answer is `false`, because the walk
 * then stops before it reads the expressions below those it added.
 */
export function repeatsWithoutEffect(
  roots: ReadonlyArray<Expression>,
  checked: Set<unknown>
): boolean {
  const stack: Expression[] = [];
  const push = (e: Expression | null | undefined): void => {
    if (e !== undefined && e !== null && !checked.has(e)) stack.push(e);
  };
  const refuse = (): false => {
    checked.clear();
    return false;
  };
  for (const root of roots) push(root);
  while (stack.length > 0) {
    const e = stack.pop()!;
    if (checked.has(e)) continue;
    const effects = e.effects;
    if (
      effects === 'any'
        ? isFunction(e)
          ? !headHasNoEffect(e)
          : // A dictionary adds no effect to those of its values.
            !isDictionary(e)
        : effects !== undefined && effects.length > 0
    )
      return refuse();
    checked.add(e);
    if (isDictionary(e)) {
      for (const value of e.values) push(value);
      continue;
    }
    if (!isSymbol(e) && !isFunction(e)) continue;
    // What an evaluation reads, as `isTransitivelyPure()` follows it: the
    // canonical form of a value that is not canonical, the value of a
    // symbol and of its definition, the expressions that a
    // `subscriptEvaluate` handler evaluates, and the body of a called
    // function.
    if (!e.isCanonical && !e.isStructural) {
      const canonical = e.canonical;
      if (!canonical.isCanonical && !canonical.isStructural) return refuse();
      push(canonical);
      continue;
    }
    const valueDef = e.valueDefinition;
    // The value that an evaluation of the symbol reads now: in a call frame,
    // a parameter reads the argument of the call, and a free name reads the
    // value of the definition that its name resolves to, also when it was
    // boxed before that definition was made. The value of an operator name
    // is a new `Operator` expression at each read: its definition is read
    // below.
    if (isSymbol(e) && e.operatorDefinition === undefined) push(e.value);
    if (valueDef !== undefined && !checked.has(valueDef)) {
      checked.add(valueDef);
      push(valueDef.value);
      const handler = valueDef.subscriptEvaluate;
      if (handler !== undefined) {
        const reads = SUBSCRIPT_EVALUATE_READS.get(handler);
        if (reads !== undefined) for (const r of reads()) push(r);
      }
    }
    const operatorDef = e.operatorDefinition;
    if (operatorDef !== undefined && !checked.has(operatorDef)) {
      // An operator named as a callback (`Map(Tick, xs)`) runs when the call
      // that receives it does, and its name carries no effect: its own
      // effects are read here.
      if (!operatorAddsNoEffect(operatorDef)) return refuse();
      checked.add(operatorDef);
      push(operatorDef.lambda?.body);
    }
    // A store-backed list holds numbers only, and a read of its `ops`
    // makes an expression for each element. Other written-out data
    // (`_isLiteralData()`) holds no symbol and no call.
    if (isFunction(e) && e._numericStore === undefined && !e._isLiteralData())
      for (const op of e.ops) push(op);
  }
  return true;
}

/** True when the operator of the call `e` adds no effect of its own to those
 * of its operands: its name has no definition, or an operator definition
 * that adds none (`operatorAddsNoEffect()`). The head of a call of a
 * function value (a value definition) is not such an operator. */
function headHasNoEffect(e: Expression): boolean {
  if (e.valueDefinition !== undefined) return false;
  const op = e.operatorDefinition;
  return op === undefined || operatorAddsNoEffect(op);
}

/** True when the operator definition `op` adds no effect of its own: its
 * own effects are pure, or it has no code that runs (no handler, no body
 * and no collection handlers: an inert call such as `sinn(0)`). */
function operatorAddsNoEffect(op: {
  effects: EffectSet | undefined;
  evaluate?: unknown;
  evaluateAsync?: unknown;
  lambda?: unknown;
  collection?: unknown;
}): boolean {
  if (isPureEffectSet(op.effects)) return true;
  return (
    op.evaluate === undefined &&
    op.evaluateAsync === undefined &&
    op.lambda === undefined &&
    op.collection === undefined
  );
}

/** For a `subscriptEvaluate` handler, a function that returns the
 *  expressions that the handler evaluates. */
const SUBSCRIPT_EVALUATE_READS = new WeakMap<
  object,
  () => readonly (Expression | null | undefined)[]
>();

/**
 * Record the expressions that the `subscriptEvaluate` handler `handler`
 * evaluates, for `isTransitivelyPure()`. `reads` is called each time a
 * symbol with this handler is checked: it returns the expressions as they
 * are at that time (a recurrence can be parsed after the handler is made).
 * A `null` or `undefined` item is ignored.
 */
export function setSubscriptEvaluateReads(
  handler: object,
  reads: () => readonly (Expression | null | undefined)[]
): void {
  SUBSCRIPT_EVALUATE_READS.set(handler, reads);
}

/**
 * The expressions that the `subscriptEvaluate` handler `handler` evaluates,
 * as they are now, or `undefined` when no module registered them
 * (`setSubscriptEvaluateReads()`). A `null` or `undefined` item is to be
 * ignored. The dependency snapshot of a memo
 * (`snapshotMemoDeps()` in `collection-element-memo.ts`) follows them, so
 * that a memo of `k ↦ B_k` is outdated when the recurrence of `B` reads a
 * symbol whose value changed.
 */
export function subscriptEvaluateReads(
  handler: object
): readonly (Expression | null | undefined)[] | undefined {
  return SUBSCRIPT_EVALUATE_READS.get(handler)?.();
}

/**
 * True when an evaluation of `expr` cannot run a side effect and cannot
 * give another value at a second evaluation: `expr` is pure (`isPure`), and
 * so is each expression that it reads, followed to any depth (see the
 * description of this module).
 *
 * Each definition and each expression is read one time only, so a cycle
 * (a recursive function, a sequence whose recurrence reads the sequence,
 * two symbols whose values read each other) stops. `visited` holds the
 * definitions and the expressions that were read: pass the same set to
 * check several expressions as one.
 *
 * The arithmetic of `.N()` calls this function for each symbol operand, so
 * a number and a symbol that has no value, no handler and no function body
 * are answered with no walk. A store-backed list (`ce.list()`) holds
 * numbers only: its elements are not read, because a read of its `ops`
 * makes an expression for each element.
 *
 * `knownPure` names the expressions that the caller has already found
 * transitively pure in the same state: the walk does not enter them.
 */
export function isTransitivelyPure(
  expr: Expression,
  visited?: Set<unknown>,
  knownPure?: (e: Expression) => boolean
): boolean {
  if (!isFunction(expr)) {
    if (!isSymbol(expr)) return expr.isPure === true;
    if (visited === undefined) {
      const def = expr.valueDefinition;
      if (
        def === undefined
          ? expr.operatorDefinition?.lambda === undefined
          : def.value === undefined &&
            def.subscriptEvaluate === undefined &&
            expr.value === undefined
      )
        return expr.isPure === true;
    }
  }
  const seen = visited ?? new Set<unknown>();
  const stack: Expression[] = [expr];
  const push = (e: Expression | null | undefined): void => {
    if (e !== undefined && e !== null && !seen.has(e)) stack.push(e);
  };
  // The expressions below a held operand position that discharges effects
  // (the body of `WithRandomSeed(seed, body)` discharges `random`). The
  // operator evaluates such an operand under itself, and the effects of the
  // operator (`isPure`) already include the effects of the whole operand,
  // less the discharged labels. So when the operator is pure, no expression
  // of that operand has an effect that is not discharged, and their `isPure`
  // is not checked: `RandomChoice(…)` in the body of a pure `WithRandomSeed`
  // is impure alone, but its draws come from the seeded frame and are the
  // same at each evaluation. What these expressions READ (the value of a
  // symbol, the body of a function) is not part of that projection, so it
  // is checked as usual. An expression of this set that is also read in
  // another place is checked again there.
  const discharged = new Set<Expression>();
  const pending: Expression[] = [];
  const pushDischarged = (e: Expression): void => {
    if (!seen.has(e) && !discharged.has(e)) pending.push(e);
  };
  while (stack.length > 0 || pending.length > 0) {
    const fromDischarged = stack.length === 0;
    const e = fromDischarged ? pending.pop()! : stack.pop()!;
    if (seen.has(e)) continue;
    if (fromDischarged) {
      if (discharged.has(e)) continue;
      discharged.add(e);
    } else {
      seen.add(e);
      if (e.isPure !== true) return false;
    }
    // An expression below the root that the caller already found
    // transitively pure in the current state (`knownPure`) is not entered:
    // what it reads was checked by that walk.
    if (knownPure !== undefined && e !== expr && knownPure(e)) continue;
    // A value that is not canonical (`ce.declare('u', {value: …})` with a
    // raw value) is not bound: its symbols have no definition. An
    // evaluation reads its canonical form, so that form is checked.
    if ((isSymbol(e) || isFunction(e)) && !e.isCanonical && !e.isStructural) {
      // A canonical form that is not canonical either (a call whose
      // `canonical` handler declines stays a raw tree) is a new object at
      // each read of `.canonical`, so the walk would never end.
      // Its evaluation is not known: it is read as impure.
      const canonical = e.canonical;
      if (!canonical.isCanonical && !canonical.isStructural) return false;
      if (fromDischarged) pushDischarged(canonical);
      else push(canonical);
      continue;
    }

    // The definition that a symbol or a call is bound to. A call whose
    // operator is a symbol with a value (`h(x)`) is bound to the value
    // definition of that symbol.
    const valueDef =
      isSymbol(e) || isFunction(e) ? e.valueDefinition : undefined;
    // The value that an evaluation of the symbol reads now. It is not
    // always the value of the definition: in a call frame, a parameter
    // reads the argument of the call.
    if (valueDef !== undefined && isSymbol(e)) push(e.value);
    if (valueDef !== undefined && !seen.has(valueDef)) {
      seen.add(valueDef);
      push(valueDef.value);
      const handler = valueDef.subscriptEvaluate;
      if (handler !== undefined) {
        const reads = SUBSCRIPT_EVALUATE_READS.get(handler);
        if (reads !== undefined) for (const r of reads()) push(r);
      }
    }
    const operatorDef =
      isSymbol(e) || isFunction(e) ? e.operatorDefinition : undefined;
    if (operatorDef !== undefined && !seen.has(operatorDef)) {
      seen.add(operatorDef);
      push(operatorDef.lambda?.body);
    }

    // A store-backed list (`ce.list()`) holds numbers only, which are pure,
    // and a read of its `ops` makes an expression for each element. Other
    // written-out data (`_isLiteralData()`: a library `List` or `Tuple` of
    // number and string literals) holds no symbol and no call, so its
    // elements are not read either.
    if (isFunction(e) && e._numericStore === undefined && !e._isLiteralData()) {
      const discharges =
        operatorDef?.lazy === true ? operatorDef.discharges : undefined;
      e.ops.forEach((op, i) => {
        if (fromDischarged || (discharges?.[i]?.length ?? 0) > 0)
          pushDischarged(op);
        else push(op);
      });
    }
  }
  return true;
}
