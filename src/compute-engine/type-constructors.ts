import { BoxedType } from '../common/type/boxed-type.js';
import type {
  EffectSet,
  FunctionSignature,
  NamedElement,
  RecordType,
  Type,
  TypeParameter,
  TypeReference,
} from '../common/type/types.js';
import { hasRecordField, requiredFieldKeys } from '../common/type/types.js';
import { isSubtype, provablyDisjoint } from '../common/type/subtype.js';
import {
  freeTypeVariables,
  groundSkeleton,
} from '../common/type/instantiate.js';
import { callbackIncompatibility } from '../common/type/compatibility.js';
import { narrowingPreservesEffects } from '../common/type/utils.js';
import { armArityCapable } from './boxed-expression/overload.js';
import {
  applyTypeReference,
  declarationOf,
  referenceKey,
} from '../common/type/reference.js';
import { subtypingVarianceOf } from '../common/type/variance.js';
import { assertObjectTypeNotInline } from '../common/type/parse.js';

import type {
  BoxedDefinition,
  Expression,
  IComputeEngine,
  OperatorDefinition,
  Scope,
} from './global-types.js';

import {
  isCharacter,
  isDictionary,
  isFunction,
  isNumber,
  isString,
} from './boxed-expression/type-guards.js';
import { isLibraryConstant, isLibraryOperator } from './library-shadowing.js';
import {
  defIsCallableShaped,
  freeSymbolNames,
  updateDef,
} from './boxed-expression/utils.js';
import {
  isInertTagConstructor,
  isReplaceableOperatorShell,
} from './boxed-expression/definition-guards.js';
import { noteTagConstructorReplaced } from './boxed-expression/tag-constructor-epoch.js';
import { storedValue } from './boxed-expression/stored-value-hook.js';
import { listedStoredValues } from './boxed-expression/listed-element.js';
import {
  functionLiteralParameters,
  functionLiteralReturnMarker,
  functionLiteralReturnType,
} from './boxed-expression/function-literal.js';
import { applyAsConstructorPayload, literalApplier } from './function-utils.js';

/**
 * Value constructors minted by a type declaration
 * (`docs/TYPE-SYSTEM.md`, D4/D4b/
 * D5/D10).
 *
 * Declaring a type claims BOTH namespaces: the type record in the engine's
 * type registry (`ce._typeRegistry` — engine-level, not scoped), and a
 * value-level operator of the same name in `scope.bindings`. The operator
 * is what makes a nominal type inhabitable — `point(1, 2)` canonicalizes to,
 * and stays, the inert tagged application `["point", 1, 2]` whose `.type` is
 * the nominal reference. For a structural alias the same signature is minted
 * but the application is an *identity* (a checked cast): `pt(1, 2)` evaluates
 * to the plain tuple `(1, 2)`.
 *
 * Nothing here reaches into the library: registration goes through
 * `ce.declare()`, so this module depends only on the type layer and the engine
 * interface (zero-cycle budget).
 */

/** Marker set on a minted constructor's boxed operator definition. Only a
 * definition carrying it is ever removed by a statement re-run or by a
 * rollback — a user's own function of the same name is never touched.
 *
 * It lives on the INNER definition object (not the `BoxedDefinition` record),
 * which `updateDef()` replaces wholesale: assigning something else to the name
 * therefore drops the marker, and the binding stops being ours. */
const MINTED = '_mintedTypeConstructor';

interface MintedMarker {
  [MINTED]?: 'nominal' | 'alias' | 'constructor';
  /** Of a user constructor function: its literal and the nominal type it
   * makes, which the compiler lowers as a user function (README of
   * `compilation/ir`, "Records"). */
  _constructorFunction?: {
    literal: Expression;
    type: TypeReference;
    raw: FunctionSignature;
  };
}

/** Does this scope's binding for `name` hold a constructor WE minted?
 *
 * Exported for the assignment guard in `assignFn()`: replacing a minted
 * constructor with a value (or another operator) drops the marker and leaves
 * the type half of the declaration resolving with nothing able to build a
 * value of it — the two namespaces a type declaration claims (D5) would
 * silently desynchronize. */
export function isMintedConstructor(def: BoxedDefinition | undefined): boolean {
  if (def === undefined || !('operator' in def)) return false;
  return (def.operator as unknown as MintedMarker)[MINTED] !== undefined;
}

/** Is `expr` a NOMINAL tagged value — an application of a minted nominal
 * constructor (auto-minted, or a user constructor function)? Used by the
 * constructors' `eq` handler (D9). */
function isNominalTaggedValue(expr: Expression): boolean {
  const def = expr.operatorDefinition;
  if (def === undefined) return false;
  const m = (def as unknown as MintedMarker)[MINTED];
  return m === 'nominal' || m === 'constructor';
}

/** A literal that cannot evaluate to a value with a nominal tag. */
function isPlainConstructorOperand(x: Expression): boolean {
  return (
    isNumber(x) ||
    isString(x) ||
    isCharacter(x) ||
    isLibraryConstant(x, 'True') ||
    isLibraryConstant(x, 'False') ||
    isLibraryConstant(x, 'Nothing') ||
    (isDictionary(x) && x._valueDataLevel() > 0) ||
    ((isFunction(x, 'List') || isFunction(x, 'Tuple')) && x._isValueData())
  );
}

/** Test the payload without running a constructor body. A tag with another
 * tag as a field is a value when each of its payloads is a value. */
function isConstructedValue(root: Expression): boolean {
  if (!isFunction(root) || !root.isValid || !isNominalTaggedValue(root))
    return false;
  const pending = [root as Expression];
  const seen = new Set<Expression>();
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (seen.has(node) || isPlainConstructorOperand(node)) continue;
    seen.add(node);
    if (isDictionary(node)) {
      for (const value of node.values) pending.push(value);
      continue;
    }
    if (!isFunction(node)) return false;
    if (node._isValueData()) continue;
    const def = node.operatorDefinition as MintedMarker | undefined;
    if (def?._constructorFunction) {
      if (rawArmMatch(node.ops, def._constructorFunction.raw) !== 'yes')
        return false;
    } else if (
      !isInertTagConstructor(node.operatorDefinition) &&
      !isLibraryOperator(node, 'List') &&
      !isLibraryOperator(node, 'Tuple')
    )
      return false;
    for (const op of node.ops) pending.push(op);
  }
  return true;
}

/** A constructed value differs from a plain value. Two constructed values
 * compare by tag and then by payload. */
function constructorEq(a: Expression, b: Expression): boolean | undefined {
  if (!isNominalTaggedValue(b))
    return isPlainConstructorOperand(b) && isConstructedValue(a)
      ? false
      : undefined;
  if (b.operator !== a.operator) return false;
  if (!isFunction(a) || !isFunction(b)) return undefined;
  const aOps = a.ops;
  const bOps = b.ops;
  if (aOps.length !== bOps.length) return false;
  let decided = true;
  for (let i = 0; i < aOps.length; i++) {
    const cmp = aOps[i].isEqual(bOps[i]);
    if (cmp === false) return false;
    if (cmp === undefined) decided = false;
  }
  return decided ? true : undefined;
}

/**
 * D5, atomicity half 1: does the current scope already bind `name` to
 * something a type declaration may not claim?
 *
 * Throws (before ANY mutation, so the registration is all-or-nothing) when the
 * scope has an explicit value/operator binding of that name. A binding that is
 * merely *inferred* (auto-declared from usage, no value) upgrades, mirroring
 * `ce.declare()`; a previously minted constructor is ours to replace; an outer
 * scope's binding is shadowed, not conflicted (only `scope.bindings` is
 * consulted, never the parent chain).
 */
export function checkTypeConstructorNamespace(
  scope: Scope,
  name: string,
  context: 'declare-type' | 'constructor-function' = 'declare-type'
): void {
  const existing = scope.bindings.get(name);
  if (existing === undefined) return;
  if (isMintedConstructor(existing)) return;

  // Mirrors the upgrade rule in `declareFn()` / the `Declare` handler: only a
  // value-LESS inferred binding is upgradable. The operator half is narrower
  // than `declareFn()`'s: an operator whose signature was merely *inferred*
  // may still be a real definition (an Epsil `function point(x) {…}` is an
  // operator def with an inferred signature and a body), and that is a genuine
  // collision. Only a handler-less shell — an auto-declaration from usage, or
  // a host `{signature, inferredSignature: true}` vouch — upgrades.
  const inferred =
    ('value' in existing &&
      existing.value.inferredType &&
      existing.value.value === undefined) ||
    ('operator' in existing && isReplaceableOperatorShell(existing.operator));
  if (inferred) return;

  throw Error(
    context === 'declare-type'
      ? `The symbol \`${name}\` is already declared in the current scope: a type declaration also declares a value constructor of the same name`
      : `The symbol \`${name}\` is already declared in the current scope: a function sharing a nominal type's name is its constructor, and cannot replace an existing binding`
  );
}

/** Remove a previously minted constructor for `name` from `scope`, if any.
 * A binding that is not ours is left alone. */
function removeMintedTypeConstructor(
  ce: IComputeEngine,
  scope: Scope,
  name: string
): void {
  if (!isMintedConstructor(scope.bindings.get(name))) return;
  scope.bindings.delete(name);
  // Removing a binding is a context change: invalidate the caches keyed on
  // the generation (a re-mint bumps it again through `ce.declare()`, but the
  // remove-only path — a body edited from a tuple to a record — would not).
  ce._noteStateEvent({ kind: 'binding-repair' });
}

/**
 * An `object{…}` LAYOUT is legal in exactly one position: as the WHOLE
 * definition body of a NOMINAL named type. Two positions are rejected here:
 *
 * - the body of a structural ALIAS. Object types are nominal, and two aliases
 *   of one layout would be interchangeable — the subtyping between object
 *   types `docs/TYPE_SYSTEM_ROADMAP.md` Appendix B ("No subtyping between
 *   object types") rules out.
 * - a layout NESTED anywhere else — inside the body (`list<object{a:
 *   integer}>`, `object{…} | integer`) or as a FIELD type of a layout body.
 *   That names a second, unnamed object type: no constructor is minted for it
 *   and no value can inhabit it.
 *
 * The TEXT route enforces the same rule while parsing (the `allowObjectType`
 * option and `assertObjectTypeNotInline()`, `common/type/parse.ts`), so a
 * declaration written as a type string never reaches here in a rejected shape.
 * This check covers the route that has no text to parse: a host handing
 * `declareType()` a structural `Type` (`{ kind: 'object', elements: … }`) or a
 * `BoxedType`. Without it `ce.declareType('P', {kind:'object', …},
 * {alias: true})` minted an object constructor for a transparent alias.
 *
 * Thrown before any mutation this module makes, so the caller's rollback puts
 * the type half back and the declaration stays atomic.
 *
 * `declareType()` calls it directly as well, for the structural inputs it
 * accepts: minting is what brings the check here, and `mint: false` (the
 * internal escape hatch, `engine-declarations.ts`) skips minting — so a
 * declaration made that way would install an unchecked layout.
 */
export function assertObjectLayoutIsNominalBody(
  alias: boolean,
  body: Type
): void {
  // A NOMINAL declaration whose body is a layout is the legal spelling, so
  // only its fields remain to be checked; an ALIAS may not spell a layout at
  // all, so the body itself is checked too. `assertObjectTypeNotInline`
  // (`common/type/parse.ts`) applies exactly the first rule — it treats a
  // layout body as legal and walks its fields — so the alias case is handled
  // by rejecting a layout body before delegating. Sharing that walk is
  // deliberate: it answers the same question for the type-TEXT route, and two
  // copies would drift the first time a composite `Type` kind is added.
  const bodyIsLayout = typeof body === 'object' && body.kind === 'object';
  if (!(alias && bodyIsLayout)) {
    assertObjectTypeNotInline(body);
    return;
  }

  const err = new Error(
    'object-type-not-inline: an `object{…}` type may only be the definition of a named type. Object types are nominal: declare one with `type Person = object{…}` (not `type alias`), then refer to `Person` here'
  ) as Error & { code?: string; rawMessage?: string };
  err.code = 'object-type-not-inline';
  err.rawMessage =
    'An `object{…}` type may only be the definition of a named type';
  throw err;
}

/**
 * D4/D4b: the constructor signature derived from a type's definition body.
 *
 * - `tuple` body → n-ary, one parameter per slot; named slots become named
 *   parameters (`point: (x: number, y: number) -> point`).
 * - `record` body → `undefined`: record bodies auto-mint NOTHING (D4b). Their
 *   inhabitation story is user-defined constructor functions (§4.5, v2); the
 *   Epsil `type-not-callable` lint covers call sites meanwhile.
 * - a NAMED-field tuple body of an ALIAS → `undefined` too, for the same
 *   reason: the identity constructor returns a plain `Tuple`, whose
 *   synthesized type has UNNAMED elements, and the subtype rules reject that
 *   against the named-tuple alias. A checked identity constructor whose result
 *   fails its own type is worse than no constructor, so mint nothing (a
 *   NOMINAL named-tuple is unaffected: its value is tagged and its type comes
 *   from the `type` handler).
 * - a GENERIC type alias (`type alias Pair<T> = tuple<T, T>`) → `undefined`
 *   too. There is no one signature to mint: the body is open, and a
 *   constructor built from it would carry unquantified type variables — which
 *   `BoxedType`'s closedness check rejects, aborting the whole declaration.
 *   Generic aliases claim no value name, following the mint-nothing precedent
 *   of record-bodied aliases. (A plain-alias → generic-alias redeclaration
 *   still DROPS a previously minted constructor: `mintTypeConstructor` removes
 *   it before consulting this.)
 * - a parameterized NOMINAL type (`type tree<T> = tuple<value: T, …>`) → the
 *   same signature, `where`-QUANTIFIED by the type's clause
 *   (`(T, list<tree<T>>) -> tree<T> where T`, parameterized-nominal design
 *   §5). The rank-1 call-site solver instantiates `T` per construction. The
 *   open body is legal here for exactly the reason it is not for an alias: the
 *   clause closes it.
 * - anything else (scalar, list, dictionary, union, signature, reference…) →
 *   unary.
 *
 * Built STRUCTURALLY, never through a type string: the body and the result may
 * name user-declared types that a resolver-less `parseType()` cannot read back.
 */
function deriveConstructorSignature(
  body: Type,
  result: Type,
  alias: boolean,
  typeParams: TypeParameter[] | undefined
): FunctionSignature | undefined {
  if (typeParams !== undefined && alias) return undefined;
  const close = (sig: FunctionSignature): FunctionSignature =>
    typeParams === undefined ? sig : { ...sig, typeParams };
  if (body === 'record') return undefined;
  // `nothing` is the UNIT type — its sole inhabitant is `Nothing`, which
  // ELIDES as an operand. A unary `(nothing) -> leaf` constructor is therefore
  // uncallable: `leaf()` is a missing argument, and `leaf(Nothing)` collapses
  // to the same call. Mint the NULLARY constructor instead, the shape an empty
  // tuple body (`type unit = tuple<>`) already gets. This is what makes a
  // payload-free sum variant constructible — `type leaf = nothing` is the
  // natural spelling of one and was unbuildable.
  if (body === 'nothing') return close({ kind: 'signature', args: [], result });
  if (typeof body === 'object') {
    if (body.kind === 'record') return undefined;
    // An OBJECT body mints an n-ary constructor with one NAMED parameter per
    // stored field, in declaration order: `Person: (firstName: string,
    // lastName: string, age: integer) state -> Person`. Three things follow
    // from that shape, all required by Appendix B:
    //
    // - Every field is a parameter and none is optional, so an object never
    //   exists half-initialized and "reading a field that was never set"
    //   needs no rule (ruling B7).
    // - The parameters carry NAMES, which is what lets the named-argument
    //   machinery permute a call written in any order (Appendix C). Names are
    //   also REQUIRED here — see the `namedArgumentsRequired` flag set by
    //   `mintTypeConstructor`.
    // - The arrow carries `state`: constructing an object mints a fresh
    //   identity, so re-running the call is observable and the application
    //   must never be folded or served from a cache ("Every construction
    //   makes a new object").
    if (body.kind === 'object') {
      const args: NamedElement[] = Object.entries(body.elements).map(
        ([name, type]) => ({ name, type })
      );
      return close({
        kind: 'signature',
        args,
        effects: ['state'],
        result,
      });
    }
    if (body.kind === 'tuple') {
      if (alias && body.elements.some((x) => x.name !== undefined))
        return undefined;
      const args: NamedElement[] = body.elements.map((x) =>
        x.name === undefined ? { type: x.type } : { name: x.name, type: x.type }
      );
      return close({ kind: 'signature', args, result });
    }
  }
  return close({ kind: 'signature', args: [{ type: body }], result });
}

/** The result type of a nominal constructor: the reference itself, or — for a
 * parameterized nominal — the reference APPLIED to its own parameters
 * (`tree<T>`), which is what the solver instantiates. Never the bare `tree`,
 * which is an arity error at every use. */
function appliedNominalResult(ref: TypeReference): Type {
  const typeParams = ref.typeParams;
  if (typeParams === undefined) return ref;
  return applyTypeReference(
    ref,
    typeParams.map(
      (p) =>
        (p.kind === 'value'
          ? { kind: 'variable', name: p.name, value: true }
          : { kind: 'variable', name: p.name }) as Type
    )
  );
}

/**
 * Declare the value-level constructor for the type `name` just registered in
 * `scope` (§4.1). Idempotent with respect to a previously minted constructor
 * for the same name, which it removes first (statement re-run, D5).
 *
 * `ref` is the type record in the engine registry — the same mutable object the
 * resolver hands out, so the constructor's result type stays the nominal
 * reference even as its `def` is patched.
 *
 * Throws if the constructor cannot be declared; the caller rolls back the type
 * half so the registration stays atomic.
 */
export function mintTypeConstructor(
  ce: IComputeEngine,
  scope: Scope,
  name: string,
  ref: TypeReference,
  body: Type
): void {
  // First, and before any mutation: an `object{…}` layout may only be the
  // whole body of a nominal type. The text route already refused every other
  // position while parsing; this catches the structural one.
  assertObjectLayoutIsNominalBody(ref.alias === true, body);

  // A re-registration replaces both halves together: drop the previous minted
  // constructor even when the new body mints none (e.g. a body edited from a
  // tuple to a record).
  removeMintedTypeConstructor(ce, scope, name);

  // A nominal constructor's result is the nominal reference — this is the
  // single source of nominal-ness. An alias constructor is an identity: it
  // checks its operands and returns the plain structural value, so its result
  // is the definition body (D10).
  const alias = ref.alias === true;
  const typeParams = ref.typeParams;
  const signature = deriveConstructorSignature(
    body,
    alias ? body : appliedNominalResult(ref),
    alias,
    typeParams
  );
  // D4b: record bodies — named-field tuple bodies of an alias, and generic
  // aliases — mint nothing.
  if (signature === undefined) return;

  const nAry = typeof body === 'object' && body.kind === 'tuple';

  // An OBJECT body: the fields, in declaration order. Captured here so the
  // evaluate handler below can pair them with the operands it receives — which
  // arrive in exactly this order, whether the call was written positionally
  // (rejected, see `namedArgumentsRequired`) or by name (permuted into
  // declaration order by the canonicalization seam).
  const objectFields: string[] | undefined =
    typeof body === 'object' && body.kind === 'object'
      ? Object.keys(body.elements)
      : undefined;

  const def: OperatorDefinition = {
    description: alias
      ? `Checked identity constructor for the type alias \`${name}\``
      : `Constructor for the type \`${name}\``,
    // Constructing an OBJECT mints a fresh identity, which two calls with
    // identical arguments can tell apart (`==` answers reference identity), so
    // it carries the `state` label and everything the effects system does with
    // an impure application follows: never constant-folded, never served from
    // an evaluation cache, never memoized. Every other constructor neither
    // reads nor writes anything: an empty effects slot.
    ...(objectFields === undefined
      ? { pure: true }
      : { effects: ['state'] as EffectSet }),
    // A pure container: it STORES its operands, and no position ever invokes a
    // function-valued one. (Same reading as `Tuple`/`KeyValuePair`.)
    invokes: false,
    lazy: false,
    complexity: 9000,
    signature,
    // Redundant with the signature's result, but explicit: the `type` handler
    // is where nominal-ness is answered from.
    //
    // A PARAMETERIZED nominal mints none: `def.type` runs AFTER the polytype
    // instantiation and OVERWRITES its result, so a handler returning the
    // declaration record would type every `tree(1, [])` as the bare `tree` and
    // discard the solve.
    ...(typeParams === undefined
      ? {
          type: (_ops, context) =>
            BoxedType.forResult(
              alias ? body : ref,
              context.engine._typeResolver
            ),
        }
      : {}),
  };

  if (objectFields !== undefined) {
    // An object constructor is the one constructor that BUILDS something: a
    // fresh `BoxedObject` with the evaluated arguments in its slots. (Every
    // other nominal constructor's value IS its own application — see the
    // comment on `def.eq` below.) Operands arrive evaluated (`lazy: false`),
    // which is the same rule a field store follows: what is stored is the
    // evaluated value, never the unevaluated expression.
    //
    // No `eq` handler: two applications of this constructor are NOT equal
    // operand-wise. `constructorEq`'s injectivity reading is right for an
    // inert tagged value and wrong here — each application makes its own
    // object, and the comparison tiers answer reference identity on the
    // constructed values (`compare.ts`), which is what "two constructor calls
    // make two different objects" means.
    //
    // Argument names are REQUIRED (ruling B11): an object type's fields are
    // often several of the same type, so a positional call that transposed two
    // of them would be accepted in silence. The rejection happens in the
    // canonicalization seam, the last place a positional call is still
    // distinguishable from a permuted named one.
    def.namedArgumentsRequired = true;
    const fields = objectFields;
    def.evaluate = (ops, { engine, expression }) => {
      // DECLINE a call whose operand count is not the field count, leaving the
      // application unevaluated. Validation normally rejects such a call before
      // it reaches here (every field is a required, named parameter — see
      // `deriveConstructorSignature`), but this handler is the one place an
      // object VALUE is minted, so it also has to be the place that refuses to
      // mint a malformed one: pairing `n` operands with `m` fields positionally
      // would store `undefined` in a slot, and a slot is required to hold an
      // evaluated expression — the `.json` walk and the AsciiMath printer both
      // call methods on slot values and would throw on the hole.
      if (ops.length !== fields.length) return undefined;
      // Each slot stores its value as a field store does (`storedValue()`):
      // an endless `filter` that reads `k` keeps the value that `k` holds
      // now, so a later `k = 5` does not change the field (CE-3485). A finite
      // lazy collection is listed, as an element of a list literal is.
      const values = listedStoredValues(
        engine,
        ops.map((x) => storedValue(engine, x, expression)),
        false
      );
      const slots = new Map<string, Expression>();
      for (let i = 0; i < fields.length; i++) slots.set(fields[i], values[i]);
      // The application's own type is what gets PINNED on the value. For an
      // unparameterized type that is just the nominal reference, which
      // resolving the name would have produced anyway; for a PARAMETERIZED
      // one it is the applied reference the call site solved for
      // (`Cell<integer>`), which the name alone cannot reproduce — resolving
      // `Cell` yields the bare declaration record, and a value carrying that
      // matches no use of the type.
      return engine._object(name, slots, undefined, expression?.type);
    };
  } else if (alias) {
    // The identity: `pt(1, 2)` → the plain tuple `(1, 2)`; a unary body
    // returns the checked operand itself. Operands arrive evaluated
    // (`lazy: false`), and an invalid application never reaches here.
    def.evaluate = nAry
      ? (ops, { engine }) => engine.function('Tuple', ops)
      : (ops) => ops[0] as Expression | undefined;
  } else {
    // A nominal constructor has NO `evaluate` handler: the default path
    // evaluates the operands and rebuilds the application, which is exactly
    // the inert tagged value (the `Tuple` idiom).
    //
    // D9 says equality is "structural over the tag, no `eq` handler minted".
    // The general path does answer `point(1, 2) == point(1, 2)` (True, via
    // `isSame`) and `point(1, 2) == (1, 2)` (False). It does NOT answer
    // `polar(1, 2) == point(1, 2)` (the `False` D9 pins) nor
    // `point(1, 2) == point(1, 3)`: two applications of opaque operators are
    // undecidable in general (`foo(1, 2) == bar(1, 3)` is likewise left
    // symbolic — `foo` and `bar` might agree pointwise), so both stay
    // symbolic.
    //
    // The fact the general machinery cannot know is that a minted constructor
    // is INJECTIVE — see `constructorEq`, shared with user constructor
    // functions (§4.5b).
    def.eq = constructorEq;
  }

  ce.declare(name, def);

  const binding = scope.bindings.get(name);
  if (binding !== undefined && 'operator' in binding) {
    (binding.operator as unknown as MintedMarker)[MINTED] = alias
      ? 'alias'
      : 'nominal';
  }
}

//
// ─── User constructor functions (§4.5 / §4.5b, D12–D15) ────────────────────
//

/** The automatic raw-injection arm (D12/D14): one application shape whose
 * operands already ARE the payload, checked and tagged with the user body
 * skipped. A tuple body spreads inline (n-ary — identical to the v1 auto-mint
 * signature); every other body, record included, is unary. */
function rawInjectionSignature(body: Type, result: Type): FunctionSignature {
  if (typeof body === 'object' && body.kind === 'tuple') {
    const args: NamedElement[] = body.elements.map((x) =>
      x.name === undefined ? { type: x.type } : { name: x.name, type: x.type }
    );
    return { kind: 'signature', args, result };
  }
  return { kind: 'signature', args: [{ type: body }], result };
}

/** The parameter type a signature accepts at position `i`, or `undefined`
 * past its maximal arity. */
function paramTypeAt(sig: FunctionSignature, i: number): Type | undefined {
  const req = sig.args ?? [];
  if (i < req.length) return req[i].type;
  const opt = sig.optArgs ?? [];
  if (i < req.length + opt.length) return opt[i - req.length].type;
  return sig.variadicArg?.type;
}

/** D14a — can a call ever inhabit both the user arm and the raw-injection
 * arm? Overlap = the raw arm's arity is admissible for the user arm AND no
 * common position is provably disjoint. Undecidable (an unannotated user
 * parameter types `unknown`) counts as overlap: reject, loudly.
 *
 * BOTH sides must be GROUND. `raw` already is (the caller grounds the body),
 * and the user arm is grounded here: a QUANTIFIED user arm (§5 —
 * `(x: U) -> pack<U> where U`) otherwise walks its own `U` into
 * `provablyDisjoint`, breaking the ground-inputs contract that only a
 * stripped-in-production `console.assert` guards. Each parameter is grounded
 * COVARIANTLY, as the domain it is: the position asks "which values could
 * reach here", so an open `U` reads `any` — undecidable, hence overlap — and
 * not the `never` a whole-signature grounding would put there (which is
 * disjoint from everything and would silently clear every generic user arm). */
function overlapsRawArm(user: Type, raw: FunctionSignature): boolean {
  if (typeof user !== 'object' || user.kind !== 'signature') return true;
  const rawArity = (raw.args ?? []).length;
  const req = (user.args ?? []).length;
  const max =
    user.variadicArg !== undefined
      ? Infinity
      : req + (user.optArgs ?? []).length;
  if (rawArity < req || rawArity > max) return false;
  for (let i = 0; i < rawArity; i++) {
    const p = paramTypeAt(user, i);
    const u = p === undefined ? undefined : groundSkeleton(p);
    const r = raw.args![i].type;
    if (u !== undefined && provablyDisjoint(u, r)) return false;
  }
  return true;
}

/**
 * MEMBERSHIP at an applied reference the §4.3 subtype rule reads INVARIANTLY —
 * an explicit `inout` parameter, or a declaration whose variance is not
 * verified yet (ruling C reads those as `inout` too).
 *
 * Such a position is inhabited by no OTHER application: `cell<integer> <:
 * cell<any>` is false under invariance. But `cell<any>` is what grounding
 * `cell<T>` produces, and that reading has to stay — it is the DISJOINTNESS
 * contract (§5: never derive disjointness from the type variable), which
 * `provablyDisjoint` and the D14a overlap check above depend on. Reading it as
 * a membership domain instead would make an `inout` (or still-deferred)
 * nominal impossible to use as a constructor argument of another
 * parameterized nominal — the payload would never be judged to inhabit the
 * body, and the construction would stay inert forever.
 *
 * So the two contracts split HERE, at the membership walk: any application of
 * the SAME declaration record inhabits the position, and the arguments are
 * decided where they can be — by the static gate, which sees the OPEN
 * parameter, solves it, and re-checks the operand against the INSTANTIATED
 * one. A non-application still falls through to the ordinary disjointness
 * test, so `w(5)` is refuted exactly as before.
 */
function admitsApplication(t: Type, target: Type): boolean {
  if (typeof target !== 'object' || target.kind !== 'reference') return false;
  const targetArgs = target.args;
  if (targetArgs === undefined) return false;
  if (!targetArgs.some((_, i) => subtypingVarianceOf(target, i) === 'inout'))
    return false;
  if (typeof t !== 'object' || t.kind !== 'reference') return false;
  if (
    referenceKey(t) !== referenceKey(target) ||
    t.args?.length !== targetArgs.length
  )
    return false;
  return declarationOf(t) === declarationOf(target);
}

/** Tri-state value-membership verdict: does this VALUE inhabit the type?
 * `'maybe'` = undecidable from what is known (symbolic/unknown-typed operand)
 * — the caller stays inert rather than guessing. */
type Inhabits = 'yes' | 'no' | 'maybe';

function staticInhabits(t: Type, target: Type): Inhabits {
  if (t === 'unknown' || t === 'any') return 'maybe';
  if (isSubtype(t, target)) return 'yes';
  if (admitsApplication(t, target)) return 'yes';
  if (provablyDisjoint(t, target)) return 'no';
  // A function value is a value, not a symbolic operand: it is judged at a
  // function-typed position as an argument of a call is
  // (`arrowSlotAdmission()`, `validate.ts`). `x => 2 * x` has the type
  // `(x: unknown) -> number`, which is not a subtype of `(integer) -> real`
  // but is admitted there; staying inert would leave the constructed value
  // unevaluated.
  if (isSignature(t) && isSignature(target) && freeTypeVariables(t).size === 0)
    return armArityCapable(target, t) &&
      narrowingPreservesEffects(t, target) &&
      callbackIncompatibility(target, t) === undefined
      ? 'yes'
      : 'no';
  return 'maybe';
}

/** D14b — a record payload is checked against the actual keys of the value
 * when the value is a dictionary literal: a dictionary literal with exotic
 * keys synthesizes `dictionary<V>` with no key names at all, so a pure
 * type-level check cannot decide. Records are closed, so the keys of the
 * value must be fields of the definition, and every field that is not
 * optional (`b: string?` is optional) must be there. The field TYPES go
 * through the ordinary subtype relation. */
function recordInhabits(expr: Expression, target: RecordType): Inhabits {
  if (isDictionary(expr)) {
    const keys = expr.keys;
    if (keys.some((k) => !hasRecordField(target, k))) return 'no';
    if (requiredFieldKeys(target).some((k) => !keys.includes(k))) return 'no';
    let result: Inhabits = 'yes';
    for (const k of keys) {
      const r = staticInhabits(expr.get(k)!.type.type, target.elements[k]);
      if (r === 'no') return 'no';
      if (r === 'maybe') result = 'maybe';
    }
    return result;
  }

  // Not a dictionary VALUE — judge by static type. Record types are closed,
  // so the subtype relation compares the key sets exactly.
  return staticInhabits(expr.type.type, target);
}

/** Tuple bodies check POSITIONALLY, ignoring field names: a tuple's field
 * order is its semantics and the names are labels (D4) — the user body
 * naturally returns an UNNAMED tuple (`(r * Cos(theta), r * Sin(theta))`),
 * and the named-tuple subtype rule would reject it. */
function tupleInhabits(
  expr: Expression,
  elements: ReadonlyArray<NamedElement>
): Inhabits {
  let elementTypes: ReadonlyArray<Type> | undefined = undefined;
  if (isFunction(expr, 'Tuple'))
    elementTypes = expr.ops.map((op) => op.type.type);
  else {
    const t = expr.type.type;
    if (typeof t === 'object' && t.kind === 'tuple')
      elementTypes = t.elements.map((x) => x.type);
    else if (t === 'unknown' || t === 'any') return 'maybe';
    else
      return provablyDisjoint(t, { kind: 'tuple', elements: [...elements] })
        ? 'no'
        : 'maybe';
  }
  if (elementTypes.length !== elements.length) return 'no';
  let result: Inhabits = 'yes';
  for (let i = 0; i < elements.length; i++) {
    const r = staticInhabits(elementTypes[i], elements[i].type);
    if (r === 'no') return 'no';
    if (r === 'maybe') result = 'maybe';
  }
  return result;
}

function valueInhabits(expr: Expression, target: Type): Inhabits {
  if (typeof target === 'object') {
    if (target.kind === 'record') return recordInhabits(expr, target);
    if (target.kind === 'tuple') return tupleInhabits(expr, target.elements);
  }
  return staticInhabits(expr.type.type, target);
}

/** Do these operands inhabit the raw-injection arm? Per-position
 * value-membership; any `'no'` refutes, any `'maybe'` leaves the verdict
 * undecided. */
function rawArmMatch(
  ops: ReadonlyArray<Expression>,
  raw: FunctionSignature
): Inhabits {
  const args = raw.args ?? [];
  if (ops.length !== args.length) return 'no';
  let result: Inhabits = 'yes';
  for (let i = 0; i < args.length; i++) {
    const r = valueInhabits(ops[i], args[i].type);
    if (r === 'no') return 'no';
    if (r === 'maybe') result = 'maybe';
  }
  return result;
}

/**
 * §4.5b D13/D15 — loosen a minted constructor's signature to the wide
 * `'function'` for the duration of a constructor-function literal's
 * canonicalization, returning a restore thunk (or `undefined` when the
 * binding is not a minted constructor).
 *
 * Why: a constructor-function body may reference the constructor itself
 * (`function pt(k, flag) { if (k < 0) { pt(-k, flag) } else { … } }`). The
 * literal canonicalizes BEFORE the overload set can be derived from it, so
 * without this the self-call validates against the STRICT auto-minted
 * signature and bakes an `incompatible-type` error into the body. The wide
 * signature makes the self-call validate loosely — exactly how a plain
 * function's declare-then-assign knot behaves — and the real overload
 * signature takes over at install.
 */
export function loosenMintedConstructor(
  ce: IComputeEngine,
  scope: Scope,
  name: string
): (() => void) | undefined {
  const binding = scope.bindings.get(name);
  if (
    binding === undefined ||
    !('operator' in binding) ||
    !isMintedConstructor(binding)
  )
    return undefined;
  const saved = binding.operator;
  updateDef(ce, name, binding, { signature: 'function' });
  return () => {
    (binding as { operator: unknown }).operator = saved;
    // The tagged values read again that the constructor is inert.
    noteTagConstructorReplaced();
  };
}

/**
 * Install a user CONSTRUCTOR FUNCTION for the nominal type `name` (§4.5,
 * D12–D15): a function literal assigned to a name the current scope declares
 * as a nominal type. The minted operator becomes an overload set — the user
 * arm (the literal, whose body computes the *payload*) plus the automatic
 * raw-injection arm — and applications yield the payload-tagged value
 * `["name", ⟨payload⟩]` whose `.type` is the nominal reference.
 *
 * Throws (D14a) when the user arm's domain overlaps the raw-injection arm's:
 * the raw arm must win on its own domain or the D12 round-trip breaks, and a
 * silently shadowed user arm would be a validation bypass.
 *
 * The caller has already verified eligibility (same-scope nominal type;
 * namespace check passed).
 */
export function installConstructorFunction(
  ce: IComputeEngine,
  scope: Scope,
  name: string,
  ref: TypeReference,
  literal: Expression
): void {
  const body = ref.def;
  if (body === undefined) throw Error(`The type \`${name}\` is not defined`);

  const typeParams = ref.typeParams;
  const generic = typeParams !== undefined;

  // §5 — a parameterized nominal's body is OPEN, and `provablyDisjoint` (via
  // `overlapsRawArm`) plus every value-membership check below require GROUND
  // inputs. That requirement is guarded only by a `console.assert`, stripped in
  // the production build, and the assert catches a TOP-LEVEL bare variable
  // only — a nested `T` would sail through and decide overlap or inhabitation
  // from a variable. So the CHECKS run against the body's ground skeleton,
  // while the declared signature keeps the open body under the type's clause.
  const checkBody = generic ? groundSkeleton(body) : body;

  // The nominal result is the APPLIED reference (`tree<T>`) for a
  // parameterized type; `ref` itself otherwise.
  const result = appliedNominalResult(ref);
  const raw: FunctionSignature = generic
    ? { ...rawInjectionSignature(body, result), typeParams }
    : rawInjectionSignature(body, result);
  /** The raw arm read as a GROUND domain — the only form the overlap check and
   * the runtime membership checks may see. */
  const rawCheck = generic
    ? rawInjectionSignature(checkBody, groundSkeleton(result))
    : raw;

  // The user arm: the literal's (inferred or annotated) signature, with the
  // result replaced by the nominal reference — the constructor returns the
  // TAGGED value, not the bare payload the body computes. The arm's effects
  // specifier is dropped: it is inference-produced here, and the definition
  // carries the effects axis itself (below), so keeping it on the arm would
  // read as an author-stated contract.
  //
  // For a PARAMETERIZED nominal the result is an APPLICATION, and the
  // function's type-parameter clause is its own (§5): the names are
  // alpha-irrelevant and the type's clause is not in scope inside the
  // function, so nothing here may instantiate the application on the author's
  // behalf. The contract runs through the literal's DECLARED result, which is
  // kept verbatim when it already applies the nominal; without one there is
  // nothing to instantiate with and the ground application is the honest
  // answer.
  const litSig = literal.type.type;
  const nominalResult = (sig: FunctionSignature | undefined): Type => {
    if (!generic) return result;
    const declared = sig?.result;
    if (
      typeof declared === 'object' &&
      declared.kind === 'reference' &&
      declared.name === name
    )
      return declared;
    return groundSkeleton(result);
  };
  let userArm: FunctionSignature;
  if (typeof litSig === 'object' && litSig.kind === 'signature') {
    userArm = { ...litSig, result: nominalResult(litSig) };
    delete userArm.effects;
  } else {
    userArm = {
      kind: 'signature',
      variadicArg: { type: 'any' },
      variadicMin: 0,
      result: nominalResult(undefined),
    };
  }

  if (overlapsRawArm(userArm, rawCheck))
    throw Error(
      `The constructor function \`${name}\` overlaps the type's raw-injection constructor: a value that already satisfies the definition \`${name}\` must construct unchanged, so a constructor parameterization must be distinguishable from the payload itself. Use a different arity, or annotate the parameters with types disjoint from the definition body.`
    );

  const nAryRaw = typeof body === 'object' && body.kind === 'tuple';

  // One function applies the literal for every call of the constructor, so
  // the signature of the literal is read once, not at each call.
  const applyLiteral = literalApplier(literal);

  // A declared result that names the type is the result of the constructor,
  // and the body returns the payload: the payload check of `evaluate` below
  // replaces the result check of the marker.
  const declaredResult = functionLiteralReturnType(literal);
  const marker = functionLiteralReturnMarker(literal);
  const payloadMarker =
    marker !== undefined &&
    typeof declaredResult === 'object' &&
    declaredResult.kind === 'reference' &&
    declaredResult.name === name
      ? marker
      : undefined;

  // Effects flow honestly (§4.5): the constructor's effects are the body's.
  const effects =
    typeof litSig === 'object' && litSig.kind === 'signature'
      ? litSig.effects
      : undefined;

  const def: OperatorDefinition = {
    description: `Constructor function for the type \`${name}\``,
    ...(effects !== undefined && (effects === 'any' || effects.length > 0)
      ? { effects }
      : { pure: true }),
    invokes: false,
    lazy: false,
    complexity: 9000,
    signature: { kind: 'intersection', types: [userArm, raw] },
    // The single source of nominal-ness (§4.1). A PARAMETERIZED nominal mints
    // no handler: `def.type` runs AFTER the resolved arm's instantiation and
    // would overwrite `tree<integer>` with the bare `tree`.
    ...(generic
      ? {}
      : {
          type: (_ops, context) =>
            BoxedType.forResult(ref, context.engine._typeResolver),
        }),
    eq: constructorEq,
    evaluate: (ops, options) => {
      // Raw injection first (D14a): operands that already form the payload
      // tag directly — returning `undefined` leaves the application as the
      // inert tagged value. An undecided verdict (symbolic operands) also
      // stays inert: running the body on a possibly-raw payload would break
      // the D12 round-trip.
      const rawVerdict = rawArmMatch(ops, rawCheck);
      if (rawVerdict !== 'no') {
        if (rawVerdict !== 'yes') return undefined;
        // The operands inhabit the definition. The inert answer
        // (`undefined`) makes the caller build the tagged value through the
        // canonical form, which resolves the overload and checks the
        // operands against the signature again.
        //
        // A value of the type whose operands evaluate to themselves is its
        // own value: a variable that holds the value is read, and a call
        // that receives it evaluates it, without a new node.
        const node = options.expression;
        if (
          node !== undefined &&
          isFunction(node, name) &&
          node.isCanonical &&
          node.nops === ops.length &&
          ops.every((op, i) => op === node.ops[i])
        )
          return node;
        // A record payload is tagged as it is. Two cases are left to the
        // caller:
        // - A parameterized type. Its operands are checked here against the
        //   ground form of the definition only: the canonical form solves
        //   the type parameters and checks the operands against the result.
        // - Operands that are not one dictionary. The caller builds the
        //   value from the operands as the call evaluated them, and the
        //   operands that this handler receives can differ from those: a
        //   finite lazy collection arrives as the list of its elements.
        if (generic || ops.length !== 1 || !isDictionary(ops[0]))
          return undefined;
        return ops[0].engine._fn(name, [ops[0]]);
      }

      // User arm. Arity outside the user arm (statically rejected already;
      // reachable when a payload whose static type did not decide the
      // verdict passed the static gate but failed the exact-key runtime
      // check): report against the body.
      const req = (userArm.args ?? []).length;
      const max =
        userArm.variadicArg !== undefined
          ? Infinity
          : req + (userArm.optArgs ?? []).length;
      if (ops.length < req || ops.length > max) {
        const engine = ops[0]?.engine ?? ce;
        return ops.length === 1
          ? engine.typeError(checkBody, ops[0].type, ops[0])
          : undefined;
      }

      // The operands must inhabit the USER arm's domain before its body runs
      // — arity alone is not admission. Reachable when the static resolver
      // selected the raw arm (a payload whose static type did not decide the
      // verdict) but the runtime exact-key check refuted it: falling through
      // to a user arm a position of which DEFINITELY refutes would silently
      // run the body on an argument it never admits. Blame the raw arm when
      // the call has its shape (the mistake is the payload — e.g. an extra
      // key), the refuting position otherwise. An undecided position proceeds: the static gate
      // admitted it.
      for (let i = 0; i < ops.length; i++) {
        // A generic user arm quantifies its own variables: membership is a
        // GROUND question, so the parameter is read at its skeleton (a no-op
        // for a closed one).
        const p = paramTypeAt(userArm, i);
        const g = p === undefined ? undefined : groundSkeleton(p);
        if (g !== undefined && valueInhabits(ops[i], g) === 'no') {
          const engine = ops[i].engine;
          if (ops.length === (rawCheck.args ?? []).length) {
            const r = rawCheck.args![i].type;
            return engine.typeError(r, ops[i].type, ops[i]);
          }
          return engine.typeError(g, ops[i].type, ops[i]);
        }
      }

      let payload = applyAsConstructorPayload(literal, payloadMarker, () =>
        applyLiteral(ops, {
          numericApproximation: options.numericApproximation,
        })
      );
      if (!payload.isValid) return payload;

      // A recursive constructor body returns an ALREADY-TAGGED value — its
      // own recursive call (`if (k < 0) { pt(s, -k) } else { … }`). Pass it
      // through: it was checked and tagged when it was constructed; wrapping
      // it again would nest tags.
      if (payload.operator === name && isNominalTaggedValue(payload))
        return payload;

      // The payload check needs the value types of the entries of a
      // dictionary, and the tagged payload carries values, so each entry is
      // evaluated. An entry can be raw (a dictionary is canonical whatever
      // its entries are), and `.canonical` binds it first. The dictionary is
      // built again only when an entry changed: the body of the function
      // evaluated its dictionary already, so in the usual case each entry is
      // its own value.
      if (isDictionary(payload)) {
        const engine = payload.engine;
        const dictionary = payload;
        const keys = dictionary.keys;
        let changed = false;
        const values = keys.map((k) => {
          const entry = dictionary.get(k)!;
          const value = entry.canonical.evaluate({
            numericApproximation: options.numericApproximation,
          });
          if (value !== entry) changed = true;
          return value;
        });
        if (changed)
          payload = engine.function(
            'Dictionary',
            keys.map((k, i) =>
              engine.function('KeyValuePair', [engine.string(k), values[i]])
            )
          );
      }

      // Defensive gate against a KNOWN pre-existing engine defect (recorded
      // in the design's §4.5b D15): a recursive body returning a dictionary
      // literal from an `if` branch can leak the RAW parameter symbol into
      // the payload (`{v -> x}` instead of `{v -> 3}`). Inside the body the
      // parameter names shadow everything, so a payload that still REFERENCES
      // one is never a legitimate symbolic construction — stay inert rather
      // than tagging a value that dangles.
      const paramNames = new Set(
        functionLiteralParameters(literal).map((p) => p.name)
      );
      // A name that a function literal of the payload binds is not a leak
      // (`k => 2 * k` in a field, with a constructor parameter `k`).
      const leaks = (x: Expression): boolean =>
        [...freeSymbolNames(x)].some((s) => paramNames.has(s));
      if (isDictionary(payload)) {
        for (const k of payload.keys)
          if (leaks(payload.get(k)!)) return undefined;
      } else if (leaks(payload)) return undefined;

      const verdict = valueInhabits(payload, checkBody);
      if (verdict === 'maybe') return undefined;
      if (verdict === 'no')
        return payload.engine.typeError(checkBody, payload.type, payload);

      // Tag the checked payload (D12): tuple payloads spread inline, matching
      // the auto-mint shape; every other payload is a single operand.
      const engine = payload.engine;
      if (nAryRaw && isFunction(payload, 'Tuple'))
        return engine._fn(name, [...payload.ops]);
      return engine._fn(name, [payload]);
    },
  };

  // Install: update the existing binding IN PLACE when this scope has one
  // (the auto-minted constructor being overridden, or the shell the
  // recursion knot-tying pre-declared) — a fresh record would strand the
  // self-references already bound to the old one — and declare otherwise.
  const existing = scope.bindings.get(name);
  if (existing !== undefined) {
    const callableBefore = defIsCallableShaped(existing);
    updateDef(ce, name, existing, def);
    ce._noteStateEvent({
      kind: 'redefine',
      callableBefore,
      callableAfter: true,
    });
  } else {
    ce.declare(name, def);
  }

  const binding = scope.bindings.get(name);
  if (binding !== undefined && 'operator' in binding) {
    const marker = binding.operator as unknown as MintedMarker;
    marker[MINTED] = 'constructor';
    marker._constructorFunction = { literal, type: ref, raw: rawCheck };
  }
}

function isSignature(t: Type): t is FunctionSignature {
  return typeof t === 'object' && t.kind === 'signature';
}
