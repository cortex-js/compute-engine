import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';

/**
 * CE-2045. A product or a dot product with a symbol that has no value and
 * whose declared type admits a point (`any`, `value`, a union with a tuple
 * arm) stays as written. The form chosen before the assignment was kept
 * after it: `(1, 2)·X` was `(X, 2X)`, which gave `((3, 4), (6, 8))` once
 * `X := (3, 4)`, and `Dot([1, 2], X)` was `MatrixMultiply([1, 2], X)`, an
 * `incompatible-type` error once `X := (3, 4)`.
 *
 * Each case evaluates the expression before the assignment, then evaluates
 * that result after it, and compares it with a fresh evaluation.
 */

const ce = new ComputeEngine();

function json(x: Expression): string {
  return JSON.stringify(x.json);
}

function beforeAndAfter(
  type: string,
  expr: (ce: ComputeEngine) => Expression,
  value: unknown
): { before: string; later: string; fresh: string } {
  ce.pushScope();
  try {
    ce.declare('X', type);
    const e = expr(ce);
    const before = e.evaluate();
    ce.assign('X', ce.box(value as any));
    return {
      before: json(before),
      later: json(before.evaluate()),
      fresh: json(e.evaluate()),
    };
  } finally {
    ce.popScope();
  }
}

const product = (ce: ComputeEngine) =>
  ce.function('Multiply', [ce.tuple(1, 2), ce.symbol('X')]);
const dot = (ce: ComputeEngine) =>
  ce.function('Dot', [ce.function('List', [1, 2]), ce.symbol('X')]);

describe('CE-2045: a product with a valueless symbol that can hold a point', () => {
  test.each(['any', 'value', 'number | tuple<real, real>'])(
    '(1, 2)·X with X: %s stays a product, then agrees with a fresh evaluation',
    (type) => {
      const r = beforeAndAfter(type, product, ['Tuple', 3, 4]);
      expect(r.before).toBe('["Multiply","X",["Tuple",1,2]]');
      expect(r.later).toBe(r.fresh);
      expect(r.fresh).toMatch(/no-product-between-points/);
    }
  );

  test('(1, 2)·X with X: any scales the point once X is a number', () => {
    const r = beforeAndAfter('any', product, 3);
    expect(r.later).toBe('["Tuple",3,6]');
    expect(r.fresh).toBe('["Tuple",3,6]');
  });

  test('N((1, 2)·X) with X: any stays a product', () => {
    ce.pushScope();
    try {
      ce.declare('X', 'any');
      expect(json(product(ce).N())).toBe('["Multiply","X",["Tuple",1,2]]');
    } finally {
      ce.popScope();
    }
  });

  test.each(['any', 'list<number>'])(
    '0·(1, 2)·X with X: %s stays a product, then agrees with a fresh evaluation',
    (type) => {
      const zeroProduct = (ce: ComputeEngine) =>
        ce.function('Multiply', [0, ce.tuple(1, 2), ce.symbol('X')]);
      const r = beforeAndAfter(
        type,
        zeroProduct,
        type === 'any' ? 3 : ['List', 3, 4]
      );
      expect(r.before).toBe('["Multiply",0,"X",["Tuple",1,2]]');
      expect(r.later).toBe(r.fresh);
      expect(r.fresh).not.toMatch(/Error/);
    }
  );

  test('0·(1, 2)·X·t² with X: any keeps the power of t', () => {
    ce.pushScope();
    try {
      ce.declare('X', 'any');
      ce.declare('t', 'real');
      const e = ce.function('Multiply', [
        0,
        ce.tuple(1, 2),
        ce.symbol('X'),
        ce.function('Power', [ce.symbol('t'), 2]),
      ]);
      const before = e.evaluate();
      expect(json(before)).toBe(
        '["Multiply",0,"X",["Tuple",1,2],["Power","t",2]]'
      );
      ce.assign('X', 3);
      ce.assign('t', 2);
      expect(json(before.evaluate())).toBe('["Tuple",0,0]');
    } finally {
      ce.popScope();
    }
  });

  test('N(0·(1, 2)·X) with X: any stays a product', () => {
    ce.pushScope();
    try {
      ce.declare('X', 'any');
      const e = ce.function('Multiply', [0, ce.tuple(1, 2), ce.symbol('X')]);
      expect(json(e.N())).toBe('["Multiply",0,"X",["Tuple",1,2]]');
    } finally {
      ce.popScope();
    }
  });

  test('a free symbol keeps the scalar reading: 2·(1, 2)·x is (2x, 4x)', () => {
    ce.pushScope();
    try {
      const e = ce.function('Multiply', [2, ce.tuple(1, 2), ce.symbol('x')]);
      expect(json(e.evaluate())).toBe(
        '["Tuple",["Multiply",2,"x"],["Multiply",4,"x"]]'
      );
    } finally {
      ce.popScope();
    }
  });

  test('X: real keeps the scalar reading', () => {
    const r = beforeAndAfter('real', product, 3);
    expect(r.before).toBe('["Tuple","X",["Multiply",2,"X"]]');
    expect(r.later).toBe('["Tuple",3,6]');
  });
});

describe('CE-2045: a dot product with a valueless symbol that can hold a point', () => {
  test.each([
    'any',
    'number | tuple<real, real>',
    'list<number> | tuple<real, real>',
  ])(
    'Dot([1, 2], X) with X: %s stays a Dot, then agrees with a fresh evaluation',
    (type) => {
      const r = beforeAndAfter(type, dot, ['Tuple', 3, 4]);
      expect(r.before).toBe('["Dot",["List",1,2],"X"]');
      expect(r.later).toBe('11');
      expect(r.fresh).toBe('11');
    }
  );

  test('Dot([1, 2], X) with X: any is the inner product once X is a vector', () => {
    const r = beforeAndAfter('any', dot, ['List', 3, 4]);
    expect(r.later).toBe('11');
    expect(r.fresh).toBe('11');
  });

  test('Dot((1, 2), X) with X: any stays a Dot, then is 11', () => {
    const tupleDot = (ce: ComputeEngine) =>
      ce.function('Dot', [ce.tuple(1, 2), ce.symbol('X')]);
    const r = beforeAndAfter('any', tupleDot, ['Tuple', 3, 4]);
    expect(r.before).toBe('["Dot",["Tuple",1,2],"X"]');
    expect(r.later).toBe('11');
    expect(r.fresh).toBe('11');
  });

  test('Dot([1, 2], y) with a free y stays a Dot', () => {
    ce.pushScope();
    try {
      const e = ce.function('Dot', [
        ce.function('List', [1, 2]),
        ce.symbol('y'),
      ]);
      expect(json(e.evaluate())).toBe('["Dot",["List",1,2],"y"]');
      expect(json(e.N())).toBe('["Dot",["List",1,2],"y"]');
    } finally {
      ce.popScope();
    }
  });

  test('X: matrix is still read as a matrix', () => {
    ce.pushScope();
    try {
      ce.declare('X', 'matrix');
      expect(json(dot(ce).evaluate())).toBe(
        '["MatrixMultiply",["List",1,2],"X"]'
      );
    } finally {
      ce.popScope();
    }
  });
});
