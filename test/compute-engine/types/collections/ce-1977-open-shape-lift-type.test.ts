/**
 * CE-1977, CE-2381, CE-2405, CE-2856, CE-2858, CE-2461: the type of an
 * element-wise application holds its value when an operand has an arm whose
 * shape is open.
 *
 * - The cell of a trigger typed `indexed_collection<E>` (or `range`) is typed
 *   as the cell of `list<E>` (`list<integer>`): `Abs` over
 *   `indexed_collection<number>` has `NaN` cells (CE-1977).
 * - A trigger with an arm of an open kind (`collection<number>`, a set) or of
 *   an open depth (`list`), or a ragged `broadcastable<list<integer>>` beside
 *   a list, gives `broadcastable<R>` or the open form
 *   `R | list<R | list<any>>`, with the scalar arm kept (CE-2381, CE-2405,
 *   CE-2856).
 * - A tensor of an open rank beside a list of lists keeps its open rank in
 *   the typing arm by arm (CE-2858).
 * - A call of a function literal over a union with a set arm that the slot
 *   takes whole is typed arm by arm (CE-2461).
 */

import { ComputeEngine } from '../../../../src/compute-engine';

type Json = unknown;

function typeOf(decls: Record<string, string>, expr: Json): string {
  const ce = new ComputeEngine();
  for (const [k, t] of Object.entries(decls)) ce.declare(k, t);
  return ce.box(expr as never).type.toString();
}

/** Whether the value of `expr`, with the values `values`, matches the type
 * that `expr` has before the values are assigned. */
function valueMatchesType(
  decls: Record<string, string>,
  expr: Json,
  values: Record<string, Json>
): boolean {
  const ce = new ComputeEngine();
  for (const [k, t] of Object.entries(decls)) ce.declare(k, t);
  const e = ce.box(expr as never);
  const t = e.type;
  for (const [k, v] of Object.entries(values)) ce.assign(k, ce.box(v as never));
  return e.evaluate().type.matches(t);
}

describe('CE-1977: the cell of an indexed collection is that of a list', () => {
  test.each([
    ['number', 'nan | real<0..> | signed_infinity'],
    ['real', 'real<0..>'],
    ['integer', 'integer<0..>'],
  ])('the list arm of Abs(u) for u: indexed_collection<%s>', (e, cell) => {
    expect(typeOf({ u: `list<${e}>` }, ['Abs', 'u'])).toBe(`list<${cell}>`);
    expect(typeOf({ u: `indexed_collection<${e}>` }, ['Abs', 'u'])).toContain(
      `list<${cell}>`
    );
  });

  test('a NaN element of the list is in the list arm', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'indexed_collection<number>');
    const a = ce.box(['Abs', 'u']);
    ce.assign('u', ce.box(['List', 'NaN', 1]));
    const cell = ce.type('nan | real<0..> | signed_infinity');
    expect(a.type.toString()).toContain(
      'list<nan | real<0..> | signed_infinity>'
    );
    for (const x of a.N().ops!) expect(x.type.matches(cell)).toBe(true);
  });

  test('the cell of a range is that of a list of integers', () => {
    expect(typeOf({}, ['Abs', ['Range', 1, 3]])).toBe('list<integer<0..>>');
  });
});

describe('CE-2381: an abstract collection arm beside a list arm', () => {
  test.each([
    ['collection<number> | list<tuple> | real', ['Add', 1, 'xs']],
    ['collection<number> | list<real> | value', ['Add', 1, 'xs']],
    ['collection<number> | list<tuple> | real', ['Sin', 'xs']],
    ['collection<number> | list<tuple> | real', ['Negate', 'xs']],
    ['collection<number> | list<tuple> | real', ['Abs', 'xs']],
  ])('xs: %s, %j holds the value for xs := 5', (decl, expr) => {
    expect(valueMatchesType({ xs: decl }, expr, { xs: 5 })).toBe(true);
    expect(valueMatchesType({ xs: decl }, expr, { xs: ['List', 1, 2] })).toBe(
      true
    );
  });

  test('the scalar arm is kept', () => {
    expect(
      typeOf({ xs: 'collection<number> | list<tuple> | real' }, [
        'Add',
        1,
        'xs',
      ])
    ).toBe('broadcastable<number | tuple>');
  });

  // A list arm whose rows can differ in length beside an arm of an open
  // kind: the type is the open form, which holds a ragged value.
  test.each([
    ['collection<number> | list<list<number>> | real', ['Add', 1, 'xs']],
    ['collection<number> | list<list<number>>', ['Sin', 'xs']],
    ['set<number> | list<list<number>>', ['Negate', 'xs']],
    ['collection<number> | list<list<number>> | real', ['Less', 'xs', 2]],
    ['collection<number | list<number>> | list<tuple>', ['Less', 'xs', 2]],
  ])('xs: %s, %j holds a ragged value', (decl, expr) => {
    expect(
      valueMatchesType({ xs: decl }, expr, {
        xs: ['List', ['List', 1, 2], ['List', 3]],
      })
    ).toBe(true);
  });
});

describe('an operand with an arm of an open kind beside a list', () => {
  test.each([
    ['list<number>', ['List', 1, 2]],
    ['list<list<number>>', ['List', ['List', 1, 2], ['List', 3, 4]]],
    ['list<list<number>>', ['List', ['List', 1, 2], ['List', 3]]],
  ])('ys: %s, ys + xs holds the value for xs := [1, 2]', (ysType, ys) => {
    expect(
      valueMatchesType(
        { xs: 'collection<number> | tuple<number, number>', ys: ysType },
        ['Add', 'ys', 'xs'],
        { xs: ['List', 1, 2], ys }
      )
    ).toBe(true);
  });
});

describe('a list of strings or of lists, under a head that joins it', () => {
  test('String joins the list into one string', () => {
    expect(
      valueMatchesType(
        { xs: 'list<string> | list<list<any>>' },
        ['String', 'xs'],
        { xs: ['List', { str: 'a' }, { str: 'b' }] }
      )
    ).toBe(true);
  });
});

describe('a list of strings or of lists, mapped by Characters', () => {
  test('every list arm of the result is kept', () => {
    expect(
      valueMatchesType(
        { xs: 'list<string> | list<list<any>>' },
        ['Characters', 'xs'],
        { xs: ['List', { str: 'ab' }] }
      )
    ).toBe(true);
  });
});

describe('CE-2405: a ragged operand beside a list literal', () => {
  const decls = { v: 'broadcastable<list<integer>>' };
  const values = { v: ['List', ['List', 1, 2], ['List', 3]] };
  test.each([
    [['Less', 'v', ['List', 1, 2]], 'list<boolean | list<any>>'],
    [['Less', ['List', 1, 2], 'v'], 'list<boolean | list<any>>'],
    [['Add', 'v', ['List', 1, 2]], 'list<integer | list<any>>'],
  ])('%j is typed %s and holds the value', (expr, expected) => {
    expect(typeOf(decls, expr)).toBe(expected);
    expect(valueMatchesType(decls, expr, values)).toBe(true);
  });
});

describe('CE-2856: a point or a list of any values', () => {
  test.each([
    'tuple<number, number> | list',
    'tuple<number, number> | list<list>',
  ])('p: %s, p / 2 holds a list of lists', (decl) => {
    expect(
      valueMatchesType({ p: decl }, ['Divide', 'p', 2], {
        p: ['List', ['List', 1, 2]],
      })
    ).toBe(true);
    expect(
      valueMatchesType({ p: decl }, ['Divide', 'p', 2], {
        p: ['List', ['List', ['List', 1, 2]]],
      })
    ).toBe(true);
  });

  test('a point stays a point', () => {
    expect(
      valueMatchesType(
        { p: 'tuple<number, number> | list' },
        ['Divide', 'p', 2],
        { p: ['Tuple', 1, 2] }
      )
    ).toBe(true);
  });

  test('a broadcastable of a point or a list of any values', () => {
    expect(
      valueMatchesType(
        { p: 'broadcastable<tuple<number, number> | list>' },
        ['Divide', 'p', 2],
        { p: ['List', ['List', ['List', 1, 2]]] }
      )
    ).toBe(true);
  });
});

describe('CE-2858: a tensor of an open rank beside a list of lists', () => {
  const decls = {
    p: 'tuple<real, real> | list<list<real>>',
    w: 'tensor<real>',
  };
  test('w + p is a tensor', () => {
    expect(typeOf(decls, ['Add', 'w', 'p'])).toBe('tensor<real>');
    expect(
      valueMatchesType(decls, ['Add', 'w', 'p'], {
        p: ['List', ['List', 1, 2]],
        w: ['List', ['List', ['List', 10, 20], ['List', 30, 40]]],
      })
    ).toBe(true);
  });
});

describe('CE-2461: a set arm that the slot takes whole', () => {
  test.each([
    '(x: broadcastable<T>) -> tuple<T, T> where T: set<integer>',
    '(x: broadcastable<set<integer>>) -> any',
  ])('f: %s, f(u) holds the pair of one set', (sig) => {
    for (const value of [
      ['Set', 1],
      ['List', ['Set', 1], ['Set', 2]],
    ]) {
      const ce = new ComputeEngine();
      ce.declare('f', sig);
      ce.assign('f', ce.parse('x \\mapsto (x, x)'));
      ce.declare('u', 'list<set<integer>> | set<integer>');
      const e = ce.box(['f', 'u']);
      const t = e.type;
      ce.assign('u', ce.box(value as never));
      expect(e.evaluate().type.matches(t)).toBe(true);
    }
  });

  test('the generic signature gives both arms', () => {
    const ce = new ComputeEngine();
    ce.declare(
      'f',
      '(x: broadcastable<T>) -> tuple<T, T> where T: set<integer>'
    );
    ce.assign('f', ce.parse('x \\mapsto (x, x)'));
    ce.declare('u', 'list<set<integer>> | set<integer>');
    expect(ce.box(['f', 'u']).type.toString()).toBe(
      'list<tuple<set<integer>, set<integer>>> | tuple<set<integer>, set<integer>>'
    );
  });
});
