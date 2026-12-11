/**
 * CE-2610: a `List` literal whose rows have constant lengths that differ,
 * given to a parameter declared a list of lists of two lengths not stated
 * (`list<list<integer>>`, `list<list<real>>`), compiles on JavaScript as a
 * list of lists of run-time length: at a parameter of a function literal
 * (`Apply`) and of a user function. A literal of rows of one length still
 * binds as a list of rank 2, so `Transpose` of it compiles; `Transpose` of
 * rows of different lengths declines, and so does a parameter of a matrix
 * type, where the interpreter gives an error.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { parseEpsil } from '../../../../src/epsil/parse-epsil';

/** The interpreter's value: a collection is an array. */
function read(e: Expression): unknown {
  // A tuple is not a collection: its components are its operands.
  if (e.operator === 'Tuple') return e.ops!.map(read);
  if (e.isCollection) return [...e.each()].map(read);
  return e.N().re;
}

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('n', 'integer');
  return ce;
}

function check(ce: ComputeEngine, e: Expression): void {
  const r = compile(e, { fallback: false });
  expect(r.success).toBe(true);
  for (const n of [0, 3]) {
    const value = read(e.subs({ n: ce.number(n) }).evaluate());
    expect(r.run!({ n } as never)).toEqual(value);
  }
}

const rows = (t: string, body: unknown, name = 'd') => [
  'Function',
  body,
  ['Typed', name, `'${t}'`],
];

const lengths = ['Map', ['Function', ['Length', 'r'], 'r'], 'd'];

const sums = [
  'Map',
  [
    'Function',
    ['Fold', ['Function', ['Add', 'a', 'x'], 'a', 'x'], 0, 'r'],
    'r',
  ],
  'd',
];

describe('CE-2610: rows of different lengths at a parameter of a list of lists', () => {
  test.each([
    [
      [
        'Add',
        'n',
        [
          'Apply',
          rows('list<list<integer>>', ['Length', 'd']),
          ['List', ['List', 1, 2], ['List', 3]],
        ],
      ],
    ],
    [
      [
        'Apply',
        rows('list<list<integer>>', lengths),
        ['List', ['List', 1, 2], ['List', 3], ['List']],
      ],
    ],
    [
      [
        'Apply',
        rows('list<list<real>>', sums),
        ['List', ['List', 1.5, 2], ['List', 'n'], ['List']],
      ],
    ],
    [
      [
        'Apply',
        rows('list<list<real>>', sums),
        ['List', ['List', 1, 2], ['List', 3]],
      ],
    ],
    [
      [
        'Apply',
        rows('list<list<integer>>', ['Transpose', 'd']),
        ['List', ['List', 1, 'n'], ['List', 3, 4]],
      ],
    ],
    // The same literal elsewhere, before and after the argument: each
    // occurrence is lowered where it is.
    [
      [
        'Tuple',
        ['Length', ['List', ['List', 1, 2], ['List', 3]]],
        [
          'Apply',
          rows('list<list<integer>>', ['Length', 'd']),
          ['List', ['List', 1, 2], ['List', 3]],
        ],
        ['Length', ['List', ['List', 1, 2], ['List', 3]]],
      ],
    ],
  ])('Apply %#', (json) => {
    const ce = engine();
    check(ce, ce.box(json as never));
  });

  test.each([
    'function g(d: list<list<integer>>) -> integer { Length(d) }\ng([[1, 2], [3]]) + n',
    'function g(d: list<list<integer>>) -> integer { Length(d) }\ng([[1, 2], [3]]) + g([[1], [2, 3], []]) + g([[1, 2], [3, 4]]) + n',
    'function g(d: list<list<real>>) -> integer { Length(d) }\ng([[1, 2], [3.5]]) + n',
    'function g(d: list<list<real>>) { Map((r) -> Fold((a, x) -> a + x, 0, r), d) }\ng([[1.5, 2], [n], []])',
  ])('%s', (source) => {
    const ce = engine();
    check(ce, ce.box(parseEpsil(source)[0] as never));
  });

  test.each([
    [
      'Transpose of rows of different lengths',
      rows('list<list<integer>>', ['Transpose', 'd']),
    ],
    ['a parameter of a matrix type', rows('matrix', ['Length', 'd'])],
  ])('declines: %s', (_, f) => {
    const ce = engine();
    expect(() =>
      compile(
        ce.box(['Apply', f, ['List', ['List', 1, 2], ['List', 3]]] as never),
        { fallback: false }
      )
    ).toThrow(/Could not compile/);
  });
});
