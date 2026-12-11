import { ComputeEngine } from '../../../src/compute-engine';
import { expectTypeBetween } from '../../utils';

// CE-1780: the type handler of `Hypot` flattens a point leg into its
// components with `pointLiteralComponents` (src/compute-engine/library/utils.ts),
// as `Norm` and `Abs` do (CE-1767). It read a `Tuple` literal only, so a leg
// written as a call of the library `PointList` stood whole and the
// hypotenuse was typed `number`.

describe('CE-1780: the hypotenuse of a point written with PointList', () => {
  test.each([
    [['Hypot', ['PointList', 3, 4], 12], 13],
    [['Hypot', ['Tuple', 3, 4], 12], 13],
    [['Hypot', 12, ['PointList', 3, 4]], 13],
    [['Hypot', ['PointList', 3, 4], ['PointList', 12, 84]], 85],
  ])('%j is typed real and gives %d', (json, value) => {
    const ce = new ComputeEngine();
    const e = ce.box(json as never);
    expectTypeBetween(e, { atMost: 'real' });
    expect(e.evaluate().re).toBe(value);
  });

  test('a PointList leg with a complex coordinate is typed real', () => {
    const ce = new ComputeEngine();
    ce.declare('z', 'complex');
    expectTypeBetween(ce.box(['Hypot', ['PointList', 'z', 4], 12]), {
      atMost: 'real',
    });
  });

  test('a function of the user named PointList is not read as a point', () => {
    // Its argument is not the coordinate of the point it returns: the point
    // has a list coordinate, and the hypotenuse is a list.
    const ce = new ComputeEngine();
    ce.declare('PointList', {
      signature: '(real) -> tuple<list<real>, real>',
      evaluate: ([x]) => ce.box(['Tuple', ['List', x, x], x]),
    });
    const e = ce.box(['Hypot', ['PointList', 3], 4]);
    expectTypeBetween(e, { atMost: 'list<number>' });
    expect(e.evaluate().operator).toBe('List');
  });
});
