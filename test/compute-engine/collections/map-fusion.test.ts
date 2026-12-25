import { ComputeEngine } from '../../../src/compute-engine';
import { BigDecimal } from '../../../src/big-decimal';
import {
  _mapAutoCompileStats as stats,
  _resetMapAutoCompileStats,
} from '../../../src/compute-engine/library/map-auto-compile';
import {
  lowerMapSpine,
  makeSpineRunner,
} from '../../../src/compute-engine/library/map-lowering';

/**
 * Drain-time lowering of stacked lazy broadcast `Map`s ("Map fusion").
 *
 * Design: `docs/COLLECTIONS-MODEL.md` (ratified 2026-07-27,
 * R1–R6). The lowering is an ITERATION DETAIL: canonical forms are untouched
 * and every element value must be byte-identical to the general path. These
 * tests are therefore all VALUE assertions (plus one canonical-shape pin and
 * one auto-compile stats pin); the perf acceptance lives in the design doc.
 */

/** The item-103 witness: `1 + Mod(Range(0,899) + 29, 900)` — a rotate-shape
 * broadcast that canonicalizes to THREE stacked lazy `Map`s. */
const WITNESS = [
  'Add',
  1,
  ['Mod', ['Add', ['Range', 0, 899], 29], 900],
] as const;

/** `1 + ((i + 29) mod 900)` for i = 0…899 — computed in plain JS. */
const EXPECTED = Array.from({ length: 900 }, (_, i) => 1 + ((i + 29) % 900));

/** The same three-level stack in a spelling the structural gate DECLINES: a
 * two-statement `Block` body (the leading `0` is inert). Same operators, same
 * operand order, same work — but every level goes through `makeLambda`. Used
 * as the general-path control in the parity and perf pins below. */
function generalWitness(ce: ComputeEngine): any {
  const level = (src: any, op: string, k: number) =>
    ce.box([
      'Map',
      ['Function', ['Block', 0, [op, '_1', k]], '_1'],
      src,
    ] as any);
  return level(
    level(level(ce.box(['Range', 0, 899] as any), 'Add', 29), 'Mod', 900),
    'Add',
    1
  );
}

function drainRe(xs: any): number[] {
  return [...xs.each()].map((x: any) => x.re);
}

describe('Map fusion — witness parity', () => {
  const ce = new ComputeEngine();

  test('the `evaluate()` drain matches the JS-computed rotate values', () => {
    const w = ce.box(WITNESS as any).evaluate();
    expect(drainRe(w)).toEqual(EXPECTED);
  });

  test('the `.N()` drain matches the same values', () => {
    const w = ce.box(WITNESS as any).N();
    expect(drainRe(w)).toEqual(EXPECTED);
  });

  test('the canonical form is UNCHANGED: three stacked `Map`s', () => {
    // R1: the lowering is a drain-time detail — no canonical churn.
    const w = ce.box(WITNESS as any).evaluate();
    expect(w.operator).toBe('Map');
    expect(w.op2.operator).toBe('Map');
    expect(w.op2.op2.operator).toBe('Map');
    expect(w.op2.op2.op2.operator).toBe('Range');
    expect(JSON.stringify(w.json)).toBe(
      JSON.stringify([
        'Map',
        ['Function', ['Block', ['Add', '_1', 1]], '_1'],
        [
          'Map',
          ['Function', ['Block', ['Mod', '_1', 900]], '_1'],
          [
            'Map',
            ['Function', ['Block', ['Add', '_1', 29]], '_1'],
            ['Range', 0, 899],
          ],
        ],
      ])
    );
  });
});

describe('Map fusion — the structural gate (R2)', () => {
  const ce = new ComputeEngine();

  test('the witness lowers to three levels over one `Range` base', () => {
    const spine = lowerMapSpine(ce.box(WITNESS as any).evaluate())!;
    expect(spine).toBeDefined();
    expect(spine.bases.map((b) => b.operator)).toEqual(['Range']);
    // Innermost FIRST, each level one application with the parameter in slot
    // 0 and the closed scalar spliced in.
    expect(spine.levels.map((l) => l.op)).toEqual(['Add', 'Mod', 'Add']);
    expect(spine.levels.map((l) => l.slots?.[0])).toEqual([0, 0, 0]);
    expect(spine.levels.map((l) => (l.slots?.[1] as any).re)).toEqual([
      29, 900, 1,
    ]);
    expect(spine.levels.every((l) => l.napprox === false)).toBe(true);
  });

  test('the `.N()` rewrap lowers with the marker honored per level', () => {
    const spine = lowerMapSpine(ce.box(WITNESS as any).N())!;
    expect(spine).toBeDefined();
    expect(spine.levels.every((l) => l.napprox === true)).toBe(true);
  });

  test('the marker-wrapped mapping-function body is canonical at the source', () => {
    // Both constructions that wrap the body in the numeric marker
    // `NumericApproximation` rebuild the mapping function from raw
    // material (`lazyMapNumericApproximation` re-boxes from MathJSON,
    // `lazyBroadcastMap` builds with `canonical: false`); the marker's
    // canonical handler must bind the held body inside the literal's
    // parameter scope, so consumers reading the node structurally get bound
    // operands — the `o.isCanonical ? o : o.canonical` in `lowerMapSpine` is
    // belt-and-suspenders, not the binding mechanism.
    const innerBody = (map: any) => {
      expect(map.operator).toBe('Map');
      const fn = map.op1;
      let body = fn.op1;
      if (body.operator === 'Block' && body.nops === 1) body = body.op1;
      expect(body.operator).toBe('NumericApproximation');
      return body.op1;
    };

    // The `.N()`-rewrap route (an already-evaluated lazy Map).
    const rewrapped = innerBody(
      ce
        .box(['Add', ['Range', 1, 200], 29])
        .evaluate()
        .N()
    );
    expect(rewrapped.isCanonical).toBe(true);
    expect(rewrapped.operatorDefinition).toBeDefined();

    // The direct-construction route (broadcast built under `.N()`).
    const direct = innerBody(ce.box(['Sin', ['Range', 1, 200]]).N());
    expect(direct.isCanonical).toBe(true);
    expect(direct.operatorDefinition).toBeDefined();
  });

  test('a variadic bottom level terminates the walk with both sources', () => {
    const m = ce
      .box(['Mod', ['Add', ['Range', 1, 200], ['Range', 1, 200]], 7])
      .evaluate();
    const spine = lowerMapSpine(m)!;
    expect(spine.bases.map((b) => b.operator)).toEqual(['Range', 'Range']);
    expect(spine.levels.map((l) => l.op)).toEqual(['Add', 'Mod']);
    expect(spine.levels[0].arity).toBe(2);
    expect(spine.levels[0].slots).toEqual([0, 1]);
  });

  test('non-broadcast shapes are declined (deep body, unsatisfied annotation)', () => {
    const deep = ce.box([
      'Map',
      ['Function', ['Add', ['Power', '_1', 2], 1], '_1'],
      ['Range', 1, 150],
    ]);
    expect(lowerMapSpine(deep)).toBeUndefined();

    // An annotation the source's element type does NOT satisfy keeps the
    // original decline (the element type is `real`, the annotation
    // `integer`). A SATISFIED annotation is admitted — see the
    // "annotated parameters" block below.
    const typed = ce.box([
      'Map',
      ['Function', ['Add', '_1', 1], ['Typed', '_1', 'integer']],
      ['List', 1, 2.5, 3],
    ]);
    expect(lowerMapSpine(typed)).toBeUndefined();
  });

  test('the lowering is memoized per instance (same object back)', () => {
    const w = ce.box(WITNESS as any).evaluate();
    expect(lowerMapSpine(w)).toBe(lowerMapSpine(w));
  });
});

describe('Map fusion — route parity', () => {
  const ce = new ComputeEngine();

  test('box / parse / function construction agree', () => {
    const boxed = ce.box(WITNESS as any).evaluate();

    const parsed = ce
      .parse(
        '1+\\operatorname{Mod}\\left(\\operatorname{Range}(0,899)+29,900\\right)'
      )
      .evaluate();

    const built = ce
      .function('Add', [
        ce.box(1),
        ce.function('Mod', [
          ce.function('Add', [
            ce.function('Range', [ce.box(0), ce.box(899)]),
            ce.box(29),
          ]),
          ce.box(900),
        ]),
      ])
      .evaluate();

    expect(boxed.operator).toBe('Map');
    expect(parsed.operator).toBe('Map');
    expect(built.operator).toBe('Map');

    expect(drainRe(boxed)).toEqual(EXPECTED);
    expect(drainRe(parsed)).toEqual(EXPECTED);
    expect(drainRe(built)).toEqual(EXPECTED);
  });
});

describe('Map fusion — shape-gate negatives fall back correctly', () => {
  const ce = new ComputeEngine();

  test('deep parameter position (`x => x^2 + 1`) still evaluates', () => {
    // Body is `Add(Power(_1, 2), 1)`: the parameter is not a direct operand
    // of the body application, so the level is NOT lowerable.
    const m = ce.box([
      'Map',
      ['Function', ['Add', ['Power', '_1', 2], 1], '_1'],
      ['Range', 1, 150],
    ]);
    expect(drainRe(m)).toEqual(
      Array.from({ length: 150 }, (_, i) => (i + 1) ** 2 + 1)
    );
    expect(m.at(1)?.re).toBe(2);
    expect(m.at(150)?.re).toBe(150 ** 2 + 1);
  });

  test('an annotated (`Typed`) parameter still evaluates', () => {
    const m = ce.box([
      'Map',
      ['Function', ['Add', '_1', 1], ['Typed', '_1', 'number']],
      ['Range', 1, 5],
    ]);
    // The parameter operand is `["Typed", …]`, not a bare symbol.
    expect(m.op1.ops[1].operator).toBe('Typed');
    expect(drainRe(m)).toEqual([2, 3, 4, 5, 6]);
  });

  test('a body whose head is the parameter applies the element', () => {
    // `w => w(1)` over a list of functions: the head of the body is the
    // parameter, so each element is a function to apply. The level is not
    // lowerable, and the general path binds `w` to each function in turn.
    const fns = [
      'List',
      ['Function', 0, 'a'],
      ['Function', ['Add', 'a', 5], 'a'],
    ];
    expect(
      lowerMapSpine(ce.box(['Map', ['Function', ['w', 1], 'w'], fns]))
    ).toBe(undefined);
    for (const body of [
      ['w', 1],
      ['Apply', 'w', 1],
    ]) {
      const m = ce.box(['Map', ['Function', body, 'w'], fns]);
      expect(m.evaluate().toString()).toBe('[0,6]');
      expect(m.N().toString()).toBe('[0,6]');
      expect(m.at(2)?.toString()).toBe('6');
    }
    // A comprehension over the same list gives the same values.
    const c = ce.box(['Comprehension', ['q', 1], ['Element', 'q', fns]]);
    expect(c.evaluate().toString()).toBe('[0,6]');
    // The zipWith form: each function is applied to the matching argument.
    const z = ce.box([
      'Map',
      ['Function', ['w', 'x'], 'w', 'x'],
      fns,
      ['List', 1, 2],
    ]);
    expect(z.evaluate().toString()).toBe('[0,7]');
  });

  test('an eager small-list broadcast stays eager and unchanged', () => {
    const e = ce.box(['Add', ['List', 1, 2, 3], 1]).evaluate();
    expect(e.operator).toBe('List');
    expect(e.json).toEqual(['List', 2, 3, 4]);
  });
});

describe('Map fusion — reactivity', () => {
  test('a reassigned closed operand is honored per element', () => {
    // R3: closed operands are the ORIGINAL body nodes, so they carry their
    // bindings; nothing is baked at lowering time.
    const ce = new ComputeEngine();
    ce.declare('y', 'number');
    const m = ce.box(['Add', ['Range', 1, 200], 'y']).evaluate();
    expect(m.operator).toBe('Map');

    ce.assign('y', 7);
    expect(m.at(1)?.re).toBe(8);

    ce.assign('y', 100);
    expect(m.at(1)?.re).toBe(101);
    expect(drainRe(m).slice(0, 3)).toEqual([101, 102, 103]);
  });
});

describe('Map fusion — variadic mid-chain level', () => {
  const ce = new ComputeEngine();

  test('a two-source bottom level zips, then the outer level applies', () => {
    const v = ce.box(['Mod', ['Add', ['Range', 1, 200], ['Range', 1, 200]], 7]);
    const m = v.evaluate();
    expect(m.operator).toBe('Map');
    expect(m.op2.nops).toBe(3); // the mapping function + two sources

    const expected = Array.from({ length: 200 }, (_, i) => (2 * (i + 1)) % 7);
    expect(drainRe(m)).toEqual(expected);
    expect(m.at(1)?.re).toBe(2);
    expect(m.at(3)?.re).toBe(6);
    expect(m.at(-1)?.re).toBe(expected[199]);
  });
});

describe('Map fusion — at() route', () => {
  const ce = new ComputeEngine();

  test('random access matches the drained values and keeps its gates', () => {
    const w = ce.box(WITNESS as any).evaluate();
    expect(w.at(1)?.re).toBe(30);
    expect(w.at(1)?.re).toBe(EXPECTED[0]);
    expect(w.at(900)?.re).toBe(EXPECTED[899]);
    expect(w.at(-1)?.re).toBe(EXPECTED[899]);
    expect(w.at(450)?.re).toBe(EXPECTED[449]);
    // Out-of-band accesses stay `undefined` (unchanged convention).
    expect(w.at(0)).toBeUndefined();
    expect(w.at(901)).toBeUndefined();
  });

  test('the composite index gate is the conjunction of every level (NaN)', () => {
    // The general path recurses level by level, so a non-finite index is
    // rejected by the OUTER single-source gate even when the innermost level
    // is a zip (whose own gate is `index < 1`, which NaN passes).
    const zip = ce
      .box(['Mod', ['Add', ['Range', 1, 200], ['Range', 1, 200]], 7])
      .evaluate();
    expect(zip.at(NaN)).toBeUndefined();
    expect(zip.at(0)).toBeUndefined();
    expect(zip.at(201)).toBeUndefined();
  });
});

describe('Map fusion — witness perf pin (§7)', () => {
  const ce = new ComputeEngine();

  test('the lowered witness drain beats the same work through `makeLambda`', () => {
    // Self-normalizing: the SAME work is drained both ways in the SAME
    // process, interleaved, and only the RATIO of the medians is asserted —
    // nothing depends on absolute machine speed.
    const lowered = ce.box(WITNESS as any).evaluate();
    const general = generalWitness(ce);

    expect(lowerMapSpine(lowered)).toBeDefined();
    expect(lowerMapSpine(general)).toBeUndefined();
    // Same values, so the two sides do the same arithmetic.
    expect(drainRe(lowered)).toEqual(EXPECTED);
    expect(drainRe(general)).toEqual(EXPECTED);

    const time = (x: any): number => {
      const t = performance.now();
      drainRe(x);
      return performance.now() - t;
    };
    // Warm both once, then interleave.
    time(lowered);
    time(general);
    const a: number[] = [];
    const b: number[] = [];
    for (let i = 0; i < 5; i++) {
      a.push(time(lowered));
      b.push(time(general));
    }
    const median = (xs: number[]) => xs.slice().sort((x, y) => x - y)[2];
    // Measured headroom is ≥1.6×; the pin fires only on a genuine regression.
    // The ratio of the two times still depends on the load of the machine, so
    // it is asserted only in a `CE_PERF=1` run. The checks above (the lowering
    // and the drained values) do not depend on time.
    if (process.env.CE_PERF === '1')
      expect(median(a) * 1.15).toBeLessThan(median(b));
  });
});

describe('Map fusion — auto-compile keeps precedence (R4)', () => {
  let savedPrecision: number;

  beforeAll(() => {
    savedPrecision = BigDecimal.precision;
  });

  afterAll(() => {
    BigDecimal.precision = savedPrecision;
  });

  test('the machine-precision `.N()` drain is still served by compiled code', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    _resetMapAutoCompileStats();

    const w = ce.box(WITNESS as any).N();
    expect(drainRe(w)).toEqual(EXPECTED);

    // Three levels compiled once each, every element of every level served by
    // the compiled runner: the lowered loop consults each level's runner.
    expect(stats.attempts).toBe(3);
    expect(stats.compiledHits).toBe(2700);
    expect(stats.elementFallbacks).toBe(0);
  });
});

describe('Map fusion — the row is EVALUATED before a level applies', () => {
  test('an identity level over symbols yields their assigned VALUES', () => {
    // `makeLambda` step 4 evaluates every argument in the calling scope before
    // the body runs. The lowered runner must too: an identity level would
    // otherwise pass the raw symbols through.
    const ce = new ComputeEngine();
    ce.declare('u', 'number');
    ce.assign('u', 5);
    ce.declare('v', 'number');
    ce.assign('v', 6);

    const m = ce.box(['Map', ['Function', '_1', '_1'], ['List', 'u', 'v']]);
    expect(lowerMapSpine(m)?.levels[0].identity).toBe(true);
    // `.json`, not `.re`: a raw symbol REPORTS its value's `.re`, so only the
    // serialization distinguishes the pass-through of `u` from the value 5.
    expect([...m.each()].map((x) => x.json)).toEqual([5, 6]);
    expect(m.at(1)?.json).toEqual(5);
    expect(m.at(2)?.json).toEqual(6);

    // Same values through the general path (gate defeated by a two-statement
    // `Block` body).
    const gen = ce.box([
      'Map',
      ['Function', ['Block', 0, '_1'], '_1'],
      ['List', 'u', 'v'],
    ]);
    expect(lowerMapSpine(gen)).toBeUndefined();
    expect([...gen.each()].map((x) => x.json)).toEqual([5, 6]);
    expect(gen.at(1)?.json).toEqual(5);
  });

  test('an application level over symbols agrees with the general path', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'number');
    ce.assign('u', 5);
    ce.declare('v', 'number');
    ce.assign('v', 6);

    const m = ce.box([
      'Map',
      ['Function', ['Add', '_1', 1], '_1'],
      ['List', 'u', 'v'],
    ]);
    expect(lowerMapSpine(m)).toBeDefined();
    expect([...m.each()].map((x) => x.json)).toEqual([6, 7]);
  });
});

describe('Map fusion — the identity level under the numeric marker', () => {
  const ce = new ComputeEngine();

  test('`Map(x => x, Range).N()` lowers as a marker level and keeps its values', () => {
    const m = ce.box(['Map', ['Function', '_1', '_1'], ['Range', 1, 150]]);
    // The bare identity level is a pass-through…
    const plain = lowerMapSpine(m)!;
    expect(plain.levels.map((l) => l.identity)).toEqual([true]);
    expect(drainRe(m)).toEqual(Array.from({ length: 150 }, (_, i) => i + 1));

    // …but under the `.N()` rewrap the marker must still be APPLIED, so the
    // level is modelled as an application of the marker to the parameter,
    // not a pass-through.
    const n = m.N();
    const spine = lowerMapSpine(n)!;
    expect(spine.levels.map((l) => l.identity)).toEqual([false]);
    expect(spine.levels.map((l) => l.op)).toEqual(['NumericApproximation']);
    expect(spine.levels.map((l) => l.napprox)).toEqual([true]);
    expect(spine.levels[0].slots).toEqual([0]);
    expect(drainRe(n)).toEqual(Array.from({ length: 150 }, (_, i) => i + 1));
    expect(n.at(1)?.re).toBe(1);
    expect(n.at(150)?.re).toBe(150);
  });

  test('a user-written `N` body is an `N` level, not the marker', () => {
    // The `N` operator makes an integer inexact, and the marker (the result
    // of the `.N()` method) does not. A user-written `N` of the bare
    // parameter is lowered as an application of `N` to the parameter, with
    // the `inexact` flag (GitHub issue #409).
    const d = ce.box(['Map', ['Function', ['N', '_1'], '_1'], ['Range', 1, 5]]);
    const spine = lowerMapSpine(d)!;
    expect(spine.levels.map((l) => l.op)).toEqual(['N']);
    expect(spine.levels.map((l) => l.napprox)).toEqual([true]);
    expect(spine.levels.map((l) => l.inexact)).toEqual([true]);
    expect(drainRe(d)).toEqual([1, 2, 3, 4, 5]);
    expect([...d.each()].map((x: any) => x.isExact)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  test('a user-written `N` of an application lowers, and its elements are inexact', () => {
    // `x ↦ N(x^2)`: the level applies `Power` numerically, and the drain
    // makes the exact integer results inexact, as the `N` operator does on
    // the general route.
    const sq = ce.box([
      'Map',
      ['Function', ['N', ['Power', 'x', 2]], 'x'],
      ['Range', 1, 5],
    ]);
    const spine = lowerMapSpine(sq)!;
    expect(spine).toBeDefined();
    expect(spine.levels.map((l) => l.op)).toEqual(['Power']);
    expect(spine.levels.map((l) => l.napprox)).toEqual([true]);
    expect(spine.levels.map((l) => l.inexact)).toEqual([true]);
    expect(drainRe(sq)).toEqual([1, 4, 9, 16, 25]);
    const xs = [...sq.each()];
    expect(xs.map((x: any) => x.isExact)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(sq.at(3)?.isExact).toBe(false);
    // The values are the values of the `N` operator, element by element.
    for (let k = 1; k <= 5; k++)
      expect(xs[k - 1].isSame(ce.box(['N', ['Power', k, 2]]).evaluate())).toBe(
        true
      );

    // `x ↦ N(Sin(x))` lowers too, with the same values as the `N` operator.
    const sin = ce.box([
      'Map',
      ['Function', ['N', ['Sin', 'x']], 'x'],
      ['Range', 1, 200],
    ]);
    expect(lowerMapSpine(sin)).toBeDefined();
    const ys = [...sin.each()];
    expect(ys.every((y: any) => y.isExact === false)).toBe(true);
    for (const k of [1, 2, 100, 200])
      expect(ys[k - 1].isSame(ce.box(['N', ['Sin', k]]).evaluate())).toBe(true);

    // `N(inner, digits)` also rounds: it is not lowered.
    const rounded = ce.box([
      'Map',
      ['Function', ['N', ['Sin', 'x'], 3], 'x'],
      ['Range', 1, 5],
    ]);
    expect(lowerMapSpine(rounded)).toBeUndefined();
  });

  test('the marker of the `.N()` method keeps an integer exact', () => {
    const m = ce
      .box(['Map', ['Function', ['Power', 'x', 2], 'x'], ['Range', 1, 5]])
      .N();
    const spine = lowerMapSpine(m)!;
    expect(spine.levels.map((l) => l.napprox)).toEqual([true]);
    expect(spine.levels.map((l) => l.inexact)).toEqual([false]);
    expect(drainRe(m)).toEqual([1, 4, 9, 16, 25]);
    expect([...m.each()].map((x: any) => x.isExact)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
  });
});

describe('Map fusion — a scope-writing body is NOT lowered', () => {
  test('a `Declare` body leaves the ambient scope untouched', () => {
    // The general path runs the body in a FRESH function frame; the lowered
    // path would evaluate the application in the AMBIENT scope and leak the
    // local engine-wide. The gate is the head's definition purity.
    const ce = new ComputeEngine();
    const m = ce.box([
      'Map',
      ['Function', ['Block', ['Declare', 'leaked', "'unknown'", '_1']], '_1'],
      ['Range', 1, 3],
    ]);
    expect(lowerMapSpine(m)).toBeUndefined();
    expect(ce.lookupDefinition('leaked')).toBeUndefined();

    // The value of the body is the value of a `Declare`, `Nothing`.
    expect(drainRe(m)).toEqual([NaN, NaN, NaN]);

    // Nothing escaped the per-call frame.
    expect(ce.lookupDefinition('leaked')).toBeUndefined();
  });
});

describe('Map fusion — level-failure semantics per route (R3)', () => {
  // A level fails when its application, or the general route for a row that
  // holds an error, gives no value. A level whose application produces an
  // `Error` value does not fail: the error is the element's value, as on the
  // general route (`collection-of-missing-elements.test.ts`, the `ToUpperCase` rows). No
  // lowerable stack reachable from the public surface fails this way, so the
  // mechanism is pinned directly on the runner.
  const ce = new ComputeEngine();

  const spineOf = () => lowerMapSpine(ce.box(WITNESS as any).evaluate())!;
  /** An invalid element: the runner gives its row to the general route, which
   * gives no value here (`noValue`).
   *
   * It has to be invalid WITHOUT yielding an error to bubble — `errorValue`
   * does not descend into collection values, so a list with an invalid element
   * is exactly that case.
   * An element that DOES carry an error (`Sqrt(1, 2, 3)`) takes the
   * error-propagation route instead, on both the fused and the general path —
   * see the "Error elements" block below. */
  const invalid = () => ce.box(['List', 1, ['Sqrt', 1, 2, 3]]);
  const noValue = () => undefined;

  test('marker mode substitutes the FAILING level marker and continues', () => {
    const spine = spineOf();
    const failed: any[] = [];
    const run = makeSpineRunner(
      ce,
      spine,
      (levelExpr) => {
        failed.push(levelExpr);
        return ce.NaN;
      },
      noValue
    );
    const v = run([invalid()]);
    // Only the innermost level failed; the marker then flowed through the two
    // remaining levels as an ordinary element value.
    expect(failed.length).toBe(1);
    expect(failed[0]).toBe(spine.levels[0].expr);
    expect(v).toBeDefined();
    expect(v!.toString()).toContain('NaN');
  });

  test('undefined mode short-circuits the whole access', () => {
    const run = makeSpineRunner(ce, spineOf(), () => undefined, noValue);
    expect(run([invalid()])).toBeUndefined();
    // A well-formed row is unaffected in either mode.
    expect(run([ce.box(0)])?.re).toBe(EXPECTED[0]);
  });

  test('the `at()` route returns `undefined`, never a marker', () => {
    const w = ce.box(WITNESS as any).evaluate();
    expect(w.at(0)).toBeUndefined();
    expect(w.at(901)).toBeUndefined();
  });
});

describe('Map fusion — laziness and impurity', () => {
  const ce = new ComputeEngine();

  test('an infinite-ish source is not materialized', () => {
    const inf = ce.box(['Add', ['Range', 1, 1e9], 1]).evaluate();
    expect(inf.operator).toBe('Map');
    const head = ce.box(['ListFrom', ['Take', inf, 3]]).evaluate();
    expect(head.json).toEqual(['List', 2, 3, 4]);
  });

  test('a seeded impure body is deterministic across evaluations', () => {
    const build = () =>
      ce.box([
        'WithRandomSeed',
        1234,
        [
          'ListFrom',
          ['Map', ['Function', ['Add', 'k', ['Random']], 'k'], ['Range', 1, 5]],
        ],
      ]);
    const a = build().evaluate();
    const b = build().evaluate();
    expect(a.json).toEqual(b.json);
    expect((a as any).nops).toBe(5);
  });
});

//
// CLOSED-OVER VARIABLES (2026-08-06).
//
// The lowered path evaluates each level's application in the AMBIENT scope,
// bypassing `makeLambda` and therefore its scope push. The shape gate treated
// every parameter-free operand as a "closed" value, but a free SYMBOL is not
// closed — it resolves by binding lookup. A lazy `Map` returned from a
// function outlives the frame its lambda closed over, so draining it in the
// caller's scope resolved the captured variable to nothing and silently
// produced a symbolic element:
//
//   f(k) = Map(x ↦ x + k, [1,2]);  f(100)   ⇒  [k + 1, k + 2]   (was)
//                                            ⇒  [101, 102]      (now)
//
// The closure chain itself was always intact (the callback keeps the
// activation it was made in); it was the drain that did not evaluate inside
// it. A level whose operands are all LITERALS — the shape this fusion was
// built for — records no scope and keeps the original zero-scope-work path.
//
describe('Map fusion: closed-over variables', () => {
  const drain = (mj: any, arg: number): string => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.box(['Function', mj, 'k']) as any);
    return ce.box(['f', arg]).evaluate().toString();
  };

  test('an escaping lazy Map resolves its captured variable', () => {
    expect(
      drain(['Map', ['Function', ['Add', 'x', 'k'], 'x'], ['List', 1, 2]], 100)
    ).toBe('[101,102]');
  });

  test('the same for a multiplicative body', () => {
    expect(
      drain(
        ['Map', ['Function', ['Multiply', 'x', 'k'], 'x'], ['List', 1, 2]],
        100
      )
    ).toBe('[100,200]');
  });

  // `List` is a lowerable head too, and here the captured symbol is a bare
  // operand rather than part of an evaluated arithmetic subexpression.
  test('a captured variable held as a bare operand', () => {
    expect(
      drain(['Map', ['Function', ['List', 'x', 'k'], 'x'], ['List', 1, 2]], 100)
    ).toBe('[[1,100],[2,100]]');
  });

  test('a stacked spine resolves the capture at every level', () => {
    expect(
      drain(
        [
          'Map',
          ['Function', ['Multiply', 'y', 'k'], 'y'],
          ['Map', ['Function', ['Add', 'x', 'k'], 'x'], ['List', 1, 2]],
        ],
        10
      )
    ).toBe('[110,120]');
  });

  // The motivating shape stays on the untouched path: no operand carries a
  // symbol, so no scope is recorded and the drain does no scope work.
  test('a literal-only level records no closure scope', () => {
    const ce = new ComputeEngine();
    const expr = ce.box([
      'Map',
      ['Function', ['Add', 'x', 100], 'x'],
      ['List', 1, 2, 3],
    ]);
    const spine = lowerMapSpine(expr);
    expect(spine).toBeDefined();
    expect(spine!.levels.every((l) => l.closureScope === undefined)).toBe(true);
    expect(expr.evaluate().toString()).toBe('[101,102,103]');
  });

  test('a level with a symbol operand records one', () => {
    const ce = new ComputeEngine();
    ce.assign('scale', 10);
    const expr = ce.box([
      'Map',
      ['Function', ['Multiply', 'x', 'scale'], 'x'],
      ['List', 1, 2],
    ]);
    const spine = lowerMapSpine(expr);
    expect(spine).toBeDefined();
    expect(spine!.levels.some((l) => l.closureScope !== undefined)).toBe(true);
    // A top-level binding resolved on both paths; it must keep doing so.
    expect(expr.evaluate().toString()).toBe('[10,20]');
  });

  // Tycho item 160. The recorded scope is the mapping function's BODY scope,
  // and the drain must push its PARENT. Canonicalizing a nested literal
  // auto-declares the free names of its body — including one the ENCLOSING
  // lambda binds — into that body scope, valueless. Pushing the body scope
  // therefore let the valueless shadow win over the binding that holds the
  // value, and the element came back symbolic; the outer application's
  // binding-keyed substitution then correctly refused to touch it, because it
  // genuinely is a different binding.
  //
  // The general route never had the bug: `makeLambda` pushes the call's fresh
  // scope and reaches the closure chain through its parent, so a body scope is
  // not in its lookup path for a non-parameter name either.
  describe('a nested Map that closes over the outer binder (item 160)', () => {
    const nested = [
      'Map',
      [
        'Function',
        [
          'Max',
          ['Map', ['Function', ['Multiply', 'j', 'k'], 'j'], ['List', 1, 3]],
        ],
        'k',
      ],
      ['List', 1, 2],
    ];

    test('the reducing drain substitutes the outer element', () => {
      const ce = new ComputeEngine();
      // min over k of (max over j of j·k) = min(3, 6) = 3
      expect(ce.box(['Min', nested]).evaluate().toString()).toBe('3');
    });

    test('the materializing drain does too', () => {
      const ce = new ComputeEngine();
      expect(ce.box(['ListFrom', nested]).evaluate().toString()).toBe('[3,6]');
    });

    test('a partially-symbolic result keeps the substituted value', () => {
      const ce = new ComputeEngine();
      // The residue must be `x + 3`, never `x + Min(Max(k, 3k), …)`.
      expect(
        ce
          .box(['Add', 'x', ['Min', nested]])
          .evaluate()
          .toString()
      ).toBe('x + 3');
    });

    test('the capture resolves at three levels of nesting', () => {
      const ce = new ComputeEngine();
      // max over j of (max over i of i·j·k) at k = 2 → i=2, j=3 → 12
      const inner3 = [
        'Map',
        ['Function', ['Multiply', 'i', ['Multiply', 'j', 'k']], 'i'],
        ['List', 1, 2],
      ];
      const mid = ['Map', ['Function', ['Max', inner3], 'j'], ['List', 1, 3]];
      expect(
        ce
          .box([
            'ListFrom',
            ['Map', ['Function', ['Max', mid], 'k'], ['List', 2]],
          ])
          .evaluate()
          .toString()
      ).toBe('[12]');
    });

    // CE-1331. The middle level does not read its own parameter, so it is
    // lowered, and the drain of the innermost level must find the frame of
    // the middle level on the links to reach the value of `k`.
    test('the capture skips a level that does not read its parameter', () => {
      const ce = new ComputeEngine();
      const inner3 = [
        'Map',
        ['Function', ['Multiply', 'i', 'k'], 'i'],
        ['List', 1, 2],
      ];
      const mid = ['Map', ['Function', ['Max', inner3], 'j'], ['List', 1, 3]];
      expect(
        ce
          .box([
            'ListFrom',
            ['Map', ['Function', ['Max', mid], 'k'], ['List', 2]],
          ])
          .evaluate()
          .toString()
      ).toBe('[4]');
    });

    test('a triple sum of distances over a list of points (CE-1331)', () => {
      const ce = new ComputeEngine();
      ce.assign('P', ce.box(['List', ['Tuple', 0, 0], ['Tuple', 3, 4]]));
      const sumOver = (body: any, v: string) => [
        'Sum',
        ['Map', ['Function', body, v], 'P'],
      ];
      const expr = ce.box(
        sumOver(sumOver(sumOver(['Distance', 'q0', 'q2'], 'q2'), 'q1'), 'q0')
      );
      expect(expr.evaluate().toString()).toBe('20');
      expect(expr.N().toString()).toBe('20');
    });

    test('the LaTeX surface the item was filed from', () => {
      const ce = new ComputeEngine();
      const expr = ce.parse(
        String.raw`\min(\operatorname{Map}(k\mapsto \max(\operatorname{Map}(j\mapsto jk,[1,3])),[1,2]))`,
        { strict: false } as any
      );
      expect(expr.evaluate().toString()).toBe('3');
    });
  });
});

describe('Map fusion: annotated parameters', () => {
  /**
   * Follow-up (1) of `docs/TYPE-SYSTEM.md`
   * (ruling 4): the structural gate accepts an ANNOTATED mapping-function
   * parameter when the source's element type provably satisfies the
   * annotation.
   *
   * The admission is exactly as wide as the no-op argument allows. The lowered
   * path evaluates the level's application directly, bypassing the
   * per-application `Typed`-parameter enforcement; under annotation-as-contract
   * (ruling 2) an annotated literal must still error LOUDLY on a violating
   * element, so an annotation that is not provably satisfied keeps today's
   * decline and its loud error.
   */

  const annotated = (ce: ComputeEngine, src: any, type: string): any =>
    ce.box([
      'Map',
      ['Function', ['Add', 'x', 1], ['Typed', 'x', type]],
      src,
    ] as any);

  test('a matching annotation fuses, with value parity against the bare spelling', () => {
    const ce = new ComputeEngine();
    const typed = annotated(ce, ['Range', 1, 200], 'number');
    const bare = ce.box([
      'Map',
      ['Function', ['Add', 'x', 1], 'x'],
      ['Range', 1, 200],
    ] as any);

    const spine = lowerMapSpine(typed);
    expect(spine).toBeDefined();
    expect(spine!.levels.map((l) => l.op)).toEqual(['Add']);
    // Downstream the level is structurally identical to the bare-parameter
    // case: the parameter is recorded as its bare inner symbol (slot 0).
    expect(spine!.levels[0].slots?.[0]).toBe(0);
    expect(spine!.levels[0].arity).toBe(1);

    expect(drainRe(typed.evaluate())).toEqual(drainRe(bare.evaluate()));
    expect(typed.evaluate().toString()).toBe(bare.evaluate().toString());
  });

  test('a WIDENING annotation is accepted (element integer, annotation number)', () => {
    const ce = new ComputeEngine();
    const m = annotated(ce, ['List', 1, 2, 3], 'number');
    expect(m.op2.type.toString()).toBe('vector<integer^3>');
    expect(lowerMapSpine(m)).toBeDefined();
    expect(m.evaluate().toString()).toBe('[2,3,4]');
  });

  test('a NARROWING annotation declines, and the loud error is preserved', () => {
    const ce = new ComputeEngine();
    const m = annotated(ce, ['List', 1, 2.5, 3], 'integer');
    expect(lowerMapSpine(m)).toBeUndefined();
    // Exactly what the unfused route has always produced for a violating
    // element: an error value at the mismatching element, not a silent result.
    expect(m.evaluate().toString()).toBe(
      '[2,Error(ErrorCode("incompatible-type", "integer", "2.5"), 2.5),4]'
    );
  });

  test('an unprovable source element type declines', () => {
    const ce = new ComputeEngine();
    const m = annotated(ce, 'unknownSource', 'number');
    // An untyped symbol used as the source of a `Map` is typed a collection
    // from that use since 2026-09-29; its ELEMENT type is still unknown,
    // which is what makes the source unprovable.
    expect(m.op2.type.toString()).toBe('collection<unknown>');
    expect(lowerMapSpine(m)).toBeUndefined();
  });

  test('the admission is re-asked when the source type moves', () => {
    // The admission stands in for the enforcement the lowered path bypasses,
    // so — unlike every other outcome of the gate — it is not purely
    // structural and must not be memoized: an INFERRED element type retracts
    // under a reassignment, and the very next drain must decline and error.
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 1, 2, 3]));
    const m = ce.box([
      'Map',
      ['Function', ['Add', 'y', 1], ['Typed', 'y', 'integer']],
      'xs',
    ] as any);
    expect(lowerMapSpine(m)).toBeDefined();
    expect([...m.each()].map((x: any) => x.toString())).toEqual([
      '2',
      '3',
      '4',
    ]);

    ce.assign('xs', ce.box(['List', 1, 2.5, 3]));
    expect(lowerMapSpine(m)).toBeUndefined();
    expect([...m.each()].map((x: any) => x.toString()).join(',')).toContain(
      'incompatible-type'
    );
  });

  test('an annotated literal with a closed-over variable resolves it', () => {
    // Mirrors the "closed-over variables" block: the escaping lazy `Map` must
    // resolve `k` through the recorded `closureScope`, annotation or not.
    const ce = new ComputeEngine();
    ce.assign(
      'f',
      ce.box([
        'Function',
        [
          'Map',
          ['Function', ['Add', 'x', 'k'], ['Typed', 'x', 'number']],
          ['List', 1, 2],
        ],
        'k',
      ]) as any
    );
    expect(ce.box(['f', 100]).evaluate().toString()).toBe('[101,102]');
  });

  test('a stacked spine of annotated levels resolves the capture at every level', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'f',
      ce.box([
        'Function',
        [
          'Map',
          ['Function', ['Multiply', 'y', 'k'], ['Typed', 'y', 'number']],
          [
            'Map',
            ['Function', ['Add', 'x', 'k'], ['Typed', 'x', 'number']],
            ['List', 1, 2],
          ],
        ],
        'k',
      ]) as any
    );
    expect(ce.box(['f', 10]).evaluate().toString()).toBe('[110,120]');
  });

  test('Mod with a negative dividend is identical under an integer annotation', () => {
    // The exact-compile landmine: the JS `Mod` emission has a plain-`%` branch
    // (truncated, not floored) that a bare untyped parameter can never reach.
    // An `integer` annotation makes `isIntegerValued` true, so this pins that
    // the branch STILL does not fire — it also requires `isNonNegative`, which
    // no type annotation can supply.
    const ce = new ComputeEngine();
    const typed = ce.box([
      'Map',
      ['Function', ['Mod', 'x', 7], ['Typed', 'x', 'integer']],
      ['Range', -50, 50],
    ] as any);
    const bare = ce.box([
      'Map',
      ['Function', ['Mod', 'x', 7], 'x'],
      ['Range', -50, 50],
    ] as any);
    expect(lowerMapSpine(typed)).toBeDefined();
    // Floored convention: the sign follows the divisor, so every element is in
    // 0…6 even for the negative half of the range.
    const values = drainRe(typed.evaluate());
    expect(values).toEqual(
      Array.from({ length: 101 }, (_, i) => (((i - 50) % 7) + 7) % 7)
    );
    expect(values).toEqual(drainRe(bare.evaluate()));
  });
});

describe('Map fusion: nominal annotations are not erased', () => {
  /**
   * Review follow-up (fix 1): the admission proof asks its subtype question on
   * the UNRESOLVED element and annotation types. Resolving them first unfolds
   * NOMINAL references, and nominal opacity is deliberately an `isSubtype`
   * property — so a resolved comparison admitted levels whose per-application
   * enforcement DOES fire, and the fused route then answered `False` where the
   * unfused route errors.
   */

  /** The unfused spelling of the same level: a two-statement `Block` body,
   * which the structural gate declines. */
  const unfused = (ce: ComputeEngine, src: any, body: any, param: any): any =>
    ce.box(['Map', ['Function', ['Block', 0, body], param], src] as any);

  test('a NOMINAL annotation over structural elements declines and errors', () => {
    const ce = new ComputeEngine();
    ce.declareType('pointT', 'tuple<number, number>');
    const src = ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]];
    const body = ['Equal', 'p', ['pointT', 1, 2]];
    const param = ['Typed', 'p', 'pointT'];
    const m = ce.box(['Map', ['Function', body, param], src] as any);

    expect(lowerMapSpine(m)).toBeUndefined();
    // Byte-identical to the enforcing (unfused) route: a per-element
    // incompatible-type error, NOT a silent `[False,False]`.
    expect(m.evaluate().toString()).toBe(
      unfused(ce, src, body, param).evaluate().toString()
    );
    expect(m.evaluate().toString()).toContain('incompatible-type');
  });

  test('a STRUCTURAL annotation over nominal elements declines and errors', () => {
    // The mirror direction: erasing the nominal identity on the SOURCE side is
    // just as unsound.
    const ce = new ComputeEngine();
    ce.declareType('pointT', 'tuple<number, number>');
    ce.assign(
      'ps',
      ce.box(['List', ['pointT', 1, 2], ['pointT', 3, 4]] as any)
    );
    expect(ce.box('ps').type.toString()).toBe('list<pointT^2>');

    const body = ['Equal', 'p', ['Tuple', 1, 2]];
    const param = ['Typed', 'p', 'tuple<number, number>'];
    const m = ce.box(['Map', ['Function', body, param], 'ps'] as any);

    expect(lowerMapSpine(m)).toBeUndefined();
    expect(m.evaluate().toString()).toBe(
      unfused(ce, 'ps', body, param).evaluate().toString()
    );
    expect(m.evaluate().toString()).toContain('incompatible-type');
  });

  test('a NOMINAL annotation matching nominal elements is admitted', () => {
    const ce = new ComputeEngine();
    ce.declareType('pointT', 'tuple<number, number>');
    ce.assign(
      'ps',
      ce.box(['List', ['pointT', 1, 2], ['pointT', 3, 4]] as any)
    );
    const m = ce.box([
      'Map',
      ['Function', ['Equal', 'p', ['pointT', 1, 2]], ['Typed', 'p', 'pointT']],
      'ps',
    ] as any);
    expect(lowerMapSpine(m)).toBeDefined();
    expect(m.evaluate().toString()).toBe('[True,False]');
  });

  test('a STRUCTURAL ALIAS annotation is still admitted', () => {
    // `isSubtype` unfolds an `{alias: true}` reference itself, so dropping the
    // pre-resolution does not narrow the admission for alias types.
    const ce = new ComputeEngine();
    ce.declareType('idT', 'integer', { alias: true });
    const m = ce.box([
      'Map',
      ['Function', ['Add', 'p', 1], ['Typed', 'p', 'idT']],
      ['List', 1, 2, 3],
    ] as any);
    expect(lowerMapSpine(m)).toBeDefined();
    expect(m.evaluate().toString()).toBe('[2,3,4]');
  });
});

describe('Map fusion: Error elements bubble, they are not laundered', () => {
  /**
   * Review follow-up (fix 2): a fused level evaluated its application on an
   * element that WAS an error (an inner enforcing level's per-element
   * diagnostic), turning it into `NaN`. `invoke` step 2 returns such an
   * argument verbatim and never runs the body, so the fused route now mirrors
   * it — fused ≡ unfused is the fusion contract, and the drift was silent.
   */

  /** `Map(z ↦ z * 2, Map(y ↦ y + 1, cs))`: both levels lower. `y` is the
   * parameter of the inner level. An annotation that the author writes is a
   * contract: after `cs` is assigned a list with a `real` element, the inner
   * level gives an error for that element. */
  const stack = (ce: ComputeEngine, outerBody: any, y: any): any =>
    ce.box([
      'Map',
      ['Function', outerBody, 'z'],
      ['Map', ['Function', ['Add', 'y', 1], y], 'cs'],
    ] as any);

  test('the inferred shape follows the new element type on each() and at() (CE-4085)', () => {
    const ce = new ComputeEngine();
    ce.assign('cs', ce.box(['List', 1, 2, 3] as any));
    const fused = stack(ce, ['Multiply', 'z', 2], 'y');
    const general = stack(ce, ['Block', 0, ['Multiply', 'z', 2]], 'y');
    expect(lowerMapSpine(fused)).toBeDefined();
    expect(lowerMapSpine(general)).toBeUndefined();
    expect(drainRe(fused)).toEqual([4, 6, 8]);

    ce.assign('cs', ce.box(['List', 1, 2.5, 3] as any));
    expect(drainRe(fused)).toEqual([4, 7, 8]);
    expect(drainRe(general)).toEqual([4, 7, 8]);
    expect(fused.at(2)!.toString()).toBe('7');
    expect(general.at(2)!.toString()).toBe('7');
  });

  test('the annotated shape propagates the error on each() and at()', () => {
    const ce = new ComputeEngine();
    const y = ['Typed', 'y', 'integer'];
    ce.assign('cs', ce.box(['List', 1, 2, 3] as any));
    const fused = stack(ce, ['Multiply', 'z', 2], y);
    // The declining spelling of the same outer level (two-statement Block).
    const general = stack(ce, ['Block', 0, ['Multiply', 'z', 2]], y);
    expect(lowerMapSpine(fused)).toBeDefined();
    expect(lowerMapSpine(general)).toBeUndefined();
    expect([...fused.each()].map((x: any) => x.toString())).toEqual([
      '4',
      '6',
      '8',
    ]);

    ce.assign('cs', ce.box(['List', 1, 2.5, 3] as any));
    const drained = [...fused.each()].map((x: any) => x.toString());
    expect(drained[1]).toContain('incompatible-type');
    expect(drained[1]).not.toContain('NaN');
    expect(drained).toEqual([...general.each()].map((x: any) => x.toString()));
    // The `at()` route returns the error too — it is the element's VALUE, not
    // a level failure, so it must not short-circuit the access.
    expect(fused.at(2)!.toString()).toBe(general.at(2)!.toString());
    expect(fused.at(2)!.toString()).toContain('incompatible-type');
    expect(fused.at(1)!.toString()).toBe('4');
  });

  test('the hand-annotated shape propagates the error too', () => {
    const ce = new ComputeEngine();
    ce.assign('cs', ce.box(['List', 1, 2, 3] as any));
    const fused = ce.box([
      'Map',
      ['Function', ['Multiply', 'z', 2], 'z'],
      ['Map', ['Function', ['Add', 'y', 1], ['Typed', 'y', 'integer']], 'cs'],
    ] as any);
    expect(lowerMapSpine(fused)).toBeDefined();
    expect(drainRe(fused)).toEqual([4, 6, 8]);

    ce.assign('cs', ce.box(['List', 1, 2.5, 3] as any));
    const drained = [...fused.each()].map((x: any) => x.toString());
    expect(drained[1]).toContain('incompatible-type');
    expect(drained[1]).not.toContain('NaN');
    expect(drained[0]).toBe('4');
    expect(drained[2]).toBe('8');
  });

  test('a BARE-parameter level passes an error element through unchanged', () => {
    // No annotation anywhere in this level: the pre-existing bare-param
    // behavior (NaN) changes too, deliberately — the unfused route has always
    // returned the error verbatim.
    const ce = new ComputeEngine();
    ce.assign('cs', ce.box(['List', 1, 2, 3] as any));
    const errors = ce
      .box([
        'Map',
        ['Function', ['Multiply', 'z', 2], 'z'],
        ['Map', ['Function', ['Add', 'y', 1], 'y'], 'cs'],
      ] as any)
      .evaluate();
    ce.assign('cs', ce.box(['List', 1, 2.5, 3] as any));
    // A materialized list carrying an Error element.
    const src = errors.evaluate();
    expect(src.toString()).toContain('incompatible-type');

    // A source declared `any` leaves the mapping parameter BARE (there is no
    // element type to stamp it with). `any` is a CONTRACT, so the assignment
    // below does not retype the symbol; `unknown` is a placeholder and WOULD
    // take the source's type, stamping the parameter — covered by the
    // companion test after this one, which is the stricter case anyway.
    ce.declare('us', 'any');
    ce.assign('us', src);
    const fused = ce.box([
      'Map',
      ['Function', ['Multiply', 'w', 3], 'w'],
      'us',
    ] as any);
    const general = ce.box([
      'Map',
      ['Function', ['Block', 0, ['Multiply', 'w', 3]], 'w'],
      'us',
    ] as any);
    expect(fused.ops[0].json).toEqual([
      'Function',
      ['Block', ['Multiply', 3, 'w']],
      'w',
    ]);
    expect(lowerMapSpine(fused)).toBeDefined();

    const drained = [...fused.each()].map((x: any) => x.toString());
    expect(drained[1]).toContain('incompatible-type');
    expect(drained[1]).not.toContain('NaN');
    expect(drained).toEqual([...general.each()].map((x: any) => x.toString()));
    expect(fused.at(2)!.toString()).toBe(general.at(2)!.toString());
  });

  test('a STAMPED parameter passes an error element through unchanged too', () => {
    // The stricter half of the test above. A symbol declared `unknown` takes
    // its type from the assigned value, so the source's element type IS known
    // and the fused parameter is stamped `Typed(w, 'integer')` — even
    // though one element is an Error, since the type describes the list as
    // materialized. A stamped parameter is exactly where laundering could
    // happen: the annotation says `integer` and the element is not
    // one. It must still arrive verbatim, never coerced to NaN.
    const ce = new ComputeEngine();
    ce.assign('cs2', ce.box(['List', 1, 2, 3] as any));
    const errors = ce
      .box([
        'Map',
        ['Function', ['Multiply', 'z', 2], 'z'],
        ['Map', ['Function', ['Add', 'y', 1], 'y'], 'cs2'],
      ] as any)
      .evaluate();
    ce.assign('cs2', ce.box(['List', 1, 2.5, 3] as any));
    const src = errors.evaluate();

    ce.declare('us2', 'unknown');
    ce.assign('us2', src);
    const fused = ce.box([
      'Map',
      ['Function', ['Multiply', 'w', 3], 'w'],
      'us2',
    ] as any);
    // The inferred annotation is observed on request; `.json` leaves it out.
    expect(
      fused.ops[0].toMathJson({ prettify: false, inferredAnnotations: true })
    ).toEqual([
      'Function',
      ['Block', ['Multiply', 3, 'w']],
      ['Typed', 'w', "'integer'"],
    ]);
    const general = ce.box([
      'Map',
      ['Function', ['Block', 0, ['Multiply', 'w', 3]], 'w'],
      'us2',
    ] as any);
    const drained = [...fused.each()].map((x: any) => x.toString());
    expect(drained[1]).toContain('incompatible-type');
    expect(drained[1]).not.toContain('NaN');
    expect(drained).toEqual([...general.each()].map((x: any) => x.toString()));
  });
});

describe('Map fusion: an annotated spine is REVALIDATED, not re-derived', () => {
  /**
   * Review follow-up (fix 3a): a type-sensitive spine used to bypass the memo
   * entirely, so every `at()` — each of which is its own micro-drain —
   * re-walked the whole spine. The memo now records the source element-type
   * keys the admission read; a new mutation generation revalidates those keys
   * and only re-derives when one MOVED.
   */

  test('an unrelated assign keeps the memoized spine (same object back)', () => {
    const ce = new ComputeEngine();
    ce.assign('unrelated', ce.box(0));
    const m = ce.box([
      'Map',
      ['Function', ['Add', 'x', 1], ['Typed', 'x', 'number']],
      ['Range', 1, 1000],
    ] as any);
    const first = lowerMapSpine(m);
    expect(first).toBeDefined();

    ce.assign('unrelated', ce.box(42));
    // The admission's evidence — `Range(1, 1000)`'s element type — did not
    // move, so the walk is not repeated.
    expect(lowerMapSpine(m)).toBe(first);
  });

  test('a source type that MOVES still retracts the admission', () => {
    // The revalidation must not turn the memo permanent: this is the pin the
    // whole admission rests on.
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 1, 2, 3] as any));
    const m = ce.box([
      'Map',
      ['Function', ['Add', 'y', 1], ['Typed', 'y', 'integer']],
      'xs',
    ] as any);
    const first = lowerMapSpine(m);
    expect(first).toBeDefined();
    ce.assign('unrelated', ce.box(1));
    expect(lowerMapSpine(m)).toBe(first);

    ce.assign('xs', ce.box(['List', 1, 2.5, 3] as any));
    expect(lowerMapSpine(m)).toBeUndefined();
    expect(
      [...(m as any).each()].map((x: any) => x.toString()).join(',')
    ).toContain('incompatible-type');
  });

  test('a NESTED declined annotation re-asks like a single-level one', () => {
    // Review follow-up (fix 4a): the annotation-presence check is taken at
    // EVERY level the walk consults, not just the outermost, so a nested level
    // that declined on its source's type is not memoized permanently. Here the
    // OUTER level's own evidence never moves (the inner `Map`'s element type is
    // `integer` either way) — only the inner level's does.
    const ce = new ComputeEngine();
    const m = ce.box([
      'Map',
      ['Function', ['Multiply', 'z', 2], 'z'],
      ['Map', ['Function', ['Add', 'y', 1], ['Typed', 'y', 'integer']], 'ws'],
    ] as any);
    // `ws` has no value: its element type is unprovable, so the inner level
    // declines and the spine stops there.
    expect(lowerMapSpine(m)!.levels).toHaveLength(1);
    expect(lowerMapSpine(m)!.bases.map((b) => b.operator)).toEqual(['Map']);

    ce.assign('ws', ce.box(['List', 1, 2, 3] as any));
    // The inner annotation is now satisfied: the spine extends.
    expect(lowerMapSpine(m)!.levels).toHaveLength(2);
    expect(drainRe(m)).toEqual([4, 6, 8]);
  });
});

describe('Map fusion: a body that binds names is not lowered (CE-1316)', () => {
  // The lowered path rebuilds the application of the body with a new node,
  // without the scope of a binder: the index of a `Sum` or a `Product` was
  // read as a free name, and `Max(Map(j ↦ Sum(k, Limits(k, 1, 3)), L))` was
  // `Max(3k, 3k)`. Each value is compared with the direct application.
  const ce = new ComputeEngine();
  const SUM = ['Sum', 'k', ['Limits', 'k', 1, 3]];
  const PRODUCT = ['Product', 'k', ['Limits', 'k', 1, 3]];

  test.each([
    ['Max', SUM],
    ['Max', PRODUCT],
    ['Min', PRODUCT],
  ] as const)('%s of a mapped %j', (reducer, body) => {
    const direct = ce
      .box(['Apply', ['Function', body, 'j'], 10] as any)
      .evaluate();
    expect(direct.toString()).toBe('6');
    const mapped = ce.box([
      reducer,
      ['Map', ['Function', body, 'j'], ['List', 10, 20]],
    ] as any);
    expect(mapped.evaluate().toString()).toBe(direct.toString());
    expect(mapped.N().toString()).toBe(direct.toString());
  });

  test('the elements and an indexed read', () => {
    const map = ce.box([
      'Map',
      ['Function', SUM, 'j'],
      ['List', 10, 20],
    ] as any);
    expect(lowerMapSpine(map)).toBeUndefined();
    expect(map.evaluate().toString()).toBe('[6,6]');
    expect(map.at(1)?.toString()).toBe('6');
  });

  // The inner level of a fused spine: `lowerMapSpine` lowers a `Map` source
  // too. Both elements were `3k + 1`.
  test.each([
    ['a sum', SUM],
    ['N of a sum', ['N', SUM]],
  ] as const)('the inner level of a spine: %s', (_, body) => {
    const direct = ce
      .box(['Apply', ['Function', ['Add', body, 1], 'j'], 2] as any)
      .evaluate();
    expect(direct.toString()).toBe('7');
    const map = ce.box([
      'Map',
      ['Function', ['Add', 'x', 1], 'x'],
      ['Map', ['Function', body, 'j'], ['Range', 1, 150]],
    ] as any);
    expect(map.evaluate().at(2)?.toString()).toBe(direct.toString());
  });
});

describe('Map fusion: a held operand of a lazy head is passed as written (CE-1972)', () => {
  // The stage of `Pipe` is held as written, and the piped value fills its
  // missing argument only while it is not canonical. The lowered path
  // canonicalized it, so `Take(2)` was a call with a missing argument and
  // each element was an `incompatible-type` error.
  const ce = new ComputeEngine();
  const ROWS = ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]];

  test.each([
    ['a missing argument', ['Pipe', 'r', ['Take', 2]], 'r'],
    ['a typed parameter', ['Pipe', 'r', ['Take', 2]], ['Typed', 'r', "'list'"]],
    ['a placeholder', ['Pipe', 'r', ['Take', '_', 2]], 'r'],
  ] as const)('the stage has %s', (_, body, param) => {
    const map = ce.box(['Map', ['Function', body, param], ROWS] as any);
    expect(lowerMapSpine(map)).toBeDefined();
    expect(map.evaluate().toString()).toBe('[[1,2],[4,5]]');
    expect(map.N().toString()).toBe('[[1,2],[4,5]]');
    expect(map.at(2)?.toString()).toBe('[4,5]');
  });

  test('a numeric map supplies the denominator of a held division (CE-2814)', () => {
    const map = ce.box([
      'Map',
      ['Function', ['Pipe', 'x', ['Divide', 1]], 'x'],
      ['List', 1, 2],
    ]);
    expect(map.evaluate().toString()).toBe('[1,1/2]');
    expect([...map.N().each()].map((x) => x.re)).toEqual([1, 0.5]);
    expect(ce.box(['Divide', 1]).isValid).toBe(false);
  });

  test('the stage reads a variable of an enclosing function', () => {
    const outer = ce.box([
      'Apply',
      [
        'Function',
        ['Map', ['Function', ['Pipe', 'r', ['Take', 'k']], 'r'], ROWS],
        'k',
      ],
      1,
    ] as any);
    expect(outer.evaluate().toString()).toBe('[[1],[4]]');
  });

  test('the stage is a level of a spine', () => {
    const map = ce.box([
      'Map',
      ['Function', ['Pipe', 'r', ['Take', 2]], 'r'],
      ['Map', ['Function', ['Reverse', 's'], 's'], ROWS],
    ] as any);
    expect(map.evaluate().toString()).toBe('[[3,2],[6,5]]');
  });

  test('the operand of `Hold` stays as written, as in a direct application', () => {
    const body = ['Hold', ['Add', 1, 2]];
    const direct = ce.box(['Apply', ['Function', body, 'x'], 1] as any);
    expect(direct.evaluate().json).toEqual(['Hold', ['Add', 1, 2]]);
    const map = ce.box(['Map', ['Function', body, 'x'], ['List', 1, 2]] as any);
    expect(lowerMapSpine(map)).toBeDefined();
    expect(map.evaluate().at(1)?.json).toEqual(['Hold', ['Add', 1, 2]]);
  });
});

describe('Map fusion: a unit operand is not a slot (CE-4247)', () => {
  const ce = new ComputeEngine();
  const lambda = (body: unknown, ...params: string[]) => [
    'Function',
    body,
    ...params,
  ];

  test.each([
    [
      'the unit of a quantity',
      ['Map', lambda(['Quantity', 3, 'm'], 'm'), ['List', 1, 2]],
      '[3 m,3 m]',
    ],
    [
      'the magnitude and the unit',
      ['Map', lambda(['Quantity', 'm', 'm'], 'm'), ['List', 1, 2]],
      '[1 m,2 m]',
    ],
    [
      'the parameter of another source',
      [
        'Map',
        lambda(['Quantity', 'm', 's'], 'm', 's'),
        ['List', 1, 2],
        ['List', 3, 4],
      ],
      '[1 s,2 s]',
    ],
    [
      'two levels',
      [
        'Map',
        lambda(['UnitConvert', 'q', 'm'], 'q'),
        ['Map', lambda(['Quantity', 'km', 'km'], 'km'), ['List', 1, 2]],
      ],
      '[1000 m,2000 m]',
    ],
  ])('%s', async (_, json, expected) => {
    const map = ce.box(json as any);
    expect(lowerMapSpine(map)).toBeDefined();
    expect(map.evaluate().toString()).toBe(expected);
    expect(map.N().toString()).toBe(expected);
    expect((await map.evaluateAsync()).toString()).toBe(expected);
    expect(`[${[1, 2].map((i) => map.at(i)?.toString()).join(',')}]`).toBe(
      expected
    );
  });

  test('a computed unit reads the element', () => {
    const map = ce.box([
      'Map',
      lambda(['Quantity', 2, ['Evaluate', 'u']], 'u'),
      ['List', "'m'", "'s'"],
    ] as any);
    expect(map.evaluate().toString()).toBe('[2 m,2 s]');
  });
});
