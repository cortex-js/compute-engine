/**
 * A `Join` or `ListJoin` operand typed as a tuple whose value may be a list
 * of points is not folded into the join at canonicalization (CE-2754).
 *
 * `PointList(PointX(p), -5, PointY(p))` with `p` not declared is typed
 * `tuple<unknown, integer, unknown>`, but when `p` holds a list of points its
 * value is a list of points, whose points the join splices. The canonical
 * form keeps the join, and the evaluation reads the value of the operand.
 */

import { ComputeEngine } from '../../../src/compute-engine';

const P = ['PointList', ['PointX', 'p'], -5, ['PointY', 'p']];
const POINTS = ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]];
const FOUR = [
  'List',
  ['Tuple', 1, -5, 2],
  ['Tuple', 3, -5, 4],
  ['Tuple', 1, -5, 2],
  ['Tuple', 3, -5, 4],
];

describe('a point list over a list that is not declared yet', () => {
  for (const head of ['ListJoin', 'Join']) {
    test(`${head} keeps the join and splices the points`, () => {
      const ce = new ComputeEngine();
      const e = ce.box([head, P, P]);
      expect(e.isValid).toBe(true);
      expect(e.operator).toBe(head);
      // The type does not state a count: each operand can be one point or
      // a list of points.
      expect(String(e.type)).toBe('list<tuple<unknown, integer, unknown>>');
      expect(e.subs({ p: ce.box(POINTS) }).evaluate().json).toEqual(FOUR);
    });
  }

  test('the value of a point is one element', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['ListJoin', P, P]);
    expect(e.subs({ p: ce.box(['Tuple', 1, 2]) }).evaluate().json).toEqual([
      'List',
      ['Tuple', 1, -5, 2],
      ['Tuple', 1, -5, 2],
    ]);
  });

  test('a value assigned after the boxing', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['ListJoin', P, P]);
    ce.assign('p', ce.box(POINTS));
    expect(e.evaluate().json).toEqual(FOUR);
  });

  test('beside a list literal', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Join', ['List', ['Tuple', 0, 0, 0]], P]);
    expect(e.operator).toBe('Join');
    expect(e.subs({ p: ce.box(POINTS) }).evaluate().json).toEqual([
      'List',
      ['Tuple', 0, 0, 0],
      ['Tuple', 1, -5, 2],
      ['Tuple', 3, -5, 4],
    ]);
  });

  test('an absent operand still makes the join absent', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Join', 'Missing', P]).evaluate().json).toBe('Missing');
  });

  test('control: a point list over a declared list', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'list<tuple<integer, integer>>');
    ce.assign('p', ce.box(POINTS));
    const e = ce.box(['ListJoin', P, P]);
    expect(e.operator).toBe('ListJoin');
    expect(e.evaluate().json).toEqual(FOUR);
  });
});

describe('a tuple is still one element', () => {
  test('a Tuple literal with a coordinate of unknown type folds', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Join', ['Tuple', 'x', 1], ['Tuple', 'y', 2]]);
    expect(e.json).toEqual(['List', ['Tuple', 'x', 1], ['Tuple', 'y', 2]]);
    expect(String(e.type)).toBe('list<tuple<unknown, integer>^2>');
  });

  test('a computed tuple with a coordinate of unknown type is kept', () => {
    // Not folded, as its type does not prove that it is one point, but its
    // value is one point, and it is one element.
    const ce = new ComputeEngine();
    ce.declare('p', 'tuple<unknown, unknown>');
    const e = ce.box([
      'Join',
      ['Add', 'p', ['Tuple', 1, 1]],
      ['List', ['Tuple', 0, 0]],
    ]);
    expect(e.operator).toBe('Join');
    expect(e.subs({ p: ce.box(['Tuple', 5, 1]) }).evaluate().json).toEqual([
      'List',
      ['Tuple', 6, 2],
      ['Tuple', 0, 0],
    ]);
  });

  test('a sum of points of free symbols folds as one element (CE-2742)', () => {
    // A free symbol of a point literal is a number component of the sum, so
    // the type of the sum proves one point.
    const ce = new ComputeEngine();
    const e = ce.box([
      'Join',
      ['Add', ['Tuple', 'x', 1], ['Tuple', 1, 1]],
      ['List', ['Tuple', 0, 0]],
    ]);
    expect(e.json).toEqual([
      'List',
      ['Add', ['Tuple', 'x', 1], ['Tuple', 1, 1]],
      ['Tuple', 0, 0],
    ]);
    expect(e.subs({ x: 5 }).evaluate().json).toEqual([
      'List',
      ['Tuple', 6, 2],
      ['Tuple', 0, 0],
    ]);
  });

  test('a point list of numbers folds', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Join', ['PointList', 1, 2], ['PointList', 3, 4]]);
    expect(e.json).toEqual(['List', ['PointList', 1, 2], ['PointList', 3, 4]]);
  });
});
