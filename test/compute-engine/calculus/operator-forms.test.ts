import { ComputeEngine, type Expression } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

// docs/SCOPING-MODEL.md, "Operators that expect a function": how an operator names its
// variable, and what a program reads and prints for it.

const box = (ce: ComputeEngine, e: unknown, canonical = true): Expression =>
  ce.box(e as Parameters<ComputeEngine['box']>[0], { canonical });

describe('The variable of an operator', () => {
  test.each([true, false])(
    'a numerical operator that names it has no other one (canonical: %s)',
    (canonical) => {
      const ce = new ComputeEngine();
      for (const call of [
        ['ND', ['Power', 'y', 2], 'x', 0],
        ['NLimit', ['Power', 'y', 2], 'x', 0],
        ['NIntegrate', ['Power', 'y', 2], ['Tuple', 'x', 0, 1]],
      ]) {
        const e = box(ce, call, canonical);
        expect(e.subs({ y: 3 }).has('y')).toBe(false);
      }
    }
  );

  test('a slot is `_` or `_1`, and `_f` is a name', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'let _f = x => x^2\nD(_f)'
    );
    expect(value.toString()).toBe('(x) => 2x');
  });

  test('a limit with no operand has an error', () => {
    expect(box(new ComputeEngine(), ['Limit']).isValid).toBe(false);
    expect(executeEpsil(new ComputeEngine(), 'limit()').value.isValid).toBe(
      false
    );
  });

  test('another engine does not read it', () => {
    const ce = new ComputeEngine();
    const other = new ComputeEngine();
    const engines: unknown[] = [];
    ce.declare('host', {
      signature: '(number) -> number',
      evaluate: ([x]) => {
        engines.push(other.symbol('x', { autoDeclare: false }).engine);
        engines.push(other.box('x').evaluate().engine);
        return x;
      },
    });
    expect(box(ce, ['D', ['host', 'x'], 'x']).evaluate().re).toBe(1);
    expect(engines.length).toBeGreaterThan(0);
    expect(engines.every((x) => x === other)).toBe(true);
  });
});

describe('The function of a numerical operator', () => {
  test('names that hold each other give no function', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'any');
    ce.declare('b', 'any');
    ce.assign('a', ce.symbol('b'));
    ce.assign('b', ce.symbol('a'));
    expect(box(ce, ['ND', 'a', 1]).evaluate().operator).toBe('ND');
  });

  test('a function of two variables is refused before the point is read', async () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('next', {
      signature: '() -> number',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.number(1);
      },
    });
    const call = () =>
      box(ce, ['ND', ['Function', ['Add', 'x', 'y'], 'x', 'y'], ['next']]);
    expect(call().evaluate().operator).toBe('Error');
    expect((await call().evaluateAsync()).operator).toBe('Error');
    expect(calls).toBe(0);
  });

  test('a solver waits for a call in its equation', async () => {
    const ce = new ComputeEngine();
    ce.declare('f', {
      signature: '() -> number',
      evaluateAsync: async () => ce.number(2),
    });
    const e = box(ce, [
      'FindRoot',
      ['Subtract', 'x', ['Evaluate', ['f']]],
      ['Tuple', 'x', 1],
    ]);
    expect((await e.evaluateAsync()).toString()).toMatch(
      /"x" -> (2|1\.99999999\d*|2\.00000000\d*)}/
    );
  });
});

describe('The text of a limit', () => {
  test('the parameter of a function is not the variable of the notation', () => {
    const ce = new ComputeEngine();
    ce.assign('G', ce.parse('x^2'));
    const e = box(ce, ['Limit', ['Function', ['Multiply', 2, 'G'], 'x'], 3]);
    expect(e.evaluate().toString()).toBe('2x^2');
    expect(ce.parse(e.latex).evaluate().toString()).toBe('2x^2');
  });

  test('a sum is in parentheses', () => {
    const ce = new ComputeEngine();
    const e = box(ce, ['Limit', ['Add', ['Power', 'x', 2], 'x'], 'x', 2]);
    expect(e.latex).toBe('\\lim_{x\\to2}(x^2+x)');
    expect(ce.parse(e.latex).isSame(e)).toBe(true);
  });

  test('a computed variable is printed as written', () => {
    const e = box(new ComputeEngine(), ['Limit', 'x', ['Evaluate', 'v'], 3]);
    expect(e.toString()).toBe('Limit(x, Evaluate(v), 3)');
  });
});

test('PointX of a list waits for an element that can be a point or a number', () => {
  for (const [value, expected] of [
    ['3', '3'],
    ['(1, 2)', '[1,5]'],
  ]) {
    const { value: early } = executeEpsil(
      new ComputeEngine(),
      'PointX([u, (5, 6)])'
    );
    expect(early.operator).toBe('PointX');
    const ce = new ComputeEngine();
    const { value: later } = executeEpsil(
      ce,
      `let u = ${value}\nPointX([u, (5, 6)])`
    );
    expect(later.toString()).toBe(expected);
  }
});
