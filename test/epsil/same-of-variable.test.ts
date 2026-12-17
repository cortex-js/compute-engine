import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { checkSource } from '../../src/cli/check';

const CODE = 'same-of-variable';

describe('mutable facts across quotations', () => {
  test.each([
    ['Hold([evaluate(change())])', true],
    ['isSame([evaluate(change())], [1])', true],
    ['canonicalForm(Hold(evaluate(change())))', true],
    ['Hold(change())', false],
    ['Hold(Hold(evaluate(change())))', false],
  ] as const)('%s', (quote, changes) => {
    const source = [
      'let a: integer = 42',
      'function change() scope { a = 2; 1 }',
      'function f(x: integer<0..3>) { x + 1 }',
      `let h = ${quote}`,
      'f(a)',
    ].join('\n');
    const result = executeEpsil(new ComputeEngine(), source);
    for (const { diagnostics } of [result, checkSource(source)])
      expect(diagnostics.some((d) => d.message[0] === 'static-type-error'))
        .toBe(!changes);
    if (changes) expect(result.value?.json).toBe(3);
  });
});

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

describe('raw comparison of a valued name', () => {
  test('a name and its value differ in raw syntax', () => {
    const source = 'let a = 1\nisSame(a, 1)';
    expect(warnings(source)).toEqual([[CODE, 'a', 'isSame']]);
    const { value, diagnostics } = run(source);
    expect(value).toBe('False');
    expect(diagnostics[0].severity).toBe('warning');
    expect(diagnostics[0].range.slice(0, 2)).toEqual([17, 18]);
  });

  test('each name is reported once in nested comparisons', () => {
    expect(warnings('let a = 1\nlet b = 1\nisSame(isSame(a, b), true)')).toEqual([
      [CODE, 'a', 'isSame'],
      [CODE, 'b', 'isSame'],
    ]);
  });

  test.each([
    ['const', 'const x = 1\nisSame(x, 1)'],
    ['assigned', 'let x: real\nx = 2\nisSame(x, 2)'],
    ['indexed', 'let x = [1, 2]\nisSame(x[1], 1)'],
    ['local', 'function f(n) { let x = n + 1; isSame(x, 2) }\nf(1)'],
    ['parameter', 'function f(x) { isSame(x, 1) }\nf(1)'],
    ['callback', 'filter([1, 2, 3], x => isSame(x, 2))'],
    ['loop', 'for x in 1..3 { print(isSame(x, 2)) }'],
    ['comprehension', '[isSame(x, 2) for x in 1..3]'],
  ])('a %s binding', (_, source) => {
    expect(warnings(source)).toEqual([[CODE, 'x', 'isSame']]);
  });

  test('only the raw comparison is reported, with its spelling', () => {
    expect(warnings('let a = 1\nIsSame(a, 1) === true')).toEqual([
      [CODE, 'a', 'IsSame'],
    ]);
    expect(warnings('let a = 1\nstd::isSame(a, 1)')).toEqual([
      [CODE, 'a', 'std::isSame'],
    ]);
  });

  test.each(['isSame(x)', 'isSame(_, x)'])('a pipe into %s', (stage) => {
    const source = `function f(x) { x |> ${stage} }\nf(3)`;
    expect(warnings(source)).toEqual([[CODE, 'x', 'isSame']]);
    expect(run(source).value).toBe('False');
  });

  test.each([
    'let a = 1\nfunction Evaluate(x) { x }\nisSame([Evaluate(a)], [1])',
    'let a = 1\nisSame(Hold(evaluate(a)), Hold(1))',
    'let a = 1\nisSame(std::Hold(evaluate(a)), Hold(1))',
    'let a = 1\nisSame(f(evaluate(a)), f(1))',
    'let a = 1\nisSame([a, evaluate(a)], [1, 1])',
    'let a = x\nisSame(integrate(x, evaluate(a)), integrate(x, x))',
    'let a = x\nisSame(limit(x, evaluate(a), 1), limit(x, x, 1))',
    'let a = x\nisSame(series(x, evaluate(a), 0), series(x, x, 0))',
    'let a = x\nisSame(integrate(x, (evaluate(a), 0, 1)), integrate(x, (x, 0, 1)))',
  ])('an inactive or ordinary name in %s', (source) => {
    expect(warnings(source)).toEqual([[CODE, 'a', 'isSame']]);
  });
});

describe('no warning', () => {
  test.each([
    'let x = 1\nisSame(std::evaluate(x), 1)',
    'let h = Hold(1)\nstd::isSame(std::ReleaseHold(h), 1)',
    'let x = 1\nisSame([Evaluate(x)], [1])',
    'let x = 1\nisSame([std::evaluate(x)], [1])',
    'let n = 2\nisSame(D(x^3, [x, evaluate(n)]), D(x^3, [x, 2]))',
    'let n = 2\nisSame(limit(x, evaluate(n)), limit(x, 2))',
    'let n = 2\nisSame(limit(x, x, evaluate(n)), limit(x, x, 2))',
    'let n = 2\nisSame(series(x, x, 0, evaluate(n)), series(x, x, 0, 2))',
    'let n = 2\nisSame(integrate(x, (x, 0, evaluate(n))), integrate(x, (x, 0, 2)))',
    'let x = 1\nfunction f(y) { y }\nisSame(f(evaluate(x)), f(1))',
    'let x = 1\nlet f = y => y\nisSame(f(evaluate(x)), f(1))',
    'let h = Hold(1)\nisSame([ReleaseHold(h)], [1])',
    'let h = Hold(1)\nisSame([std::ReleaseHold(h)], [1])',
  ])('an active escape in %s', (source) => {
    expect(warnings(source)).toEqual([]);
    expect(run(source).value).toBe('True');
  });

  test('structural value comparisons read assigned values', () => {
    const source = 'let a = 1\n(a === 1, Same(a, 1), a == 1)';
    expect(warnings(source)).toEqual([]);
    expect(run(source).value).toEqual(['Tuple', 'True', 'True', 'True']);
  });

  test('a callback reads both the parameter and the captured variable', () => {
    const source = 'let a = 2\nfilter([1, 2, 3], e => e === a)';
    expect(warnings(source)).toEqual([]);
    expect(run(source).value).toEqual(['List', 2]);
  });

  test.each([
    ['a parameter', 'function f(x) { x === 1 }\nf(1)'],
    ['a parameter of a function literal', 'filter([1, 2, 3, 2], e => e === 2)'],
    ['a `for` variable', 'for i in 1..3 { print(i === 2) }'],
    ['a comprehension variable', '[k === 2 for k in 1..3]'],
    ['a free name', 'isSame(x + 1, 1 + x)'],
    ['a declaration with no value', 'let u: real\nisSame(u, 1)'],
    ['a variable compared to itself', 'let a = 1\nisSame(a, a)'],
    ['a nested binder', 'isSame(x => x, x => x)'],
    ['CE-3333', 'let a = 1\nisSame(Evaluate(a), 1) === True'],
    ['a released operand', 'let h = Hold(1)\nisSame(ReleaseHold(h), 1)'],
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
