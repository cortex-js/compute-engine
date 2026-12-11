import { ComputeEngine } from '../../../src/compute-engine';
import { isTuple } from '../../../src/compute-engine/collection-utils';

/**
 * A symbol declared with the BARE `tuple` type — `ce.declare('w', 'tuple')` —
 * names neither its arity nor its component types, but every value it can
 * hold is a tuple. The arithmetic and the component-wise lifts recognized a
 * tuple by the compound spelling only (`isTuple` in `collection-utils.ts`
 * answered `false` for the primitive), so `w · w` typed `number`, `Sin(w)` and
 * `Sqrt(w)` typed `number`, and `Abs(w)` took the scalar type — claims no
 * value of `w` can satisfy. No function maps over a tuple, so `Sin(w)` and
 * `Sqrt(w)` are `incompatible-type` errors.
 *
 * A literal tuple never carries the bare spelling (its derived type keeps its
 * arity even past the derived-type size bound), so only declared symbols are
 * affected. `isTuple` now admits the bare primitive, so the arithmetic treats
 * `w` as a tuple and a function that maps refuses it.
 */
describe('a symbol declared with the bare `tuple` type', () => {
  function withW(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('w', 'tuple');
    return ce;
  }

  it('is a tuple to the structural predicate', () => {
    const ce = withW();
    expect(isTuple(ce.symbol('w'))).toBe(true);
  });

  it('scales as a tuple, never as a scalar', () => {
    const ce = withW();
    expect(ce.parse('2w').type.toString()).toBe('tuple');
    expect(ce.parse('-w').type.toString()).toBe('tuple');
    expect(ce.parse('w/2').type.toString()).toBe('tuple');
  });

  it('refuses a product of two tuples, as a compound-typed tuple does', () => {
    const ce = withW();
    ce.declare('p', 'tuple<number, number>');
    expect(ce.parse('w \\cdot w').json).toMatchObject([
      'Error',
      ['ErrorCode', "'no-product-between-points'", "'cross-applies'", expect.anything()],
    ]);
    expect(ce.parse('w \\cdot p').json).toMatchObject([
      'Error',
      ['ErrorCode', "'no-product-between-points'", "'no-cross'", expect.anything()],
    ]);
    expect(ce.parse('2/w').json).toMatchObject([
      'Error',
      ['ErrorCode', "'no-division-by-point'"],
    ]);
  });

  it('is refused by a function that maps: no function maps over a tuple', () => {
    const ce = withW();
    for (const latex of ['\\sin(w)', '\\sqrt{w}', 'w^2']) {
      const e = ce.parse(latex);
      expect(e.isValid).toBe(false);
      expect(e.type.toString()).toBe('error');
      expect(e.toString()).toMatch(/incompatible-type/);
    }
  });

  it('is refused beside a list sibling, whatever the operand order', () => {
    // A tuple is not repeated into the cells of a list for a function that
    // maps: the call is refused, whichever operand the type lift meets first.
    const ce = withW();
    ce.declare('L', 'list<number>');
    const w = ce.symbol('w');
    const L = ce.symbol('L');
    for (const e of [ce.function('Power', [w, L]), ce.function('Power', [L, w])]) {
      expect(e.isValid).toBe(false);
      expect(e.type.toString()).toBe('error');
      expect(e.toString()).toMatch(/incompatible-type/);
    }
    ce.assign('w', ce.box(['Tuple', 1, 2]));
    ce.assign('L', ce.box(['List', 3, 4]));
    const value = ce.function('Power', [w, L]).evaluate();
    expect(value.operator).toBe('Error');
    expect(value.toString()).toMatch(/incompatible-type/);
  });

  it('takes the norm under Abs', () => {
    const ce = withW();
    const abs = ce.parse('|w|');
    expect(abs.type.toString()).toBe('number');
    expect(abs.evaluate().operator).toBe('Norm');
  });

  it('scales and takes the norm once assigned, within the claimed type', () => {
    const ce = withW();
    ce.assign('w', ce.box(['Tuple', 1, 2]));
    expect(ce.parse('2w').evaluate().toString()).toBe('(2, 4)');
    // No function maps over a tuple: these are errors.
    for (const latex of ['\\sin(w)', '\\sqrt{w}', 'w^2']) {
      const v = ce.parse(latex).evaluate();
      expect(v.operator).toBe('Error');
      expect(v.toString()).toMatch(/incompatible-type/);
    }
    expect(ce.parse('|w|').evaluate().toString()).toBe('sqrt(5)');
  });

  it('stays atomic inside a list broadcast, and a unit factor folds away', () => {
    // A list times a symbolic tuple scales the tuple into every cell. The
    // symbolic tuple product (`mulTuples`, `arithmetic-mul-div.ts`) used to
    // build the cell for the factor `1` as `1p` through `_fn`, bypassing the
    // canonical `1 · x` fold, for the compound and the bare spelling alike.
    const ce = withW();
    ce.declare('p', 'tuple<number, number>');
    expect(
      ce.box(['Multiply', ['List', 1, 2, 3], 'w']).evaluate().toString()
    ).toBe('[w,2w,3w]');
    expect(
      ce.box(['Multiply', ['List', 1, 2, 3], 'p']).evaluate().toString()
    ).toBe('[p,2p,3p]');
    expect(ce.box(['Multiply', 1, 1, 'w']).evaluate().toString()).toBe('w');
  });
});
