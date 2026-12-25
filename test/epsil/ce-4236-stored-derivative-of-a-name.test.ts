import { ComputeEngine } from '../../src/compute-engine';
import type { Expression } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

function printed(source: string): string[] {
  const ce = new ComputeEngine();
  const lines: string[] = [];
  ce.effects = {
    console: { log: (line) => void lines.push(line), readLine: () => '' },
  } as typeof ce.effects;
  expect(executeEpsil(ce, source).diagnostics).toEqual([]);
  return lines;
}

/** `element` of the endless list of `body`, stored before `t = 9`. */
function stored(body: string, argument: string, element = 'L[1]'): string[] {
  return printed(
    `function g(c) { let t = c; let L = map(j => ${body}, 1..oo); t = 9; ${element} }
print(g(${argument}))`
  );
}

describe('CE-4236: a stored endless list of derivatives at a symbol with the name of the variable', () => {
  test('the witness', () => {
    expect(
      printed(`function g(c) { let t = c; let L = map(j => D(t^2, t), 1..oo); t = 9; L[1] }
print(g(t))
print(g(t + 1))`)
    ).toEqual(['2t', '2(t + 1)']);
  });

  test('the witness with an integral, and with no calculus operator', () => {
    expect(
      printed(`function g(c) { let t = c; let L = map(j => integrate(t, t), 1..oo); t = 9; L[1] }
print(g(t))
print(g(t + 1))
function h(c) { let t = c; let L = map(j => 3*t, 1..oo); t = 9; L[1] }
print(h(t))`)
    ).toEqual(['1/2 * t^2', '1/2 * (t + 1)^2', '3t']);
  });

  test.each([
    ['D(D(t^3, t), t)', 't', '6t'],
    ['D(t^2*u, t, u)', 't', '2t'],
    ['series(t^2, t)', 't', 't^2'],
    ['[D(t^2, t) for k in 1..2]', 't', '[2t,2t]'],
    ['sum(D(k*t^2, t), (k, 1, 2))', 't', '6t'],
    ['sum(D(t^3, t)*s, (s, 1, 3))', 't', '18t^2'],
    ['D(j*t^2, t) + t', 't', '3t'],
    ['map(k => D(k*t^2, t), 1..oo)[2]', 't', '4t'],
    ['do { let u = 3*j; D(u*t^2, t) }', 't', '6t'],
    ['(z => D(z*t^2, t))(t)', 't', '3t^2'],
    ['D(t^2, t)', '5', '10'],
    ['D(t^2, t)', 's', '2s'],
  ])('%s with t = %s', (body, argument, expected) => {
    expect(stored(body, argument)).toEqual([expected]);
  });

  test('the list outlives the call, and a second assignment', () => {
    expect(
      printed(`function g(c) { let t = c; let L = map(j => D(j*t^2, t), 1..oo); t = 9; L }
print(take(g(t), 2))`)
    ).toEqual(['[2t,4t]']);
    expect(stored('D(j*t^2, t)', 't', 'take(L, 2)')).toEqual(['[2t,4t]']);
    expect(
      stored('D(t^2, t)', 't', 'let M = map(w => w + t, L); t = 4; M[1]')
    ).toEqual(['2t + 9']);
  });

  // The variable of the operator is the `t` of the formula that the parameter
  // receives, with a later assignment or without one.
  test.each(['', 't = 9;'])(
    'a formula that a parameter receives; %s',
    (later) => {
      const at = (body: string) =>
        printed(`function g(c) { let t = c; ${body} }\nprint(g(t))`);
      expect(
        at(`let L = iterate(x => D(x, t), t^5); ${later} take(L, 4)`)
      ).toEqual(['[5t^4,20t^3,60t^2,120t]']);
      expect(
        at(`let L = iterate(x => integrate(x, t), t); ${later} take(L, 2)`)
      ).toEqual(['[1/2 * t^2,1/6 * t^3]']);
      expect(
        at(`let L = map(x => D(x, t), map(k => k*t^2, 1..oo)); ${later} L[2]`)
      ).toEqual(['4t']);
      expect(
        at(`let L = scan(1..oo, (a, b) => D(a*t, t), t^3); ${later} L[2]`)
      ).toEqual(['16t^3']);
      expect(
        at(
          `let f = z => D(z, t); let L = map(j => f(t^j), 1..oo); ${later} L[3]`
        )
      ).toEqual(['3t^2']);
    }
  );

  test.each([
    ['let M = L; M[2]', '4t'],
    ['let M = map(y => y + 1, L); M[2]', '4t + 1'],
    ['take(L, 2)', '[2t,4t]'],
  ])(
    'a formula, when the list is used again after t = 9: %s',
    (rest, expected) => {
      const list = 'let L = map(x => D(x, t), map(k => k*t^2, 1..oo)); t = 9;';
      expect(
        printed(`function g(c) { let t = c; ${list} ${rest} }
print(g(t))
function h(t) { ${list} ${rest} }
print(h(t))`)
      ).toEqual([expected, expected]);
    }
  );

  test('a formula, when the call returns the list', () => {
    expect(
      printed(`function g(t) { let L = iterate(x => D(x, t), t^5); t = 9; L }
print(g(t)[2])`)
    ).toEqual(['20t^3']);
  });

  test('an integral with no closed form is the integral that the program writes', () => {
    expect(
      printed(`function g(c) { let t = c; let L = map(j => integrate(q(t), t), 1..oo); t = 9; L[1] }
print(g(t) - integrate(q(t), t))
print(g(t) == integrate(q(t), t))
let r = g(t)
print(D(r, t))`)
    ).toEqual(['0', 'true', 'q(t)']);
  });

  test('a branch that is decided later', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `function g(c) { let t = c; let L = map(j => if q > 0 { D(t^2, t) } else { 0 }, 1..oo); t = 9; L[1] }
g(t)`
    );
    ce.assign('q', 1);
    expect(value!.evaluate().toString()).toBe('2t');
  });

  test.each(['1..oo', '1..3'])(
    'the variable that the assignment initializes, over %s',
    (range) => {
      expect(
        printed(`let t = map(j => D(t^2, t), ${range})\nprint(t[1])`)
      ).toEqual(['2t']);
    }
  );

  test('a filter, a scan and a parameter', () => {
    expect(
      printed(`function f(c) { let t = c; let L = filter(1..oo, j => D(t^2, t) == 2*t); t = 9; L[1] }
print(f(t))
function s(c) { let t = c; let L = scan(1..oo, (a, b) => a + D(t^2, t), 0); t = 9; L[2] }
print(s(t))
function p(t) { let L = map(j => D(t^2, t), 1..oo); t = 9; L[1] }
print(p(t))`)
    ).toEqual(['1', '4t', '2t']);
  });
});

describe('CE-4451: a derivative below a binder that has a name of the value', () => {
  test('the witness', () => {
    expect(
      printed(`function g(c) { let t = c; let L = map(j => sum(D(t^3, t)*s, (s, 1, 3)), 1..oo); t = 9; L[1] }
print(g(s))
function h(c) { let t = c; let L = map(j => integrate(D(t^3, t)*s, s), 1..oo); t = 9; L[1] }
print(h(s + 1))`)
    ).toEqual(['18s^2', '3/2 * s^2 * (s + 1)^2']);
  });

  test('the same values when no list is stored', () => {
    expect(
      printed(`function g(c) { let t = c; sum(D(t^3, t)*s, (s, 1, 3)) }
print(g(s))
function h(c) { let t = c; integrate(D(t^3, t)*s, s) }
print(h(s + 1))`)
    ).toEqual(['18s^2', '3/2 * s^2 * (s + 1)^2']);
  });

  test.each([
    ['product(D(t^3, t)*s, (s, 1, 3))', 's', '162s^6'],
    ['sum(integrate(t^3, t)*s, (s, 1, 3))', 's', '3/2 * s^4'],
    ['sum(series(t^2, t)*s, (s, 1, 3))', 's', '6s^2'],
    ['sum(D(D(s*t^3, t), t), (s, 1, 3))', 's', '36s'],
    ['sum(sum(D(t^3, t)*s*r, (s, 1, 3)), (r, 1, 2))', 's + r', '54(r + s)^2'],
    ['sum(D(t^3, t)*s_1*s, (s, 1, 3))', 's', '18s_1 * s^2'],
    ['map(s => D(t^3, t)*s, [1, 2])', 's', '[3s^2,6s^2]'],
    ['[D(t^3, t)*s for s in 1..3]', 's', '[3s^2,6s^2,9s^2]'],
    ['do { let s = 2; D(t^3, t)*s }', 's', '6s^2'],
    ['integrate(D(t^3, t)*s, (s, 0, 1))', 's + 1', '3/2 * (s + 1)^2'],
    ['limit(D(t^3, t)*s, s, 2)', 's + 1', '6(s + 1)^2'],
    ['D(D(t^3, t)*s, s)', 's + 1', '3(s + 1)^2'],
  ])('%s with t = %s', (body, argument, expected) => {
    expect(stored(body, argument)).toEqual([expected]);
  });

  test('the index of the list, and a parameter', () => {
    expect(stored('D(t^3, t)*j', 'j', 'L[2]')).toEqual(['6j^2']);
    expect(
      printed(`function g(t) { let L = map(j => sum(D(t^3, t)*s, (s, 1, 3)), 1..oo); t = 9; L[1] }
print(g(s))`)
    ).toEqual(['18s^2']);
  });

  // The name in the argument of a call is the variable of the operator.
  test('a parameter below a calculus operator is read in its variable', () => {
    expect(
      printed(`function g(t) { let L = map(j => integrate(D(t^3, t)*s, s), 1..oo); L[1] }
print(g(s + 1))
function h(t) { integrate(D(t^3, t)*s, s) }
print(h(s + 1))`)
    ).toEqual(['3/4 * (s + 1)^4 - (s + 1)^3', '3/4 * (s + 1)^4 - (s + 1)^3']);
  });

  test('an index that is also a variable of the derivative', () => {
    expect(
      printed(`function g(c) { z => sum(c*D(c^3*s, c, s), (s, 1, 3)) }
print(g(s)(1))
function h(c) { let L = map(j => sum(c*D(c^3*s, c, s), (s, 1, 3)), 1..oo); c = 9; L[1] }
print(h(s))`)
    ).toEqual(['9s^3', '9s^3']);
  });

  test.each(['', 't = 9;'])(
    'a derivative in a local variable that also reads a parameter; %s',
    (later) => {
      const body = 'integrate(D(t^2*c^3, t)*s, s)';
      expect(
        printed(`function g(c) { let t = c + 1; let L = map(j => ${body}, 1..oo); ${later} L[1] }
function h(c) { let t = c + 1; ${body} }
print(simplify(g(s) - h(s)))
print(h(s))`)
      ).toEqual(['0', '2/5 * (s + 1) * s^5']);
    }
  );

  // A name in the value of a local variable is not the variable of the operator,
  // and a name in the argument of a call is.
  test.each([
    ['integrate(D(t^3, t)*s, s)', '3/2 * s^2 * (s + 1)^2'],
    ['integrate(D(t^3, t)*s, (s, 0, 1))', '3/2 * (s + 1)^2'],
    ['D(D(t^3, t)*s, s)', '3(s + 1)^2'],
  ])('a local variable in an undecided branch: %s', (body, expected) => {
    for (const code of [
      `let r = if q > 0 { ${body} } else { 0 }; t = 9; r`,
      `if q > 0 { ${body} } else { 0 }`,
    ]) {
      const ce = new ComputeEngine();
      const { value } = executeEpsil(
        ce,
        `function g(c) { let t = c; ${code} }\ng(s + 1)`
      );
      ce.assign('q', 1);
      expect(value!.evaluate().toString()).toBe(expected);
    }
  });

  test.each([
    'let r = if q > 0 { BODY } else { 0 }; r',
    'if q > 0 { BODY } else { 0 }',
  ])('a local variable and a parameter in one integral: %s', (code) => {
    const body = 'integrate(D(t^3, t)*D(c^2, c)*s, s)';
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `function g(c) { let t = c; ${code.replace('BODY', body)} }\ng(s + 1)`
    );
    ce.assign('q', 1);
    expect(value!.evaluate().subs({ s: 2 }).N().toString()).toBe('252');
  });

  test('a parameter in an undecided branch that is stored', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `function g(t) { let r = if q > 0 { integrate(D(t^3, t)*s, s) } else { 0 }; t = 9; r }
g(s + 1)`
    );
    ce.assign('q', 1);
    expect(value!.evaluate().toString()).toBe('3/4 * (s + 1)^4 - (s + 1)^3');
  });

  test('the integral of a derivative at a point', () => {
    expect(
      printed(`print(integrate(EvaluateAt(t => D(t^3*s, t), u), s))
print(integrate(EvaluateAt(t => D(t^3*s, t), u), (s, 0, 1)))`)
    ).toEqual(['3/2 * s^2 * u^2', '3/2 * u^2']);
  });

  test('a derivative at a point that is not taken draws no random number', () => {
    const next = (body: string) =>
      printed(`print(withRandomSeed(7, [${body}, random()])[2])`);
    expect(
      next(
        'integrate(if false { EvaluateAt(t => D(t^2, t), random()) } else { x }, x)'
      )
    ).toEqual(next('0'));
  });

  test('an unresolved derivative at a point stays in the integral', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      'integrate(EvaluateAt(t => D(f(t)*s, t), u), s)'
    );
    expect(value!.operator).toBe('Integrate');
  });

  test.each([
    ['sum(D(c^3, c)*s, (s, 1, 3))', '18s^2'],
    ['sum(integrate(D(c^3, c)*x*s, x), (s, 1, 3))', '9s^2 * x^2'],
    ['do { let s = 2; D(c^3, c)*s }', '6s^2'],
  ])('a call with an undecided branch: %s', (body, expected) => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `function g(c) { if q > 0 { ${body} } else { 0 } }\ng(s)`
    );
    expect(value!.operator).toBe('If');
    ce.assign('q', 1);
    expect(value!.evaluate().toString()).toBe(expected);
  });

  // The `s` of the argument is the variable of the inner operator, so the call
  // waits for the value of `q`.
  test.each([
    ['sum(integrate(D(c^3, c)*s, s), (s, 1, 3))', '147/2'],
    ['sum(c*integrate(D(c^3, c)*s, s), (s, 1, 3))', '147/2 * s'],
    ['sum(D(D(c^3, c)*s, s), (s, 1, 3))', '9s^2 + 36s'],
    ['do { let s = 2; integrate(D(c^3, c)*s, s) }', '12'],
  ])('an operator in the variable, below a binder: %s', (body, expected) => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `function g(c) { if q > 0 { ${body} } else { 0 } }\ng(s)`
    );
    expect(value!.toString()).toBe('g(s)');
    ce.assign('q', 1);
    expect(value!.evaluate().toString()).toBe(expected);
  });

  test('a function that a call returns', () => {
    expect(
      printed(`function g(c) { s => D(c^3, c)*s }
print(g(s)(2))`)
    ).toEqual(['6s^2']);
  });
});

describe('CE-4453: a derivative that receives a formula later, at a value', () => {
  test('the witness', () => {
    expect(
      printed(`function g(c) { let t = c; let L = map(x => D(x, t), map(k => k*t^2, 1..oo)); L[2] }
print(g(t + 1))
function h(c) { let t = c; let L = map(x => D(x, t), map(k => k*t^2, 1..3)); L[2] }
print(h(t + 1))`)
    ).toEqual(['4t + 8', '4t + 8']);
  });

  test('iterate', () => {
    expect(
      printed(`function g(c) { let t = c; let L = iterate(x => D(x, t), t^5); t = 9; take(L, 4) }
print(g(t + 1))`)
    ).toEqual(['[5(t + 2)^4,20(t + 3)^3,60(t + 4)^2,120t + 600]']);
  });

  // `x` receives `2e`, where `e` is a formula of the caller.
  // A name in the value of a local (`u`) is not the variable of the operator.
  const BODIES: [body: string, e: string, values: string[]][] = [
    ['D(x, t)', 't^3', ['150', '6s^2', '6(t + 1)^2', '[6,24]']],
    [
      'integrate(x, t)',
      't^3',
      ['625/2', '1/2 * s^4', '1/2 * (t + 1)^4', '[1/2,8]'],
    ],
    ['D(D(x, t)*t, t)', 't^3', ['450', '18s^2', '18(t + 1)^2', '[18,72]']],
    [
      'sum(D(x, t)*s, (s, 1, 3))',
      't^3',
      ['900', '36s^2', '36(t + 1)^2', '[36,144]'],
    ],
    ['do { let u = x; D(u*t, t) }', 't^2', ['2t^2', '2t^2', '2t^2', '2t^2']],
  ];

  describe.each(BODIES)('%s', (body, e, values) => {
    const calls = ['5', 's', 't + 1', '[1, 2]']
      .map((at) => `print(g(${at}, ${e}))`)
      .join('\n');
    test.each([
      [
        'a stored endless list',
        `let t = c; let L = map(x => ${body}, map(j => j*e, 1..oo)); t = 9; L[2]`,
      ],
      [
        'a stored finite list',
        `let t = c; let L = map(x => ${body}, [e, 2*e]); t = 9; L[2]`,
      ],
    ])('%s', (_, code) => {
      expect(printed(`function g(c, e) { ${code} }\n${calls}`)).toEqual(values);
    });

    test('a parameter, in a stored list, a returned list and a returned function', () => {
      expect(
        printed(`function g(t, e) { let L = map(x => ${body}, map(j => j*e, 1..oo)); t = 9; L[2] }
${calls}`)
      ).toEqual(values);
      expect(
        printed(`function r(t, e) { map(x => ${body}, map(j => j*e, 1..oo)) }
function g(c, e) { r(c, e)[2] }
${calls}`)
      ).toEqual(values);
      expect(
        printed(`function r(t) { x => ${body} }
function g(c, e) { r(c)(2*e) }
${calls}`)
      ).toEqual(values);
    });
  });

  test('a series', () => {
    expect(
      printed(`function g(c, e) { let t = c; let L = map(x => series(x, t, 0, 4), map(j => j*e, 1..oo)); t = 9; L[2] }
print(g(5, t^3))
print(g(t + 1, t^3))`)
    ).toEqual(['250', '2(t + 1)^3']);
  });

  test('two variables', () => {
    expect(
      printed(`function g(c, e) { let t = c; let u = c; let L = map(x => D(x, t, u), map(j => j*e, 1..oo)); t = 9; L[2] }
print(g(5, t^3*u^2))
print(g(t + 1, t^3*u^2))`)
    ).toEqual(['1500', '12(t + 1)^3']);
  });

  test('an integral or a series with no closed form keeps the point', () => {
    const at = (formula: string, point: string) =>
      `((t) => int(${formula} dt))|_(${point})`;
    expect(
      printed(`function r(t, e) { map(x => integrate(x, t), [e, 2*e]) }
print(r(5, sin(sin(t))))
function w(t, e) { [integrate(x, t) for x in [e, 2*e]] }
print(w(s, q(t)))
function g(c, e) { let t = c; let L = map(x => integrate(x, t), map(j => j*e, 1..oo)); t = 9; L[2] }
print(g(t + 1, q(t)))
function f(t) { x => t*integrate(x, t) + x }
print(f(5)(q(t)))
function k(x) { EvaluateAt(t => integrate(x, t), 5) }
print(k(q(t)))
function n(t) { x => integrate(integrate(x, t), t) }
print(n(5)(q(t)))
function u(t, e) { map(x => series(x, t, 0, 3), [e]) }
print(u(5, abs(t)))`)
    ).toEqual([
      `[${at('sin(sin(t))', '5')},2${at('sin(sin(t))', '5')}]`,
      `[${at('q(t)', 's')},2${at('q(t)', 's')}]`,
      `2${at('q(t)', 't + 1')}`,
      `q(t) + 5${at('q(t)', '5')}`,
      at('q(t)', '5'),
      at('int(q(t) dt)', '5'),
      '[((t) => Series(|t|, t, 0, 3))|_(5)]',
    ]);
  });

  // The formula is read in the variables of both operators.
  test.each([
    ['D(D(x, t), u)', '40'],
    ['D(integrate(x, t), u)', '500/3'],
    ['integrate(integrate(x, t), u)', '1000/9'],
    ['integrate(D(x, t), u)', '80/3'],
  ])(
    'an operator in another variable around the operator: %s',
    (body, value) => {
      expect(
        printed(`function f(t, u) { x => ${body} }
print(f(5, 2)(t^2*u^2))
function g(c, d, e) { let t = c; let u = d; let L = map(x => ${body}, map(j => j*e, 1..oo)); t = 9; u = 9; L[1] }
print(g(5, 2, t^2*u^2))`)
      ).toEqual([value, value]);
    }
  );

  test('an integral of the caller is not taken at the point', () => {
    expect(
      printed(`function k(x, y) { EvaluateAt(t => integrate(x, t) + y, 5) }
print(k(q(t), integrate(q(t), t)))
print(k(t^2, integrate(q(t), t)))
function g(x) { EvaluateAt(t => integrate(x, t), integrate(q(t), t)) }
print(g(q(t)))
print(g(t))
function b(x) { EvaluateAt((t, u) => if u == 1 { 0 } else { integrate(x, t) }, (integrate(q(t), t), 2)) }
print(b(q(t)))
function v(y) { x => EvaluateAt(t => integrate(x, t) + y, 5) }
print(v(integrate(q(t), t))(t))
function f(t) { x => integrate(x, t) }
print(f(integrate(q(t), t))(t))`)
    ).toEqual([
      'k(q(t), int(q(t) dt))',
      'k(t^2, int(q(t) dt))',
      'g(q(t))',
      '1/2 * int(q(t) dt)^2',
      'b(q(t))',
      'Apply((x) => ((t) => int(q(t) dt) + int(x))|_(5), t)',
      '1/2 * int(q(t) dt)^2',
    ]);
  });

  test('two lists saved at two values are not equal', () => {
    expect(
      printed(`function g(c) { let t = c; let L = map(x => D(x*t, t), 1..oo); t = 9; L }
print((g(5) == g(6)) == true)
function f(t) { x => D(x, t) }
print(f(5))`)
    ).not.toContain('true');
  });

  test('a local of a block around the derivative', () => {
    expect(
      printed(`function g(t) { map(j => do { let u = j; D(u*t^2, t) }, 1..3) }
print(g(5))
function h(t) { z => do { let u = z; D(u*t^2, t) } }
print(h(5)(3))
function k(c) { let t = c; let L = map(j => do { let u = j; D(u*t^2, t) }, 1..oo); t = 9; L[3] }
print(k(5))`)
    ).toEqual(['[10,20,30]', '30', '30']);
  });
});

describe('CE-4455: a bound of an index with the name of the symbol that the bound holds', () => {
  test('the witness', () => {
    expect(
      printed(`function g(c) { let t = c; let L = map(j => integrate(t*j, (t, 0, t)), 1..oo); t = 9; L[2] }
print(g(t))
function h(c) { let t = c; let L = map(j => sum(t*j, (t, 0, t)), 1..oo); t = 9; L[2] }
print(h(t))`)
    ).toEqual(['t^2', 'sum_(t=0)^(t)(2t)']);
  });

  test.each([
    ['integrate(t*j, (t, -t, t^2))', 't^4 - t^2'],
    ['integrate(t*k*j, (k, 0, t), (t, 0, t))', '1/2 * t^4'],
    ['sum(sum(t*j, (t, 0, t)), (t, 0, t))', 'sum_(t=0)^(t)(sum_(t=0)^(t)(2t))'],
    ['product(t*j, (t, 1, t))', 'prod_(t=1)^(t)(2t)'],
    ['[t*j for t in 1..t]', 'Comprehension(2t, Element(t, 1..t))'],
  ])('%s', (body, expected) => {
    expect(stored(body, 't', 'L[2]')).toEqual([expected]);
  });

  test('a bound that holds a number', () => {
    expect(stored('sum(t*j, (t, 0, t))', '5', 'L[2]')).toEqual(['30']);
    expect(stored('integrate(t*j, (t, 0, t))', '5', 'L[2]')).toEqual(['25']);
  });

  // The name of the index does not change which variable a bound reads.
  test.each(['k', 'x'])('a free bound in a sum over %s', (index) => {
    const sum = (ce: ComputeEngine, bound: Expression) =>
      ce.function('Sum', [
        ce.symbol(index),
        ce.function('Limits', [ce.symbol(index), ce.number(1), bound]),
      ]);
    // Assigned before the sum is made: the bound reads the variable.
    let ce = new ComputeEngine();
    let k = ce.symbol('k');
    ce.assign('k', 4);
    expect(sum(ce, k).evaluate().toString()).toBe('10');
    // A `k` of an inner scope is another variable.
    ce = new ComputeEngine();
    k = ce.symbol('k');
    ce.pushScope();
    ce.declare('k', { type: 'integer', value: 4 });
    expect(sum(ce, k).evaluate().toString()).toBe(
      `sum_(${index}=1)^(k)(${index})`
    );
    ce.popScope();
    // Also when the inner scope declares it after the sum is made.
    ce = new ComputeEngine();
    ce.pushScope();
    k = ce.symbol('k');
    ce.popScope();
    ce.pushScope();
    const made = sum(ce, k);
    ce.declare('k', { type: 'integer', value: 4 });
    expect(made.evaluate().toString()).toBe(`sum_(${index}=1)^(k)(${index})`);
    ce.popScope();
    // Also when the name is a function in the inner scope.
    ce = new ComputeEngine();
    k = ce.symbol('k');
    ce.pushScope();
    ce.declare('k', { signature: '(number) -> number' });
    expect(
      ce
        .expr(['Sum', index, ['Limits', index, 1, k]])
        .evaluate()
        .toString()
    ).toBe(`sum_(${index}=1)^(k)(${index})`);
    ce.popScope();
    // A block reads its local by name, and not for a symbol made before it.
    ce = new ComputeEngine();
    k = ce.symbol('k');
    const declared = ce.function('Declare', [k, 'integer', 3]);
    expect(
      ce
        .function('Block', [declared, sum(ce, k)])
        .evaluate()
        .toString()
    ).toBe(`sum_(${index}=1)^(k)(${index})`);
    expect(
      ce
        .expr([
          'Block',
          ['Declare', 'k', "'integer'", 3],
          ['Sum', index, ['Limits', index, 1, 'k']],
        ])
        .evaluate()
        .toString()
    ).toBe('6');
  });
});

describe('CE-4457: each call of a function that stores an endless list of derivatives', () => {
  test('the witness', () => {
    expect(
      printed(`function f(e, t) { let L = map(j => D(e, t), 1..oo); L[1] }
print(f(5t^4, t))
print(f(f(t^5, t), t))`)
    ).toEqual(['20t^3', '20t^3']);
    expect(
      printed(`function f(e, t) { let L = map(j => D(e, t), 1..oo); L[1] }
let r = f(t^5, t)
print(f(r, t))`)
    ).toEqual(['20t^3']);
  });

  // Each call reads the names of its own formula, whatever the first one was.
  test.each([
    ['D(e, t)', ['s', '20t^3', '20t^3', '3s * t^2']],
    ['integrate(e, t)', ['1/2 * s * t^2', 't^5', 't^5', '1/4 * s * t^4']],
    ['D(D(e, t)*t^2, t)', ['2s * t', '100t^4', '100t^4', '12s * t^3']],
    ['sum(D(e, t)*s, (s, 1, 2))', ['3s', '60t^3', '60t^3', '9s * t^2']],
  ])('%s', (body, expected) => {
    expect(
      printed(`function f(e) { let L = map(j => ${body}, 1..oo); L[1] }
print(f(s*t))
print(f(5t^4))
print(f(5t^4))
print(f(s*t^3))`)
    ).toEqual(expected);
  });

  test('an integral with bounds', () => {
    expect(
      printed(`function f(e) { let L = map(j => integrate(e, (t, 0, 1)), 1..oo); L[1] }
print(f(t^2))
print(f(t^3))`)
    ).toEqual(['1/3', '1/4']);
  });

  test('a function that a call returns', () => {
    expect(
      printed(`function g(e) { j => D(e, t) }
let a = g(t^2)
let b = g(t^3)
print(a(1))
print(b(1))
print(a(2))
print(g(t^3)(1))`)
    ).toEqual(['2t', '3t^2', '2t', '3t^2']);
  });

  test('the variable at other values', () => {
    expect(
      printed(`function f(e, t) { let L = map(j => D(e, t), 1..oo); L[1] }
print(f(5t^4, 2))
print(f(5t^4, t + 1))
print(f(5t^4, t))
print(f(5t^4, 2))`)
    ).toEqual(['160', '20(t + 1)^3', '20t^3', '160']);
  });
});
