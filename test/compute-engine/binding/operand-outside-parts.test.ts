import { ComputeEngine } from '../../../src/compute-engine';

// The bounds of a clause and the domain of a set-builder are outside the scope
// of the variable (`outsidePartsAt()`): every walk reads them alike.

const domain = ['Element', 'k', ['Range', 1, 'k']];
const BINDERS: [string, any][] = [
  ['a sum', ['Sum', ['Multiply', 2, 'k'], domain]],
  ['a set', ['Set', ['Multiply', 2, 'k'], domain]],
  [
    'a set with a condition',
    [
      'Set',
      ['Multiply', 2, 'k'],
      ['Condition', ['And', domain, ['Less', 'k', 9]]],
    ],
  ],
  ['a set of a membership', ['Set', domain, ['Condition', ['Less', 'k', 9]]]],
];

describe.each(BINDERS)('the parts outside the scope of %s', (_, node) => {
  test('two equal functions are the same', () => {
    const ce = new ComputeEngine();
    const f = (e: unknown) => ce.expr(['Function', e, 'k'] as any);
    expect(f(node).isSame(f(node))).toBe(true);
    // Control: the same domain with a name that is not the parameter.
    const other = JSON.parse(
      JSON.stringify(node).replace('["Range",1,"k"]', '["Range",1,"m"]')
    );
    expect(f(node).isSame(f(other))).toBe(false);
  });

  test('the domain is free and is substituted', () => {
    const e = new ComputeEngine().expr(node);
    expect(e.unknowns).toEqual(['k']);
    expect(JSON.stringify(e.subs({ k: 5 }, { canonical: true }).json)).toEqual(
      JSON.stringify(e.json).replace(
        /\["Range",1,"k"(,1)?\]/,
        '["Range",1,5$1]'
      )
    );
  });

  test('a name in the domain does not rename the variable', () => {
    const ce = new ComputeEngine();
    const e = ce.expr(
      JSON.parse(
        JSON.stringify(node).replace('["Range",1,"k"]', '["Range",1,"n"]')
      )
    );
    const result = e.subs({ n: ce.symbol('k') }, { canonical: true });
    expect(result.json).toEqual(ce.expr(node).json);
  });
});

test('a user function named `Set` binds nothing', () => {
  const ce = new ComputeEngine();
  ce.pushScope();
  ce.declare('Set', { signature: '(any, any) -> any' });
  const e = ce.expr(['Set', ['Multiply', 2, 'k'], domain] as any);
  expect(e.unknowns).toEqual(['k']);
  expect(e.subs({ k: 5 }).json).toEqual([
    'Set',
    10,
    ['Element', 5, ['Range', 1, 5]],
  ]);
});

test('a substitution keeps the domain of a nested conjunction', () => {
  const set = new ComputeEngine().parse(
    '\\{k \\mid p<k \\land k\\in \\{1,2,3,4,5\\} \\land k<4\\}'
  );
  expect(set.subs({ p: 1 }).evaluate().json).toEqual(['Set', 2, 3]);
  expect(set.subs({ p: 1 }).count).toEqual(2);
});

test.each([
  [['k', 1, 'k']],
  [[['Limits', 'k', 1, 'k']]],
  [[['Tuple', 'k', 1, 'k']]],
  [[['Element', 'k', ['Range', 1, 'k']]]],
])('the bound of the clause %j reads the enclosing name', (clause) => {
  const ce = new ComputeEngine();
  const sum = ['Sum', 'k', ...clause] as any;
  const raw = ce.expr(sum, { form: 'raw' });
  expect(raw.freeVariables).toEqual(['k']);
  expect(raw.subs({ k: 3 }).evaluate().json).toEqual(6);
  // In the formula of a calculus operator, the parameter is not the index.
  const f = ['Function', ['D', ['Multiply', 't', sum], 't'], 'k'];
  expect(ce.expr(['Apply', f, 3] as any).evaluate().json).toEqual(6);
});
