import { ComputeEngine } from '../../../../src/compute-engine';
import { isSubtype } from '../../../../src/common/type/subtype';

//
// A sum or a product of lists of numbers of one rank, whose element types do
// not hold each other, is a list of the join of the element types, not the
// union of the list types (CE-3590). `[0.5, 0.5] + [1, ∞]` is `[1.5, ∞]`,
// which is neither a `list<real>` nor a `list<infinity | integer | nan>`.
//

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('P', 'list<real>');
  ce.declare('Q', 'list<integer>');
  ce.declare('l', 'integer');
  return ce;
}

describe('CE-3590: lists of one rank combined element by element', () => {
  test('the witness of the issue', () => {
    const ce = engine();
    expect(ce.box(['Add', 'P', 'Q']).type.toString()).toBe('list<real>');
    expect(ce.box(['Floor', ['Divide', 'Q', 'l']]).type.toString()).toBe(
      'list<infinity | integer | nan>'
    );
    expect(
      ce.box(['Add', 'P', ['Floor', ['Divide', 'Q', 'l']]]).type.toString()
    ).toBe('list<number>');
    expect(
      ce.box(['Multiply', 'P', ['Floor', ['Divide', 'Q', 'l']]]).type.toString()
    ).toBe('list<number>');
  });

  test('the corpus list', () => {
    const ce = engine();
    ce.declare('ln', 'integer');
    const expr = ce.box([
      'Add',
      [
        'WithRandomSeed',
        943566,
        ['RandomChoice', ['Interval', 0, ['Open', 1]], 'ln'],
      ],
      ['Floor', ['Divide', ['Range', 0, ['Subtract', 'ln', 1]], 'l']],
    ]);
    expect(expr.type.toString()).toBe('list<number>');
  });

  test('the value is in the static type', () => {
    const ce = new ComputeEngine();
    ce.declare('P', 'list<real>');
    ce.declare('F', 'list<infinity | integer | nan>');
    const sum = ce.box(['Add', 'P', 'F']);
    const product = ce.box(['Multiply', 'P', 'F']);
    ce.assign('P', ce.box(['List', 0.5, 0.5]));
    ce.assign('F', ce.box(['List', 1, 'PositiveInfinity']));
    for (const expr of [sum, product]) {
      const value = expr.evaluate();
      expect(isSubtype(value.type.type, expr.type.type)).toBe(true);
    }
    expect(sum.evaluate().json).toEqual(['List', 1.5, 'PositiveInfinity']);
  });

  test('lists of rank 2 and vectors', () => {
    const ce = new ComputeEngine();
    ce.declare('A', 'list<list<real>>');
    ce.declare('B', 'list<list<infinity | integer>>');
    ce.declare('U', 'vector<real^2>');
    ce.declare('W', 'vector<infinity | integer>');
    expect(ce.box(['Add', 'A', 'B']).type.toString()).toBe(
      'list<list<number>>'
    );
    expect(ce.box(['Multiply', 'A', 'B']).type.toString()).toBe(
      'list<list<number>>'
    );
    expect(ce.box(['Add', 'U', 'W']).type.toString()).toBe('vector<2>');
    expect(ce.box(['Multiply', 'U', 'W']).type.toString()).toBe('vector<2>');
    expect(
      ce
        .box(['Multiply', ['List', 0.5, 0.5], ['List', 1, 'PositiveInfinity']])
        .type.toString()
    ).toBe('vector<2>');
  });

  test('vectors of lengths that do not agree', () => {
    const ce = new ComputeEngine();
    ce.declare('X', 'vector<real^2>');
    ce.declare('Y', 'vector<(infinity | integer)^3>');
    const sum = ce.box(['Add', 'X', 'Y']);
    const product = ce.box(['Multiply', 'X', 'Y']);
    expect(sum.type.toString()).toBe('error');
    expect(product.type.toString()).toBe('error');
    ce.assign('X', ce.box(['List', 1.5, 2]));
    ce.assign('Y', ce.box(['List', 1, 2, 'PositiveInfinity']));
    expect(product.evaluate().operator).toBe('Error');
  });
});
