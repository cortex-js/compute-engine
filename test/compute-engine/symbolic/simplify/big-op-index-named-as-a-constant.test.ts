import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';

/**
 * The simplification of a sum or a product whose index has the name of a
 * constant (`i`, `e`) gives the same value as with an index named `k`, also
 * when the body binds the name again (CE-4305).
 */

type Json = any;

const limits = (v: string, a: Json = 1, b: Json = 3): Json => [
  'Limits',
  v,
  a,
  b,
];
const derivative = (v: string): Json => ['D', ['Power', v, 2], v];
const integral = (v: string): Json => ['Integrate', ['Multiply', 2, v], v];

/** The value of the simplified form of `json`, as a string. */
function simplifiedValue(ce: ComputeEngine, json: Json): string {
  return ce.box(json).simplify().evaluate().toString();
}

describe('a sum whose index has the name of a constant (CE-4305)', () => {
  test('the witness of CE-4305, as written', () => {
    const ce = new ComputeEngine();
    const d = ce
      .box(['Sum', ['D', ['Power', 'i', 2], 'i'], ['Limits', 'i', 1, 3]])
      .simplify();
    expect(d.toString()).toBe('sum_(i=1)^(3)(D(i^2, i))');
    expect(d.evaluate().toString()).toBe('12');
    const f = ce
      .box([
        'Sum',
        ['Integrate', ['Multiply', 2, 'i'], 'i'],
        ['Limits', 'i', 1, 3],
      ])
      .simplify();
    expect(f.toString()).toBe('sum_(i=1)^(3)(int(2i di))');
    expect(f.evaluate().toString()).toBe('14');
  });

  // Each body has the value in the last column with an index `k`.
  const cases: [string, (v: string) => Json, string][] = [
    ['a derivative', (v) => ['Sum', derivative(v), limits(v)], '12'],
    ['an integral', (v) => ['Sum', integral(v), limits(v)], '14'],
    [
      'a product of derivatives',
      (v) => ['Product', derivative(v), limits(v)],
      '48',
    ],
    [
      'a product of integrals',
      (v) => ['Product', integral(v), limits(v)],
      '36',
    ],
    [
      'the index times a derivative',
      (v) => ['Sum', ['Multiply', v, derivative(v)], limits(v)],
      '28',
    ],
    [
      'a derivative of a derivative',
      (v) => ['Sum', ['D', ['D', ['Power', v, 4], v], v], limits(v)],
      '168',
    ],
    [
      'a series',
      (v) => ['Sum', ['Normal', ['Series', ['Exp', v], v, 0, 2]], limits(v)],
      '16',
    ],
    // The upper bound of the inner sum, product or integral is the index of
    // the outer sum.
    [
      'a sum to the index',
      (v) => ['Sum', ['Sum', v, limits(v, 1, v)], limits(v)],
      '10',
    ],
    [
      'a product to the index',
      (v) => ['Sum', ['Product', v, limits(v, 1, v)], limits(v)],
      '9',
    ],
    [
      'an integral to the index',
      (v) => [
        'Sum',
        ['Integrate', ['Multiply', 2, v], limits(v, 0, v)],
        limits(v),
      ],
      '14',
    ],
    // One term: the index is replaced by its value.
    [
      'one term, a derivative',
      (v) => [
        'Sum',
        ['D', ['Multiply', 'y', ['Power', v, 2]], v],
        limits(v, 3, 3),
      ],
      '6y',
    ],
    [
      'one term, an integral',
      (v) => ['Sum', integral(v), limits(v, 3, 3)],
      '9',
    ],
    [
      'one term, a sum to the index',
      (v) => [
        'Sum',
        ['Product', ['Power', v, 2], limits(v, 1, v)],
        limits(v, 3, 3),
      ],
      '36',
    ],
    // The inner product is evaluated during the simplification: its index
    // must not keep a value.
    [
      'the index times a product',
      (v) => [
        'Sum',
        ['Multiply', v, ['Product', ['Power', v, 2], limits(v, 1, 2)]],
        limits(v, 2, 3),
      ],
      '20',
    ],
  ];

  test.each(cases)('%s', (_name, json, expected) => {
    const ce = new ComputeEngine();
    for (const v of ['k', 'i', 'e'])
      expect([v, simplifiedValue(ce, json(v))]).toEqual([v, expected]);
  });

  // The variable of `Integrate(y, i)` and the operand of `Hold` are symbols
  // that are not bound. The index in the clause stays bound.
  test.each([
    [(v: string): Json => ['Integrate', 'y', v], '6x * y'],
    [(v: string): Json => ['ReleaseHold', ['Hold', v]], '6x'],
  ])('a factor with a symbol that is not bound: %#', (factor, expected) => {
    const ce = new ComputeEngine();
    for (const v of ['k', 'i', 'e']) {
      const s = ce
        .box(['Sum', ['Multiply', 'x', factor(v)], limits(v)])
        .simplify() as any;
      expect([v, s.evaluate().toString()]).toEqual([v, expected]);
      const sum = s.ops.find((x: any) => x.operator === 'Sum');
      expect(sum.op2.op1.valueDefinition).toBeDefined();
    }
  });

  test('an integral of a symbol keeps its variable', () => {
    const ce = new ComputeEngine();
    for (const v of ['i', 'e']) {
      const s = ce.box(['Integrate', 'y', v]);
      expect(s.simplify().json).toEqual(['Integrate', 'y', v]);
      expect(s.simplify().evaluate().json).toEqual(s.evaluate().json);
      expect(s.evaluate().operator).toBe('Integrate');
    }
    for (const v of ['k', 'i', 'e'])
      expect([
        v,
        simplifiedValue(ce, [
          'Sum',
          ['Integrate', 'y', limits(v, 0, 3)],
          limits(v, 2, 2),
        ]),
      ]).toEqual([v, '3y']);
  });

  test('one derivative that is the body of two sums', () => {
    const ce = new ComputeEngine();
    const d = ce.box(derivative('i'));
    const sum = (n: number) =>
      ce.function('Sum', [
        d,
        ce.box(limits('i', 1, n), { canonical: false } as any),
      ]);
    const s = sum(3).add(sum(4)).simplify();
    expect(s.evaluate().toString()).toBe('32');
  });

  test('a constant factor is still taken out of the sum', () => {
    const ce = new ComputeEngine();
    const s = ce.box(['Sum', ['Multiply', 'y', derivative('i')], limits('i')]);
    expect(s.simplify().toString()).toBe('y * sum_(i=1)^(3)(D(i^2, i))');
  });

  test('the simplification leaves no opaque name', () => {
    const ce = new ComputeEngine();
    const s = ce.box([
      'Sum',
      ['Product', ['Power', 'i', 2], limits('i', 1, 'i')],
      limits('i', 3, 3),
    ]);
    const names = (e: any): string[] => [
      ...(e.localScope?.bindings.keys() ?? []),
      ...e.symbols,
      ...(e.ops ?? []).flatMap(names),
    ];
    const result = s.simplify();
    expect(names(result)).not.toContainEqual(
      expect.stringContaining('_shadowed')
    );
    expect(names(s)).not.toContainEqual(expect.stringContaining('_shadowed'));
    expect([...ce.context.lexicalScope.bindings.keys()]).not.toContainEqual(
      expect.stringContaining('_shadowed')
    );
  });
});

describe('a rewrite of an integral of a symbol below a binder (CE-4519)', () => {
  // The integrand is a symbol, so the integral is bound only when the symbol is
  // replaced by its formula. The bounds are then read in the scope where the
  // integral was written, not in the scope of the caller of the rewrite.
  test.each(['i', 'e', 'k'])('the witness of CE-4519, with index %s', (v) => {
    const ce = new ComputeEngine();
    const s = ce.box([
      'Sum',
      ['Integrate', 'y', ['Limits', 'x', 0, v]],
      ['Limits', v, 1, 3],
    ]);
    expect(s.evaluate().toString()).toBe('6y');
    expect(s.subs({ y: 2 }).evaluate().toString()).toBe('12');
    // The substitution leaves the original as it was.
    expect(s.evaluate().toString()).toBe('6y');
    expect(s.subs({ y: 5 }).evaluate().toString()).toBe('30');
  });

  const sum = (body: (v: string) => Json) => (v: string) => [
    'Sum',
    body(v),
    limits(v),
  ];
  const cases: [string, (v: string) => Json, Json, string][] = [
    [
      'a lower bound',
      sum((v) => ['Integrate', 'y', limits('x', v, 5)]),
      2,
      '18',
    ],
    [
      'bounds of two integrals',
      sum((v) => [
        'Integrate',
        'y',
        limits('x', 0, v),
        limits('t', 0, ['Multiply', 2, v]),
      ]),
      2,
      '56',
    ],
    [
      'limits that name no variable',
      sum((v) => ['Integrate', 'y', limits('Nothing', 0, v)]),
      2,
      '12',
    ],
    [
      'an integral in the bound of an integral',
      sum((v) => [
        'Integrate',
        'y',
        limits('x', 0, ['Integrate', 'y', limits('t', 0, v)]),
      ]),
      2,
      '24',
    ],
    [
      'the point of a series',
      sum((v) => ['Series', 'y', 'x', 0, v]),
      ['Multiply', 2, 'x'],
      '6x',
    ],
    [
      'another symbol',
      sum((v) => ['Integrate', 'y', limits('x', 0, v)]),
      'w',
      '6w',
    ],
    [
      'a local of a block',
      (v) => [
        'Block',
        ['Declare', v, "'integer'"],
        ['Assign', v, 3],
        ['Integrate', 'y', limits('x', 0, v)],
      ],
      2,
      '6',
    ],
  ];
  describe.each(cases)('%s', (_name, build, value, expected) => {
    test.each(['i', 'e', 'k'])('index %s', (v) => {
      const ce = new ComputeEngine();
      const s = ce.box(build(v));
      const formula = ce.box(value);
      const results = [
        s.subs({ y: formula }),
        s.replace({ match: 'y', replace: formula }, { recursive: true })!,
        s.map((x) => (x.json === 'y' ? formula : x)),
      ];
      expect(results.map((x) => x.evaluate().toString())).toEqual([
        expected,
        expected,
        expected,
      ]);
    });
  });

  test.each(['i', 'e', 'k'])('the point of a limit, with index %s', (v) => {
    // `y` is the variable of `Limit(y, v)`, which writes none, so `subs()`
    // does not replace it, and `replace()` does.
    const ce = new ComputeEngine();
    const s = ce.box(['Sum', ['Limit', 'y', v], limits(v)]);
    const twice = ce.box(['Multiply', 2, 'x']);
    expect(s.subs({ y: twice }).evaluate().toString()).toBe('6');
    const r = s.replace({ match: 'y', replace: twice }, { recursive: true })!;
    expect(r.evaluate().toString()).toBe('12');
  });

  test('a parameter of a function', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Integrate', 'y', limits('x', 0, 'i')],
      'i',
    ]);
    const g = f.subs({ y: 2 });
    expect(ce.function('Apply', [g, 3]).evaluate().toString()).toBe('6');
  });

  // The names of the replacement are those of the caller, also when they are
  // given as a string or a raw expression. The names of the formula are those
  // of the scope where it was written.
  test('a name that the caller declares again', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 100);
    const formula = ce.box(['Integrate', 'y', limits('x', 0, 'n')]);
    const known = ce.box(['Integrate', 2, limits('x', 0, 'n')]);
    const written = ce.box(['Integrate', 'y', limits('x', 0, 'a')]);
    const heldBound = ce.box(['Integrate', 'y', limits('x', 0, ['Head', 'n'])]);
    const bounded = ce.box(['Integrate', 'y', limits('x', 0, 'b')]);
    const sum = ce.box([
      'Sum',
      ['Integrate', 'y', limits('x', 0, ['Multiply', 'i', 'n'])],
      limits('i'),
    ]);
    ce.pushScope();
    try {
      ce.declare('a', 'integer');
      ce.assign('a', 5);
      const raw = ce.expr('a', { form: 'raw' });
      for (const n of ['a', raw, ce.box('a')]) {
        expect(known.subs({ n }).evaluate().toString()).toBe('10');
        expect(formula.subs({ y: 2, n }).evaluate().toString()).toBe('10');
        expect(sum.subs({ y: 2, n }).evaluate().toString()).toBe('60');
        const replaced = formula.replace(
          [
            { match: 'y', replace: 2 },
            { match: 'n', replace: n },
          ],
          { recursive: true }
        )!;
        expect(replaced.evaluate().toString()).toBe('10');
        const mapped = formula.map((x) =>
          x.json === 'y'
            ? ce.box(2)
            : x.json === 'n'
              ? ce.expr(n, { form: 'raw' })
              : x
        );
        expect(mapped.evaluate().toString()).toBe('10');
      }
      expect(written.subs({ y: 2 }).evaluate().toString()).toBe('200');

      // One rule for both names, and a formula with a name of the caller.
      const both = (x: Expression) =>
        x.json === 'n' ? raw : x.json === 'y' ? ce.number(2) : undefined;
      expect(
        formula.replace(both, { recursive: true })!.evaluate().toString()
      ).toBe('10');
      expect(
        sum.replace(both, { recursive: true })!.evaluate().toString()
      ).toBe('60');

      // A replacement that has the index and a name of the caller.
      const scaled = ce.expr(['Multiply', 'i', 'a'], { form: 'raw' });
      const mixed = (x: Expression) =>
        x.operator === 'Multiply' ? scaled : both(x);
      expect(
        sum.replace(mixed, { recursive: true })!.evaluate().toString()
      ).toBe('60');
      expect(
        sum
          .map((x) => mixed(x) ?? x)
          .evaluate()
          .toString()
      ).toBe('60');

      // The operand of `Head` keeps its syntax.
      const held = heldBound.replace(
        { match: 'n', replace: ce.expr(['Add', 'a', 0], { form: 'raw' }) },
        { recursive: true }
      )!;
      expect(JSON.stringify(held.json)).toContain('["Head",["Add","a",0]]');

      const product: Json = ['Multiply', 'a', 'x'];
      for (const value of [product, ce.expr(product, { form: 'raw' })]) {
        const results = [
          bounded.subs({ y: value }),
          bounded.replace({ match: 'y', replace: value }, { recursive: true })!,
          bounded.map((x) =>
            x.json === 'y' ? ce.expr(value, { form: 'raw' }) : x
          ),
        ];
        for (const r of results)
          expect(r.subs({ b: 4 }).N().re).toBeCloseTo(40, 8);
      }
    } finally {
      ce.popScope();
    }
  });

  test('a replacement that is not put in the formula is not made canonical', () => {
    const ce = new ComputeEngine();
    let count = 0;
    ce.declare('Counted', {
      signature: '(any) -> number',
      canonical: (ops, { engine }) => {
        count += 1;
        return engine._fn('Counted', ops);
      },
    });
    const formula = ce.box(['Integrate', 'y', limits('x', 0, 'n')]);
    ce.pushScope();
    ce.declare('a', 'integer');
    formula.subs({ unused: ['Counted', 'a'] });
    ce.popScope();
    expect(count).toBe(0);
  });

  test.each([
    ['Limits', [limits('x', 0, 'k')]],
    ['Tuple', [['Tuple', 'x', 0, 'k']]],
    ['separate operands', ['x', 0, 'k']],
  ])('a bound that the substitution would capture, as %s', (_name, bounds) => {
    const ce = new ComputeEngine();
    const s = ce.box(['Sum', ['Integrate', 'y', ...bounds], limits('k')]);
    expect(
      s
        .subs({ y: ce.box(['Add', 'k', 1]) })
        .evaluate()
        .toString()
    ).toBe('6k + 6');
  });
});

describe('a sum of a term that is not linear in the index', () => {
  // The arithmetic progression rule applies to `a + d·k` only when `d` does
  // not depend on `k`.
  test.each([
    [['Add', ['Multiply', 'k', ['Power', 2, 'k']], 1], '37'],
    [
      ['Add', ['Multiply', 'k', ['Add', ['Power', 'k', 3], 'y']], 1],
      '6y + 101',
    ],
    [['Add', ['Multiply', 'k', 'y'], 1], '6y + 3'],
  ])('%j', (body, expected) => {
    const ce = new ComputeEngine();
    const s = ce.box(['Sum', body as Json, limits('k')]);
    expect(s.evaluate().toString()).toBe(expected);
    expect(s.simplify().evaluate().toString()).toBe(expected);
  });
});
