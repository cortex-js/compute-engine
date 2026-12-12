import type {
  BoxedDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import type {
  Type,
  TypeReference,
  TypeResolver,
} from '../../common/type/types.js';
import { typeTextBindings } from './type-value-bindings.js';
import { isEmptyType, isSubtype, narrow } from '../../common/type/subtype.js';
import { parseType } from '../../common/type/parse.js';
import { reduceType } from '../../common/type/reduce.js';
import { isPolymorphicType } from '../../common/type/instantiate.js';
import { isFunction, isString, isSymbol } from './type-guards.js';
import { withSeparateCanonicalReads } from './transient-canonical.js';
import { isLibraryOperator } from '../library-shadowing.js';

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
 * `Not(MatchesType(v, T))` exchanges the two arms. The same test narrows `v`
 * in the operands after it of an `And` (as in `a`) and of an `Or` (as in
 * `b`), and in the body of a case of a `Match` on `v` (CE-2632,
 * `canonicalOperandsAfterTests()`, `noteMatchCaseNarrowings()`). A known
 * limitation of these two: a test that stays undecided (a parameter bound to
 * a symbolic value, whose `MatchesType` has no verdict) does not stop the
 * evaluation of the operands after it, nor of the cases after it, which then
 * read the value with the narrowed type. So, with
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
 *   test and the read. A test in a function literal of the block narrows no
 *   local of the block (`_narrowableType()`): a call of the literal before
 *   the declaration can run the test on the value before it, and an arm can
 *   keep that value (a function literal that it makes and returns) after the
 *   declaration replaces it.
 *
 * Any other test, subject or type gives no narrowing.
 *
 * The narrowed type is a property of each occurrence of `v` boxed while the
 * arm is canonicalized (`BoxedSymbol._narrowedType`): the binding of `v` and
 * its declared type do not change, and evaluation reads the value as before.
 */

/** The narrowed type of a binding, while an arm that narrows it is
 * canonicalized. Keyed by the binding, so a parameter of another literal with
 * the same name is not narrowed. */
const NARROWED = new Map<BoxedDefinition, { name: string; type: Type }>();

/** The narrowed type of a read of the binding `def`, when it is read in an arm
 * that narrows it. */
export function narrowedTypeOf(def: BoxedDefinition): Type | undefined {
  return NARROWED.size === 0 ? undefined : NARROWED.get(def)?.type;
}

/** A narrowing for one arm: the binding, its name and its type in the arm. */
export type ArmNarrowing = { def: BoxedDefinition; name: string; type: Type };

/** Run `f` (the canonicalization of an arm) with the narrowings `n`. The arm
 * is canonicalized with a canonical-read memo of its own
 * (`withSeparateCanonicalReads()`): the memo is keyed by the lexical scope
 * only, so a raw node shared between the arms, or between an arm and the
 * code after the `If`, would otherwise take the narrowed form outside the
 * arm. */
export function withNarrowing<T>(
  n: ArmNarrowing | ReadonlyArray<ArmNarrowing> | undefined,
  f: () => T
): T {
  if (n === undefined) return f();
  const ns: ReadonlyArray<ArmNarrowing> = Array.isArray(n)
    ? n
    : [n as ArmNarrowing];
  if (ns.length === 0) return f();
  const before = ns.map((x) => NARROWED.get(x.def));
  for (const x of ns) NARROWED.set(x.def, { name: x.name, type: x.type });
  try {
    return withSeparateCanonicalReads(f);
  } finally {
    for (let i = ns.length - 1; i >= 0; i--) {
      if (before[i] === undefined) NARROWED.delete(ns[i].def);
      else NARROWED.set(ns[i].def, before[i]!);
    }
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
  const current = NARROWED.get(def)?.type ?? declared;
  const yes = typeWhenTrue(current, tested);
  const no = typeWhenFalse(current, tested);
  const whenTrue = yes === undefined ? undefined : { def, name, type: yes };
  const whenFalse = no === undefined ? undefined : { def, name, type: no };
  return negated
    ? { then: whenFalse, else: whenTrue }
    : { then: whenTrue, else: whenFalse };
}

/**
 * The canonical forms of the operands `ops` of a short-circuit `And` (`arm`
 * `then`) or `Or` (`arm` `else`), left to right (CE-2632). An operand is
 * evaluated only when each operand before it was true (`And`) or false
 * (`Or`), so it is canonicalized with the narrowing that a type test before
 * it gives that arm: in `v is dictionary && shape(1, v)`, `v` is a
 * `dictionary` in the call. A raw nested operand of the same operator is
 * spliced first (`And(And(a, b), c)` is `And(a, b, c)`, as `flatten()` makes
 * it), so that a test in it narrows the operands after it. As in `flatten()`,
 * only a call of the library operator is spliced: in a scope with a user
 * `And`, the operand `And(a, b)` of `std::And(…)` calls the user function.
 */
export function canonicalOperandsAfterTests(
  ce: ComputeEngine,
  operands: ReadonlyArray<Expression>,
  arm: 'then' | 'else'
): Expression[] {
  const operator = arm === 'then' ? 'And' : 'Or';
  const ops: Expression[] = [];
  const splice = (xs: ReadonlyArray<Expression>): void => {
    for (const x of xs)
      if (
        !x.isCanonical &&
        isFunction(x, operator) &&
        isLibraryOperator(x, operator, { customLibrary: false })
      )
        splice(x.ops);
      else ops.push(x);
  };
  splice(operands);
  const result: Expression[] = [];
  const from = (i: number): void => {
    for (; i < ops.length; i++) {
      const x = ops[i].canonical;
      result.push(x);
      const n = typeTestNarrowings(ce, x)[arm];
      if (n !== undefined) {
        const next = i + 1;
        withNarrowing(n, () => from(next));
        return;
      }
    }
  };
  from(0);
  return result;
}

/** The narrowings of the case bodies of a `Match`, keyed by its canonical
 * operands, by operand index (`noteMatchCaseNarrowings()`): the names and
 * their types in the body. The key is the operands, not a `MatchCase`: a
 * canonical case shared by two `Match` expressions can follow different cases
 * in each. */
const CASE_NARROWINGS = new WeakMap<
  ReadonlyArray<Expression>,
  Map<number, ReadonlyArray<{ name: string; type: Type }>>
>();

/** The narrowings of the body of the case at index `index` of the canonical
 * `Match` operands `ops`, if any. The
 * body is canonicalized when the case runs, in the scope of the `Match`
 * (`match-dispatch.ts`), where a narrowed name has the binding of the
 * call frame, not the one of the canonical pass: the binding is found by
 * name. */
export function matchCaseNarrowing(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  index: number
): ArmNarrowing[] | undefined {
  const ns = CASE_NARROWINGS.get(ops)?.get(index);
  if (ns === undefined) return undefined;
  const result: ArmNarrowing[] = [];
  for (const n of ns) {
    const def = ce.lookupDefinition(n.name);
    if (def !== undefined) result.push({ def, name: n.name, type: n.type });
  }
  return result;
}

/**
 * Record the narrowings of the body of each case of the canonical `Match`
 * operands `ops` (CE-2632): the narrowings active where the `Match` is
 * canonicalized (an arm of an `If`, or the body of a case of an enclosing
 * `Match`), and the narrowing of the subject, when it is a symbol that a type
 * test can narrow (`typeTestNarrowings()`). The case bodies stay raw until
 * the case runs, outside the arm being canonicalized now.
 *
 * A case whose pattern is a single wildcard (`_` or `_x`) with the guard
 * `MatchesType(x, T)` or `MatchesType(v, T)`, where `x` is its capture and
 * `v` the subject (the Epsil cases `x: T => …` and `_ if v is T => …`),
 * narrows `v` in its body as the then arm of `if v is T` does. When it does
 * not match, the later cases see the narrowing of the else arm, as in a chain
 * of `else if`. A case with another pattern or guard narrows nothing, and
 * leaves the narrowing of the cases before it to its body and the later
 * cases.
 */
export function noteMatchCaseNarrowings(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): void {
  // The active narrowings of a binding that the name still denotes here: a
  // parameter of an enclosing literal with the same name hides it.
  const ambient: { name: string; type: Type }[] = [];
  for (const [def, n] of NARROWED)
    if (
      (ce._shadowedParameterDef(n.name) ?? ce.lookupDefinition(n.name)) === def
    )
      ambient.push(n);
  const subject = ops[0];
  const name = isSymbol(subject) ? subject.symbol : undefined;
  // The narrowing that the cases tried before the current one prove.
  let before: ArmNarrowing | undefined;
  const narrowings = new Map<
    number,
    ReadonlyArray<{ name: string; type: Type }>
  >();
  for (const [index, c] of ops.entries()) {
    if (index === 0) continue;
    if (!isFunction(c, 'MatchCase') || c.nops < 2) continue;
    const pattern = c.ops[0];
    const capture =
      isSymbol(pattern) && /^_(?!_)/.test(pattern.symbol)
        ? pattern.symbol.slice(1)
        : undefined;
    const guard = c.nops >= 3 ? c.ops[1] : undefined;
    const test =
      name === undefined || capture === undefined || guard === undefined
        ? undefined
        : subjectTest(ce, guard, name, capture);
    const n =
      test === undefined
        ? {}
        : withNarrowing(before, () => typeTestNarrowings(ce, test));
    const body = n.then ?? before;
    // The narrowing of the subject comes last: it refines its ambient one.
    const all =
      body === undefined
        ? ambient
        : [...ambient, { name: body.name, type: body.type }];
    if (all.length > 0) narrowings.set(index, all);
    if (n.else !== undefined) before = n.else;
  }
  if (narrowings.size > 0) CASE_NARROWINGS.set(ops, narrowings);
}

/** The canonical test `MatchesType(subject, T)`, or its negation, that the
 * raw guard `guard` of a case makes on the subject `subject`, read as itself
 * or as the capture `capture` of a single-wildcard pattern. */
function subjectTest(
  ce: ComputeEngine,
  guard: Expression,
  subject: string,
  capture: string
): Expression | undefined {
  const negated = isFunction(guard, 'Not') && guard.nops === 1;
  const test = negated ? guard.op1 : guard;
  if (!isFunction(test, 'MatchesType') || test.nops !== 2) return undefined;
  const on = test.op1;
  if (
    !isSymbol(on) ||
    (on.symbol !== subject && (capture === '' || on.symbol !== capture))
  )
    return undefined;
  const raw = ce.function(
    'MatchesType',
    [ce.symbol(subject, { canonical: false }), test.op2],
    { form: 'raw' }
  );
  return (negated ? ce.function('Not', [raw], { form: 'raw' }) : raw).canonical;
}

/** The type of the settled type operand `TypeFrom("<text>")` of a canonical
 * `MatchesType`, or `undefined` for another operand (a type computed when the
 * code runs) and for a polytype. A name that the type value binds
 * (`type-value-bindings.ts`) reads its record. */
function testedType(ce: ComputeEngine, op: Expression): Type | undefined {
  if (!isFunction(op, 'TypeFrom') || op.nops !== 1 || !isString(op.op1))
    return undefined;
  const bindings = typeTextBindings(op.op1);
  const resolver: TypeResolver =
    bindings === undefined
      ? ce._typeResolver
      : {
          get names() {
            return ce._typeResolver.names;
          },
          resolve: (name) =>
            (bindings.get(name) as TypeReference | undefined) ??
            ce._typeResolver.resolve(name),
          forward: (name) => ce._typeResolver.forward(name),
          conformsTo: ce._typeResolver.conformsTo,
          protocolKey: ce._typeResolver.protocolKey,
        };
  try {
    const t = reduceType(parseType(op.op1.string, resolver));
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
