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
import { compile } from '../../../src/compile';
import type { CompilationResult } from '../../../src/compute-engine/compilation/types';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import { parseEpsil } from '../../../src/epsil/parse-epsil';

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

// CE-2690: the value determines whether the join splices a list.
describe('an operand whose shape can change', () => {
  const pointsOrRows = 'list<tuple<integer, integer>> | matrix<integer>';
  const ROWS = ['List', ['List', 1, 2], ['List', 3, 4]];

  for (const head of ['Join', 'ListJoin']) {
    test(`${head} follows a new value of the variable`, () => {
      const ce = new ComputeEngine();
      ce.declare('P', pointsOrRows);
      ce.assign('P', ce.box(POINTS));
      const e = ce.box([head, ['At', 'P', 1], ['List', 3]]);
      expect(e.operator).toBe(head);
      expect(e.evaluate().json).toEqual(['List', ['Tuple', 1, 2], 3]);
      ce.assign('P', ce.box(ROWS));
      expect(e.evaluate().json).toEqual(['List', 1, 2, 3]);
    });
  }

  test('a sum of points of the variable', () => {
    const ce = new ComputeEngine();
    ce.declare('P', pointsOrRows);
    ce.assign('P', ce.box(POINTS));
    const e = ce.box([
      'Join',
      ['List', 0],
      ['Add', ['At', 'P', 1], ['At', 'P', 2]],
    ]);
    expect(e.evaluate().json).toEqual(['List', 0, ['Tuple', 4, 6]]);
    ce.assign('P', ce.box(ROWS));
    expect(e.evaluate().json).toEqual(['List', 0, 4, 6]);
  });

  test('a record that holds a point', () => {
    const ce = new ComputeEngine();
    ce.assign('D', ce.box(['Dictionary', ['Tuple', "'a'", ['Tuple', 1, 2]]]));
    const e = ce.box(['Join', ['At', 'D', "'a'"], ['List', 3]]);
    expect(e.evaluate().json).toEqual(['List', ['Tuple', 1, 2], 3]);
    ce.assign('D', ce.box(['Dictionary', ['Tuple', "'a'", ['List', 1, 2]]]));
    expect(e.evaluate().json).toEqual(['List', 1, 2, 3]);
  });

  test('control: a variable that holds a number folds', () => {
    // The tuple type of the operand comes from the `Tuple` literal.
    const ce = new ComputeEngine();
    ce.assign('s', ce.box(0.5));
    const e = ce.box([
      'Join',
      ['List', ['Tuple', 0, 0]],
      ['Multiply', 's', ['Tuple', 1, 2]],
    ]);
    expect(e.operator).toBe('List');
    expect(e.N().toString()).toBe('[(0, 0),(0.5, 1)]');
  });

  test('control: a declared variable folds', () => {
    const ce = new ComputeEngine();
    ce.declare('P', 'list<tuple<integer, integer>>');
    ce.assign('P', ce.box(POINTS));
    const e = ce.box(['Join', ['At', 'P', 1], ['List', 3]]);
    expect(e.json).toEqual(['List', ['At', 'P', 1], 3]);
    expect(e.evaluate().json).toEqual(['List', ['Tuple', 1, 2], 3]);
  });
});

// CE-5379: `n - (1, 2)` with `n` untyped when the join is boxed is typed as
// one point, and its value is a list of points when `n` holds one.
describe('a point computed from an operand with no type yet', () => {
  const run = (source: string): string =>
    executeEpsil(new ComputeEngine(), source).value.toString();
  const N = 'let n = listFrom([(i, i) for i in 1..3])\n';
  const SIX = '[(0, -1),(1, 0),(2, 1),(1, 1),(2, 2),(3, 3)]';

  test('the witness: a list computed before the function', () => {
    expect(
      run(`let n = listFrom([(i, i) for i in 1..3])
function f(v) { join(n - (1, 2), n) }
f(3)`)
    ).toBe(SIX);
  });

  test.each([
    ['a spread', '[...(n - (1, 2)), ...n]'],
    ['a local', 'let p = n - (1, 2); join(p, n)'],
    ['a branch', 'join(if v > 0 { n - (1, 2) } else { (0, 0) }, n)'],
    ['nested arithmetic', 'join(-((1, 2) - n), n)'],
  ])('%s', (_, body) => {
    expect(run(`${N}function f(v) { ${body} }\nf(3)`)).toBe(SIX);
  });

  test('a call of a user function', () => {
    expect(
      run(
        `${N}function g(u) { u - (1, 2) }\nfunction f(v) { join(g(n), n) }\nf(3)`
      )
    ).toBe(SIX);
  });

  test.each([
    ['nested calls', 'function g(u) { u - (1, 1) }', 'g(g(n)) + (1, 0)'],
    [
      'a second parameter with a type',
      'function g(u, k: integer) { u - (k, 2) }',
      'g(n, 1)',
    ],
    [
      'a recursive function',
      'function g(u, k) { if k <= 0 { u - (1, 2) } else { g(u - (0, 0), k - 1) } }',
      'g(n, 2)',
    ],
  ])('a call of a user function: %s', (_, g, call) => {
    expect(run(`${N}${g}\nfunction f(v) { join(${call}, n) }\nf(3)`)).toBe(SIX);
    expect(run(`${N}${g}\nfunction f(v) { [...(${call}), ...n] }\nf(3)`)).toBe(
      SIX
    );
  });

  test('the elements of a set', () => {
    expect(run(`${N}function f(v) { set(...(n - (1, 2)), ...n) }\nf(3)`)).toBe(
      'Set((0, -1), (1, 0), (1, 1), (2, 1), (2, 2), (3, 3))'
    );
  });

  test('a local that holds a multiple of a list', () => {
    expect(run(`${N}function f(v) { let s = 2n; join(s, n) }\nf(3)`)).toBe(
      '[(2, 2),(4, 4),(6, 6),(1, 1),(2, 2),(3, 3)]'
    );
  });

  test('a parameter: a list is spliced, a point is one element', () => {
    const f = 'function f(v) { join(v - (1, 2), [(0, 0)]) }\n';
    expect(run(`${f}f([(1, 1), (2, 2)])`)).toBe('[(0, -1),(1, 0),(0, 0)]');
    expect(run(`${f}f((1, 1))`)).toBe('[(0, -1),(0, 0)]');
  });

  test('control: the spread of a call that gives one point is an error', () => {
    for (const g of [
      'function g(x) { (1, 2) }',
      'function g(x) -> tuple<integer, integer> { (1, 2) }',
    ]) {
      const { value } = executeEpsil(
        new ComputeEngine(),
        `${g}\nfunction f(v) { [...g(v), 3] }\nf(3)`
      );
      expect(value.operator).toBe('f');
    }
  });

  test('the type of a join over a local states no count', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function f(v) { let p = v - (1, 2); join(p, [(0, 0)]) }');
    expect(String(ce.box('f').type)).not.toContain('^');
  });

  test('control: the spread of a tuple literal is an error', () => {
    const e = new ComputeEngine().box([
      'List',
      ['Spread', ['Tuple', 's', 2]],
      3,
    ]);
    expect(e.isValid).toBe(false);
  });

  test('a value assigned after the boxing', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Join', ['Multiply', 'a', ['Tuple', 1, 2]], ['List', 0]]);
    // The type states no count: `a` can hold a list.
    expect(String(e.type)).not.toContain('^');
    expect(e.subs({ a: 3 }).evaluate().json).toEqual([
      'List',
      ['Tuple', 3, 6],
      0,
    ]);
    ce.assign('a', ce.box(['List', 3, 4]));
    expect(e.evaluate().json).toEqual([
      'List',
      ['Tuple', 3, 6],
      ['Tuple', 4, 8],
      0,
    ]);
  });

  describe('compiled', () => {
    const compiled = (source: string): unknown => {
      const ce = new ComputeEngine();
      const [ast] = parseEpsil(source);
      return compile<'javascript'>(ce.box(ast!), {
        to: 'javascript',
        fallback: false,
        constantFold: false,
      }).run({});
    };

    test('a multiple of a point is one element, of a list its points', () => {
      const f = 'function f(s) { Join([(0, 0)], s * (1, 2)) }\n';
      expect(compiled(`${f}f(3)`)).toEqual([
        [0, 0],
        [3, 6],
      ]);
      expect(compiled(`${f}f([3, 4])`)).toEqual([
        [0, 0],
        [3, 6],
        [4, 8],
      ]);
    });

    test('a local that holds a multiple of a name', () => {
      for (const to of ['javascript', 'glsl'] as const) {
        const ce = new ComputeEngine();
        const [ast] = parseEpsil('let s = 2r; Max(Join([1], s))');
        const r = compile(ce.box(ast!), { to, fallback: false });
        expect(r.success).toBe(true);
        if (to === 'javascript')
          expect((r as CompilationResult<'javascript'>).run({ r: 3 })).toBe(6);
      }
    });

    test('a list literal of two types beside a computed list', () => {
      const ce = new ComputeEngine();
      ce.declare('V', 'list<real^40>');
      ce.declare('a', 'real');
      const [ast] = parseEpsil('[...[a, [2, 3]], ...(2V)]');
      expect(
        compile(ce.box(ast!), { to: 'javascript', fallback: false }).success
      ).toBe(true);
    });

    test('a join of a constant length is written out', () => {
      const e = [
        'Join',
        ['Multiply', 'r', ['Tuple', 1, 2]],
        ['List', ['Tuple', 0, 0]],
      ];
      const code = (to: 'javascript' | 'glsl') =>
        compile(new ComputeEngine().box(e), { to, fallback: false }).code;
      expect(code('javascript')).toBe('[[_.r, (_.r * 2)], [0, 0]]');
      expect(code('glsl')).toContain(
        'return vec2[2]((r * v3), vec2(0.0, 0.0));'
      );
    });
  });
});
