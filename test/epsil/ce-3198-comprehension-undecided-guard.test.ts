import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';
import { epsilDiagnosticMessage } from '../../src/epsil/diagnostic-message';

//
// CE-3198: the `if` of a comprehension that is neither true nor false for an
// element gives the `undecided-predicate` warning that `filter` gives, with
// the operator `Comprehension`. With `k > 0` for the element `y` with no
// value, the comprehension stays unevaluated. With `q(k) != 5` and `q` that
// has no definition, a call can have an effect, so the walk is not repeated
// and the element is left out. A guard that is `true` or `false` gives no
// warning.
//

type Run = { value: string; warnings: unknown[]; ranges: unknown[] };

function summary(r: ReturnType<typeof executeEpsil>): Run {
  const warnings = r.diagnostics.filter(
    (d) => Array.isArray(d.message) && d.message[0] === 'undecided-predicate'
  );
  return {
    value: r.value.toString(),
    warnings: warnings.map((d) => d.message),
    ranges: warnings.map((d) => d.range),
  };
}

function run(
  source: string,
  mode?: 'interpret' | 'compile'
): Run & { diagnostics: number } {
  const r = executeEpsil(new ComputeEngine(), source, { mode });
  return { ...summary(r), diagnostics: r.diagnostics.length };
}

describe('CE-3198: undecided guard of a comprehension', () => {
  test('a call of a function with no definition', () => {
    const r = run('[k for k in 1..3 if q(k) != 5]');
    expect(r.value).toBe('[]');
    expect(r.warnings).toEqual([
      ['undecided-predicate', 'Comprehension', '1', 'q(1) != 5', '2'],
    ]);
    expect(r.ranges).toEqual([[0, 30]]);
  });

  test('a name with no value: the comprehension stays unevaluated', () => {
    const r = run('[k for k in [y, 1, w, 2] if k > 0]');
    expect(r.value).toBe('Comprehension(k, Element(k, [y,1,w,2], 0 < k))');
    // The walk ends at `y`: `w` is not read.
    expect(r.warnings).toEqual([
      ['undecided-predicate', 'Comprehension', 'y', '0 < y', '0'],
    ]);
  });

  test('a guard of a later clause', () => {
    const r = run('[(a, b) for a in 1..2, b in [y, 3] if a < b]');
    expect(r.value).toMatch(/^Comprehension/);
    expect(r.warnings).toEqual([
      ['undecided-predicate', 'Comprehension', 'y', '1 < y', '0'],
    ]);
  });

  test('a guard that is not a boolean', () => {
    const r = run('[k for k in 1..3 if k + 1]');
    expect(r.value).toBe('[]');
    expect(r.warnings).toEqual([
      ['undecided-predicate', 'Comprehension', '1', '2', '2'],
    ]);
  });

  test('the warning is at the statement that reads the list', () => {
    const r = run('let xs = [k for k in [y, 1] if k > 0]\ncount(xs)');
    expect(r.value).toMatch(/^Count/);
    expect(r.warnings).toEqual([
      ['undecided-predicate', 'Comprehension', 'y', '0 < y', '0'],
    ]);
    expect(r.ranges).toEqual([[38, 47]]);
  });

  test('a guard that decides gives no warning', () => {
    expect(run('[k for k in 1..3 if k > 1]')).toEqual({
      value: '[2,3]',
      warnings: [],
      ranges: [],
      diagnostics: 0,
    });
    expect(run('[k for k in 1..3 if isTrue(q(k) != 5)]')).toEqual({
      value: '[]',
      warnings: [],
      ranges: [],
      diagnostics: 0,
    });
  });

  test('the compile mode gives the same value and warning', () => {
    const r = run('[k for k in [y, 1, w, 2] if k > 0]', 'compile');
    expect(r.value).toBe('Comprehension(k, Element(k, [y,1,w,2], 0 < k))');
    // The walk ends at `y`: `w` is not read.
    expect(r.warnings).toEqual([
      ['undecided-predicate', 'Comprehension', 'y', '0 < y', '0'],
    ]);
  });

  test('the asynchronous route gives the same warning', async () => {
    const r = summary(
      await executeEpsilAsync(
        new ComputeEngine(),
        '[k for k in 1..3 if q(k) != 5]'
      )
    );
    expect(r.value).toBe('[]');
    expect(r.warnings).toEqual([
      ['undecided-predicate', 'Comprehension', '1', 'q(1) != 5', '2'],
    ]);
  });

  test('the message', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      '[k for k in 1..3 if q(k) != 5]'
    );
    expect(epsilDiagnosticMessage(r.diagnostics[0])).toBe(
      'The `if` test of a comprehension is neither true nor false for the element `1` (and for 2 other elements): it gives `q(1) != 5`, so the comprehension stays unevaluated (or the element is not in the list). Write `isTrue(…)` around the test to decide it: `isTrue(p)` is `false` when `p` is not `true`'
    );
  });
});
