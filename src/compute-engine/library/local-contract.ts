import type { Type } from '../../common/type/types.js';
import { reduceType } from '../../common/type/reduce.js';
import {
  descendIntoConstructor,
  isBareCutOnDescent,
  isCutOnDescent,
  unfoldAliasOnDescent,
  type AliasDescent,
} from '../../common/type/utils.js';
import type {
  BoxedValueDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';
import {
  isStoredPlace,
  tuplePatternNames,
} from '../boxed-expression/tuple-pattern.js';
import {
  isDictionary,
  isFunction,
  isString,
  isSymbol,
  sym,
} from '../boxed-expression/type-guards.js';
import { initializationType } from '../boxed-expression/proved-absent-domain.js';
import { initializeLocalContract } from '../boxed-expression/boxed-value-definition.js';
import {
  hasRunTimeDictionaryEntries,
  isMappedNumberApplication,
  mapsOverUntypedOperand,
  mapsPointOverUntypedOperand,
} from '../boxed-expression/validate.js';
import { DefinitionRestorePoint } from '../boxed-expression/definition-restore-point.js';

/**
 * The static type of each leaf of the destructuring pattern `pattern` (a
 * `Tuple` of names, `_` and nested patterns), read from the matching
 * position of the tuple type `t`. A nested pattern descends into the nested
 * tuple type; `_` and `Nothing` bind nothing; a leaf whose component type is
 * `unknown` is left out. A union type is read arm by arm: the arms that are
 * tuples of the pattern's shape are read, the other arms are skipped (a value
 * of such an arm fails the destructuring at run time and writes no leaf), and
 * each leaf's types from the read arms are joined; a leaf left out by one
 * arm is left out of the join. The result is `undefined` when `t` (or, for a
 * union, every arm) is not a tuple of the pattern's shape at some level,
 * since the run-time destructuring is atomic: a shape mismatch anywhere in
 * the pattern writes no leaf at all (`bindTuplePattern`).
 */
export function tuplePatternLeafTypes(
  pattern: Expression,
  t: Type,
  seen?: AliasDescent
): Map<string, Type> | undefined {
  if (!isFunction(pattern, 'Tuple')) return undefined;
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias stops when it reaches itself again, and the
  // occurrence gives `undefined`. Without the guard the walk overflows the
  // stack. As an arm of a union, the occurrence is skipped, like an arm of
  // another shape, when it reaches its alias as a bare union arm, with no
  // constructor entered since the alias was last unfolded (`type alias cyc
  // = cyc | tuple<number, number>`): its values are those of the other arms.
  // Reached through a tuple component, it stands for deeper values whose
  // leaves this walk has not read, so the whole union gives `undefined`: no
  // leaf type is recorded, rather than one that leaves those values out.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return undefined;
  const rt = unfolded.type;
  if (typeof rt !== 'string' && rt.kind === 'union') {
    const armLeaves: Map<string, Type>[] = [];
    for (const arm of rt.types) {
      if (
        isCutOnDescent(arm, unfolded.seen) &&
        !isBareCutOnDescent(arm, unfolded.seen)
      )
        return undefined;
      const leaves = tuplePatternLeafTypes(pattern, arm, unfolded.seen);
      if (leaves !== undefined) armLeaves.push(leaves);
    }
    if (armLeaves.length === 0) return undefined;
    const joined = new Map<string, Type>();
    for (const name of armLeaves[0].keys()) {
      const types = armLeaves.map((leaves) => leaves.get(name));
      if (types.some((x) => x === undefined)) continue;
      const join = reduceType({ kind: 'union', types: types as Type[] });
      if (join !== undefined) joined.set(name, join);
    }
    return joined;
  }
  if (typeof rt === 'string' || rt.kind !== 'tuple') return undefined;
  if (rt.elements.length !== pattern.nops) return undefined;
  const leaves = new Map<string, Type>();
  for (let i = 0; i < pattern.nops; i++) {
    const leaf = pattern.ops[i];
    const leafType = rt.elements[i].type;
    if (isFunction(leaf, 'Tuple')) {
      const nested = tuplePatternLeafTypes(
        leaf,
        leafType,
        descendIntoConstructor(unfolded.seen)
      );
      if (nested === undefined) return undefined;
      for (const [name, type] of nested) leaves.set(name, type);
      continue;
    }
    const name = sym(leaf);
    // A cell or a field of a destructuring assignment writes no name.
    if (isStoredPlace(leaf)) continue;
    if (name === undefined) return undefined;
    if (name === '_' || name === 'Nothing') continue;
    if (leafType !== 'unknown') leaves.set(name, leafType);
  }
  return leaves;
}

/** True when the attributes dictionary `attributes` of a `Declare` holds
 * `constant -> True`. */
export function hasConstantAttribute(
  attributes: Expression | undefined
): boolean {
  if (!isDictionary(attributes)) return false;
  const flag = attributes.get('constant');
  return (
    flag !== undefined && (isString(flag) ? flag.string : sym(flag)) === 'True'
  );
}

/** Both the initial boxing and a later redeclaration use the same
 * canonical Declare operands. An annotation fixes the contract. */
export function recordInitializerContract(
  ce: ComputeEngine,
  parts: readonly Expression[],
  changed?: Set<BoxedValueDefinition>
): void {
  const [target, second, third, fourth] = parts;
  const attrs = parts.length === 2 ? second : fourth;
  if (parts.length === 2) {
    if (!isDictionary(second) || second.get('type') !== undefined) return;
  } else if (
    second !== undefined &&
    !(isString(second) && second.string === 'unknown') &&
    !isSymbol(second, 'unknown')
  )
    return;
  const value =
    parts.length === 2 && isDictionary(second) ? second.get('value') : third;
  if (!value) return;
  const constant = hasConstantAttribute(attrs);
  const type = value.isValid
    ? (initializationType(value) ?? 'unknown')
    : 'unknown';
  // A constant made from a local with no declared type that holds a
  // dictionary, or from a merge that spreads one, is read as that local.
  const dictionaryInitializer = (x: Expression | undefined) =>
    constant &&
    x !== undefined &&
    value.isValid &&
    hasRunTimeDictionaryEntries(x)
      ? x
      : undefined;
  if (isSymbol(target)) {
    const local = initializeLocalContract(
      ce,
      target.symbol,
      type,
      constant,
      changed,
      dictionaryInitializer(value)
    );
    // A mapped numeric call with untyped parameters can return a list
    // even when its static type is number (CE-2259), or a list of points
    // when it is a tuple.
    if (local)
      local._mappedNumberInitializer =
        value.isValid &&
        (isMappedNumberApplication(value) ||
          mapsOverUntypedOperand(value) ||
          mapsPointOverUntypedOperand(value))
          ? value
          : undefined;
  } else if (isFunction(target, 'Tuple')) {
    const leaves = tuplePatternLeafTypes(target, type);
    // The component of a literal tuple that each name of the pattern gets,
    // also in a nested pattern.
    const components = new Map<string, Expression>();
    const match = (pattern: Expression, x: Expression) => {
      if (isSymbol(pattern)) components.set(pattern.symbol, x);
      else if (
        isFunction(pattern, 'Tuple') &&
        isFunction(x, 'Tuple') &&
        x.nops === pattern.nops
      )
        pattern.ops.forEach((leaf, i) => match(leaf, x.ops[i]));
    };
    match(target, value);
    for (const name of tuplePatternNames(target))
      initializeLocalContract(
        ce,
        name,
        leaves?.get(name) ?? 'unknown',
        constant,
        changed,
        dictionaryInitializer(components.get(name))
      );
  }
}

/** Refresh each inferred contract once, after the locals its initializer
 * reads. A call that uses a changed local can now be invalid. In that case
 * keep the previous contracts. An enclosing check of a program records the
 * writes too, so it restores the locals along with the signature. */
export function refreshInferredLocals(literal: Expression): void {
  if (!isFunction(literal, 'Function')) return;
  const ce = literal.engine;
  const point = new DefinitionRestorePoint(ce);
  const changed = new Set<BoxedValueDefinition>();
  const seen = new Set<Expression>();
  const affected = new Set<Expression>();
  const visit = (e: Expression, scope: Scope | undefined): boolean => {
    if (seen.has(e)) return true;
    seen.add(e);
    if (isSymbol(e)) {
      if (changed.size && e.valueDefinition && changed.has(e.valueDefinition))
        affected.add(e);
      return true;
    }
    if (isDictionary(e)) {
      for (const v of e.values) {
        if (!visit(v, scope)) return false;
        if (affected.has(v)) affected.add(e);
      }
      return true;
    }
    if (!isFunction(e) || e._numericStore !== undefined) return true;
    const home = e.localScope ?? scope;
    for (const op of e.ops) {
      if (!visit(op, home)) return false;
      if (affected.has(op)) affected.add(e);
    }
    if (e.operator === 'Declare' && home) {
      ce._inScope(home, () => recordInitializerContract(ce, e.ops, changed));
    } else if (
      affected.has(e) &&
      !e.isScoped &&
      e.operator !== 'Assign' &&
      e.operator !== 'Function' &&
      e.operatorDefinition?.isUserFunctionDefinition === false
    ) {
      // A canonical handler can reject a call that its signature admits
      // (At(7, 1), or a string in Add). Check only the affected call with
      // its existing operands. Discard any inference the check performed.
      const trial = new DefinitionRestorePoint(ce);
      trial.open();
      try {
        return ce._inScope(home, () => ce.function(e.operator, e.ops).isValid);
      } finally {
        trial.restore();
      }
    }
    return true;
  };
  point.open();
  let valid = false;
  try {
    valid = ce._withoutFacts(() => visit(literal.op1, undefined));
  } finally {
    if (valid) point.close();
    else {
      point.restore();
      ce._noteStateEvent({
        kind: 'type-write',
        callableBefore: true,
        callableAfter: true,
      });
    }
  }
}
