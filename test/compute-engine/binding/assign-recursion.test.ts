import { ComputeEngine } from '../../../src/compute-engine';

//
// Regression: `Assign(f, Function(body-referencing-f, params…))` must tie the
// recursion knot. The Assign canonicalization pre-declares the target symbol
// as a function-typed symbol before canonicalizing the body, so a
// self-reference in the body resolves to `f` rather than to an unbound/stale
// binding (which used to make the recursion unfold exactly once and stall).
//

describe('Assign + Function recursion knot-tying', () => {
  test('self-referential Assign+Function evaluates fully (factorial)', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Assign',
      'fact',
      [
        'Function',
        [
          'If',
          ['LessEqual', 'n', 1],
          1,
          ['Multiply', 'n', ['fact', ['Subtract', 'n', 1]]],
        ],
        'n',
      ],
    ]).evaluate();

    expect(ce.box(['fact', 10]).evaluate().json).toEqual(3628800);
  });

  test('plain (non-recursive) Assign+Function still works', () => {
    const ce = new ComputeEngine();
    ce.box(['Assign', 'g', ['Function', ['Add', 'x', 1], 'x']]).evaluate();
    expect(ce.box(['g', 5]).evaluate().json).toEqual(6);
  });

  test('a function symbol can be reassigned to a different function', () => {
    const ce = new ComputeEngine();
    ce.box(['Assign', 'h', ['Function', ['Add', 'n', 1], 'n']]).evaluate();
    expect(ce.box(['h', 3]).evaluate().json).toEqual(4);

    ce.box(['Assign', 'h', ['Function', ['Add', 'n', 100], 'n']]).evaluate();
    expect(ce.box(['h', 3]).evaluate().json).toEqual(103);
  });

  test('a second Assign can reference an already-defined function', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Assign',
      'double',
      ['Function', ['Multiply', 2, 'x'], 'x'],
    ]).evaluate();
    ce.box([
      'Assign',
      'quad',
      ['Function', ['double', ['double', 'x']], 'x'],
    ]).evaluate();

    expect(ce.box(['quad', 3]).evaluate().json).toEqual(12);
  });

  // Regression pin for the 2026-07-19 symbolic-argument recursion blowup.
  // Two compounding causes (contrary to this comment's original `addN`
  // attribution):
  // (1) the D2 numericize tail of `Add`/`Multiply`'s evaluate gated on the
  //     *dynamic-scope* `unknowns`, so inside the application the bound
  //     parameter `z` counted as known and every nested `Add` fired a
  //     full-subtree `N()` walk that could make no progress — ~×7.5 work per
  //     level (depth 5 ≈ 300 ms, depth 8+ ≫ 60 s). Gate is now the lexical
  //     `isConstant` (arithmetic.ts, D2 comments).
  // (2) non-lazy handlers (`Power`, `Sqrt`, `Divide`, …) re-evaluated
  //     operands the driver had already evaluated — a ×2-per-level re-walk.
  //     They now trust their pre-evaluated operands (only `lazy` operators'
  //     handlers own operand evaluation).
  // Unwinding was then linear: depth 40 ≈ 30 ms (was: timeout at depth 8).
  //
  // Since 2026-08-22 a recursive definition is NOT unrolled over an argument
  // containing a free symbol at all (`SymbolicRecursion`, `function-utils.ts`):
  // the application stays as written. Since CE-2062 the descent reaches the
  // base case `z` first, whose value holds the free symbol, and then the
  // outermost application declines. (The two fixes above still
  // govern the numeric route, which `quad(3)` above exercises.)
  test('literal-depth recursion over a symbolic argument stays as written', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Assign',
      'Q',
      [
        'Function',
        [
          'If',
          ['LessEqual', 'n', 0],
          'z',
          ['Add', ['Power', ['Q', ['Subtract', 'n', 1], 'z'], 2], 0.3],
        ],
        'n',
        'z',
      ],
    ]).evaluate();
    const t0 = performance.now();
    const r = ce.box(['Q', 40, 'z']).evaluate();
    expect(r.json).toEqual(['Q', 40, 'z']);
    // The time depends on the load of the machine, so the limit is asserted
    // only in a `CE_PERF=1` run. The value above does not depend on time.
    if (process.env.CE_PERF === '1')
      expect(performance.now() - t0).toBeLessThan(2000);
  });
});
