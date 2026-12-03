import { ComputeEngine } from '../../../src/compute-engine';

/**
 * Ellipsis fold barrier.
 *
 * An `Add`/`Multiply` whose operands include the symbol
 * `ContinuationPlaceholder` (produced by parsing `\dots`/`\ldots`/`\cdots` in a
 * sum or product) is a *notational* object, not an arithmetic one. It must not
 * fold numeric literals across the continuation, must preserve source operand
 * order and nested operand structure (anchors like `2n`), and must stay inert
 * under `evaluate()`/`.N()`/`simplify()`.
 */

// A fresh engine per suite avoids cross-test symbol retyping.
const ce = new ComputeEngine();

describe('Continuation placeholder (ellipsis fold barrier)', () => {
  test('Add: 1 + 2 + … + n does not fold or reorder', () => {
    const e = ce.parse('1 + 2 + \\dots + n');
    expect(e.json).toEqual(['Add', 1, 2, 'ContinuationPlaceholder', 'n']);
  });

  test('Add: evaluate() and N() are inert', () => {
    const e = ce.parse('1 + 2 + \\dots + n');
    expect(e.evaluate().json).toEqual([
      'Add',
      1,
      2,
      'ContinuationPlaceholder',
      'n',
    ]);
    expect(e.N().json).toEqual(['Add', 1, 2, 'ContinuationPlaceholder', 'n']);
  });

  test('Add: simplify() is inert', () => {
    const e = ce.parse('1 + 2 + \\dots + n');
    expect(e.simplify().json).toEqual([
      'Add',
      1,
      2,
      'ContinuationPlaceholder',
      'n',
    ]);
  });

  test('Multiply: 2 · 4 · … · 2n preserves order and the 2n anchor', () => {
    const e = ce.parse('2 \\cdot 4 \\cdot \\dots \\cdot 2n');
    expect(e.json).toEqual([
      'Multiply',
      2,
      4,
      'ContinuationPlaceholder',
      ['Multiply', 2, 'n'],
    ]);
  });

  test('Multiply: evaluate() and N() are inert (anchor intact)', () => {
    const e = ce.parse('2 \\cdot 4 \\cdot \\dots \\cdot 2n');
    const expected = [
      'Multiply',
      2,
      4,
      'ContinuationPlaceholder',
      ['Multiply', 2, 'n'],
    ];
    expect(e.evaluate().json).toEqual(expected);
    expect(e.N().json).toEqual(expected);
  });

  test('Multiply: simplify() is inert (anchor intact)', () => {
    const e = ce.parse('2 \\cdot 4 \\cdot \\dots \\cdot 2n');
    expect(e.simplify().json).toEqual([
      'Multiply',
      2,
      4,
      'ContinuationPlaceholder',
      ['Multiply', 2, 'n'],
    ]);
  });

  test('LaTeX round-trip preserves the continuation and structure', () => {
    const e = ce.parse('1 + 2 + \\dots + n');
    expect(e.latex).toContain('\\dots');
    // Serialize, then re-parse to the same structure.
    const reparsed = ce.parse(e.latex);
    expect(reparsed.json).toEqual([
      'Add',
      1,
      2,
      'ContinuationPlaceholder',
      'n',
    ]);
  });

  test('Multiply round-trips through LaTeX (numeric 2n anchor)', () => {
    const e = ce.parse('2 \\cdot 4 \\cdot \\dots \\cdot 2n');
    // The serializer must emit an explicit separator around the ellipsis so it
    // does not merge with an adjacent factor (juxtaposition reparses as Range).
    const reparsed = ce.parse(e.latex);
    expect(reparsed.json).toEqual([
      'Multiply',
      2,
      4,
      'ContinuationPlaceholder',
      ['Multiply', 2, 'n'],
    ]);
  });

  test('Multiply round-trips through LaTeX (bare symbol n anchor)', () => {
    const e = ce.parse('2 \\cdot 4 \\cdot \\dots \\cdot n');
    const reparsed = ce.parse(e.latex);
    expect(reparsed.json).toEqual([
      'Multiply',
      2,
      4,
      'ContinuationPlaceholder',
      'n',
    ]);
  });

  test('AsciiMath prints the ellipsis', () => {
    const e = ce.parse('1 + 2 + \\dots + n');
    expect(e.toString()).toBe('1 + 2 + ... + n');
  });

  test('Nested: x + (1 + 2 + … + n) stays inert (order may differ)', () => {
    const e = ce.parse('x + (1 + 2 + \\dots + n)');
    // The inner continuation-bearing Add is lifted by flatten, but the fold is
    // still skipped: no numeric literals are combined and the placeholder is
    // preserved.
    const json = e.json as unknown[];
    expect(json[0]).toBe('Add');
    expect(json).toContain('ContinuationPlaceholder');
    expect(json).toContain('n');
    expect(json).toContain('x');
    expect(json).toContain(1);
    expect(json).toContain(2);
    // Crucially: 1 and 2 are NOT folded into 3.
    expect(json).not.toContain(3);
  });

  test('Negate: -(2 · 4 · … · 2n) does not fold across the continuation', () => {
    const e = ce.parse('-(2 \\cdot 4 \\cdot \\dots \\cdot 2n)');
    // The parsed form keeps the notational product wrapped in Negate.
    expect(e.json).toEqual([
      'Negate',
      ['Multiply', 2, 4, 'ContinuationPlaceholder', ['Multiply', 2, 'n']],
    ]);
    // Evaluating distributes the sign into the leading coefficient but the
    // placeholder and the elided terms are still not folded together.
    const ev = e.evaluate().json as unknown[];
    expect(ev[0]).toBe('Multiply');
    expect(ev).toContain('ContinuationPlaceholder');
  });

  test('List → Range inference is unaffected', () => {
    // A List with an ellipsis is a separate (Range) path and must keep working.
    expect(ce.parse('[1, 2, \\ldots, 10]').json).toEqual(['Range', 1, 10, 1]);
  });

  test('List → Range: symbolic single-anchor bounds (Tycho 2026-07-11)', () => {
    // Compound bounds used to fall through to a raw List with a literal
    // ContinuationPlaceholder that enumerated as NaN.
    expect(ce.parse('\\left[-N,\\ldots,N\\right]').json).toEqual([
      'Range',
      ['Negate', 'N'],
      'N',
    ]);
    expect(ce.parse('\\left[-3N,\\ldots,3N\\right]').json).toEqual([
      'Range',
      ['Multiply', -3, 'N'],
      ['Multiply', 3, 'N'],
    ]);
    // Substituting the free variable yields an enumerable range
    const r = ce.parse('\\left[-N,\\ldots,N\\right]').subs({ N: 2 }).evaluate();
    expect([...r.each()].map((x) => x.toString())).toEqual([
      '-2',
      '-1',
      '0',
      '1',
      '2',
    ]);
  });

  test('Range with low-precedence start round-trips through LaTeX', () => {
    // `..` binds tighter than prefix minus: an unwrapped `-N..N` reparses
    // as -(N..N), so the serializer must parenthesize the start.
    const e = ce.parse('\\left[-N,\\ldots,N\\right]');
    expect(ce.parse(e.latex).json).toEqual(e.json);
  });

  // ---------------------------------------------------------------------------
  // Subtraction-spelled ellipsis (`… - \dots`). When the additive chain carries
  // a continuation, the parser rewrites its `Subtract` groupings into explicit
  // `Negate` terms, so the signed samples (`1, -2, 4`) survive as distinct
  // operands instead of pair-folding (`Subtract(1,2)` → `-1`) before the
  // recognizer runs. The trailing `- \dots` surfaces as a
  // `Negate(ContinuationPlaceholder)` operand; the fold barrier recognizes it.
  // ---------------------------------------------------------------------------

  test('Add (subtraction): 1 - 2 + 4 - … + x does not fold across the continuation', () => {
    const e = ce.parse('1 - 2 + 4 - \\dots + x');
    // The signed samples `1, -2, 4` stay distinct (they are NOT combined —
    // `1 - 2` does not fold to `-1`, and `-1 + 4` does not become `3`), source
    // order is preserved, and the negated placeholder is kept as
    // `Negate(ContinuationPlaceholder)`.
    expect(e.json).toEqual([
      'Add',
      1,
      -2,
      4,
      ['Negate', 'ContinuationPlaceholder'],
      'x',
    ]);
    // No fold across the continuation.
    expect(e.json).not.toContain(3);
  });

  test('Add (subtraction): evaluate() / N() / simplify() are inert', () => {
    const e = ce.parse('1 - 2 + 4 - \\dots + x');
    const expected = [
      'Add',
      1,
      -2,
      4,
      ['Negate', 'ContinuationPlaceholder'],
      'x',
    ];
    expect(e.evaluate().json).toEqual(expected);
    expect(e.N().json).toEqual(expected);
    expect(e.simplify().json).toEqual(expected);
  });

  test('Add (subtraction): LaTeX round-trip preserves the continuation', () => {
    const e = ce.parse('1 - 2 + 4 - \\dots + x');
    expect(e.latex).toContain('\\dots');
    expect(ce.parse(e.latex).json).toEqual([
      'Add',
      1,
      -2,
      4,
      ['Negate', 'ContinuationPlaceholder'],
      'x',
    ]);
  });

  test('Add (subtraction): symbolic samples a - b - … - c stay unfolded and ordered', () => {
    // With non-numeric samples nothing can fold, so the barrier preserves every
    // signed sample: `a, -b, …, -c`.
    const e = ce.parse('a - b - \\dots - c');
    const expected = [
      'Add',
      'a',
      ['Negate', 'b'],
      ['Negate', 'ContinuationPlaceholder'],
      ['Negate', 'c'],
    ];
    expect(e.json).toEqual(expected);
    expect(e.evaluate().json).toEqual(expected);
    expect(e.N().json).toEqual(expected);
    expect(e.simplify().json).toEqual(expected);
    // Round-trips through LaTeX.
    expect(ce.parse(e.latex).json).toEqual(expected);
  });

  test('Non-regression: additive-ellipsis fix leaves + spelled sums unchanged', () => {
    expect(ce.parse('1 + 2 + \\dots + n').json).toEqual([
      'Add',
      1,
      2,
      'ContinuationPlaceholder',
      'n',
    ]);
    expect(ce.parse('2 \\cdot 4 \\cdot \\dots \\cdot 2n').json).toEqual([
      'Multiply',
      2,
      4,
      'ContinuationPlaceholder',
      ['Multiply', 2, 'n'],
    ]);
  });
});

describe('a run with a second ellipsis after its last term', () => {
  // `a \\dots b` is a `Range` from a first term to a LAST term. A second
  // ellipsis after `b` says there is no last term, so the run is a sequence
  // that goes on, the same reading as the comma spelling
  // `1, 2, \\dots, n, \\dots`. It used to be a `Range` whose upper bound was
  // `Sequence(a_k, ContinuationPlaceholder)`, a tuple where a number is
  // expected, so the parse carried an `incompatible-type` error (the MathNet
  // corpus case `[ellipsis]`, `docs/mathnet/parser-test-cases.json`).
  const local = new ComputeEngine();

  test('juxtaposed terms', () => {
    const e = local.parse('\\alpha = 0, a_1a_2a_3 \\dots a_k \\dots');
    expect(e.isValid).toBe(true);
    expect(e.json).toEqual([
      'Tuple',
      ['Equal', 'alpha', 0],
      ['Multiply', 'a_1', 'a_2', 'a_3'],
      'ContinuationPlaceholder',
      'a_k',
      'ContinuationPlaceholder',
    ]);
  });

  test('is the reading of the comma spelling', () => {
    expect(local.parse('a_1 \\dots a_k \\dots').json).toEqual([
      'Sequence',
      'a_1',
      'ContinuationPlaceholder',
      'a_k',
      'ContinuationPlaceholder',
    ]);
    expect(local.parse('1, 2, \\dots, n, \\dots').json).toEqual([
      'Tuple',
      1,
      2,
      'ContinuationPlaceholder',
      'n',
      'ContinuationPlaceholder',
    ]);
  });

  test('round-trips through LaTeX', () => {
    for (const source of [
      'a_1 \\dots a_k \\dots',
      '\\alpha = 0, a_1a_2a_3 \\dots a_k \\dots',
    ]) {
      const e = local.parse(source);
      expect(local.parse(e.latex).json).toEqual(e.json);
    }
  });

  test('one ellipsis is still a Range', () => {
    expect(local.parse('a_1a_2 \\dots a_k').json).toEqual([
      'Range',
      ['Multiply', 'a_1', 'a_2'],
      'a_k',
    ]);
    expect(local.parse('1 \\dots 5').json).toEqual(['Range', 1, 5]);
    expect(local.parse('1..5').json).toEqual(['Range', 1, 5]);
  });
});
