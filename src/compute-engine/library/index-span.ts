import type { Expression } from '../global-types.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';

/** A positive bounded walk does not need to count its source. */
function spanNeedsLength(span: Expression): boolean {
  if (!isFunction(span, '_IndexSpan')) return false;
  return (
    isSymbol(span.op2, 'Nothing') ||
    span.op2.re < 0 ||
    span.op1.re < 0 ||
    (isSymbol(span.op1, 'Nothing') && span.op3.re < 0)
  );
}

/**
 * Resolve an evaluated bracket span against one dimension. A position
 * before the beginning becomes index zero so a second read cannot count
 * it from the end again. The ordinary gather decides the absence marker.
 */
export function spanPositions(
  span: Expression,
  size: number | undefined | (() => number | undefined)
): number[] | Expression | undefined {
  if (!isFunction(span, '_IndexSpan')) return undefined;
  const ce = span.engine;
  for (const op of span.ops) {
    if (isSymbol(op, 'Nothing')) continue;
    if (!isNumber(op)) {
      if (
        op.type.isDisjointFrom('integer') ||
        (op.isPure && isProvablyNonIntegerIndex(op))
      )
        return ce.typeError('integer', op.type, op);
      return undefined;
    }
    if (!op.isInteger) return ce.typeError('integer', op.type, op);
    if (!Number.isSafeInteger(op.re)) return undefined;
  }
  const step = isSymbol(span.op3, 'Nothing') ? 1 : span.op3.re;
  if (step === 0) return ce.error(['out-of-range', 'a nonzero span step', '0']);
  let length = 0;
  if (spanNeedsLength(span)) {
    const count = typeof size === 'function' ? size() : size;
    if (count === undefined) return undefined;
    length = count;
    if (length === Infinity)
      return ce.error([
        'out-of-range',
        'a finite length (use drop or an explicit end)',
        'infinity',
      ]);
    if (!Number.isSafeInteger(length)) return undefined;
  }
  const endpoint = (x: Expression, fallback: number): number =>
    isSymbol(x, 'Nothing') ? fallback : x.re < 0 ? length + (x.re + 1) : x.re;
  const first = endpoint(span.op1, step > 0 ? 1 : length);
  const last = endpoint(span.op2, length);
  const result: number[] = [];
  for (let k = first; step > 0 ? k <= last : k >= last; k += step) {
    if (result.length >= ce.maxCollectionSize)
      return ce.error([
        'out-of-range',
        'a shorter span',
        String(ce.maxCollectionSize),
      ]);
    result.push(Math.max(0, k));
  }
  return result;
}

/**
 * Is `index` a number that is provably NOT an integer — a non-integer
 * machine float or rational, or an exact constant (`5 + √17`, `π`, `3/2`)
 * whose numeric value is finite and stands clear of every integer?
 *
 * Such an index selects no element, so `At` answers the absence marker for
 * it, as it does for an out-of-range integer, instead of staying inert. An
 * inert `At` embeds its collection operand whole, and a helper whose body
 * reads `l[i + √Length(l)]` over a length that is not a perfect square then
 * produced elements that each held an inert read of the level below; four
 * levels of that never finished evaluating.
 *
 * Two readings. A number LITERAL decides exactly: a non-integer machine
 * float or rational is not an integer, however close to one. A symbolic
 * constant is decided from its numeric approximation with a margin, never a
 * bare float test: an exact constant that IS an integer
 * (`(1 + √5)/2 · (1 + √5)/2 − (1 + √5)/2` is 1) approximates to a value
 * within rounding of that integer, and stays inert here — the exact form
 * cannot say, so the read is left alone. The margin is the engine's
 * tolerance, relative to the value, so a coarser precision widens it.
 * Anything that is not a finite real number (a symbol, an expression with
 * unknowns, an infinity, a complex value) is not decided either.
 */
export function isProvablyNonIntegerIndex(index: Expression): boolean {
  // A number literal knows exactly: a non-integer machine float or rational
  // is not an integer, however close to one (`1.0000000001`, `10⁹ + 1/2`).
  // The margin below is for an exact SYMBOLIC constant only.
  if (isNumber(index)) {
    if (index.isComplex || !Number.isFinite(index.re)) return false;
    return !index.isInteger;
  }
  const own = index.re;
  let value = Number.isFinite(own) ? own : NaN;
  if (Number.isNaN(value)) {
    // A symbolic constant: read its numeric approximation. An expression
    // with unknowns cannot approximate to a number, so it is refused before
    // the approximation is attempted (the same guard `operandNumericValue`
    // applies, for the same reason: no discarded numeric work).
    if (index.unknowns.length > 0) return false;
    const approx = index.N();
    if (!isNumber(approx) || approx.isComplex) return false;
    value = approx.re;
  }
  if (!Number.isFinite(value) || Number.isInteger(value)) return false;
  const margin = index.engine.tolerance * Math.max(1, Math.abs(value));
  return Math.abs(value - Math.round(value)) > margin;
}
