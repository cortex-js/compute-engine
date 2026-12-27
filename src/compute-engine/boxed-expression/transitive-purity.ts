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
 * A `Symbol` call is read as impure: the symbol whose value it reads is
 * known only once its name is computed (`readsComputedName()`).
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
    if (readsComputedName(e)) return refuse();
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

/**
 * Whether every write in `expr` stays in it, so that its evaluation changes
 * no scope that outlives it: each `Declare` declares a local of a scoped
 * node inside `expr` (a block, a comprehension), each `Assign` writes a name
 * that such a scope binds, and no other node adds a `scope` effect of its
 * own (a call of a function that writes outside it, an `Assume`). The body
 * of a function literal is not entered: it is judged by the arrow of the
 * literal, and a call that applies the literal adds the effects of that
 * arrow, which this test sees. A comprehension whose body is
 * `do { let b = bit(k, q); … }` is such an expression.
 */
function writesStayInside(expr: Expression): boolean {
  // Each node with the names that the scopes of its ancestors inside `expr`
  // bind (`undefined` above the first scope). An `Assign` resolves its
  // target by name from the innermost scope, so a target that one of these
  // scopes binds is a local of `expr`.
  const stack: [Expression, ReadonlySet<string> | undefined][] = [
    [expr, undefined],
  ];
  const hasScope = (e: Expression): boolean => {
    const effects = e.effects;
    return effects === 'any' || (effects?.includes('scope') ?? false);
  };
  while (stack.length > 0) {
    const [e, names] = stack.pop()!;
    if (!isFunction(e)) {
      // A dictionary is not entered: one whose values write a scope is
      // taken to write outside.
      if (hasScope(e)) return false;
      continue;
    }
    if (e._numericStore !== undefined) continue;
    if (e.operator === 'Function') continue;
    const scope = e.localScope;
    let below = names;
    if (scope !== undefined) {
      const inner = new Set(names);
      for (const name of scope.bindings.keys()) inner.add(name);
      below = inner;
    }
    if (e.operator === 'Assign' || e.operator === 'Declare') {
      const target = e.op1;
      if (!isSymbol(target)) return false;
      // A `Declare` declares in the scope that encloses it.
      if (e.operator === 'Declare' && names === undefined) return false;
      if (e.operator === 'Assign' && names?.has(target.symbol) !== true)
        return false;
      // The value of the write is checked as any other node.
      for (const op of e.ops.slice(1)) stack.push([op, below]);
      continue;
    }
    // A node that has `scope` with no operand that has it adds it itself, and
    // so does a call of a function whose arrow states it.
    const own = e.operatorDefinition?.effects;
    if (own === 'any' || own?.includes('scope')) return false;
    if (hasScope(e) && !e.ops.some(hasScope)) return false;
    for (const op of e.ops) stack.push([op, below]);
  }
  return true;
}

/** Whether the only impurity of the effects of `e` is `scope`. */
function writesOnlyScope(e: Expression): boolean {
  const effects = e.effects;
  return (
    effects !== 'any' &&
    isPureEffectSet(effects?.filter((label) => label !== 'scope'))
  );
}

/**
 * Whether `e` is a `Symbol` call, also qualified (`Apply(Module(Symbol),
 * …)`). A canonical call computes its name: a name written out is the symbol
 * itself. Its evaluation reads the value of the symbol that the name makes,
 * which is not known before the name is computed, so the walks read it as
 * impure.
 */
export function readsComputedName(e: Expression): boolean {
  if (!isFunction(e)) return false;
  if (e.operator === 'Symbol') return true;
  return (
    e.operator === 'Apply' &&
    isFunction(e.op1, 'Module') &&
    e.op1.nops === 1 &&
    isSymbol(e.op1.op1, 'Symbol')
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
 * In the body of a function whose arrow has no `scope` effect, a write
 * (`Declare`, `Assign`) is not an impurity: inference proved that it stays
 * in the call, so `function mk(s) { let p = s; p }` is pure, as its calls
 * are.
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
  return readsOnly(expr, visited, knownPure);
}

/**
 * True when an evaluation of `expr` writes no variable that outlives it. It
 * can have another effect, such as `random` or `network`. Unknown effects
 * (`any`) can write a variable (`docs/EFFECTS-MODEL.md`): so can a host
 * function declared `pure: false`, which states no effect.
 *
 * The walk is that of `isTransitivelyPure()`. A call with unknown effects is
 * accepted when they are not those of its operator: they come from its
 * operands, which the walk reads too. It does not test the effects in an
 * operand that the operator discharges (`WithRandomSeed`), so that call is
 * refused.
 */
export function writesNoVariable(expr: Expression): boolean {
  return readsOnly(expr, undefined, undefined, (e, confined) => {
    const effects = e.effects;
    if (effects !== 'any') return confined || !effects?.includes('scope');
    if (!isFunction(e) || e.valueDefinition !== undefined) return false;
    const def = e.operatorDefinition;
    if (def?.discharges !== undefined) return false;
    return def?.effects !== 'any' && !def?.effects?.includes('scope');
  });
}

/**
 * False when a second evaluation of `expr` can give another value because an
 * expression that it reads states the effect `random`, `entropy` or `time`.
 *
 * The walk is that of `isTransitivelyPure()`. Another effect, such as
 * `console`, is accepted. Unknown effects (`any`) are accepted too, and what
 * the expression reads is still checked: they are those of a call of a
 * function that is declared with no body, or of a host function declared
 * `pure: false`.
 *
 * The walk does not enter an expression below `expr` for which `skip` is true:
 * the value of such a symbol is not read.
 */
export function readsNoChangingValue(
  expr: Expression,
  skip?: (e: Expression) => boolean
): boolean {
  return readsOnly(expr, undefined, skip, ({ effects }) => {
    if (effects === undefined || effects === 'any') return true;
    return !effects.some(
      (label) => label === 'random' || label === 'entropy' || label === 'time'
    );
  });
}

/** The walk of `isTransitivelyPure()`. `accepts` tells whether an expression
 * that is not pure is accepted; `confined` is true for one in the body of a
 * function whose writes stay in the call. */
function readsOnly(
  expr: Expression,
  visited?: Set<unknown>,
  knownPure?: (e: Expression) => boolean,
  accepts: (e: Expression, confined: boolean) => boolean = () => false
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
  // The expressions of the body of a function whose arrow has no `scope`
  // effect (`pushBody()`). Their own effects count the `scope` of
  // each `Declare` and `Assign`, as every runtime walk does, but inference
  // proved that the writes stay in the call ("Scope writes",
  // `docs/EFFECTS-MODEL.md`): an application of the function writes no scope
  // that outlives it, so `scope` is not an impurity there. The other labels
  // are, and what these expressions read is checked as usual.
  const confined = new Set<Expression>();
  const pushBody = (
    body: Expression | null | undefined,
    effects: EffectSet | undefined
  ): void => {
    if (body === undefined || body === null) return;
    if (effects !== 'any' && !(effects ?? []).includes('scope'))
      confined.add(body);
    push(body);
  };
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
      if (readsComputedName(e)) return false;
      if (
        e.isPure !== true &&
        !confined.has(e) &&
        writesOnlyScope(e) &&
        writesStayInside(e)
      )
        confined.add(e);
      if (
        e.isPure !== true &&
        !(confined.has(e) && writesOnlyScope(e)) &&
        !accepts(e, confined.has(e))
      )
        return false;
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
      pushBody(operatorDef.lambda?.body, operatorDef.effects);
    }

    // A store-backed list (`ce.list()`) holds numbers only, which are pure,
    // and a read of its `ops` makes an expression for each element. Other
    // written-out data (`_isLiteralData()`: a library `List` or `Tuple` of
    // number and string literals) holds no symbol and no call, so its
    // elements are not read either.
    if (isFunction(e) && e._numericStore === undefined && !e._isLiteralData()) {
      const discharges =
        operatorDef?.lazy === true ? operatorDef.discharges : undefined;
      // The body of a function literal is judged by the arrow of the
      // literal, the operands of a node of a confined body as that node.
      const literal = isFunction(e, 'Function')
        ? (e._literalArrowEffects?.() ?? undefined)
        : undefined;
      e.ops.forEach((op, i) => {
        if (fromDischarged || (discharges?.[i]?.length ?? 0) > 0)
          pushDischarged(op);
        else if (isFunction(e, 'Function')) {
          if (i === 0) pushBody(op, literal);
          else push(op);
        } else {
          if (confined.has(e) && !seen.has(op)) confined.add(op);
          push(op);
        }
      });
    }
  }
  return true;
}
