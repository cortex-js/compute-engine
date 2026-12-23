/**
 * The routes of the refusal of a tuple (docs/plans/2026-12-10-tuple-is-a-point.md):
 * a tuple whose type was inferred from a value is refused when the call is
 * evaluated, at a required, an optional and a variadic parameter alike, and
 * the inference of the call does not write a scalar type on it; a lazy
 * connective refuses a tuple only where it reads it; a polytype reads the
 * bound of the parameter at the position of the tuple; a scalar fold does not
 * hide the refusal.
 */

import { ComputeEngine } from '../../../src/compute-engine';

const REFUSED = /^Error\(ErrorCode\("incompatible-type", /;

function withPoint(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('p', ce.box(['Tuple', 1, 2]));
  return ce;
}

describe('A TUPLE WHOSE TYPE WAS INFERRED FROM A VALUE', () => {
  test('boxing Sin(p) does not change the type of p', () => {
    const ce = withPoint();
    const e = ce.box(['Sin', 'p']);
    expect(e.isValid).toBe(true);
    expect(ce.box('p').type.toString()).toBe('tuple<integer, integer>');
    expect(
      ce
        .box(['Add', 'p', ['Tuple', 3, 4]])
        .evaluate()
        .toString()
    ).toBe('(4, 6)');
    expect(ce.box(['PointX', 'p']).evaluate().toString()).toBe('1');
    expect(ce.box(['Abs', 'p']).evaluate().toString()).toBe('sqrt(5)');
    expect(e.evaluate().toString()).toMatch(REFUSED);
    expect(() => ce.assign('p', 1)).toThrow(/not compatible/);
    expect(e.evaluate().toString()).toMatch(REFUSED);
  });

  test.each([
    ['an optional parameter', ['Round', 5, 'p'], '5'],
    ['a required control', ['ComplexRoots', 8, 'p'], '[8]'],
    ['a variadic parameter', ['ExtendedGCD', 6, 'p'], '(1, [0,1])'],
  ])('at %s, the call is decided when it is evaluated', (_, json, value) => {
    const ce = withPoint();
    const e = ce.box(json as any);
    expect(e.isValid).toBe(true);
    expect(e.type.toString()).toBe('error');
    expect(e.evaluate().toString()).toMatch(REFUSED);
    expect(() => ce.assign('p', 1)).toThrow(/not compatible/);
    const fresh = new ComputeEngine();
    fresh.assign('p', 1);
    expect(
      fresh
        .box(json as any)
        .evaluate()
        .toString()
    ).toBe(value);
  });
});

describe('A LAZY CONNECTIVE REFUSES A TUPLE WHERE IT READS IT', () => {
  // The decisive operand decides whatever the other operand holds
  // (short-circuit and Kleene logic); the tuple is refused only where the
  // connective needs its value.
  test.each([
    [['And', 'False', 'u'], 'False'],
    [['And', 'u', 'False'], 'False'],
    [['Or', 'True', 'u'], 'True'],
    [['Nand', 'False', 'u'], 'True'],
    [['Nor', 'True', 'u'], 'False'],
    [['Implies', 'False', 'u'], 'True'],
    [['Implies', 'u', 'True'], 'True'],
    [['And', 'True', 'u'], REFUSED],
    [['Or', 'False', 'u'], REFUSED],
    [['Nand', 'True', 'u'], REFUSED],
    [['Nor', 'False', 'u'], REFUSED],
    [['Implies', 'True', 'u'], REFUSED],
  ])('%j', async (json, value) => {
    for (const decl of ['any', 'unknown', undefined]) {
      const ce = new ComputeEngine();
      if (decl) ce.declare('u', decl);
      const held = decl ? ce.box(json as any) : undefined;
      ce.assign('u', ce.box(['Tuple', 1, 2]));
      const e = held ?? ce.box(json as any);
      const sync = e.evaluate().toString();
      const async = (await e.evaluateAsync()).toString();
      if (typeof value === 'string') expect(sync).toBe(value);
      else expect(sync).toMatch(value);
      expect(async).toBe(sync);
    }
  });
});

describe('A POLYTYPE READS THE BOUND AT THE POSITION OF THE TUPLE', () => {
  function host(signature: string) {
    const ce = new ComputeEngine();
    ce.declare('H', { signature, evaluate: () => ce.number(7) });
    return ce;
  }

  test.each([
    '(broadcastable<T>, value) -> T where T: number',
    '(broadcastable<number>, value) -> number',
  ])('%s', async (signature) => {
    // An inferred tuple: the static type is `error`, and the value is the
    // refusal, also after the call was boxed.
    const ce = host(signature);
    ce.assign('q', ce.box(['Tuple', 1, 2]));
    const e = ce.box(['H', 'q', 1]);
    expect(e.isValid).toBe(true);
    expect(e.type.toString()).toBe('error');
    expect(e.evaluate().toString()).toMatch(REFUSED);
    expect((await e.evaluateAsync()).toString()).toMatch(REFUSED);
    expect(() => ce.assign('q', 2)).toThrow(/not compatible/);
    // A symbol declared `any` that holds a tuple.
    const ce2 = host(signature);
    ce2.declare('r', 'any');
    const e2 = ce2.box(['H', 'r', 1]);
    ce2.assign('r', ce2.box(['Tuple', 1, 2]));
    expect(e2.evaluate().toString()).toMatch(REFUSED);
    ce2.assign('r', 2);
    expect(e2.evaluate().toString()).toBe('7');
  });
});

describe('A SCALAR FOLD DOES NOT HIDE THE REFUSAL', () => {
  test.each([
    [['Log', 1, 'p']],
    [['Log', 'p', 1]],
    [['Power', 'p', 1]],
    [['Root', 'p', 1]],
  ])('%j', (json) => {
    const ce = withPoint();
    expect(
      ce
        .box(json as any)
        .evaluate()
        .toString()
    ).toMatch(REFUSED);
  });

  test('the folds still apply to a scalar and to a list', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Log', 1, 'b']).toString()).toBe('0');
    expect(ce.box(['Power', 'b', 1]).toString()).toBe('b');
    expect(
      ce
        .box(['Log', 1, ['List', 2, 3]])
        .evaluate()
        .toString()
    ).toBe('[0,0]');
  });
});

describe('THE FOLDS OF A POWER READ THE TYPE OF THE BASE', () => {
  test('a base inferred `integer` folds, and keeps the fold after a tuple is assigned', () => {
    // A canonical form reads types, never the value of a symbol: `a^1` with
    // `a := 3` is `a`, as every fold over an inferred scalar type is.
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    expect(ce.box(['Power', 'a', 1]).json).toBe('a');
    expect(ce.box(['Root', 'a', 1]).json).toBe('a');
  });

  test('a base whose type has a tuple arm does not fold', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'real | tuple<real, real>');
    const power = ce.box(['Power', 'p', 1]);
    const root = ce.box(['Root', 'p', 1]);
    expect(power.json).toEqual(['Power', 'p', 1]);
    expect(root.json).toEqual(['Root', 'p', 1]);
    ce.assign('p', ce.box(['Tuple', 1, 2]));
    expect(power.evaluate().toString()).toMatch(REFUSED);
    expect(root.evaluate().toString()).toMatch(REFUSED);
  });

  test('a list of points, of inferred type, does not fold', () => {
    const ce = new ComputeEngine();
    ce.assign('L', ce.box(['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]));
    const power = ce.box(['Power', 'L', 1]);
    expect(power.json).toEqual(['Power', 'L', 1]);
    const cells = power.evaluate();
    expect(cells.operator).toBe('List');
    for (const cell of (cells as any).ops)
      expect(cell.toString()).toMatch(REFUSED);
    // A list of numbers still folds.
    ce.assign('M', ce.box(['List', 1, 2]));
    expect(ce.box(['Power', 'M', 1]).json).toBe('M');
  });

  test.each(['unknown', 'any', 'value', 'expression', 'real'])(
    'a base typed `%s` folds',
    (type) => {
      const ce = new ComputeEngine();
      ce.declare('x', type);
      expect(ce.box(['Power', 'x', 1]).json).toBe('x');
    }
  );
});

describe('A RESULT TYPED WITH A TUPLE ARM IS READ BY POSITION', () => {
  test('a union of tuple types', () => {
    const ce = new ComputeEngine();
    ce.declare('g', {
      signature: '() -> tuple<real, real> | tuple<real, real, real>',
      evaluate: () => ce.box(['Tuple', 1, 2]),
    });
    const e = ce.box(['g']);
    expect(e.at(1)?.toString()).toBe('1');
    expect(e.at(2)?.toString()).toBe('2');
  });

  test.each([
    ['tuple<real, real>', ['Tuple', 1, 2], 2, '2,4'],
    ['tuple<real, real> | tuple<real, real, real>', ['Tuple', 1, 2], 2, '2,4'],
    ['tuple<real, real> | list<real>', ['Tuple', 1, 2], 2, '2,4'],
    ['tuple<real, real> | list<real>', ['List', 1, 2, 3], 3, '2,4,6'],
  ])('2u with u: %s', (type, value, count, cells) => {
    const ce = new ComputeEngine();
    ce.declare('u', type);
    ce.assign('u', ce.box(value as any));
    const e = ce.box(['Multiply', 2, 'u']);
    expect(e.count).toBe(count);
    expect(e.at(1)?.toString()).toBe('2');
    expect(e.isEnumerableCollection).toBe(true);
    expect([...e.each()].map((x) => x.toString()).join(',')).toBe(cells);
  });
});

describe('A HOST OPERATOR WITH A BROADCASTABLE PARAMETER BESIDE ANOTHER', () => {
  function host(strict: boolean) {
    const ce = new ComputeEngine();
    ce.strict = strict;
    const seen: string[] = [];
    ce.declare('h', {
      signature: '(x: broadcastable<real>, n: integer) -> real',
      evaluate: (ops) => {
        seen.push(ops[0].toString());
        return ce.number(9);
      },
    });
    return { ce, seen };
  }

  test.each([true, false])(
    'an inferred tuple is refused when evaluated (strict: %s)',
    async (strict) => {
      const { ce, seen } = host(strict);
      ce.assign('p', ce.box(['Tuple', 1, 2]));
      const e = ce.box(['h', 'p', 2]);
      expect(e.isValid).toBe(true);
      expect(e.type.toString()).toBe('error');
      expect(e.evaluate().toString()).toMatch(REFUSED);
      expect((await e.evaluateAsync()).toString()).toMatch(REFUSED);
      expect(seen).toEqual([]);
    }
  );

  test('a literal tuple and a declared tuple are refused when boxed', () => {
    const { ce, seen } = host(true);
    ce.declare('q', 'tuple<real, real>');
    for (const x of [['Tuple', 1, 2], 'q']) {
      const e = ce.box(['h', x, 2] as any);
      expect(e.isValid).toBe(false);
      expect(e.type.toString()).toBe('error');
    }
    expect(seen).toEqual([]);
  });
});

describe('THE REFUSAL OF A CONNECTIVE NAMES ITS OPERAND', () => {
  test.each([
    [['And', 'True', 'u'], 'And', 2],
    [['And', 'u', 'True'], 'And', 1],
    [['Or', 'False', 'u'], 'Or', 2],
  ])('%j', async (json, operator, index) => {
    const ce = new ComputeEngine();
    ce.declare('u', 'any');
    const e = ce.box(json as any);
    ce.assign('u', ce.box(['Tuple', 1, 2]));
    const trace = ['ErrorTrace', ['ErrorFrame', `'${operator}'`, index]];
    for (const v of [e.evaluate(), await e.evaluateAsync()]) {
      const j = v.json as unknown[];
      expect(j[j.length - 1]).toEqual(trace);
    }
  });
});

describe('A LIST OF INFERRED TUPLES IS TYPED AS ON THE GROUND SIGNATURE', () => {
  test.each([
    '(broadcastable<T>) -> T where T: number',
    '(broadcastable<number>) -> number',
  ])('%s', (signature) => {
    const ce = new ComputeEngine();
    ce.declare('H', { signature, evaluate: () => ce.number(7) });
    ce.assign('q', ce.box(['Tuple', 1, 2]));
    const e = ce.box(['H', ['List', 'q', 'q']]);
    expect(e.type.toString()).toBe('vector<2>');
    const v = e.evaluate();
    expect(v.nops).toBe(2);
    for (const cell of v.ops) expect(cell.toString()).toMatch(REFUSED);
  });
});
