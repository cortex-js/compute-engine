/**
 * CE-1330: the value of a call or of a block that the engine cannot decide
 * yet (an `If` whose condition reads a free name) names the values of the
 * locals of the call or the block, not the locals: a local has no value once
 * its call or block has ended. A parameter in the same place was already
 * replaced with its value (`bindingKeyedSubs`).
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

function run(src: string): string {
  const result: any = executeEpsil(new ComputeEngine(), src);
  expect(result.diagnostics ?? []).toEqual([]);
  return String(result.value ?? result.result);
}

describe('a local named by the result of a call or a block', () => {
  test.each([
    [
      'a local of a call, in an undecided branch',
      'function f(a) { let k = a^2; if t > 0 { k + 1 } else { 0 } }\nf(5)',
      'If(0 < t, {26}, {0})',
    ],
    [
      'a local of a call, in a sum with a free bound',
      'function g(a) { let k = a^2; sum(k * i * t, i, 1, m) }\ng(5)',
      'sum_(i=1)^(m)(25i * t)',
    ],
    [
      'a local of a call with no parameter',
      'function f() { let k = 3; if t > 0 { k + 1 } else { 0 } }\nf()',
      'If(0 < t, {4}, {0})',
    ],
    [
      'a local of a block',
      'do { let k = 25; if t > 0 { k + 1 } else { 0 } }',
      'If(0 < t, {26}, {0})',
    ],
    [
      'locals of nested blocks',
      'do { let k = 25; do { let j = k; if t > 0 { j + k } else { 0 } } }',
      'If(0 < t, {50}, {0})',
    ],
  ])('%s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  // The host gives `t` a value after the run: a `let t` after the call would
  // make the read of `t` in the call `read-before-initialization` (CE-1007).
  test.each([
    [
      'the branch is read after the condition gets a value',
      'function f(a) { let k = a^2; if t > 0 { k + 1 } else { 0 } }\nf(5)',
      '26',
    ],
    [
      'a global of the same name is not read',
      'let k = 100\nfunction f(a) { let k = a; if t > 0 { k + 1 } else { 0 } }\nf(2)',
      '3',
    ],
  ])('%s', (_, src, expected) => {
    const ce = new ComputeEngine();
    const result = executeEpsil(ce, src);
    expect(result.diagnostics).toEqual([]);
    ce.assign('t', 1);
    expect(result.value.evaluate().toString()).toBe(expected);
  });

  test('a function value keeps its local, and applied reads its value', () => {
    const src =
      'function f(a) { let k = a^2; let g = x => k + x; if t > 0 { g } else { 0 } }';
    expect(run(`${src}\nf(5)`)).toBe('If(0 < t, {(x) => k + x}, {0})');
    expect(run(`${src}\nlet t = 1\nf(5)(1)`)).toBe('26');
  });

  test.each([
    ['an assignment', 'k = k + 1'],
    ['a compound assignment', 'k += 1'],
  ])('a deferred write to a local with %s is rejected', (_, write) => {
    const src = `function f(a) { let k = a; if t > 0 { do { ${write}; k } } else { 0 } }`;
    expect(run(`${src}\nf(2)`)).toBe(
      'Error(ErrorCode("incompatible-type", "boolean"), 0 < t)'
    );
  });

  test.each([
    [
      'a destructuring assignment',
      ['Block', ['Assign', ['Tuple', 'k', 'j'], ['Tuple', 3, 4]], 'k'],
    ],
    ['a call of a closure that writes it', ['Block', ['c'], 'k']],
    ['a closure that writes it, applied', ['Block', ['Apply', 'c'], 'k']],
  ])('a deferred write to a local with %s is rejected', (_, branch) => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const r = ce
      .box([
        'Block',
        ['Declare', 'k', "'unknown'", 2],
        ['Declare', 'j', "'unknown'", 0],
        [
          'Declare',
          'c',
          "'unknown'",
          ['Function', ['Block', ['AddTo', 'k', 1], 0]],
        ],
        ['If', 'C', branch as any, 0],
      ])
      .evaluate();
    expect(r.operator).toBe('Error');
  });

  test.each([
    [
      'a shield of a local in a block',
      'do { let k = 3; HoldValues(k + 1, k) }',
      'k + 1',
    ],
    [
      'an error keeps the names the program wrote',
      'function f(n) { let i = 1; while i <= n { i = i + 1 }; i }\nf(m)',
      'Error(ErrorCode("incompatible-type", "boolean"), i <= m)',
    ],
  ])('%s', (_, src, expected) => {
    const result: any = executeEpsil(new ComputeEngine(), src);
    expect(String(result.value ?? result.result)).toBe(expected);
  });

  // CE-3341: the type of the local `fs` is `list<function>`, which keeps no
  // effect. The effects of the call come from the value of `fs`.
  test('a deferred call of a closure in a local list that writes a local is rejected', () => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const r = ce
      .box([
        'Block',
        ['Declare', 'k', "'unknown'", 2],
        [
          'Declare',
          'fs',
          "'unknown'",
          ['List', ['Function', ['Block', ['AddTo', 'k', 1], 0]]],
        ],
        ['If', 'C', ['Block', ['Apply', ['At', 'fs', 1]], 'k'], 0],
      ])
      .evaluate();
    expect(r.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "boolean"), C)'
    );
    ce.assign('C', true);
    expect(r.evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "boolean"), C)'
    );
  });

  test.each([
    [
      'a closure in a local list',
      'do { let k = 2; let fs = [() => { k += 1; 0 }]; if C { fs[1](); k } else { 0 } }',
    ],
    [
      'a closure in a nested local list',
      'do { let k = 2; let fs = [[() => { k += 1; 0 }]]; if C { fs[1][1](); k } else { 0 } }',
    ],
    [
      'a closure in a field of a local record',
      'do { let k = 2; let r = {f: () => { k += 1; 0 }}; if C { r.f(); k } else { 0 } }',
    ],
    [
      'the first closure of a local list',
      'do { let k = 2; let fs = [() => { k += 1; 0 }]; if C { First(fs)(); k } else { 0 } }',
    ],
    [
      'the last closure of a local list',
      'do { let k = 2; let fs = [() => 1, () => { k += 1; 0 }]; if C { Last(fs)(); k } else { 0 } }',
    ],
    [
      'a closure of the rest of a local list',
      'do { let k = 2; let fs = [() => 1, () => { k += 1; 0 }]; if C { Rest(fs)[1](); k } else { 0 } }',
    ],
    [
      'a closure in a local list, at an index that is not a literal',
      'do { let k = 2; let i = 1; let fs = [() => 1, () => { k += 1; 0 }]; if C { fs[i](); k } else { 0 } }',
    ],
    [
      'a closure in a local list of a function',
      'function f() { let k = 2; let fs = [() => { k += 1; 0 }]; if C { fs[1](); k } else { 0 } }\nf()',
    ],
  ])('a deferred call of %s that writes a local is rejected', (_, src) => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const result: any = executeEpsil(ce, src);
    expect(result.diagnostics ?? []).toEqual([]);
    expect(String(result.value ?? result.result)).toBe(
      'Error(ErrorCode("incompatible-type", "boolean"), C)'
    );
  });

  test('a deferred call of a pure closure in a local list is held', () => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const result: any = executeEpsil(
      ce,
      'do { let k = 2; let fs = [() => 1]; if C { fs[1]() + k } else { 0 } }'
    );
    expect(String(result.value ?? result.result)).toBe(
      'If(C, {2 + Apply(At([() => 1], 1))}, {0})'
    );
    ce.assign('C', true);
    expect((result.value ?? result.result).evaluate().toString()).toBe('3');
  });

  // A literal index or key selects its closure: a sibling that writes a
  // local does not count. The held form still names `k` (CE-3545).
  test.each([
    [
      'a local list with a writer at another index',
      'let fs = [() => 1, () => { k += 1; 0 }]',
      'fs[1]()',
    ],
    [
      'a local record with a writer in another field',
      'let r = {f: () => 1, g: () => { k += 1; 0 }}',
      'r.f()',
    ],
  ])('a deferred call of a pure closure in %s is held', (_, decl, call) => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const result: any = executeEpsil(
      ce,
      `do { let k = 2; ${decl}; if C { ${call} + k } else { 0 } }`
    );
    expect(String(result.value ?? result.result)).toMatch(/^If\(C, /);
  });

  test('a value made outside the block keeps a global of the name of a local', () => {
    const ce = new ComputeEngine();
    ce.assign('y', 100);
    ce.declare('z', 'unknown');
    ce.assign('z', ce.box(['Hold', ['Add', 'y', 1]]));
    const r = ce
      .box(['Block', ['Declare', 'y', "'unknown'", 3], 'z'])
      .evaluate();
    expect(r.toString()).toBe('Hold(y + 1)');
    expect(ce.box(['ReleaseHold', r]).evaluate().toString()).toBe('101');
  });

  test('a shield nested in the value of a block keeps the local', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Block',
        ['Declare', 'k', "'unknown'", 3],
        ['List', ['HoldValues', ['Add', 'k', 1], 'k'], 'k'],
      ])
      .evaluate();
    expect(r.toString()).toBe('[k + 1,3]');
  });

  test('a function literal in an undecided branch reads the value of the local', () => {
    for (const name of ['a', 'k']) {
      const ce = new ComputeEngine();
      ce.declare('C', 'boolean');
      ce.assign(
        'f',
        ce.box([
          'Function',
          [
            'Block',
            ['Declare', 'k', "'unknown'", 'a'],
            [
              'If',
              'C',
              ['Function', ['Add', name, 'x'], 'x'],
              ['Function', 0, 'x'],
            ],
          ],
          'a',
        ])
      );
      const r = ce.box(['f', 5]).evaluate();
      expect(r.toString()).toBe('If(C, (x) => x + 5, (x) => 0)');
      ce.assign('C', ce.symbol('True'));
      expect(ce.box(['Apply', r.evaluate(), 1]).evaluate().toString()).toBe(
        '6'
      );
    }
  });

  // CE-2515: request the local coefficient before choosing the variable.
  test.each([
    ['a local of a block', 'do { let y = 3; D(evaluate(y) * t) }', '3'],
    ['the variable written', 'do { let y = 3; D(evaluate(y) * t, t) }', '3'],
    [
      'a local of a call',
      'function f() { let y = 3; D(evaluate(y) * t) }\nf()',
      '3',
    ],
    ['a parameter', 'function f(y) { D(evaluate(y) * t^2) }\nf(3)', '6t'],
    ['in a list', 'do { let y = 3; [D(evaluate(y) * t), 1] }', '[3,1]'],
    ['in a sum', 'do { let y = 3; D(evaluate(y) * t) + 1 }', '4'],
    ['in a product', 'do { let y = 3; 2 * D(evaluate(y) * t^2) }', '12t'],
    [
      'in a dictionary',
      'do { let y = 3; {"a": D(evaluate(y) * t)} }',
      '{"a" -> 3}',
    ],
    [
      'a parameter with the name of the argument',
      'function f(t) { let y = 3; D(evaluate(y) * t) }\nf(t)',
      '3',
    ],
    [
      'nested blocks',
      'do { let z = 2; do { let y = 3; D(evaluate(y) * t * evaluate(z)) } }',
      '6',
    ],
    [
      'a series with the variable written',
      'do { let y = 3; Series(y * Exp(t), t, 0, 2) }',
      '3 + 3t + 3/2 * t^2 + BigO(t^3)',
    ],
    [
      'a series',
      'do { let y = 3; Series(evaluate(y) * Sin(t)) }',
      '3t - 1/2 * t^3 + 1/40 * t^5 + BigO(t^7)',
    ],
    // With two unknowns, no variable is chosen: the local is read, and the
    // derivative stays.
    ['two unknowns', 'do { let y = 3; D(evaluate(y) * t * z) }', 'D(3t * z)'],
    // A branch that was not evaluated keeps the derivative: its formula can
    // call a function whose value changes before the branch is taken.
    [
      'an undecided branch',
      'do { let y = 3; if u > 0 { D(evaluate(y) * t) } else { 0 } }',
      'If(0 < u, {D(Evaluate(3) * t)}, {0})',
    ],
  ])('a derivative with no variable: %s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  // CE-2958: explicit coefficients leave the parameter as the variable.
  test.each([
    [
      'a closure over a local',
      'let y = 3; let g = (t) => D(evaluate(y) * t^2); g(2)',
      '12',
    ],
    [
      'a definition before the local',
      'g(t) = D(evaluate(y) * t^2); let y = 3; g(2)',
      '12',
    ],
    [
      'a closure made by a call',
      'function f() { let y = 3; (t) => D(evaluate(y) * t^2) }\nf()(2)',
      '12',
    ],
    [
      'a closure over a parameter',
      'function f(y) { let g = (t) => D(evaluate(y) * t^2); g(2) }\nf(3)',
      '12',
    ],
    [
      'the variable written',
      'let y = 3; let g = (t) => D(evaluate(y) * t^2, t); g(2)',
      '12',
    ],
    // A free symbol among the candidates is the variable, as `t` is in
    // `function f(y) { D(evaluate(y) * t^2) }` above.
    ['a free symbol', 'let g = (t) => D(y * evaluate(t)^2); g(2)', '4'],
    [
      'a symbol argument',
      'let y = 3; let g = (t) => D(evaluate(y) * t^2); g(z)',
      '6z',
    ],
    [
      'in a list',
      'let y = 3; let g = (t) => [D(evaluate(y) * t^2), D(evaluate(y) * t^3)]; g(2)',
      '[12,36]',
    ],
    ['a candidate x', 'let g = (t) => D(x * evaluate(t)^2); g(2)', '4'],
    [
      'a series',
      'let y = 3; let g = (t) => Series(evaluate(y) * Sin(t)); g(2)',
      '14/5 + BigO(128)',
    ],
    [
      'a series with the variable written',
      'let y = 3; let g = (t) => Series(evaluate(y) * Sin(t), t); g(2)',
      '14/5 + BigO(128)',
    ],
    // A branch that was not evaluated keeps the derivative in the
    // parameter, at the argument, as with the variable written (CE-2985).
    [
      'an undecided branch',
      'let y = 3; let g = (t) => if u > 0 { D(evaluate(y) * t^2) } else { 0 }; g(2)',
      'If(0 < u, {((t) => D(Evaluate(y) * t^2))|_(2)}, {0})',
    ],
  ])('a derivative with no variable in a function: %s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  // CE-2989: an assignment never removes a candidate. The same literal
  // formula stays ambiguous in a delayed branch and after scope exit.
  test.each([
    [
      'a local',
      'let y = 3; let g = (t) => { let u = t^2; D(y * u) }; g(2)',
      'D(u * y)',
    ],
    [
      'two parameters',
      'let y = 3; let g = (t, s) => D(y * t^2 * s); g(2, 5)',
      'D(s * y * t^2)',
    ],
    [
      'one parameter',
      'let y = 3; let g = (t) => D(y * t^2); g(2)',
      'D(y * t^2)',
    ],
  ])(
    'a derivative with no variable stays ambiguous: %s',
    (_, src, expected) => {
      expect(run(src)).toBe(expected);
    }
  );

  test.each([
    [
      'a local',
      'let y = 3; let g = (t) => { let u = t^2; if v > 0 { D(y * evaluate(u)) } else { 0 } }; g(2)',
      4,
    ],
    [
      'two parameters',
      'let y = 3; let g = (t, s) => if v > 0 { D(y * evaluate(t)^2 * evaluate(s)) } else { 0 }; g(2, 5)',
      20,
    ],
  ])('explicit coefficients in a delayed branch: %s', (_, src, expected) => {
    const ce = new ComputeEngine();
    const result: any = executeEpsil(ce, src);
    expect(result.diagnostics ?? []).toEqual([]);
    const value = result.value ?? result.result;
    expect(value.operator).toBe('If');
    ce.assign('v', 1);
    expect(value.evaluate().json).toBe(expected);
  });

  test.each([
    [
      'a series with a local',
      'let y = 3; let g = (t) => { let u = t^2; Series(y * Sin(u)) }; g(2)',
      ['Series', ['Multiply', 'y', ['Sin', 'u']]],
    ],
    // The variable written is kept.
    [
      'two parameters, the variable written',
      'let y = 3; let g = (t, s) => D(y * t^2 * s, t); g(2, 5)',
      60,
    ],
  ])('a derivative with no variable keeps none: %s', (_, src, expected) => {
    const result: any = executeEpsil(new ComputeEngine(), src);
    expect(result.diagnostics ?? []).toEqual([]);
    expect((result.value ?? result.result).json).toEqual(expected);
  });

  // A free symbol among the candidates that are left is still the variable.
  test.each([
    [
      'a local',
      'let g = (t) => { let u = t^2; D(y * evaluate(u)) }; g(2)',
      '4',
    ],
    [
      'two parameters',
      'let g = (t, s) => D(y * evaluate(t)^2 * evaluate(s)); g(2, 5)',
      '20',
    ],
  ])('a derivative in a free symbol: %s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  // An argument `1` reduces the formula to the bare symbol `y`.
  test.each([
    [
      'a local',
      'let y = 3; let g = (t) => { let u = t^2; D(y * evaluate(u)) }; g(1)',
    ],
    [
      'two parameters',
      'let y = 3; let g = (t, s) => D(y * evaluate(t)^2 * evaluate(s)); g(1, 1)',
    ],
  ])('a derivative whose formula becomes a symbol: %s', (_, src) => {
    const ce = new ComputeEngine();
    const result: any = executeEpsil(ce, src);
    expect(result.diagnostics ?? []).toEqual([]);
    const value = result.value ?? result.result;
    expect(value.json).toEqual(1);
    ce.assign('y', 3);
    expect(value.evaluate().json).toEqual(1);
  });

  test.each([
    ['limit(evaluate(p)*x, x, p)', '9'],
    ['series(evaluate(p)*t^4, t, 0, p)', 'BigO(t^4)'],
    ['D(evaluate(p)*t^4, [t, p])', '72t'],
    ['integrate(evaluate(p)*x, x, 0, p)', '27/2'],
    ['integrate(evaluate(p)*x, (x, 0, p))', '27/2'],
  ])(
    'a delayed formula keeps both the request and the ordinary value in %s',
    (formula, expected) => {
      const ce = new ComputeEngine();
      const result = executeEpsil(
        ce,
        `do { let p = 3; if u > 0 { ${formula} } else { 0 } }`
      );
      expect(result.diagnostics).toEqual([]);
      expect(result.value.operator).toBe('If');
      ce.assign('u', 1);
      expect(result.value.evaluate().toString()).toBe(expected);
    }
  );

  // Neither a stored coefficient nor a local of the call resolves the
  // ambiguity between the two written variables.
  test('a series with no variable stays without one when evaluated', () => {
    const ce = new ComputeEngine();
    const result: any = executeEpsil(
      ce,
      'let y = 3; let g = (t) => { let u = t^2; Series(y * Sin(u)) }; g(2)'
    );
    const value = result.value ?? result.result;
    ce.assign('y', 3);
    expect(value.evaluate().json).toEqual([
      'Series',
      ['Multiply', 'y', ['Sin', 'u']],
    ]);
  });

  // The parameter `y` of a closure in the value is the variable that the
  // program chose, also when a symbol `y` outside holds a value.
  test('the parameter of a closure in the value stays the variable', () => {
    expect(
      run(
        'let y = 3; let g = (t, s) => (y) => D(y * evaluate(t)^2 * evaluate(s)); g(2, 5)(7)'
      )
    ).toBe('20');
  });

  // The variable `k` of the set-builder shadows the parameter `k`: it holds
  // no value of the call, so `t` is not chosen, and `k` is not replaced.
  test('a derivative with no variable under a set-builder variable', () => {
    const ce = new ComputeEngine();
    ce.assign('y', 3);
    const f = ce.box([
      'Function',
      [
        'Set',
        ['D', ['Multiply', 'y', ['Power', ['Evaluate', 't'], 2], 'k']],
        ['Condition', ['Element', 'k', 'Integers']],
      ],
      't',
      'k',
    ]);
    expect(ce.box(['Apply', f, 2, 7]).evaluate().json).toEqual([
      'Set',
      ['D', ['Multiply', 'y', ['Power', ['Evaluate', 2], 2], 'k']],
      ['Condition', ['Element', 'k', 'Integers']],
    ]);
  });

  test('a held derivative with no variable keeps the local', () => {
    expect(run('do { let y = 3; Hold(D(y * t)) }')).toBe('Hold(D(y * t))');
  });
});
