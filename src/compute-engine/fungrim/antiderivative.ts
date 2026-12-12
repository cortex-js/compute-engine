import type { Expression } from '../types-expression.js';
import type { IComputeEngine } from '../types-engine.js';
import { isFunction, isNumber } from '../boxed-expression/type-guards.js';
import { isLibraryOperator, shadowsLibraryName } from '../library-shadowing.js';
import { subsWithCapture } from '../boxed-expression/subs-capture-mode.js';
import {
  boxCompiledRule,
  FUNGRIM_CORE,
  type BoxedRuleParts,
} from './loader.js';

// Use only identities that preserve the principal value, including at
// endpoints. Never pull in solve templates or the host's simplify rules.
const selected = new Set([
  '208da7', // Li₂(i)
  '19d480',
  'e68d11',
  'f826a6',
  '48ac55', // Gamma
  '157c6c',
  '3c1021',
  '645e30',
  '706783',
  'c6c92a', // arctangent values
  '699c83',
  '2f1f7b', // logarithm values
  '1c22f1',
  'da58f7',
  '56667c',
  '69c5ef',
  'e2161b', // sine
  '3cc884', // square root of a real square
  '4c1e1e', // principal log of an exponential
  'f516e3', // principal arctangent of a tangent
  '98688d',
  'abadc7', // Kummer M products equal to erf
  'be533c', // Kummer transformation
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
  'Add',
  'Negate',
  'Multiply',
  'Divide',
  'Power',
  'Sqrt',
  'Abs',
  'Ln',
  'Sin',
  'Cos',
  'Tan',
  'Arctan',
  'Gamma',
  'PolyLog',
  'SinIntegral',
  'CosIntegral',
  'SinhIntegral',
  'CoshIntegral',
  'FresnelS',
  'FresnelC',
  'ExpIntegralEi',
  'LogIntegral',
  'Hypergeometric1F1',
]);

// Cofunction shifts in Rubi can leave x/2 − π/2 + π/4 + π/4 inside
// CosIntegral. Collect exact rational multiples before matching and before
// the outer evaluator combines like terms. Never use periodicity here:
// dropping even 2π from the argument of Ci would change its value.
function collectPi(e: Expression): Expression {
  if (e.operator !== 'Add' || !isFunction(e)) return e;
  const ce = e.engine;
  const rest: Expression[] = [];
  let total: Expression = ce.Zero;
  for (const term of e.ops) {
    if (term.isSame(ce.Pi)) total = total.add(1);
    else if (
      isFunction(term) &&
      term.operator === 'Multiply' &&
      term.nops === 2 &&
      term.op2.isSame(ce.Pi) &&
      isNumber(term.op1) &&
      term.op1.isExact &&
      term.op1.type.matches('rational')
    )
      total = total.add(term.op1);
    else rest.push(term);
  }
  if (e.nops - rest.length < 2 || !isNumber(total) || !total.isExact) return e;
  if (!total.isSame(0)) rest.push(total.mul(ce.Pi));
  return ce.function('Add', rest);
}

// Compare Fungrim 16a1f4 at c = 1 and c = 2 with 02e3d2 and f8de2e.
// The identities extend from positive arguments to the principal branch.
// Keep the principal square root intact, including when z is a square.
function upperGamma(s: Expression, z: Expression): Expression | undefined {
  if (
    !isNumber(s) ||
    !s.isExact ||
    !z.type.matches('number') ||
    z.isFinite === false
  )
    return undefined;
  const ce = z.engine;
  if (s.isSame(1) && !shadowsLibraryName(ce, 'ExponentialE'))
    return ce.E.pow(z.neg());
  if (
    s.isSame(ce.number([1, 2])) &&
    !['Pi', 'Sqrt', 'Erfc'].some((name) => shadowsLibraryName(ce, name))
  )
    return ce.Pi.sqrt().mul(ce.function('Erfc', [ce.function('Sqrt', [z])]));
  return undefined;
}

// At a = 1, b = 2 the series in Fungrim a61f01 gives
// z M(1,2,z) = exp(z) − 1. Consume a matching factor in the product so
// that no division by z is introduced, including at W(0).
function kummerProduct(e: Expression): Expression {
  if (!isFunction(e)) return e;
  const factors = [...e.ops];
  let i = factors.findIndex((op) => op.operator === 'Hypergeometric1F1');
  let m = factors[i];
  let coefficient: Expression | undefined;
  // Integration by parts also leaves w^k (1 + c M). Consume one w
  // across the two terms without expanding the rest of the primitive.
  if (i < 0) {
    for (const [j, sum] of factors.entries()) {
      if (!isFunction(sum) || sum.operator !== 'Add' || sum.nops !== 2)
        continue;
      const term = sum.op1.isSame(1)
        ? sum.op2
        : sum.op2.isSame(1)
          ? sum.op1
          : undefined;
      if (
        !term ||
        !isFunction(term) ||
        term.operator !== 'Multiply' ||
        term.nops !== 2 ||
        !isNumber(term.op1) ||
        !term.op1.isExact ||
        term.op2.operator !== 'Hypergeometric1F1'
      )
        continue;
      coefficient = term.op1;
      m = term.op2;
      i = j;
      break;
    }
  }
  if (
    i < 0 ||
    !isFunction(m) ||
    !isLibraryOperator(m, 'Hypergeometric1F1') ||
    m.nops !== 3 ||
    !isNumber(m.op1) ||
    !m.op1.isExact ||
    !isNumber(m.op2) ||
    !m.op2.isExact ||
    !m.op1.isSame(1) ||
    !m.op2.isSame(2)
  )
    return e;
  const ce = e.engine;
  const z = m.op3;
  let base = z;
  let scale = ce.One;
  if (
    isFunction(z) &&
    z.operator === 'Multiply' &&
    z.nops === 2 &&
    isNumber(z.op1) &&
    z.op1.isExact &&
    z.op1.isInteger &&
    !z.op1.isSame(0)
  ) {
    scale = z.op1;
    base = z.op2;
  }
  if (
    base.isFinite === false ||
    !(
      base.type.matches('complex') ||
      (isFunction(base) &&
        base.nops === 1 &&
        isLibraryOperator(base, 'LambertW'))
    )
  )
    return e;
  for (let j = 0; j < factors.length; j++) {
    if (j === i) continue;
    const f = factors[j];
    if (f.isSame(base)) factors[j] = ce.One;
    else if (
      isFunction(f) &&
      f.operator === 'Power' &&
      f.op1.isSame(base) &&
      isNumber(f.op2) &&
      f.op2.isInteger &&
      f.op2.isExact &&
      f.op2.re > 1
    )
      factors[j] = base.pow(f.op2.sub(ce.One));
    else continue;
    const value = ce.E.pow(z).sub(ce.One).div(scale);
    factors[i] = coefficient ? base.add(coefficient.mul(value)) : value;
    return ce.function('Multiply', factors);
  }
  return e;
}

// Charge more for functions that a closed form can eliminate. Count the
// entire tree, even opaque subtrees, before any matching or rebuilding.
function cost(expr: Expression): number {
  let remaining = 128;
  function visit(e: Expression): number {
    if (--remaining < 0) return Infinity;
    let total =
      e.operator === 'PolyLog' || e.operator === 'Hypergeometric1F1'
        ? 13
        : ['Gamma', 'Arctan', 'Ln', 'Sin'].includes(e.operator)
          ? 5
          : 1;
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
    recursive: false,
    useVariations: false,
    matchPermutations: false,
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
      !angle ||
      !isNumber(angle) ||
      !angle.type.matches('real') ||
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
    const rebuilt = ops.some((op, i) => op !== e.ops[i])
      ? e.engine.function(e.operator, ops)
      : e;
    const node = collectPi(rebuilt);
    if (isFunction(node, 'Gamma') && node.nops === 2) {
      if (attempts-- <= 0 || !isLibraryOperator(node, 'Gamma')) return node;
      const next = upperGamma(node.op1, node.op2);
      return next?.isValid && cost(next) < cost(node) ? next : node;
    }
    let best = node;
    if (node.operator === 'Multiply' && isFunction(node)) {
      const m = node.ops.find((op) => op.operator === 'Hypergeometric1F1');
      if (
        !m &&
        !node.ops.some(
          (op) => op.operator === 'Add' && op.has('Hypergeometric1F1')
        )
      )
        return node;
      if (attempts-- <= 0) return node;
      best = kummerProduct(node);
      if (!m || !isLibraryOperator(m, 'Hypergeometric1F1')) return best;
    }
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
