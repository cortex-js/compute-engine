import { ComputeEngine } from '../../../../src/compute-engine';
import { structuralComputeCount } from '../../../../src/compute-engine/boxed-expression/boxed-function';
import { _forTesting } from '../../../../src/compute-engine/boxed-expression/match-dispatch';
import { loosenMintedConstructor } from '../../../../src/compute-engine/type-constructors';
import { isFunction } from '../../../../src/compute-engine/boxed-expression/type-guards';

import type { Expression } from '../../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../../src/math-json/types';

/**
 * CE-3134: a `match` on a tagged value of a nominal type (a value of a sum
 * type, `node(k, l, r)`) costs time in proportion to the operands the case
 * reads, not to the size of the whole value.
 *
 * - A tagged value whose operands are data is its own value: it evaluates to
 *   itself, also with the options a handler gives an operand. It is not
 *   written-out data: its constructor is a name that it reads.
 * - A constructor pattern (`node(_k, _, _)`, `leaf()`) is a tier-2 fixed
 *   shape, read in place on a tagged value. On another application of the
 *   same name, the generic matcher decides.
 * - A single wildcard takes a subject that is data as it is, with no
 *   structural copy.
 */

const { getMatchPlan, evaluateMatchReference } = _forTesting;

const ce = new ComputeEngine();
ce.box([
  'Program',
  [
    'DeclareSumType',
    'tr',
    ['Tuple', { str: 'leaf' }, { str: 'nothing' }],
    [
      'Tuple',
      { str: 'node' },
      { str: 'tuple<key: number, left: tr, right: tr>' },
    ],
  ],
] as MathJsonExpression).evaluate();

/** The balanced tree of the keys `lo..hi`, as MathJSON. */
function tree(lo: number, hi: number): MathJsonExpression {
  if (lo > hi) return ['leaf'];
  const m = Math.floor((lo + hi) / 2);
  return ['node', m, tree(lo, m - 1), tree(m + 1, hi)];
}

function planOf(expr: MathJsonExpression) {
  return getMatchPlan(ce, ce.box(expr).canonical.ops!);
}

function ladder(expr: MathJsonExpression): string {
  return ce.box(expr).evaluate().toString();
}

function reference(expr: MathJsonExpression): string {
  const M = ce.box(expr).canonical;
  return evaluateMatchReference(M.ops!, { engine: ce }).toString();
}

describe('CE-3134 — a tagged value of data is its own value', () => {
  test('a tree of numbers evaluates to itself', () => {
    const t = ce.box(tree(1, 7)).evaluate();
    expect(t.toString()).toBe(
      'node(4, node(2, node(1, leaf(), leaf()), node(3, leaf(), leaf())), node(6, node(5, leaf(), leaf()), node(7, leaf(), leaf())))'
    );
    expect(t.evaluate()).toBe(t);
    // The options that a handler gives an operand (`Match` evaluates its
    // subject with them) do not change the value of data.
    expect(
      t.evaluate({ engine: ce, expression: t, effects: ce.effects } as never)
    ).toBe(t);
    expect(t.N()).toBe(t);
  });

  test('a tagged value that holds a symbol is evaluated', () => {
    ce.assign('ce3134x', 5);
    const t = ce.box([
      'node',
      1,
      ['leaf'],
      ['node', 'ce3134x', ['leaf'], ['leaf']],
    ]);
    expect(t.evaluate().toString()).toBe(
      'node(1, leaf(), node(5, leaf(), leaf()))'
    );
  });

  test('its constructors are names that it reads', () => {
    const t = ce.box(['f3134', tree(1, 1)]);
    expect([...t.referencedFunctions].sort()).toEqual([
      'f3134',
      'leaf',
      'node',
    ]);
    expect(ce.box(tree(1, 1)).evaluate().references).toEqual(
      expect.arrayContaining(['leaf', 'node'])
    );
  });

  test('a replaced constructor is read again', () => {
    const t = ce.box(tree(1, 3)).evaluate();
    expect(t.evaluate()).toBe(t);
    let scope = ce.context.lexicalScope;
    while (scope && !scope.bindings.has('node')) scope = scope.parent!;
    const restore = loosenMintedConstructor(ce, scope, 'node')!;
    try {
      // The definition is no longer the inert constructor: the value is
      // evaluated again, as before.
      expect(t.evaluate()).not.toBe(t);
    } finally {
      restore();
    }
    expect(t.evaluate()).toBe(t);
  });

  test('a constructor function replaces the inert constructor', () => {
    const ce2 = new ComputeEngine();
    ce2.declareType('pt3134', 'tuple<number>');
    const t = ce2.box(['pt3134', 2]).evaluate();
    expect(isFunction(t) && t._isValueData()).toBe(true);
    // `updateDef` replaces the definition in the same binding record: the
    // value must read it again, so its `evaluate` handler runs.
    ce2.assign('pt3134', [
      'Function',
      ['Tuple', ['Add', 'x', 'y']],
      'x',
      'y',
    ] as MathJsonExpression);
    expect(isFunction(t) && t._isValueData()).toBe(false);
  });

  test('a tagged value with an exact rational is data, not under N()', () => {
    const t = ce
      .box(['node', ['Rational', 1, 3], ['leaf'], ['leaf']])
      .evaluate();
    expect(t.evaluate()).toBe(t);
    expect(t.N().toString()).toBe(
      'node(0.333333333333333333333, leaf(), leaf())'
    );
  });
});

describe('CE-3134 — constructor patterns are tier-2 shapes', () => {
  test.each<[string, MathJsonExpression, number]>([
    ['node(_k, _, _)', ['node', '_k', '_', '_'], 2],
    ['leaf()', ['leaf'], 2],
    ['a nested constructor', ['node', '_k', ['node', '_a', '_', '_'], '_r'], 2],
    ['a literal operand', ['node', 4, '_', '_'], 2],
    ['a tuple of constructors', ['Tuple', ['leaf'], '_'], 2],
    ['a rest', ['node', '___r'], 3],
    ['a wildcard head', ['_f', '_x'], 3],
    ['a library name', ['Divide', '_a', '_b'], 3],
    ['a repeated name', ['node', '_a', '_a', '_'], 3],
  ])('%s', (_, pattern, tier) => {
    const plan = planOf(['Match', 'x', ['MatchCase', pattern, 1]]);
    expect(plan.segments[0].cases[0].tier).toBe(tier);
  });
});

describe('CE-3134 — the ladder agrees with the reference on tagged values', () => {
  const subjects: MathJsonExpression[] = [
    tree(1, 0),
    tree(1, 1),
    tree(1, 3),
    tree(1, 7),
    ['Tuple', tree(1, 1), tree(1, 0)],
    ['Tuple', tree(1, 0), tree(1, 2)],
    5,
    { str: 'node' },
    ['List', 1, 2],
  ];
  const caseLists: MathJsonExpression[][] = [
    [
      ['MatchCase', ['leaf'], 0],
      ['MatchCase', ['node', '_k', '_', '_'], 'k'],
    ],
    [
      [
        'MatchCase',
        ['node', '_k', ['node', '_a', '_', '_'], '_'],
        ['List', 'k', 'a'],
      ],
      ['MatchCase', ['node', '_k', ['leaf'], '_'], ['List', 'k']],
      ['MatchCase', '_', { str: 'other' }],
    ],
    [
      ['MatchCase', ['node', 2, '_l', '_'], 'l'],
      [
        'MatchCase',
        ['node', '_k', '_', '_'],
        ['Greater', '_k', 1],
        { str: 'big' },
      ],
      ['MatchCase', '_v', 'v'],
    ],
    [
      ['MatchCase', ['Tuple', ['leaf'], '_r'], 'r'],
      ['MatchCase', ['Tuple', '_l', ['leaf']], 'l'],
      ['MatchCase', ['Tuple', '_', '_'], { str: 'both' }],
      ['MatchCase', '_', { str: 'none' }],
    ],
  ];
  for (const [i, cases] of caseLists.entries())
    for (const subject of subjects) {
      const expr: MathJsonExpression = ['Match', subject, ...cases];
      test(`cases ${i + 1}, subject ${JSON.stringify(subject).slice(0, 60)}`, () => {
        expect(ladder(expr)).toBe(reference(expr));
      });
    }
});

describe('CE-3134 — a single wildcard captures what the generic matcher captures', () => {
  test.each<[string, MathJsonExpression]>([
    ['a tree', tree(1, 3)],
    ['a list of numbers', ['List', 1, ['Rational', 1, 2], 3]],
    ['a list with booleans', ['List', 'True', 2, { str: 'a' }]],
    ['a list of trees', ['List', tree(1, 1), tree(1, 0)]],
  ])('%s', (_, json) => {
    const subject = ce.box(json).evaluate();
    const generic = subject.match(ce.box('_v', { canonical: false }));
    const captured = ce
      .box(['Match', json, ['MatchCase', '_v', 'v']])
      .evaluate();
    expect(captured.isSame(generic!['_v'])).toBe(true);
    expect(captured).toBe(captured.evaluate());
  });
});

describe('CE-3134 — another application of the name goes to the generic matcher', () => {
  test('an operator that commutes matches its operands in any order', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('cm', {
      signature: '(number, number) -> number',
      commutative: true,
    });
    const expr: MathJsonExpression = [
      'Match',
      ['cm', 'y', 1],
      ['MatchCase', ['cm', '_a', 1], 'a'],
      ['MatchCase', '_', { str: 'no' }],
    ];
    const M = ce2.box(expr).canonical;
    expect(getMatchPlan(ce2, M.ops!).segments[0].cases[0].tier).toBe(2);
    expect(M.evaluate().toString()).toBe('y');
    expect(evaluateMatchReference(M.ops!, { engine: ce2 }).toString()).toBe(
      'y'
    );
  });
});

describe('CE-3134 — a match does not copy the tree', () => {
  test('a match on a symbol that holds a tree builds no structural form', () => {
    ce.assign('ce3134t', ce.box(tree(1, 63)).evaluate());
    const value = ce.box('ce3134t').evaluate();
    const cases: MathJsonExpression[] = [
      ['MatchCase', ['leaf'], 0],
      ['MatchCase', ['node', '_k', '_', '_'], 'k'],
    ];
    const match = ce.box(['Match', 'ce3134t', ...cases]);
    const wildcard = ce.box(['Match', 'ce3134t', ['MatchCase', '_v', 'v']]);
    const before = structuralComputeCount();
    expect(match.evaluate().toString()).toBe('32');
    const whole: Expression = wildcard.evaluate();
    expect(structuralComputeCount() - before).toBe(0);
    expect(whole).toBe(value);
  });
});
