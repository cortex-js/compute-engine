import type { EffectSet } from '../../common/type/types.js';

/**
 * A hook that the two effect channels (`effects-of.ts` and
 * `effects-inference.ts`) call for a qualified protocol call,
 * `ProtocolMember(P, "m", args…)`: the effects of the member `m` of the one
 * protocol `P`. `engine-protocols.ts` installs the function
 * (`qualifiedMemberEffects()`). The hook is a separate module with no
 * imports of engine code, so that the effect channels do not import
 * `engine-protocols.ts`, which imports them: that would make a cycle of
 * imports.
 */

type ProtocolMemberEffects = (
  ce: object,
  protocol: string,
  member: string,
  scope?: object
) => EffectSet | undefined;

let hook: ProtocolMemberEffects | undefined;

/** Install the function that `protocolMemberEffects()` calls. */
export function setProtocolMemberEffectsHook(f: ProtocolMemberEffects): void {
  hook = f;
}

/**
 * The effects of a call of the function member `member` of the protocol
 * `protocol` (its name or its identity key, the first operand of
 * `ProtocolMember`), as the scope `scope` sees the protocol and its
 * conformances: the scope that the call reads its names from, or the
 * current scope when `scope` is `undefined`. `undefined` (no effects) when
 * the scope sees no such protocol: the call is then an error when it is
 * evaluated, and it invokes no implementation.
 */
export function protocolMemberEffects(
  ce: object,
  protocol: string,
  member: string,
  scope?: object
): EffectSet | undefined {
  return hook?.(ce, protocol, member, scope);
}
