import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

// A name that holds a formula, as the first operand of an operator that expects a
// function (`docs/SCOPING-MODEL.md`, "Operators that expect a function"). With a
// variable named, the formula is about that name. With no variable named, a name
// alone is the name of a function, and a formula is not one.

const ONE_MINUS_COS_1 = 1 - Math.cos(1);

function engineWithG(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('G', ce.parse('\\sin(x)'));
  return ce;
}

describe('A name that holds a formula', () => {
  test.each([
    [['Limit', 'G', 0]],
    [['NLimit', 'G', 0]],
    [['ND', 'G', 1]],
    [['NIntegrate', 'G', 0, 1]],
    [['Integrate', 'G']],
    [['Integrate', 'G', ['Limits', 'Nothing', 0, 1]]],
  ])('%j is a type error', (json) => {
    const ce = engineWithG();
    expect(ce.box(json as never).evaluate().operator).toBe('Error');
  });

  test('a list or a number is not a function either', () => {
    const ce = new ComputeEngine();
    ce.assign('P', ce.box(['List', ['Cos', 't'], ['Sin', 't']]));
    ce.assign('c', 5);
    expect(ce.box(['ND', 'P', 1]).evaluate().operator).toBe('Error');
    expect(ce.box(['Limit', 'c', 0]).evaluate().operator).toBe('Error');
  });

  test.each([
    [['Limit', 'G', 'x', 0], 0],
    [['NLimit', 'G', 'x', 0], 0],
    [['ND', 'G', 'x', 1], Math.cos(1)],
    [['NIntegrate', 'G', ['Limits', 'x', 0, 1]], ONE_MINUS_COS_1],
    [['Integrate', 'G', ['Limits', 'x', 0, 1]], ONE_MINUS_COS_1],
    // An explicit read supplies the same formula for a named variable.
    [['Limit', ['Evaluate', 'G'], 'x', 0], 0],
    [['NLimit', ['Evaluate', 'G'], 'x', 0], 0],
    [['ND', ['Evaluate', 'G'], 'x', 1], Math.cos(1)],
    [['NIntegrate', ['Evaluate', 'G'], ['Limits', 'x', 0, 1]], ONE_MINUS_COS_1],
    [
      ['Integrate', ['Evaluate', 'G'], ['Limits', 'x', 0, 1]],
      ONE_MINUS_COS_1,
    ],
  ])('%j', (json, expected) => {
    const ce = engineWithG();
    // A name whose value is another name that holds the formula.
    ce.assign('H', ce.box('G'));
    for (const name of ['G', 'H']) {
      const text = JSON.stringify(json).replace('"G"', `"${name}"`);
      const expr = ce.box(JSON.parse(text));
      expect(expr.evaluate().N().re).toBeCloseTo(expected as number, 8);
    }
  });

  test('from LaTeX', () => {
    const ce = engineWithG();
    const text = (latex: string) => ce.parse(latex).evaluate().toString();
    expect(text('\\int_0^1 G\\,dx')).toBe('1 - cos(1)');
    expect(text('\\int_0^1 \\operatorname{Evaluate}(G)\\,dx')).toBe('1 - cos(1)');
    expect(text('\\int \\operatorname{Evaluate}(G)\\,dx')).toBe('-cos(x)');
    // `G` is the variable, and its value is not read.
    expect(text('\\int_0^1 G\\,dG')).toBe('1/2');
  });

  test('the value is read at evaluation: boxed before the assignment', () => {
    const ce = new ComputeEngine();
    const integral = ce.parse('\\int_0^1 \\operatorname{Evaluate}(G)\\,dx');
    const limit = ce.box(['Limit', ['Evaluate', 'G'], 'x', 0]);
    const nd = ce.box(['ND', 'G', 'x', 1]);
    ce.assign('G', ce.parse('\\sin(x)'));
    expect(integral.N().re).toBeCloseTo(ONE_MINUS_COS_1, 12);
    expect(limit.N().re).toBe(0);
    expect(nd.evaluate().re).toBeCloseTo(Math.cos(1), 8);
  });

  test('the variable is bound: a value of x does not change it', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 4);
    ce.assign('G', ce.hold(['Sin', 'x']));
    expect(
      ce.parse('\\int_0^1 \\operatorname{ReleaseHold}(G)\\,dx').N().re
    ).toBeCloseTo(ONE_MINUS_COS_1, 12);
  });

  test('two named variables bind both names of a stored value', () => {
    const ce = new ComputeEngine();
    ce.assign('P', ce.parse('x y'));
    // ∫₀² ∫₀¹ x·y dx dy = 1/2 · 2 = 1
    expect(
      ce
        .box([
          'Integrate',
          ['Evaluate', 'P'],
          ['Limits', 'x', 0, 1],
          ['Limits', 'y', 0, 2],
        ])
        .N().re
    ).toBeCloseTo(1, 12);
  });

  test('the written name and a requested name are free for subs()', () => {
    const ce = engineWithG();
    const integral = ce.parse('\\int_0^1 G\\,dx');
    expect(integral.subs({ G: 2 }).N().re).toBeCloseTo(2, 12);
  });
});

describe('A name that names a function', () => {
  test('with a function as its value', () => {
    const ce = new ComputeEngine();
    ce.parse('g(t) := t^2').evaluate();
    expect(ce.box(['Limit', 'g', 2]).N().re).toBe(4);
    expect(ce.box(['NIntegrate', 'g', 0, 1]).evaluate().re).toBeCloseTo(
      1 / 3,
      10
    );
    expect(ce.box(['ND', 'Sin', 1]).evaluate().re).toBeCloseTo(Math.cos(1), 8);
  });

  test('with no value, the operator waits for the function', () => {
    const ce = new ComputeEngine();
    const integral = ce.parse('\\int_0^1 u');
    expect(integral.evaluate().operator).toBe('Integrate');
    ce.parse('u(t) := t').evaluate();
    expect(integral.evaluate().toString()).toBe('1/2');
  });

  test('a value that is a name with no value is not a formula', () => {
    const ce = new ComputeEngine();
    ce.assign('G', ce.box('x'));
    for (const json of [
      ['ND', 'G', 1],
      ['NIntegrate', 'G', 0, 1],
      ['Limit', 'G', 3],
    ])
      expect(ce.box(json as never).evaluate().re).toBeNaN();
  });

  test('two names that hold each other end', () => {
    const ce = new ComputeEngine();
    ce.assign('G', ce.box('H'));
    ce.assign('H', ce.box('G'));
    expect(() => ce.parse('\\int_0^1 G').N()).not.toThrow();
  });

  test('a parameter', () => {
    const ce = new ComputeEngine();
    ce.parse('f(t) := \\int_0^1 t').evaluate();
    expect(ce.box(['f', 'Sin']).evaluate().toString()).toBe('1 - cos(1)');
    expect(ce.parse('f(\\sin(x))').evaluate().operator).toBe('Error');
  });
});

test('Epsil: a local that holds a formula', () => {
  const value = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value?.re ?? NaN;
  expect(value('let G = sin(x); ND(G, x, 1)')).toBeCloseTo(Math.cos(1), 8);
  expect(value('let G = sin(x); NIntegrate(G, (x, 0, 1))')).toBeCloseTo(
    ONE_MINUS_COS_1,
    10
  );
  expect(value('let G = sin(x); NLimit(G, x, 0)')).toBeCloseTo(0, 10);
  expect(value('let G = sin(x); limit(G, x, 0)')).toBe(0);
});
