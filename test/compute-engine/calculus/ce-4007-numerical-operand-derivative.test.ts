import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';
import { executeEpsil } from '../../../src/epsil';
import type { Expression } from '../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../src/math-json/types';

//
// A numerical operator names its variable, as in `nIntegrate(e, (t, 0, 1))`. Every
// `t` in `e`, and in the formulas that `e` reads, is the variable, whether the
// formula was stored before or after the call was boxed (`docs/SCOPING-MODEL.md`,
// "Operators that expect a function").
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

const T01: MathJsonExpression = ['Limits', 't', 0, 1];

describe('CE-4007: a numerical operator over a formula of a named formula', () => {
  test.each([
    ['t^3', 'nIntegrate(F, (t, 0, 1))', 0.25],
    ['t^3', 'nIntegrate(D(F, t), (t, 0, 1))', 1],
    ['t^3', 'nLimit(D(F, t), t, 1)', 3],
    ['t^3', 'nd(D(F, t), t, 1)', 6],
    ['t^2', 'nIntegrate(integrate(F, t), (t, 0, 1))', 1 / 12],
    ['t^3', 'nIntegrate(series(F, t), (t, 0, 1))', 0.25],
    ['t^3', 'nIntegrate(D(2F, t), (t, 0, 1))', 2],
    ['t^3', 'nIntegrate(D(F*t, t), (t, 0, 1))', 1],
    ['t^3', 'nIntegrate(D(F, t, t), (t, 0, 1))', 3],
    ['t^3', 'nIntegrate(D(F, t) + t, (t, 0, 1))', 1.5],
    // The inner operator has its own variable.
    ['t^3', 'nIntegrate(integrate(F, (t, 0, 1)), (t, 0, 1))', 0.25],
    ['t^3', 'nIntegrate(limit(F, t, 1), (t, 0, 1))', 1],
    ['t^3', 'nIntegrate(nIntegrate(D(F, t), (t, 0, 1))*x, (x, 0, 1))', 0.5],
    ['3', 'nIntegrate(D(F, t), (t, 0, 1))', 0],
    ['s^2', 'nIntegrate(integrate(F, (s, 0, t)), (t, 0, 1))', 1 / 12],
    // With no named variable, the one name in the expression is the parameter, and
    // `evaluate` is replaced by its value first.
    ['t^3', 'nIntegrate(D(t^3, t), 0, 1)', 1],
    ['t^3', 'nIntegrate(evaluate(D(F, t)), 0, 1)', 1],
    ['t^3', 'nIntegrate(2F, 0, 1)', 1],
    // A symbolic operator in a function names the `t` of `F`.
    ['t^3', 'nIntegrate((t) => D(F, t), 0, 1)', 1],
    ['t^3', 'nIntegrate((F) => D(F, t), 0, 1)', 0],
    ['t^3', 'integrate(D(F, t), (t, 0, 1))', 1],
  ])('Epsil: let F = %s, then %s', (value, call, expected) => {
    expect(withF(value, call)).toBeCloseTo(expected, 7);
  });

  test.each([
    ['nIntegrate(D(F, t), 0, 1)', 'callback-arity'],
    ['nLimit(D(F, t), 1)', 'callback-arity'],
    ['nd(D(F, t), 1)', 'callback-arity'],
    ['nIntegrate(F, 0, 1)', 'incompatible-type'],
  ])('Epsil: %s names no variable, and is an error', (call, code) => {
    const { value } = executeEpsil(new ComputeEngine(), `let F = t^3\n${call}`);
    expect(value!.toString()).toContain(code);
  });

  test.each([
    ['nIntegrate(integrate(y, (x, 0, 1)), 0, 1)', 0.5],
    ['nIntegrate(integrate(y, (x, 0, y)), 0, 1)', 1 / 3],
    ['nIntegrate(limit(y, x, 1), 0, 1)', 0.5],
    ['nLimit(integrate(y, (x, 0, 1)), 1)', 1],
  ])('Epsil: %s, where an inner operator binds the other name', (call, v) => {
    expect(withF('t^3', call)).toBeCloseTo(v, 7);
  });

  test('Epsil: a local, a reassignment and a stored derivative', () => {
    expect(
      printed(`function g(b) { let F = t^3; nIntegrate(D(F, t), (t, 0, b)) }
print(g(2))
let F = t^3
let G = D(F, t)
print(nIntegrate(G, (t, 0, 1)))
F = t^2
print(nLimit(D(F, t), t, 3))
print([nIntegrate(D(F, t), (t, 0, c)) for c in 1..3])`)
    ).toEqual(['8', '1', '6', '[1,4,9]']);
  });

  test.each<[MathJsonExpression, MathJsonExpression, number]>([
    [['NIntegrate', ['D', 'F', 't'], T01], T3, 1],
    [['NLimit', ['D', 'F', 't'], 't', 1], T3, 3],
    [['ND', ['D', 'F', 't'], 't', 1], T3, 6],
    [['NIntegrate', ['Integrate', 'F', 't'], T01], T2, 1 / 12],
    [['NIntegrate', ['D', ['Add', 'F', 't'], 't'], T01], T3, 2],
    [['NIntegrate', ['Limit', 'F', 't', 1], T01], T3, 1],
    [['NIntegrate', ['D', ['Multiply', 'F', 't'], 't'], T01], 3, 3],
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
    ['Limit', ['NIntegrate', ['D', 'F', 't'], T01], 2],
    ['Limit', ['NLimit', ['D', 'F', 't'], 't', 1], 6],
    ['Integrate', ['NIntegrate', ['D', 'F', 't'], T01], 0.5],
    ['Integrate', ['NLimit', ['D', 'F', 't'], 't', 1], 1.5],
    ['Series', ['NIntegrate', ['D', 'F', 't'], T01], 2],
  ])('%s around %j', (operator, call, expected) => {
    const ce = new ComputeEngine();
    ce.assign('F', ce.box(T3));
    const body: MathJsonExpression = ['Multiply', 'x', call];
    const around: Record<string, MathJsonExpression> = {
      Limit: ['Limit', body, 'x', 2],
      Integrate: ['Integrate', body, ['Limits', 'x', 0, 1]],
      Series: ['Series', body, 'x'],
    };
    const value = ce.box(around[operator]).evaluate();
    expect(value.subs({ x: 2 }).N().re).toBeCloseTo(expected, 7);
  });

  test.each([
    ['nIntegrate(D(p, t), (t, 0, 1))', 'g(t^3)', 1],
    ['nIntegrate(p, (t, 0, 1))', 'g(t^3)', 0.25],
    ['nLimit(p, t, 1)', 'g(t^3)', 1],
    ['nd(D(p, t), t, 1)', 'g(t^3)', 6],
    ['limit(x*nIntegrate(D(p, t), (t, 0, 1)), x, 2)', 'g(t^3)', 2],
    ['nIntegrate(integrate(p, (t, 0, 2)), (t, 0, 1))', 'g(t^3)', 4],
    ['nIntegrate(sum(p*k, (k, 1, 2)), (t, 0, 1))', 'g(t^2)', 1],
    // The index is separate from the `k` of the argument.
    ['nIntegrate(sum(p*k, (k, 1, 2)), (k, 0, 1))', 'g(k^2)', 1],
    // The value of a local with the name of the variable is not read.
    ['let t = 5; nIntegrate(p*t, (t, 0, 1))', 'g(t^2)', 0.25],
    ['nIntegrate(p, (t, 0, 1))', 'g(5)', 5],
    // An expression that names no variable is a function of `p`, also when the
    // parameter `p` has a value.
    ['nIntegrate(p^2, 0, 1)', 'g(5)', 1 / 3],
    ['nIntegrate((p) => p^2, 0, 1)', 'g(t^3)', 1 / 3],
  ])('CE-4042: %s of a parameter, in %s', (body, call, expected) => {
    const lines = printed(`function g(p) { ${body} }\nprint(${call})`);
    expect(Number(lines[0])).toBeCloseTo(expected, 7);
  });

  test.each([
    // `x` is the variable: the `x` of the argument, and not the parameter 3.
    ['nIntegrate(p*x, (x, 0, 1))', 'g(x^2, 3)', 0.25],
    // `x` is a name with the value 3.
    ['nIntegrate(p*x, (t, 0, 1))', 'g(t^2, 3)', 1],
    ['nLimit(p + x, t, 1)', 'g(t^2, 3)', 4],
    ['nIntegrate(p, (x, 0, x))', 'g(x^2, 3)', 9],
    ['nIntegrate(sum(p, (p, 1, 2))*x, (x, 0, 1))', 'g(x^2, 3)', 1.5],
  ])('CE-4042: %s with a second parameter, in %s', (body, call, expected) => {
    const [line] = printed(`function g(p, x) { ${body} }\nprint(${call})`);
    expect(Number(line)).toBeCloseTo(expected, 7);
  });

  test('nd of a point or a list of formulas has a value', () => {
    const lines = printed(`let F = t^2
print(nd((F, 2F), t, 1))
print(nd([F, 2F], t, 1))
function g(p) { nd(2p, t, 1) }
print(g((t, t^2)))`);
    // A point gives a point, and a list a list.
    expect(lines.map((x) => x[0])).toEqual(['(', '[', '(']);
    const values = lines.map((x) => x.match(/[\d.]+/g)!.map(Number));
    for (const [first, second] of values) {
      expect(first).toBeCloseTo(2, 7);
      expect(second).toBeCloseTo(4, 7);
    }
  });

  test.each([
    ['sum(nIntegrate(a*x, (x, 0, 1)), (a, 1, 2))', [1.5]],
    ['product(nIntegrate(a*x, (x, 0, 1)), (a, 1, 2))', [0.5]],
    ['[nIntegrate(a*x, (x, 0, 1)) for a in 1..2]', [0.5, 1]],
    ['[nd(a*x^2, x, 1) for a in 1..2]', [2, 4]],
    ['map(a => nIntegrate(a*x, (x, 0, 1)), [1, 2])', [0.5, 1]],
    ['sum(nIntegrate(k^2, 0, 1), (k, 1, 2))', [2 / 3]],
    // The bound and the point are ordinary arguments, and read the index.
    ['[nIntegrate(x^2*y, (x, 0, x)) for x in 1..2]', [5 / 3, 40 / 3]],
    ['[nd(x^2*y, x, x) for x in 1..2]', [10, 20]],
  ])('an index around the operator: %s', (call, values) => {
    const [line] = printed(`let y = 5\nprint(${call})`);
    const actual = line.replace(/[[\]]/g, '').split(',').map(Number);
    expect(actual).toHaveLength(values.length);
    actual.forEach((v, i) => expect(v).toBeCloseTo(values[i], 7));
  });

  test('the index of a loop has its value', () => {
    const [line] = printed(`let s = 0
for a in 1..2 { s = s + nIntegrate(a*x, (x, 0, 1)) }
print(s)`);
    expect(Number(line)).toBeCloseTo(1.5, 7);
  });

  test('CE-4042: each call reads its own argument', () => {
    expect(
      printed(`function g(p) { nIntegrate(D(p, t), (t, 0, 1)) }
function h(q) { g(2q) }
print([g(t^2), g(3), g(5t^3), g(s^3)])
print(h(t^3))`)
    ).toEqual(['[1,0,5,0]', '2']);
  });

  test('a new value of the formula gives a new result', () => {
    const ce = new ComputeEngine();
    const expr = ce.box(['NIntegrate', ['D', 'F', 't'], T01]);
    expect(expr.unknowns).toEqual(['F']);
    const value = (f: MathJsonExpression) => {
      ce.assign('F', ce.box(f));
      return expr.evaluate().re;
    };
    expect(value(3)).toBeCloseTo(0, 12);
    expect(value(T3)).toBeCloseTo(1, 12);
    expect(value(['Power', 's', 3])).toBeCloseTo(0, 12);
    expect(value(['Multiply', 5, T2])).toBeCloseTo(5, 12);
  });

  test('a call that waits for a bound', () => {
    const ce = new ComputeEngine();
    ce.assign('F', ce.box(T3));
    const residual = ce
      .box(['NIntegrate', ['D', 'F', 't'], ['Limits', 't', 0, 'b']])
      .evaluate();
    expect(residual.operator).toBe('NIntegrate');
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
      ['NIntegrate', ['D', 'F', 't'], T01],
      ['ND', ['D', 'F', 't'], 't', 1],
      ['NIntegrate', ['Integrate', 'F', 't'], T01],
    ] as MathJsonExpression[])
      for (const expr of bothOrders(json, T3))
        for (const to of ['javascript', 'interval-js', 'glsl']) {
          const value = run(expr, to);
          if (typeof value === 'number')
            expect(value).toBeCloseTo(expr.evaluate().re, 7);
        }
    const ce = new ComputeEngine();
    const js = (json: MathJsonExpression) => run(ce.box(json), 'javascript');
    expect(js(['NIntegrate', ['D', T3, 't'], 0, 1])).toBeCloseTo(1, 10);
    expect(js(['NIntegrate', ['D', T3, 't'], T01])).toBeCloseTo(1, 10);
    expect(
      js([
        'NIntegrate',
        ['Integrate', ['Multiply', 'x', 'y'], ['Limits', 'x', 0, 1]],
        0,
        1,
      ])
    ).toBeCloseTo(0.25, 10);
    const f = ce.box([
      'Function',
      ['NIntegrate', ['Multiply', 'a', 'x'], ['Limits', 'x', 0, 1]],
      'a',
    ]);
    const compiled = compile(f, { to: 'javascript' });
    expect(compiled?.success).toBe(true);
    expect((compiled!.run as (a: number) => number)(3)).toBeCloseTo(1.5, 7);
  });
});
