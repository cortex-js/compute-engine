/**
 * CE-3862: the derivative `D(p, u)` of an undeclared name `p` has the type
 * `number | tuple`, not `number`: `p` can be a point, so its derivative can
 * be one.
 * The derivative is then a valid argument at a point parameter, in each
 * order of the operands. A number at that parameter stays an error.
 *
 * Witness: Tycho, art/ks9ty4ijnv, row b_umpLayer:
 * `b_umpLayer(p, …) = b_umpLayerUv(p, \frac{d}{du}p, \frac{d}{dv}p, …)`,
 * parsed again as an equation.
 */
import { ComputeEngine } from '../../../../src/compute-engine.js';
import type { MathJsonExpression } from '../../../../src/math-json/types.js';

const T = 'broadcastable<tuple<number, number, number>>';

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('f', `(${T}) -> ${T}`);
  ce.declare('s', `(${T}, ${T}) -> ${T}`);
  return ce;
}

const S: MathJsonExpression = ['s', 'p', ['D', 'p', 'u']];

describe('CE-3862: the derivative of an undeclared name at a point parameter', () => {
  test.each<[string, MathJsonExpression]>([
    ['Equal, the call of f first', ['Equal', ['f', 'p'], S]],
    ['List, the call of f first', ['List', ['f', 'p'], S]],
    ['Equal, the call of s first', ['Equal', S, ['f', 'p']]],
    ['the call of s alone', S],
  ])('%s is valid', (_, json) => {
    const expr = engine().box(json);
    expect(expr.isValid).toBe(true);
    expect(expr.json).toEqual(json);
  });

  test('with p declared as a point, the expression stays valid', () => {
    const ce = engine();
    ce.declare('p', 'tuple<number, number, number>');
    const expr = ce.box(['Equal', ['f', 'p'], S]);
    expect(expr.isValid).toBe(true);
    expect(ce.box(['D', 'p', 'u']).type.toString()).toBe(
      'tuple<number, number, number>'
    );
  });

  test.each(['any', 'expression'])(
    'with p declared %s and no value, the call of s is valid',
    (type) => {
      const ce = engine();
      ce.declare('p', type);
      expect(ce.box(['D', 'p', 'u']).type.toString()).toBe('number | tuple');
      expect(ce.box(S).isValid).toBe(true);
    }
  );

  test('the derivative of an undeclared name is a number or a point', () => {
    const ce = engine();
    const d = ce.box(['D', 'p', 'u']);
    expect(d.type.toString()).toBe('number | tuple');
    expect(d.evaluate().json).toBe(0);
    // A top type would make an equation of it a broadcastable boolean.
    expect(ce.box(['Equal', ['D', 'p', 'u'], 'p']).type.toString()).toBe(
      'boolean'
    );
  });

  test('a number at the point parameter is an error', () => {
    const ce = engine();
    expect(ce.box(['s', 'p', 3]).isValid).toBe(false);
    expect(ce.box(['s', 'p', ['D', 1, 'u']]).isValid).toBe(false);
  });

  test('the variable of an enclosing integral keeps the type number', () => {
    const ce = engine();
    const d = ce.box(['Integrate', ['D', 'x', 't'], 'x']);
    expect(d.isValid).toBe(true);
    expect(d.type.toString()).toBe('number');
  });
});
