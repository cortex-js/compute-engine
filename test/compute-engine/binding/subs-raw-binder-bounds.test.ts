import { ComputeEngine } from '../../../src/compute-engine';
import { subsIfCaptureFree } from '../../../src/compute-engine/boxed-expression/subs-capture-mode';

// The bounds of a `Limits` clause (the collection of an `Element` clause) of
// a `Sum`, `Product` or `Integrate` are read in the scope that encloses the
// binder: in `Sum(x + 1, Limits(x, 1, x + 1))`, the `x` of the upper bound is
// the outer `x`. A raw node has no operator definition, so its clause
// ordering is read from its `Limits` and `Element` operands. The raw form
// must then give the same free variables and the same substitution as the
// structural and canonical forms.

const ce = new ComputeEngine();

const raw = (x: any) => ce.expr(x, { form: 'raw' });

describe('RAW BINDER: BOUNDS OF THE OWN CLAUSE READ THE OUTER INDEX', () => {
  test('Sum: subs() replaces the index name in the upper bound', () => {
    const e = raw([
      'Sum',
      ['Add', 'x', 1],
      ['Limits', 'x', 1, ['Add', 'x', 1]],
    ]);
    expect(e.freeVariables).toEqual(['x']);
    expect(e.subs({ x: 2 }).json).toEqual([
      'Sum',
      ['Add', 'x', 1],
      ['Limits', 'x', 1, ['Add', 2, 1]],
    ]);
  });

  test('Sum: the result agrees with the structural form', () => {
    const json = ['Sum', ['Add', 'x', 1], ['Limits', 'x', 1, ['Add', 'x', 1]]];
    const structural = ce.expr(json, { form: 'structural' });
    expect(raw(json).subs({ x: 2 }).json).toEqual(
      structural.subs({ x: 2 }).json
    );
  });

  test('Sum: an index with another name (control)', () => {
    const e = raw([
      'Sum',
      ['Add', 'k', 1],
      ['Limits', 'k', 1, ['Add', 'x', 1]],
    ]);
    expect(e.freeVariables).toEqual(['x']);
    expect(e.subs({ x: 2 }).json).toEqual([
      'Sum',
      ['Add', 'k', 1],
      ['Limits', 'k', 1, ['Add', 2, 1]],
    ]);
  });

  test('Sum: the index stays bound in the body and at its binding site', () => {
    const e = raw(['Sum', 'x', ['Limits', 'x', 1, 3]]);
    expect(e.freeVariables).toEqual([]);
    expect(e.subs({ x: 2 }).json).toEqual(['Sum', 'x', ['Limits', 'x', 1, 3]]);
  });

  test('Sum: the collection of an Element clause reads the outer index', () => {
    const e = raw([
      'Sum',
      ['Add', 'x', 1],
      ['Element', 'x', ['Range', 1, 'x']],
    ]);
    expect(e.freeVariables).toEqual(['x']);
    expect(e.subs({ x: 2 }).json).toEqual([
      'Sum',
      ['Add', 'x', 1],
      ['Element', 'x', ['Range', 1, 2]],
    ]);
  });

  test('Sum: an earlier clause reads the index of a later clause', () => {
    // The clauses of `Sum` are unordered: the evaluation nests them by
    // their dependencies (`nestDependentLimits()`).
    const e = raw(['Sum', 'x', ['Limits', 'y', 1, 'x'], ['Limits', 'x', 1, 3]]);
    expect(e.freeVariables).toEqual([]);
    expect(e.subs({ x: 2 }).json).toEqual([
      'Sum',
      'x',
      ['Limits', 'y', 1, 'x'],
      ['Limits', 'x', 1, 3],
    ]);
  });

  test('Sum: a later clause reads the index of an earlier clause', () => {
    const e = raw(['Sum', 'x', ['Limits', 'x', 1, 3], ['Limits', 'y', 1, 'x']]);
    expect(e.freeVariables).toEqual([]);
    expect(e.subs({ x: 2 }).json).toEqual([
      'Sum',
      'x',
      ['Limits', 'x', 1, 3],
      ['Limits', 'y', 1, 'x'],
    ]);
  });

  test('Product: subs() replaces the index name in the upper bound', () => {
    const e = raw([
      'Product',
      ['Add', 'x', 1],
      ['Limits', 'x', 1, ['Add', 'x', 1]],
    ]);
    expect(e.freeVariables).toEqual(['x']);
    expect(e.subs({ x: 2 }).json).toEqual([
      'Product',
      ['Add', 'x', 1],
      ['Limits', 'x', 1, ['Add', 2, 1]],
    ]);
  });

  test('Integrate: subs() replaces the variable name in the upper bound', () => {
    const e = raw([
      'Integrate',
      ['Function', ['Add', 'x', 1], 'x'],
      ['Limits', 'x', 0, 'x'],
    ]);
    expect(e.freeVariables).toEqual(['x']);
    expect(e.subs({ x: 2 }).json).toEqual([
      'Integrate',
      ['Function', ['Add', 'x', 1], 'x'],
      ['Limits', 'x', 0, 2],
    ]);
  });

  test('Integrate: the canonical value of the substituted raw form', () => {
    // ∫₀² (x + 1) dx = 2 + 2 = 4
    const e = raw(['Integrate', ['Add', 'x', 1], ['Limits', 'x', 0, 'x']]);
    expect(e.subs({ x: 2 }).canonical.N().re).toBeCloseTo(4, 10);
  });
});

// The clauses of a raw node are read at the operand positions of the
// canonical form, in every spelling of a clause (`Limits`, `Element`,
// `Tuple`, a bare symbol). The body is never read as a clause.
describe('RAW BINDER: CLAUSE SPELLINGS AND POSITIONS', () => {
  test('an Element body is not a clause', () => {
    const e = raw([
      'Sum',
      ['Element', 'x', ['List', 'y']],
      ['Limits', 'y', 1, 3],
    ]);
    expect(e.freeVariables).toEqual(['x']);
    expect(e.subs({ y: 2 }).json).toEqual([
      'Sum',
      ['Element', 'x', ['List', 'y']],
      ['Limits', 'y', 1, 3],
    ]);
  });

  test('a bare-symbol clause binds its index', () => {
    const e = raw(['Sum', 'k', 'k']);
    expect(e.freeVariables).toEqual([]);
    expect(e.subs({ k: 7 }).json).toEqual(['Sum', 'k', 'k']);
  });

  test('a bare-symbol clause after a Limits clause', () => {
    // The `n` of the bound of the earlier clause is the index `n`.
    const e = raw(['Sum', ['Add', 'k', 'n'], ['Limits', 'k', 1, 'n'], 'n']);
    expect(e.freeVariables).toEqual([]);
    expect(e.subs({ n: 7 }).json).toEqual([
      'Sum',
      ['Add', 'k', 'n'],
      ['Limits', 'k', 1, 'n'],
      'n',
    ]);
  });

  test('a Tuple clause binds its index and counts as a clause', () => {
    const e = raw([
      'Sum',
      ['Multiply', 'k', 'j'],
      ['Tuple', 'k', 1, 'j'],
      ['Limits', 'j', 1, 3],
    ]);
    // The `j` of the bound of the earlier clause is the index `j`.
    expect(e.freeVariables).toEqual([]);
    expect(e.subs({ j: 7 }).json).toEqual([
      'Sum',
      ['Multiply', 'k', 'j'],
      ['Tuple', 'k', 1, 'j'],
      ['Limits', 'j', 1, 3],
    ]);
  });
});

// Each spelling of a clause reads its bounds in the scope that encloses the
// binder, and an indefinite clause in any spelling leaves its variable free.
// The raw, structural and canonical forms give the same free variables and
// the same value after `subs()`.
describe('RAW BINDER: SELF-REFERENCING BOUNDS AND INDEFINITE CLAUSES', () => {
  const forms = ['raw', 'structural', 'canonical'] as const;
  const check = (json: any, sub: Record<string, number>, free: string[]) => {
    const results = forms.map((form) => {
      const e = ce.expr(json, { form });
      return {
        free: e.freeVariables,
        value: JSON.stringify(e.subs(sub).canonical.json),
      };
    });
    for (const r of results) {
      expect(r.free).toEqual(free);
      expect(r.value).toEqual(results[2].value);
    }
  };

  test('Sum: a Tuple bound reads the outer index, as a Limits bound', () => {
    check(['Sum', 'k', ['Tuple', 'k', 1, 'k']], { k: 7 }, ['k']);
    check(['Sum', 'k', ['Limits', 'k', 1, 'k']], { k: 7 }, ['k']);
    expect(
      raw(['Sum', 'k', ['Tuple', 'k', 1, 'k']]).subs({ k: 7 }).json
    ).toEqual(['Sum', 'k', ['Tuple', 'k', 1, 7]]);
  });

  test('Sum: a Tuple clause with a held index', () => {
    check(['Sum', 'k', ['Tuple', ['Hold', 'k'], 1, 'k']], { k: 7 }, ['k']);
  });

  test('Sum: a bound of a flat clause reads the outer index', () => {
    check(['Sum', 'k', 'k', 1, 'k'], { k: 7 }, ['k']);
    expect(raw(['Sum', 'k', 'k', 1, 'k']).subs({ k: 7 }).json).toEqual([
      'Sum',
      'k',
      'k',
      1,
      7,
    ]);
  });

  test('Product: a Tuple bound reads the outer index', () => {
    check(['Product', 'k', ['Tuple', 'k', 1, 'k']], { k: 7 }, ['k']);
  });

  test('Integrate: the variable of an indefinite Tuple clause is free', () => {
    check(['Integrate', 'x', ['Tuple', 'x']], { x: 2 }, ['x']);
    // The substitution is applied to the value of the integral at a point.
    expect(raw(['Integrate', 'x', ['Tuple', 'x']]).subs({ x: 2 }).json).toEqual(
      ['EvaluateAt', ['Function', ['Integrate', 'x', ['Tuple', 'x']], 'x'], 2]
    );
  });

  test('Integrate: the variable of an indefinite held clause is free', () => {
    check(['Integrate', 'x', ['Hold', 'x']], { x: 2 }, ['x']);
  });

  test('Integrate: a definite Tuple clause and a flat clause', () => {
    check(['Integrate', 'x', ['Tuple', 'x', 0, 'x']], { x: 2 }, ['x']);
    check(['Integrate', 'x', 'x', 0, 'x'], { x: 2 }, ['x']);
  });

  test('NDSolveFunction: the initial value is not a bound of a flat clause', () => {
    // `NDSolveFunction` reads operand 2 alone as its limits and operand 3
    // as its initial value, so the `x` of `x + 1` stays bound.
    check(['NDSolveFunction', 'x', 'y', 'x', ['Add', 'x', 1]], { x: 2 }, ['y']);
  });
});

// CE-2140. A `Limit` that is not canonical writes its variable after the
// formula: `Limit(f, y, a)`, `Limit(f, y, a, direction)` or
// `Limit(f, To(y, a))`. The canonical form is `Limit(Function(f, y), a)`,
// whose literal binds `y`. The raw and structural forms bind `y` in the same
// places: in the formula and where it is written, and not in the point or
// the direction, which read the enclosing `y`.
describe('RAW LIMIT: THE VARIABLE WRITTEN AFTER THE FORMULA IS BOUND', () => {
  const forms = ['raw', 'structural', 'canonical'] as const;
  const sinc: any = ['Divide', ['Sin', 'y'], 'y'];

  // Each form has the free variables `free`, and the value `value` after the
  // substitution `sub`.
  const check = (
    json: any,
    sub: Record<string, any>,
    free: string[],
    value: any
  ) => {
    for (const form of forms) {
      // An engine for each form: the first use of a symbol infers its type.
      const engine = new ComputeEngine();
      const e = engine.expr(json, { form });
      expect(e.freeVariables).toEqual(free);
      expect(e.subs(sub).evaluate().json).toEqual(value);
    }
  };
  const written = (
    json: any,
    sub: Record<string, any>,
    form: 'raw' | 'structural'
  ) => new ComputeEngine().expr(json, { form }).subs(sub).json;

  test('Limit(f, y, a): subs() keeps the variable', () => {
    const json = ['Limit', sinc, 'y', 0];
    check(json, { y: 3 }, [], 1);
    expect(written(json, { y: 3 }, 'raw')).toEqual(json);
    expect(written(json, { y: 3 }, 'structural')).toEqual(json);
  });

  test('Limit(f, y, a, direction): subs() keeps the variable', () => {
    const json = ['Limit', sinc, 'y', 0, 1];
    check(json, { y: 3 }, [], 1);
    expect(written(json, { y: 3 }, 'raw')).toEqual(json);
  });

  test('Limit(f, To(y, a)): subs() keeps the variable', () => {
    const json = ['Limit', sinc, ['To', 'y', 0]];
    check(json, { y: 3 }, [], 1);
    expect(written(json, { y: 3 }, 'raw')).toEqual(json);
    expect(written(json, { y: 3 }, 'structural')).toEqual(json);
  });

  test('the point reads the enclosing variable of the same name', () => {
    const flat = ['Limit', ['Sin', 'y'], 'y', ['Add', 'y', 1]];
    check(flat, { y: 3 }, ['y'], ['Sin', 4]);
    expect(written(flat, { y: 3 }, 'raw')).toEqual([
      'Limit',
      ['Sin', 'y'],
      'y',
      ['Add', 3, 1],
    ]);
    const arrow = ['Limit', ['Sin', 'y'], ['To', 'y', ['Add', 'y', 1]]];
    check(arrow, { y: 3 }, ['y'], ['Sin', 4]);
    expect(written(arrow, { y: 3 }, 'raw')).toEqual([
      'Limit',
      ['Sin', 'y'],
      ['To', 'y', ['Add', 3, 1]],
    ]);
  });

  test('the direction reads the enclosing variable of the same name', () => {
    expect(
      written(['Limit', ['Sin', 'y'], 'y', 0, 'y'], { y: 1 }, 'raw')
    ).toEqual(['Limit', ['Sin', 'y'], 'y', 0, 1]);
  });

  test('a free symbol of the formula and of the point is replaced', () => {
    check(
      ['Limit', ['Multiply', 'a', ['Sin', 'y']], 'y', 'a'],
      { a: 2 },
      ['a'],
      ['Multiply', 2, ['Sin', 2]]
    );
  });

  test('a replacement that holds the name of the variable is not captured', () => {
    // The variable is renamed, as the parameter of the canonical literal is.
    const json = ['Limit', ['Add', 'a', ['Sin', 'y']], 'y', 0];
    check(json, { a: 'y' }, ['a'], 'y');
    expect(written(json, { a: 'y' }, 'raw')).toEqual([
      'Limit',
      ['Add', 'y', ['Sin', 'y_1']],
      'y_1',
      0,
    ]);
    expect(
      written(
        ['Limit', ['Add', 'a', ['Sin', 'y']], ['To', 'y', 0]],
        { a: 'y' },
        'raw'
      )
    ).toEqual(['Limit', ['Add', 'y', ['Sin', 'y_1']], ['To', 'y_1', 0]]);
    // The point keeps the enclosing `y`.
    expect(
      written(
        ['Limit', ['Add', 'a', ['Sin', 'y']], 'y', ['Add', 'y', 1]],
        { a: 'y' },
        'raw'
      )
    ).toEqual(['Limit', ['Add', 'y', ['Sin', 'y_1']], 'y_1', ['Add', 'y', 1]]);
  });

  test('a held limit binds its variable', () => {
    const engine = new ComputeEngine();
    const held = engine.expr(['Hold', ['Limit', sinc, 'y', 0]]);
    expect(held.freeVariables).toEqual([]);
    expect(held.subs({ y: 3 }).json).toEqual(['Hold', ['Limit', sinc, 'y', 0]]);
    expect(
      engine
        .expr(['ReleaseHold', ['Hold', ['Limit', sinc, 'y', 0]]])
        .subs({ y: 3 })
        .evaluate().json
    ).toEqual(1);
  });

  test('a limit in the body of a sum reads the index in its point', () => {
    const json: any = [
      'Sum',
      ['Limit', ['Multiply', 'k', ['Sin', 'y']], 'y', 'k'],
      ['Limits', 'k', 1, 3],
    ];
    for (const form of forms)
      expect(new ComputeEngine().expr(json, { form }).freeVariables).toEqual(
        []
      );
  });

  test('the symbol after a function literal is the point', () => {
    const json = [
      'Limit',
      ['Function', ['Divide', 1, ['Subtract', 'x', 'a']], 'x'],
      'a',
      1,
    ];
    check(json, { a: 2 }, ['a'], 'PositiveInfinity');
    expect(written(json, { a: 2 }, 'raw')).toEqual([
      'Limit',
      ['Function', ['Divide', 1, ['Subtract', 'x', 2]], 'x'],
      2,
      1,
    ]);
  });

  // CE-2211. The canonical handler reads the type of the formula: a
  // numeric formula that does not contain the symbol still has the symbol
  // as its variable.
  test('a numeric formula without the variable binds it', () => {
    const t2 = ['Power', 't', 2];
    check(['Limit', t2, 'x', 0], { x: 3 }, ['t'], t2);
    check(['Limit', t2, ['To', 'x', 0]], { x: 3 }, ['t'], t2);
    check(
      ['Limit', ['Delimiter', ['Sin', 't']], 'x', 0, 1],
      { x: 3 },
      ['t'],
      ['Sin', 't']
    );
    check(['Limit', ['f', 't'], 'x', 0], { x: 3 }, ['t'], ['f', 't']);
    check(['Limit', 'c', 'x', 0], { x: 3 }, ['c'], 'c');
    expect(written(['Limit', t2, 'x', 0], { x: 3 }, 'raw')).toEqual([
      'Limit',
      t2,
      'x',
      0,
    ]);
  });

  test('a formula that is not a number makes the symbol the point', () => {
    for (const form of ['raw', 'structural', 'canonical'] as const) {
      const list = new ComputeEngine().expr(['Limit', ['List', 1, 2], 'x', 1], {
        form,
      });
      expect(list.freeVariables).toEqual(['x']);
      const engine = new ComputeEngine();
      engine.declare('g', 'function');
      const g = engine.expr(['Limit', 'g', 'x', 1], { form });
      expect(g.freeVariables).toEqual(['g', 'x']);
      const inverse = new ComputeEngine().expr(
        ['Limit', ['InverseFunction', 'Sin'], 'x', 1],
        { form }
      );
      expect(inverse.freeVariables).toEqual(['x']);
      // `Sin` of a list broadcasts: the formula is a list.
      const broadcast = new ComputeEngine().expr(
        ['Limit', ['Sin', ['List', 0, 1]], 'x', 1],
        { form }
      );
      expect(broadcast.freeVariables).toEqual(['x']);
      // The declared result of `h` is a list.
      const declared = new ComputeEngine();
      declared.declare('h', '(real) -> list<real>');
      expect(
        declared.expr(['Limit', ['h', 2], 'x', 1], { form }).freeVariables
      ).toEqual(['x']);
    }
    // The canonical form reads a macro as its body, and the type of `If`
    // from its branches: the node as written does not bind `x`.
    const macro = new ComputeEngine();
    macro.declare('F', { macro: 'Sin' });
    expect(
      macro.expr(['Limit', 'F', 'x', 1], { form: 'raw' }).freeVariables
    ).toContain('x');
    expect(
      new ComputeEngine().expr(
        ['Limit', ['If', 'True', 'True', 'False'], 'x', 1],
        {
          form: 'raw',
        }
      ).freeVariables
    ).toContain('x');
    // A structural formula keeps the definition it was boxed with.
    const engine = new ComputeEngine();
    engine.declare('L', 'list<real>');
    const held = engine.expr(['Limit', 'L', 'x', 1], { form: 'structural' });
    engine.pushScope();
    engine.declare('L', 'real');
    expect(held.freeVariables).toEqual(['L', 'x']);
    engine.popScope();
    expect(written(['Limit', ['List', 1, 2], 'x', 1], { x: 2 }, 'raw')).toEqual(
      ['Limit', ['List', 1, 2], 2, 1]
    );
  });

  test('the symbol after a function name is the point', () => {
    for (const form of ['raw', 'structural'] as const) {
      const e = new ComputeEngine().expr(['Limit', 'Sin', 'a', 1], { form });
      expect(e.freeVariables).toEqual(['a']);
      expect(e.subs({ a: 2 }).json).toEqual(['Limit', 'Sin', 2, 1]);
    }
  });

  test('a constant after the formula is the point', () => {
    // The canonical form reads `Limit(c·x, c, 1)` as the limit at the point
    // `c` from above, so `c` is replaced in the formula and in the point.
    for (const form of ['raw', 'structural'] as const) {
      const engine = new ComputeEngine();
      engine.declare('c', { type: 'real', isConstant: true, value: 2 });
      const e = engine.expr(['Limit', ['Multiply', 'c', 'x'], 'c', 1], {
        form,
      });
      expect(e.subs({ c: 5 }).json).toEqual([
        'Limit',
        ['Multiply', 5, 'x'],
        5,
        1,
      ]);
    }
  });

  test('a structural limit keeps the constant it was boxed with', () => {
    // The symbol `c` of the structural node is the constant, also when a
    // later scope declares a variable of the same name.
    const engine = new ComputeEngine();
    engine.declare('c', { type: 'real', isConstant: true, value: 2 });
    const e = engine.expr(['Limit', ['Multiply', 'c', 'x'], 'c', 1], {
      form: 'structural',
    });
    engine.pushScope();
    engine.declare('c', 'real');
    expect(e.subs({ c: 5 }).json).toEqual([
      'Limit',
      ['Multiply', 5, 'x'],
      5,
      1,
    ]);
    engine.popScope();
  });

  test('a user function named Limit binds nothing', () => {
    for (const form of forms) {
      const engine = new ComputeEngine();
      engine
        .expr([
          'Assign',
          'Limit',
          ['Function', ['Add', 'f', 'v', 'p'], 'f', 'v', 'p'],
        ])
        .evaluate();
      const e = engine.expr(['Limit', ['Power', 'y', 2], 'y', 0], { form });
      expect(e.freeVariables).toEqual(['y']);
      expect(e.subs({ y: 3 }).evaluate().json).toEqual(12);
    }
  });
});

describe('RAW IMPLICIT LIMIT: THE VARIABLE CHOSEN FROM THE FORMULA IS BOUND', () => {
  // `Limit(f, a)`, `NLimit(f, a)`, `ND(f, a)` and `NIntegrate(f, a, b)` write
  // no variable: the canonical form binds the first candidate of the
  // formula. The raw and structural forms bind the same name, in the
  // formula only.
  const forms = ['raw', 'structural', 'canonical'] as const;
  const sinc: any = ['Divide', ['Sin', 'y'], 'y'];

  // Each form has the free variables `free`, and the value `value` (a
  // number, compared at a tolerance) after the substitution `sub`.
  const check = (
    json: any,
    sub: Record<string, any>,
    free: string[],
    value: number
  ) => {
    for (const form of forms) {
      const engine = new ComputeEngine();
      const e = engine.expr(json, { form });
      expect(e.freeVariables).toEqual(free);
      expect(e.subs(sub).evaluate().N().re).toBeCloseTo(value, 6);
    }
  };

  test('Limit(f, a): subs() keeps the variable', () => {
    check(['Limit', sinc, 0], { y: 3 }, [], 1);
  });

  test('Limit(f, a, direction): subs() keeps the variable', () => {
    check(['Limit', sinc, 0, 1], { y: 3 }, [], 1);
  });

  test('NLimit(f, a): subs() keeps the variable', () => {
    check(['NLimit', sinc, 0], { y: 3 }, [], 1);
  });

  test('ND(f, a): subs() keeps the variable', () => {
    check(['ND', ['Power', 'y', 2], 1], { y: 3 }, [], 2);
  });

  test('NIntegrate(f, a, b): subs() keeps the variable', () => {
    check(['NIntegrate', ['Power', 'y', 2], 0, 1], { y: 3 }, [], 1 / 3);
  });

  test('the other symbols of the formula are free', () => {
    // The variable is the first candidate in sorted order: `b` in `b·x`.
    const json = ['NIntegrate', ['Multiply', 'x', 'b'], 0, 'x'];
    check(json, { x: 2, b: 5 }, ['x'], 4);
    expect(
      new ComputeEngine().expr(json, { form: 'raw' }).subs({ x: 2, b: 5 }).json
    ).toEqual(['NIntegrate', ['Multiply', 2, 'b'], 0, 2]);
  });

  test('the point reads the enclosing variable of the same name', () => {
    // `Limit(y·z, y)`: the variable `y` is bound in the formula, and the
    // point `y` is free.
    for (const form of ['raw', 'structural'] as const) {
      const e = new ComputeEngine().expr(
        ['Limit', ['Multiply', 'y', 'z'], 'y'],
        { form }
      );
      expect(e.freeVariables).toEqual(['y', 'z']);
      expect(e.subs({ y: 3, z: 2 }).json).toEqual([
        'Limit',
        ['Multiply', 'y', 2],
        3,
      ]);
    }
  });

  test('a constant after the formula is the point', () => {
    // `Limit(1/x, Pi, 1)` is the limit at π from above: `x` is bound.
    for (const form of ['raw', 'structural'] as const) {
      const e = new ComputeEngine().expr(
        ['Limit', ['Divide', 1, 'x'], 'Pi', 1],
        { form }
      );
      expect(e.freeVariables).toEqual([]);
      expect(e.subs({ x: 3 }).json).toEqual([
        'Limit',
        ['Divide', 1, 'x'],
        'Pi',
        1,
      ]);
    }
  });

  test('a lone symbol is not bound', () => {
    // A lone symbol names a function or holds a formula.
    for (const form of forms) {
      const e = new ComputeEngine().expr(['Limit', 'y', 0], { form });
      expect(e.freeVariables).toEqual(['y']);
    }
  });

  test('a parenthesized formula is the expression it holds', () => {
    const free = (json: any) =>
      forms.map(
        (form) => new ComputeEngine().expr(json, { form }).freeVariables
      );
    // A parenthesized formula binds its first candidate.
    expect(free(['Limit', ['Delimiter', ['Multiply', 'y', 'z']], 0])).toEqual([
      ['z'],
      ['z'],
      ['z'],
    ]);
    // A parenthesized literal names its own parameter.
    expect(
      free([
        'NIntegrate',
        ['Delimiter', ['Function', ['Multiply', 'y', 'z'], 'y']],
        0,
        1,
      ])
    ).toEqual([['z'], ['z'], ['z']]);
    // A parenthesized lone symbol is a lone symbol.
    expect(free(['Limit', ['Delimiter', 'y'], 0])).toEqual([
      ['y'],
      ['y'],
      ['y'],
    ]);
  });

  test('an operand that denotes a function binds nothing', () => {
    // The order `n` of `Derivative(Sin, n)` is free, as in the canonical
    // form.
    for (const form of forms) {
      const e = new ComputeEngine().expr(
        ['ND', ['Derivative', 'Sin', 'n'], 1],
        { form }
      );
      expect(e.freeVariables).toEqual(['n']);
    }
  });

  test('a To point with no variable is the point of the implicit form', () => {
    // `To(2, 1)` names no variable: the limit binds `y`, as the canonical
    // form does.
    for (const form of forms) {
      const e = new ComputeEngine().expr(
        ['Limit', ['Multiply', 'y', 'z'], ['To', 2, 1]],
        { form }
      );
      expect(e.freeVariables).toEqual(['z']);
    }
  });

  test('a user function named ND binds nothing', () => {
    for (const form of ['raw', 'structural'] as const) {
      const engine = new ComputeEngine();
      engine
        .expr(['Assign', 'ND', ['Function', ['Add', 'f', 'p'], 'f', 'p']])
        .evaluate();
      const e = engine.expr(['ND', ['Power', 'y', 2], 1], { form });
      expect(e.freeVariables).toEqual(['y']);
      expect(e.subs({ y: 3 }).evaluate().json).toEqual(10);
    }
  });
});

describe('RAW IMPLICIT FORM: A REPLACEMENT DOES NOT CHANGE THE VARIABLE', () => {
  // A replacement that brings in a candidate that sorts before the variable
  // (`a` before `y`) would change the variable that the rebuilt node
  // chooses. The node writes its variables instead: the formula of a `Limit`
  // becomes the function literal of its variable, as the canonical form
  // holds it, and each limit of an `Integrate` names its variable.
  const forms = ['raw', 'structural', 'canonical'] as const;

  // In each form, `z` replaced by `a`, then `a` replaced by `3`, gives the
  // value `value`: `a` is not the variable of the node, so the second
  // substitution replaces it.
  const at = (json: any, value: number) => {
    for (const form of forms) {
      const e = new ComputeEngine()
        .expr(json, { form })
        .subs({ z: 'a' })
        .subs({ a: 3 });
      expect(e.evaluate().N().re).toBeCloseTo(value, 6);
    }
  };

  test('Limit: the variable stays y', () => {
    const e = raw(['Limit', ['Multiply', 'y', 'z'], 1]).subs({ z: 'a' });
    expect(e.json).toEqual([
      'Limit',
      ['Function', ['Multiply', 'y', 'a'], 'y'],
      1,
    ]);
    expect(e.evaluate().json).toEqual('a');
    at(['Limit', ['Multiply', 'y', 'z'], 2], 6);
  });

  test('NLimit, ND and NIntegrate: the variable stays y', () => {
    at(['NLimit', ['Multiply', 'y', 'z'], 2], 6);
    at(['ND', ['Multiply', 'y', 'y', 'z'], 1], 6);
    at(['NIntegrate', ['Multiply', 'y', 'z'], 0, 1], 1.5);
  });

  test('Integrate with limits that name no variable: the variable stays y', () => {
    const json = [
      'Integrate',
      ['Multiply', 'y', 'z'],
      ['Limits', 'Nothing', 0, 1],
    ];
    const e = raw(json).subs({ z: 'a' });
    expect(e.json).toEqual([
      'Integrate',
      ['Function', ['Multiply', 'y', 'a'], 'y'],
      ['Limits', 'Nothing', 0, 1],
    ]);
    expect(e.evaluate().toString()).toEqual(
      ce.expr(['Multiply', ['Rational', 1, 2], 'a']).toString()
    );
    // A limit written `Range(0, 1)` is kept as written.
    expect(
      raw(['Integrate', ['Multiply', 'y', 'z'], ['Range', 0, 1]]).subs({
        z: 'a',
      }).json
    ).toEqual([
      'Integrate',
      ['Function', ['Multiply', 'y', 'a'], 'y'],
      ['Range', 0, 1],
    ]);
    // Two limits: the variables stay `w` and `y`.
    const two = raw([
      'Integrate',
      ['Multiply', 'y', 'z', 'w'],
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'Nothing', 0, 1],
    ]).subs({ z: 'a' });
    expect(two.json[1]).toEqual([
      'Function',
      ['Multiply', 'y', 'a', 'w'],
      'w',
      'y',
    ]);
    expect(two.subs({ a: 4 }).evaluate().json).toEqual(1);
  });

  test('a bound that reads the name of a variable reads the enclosing value', () => {
    // The variables `x` and `y` are bound in the integrand only: the `x` of
    // the upper bound of the second limit is free, and becomes `2`. The
    // value is `a·(1/2)·(2²/2) = a`.
    const e = raw([
      'Integrate',
      ['Multiply', 'x', 'y', 'z'],
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'Nothing', 0, 'x'],
    ]).subs({ z: 'a', x: 2 });
    expect(e.json[3]).toEqual(['Limits', 'Nothing', 0, 2]);
    expect(e.evaluate().json).toEqual('a');
  });

  test('a replacement that keeps the variable keeps the formula', () => {
    // `y·zz` still chooses `y`: the node is rebuilt as written.
    expect(
      raw(['Limit', ['Multiply', 'y', 'z'], 1]).subs({ z: 'zz' }).json
    ).toEqual(['Limit', ['Multiply', 'y', 'zz'], 1]);
  });

  test('the variable of an indefinite limit stays free', () => {
    // `∫ y·z` in `y`, with `z` replaced by `a`: `a·y²/2`. The variable is
    // written in the limit, and a later substitution of `y` applies the
    // antiderivative at a point: `a·b²/2`.
    const json = [
      'Integrate',
      ['Multiply', 'y', 'z'],
      ['Limits', 'Nothing', 'Nothing', 'Nothing'],
    ];
    const e = raw(json).subs({ z: 'a' });
    expect(e.json).toEqual([
      'Integrate',
      ['Multiply', 'y', 'a'],
      ['Limits', 'y', 'Nothing', 'Nothing'],
    ]);
    const value = (x: any, y: Record<string, number>) =>
      x.subs(y).evaluate().N().re;
    expect(value(e.subs({ y: 'b' }), { a: 3, b: 2 })).toBeCloseTo(6, 6);
    // Replacing the variable itself: `z·b²/2`, not `∫ b·z db` in another
    // variable.
    expect(value(raw(json).subs({ y: 'b' }), { z: 3, b: 2 })).toBeCloseTo(6, 6);
  });

  test('a bound of an indefinite integral reads its own variable outside', () => {
    // `∫_0^x (∫ x·y·z dy) dx` with `z` replaced by `a` and the outer `x` by
    // `2`: the inner value is `x·a·y²/2`, and `∫_0^2 x dx = 2`, so `a·y²`.
    const e = raw([
      'Integrate',
      ['Multiply', 'x', 'y', 'z'],
      ['Limits', 'Nothing', 0, 'x'],
      ['Limits', 'Nothing', 'Nothing', 'Nothing'],
    ]).subs({ z: 'a', x: 2 });
    expect(e.subs({ a: 3, y: 2 }).evaluate().N().re).toBeCloseTo(12, 6);
  });

  test('a definite variable stays bound when an indefinite one is replaced', () => {
    // `∫∫ x·y·z dx dy`, `x` from 0 to 1 and `y` indefinite: `z·y²/4`, so
    // `y` replaced by `w` gives `z·w²/4`.
    const e = raw([
      'Integrate',
      ['Multiply', 'x', 'y', 'z'],
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'Nothing', 'Nothing', 'Nothing'],
    ]).subs({ y: 'w' });
    expect(e.subs({ w: 2, z: 3 }).evaluate().N().re).toBeCloseTo(3, 6);
  });

  test('a user definition of Integrate keeps its operand', () => {
    const engine = new ComputeEngine();
    engine
      .expr(['Assign', 'Integrate', ['Function', 'f', 'f', 'l']])
      .evaluate();
    const e = engine
      .expr(
        ['Integrate', ['Multiply', 'y', 'z'], ['Limits', 'Nothing', 0, 1]],
        { form: 'raw' }
      )
      .subs({ z: 'a' });
    expect(e.json).toEqual([
      'Integrate',
      ['Multiply', 'y', 'a'],
      ['Limits', 'Nothing', 0, 1],
    ]);
  });
});

describe('RAW IMPLICIT FORM: THE VARIABLE DOES NOT CAPTURE A REPLACEMENT', () => {
  // The node binds the variable that it chooses from its formula (`y` in
  // `y·z`). A replacement of `z` that holds `y` must read the outer `y`:
  // the node writes its variable, and the function literal renames its
  // parameter, as in the canonical form.
  const forms = ['raw', 'structural', 'canonical'] as const;

  // In each form, `z` replaced by `y`, then `y` replaced by `3`, gives the
  // value `value`.
  const at = (json: any, value: number) => {
    for (const form of forms) {
      const e = new ComputeEngine()
        .expr(json, { form })
        .subs({ z: 'y' })
        .subs({ y: 3 });
      expect(e.evaluate().N().re).toBeCloseTo(value, 6);
    }
  };

  test('Limit: the replacement reads the outer y', () => {
    const e = raw(['Limit', ['Multiply', 'y', 'z'], 1]).subs({ z: 'y' });
    expect(e.json).toEqual([
      'Limit',
      ['Function', ['Multiply', 'y_1', 'y'], 'y_1'],
      1,
    ]);
    expect(e.evaluate().json).toEqual('y');
    at(['Limit', ['Multiply', 'y', 'z'], 2], 6);
  });

  test('NLimit, ND and NIntegrate: the replacement reads the outer y', () => {
    at(['NLimit', ['Multiply', 'y', 'z'], 2], 6);
    at(['ND', ['Multiply', 'y', 'y', 'z'], 1], 6);
    at(['NIntegrate', ['Multiply', 'y', 'z'], 0, 1], 1.5);
  });

  test('Integrate with limits that name no variable', () => {
    const e = raw([
      'Integrate',
      ['Multiply', 'y', 'z'],
      ['Limits', 'Nothing', 0, 1],
    ]).subs({ z: 'y' });
    expect(e.json).toEqual([
      'Integrate',
      ['Function', ['Multiply', 'y_1', 'y'], 'y_1'],
      ['Limits', 'Nothing', 0, 1],
    ]);
    expect(e.subs({ y: 4 }).evaluate().json).toEqual(2);
  });

  test('the decline mode substitutes instead of declining', () => {
    const e = subsIfCaptureFree(raw(['Limit', ['Multiply', 'y', 'z'], 1]), {
      z: ce.symbol('y'),
    });
    expect(e?.json).toEqual([
      'Limit',
      ['Function', ['Multiply', 'y_1', 'y'], 'y_1'],
      1,
    ]);
  });
});

describe('RAW IMPLICIT FORM: THE WRITTEN NODE KEEPS ITS FUNCTION', () => {
  test('ND substituted in a scope that declares another ND', () => {
    // The structural node is bound to the library `ND`. The node that writes
    // its variable is rebuilt with that function, not with the `ND` of the
    // scope where the substitution runs.
    const engine = new ComputeEngine();
    const e = engine.expr(['ND', ['Multiply', 'y', 'z'], 1], {
      form: 'structural',
    });
    engine.pushScope();
    engine.declare('ND', 'function');
    engine.assign('ND', engine.expr(['Function', 100, 'f', 'p']));
    // The library `ND`, shadowed here, is serialized as `Apply(Module(ND),
    // …)`.
    const r = e.subs({ z: 'y' });
    expect(r.json).toEqual([
      'Apply',
      ['Module', 'ND'],
      ['Function', ['Multiply', 'y_1', 'y'], 'y_1'],
      1,
    ]);
    engine.popScope();
    // The derivative of `y_1 ↦ y_1·y` is `y`: `3` with `y` replaced by `3`.
    // The inner `ND` gives `100`.
    expect(r.subs({ y: 3 }).N().re).toBeCloseTo(3, 6);
  });
});
