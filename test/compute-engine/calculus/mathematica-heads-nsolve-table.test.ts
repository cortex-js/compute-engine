import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

/**
 * Two Mathematica-style forms (user decision 2026-10-17):
 *  - `NSolve(eq, x)`: the `N` of each solution of `Solve`;
 *  - the `{i, n}` iterator spec of `Table` (`i` from 1 to `n`).
 *
 * `NSolve` and `Table` are lazy operators, so each is probed on the box,
 * parse, `ce.function` and Epsil routes.
 */
const ce = new ComputeEngine();

function evalLatex(latex: string): string {
  return ce.parse(latex).evaluate().toString();
}

function epsil(source: string): string {
  const engine = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(engine, source);
  expect(diagnostics).toEqual([]);
  return value.toString();
}

/** The real parts of the elements of a list result, as machine numbers. */
function reals(expr: ReturnType<typeof ce.box>): number[] {
  return (expr.ops ?? []).map((op) => op.re);
}

describe('NSolve', () => {
  test('box route: the float roots of x^2 = 2', () => {
    const r = ce.box(['NSolve', ['Equal', ['Power', 'x', 2], 2], 'x']);
    expect(r.operator).toBe('NSolve');
    const v = r.evaluate();
    expect(v.operator).toBe('List');
    const roots = reals(v).sort((a, b) => a - b);
    expect(roots[0]).toBeCloseTo(-Math.SQRT2, 14);
    expect(roots[1]).toBeCloseTo(Math.SQRT2, 14);
    // Every root is a float, not the exact `√2`.
    expect(v.ops!.every((op) => op.isExact === false)).toBe(true);
  });

  test('parse route: \\operatorname{NSolve} and \\mathrm{NSolve}', () => {
    for (const latex of [
      '\\operatorname{NSolve}(x^2=2, x)',
      '\\mathrm{NSolve}(x^2=2, x)',
    ]) {
      const roots = reals(ce.parse(latex).evaluate()).sort((a, b) => a - b);
      expect(roots[0]).toBeCloseTo(-Math.SQRT2, 14);
      expect(roots[1]).toBeCloseTo(Math.SQRT2, 14);
    }
  });

  test('LaTeX round trip', () => {
    const e = ce.box(['NSolve', ['Equal', ['Power', 'x', 2], 2], 'x']);
    expect(ce.parse(e.latex).json).toEqual([
      'NSolve',
      ['Equal', ['Power', 'x', 2], 2],
      'x',
    ]);
  });

  test('ce.function route (pre-boxed operands)', () => {
    const eq = ce.box(['Equal', ['Power', 'x', 2], 2], { form: 'raw' });
    const roots = reals(
      ce.function('NSolve', [eq, ce.symbol('x')]).evaluate()
    ).sort((a, b) => a - b);
    expect(roots[1]).toBeCloseTo(Math.SQRT2, 14);
  });

  test('Epsil route: `nSolve`', () => {
    expect(epsil('nSolve(x^2 = 4, x)')).toBe(epsil('solve(x^2 = 4, x)'));
    const engine = new ComputeEngine();
    const { value } = executeEpsil(engine, 'nSolve(x^2 = 2, x)');
    expect(reals(value).sort((a, b) => a - b)[1]).toBeCloseTo(Math.SQRT2, 14);
  });

  test('complex roots are complex floats', () => {
    // x³ = 2: the real cube root and two complex roots.
    const v = ce
      .box(['NSolve', ['Equal', ['Power', 'x', 3], 2], 'x'])
      .evaluate();
    expect(v.nops).toBe(3);
    const cbrt2 = Math.cbrt(2);
    const values = v.ops!.map((op) => [op.re, op.im]);
    // Each root, cubed, is 2.
    for (const [re, im] of values) {
      // (re + i·im)³ = re³ − 3·re·im² + i(3·re²·im − im³)
      expect(re ** 3 - 3 * re * im * im).toBeCloseTo(2, 12);
      expect(3 * re * re * im - im ** 3).toBeCloseTo(0, 12);
    }
    expect(
      values.some(([re, im]) => Math.abs(re - cbrt2) < 1e-12 && im === 0)
    ).toBe(true);
  });

  test('a function supplies its own unknown, as in Solve', () => {
    const roots = reals(
      ce.box([
        'NSolve',
        ['Function', ['Subtract', ['Power', 'x', 2], 2], 'x'],
      ]).evaluate()
    ).sort((a, b) => a - b);
    expect(roots[1]).toBeCloseTo(Math.SQRT2, 14);
  });

  test('a system of equations', () => {
    expect(
      ce
        .box([
          'NSolve',
          [
            'List',
            ['Equal', ['Add', 'x', 'y'], 3],
            ['Equal', ['Subtract', 'x', 'y'], 1],
          ],
          ['List', 'x', 'y'],
        ])
        .evaluate()
        .toString()
    ).toBe('[(2, 1)]');
  });

  test('domain specs are those of Solve', () => {
    const v = ce
      .box([
        'NSolve',
        ['Equal', ['Power', 'x', 2], 2],
        ['Element', 'x', ['Interval', 0, 10]],
      ])
      .evaluate();
    expect(v.nops).toBe(1);
    expect(v.ops![0].re).toBeCloseTo(Math.SQRT2, 14);
    // The Mathematica-style trailing domain.
    expect(
      ce
        .box(['NSolve', ['Equal', ['Power', 'x', 2], 4], 'x', 'Integers'])
        .evaluate()
        .toString()
    ).toBe('[2,-2]');
  });

  test('stays unevaluated when Solve does', () => {
    // `cos x = x` has no closed form, and `Solve` stays unevaluated.
    // `NSolve` does not fall back to `FindRoot`, which finds only the one
    // root near its start value.
    const e = ce.box(['NSolve', ['Subtract', ['Cos', 'x'], 'x'], 'x']);
    const v = e.evaluate();
    expect(v.operator).toBe('NSolve');
  });

  test('an invalid equation keeps its error, as in Solve', () => {
    const v = ce.box(['NSolve', ['Range', 1, 3], 'x']).evaluate();
    expect(v.isValid).toBe(false);
    expect(v.toString()).toBe(
      ce
        .box(['Solve', ['Range', 1, 3], 'x'])
        .evaluate()
        .toString()
    );
  });
});

describe('Table with the `(i, n)` iterator spec', () => {
  const table = (...ops: any[]) =>
    ce
      .box(['Table', ...ops] as any)
      .evaluate()
      .toString();

  test('box route: Tuple and Pair spellings', () => {
    expect(table(['Power', 'i', 2], ['Tuple', 'i', 4])).toBe('[1,4,9,16]');
    expect(table(['Power', 'i', 2], ['Pair', 'i', 4])).toBe('[1,4,9,16]');
    // Same value as the `(i, 1, n)` spelling.
    expect(table(['Power', 'i', 2], ['Tuple', 'i', 4])).toBe(
      table(['Power', 'i', 2], ['Tuple', 'i', 1, 4])
    );
  });

  test('parse route: `(i, n)`', () => {
    expect(evalLatex('\\operatorname{Table}(i^2, (i, 3))')).toBe('[1,4,9]');
  });

  test('parse route: the paren spelling of the longer specs', () => {
    // The parenthesized spec parses as a `Delimiter`, which is held by the
    // lazy `Table` and read as a tuple spec.
    expect(evalLatex('\\operatorname{Table}(i^2, (i, 2, 4))')).toBe('[4,9,16]');
    expect(evalLatex('\\operatorname{Table}(i, (i, 0, 10, 5))')).toBe(
      '[0,5,10]'
    );
  });

  test('nested specs, mixed spellings', () => {
    expect(
      table(['Multiply', 'i', 'j'], ['Pair', 'i', 2], ['Tuple', 'j', 3])
    ).toBe('[[1,2,3],[2,4,6]]');
    expect(
      evalLatex('\\operatorname{Table}(i j, (i, 2), (j, 1, 3))')
    ).toBe('[[1,2,3],[2,4,6]]');
  });

  test('a symbolic count stays symbolic, as `(i, 1, n)` does', () => {
    const e = ce.box(['Table', ['Power', 'i', 2], ['Tuple', 'i', 'n']] as any);
    expect(e.operator).toBe('Tabulate');
    expect(
      e.isSame(
        ce.box(['Table', ['Power', 'i', 2], ['Tuple', 'i', 1, 'n']] as any)
      )
    ).toBe(true);
  });

  test('ce.function route (pre-boxed operands)', () => {
    const body = ce.box(['Power', 'k', 2], { form: 'raw' });
    const spec = ce.box(['Tuple', 'k', 5], { form: 'raw' });
    expect(ce.function('Table', [body, spec]).evaluate().toString()).toBe(
      '[1,4,9,16,25]'
    );
  });

  test('Epsil route: `Table(k^2, (k, 5))` and `k in 1..5`', () => {
    expect(epsil('Table(k^2, (k, 5))')).toBe('[1,4,9,16,25]');
    expect(epsil('Table(k^2, k in 1..5)')).toBe('[1,4,9,16,25]');
  });
});
