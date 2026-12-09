/**
 * CE-2571 (GitHub #638): `List()` given to a parameter declared a list of
 * lists of two lengths not stated (`list<list<integer>>`) compiles on
 * JavaScript, as the list of no row, of the lane of the declared elements:
 * at a parameter of a function literal (`Apply`) and of a user function.
 * At a parameter of a matrix type the interpreter gives an error, and the
 * compilation declines.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { parseEpsil } from '../../../../src/epsil/parse-epsil';

/** The interpreter's value: a collection is an array. */
function read(e: Expression): unknown {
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

const fold = (row: unknown) => [
  'Fold',
  ['Function', ['Join', 'a', ['List', row]], 'a', 'i'],
  'acc',
  ['Range', 1, 'n'],
];

describe('CE-2571: an empty list at a parameter of a list of lists', () => {
  test.each([
    [['Apply', rows('list<list<integer>>', ['Length', 'd']), ['List']]],
    [['Apply', rows('list<list<real>>', ['Length', 'd']), ['List']]],
    [
      [
        'Apply',
        rows('list<list<integer>>', [
          'Map',
          ['Function', ['Length', 'r'], 'r'],
          'd',
        ]),
        ['List'],
      ],
    ],
    [
      [
        'Apply',
        rows('list<list<integer>>', fold(['Range', 1, 'i']), 'acc'),
        ['List'],
      ],
    ],
    [
      [
        'Apply',
        rows('list<list<real>>', fold(['Range', 1, 'i']), 'acc'),
        ['List'],
      ],
    ],
  ])('Apply %#', (json) => {
    const ce = engine();
    check(ce, ce.box(json as never));
  });

  test.each([
    'function g(d: list<list<integer>>) -> integer { Length(d) }\ng([]) + n',
    'function g(d: list<list<integer>>) -> integer { Length(d) }\ng([[1, 2], [3, 4]]) + g([]) + n',
    'function h(acc: list<list<integer>>) { Fold((a, i) -> Join(a, [Range(1, i)]), acc, Range(1, n)) }\nh([])',
    'function h(acc: list<list<real>>) { Fold((a, i) -> Join(a, [[i / 2]]), acc, Range(1, n)) }\nh([])',
  ])('%s', (source) => {
    const ce = engine();
    check(ce, ce.box(parseEpsil(source)[0] as never));
  });

  test('declines at a parameter of a matrix type', () => {
    const ce = engine();
    expect(() =>
      compile(
        ce.box(['Apply', rows('matrix', ['Length', 'd']), ['List']] as never),
        { fallback: false }
      )
    ).toThrow(/Could not compile/);
  });
});
