import type {
  BoxedDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import type { Type } from '../../common/type/types.js';
import { isEmptyType, isSubtype, narrow } from '../../common/type/subtype.js';
import { parseType } from '../../common/type/parse.js';
import { reduceType } from '../../common/type/reduce.js';
import { isPolymorphicType } from '../../common/type/instantiate.js';
import { isFunction, isString, isSymbol } from './type-guards.js';
import { withSeparateCanonicalReads } from './transient-canonical.js';

/**
 * Narrowing after a type test (CE-2604).
 *
 * In the arms of `If(MatchesType(v, T), a, b)` (the Epsil
 * `if v is T { a } else { b }`), a read of `v` has a narrower type than the
 * declared type of `v`:
 *
 * - in `a`, the meet of the declared type and `T`;
 * - in `b`, the arms of the declared union that are not a subtype of `T`.
 *
 * `Not(MatchesType(v, T))` exchanges the two arms. So, with
 * `function f(w: real, radius: real | dictionary)`, the call
 * `shape(w, radius)` in the arm of `if radius is dictionary` reads `radius`
 * as a `dictionary`, and is valid at a `dictionary` parameter.
 *
 * The simple, sound version: `v` is a name whose value cannot change between
 * the test and a read in an arm, also in a function literal that the arm
 * makes and calls later:
 *
 * - a parameter of a function literal, declared with a union type, that the
 *   body of the literal never assigns or declares again, at any depth
 *   (`assignedNamesOf()`);
 * - a local of a `Block` (CE-2634) that no statement of the block assigns,
 *   at any depth, and that the block declares once: a `const`, or a `let`
 *   of a block that is not a program (`narrowableLocals()`). A `let` at the
 *   top level of a program is left out: the host can write it between the
 *   test and the read.
 *
 * Any other test, subject or type gives no narrowing.
 *
 * A known limitation of the version for locals: a local function statement
 * of the block, called before the `let`, can run the test on the value
 * before the declaration, make a function literal in the arm and return it;
 * a call of that literal after the `let` reads the new value with the type
 * of the arm. A read of the local before its statement in the block itself
 * is a static error.
 *
 * The narrowed type is a property of each occurrence of `v` boxed while the
 * arm is canonicalized (`BoxedSymbol._narrowedType`): the binding of `v` and
 * its declared type do not change, and evaluation reads the value as before.
 */

/** The narrowed type of a binding, while an arm that narrows it is
 * canonicalized. Keyed by the binding, so a parameter of another literal with
 * the same name is not narrowed. */
const NARROWED = new Map<BoxedDefinition, Type>();

/** The narrowed type of a read of the binding `def`, when it is read in an arm
 * that narrows it. */
export function narrowedTypeOf(def: BoxedDefinition): Type | undefined {
  return NARROWED.size === 0 ? undefined : NARROWED.get(def);
}

/** A narrowing for one arm: the binding and its type in the arm. */
export type ArmNarrowing = { def: BoxedDefinition; type: Type };

/** Run `f` (the canonicalization of an arm) with the narrowing `n`. The arm
 * is canonicalized with a canonical-read memo of its own
 * (`withSeparateCanonicalReads()`): the memo is keyed by the lexical scope
 * only, so a raw node shared between the arms, or between an arm and the
 * code after the `If`, would otherwise take the narrowed form outside the
 * arm. */
export function withNarrowing<T>(n: ArmNarrowing | undefined, f: () => T): T {
  if (n === undefined) return f();
  const before = NARROWED.get(n.def);
  NARROWED.set(n.def, n.type);
  try {
    return withSeparateCanonicalReads(f);
  } finally {
    if (before === undefined) NARROWED.delete(n.def);
    else NARROWED.set(n.def, before);
  }
}

/**
 * The narrowings that the canonical condition `cond` of an `If` gives its
 * then arm and its else arm. Empty when `cond` is not a type test of a
 * parameter that can be narrowed.
 */
export function typeTestNarrowings(
  ce: ComputeEngine,
  cond: Expression
): { then?: ArmNarrowing; else?: ArmNarrowing } {
  let test = cond;
  let negated = false;
  if (isFunction(test, 'Not') && test.nops === 1) {
    test = test.op1;
    negated = true;
  }
  if (!isFunction(test, 'MatchesType') || test.nops !== 2) return {};
  // `MatchesType` holds its subject as written.
  const subject = test.op1;
  if (!isSymbol(subject)) return {};
  const name = subject.symbol;
  const tested = testedType(ce, test.op2);
  if (tested === undefined) return {};
  // The binding of the parameter or local: the first reference in the body
  // makes it, and the subject of the test can be that reference.
  void subject.canonical;
  const def = ce._shadowedParameterDef(name);
  if (def === undefined) return {};
  const declared = ce._narrowableType(name);
  if (declared === undefined) return {};
  const current = NARROWED.get(def) ?? declared;
  const yes = typeWhenTrue(current, tested);
  const no = typeWhenFalse(current, tested);
  const whenTrue = yes === undefined ? undefined : { def, type: yes };
  const whenFalse = no === undefined ? undefined : { def, type: no };
  return negated
    ? { then: whenFalse, else: whenTrue }
    : { then: whenTrue, else: whenFalse };
}

/** The type of the settled type operand `TypeFrom("<text>")` of a canonical
 * `MatchesType`, or `undefined` for another operand (a type computed when the
 * code runs) and for a polytype. */
function testedType(ce: ComputeEngine, op: Expression): Type | undefined {
  if (!isFunction(op, 'TypeFrom') || op.nops !== 1 || !isString(op.op1))
    return undefined;
  try {
    const t = reduceType(parseType(op.op1.string, ce._typeResolver));
    return isPolymorphicType(t) ? undefined : t;
  } catch {
    return undefined;
  }
}

function unionArms(t: Type): ReadonlyArray<Type> | undefined {
  return typeof t === 'object' && t.kind === 'union' ? t.types : undefined;
}

/** The type of a value of type `t` that passed the test `test`: the meet of
 * the two, when `t` is a union and the meet is narrower than `t`. */
function typeWhenTrue(t: Type, test: Type): Type | undefined {
  if (unionArms(t) === undefined) return undefined;
  const meet = narrow(t, test);
  if (isEmptyType(meet)) return undefined;
  // The meet must be a subtype of both: anything else is not a narrowing
  // the test proves.
  if (!isSubtype(meet, t) || !isSubtype(meet, test)) return undefined;
  if (isSubtype(t, meet)) return undefined;
  return meet;
}

/** The type of a value of type `t` that failed the test `test`: the arms of
 * the union `t` that are not a subtype of `test`. */
function typeWhenFalse(t: Type, test: Type): Type | undefined {
  const arms = unionArms(t);
  if (arms === undefined) return undefined;
  const kept = arms.filter((arm) => !isSubtype(arm, test));
  if (kept.length === 0 || kept.length === arms.length) return undefined;
  return kept.length === 1 ? kept[0] : { kind: 'union', types: kept };
}

/** The operators that bind a name given as their first operand (or the
 * symbols of it): an assignment, a declaration, and the index of a binder. */
const BINDING_HEADS = new Set([
  'Assign',
  'AddTo',
  'SubtractFrom',
  'Declare',
  'Let',
  'Const',
  'Element',
  'Limits',
]);

/**
 * The names that the raw expression `body` assigns, declares or binds as the
 * index of a binder, at any depth, also in a nested function literal. A
 * parameter with such a name is not narrowed (`typeTestNarrowings()`): its
 * value in an arm can differ from the value that the test read.
 */
export function assignedNamesOf(
  body: Expression,
  into: Set<string> = new Set()
): Set<string> {
  if (!isFunction(body)) return into;
  if (BINDING_HEADS.has(body.operator) && body.nops > 0)
    symbolNames(body.ops[0], into);
  for (const op of body.ops) assignedNamesOf(op, into);
  return into;
}

/**
 * The locals of a block, with the raw statements `statements`, that a type
 * test can narrow: each name of `names` that the statements declare once and
 * never assign, at any depth, also in a nested function literal (the test is
 * by spelling, so a local of the same name in a nested scope counts too).
 * In a program (`program`), only a name of `constants`: a `let` at the top
 * level of a program can be written by the host between the test and the
 * read. A node shared by several statements is scanned once; a name that
 * it declares counts as declared again at each later occurrence.
 */
export function narrowableLocals(
  statements: ReadonlyArray<Expression>,
  names: Iterable<string>,
  constants: ReadonlySet<string>,
  program: boolean
): Set<string> {
  const declared = new Map<string, number>();
  const bound = new Set<string>();
  // The names that each node scanned declares, at any depth.
  const declaredIn = new Map<Expression, ReadonlySet<string>>();
  const none: ReadonlySet<string> = new Set();
  const scan = (e: Expression): ReadonlySet<string> => {
    if (!isFunction(e)) return none;
    const known = declaredIn.get(e);
    if (known !== undefined) {
      for (const n of known) bound.add(n);
      return known;
    }
    let here: Set<string> | undefined;
    if (BINDING_HEADS.has(e.operator) && e.nops > 0) {
      const these = symbolNames(e.ops[0], new Set());
      if (e.operator === 'Declare') {
        here = these;
        for (const n of these) declared.set(n, (declared.get(n) ?? 0) + 1);
      } else for (const n of these) bound.add(n);
    }
    for (const op of e.ops) {
      const inner = scan(op);
      if (inner.size > 0) {
        here ??= new Set();
        for (const n of inner) here.add(n);
      }
    }
    const result = here ?? none;
    declaredIn.set(e, result);
    return result;
  };
  for (const statement of statements) scan(statement);
  const result = new Set<string>();
  for (const name of names)
    if (
      (!program || constants.has(name)) &&
      declared.get(name) === 1 &&
      !bound.has(name)
    )
      result.add(name);
  return result;
}

function symbolNames(x: Expression, into: Set<string>): Set<string> {
  if (isSymbol(x)) into.add(x.symbol);
  else if (isFunction(x)) for (const op of x.ops) symbolNames(op, into);
  return into;
}
