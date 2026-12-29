import { ComputeEngine } from '../../src/compute-engine';
import type { Type } from '../../src/common/type/types';
import { checkSource } from '../../src/cli/check';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { OPTIONAL_VARIABLE_OPERATORS } from '../../src/epsil/static-diagnostics';
import OPERATORS from '../../src/math-json/OPERATORS.json';

//
// The `pipe-into-variable` warning (`pipedExpressionDiagnostics()` in
// `src/epsil/static-diagnostics.ts`): the variable of `solve`, `D`, … can be
// left out, so in `x^2 == 4 |> solve(x)` the stage is a complete call and `x`
// is its expression.
//

const CODE = 'pipe-into-variable';

/** The warnings that `epsil check` and a run both give. */
function warnings(source: string) {
  const only = (ds: ReturnType<typeof checkSource>['diagnostics']) =>
    ds.filter((d) => Array.isArray(d.message) && d.message[0] === CODE);
  const check = only(checkSource(source).diagnostics);
  const ran = only(executeEpsil(new ComputeEngine(), source).diagnostics);
  expect(check.map((d) => d.message)).toEqual(ran.map((d) => d.message));
  return check;
}

describe('A PIPE STAGE WITH ONLY A VARIABLE', () => {
  test('the warning, its range and its fix', () => {
    const source = 'x^2 == 4 |> solve(x)';
    const [diagnostic, ...rest] = warnings(source);
    expect(rest).toEqual([]);
    expect(diagnostic.severity).toBe('warning');
    expect(diagnostic.message).toEqual([CODE, 'solve', 'x']);
    expect(source.slice(...diagnostic.range.slice(0, 2))).toBe('solve(x)');

    const [start, end, text] = diagnostic.fixits![0];
    const fixed = source.slice(0, start) + text + source.slice(end);
    expect(fixed).toBe('x^2 == 4 |> solve(_, x)');
    expect(warnings(fixed)).toEqual([]);
    const { value } = executeEpsil(new ComputeEngine(), fixed);
    expect(value?.toString()).toBe('[2,-2]');
  });

  test.each([
    ['x^3 |> D(x)', 'D', 'x'],
    ['x^3 * y |> D(x, y)', 'D', 'x, y'],
    ['x^3 |> D([x, 2])', 'D', '[x, 2]'],
    ['x^3 |> integrate(x)', 'integrate', 'x'],
    ['x^2 - y^2 |> factor(x)', 'factor', 'x'],
    ['sin(x) |> series(x)', 'series', 'x'],
    ['sin(x) |> series(x) |> N', 'series', 'x'],
    ['x^2 == 4 |> Solve(x)', 'Solve', 'x'],
    ['x^2 == 4 |> std::solve(x)', 'std::solve', 'x'],
    ['x^2 == 4 ~> solve(x)', 'solve', 'x'],
    ['[x + y == 3, x - y == 1] |> solve([x, y])', 'solve', '[x, y]'],
    ['function r(e, x) { evaluate(e) |> solve(x) }', 'solve', 'x'],
  ])('%s', (source, callee, args) => {
    expect(warnings(source).map((d) => d.message)).toEqual([
      [CODE, callee, args],
    ]);
  });

  test.each([
    'x^2 == 4 |> solve',
    'x^2 == 4 |> solve(_, x)',
    'solve(x)',
    'x^3 |> integrate(_, x)',
    'x^3 |> integrate((x, 0, 1))',
    'x^3 |> D(x^2)',
    'f(t) = t^2\n3 |> D(f)',
    '3 |> D(sin)',
    '5 |> max(3)',
    '5 |> y + 1',
    'function solve(a) { a + 1 }\n5 |> solve(x)',
    '[1, 2] |> map(x => D(x, x))',
  ])('no warning: %s', (source) => {
    expect(warnings(source)).toEqual([]);
  });
});

// A library operator whose second parameter is an optional variable belongs
// in the set. `Solve` and `NSolve` type and name theirs loosely.
test('the set covers the operators of the library with an optional variable', () => {
  const ce = new ComputeEngine();
  const expected = ['Integrate', 'NSolve', 'Solve'];
  for (const { name } of OPERATORS.operators) {
    const def = ce.lookupDefinition(name);
    if (def === undefined || !('operator' in def)) continue;
    const type: Type = def.operator.signature.type;
    if (typeof type !== 'object' || type.kind !== 'signature') continue;
    if (type.args?.length !== 1) continue;
    const second = type.optArgs?.[0] ?? type.variadicArg;
    if (second?.name === 'variable' || second?.name === 'variables')
      expected.push(name);
  }
  expect([...OPTIONAL_VARIABLE_OPERATORS].sort()).toEqual(expected.sort());
});
