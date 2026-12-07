import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import type {
  Interval,
  IntervalResult,
} from '../../../../src/compute-engine/interval/types';

/** `compile()` to `interval-js`, with the call shape of a target's `compile()`. */
const INTERVAL_JS = {
  compile: (expr: any, options: Record<string, unknown> = {}) =>
    compile(expr, { ...options, to: 'interval-js' } as any) as any,
};

const p = (lo: number, hi: number = lo): Interval => ({ lo, hi });

/** The enclosure carried by a result (`interval`, `partial`, or a
 *  `singular` jump), failing the test when it has none. */
function valueOf(r: IntervalResult): Interval {
  const v = 'value' in r ? r.value : undefined;
  expect(v).toBeDefined();
  return v!;
}

describe('interval-js encloses exact angle conversions (CE-522.8)', () => {
  test('Cos at a quarter turn contains 0', () => {
    const ce = new ComputeEngine();
    const ijs = INTERVAL_JS;
    const cases = [
      ['turn', 0.25],
      ['deg', 90],
      ['grad', 100],
    ] as const;
    for (const [unit, quarter] of cases) {
      ce.angularUnit = unit;
      const cos = ijs.compile(ce.parse('\\cos(x)')).run!({
        x: { lo: quarter, hi: quarter },
      }) as IntervalResult;
      const { lo, hi } = valueOf(cos);
      expect(lo).toBeLessThanOrEqual(0);
      expect(hi).toBeGreaterThanOrEqual(0);
      // The inverse head scales its result by the reciprocal factor.
      const asin = ijs.compile(ce.parse('\\arcsin(x)')).run!({
        x: { lo: 1, hi: 1 },
      }) as IntervalResult;
      expect(valueOf(asin).lo).toBeLessThanOrEqual(quarter);
      expect(valueOf(asin).hi).toBeGreaterThanOrEqual(quarter);
    }
  });

});

describe('interval-js roots with a runtime degree (CE-522.12)', () => {
  const ce = new ComputeEngine();
  const ijs = INTERVAL_JS;
  const root = ijs.compile(ce.box(['Root', 'x', 'n']));
  const run = (x: Interval, n: number): IntervalResult =>
    root.run!({ x, n: p(n) }) as IntervalResult;

  test('an even degree over a negative base has no real value', () => {
    // Before: [−2.0000000000000004, 2.0000000000000004].
    expect(run(p(-64, -1), 6).kind).toBe('empty');
  });

  test('an odd degree gives the real root', () => {
    // Before: [−4.000000000000002, 4.000000000000002].
    expect(valueOf(run(p(-64, -1), 3))).toEqual({ lo: -4, hi: -1 });
    const inv = valueOf(run(p(-8), -3));
    expect(inv.lo).toBeLessThanOrEqual(-0.5);
    expect(inv.hi).toBeGreaterThanOrEqual(-0.5);
    expect(inv.hi - inv.lo).toBeLessThan(1e-15);
  });

  test('a degree that is not an integer point takes the power', () => {
    const r = valueOf(run(p(16), 0.5));
    expect(r.lo).toBeLessThanOrEqual(256);
    expect(r.hi).toBeGreaterThanOrEqual(256);
  });
});
