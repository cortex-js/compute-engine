import { ComputeEngine } from '../../../src/compute-engine.js';

// CE-3559: after a program defines its own function `Add`, `Negate`,
// `Power`, `Sqrt` or `Root`, a call of that name that the arithmetic code
// builds (`add()`, `neg()`, `pow()`, `sqrt()`, `root()` and the canonical
// forms they make) is bound to the library operator, not to the user
// function (`libraryFn()`, `library-shadowing.ts`). A call that the program
// writes is still a call of the user function, and the arithmetic methods
// read it as one term.

describe('CE-3559: a sum built after a user Add is defined', () => {
  test('the witness: q.add(y), substituted and evaluated', () => {
    const ce = new ComputeEngine();
    const q = ce.parse('x+1');
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    expect(q.add(ce.parse('y')).subs({ x: 10, y: 5 }).N().re).toEqual(16);
  });

  test('neg() of a sum made before', () => {
    const ce = new ComputeEngine();
    const q = ce.parse('x+1');
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    expect(q.neg().subs({ x: 10 }).N().re).toEqual(-11);
  });

  test('a written call of the user Add is one term', () => {
    const ce = new ComputeEngine();
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    expect(ce.box(['Add', 2, 3]).evaluate().json).toEqual(6);
    const m = ce.box(['Add', 2, 'x']); // 14 at x = 7
    expect(m.add(ce.One).subs({ x: 7 }).N().re).toEqual(15);
    expect(m.neg().subs({ x: 7 }).N().re).toEqual(-14);
  });

  test('a written call of an extension of Add with its own evaluate calls it', () => {
    const ce = new ComputeEngine();
    const libraryEvaluate = ce.lookupDefinition('Add')!.operator!
      .evaluate as any;
    ce.declare(
      'Add',
      {
        evaluate: (ops, options) =>
          ops.length === 2 ? ce.number(99) : libraryEvaluate(ops, options),
        compile: 'inherit',
      } as any,
      { extend: true }
    );
    ce.assign('y', 5);
    expect(ce.box(['Add', 1, 'y']).evaluate().json).toEqual(99);
    expect(ce.parse('1+y').evaluate().json).toEqual(99);
  });

  test('without a user Add, the sum is not changed', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('x+1').add(ce.parse('y')).json).toEqual([
      'Add',
      'x',
      'y',
      1,
    ]);
  });
});

describe('CE-3559: a negation, power or root built after a user function of that name', () => {
  test('a user Negate', () => {
    const ce = new ComputeEngine();
    const x = ce.parse('x');
    const s = ce.parse('x+1');
    ce.assign('Negate', ce.parse('(a) \\mapsto 100'));
    expect(x.neg().subs({ x: 3 }).N().re).toEqual(-3);
    expect(s.neg().subs({ x: 3 }).N().re).toEqual(-4);
    // A written call of the user `Negate` is one term
    const m = ce.box(['Negate', 'x']); // 100
    expect(m.add(ce.One).subs({ x: 3 }).N().re).toEqual(101);
    expect(m.neg().subs({ x: 3 }).N().re).toEqual(-100);
    // ... also as a factor of a product, and under a root
    const p = ce.box(['Multiply', 2, ['Negate', 'x']]); // 200
    expect(p.neg().subs({ x: 3 }).N().re).toEqual(-200);
    expect(m.root(3).subs({ x: 3 }).N().re).toBeCloseTo(Math.cbrt(100), 12);
  });

  test('root() keeps a written call of a user Power, Sqrt or Root whole', () => {
    const ce = new ComputeEngine();
    ce.assign('Power', ce.parse('(a, b) \\mapsto a + b'));
    ce.assign('Sqrt', ce.parse('(a) \\mapsto 100'));
    ce.assign('Root', ce.parse('(a, b) \\mapsto 100'));
    const at3 = (e: ReturnType<typeof ce.box>) => e.subs({ x: 3 }).N().re;
    expect(at3(ce.box(['Power', 'x', 3]).root(3))).toBeCloseTo(
      Math.cbrt(6),
      12
    );
    // A negative index is the reciprocal of a root, not `Root(…, -3)`
    const r = ce.box(['Power', 'x', 3]).root(-3);
    expect(r.operator).toEqual('Divide');
    expect(at3(r)).toBeCloseTo(1 / Math.cbrt(6), 12);
    expect(at3(ce.box(['Sqrt', 'x']).root(3))).toBeCloseTo(Math.cbrt(100), 12);
    expect(at3(ce.box(['Root', 'x', 2]).root(3))).toBeCloseTo(
      Math.cbrt(100),
      12
    );
  });

  test('a user Power', () => {
    const ce = new ComputeEngine();
    const x = ce.parse('x');
    const s = ce.parse('x+1');
    ce.assign('Power', ce.parse('(a, b) \\mapsto a + b'));
    expect(x.pow(3).subs({ x: 2 }).N().re).toEqual(8);
    expect(s.pow(ce.symbol('y')).subs({ x: 2, y: 3 }).N().re).toEqual(27);
    // A written call of the user `Power` is one value
    const m = ce.box(['Power', 'x', 2]); // 5 at x = 3
    expect(m.pow(2).subs({ x: 3 }).N().re).toEqual(25);
  });

  test('a user Sqrt and Root', () => {
    const ce = new ComputeEngine();
    const x = ce.parse('x');
    const s = ce.parse('x+1');
    ce.assign('Sqrt', ce.parse('(a) \\mapsto 100'));
    ce.assign('Root', ce.parse('(a, b) \\mapsto 100'));
    expect(x.sqrt().subs({ x: 4 }).N().re).toEqual(2);
    expect(x.root(3).subs({ x: 8 }).N().re).toBeCloseTo(2, 12);
    expect(s.sqrt().subs({ x: 3 }).N().re).toEqual(2);
    expect(s.root(3).subs({ x: 7 }).N().re).toBeCloseTo(2, 12);
    expect(ce.number(2).sqrt().N().re).toBeCloseTo(Math.SQRT2, 12);
  });
});
