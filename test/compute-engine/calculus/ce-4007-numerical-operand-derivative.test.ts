import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';
import { executeEpsil } from '../../../src/epsil';
import type { Expression } from '../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../src/math-json/types';

//
// CE-4007: the variable of `NIntegrate(D(F, t), 0, 1)` was chosen when the
// call was boxed. An Epsil program boxes the call before `let F = t^3` runs,
// so `F` was the variable and the integral of `D(F, t)` over `F` was 0. The
// evaluation makes the choice again when a name got a formula since then.
//

const T3: MathJsonExpression = ['Power', 't', 3];
const T2: MathJsonExpression = ['Power', 't', 2];

function printed(source: string): string[] {
  const lines: string[] = [];
  const ce = new ComputeEngine();
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  executeEpsil(ce, source);
  return lines;
}

/** The value of `call` in a program after `let F = value`. */
const withF = (value: string, call: string): number =>
  Number(printed(`let F = ${value}\nprint(${call})`)[0]);

/** `json` boxed before and after `F := value`, on two engines. */
function bothOrders(
  json: MathJsonExpression,
  value: MathJsonExpression
): Expression[] {
  const before = new ComputeEngine();
  const early = before.box(json);
  before.assign('F', before.box(value));
  const after = new ComputeEngine();
  after.assign('F', after.box(value));
  return [early, after.box(json)];
}

describe('CE-4007: a numerical operator over a formula of a named formula', () => {
  test.each([
    ['t^3', 'nIntegrate(D(F, t), 0, 1)', 1],
    ['t^3', 'nLimit(D(F, t), 1)', 3],
    ['t^3', 'nd(D(F, t), 1)', 6],
    ['t^2', 'nIntegrate(integrate(F, t), 0, 1)', 1 / 12],
    ['t^3', 'nIntegrate(series(F, t), 0, 1)', 0.25],
    ['t^3', 'nIntegrate(D(2F, t), 0, 1)', 2],
    ['t^3', 'nIntegrate(D(F*t, t), 0, 1)', 1],
    ['t^3', 'nIntegrate(D(F, t, t), 0, 1)', 3],
    ['t^3', 'nIntegrate(D(F, t) + t, 0, 1)', 1.5],
    ['t^3', 'nIntegrate(integrate(F, (t, 0, 1)), 0, 1)', 0.25],
    ['t^3', 'nIntegrate(limit(F, t, 1), 0, 1)', 1],
    ['t^3', 'nIntegrate(nIntegrate(D(F, t), 0, 1)*x, 0, 1)', 0.5],
    ['3', 'nIntegrate(D(F, t), 0, 1)', 0],
    ['t^3', 'nIntegrate(2F, 0, 1)', 0.5],
    ['s^2', 'nIntegrate(integrate(F, (s, 0, t)), 0, 1)', 1 / 12],
    ['t^3', 'nIntegrate(D(F, t) + D(evaluate(2)*t, t), 0, 1)', 3],
  ])('Epsil: let F = %s, then %s', (value, call, expected) => {
    expect(withF(value, call)).toBeCloseTo(expected, 7);
  });

  test.each([
    ['nIntegrate(F, 0, 1)', 0.25],
    ['nIntegrate(D(t^3, t), 0, 1)', 1],
    ['nIntegrate(evaluate(D(F, t)), 0, 1)', 1],
    ['nIntegrate((t) => D(F, t), 0, 1)', 1],
    ['integrate(D(F, t), (t, 0, 1))', 1],
    // A written parameter is the variable.
    ['nIntegrate((F) => D(F, t), 0, 1)', 0],
  ])('Epsil: %s is unchanged', (call, expected) => {
    expect(withF('t^3', call)).toBeCloseTo(expected, 12);
  });

  test.each([
    ['nIntegrate(integrate(y, (x, 0, 1)), 0, 1)', 0.5],
    ['nIntegrate(integrate(y, (x, 0, y)), 0, 1)', 1 / 3],
    ['nIntegrate(limit(y, x, 1), 0, 1)', 0.5],
    ['nLimit(integrate(y, (x, 0, 1)), 1)', 1],
  ])('Epsil: %s, where no name has a value', (call, expected) => {
    expect(withF('t^3', call)).toBeCloseTo(expected, 7);
  });

  test('Epsil: a local, a reassignment and a stored derivative', () => {
    expect(
      printed(`function g(b) { let F = t^3; nIntegrate(D(F, t), 0, b) }
print(g(2))
let F = t^3
let G = D(F, t)
print(nIntegrate(G, 0, 1))
print(nIntegrate(D(F, t), 0, 1))
F = t^2
print(nLimit(D(F, t), 3))
print([nIntegrate(D(F, t), 0, c) for c in 1..3])`)
    ).toEqual(['8', '1', '1', '6', '[1,4,9]']);
  });

  test.each<[MathJsonExpression, MathJsonExpression, number]>([
    [['NIntegrate', ['D', 'F', 't'], 0, 1], T3, 1],
    [['NLimit', ['D', 'F', 't'], 1], T3, 3],
    [['ND', ['D', 'F', 't'], 1], T3, 6],
    [['NIntegrate', ['Integrate', 'F', 't'], 0, 1], T2, 1 / 12],
    [['NIntegrate', ['D', ['Add', 'F', 't'], 't'], 0, 1], T3, 2],
    [['NIntegrate', ['Integrate', 'F', ['Limits', 't', 0, 1]], 0, 1], T3, 0.25],
    [['NIntegrate', ['Limit', 'F', 't', 1], 0, 1], T3, 1],
    // A number is not a formula: `F` stays the variable, in the two orders.
    [['NIntegrate', ['D', ['Multiply', 'F', 't'], 't'], 0, 1], 3, 0.5],
    [['NIntegrate', ['Limit', 'F', 't', 1], 0, 1], 3, 0.5],
    [['NIntegrate', ['Series', 'F', 't'], 0, 1], 3, 0.5],
  ])(
    'MathJSON: %j with F := %j, in the two orders',
    (json, value, expected) => {
      for (const expr of bothOrders(json, value)) {
        expect(expr.evaluate().re).toBeCloseTo(expected, 7);
        expect(expr.N().re).toBeCloseTo(expected, 7);
      }
    }
  );

  test.each<[string, MathJsonExpression, number]>([
    ['Limit', ['NIntegrate', ['D', 'F', 't'], 0, 1], 2],
    ['Limit', ['NLimit', ['D', 'F', 't'], 1], 6],
    ['Integrate', ['NIntegrate', ['D', 'F', 't'], 0, 1], 0.5],
    ['Integrate', ['NLimit', ['D', 'F', 't'], 1], 1.5],
    ['Series', ['NIntegrate', ['D', 'F', 't'], 0, 1], 2],
  ])('%s around %j, boxed after F := t^3', (operator, call, expected) => {
    const ce = new ComputeEngine();
    ce.assign('F', ce.box(T3));
    const body: MathJsonExpression = ['Multiply', 'x', call];
    const around: Record<string, MathJsonExpression> = {
      Limit: ['Limit', ['Function', body, 'x'], 2],
      Integrate: ['Integrate', body, ['Limits', 'x', 0, 1]],
      Series: ['Series', body, 'x'],
    };
    const value = ce.box(around[operator]).evaluate();
    expect(value.subs({ x: 2 }).N().re).toBeCloseTo(expected, 7);
  });

  test('Epsil: inside a symbolic operator', () => {
    expect(
      printed(`let F = t^3
print(limit(nIntegrate(D(F, t), 0, 1)*x, x, 2))
print(limit(nIntegrate(2F, 0, 1)*x, x, 2))
print(integrate(x*nIntegrate(2F, 0, 1), (x, 0, 1)))
print(integrate(x*nIntegrate(D(F, t), 0, 1), (x, 0, 1)))`)
    ).toEqual(['2', '1', '0.25', '0.5']);
  });

  test('a hidden formula of one name is not lost when another gained one', () => {
    const call: MathJsonExpression = [
      'NIntegrate',
      ['Multiply', 'G', ['Integrate', 'F', ['Limits', 't', 0, 1]]],
      0,
      1,
    ];
    const ce = new ComputeEngine();
    const alone = ce.box(call);
    const limit = ce.box([
      'Limit',
      ['Function', ['Multiply', 'x', call], 'x'],
      2,
    ]);
    ce.assign('F', ce.box(T3));
    ce.assign('G', ce.box(T2));
    expect(alone.evaluate().re).toBeCloseTo(1 / 12, 10);
    // The right value, or none.
    const value = limit.evaluate();
    if (value.operator !== 'Limit') expect(value.re).toBeCloseTo(1 / 6, 10);
  });

  test('one name lost its formula and another gained one', () => {
    const ce = new ComputeEngine();
    ce.assign('z', ce.box(T3));
    const expr = ce.box(['NIntegrate', ['Add', 'z', 'G'], 0, 1]);
    ce.assign('z', 3);
    ce.assign('G', ce.box(T2));
    expect(expr.evaluate().re).toBeCloseTo(10 / 3, 10);
  });

  test.each([
    ['nIntegrate(D(p, t), 0, 1)', 'g(t^3)', 1],
    ['nIntegrate(p, 0, 1)', 'g(t^3)', 0.25],
    ['nIntegrate(2p, 0, 1)', 'g(t^3)', 0.5],
    ['nLimit(p, 1)', 'g(t^3)', 1],
    ['nd(p, 1)', 'g(t^3)', 3],
    ['nd(D(p, t), 1)', 'g(t^3)', 6],
    ['limit(x*nIntegrate(D(p, t), 0, 1), x, 2)', 'g(t^3)', 2],
    ['integrate(x*nIntegrate(2p, 0, 1), (x, 0, 1))', 'g(t^3)', 0.25],
    // An inner integral binds its variable in the formula.
    ['nIntegrate(integrate(p, (t, 0, 2)), 0, 1)', 'g(t^3)', 4],
    ['nIntegrate(sum(p*k, (k, 1, 2)), 0, 1)', 'g(k^2)', 1],
    // A local is not the name of the caller.
    ['let t = 5; nIntegrate(p*t, 0, 1)', 'g(t^2)', 5 / 3],
    // A number is not a formula, and a written parameter is the variable.
    ['nIntegrate(p, 0, 1)', 'g(5)', 5],
    ['nIntegrate(p^2, 0, 1)', 'g(5)', 1 / 3],
    ['nIntegrate((p) => p^2, 0, 1)', 'g(t^3)', 1 / 3],
  ])('CE-4042: %s of a parameter, in %s', (body, call, expected) => {
    const lines = printed(`function g(p) { ${body} }\nprint(${call})`);
    expect(Number(lines[0])).toBeCloseTo(expected, 7);
  });

  test.each([
    ['nIntegrate(p*x, 0, 1)', 1],
    ['nIntegrate(p + x, 0, 1)', 10 / 3],
    ['nLimit(p + x, 1)', 4],
    ['nd(p*x, 1)', 6],
  ])(
    'CE-4042: %s does not depend on the name in the argument',
    (body, value) => {
      const lines = printed(`function g(p, x) { ${body} }
print(g(t^2, 3))
print(g(x^2, 3))`);
      for (const line of lines) expect(Number(line)).toBeCloseTo(value, 7);
      expect(lines).toHaveLength(2);
    }
  );

  test.each([
    'nIntegrate(p*x, 0, 1)',
    'nIntegrate(p, 0, x)',
    'nLimit(p + x, 1)',
    'nd(p*x, 1)',
  ])('CE-4042: %s does not read a name of the caller', (body) => {
    // `a` is the variable, and the other name has no value.
    const [t, x] = printed(`function g(p, x) { ${body} }
print(g(a*t^2, 3))
print(g(a*x^2, 3))`);
    expect(t).toMatch(/^(NaN|ND\()/);
    // The same result, with the name that the caller wrote.
    expect(x.replace('x^2', 't^2')).toBe(t);
  });

  test('CE-4042: a renamed name of the caller keeps its place in the order', () => {
    // `x` comes before `x0`, and so does its new name.
    const lines =
      printed(`function g(p, x) { let x0 = 2; nIntegrate(p*x0, 0, 1) }
print(g(t^2, 3))
print(g(x^2, 3))`);
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(Number(line)).toBeCloseTo(2 / 3, 7);
  });

  test('CE-4042: a name of the caller is not the list of the function', () => {
    const [line] = printed(`function g(p, x) { nIntegrate(p, 0, 1) }
print(g(x^2, [1, 2]))`);
    expect(Number(line)).toBeCloseTo(1 / 3, 7);
  });

  test('nd of a written point or list of formulas has a value', () => {
    const lines = printed(`let F = t^2
print(nd((F, 2F), 1))
print(nd([F, 2F], 1))`);
    expect(lines[0]).toMatch(/^\(2.*, 4/);
    expect(lines[1]).toMatch(/^\[2.*,4/);
  });

  test.each([
    ['nIntegrate(a*x, 0, 1)', 1.5],
    ['nLimit(a*x, 2)', 6],
    ['nd(a*x^2, 1)', 6],
    // The parameter is the variable when there is no other name.
    ['nIntegrate(a^2, 0, 1)', 1 / 3],
  ])('a parameter is the variable of %s only as the last choice', (body, v) => {
    const [named, literal] = printed(`function g(a) { ${body} }
let h = (a) => ${body}
print(g(3))
print(h(3))`);
    expect(Number(named)).toBeCloseTo(v, 7);
    expect(Number(literal)).toBeCloseTo(v, 7);
  });

  test.each([
    ['nd(x^2*y, x)', 30],
    ['nIntegrate(x^2*y, 0, x)', 45],
    ['nLimit(y*x^2, x)', 45],
  ])('a parameter in the point or a bound is the variable of %s', (body, v) => {
    const [line] = printed(`let y = 5
function g(x) { ${body} }
print(g(3))`);
    expect(Number(line)).toBeCloseTo(v, 7);
  });

  test('CE-4042: the index of a sum is not the parameter of that name', () => {
    const [line] = printed(`function g(p, x) {
  nIntegrate(sum(p, (p, 1, 2))*x, 0, 1)
}
print(g(x^2, 3))`);
    expect(Number(line)).toBeCloseTo(1.5, 7);
  });

  test.each([
    ['sum(nIntegrate(a*x, 0, 1), (a, 1, 2))', [1.5]],
    ['product(nIntegrate(a*x, 0, 1), (a, 1, 2))', [0.5]],
    ['sum(nIntegrate(a*b*x, 0, 1), (a, 1, 2), (b, 1, 2))', [4.5]],
    ['[nIntegrate(a*x, 0, 1) for a in 1..2]', [0.5, 1]],
    ['[nLimit(a*x, 2) for a in 1..2]', [2, 4]],
    ['[nd(a*x^2, 1) for a in 1..2]', [2, 4]],
    // The index is the variable when there is no other name, or when it is
    // written in the point or a bound.
    ['sum(nIntegrate(k^2, 0, 1), (k, 1, 2))', [2 / 3]],
    ['[nd(x^2*y, x) for x in 1..2]', [10, 20]],
    ['[nIntegrate(x^2*y, 0, x) for x in 1..2]', [5 / 3, 40 / 3]],
  ])('an index is the variable only as the last choice: %s', (call, values) => {
    const [line] = printed(`let y = 5\nprint(${call})`);
    const actual = line.replace(/[[\]]/g, '').split(',').map(Number);
    expect(actual).toHaveLength(values.length);
    actual.forEach((v, i) => expect(v).toBeCloseTo(values[i], 7));
  });

  test.each(['a', 'c'])(
    'a name of a stored formula is not the index %s of the comprehension',
    (index) => {
      expect(
        printed(`let F = a*t^2
print([nIntegrate(2F, 0, 1) for ${index} in 1..2])`)
      ).toEqual(['[NaN,NaN]']);
    }
  );

  test('the index of a loop is not the variable', () => {
    const [line] = printed(`let s = 0
for a in 1..2 { s = s + nIntegrate(a*x, 0, 1) }
print(s)`);
    expect(Number(line)).toBeCloseTo(1.5, 7);
  });

  test('the parameter of a callback is not the variable', () => {
    expect(printed('print(map(a => nIntegrate(a*x, 0, 1), [1, 2]))')).toEqual([
      '[0.5,1]',
    ]);
  });

  test('compiled code uses the same variable', () => {
    const ce = new ComputeEngine();
    const f = ce.expr([
      'Function',
      ['NIntegrate', ['Multiply', 'a', 'x'], 0, 1],
      'a',
    ]);
    const compiled = compile(f, { to: 'javascript' });
    expect(compiled?.success).toBe(true);
    expect((compiled!.run as (a: number) => number)(3)).toBeCloseTo(1.5, 7);
  });

  test('CE-4042: nd of a point or a list stays unevaluated', () => {
    expect(
      printed(`function g(p) { nd(2p, 1) }\nprint(g((t, t^2)))`)[0]
    ).toMatch(/^ND\(/);
  });

  test('CE-4042: each call reads its own argument', () => {
    expect(
      printed(`function g(p) { nIntegrate(D(p, t), 0, 1) }
function h(q) { g(2q) }
print([g(t^2), g(3), g(5t^3), g(s^3)])
print(h(t^3))`)
    ).toEqual(['[1,0,5,0]', '2']);
  });

  test('the choice follows a reassignment', () => {
    const ce = new ComputeEngine();
    const expr = ce.box(['NIntegrate', ['D', 'F', 't'], 0, 1]);
    // With no value, `F` is the variable and `t` is free.
    expect(expr.unknowns).toEqual(['t']);
    const value = (f: MathJsonExpression) => {
      ce.assign('F', ce.box(f));
      return expr.evaluate().re;
    };
    expect(value(3)).toBeCloseTo(0, 12);
    expect(value(T3)).toBeCloseTo(1, 12);
    expect(value(['Power', 's', 3])).toBeCloseTo(0, 12);
    expect(value(['Multiply', 5, T2])).toBeCloseTo(5, 12);
  });

  test('a call that stays unevaluated keeps the choice open', () => {
    const ce = new ComputeEngine();
    const residual = ce.box(['NIntegrate', ['D', 'F', 't'], 0, 'b']).evaluate();
    expect(residual.operator).toBe('NIntegrate');
    ce.assign('F', ce.box(T3));
    ce.assign('b', 2);
    expect(residual.evaluate().re).toBeCloseTo(8, 10);
  });

  test('compiled code declines or gives the value of the interpreter', () => {
    const run = (expr: Expression, to: string): number | undefined => {
      let result;
      try {
        result = compile(expr, { to, fallback: false });
      } catch {
        return undefined;
      }
      return (result.run as (vars: object) => number)({});
    };
    for (const json of [
      ['NIntegrate', ['D', 'F', 't'], 0, 1],
      ['ND', ['D', 'F', 't'], 1],
      ['NIntegrate', ['Integrate', 'F', 't'], 0, 1],
    ] as MathJsonExpression[])
      for (const [i, expr] of bothOrders(json, T3).entries())
        for (const to of ['javascript', 'interval-js', 'glsl']) {
          const value = run(expr, to);
          if (i === 0 || value === undefined) expect(value).toBeUndefined();
          else if (typeof value === 'number')
            expect(value).toBeCloseTo(expr.evaluate().re, 7);
        }
    // No name with a later value: the variable is chosen at boxing.
    const ce = new ComputeEngine();
    expect(
      run(ce.box(['NIntegrate', ['D', T3, 't'], 0, 1]), 'javascript')
    ).toBeCloseTo(1, 10);
    expect(
      run(
        ce.box([
          'NIntegrate',
          ['Integrate', ['Multiply', 'x', 'y'], ['Limits', 'x', 0, 1]],
          0,
          1,
        ]),
        'javascript'
      )
    ).toBeCloseTo(0.25, 10);
    expect(
      run(
        ce.box([
          'NIntegrate',
          ['Integrate', ['Power', 'y', 2], ['Limits', 'x', 0, 1]],
          0,
          1,
        ]),
        'javascript'
      )
    ).toBeCloseTo(1 / 3, 10);
    const f = ce.box([
      'Function',
      ['NIntegrate', ['D', ['Multiply', 'a', T2], 't'], 0, 1],
      'a',
      't',
    ]);
    expect(() =>
      compile(f, { to: 'javascript', fallback: false })
    ).not.toThrow();
  });
});
