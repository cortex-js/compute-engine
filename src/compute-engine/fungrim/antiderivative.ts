import type { Expression } from '../types-expression.js';
import type { IComputeEngine } from '../types-engine.js';
import { isFunction, isNumber } from '../boxed-expression/type-guards.js';
import { subsWithCapture } from '../boxed-expression/subs-capture-mode.js';
import { boxCompiledRule, FUNGRIM_CORE, type BoxedRuleParts } from './loader.js';

// Use only identities that preserve the principal value, including at
// endpoints. Never pull in solve templates or the host's simplify rules.
const selected = new Set([
  '208da7', // Li₂(i)
  '19d480', 'e68d11', 'f826a6', '48ac55', // Gamma
  '157c6c', '3c1021', '645e30', '706783', 'c6c92a', // arctangent values
  '699c83', '2f1f7b', // logarithm values
  '1c22f1', 'da58f7', '56667c', '69c5ef', 'e2161b', // sine
  '3cc884', // square root of a real square
  '4c1e1e', // principal log of an exponential
  'f516e3', // principal arctangent of a tangent
]);
const rules = FUNGRIM_CORE.rules.filter(
  (r) => r.target === 'simplify' && selected.has(r.id.slice('fungrim:'.length))
);

type Index = Map<string, BoxedRuleParts[]>;
const cache = new WeakMap<IComputeEngine, Index>();

function index(ce: IComputeEngine): Index {
  const cached = cache.get(ce);
  if (cached) return cached;
  const result: Index = new Map();
  let complete = true;
  for (const entry of rules) {
    const boxed = boxCompiledRule(ce, entry, undefined);
    if ('error' in boxed) {
      // A transient boxing failure must not disable an identity for the
      // lifetime of the engine.
      complete = false;
      continue;
    }
    const head = boxed.rule.match.operator;
    const bucket = result.get(head) ?? [];
    bucket.push(boxed.rule);
    result.set(head, bucket);
  }
  if (complete) cache.set(ce, result);
  return result;
}

// Traverse ordinary arithmetic only. In particular, a body under a binder
// must never inherit assumptions about a same-named outer symbol.
const transparent = new Set([
  'Add', 'Negate', 'Multiply', 'Divide', 'Power', 'Sqrt', 'Abs',
  'Ln', 'Sin', 'Cos', 'Tan', 'Arctan', 'Gamma', 'PolyLog',
]);

// Charge more for functions that a closed form can eliminate. Count the
// entire tree, even opaque subtrees, before any matching or rebuilding.
function cost(expr: Expression): number {
  let remaining = 128;
  function visit(e: Expression): number {
    if (--remaining < 0) return Infinity;
    let total = e.operator === 'PolyLog' ? 13 :
      ['Gamma', 'Arctan', 'Ln', 'Sin'].includes(e.operator) ? 5 : 1;
    if (isFunction(e)) {
      for (const op of e.ops) {
        total += visit(op);
        if (!Number.isFinite(total)) break;
      }
    }
    return total;
  }
  return visit(expr);
}

function rewrite(e: Expression, rule: BoxedRuleParts): Expression | undefined {
  const sub = e.match(rule.match, {
    recursive: false, useVariations: false, matchPermutations: false,
  });
  if (!sub) return undefined;
  // No tolerance-based matches of a literal or a coefficient.
  if (!e.isSame(subsWithCapture(rule.match, sub, { canonical: true })))
    return undefined;
  // Require a structural proof of the strip bounds before running the
  // normal Fungrim guards. A numerical estimate near a cut is insufficient.
  if (rule.id === 'fungrim:4c1e1e' && !sub._z?.type.matches('real'))
    return undefined;
  if (rule.id === 'fungrim:f516e3') {
    const angle = sub._theta;
    if (
      !angle || !isNumber(angle) || !angle.type.matches('real') ||
      !(Math.abs(angle.re) <= 1)
    )
      return undefined;
  }
  if (rule.condition && !rule.condition(sub)) return undefined;
  return subsWithCapture(rule.replace, sub, { canonical: true });
}

/**
 * Reduce a primitive or its substituted value with a bounded selection of
 * guarded Fungrim identities. Pass as `loadIntegrationRules`'s postprocessor.
 * This does not install rules on the engine.
 */
export function simplifyAntiderivative(primitive: Expression): Expression {
  const initial = cost(primitive);
  if (!Number.isFinite(initial) || !primitive.isValid || !primitive.isPure)
    return primitive;
  const byHead = index(primitive.engine);
  let attempts = 64;

  function visit(e: Expression): Expression {
    if (!isFunction(e) || !transparent.has(e.operator) || attempts <= 0)
      return e;
    const ops = e.ops.map(visit);
    const node = ops.some((op, i) => op !== e.ops[i])
      ? e.engine.function(e.operator, ops)
      : e;
    let best = node;
    for (const rule of byHead.get(node.operator) ?? []) {
      if (attempts-- <= 0) break;
      const next = rewrite(node, rule);
      if (next?.isValid && cost(next) < cost(best)) best = next;
    }
    return best;
  }

  let best = primitive;
  for (let pass = 0; pass < 3 && attempts > 0; pass++) {
    const next = visit(best);
    if (next === best || !next.isValid || cost(next) >= cost(best)) break;
    best = next;
  }
  return best;
}
