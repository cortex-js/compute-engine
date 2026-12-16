import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { checkSource } from '../../src/cli/check';

//
// The `same-of-variable` warning (`sameOfVariableDiagnostics()` in
// `src/epsil/static-diagnostics.ts`): `===` (`Same`) and `isSame` (`IsSame`)
// do not evaluate their operands, so a variable with a value stays a name and
// `let a = 1; a === 1` is `false`. A parameter, a binder variable, a free name
// and a declaration with no value get no warning.
//

const CODE = 'same-of-variable';

function run(source: string) {
  const ce = new ComputeEngine();
  // A `print(...)` of a case writes to a sink, not to the test output.
  ce.effects = {
    console: { log: () => undefined, readLine: () => undefined },
  };
  const result = executeEpsil(ce, source);
  return {
    value: result.value?.json,
    diagnostics: result.diagnostics.filter(
      (d) => Array.isArray(d.message) && d.message[0] === CODE
    ),
  };
}

/** The messages of this warning, which `epsil check` and a run both give. */
function warnings(source: string): unknown[] {
  const check = checkSource(source)
    .diagnostics.filter(
      (d) => Array.isArray(d.message) && d.message[0] === CODE
    )
    .map((d) => d.message);
  const ran = run(source).diagnostics.map((d) => d.message);
  expect(check).toEqual(ran);
  return ran;
}

describe('a variable with a value as an operand of `===`', () => {
  test('the witness gets one warning, and the values do not change', () => {
    const source = 'let a = 1\n(a === 1, 1 + 1 === 2, a == 1)';
    expect(warnings(source)).toEqual([[CODE, 'a', '===']]);
    expect(run(source).value).toEqual(['Tuple', 'False', 'True', 'True']);
  });

  test('the range is the name of the variable, and it is a warning', () => {
    const source = 'let a = 1\na === 1';
    const [diagnostic] = run(source).diagnostics;
    expect(diagnostic.severity).toBe('warning');
    expect(diagnostic.range.slice(0, 2)).toEqual([10, 11]);
  });

  test('each operand that is a variable is reported', () => {
    expect(warnings('let a = 1\nlet b = 1\na === b')).toEqual([
      [CODE, 'a', '==='],
      [CODE, 'b', '==='],
    ]);
  });

  test('a `const`, a local `let` and an assigned variable are reported', () => {
    expect(warnings('const c = 1\nc === 1')).toEqual([[CODE, 'c', '===']]);
    expect(
      warnings('function g(n) {\n  let m = n + 1\n  m === 2\n}\ng(1)')
    ).toEqual([[CODE, 'm', '===']]);
    expect(warnings('let u: real\nu = 2\nu === 2')).toEqual([
      [CODE, 'u', '==='],
    ]);
  });

  test('a variable inside an operand is reported, once', () => {
    expect(warnings('let b = [1, 2]\nb[1] === 1')).toEqual([
      [CODE, 'b', '==='],
    ]);
    expect(warnings('let a = 1\na + 1 === 2')).toEqual([[CODE, 'a', '===']]);
    expect(warnings('let a = 1\n(a === 1) === false')).toEqual([
      [CODE, 'a', '==='],
    ]);
  });

  test('a captured variable in a function literal is reported', () => {
    const source = 'let a = 2\nfilter([1, 2, 3], e => e === a)';
    expect(warnings(source)).toEqual([[CODE, 'a', '===']]);
    expect(run(source).value).toEqual(['List']);
  });

  test('an `Evaluate` that is not a direct operand, or that the program defines, is reported', () => {
    expect(warnings('let a = 1\nisSame([Evaluate(a)], [1])')).toEqual([
      [CODE, 'a', 'isSame'],
    ]);
    expect(
      warnings('let a = 1\nfunction Evaluate(x) { x }\nisSame(Evaluate(a), 1)')
    ).toEqual([[CODE, 'a', 'isSame']]);
  });

  test('a parameter named `Same` elsewhere does not hide the warning', () => {
    expect(
      warnings('function f(Same) { Same }\nlet a = 1\n(f(2), a === 1)')
    ).toEqual([[CODE, 'a', '===']]);
  });

  test('a name that starts with `Same` is not read as a call', () => {
    expect(warnings('let Sameness = 1\nSameness === 1')).toEqual([
      [CODE, 'Sameness', '==='],
    ]);
  });

  test('`Same(a, 1)` and `isSame(a, 1)` are reported with their spelling', () => {
    expect(warnings('let a = 1\nSame(a, 1)')).toEqual([[CODE, 'a', 'Same']]);
    expect(warnings('let a = 1\nisSame(a, 1)')).toEqual([
      [CODE, 'a', 'isSame'],
    ]);
  });
});

describe('no warning', () => {
  test.each([
    ['a parameter', 'function f(x) { x === 1 }\nf(1)'],
    ['a parameter of a function literal', 'filter([1, 2, 3, 2], e => e === 2)'],
    ['a `for` variable', 'for i in 1..3 { print(i === 2) }'],
    ['a comprehension variable', '[k === 2 for k in 1..3]'],
    ['a free name', 'x + 1 === 1 + x'],
    ['a declaration with no value', 'let u: real\nu === u'],
    ['a `==`', 'let a = 1\na == 1'],
    ['a variable compared with itself', 'let a = 1\na === a'],
    ['an `Evaluate` operand of `isSame`', 'let a = 1\nisSame(Evaluate(a), 1)'],
    [
      'a `Same` that the program defines',
      'let a = 1\nfunction Same(p, q) { p == q }\n(a === 1, Same(a, 1))',
    ],
    [
      'an `isSame` that the program defines',
      'let a = 1\nisSame(p, q) = 0\nisSame(a, 1)',
    ],
  ])('%s', (_, source) => {
    expect(warnings(source)).toEqual([]);
  });

  test('a parameter that shadows a variable', () => {
    expect(warnings('let x = 5\nfunction f(x) { x === 1 }\nf(1)')).toEqual([]);
  });
});
