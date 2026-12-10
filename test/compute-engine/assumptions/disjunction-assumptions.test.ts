import { ComputeEngine } from '../../../src/compute-engine';

// CE-131: `assume(Or(...))` stores the disjunction as one fact, and
// `verify()` proves a query from it when each disjunct of the fact is a
// disjunct of the query or is false under the other assumptions.

const nz = (s: string) => ['NotEqual', s, 0];

function check(ce: ComputeEngine, x: unknown): boolean | undefined {
  return ce.verify(ce.expr(x as any)).value;
}

describe('assume(Or(...))', () => {
  test('stores the disjunction', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.expr(['Or', nz('x'), nz('y')]))).toBe('ok');
    // The same disjunction again states nothing new
    expect(ce.assume(ce.expr(['Or', nz('x'), nz('y')]))).toBe('tautology');
  });

  test('a disjunct that is true makes it a tautology', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Greater', 'a', 0]));
    expect(
      ce.assume(ce.expr(['Or', ['Greater', 'a', -1], ['Greater', 'b', 0]]))
    ).toBe('tautology');
    expect(check(ce, ['Greater', 'b', 0])).toBeUndefined();
  });

  test('every disjunct false is a contradiction', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Greater', 'a', 0]));
    expect(
      ce.assume(ce.expr(['Or', ['Less', 'a', 0], ['Equal', 'a', 0]]))
    ).toBe('contradiction');
  });

  test('a contradiction in a conjunction rolls the disjunction back', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Greater', 'a', 0]));
    expect(
      ce.assume(ce.expr(['And', ['Or', nz('x'), nz('y')], ['Less', 'a', 0]]))
    ).toBe('contradiction');
    expect(check(ce, ['Or', nz('x'), nz('y')])).toBeUndefined();
  });

  test('a disjunct with a quantifier is refused and binds no name', () => {
    const ce = new ComputeEngine();
    const p = ce.expr([
      'Or',
      ['ForAll', ['Element', 'k', 'Integers'], ['Greater', 'k', 0]],
      ['Greater', 'y', 0],
    ]);
    expect(ce.assume(p)).toBe('not-a-predicate');
    expect(ce.lookupDefinition('k')).toBeUndefined();
  });

  test('gives no type to its symbols', () => {
    const ce = new ComputeEngine();
    expect(
      ce.assume(
        ce.expr(
          [
            'Or',
            ['Greater', ['Real', 'z'], 0],
            ['Greater', ['Imaginary', 'z'], 0],
          ],
          { canonical: false }
        )
      )
    ).toBe('ok');
    expect(ce.expr('z').isReal).toBeUndefined();
  });
});

describe('verify() of a stored disjunction', () => {
  test('proves the same disjunction, in any order', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Or', nz('x'), nz('y')]));
    expect(check(ce, ['Or', nz('x'), nz('y')])).toBe(true);
    expect(check(ce, ['Or', nz('y'), nz('x')])).toBe(true);
    expect(check(ce, ['Not', ['Or', nz('x'), nz('y')]])).toBe(false);
  });

  test('proves a disjunction with more disjuncts', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Or', nz('x'), nz('y')]));
    expect(check(ce, ['Or', nz('x'), nz('y'), nz('z')])).toBe(true);
  });

  test('does not prove one of its disjuncts', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Or', nz('x'), nz('y')]));
    expect(check(ce, nz('x'))).toBeUndefined();
    expect(check(ce, ['Or', nz('x'), nz('z')])).toBeUndefined();
  });

  test('proves the disjunct left when the others are false', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Or', nz('x'), nz('y')]));
    ce.pushScope();
    ce.assume(ce.expr(['Equal', 'x', 0]));
    expect(check(ce, nz('y'))).toBe(true);
    ce.popScope();
    expect(check(ce, nz('y'))).toBeUndefined();
  });

  test('the case is read from the assumptions in force when verify() runs', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Greater', 'a', 0]));
    expect(
      ce.assume(ce.expr(['Or', ['Less', 'a', 0], ['Greater', 'b', 0]]))
    ).toBe('ok');
    expect(check(ce, ['Greater', 'b', 0])).toBe(true);
    // A disjunct that implies the query without being one is not read
    expect(check(ce, ['Greater', 'b', -1])).toBeUndefined();
    // forget() of a symbol of the disjunction removes it
    ce.forget('a');
    expect(check(ce, ['Greater', 'b', 0])).toBeUndefined();
  });

  test('a disjunct that is a conjunction', () => {
    const ce = new ComputeEngine();
    const atLeastTwo = [
      'Or',
      ['And', nz('x'), nz('y')],
      ['And', nz('x'), nz('z')],
      ['And', nz('y'), nz('z')],
    ];
    expect(ce.assume(ce.expr(atLeastTwo))).toBe('ok');
    expect(check(ce, atLeastTwo)).toBe(true);
    ce.pushScope();
    ce.assume(ce.expr(['Equal', 'x', 0]));
    expect(check(ce, ['And', nz('y'), nz('z')])).toBe(true);
    ce.popScope();
  });

  test('a Fungrim guard on parts of a complex number', () => {
    // coulomb_wave/0cc301
    const ce = new ComputeEngine();
    const guard = [
      'Or',
      ['GreaterEqual', ['Imaginary', 'z'], 0],
      ['Greater', ['Real', 'z'], 0],
    ];
    expect(ce.assume(ce.expr(guard, { canonical: false }))).toBe('ok');
    expect(check(ce, guard)).toBe(true);
    expect(check(ce, ['Greater', ['Real', 'z'], 0])).toBeUndefined();
  });

  test('a symbol declared again in an inner scope is not the one of the facts', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Greater', 'a', 0]));
    ce.assume(ce.expr(['Or', ['Less', 'a', 0], ['Greater', 'b', 0]]));
    ce.pushScope();
    ce.declare('b', 'real');
    expect(check(ce, ['Greater', 'b', 0])).toBeUndefined();
    ce.popScope();
    ce.pushScope();
    ce.declare('a', 'real');
    expect(check(ce, ['Greater', 'b', 0])).toBeUndefined();
    ce.popScope();
    expect(check(ce, ['Greater', 'b', 0])).toBe(true);
  });

  test('a LaTeX disjunction', () => {
    const ce = new ComputeEngine();
    expect(ce.assume('t > 1 \\lor t < -1')).toBe('ok');
    expect(ce.verify('t > 1 \\lor t < -1').value).toBe(true);
    expect(ce.verify('t < -1 \\lor t > 1').value).toBe(true);
  });
});
