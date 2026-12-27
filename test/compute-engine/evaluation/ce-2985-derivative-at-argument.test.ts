/**
 * CE-2985: a `D` that a call did not evaluate (a branch of an `If` whose
 * condition is undecided), whose variable is a parameter of the call, keeps
 * the value of the argument. The `D` binds its variable, so the replacement
 * of the parameter at the end of the call left its occurrences, and the
 * branch gave the derivative in general. The node is now the derivative at
 * the argument, as `.subs()` writes it: `EvaluateAt(Function(D(f, t), t),
 * 2)` (`derivativeAtArgument()`, `function-utils.ts`). A `Series` in the
 * parameter is kept at the argument the same way.
 */
import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil.js';

function run(src: string): { ce: ComputeEngine; value: any } {
  const ce = new ComputeEngine();
  const result: any = executeEpsil(ce, src);
  expect(result.diagnostics ?? []).toEqual([]);
  return { ce, value: result.value ?? result.result };
}

describe('a derivative in a parameter, at the argument of the call', () => {
  // The branch is taken after the call: the host gives `u` a value.
  test.each([
    [
      'the variable written',
      'let y = 3; let g = (t) => if u > 0 { D(y * t^2, t) } else { 0 }; g(2)',
      'If(0 < u, {((t) => D(y * t^2, t))|_(2)}, {0})',
      '12',
    ],
    [
      'no variable written',
      'let y = 3; let g = (t) => if u > 0 { D(evaluate(y) * t^2) } else { 0 }; g(2)',
      'If(0 < u, {D(Evaluate(y) * Evaluate(2)^2)}, {0})',
      'D(() => 12)',
    ],
    [
      'a coefficient that is another parameter takes its value (CE-3410)',
      'let g = (t, s) => if u > 0 { D(s * t^2, t) } else { 0 }; g(2, 5)',
      'If(0 < u, {((t) => D(5t^2, t))|_(2)}, {0})',
      '20',
    ],
    [
      'another parameter replaced in the formula',
      'let g = (t, s) => if u > 0 { D(evaluate(s) * t^2, t) } else { 0 }; g(2, 5)',
      'If(0 < u, {((t) => D(Evaluate(5) * t^2, t))|_(2)}, {0})',
      '20',
    ],
    [
      'two parameters as variables',
      'let g = (t, s) => if u > 0 { D(t^3 * s^2, t, s) } else { 0 }; g(2, 3)',
      'If(0 < u, {((t, s) => D(t^3 * s^2, t, s))|_((2, 3))}, {0})',
      '72',
    ],
    [
      'a mixed derivative differentiated again in one variable',
      'let g = (t, s) => if u > 0 { D(D(t^2 * s, t, s), t) } else { 0 }; g(2, 3)',
      'If(0 < u, {((t, s) => D(D(s * t^2, t, s), t))|_((2, 3))}, {0})',
      '2',
    ],
    [
      'a mixed derivative with a nonconstant result',
      'let g = (t, s) => if u > 0 { D(D(t^2 * s^2, t, s), s) } else { 0 }; g(2, 3)',
      'If(0 < u, {((s, t) => D(D(s^2 * t^2, t, s), s))|_((3, 2))}, {0})',
      '8',
    ],
    [
      'a nested derivative',
      'let g = (t) => if u > 0 { D(D(t^3, t), t) } else { 0 }; g(2)',
      'If(0 < u, {((t) => D(D(t^3, t), t))|_(2)}, {0})',
      '12',
    ],
    [
      'in a list, with the parameter',
      'let g = (t) => if u > 0 { [t, D(t^3, t)] } else { 0 }; g(2)',
      'If(0 < u, {[2,((t) => D(t^3, t))|_(2)]}, {0})',
      '[2,12]',
    ],
    [
      'a symbol argument',
      'let g = (t) => if u > 0 { D(t^3, t) } else { 0 }; g(x)',
      'If(0 < u, {((t) => D(t^3, t))|_(x)}, {0})',
      '3x^2',
    ],
    // An explicitly inserted t belongs to the formula before binding.
    [
      'an argument that holds the name of the variable',
      'let g = (t, s) => if u > 0 { D(evaluate(s) * t^2, t) } else { 0 }; g(2, t)',
      'If(0 < u, {((t) => D(ReleaseHold(Hold(t)) * t^2, t))|_(2)}, {0})',
      '12',
    ],
    [
      'nested derivatives in two parameters',
      'let g = (t, s) => if u > 0 { D(D(t^2 * s^2, t), s) } else { 0 }; g(2, 3)',
      'If(0 < u, {((s) => D(((t) => D(s^2 * t^2, t))|_(2), s))|_(3)}, {0})',
      '24',
    ],
    [
      'a series',
      'let y = 3; let g = (t) => if u > 0 { Series(evaluate(y) * Sin(t), t) } else { 0 }; g(2)',
      'If(0 < u, {((t) => Series(Evaluate(y) * sin(t), t))|_(2)}, {0})',
      '14/5 + BigO(128)',
    ],
    [
      'a series with no variable written',
      'let y = 3; let g = (t) => if u > 0 { Series(evaluate(y) * Sin(t)) } else { 0 }; g(2)',
      'If(0 < u, {Series(Evaluate(y) * sin(Evaluate(2)))}, {0})',
      'Series(3sin(2))',
    ],
    [
      'a local of the call in the formula',
      'function f(t) { let k = 3; if u > 0 { D(evaluate(k) * t^2, t) } else { 0 } }\nf(2)',
      'If(0 < u, {((t) => D(Evaluate(3) * t^2, t))|_(2)}, {0})',
      '12',
    ],
  ])('%s', (_, src, expected, taken) => {
    const { ce, value } = run(src);
    expect(String(value)).toBe(expected);
    ce.assign('u', 1);
    expect(String(value.evaluate())).toBe(taken);
    if (!taken.includes('BigO')) expect(String(value.N())).toBe(taken);
  });

  test('the numeric value of a series at the argument', () => {
    const { ce, value } = run(
      'let y = 3; let g = (t) => if u > 0 { Series(evaluate(y) * Sin(t), t) } else { 0 }; g(2)'
    );
    ce.assign('u', 1);
    expect(String(value.N())).toBe('2.8 + BigO(128)');
  });

  test('two calls of the same function keep their own arguments', () => {
    const { ce, value } = run(
      'let y = 3; let g = (t) => if u > 0 { D(y * t^2, t) } else { 0 }; [g(2), g(3)]'
    );
    ce.assign('u', 1);
    expect(String(value.evaluate())).toBe('[12,18]');
  });

  test('the LaTeX of the derivative at the argument', () => {
    const { value } = run(
      'let g = (t) => if u > 0 { D(t^3, t) } else { 0 }; g(2)'
    );
    expect(value.latex).toBe(
      '\\text{if }0\\lt u\\text{ then }\\left(\\left.\\left(\\frac{\\mathrm{d}t^3}{\\mathrm{d}t}\\right)\\right|_{t=2};\\right)\\text{ else }\\left(0;\\right)'
    );
  });

  // The argument that is the symbol of the parameter adds nothing.
  test('the argument is the symbol of the parameter', () => {
    const { value } = run(
      'let g = (t) => if u > 0 { D(t^3, t) } else { 0 }; g(t)'
    );
    expect(String(value)).toBe('If(0 < u, {D(t^3, t)}, {0})');
  });

  // A derivative that stays as it is keeps the point when evaluated.
  test('a derivative that stays as it is, in the branch', () => {
    const { ce, value } = run(
      'let g = (t) => if u > 0 { D(D(y * t^3), t) } else { 0 }; g(2)'
    );
    ce.assign('u', 1);
    const expected = '((t) => D(D(y * t^3), t))|_(2)';
    expect(String(value.evaluate())).toBe(expected);
    expect(String(value.N())).toBe(expected);
  });

  test('an explicitly inserted variable also used as the point', () => {
    const { ce, value } = run(
      'let g = (t, s) => if u > 0 { D(evaluate(s) * t^2, t) } else { 0 }; g(t, t)'
    );
    expect(String(value)).toBe(
      'If(0 < u, {D(ReleaseHold(Hold(t)) * t^2, t)}, {0})'
    );
    ce.assign('u', 1);
    expect(String(value.N())).toBe('3t^2');
  });

  // The value of `s` holds the name `x`: the parameter `x` of the literal
  // around the `D` is renamed, and the `D` in it is still at the argument.
  test('a derivative in a renamed function literal', () => {
    const { value } = run(
      'let g = (t, s) => if u > 0 { (x) => D(evaluate(s) * evaluate(x) * t^2, t) } else { 0 }; g(2, x)'
    );
    expect(String(value)).toBe(
      'If(0 < u, {("x_1") => ((t) => D(ReleaseHold(Hold(x)) * Evaluate("x_1") * t^2, t))|_(2)}, {0})'
    );
  });

  test('a derivative in a dictionary of a renamed function literal', () => {
    const { value } = run(
      'let g = (t, s) => if u > 0 { (x) => ({d: D(evaluate(s) * evaluate(x) * t^2, t)}) } else { 0 }; g(2, x)'
    );
    expect(String(value)).toBe(
      'If(0 < u, {("x_1") => {"d" -> ((t) => D(ReleaseHold(Hold(x)) * Evaluate("x_1") * t^2, t))|_(2)}}, {0})'
    );
  });

  // The point `t` goes below the parameter `t` of the literal, which gets
  // another name.
  test('a point that a binder around the derivative would capture', () => {
    const { ce, value } = run(
      'let g = (s) => if u > 0 { (t) => D(s^2, s) } else { 0 }; g(t)'
    );
    expect(String(value)).toBe(
      'If(0 < u, {("t_1") => ((s) => D(s^2, s))|_(t)}, {0})'
    );
    ce.assign('u', 1);
    expect(String(ce.function('Apply', [value.evaluate(), 4]).evaluate())).toBe(
      '2t'
    );
  });

  test('a closure in the value', () => {
    const { value } = run(
      'let g = (t) => (s) => D(t^3 * s, t); let h = g(2); h(5)'
    );
    expect(String(value)).toBe('60');
  });

  // The variable of a `D` that a binder of the value binds is not the
  // parameter.
  test('a function literal of the value that binds the name', () => {
    const { value } = run(
      'let g = (t) => if u > 0 { (t) => D(t^3, t) } else { 0 }; g(2)'
    );
    expect(String(value)).toBe('If(0 < u, {(t) => D(t^3, t)}, {0})');
  });

  // The derivative that the call evaluates is worked out in the call.
  test('a derivative that the call evaluates', () => {
    const { value } = run('let y = 3; let g = (t) => D(y * t^2, t); g(2)');
    expect(String(value)).toBe('12');
  });
});

// CE-4443: a value that a variable of the run holds is read when the value is
// stored, or when the block that declares the variable ends.
describe('a derivative in an undecided branch, at the value of a variable of the run', () => {
  test('the witness of CE-4443', () => {
    const ce = new ComputeEngine();
    const lines: string[] = [];
    ce.effects = {
      console: { log: (l) => void lines.push(l), readLine: () => undefined },
    };
    executeEpsil(
      ce,
      `function a(x) { let r = if c > 0 { D(x^2, x) } else { 0 }; x = 5; r }
print(a(3))`
    );
    expect(lines).toEqual(['If(0 < c, {((x) => D(x^2, x))|_(3)}, {0})']);
    ce.assign('c', 1);
    expect(ce.box(['a', 3]).evaluate().toString()).toBe('6');
  });

  // The value after `c` has a value. `k`, `w` and `x` have none.
  test.each([
    ['an expression', '{ B; x = 5; r }', 'w + 1', '2(w + 1)'],
    ['the symbol with the same name', '{ B; x = 5; r }', 'x', '2x'],
    ['an expression in that symbol', '{ B; x = 5; r }', 'x + 1', '2(x + 1)'],
    ['a list', '{ B; x = 5; r }', '[1, 2]', '[2,4]'],
    ['an update of the variable', '{ B; x = x + 1; r + x }', '3', '10'],
    ['a loop', '{ B; while x < 9 { x = x + 1 }; r }', '3', '6'],
    [
      'two values of the variable',
      '{ B; x = x + 1; r = r + if c > 0 { D(x^2, x) } else { 0 }; x = 9; r }',
      '3',
      '14',
    ],
    [
      'an element, an entry and a cell',
      '{ B; let p = [0]; p[1] = if c > 0 { D(x^2, x) } else { 0 }; let d = {k: r}; x = 5; [r, p[1], d.k] }',
      '3',
      '[6,6,6]',
    ],
    ['the derivative of the stored value', '{ B; D(r, x) }', '3', '0'],
    [
      'a local',
      '{ let y = x; let r = if c > 0 { D(y^2, y) } else { 0 }; y = 5; r }',
      '3',
      '6',
    ],
    [
      'a local that is not assigned again',
      '{ let y = x; if c > 0 { D(y^2, y) } else { 0 } }',
      '3',
      '6',
    ],
    [
      'the variable of a loop',
      '{ let r = 0; for i in 1..x { r = r + if c > 0 { D(i^2, i) } else { 0 } }; r }',
      '3',
      '12',
    ],
    [
      'an indefinite integral',
      '{ let r = if c > 0 { integrate(x^2, x) } else { 0 }; x = 5; r }',
      '3',
      '9',
    ],
    [
      'two variables',
      '{ let y = 2; let r = if c > 0 { D(x^2 * y^3, x, y) } else { 0 }; x = 5; y = 7; r }',
      '3',
      '72',
    ],
    [
      'nested derivatives',
      '{ let y = 2; let r = if c > 0 { D(D(x^2 * y^3, x), y) } else { 0 }; x = 5; y = 7; r }',
      '3',
      '72',
    ],
    [
      'an index with the name of the value',
      '{ let r = if c > 0 { sum(D(x^2, x) * k, (k, 1, 2)) } else { 0 }; x = 5; r }',
      'k',
      '6k',
    ],
    [
      // The `y` of the argument is the variable of the outer derivative.
      'the variable of a derivative around it with the name of the value',
      '{ let r = if c > 0 { D(D(x^2 * y, x), y) } else { 0 }; x = 5; r }',
      'y',
      '4y',
    ],
    [
      'a formula in the variable, held by another variable',
      '{ let s = u; let r = if c > 0 { D(s * x^2, x) } else { 0 }; x = 5; s = 7; r }',
      '3',
      '6u',
    ],
  ])('%s', (_name, body, argument, expected) => {
    const { ce, value } = run(
      `function a(x) ${body.replace('B', 'let r = if c > 0 { D(x^2, x) } else { 0 }')}
a(${argument})`
    );
    ce.assign('c', 1);
    expect(value.evaluate().toString()).toBe(expected);
  });

  test('a formula in the variable of the derivative, given by the caller', () => {
    const { ce, value } = run(
      `function a(x, s) { let r = if c > 0 { D(s * x^2, x) } else { 0 }; x = 5; s = 7; r }
a(3, x)`
    );
    ce.assign('c', 1);
    expect(value.evaluate().toString()).toBe('27');
  });

  // The value put in the formula of the outer derivative joins the sum or the
  // product around the inner one.
  test.each([
    ['D(x + D(x^2 * y, x), y)', 'y + 1', '4y + 3'],
    ['D(x * D(x^2 * y, x), y)', '2y', '24y^2'],
    ['D(D(x^2 * y, x) * x * D(x^3, x), y)', 'y^2', '54y^8'],
  ])('a derivative inside %s at %s', (branch, argument, expected) => {
    const { ce, value } = run(
      `function a(x) { let r = if c > 0 { ${branch} } else { 0 }; x = 5; r }
a(${argument})`
    );
    ce.assign('c', 1);
    expect(value.evaluate().toString()).toBe(expected);
  });

  test.each([
    [
      'a statement',
      ['Block', ['Assign', 'y', 1], ['D', ['Power', 'x', 2], 'x']],
    ],
    [
      'an index of an assignment',
      [
        'Assign',
        [
          'At',
          'A',
          ['Block', ['Assign', 'y', 1], 1],
          ['D', ['Power', 'x', 2], 'x'],
        ],
        7,
      ],
    ],
  ])(
    'a symbol of the caller with the name of a local that held code writes: %s',
    (_name, code) => {
      const ce = new ComputeEngine();
      ce.declare('Deferred', {
        signature: '(any) -> any',
        lazy: true,
        canonical: (ops, { engine }) =>
          engine._fn(
            'Deferred',
            ops.map((op) => op.canonical)
          ),
        evaluate: () => undefined,
      });
      const f = [
        'Function',
        [
          'Block',
          ['Declare', 'y', 'any', 0],
          ['Declare', 'A', 'any', ['List', ['List', 1, 2]]],
          ['Declare', 'r', 'any', ['Deferred', ['Block', code]]],
          ['Assign', 'x', 5],
          'r',
        ],
        'x',
      ];
      expect(
        ce
          .box(['Apply', f, 'y'] as any)
          .evaluate()
          .toString()
      ).toContain('((x) => D(x^2, x))|_(y)');
    }
  );

  // A function keeps the variable and reads its last value.
  test('a derivative in a function', () => {
    const { ce, value } = run(
      `function a() { let x = 3; let f = () => if c > 0 { D(x^2, x) } else { 0 }; x = 5; f() }
a()`
    );
    ce.assign('c', 1);
    expect(value.evaluate().toString()).toBe('10');
  });
});
