import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import type { MathJsonExpression } from '../../../src/math-json/types';

/**
 * A sum or a product whose operand calls a function that assigns a variable,
 * and whose other operand reads that variable, has the same value under
 * `N()` as under `evaluate()` (CE-2068). The value of such an expression is
 * not specified (the remedy is a `let`), so the tests compare the routes and
 * do not pin the value. `evaluate()` reads each operand once, in the order of
 * the canonical form; `N()` read a symbol operand again after the call.
 */

const SETUP = `let total: integer = 0
let bump = (t: real) => do { total = total + t; total }`;

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  executeEpsil(ce, SETUP);
  return ce;
}

/** The function `source` applied to 3, on a new engine where `total` is 0. */
function call(source: string) {
  const ce = engine();
  const f = executeEpsil(ce, source).value;
  return ce.function('Apply', [f, ce.number(3)]);
}

describe('CE-2068: N() reads a variable that a call of the same expression assigns as evaluate() does', () => {
  test.each([
    '(t: real) => bump(t) + total',
    '(t: real) => total + bump(t)',
    '(t: real) => bump(t) + bump(t) + total',
    '(t: real) => bump(t) * total',
    '(t: real) => total * bump(t) * 2',
  ])('%s', (source) => {
    expect(call(source).N().re).toBe(call(source).evaluate().re);
  });

  test('the two-statement form reads the variable after the call', () => {
    const source = '(t: real) => do { let a = bump(t); a + total }';
    expect(call(source).N().re).toBe(6);
    expect(call(source).evaluate().re).toBe(6);
  });

  test.each<{ json: MathJsonExpression }>([
    { json: ['Add', 'total', ['bump', 3]] },
    { json: ['Multiply', ['bump', 3], 'total', 2] },
    { json: ['Add', ['ResidueClass', 1, 7], ['bump', 3], 'total'] },
  ])('$json, also asynchronously', async ({ json }) => {
    const exact = engine().box(json).evaluate().toString();
    expect(engine().box(json).N().toString()).toBe(exact);
    const value = await engine()
      .box(json)
      .evaluateAsync({ numericApproximation: true });
    expect(value.toString()).toBe(exact);
  });

  test('a symbol whose value is an assigning call', () => {
    const run = (numeric: boolean) => {
      const ce = new ComputeEngine();
      executeEpsil(ce, 'let a: real = 0\nlet setA = () => do { a = 3; 3 }');
      ce.declare('z', 'real');
      ce.assign('z', ce.box(['setA']));
      executeEpsil(ce, 'a = 0');
      const sum = ce.box(['Add', 'a', 'z']);
      return (numeric ? sum.N() : sum.evaluate()).re;
    };
    expect(run(true)).toBe(run(false));
  });

  test('an exact factor out of the double range is kept beside an impure factor', () => {
    const ce = new ComputeEngine();
    ce.declare('tick', {
      signature: '() -> real',
      pure: false,
      evaluate: () => ce.One,
    });
    ce.assign('scale', ce.parse('\\frac{1}{10^{400}}'));
    ce.assign('k', -400);
    expect(
      ce.box(['Multiply', 'scale', ['Power', 10, 300], ['tick']]).N().re
    ).toBe(1e-100);
    expect(
      ce.box(['Multiply', ['Power', 10, 'k'], ['Power', 10, 300], ['tick']]).N()
        .re
    ).toBe(1e-100);
  });

  test('a residue class beside an assigning call and a variable that is not 0', () => {
    const json: MathJsonExpression = [
      'Add',
      ['ResidueClass', 1, 7],
      ['bump', 3],
      'total',
    ];
    const at = (numeric: boolean) => {
      const ce = new ComputeEngine();
      executeEpsil(ce, SETUP);
      executeEpsil(ce, 'total = 2');
      const sum = ce.box(json);
      return (numeric ? sum.N() : sum.evaluate()).toString();
    };
    expect(at(true)).toBe(at(false));
  });

  test('a residue class beside an assigning call keeps the exact value of a pure term', () => {
    const at = (numeric: boolean) => {
      const ce = new ComputeEngine();
      executeEpsil(ce, `${SETUP}\nlet x: real = 1`);
      const sum = ce.box([
        'Add',
        ['ResidueClass', 1, 7],
        ['Divide', 'x', 3],
        ['bump', 3],
      ]);
      return (numeric ? sum.N() : sum.evaluate()).toString();
    };
    expect(at(true)).toBe(at(false));
  });

  test('an impure call that gives a residue class beside a pure term', () => {
    const at = (numeric: boolean) => {
      const ce = new ComputeEngine();
      executeEpsil(ce, 'let n: integer = 3');
      ce.declare('tick', {
        signature: '() -> any',
        pure: false,
        evaluate: () => ce.box(['ResidueClass', 1, 7]),
      });
      const sum = ce.box(['Add', ['tick'], ['Divide', 1, 'n']]);
      return (numeric ? sum.N() : sum.evaluate()).toString();
    };
    expect(at(true)).toBe(at(false));
  });

  test('a symbol that holds an asynchronous call keeps its awaited value beside an impure call', async () => {
    const ce = new ComputeEngine();
    ce.declare('AsyncOnly', {
      signature: '(number) -> number',
      evaluateAsync: async ([x]) => ce.number(x.re + 5),
    } as never);
    ce.declare('tick', {
      signature: '() -> any',
      pure: false,
      evaluate: () => ce.One,
    });
    ce.declare('s', { value: ce.box(['AsyncOnly', 2], { form: 'raw' }) });
    const sum = await ce
      .box(['Add', 's', ['tick']])
      .evaluateAsync({ numericApproximation: true });
    expect(sum.re).toBe(8);
    const product = await ce
      .box(['Multiply', 's', ['tick']])
      .evaluateAsync({ numericApproximation: true });
    expect(product.re).toBe(7);
    ce.declare('tock', {
      signature: '() -> any',
      pure: false,
      evaluate: () => ce.box(['ResidueClass', 1, 7]),
    });
    const kind = await ce
      .box(['Add', 's', ['tock']])
      .evaluateAsync({ numericApproximation: true });
    expect(kind.toString()).toBe('ResidueClass(1, 7)');
  });

  test('a pure sum still reads its symbols raw under N()', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let a: real = 1/3');
    expect(ce.parse('a + 2/3').N().re).toBe(1);
  });
});
