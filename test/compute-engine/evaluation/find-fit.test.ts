import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import { CancellationError } from '../../../src/common/interruptible';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// Tests for the nonlinear least-squares operators `FindFit` and `FindRoot`.
//
// Every reference value is verified empirically: synthetic data is generated
// from known ground-truth parameters (exact model evaluation) and the fit is
// asserted to recover them to tolerance; the linear case is cross-checked
// against `LinearRegression`.
//

let ce: ComputeEngine;
beforeEach(() => {
  ce = new ComputeEngine();
});

// --- helpers ---------------------------------------------------------------

/** A `List` of `(x, y)` tuples. */
function dataset(pts: [number, number][]): Expression {
  return ce.function(
    'List',
    pts.map(([x, y]) => ce.tuple(ce.number(x), ce.number(y)))
  );
}

/** Run `FindFit` and return the result record. */
function findFit(
  data: Expression,
  model: any,
  params: any,
  vars: any
): Expression {
  return ce
    .function('FindFit', [
      data,
      ce.box(model),
      ce.box(params),
      typeof vars === 'string' ? ce.symbol(vars) : ce.box(vars),
    ])
    .evaluate();
}

/** Run `FindRoot` and return the result record. */
function findRoot(equations: any, params: any): Expression {
  return ce
    .function('FindRoot', [ce.box(equations), ce.box(params)])
    .evaluate();
}

const param = (rec: Expression, name: string): number =>
  Number(rec.get('parameters')?.get(name)?.re);
const converged = (rec: Expression): boolean =>
  rec.get('converged')?.symbol === 'True';
const residualNorm = (rec: Expression): number =>
  Number(rec.get('residualNorm')?.re);
const iterations = (rec: Expression): number =>
  Number(rec.get('iterations')?.re);

/** Deterministic LCG so the "random" non-convergence data is reproducible. */
function lcg(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

// --- § 7.1 Linear sanity ---------------------------------------------------

describe('FindFit linear sanity (§ 7.1)', () => {
  test('reproduces LinearRegression coefficients', () => {
    const pts: [number, number][] = [
      [1, 2.1],
      [2, 4.3],
      [3, 5.9],
      [4, 8.2],
      [5, 9.8],
    ];
    const data = dataset(pts);
    const lr = ce.function('LinearRegression', [data]).N();
    const b0 = Number(lr.op1.re);
    const b1 = Number(lr.op2.re);

    const rec = findFit(
      data,
      ['Add', 'b0', ['Multiply', 'b1', 'x']],
      ['List', ['Tuple', 'b0', 0], ['Tuple', 'b1', 1]],
      'x'
    );
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'b0')).toBeCloseTo(b0, 6);
    expect(param(rec, 'b1')).toBeCloseTo(b1, 6);
  });
});

// --- § 7.2 Corpus shapes ---------------------------------------------------

describe('FindFit corpus shapes (§ 7.2)', () => {
  test('a·e^{b·x}', () => {
    const A = 4,
      B = 0.3;
    const xs = [0, 1, 2, 3, 4, 5];
    const rec = findFit(
      dataset(xs.map((x) => [x, A * Math.exp(B * x)])),
      ['Multiply', 'a', ['Exp', ['Multiply', 'b', 'x']]],
      ['List', ['Tuple', 'a', 1], ['Tuple', 'b', 1]],
      'x'
    );
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'a')).toBeCloseTo(A, 5);
    expect(param(rec, 'b')).toBeCloseTo(B, 5);
  });

  test('a·e^{b·x} + c (not log-linearizable)', () => {
    const A = 2,
      B = 0.5,
      C = 1;
    const xs = [0, 0.5, 1, 1.5, 2, 2.5, 3];
    const rec = findFit(
      dataset(xs.map((x) => [x, A * Math.exp(B * x) + C])),
      ['Add', ['Multiply', 'a', ['Exp', ['Multiply', 'b', 'x']]], 'c'],
      ['List', ['Tuple', 'a', 1], ['Tuple', 'b', 1], ['Tuple', 'c', 0]],
      'x'
    );
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'a')).toBeCloseTo(A, 5);
    expect(param(rec, 'b')).toBeCloseTo(B, 5);
    expect(param(rec, 'c')).toBeCloseTo(C, 5);
  });

  test('a·x^b', () => {
    const A = 3,
      B = 1.5;
    const xs = [1, 2, 3, 4, 5, 6];
    const rec = findFit(
      dataset(xs.map((x) => [x, A * Math.pow(x, B)])),
      ['Multiply', 'a', ['Power', 'x', 'b']],
      ['List', ['Tuple', 'a', 1], ['Tuple', 'b', 1]],
      'x'
    );
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'a')).toBeCloseTo(A, 5);
    expect(param(rec, 'b')).toBeCloseTo(B, 5);
  });

  test('Gaussian a·exp(−(x−b)²/(2c²))', () => {
    const A = 2,
      B = 3,
      C = 1.5;
    const xs = [0, 1, 2, 3, 4, 5, 6];
    const rec = findFit(
      dataset(xs.map((x) => [x, A * Math.exp(-((x - B) ** 2) / (2 * C ** 2))])),
      [
        'Multiply',
        'a',
        [
          'Exp',
          [
            'Divide',
            ['Negate', ['Power', ['Subtract', 'x', 'b'], 2]],
            ['Multiply', 2, ['Power', 'c', 2]],
          ],
        ],
      ],
      ['List', ['Tuple', 'a', 1], ['Tuple', 'b', 2], ['Tuple', 'c', 1]],
      'x'
    );
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'a')).toBeCloseTo(A, 5);
    expect(param(rec, 'b')).toBeCloseTo(B, 5);
    expect(Math.abs(param(rec, 'c'))).toBeCloseTo(C, 5);
  });

  test('cosine a·cos(b·x + c)', () => {
    const A = 2,
      B = 1.5,
      C = 0.5;
    const xs = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5];
    const rec = findFit(
      dataset(xs.map((x) => [x, A * Math.cos(B * x + C)])),
      ['Multiply', 'a', ['Cos', ['Add', ['Multiply', 'b', 'x'], 'c']]],
      // Start near ground truth (cosine has many local minima).
      ['List', ['Tuple', 'a', 1.5], ['Tuple', 'b', 1.4], ['Tuple', 'c', 0.4]],
      'x'
    );
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'a')).toBeCloseTo(A, 5);
    expect(param(rec, 'b')).toBeCloseTo(B, 5);
    expect(param(rec, 'c')).toBeCloseTo(C, 5);
  });
});

// --- § 7.3 Box constraints -------------------------------------------------

describe('FindFit box constraints (§ 7.3)', () => {
  const A = 2,
    B = 0.5,
    C = 1;
  const xs = [0, 0.5, 1, 1.5, 2, 2.5, 3];
  const model = [
    'Add',
    ['Multiply', 'a', ['Exp', ['Multiply', 'b', 'x']]],
    'c',
  ];
  const data = () => dataset(xs.map((x) => [x, A * Math.exp(B * x) + C]));

  test('unconstrained minimizer outside the box → converged at the bound', () => {
    // True b = 0.5, box caps it at 0.3.
    const rec = findFit(
      data(),
      model,
      [
        'List',
        ['Tuple', 'a', 1],
        ['Tuple', 'b', 0.1, -10, 0.3],
        ['Tuple', 'c', 0],
      ],
      'x'
    );
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'b')).toBeCloseTo(0.3, 8);
  });

  test('interior box → same answer as unconstrained', () => {
    const rec = findFit(
      data(),
      model,
      [
        'List',
        ['Tuple', 'a', 1, 0, 10],
        ['Tuple', 'b', 0.4, 0, 2],
        ['Tuple', 'c', 0, -5, 5],
      ],
      'x'
    );
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'a')).toBeCloseTo(A, 5);
    expect(param(rec, 'b')).toBeCloseTo(B, 5);
    expect(param(rec, 'c')).toBeCloseTo(C, 5);
  });
});

// --- § 7.4 Joint / system form ---------------------------------------------

describe('FindFit joint form (§ 7.4)', () => {
  test('shared parameter: joint fit differs from independent fits', () => {
    // m1 = a·x from a=2 data; m2 = a·x² from a=3 data.
    const d1 = dataset([
      [1, 2],
      [2, 4],
      [3, 6],
    ]);
    const d2 = dataset([
      [1, 3],
      [2, 12],
      [3, 27],
    ]);
    const params = ['List', ['Tuple', 'a', 1]];

    // Independent fits recover 2 and 3 respectively.
    const f1 = findFit(d1, ['Multiply', 'a', 'x'], params, 'x');
    const f2 = findFit(d2, ['Multiply', 'a', ['Power', 'x', 2]], params, 'x');
    expect(param(f1, 'a')).toBeCloseTo(2, 6);
    expect(param(f2, 'a')).toBeCloseTo(3, 6);

    // Joint fit is the least-squares compromise 322/112 = 2.875.
    const joint = findFit(
      ce.function('List', [d1, d2]),
      ['List', ['Multiply', 'a', 'x'], ['Multiply', 'a', ['Power', 'x', 2]]],
      params,
      'x'
    );
    expect(converged(joint)).toBe(true);
    expect(param(joint, 'a')).toBeCloseTo(2.875, 6);
  });

  test('several shared parameters across several models (scaled 6/9 analogue)', () => {
    // Three parameters a, b, c shared by two models, consistent data.
    const a = 2,
      b = 1,
      c = -3;
    const xs = [1, 2, 3, 4];
    const d1 = dataset(xs.map((x) => [x, a * x + b]));
    const d2 = dataset(xs.map((x) => [x, a * x * x + c]));
    const joint = findFit(
      ce.function('List', [d1, d2]),
      [
        'List',
        ['Add', ['Multiply', 'a', 'x'], 'b'],
        ['Add', ['Multiply', 'a', ['Power', 'x', 2]], 'c'],
      ],
      ['List', ['Tuple', 'a', 1], ['Tuple', 'b', 0], ['Tuple', 'c', 0]],
      'x'
    );
    expect(converged(joint)).toBe(true);
    expect(param(joint, 'a')).toBeCloseTo(a, 6);
    expect(param(joint, 'b')).toBeCloseTo(b, 6);
    expect(param(joint, 'c')).toBeCloseTo(c, 6);
  });
});

// --- § 7.5 FindRoot --------------------------------------------------------

describe('FindRoot (§ 7.5)', () => {
  test('scalar root: cos(x) − x = 0', () => {
    const rec = findRoot(
      ['Subtract', ['Cos', 'x'], 'x'],
      ['List', ['Tuple', 'x', 0.5]]
    );
    expect(converged(rec)).toBe(true);
    // Dottie number.
    expect(param(rec, 'x')).toBeCloseTo(0.7390851332151607, 8);
  });

  test('2×2 nonlinear system: x²+y²=1, x=y', () => {
    const rec = findRoot(
      [
        'List',
        ['Equal', ['Add', ['Power', 'x', 2], ['Power', 'y', 2]], 1],
        ['Equal', 'x', 'y'],
      ],
      ['List', ['Tuple', 'x', 0.5], ['Tuple', 'y', 0.9]]
    );
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'x')).toBeCloseTo(Math.SQRT1_2, 7);
    expect(param(rec, 'y')).toBeCloseTo(Math.SQRT1_2, 7);
  });

  test('equation and residual spellings are equivalent', () => {
    const start = ['List', ['Tuple', 'x', 1]];
    const eqForm = findRoot(['Equal', ['Power', 'x', 2], 2], start);
    const resForm = findRoot(['Subtract', ['Power', 'x', 2], 2], start);
    expect(param(eqForm, 'x')).toBeCloseTo(Math.SQRT2, 8);
    expect(param(resForm, 'x')).toBeCloseTo(Math.SQRT2, 8);
    expect(param(eqForm, 'x')).toBeCloseTo(param(resForm, 'x'), 12);
  });
});

// --- § 7.6 Diagnostics: non-convergence ------------------------------------

describe('FindFit diagnostics (§ 7.6)', () => {
  test('a fit with no minimum returns converged:False with finite best-so-far', () => {
    // a (1 - e^(-b x)) for points on y = x: the misfit falls for ever as b
    // goes to 0 with a b near 1, so no point is a minimum.
    const rec = findFit(
      dataset([0, 1, 2, 3, 4, 5].map((x) => [x, x])),
      [
        'Multiply',
        'a',
        ['Subtract', 1, ['Exp', ['Negate', ['Multiply', 'b', 'x']]]],
      ],
      ['List', ['Tuple', 'a', 1], ['Tuple', 'b', 1]],
      'x'
    );
    expect(converged(rec)).toBe(false);
    expect(iterations(rec)).toBeGreaterThan(0);
    expect(iterations(rec)).toBeLessThanOrEqual(200);
    expect(Number.isFinite(residualNorm(rec))).toBe(true);
    for (const name of ['a', 'b'])
      expect(Number.isFinite(param(rec, name))).toBe(true);
    // It is a record, not an error.
    expect(rec.operator).toBe('Dictionary');
  });

  test('a local minimum of a rough misfit is converged', () => {
    // Two sinusoids fit to pseudo-random data. No point near the returned
    // one has a smaller misfit.
    const rnd = lcg(42);
    const pts: [number, number][] = [];
    for (let i = 0; i < 30; i++) pts.push([i * 0.3, rnd() * 2 - 1]);
    const names = ['a', 'b', 'c', 'p', 'q', 'r'];
    const starts = [1, 1, 0, 1, 2, 0];
    const rec = findFit(
      dataset(pts),
      [
        'Add',
        ['Multiply', 'a', ['Sin', ['Add', ['Multiply', 'b', 'x'], 'c']]],
        ['Multiply', 'p', ['Sin', ['Add', ['Multiply', 'q', 'x'], 'r']]],
      ],
      ['List', ...names.map((name, i) => ['Tuple', name, starts[i]])],
      'x'
    );
    expect(converged(rec)).toBe(true);
    const misfit = ([a, b, c, p, q, r]: number[]) =>
      pts.reduce(
        (sum, [x, y]) =>
          sum + (a * Math.sin(b * x + c) + p * Math.sin(q * x + r) - y) ** 2,
        0
      );
    const best = names.map((name) => param(rec, name));
    for (let j = 0; j < best.length; j++)
      for (const h of [-1e-4, 1e-4])
        expect(
          misfit(best.map((v, k) => (k === j ? v + h : v)))
        ).toBeGreaterThan(misfit(best));
  });
});

// --- Scale invariance (design § 5) -----------------------------------------

describe('FindFit scale invariance (§ 5)', () => {
  test('data scaled by 1e4 still converges to the scaled ground truth', () => {
    // Same a·e^{b·x} problem as § 7.2, but the observations (and hence the
    // residuals) are scaled by 1e4: ground truth a = 2e4, b = 0.5. The
    // Marquardt-scaled damping is parameter/residual-scale invariant, so this
    // must converge within the same iteration budget as the unscaled fit.
    //
    // Regression guard for the λ-initialization fix: with the old
    // scale-dependent init (λ = 1e-3·max diag A, quadratic in the residual
    // scale) the first steps underflow and this does NOT converge.
    const A = 2e4,
      B = 0.5;
    const xs = [0, 1, 2, 3, 4, 5];
    const rec = findFit(
      dataset(xs.map((x) => [x, A * Math.exp(B * x)])),
      ['Multiply', 'a', ['Exp', ['Multiply', 'b', 'x']]],
      ['List', ['Tuple', 'a', 1e4], ['Tuple', 'b', 1]],
      'x'
    );
    expect(converged(rec)).toBe(true);
    // Relative tolerance on the scaled amplitude; b is O(1).
    expect(param(rec, 'a') / 1e4).toBeCloseTo(A / 1e4, 4);
    expect(param(rec, 'b')).toBeCloseTo(B, 5);
  });
});

// --- § 7.7 Inert / error cases ---------------------------------------------

describe('FindFit inert and error cases (§ 7.7)', () => {
  test('symbolic data stays inert', () => {
    const rec = ce
      .function('FindFit', [
        ce.box(['List', ['Tuple', 'u', 'v']]),
        ce.box(['Multiply', 'a', 'x']),
        ce.box(['List', ['Tuple', 'a', 1]]),
        ce.symbol('x'),
      ])
      .evaluate();
    expect(rec.operator).toBe('FindFit');
  });

  test('malformed 3-tuple parameter spec is an error', () => {
    const rec = findFit(
      dataset([
        [1, 1],
        [2, 2],
      ]),
      ['Multiply', 'a', 'x'],
      ['List', ['Tuple', 'a', 1, 0]],
      'x'
    );
    expect(rec.operator).toBe('Error');
  });

  test('NaN / non-finite value at the starting point is an error', () => {
    // 1/b at b = 0 is non-finite.
    const rec = findRoot(
      ['Subtract', ['Divide', 1, 'b'], 2],
      ['List', ['Tuple', 'b', 0]]
    );
    expect(rec.operator).toBe('Error');
  });
});

// --- § 7.8 Jacobian finite-difference fallback -----------------------------

describe('FindFit Jacobian fallback (§ 7.8)', () => {
  test('model with a non-differentiable component fits via finite differences', () => {
    // ∂/∂b of a·Zeta(b·x) has no closed form CE can evaluate, so that column
    // uses a forward finite difference; the ∂/∂a column stays analytic.
    const A = 3,
      B = 1.2;
    const xs = [2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6];
    const rec = findFit(
      dataset(xs.map((x) => [x, A * Number(ce.box(['Zeta', B * x]).N().re)])),
      ['Multiply', 'a', ['Zeta', ['Multiply', 'b', 'x']]],
      ['List', ['Tuple', 'a', 1], ['Tuple', 'b', 1]],
      'x'
    );
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'a')).toBeCloseTo(A, 5);
    expect(param(rec, 'b')).toBeCloseTo(B, 5);
  });
});

// --- § 7.9 Deadline --------------------------------------------------------

describe('FindFit deadline (§ 7.9)', () => {
  // In-band deadline contract (Tycho item 118 + its addendum): a deadline that
  // expires anywhere inside `FindFit`/`FindRoot` answers a RECORD, never a
  // bare cancellation the caller would have to duck-type. `timedOut: True`
  // marks it and `phase` says how far the call got:
  //   - `"setup"` — the budget went entirely to data evaluation,
  //     differentiation and model compilation; nothing was fitted, so
  //     `iterations` is 0, `residualNorm` is NaN and the reported parameters
  //     are the starting guesses.
  //   - `"solve"` — the starting-point evaluation or the LM iteration was cut
  //     short, so the parameters are genuine best-so-far.
  // Non-timeout throws propagate unchanged in both phases.

  /** The budget of the setup-phase test, and an operator that outlasts it.
   * `SpendSetupBudget()` stands for one datum; evaluating it waits until the
   * budget has run out and answers `0`. The data of a fit is evaluated during
   * setup, so the deadline passes INSIDE setup on a machine of any speed: not
   * before `FindFit` starts (the evaluator's own periodic check would then
   * throw a cancellation, not answer a record), and not after setup. */
  const SETUP_BUDGET_MS = 200;
  const declareBudgetSpender = () => {
    if (ce.lookupDefinition('SpendSetupBudget') !== undefined) return;
    ce.declare('SpendSetupBudget', {
      signature: '() -> number',
      evaluate: () => {
        const end = Date.now() + SETUP_BUDGET_MS + 50;
        while (Date.now() < end);
        return ce.Zero;
      },
    } as any);
  };

  /** The six-parameter double-sine fit over 400 rows, one of whose data
   * outlasts the budget (`declareBudgetSpender`). */
  const setupHeavyOperands = () => {
    declareBudgetSpender();
    const rnd = lcg(42);
    const pts: [number, number][] = [];
    for (let i = 0; i < 400; i++) pts.push([i * 0.03, rnd() * 2 - 1]);
    const spender = ce.function('Tuple', [
      ce.number(12),
      ce.function('SpendSetupBudget', []),
    ]);
    return {
      data: ce.function('List', [
        ...pts.map(([x, y]) => ce.tuple(ce.number(x), ce.number(y))),
        spender,
      ]),
      model: ce.box([
        'Add',
        ['Multiply', 'a', ['Sin', ['Add', ['Multiply', 'b', 'x'], 'c']]],
        ['Multiply', 'p', ['Sin', ['Add', ['Multiply', 'q', 'x'], 'r']]],
      ]),
      params: ce.box([
        'List',
        ['Tuple', 'a', 1],
        ['Tuple', 'b', 1],
        ['Tuple', 'c', 0],
        ['Tuple', 'p', 1],
        ['Tuple', 'q', 2],
        ['Tuple', 'r', 0],
      ]),
    };
  };

  test('a setup-phase timeout reports in band with phase: "setup"', () => {
    const { data, model, params } = setupHeavyOperands();

    const r = ce.withTimeLimit(
      { ms: SETUP_BUDGET_MS, label: 'test:fit-deadline' },
      () =>
        ce.function('FindFit', [data, model, params, ce.symbol('x')]).evaluate()
    );

    // The returned record is the assertion, and `timedOut: True` with
    // `phase: "setup"` can only be produced by the setup-phase deadline check
    // — a setup that ran to completion would report a converged fit instead.
    // A record, not a throw — the consumer's ask (item 118 addendum).
    expect(r.operator).toBe('Dictionary');
    expect(r.get('timedOut')?.symbol).toBe('True');
    expect(r.get('phase')?.string).toBe('setup');
    expect(r.get('converged')?.symbol).toBe('False');
    // Nothing was fitted: no iteration ran and no residual was ever formed.
    expect(iterations(r)).toBe(0);
    expect(residualNorm(r)).toBeNaN();
    // The only honest parameter values are the starting guesses.
    expect(param(r, 'a')).toBe(1);
    expect(param(r, 'c')).toBe(0);
    expect(param(r, 'q')).toBe(2);
  });

  test('parse route: a setup-phase timeout reports in band', () => {
    // `FindFit` is lazy, so the parse-route operands arrive held and unbound;
    // canonicalizing them is itself part of the setup phase. Parsing happens
    // OUTSIDE the budget — only the evaluation is timed.
    const rnd = lcg(11);
    const pts: string[] = [];
    for (let i = 0; i < 400; i++)
      pts.push(`(${(i * 0.03).toFixed(4)}, ${(rnd() * 2 - 1).toFixed(4)})`);
    declareBudgetSpender();
    pts.push('(12, \\operatorname{SpendSetupBudget}())');
    const expr = ce.parse(
      `\\operatorname{FindFit}(\\lbrack ${pts.join(
        ', '
      )} \\rbrack, a\\sin(b x + c) + p\\sin(q x + r), \\lbrack a, b, c, p, q, r \\rbrack, x)`
    );

    const r = ce.withTimeLimit(
      { ms: SETUP_BUDGET_MS, label: 'test:fit-parse-deadline' },
      () => expr.evaluate()
    );
    expect(r.operator).toBe('Dictionary');
    expect(r.get('timedOut')?.symbol).toBe('True');
    expect(r.get('phase')?.string).toBe('setup');
    expect(iterations(r)).toBe(0);
  });

  test('a non-timeout error during setup still propagates', () => {
    // The setup-phase net converts ONLY an expired time budget into a record.
    // A genuine fault raised while the data operand is evaluated throws.
    ce.declare('Boom', {
      signature: '() -> number',
      evaluate: () => {
        throw new Error('boom: setup failure');
      },
    } as any);
    const data = ce.box(['List', ['Tuple', 1, ['Boom']], ['Tuple', 2, 4]]);

    let err: unknown;
    try {
      // A hang guard, not a measure of speed: far above the time of the work
      // (milliseconds) and above a stall of a worker in a full run on a loaded
      // machine (stalls of several seconds were seen), so that only an endless
      // loop reaches it.
      ce.withTimeLimit({ ms: 30_000 }, () =>
        ce
          .function('FindFit', [
            data,
            ce.box(['Multiply', 'a', 'x']),
            ce.box(['List', ['Tuple', 'a', 1]]),
            ce.symbol('x'),
          ])
          .evaluate()
      );
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(CancellationError);
    expect((err as Error).message).toBe('boom: setup failure');
  });

  test('a solve-phase timeout returns best-so-far with timedOut: True (item 118)', () => {
    // Force the interpreted per-row path so each residual pass is slow enough
    // that the budget expires DURING the solve, not before it. Whether the
    // deadline lands in the starting-point evaluation (theta0 record, NaN
    // norm) or mid-iteration (genuine best-so-far), the contract is the same:
    // a record, not a throw.
    (ce as any).jit = 'off';
    const rnd = lcg(7);
    const pts: [number, number][] = [];
    for (let i = 0; i < 300; i++) {
      const x = i * 0.02;
      pts.push([x, 2.5 * Math.exp(0.3 * x) + (rnd() - 0.5) * 0.1]);
    }
    const data = dataset(pts);
    const model = ce.box(['Multiply', 'a', ['Exp', ['Multiply', 'b', 'x']]]);
    const params = ce.box(['List', ['Tuple', 'a', 1], ['Tuple', 'b', 1]]);

    // No fixed budget lands in the solve phase on every machine: 100 ms ran
    // out during SETUP on a slow, loaded runner. The full fit takes about two
    // hundred times as long as its setup, so the budget is raised by steps of
    // four until setup fits in it, and the first such budget is still far too
    // short for the fit.
    const fit = (ms: number) =>
      ce.withTimeLimit({ ms, label: 'test:fit-budget' }, () =>
        ce.function('FindFit', [data, model, params, ce.symbol('x')]).evaluate()
      );
    let r = fit(100);
    for (const ms of [400, 1600, 6400]) {
      if (r.get('phase')?.string !== 'setup') break;
      r = fit(ms);
    }
    // Returned (did not throw), and reported the overrun in band: the record
    // below — `timedOut: True` in phase `solve`, `converged: False` — is what
    // the per-row deadline checks produce, and a run that finished its LM
    // iterations would report `converged: True` instead. That distinction is
    // structural, so no elapsed-time assertion is needed to make it.
    expect(r.operator).toBe('Dictionary');
    expect(r.get('timedOut')?.symbol).toBe('True');
    expect(r.get('phase')?.string).toBe('solve');
    expect(r.get('converged')?.symbol).toBe('False');
    const fitted = r.get('parameters');
    expect(typeof fitted?.get('a')?.re).toBe('number');
    expect(typeof fitted?.get('b')?.re).toBe('number');
  });

  test('an untimed fit record has neither a timedOut nor a phase key', () => {
    const pts: [number, number][] = [];
    for (let i = 0; i < 20; i++) pts.push([i, 3 * i + 1]);
    const r = findFit(
      dataset(pts),
      ['Add', ['Multiply', 'a', 'x'], 'b'],
      ['List', ['Tuple', 'a', 1], ['Tuple', 'b', 0]],
      'x'
    );
    expect(r.get('converged')?.symbol).toBe('True');
    // Zero-churn contract: the normal-path record gains no new key.
    expect(r.get('timedOut')).toBeUndefined();
    expect(r.get('phase')).toBeUndefined();
  });
});

// --- Lazy handling of seeded parameter symbols -----------------------------

describe('FindFit lazy parameter handling', () => {
  test('a document value seeded onto a parameter symbol does not corrupt the fit', () => {
    // Tycho seeds parameter symbols with prior values before re-solving. The
    // operator is lazy, so these values must NOT be substituted into the model.
    ce.assign('a', 999);
    ce.assign('b', -7);
    ce.assign('c', 42);
    ce.assign('x', 3);
    const A = 2,
      B = 0.5,
      C = 1;
    const xs = [0, 0.5, 1, 1.5, 2, 2.5, 3];
    const rec = findFit(
      dataset(xs.map((x) => [x, A * Math.exp(B * x) + C])),
      ['Add', ['Multiply', 'a', ['Exp', ['Multiply', 'b', 'x']]], 'c'],
      ['List', ['Tuple', 'a', 1], ['Tuple', 'b', 1], ['Tuple', 'c', 0]],
      'x'
    );
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'a')).toBeCloseTo(A, 5);
    expect(param(rec, 'b')).toBeCloseTo(B, 5);
    expect(param(rec, 'c')).toBeCloseTo(C, 5);
  });
});

// --- Operands held by a name -----------------------------------------------

describe('CE-3112 FindRoot / FindFit operands in a variable', () => {
  const run = (source: string): Expression =>
    executeEpsil(new ComputeEngine(), source).value!;
  const ROOT = Math.SQRT2;

  test('the witness: an equation in a variable', () => {
    const written = run('findRoot(x^2 - 2, [(x, 1)])');
    const stored = run('let G = x^2 - 2\nfindRoot(G, [(x, 1)])');
    expect(converged(stored)).toBe(true);
    expect(param(stored, 'x')).toBeCloseTo(ROOT, 8);
    expect(stored.toString()).toBe(written.toString());
  });

  test.each([
    ['an equality', 'let G = x^2 == 2', 'G', '[(x, 1)]'],
    ['a system', 'let G = [x^2 - 2, y - x]', 'G', '[(x, 1), y]'],
    ['an explicit request', 'let G = x^2 - 2', 'evaluate(G)', '[(x, 1)]'],
    ['a part', 'let G = x^2 - 1', 'evaluate(G) - 1', '[(x, 1)]'],
    ['held', 'let G = Hold(x^2 == 2)', 'ReleaseHold(G)', '[(x, 1)]'],
    ['computed specs', 'let ps = [(x, 1)]', 'x^2 - 2', 'evaluate(ps)'],
    ['spread specs', 'let ps = [(x, 1)]', 'x^2 - 2', '[...ps]'],
    ['a computed name', 'let v = x', 'x^2 - 2', '[(evaluate(v), 1)]'],
  ])('%s', (_name, setup, equation, specs) => {
    const rec = run(`${setup}\nfindRoot(${equation}, ${specs})`);
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'x')).toBeCloseTo(ROOT, 8);
  });

  test('a function parameter, a lambda parameter and a local', () => {
    for (const call of [
      'function f(q) { findRoot(q, [(x, 1)]) }\nf(x^2 - 2)',
      '(q => findRoot(q, [(x, 1)]))(x^2 - 2)',
      'function f(q) { let k = q + 1; findRoot(k, [(x, 1)]) }\nf(x^2 - 3)',
    ])
      expect(param(run(call), 'x')).toBeCloseTo(ROOT, 8);
  });

  test('a bare equation that is a parameter keeps its name', () => {
    const rec = run('let x = 5\nfindRoot(x, [(x, 1)])');
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'x')).toBeCloseTo(0, 8);
  });

  test('a request runs once', () => {
    let calls = 0;
    ce.declare('Tick', {
      signature: '() -> number',
      pure: false,
      evaluate: () => ce.number(++calls),
    });
    const rec = findRoot(
      ['Subtract', 'x', ['Evaluate', ['Tick']]],
      ['List', 'x']
    );
    expect(param(rec, 'x')).toBeCloseTo(1, 8);
    expect(calls).toBe(1);
  });

  test.each(['sync', 'async'])(
    'a call that stays unevaluated keeps its prepared operands (%s)',
    async (route) => {
      let calls = 0;
      ce.declare('Tick', {
        signature: '() -> number',
        pure: false,
        evaluate: () => ce.number(++calls),
      });
      const call = ce.box([
        'FindRoot',
        ['Subtract', ['Subtract', 'x', 'k'], ['Evaluate', ['Tick']]],
        ['List', 'x'],
      ]);
      const pending =
        route === 'sync' ? call.evaluate() : await call.evaluateAsync();
      expect(pending.operator).toBe('FindRoot');
      expect(pending.has('Tick')).toBe(false);
      ce.assign('k', 4);
      expect(param(pending.evaluate(), 'x')).toBeCloseTo(5, 8);
      expect(calls).toBe(1);
    }
  );

  test('a spread takes a tuple, and refuses another value', () => {
    const fit = (vs: string) =>
      run(
        `let vs = ${vs}\nfindFit([(1, 1, 3), (2, 1, 5), (1, 2, 4)], a * x + b * t, [a, b], [...vs])`
      );
    expect(param(fit('(x, t)'), 'a')).toBeCloseTo(2, 8);
    expect(fit('3').toString()).toContain('incompatible-type');
  });

  test('options in a variable', () => {
    const rec = run(
      'let o = {global: {x: [0, 2]}}\nfindRoot(x^2 - 2, [(x, 1)], o)'
    );
    expect(param(rec, 'x')).toBeCloseTo(ROOT, 8);
  });

  test.each([
    ['let M = a * x + b', 'M, [(a, 1), b], [x]'],
    ['let M = a * x + b', 'evaluate(M), [(a, 1), b], [x]'],
    ['let ps = [(a, 1), b]', 'a * x + b, evaluate(ps), [x]'],
    ['let vs = [x]', 'a * x + b, [(a, 1), b], evaluate(vs)'],
  ])('FindFit: %s; %s', (setup, operands) => {
    const rec = run(`${setup}\nfindFit([1, 3, 5], ${operands})`);
    expect(param(rec, 'a')).toBeCloseTo(2, 8);
    expect(param(rec, 'b')).toBeCloseTo(-1, 8);
  });

  test('the asynchronous route gives the same point', async () => {
    ce.assign('G', ce.box(['Subtract', ['Square', 'x'], 2]));
    ce.assign('M', ce.box(['Multiply', 'a', 't']));
    const root = await ce
      .box(['FindRoot', 'G', ['List', ['Tuple', 'x', 1]]])
      .evaluateAsync();
    expect(param(root, 'x')).toBeCloseTo(ROOT, 8);
    const fit = await ce
      .box(['FindFit', ['List', 2, 4, 6], 'M', ['List', 'a'], ['List', 't']])
      .evaluateAsync();
    expect(param(fit, 'a')).toBeCloseTo(2, 8);
  });

  test('the equation reads a stored formula', () => {
    const root = run('let G = x^2 - 2\nfindRoot(G + 1, [(x, 2)])');
    expect(param(root, 'x')).toBeCloseTo(1, 8);
  });

  test('an error says which request to write', () => {
    expect(
      run('let ps = [(x, 1)]\nfindRoot(x^2 - 2, ps)').toString()
    ).toMatchInlineSnapshot(
      `"Error("unexpected-argument", "FindRoot: \`ps\` is read as a name; write \`Evaluate(ps)\` to use its value")"`
    );
    expect(
      run('findRoot(sqrt(x), [(x, -1)])').toString()
    ).toMatchInlineSnapshot(
      `"Error("unexpected-argument", "FindRoot: the equations have no finite value at the starting point")"`
    );
  });

  test('a free name that no spec binds keeps the call unevaluated', () => {
    expect(run('findRoot(x^2 - k, [(x, 1)])').operator).toBe('FindRoot');
    expect(run('findRoot(G, [(x, 1)])').operator).toBe('FindRoot');
  });
});

// --- Route parity: raw MathJSON box + LaTeX parse --------------------------

describe('FindFit / FindRoot route parity', () => {
  // The consumer uses `ce.box(<raw MathJSON>)` and `ce.parse(<latex>)`, not
  // pre-boxed canonical args. Both operators are `lazy`, so the operands arrive
  // held and unbound — the handler must canonicalize them (resolving parse
  // sugar and binding collections) before lowering.

  test('box route: tuple param specs (verbatim repro)', () => {
    const data = [
      'List',
      ...[0, 1, 2, 3, 4, 5].map((j) => ['Tuple', j, 2 * Math.exp(0.5 * j)]),
    ];
    const rec = ce
      .box([
        'FindFit',
        data,
        ['Multiply', 'a', ['Exp', ['Multiply', 'b', 'x']]],
        ['List', ['Tuple', 'a', 1], ['Tuple', 'b', 1]],
        'x',
      ])
      .evaluate();
    expect(rec.operator).toBe('Dictionary');
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'a')).toBeCloseTo(2, 5);
    expect(param(rec, 'b')).toBeCloseTo(0.5, 5);
  });

  test('box route: bare-symbol param specs', () => {
    const data = [
      'List',
      ...[0, 1, 2, 3, 4, 5].map((j) => ['Tuple', j, 2 * Math.exp(0.5 * j)]),
    ];
    const rec = ce
      .box([
        'FindFit',
        data,
        ['Multiply', 'a', ['Exp', ['Multiply', 'b', 'x']]],
        ['List', 'a', 'b'], // bare symbols → start 1, unbounded
        'x',
      ])
      .evaluate();
    expect(rec.operator).toBe('Dictionary');
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'a')).toBeCloseTo(2, 5);
    expect(param(rec, 'b')).toBeCloseTo(0.5, 5);
  });

  test('LaTeX parse route: model juxtaposition resolves (verbatim repro)', () => {
    const rec = ce
      .parse(
        '\\operatorname{FindFit}(\\lbrack(0,2),(1,3.297),(2,5.437)\\rbrack, a\\exp(b x), \\lbrack a, b\\rbrack, x)'
      )
      .evaluate();
    expect(rec.operator).toBe('Dictionary');
    expect(converged(rec)).toBe(true);
    // Data rounded to 3 decimals, so tolerance is looser than the synthetic
    // exact-recovery cases.
    expect(param(rec, 'a')).toBeCloseTo(2, 2);
    expect(param(rec, 'b')).toBeCloseTo(0.5, 2);
  });

  test('LaTeX parse route: FindRoot with a juxtaposed product', () => {
    const rec = ce
      .parse('\\operatorname{FindRoot}(2 a = 6, \\lbrack a \\rbrack)')
      .evaluate();
    expect(rec.operator).toBe('Dictionary');
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'a')).toBeCloseTo(3, 8);
  });
});

// --- LaTeX round-trip ------------------------------------------------------

describe('FindFit / FindRoot LaTeX round-trip', () => {
  test('FindFit serializes with \\operatorname and re-parses to the same head', () => {
    const expr = ce.box(['FindFit', ['List'], 'x', ['List', 'a'], 'x'], {
      canonical: false,
    });
    const latex = expr.latex;
    expect(latex).toContain('\\operatorname{FindFit}');
    const reparsed = ce.parse(latex, { canonical: false });
    expect(reparsed.operator).toBe('FindFit');
  });

  test('FindRoot serializes with \\operatorname and re-parses to the same head', () => {
    const expr = ce.box(['FindRoot', 'x', ['List', 'a']], {
      canonical: false,
    });
    const latex = expr.latex;
    expect(latex).toContain('\\operatorname{FindRoot}');
    const reparsed = ce.parse(latex, { canonical: false });
    expect(reparsed.operator).toBe('FindRoot');
  });
});

// --- Empty model / equation lists (Finding 3) ------------------------------

describe('FindFit / FindRoot empty lists', () => {
  test('empty model list is an error, not a throw', () => {
    let rec: Expression;
    expect(() => {
      rec = findFit(
        dataset([
          [1, 1],
          [2, 2],
        ]),
        ['List'],
        ['List', ['Tuple', 'a', 1]],
        'x'
      );
    }).not.toThrow();
    expect(rec!.operator).toBe('Error');
    expect(rec!.isValid).toBe(false);
  });

  test('empty equation list is an error, not a throw', () => {
    let rec: Expression;
    expect(() => {
      rec = findRoot(['List'], ['List', ['Tuple', 'x', 1]]);
    }).not.toThrow();
    expect(rec!.operator).toBe('Error');
    expect(rec!.isValid).toBe(false);
  });
});

// --- Joint form with plain-y per-model datasets (Finding 4) -----------------

describe('FindFit joint plain-y datasets', () => {
  test('per-model plain-y lists fit jointly (verbatim repro)', () => {
    // FindFit(List(List(2,4,6), List(3,12,27)), List(a·x, a·x²), (a,1), x).
    // Each sub-list is a plain-y dataset (x = 1, 2, 3). Joint least-squares
    // compromise a = 322/112 = 2.875 (matches the § 7.4 tuple-form joint fit).
    const joint = findFit(
      ce.function('List', [
        ce.box(['List', 2, 4, 6]),
        ce.box(['List', 3, 12, 27]),
      ]),
      ['List', ['Multiply', 'a', 'x'], ['Multiply', 'a', ['Power', 'x', 2]]],
      ['List', ['Tuple', 'a', 1]],
      'x'
    );
    expect(converged(joint)).toBe(true);
    expect(param(joint, 'a')).toBeCloseTo(2.875, 6);
  });

  test('two-element per-model y-lists are NOT misread as shared (x, y) rows', () => {
    // Each per-model dataset has exactly two y-values — the shape that the old
    // code silently misread as (x, y) rows of a single shared dataset. Correct
    // joint interpretation: model1 = a·x over (1,2),(2,4); model2 = a·x² over
    // (1,3),(2,12). Joint a·(Σx² + Σx⁴) = Σx·y1 + Σx²·y2 → a·22 = 61.
    const joint = findFit(
      ce.function('List', [ce.box(['List', 2, 4]), ce.box(['List', 3, 12])]),
      ['List', ['Multiply', 'a', 'x'], ['Multiply', 'a', ['Power', 'x', 2]]],
      ['List', ['Tuple', 'a', 1]],
      'x'
    );
    expect(converged(joint)).toBe(true);
    expect(param(joint, 'a')).toBeCloseTo(61 / 22, 6);
    // The old shared-dataset misread converged near 1.527; guard against it.
    expect(param(joint, 'a')).not.toBeCloseTo(1.527, 2);
  });
});

// --- Infinite start (Finding 6) --------------------------------------------

describe('FindFit / FindRoot input validation', () => {
  test('an infinite start is an error (infinities allowed only as bounds)', () => {
    const rec = findRoot(
      ['Subtract', 'a', 3],
      ['List', ['Tuple', 'a', 'PositiveInfinity']]
    );
    expect(rec.operator).toBe('Error');
    expect(rec.isValid).toBe(false);
  });
});

// --- The `global` option (Tycho row 404) -----------------------------------

describe('FindFit global option (Tycho row 404)', () => {
  // `FindFit` runs Levenberg–Marquardt from one start and returns the local
  // minimum of that start. For a periodic model on a few points the sum of
  // squared residuals has many local minima. The optional fifth argument,
  // `{global: {b: [lo, hi]}}`, searches the named parameter over the range for
  // the lowest residual: a separable scan when the model is linear in the
  // other parameters, a multi-start otherwise. The reference values below are
  // the ones Tycho measured for its repro
  // (`scripts/repros/2026-10-20-ce404-findfit-global-minimum-repro.mts`): the
  // five points of the Desmos graph `neyret/5hn1azxfc8` and the model
  // `a cos(bx + c) + dx + e`, where `e` is Euler's number.

  const X = [1, 3.22, 5.27, 10.49, 7.12];
  const Y_SAVED = [4.3, 1.18, 0.01, 1.48, 3.44];
  const Y_MOVED = [4.3, 1.18, 2.0, 1.48, 3.44];
  const MODEL = [
    'Add',
    ['Multiply', 'a', ['Cos', ['Add', ['Multiply', 'b', 'x'], 'c']]],
    ['Multiply', 'd', 'x'],
    'ExponentialE',
  ];
  const PARAMS = ['List', 'a', 'b', 'c', 'd'];
  const GLOBAL_B = { dict: { global: { dict: { b: [0.1, 6] } } } };

  /** Sum of squared residuals of the fitted record on the points (X, ys). */
  const rss = (rec: Expression, ys: number[]): number => {
    const a = param(rec, 'a');
    const b = param(rec, 'b');
    const c = param(rec, 'c');
    const d = param(rec, 'd');
    return X.reduce(
      (s, x, i) =>
        s + (ys[i] - (a * Math.cos(b * x + c) + d * x + Math.E)) ** 2,
      0
    );
  };

  /** `FindFit` over the Tycho points through the box route (the route the
   * repro takes), with an optional fifth argument. */
  const fitTycho = (ys: number[], params: any, options?: any) =>
    ce
      .box([
        'FindFit',
        ['List', ...X.map((x, i) => ['Tuple', x, ys[i]])],
        MODEL,
        params,
        ['List', 'x'],
        ...(options === undefined ? [] : [options]),
      ] as any)
      .evaluate();

  test('the saved data with b searched over (0.1, 6) reach the period-2.9 fit', () => {
    // The model is not linear in `c`, so this is the multi-start strategy.
    const rec = fitTycho(Y_SAVED, PARAMS, GLOBAL_B);
    expect(rec.operator).toBe('Dictionary');
    expect(converged(rec)).toBe(true);
    expect(rss(rec, Y_SAVED)).toBeLessThanOrEqual(0.006);
    expect(param(rec, 'b')).toBeGreaterThanOrEqual(0.1);
    expect(param(rec, 'b')).toBeLessThanOrEqual(6);
    expect((2 * Math.PI) / Math.abs(param(rec, 'b'))).toBeCloseTo(2.898, 2);
  });

  test('the moved data (y3 = 2.0) reach the period-1.06 fit near the top of the range', () => {
    const rec = fitTycho(Y_MOVED, PARAMS, GLOBAL_B);
    expect(rss(rec, Y_MOVED)).toBeLessThanOrEqual(1e-4);
    expect((2 * Math.PI) / Math.abs(param(rec, 'b'))).toBeCloseTo(1.061, 2);
  });

  test('without the option the default start still gives the period-8 local fit', () => {
    const rec = fitTycho(Y_SAVED, PARAMS);
    const r = rss(rec, Y_SAVED);
    expect(r).toBeGreaterThanOrEqual(0.357);
    expect(r).toBeLessThanOrEqual(0.359);
  });

  test('without the option a start at the saved fit stays there', () => {
    const rec = fitTycho(Y_SAVED, [
      'List',
      ['Tuple', 'a', -2.141845586319585],
      ['Tuple', 'b', -2.1683006936000204],
      ['Tuple', 'c', 5.8549276567493695],
      ['Tuple', 'd', -0.19700948169491872],
    ]);
    expect(rss(rec, Y_SAVED)).toBeLessThanOrEqual(0.006);
  });

  test('an empty global dictionary is the plain local fit', () => {
    const rec = fitTycho(Y_SAVED, PARAMS, { dict: { global: { dict: {} } } });
    const r = rss(rec, Y_SAVED);
    expect(r).toBeGreaterThanOrEqual(0.357);
    expect(r).toBeLessThanOrEqual(0.359);
  });

  test('two searched parameters (b and c) make the model separable and reach the same fit', () => {
    // With `b` and `c` fixed at a grid point the model is linear in `a` and
    // `d`, so each grid point is one linear least-squares solve.
    const rec = fitTycho(Y_SAVED, PARAMS, {
      dict: { global: { dict: { b: [0.1, 6], c: [0, 6.3] } } },
    });
    expect(converged(rec)).toBe(true);
    expect(rss(rec, Y_SAVED)).toBeLessThanOrEqual(0.006);
    expect(param(rec, 'c')).toBeGreaterThanOrEqual(0);
    expect(param(rec, 'c')).toBeLessThanOrEqual(6.3);
  });

  test('the range is intersected with the parameter box constraint', () => {
    // `b` is bounded to [2, 3] by its spec, so the search range (0.1, 6)
    // shrinks to [2, 3]; the answer lies there.
    const rec = fitTycho(
      Y_SAVED,
      ['List', 'a', ['Tuple', 'b', 1, 2, 3], 'c', 'd'],
      GLOBAL_B
    );
    expect(param(rec, 'b')).toBeGreaterThanOrEqual(2);
    expect(param(rec, 'b')).toBeLessThanOrEqual(3);
    expect(rss(rec, Y_SAVED)).toBeLessThanOrEqual(0.006);
  });

  test('separable scan: a cos(bx) is recovered where the local fit from the default start fails', () => {
    const xs = Array.from({ length: 31 }, (_, i) => i * 0.2);
    const data = dataset(xs.map((x) => [x, 2 * Math.cos(5 * x)]));
    const model = ['Multiply', 'a', ['Cos', ['Multiply', 'b', 'x']]];
    const local = findFit(data, model, ['List', 'a', 'b'], 'x');
    expect(residualNorm(local)).toBeGreaterThan(1);
    const rec = ce
      .function('FindFit', [
        data,
        ce.box(model),
        ce.box(['List', 'a', 'b']),
        ce.symbol('x'),
        ce.box({ dict: { global: { dict: { b: [0.5, 8] } } } } as any),
      ])
      .evaluate();
    expect(converged(rec)).toBe(true);
    expect(param(rec, 'a')).toBeCloseTo(2, 6);
    expect(param(rec, 'b')).toBeCloseTo(5, 6);
    expect(residualNorm(rec)).toBeLessThan(1e-6);
  });

  test('a step function of a parameter is not treated as linear in it', () => {
    // The derivative of `Floor(a)` is zero, so a derivative test alone would
    // call the model linear in `a` and solve `a = 0`. The multi-start keeps
    // the start `a = 2.1` and reaches the exact fit `b = 0`.
    const rec = ce
      .box([
        'FindFit',
        ['List', ['Tuple', 1, 2]],
        ['Add', ['Floor', 'a'], 'b'],
        ['List', ['Tuple', 'a', 2.1], 'b'],
        ['List', 'x'],
        { dict: { global: { dict: { b: [0, 0.1] } } } },
      ] as any)
      .evaluate();
    expect(residualNorm(rec)).toBeLessThan(1e-9);
    expect(param(rec, 'a')).toBeCloseTo(2.1, 9);
    expect(param(rec, 'b')).toBeCloseTo(0, 9);
  });

  test('a bounded linear parameter is solved with its bound active at each grid point', () => {
    // Joint fit of three models sharing `a >= 0`, `b` (searched) and `c`.
    // Clamping an unconstrained least-squares solution ranks the grid wrongly
    // here and keeps `b = -0.9` (sum of squares 0.585); the constrained
    // solution finds `b = 0.9` (0.5525).
    const rec = ce
      .box([
        'FindFit',
        [
          'List',
          ['List', ['Tuple', 1, -1]],
          ['List', ['Tuple', 1, 0]],
          ['List', ['Tuple', 1, 0]],
        ],
        [
          'List',
          ['Add', 'a', ['Multiply', 'b', 'c']],
          ['Add', 'a', 'c'],
          ['Multiply', 0.1, ['Subtract', 'b', 0.9]],
        ],
        ['List', ['Tuple', 'a', 1, 0, 'PositiveInfinity'], 'b', 'c'],
        ['List', 'x'],
        { dict: { global: { dict: { b: [-0.9, 0.9] } } } },
      ] as any)
      .evaluate();
    expect(param(rec, 'a')).toBeGreaterThanOrEqual(0);
    expect(param(rec, 'b')).toBeCloseTo(0.9, 6);
    expect(residualNorm(rec) ** 2).toBeLessThan(0.553);
  });

  test('a global fit record has the usual keys and iterations is the total over the runs', () => {
    const rec = fitTycho(Y_SAVED, PARAMS, GLOBAL_B);
    expect(rec.keys.sort()).toEqual(
      [
        'converged',
        'iterations',
        'parameters',
        'residualNorm',
        'standardErrors',
        'covariance',
        'rSquared',
      ].sort()
    );
    // A multi-start over 24 starts spends more iterations than one run.
    expect(iterations(rec)).toBeGreaterThan(50);
    expect(rec.get('timedOut')).toBeUndefined();
  });

  describe('malformed options are errors, never a silent local fit', () => {
    const cases: [string, any][] = [
      ['options that are not a dictionary', 3],
      ['an unknown option key', { dict: { glob: { dict: { b: [0.1, 6] } } } }],
      [
        'a name that is not a parameter',
        { dict: { global: { dict: { z: [0.1, 6] } } } },
      ],
      [
        'a range with lo >= hi',
        { dict: { global: { dict: { b: [6, 0.1] } } } },
      ],
      [
        // A third element is the grid step (`[lo, hi, step]`); a fourth is
        // not accepted.
        'a range with more than three elements',
        { dict: { global: { dict: { b: [0.1, 3, 0.5, 6] } } } },
      ],
      [
        'a range outside the parameter bounds',
        { dict: { global: { dict: { b: [10, 20] } } } },
      ],
      [
        'three searched parameters',
        { dict: { global: { dict: { a: [0, 1], b: [0, 1], c: [0, 1] } } } },
      ],
      ['a global value that is not a dictionary', { dict: { global: 5 } }],
    ];
    for (const [label, options] of cases)
      test(label, () => {
        const rec = fitTycho(
          Y_SAVED,
          ['List', 'a', ['Tuple', 'b', 1, 2, 3], 'c', 'd'],
          options
        );
        expect(rec.operator).toBe('Error');
        expect(rec.op1.string ?? rec.op1.symbol).toBe('unexpected-argument');
      });
  });

  test('a deadline during the search returns the best point so far with timedOut: True', () => {
    // The interpreted per-row path makes each residual pass slow enough that a
    // short budget expires during the scan or a refinement. The record keeps
    // the usual shape with `timedOut: True` and finite parameter values.
    (ce as any).jit = 'off';
    const xs = Array.from({ length: 300 }, (_, i) => i * 0.02);
    const data = dataset(xs.map((x) => [x, 2 * Math.cos(5 * x) + 0.1 * x]));
    const model = ce.box([
      'Add',
      ['Multiply', 'a', ['Cos', ['Add', ['Multiply', 'b', 'x'], 'c']]],
      ['Multiply', 'd', 'x'],
    ]);
    const params = ce.box(['List', 'a', 'b', 'c', 'd']);
    const options = ce.box({
      dict: { global: { dict: { b: [0.5, 8] } } },
    } as any);
    const fit = (ms: number) =>
      ce.withTimeLimit({ ms, label: 'test:global-fit-budget' }, () =>
        ce
          .function('FindFit', [data, model, params, ce.symbol('x'), options])
          .evaluate()
      );
    // As in the solve-phase deadline test: raise the budget until setup fits
    // in it; the first such budget is still far too short for 24 LM runs.
    let r = fit(100);
    for (const ms of [400, 1600]) {
      if (r.get('phase')?.string !== 'setup') break;
      r = fit(ms);
    }
    expect(r.operator).toBe('Dictionary');
    expect(r.get('timedOut')?.symbol).toBe('True');
    expect(r.get('phase')?.string).toBe('solve');
    expect(converged(r)).toBe(false);
    for (const name of ['a', 'b', 'c', 'd'])
      expect(Number.isFinite(param(r, name))).toBe(true);
  });
});

describe('FindFit standard errors, covariance and rSquared (CE-2370)', () => {
  const standardError = (rec: Expression, name: string): number =>
    Number(rec.get('standardErrors')?.get(name)?.re);
  const covariance = (rec: Expression): number[][] =>
    rec.get('covariance')!.ops!.map((row) => row.ops!.map((x) => Number(x.re)));
  const rSquared = (rec: Expression): number => Number(rec.get('rSquared')?.re);

  test('a line: the textbook standard errors of the slope and the intercept', () => {
    const xs = [1, 2, 3, 4, 5];
    const ys = [2.1, 3.9, 6.2, 7.8, 10.1];
    const r = findFit(
      dataset(xs.map((x, i) => [x, ys[i]])),
      ['Add', ['Multiply', 'a', 'x'], 'b'],
      ['List', 'a', 'b'],
      ['List', 'x']
    );
    const n = xs.length;
    const mx = xs.reduce((s, x) => s + x, 0) / n;
    const my = ys.reduce((s, y) => s + y, 0) / n;
    const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
    const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / sxx;
    const intercept = my - slope * mx;
    const rss = xs.reduce(
      (s, x, i) => s + (ys[i] - intercept - slope * x) ** 2,
      0
    );
    const sst = ys.reduce((s, y) => s + (y - my) ** 2, 0);
    const s2 = rss / (n - 2);
    expect(standardError(r, 'a')).toBeCloseTo(Math.sqrt(s2 / sxx), 9);
    expect(standardError(r, 'a')).toBeCloseTo(0.0597, 4);
    expect(standardError(r, 'b')).toBeCloseTo(
      Math.sqrt(s2 * (1 / n + mx ** 2 / sxx)),
      9
    );
    const c = covariance(r);
    expect(c[0][1]).toBe(c[1][0]);
    expect(c[0][1]).toBeCloseTo((-s2 * mx) / sxx, 9);
    expect(c[0][0]).toBeCloseTo(standardError(r, 'a') ** 2, 12);
    expect(c[1][1]).toBeCloseTo(standardError(r, 'b') ** 2, 12);
    expect(rSquared(r)).toBeCloseTo(1 - rss / sst, 9);
  });

  test('an exponential decay: s² (JᵀJ)⁻¹ at the fitted point', () => {
    const xs = [0, 0.5, 1, 1.5, 2, 2.5, 3, 4];
    const ys = [5.1, 3.8, 3.1, 2.3, 1.9, 1.4, 1.1, 0.7];
    const r = findFit(
      dataset(xs.map((x, i) => [x, ys[i]])),
      ['Multiply', 'A', ['Exp', ['Negate', ['Multiply', 'k', 'x']]]],
      ['List', ['Tuple', 'A', 5], ['Tuple', 'k', 0.5]],
      ['List', 'x']
    );
    expect(converged(r)).toBe(true);
    // The definition, from the fitted parameters: the Jacobian columns are
    // ∂/∂A = e^(−kx) and ∂/∂k = −A x e^(−kx).
    const A = param(r, 'A');
    const k = param(r, 'k');
    const n = xs.length;
    let jaa = 0;
    let jak = 0;
    let jkk = 0;
    let rss = 0;
    for (let i = 0; i < n; i++) {
      const e = Math.exp(-k * xs[i]);
      const dA = e;
      const dk = -A * xs[i] * e;
      jaa += dA * dA;
      jak += dA * dk;
      jkk += dk * dk;
      rss += (A * e - ys[i]) ** 2;
    }
    const det = jaa * jkk - jak * jak;
    const s2 = rss / (n - 2);
    const c = covariance(r);
    expect(c[0][0]).toBeCloseTo((s2 * jkk) / det, 8);
    expect(c[1][1]).toBeCloseTo((s2 * jaa) / det, 8);
    expect(c[0][1]).toBeCloseTo((-s2 * jak) / det, 8);
    expect(c[0][1]).toBe(c[1][0]);
    expect(standardError(r, 'k')).toBe(Math.sqrt(c[1][1]));
    const my = ys.reduce((s, y) => s + y, 0) / n;
    const sst = ys.reduce((s, y) => s + (y - my) ** 2, 0);
    expect(rSquared(r)).toBeCloseTo(1 - rss / sst, 9);
  });

  test('as many points as parameters: no standard error or covariance', () => {
    const r = findFit(
      dataset([
        [1, 2],
        [2, 5],
      ]),
      ['Add', ['Multiply', 'a', 'x'], 'b'],
      ['List', 'a', 'b'],
      ['List', 'x']
    );
    expect(converged(r)).toBe(true);
    expect(standardError(r, 'a')).toBeNaN();
    expect(standardError(r, 'b')).toBeNaN();
    expect(covariance(r).flat().every(Number.isNaN)).toBe(true);
    // The fit is exact, so rSquared is 1.
    expect(rSquared(r)).toBeCloseTo(1, 9);
  });

  test('equal targets whose float mean differs from them: rSquared is NaN', () => {
    // The float mean of [0.1, 0.1, 0.1] is not 0.1, so Σ(y − ȳ)² computed
    // from it is not zero.
    const r = findFit(
      dataset([
        [1, 0.1],
        [2, 0.1],
        [3, 0.1],
      ]),
      ['Add', ['Multiply', 'a', 'x'], 'b'],
      ['List', 'a', 'b'],
      ['List', 'x']
    );
    expect(converged(r)).toBe(true);
    expect(param(r, 'b')).toBeCloseTo(0.1, 9);
    expect(rSquared(r)).toBeNaN();
  });

  test('a global search gives the same statistics on the sync and async routes', async () => {
    // The async route computes the statistics Jacobian with row steps
    const xs = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5];
    const ys = xs.map((x, i) => 2 * Math.sin(1.7 * x) + 0.05 * ((i % 3) - 1));
    const fit = ce.function('FindFit', [
      dataset(xs.map((x, i) => [x, ys[i]])),
      ce.box(['Multiply', 'a', ['Sin', ['Multiply', 'b', 'x']]]),
      ce.box(['List', 'a', 'b']),
      ce.box(['List', 'x']),
      ce.box({ dict: { global: { dict: { b: [0.5, 3] } } } } as any),
    ]);
    const sync = fit.evaluate();
    const async_ = await fit.evaluateAsync();
    expect(converged(sync)).toBe(true);
    for (const name of ['a', 'b']) {
      expect(Number.isFinite(standardError(sync, name))).toBe(true);
      expect(standardError(async_, name)).toBeCloseTo(
        standardError(sync, name),
        12
      );
    }
    expect(rSquared(sync)).toBeGreaterThan(0.99);
    expect(rSquared(async_)).toBeCloseTo(rSquared(sync), 12);
  });
});
