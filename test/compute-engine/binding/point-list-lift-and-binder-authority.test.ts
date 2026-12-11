import { ComputeEngine, isFunction } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';

/**
 * Two residues of the Tycho 245/246 round (fixed 2026-09-03).
 *
 * 1. A scalar function over a LIST OF POINTS is refused: no function maps
 *    over a tuple (`docs/plans/2026-12-10-tuple-is-a-point.md`). `Sqrt(P)`
 *    for `P: list<tuple<number, number>>` is of the type `error`. When the
 *    tuple type is only inferred from the value, the value of the call is a
 *    list whose cells are `incompatible-type` errors.
 *
 * 2. A comprehension binder's type comes from its binding site and is
 *    AUTHORITATIVE (ruled 2026-09-03): a body use that contradicts the
 *    source's element type is a type error, as it is anywhere else. The
 *    binder used to be retyped to `matrix` by the fresh-matrix repair in
 *    validation, so `[q.x + 1 for q in L]` boxed valid and failed only when
 *    evaluated.
 */

describe('a scalar function over a list of points is refused: no function maps over a tuple', () => {
  const ce = new ComputeEngine();
  ce.declare('P', 'list<tuple<number, number>>');
  ce.declare('Q', 'list<tuple<integer, integer, integer>>');
  ce.declare('L', 'list<number>');

  test.each([
    ['Sqrt', ['Sqrt', 'P']],
    ['Sin', ['Sin', 'P']],
    ['Exp', ['Exp', 'P']],
    ['Power', ['Power', 'P', 2]],
  ])('%s(P) is of the type error', (_h, json) => {
    expect(ce.box(json as never).type.toString()).toBe('error');
  });

  test('the arity does not matter: a list of triples', () => {
    expect(ce.box(['Sqrt', 'Q'] as never).type.toString()).toBe('error');
  });

  test('the value is a list of incompatible-type errors, one per element', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('P', ce2.box(['List', ['Tuple', 1, 4], ['Tuple', 9, 16]]));
    const v = ce2.box(['Sqrt', 'P']).evaluate();
    expect(v.operator).toBe('List');
    expect(v.ops!.map((cell) => cell.operator)).toEqual(['Error', 'Error']);
    for (const cell of v.ops!)
      expect(cell.toString()).toMatch(/incompatible-type/);
  });

  test('a whole-point head keeps its scalar cell: Abs of a point is its norm', () => {
    expect(ce.box(['Abs', 'P'] as never).type.matches('list<number>')).toBe(
      true
    );
    expect(ce.box(['Abs', 'P'] as never).type.toString()).not.toContain(
      'tuple'
    );
  });

  test('a list of scalars is untouched', () => {
    expect(ce.box(['Sqrt', 'L'] as never).type.toString()).toBe('list<number>');
  });

  test('a point list zipped with a list of scalars is refused', () => {
    // `Power(P, E)` pairs each point with a scalar exponent: the point is
    // not a number.
    ce.declare('E', 'list<number>');
    expect(ce.box(['Power', 'P', 'E'] as never).type.toString()).toBe('error');
    const ce2 = new ComputeEngine();
    ce2.assign('P', ce2.box(['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]));
    ce2.assign('E', ce2.box(['List', 2, 3]));
    const v = ce2.box(['Power', 'P', 'E'] as never).evaluate();
    expect(v.operator).toBe('List');
    expect(v.ops!.map((cell) => cell.operator)).toEqual(['Error', 'Error']);
    for (const cell of v.ops!)
      expect(cell.toString()).toMatch(/incompatible-type/);
  });

  test('dimensions and rank do not matter: a fixed-length or rank-2 collection of points', () => {
    ce.declare('F', 'list<tuple<number, number>^3>');
    ce.declare('M', 'list<list<tuple<number, number>>>');
    expect(ce.box(['Sqrt', 'F'] as never).type.toString()).toBe('error');
    expect(ce.box(['Sqrt', 'M'] as never).type.toString()).toBe('error');
    const ce2 = new ComputeEngine();
    ce2.assign(
      'M',
      ce2.box(['List', ['List', ['Tuple', 1, 4]], ['List', ['Tuple', 9, 16]]])
    );
    const v = ce2.box(['Sqrt', 'M'] as never).evaluate();
    expect(v.operator).toBe('List');
    for (const row of v.ops!) {
      expect(row.operator).toBe('List');
      expect(row.op1.operator).toBe('Error');
      expect(row.op1.toString()).toMatch(/incompatible-type/);
    }
  });

  test('a union of point lists of one arity is refused', () => {
    ce.declare(
      'U',
      'list<tuple<number, number>> | list<tuple<integer, integer>>'
    );
    expect(ce.box(['Sqrt', 'U'] as never).type.toString()).toBe('error');
  });

  test('a component that could be a collection declines the point shape', () => {
    // `number | list<number>` may be a list at run time, and the tuple would
    // then hold a collection component the claimed type does not admit; the
    // lift keeps its scalar-cell answer for such a list.
    ce.declare('X', 'list<tuple<number, number | list<number>>>');
    expect(ce.box(['Sqrt', 'X'] as never).type.toString()).not.toContain(
      'tuple'
    );
  });

  test('the JavaScript target declines the refused call', () => {
    // `PointX` over `Sqrt(P)`: the operand is of the type `error`.
    const r = compile(ce.box(['PointX', ['Sqrt', 'P']] as never), {
      to: 'javascript',
    });
    expect(r.success).toBe(false);
    expect(r.diagnostic?.code).toBe('static-type-error');
    expect(r.diagnostic?.message).toContain(
      'a sub-expression of the static type error'
    );
  });
});

describe('a comprehension binder is typed by its binding site, authoritatively', () => {
  const ce = new ComputeEngine();
  ce.declare('C', 'tuple<number, number>');
  ce.declare('L', 'list<number>');
  ce.declare('P', 'list<tuple<number, number>>');

  test('a body use that contradicts the element type is a type error', () => {
    for (const source of ['C', 'L']) {
      const e = ce.box([
        'Comprehension',
        ['Add', ['PointX', 'q'], 1],
        ['Element', 'q', source],
      ] as never);
      expect(e.isValid).toBe(false);
      // The binder keeps the element type; it is not rewritten to `matrix`.
      expect(e.ops![1].ops![0].type.toString()).toBe('number');
    }
  });

  test('a body use compatible with the element type keeps the form valid', () => {
    const scalar = ce.box([
      'Comprehension',
      ['Add', 'q', 1],
      ['Element', 'q', 'L'],
    ] as never);
    expect(scalar.isValid).toBe(true);
    expect(scalar.ops![1].ops![0].type.toString()).toBe('number');
    // A tuple is not a collection, and a binder does not range over its
    // components (`docs/plans/2026-11-29-tuple-as-value.md`, item 7).
    expect(
      ce.box([
        'Comprehension',
        ['Add', 'q', 1],
        ['Element', 'q', 'C'],
      ] as never).isValid
    ).toBe(false);
    const point = ce.box([
      'Comprehension',
      ['Add', ['PointX', 'q'], 1],
      ['Element', 'q', 'P'],
    ] as never);
    expect(point.isValid).toBe(true);
    expect(point.ops![1].ops![0].type.toString()).toBe('tuple<number, number>');
  });

  test('the evaluated form agrees with the static verdict', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('C', ce2.box(['List', 5, 7]));
    // A comprehension evaluates to a LAZY collection; materialize it.
    expect(
      ce2
        .box(['Comprehension', ['Add', 'q', 1], ['Element', 'q', 'C']] as never)
        .evaluate({ materialization: true }).json
    ).toEqual(['List', 6, 8]);
  });

  test('a declared scalar scales a matrix without changing its type', () => {
    const ce = new ComputeEngine();
    ce.declare('M', 'matrix');
    ce.declare('a', 'number');
    const e = ce.box(['Determinant', ['Multiply', 'a', 'M']]);
    expect(e.isValid).toBe(true);
    if (!isFunction(e, 'Determinant')) throw new Error('Expected a determinant');
    expect(e.op1.type.toString()).toBe('matrix');
    expect(ce.box('a').type.toString()).toBe('number');
  });
});

describe('a destructuring comprehension binder is typed by its binding site too', () => {
  const ce = new ComputeEngine();
  ce.declare('P', 'list<tuple<number, number>>');
  ce.declare('N', 'list<tuple<integer, tuple<real, real>>>');
  ce.declare('L', 'list<number>');

  test('each leaf takes its component of the element tuple type', () => {
    const e = ce.box([
      'Comprehension',
      ['Add', 'p', 'q'],
      ['Element', ['Tuple', 'p', 'q'], 'P'],
    ] as never);
    expect(e.isValid).toBe(true);
    const pattern = e.ops![1].ops![0];
    expect(pattern.ops!.map((x) => x.type.toString())).toEqual([
      'number',
      'number',
    ]);
  });

  test('a body use that contradicts a leaf type is a type error', () => {
    const e = ce.box([
      'Comprehension',
      ['Add', ['PointX', 'p'], 1],
      ['Element', ['Tuple', 'p', 'q'], 'P'],
    ] as never);
    expect(e.isValid).toBe(false);
  });

  test('a nested pattern binds through the nested tuple type', () => {
    const e = ce.box([
      'Comprehension',
      ['Add', 'k', 'a'],
      ['Element', ['Tuple', 'k', ['Tuple', 'a', 'b']], 'N'],
    ] as never);
    const pattern = e.ops![1].ops![0];
    expect(pattern.ops![0].type.toString()).toBe('integer');
    expect(pattern.ops![1].ops!.map((x) => x.type.toString())).toEqual([
      'real',
      'real',
    ]);
  });

  test('an alias or nominal tuple component binds through its definition', () => {
    const local = new ComputeEngine();
    local.declareType('pt', 'tuple<real, real>', { alias: true });
    local.declareType('Pt', 'tuple<real, real>');
    for (const inner of ['pt', 'Pt']) {
      local.declare(`S_${inner}`, `list<tuple<integer, ${inner}>>`);
      const e = local.box([
        'Comprehension',
        ['Add', 'k', 'a'],
        ['Element', ['Tuple', 'k', ['Tuple', 'a', 'b']], `S_${inner}`],
      ] as never);
      const pattern = e.ops![1].ops![0];
      expect(pattern.ops![1].ops!.map((x) => x.type.toString())).toEqual([
        'real',
        'real',
      ]);
    }
  });

  test('an element type that is not a matching tuple leaves the leaves as declared', () => {
    const e = ce.box([
      'Comprehension',
      'p',
      ['Element', ['Tuple', 'p', 'q'], 'L'],
    ] as never);
    const pattern = e.ops![1].ops![0];
    expect(pattern.ops!.map((x) => x.type.toString())).toEqual([
      'unknown',
      'unknown',
    ]);
  });

  test('a pattern whose arity the element tuple does not match is an error', () => {
    const local = new ComputeEngine();
    local.declare('T3', 'list<tuple<number, number, number>>');
    const e = local.box([
      'Comprehension',
      'p',
      ['Element', ['Tuple', 'p', 'q'], 'T3'],
    ] as never);
    expect(e.isValid).toBe(false);
    expect(e.toString()).toContain('incompatible-type');
  });

  test('a name bound twice by the pattern is an error', () => {
    const local = new ComputeEngine();
    local.declare('P', 'list<tuple<number, number>>');
    const e = local.box([
      'Comprehension',
      'p',
      ['Element', ['Tuple', 'p', 'p'], 'P'],
    ] as never);
    expect(e.isValid).toBe(false);
    expect(e.toString()).toContain('duplicate name');
  });

  test('the wildcard binds nothing', () => {
    const e = ce.box([
      'Comprehension',
      'p',
      ['Element', ['Tuple', 'p', '_'], 'P'],
    ] as never);
    expect(e.ops![1].ops![0].ops![0].type.toString()).toBe('number');
  });

  test('the evaluated form agrees', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('Q', ce2.box(['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]));
    expect(
      ce2
        .box([
          'Comprehension',
          ['Add', 'p', 'q'],
          ['Element', ['Tuple', 'p', 'q'], 'Q'],
        ] as never)
        .evaluate({ materialization: true }).json
    ).toEqual(['List', 3, 7]);
  });
});
