import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compile';
import type { Expression } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';

//
// CE-3068: a spread in a call argument list splices a finite list held in a
// lazy form (a comprehension, a `map`, a range) as it splices a `List`
// literal (`_spliceSpreadOps` in `boxed-function.ts`).
//

function value(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('CE-3068 SPREAD OF A COMPUTED LIST', () => {
  test('the witness', () => {
    expect(
      value(
        'let ys = [k for k in 1..3]\nf(a, b, c) = a + b + c\n(f(...ys), max(1, ...ys), max(1, ...map(k => k, [1, 2, 3])))'
      )
    ).toBe('(6, 3, 3)');
  });

  test.each([
    ['max(1, ...(1..4))', '4'],
    ['f(a, b, c) = a + b + c\nf(...(1..3))', '6'],
    ['g(...r) = r\ng(...[k^2 for k in 1..3])', '[1,4,9]'],
    // A list literal and a tuple splice as before.
    ['f(a, b, c) = a + b + c\nf(...[1, 2, 3])', '6'],
    ['f(a, b, c) = a + b + c\nf(...(1, 2, 3))', '6'],
  ])('%s', (source, expected) => {
    expect(value(source)).toBe(expected);
  });

  test.each([
    // An infinite collection is not walked: the call stays symbolic.
    ['g(...r) = r\ng(...(1..oo))', 'g(Spread(1..oo))'],
    ['g(...r) = r\ng(...cycle([1, 2]))', 'g(Spread(Cycle([1,2])))'],
    // The elements are not known, although their number is.
    [
      'g(...r) = length([...r])\ng(...linspace(a, 1, 3))',
      'g(Spread(Linspace(a, 1, 3)))',
    ],
    // A symbol with no value stays symbolic.
    ['max(1, ...q)', 'max(1, Spread(q))'],
  ])('stays symbolic: %s', (source, expected) => {
    expect(value(source)).toBe(expected);
  });
});

describe('CE-3972 SPREAD IN A CALL OF A FUNCTION WITH NO DEFINITION', () => {
  // The witness of the issue, one statement at a time: each prefix of the
  // program gives the value of its last statement.
  const WITNESS = [
    'let xs = [1, 2]',
    'f(...xs)',
    'f(...xs) === f(1, 2)',
    'function k(...zs) { g(...zs) }',
    'k(1, 2) === g(1, 2)',
  ];

  test.each([
    [2, 'f(1, 2)', ['f', 1, 2]],
    [3, 'True', 'True'],
    [5, 'True', 'True'],
  ])('the witness, up to line %i', async (lines, text, json) => {
    const source = WITNESS.slice(0, lines).join('\n');
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe(text);
    expect(result.value.json).toEqual(json);
    const later = await executeEpsilAsync(new ComputeEngine(), source);
    expect(later.value.json).toEqual(json);
  });

  test.each([
    ['f(...[1, 2], 3)', 'f(1, 2, 3)'],
    ['let t = (1, 2)\nf(0, ...t)', 'f(0, 1, 2)'],
    ['f(...(1..3))', 'f(1, 2, 3)'],
    ['f(...[])', 'f()'],
    ['f(...[f(...[1, 2]), 3])', 'f(f(1, 2), 3)'],
    // The elements are evaluated as the other operands are.
    ['N(f(...[1/4, x]))', 'f(0.25, x)'],
    // An argument that is not a known list stays a spread, beside the
    // arguments that splice.
    ['f(...u)', 'f(Spread(u))'],
    ['f(...(1..oo), 1 + 1)', 'f(Spread(1..oo), 2)'],
    ['function k(...zs) { g(...u, ...zs) }\nk(5, 6)', 'g(Spread(u), 5, 6)'],
  ])('%s', async (source, expected) => {
    expect(value(source)).toBe(expected);
    const later = await executeEpsilAsync(new ComputeEngine(), source);
    expect(later.value.toString()).toBe(expected);
  });

  test.each(['f(...5)', 'f(...set(1, 2))', 'f(...true)'])(
    'a value that is not a tuple or a list is an error: %s',
    (source) => {
      expect(value(source)).toContain('incompatible-type');
    }
  );

  test('the call resolves its head when the name is defined later', () => {
    const ce = new ComputeEngine();
    ce.assign('w', ce.box(['List', 1, 2]));
    const call = ce.box(['h', ['Spread', 'w']]);
    expect(call.evaluate().json).toEqual(['h', 1, 2]);
    ce.assign('h', ce.box(['Function', ['Add', 'a', 'b'], 'a', 'b']));
    expect(call.evaluate().json).toEqual(3);
  });

  test.each([false, true])(
    'the operands are evaluated once, in the order written (async: %s)',
    async (asynchronous) => {
      const ce = new ComputeEngine();
      const calls: string[] = [];
      const declare = (name: string, value?: () => Expression) =>
        ce.declare(name, {
          signature: '() -> unknown',
          pure: false,
          evaluate: () => {
            calls.push(name);
            return value?.();
          },
        });
      declare('first', () => ce.number(calls.length));
      declare('pair', () => ce.box(['List', ce.number(calls.length), 9]));
      declare('toSymbol', () => ce.symbol('u'));
      // This call stays as it is.
      declare('inert');
      const call = ce.box([
        'f',
        ['first'],
        ['Spread', ['pair']],
        ['Spread', ['toSymbol']],
        ['Spread', ['inert']],
      ]);
      const result = asynchronous
        ? await call.evaluateAsync()
        : call.evaluate();
      expect(result.json).toEqual([
        'f',
        1,
        2,
        9,
        ['Spread', 'u'],
        ['Spread', ['inert']],
      ]);
      expect(calls).toEqual(['first', 'pair', 'toSymbol', 'inert']);
    }
  );

  test('a spread argument that only `evaluateAsync()` can evaluate', async () => {
    const ce = new ComputeEngine();
    ce.declare('fetchXs', {
      signature: '() -> list<number>',
      evaluateAsync: async () => ce.box(['List', 1, 2]),
    });
    const call = ce.box(['f', ['Spread', ['fetchXs']]]);
    expect((await call.evaluateAsync()).json).toEqual(['f', 1, 2]);
  });
});

// A product or a sum with a spread argument is one factor or one term of the
// arithmetic around it (`isSpreadArithmetic()`, `spread-argument.ts`).
describe('CE-4529 ARITHMETIC ON A PRODUCT OR A SUM OF A SPREAD', () => {
  test.each([
    // The witnesses of the issue
    ['let xs = [3, 4]\n2 * Multiply(...xs)', 24],
    ['let xs = [3, 4]\n-Multiply(...xs)', -12],
    ['let xs = [3, 4]\n1 / Multiply(...xs)', ['Rational', 1, 12]],
    ['let xs = [3, 4]\n2 * Add(...xs)', 14],
    ['let xs = [3, 4]\n-Add(...xs)', -7],
    ['let xs = [3, 4]\nMultiply(...xs) / Multiply(...xs)', 1],
    ['let xs = [3, 4]\nAdd(...xs) - Add(...xs)', 0],
    ['let xs = [3, 4]\n1 - Add(...xs)', -6],
    [
      'let xs = [3, 4]\nMultiply(...xs) * Multiply(...xs) * k',
      ['Multiply', 144, 'k'],
    ],
    ['let xs = []\n-Multiply(...xs)', -1],
    ['let xs = [3, 4]\nlet y = 2 * Multiply(...xs)\nxs = [5, 6]\ny', 24],
    ['f(...r) = 2 * Multiply(...r) - Add(...r)\nf(3, 4)', 17],
    [
      'let xs = [3, 4]\n[-k * Multiply(...xs) for k in 1..2]',
      ['List', -12, -24],
    ],
  ])('%s', async (source, expected) => {
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual(expected);
    const later = await executeEpsilAsync(new ComputeEngine(), source);
    expect(later.value.json).toEqual(expected);
  });

  const S = ['Spread', 'xs'] as const;
  const PRODUCT = ['Multiply', S] as const;
  const SUM = ['Add', S] as const;
  const engine = () => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 3, 4]));
    return ce;
  };

  test('the value follows a later assignment', () => {
    const ce = engine();
    const product = ce.box(['Multiply', 2, PRODUCT]);
    const negation = ce.box(['Negate', PRODUCT]);
    expect([product.evaluate().json, negation.evaluate().json]).toEqual([
      24, -12,
    ]);
    ce.assign('xs', ce.box(['List', 5, 6, 7]));
    expect([product.evaluate().json, negation.evaluate().json]).toEqual([
      420, -210,
    ]);
  });

  test.each([
    [PRODUCT, 12],
    [SUM, 7],
    [['Multiply', 2, PRODUCT], 24],
    [['Negate', PRODUCT], -12],
    [['Negate', ['Negate', PRODUCT]], 12],
    [['Power', PRODUCT, 2], 144],
    [['Power', ['Multiply', 2, PRODUCT], 2], 576],
    [['Add', PRODUCT, PRODUCT], 24],
    [['Subtract', 1, PRODUCT], -11],
    [['Multiply', SUM, ['Add', 1, SUM]], 56],
    [
      ['Divide', SUM, PRODUCT],
      ['Rational', 7, 12],
    ],
  ])('%j has the same value after a transformation', (expr, expected) => {
    const ce = engine();
    const x = ce.box(expr as any);
    expect(x.evaluate().json).toEqual(expected);
    expect(x.simplify().evaluate().json).toEqual(expected);
    expect(ce.box(x.json).evaluate().json).toEqual(expected);
    for (const head of ['Expand', 'ExpandAll', 'Factor', 'Together'])
      expect(ce.box([head, x]).evaluate().evaluate().json).toEqual(expected);
  });

  test('the methods of an expression read it as one factor or one term', () => {
    const ce = engine();
    const p = ce.box(PRODUCT as any);
    const s = ce.box(SUM as any);
    const value = (x: Expression) => x.evaluate().json;
    expect(value(p.neg())).toEqual(-12);
    expect(value(s.neg())).toEqual(-7);
    expect(value(p.mul(p))).toEqual(144);
    expect(value(s.mul(s.add(1)))).toEqual(56);
    expect(value(s.add(s))).toEqual(14);
    expect(value(p.pow(3))).toEqual(1728);
    expect(value(p.pow(3).root(3))).toEqual(12);
    expect(p.factors()).toEqual([p]);
    expect(p.numeratorDenominator[0]).toBe(p);
  });

  test.each([
    [PRODUCT, PRODUCT],
    [SUM, SUM],
    [
      ['And', S],
      ['And', S],
    ],
    [
      ['Or', S],
      ['Or', S],
    ],
    [
      ['Nand', S],
      ['Nand', S],
    ],
    [
      ['Add', PRODUCT, PRODUCT],
      ['Multiply', 2, PRODUCT],
    ],
    [['Subtract', SUM, SUM], 0],
  ])('simplify() of %j', (expr, expected) => {
    const ce = new ComputeEngine();
    expect(ce.box(expr as any).simplify().json).toEqual(expected);
  });

  // The list has no value during the transformation, so an operand of the sum
  // or the product that is read as one term or factor gives a wrong value later.
  test.each([
    ['Expand', ['Divide', SUM, 'd'], 3.5],
    ['Expand', ['Divide', ['Add', 'd', S], 'd'], 4.5],
    ['ExpandAll', ['Divide', SUM, PRODUCT], 7 / 12],
    ['Factor', PRODUCT, 12],
    ['Factor', ['Power', PRODUCT, 2], 144],
    ['Factor', ['Divide', SUM, 'd'], 3.5],
    ['Factor', ['Add', ['Multiply', 'd', PRODUCT], ['Multiply', 'd', 'd']], 28],
    ['Together', ['Divide', SUM, 'd'], 3.5],
    ['Together', ['Divide', 'd', SUM], 2 / 7],
    ['Cancel', ['Divide', PRODUCT, SUM], 12 / 7],
    ['Distribute', ['Multiply', PRODUCT, SUM], 84],
    ['Distribute', ['Multiply', SUM, ['Add', 'd', S]], 63],
    ['TrigExpand', ['Divide', PRODUCT, 'd'], 6],
    ['TrigExpand', ['Sin', ['Add', 'd', SUM]], Math.sin(9)],
    ['TrigExpand', ['Sin', ['Multiply', 2, S]], Math.sin(24)],
    ['TrigReduce', ['Sin', PRODUCT], Math.sin(12)],
    [
      'TrigReduce',
      ['Multiply', ['Sin', PRODUCT], ['Cos', SUM]],
      Math.sin(12) * Math.cos(7),
    ],
  ])('%s(%j) before the list has a value', (head, expr, expected) => {
    const ce = new ComputeEngine();
    ce.declare('xs', 'list<number>');
    ce.declare('d', 'real');
    const x = ce.box([head, expr] as any).evaluate();
    ce.assign('xs', ce.box(['List', 3, 4]));
    ce.assign('d', 2);
    expect(x.N().re).toBeCloseTo(expected, 10);
  });

  test('div() and mul() before the list has a value', () => {
    const ce = new ComputeEngine();
    ce.declare('xs', 'list<number>');
    const p = ce.box(PRODUCT as any);
    const d = ce.box('d');
    expect(p.div(d).mul(d).json).toEqual(PRODUCT);
  });

  test.each([
    ['Add', ['Multiply', 2, SUM], 14],
    ['Add', ['Subtract', 1, SUM], -6],
    ['Add', ['Power', SUM, 2], 49],
    ['Multiply', PRODUCT, 12],
    ['Multiply', ['Negate', PRODUCT], -12],
    ['Multiply', ['Multiply', 1, S], 12],
    ['Add', ['Add', 0, S], 7],
  ])('the form %s of %j', (form, expr, expected) => {
    const x = engine().box(expr as any, { form: form as 'Add' | 'Multiply' });
    expect(x.evaluate().json).toEqual(expected);
  });

  test('a sum with an ellipsis keeps a nested sum of a spread', () => {
    const x = ['Add', 1, ['Negate', SUM], 'ContinuationPlaceholder', 'n'];
    expect(engine().box(x as any).json).toEqual(x);
  });

  test('a nested call of another associative operator keeps its spread', () => {
    const ce = engine();
    ce.assign('sets', ce.box(['List', ['Set', 1, 2], ['Set', 2, 3]]));
    const union = ['Union', ['Set', 9], ['Union', ['Spread', 'sets']]];
    expect(ce.box(union as any).evaluate().json).toEqual(['Set', 1, 2, 3, 9]);
    expect(ce.box(['Max', 1, ['Max', S]] as any).evaluate().json).toEqual(4);
  });
});

// The operands of a `Sequence` are operands of the call around it, so a spread
// in a `Sequence` is a spread argument of that call.
describe('CE-4643 A SPREAD IN A SEQUENCE IN A SUM OR A PRODUCT', () => {
  const S = ['Sequence', ['Spread', 'xs']] as const;

  test.each([
    // The witnesses of the issue
    [['Multiply', 2, ['Sequence', ['Spread', 'xs']]], 24, 60],
    [['Add', 2, ['Sequence', ['Spread', 'xs']]], 9, 13],
    [['Add', S], 7, 11],
    [['Multiply', S, S], 144, 900],
    [['Multiply', 2, ['Sequence', 5, S]], 120, 300],
    [['Add', 2, ['Sequence', ['Multiply', 2, S], S]], 33, 73],
    [['Negate', ['Multiply', 2, S]], -24, -60],
  ])('%j', async (expr, expected, later) => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 3, 4]));
    const x = ce.box(expr as any);
    // The operands of `ce.function()` are canonical before the call is made.
    const [head, ...ops] = expr as [string, ...any[]];
    const y = ce.function(
      head,
      ops.map((op) => ce.box(op))
    );
    for (const e of [x, y]) {
      expect(e.evaluate().json).toEqual(expected);
      expect((await e.evaluateAsync()).json).toEqual(expected);
      expect(e.N().json).toEqual(expected);
      expect(e.simplify().evaluate().json).toEqual(expected);
      expect(ce.box(e.json).evaluate().json).toEqual(expected);
    }
    ce.assign('xs', ce.box(['List', 5, 6]));
    expect(x.evaluate().json).toEqual(later);
    expect(y.evaluate().json).toEqual(later);
  });

  test.each(['Add', 'Multiply'])(
    '%s has the canonical form of the call with the spread as an operand',
    (head) => {
      const ce = new ComputeEngine();
      expect(ce.box([head, 2, S] as any).json).toEqual([
        head,
        2,
        ['Spread', 'xs'],
      ]);
    }
  );
});

// A quotient, a power, a root or a difference with a spread argument has fewer
// operands than its operator until the spread is replaced. Its type is made from
// the declared result of the operator, and the arithmetic around it does not read
// its operands (`holdsSpreadArgument()` and `isSpreadArithmetic()`,
// `spread-argument.ts`).
describe('CE-4645 A CALL WITH A FIXED NUMBER OF OPERANDS AND A SPREAD', () => {
  const S = ['Spread', 'xs'] as const;
  const engine = (...elements: number[]) => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', ...elements]));
    return ce;
  };

  // The witnesses of the issue
  test.each([
    [['Power', S], 81],
    [['Multiply', 2, ['Power', S]], 162],
    [['Negate', ['Power', S]], -81],
    [['Add', 1, ['Power', S]], 82],
    [
      ['Multiply', 2, ['Divide', S]],
      ['Rational', 3, 2],
    ],
    [
      ['Multiply', 2, ['Root', S]],
      ['Multiply', 2, ['Root', 3, 4]],
    ],
  ])('%j', async (expr, expected) => {
    const x = engine(3, 4).box(expr as any);
    expect(x.evaluate().json).toEqual(expected);
    expect((await x.evaluateAsync()).json).toEqual(expected);
    expect(x.simplify().evaluate().json).toEqual(expected);
  });

  test('simplify() keeps the call', () => {
    const x = engine(3, 4).box(['Power', S]);
    expect(x.simplify().json).toEqual(['Power', S]);
  });

  test('the value follows a later assignment', () => {
    const ce = engine(3, 4);
    const x = ce.box(['Multiply', 2, ['Power', S]]);
    expect(x.evaluate().json).toEqual(162);
    ce.assign('xs', ce.box(['List', 2, 5]));
    expect(x.evaluate().json).toEqual(64);
  });

  test.each([
    ['f(...r) = 2 * Power(...r)\nf(3, 4)', 162],
    ['f(p) = 1 + Power(...p)\nf([3, 4])', 82],
    ['f(p) = 1 + Divide(...p)\nf((3, 4))', ['Rational', 7, 4]],
    ['map(p => 2 * Power(...p), [[3, 4], [2, 5]])', ['List', 162, 64]],
    ['let xs = [3, 4]\nmap(k => k * Power(...xs), [1, 2])', ['List', 81, 162]],
    ['let xs = [[1, 2, 3], 2]\n2 * Power(...xs)', ['List', 2, 8, 18]],
    ['let xs = [3, 4]\nlet y = 2 * Power(...xs)\nxs = [2, 5]\ny', 162],
  ])('%s', async (source, expected) => {
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual(expected);
    const later = await executeEpsilAsync(new ComputeEngine(), source);
    expect(later.value.json).toEqual(expected);
  });

  test('the type of a library call with a spread argument can be read', () => {
    const ce = engine(3, 4);
    const names = new Set<string>();
    for (const { lexicalScope } of (ce as any).contextStack)
      for (const [name, def] of lexicalScope.bindings)
        if ('operator' in def) names.add(name);
    expect(names.size).toBeGreaterThan(500);
    const failures = [...names].filter((name) => {
      try {
        for (const args of [[S], [1, S], [S, 1]])
          void ce.box([name, ...args] as any).type.type;
        return false;
      } catch {
        return true;
      }
    });
    expect(failures).toEqual([]);
  });

  // The handler of `Floor` reads the step at position 2, and gave `integer`
  // for a call that shows one operand.
  test('the type does not read a spread as one argument', () => {
    const x = engine(3.7, 0.5).box(['Floor', S]);
    expect(x.evaluate().json).toEqual(3.5);
    expect(x.type.matches('integer | infinity | nan | list')).toBe(false);
  });

  // An enclosing call checks the type of its argument: a declared result such
  // as `value` or `set` would be refused, and `number` is wrong for a point.
  test.each([
    ['let vs = [[1, 2], [3, 4]]\nFirst(Add(...vs))', 4],
    ['let xs = [2, 1]\nlet L = [5, 6, 7, 8]\nL[Add(...xs)]', 7],
    [
      'let ms = [[[1, 2], [3, 4]], [[1, 0], [0, 1]]]\nDeterminant(Add(...ms))',
      4,
    ],
    ['f(a: list<number>) = a[1]\nlet vs = [[1, 2], [3, 4]]\nf(Add(...vs))', 4],
    ['f(...r) = First(Add(...r))\nf([1, 2], [3, 4])', 4],
    ['let ps = [(3, 4), (1, 2)]\nPointX(Subtract(...ps))', 2],
    [
      'f(a: list<number>) = a[1]\nlet ps = [[0, 1], [1, 1]]\nf(Arctan2(...ps))',
      0,
    ],
    [
      'f(a: set<number>) = Length(a)\nlet ss = [set(1, 2), set(2, 3)]\nf(Intersection(...ss))',
      1,
    ],
  ])('the type is accepted by the call around it: %s', (source, expected) => {
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual(expected);
  });

  test.each([
    ['Subtract', [['Tuple', 3, 4], S]],
    ['Subtract', [S, ['Tuple', 3, 4]]],
    ['Divide', [['Tuple', 3, 4], S]],
  ])('the type of %s(%j) admits a point', (operator, ops) => {
    const ce = new ComputeEngine();
    ce.assign(
      'xs',
      ce.box(['List', operator === 'Divide' ? 2 : ['Tuple', 1, 2]])
    );
    const x = ce.box([operator, ...ops] as any);
    expect(x.evaluate().operator).toBe('Tuple');
    expect(x.type.matches('number')).toBe(false);
  });

  test('Power(...xs) is not compiled, and the reason names the spread', () => {
    const x = engine(3, 4).box(['Power', S]);
    expect(() => compile(x, { fallback: false })).toThrow(
      'the operator `Spread` is not supported'
    );
  });

  const VALUES: [string, number][] = [
    ['Power', 81],
    ['Divide', 3 / 4],
    ['Root', 3 ** (1 / 4)],
    ['Subtract', -1],
  ];
  const FORMULAS: [string, (e: any) => any, (v: number) => number][] = [
    ['2e', (e) => ['Multiply', 2, e], (v) => 2 * v],
    ['-e', (e) => ['Negate', e], (v) => -v],
    ['1 - e', (e) => ['Subtract', 1, e], (v) => 1 - v],
    ['1 / e', (e) => ['Divide', 1, e], (v) => 1 / v],
    ['e / d', (e) => ['Divide', e, 'd'], (v) => v / 2],
    ['d / e', (e) => ['Divide', 'd', e], (v) => 2 / v],
    ['e e', (e) => ['Multiply', e, e], (v) => v * v],
    ['e^2', (e) => ['Power', e, 2], (v) => v * v],
    ['√(e^2)', (e) => ['Sqrt', ['Power', e, 2]], (v) => Math.abs(v)],
    ['(d + e)^2', (e) => ['Power', ['Add', 'd', e], 2], (v) => (2 + v) ** 2],
    ['ln(e^2)', (e) => ['Ln', ['Power', e, 2]], (v) => Math.log(v * v)],
    ['ln|e|', (e) => ['Ln', ['Abs', e]], (v) => Math.log(Math.abs(v))],
  ];
  const TRANSFORMATIONS = [
    'Evaluate',
    'Simplify',
    'N',
    'Expand',
    'ExpandAll',
    'Factor',
    'Together',
    'Cancel',
    'Distribute',
    'TrigExpand',
    'TrigReduce',
  ];

  // Without a value of the list during the transformation, a call that is
  // read by position gives a wrong value later.
  test.each(VALUES)(
    'formulas with %s(...xs) before and after the list has a value',
    (operator, value) => {
      const wrong: string[] = [];
      const ce = new ComputeEngine();
      for (const [name, formula, expected] of FORMULAS)
        for (const transformation of TRANSFORMATIONS)
          for (const assignedFirst of [false, true]) {
            ce.pushScope();
            ce.declare('xs', 'list<number>');
            ce.declare('d', 'real');
            const assign = () => ce.assign('xs', ce.box(['List', 3, 4]));
            if (assignedFirst) assign();
            const x = ce
              .box([transformation, formula([operator, S])] as any)
              .evaluate();
            assign();
            ce.assign('d', 2);
            const got = x.N().re;
            if (!(Math.abs(got - expected(value)) < 1e-9 * (1 + value ** 2)))
              wrong.push(`${transformation}(${name}): ${x} is ${got}`);
            ce.popScope();
          }
      expect(wrong).toEqual([]);
    }
  );
});
