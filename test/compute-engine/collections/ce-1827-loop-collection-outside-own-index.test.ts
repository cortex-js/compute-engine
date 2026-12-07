import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import type {
  Expression,
  MathJsonExpression,
} from '../../../src/compute-engine';
import { isFunction } from '../../../src/compute-engine/boxed-expression/type-guards';

// CE-1827: a loop reads the collection of a clause once, before the first
// pass, so the collection is outside the scope of the index of its own
// clause. In `Loop(body, Element(n, Range(1, n)))`, the `n` of the range is
// the `n` of the enclosing scope, as the bound of `Sum(n, Limits(n, 1, n))`
// is. The same holds for `Comprehension`, for the parallel forms, and for
// the leaves of a destructuring pattern.

function epsil(source: string): unknown {
  return executeEpsil(new ComputeEngine(), source).value?.json;
}

/** The elements of the list that `expr` evaluates to. */
function elements(expr: Expression): unknown[] {
  return [...expr.evaluate().each()].map((x) => x.json);
}

const SQUARES: MathJsonExpression = [
  'Comprehension',
  ['Multiply', 2, 'n'],
  ['Element', 'n', ['Range', 1, 'n']],
];

describe('CE-1827 the collection of a loop clause is outside the scope of its index', () => {
  test('a `for` loop over a range that names the loop variable', () => {
    expect(
      epsil('let n = 3\nlet s = 0\nfor n in 1..n { s += n }\n[s, n]')
    ).toEqual(['List', 6, 3]);
    // The loop in the body reads the `n` of the outer loop.
    expect(
      epsil(
        'let n = 3\nlet t = 0\nfor n in 1..n { for n in 1..n { t += n } }\nt'
      )
    ).toBe(10);
    expect(
      epsil('let n = 3\nlet s = 0\nparallel for n in 1..n { s += n }\ns')
    ).toBe(6);
  });

  test('a loop over the variable of its own name', () => {
    expect(
      epsil('let xs = [1, 2, 3]\nlet s = 0\nfor xs in xs { s += xs }\ns')
    ).toBe(6);
    expect(epsil('let xs = [[1, 2], [3]]\n[xs for xs in xs]')).toEqual([
      'List',
      ['List', 1, 2],
      ['List', 3],
    ]);
  });

  test('a comprehension, with a guard, nested and in a function', () => {
    expect(epsil('let n = 3\n[n for n in 1..n]')).toEqual(['List', 1, 2, 3]);
    // The guard reads the index.
    expect(epsil('let n = 3\n[n for n in 1..n if n > 1]')).toEqual([
      'List',
      2,
      3,
    ]);
    expect(epsil('let n = 3\n[[n for n in 1..n] for n in 1..n]')).toEqual([
      'List',
      ['List', 1],
      ['List', 1, 2],
      ['List', 1, 2, 3],
    ]);
    // The collection reads the variable at the time of the call.
    expect(
      epsil('let n = 3\nlet g = () => [n for n in 1..n]\nn = 2\ng()')
    ).toEqual(['List', 1, 2]);
  });

  test('the name is a parameter of the enclosing function', () => {
    expect(
      epsil('function f(n) { let s = 0; for n in 1..n { s += n }; s }\nf(4)')
    ).toBe(10);
    // The use as a collection types the parameter, so the call does not
    // map over the list.
    expect(
      epsil(
        'function f(ys) { let s = 0; for ys in ys { s += ys }; s }\nf([1, 2, 3])'
      )
    ).toBe(6);
  });

  test('a later clause reads the index of an earlier clause', () => {
    // The first `n` is the outer one; `1..n` of the second clause reads the
    // index of the first clause.
    expect(epsil('let n = 2\n[[a, n] for n in 1..n, a in 1..n]')).toEqual([
      'List',
      ['List', 1, 1],
      ['List', 1, 2],
      ['List', 2, 2],
    ]);
    // A clause that binds a name again reads the earlier binding.
    expect(epsil('[n for n in 1..2, n in 1..n]')).toEqual(['List', 1, 1, 2]);
    // The collection of a later clause is outside the scope of its index.
    expect(epsil('let n = 2\n[[a, n] for a in 1..2, n in 1..n]')).toEqual([
      'List',
      ['List', 1, 1],
      ['List', 1, 2],
      ['List', 2, 1],
      ['List', 2, 2],
    ]);
  });

  test('the leaves of a destructuring pattern', () => {
    expect(
      epsil('let p = 10\nlet q = 20\n[p + q for (p, q) in [(1, p), (q, 5)]]')
    ).toEqual(['List', 11, 25]);
  });

  test('the routes ce.box() and ce.function() agree', () => {
    const boxed = new ComputeEngine();
    boxed.assign('n', 3);
    expect(elements(boxed.box(SQUARES))).toEqual([2, 4, 6]);

    const built = new ComputeEngine();
    built.assign('n', 3);
    const raw = (x: MathJsonExpression) => built.box(x, { form: 'raw' });
    expect(
      elements(
        built.function('Comprehension', [
          raw(['Multiply', 2, 'n']),
          raw(['Element', 'n', ['Range', 1, 'n']]),
        ])
      )
    ).toEqual([2, 4, 6]);

    // Canonical operands: the `n` of the range is already the outer one.
    const canonical = new ComputeEngine();
    canonical.assign('n', 3);
    const first = canonical.box(SQUARES);
    if (!isFunction(first)) throw new Error('expected a function expression');
    expect(
      elements(canonical.function('Comprehension', [...first.ops]))
    ).toEqual([2, 4, 6]);
  });

  test('the name in the collection is free in every form', () => {
    for (const form of ['canonical', 'structural', 'raw'] as const) {
      const ce = new ComputeEngine();
      const expr = ce.box(SQUARES, { form });
      expect([form, expr.freeVariables]).toEqual([form, ['n']]);
      // A substitution replaces the name in the collection, not the index.
      expect([form, expr.subs({ n: 3 }).json]).toEqual([
        form,
        [
          'Comprehension',
          ['Multiply', 2, 'n'],
          ['Element', 'n', ['Range', 1, 3]],
        ],
      ]);
    }
    const ce = new ComputeEngine();
    expect(elements(ce.box(SQUARES).subs({ n: 3 }))).toEqual([2, 4, 6]);
    const pattern = ce.box([
      'Comprehension',
      ['Add', 'p', 'q'],
      [
        'Element',
        ['Tuple', 'p', 'q'],
        ['List', ['Tuple', 1, 'p'], ['Tuple', 'q', 5]],
      ],
    ]);
    expect(pattern.freeVariables).toEqual(['p', 'q']);
    expect(elements(pattern.subs({ p: 10, q: 20 }))).toEqual([11, 25]);
  });

  test('a function literal over the name', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', SQUARES, 'n']);
    expect(elements(ce.function('Apply', [f, ce.number(3)]))).toEqual([
      2, 4, 6,
    ]);
  });

  test('a quantifier keeps its variable in scope in its whole clause', () => {
    const ce = new ComputeEngine();
    const forAll = ce.box([
      'ForAll',
      ['Element', 'n', ['Range', 1, 'n']],
      ['Greater', 'n', 0],
    ]);
    expect(forAll.freeVariables).toEqual([]);
  });
});

// CE-2256: an assignment in the collection writes the name that the reads of
// the collection read, the variable around the loop, and not the index of
// the clause or of a later clause.
describe('CE-2256 an assignment in the collection of a loop clause', () => {
  test('a `for` loop whose variable has the name of the written variable', () => {
    expect(
      epsil(
        'let c = 5\nlet s = 0\nfor c in (do { c = 3; [c] }) { s = c }\n[s, c]'
      )
    ).toEqual(['List', 3, 3]);
    expect(
      epsil(
        'let c = 5\nlet s = 0\nfor c in (do { c = 3; [c, 7] }) { s += c }\n[s, c]'
      )
    ).toEqual(['List', 10, 3]);
    expect(
      epsil(
        'let c = 5\nlet s = 0\nfor c in 1..(do { c = 2; c }) { s += c }\n[s, c]'
      )
    ).toEqual(['List', 3, 2]);
    // The leaf of a destructuring pattern.
    expect(
      epsil(
        'let p = 5\nlet s = 0\nfor (p, q) in (do { p = 1; [(p, 2)] }) { s = p + q }\n[s, p]'
      )
    ).toEqual(['List', 3, 1]);
  });

  test('a local of a function, read by a closure', () => {
    expect(
      epsil(
        'function f() { let c = 5; let g = () => c; for c in (do { c = 3; [c] }) { c = 9 }; [c, g()] }\nf()'
      )
    ).toEqual(['List', 3, 3]);
  });

  test('a comprehension, counted and walked', () => {
    // A later clause binds the name: the count of the independent clauses
    // evaluates the collection, and writes the outer variable.
    expect(
      epsil(
        'let c = 5\nlet L = [b for b in (do { c = c + 1; [c] }), c in [1]]\nlet n = length(L)\n[n, c]'
      )
    ).toEqual(['List', 1, 6]);
    // The clause binds the name, after an earlier clause.
    expect(
      epsil(
        'let c = 5\nlet L = [b for a in [1, 2], c in (do { c = c + a; [c] }), b in [c]]\n[length(L), c]'
      )
    ).toEqual(['List', 2, 8]);
    // An earlier clause binds the name: the collection writes that index.
    expect(
      epsil(
        'let c = 5\nlet L = [b for c in [1, 2], b in (do { c = c + 10; [c] })]\n[length(L), c]'
      )
    ).toEqual(['List', 2, 5]);
  });
});

// CE-2377: a read of one element at a positive index does not read the count
// of the comprehension, so a collection that writes a variable is evaluated
// only by the walk that gives the element.
describe('CE-2377 a read of one element of a comprehension with an impure collection', () => {
  const L = 'let c = 5\nlet L = [b for a in [1], b in (do { c = c + 1; [c] })]';

  test('a positive index evaluates the collection once', () => {
    expect(epsil(`${L}\nlet n = L[1]\n[n, c]`)).toEqual(['List', 6, 6]);
    // Each read is a new walk.
    expect(epsil(`${L}\nlet n = L[1]\nlet m = L[1]\n[n, m, c]`)).toEqual([
      'List',
      6,
      7,
      7,
    ]);
    // The collection is evaluated once for each element of the first clause.
    expect(
      epsil(
        'let c = 5\nlet L = [b for a in [1, 2], b in (do { c = c + 1; [c] })]\nlet n = L[2]\n[n, c]'
      )
    ).toEqual(['List', 7, 7]);
  });

  test('a gather of positive indices evaluates the collection once', () => {
    expect(epsil(`${L}\nlet n = L[[1]]\n[n, c]`)).toEqual([
      'List',
      ['List', 6],
      6,
    ]);
  });
});

// CE-2471: the count of a comprehension whose collection is not pure, and
// whose finiteness is not known, comes from an evaluation of the collection
// apart from the walk of the elements. An element read does not read it: a
// read that needs it (a position from the end, a mask, a gather of several
// positions) lists the comprehension by one walk, and stays unevaluated when
// the collection cannot be walked.
describe('CE-2471 a read from the end of a comprehension with an impure collection', () => {
  const L = 'let c = 5\nlet L = [b for a in [1], b in (do { c = c + 1; [c] })]';

  test.each([
    ['L[-1]', 'At'],
    ['last(L)', 'Last'],
    ['L[[true]]', 'At'],
  ])(
    'a collection that cannot be walked: %s stays unevaluated, and c is not changed',
    (read, operator) => {
      const v = epsil(`${L}\nlet n = ${read}\n[n, c]`) as unknown[];
      expect((v[1] as unknown[])[0]).toBe(operator);
      expect(v[2]).toBe(5);
    }
  );

  test('a position that the walk does not reach stays unevaluated', () => {
    // Read in the list: an unevaluated `n` would be evaluated again, by a
    // second walk.
    const v = epsil(`${L}\n[L[2], c]`) as unknown[];
    expect((v[1] as unknown[])[0]).toBe('At');
    expect(v[2]).toBe(6);
  });

  test('a gather of several positions reads one walk up to its largest position', () => {
    expect(epsil(`${L}\n[L[[1, 1]], c]`)).toEqual(['List', ['List', 6, 6], 6]);
    // The walk ends before position 2, and the collection cannot be walked
    // by its form: the read stays unevaluated.
    const v = epsil(`${L}\n[L[[1, 2]], c]`) as unknown[];
    expect((v[1] as unknown[])[0]).toBe('At');
    expect(v[2]).toBe(6);
    // An empty gather walks nothing.
    expect(epsil(`${L}\n[L[[]], c]`)).toEqual(['List', ['List'], 5]);
    // A range of positions is read as a list: one walk, and no count.
    expect(
      epsil(
        'let c = 5\nlet L = [b for a in [1], b in (do { c = c + 1; [c, c + 1] })]\n[L[1..2], c]'
      )
    ).toEqual(['List', ['List', 6, 7], 6]);
  });

  test('a collection that can be walked is listed by one walk', () => {
    // The guard draws a random number, so the collection `L` of `M` is not
    // pure, and the finiteness of `M` is not known.
    const M =
      'let L = [x for x in 1..5 if random() < 2]\nlet M = [x^2 for x in L]';
    expect(
      epsil(
        `${M}\n[last(M), M[-2], M[6], M[[true, false, true]], M[[-1, 1]], M[1]]`
      )
    ).toEqual(['List', 25, 16, 'NaN', ['List', 1, 9], ['List', 25, 1], 1]);
    // A gather of positive positions: past the end of a walk that gave every
    // element, an entry is the absence marker.
    expect(epsil(`${M}\nM[[2, 1, 7]]`)).toEqual(['List', 4, 1, 'NaN']);
  });
});
