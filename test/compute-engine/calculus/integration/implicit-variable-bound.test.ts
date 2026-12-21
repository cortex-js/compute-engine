import { ComputeEngine } from '../../../../src/compute-engine.js';

// CE-3589. A limit that names no variable (`Limits(Nothing, a, b)`) binds the
// variable that the parameters of the integrand give it. A bound of a later
// limit that reads that variable reads the integration variable, not a global
// value with the same name.

const numeric = (e: { N(): { json: unknown } }) =>
  JSON.stringify(e.N().json, (_, v) =>
    Array.isArray(v) && v[0] === 'Measurement'
      ? Number(typeof v[1] === 'object' ? v[1].num : v[1])
      : v
  );

describe('Integral whose outer limit names no variable', () => {
  test('the witness of CE-3589, as written', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('[1/2,2]');
    expect(numeric(e)).toBe('["List",0.5,2]');
  });

  test('an integrand that reads both variables', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', ['Multiply', 'x', 'y'], 'x', 'y'],
      ['Limits', 'Nothing', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('[1/8,2]');
    expect(numeric(e)).toBe('["List",0.125,2]');
  });

  test('a scalar bound', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('1/2');
    expect(numeric(e)).toBe('0.5');
  });

  test('a bound that also reads a global value of another name', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('y', 2);
    const scalar = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'y', 0, ['Add', 'x', 'y']],
    ]);
    expect(scalar.evaluate().toString()).toBe('5/2');
    const list = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, ['Add', 'x', 'y']],
    ]);
    expect(list.evaluate().toString()).toBe('[5/2,6]');
    expect(numeric(list)).toBe('["List",2.5,6]');
  });

  // A binder of the bound with the name of the variable binds its own
  // variable: the global `x` that `g` reads keeps its value. `evaluate()`
  // gives `[1/2,2]` (CE-3657).
  test('a bound that binds the name of the variable', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('g', ce.box(['Function', 'x', 't']));
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, ['Apply', ['Function', ['g', 0], 'x'], 0]],
    ]);
    expect(numeric(e)).toBe('["List",5,10]');
  });

  // CE-3653. Each element of a list integrand is integrated over a limit
  // that names the variable of the function literal.
  test('the witness of CE-3653, as written', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Integrate',
      ['Function', ['List', 1, 2], 'x', 'y'],
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('[1/2,1]');
    expect(numeric(e)).toBe('["List",0.5,1]');
  });

  test('a list integrand, a global value and a list bound', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', ['List', 1, 2], 'x', 'y'],
      ['Limits', 'Nothing', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('[1/2,4]');
    expect(numeric(e)).toBe('["List",0.5,4]');
  });

  test('a list integrand where no limit names its variable', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Integrate',
      ['Function', ['List', 'x', ['Multiply', 2, 'y']], 'x', 'y'],
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'Nothing', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('[1/3,1/3]');
    const [a, b] = JSON.parse(numeric(e)).slice(1);
    expect(a).toBeCloseTo(1 / 3, 12);
    expect(b).toBeCloseTo(1 / 3, 12);
  });

  test('a tuple integrand', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Integrate',
      ['Function', ['Tuple', 1, 2], 'x', 'y'],
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('(1/2, 1)');
    expect(numeric(e)).toBe('["Tuple",0.5,1]');
  });

  // The variable of the limit is the parameter of the literal, not the
  // imaginary unit, which is not a valid integration variable.
  test('a parameter with the name of a library constant', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Integrate',
      ['Function', ['List', 1, 2], 'i'],
      ['Limits', 'Nothing', 0, 2],
    ]);
    expect(e.evaluate().toString()).toBe('[2,4]');
    expect(numeric(e)).toBe('["List",2,4]');
  });

  test('a bound of the first limit reads the global value of its name', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, 'x'],
      ['Limits', 'y', 0, 1],
    ]);
    expect(e.evaluate().toString()).toBe('5');
    expect(numeric(e)).toBe('5');
  });
});

// CE-3655. The bounds of a limit are outside the scope of its variable: a
// bound with the name of an integration variable that no other limit binds
// reads the global value of that name.
describe('Bound with the name of the variable of its own limit', () => {
  test('the witness of CE-3655, as written', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const a = ce.box([
      'Integrate',
      ['Function', 1, 'x'],
      ['Limits', 'Nothing', 0, 'x'],
    ]);
    expect(a.evaluate().toString()).toBe('5');
    expect(numeric(a)).toBe('5');
    const b = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, 'x'],
      ['Limits', 'y', 0, 1],
    ]);
    expect(b.evaluate().toString()).toBe('5');
    expect(numeric(b)).toBe('5');
  });

  test('an integrand that reads the variable', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', 'x', 'x'],
      ['Limits', 'Nothing', 0, ['Multiply', 2, 'x']],
    ]);
    expect(e.evaluate().toString()).toBe('50');
    expect(numeric(e)).toBe('50');
  });

  test('a later bound reads the variable of the first limit', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', 'y', 'x', 'y'],
      ['Limits', 'x', 0, 'x'],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('125/6');
    expect(Number(numeric(e))).toBeCloseTo(125 / 6, 12);
  });

  test('no limit names a variable', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, 'x'],
      ['Limits', 'Nothing', 0, 1],
    ]);
    expect(e.evaluate().toString()).toBe('5');
    expect(numeric(e)).toBe('5');
  });

  // The orientation of the limit of `x` decides the sign of the divergence
  // in `y`.
  test('a divergent integral', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const pole = ['Power', ['Subtract', 'y', 0.5], -2];
    const integral = (lower: number | string, upper: number | string) =>
      ce.box([
        'Integrate',
        ['Function', pole, 'x', 'y'],
        ['Limits', 'x', lower, upper],
        ['Limits', 'y', 0, 1],
      ]);
    expect(integral(0, 'x').evaluate().toString()).toBe('+oo');
    expect(integral(0, 'x').N().toString()).toBe('+oo');
    expect(integral('x', 0).evaluate().toString()).toBe('-oo');
    expect(integral('x', 0).N().toString()).toBe('-oo');
  });

  test('with no global value, the bound stays a symbol', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x'],
      ['Limits', 'Nothing', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('x');
  });
});
