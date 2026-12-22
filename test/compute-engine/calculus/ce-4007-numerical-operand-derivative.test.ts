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
