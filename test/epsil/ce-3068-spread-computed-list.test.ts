import { ComputeEngine } from '../../src/compute-engine';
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
