import type { Expression } from '../global-types.js';
import { isSubtype } from '../../common/type/subtype.js';
import { isFunction, isSymbol, sym } from './type-guards.js';
import {
  ANONYMOUS_SLOT_NAMES,
  functionLiteralParameterName,
} from './function-literal.js';
import { collectBinderNames } from './utils.js';
import { isImplicitVariableCandidate } from './implicit-variable-rule.js';
import { isOperatorDef, isValueDef } from './definition-guards.js';

// The variable of a limit that names none (`Limits(Nothing, a, b)`) in a
// canonical `Integrate`. The canonical form writes the variable of each limit
// (`nameIntegralLimits()`, `binding-sites.ts`), so only two kinds of integrand
// leave one without a name: an integrand that does not depend on it, and a
// single name.

/**
 * The integration variable of the limit at index `i` of the canonical
 * `Integrate(f, ...limits)` when that limit names no variable. A bare-symbol
 * integrand (`x` in `\int_0^1 x`) with no value is the function `x ↦ x`, and
 * its symbol is the variable of the first limit that names no variable. The
 * canonical form does not write it, because the symbol can hold a formula when
 * the integral is evaluated. A bare symbol with a value stands for that value:
 * `Integrate` replaces it before it calls this function (`formulaParts()`,
 * `prepare-quotation.ts`), so with `x := 5`, `\int_0^1 x` is 5. A limit that
 * names the symbol makes it the variable: `\int_0^1 x dx` is 1/2. A constant
 * (`Pi`) is not a variable (`isImplicitVariableCandidate()`).
 *
 * The result is:
 * - the name of the variable;
 * - `undefined` when the integrand does not depend on the variable of this
 *   limit: its integral over `[a, b]` is `f·(b − a)`, and `\int_0^1 \pi` is
 *   `π`;
 * - `null` when the integral is not computed: a parameter that no limit
 *   names (a destructuring pattern, or a node that is not in the canonical
 *   form), a bare-symbol integrand whose value is a
 *   function (`g` with `g := t ↦ t^2`, or `Sin`), which is not a constant.
 */
export function implicitIntegrationVariable(
  f: Expression,
  limits: ReadonlyArray<Expression>,
  i: number
): string | undefined | null {
  const variableOf = (l: Expression | undefined): string | undefined =>
    isFunction(l, 'Limits') ? sym(l.op1) : undefined;
  const named = new Set<string>();
  let position = 0;
  for (const [k, l] of limits.entries()) {
    const v = variableOf(l);
    if (v === 'Nothing') {
      if (k < i) position += 1;
    } else if (v) named.add(v);
  }
  if (isFunction(f, 'Function')) {
    const names = f.ops.slice(1).map((p) => functionLiteralParameterName(p));
    return names.some((name) => !named.has(name)) ? null : undefined;
  }
  if (isSymbol(f)) {
    // The integrand of `Integrate` is held: a bare symbol is not bound. Its
    // definition is looked up by name, and not through `.canonical`, which
    // would declare a name that has no definition. An operator definition
    // (`Sin`) is a function.
    const def = f.engine.lookupDefinition(f.symbol);
    if (
      isOperatorDef(def) ||
      (isValueDef(def) && isSubtype(def.value.type.type, 'function'))
    )
      return null;
    if (
      position === 0 &&
      !named.has(f.symbol) &&
      // The rule for one symbol, and not the candidates of `f`: a symbol
      // that holds a formula is not among its own candidates, and it is the
      // variable here, where another limit names a variable.
      !ANONYMOUS_SLOT_NAMES.has(f.symbol) &&
      isImplicitVariableCandidate(
        f.engine,
        f.symbol,
        f.unknowns.includes(f.symbol)
      )
    )
      return f.symbol;
  }
  return undefined;
}

/**
 * A name for the variable of a limit that names no variable, when the
 * integrand has no parameter for it (`implicitIntegrationVariable`). The
 * integrand does not read the variable, and the name must not capture a
 * symbol that the integrand reads. The name does not occur in `exprs` (the
 * integrand, its parameters and the bounds), is not in `avoid`, and has no
 * definition in the engine: a symbol that the integrand reads through an
 * assigned value or the body of a user function (`t` in `c := t + 1`) has a
 * definition, so the name cannot be one that a compile target inlines into
 * the integrand.
 */
export function unusedVariableName(
  exprs: ReadonlyArray<Expression>,
  avoid: Iterable<string> = []
): string {
  const used = new Set<string>(avoid);
  for (const e of exprs) {
    for (const name of e.symbols) used.add(name);
    for (const name of collectBinderNames(e)) used.add(name);
  }
  const ce = exprs[0]?.engine;
  // Boxing declares no name, so a
  // symbol that the integrand reads through an assigned value or the body of
  // a user function can have no definition. These symbols are collected
  // from the values and the bodies.
  if (ce !== undefined) {
    const pending = [...used];
    const visited = new Set<string>();
    while (pending.length > 0) {
      const name = pending.pop()!;
      if (visited.has(name)) continue;
      visited.add(name);
      const def = ce.lookupDefinition(name);
      if (def === undefined) continue;
      const held = isValueDef(def)
        ? def.value.value
        : isOperatorDef(def)
          ? def.operator._lambdaLiteral
          : undefined;
      if (held === undefined) continue;
      for (const inner of held.symbols) {
        used.add(inner);
        pending.push(inner);
      }
    }
  }
  for (let k = 0; ; k++) {
    const name = k === 0 ? 'IntegrationVariable' : `IntegrationVariable_${k}`;
    if (!used.has(name) && ce?.lookupDefinition(name) === undefined)
      return name;
  }
}
