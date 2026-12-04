import { ComputeEngine } from '../../../../src/compute-engine';
import { BigDecimal } from '../../../../src/big-decimal';
import {
  _mapAutoCompileStats as stats,
  _resetMapAutoCompileStats,
  mapAutoCompileRunner,
} from '../../../../src/compute-engine/library/map-auto-compile';
import {
  MIN_EXACT_COMPILE_COUNT,
  exactTierShape,
} from '../../../../src/compute-engine/library/map-exact-proof';
import { expectTypeBetween } from '../../../utils';

/**
 * The EXACT-mode auto-compilation tier for lazy-`Map` `evaluate()` drains
 * (design: `docs/COMPILATION-MODEL.md`, ratified
 * 2026-07-31).
 *
 * An unmarked broadcast-shaped lambda that the static proof shows
 * integer-closed and overflow-free compiles, and its results are re-boxed as
 * EXACT integer literals. Every parity assertion here uses `isSame` (not
 * `isEqual`, not `toBeCloseTo`): the tier's contract is element-level
 * bit-identity with the interpreter, not numeric agreement.
 *
 * Assertions are counter DELTAS on `_mapAutoCompileStats` (reset before each
 * test), so an all-interpreter implementation cannot pass.
 *
 * `precision = 'machine'` (and any explicit precision) mutates the GLOBAL
 * `BigDecimal.precision` static, so it is snapshotted and restored.
 */

/** The item-103 witness: `1 + Mod(Range(0,899) + 29, 900)` — three stacked
 * lazy `Map`s over a 900-element `Range`. */
const WITNESS = [
  'Add',
  1,
  ['Mod', ['Add', ['Range', 0, 899], 29], 900],
] as const;

const WITNESS_LATEX =
  '1+\\operatorname{Mod}\\left(\\operatorname{Range}(0,899)+29,900\\right)';

let savedPrecision: number;

beforeAll(() => {
  savedPrecision = BigDecimal.precision;
});

afterAll(() => {
  BigDecimal.precision = savedPrecision;
});

beforeEach(() => {
  _resetMapAutoCompileStats();
});

/** Drain `expr`'s elements. */
function drain(expr: any): any[] {
  return [...expr.each()];
}

/**
 * Drain the same MathJSON twice on ONE engine — once with `ce.jit = 'off'`
 * (pure interpreter), once with the exact tier live — and assert element-level
 * `isSame` identity. Returns the compiled-side elements and the compiled-side
 * counter snapshot.
 */
function parityDrain(ce: any, json: any) {
  ce.jit = 'off';
  const interpreted = drain(ce.box(json).evaluate());
  _resetMapAutoCompileStats();
  ce.jit = 'auto';
  const compiled = drain(ce.box(json).evaluate());
  const snapshot = { ...stats };

  expect(compiled).toHaveLength(interpreted.length);
  for (let i = 0; i < interpreted.length; i++)
    if (!compiled[i].isSame(interpreted[i]))
      throw new Error(
        `element ${i}: compiled ${compiled[i].toString()} (${compiled[
          i
        ].type.toString()}) is not the same as interpreted ${interpreted[
          i
        ].toString()} (${interpreted[i].type.toString()})`
      );
  return { compiled, interpreted, snapshot };
}

describe('exact Map compile — the item-103 witness', () => {
  test('the evaluate() drain compiles and is element-identical', () => {
    const ce = new ComputeEngine() as any;
    const { compiled, snapshot } = parityDrain(ce, WITNESS);

    // Three levels, each compiled once, every element of every level served
    // by compiled code.
    expect(snapshot.attempts).toBe(3);
    expect(snapshot.compiledHits).toBe(900 * 3);
    expect(snapshot.elementFallbacks).toBe(0);
    expect(snapshot.nanDoubleChecks).toBe(0);

    // The values themselves, against plain JS.
    const expected = Array.from(
      { length: 900 },
      (_, i) => 1 + ((i + 29) % 900)
    );
    expect(compiled.map((x) => x.re)).toEqual(expected);

    // R3: EXACT integer literals, not floats that print alike.
    expectTypeBetween(compiled[0], { atMost: 'integer' });
    expect(compiled[0].isExact).toBe(true);
    expect(compiled[0].json).toBe(30);
  });

  test('this is the DEFAULT (bignum-preferred) precision — R4', () => {
    // The float tier bails out at bignum precision; the exact tier does not,
    // because a proven-safe integer has the same value in float64 and
    // Decimal. A fresh engine is bignum-preferred (precision 21).
    const ce = new ComputeEngine() as any;
    expect(ce.precision).toBeGreaterThan(15);
    drain(ce.box(WITNESS).evaluate());
    expect(stats.attempts).toBe(3);
    expect(stats.compiledHits).toBe(2700);
  });

  test('a high-precision engine produces the same exact integers', () => {
    const ce = new ComputeEngine() as any;
    ce.precision = 50;
    const { compiled, snapshot } = parityDrain(ce, WITNESS);
    expect(snapshot.compiledHits).toBe(2700);
    expect(compiled[0].isSame(30)).toBe(true);
    expect(compiled[899].isSame(29)).toBe(true);
  });
});

describe('exact Map compile — Euclidean-mod parity on negative dividends', () => {
  // The compiled emission is `(((a % b) + b) % b)`: JS `%` is a REMAINDER, so
  // a negative dividend is where a torn template would diverge from the
  // interpreter's floored convention.
  test('a wholly-negative Range crosses the boundary identically', () => {
    const ce = new ComputeEngine() as any;
    const json = ['Mod', ['Add', ['Range', -2000, -1000], 29], 900];
    const { compiled, snapshot } = parityDrain(ce, json);
    expect(snapshot.compiledHits).toBe(1001 * 2);

    const expected = Array.from({ length: 1001 }, (_, i) => {
      const a = -2000 + i + 29;
      return ((a % 900) + 900) % 900;
    });
    expect(compiled.map((x) => x.re)).toEqual(expected);
    // Every result is a non-negative floored residue, never JS's signed one.
    expect(compiled.every((x) => x.re >= 0)).toBe(true);
  });

  test('a Range straddling 0 is identical too', () => {
    const ce = new ComputeEngine() as any;
    const { compiled } = parityDrain(ce, [
      'Mod',
      ['Add', ['Range', -300, 300], 7],
      13,
    ]);
    const expected = Array.from(
      { length: 601 },
      (_, i) => (((-300 + i + 7) % 13) + 13) % 13
    );
    expect(compiled.map((x) => x.re)).toEqual(expected);
  });

  test('a NEGATIVE modulus follows the divisor sign', () => {
    const ce = new ComputeEngine() as any;
    const { compiled, snapshot } = parityDrain(ce, [
      'Mod',
      ['Range', 1, 200],
      -7,
    ]);
    expect(snapshot.compiledHits).toBe(200);
    expect(compiled.every((x) => x.re <= 0)).toBe(true);
    expect(compiled.map((x) => x.re)).toEqual(
      // `+ 0` normalizes JS's `-0` (the engine's exact 0 is signless).
      Array.from({ length: 200 }, (_, i) => ((((i + 1) % -7) + -7) % -7) + 0)
    );
  });
});

describe('exact Map compile — closed operands', () => {
  test('an unassigned symbol declines; elements stay symbolic', () => {
    const ce = new ComputeEngine() as any;
    ce.declare('qsym', 'number');
    const m = ce.box(['Add', ['Range', 1, 200], 'qsym']).evaluate();
    expect(m.operator).toBe('Map');
    const els = drain(m);
    // The proof is the GATE: it runs before any attempt is recorded, so a
    // declining instance never shows up as a compile attempt.
    expect(stats.attempts).toBe(0);
    expect(stats.compiledHits).toBe(0);
    expect(els[0].toString()).toContain('qsym');

    // Interpreter parity.
    ce.jit = 'off';
    const interpreted = drain(
      ce.box(['Add', ['Range', 1, 200], 'qsym']).evaluate()
    );
    ce.jit = 'auto';
    for (let i = 0; i < els.length; i++)
      expect(els[i].isSame(interpreted[i])).toBe(true);
  });

  test('an assigned integer symbol compiles and stays reactive mid-drain', () => {
    const ce = new ComputeEngine() as any;
    // Declare BEFORE boxing and assign AFTER: an already-valued symbol is
    // folded into the canonical body at broadcast-lambda construction, so the
    // reactive shape needs the value to arrive later.
    ce.declare('yr', 'number');
    const m = ce.box(['Add', ['Range', 1, 200], 'yr']).evaluate();
    ce.assign('yr', 7);
    _resetMapAutoCompileStats();

    const it = m.each();
    expect(it.next().value.isSame(8)).toBe(true); // 1 + 7
    expect(stats.attempts).toBe(1);
    expect(stats.compiledHits).toBe(1);

    // Mid-drain reassignment: honored on the very next element (the
    // interpreter's per-element re-read semantics).
    ce.assign('yr', 100);
    expect(it.next().value.isSame(102)).toBe(true); // 2 + 100
    expect(stats.recompiles).toBe(1);

    // A NON-INTEGER value revokes the proof: the instance falls back to the
    // interpreter rather than compiling against a stale proof.
    ce.assign('yr', 1.5);
    const inexact = it.next().value;
    expect(inexact.re).toBe(4.5); // 3 + 1.5, from the interpreter
    expect(stats.compiledHits).toBe(2); // …not a compiled hit

    // Assigning an integer again re-enables the tier.
    ce.assign('yr', 3);
    expect(it.next().value.isSame(7)).toBe(true); // 4 + 3
    expect(stats.compiledHits).toBe(3);
    expect(stats.attempts).toBe(3);
  });

  // ── The proof must be re-asked at COMPILE time, not just at drain start ──
  //
  // The eligibility proof runs when the drain starts; `attemptCompile` bakes
  // symbol values (`tryFoldKnownSymbol`) when it actually compiles. Those are
  // two different moments, and a mutation in between would compile against
  // bounds the proof never established. That is not a benign staleness: the
  // FINAL result can still be a safe integer while an intermediate partial sum
  // overflowed 2^53, so no runtime guard fires and `ce.number(r)` re-boxes a
  // wrong EXACT integer. (Adversarial review 2026-07-31, finding 1.)
  const BIG = 9000000000000000; // 9·10^15; 2·BIG overflows 2^53 − 1

  /** `Map(_1 ↦ _1 + s1 + s2 + s3, Range(1,200))` with all three at 1, plus a
   * `revoke()` that swaps in ±BIG — bounds under which the left-to-right
   * partial sum `_1 + BIG + BIG` is no longer exact even though the total is. */
  function overflowRig(jit: 'auto' | 'off') {
    const ce = new ComputeEngine() as any;
    ce.jit = jit;
    for (const s of ['os1', 'os2', 'os3']) ce.declare(s, 'number');
    ce.assign('os1', 1);
    ce.assign('os2', 1);
    ce.assign('os3', 1);
    const m = ce.box([
      'Map',
      ['Function', ['Add', '_1', 'os1', 'os2', 'os3'], '_1'],
      ['Range', 1, 200],
    ]);
    const revoke = () => {
      ce.assign('os1', BIG);
      ce.assign('os2', BIG);
      ce.assign('os3', -BIG);
    };
    return { ce, m, revoke };
  }

  test('a mutation between iterator creation and the first element is honored', () => {
    // The gate ran with the tiny values; the compile would have used ±BIG.
    const take = (jit: 'auto' | 'off') => {
      const { m, revoke } = overflowRig(jit);
      const it = m.each();
      revoke(); // AFTER the drain started, BEFORE any element
      return [it.next().value, it.next().value, it.next().value];
    };
    _resetMapAutoCompileStats();
    const compiled = take('auto');
    const snapshot = { ...stats };
    const interpreted = take('off');

    for (let i = 0; i < compiled.length; i++)
      expect([i, compiled[i].toString()]).toEqual([
        i,
        interpreted[i].toString(),
      ]);
    // …and specifically NOT the float64-rounded value the un-gated compile
    // produced (9000000000000004 for the third element).
    expect(compiled[2].isSame(9000000000000003)).toBe(true);
    // Every element came from the interpreter: the revoked proof declined.
    expect(snapshot.compiledHits).toBe(0);
  });

  test('a mid-drain revocation stays declined for every later element', () => {
    // Regression for the second trigger: the compiled branch DELETES its cache
    // when the proof is revoked, so the next element arrives at the "no cache"
    // path — which must decline too, or the just-revoked shape is recompiled
    // and wrong values resume after exactly one correct element.
    const take = (jit: 'auto' | 'off') => {
      const { m, revoke } = overflowRig(jit);
      const it = m.each();
      const out: any[] = [];
      for (let i = 0; i < 3; i++) out.push(it.next().value); // compiled, safe
      revoke();
      for (let i = 0; i < 10; i++) out.push(it.next().value);
      return out;
    };
    _resetMapAutoCompileStats();
    const compiled = take('auto');
    const snapshot = { ...stats };
    const interpreted = take('off');

    for (let i = 0; i < compiled.length; i++)
      expect([i, compiled[i].toString()]).toEqual([
        i,
        interpreted[i].toString(),
      ]);
    // The three pre-revocation elements were compiled; nothing after.
    expect(snapshot.compiledHits).toBe(3);
    expect(compiled.slice(0, 3).map((x) => x.re)).toEqual([4, 5, 6]);
    expect(compiled[3].isSame(9000000000000004)).toBe(true); // 4 + BIG
  });

  test('the symbol is dependency-tracked (a reassignment is never stale)', () => {
    const ce = new ComputeEngine() as any;
    ce.declare('yd', 'number');
    const m = ce.box(['Multiply', ['Range', 1, 200], 'yd']).evaluate();
    ce.assign('yd', 3);
    _resetMapAutoCompileStats();
    expect(
      drain(m)
        .slice(0, 3)
        .map((x) => x.re)
    ).toEqual([3, 6, 9]);
    expect(stats.compiledHits).toBe(200);

    ce.assign('yd', 5);
    _resetMapAutoCompileStats();
    expect(
      drain(m)
        .slice(0, 3)
        .map((x) => x.re)
    ).toEqual([5, 10, 15]);
    expect(stats.recompiles).toBe(1);
  });
});

describe('exact Map compile — symbol-valued sources (amendment R6)', () => {
  // R6 (ruled 2026-07-31, design §6): the motivating consumer's dominant
  // firing shape is a rule over a DOCUMENT VARIABLE holding a list, which
  // produces a `Map` whose source operand is the bare symbol. The v1 proof
  // read bounds only from literal `Range`/`List` sources and declined every
  // one of them.
  const integers = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) => from + i);

  test('the firing shape `L + 1` over a symbol list compiles', () => {
    const ce = new ComputeEngine() as any;
    ce.assign('L6', ce.box(['List', ...integers(200)]));
    const m = ce.box(['Add', 'L6', 1]).evaluate();
    expect(m.operator).toBe('Map');
    expect(m.op2.symbol).toBe('L6'); // the source really is the SYMBOL

    const compiled = drain(m);
    expect(stats.attempts).toBe(1);
    expect(stats.compiledHits).toBe(200);

    ce.jit = 'off';
    const interpreted = drain(ce.box(['Add', 'L6', 1]).evaluate());
    ce.jit = 'auto';
    for (let i = 0; i < compiled.length; i++)
      expect([i, compiled[i].isSame(interpreted[i])]).toEqual([i, true]);
    expect(compiled.map((x) => x.re)).toEqual(integers(200, 1));
  });

  test('the GoL-ish chain `1 + Mod(L + 29, 900)` over a symbol list compiles', () => {
    const ce = new ComputeEngine() as any;
    ce.assign('L6b', ce.box(['List', ...integers(200)]));
    const json = ['Add', 1, ['Mod', ['Add', 'L6b', 29], 900]];

    ce.jit = 'off';
    const interpreted = drain(ce.box(json).evaluate());
    _resetMapAutoCompileStats();
    ce.jit = 'auto';
    const compiled = drain(ce.box(json).evaluate());

    expect(stats.attempts).toBe(3); // three stacked levels
    expect(stats.compiledHits).toBe(600);
    for (let i = 0; i < compiled.length; i++)
      expect([i, compiled[i].isSame(interpreted[i])]).toEqual([i, true]);
    expect(compiled.map((x) => x.re)).toEqual(
      integers(200).map((i) => 1 + ((i + 29) % 900))
    );
  });

  test('a symbol whose value is a literal Range compiles', () => {
    const ce = new ComputeEngine() as any;
    ce.assign('R6', ce.box(['Range', 1, 300]));
    const els = drain(ce.box(['Add', 'R6', 1]).evaluate());
    expect(stats.compiledHits).toBe(300);
    expect(els[0].isSame(2)).toBe(true);
    expect(els[299].isSame(301)).toBe(true);
  });

  test('a symbol → symbol → List chain resolves', () => {
    const ce = new ComputeEngine() as any;
    ce.assign('A6', ce.box(['List', ...integers(200)]));
    ce.assign('B6', ce.symbol('A6'));
    const els = drain(ce.box(['Add', 'B6', 1]).evaluate());
    expect(stats.compiledHits).toBe(200);
    expect(els.map((x) => x.re)).toEqual(integers(200, 1));
  });

  test('an unassigned symbol source, a non-integer list, and a cycle decline', () => {
    const ce = new ComputeEngine() as any;
    ce.declare('U6', 'collection<integer>');
    drain(ce.box(['Map', ['Function', ['Add', '_1', 1], '_1'], 'U6']));
    expect(stats.attempts).toBe(0);

    // One inexact element is enough: `literalInteger` rejects it, so the whole
    // scan declines rather than bounding a list it cannot bound.
    ce.assign('F6', ce.box(['List', 1, 2.5, ...integers(200)]));
    _resetMapAutoCompileStats();
    const bad = ce.box(['Add', 'F6', 1]).evaluate();
    expect(bad.at(2).re).toBe(3.5);
    expect(stats.attempts).toBe(0);

    // A symbol cycle just runs out of the depth guard.
    ce.assign('C6a', ce.symbol('C6b'));
    ce.assign('C6b', ce.symbol('C6a'));
    _resetMapAutoCompileStats();
    ce.box(['Map', ['Function', ['Add', '_1', 1], '_1'], 'C6a']).at(1);
    expect(stats.attempts).toBe(0);
  });

  // ── SOURCE reactivity: the guard `symbolDeps` does NOT provide ──────────
  //
  // The compiled body never references the source symbol (it names the
  // SOURCE, not an operand), so it never enters the compiler's `symbolDeps`
  // and `validCompiled` cannot see the source change — it walks an EMPTY dep
  // list and re-stamps. The proof memo's `dynamic` generation revalidation
  // plus the `stillEligible()` gates are the only guard, and the per-element
  // source-bounds check is the backstop under them. Tested explicitly here
  // because the closed-operand reactivity tests above do NOT cover it.
  const SMALL = Array.from({ length: 200 }, (_, i) => 50_000_000 + i); // ² safe
  const LARGE = Array.from({ length: 200 }, (_, i) => 500_000_000 + i); // ² > 2^53

  function squareRig(jit: 'auto' | 'off') {
    const ce = new ComputeEngine() as any;
    ce.jit = jit;
    ce.assign('S6', ce.box(['List', ...SMALL]));
    const m = ce.box([
      'Map',
      ['Function', ['Multiply', '_1', '_1'], '_1'],
      'S6',
    ]);
    return { ce, m, widen: () => ce.assign('S6', ce.box(['List', ...LARGE])) };
  }

  test('a FRESH drain after the source is widened declines', () => {
    const go = (jit: 'auto' | 'off') => {
      const { m, widen } = squareRig(jit);
      const before = drain(m).map((x) => x.toString());
      widen();
      return { before, after: drain(m).map((x) => x.toString()) };
    };
    _resetMapAutoCompileStats();
    const compiled = go('auto');
    const snapshot = { ...stats };
    const interpreted = go('off');

    expect(compiled.before).toEqual(interpreted.before);
    expect(compiled.after).toEqual(interpreted.after);
    // The first drain compiled all 200; the widened one compiled NONE — the
    // revoked proof declined it, and 5·10^8 squared is beyond float64's exact
    // integers, so the interpreter's exact value is the only correct one.
    expect(snapshot.compiledHits).toBe(200);
    expect(compiled.after[0]).toBe(interpreted.after[0]);
  });

  test('a mid-drain source reassignment keeps interpreter parity', () => {
    // A live iterator captures its source, so BOTH paths keep serving the
    // original list — the point of the pin is that they agree, whatever the
    // capture semantics are.
    const go = (jit: 'auto' | 'off') => {
      const { m, widen } = squareRig(jit);
      const it = m.each();
      const out: any[] = [];
      for (let i = 0; i < 3; i++) out.push(it.next().value.toString());
      widen();
      for (let i = 0; i < 5; i++) out.push(it.next().value.toString());
      return out;
    };
    _resetMapAutoCompileStats();
    const compiled = go('auto');
    const interpreted = go('off');
    expect(compiled).toEqual(interpreted);
    expect(compiled[0]).toBe('2500000000000000'); // (5·10^7)², exact
  });

  test('an element outside the proven source interval declines per element', () => {
    // The backstop under the memo, exercised directly on the runner: the proof
    // bounded this source at [0, 199], so a row carrying anything else — or
    // anything inexact — hands the element back to the interpreter instead of
    // running compiled code the proof never covered.
    const ce = new ComputeEngine() as any;
    ce.assign('G6', ce.box(['List', ...integers(200)]));
    const m = ce.box([
      'Map',
      ['Function', ['Multiply', '_1', '_1'], '_1'],
      'G6',
    ]);
    const run = mapAutoCompileRunner(m, { drainStart: true })!;
    expect(run).toBeDefined();
    expect(run([ce.box(99)]).isSame(9801)).toBe(true); // in bounds
    expect(run([ce.box(300000000)])).toBeUndefined(); // out of bounds
    expect(run([ce.box(5.5)])).toBeUndefined(); // not an integer
    expect(stats.compiledHits).toBe(1);
    expect(stats.elementFallbacks).toBe(2);
  });

  test('a bignum-precision (default) engine keeps element parity', () => {
    const ce = new ComputeEngine() as any;
    expect(ce.precision).toBeGreaterThan(15); // default = bignum-preferred
    ce.assign('P6', ce.box(['List', ...integers(200, -100)]));
    const json = ['Add', 1, ['Mod', ['Add', 'P6', 29], 900]];

    ce.jit = 'off';
    const interpreted = drain(ce.box(json).evaluate());
    _resetMapAutoCompileStats();
    ce.jit = 'auto';
    const compiled = drain(ce.box(json).evaluate());

    expect(stats.compiledHits).toBe(600);
    for (let i = 0; i < compiled.length; i++)
      expect([i, compiled[i].isSame(interpreted[i])]).toEqual([i, true]);
    expectTypeBetween(compiled[0], { atMost: 'integer' });
    expect(compiled[0].isExact).toBe(true);
  });
});

describe('exact Map compile — the proof declines', () => {
  /** Build a lazy `Map` directly (below the broadcast laziness threshold the
   * engine would evaluate eagerly). */
  function lazyMap(ce: any, source: any, body: any) {
    return ce.box(['Map', ['Function', body, '_1'], source]);
  }

  test('an overflowing Multiply declines; the interpreter stays exact', () => {
    const ce = new ComputeEngine() as any;
    // 200 · 10^15 = 2·10^17 > 2^53 − 1: the propagated interval leaves the
    // exactly-representable integer range.
    const m = ce.box(['Multiply', ['Range', 1, 200], 1e15]).evaluate();
    expect(m.operator).toBe('Map');
    expect(m.at(200).isSame(200e15)).toBe(true);
    expect(stats.attempts).toBe(0);
    expect(stats.compiledHits).toBe(0);
    // The interpreter's EXACT integer, which float64 could not have held.
    expect(m.at(200).isExact).toBe(true);
    // Past the safe integers, an exact integer serializes as a string of
    // digits (a JSON number there would box as a float).
    expect(m.at(200).json).toEqual({ num: '2e+17' });
  });

  test('a Divide body declines (not integer-closed)', () => {
    const ce = new ComputeEngine() as any;
    const m = ce.box(['Divide', ['Range', 1, 200], 2]).evaluate();
    expect(m.operator).toBe('Map');
    expect(m.at(1).toString()).toBe('1/2'); // exact rational, not 0.5
    expect(m.at(2).isSame(1)).toBe(true);
    expect(stats.attempts).toBe(0);
    expect(stats.compiledHits).toBe(0);
  });

  test('a Remainder body declines (its emission divides in float)', () => {
    const ce = new ComputeEngine() as any;
    const m = lazyMap(ce, ['Range', 1, 200], ['Remainder', '_1', 7]);
    expect(m.at(9).isSame(2)).toBe(true);
    expect(stats.attempts).toBe(0);
  });

  test('a ZERO-valued symbolic modulus declines (the interval excludes 0)', () => {
    const ce = new ComputeEngine() as any;
    ce.declare('mz', 'integer');
    const m = lazyMap(ce, ['Range', 1, 200], ['Mod', '_1', 'mz']);
    ce.assign('mz', 0);
    expect(m.at(1).isNaN).toBe(true);
    expect(stats.attempts).toBe(0);
  });

  test('an UNASSIGNED symbolic modulus declines (no value to bound)', () => {
    const ce = new ComputeEngine() as any;
    ce.declare('mu', 'integer');
    const m = lazyMap(ce, ['Range', 1, 200], ['Mod', '_1', 'mu']);
    expect(m.at(1).toString()).toContain('mu'); // symbolic element
    expect(stats.attempts).toBe(0);
    expect(stats.compiledHits).toBe(0);
  });

  test('a symbolic modulus with a NONZERO integer value compiles', () => {
    // The complement of the two declines above: once the symbol holds a
    // provably nonzero integer, the interval rule applies and the tier fires —
    // for a negative modulus too, where the floored convention makes the sign
    // follow the divisor.
    for (const modulus of [7, -7]) {
      const ce = new ComputeEngine() as any;
      ce.declare('mv', 'integer');
      const m = lazyMap(ce, ['Range', 1, 200], ['Mod', '_1', 'mv']);
      ce.assign('mv', modulus);
      _resetMapAutoCompileStats();
      const compiled = drain(m);
      expect([modulus, stats.compiledHits]).toEqual([modulus, 200]);

      ce.jit = 'off';
      const m2 = lazyMap(ce, ['Range', 1, 200], ['Mod', '_1', 'mv']);
      const interpreted = drain(m2);
      ce.jit = 'auto';
      for (let i = 0; i < compiled.length; i++)
        expect([modulus, i, compiled[i].isSame(interpreted[i])]).toEqual([
          modulus,
          i,
          true,
        ]);
      expect(compiled.map((x) => x.re)).toEqual(
        Array.from(
          { length: 200 },
          (_, i) => ((((i + 1) % modulus) + modulus) % modulus) + 0
        )
      );
    }
  });

  test('non-literal Range bounds decline', () => {
    const ce = new ComputeEngine() as any;
    ce.declare('nn', 'integer');
    ce.assign('nn', 200);
    const m = ce.box([
      'Map',
      ['Function', ['Add', '_1', 1], '_1'],
      ['Range', 1, 'nn'],
    ]);
    expect(JSON.stringify(m.json)).toContain('"nn"');
    expect(m.at(1).isSame(2)).toBe(true);
    expect(m.at(5).isSame(6)).toBe(true);
    expect(stats.attempts).toBe(0);
  });

  test('an unknown-length source declines', () => {
    const ce = new ComputeEngine() as any;
    const m = lazyMap(ce, ['Repeat', 5, 200], ['Add', '_1', 1]);
    expect(m.at(1).isSame(6)).toBe(true);
    expect(drain(m)).toHaveLength(200);
    expect(stats.attempts).toBe(0);
  });

  test('a non-integer literal source declines', () => {
    const ce = new ComputeEngine() as any;
    const list = ['List', ...Array.from({ length: 100 }, (_, i) => i + 0.5)];
    const m = lazyMap(ce, list, ['Add', '_1', 1]);
    expect(m.at(1).re).toBe(1.5);
    expect(stats.attempts).toBe(0);
  });

  test('a non-integer-closed head (Sqrt) declines and stays symbolic', () => {
    const ce = new ComputeEngine() as any;
    const m = lazyMap(ce, ['Range', 1, 200], ['Sqrt', '_1']);
    expect(m.at(2).toString()).toBe('sqrt(2)'); // exact, not 1.414…
    expect(stats.attempts).toBe(0);
  });

  test('an identity level is not compiled (pass-through is optimal)', () => {
    const ce = new ComputeEngine() as any;
    const m = lazyMap(ce, ['Range', 1, 200], '_1');
    expect(m.at(7).isSame(7)).toBe(true);
    expect(stats.attempts).toBe(0);
  });
});

describe('exact Map compile — the size floor', () => {
  // Pins `MIN_EXACT_COMPILE_COUNT` (RATIFIED 2026-07-31): below the floor the
  // tier does not even attempt, because a ~1 ms compile cannot pay itself back
  // over a handful of elements. If the floor is re-ruled, this whole block
  // moves with it.
  test('the floor is exactly MIN_EXACT_COMPILE_COUNT elements', () => {
    expect(MIN_EXACT_COMPILE_COUNT).toBe(64);
    const ce = new ComputeEngine() as any;
    const map = (n: number) =>
      ce.box(['Map', ['Function', ['Add', '_1', 1], '_1'], ['Range', 1, n]]);

    const below = drain(map(MIN_EXACT_COMPILE_COUNT - 1));
    expect(below).toHaveLength(MIN_EXACT_COMPILE_COUNT - 1);
    expect(stats.attempts).toBe(0); // no attempt at all — not even a decline
    expect(below[0].isSame(2)).toBe(true);

    _resetMapAutoCompileStats();
    const at = drain(map(MIN_EXACT_COMPILE_COUNT));
    expect(stats.attempts).toBe(1);
    expect(stats.compiledHits).toBe(MIN_EXACT_COMPILE_COUNT);
    expect(at[0].isSame(2)).toBe(true);
  });
});

describe('exact Map compile — supported heads', () => {
  const ce = new ComputeEngine() as any;
  const map = (body: any, source: any = ['Range', -100, 100]) =>
    ce.box(['Map', ['Function', body, '_1'], source]);

  // EVERY head with a rule in the interval table appears here. The table is a
  // hand-written switch on operator NAMES, so a misspelling is silent — it
  // just declines (fail-closed). This test is what catches it: the ceiling
  // rule shipped as `'Ceiling'`, which is an inert Mathematica alias with no
  // definition, so no `Ceil` body ever compiled until the adversarial review
  // (2026-07-31, finding 10) surfaced it. Add a row here with every new rule.
  test('Abs / Negate / Min / Max / Floor / Ceil / Round / Truncate', () => {
    for (const [body, f] of [
      [['Abs', '_1'], (i: number) => Math.abs(i)],
      [['Negate', '_1'], (i: number) => -i],
      [['Min', '_1', 5], (i: number) => Math.min(i, 5)],
      [['Max', '_1', 5], (i: number) => Math.max(i, 5)],
      [['Floor', '_1'], (i: number) => i],
      [['Ceil', '_1'], (i: number) => i],
      [['Round', '_1'], (i: number) => i],
      [['Truncate', '_1'], (i: number) => i],
      [['Add', '_1', 7], (i: number) => i + 7],
      [['Multiply', '_1', 3], (i: number) => i * 3],
      [['Mod', '_1', 7], (i: number) => ((i % 7) + 7) % 7],
      [['Power', '_1', 3], (i: number) => i * i * i],
    ] as const) {
      _resetMapAutoCompileStats();
      const m = map(body);
      const els = drain(m);
      expect([body[0], stats.compiledHits]).toEqual([body[0], 201]);
      expect(els.map((x) => x.re)).toEqual(
        // `+ 0` normalizes JS's `-0` (the engine's exact 0 is signless).
        Array.from({ length: 201 }, (_, i) => f(-100 + i) + 0)
      );
      expect(els.every((x) => x.isExact)).toBe(true);
    }
  });

  test('a two-source (zip) level compiles', () => {
    _resetMapAutoCompileStats();
    const m = ce
      .box(['Mod', ['Add', ['Range', 1, 200], ['Range', 1, 200]], 7])
      .evaluate();
    const els = drain(m);
    expect(stats.attempts).toBe(2);
    expect(stats.compiledHits).toBe(400);
    expect(els.map((x) => x.re)).toEqual(
      Array.from({ length: 200 }, (_, i) => (2 * (i + 1)) % 7)
    );
  });

  test('an explicit integer List source compiles', () => {
    _resetMapAutoCompileStats();
    const items = Array.from({ length: 120 }, (_, i) => i - 60);
    const m = ce.box([
      'Map',
      ['Function', ['Mod', '_1', 7], '_1'],
      ['List', ...items],
    ]);
    const els = drain(m);
    expect(stats.compiledHits).toBe(120);
    expect(els.map((x) => x.re)).toEqual(items.map((i) => ((i % 7) + 7) % 7));
  });
});

describe('exact Map compile — route parity', () => {
  test('box, parse, iterator and at() all agree', () => {
    const ce = new ComputeEngine() as any;
    const expected = Array.from(
      { length: 900 },
      (_, i) => 1 + ((i + 29) % 900)
    );

    _resetMapAutoCompileStats();
    const boxed = ce.box(WITNESS).evaluate();
    expect(drain(boxed).map((x) => x.re)).toEqual(expected);
    expect(stats.compiledHits).toBe(2700);

    _resetMapAutoCompileStats();
    const parsed = ce.parse(WITNESS_LATEX).evaluate();
    expect(drain(parsed).map((x) => x.re)).toEqual(expected);
    expect(stats.compiledHits).toBe(2700);

    // Each `at()` is its own micro-drain; three levels per access.
    _resetMapAutoCompileStats();
    const random = ce.box(WITNESS).evaluate();
    expect(random.at(1).isSame(expected[0])).toBe(true);
    expect(random.at(450).isSame(expected[449])).toBe(true);
    expect(random.at(-1).isSame(expected[899])).toBe(true);
    expect(stats.attempts).toBe(3);
    expect(stats.compiledHits).toBe(9);
    // Out-of-band accesses are unaffected.
    expect(random.at(0)).toBeUndefined();
    expect(random.at(901)).toBeUndefined();
  });

  test('`ListFrom` materialization of a lazy slice agrees', () => {
    const ce = new ComputeEngine() as any;
    const w = ce.box(WITNESS).evaluate();
    const head = ce.box(['ListFrom', ['Take', w, 4]]).evaluate();
    expect(head.json).toEqual(['List', 30, 31, 32, 33]);
  });
});

describe('exact Map compile — coexistence with the float tier', () => {
  test('at machine precision `.N()` takes the marked tier, evaluate() the exact one', () => {
    const ce = new ComputeEngine() as any;
    ce.precision = 'machine';
    const w = ce.box(WITNESS);

    _resetMapAutoCompileStats();
    const approx = drain(w.N());
    expect(stats.attempts).toBe(3);
    expect(stats.compiledHits).toBe(2700);
    expect(approx[0].re).toBe(30);

    _resetMapAutoCompileStats();
    const exact = drain(w.evaluate());
    expect(stats.attempts).toBe(3);
    expect(stats.compiledHits).toBe(2700);
    // Same values, but the exact drain yields EXACT integer literals.
    expect(exact[0].isSame(30)).toBe(true);
    expectTypeBetween(exact[0], { atMost: 'integer' });
  });

  test("ce.jit = 'off' disables the exact tier too", () => {
    const ce = new ComputeEngine() as any;
    ce.jit = 'off';
    const els = drain(ce.box(WITNESS).evaluate());
    expect(stats.attempts).toBe(0);
    expect(els[0].isSame(30)).toBe(true);
  });
});

describe('exact Map compile — annotated parameters', () => {
  /**
   * Follow-up (1) of `docs/TYPE-SYSTEM.md`:
   * the broadcast-shape gate (`map-broadcast-shape.ts`, shared with Map
   * fusion) admits an ANNOTATED mapping-function parameter when the source's
   * element type provably satisfies the annotation, so such a literal reaches
   * this tier exactly like a bare one. An annotation that is NOT provably
   * satisfied keeps the decline, and with it the loud per-element error the
   * unfused route raises.
   */

  /** `Map((x: T) ↦ body, Range(1, n))` — `n` above the size floor. */
  const annotatedMap = (
    body: any,
    type: string,
    n = MIN_EXACT_COMPILE_COUNT
  ) => ['Map', ['Function', body, ['Typed', '_1', type]], ['Range', 1, n]];

  test('a matching annotation reaches the exact tier, with element parity', () => {
    const ce = new ComputeEngine() as any;
    const { compiled, snapshot } = parityDrain(
      ce,
      annotatedMap(['Multiply', '_1', 2], 'number')
    );
    expect(snapshot.attempts).toBe(1);
    expect(snapshot.compiledHits).toBe(MIN_EXACT_COMPILE_COUNT);
    expect(snapshot.elementFallbacks).toBe(0);
    expect(compiled[0].isSame(2)).toBe(true);
    expectTypeBetween(compiled[0], { atMost: 'integer' });
  });

  test('the annotated and bare spellings compile to the same values', () => {
    const ce = new ComputeEngine() as any;
    const bare = drain(
      ce
        .box([
          'Map',
          ['Function', ['Multiply', '_1', 2], '_1'],
          ['Range', 1, MIN_EXACT_COMPILE_COUNT],
        ])
        .evaluate()
    );
    _resetMapAutoCompileStats();
    const typed = drain(
      ce.box(annotatedMap(['Multiply', '_1', 2], 'number')).evaluate()
    );
    expect(stats.compiledHits).toBe(MIN_EXACT_COMPILE_COUNT);
    expect(typed).toHaveLength(bare.length);
    for (let i = 0; i < bare.length; i++)
      expect(typed[i].isSame(bare[i])).toBe(true);
  });

  test('a WIDENING annotation is accepted (element integer, annotation number)', () => {
    const ce = new ComputeEngine() as any;
    const { snapshot } = parityDrain(
      ce,
      annotatedMap(['Add', '_1', 29], 'number')
    );
    expect(snapshot.compiledHits).toBe(MIN_EXACT_COMPILE_COUNT);
  });

  test('an `integer` annotation matching the Range element type is accepted', () => {
    const ce = new ComputeEngine() as any;
    const { snapshot } = parityDrain(
      ce,
      annotatedMap(['Add', '_1', 29], 'integer')
    );
    expect(snapshot.compiledHits).toBe(MIN_EXACT_COMPILE_COUNT);
  });

  test('a NARROWING annotation never attempts, and errors loudly', () => {
    // The source's element type (`real`) does not satisfy `integer`, so
    // the gate declines: no compile attempt, and the unfused route raises the
    // per-element mismatch error exactly as it does today.
    const ce = new ComputeEngine() as any;
    const src = ['List', ...Array.from({ length: 64 }, (_, i) => i + 0.5)];
    const els = drain(
      ce
        .box([
          'Map',
          ['Function', ['Add', '_1', 1], ['Typed', '_1', 'integer']],
          src,
        ])
        .evaluate()
    );
    expect(stats.attempts).toBe(0);
    expect(els[0].toString()).toContain('incompatible-type');
  });

  test('an unprovable source element type never attempts', () => {
    const ce = new ComputeEngine() as any;
    // A source whose element type is `unknown`: no positive evidence, so the
    // annotation cannot be discharged.
    const m = ce.box([
      'Map',
      ['Function', ['Add', '_1', 1], ['Typed', '_1', 'number']],
      'noSuchSource',
    ]);
    // Typed a collection from its use as a `Map` source since 2026-09-29;
    // the element type is still unknown, so nothing is attempted.
    expect(m.op2.type.toString()).toBe('collection<unknown>');
    drain(m.evaluate());
    expect(stats.attempts).toBe(0);
  });

  test('Mod with a negative dividend keeps the FLOORED convention', () => {
    // The landmine recorded by the exact-compile round: the JS `Mod` emission
    // has a plain-`%` branch (TRUNCATED, sign follows the dividend) that a bare
    // untyped parameter can never reach because it fails `isIntegerValued`. An
    // `integer` annotation does make `isIntegerValued` true, so this pins that
    // the branch still does not fire — it also requires `isNonNegative`, which
    // no type annotation can supply (there is no non-negative numeric primitive
    // type). Both halves of the range are checked against the interpreter.
    const ce = new ComputeEngine() as any;
    const { compiled, snapshot } = parityDrain(ce, [
      'Map',
      ['Function', ['Mod', '_2', 7], ['Typed', '_2', 'integer']],
      [
        'Map',
        ['Function', ['Subtract', '_1', 10], ['Typed', '_1', 'integer']],
        ['Range', -50, 50],
      ],
    ]);
    expect(snapshot.attempts).toBe(2);
    expect(snapshot.compiledHits).toBe(202);
    // Floored: every element is in 0…6, including for negative dividends.
    expect(
      compiled.every((x: any) => x.re >= 0 && x.re <= 6 && x.isSame(x.re))
    ).toBe(true);
    expect(compiled[0].isSame((((-50 - 10) % 7) + 7) % 7)).toBe(true);
  });
});

describe('exact Map compile — an annotated proof is REVALIDATED, not re-taken', () => {
  /**
   * Review follow-up (fix 3b): every annotated `Map` used to arm the proof
   * memo's `dynamic` flag, so ANY `ce.assign` anywhere forced a full re-proof
   * (a spine walk plus the type probe) on the next access — and each `at()` is
   * its own micro-drain. The memo now records the source element-type keys the
   * annotation was discharged against; a generation bump revalidates those and
   * only a key that MOVED re-proves. A proof that read a symbol's VALUE keeps
   * the old behavior: values cannot be revalidated this cheaply.
   */

  test('an unrelated assign keeps the memoized proof (same object back)', () => {
    const ce = new ComputeEngine() as any;
    ce.assign('unrelated', ce.box(0));
    const m = ce.box([
      'Map',
      ['Function', ['Add', 'x', 1], ['Typed', 'x', 'number']],
      ['Range', 1, 1000],
    ]);
    const first = exactTierShape(ce, m);
    expect(first).toBeDefined();

    ce.assign('unrelated', ce.box(42));
    expect(exactTierShape(ce, m)).toBe(first);
  });

  test('a source type that MOVES re-proves and declines', () => {
    const ce = new ComputeEngine() as any;
    const ints = Array.from({ length: 80 }, (_, i) => i + 1);
    ce.assign('xs', ce.box(['List', ...ints]));
    const m = ce.box([
      'Map',
      ['Function', ['Add', 'y', 1], ['Typed', 'y', 'integer']],
      'xs',
    ]);
    expect(exactTierShape(ce, m)).toBeDefined();

    ce.assign('xs', ce.box(['List', ...ints.map((i) => i + 0.5)]));
    expect(exactTierShape(ce, m)).toBeUndefined();
  });

  test('a NESTED declined annotation re-asks like a single-level one', () => {
    // Review follow-up (fix 4a): the annotation-presence check is taken at
    // every level `proveSource` walks, so a nested level that declined on its
    // source's TYPE is not memoized as a permanent negative.
    const ce = new ComputeEngine() as any;
    const m = ce.box([
      'Map',
      ['Function', ['Multiply', 'z', 2], 'z'],
      ['Map', ['Function', ['Add', 'y', 1], ['Typed', 'y', 'integer']], 'ws'],
    ]);
    // `ws` has no value: the inner level's annotation is not provably
    // satisfied, so the proof declines.
    expect(exactTierShape(ce, m)).toBeUndefined();

    ce.assign(
      'ws',
      ce.box(['List', ...Array.from({ length: 80 }, (_, i) => i + 1)])
    );
    expect(exactTierShape(ce, m)).toBeDefined();
  });
});

describe('exact Map compile — a body that is a tree of operations (CE-437)', () => {
  // `x ↦ x^2 + 1` is not one application per level, so `lowerLevel()` does
  // not lower it. The proof propagates the bounds through each node of the
  // body (`proveNestedMap()`), and the compiled results are the
  // interpreter's exact integers.
  const lazyMap = (ce: any, body: any, lo: number, hi: number) =>
    ce.box(['Map', ['Function', body, 'x'], ['Range', lo, hi]]);

  /** The elements and the sum, interpreted and compiled, on one engine. */
  function parity(ce: any, body: any, lo: number, hi: number) {
    ce.jit = 'off';
    const interpreted = drain(lazyMap(ce, body, lo, hi));
    const interpretedSum = ce.box(['Sum', lazyMap(ce, body, lo, hi)]).evaluate();
    ce.jit = 'auto';
    _resetMapAutoCompileStats();
    const compiled = drain(lazyMap(ce, body, lo, hi));
    const hits = stats.compiledHits;
    const compiledSum = ce.box(['Sum', lazyMap(ce, body, lo, hi)]).evaluate();
    expect(compiled).toHaveLength(interpreted.length);
    const same = compiled.every((x, i) => x.isSame(interpreted[i]));
    return {
      hits,
      same,
      sum: compiledSum.toString(),
      sameSum: compiledSum.isSame(interpretedSum),
    };
  }

  test('nested integer bodies compile and match the interpreter', () => {
    const ce = new ComputeEngine() as any;
    for (const body of [
      ['Add', ['Power', 'x', 2], 1],
      ['Add', ['Power', 'x', 3], ['Multiply', -2, 'x'], 7],
      ['Multiply', 'x', ['Add', 'x', 1]],
      ['Power', ['Add', 'x', 1], 2],
      ['Mod', ['Add', ['Power', 'x', 2], ['Multiply', 3, 'x']], 1000],
      ['Abs', ['Subtract', ['Power', 'x', 2], 50]],
      ['Max', ['Power', 'x', 2], ['Multiply', 7, 'x']],
      ['Power', 'x', 4],
      ['Power', 'x', 5],
    ]) {
      const r = parity(ce, body, -100, 100);
      expect([body, r.hits, r.same, r.sameSum]).toEqual([body, 201, true, true]);
    }
  });

  test('the sum of x^2 + 1 over 1..100000 is exact', () => {
    const ce = new ComputeEngine() as any;
    _resetMapAutoCompileStats();
    const sum = ce
      .box(['Sum', lazyMap(ce, ['Add', ['Power', 'x', 2], 1], 1, 100000)])
      .evaluate();
    expect(stats.attempts).toBe(1);
    expect(stats.compiledHits).toBe(100000);
    // n(n+1)(2n+1)/6 + n for n = 100000.
    expect(sum.isSame(333338333450000)).toBe(true);
    expect(sum.isExact).toBe(true);
  });

  test('a power past the safe integers declines', () => {
    const ce = new ComputeEngine() as any;
    // 208063^3 = 9007091372906047 is a safe integer; 208064^3 =
    // 9007221244166144 is not.
    let r = parity(ce, ['Power', 'x', 3], 207964, 208063);
    expect([r.hits, r.same, r.sameSum]).toEqual([100, true, true]);
    expect(r.sum).toBe('900066482570820700');
    r = parity(ce, ['Power', 'x', 3], 207965, 208064);
    expect([r.hits, r.same, r.sameSum]).toEqual([0, true, true]);
    r = parity(ce, ['Power', 'x', 3], -208063, -207964);
    expect([r.hits, r.same, r.sameSum]).toEqual([100, true, true]);
    r = parity(ce, ['Power', 'x', 3], -208064, -207965);
    expect([r.hits, r.same, r.sameSum]).toEqual([0, true, true]);
  });

  test('an intermediate value past the safe integers declines', () => {
    const ce = new ComputeEngine() as any;
    // 94906265^2 = 9007199136250225 is safe, and so is 94906265^2 +
    // 94906265, but 94906265^2 + 2·10^8 is not.
    const n = 94906265;
    let r = parity(ce, ['Add', ['Power', 'x', 2], 'x'], n - 99, n);
    expect([r.hits, r.same, r.sameSum]).toEqual([100, true, true]);
    r = parity(ce, ['Add', ['Power', 'x', 2], 200000000], n - 99, n);
    expect([r.hits, r.same, r.sameSum]).toEqual([0, true, true]);
    // The square is in bounds and the outer `Mod` keeps the result small,
    // but the sum inside the `Mod` is not a safe integer.
    r = parity(
      ce,
      ['Mod', ['Add', ['Power', 'x', 2], 200000000], 7],
      n - 99,
      n
    );
    expect([r.hits, r.same, r.sameSum]).toEqual([0, true, true]);
  });

  test('Power: only a literal exponent from 2 to 5', () => {
    const ce = new ComputeEngine() as any;
    // `x^6` compiles to `Math.pow`, which is not promised to be exact.
    let r = parity(ce, ['Power', 'x', 6], -100, 100);
    expect([r.hits, r.same]).toEqual([0, true]);
    // An exponent that is a symbol declines, also with an integer value.
    ce.declare('pe', 'integer');
    ce.assign('pe', 2);
    r = parity(ce, ['Add', ['Power', 'x', 'pe'], 1], -100, 100);
    expect([r.hits, r.same]).toEqual([0, true]);
  });

  test('a body with an operation that has no bounds rule declines', () => {
    const ce = new ComputeEngine() as any;
    for (const body of [
      ['Add', ['Divide', 'x', 2], 1],
      ['Add', ['Sqrt', 'x'], 1],
      ['Add', ['Remainder', 'x', 7], 1],
    ]) {
      const r = parity(ce, body, 1, 100);
      expect([body, r.hits, r.same]).toEqual([body, 0, true]);
    }
  });

  test('a closed symbol in a nested body is read through its value', () => {
    const ce = new ComputeEngine() as any;
    ce.declare('kc', 'integer');
    ce.assign('kc', 5);
    let r = parity(ce, ['Add', ['Multiply', 'kc', ['Power', 'x', 2]], 1], 1, 100);
    expect([r.hits, r.same, r.sameSum]).toEqual([100, true, true]);
    // A value that makes the body overflow revokes the proof.
    ce.assign('kc', 10 ** 12);
    r = parity(ce, ['Add', ['Multiply', 'kc', ['Power', 'x', 2]], 1], 1, 100);
    expect([r.hits, r.same, r.sameSum]).toEqual([0, true, true]);
  });
});

describe('exact Map compile — a named user function (CE-325.2)', () => {
  test('Map(f, xs) compiles the literal of f, with exact results', () => {
    const ce = new ComputeEngine() as any;
    ce.assign('fe', ce.box(['Function', ['Add', ['Power', 'x', 2], 1], 'x']));
    const json = ['Map', 'fe', ['Range', 1, 100]];
    ce.jit = 'off';
    const interpreted = drain(ce.box(json));
    ce.jit = 'auto';
    _resetMapAutoCompileStats();
    const compiled = drain(ce.box(json));
    expect(stats.compiledHits).toBe(100);
    expect(compiled.every((x, i) => x.isSame(interpreted[i]))).toBe(true);
  });

  test('a redefinition of the function compiles again', () => {
    const ce = new ComputeEngine() as any;
    ce.assign('fr', ce.box(['Function', ['Add', ['Power', 'x', 2], 1], 'x']));
    const sum = ce.box(['Sum', ['Map', 'fr', ['Range', 1, 100]]]);
    expect(sum.evaluate().isSame(338450)).toBe(true);
    ce.assign('fr', ce.box(['Function', ['Multiply', 3, 'x'], 'x']));
    expect(sum.evaluate().isSame(15150)).toBe(true);
    // A body that is not integer-closed: the interpreter, exactly.
    ce.assign('fr', ce.box(['Function', ['Divide', 'x', 2], 'x']));
    expect(sum.evaluate().isSame(ce.box(['Rational', 5050, 2]))).toBe(true);
    ce.assign('fr', ce.box(['Function', ['Add', 'x', 1], 'x']));
    expect(sum.evaluate().isSame(5150)).toBe(true);
  });

  test('a redefinition during a drain is honored at the next element', () => {
    const ce = new ComputeEngine() as any;
    ce.assign('fm', ce.box(['Function', ['Multiply', 4, 'x'], 'x']));
    const it = ce.box(['Map', 'fm', ['Range', 1, 100]]).each();
    expect(it.next().value.isSame(4)).toBe(true);
    ce.assign('fm', ce.box(['Function', ['Add', 'x', 1000], 'x']));
    expect(it.next().value.isSame(1002)).toBe(true);
    expect(it.next().value.isSame(1003)).toBe(true);
  });
});

describe('exact Map compile — the binding and the signature of a named function', () => {
  test('a drain in a scope that shadows the function uses the lexical binding', () => {
    // The `Map` is bound to the outer `fx(x) = x + 1`. The interpreter
    // applies that binding also when an inner scope defines another `fx`.
    const ce = new ComputeEngine() as any;
    ce.assign('fx', ce.box(['Function', ['Add', 'x', 1], 'x']));
    const sum = ce.box(['Sum', ['Map', 'fx', ['Range', 1, 100]]]);
    ce.pushScope();
    try {
      ce.declare('fx', 'function');
      ce.assign('fx', ce.box(['Function', ['Add', 'x', 2], 'x']));
      _resetMapAutoCompileStats();
      const compiled = sum.evaluate();
      ce.jit = 'off';
      const interpreted = sum.evaluate();
      expect(interpreted.isSame(5150)).toBe(true);
      expect(compiled.isSame(interpreted)).toBe(true);
    } finally {
      ce.popScope();
    }
  });

  test('a declared signature that refuses some integers stays interpreted', () => {
    // The interpreter refuses an argument above 10: the compiled code must
    // not return a value for it.
    const ce = new ComputeEngine() as any;
    ce.declare('fsig', {
      signature: '(integer<0..10>) -> integer',
      evaluate: ce.box(['Function', ['Add', 'x', 1], 'x']),
    });
    const json = ['Map', 'fsig', ['Range', 1, 64]];
    _resetMapAutoCompileStats();
    const compiled = drain(ce.box(json));
    expect(stats.compiledHits).toBe(0);
    ce.jit = 'off';
    const interpreted = drain(ce.box(json));
    expect(compiled.map((x) => x.toString())).toEqual(
      interpreted.map((x) => x.toString())
    );
  });

  test('a declared signature that accepts every integer compiles', () => {
    const ce = new ComputeEngine() as any;
    ce.declare('fint', {
      signature: '(integer) -> integer',
      evaluate: ce.box(['Function', ['Add', 'x', 1], 'x']),
    });
    const json = ['Map', 'fint', ['Range', 1, 100]];
    _resetMapAutoCompileStats();
    const compiled = drain(ce.box(json));
    expect(stats.compiledHits).toBe(100);
    ce.jit = 'off';
    const interpreted = drain(ce.box(json));
    expect(compiled.every((x, i) => x.isSame(interpreted[i]))).toBe(true);
  });
});
