/**
 * The dispatch of a protocol method at compile time (README, "Records";
 * CE-1652, step 4): a call whose head is the dispatcher of a protocol
 * member and whose first operand is of a settled type `T` calls the
 * one implementation that the interpreter selects for every value of `T`,
 * lowered as a user function (`lower-functions.ts`). Every other call
 * declines. No run-time test of a type is emitted
 * (`docs/COMPILATION-MODEL.md`, "Shapes are settled at compile time").
 */

import { keyName, recordOfKey } from '../../scoped-registry.js';
import { isSubtype } from '../../../common/type/subtype.js';
import { typesOverlap } from '../../../common/type/reduce.js';
import { typeToString as engineTypeToString } from '../../../common/type/serialize.js';
import { isFunction, isSymbol } from '../../boxed-expression/type-guards.js';
import { protocolDispatcherMarks } from '../../boxed-expression/definition-guards.js';
import { canonicalFunctionLiteral } from '../../function-utils.js';
import type { ConformanceRecord } from '../../types-engine.js';
import type { Expression, IComputeEngine } from '../../global-types.js';
import {
  implementationLiteralAt,
  protocolCallArguments,
  protocolDispatchCandidates,
  protocolRequirementAt,
} from '../../engine-protocols.js';
import {
  decline,
  isUntyped,
  provenInteger,
  readsNoProgramName,
  type Fn,
  type Lowering,
} from './lower-context.js';
import { laneProves } from './declared-type.js';
import { isRecord, typeToString, type V } from './ir.js';

/** The key of the implementation of each member on each edge. It is the same
 *  object in each lowering of a program, as the binding of a named function
 *  is, because `lowerWide()` finds the length of a result by it in the next
 *  lowering (`ResultLengths`). */
const implementationKeys = new WeakMap<
  ConformanceRecord,
  Map<string, object>
>();

function implementationKey(edge: ConformanceRecord, member: string): object {
  let byMember = implementationKeys.get(edge);
  if (byMember === undefined)
    implementationKeys.set(edge, (byMember = new Map()));
  let key = byMember.get(member);
  if (key === undefined) byMember.set(member, (key = {}));
  return key;
}

export function protocolLowering(cx: Lowering, javascript: boolean) {
  const { type } = cx;
  /** The implementation of each member on each edge, as a function
   *  literal made canonical once, and the key of its lowered functions. */
  const literals = new Map<
    ConformanceRecord,
    Map<string, { key: object; literal: Fn; implementation: true }>
  >();

  /** The implementation of `member` on the edge `edge`, made canonical as
   *  the interpreter makes it canonical to apply it, with `Self` replaced
   *  by the target of the edge. `undefined` when it is not a function
   *  literal. */
  const implementation = (
    ce: IComputeEngine,
    edge: ConformanceRecord,
    member: string
  ): { key: object; literal: Fn; implementation: true } | undefined => {
    let byMember = literals.get(edge);
    if (byMember === undefined) literals.set(edge, (byMember = new Map()));
    let binding = byMember.get(member);
    if (binding === undefined) {
      const raw = implementationLiteralAt(ce, edge, member);
      const literal = raw === null ? undefined : canonicalFunctionLiteral(raw);
      if (!isFunction(literal, 'Function')) return undefined;
      // Its result is the one its body declares, at `Self` = the target
      // (`signatureTypes()`): the interpreter checks the value against it.
      binding = {
        key: implementationKey(edge, member),
        literal: literal as Fn,
        implementation: true,
      };
      byMember.set(member, binding);
    }
    return binding;
  };

  /** A call `e` of the dispatcher of a protocol member: the bindings of
   *  every implementation, not of the host, that a value of the static
   *  type of its first operand can select (all of them when that type is
   *  not stated), with the keys that `dispatch()` gives them. A superset
   *  of the one that `dispatch()` selects: the scan of the variables of
   *  the engine that the bodies of the called functions read and write
   *  visits each (`assignedNames()` of `lower.ts`, CE-1917). `undefined`
   *  when the head of `e` is not a dispatcher. */
  const implementations = (
    e: Fn
  ): { key: object; literal: Fn; implementation: true }[] | undefined => {
    const all = candidates(e);
    return all === undefined
      ? undefined
      : (all ?? []).filter((b) => b !== undefined);
  };

  /** As `implementations()`, but `null` when one of the implementations
   *  that the call can select has no body that the compiler reads (a
   *  conditional conformance, an implementation that is not a function
   *  literal), or the dispatcher has no candidates: a check of what those
   *  bodies read then fails closed (`engineArgument()` of `lower.ts`,
   *  CE-2112). */
  const readImplementations = (
    e: Fn
  ):
    { key: object; literal: Fn; implementation: true }[] | null | undefined => {
    const all = candidates(e);
    if (all === undefined) return undefined;
    if (all === null || all.some((b) => b === undefined)) return null;
    return all as { key: object; literal: Fn; implementation: true }[];
  };

  /** The binding of each implementation, not of the host, that a call `e`
   *  of a dispatcher can select, or `undefined` for one with no function
   *  literal; `null` when the dispatcher lists no candidates, `undefined`
   *  when the head of `e` is not a dispatcher. */
  const candidates = (
    e: Fn
  ):
    | ({ key: object; literal: Fn; implementation: true } | undefined)[]
    | null
    | undefined => {
    if (e.operatorDefinition === undefined) return undefined;
    const { member } = protocolDispatcherMarks(e.operatorDefinition);
    if (member === undefined) return undefined;
    const ce = e.engine as unknown as IComputeEngine;
    const receiver = e.ops[0]?.type.type;
    const listed = protocolDispatchCandidates(ce, member);
    if (listed === null) return null;
    const out: (
      { key: object; literal: Fn; implementation: true } | undefined
    )[] = [];
    for (const c of listed) {
      if (c.host) continue;
      if (
        receiver !== undefined &&
        !isUntyped(receiver) &&
        !typesOverlap(c.widest, receiver)
      )
        continue;
      out.push(implementation(ce, c.edge, member));
    }
    return out;
  };

  /** A call `e` of the dispatcher of a protocol member: the call of the
   *  implementation that the interpreter selects, with every argument that
   *  the implementation takes, and the binding of that implementation
   *  (`functionLowering().call()`). `undefined` when the head of `e` is not
   *  a dispatcher. */
  const dispatch = (
    e: Fn
  ):
    | {
        call: Fn;
        binding: { key: object; literal: Fn; implementation: true };
        values: V[];
      }
    | undefined => {
    if (e.operatorDefinition === undefined) return undefined;
    const { member } = protocolDispatcherMarks(e.operatorDefinition);
    if (member === undefined) return undefined;
    const ce = e.engine as unknown as IComputeEngine;
    const what = `the protocol method \`${member}\``;
    const receiver = e.ops[0];
    if (receiver === undefined) decline(e, `${what} with no argument`);
    const self = cx.value(receiver)!;
    const t = type(self);
    const receiverType = () => {
      if (!isRecord(t)) {
        if (
          javascript &&
          t.shape.length === 0 &&
          !cx.tuples.has(self) &&
          !t.variant &&
          !t.opaque &&
          !t.nominal
        ) {
          if (t.lane === 'string' || t.lane === 'boolean') return t.lane;
          // Dispatch widens literal values to their tier. The numeric lane
          // alone cannot exclude an imaginary or non-finite value, and a
          // real parameter can receive an integer on a later call.
          if (t.lane === 'integer' || t.lane === 'real') {
            const s = cx.staticType(receiver);
            if (
              provenInteger(cx, self) ||
              (s !== 'never' && isSubtype(s, 'integer'))
            )
              return 'integer';
            return s !== 'never' && isSubtype(s, 'real') ? 'real' : 'number';
          }
        }
        decline(
          receiver,
          `${what} on a value of type \`${typeToString(t)}\`: the implementation is selected at run time`
        );
      }
      if (t.nominal === undefined)
        decline(receiver, `${what} on a record of no named type`);
      const T = recordOfKey(ce._typeRegistry, t.nominal);
      if (T === undefined)
        decline(
          receiver,
          `${what} on a record of the unknown type \`${keyName(t.nominal)}\``
        );
      // A value of a parameterized type has a type of its arguments at run
      // time (`Box(1)` is a `Box<integer>`), which the record does not hold.
      if ((T.typeParams?.length ?? 0) > 0)
        decline(
          receiver,
          `${what} on a record of the parameterized type \`${keyName(t.nominal)}\` (the type of its arguments selects the implementation at run time)`
        );
      return T;
    };
    const T = receiverType();
    const name = typeof T === 'string' ? T : T.name;
    // The edges that can serve a value of `T`: the interpreter selects the
    // most specific edge whose target holds the type of the value, a
    // subtype of `T`. With exactly one edge that overlaps `T`, whose target
    // holds `T`, that edge is the one selected for every value of `T`.
    const candidates = (protocolDispatchCandidates(ce, member) ?? []).filter(
      (c) => typesOverlap(c.widest, T)
    );
    if (candidates.length === 0)
      decline(
        e,
        `${what}: no implementation applies to a value of type \`${name}\``
      );
    if (candidates.length > 1)
      decline(
        e,
        `${what} on a value of type \`${name}\`, which ${candidates.length} implementations can serve (${candidates.map((c) => `\`${c.record.name}(${c.edge.targetKey})\``).join(', ')}): the interpreter decides between them at run time, by the type of the value`
      );
    const c = candidates[0];
    if (c.conditional)
      decline(e, `${what} implemented by a conditional conformance`);
    if (c.host) decline(e, `${what} implemented by a function of the host`);
    if (!isSubtype(T, c.target))
      decline(
        e,
        `${what} on a value of type \`${name}\`, which the implementation for \`${engineTypeToString(c.target)}\` serves for some values only`
      );
    // The arguments, with the defaults that the call leaves out.
    const filled = protocolCallArguments(ce, c.record, member, e.ops);
    if (typeof filled === 'string') decline(e, `${what}: ${filled}`);
    const { args, defaults } = filled;
    const binding = implementation(ce, c.edge, member);
    if (binding === undefined)
      decline(e, `${what}: an implementation that is not a function literal`);
    // The interpreter checks each argument against the requirement: the
    // static type of each must prove it, or, of no stated type or `any` (a
    // parameter that holds the type of its argument), its lane. Each
    // argument is lowered once, in order, the receiver first.
    const requirement = protocolRequirementAt(ce, c.record, member, c.target);
    if (requirement === null) decline(e, `${what}: no requirement`);
    const params = [
      ...(requirement.args ?? []),
      ...(requirement.optArgs ?? []),
    ];
    const own = binding.literal.type.type;
    const declared =
      typeof own === 'object' && own.kind === 'signature'
        ? [...(own.args ?? []), ...(own.optArgs ?? [])]
        : [];
    const system = ce.contextStack[0]?.lexicalScope.bindings;
    const libraryOnly = (x: Expression) => readsNoProgramName(ce, x);
    // The stores of the record of compiled code of the function literals
    // among the arguments, after the last one (CE-1988).
    const stores = cx.recordStores();
    const lowerArgument = (op: Expression, i: number): V => {
      if (i === 0) return self;
      // A function value at a parameter of no stated type or of type
      // `any`, which the implementation passes on (`held()` of
      // `lower-functions.ts`; CE-1911).
      // The argument must have the type of the requirement, which the
      // interpreter checks it against.
      const p0 = declared[i]?.type;
      const required = params[i]?.type;
      if (
        defaults[i] === undefined &&
        (p0 === undefined || isUntyped(p0)) &&
        (required === undefined || isSubtype(op.type.type, required))
      ) {
        const fv = cx.engineArgument(op);
        if (fv !== undefined) return fv;
      }
      // A symbol default is read when the call is evaluated, in the scope
      // of the protocol: its value is a capture (`symbolDeps`), as for a
      // free name with a value (`captured()` of `lower.ts`), so a host
      // recompiles when it changes. One with no value would be read here
      // as a name of the call site, which a local could hide.
      const boxed = defaults[i];
      // A default computed from a name would be inlined with its value at
      // compile time, and no capture would record the name: decline it.
      // Epsil admits only a literal or one name (captured below); a host
      // that declares a protocol through the API can give any expression.
      if (boxed !== undefined && !isSymbol(boxed) && !libraryOnly(boxed))
        decline(
          op,
          `the default of ${what} reads a name of the program: a default is a literal or one name`
        );
      const library = isSymbol(boxed) ? system?.get(boxed.symbol) : undefined;
      const captured =
        isSymbol(boxed) &&
        (library === undefined ||
          !('value' in library) ||
          library.value !== boxed.valueDefinition)
          ? boxed.symbol
          : undefined;
      // The value of a captured name is inlined: it must read no name of
      // the program (`True`, the value of a constant `flag`, compiles; a
      // name with no value, which evaluates to itself, or a value that
      // holds such a name, would be read as a name of the call site).
      if (captured !== undefined && !libraryOnly(op))
        decline(
          op,
          `the default \`${captured}\` of ${what}, whose value reads a name of the program or has no value`
        );
      const v = cx.value(op)!;
      const d = params[i]?.type;
      // The static type proves the parameter's, or the lane does where the
      // static type says nothing (`unknown`), or the value is a proven
      // integer (`x + 1` of a parameter of no stated type given an
      // integer; CE-2050). A lane proves no wider static type by itself:
      // `sqrt(t)` of type `number` is complex in the interpreter for a
      // negative `t`, and `floor(ln(t))` is `-oo` at `t = 0`. A parameter
      // of no stated type that holds a real has the static type `real`
      // there (`cx.staticType()`; CE-2104).
      const s =
        d === undefined || isSubtype(op.type.type, d)
          ? op.type.type
          : cx.staticType(op);
      if (
        d !== undefined &&
        !isSubtype(s!, d) &&
        !(
          isUntyped(op.type.type) && laneProves(type(v), cx.tuples.has(v), d)
        ) &&
        !(isSubtype('integer', d) && provenInteger(cx, v))
      )
        decline(
          op,
          `an argument of ${what} of type \`${engineTypeToString(s!)}\`, which does not prove \`${engineTypeToString(d)}\``
        );
      // The interpreter binds a list whole: at a parameter of the
      // implementation that is not a list, a user function would map over
      // it.
      const p = declared[i]?.type;
      if (
        type(v).shape.length > 0 &&
        cx.tuples.get(v) !== 0 &&
        !(typeof p === 'object' && p.kind === 'list')
      )
        decline(
          op,
          `a list argument of ${what} at a parameter of type \`${p === undefined ? 'unknown' : engineTypeToString(p)}\` (the interpreter binds the list whole)`
        );
      if (captured !== undefined) cx.b.captures.add(captured);
      return v;
    };
    // A function literal reads its captures after the other arguments, which
    // can write them, as in `call()` of `lower-functions.ts`.
    const first = args.map((op, i) =>
      cx.readsLate(op) ? undefined : lowerArgument(op, i)
    );
    const values = args.map((op, i) => first[i] ?? lowerArgument(op, i));
    stores();
    return { call: ce._fn(member, args) as Fn, binding, values };
  };

  return { dispatch, implementations, readImplementations };
}
