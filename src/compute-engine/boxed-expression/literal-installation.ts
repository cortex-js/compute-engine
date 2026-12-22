import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { isEffectSubset } from '../../common/type/effects.js';
import { signatureEffects } from '../../common/type/utils.js';
import { markLocalBinding } from './declared-local.js';
import {
  effectsContractStateOf,
  latestDeclaredEffectsSite,
  recordEffectsTransition,
} from './effects-provenance.js';
import {
  EffectContractError,
  inferFunctionLiteralEffects,
} from './effects-inference.js';
import {
  refreshResolvedSource,
  registerProvisionalDependents,
  type ProvisionalDependent,
} from './provisional-application.js';

/** The `Function` literal a dependent currently holds: the operator
 * definition's lambda, or the value definition's value. */
export function dependentLiteral(
  def: ProvisionalDependent
): Expression | undefined {
  return 'signature' in def ? def._lambdaLiteral : def.value;
}

/** Install a re-derived literal on a dependent, whichever kind it is.
 *
 * This is the one site that mutates a pre-existing definition IN PLACE
 * during the provisional-repair cascade: it does not route through
 * `updateDef`. The Epsil static check records a definition handed to this
 * repair before it runs (`beforeDefinitionWrite()`). */
export function installRebuiltLiteral(
  ce: ComputeEngine,
  def: ProvisionalDependent,
  rebuilt: Expression
): Expression | undefined {
  if ('signature' in def) {
    // Attribute the effects change to the rebuilt literal, even during
    // canonicalization of another expression. _update also registers
    // any remaining provisional reads.
    const effectsBefore = effectsContractStateOf(def);
    // A re-derivation keeps the mark of a local (`_bindsLocal`). A declared
    // contract that was trusted at install stays trusted
    // (`_contractTrusted`).
    const op = def as { _rederiving?: boolean };
    op._rederiving = true;
    try {
      def._update(
        (def as { _bindsLocal?: boolean })._bindsLocal === true
          ? markLocalBinding({ evaluate: rebuilt })
          : { evaluate: rebuilt }
      );
    } finally {
      op._rederiving = false;
    }
    recordEffectsTransition(
      def,
      effectsBefore,
      effectsContractStateOf(def),
      def.signature,
      rebuilt
    );
  } else {
    // A value definition under a DECLARED effects contract (`(number) pure
    // -> number`) checks the rebuilt literal against it, as the operator
    // branch does inside `_update()`: a body that a product reading kept
    // pure (`x ↦ 2h(x)` with `h` not yet a function) can become an
    // effectful application when `h` gains a definition. The check throws
    // before the write, so the previous literal stays, and the caller keeps
    // the definition registered and reports the error. A walk that saw an
    // unresolved head cannot decide the check, and the literal is installed
    // as for the operator branch.
    const declared = signatureEffects(def.type.type);
    const name = dependentName(def);
    if (name !== undefined && (declared !== undefined || def.effectsDeclared)) {
      const inferred = inferFunctionLiteralEffects(ce, rebuilt, {
        selfName: name,
      });
      if (
        !inferred.unresolvedHead &&
        !isEffectSubset(inferred.effects, declared)
      )
        throw new EffectContractError(
          name,
          declared,
          inferred.effects,
          latestDeclaredEffectsSite(def)
        );
    }
    // A constant keeps its function: only the reading of the body changes. The
    // definition is writable for this write only.
    const flags = def as unknown as { _isConstant: boolean };
    const constant = flags._isConstant;
    flags._isConstant = false;
    try {
      def.value = rebuilt;
    } finally {
      flags._isConstant = constant;
    }
    registerProvisionalDependents(ce, rebuilt, def);
    // No effects-provenance recording on this branch — deliberately. The
    // `value` setter writes the stored expression only; it never touches the
    // definition's `type` or `effectsDeclared`, which are the two fields the
    // effects contract state is read from, so the before/after comparison a
    // recording would make is identical by construction and could never
    // produce an entry. (W2 of the effects-axis provenance design covers the
    // OPERATOR branch above, whose `_update()` genuinely re-derives and
    // re-stamps the effect set.)
  }
  // A record of `def` in the registry of resolved definitions follows the
  // literal installed now, read back from the definition because the install
  // can box it again (`rederiveResolvedDependents()`).
  const installed = dependentLiteral(def);
  if (installed !== undefined) refreshResolvedSource(def, installed);
  return installed;
}

/** The name a dependent definition is installed under. Both definition classes
 * are constructed with it (`_BoxedOperatorDefinition`,
 * `_BoxedValueDefinition`), but it is not on the public definition interfaces,
 * so read it defensively: a dependent with no readable name simply does not
 * cascade. */
export function dependentName(def: ProvisionalDependent): string | undefined {
  const name = (def as { name?: unknown }).name;
  return typeof name === 'string' && name.length > 0 ? name : undefined;
}
