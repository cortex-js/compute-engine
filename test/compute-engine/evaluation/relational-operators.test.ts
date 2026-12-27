import { ComputeEngine } from '../../../src/compute-engine';
import { LatexSyntax, LATEX_DICTIONARY } from '../../../src/latex-syntax';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import type { MathJsonExpression } from '../../../src/math-json/types';
import { withRandomSeedFrame } from '../../../src/compute-engine/boxed-expression/utils';

const ce = new ComputeEngine();

describe('Approximate equality operators', () => {
  describe('Approx (≈)', () => {
    test('Equal numbers are approximately equal', () => {
      expect(ce.expr(['Approx', 3, 3]).evaluate().json).toBe('True');
    });

    test('Numbers within tolerance are approximately equal', () => {
      const tol = ce.tolerance;
      expect(ce.expr(['Approx', 1, 1 + tol / 2]).evaluate().json).toBe('True');
    });

    test('Numbers outside tolerance are not approximately equal', () => {
      expect(ce.expr(['Approx', 1, 2]).evaluate().json).toBe('False');
    });

    test('Pi ≈ 3.14159265 within tolerance', () => {
      expect(ce.expr(['Approx', 'Pi', 3.141592653589793]).evaluate().json).toBe(
        'True'
      );
    });

    test('Pi is not approximately 3', () => {
      expect(ce.expr(['Approx', 'Pi', 3]).evaluate().json).toBe('False');
    });

    test('Multi-argument chain: all close', () => {
      const tol = ce.tolerance;
      expect(
        ce.expr(['Approx', 1, 1 + tol / 3, 1 + tol / 4]).evaluate().json
      ).toBe('True');
    });

    test('Multi-argument chain: one pair not close', () => {
      expect(ce.expr(['Approx', 1, 1.0000001, 5]).evaluate().json).toBe(
        'False'
      );
    });

    test('Single argument returns True', () => {
      expect(ce.expr(['Approx', 3]).evaluate().json).toBe('True');
    });

    test('Symbolic arguments return undefined', () => {
      const result = ce.expr(['Approx', 'x', 'y']).evaluate();
      // When evaluate can't determine a result, it returns the expression
      expect(result.operator).toBe('Approx');
    });
  });

  describe('TildeFullEqual (≅)', () => {
    test('Equal numbers', () => {
      expect(ce.expr(['TildeFullEqual', 5, 5]).evaluate().json).toBe('True');
    });

    test('Numbers within tolerance', () => {
      const tol = ce.tolerance;
      expect(ce.expr(['TildeFullEqual', 2, 2 + tol / 2]).evaluate().json).toBe(
        'True'
      );
    });

    test('Numbers outside tolerance', () => {
      expect(ce.expr(['TildeFullEqual', 1, 2]).evaluate().json).toBe('False');
    });
  });

  describe('TildeEqual (≃)', () => {
    test('Equal numbers', () => {
      expect(ce.expr(['TildeEqual', 7, 7]).evaluate().json).toBe('True');
    });

    test('Numbers outside tolerance', () => {
      expect(ce.expr(['TildeEqual', 1, 100]).evaluate().json).toBe('False');
    });
  });

  describe('ApproxEqual (≊)', () => {
    test('Equal numbers', () => {
      expect(ce.expr(['ApproxEqual', 10, 10]).evaluate().json).toBe('True');
    });

    test('Numbers outside tolerance', () => {
      expect(ce.expr(['ApproxEqual', 0, 1]).evaluate().json).toBe('False');
    });
  });

  describe('ApproxNotEqual', () => {
    test('Different numbers are approximately not equal', () => {
      expect(ce.expr(['ApproxNotEqual', 1, 2]).evaluate().json).toBe('True');
    });

    test('Close numbers are not approximately-not-equal', () => {
      expect(ce.expr(['ApproxNotEqual', 5, 5]).evaluate().json).toBe('False');
    });
  });
});

describe('Negated approximate equality operators', () => {
  describe('NotApprox', () => {
    test('Different numbers', () => {
      expect(ce.expr(['NotApprox', 1, 2]).evaluate().json).toBe('True');
    });

    test('Same numbers', () => {
      expect(ce.expr(['NotApprox', 3, 3]).evaluate().json).toBe('False');
    });
  });

  describe('NotTildeFullEqual', () => {
    test('Different numbers', () => {
      expect(ce.expr(['NotTildeFullEqual', 1, 100]).evaluate().json).toBe(
        'True'
      );
    });

    test('Same numbers', () => {
      expect(ce.expr(['NotTildeFullEqual', 5, 5]).evaluate().json).toBe(
        'False'
      );
    });
  });

  describe('NotTildeEqual', () => {
    test('Different numbers', () => {
      expect(ce.expr(['NotTildeEqual', 1, 50]).evaluate().json).toBe('True');
    });

    test('Same numbers', () => {
      expect(ce.expr(['NotTildeEqual', 7, 7]).evaluate().json).toBe('False');
    });
  });

  describe('NotApproxEqual', () => {
    test('the declared relation includes one-operand chains (CE-2838)', () => {
      expect(
        ce.lookupDefinition('NotApproxEqual')!.operator!.signature.toString()
      ).toBe('(any, any*) -> boolean');
      expect(ce.expr(['NotApproxEqual', 1]).evaluate().json).toBe('False');
    });

    test('Different numbers', () => {
      expect(ce.expr(['NotApproxEqual', 0, 1]).evaluate().json).toBe('True');
    });

    test('Same numbers', () => {
      expect(ce.expr(['NotApproxEqual', 10, 10]).evaluate().json).toBe('False');
    });
  });
});

// docs/plans/2026-12-23-epsil-approximate-equality.md
describe('ApproxEqual: `Chop(a - b)` is 0', () => {
  const value = (expr: any, engine = ce) => engine.box(expr).evaluate().json;
  const list = (...xs: any[]) => ['List', ...xs];

  test('the tolerance is inclusive, for exact and for float numbers', () => {
    expect(value(['ApproxEqual', { num: '1e-10' }, 0])).toBe('True');
    expect(value(['ApproxEqual', { num: '1.0000000001e-10' }, 0])).toBe(
      'False'
    );
    expect(value(['ApproxEqual', ['Rational', 1, 10 ** 10], 0])).toBe('True');
    expect(value(['ApproxEqual', 'Pi', 3.14159265358979])).toBe('True');
    // Integers that are equal after rounding to the working precision.
    const n = '1' + '0'.repeat(200);
    expect(value(['ApproxEqual', { num: n + '0' }, { num: n + '1' }])).toBe(
      'False'
    );
  });

  test('each part of a complex difference is tested', () => {
    const z = ['Complex', 1, 2];
    expect(value(['ApproxEqual', z, ['Complex', 1 + 1e-11, 2]])).toBe('True');
    expect(value(['ApproxEqual', z, ['Complex', 1, 2 + 1e-9]])).toBe('False');
    expect(value(['ApproxEqual', z, 1])).toBe('False');
  });

  test('NaN, infinities and absent values are not close to anything', () => {
    for (const x of ['NaN', 'PositiveInfinity', 'Missing', 'Nothing']) {
      expect([x, value(['ApproxEqual', x, x])]).toEqual([x, 'False']);
      expect([x, value(['ApproxEqual', x, 1])]).toEqual([x, 'False']);
      expect([x, value(['NotApproxEqual', x, 1])]).toEqual([x, 'True']);
    }
  });

  test('two lists or two tuples give one boolean, a scalar threads', () => {
    const near = list(1, 2 + 1e-12);
    expect(value(['ApproxEqual', list(1, 2), near])).toBe('True');
    expect(value(['NotApproxEqual', list(1, 2), near])).toBe('False');
    expect(value(['Equal', list(1, 2), near])).toBe('False');
    expect(value(['ApproxEqual', list(1, 2), list(1)])).toBe('False');
    expect(value(['ApproxEqual', list(1, 2), 1])).toEqual(
      list('True', 'False')
    );
    expect(value(['ApproxEqual', ['Tuple', 1, 2], ['Tuple', 1, 2]])).toBe(
      'True'
    );
    expect(value(['ApproxEqual', ['Tuple', 1, 2], list(1, 2)])).toBe('False');
    expect(
      value(['ApproxEqual', list(list(1), list(2)), list(list(1), list(3))])
    ).toBe('False');
  });

  test('an unknown is undecided unless another pair decides', () => {
    expect(value(['ApproxEqual', 'q', 1])).toEqual(['ApproxEqual', 'q', 1]);
    expect(value(['ApproxEqual', list('q', 1), list('q', 2)])).toBe('False');
    expect(value(['ApproxEqual', 'q', 1, 2])).toBe('False');
  });

  test('a false pair decides beside an unresolved list or an error', () => {
    const own = new ComputeEngine();
    own.declare('X', 'list<number>');
    expect(value(['ApproxEqual', 'X', list(1), list(2)], own)).toBe('False');
    expect(value(['ApproxEqual', 'X', list(1)], own)).toEqual([
      'ApproxEqual',
      'X',
      list(1),
    ]);
    const err = ['Error', { str: 'no' }];
    expect(value(['ApproxEqual', list(1, err), list(1, 2)])).toEqual([
      'Error',
      "'no'",
    ]);
    expect(value(['ApproxEqual', list(err), list(list(1))])).toEqual([
      'Error',
      "'no'",
    ]);
    expect(value(['ApproxEqual', list(1, err), list(2, 2)])).toBe('False');
    expect(value(['ApproxEqual', list(err, 1), list(2, 2)])).toBe('False');
    expect(value(['NotApproxEqual', list(1, err), list(2, 2)])).toBe('True');
  });

  test('a walk over computed elements stops at `maxCollectionSize`', () => {
    const long = (n: number) => ['Range', 1, 10 ** 12, n];
    expect(value(['ApproxEqual', long(1), ['Range', 1, 10 ** 12 - 1]])).toBe(
      'False'
    );
    expect(value(['ApproxEqual', long(1), ['Range', 2, 10 ** 12 + 1]])).toBe(
      'False'
    );
    const same = ce.box(['ApproxEqual', long(1), long(1)] as any).evaluate();
    expect(same.operator).toBe('ApproxEqual');
    // No element past the limit is computed.
    const own = new ComputeEngine();
    own.maxCollectionSize = 5;
    let calls = 0;
    own.declare('g', {
      signature: '(number) -> number',
      evaluate: ([x]) => {
        calls += 1;
        return x;
      },
    });
    const mapped = ['Map', 'g', ['Range', 1, 100]];
    const other = ['Range', 1, 100];
    own.box(['ApproxEqual', mapped, other] as any).evaluate();
    expect(calls).toBeLessThanOrEqual(5);
    // The elements of two lists are in memory.
    const big = list(...Array.from({ length: 20_000 }, (_, i) => i / 7));
    expect(value(['ApproxEqual', big, big])).toBe('True');
  });

  test('exact operands are subtracted exactly, also under `N()`', () => {
    const big = ['Power', 10, 200];
    const pair = ce.box(['ApproxEqual', ['Add', big, 'Pi'], big] as any);
    expect(pair.evaluate().json).toBe('False');
    expect(pair.N().json).toBe('False');
  });

  test('`\\\\approx` of a list and a number stays unevaluated', () => {
    for (const op of ['Approx', 'TildeEqual', 'TildeFullEqual'])
      expect(ce.box([op, list(1, 1), 1] as any).evaluate().operator).toBe(op);
  });

  test('a chain tests the adjacent pairs', () => {
    expect(value(['ApproxEqual', 1, 1, 1])).toBe('True');
    expect(value(['ApproxEqual', 1, 1, 2])).toBe('False');
    expect(value(['NotApproxEqual', 1, 2, 1])).toBe('True');
    expect(value(['NotApproxEqual', 1, 1, 2])).toBe('False');
  });

  test('the tolerance of the engine, which `Equal` does not read', () => {
    const wide = new ComputeEngine();
    wide.tolerance = 0.01;
    expect(value(['ApproxEqual', 1, 1.005], wide)).toBe('True');
    expect(value(['Equal', 1, 1.005], wide)).toBe('False');
    expect(value(['NotEqual', 1, 1.005], wide)).toBe('True');
  });

  test('LaTeX and asynchronous evaluation', async () => {
    const chain = ce.parse('1\\approxeq 1\\approxeq 2');
    expect(chain.json).toEqual(['ApproxEqual', 1, 1, 2]);
    expect(ce.parse(chain.latex).isSame(chain)).toBe(true);
    expect((await chain.evaluateAsync()).json).toBe('False');
    expect(ce.parse('1\\not\\approxeq 2').evaluate().json).toBe('True');
  });
});

describe('Ordering operators', () => {
  describe('Precedes (≺)', () => {
    test('2 ≺ 5', () => {
      expect(ce.expr(['Precedes', 2, 5]).evaluate().json).toBe('True');
    });

    test('5 ≺ 2 is false', () => {
      expect(ce.expr(['Precedes', 5, 2]).evaluate().json).toBe('False');
    });

    test('3 ≺ 3 is false', () => {
      expect(ce.expr(['Precedes', 3, 3]).evaluate().json).toBe('False');
    });

    test('Multi-argument chain: 1 ≺ 2 ≺ 3', () => {
      expect(ce.expr(['Precedes', 1, 2, 3]).evaluate().json).toBe('True');
    });

    test('Multi-argument chain: 1 ≺ 3 ≺ 2 is false', () => {
      expect(ce.expr(['Precedes', 1, 3, 2]).evaluate().json).toBe('False');
    });

    test('Symbolic arguments return undefined', () => {
      const result = ce.expr(['Precedes', 'x', 'y']).evaluate();
      expect(result.operator).toBe('Precedes');
    });
  });

  describe('Succeeds (≻)', () => {
    test('5 ≻ 2', () => {
      expect(ce.expr(['Succeeds', 5, 2]).evaluate().json).toBe('True');
    });

    test('2 ≻ 5 is false', () => {
      expect(ce.expr(['Succeeds', 2, 5]).evaluate().json).toBe('False');
    });

    test('3 ≻ 3 is false', () => {
      expect(ce.expr(['Succeeds', 3, 3]).evaluate().json).toBe('False');
    });

    test('Multi-argument chain: 3 ≻ 2 ≻ 1', () => {
      expect(ce.expr(['Succeeds', 3, 2, 1]).evaluate().json).toBe('True');
    });

    test('Multi-argument chain: 3 ≻ 1 ≻ 2 is false', () => {
      expect(ce.expr(['Succeeds', 3, 1, 2]).evaluate().json).toBe('False');
    });
  });

  describe('NotPrecedes', () => {
    test('5 does not precede 2', () => {
      expect(ce.expr(['NotPrecedes', 5, 2]).evaluate().json).toBe('True');
    });

    test('2 does not precede 5 is false', () => {
      expect(ce.expr(['NotPrecedes', 2, 5]).evaluate().json).toBe('False');
    });
  });

  describe('NotSucceeds', () => {
    test('2 does not succeed 5', () => {
      expect(ce.expr(['NotSucceeds', 2, 5]).evaluate().json).toBe('True');
    });

    test('5 does not succeed 2 is false', () => {
      expect(ce.expr(['NotSucceeds', 5, 2]).evaluate().json).toBe('False');
    });
  });
});

describe('LaTeX round-trip', () => {
  test('\\approx parses and evaluates', () => {
    const expr = ce.parse('3.14 \\approx 3.14');
    expect(expr.evaluate().json).toBe('True');
  });

  test('\\cong parses and evaluates', () => {
    const expr = ce.parse('5 \\cong 5');
    expect(expr.evaluate().json).toBe('True');
  });

  test('\\prec parses and evaluates', () => {
    const expr = ce.parse('1 \\prec 2');
    expect(expr.evaluate().json).toBe('True');
  });

  test('\\succ parses and evaluates', () => {
    const expr = ce.parse('5 \\succ 3');
    expect(expr.evaluate().json).toBe('True');
  });
});

// REVIEW.md B14: Congruent used JS `%` (wrong for negatives) and read `.value`
// as a JS number, so it bailed under the bignum-preferred default precision.
describe('Congruent modular arithmetic (REVIEW.md B14)', () => {
  it('evaluates under the default (bignum) precision', () => {
    expect(ce.expr(['Congruent', 8, 1, 7]).evaluate().json).toBe('True');
    expect(ce.expr(['Congruent', 2, 3, 7]).evaluate().json).toBe('False');
  });
  it('handles negative operands with a floored modulo', () => {
    // -1 ≡ 6 (mod 7); -8 ≡ 6 (mod 7)
    expect(ce.expr(['Congruent', -1, 6, 7]).evaluate().json).toBe('True');
    expect(ce.expr(['Congruent', -8, 6, 7]).evaluate().json).toBe('True');
    expect(ce.expr(['Congruent', -1, 13, 7]).evaluate().json).toBe('True');
  });
  // CE-1854: a non-integer operand was rounded (`Sqrt(2)` read as `1`) and
  // the call gave an answer; it stays unevaluated.
  it.each([
    [['Sqrt', 2], 0, 3],
    [['Rational', 1, 2], 2, 3],
    [2.5, 0.5, 2],
    [17, 5, 2.5],
  ])('leaves Congruent(%j, %j, %j) unevaluated', (a, b, m) => {
    const e = ce.expr(['Congruent', a, b, m]);
    expect(e.evaluate().operator).toBe('Congruent');
    expect(e.simplify().operator).toBe('Congruent');
  });
});

// A mixed chained inequality (different operators, e.g. `5 ≤ b < 7`) must keep
// the middle term in both links. The canonicalizer used to splice the wrong
// operand of the nested relation, dropping it: `5 ≤ b < 7` became
// `And(5 ≤ 7, b < 7)`, which is true for any `b` (e.g. `3 ≤ 2 < 7` wrongly
// evaluated to True).
describe('Mixed chained inequalities (playground 5≤b<7)', () => {
  it('keeps the middle term: a ≤ b < c', () => {
    expect(ce.parse('5 \\le b \\lt 7').json).toEqual([
      'And',
      ['LessEqual', 5, 'b'],
      ['Less', 'b', 7],
    ]);
  });

  it('keeps the middle term: a < b ≤ c', () => {
    expect(ce.parse('5 \\lt b \\le 7').json).toEqual([
      'And',
      ['Less', 5, 'b'],
      ['LessEqual', 'b', 7],
    ]);
  });

  it('handles a longer mixed chain: a ≤ b ≤ c < d', () => {
    expect(ce.parse('a \\le b \\le c \\lt d').json).toEqual([
      'And',
      ['LessEqual', 'a', 'b', 'c'],
      ['Less', 'c', 'd'],
    ]);
  });

  it('evaluates to the correct truth value', () => {
    expect(ce.parse('5 \\le 6 \\lt 7').evaluate().json).toBe('True');
    expect(ce.parse('5 \\le 8 \\lt 7').evaluate().json).toBe('False');
    // Regression: 3 ≤ 2 < 7 must be False (the first link 3 ≤ 2 is false)
    expect(ce.parse('3 \\le 2 \\lt 7').evaluate().json).toBe('False');
  });
});

// CE-433 (Tycho row 442): an `And` of comparison links that the parser reads
// back from the chain spelling is serialized as that chain, not with `\land`.
describe('A mixed chain serializes as a chain (CE-433)', () => {
  const roundTrip = (latex: string, form?: 'raw') => {
    const expr = form ? ce.parse(latex, { form }) : ce.parse(latex);
    const out = expr.latex;
    const back = form ? ce.parse(out, { form }) : ce.parse(out);
    expect(back.json).toEqual(expr.json);
    return out;
  };

  it('writes the chain in the canonical and the raw form', () => {
    expect(roundTrip('0<M\\le5')).toBe('0\\lt M\\le5');
    expect(roundTrip('0<M\\le5', 'raw')).toBe('0\\lt M\\le5');
    expect(roundTrip('0<x<y\\le3')).toBe('0\\lt x\\lt y\\le3');
    expect(roundTrip('4\\ge x>1', 'raw')).toBe('4\\ge x\\gt1');
    expect(roundTrip('a=b=c\\le d', 'raw')).toBe('a=b=c\\le d');
    expect(roundTrip('a<b\\nless c\\nless d', 'raw')).toBe(
      'a\\lt b\\nless c\\nless d'
    );
  });

  it('a chain inside an And needs no parentheses', () => {
    expect(roundTrip('0<x\\le1\\land y>2', 'raw')).toBe(
      '0\\lt x\\le1\\land y\\gt2'
    );
    expect(roundTrip('a<b\\land b\\le c\\land c<d', 'raw')).toBe(
      'a\\lt b\\land b\\le c\\lt d'
    );
  });

  it('keeps \\land where the chain spelling would parse differently', () => {
    // Two links that do not share a term.
    expect(roundTrip('x<3\\land y<3')).toBe('x\\lt3\\land y\\lt3');
    // Two adjacent links with the same operator: `a<b<c` is one `Less`.
    expect(roundTrip('a<b\\land b<c', 'raw')).toBe('a\\lt b\\land b\\lt c');
    // A canonical form that reorders the links.
    expect(roundTrip('4\\ge x>1')).toBe('x\\le4\\land1\\lt x');
    // A chain as the operand of a comparison stays wrapped.
    expect(
      ce.box(
        ['Equal', ['And', ['Less', 'a', 'b'], ['LessEqual', 'b', 'c']], 'P'],
        { form: 'raw' }
      ).latex
    ).toBe('(a\\lt b\\le c)=P');
    // A negated link with three operands: the parser makes only pairs.
    expect(
      ce.box(['And', ['NotLess', 'a', 'b', 'c'], ['Less', 'c', 'd']], {
        form: 'raw',
      }).latex
    ).toBe('a\\nless b\\nless c\\land c\\lt d');
  });

  it('a custom serializer replaces the chain spelling', () => {
    // Each custom entry REPLACES the default entry of the same name. Two
    // entries with one name is a duplicate definition, which the dictionary
    // index reports on the console.
    const custom = (entries: { name: string }[]) => {
      const replaced = new Set(entries.map((entry) => entry.name));
      return new ComputeEngine({
        latexSyntax: new LatexSyntax({
          dictionary: [
            ...LATEX_DICTIONARY.filter(
              (entry) => !replaced.has((entry as { name?: string }).name ?? '')
            ),
            ...(entries as never[]),
          ],
        }),
      });
    };
    const chain = ['And', ['Less', 'a', 'b'], ['LessEqual', 'b', 'c']];
    // A custom `And` serializer is called for a chain too.
    const wedge = custom([
      {
        name: 'And',
        kind: 'infix',
        latexTrigger: '\\wedge',
        precedence: 235,
        serialize: (s: any, e: any) =>
          e
            .slice(1)
            .map((x: any) => s.serialize(x))
            .join('\\wedge '),
      },
    ]);
    expect(wedge.box(chain as never, { form: 'raw' }).latex).toBe(
      'a\\lt b\\wedge b\\le c'
    );
    // A comparison serializer that writes its terms in the other order
    // (`b\gt a` for `Less(a, b)`) gives no chain: `b\gt a\le c` would
    // compare `a` and `c`.
    const reversed = custom([
      {
        name: 'Less',
        kind: 'infix',
        latexTrigger: '\\lt',
        precedence: 245,
        serialize: (s: any, e: any) =>
          `${s.serialize(e[2])}\\gt ${s.serialize(e[1])}`,
      },
    ]);
    expect(reversed.box(chain as never, { form: 'raw' }).latex).toBe(
      'b\\gt a\\land b\\le c'
    );
  });
});

// A chain that *flips direction* (e.g. `a ≤ b > c`) must decompose into the
// pairwise `And` that shares the middle term `b` in each link. Previously the
// Greater→Less normalization reversed the nested chain's operands, and the
// canonicalizer spliced the wrong boundary term, producing wrong truth values
// (e.g. `1 ≤ 2 > 0` — a true statement — evaluated to False).
describe('Mixed-DIRECTION chained inequalities', () => {
  it('a ≤ b > c → And(a ≤ b, b > c)', () => {
    expect(ce.parse('a \\le b > c').json).toEqual([
      'And',
      ['LessEqual', 'a', 'b'],
      ['Less', 'c', 'b'],
    ]);
  });

  it('a > b < c → And(a > b, b < c)', () => {
    expect(ce.parse('a > b < c').json).toEqual([
      'And',
      ['Less', 'b', 'a'],
      ['Less', 'b', 'c'],
    ]);
  });

  it('1 = 2 > 0 → And(1 = 2, 2 > 0)', () => {
    expect(ce.parse('1 = 2 > 0').json).toEqual([
      'And',
      ['Equal', 1, 2],
      ['Less', 0, 2],
    ]);
  });

  it('evaluates flipped chains with the correct truth value', () => {
    // 1 ≤ 2 > 0 is True (1 ≤ 2 and 2 > 0)
    expect(ce.parse('1 \\le 2 > 0').evaluate().json).toBe('True');
    // 3 ≥ 2 < 4 is True (3 ≥ 2 and 2 < 4)
    expect(ce.parse('3 \\ge 2 < 4').evaluate().json).toBe('True');
    // 5 > 4 < 2 is False (5 > 4 but not 4 < 2)
    expect(ce.parse('5 > 4 < 2').evaluate().json).toBe('False');
    // 1 = 2 > 0 is False (1 ≠ 2)
    expect(ce.parse('1 = 2 > 0').evaluate().json).toBe('False');
  });

  it('same-direction chains keep their n-ary form', () => {
    expect(ce.parse('1 < 2 < 3').json).toEqual(['Less', 1, 2, 3]);
    expect(ce.parse('1 < 2 < 3').evaluate().json).toBe('True');
    expect(ce.parse('3 < 2 < 1').evaluate().json).toBe('False');
    expect(ce.parse('a > b > c').json).toEqual(['Less', 'c', 'b', 'a']);
  });
});

// `NotEqual` is not transitive, so a chained `a ≠ b ≠ c` means the pairwise
// `a ≠ b ∧ b ≠ c` (NOT the n-ary "all distinct", which mis-evaluated `1 ≠ 2 ≠ 2`
// to True). It participates in the same chain machinery as the other
// relationals: `NotEqual` decomposes into an `And` of adjacent pairs.
describe('Chained NotEqual (pairwise, not all-distinct)', () => {
  it('a ≠ b ≠ c → And(a ≠ b, b ≠ c)', () => {
    expect(ce.parse('a \\ne b \\ne c').json).toEqual([
      'And',
      ['NotEqual', 'a', 'b'],
      ['NotEqual', 'b', 'c'],
    ]);
  });

  it('a ≠ b (2-arg) stays a plain NotEqual', () => {
    expect(ce.parse('a \\ne b').json).toEqual(['NotEqual', 'a', 'b']);
  });

  it('evaluates chained ≠ with pairwise semantics', () => {
    // 1 ≠ 2 ≠ 2 is False (2 ≠ 2 fails), under pairwise semantics
    expect(ce.parse('1 \\ne 2 \\ne 2').evaluate().json).toBe('False');
    // 1 ≠ 2 ≠ 1 is True (1 ≠ 2 and 2 ≠ 1), even though 1 repeats
    expect(ce.parse('1 \\ne 2 \\ne 1').evaluate().json).toBe('True');
  });

  // The `And` of pairs holds a middle operand twice, so it evaluates it
  // twice. A chain with an impure middle operand stays n-ary, and each of
  // its operands is evaluated once.
  describe('an impure middle operand keeps the n-ary form', () => {
    const engine = new ComputeEngine();
    const values = [1, 5, 1, 3, 3];
    let calls = 0;
    engine.declare('f', {
      signature: '() -> real',
      pure: false,
      evaluate: () => engine.number(values[calls++ % values.length]),
    });
    const run = (json: any) => {
      calls = 0;
      const e = engine.box(json);
      return { canonical: e.json, value: e.evaluate().json, calls };
    };

    it('NotEqual(1, Random(), 2) stays n-ary', () => {
      const e = engine.box(['NotEqual', 1, ['Random'], 2]);
      expect(e.json).toEqual(['NotEqual', 1, ['Random'], 2]);
      expect(e.latex).toBe('1\\ne\\operatorname{Random}()\\ne2');
      // An impure first or last operand is in one pair only.
      expect(engine.box(['NotEqual', ['Random'], 1, 2]).json).toEqual([
        'And',
        ['NotEqual', ['Random'], 1],
        ['NotEqual', 1, 2],
      ]);
    });

    it('evaluates each operand once and decides the adjacent pairs', () => {
      // f() gives 1, 5, 1: the adjacent pairs differ, the first and the
      // last operands are equal.
      expect(run(['NotEqual', ['f'], ['f'], ['f']])).toEqual({
        canonical: ['NotEqual', ['f'], ['f'], ['f']],
        value: 'True',
        calls: 3,
      });
      // f() gives 1, which equals the first operand.
      expect(run(['NotEqual', 1, ['f'], 2]).value).toBe('False');
      expect(run(['NotEqual', 1, ['f'], 2]).calls).toBe(1);
      // f() gives 1, 5, 1, 3, 3: the last pair is equal.
      expect(run(['NotEqual', ['f'], ['f'], ['f'], ['f'], ['f']]).value).toBe(
        'False'
      );
    });

    it('simplify() keeps every operand', () => {
      expect(
        engine.box(['NotEqual', 'x', ['Random'], 'y']).simplify().json
      ).toEqual(['NotEqual', 'x', ['Random'], 'y']);
    });

    it('keeps the NaN, Missing and inert rules of each pair', () => {
      // NaN ≠ 1 is True; the pair 1 ≠ x stays inert.
      expect(run(['NotEqual', 'NaN', ['f'], 'x']).value).toEqual([
        'NotEqual',
        1,
        'x',
      ]);
      // A pair with `Missing` is `True`, as a pair with `NaN` is (user
      // decision of 2026-11-02, two-valued comparisons).
      expect(run(['NotEqual', 3, ['f'], 'Missing']).value).toBe('True');
      expect(run(['NotEqual', 'Missing', ['f'], 1]).value).toBe('False');
    });

    it('a pair of two Missing values is not a False pair', () => {
      // The walk over the operands stopped at `Missing ≠ Missing`, because
      // the two values are the same, and gave `False`. The binary
      // `NotEqual(Missing, Missing)` is `True` (an absent value is read as
      // `NaN`), so the walk goes on to the next pair.
      const ce2 = new ComputeEngine();
      ce2.declare('g', {
        signature: '() -> any',
        pure: false,
        evaluate: () => ce2.Missing,
      });
      expect(ce2.box(['NotEqual', 'Missing', ['g'], 1]).evaluate().json).toBe(
        'True'
      );
      expect(
        ce2.box(['NotEqual', 'Missing', ['g'], 'Missing']).evaluate().json
      ).toBe('True');
      // `NaN ≠ NaN` is `True` (IEEE), so the walk goes on to the last pair.
      expect(
        ce2.box(['NotEqual', 'NaN', ['Random'], 'NaN']).evaluate().json
      ).toBe('True');
    });

    it('a symbol whose value draws is an impure middle operand', () => {
      // `isPure` is true for the symbol `r`, but each read of it evaluates
      // its stored value `Random()`. The `And` of pairs read it twice and
      // drew twice.
      const ce2 = new ComputeEngine();
      ce2.assign('r', ce2.box(['Random'], { form: 'raw' }));
      const e = ce2.box(['NotEqual', 1, 'r', 2]);
      expect(e.json).toEqual(['NotEqual', 1, 'r', 2]);
      const first = withRandomSeedFrame(ce2, 7, () => ce2._random());
      const second = withRandomSeedFrame(ce2, 7, () => {
        ce2._random();
        return ce2._random();
      });
      const next = withRandomSeedFrame(ce2, 7, () => {
        expect(e.evaluate().json).toBe('True');
        return ce2._random();
      });
      expect(next).not.toBe(first);
      expect(next).toBe(second);
    });
  });

  it('mixes with directional links: a < b ≠ c → And(a < b, b ≠ c)', () => {
    expect(ce.parse('a < b \\ne c').json).toEqual([
      'And',
      ['Less', 'a', 'b'],
      ['NotEqual', 'b', 'c'],
    ]);
  });
});

// CE-411 (Tycho row 433): a comparison whose operands are comparisons
// compares their truth values. Only the LaTeX parser makes a chain, from
// comparisons written one after the other without parentheses.
describe('Equal / NotEqual of two relations compare truth values (CE-411)', () => {
  const SIGNS: [number, number][] = [
    [1, 1],
    [-1, -1],
    [-1, 1],
    [1, -1],
  ];
  const values = (expr: ReturnType<typeof ce.parse>) =>
    SIGNS.map(([a, b]) => expr.subs({ a, b }).evaluate().json);

  it('the box route keeps Equal of the two relations', () => {
    const expr = ce.box([
      'Equal',
      ['LessEqual', 'a', 0],
      ['LessEqual', 'b', 0],
    ]);
    expect(expr.json).toEqual([
      'Equal',
      ['LessEqual', 'a', 0],
      ['LessEqual', 'b', 0],
    ]);
    expect(values(expr)).toEqual(['True', 'True', 'False', 'False']);
  });

  it('the parse route compares the truth values', () => {
    const expr = ce.parse('(a\\le0)=(b\\le0)');
    expect(expr.json).toEqual([
      'Equal',
      ['LessEqual', 'a', 0],
      ['LessEqual', 'b', 0],
    ]);
    expect(values(expr)).toEqual(['True', 'True', 'False', 'False']);
  });

  it('NotEqual of two relations compares the truth values', () => {
    const boxed = ce.box([
      'NotEqual',
      ['LessEqual', 'a', 0],
      ['LessEqual', 'b', 0],
    ]);
    expect(boxed.json).toEqual([
      'NotEqual',
      ['LessEqual', 'a', 0],
      ['LessEqual', 'b', 0],
    ]);
    expect(values(boxed)).toEqual(['False', 'False', 'True', 'True']);
    expect(values(ce.parse('(a\\le0)\\ne(b\\le0)'))).toEqual([
      'False',
      'False',
      'True',
      'True',
    ]);
  });

  it('a nested comparison in MathJSON is not a chain', () => {
    expect(ce.box(['LessEqual', ['Less', 'a', 'b'], 'c']).json).toEqual([
      'LessEqual',
      ['Less', 'a', 'b'],
      'c',
    ]);
    expect(ce.box(['Equal', 'a', ['Equal', 'b', 'c']]).json).toEqual([
      'Equal',
      'a',
      ['Equal', 'b', 'c'],
    ]);
  });

  it('the LaTeX of a nested comparison keeps its parentheses', () => {
    for (const json of [
      ['Equal', ['LessEqual', 'a', 0], ['LessEqual', 'b', 0]],
      ['LessEqual', ['Less', 'a', 'b'], 'c'],
      ['Equal', 'a', ['Equal', 'b', 'c']],
    ]) {
      const expr = ce.box(json as never);
      expect(ce.parse(expr.latex).json).toEqual(expr.json);
    }
  });

  it('a flat LaTeX chain is still a chain', () => {
    expect(ce.parse('a \\le 0 = b').json).toEqual([
      'And',
      ['LessEqual', 'a', 0],
      ['Equal', 0, 'b'],
    ]);
    expect(ce.parse('a \\le 0 = b', { form: 'raw' }).json).toEqual([
      'And',
      ['LessEqual', 'a', 0],
      ['Equal', 0, 'b'],
    ]);
    expect(ce.parse('a = b = c').json).toEqual(['Equal', 'a', 'b', 'c']);
    expect(ce.parse('a \\le 0 = b \\le 0').json).toEqual([
      'And',
      ['LessEqual', 'a', 0],
      ['Equal', 0, 'b'],
      ['LessEqual', 'b', 0],
    ]);
    // A chain that a substitution re-canonicalizes stays the chain.
    expect(ce.parse('a \\le 0 = b').subs({ a: -1, b: 0 }).evaluate().json).toBe(
      'True'
    );
    expect(
      ce.parse('a \\le 0 = b').subs({ a: -1, b: -1 }).evaluate().json
    ).toBe('False');
  });

  it('a negated relation in a chain negates only its link', () => {
    const negatedLe = [
      'And',
      ['Less', 'a', 'b'],
      ['Not', ['LessEqual', 'b', 'c']],
    ];
    for (const latex of [
      'a < b \\not\\le c',
      'a < b \\not\\leq c',
      'a < b \\nleq c',
      'a < b \\nleqslant c',
    ]) {
      expect(ce.parse(latex, { form: 'raw' }).json).toEqual(negatedLe);
      expect(ce.parse(latex).json).toEqual(negatedLe);
    }
    expect(ce.parse('a \\not\\le b < c').json).toEqual([
      'And',
      ['Not', ['LessEqual', 'a', 'b']],
      ['Less', 'b', 'c'],
    ]);
    for (const latex of [
      'a < b \\not\\ge c',
      'a < b \\not\\geq c',
      'a < b \\ngeq c',
      'a < b \\ngeqslant c',
    ]) {
      expect(ce.parse(latex, { form: 'raw' }).json).toEqual([
        'And',
        ['Less', 'a', 'b'],
        ['Not', ['GreaterEqual', 'b', 'c']],
      ]);
      expect(ce.parse(latex).json).toEqual([
        'And',
        ['Less', 'a', 'b'],
        ['Not', ['LessEqual', 'c', 'b']],
      ]);
    }
    // The negated relations with their own head chain the same way.
    for (const latex of [
      'a < b \\nless c',
      'a < b \\not< c',
      'a < b \\not\\lt c',
    ])
      expect(ce.parse(latex).json).toEqual([
        'And',
        ['Less', 'a', 'b'],
        ['Not', ['Less', 'b', 'c']],
      ]);
    for (const latex of [
      'a < b \\ngtr c',
      'a < b \\not> c',
      'a < b \\not\\gt c',
    ])
      expect(ce.parse(latex).json).toEqual([
        'And',
        ['Less', 'a', 'b'],
        ['Not', ['Less', 'c', 'b']],
      ]);
    expect(ce.parse('a < b \\nleqq c').json).toEqual(negatedLe);
    expect(ce.parse('a < b \\ngeqq c').json).toEqual([
      'And',
      ['Less', 'a', 'b'],
      ['Not', ['LessEqual', 'c', 'b']],
    ]);
    // A run of a negated relation negates each pair, not the whole run.
    expect(ce.parse('a \\nless b \\nless c', { form: 'raw' }).json).toEqual([
      'And',
      ['NotLess', 'a', 'b'],
      ['NotLess', 'b', 'c'],
    ]);
    expect(ce.parse('a \\not\\le b \\not\\le c').json).toEqual([
      'And',
      ['Not', ['LessEqual', 'a', 'b']],
      ['Not', ['LessEqual', 'b', 'c']],
    ]);
    // `\ne` in a chain is a link like the others.
    for (const latex of ['a < b \\ne c', 'a < b \\neq c', 'a < b \\not= c'])
      expect(ce.parse(latex).json).toEqual([
        'And',
        ['Less', 'a', 'b'],
        ['NotEqual', 'b', 'c'],
      ]);
    // `\not\equiv` (and `≢`) negates only its link, except for a congruence
    // with a modulus, which has no negated head.
    expect(ce.parse('a \\not\\equiv b').json).toEqual([
      'Not',
      ['IdenticallyEqual', 'a', 'b'],
    ]);
    for (const latex of ['a < b \\not\\equiv c', 'a < b ≢ c'])
      expect(ce.parse(latex).json).toEqual([
        'And',
        ['Less', 'a', 'b'],
        ['Not', ['IdenticallyEqual', 'b', 'c']],
      ]);
    expect(ce.parse('a \\not\\equiv b < c').json).toEqual([
      'And',
      ['Not', ['IdenticallyEqual', 'a', 'b']],
      ['Less', 'b', 'c'],
    ]);
    expect(ce.parse('a \\not\\equiv b \\pmod{7}').json).toEqual([
      'Not',
      ['Congruent', 'a', 'b', 7],
    ]);
    // A `Not` that the person wrote stays an operand.
    expect(ce.parse('\\lnot(a \\le b) < c').json).toEqual([
      'Less',
      ['Not', ['LessEqual', 'a', 'b']],
      'c',
    ]);
    // Values
    expect(ce.parse('1 < 2 \\not\\le 3').evaluate().json).toBe('False');
    expect(ce.parse('1 < 2 \\not\\le 1').evaluate().json).toBe('True');
    expect(ce.parse('1 \\nless 2 \\nless 3').evaluate().json).toBe('False');
    expect(ce.parse('3 \\nless 2 \\nless 1').evaluate().json).toBe('True');
  });

  it('a negated chain keeps its meaning through a LaTeX round trip', () => {
    for (const latex of [
      'a < b \\not\\le c',
      'a \\not\\le b < c',
      'a < b \\not\\ge c',
      'a < b \\nless c',
      'a < b \\ngtr c',
      'a \\nless b \\nless c',
      'a < b \\ne c',
      '\\lnot(a \\le b) < c',
    ]) {
      const expr = ce.parse(latex);
      expect(ce.parse(expr.latex).json).toEqual(expr.json);
    }
    // A nested negated comparison in MathJSON keeps its parentheses.
    const nested = ce.box(['NotLess', ['Less', 'a', 'b'], 'c'], {
      form: 'raw',
    });
    expect(ce.parse(nested.latex, { form: 'raw' }).json).toEqual([
      'NotLess',
      ['Delimiter', ['Less', 'a', 'b']],
      'c',
    ]);
  });

  it('Equal of two boolean symbols is unchanged', () => {
    const local = new ComputeEngine();
    local.declare('P', 'boolean');
    local.declare('Q', 'boolean');
    const expr = local.box(['Equal', 'P', 'Q']);
    expect(expr.json).toEqual(['Equal', 'P', 'Q']);
    const at = (p: string, q: string) =>
      expr.subs({ P: p, Q: q }).evaluate().json;
    expect(at('True', 'True')).toBe('True');
    expect(at('False', 'False')).toBe('True');
    expect(at('True', 'False')).toBe('False');
  });
});

describe('Equal / NotEqual broadcast over a named list operand (Tycho)', () => {
  // A symbol bound to a list must broadcast the same whether it appears bare
  // (`R`) or inside a function (`R^2`, which evaluates to a list). `Equal` and
  // `NotEqual` are `lazy`, so before the fix their evaluate handlers saw the
  // unevaluated `Power(R, 2)` — not a collection — and collapsed the whole
  // relation to a scalar `False`/`True` instead of broadcasting like `<`.
  const bce = new ComputeEngine();
  bce.assign('R', bce.parse('[1,2,3]'));

  it('Equal broadcasts over a named list raised to a power', () => {
    expect(bce.parse('x^2+y^2 = R^2').evaluate().json).toEqual([
      'List',
      ['Equal', ['Add', ['Power', 'x', 2], ['Power', 'y', 2]], 1],
      ['Equal', ['Add', ['Power', 'x', 2], ['Power', 'y', 2]], 4],
      ['Equal', ['Add', ['Power', 'x', 2], ['Power', 'y', 2]], 9],
    ]);
  });

  it('NotEqual broadcasts over a named list raised to a power', () => {
    expect(bce.parse('x^2+y^2 \\ne R^2').evaluate().json).toEqual([
      'List',
      ['NotEqual', ['Add', ['Power', 'x', 2], ['Power', 'y', 2]], 1],
      ['NotEqual', ['Add', ['Power', 'x', 2], ['Power', 'y', 2]], 4],
      ['NotEqual', ['Add', ['Power', 'x', 2], ['Power', 'y', 2]], 9],
    ]);
  });

  it('whole-list equality stays a scalar boolean (no runaway broadcast)', () => {
    expect(bce.parse('[1,2] = [1,2]').evaluate().json).toBe('True');
    expect(bce.parse('[1,2] = [1,3]').evaluate().json).toBe('False');
    // Set vs list: representation-independent, still a single boolean.
    expect(bce.parse('\\lbrace1,2\\rbrace = [1,2]').evaluate().json).toBe(
      'False'
    );
  });

  it('undecidable scalar equality still stays inert', () => {
    expect(bce.parse('x^2 = 4').evaluate().json).toEqual([
      'Equal',
      ['Power', 'x', 2],
      4,
    ]);
  });
});

describe('Equal over an operand that only becomes a collection at evaluation (Tycho item 41)', () => {
  // A type-opaque application (`(number) -> unknown`) that returns a list at
  // run time must follow the same documented rules as a literal/symbol-bound
  // list: whole-collection equality against another collection (a single
  // boolean), element-wise against a scalar. Previously the pre-evaluation
  // broadcast fanned the literal out while the opaque operand was still raw,
  // compounding two broadcasts into a cartesian nest of lists of booleans.
  const oce = new ComputeEngine();
  oce.declare('L', '(number) -> unknown');
  oce.assign('L', oce.parse('v \\mapsto [v, 2]'));
  oce.declare('q', '(number) -> unknown');
  oce.assign('q', oce.parse('v \\mapsto v^2+5'));

  it('runtime list = literal list is a single boolean (was a 2×2 cartesian nest)', () => {
    expect(oce.parse('L(1) = [1,2]').evaluate().json).toBe('True');
    expect(oce.parse('L(1) = [1,3]').evaluate().json).toBe('False');
    expect(oce.parse('L(1) = [1,2,3]').evaluate().json).toBe('False');
    expect(oce.parse('L(1) \\ne [1,3]').evaluate().json).toBe('True');
  });

  it('runtime scalar = literal list still broadcasts element-wise', () => {
    expect(oce.parse('q(2) = [9, 10]').evaluate().json).toEqual([
      'List',
      'True',
      'False',
    ]);
  });

  it('runtime scalar = scalar is unchanged', () => {
    expect(oce.parse('q(2) = 9').evaluate().json).toBe('True');
    expect(oce.parse('q(2) \\ne 9').evaluate().json).toBe('False');
  });
});

describe('Absence in comparisons: IEEE over NaN, and Missing is read as NaN', () => {
  // NaN follows IEEE 754 (`NaN == NaN` is false, and NaN is unordered so
  // orderings are false). A comparison is two-valued (user decision of
  // 2026-11-02, two-valued comparisons): the `Missing` symbol is read as
  // `NaN`. From 2026-07-24 to 2026-11-02 it was Kleene (`Missing == x` was
  // `Missing`). Discharge/aggregates are unaffected (see
  // missing-value.test.ts).
  test('NaN is IEEE', () => {
    expect(ce.box(['Equal', 'NaN', 'NaN']).evaluate().symbol).toBe('False');
    expect(ce.box(['NotEqual', 'NaN', 'NaN']).evaluate().symbol).toBe('True');
    expect(ce.box(['Less', 'NaN', 1]).evaluate().symbol).toBe('False');
    expect(ce.box(['Greater', 'NaN', 1]).evaluate().symbol).toBe('False');
    expect(ce.box(['LessEqual', 'NaN', 1]).evaluate().symbol).toBe('False');
    expect(ce.box(['GreaterEqual', 'NaN', 1]).evaluate().symbol).toBe('False');
  });

  test('the Missing symbol is read as NaN', () => {
    expect(ce.box(['Equal', 2, 'Missing']).evaluate().symbol).toBe('False');
    expect(ce.box(['NotEqual', 'Missing', 1]).evaluate().symbol).toBe('True');
    expect(ce.box(['Less', 'Missing', 1]).evaluate().symbol).toBe('False');
    expect(ce.box(['GreaterEqual', 'Missing', 1]).evaluate().symbol).toBe(
      'False'
    );
  });
});

describe('Equal / NotEqual with Nothing, and of two records (CE-3918)', () => {
  const run = (source: string): string => {
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics).toEqual([]);
    return value.toString();
  };

  test('the witness: a match whose optional group took no part', () => {
    expect(
      run(`let m = stringMatch("12", regExp("(1)(x)?"))
[m.groups, m == Nothing, {a: 1} == Nothing, [1, Missing] == Nothing, m is nothing]`)
    ).toBe('[["1","Missing"],False,False,False,False]');
    expect(
      run(`let m = stringMatch("12", regExp("(1)(x)?"))
if m == nothing { 1 } else { 2 }`)
    ).toBe('2');
    expect(
      run(`let m = stringMatch("z", regExp("(1)(x)?"))
if m == nothing { 1 } else { 2 }`)
    ).toBe('1');
  });

  test.each([
    ['List', 1, 2],
    ['List', 1, 'Nothing'],
    ['List'],
    ['List', ['List', 1], ['List', 'Missing']],
    ['Range', 1, 1000],
    ['Set', 1, 'x'],
    ['Tuple', 1, 'Missing'],
    ['Dictionary', ['KeyValuePair', { str: 'a' }, 'Missing']],
    ['Dictionary', ['KeyValuePair', { str: 'a' }, 'x']],
  ] as MathJsonExpression[])('%j is not Nothing: one boolean', (x) => {
    const nce = new ComputeEngine();
    const is = (e: MathJsonExpression) => nce.box(e).evaluate().json;
    expect(is(['Equal', x, 'Nothing'])).toBe('False');
    expect(is(['Equal', 'Nothing', x])).toBe('False');
    expect(is(['NotEqual', x, 'Nothing'])).toBe('True');
    expect(nce.box(['Equal', x, 'Nothing']).N().json).toBe('False');
    expect(nce.box(['Equal', x, 'Nothing']).type.toString()).toBe('boolean');
    expect(nce.box(x).isEqual(nce.box('Nothing'))).toBe(false);
  });

  test('an operand that can be Nothing: its value decides', () => {
    const compare = (value: string) =>
      run(`let b: integer | nothing = ${value}\n[1, 2] == b`);
    expect(compare('nothing')).toBe('False');
    expect(compare('2')).toBe('[False,True]');
    // The type of the call does not show that its value can be `nothing`.
    expect(
      run(`function f(x: integer) { if x > 0 { 2 } else { nothing } }
let y = f(-1)
([1, 2] == f(-1), [1, 2] != f(-1), [1, 2] == y, [1, 2] == f(1))`)
    ).toBe('(False, True, False, [False,True])');
  });

  test('an infinite list and an operand whose value is Nothing (CE-4111)', async () => {
    const nce = new ComputeEngine();
    nce.declare('q', 'integer | nothing');
    nce.assign('q', nce.Nothing);
    nce.declare('r', 'real');
    nce.assign('r', -1);
    const infinite: MathJsonExpression = ['Range', 1, 'PositiveInfinity'];
    const operands: MathJsonExpression[] = [
      'q',
      'Nothing',
      ['If', ['Greater', 'r', 0], 3, 'Nothing'],
    ];
    for (const x of operands) {
      for (const [op, expected] of [
        ['Equal', 'False'],
        ['NotEqual', 'True'],
      ]) {
        for (const expr of [
          nce.box([op, infinite, x]),
          nce.box([op, x, infinite]),
        ]) {
          expect(expr.evaluate().json).toBe(expected);
          expect(expr.N().json).toBe(expected);
          expect((await expr.evaluateAsync()).json).toBe(expected);
        }
      }
    }
    // A number is compared with each element.
    const equal = nce.box(['Equal', infinite, 'q']);
    nce.assign('q', 2);
    expect(equal.evaluate().toString()).toBe(
      '[False,True,False,False,False,...]'
    );
    expect((await equal.evaluateAsync()).toString()).toBe(
      '[False,True,False,False,False,...]'
    );
  });

  test('the operand beside an infinite list is evaluated once (CE-4111)', async () => {
    const nce = new ComputeEngine();
    let calls = 0;
    nce.declare('next', {
      signature: '() -> integer',
      pure: false,
      evaluate: () => nce.number(++calls),
    });
    const infinite: MathJsonExpression = ['Range', 1, 'PositiveInfinity'];
    const first4 = (x: ReturnType<typeof nce.box>) =>
      [1, 2, 3, 4].map((i) => x.at(i)!.evaluate().json);

    expect(first4(nce.box(['Equal', infinite, ['next']]).evaluate())).toEqual([
      'True',
      'False',
      'False',
      'False',
    ]);
    expect(calls).toBe(1);
    expect(
      first4(await nce.box(['Less', infinite, ['next']]).evaluateAsync())
    ).toEqual(['True', 'False', 'False', 'False']);
    expect(calls).toBe(2);
  });

  test('N() of an infinite list and a computed number compares exactly (CE-4111)', async () => {
    const nce = new ComputeEngine();
    // The float of `1 + 10⁻³⁰` at the working precision is 1.
    const x: MathJsonExpression = ['Add', 1, ['Power', 10, -30]];
    const ones: MathJsonExpression = ['Cycle', ['List', 1]];
    for (const [op, expected] of [
      ['Equal', 'False'],
      ['Less', 'True'],
    ]) {
      expect(nce.box([op, 1, x]).N().json).toBe(expected);
      const expr = nce.box([op, ones, x]);
      const asynchronous = await expr.evaluateAsync({
        numericApproximation: true,
      });
      for (const v of [expr.N(), asynchronous])
        expect(v.at(1)!.evaluate().json).toBe(expected);
    }
  });

  describe('N() of a comparison with a function that answers later (CE-4727)', () => {
    const N = { numericApproximation: true };
    const tiny: MathJsonExpression = ['Power', 10, -30];
    const s: MathJsonExpression = ['Add', ['two'], tiny];
    const third: MathJsonExpression = ['Rational', 1, 3];
    // `two()` is 2 and `later(x)` is `x`. `runs` counts the calls.
    const engine = () => {
      const ce = new ComputeEngine();
      const count = { runs: 0 };
      ce.declare('two', {
        signature: '() -> integer',
        evaluateAsync: async () => {
          count.runs += 1;
          return ce.number(2);
        },
      });
      ce.declare('later', {
        signature: '(number) -> number',
        evaluateAsync: async ([x]) => {
          count.runs += 1;
          return x;
        },
      });
      return { ce, count };
    };

    test('the witness', async () => {
      const ce = new ComputeEngine();
      ce.declare('two', {
        signature: '() -> integer',
        evaluateAsync: async () => ce.number(2),
      });
      const n = { numericApproximation: true };
      const list = ce.box(['Less', ['List', 2], s]);
      expect((await list.evaluateAsync()).json).toEqual(['List', 'True']);
      expect((await list.evaluateAsync(n)).json).toEqual(['List', 'True']);
      const scalar = ce.box(['Less', 2, s]);
      expect((await scalar.evaluateAsync(n)).json).toBe('True');
      const cycle = await ce
        .box(['Less', ['Cycle', ['List', 2]], s])
        .evaluateAsync(n);
      expect(cycle.at(1)!.evaluate(n).json).toBe('True');
    });

    test.each([
      [['Equal', ['List', 2, 3], s], '[False,False]'],
      [['NotEqual', 2, s], 'True'],
      [['LessEqual', s, 2], 'False'],
      [['GreaterEqual', ['List', 2, 3], s], '[False,True]'],
      [['Less', ['List', s], 2], '[False]'],
      [['Less', 1, 2, s], 'True'],
      [['At', ['Less', ['Range', 1, 200], s], 2], 'True'],
      [['Less', ['List', 2], ['If', 'True', s]], '[True]'],
      [['Less', 2, ['If', 'True', s]], 'True'],
      // The function gets the exact argument.
      [
        ['Less', ['List', 1], ['Add', ['Multiply', 3, ['later', third]], tiny]],
        '[True]',
      ],
      // The rounded parameter of a function.
      [[['Function', ['Less', 2, ['Add', ['two'], 'p']], 'p'], tiny], 'True'],
      // The other terms are not evaluated exactly far from a tie.
      [['Less', 1, s], 'True'],
    ] as [MathJsonExpression, string][])('%j', async (e, expected) => {
      const { ce, count } = engine();
      const value = await ce.box(e).evaluateAsync(N);
      expect(value.toString()).toBe(expected);
      expect(count.runs).toBe(1);
    });

    test('a chain stops before the function', async () => {
      const { ce, count } = engine();
      const value = await ce.box(['Less', 2, 1, s]).evaluateAsync(N);
      expect(value.json).toBe('False');
      expect(count.runs).toBe(0);
      // A chain that is an operand
      for (const [chain, runs] of [
        [['Less', 2, 1, s], 0],
        [['Less', s, 2], 1],
      ] as [MathJsonExpression, number][]) {
        count.runs = 0;
        const nested = await ce.box(['Equal', chain, 'False']).evaluateAsync(N);
        expect(nested.json).toBe('True');
        expect(count.runs).toBe(runs);
      }
    });

    test('a boolean operand', async () => {
      const { ce, count } = engine();
      ce.declare('m', 'number');
      ce.declare('aboveTwo', {
        signature: '(number) -> boolean',
        evaluateAsync: async ([x]) =>
          x.isGreater(2) === true ? ce.True : ce.False,
      });
      for (const [e, expected, runs] of [
        // The function gets the exact argument.
        [['Equal', 'True', ['aboveTwo', ['Add', 2, tiny]]], 'True', 0],
        // A comparison that stays undecided keeps the value of the function.
        [
          ['Equal', ['Less', 2, ['Add', ['two'], 'm']], 'False'],
          '(2 < m + 2) == False',
          1,
        ],
        [['Less', 2, ['Add', ['two'], 'm']], '2 < m + 2', 1],
      ] as [MathJsonExpression, string, number][]) {
        count.runs = 0;
        const value = await ce.box(e).evaluateAsync(N);
        expect(value.toString()).toBe(expected);
        expect(count.runs).toBe(runs);
      }
      // An undecided chain calls the function once.
      count.runs = 0;
      await ce
        .box(['Equal', ['Less', 1, ['two'], 'm'], 'False'])
        .evaluateAsync(N);
      expect(count.runs).toBe(1);
    });

    test('a long chain that is an operand decides a near tie', async () => {
      const ce = new ComputeEngine();
      ce.declare('near', {
        signature: '() -> number',
        evaluateAsync: async (_ops, { numericApproximation }) => {
          const x = ce.box(s2).evaluate();
          return numericApproximation ? x.N() : x;
        },
      });
      const s2: MathJsonExpression = ['Add', 2, tiny];
      const more = Array.from({ length: 32 }, (_, i) => i + 3);
      const chain: MathJsonExpression = ['Less', 2, ['near'], ...more];
      for (const first of ['True', ['If', 'True', 'True']])
        expect(
          (
            await ce
              .box(['Equal', first, chain] as MathJsonExpression)
              .evaluateAsync(N)
          ).json
        ).toBe('True');
    });

    test.each([
      // Undecided: the exact form of the operand is not known.
      [['Less', 2, ['Add', ['numeric'], tiny]], '2 < numeric() + 10^(-30)'],
      [['Less', ['List', 1], ['Add', ['numeric'], tiny]], '[True]'],
    ] as [MathJsonExpression, string][])(
      'a handler with no exact value is called again: %j',
      async (e, expected) => {
        const ce = new ComputeEngine();
        const requests: (boolean | undefined)[] = [];
        ce.declare('numeric', {
          signature: '() -> number',
          evaluateAsync: async (_ops, { numericApproximation }) => {
            requests.push(numericApproximation);
            return numericApproximation ? ce.number(1.5) : undefined;
          },
        });
        const value = await ce.box(e).evaluateAsync(N);
        expect(value.toString()).toBe(expected);
        expect(requests).toEqual([false, true]);
      }
    );

    test.each([
      // `x` is 1 when the first operand reads it, and 7 after the block.
      [['Less', ['Add', 'x', s], ['Block', ['Assign', 'x', 7], 3]], 'False'],
      [
        ['Less', ['Add', 'x', s], ['Block', ['Assign', 'x', 7], ['List', 3]]],
        '[False]',
      ],
      [['Less', ['Block', ['Assign', 'x', 7], 9], ['Add', 'x', s]], 'True'],
      [
        [
          'Equal',
          ['If', 'True', ['Block', ['Assign', 'x', 7], 7]],
          ['later', 'x'],
        ],
        'True',
      ],
    ] as [MathJsonExpression, string][])(
      'an operand that assigns a variable: %j',
      async (e, expected) => {
        const { ce, count } = engine();
        ce.assign('x', 1);
        const value = await ce.box(e).evaluateAsync(N);
        expect(value.toString()).toBe(expected);
        expect(count.runs).toBe(1);
      }
    );

    test('an argument that is long to evaluate exactly is approximated', async () => {
      const ce = new ComputeEngine();
      const requests: (boolean | undefined)[] = [];
      ce.declare('later', {
        signature: '(number) -> number',
        evaluateAsync: async ([x], { numericApproximation }) => {
          requests.push(numericApproximation);
          return x;
        },
      });
      const sum: MathJsonExpression = [
        'Sum',
        ['Divide', 1, 'k'],
        ['Limits', 'k', 1, 100],
      ];
      const value = await ce
        .box(['Less', ['List', 1], ['later', sum]])
        .evaluateAsync(N);
      expect(value.toString()).toBe('[True]');
      expect(requests).toEqual([true]);
    });
  });

  describe('N() of a finite list and a computed number compares exactly (CE-4353)', () => {
    // The float of `1 + 10⁻³⁰` at the working precision is 1.
    const x: MathJsonExpression = ['Add', 1, ['Power', 10, -30]];

    test('the witness', () => {
      const ce = new ComputeEngine();
      expect(ce.box(['Equal', 1, x]).N().json).toBe('False');
      expect(ce.box(['Equal', ['List', 1], x]).N().json).toEqual([
        'List',
        'False',
      ]);
      expect(ce.box(['Less', ['List', 1], x]).N().json).toEqual([
        'List',
        'True',
      ]);
    });

    test.each([
      [['Equal', ['List', 1], x], '[False]'],
      [['NotEqual', ['List', 1], x], '[True]'],
      [['Less', ['List', 1], x], '[True]'],
      [['LessEqual', x, ['List', 1]], '[False]'],
      [['Greater', x, ['List', 1, 2]], '[True,False]'],
      [['GreaterEqual', ['List', 1], x], '[False]'],
      [['Less', ['Subtract', 1, ['Power', 10, -30]], ['List', 1]], '[True]'],
      // The numeric value of `Tanh(100)` is the machine number 1.
      [['Equal', ['List', 1], ['Tanh', 100]], '[False]'],
      [
        [
          'Equal',
          ['List', ['Sqrt', 2]],
          ['Add', ['Sqrt', 2], ['Power', 10, -30]],
        ],
        '[False]',
      ],
      // The elements of a nested list, and of a list that is computed.
      [
        ['Less', ['List', ['List', 1, 2], ['List', 3, 1]], x],
        '[[True,False],[False,True]]',
      ],
      [['Less', ['Take', ['List', 1, 2], 1], x], '[True]'],
      // A chain, and the parameter of a function.
      [['Less', 0, ['List', 1], x], '[True]'],
      [[['Function', ['Less', ['List', 1], 'p'], 'p'], x], '[True]'],
      // A list of more than 100 elements is lazy.
      [['At', ['Less', ['Range', 1, 300], x], 1], 'True'],
      // A float in the list has no exact value.
      [
        [
          'Equal',
          ['List', 0.5],
          ['Add', ['Rational', 1, 2], ['Power', 10, -30]],
        ],
        '[True]',
      ],
    ] as [MathJsonExpression, string][])('%j', async (e, expected) => {
      const ce = new ComputeEngine();
      const expr = ce.box(e);
      expect(expr.evaluate().toString()).toBe(expected);
      expect(expr.N().toString()).toBe(expected);
      expect(
        (await expr.evaluateAsync({ numericApproximation: true })).toString()
      ).toBe(expected);
    });

    test('a list that is known only after the evaluation', () => {
      const ce = new ComputeEngine();
      ce.declare('g', {
        signature: '(real) -> any',
        evaluate: ([a]) => ce.box(['List', a, 1]),
      });
      // The argument is a float, so the whole comparison is not made exactly.
      const expr = ce.box(['Less', ['g', 1.5], x]);
      expect(expr.evaluate().toString()).toBe('[False,True]');
      expect(expr.N().toString()).toBe('[False,True]');
    });

    test('the exact value is computed once, for a near tie only', () => {
      const ce = new ComputeEngine();
      let exact = 0;
      ce.declare('f', {
        signature: '(real) -> real',
        evaluate: (_ops, { numericApproximation }) => {
          if (!numericApproximation) exact += 1;
          return ce.box(x).evaluate();
        },
      });
      ce.declare('q', 'real');
      ce.assign('q', 0);
      const near = ce.box(['Less', ['List', 1, 1, 1], ['f', 'q']]);
      expect(near.N().toString()).toBe('[True,True,True]');
      expect(exact).toBe(1);
      const far = ce.box(['Less', ['List', 5, 6, 7], ['f', 'q']]);
      expect(far.N().toString()).toBe('[False,False,False]');
      expect(exact).toBe(1);
    });

    test('an operand with an effect is evaluated once', () => {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('next', {
        signature: '() -> integer',
        pure: false,
        evaluate: () => ce.number(++calls),
      });
      expect(
        ce
          .box(['Equal', ['List', 1, 1, 2], ['next']])
          .N()
          .toString()
      ).toBe('[True,True,False]');
      expect(calls).toBe(1);
    });

    test('a cell of a lazy list does not read a variable assigned later', () => {
      const ce = new ComputeEngine();
      ce.declare('q', 'real');
      ce.assign('q', 0);
      const list = ce.box(['Less', ['Range', 1, 300], ['Add', x, 'q']]).N();
      ce.assign('q', 5);
      expect(list.at(1)!.evaluate().json).toBe('True');
      expect(list.at(2)!.evaluate().json).toBe('False');
    });

    test('a cell of a lazy list far from a tie, after a change of what the operand reads', () => {
      const cells = (list: { at(i: number): any }) =>
        [2, 3, 4].map((i) => list.at(i)!.evaluate().json);
      const allFalse = ['False', 'False', 'False'];
      // The function has a parameter with the name of a variable of the
      // argument.
      const ce = new ComputeEngine();
      ce.declare('q', 'real');
      ce.assign('q', ce.box(['Tanh', 100]));
      ce.assign(
        'fq',
        ce.box(['Function', ['Less', ['Range', 1, 300], 'q'], 'q'])
      );
      const called = ce.box(['fq', ['Add', 'q', ['Power', 10, -30]]]).N();
      ce.assign('q', 50);
      expect(cells(called)).toEqual(allFalse);
      // The operand calls a function that is assigned again.
      ce.assign('g', ce.box(['Function', 'z', 'z']));
      const list = ce
        .box(['Less', ['Range', 1, 300], ['Add', ['g', 1], ['Power', 10, -30]]])
        .N();
      ce.assign('g', ce.box(['Function', ['Add', 'z', 7], 'z']));
      expect(cells(list)).toEqual(allFalse);
    });

    test('a cell of a lazy list near a tie does not call a function assigned later', () => {
      const ce = new ComputeEngine();
      const tiny: MathJsonExpression = ['Power', 10, -12];
      ce.assign('g', ce.box(['Function', 'z', 'z']));
      const list = ce
        .box(['Less', ['Range', 1, 300], ['Subtract', ['g', 1], tiny]])
        .N();
      ce.assign(
        'g',
        ce.box(['Function', ['Add', 'z', ['Multiply', 2, tiny]], 'z'])
      );
      expect(list.at(1)!.evaluate().json).toBe('False');
    });

    test('a constant far from the elements is not evaluated exactly', () => {
      const ce = new ComputeEngine();
      // The exact value has about 50,000 digits, and takes seconds.
      const c: MathJsonExpression = [
        'Multiply',
        1000,
        ['Power', ['Rational', 36501, 36500], 10950],
      ];
      const start = performance.now();
      const expr = ce.box(['Less', ['List', 1000, 6000], c]);
      expect(expr.N().toString()).toBe('[True,False]');
      expect(performance.now() - start).toBeLessThan(1000);
    });

    test('a constant whose float is wrong because its terms cancel', () => {
      const ce = new ComputeEngine();
      // The value is 5·10⁹, and the float of the difference is 0.
      const c: MathJsonExpression = [
        'Subtract',
        ['Sqrt', ['Add', ['Power', 10, 60], ['Power', 10, 40]]],
        ['Power', 10, 30],
      ];
      const expr = ce.box(['Less', ['List', 1, 4e9, 6e9], c]);
      expect(expr.N().toString()).toBe('[True,True,False]');
    });

    test('a cell of a lazy list reads a local after its block has ended', () => {
      const ce = new ComputeEngine();
      const list = ce
        .box([
          'Block',
          ['Declare', 'k', 'real'],
          ['Assign', 'k', x],
          ['Less', ['Range', 1, 300], ['Add', 'k', ['Power', 10, -31]]],
        ])
        .N();
      expect(list.at(1)!.evaluate().json).toBe('True');
      expect(list.at(2)!.evaluate().json).toBe('False');
    });

    test('an operand with only an asynchronous handler', async () => {
      const ce = new ComputeEngine();
      ce.declare('two', {
        signature: '() -> integer',
        evaluateAsync: async () => ce.number(2),
      });
      const n = async (e: MathJsonExpression) =>
        (
          await ce.box(e).evaluateAsync({ numericApproximation: true })
        ).toString();
      expect(await n(['Less', ['List', 1], ['two']])).toBe('[True]');
      expect(await n(['Less', ['List', 1], ['If', 'True', x, ['two']]])).toBe(
        '[True]'
      );
      // The exact number that the handler gives is kept.
      ce.declare('above', {
        signature: '() -> real',
        evaluateAsync: async () => ce.box(x).evaluate(),
      });
      expect(await n(['Less', ['List', 1], ['above']])).toBe('[True]');
    });

    test('an assumed bound that the rounded operand crosses', () => {
      const ce = new ComputeEngine();
      ce.declare('y', 'real');
      ce.assume(ce.box(['Less', 'y', 1]));
      // `y < 1` does not prove `y < tanh(100)`.
      const cell = ce.box(['Less', ['List', 'y'], ['Tanh', 100]]).N();
      expect(cell.toString()).toBe('[y < tanh(100)]');
      // The operand reads a variable: `y < 1` does not prove
      // `y < (10³⁰ − q)/10³⁰`.
      ce.assign('q', 1);
      const below: MathJsonExpression = [
        'Divide',
        ['Subtract', ['Power', 10, 30], 'q'],
        ['Power', 10, 30],
      ];
      expect(ce.box(['Less', 'y', below]).N().operator).toBe('Less');
      const list = ce.box(['Less', ['List', 'y'], below]).N();
      expect(list.at(1)!.operator).toBe('Less');
    });
  });

  describe('N() compares exactly when a value is rounded to a whole number (CE-4729)', () => {
    // The numeric value of `tanh(100)` is the machine number 1.
    const T: MathJsonExpression = ['Tanh', 'q'];
    const engine = () => {
      const ce = new ComputeEngine();
      ce.declare('q', 'real');
      ce.assign('q', 100);
      return ce;
    };

    const shared = engine();

    test('the witness', () => {
      const ce = engine();
      const less = ce.box(['Less', ['Tanh', 'q'], 1]);
      expect(less.evaluate().json).toBe('True');
      expect(less.N().json).toBe('True');
      expect(ce.box(['Equal', ['Tanh', 'q'], 1]).N().json).toBe('False');
      expect(ce.box(['Less', ['Tanh', 'q'], ['List', 1]]).N().json).toEqual([
        'List',
        'True',
      ]);
      expect(ce.box(['Less', ['Tanh', 100], 1]).N().json).toBe('True');
    });

    test.each([
      [['NotEqual', T, 1], 'True'],
      [['LessEqual', 1, T], 'False'],
      [['Less', 1, ['Add', 1, ['Exp', ['Negate', 'q']]]], 'True'],
      [['Less', ['Multiply', 2, T], 2], 'True'],
      [['Less', ['List', T, 2], 1], '[True,False]'],
      // Beside a constant
      [['Less', T, ['Tanh', 101]], 'True'],
      [['Less', ['Tanh', 101], T], 'False'],
      // A chain
      [['Less', 0, T, 1], 'True'],
      [['Less', T, ['Tanh', 102], ['Tanh', ['Add', 'q', 1]]], 'False'],
      // A condition
      [['If', ['Less', T, 1], 1, 2], '1'],
      [['Which', ['Equal', T, 1], 1, 'True', 2], '2'],
      // The argument of a function, in the last statement and before it
      [[['Function', ['Less', 'p', 1], 'p'], T], 'True'],
      [[['Function', ['Less', ['Multiply', 2, 'p'], 2], 'p'], T], 'True'],
      [
        [
          [
            'Function',
            [
              'Block',
              ['Declare', 't', "'boolean'"],
              ['Assign', 't', ['Less', 'p', 1]],
              ['If', 't', 1, 2],
            ],
            'p',
          ],
          T,
        ],
        '1',
      ],
      // The value is a whole number
      [['Equal', ['Power', ['Sqrt', 'q'], 2], 100], 'True'],
      [
        [
          'Equal',
          ['Add', ['Power', ['Sin', 'q'], 2], ['Power', ['Cos', 'q'], 2]],
          1,
        ],
        'True',
      ],
    ] as [MathJsonExpression, string][])('%j is %s', async (e, expected) => {
      const expr = shared.box(e);
      expect(expr.evaluate().toString()).toBe(expected);
      expect(expr.N().toString()).toBe(expected);
      expect(
        (await expr.evaluateAsync({ numericApproximation: true })).toString()
      ).toBe(expected);
    });

    test('an assumed bound that the rounded operand reaches', () => {
      const ce = engine();
      ce.declare('y', 'real');
      ce.assume(ce.box(['Less', 'y', 1]));
      // `y < 1` does not prove `y < tanh(100)`.
      expect(ce.box(['Less', 'y', T]).N().toString()).toBe('y < tanh(100)');
      expect(ce.box(['If', ['Less', 'y', T], 1, 2]).N().operator).toBe('If');
    });

    test.each([1, ['Rational', 1, 10]] as MathJsonExpression[])(
      'two functions that call each other evaluate each level a few times: %j',
      (value) => {
        // Each level compares two equal numbers.
        const calls = (n: number) => {
          const ce = new ComputeEngine();
          let count = 0;
          ce.declare('one', {
            signature: '(number) -> number',
            evaluate: ([x]) => {
              count += 1;
              return x;
            },
          });
          ce.declare('g', 'function');
          ce.declare('h', 'function');
          const body = (other: string): MathJsonExpression => [
            'Function',
            [
              'If',
              ['Less', 'n', 1],
              ['one', value],
              ['If', ['Equal', [other, ['Subtract', 'n', 1]], value], value, 2],
            ],
            'n',
          ];
          ce.assign('g', ce.box(body('h')));
          ce.assign('h', ce.box(body('g')));
          expect(ce.box(['Equal', ['g', n], value]).N().json).toBe('True');
          return count;
        };
        // It was 511 calls for 8 levels.
        expect(calls(8)).toBeLessThanOrEqual(4 * 9);
      }
    );
  });

  test('an operand with only an asynchronous handler beside an infinite list (CE-4111)', async () => {
    const nce = new ComputeEngine();
    nce.declare('two', {
      signature: '() -> integer',
      evaluateAsync: async () => nce.number(2),
    });
    const expr = nce.box(['Less', ['Cycle', ['List', 1]], ['two']]);
    for (const numericApproximation of [false, true]) {
      const v = await expr.evaluateAsync({ numericApproximation });
      // The element is read synchronously.
      expect(v.at(1)!.evaluate().json).toBe('True');
    }
    // A call in the branch that is not taken does not make the comparison
    // inexact: the float of `1 + 10⁻³⁰` is 1.
    const x: MathJsonExpression = ['Add', 1, ['Power', 10, -30]];
    const branch = nce.box([
      'Less',
      ['Cycle', ['List', 1]],
      ['If', 'True', x, ['two']],
    ]);
    const asynchronous = await branch.evaluateAsync({
      numericApproximation: true,
    });
    for (const v of [branch.N(), asynchronous])
      expect(v.at(1)!.evaluate().json).toBe('True');
  });

  test('an operand whose value is a list is paired with an infinite list (CE-4111)', async () => {
    const nce = new ComputeEngine();
    nce.declare('g', {
      signature: '() -> any',
      evaluate: () => nce.box(['List', 1, 2, 3]),
    });
    const expr = nce.box(['Less', ['Range', 1, 'PositiveInfinity'], ['g']]);
    for (const v of [expr.evaluate(), expr.N(), await expr.evaluateAsync()])
      expect(v.toString()).toMatch(/^Error\(.*incompatible-dimensions/);
  });

  test('an error beside an infinite list is the value, as beside a finite list', async () => {
    const nce = new ComputeEngine();
    nce.declare('fails', {
      signature: '() -> integer',
      evaluate: () => nce.error('failed'),
    });
    const infinite = nce.box([
      'Equal',
      ['Range', 1, 'PositiveInfinity'],
      ['fails'],
    ]);
    const finite = nce.box(['Equal', ['List', 1, 2], ['fails']]);
    expect(finite.evaluate().operator).toBe('Error');
    expect(infinite.evaluate().json).toEqual(finite.evaluate().json);
    expect((await infinite.evaluateAsync()).json).toEqual(
      finite.evaluate().json
    );
  });

  test('the type beside an operand that can be Nothing', () => {
    const nce = new ComputeEngine();
    nce.declare('u', 'integer | nothing');
    nce.declare('s', 'string | nothing');
    const type = (e: MathJsonExpression) => nce.box(e).type;
    // One boolean or a list, also a ragged one. Exact: a wider type would be
    // `broadcastable<boolean>`, which does not admit the ragged list.
    expect(type(['Equal', ['List', 1, 2], 'u']).toString()).toBe(
      'boolean | list<boolean^2>'
    );
    const ragged: MathJsonExpression = ['List', ['List', 1], ['List', 1, 2]];
    const t = type(['Equal', ragged, 'u']);
    nce.assign('u', 1);
    const v = nce.box(['Equal', ragged, 'u']).evaluate();
    expect(v.toString()).toBe('[[True],[True,False]]');
    expect(v.type.matches(t)).toBe(true);
    // A text and a set are not mapped: always one boolean.
    expect(type(['Equal', 's', { str: 'abc' }]).toString()).toBe('boolean');
    expect(type(['Equal', ['Set', 1, 2], 'u']).toString()).toBe('boolean');
  });

  test('a symbol with no value stays undecided', () => {
    const nce = new ComputeEngine();
    expect(nce.box(['Equal', 'x', 'Nothing']).evaluate().json).toEqual([
      'Equal',
      'x',
      'Nothing',
    ]);
  });

  test('two records: absent cells, keys, NaN', () => {
    expect(run('{a: missing} == {a: 1}')).toBe('False');
    expect(run('{a: missing} == {a: missing}')).toBe('False');
    expect(run('{a: missing} != {a: missing}')).toBe('True');
    expect(run('[{a: missing}] == [{a: 1}]')).toBe('False');
    expect(run('{a: missing} == 5')).toBe('False');
    expect(run('{a: y} == {b: y}')).toBe('False');
    expect(run('{b: 1, a: 2} == {a: 2, b: 1}')).toBe('True');
    expect(run('{a: NaN} == {a: NaN}')).toBe('False');
    expect(run('[{a: NaN}] == [{a: NaN}]')).toBe('False');
    // A field with no value can still be 1.
    expect(run('{a: y} == {a: 1}')).toBe('{"a" -> y} == {"a" -> 1}');
  });

  test('evaluateAsync gives the same value', async () => {
    const nce = new ComputeEngine();
    const e = nce.box(['Equal', ['List', 1, 'Missing'], 'Nothing']);
    expect((await e.evaluateAsync()).json).toBe('False');
    nce.assign('r', -1);
    const hidden = nce.box([
      'Equal',
      ['List', 1, 2],
      ['If', ['Greater', 'r', 0], 3, 'Nothing'],
    ]);
    expect(hidden.evaluate().json).toBe('False');
    expect((await hidden.evaluateAsync()).json).toBe('False');
  });
});

describe('An undecidable comparison keeps its evaluated operands', () => {
  // `Equal`/`NotEqual`/`Less`/`LessEqual` are `lazy`, so they evaluate their own
  // operands and used to discard that work by returning `undefined` ("unchanged")
  // when the comparison itself could not be decided: `d/dx x^2 > 0` reported
  // `0 < D(x^2, x)` instead of `0 < 2x`. The comparison still stays inert — only
  // the operands are now the evaluated ones. See `inertRelation`.
  const u = new ComputeEngine();

  test('Less', () => {
    expect(u.parse('x^2+x^2>0').evaluate().json).toEqual([
      'Less',
      0,
      ['Multiply', 2, ['Power', 'x', 2]],
    ]);
  });

  test('LessEqual', () => {
    expect(u.parse('x^2+x^2 \\le 0').evaluate().json).toEqual([
      'LessEqual',
      ['Multiply', 2, ['Power', 'x', 2]],
      0,
    ]);
  });

  test('Equal', () => {
    expect(u.parse('x^2 = 2+2').evaluate().json).toEqual([
      'Equal',
      ['Power', 'x', 2],
      4,
    ]);
  });

  test('NotEqual', () => {
    expect(u.parse('x \\ne 3\\cdot 3').evaluate().json).toEqual([
      'NotEqual',
      'x',
      9,
    ]);
  });

  test('a Leibniz derivative operand is evaluated', () => {
    expect(u.parse('\\frac{d}{dx}x^{2}>0').evaluate().toString()).toBe(
      '0 < 2x'
    );
  });

  test('a chained relation keeps its shape', () => {
    expect(u.parse('1 < x < 2+2').evaluate().json).toEqual(['Less', 1, 'x', 4]);
  });

  test('evaluation is a fixpoint (no rebuild when nothing changed)', () => {
    const once = u.parse('x^2+x^2>0').evaluate();
    expect(once.evaluate().isSame(once)).toBe(true);
    // An already-evaluated undecidable comparison is returned unchanged.
    const stable = u.parse('x > 0');
    expect(stable.evaluate().isSame(stable)).toBe(true);
  });

  test('the comparison itself still stays inert, not collapsed', () => {
    // `x^2 = 4` is a *condition*, not a falsity (Tycho 0.72.0 item 8).
    expect(u.parse('x^2 = 4').evaluate().operator).toBe('Equal');
    expect(u.parse('x > 0').evaluate().operator).toBe('Less');
  });

  test('decidable comparisons are unaffected', () => {
    expect(u.parse('2+2 = 4').evaluate().symbol).toBe('True');
    expect(u.parse('x \\ne x').evaluate().symbol).toBe('False');
    expect(u.parse('1 < 2 < 3').evaluate().symbol).toBe('True');
  });

  test('matches the non-lazy relations, which already did this', () => {
    // `Approx`/`Tilde`/`Precedes` are not `lazy`: the framework substitutes
    // their evaluated operands on an `undefined` return. The four lazy
    // comparisons now agree.
    expect(u.parse('x^2+x^2 \\approx 0').evaluate().json).toEqual([
      'Approx',
      ['Multiply', 2, ['Power', 'x', 2]],
      0,
    ]);
  });
});

describe('Same (Epsil `===`) — total structural identity', () => {
  const s = (...ops: any[]) =>
    ce.box(['Same', ...ops] as any).evaluate().symbol;

  test('number leaves compare by exact value, not by notation', () => {
    // `{num: "1.0"}` and the integer `1` are the same number leaf.
    expect(s(1, { num: '1.0' })).toBe('True');
    // `0.5` IS exactly `1/2` — a machine float and a rational naming the same
    // value are structurally the same number leaf.
    expect(s(0.5, ['Divide', 1, 2])).toBe('True');
  });

  test('structural comparison preserves exact values', () => {
    expect(s(['Sqrt', 2], ['Sqrt', 2])).toBe('True');
    // The radical is NOT evaluated to a float.
    expect(s(['Sqrt', 2], 1.4142135623730951)).toBe('False');
    // ... whereas the semantic `Equal` rounds 1/3 and the 22-digit decimal to
    // the working precision (21 digits) and says they ARE equal. This
    // contrast is the whole point of having both operators.
    const third = { num: '0.3333333333333333333333' };
    expect(s(['Divide', 1, 3], third)).toBe('False');
    expect(ce.box(['Equal', ['Divide', 1, 3], third]).evaluate().symbol).toBe(
      'True'
    );
  });

  test('TOTAL: two distinct free symbols are False, never inert', () => {
    // `Equal(x, y)` stays inert (it is a *condition*); `Same` always decides.
    expect(s('x', 'x')).toBe('True');
    expect(s('x', 'y')).toBe('False');
    expect(ce.box(['Equal', 'x', 'y']).evaluate().operator).toBe('Equal');
  });

  test('Same compares evaluated operands and IsSame compares raw syntax', () => {
    // Canonicalization folds exact arithmetic, so `1 + 1` is the number `2`.
    expect(s(['Add', 1, 1], 2)).toBe('True');
    // `IsSame` is the raw/uncanonicalized counterpart.
    expect(ce.box(['IsSame', ['Add', 1, 1], 2]).evaluate().symbol).toBe(
      'False'
    );
    // These calls need evaluation beyond canonicalization.
    expect(s(['Sin', 0], 0)).toBe('True');
    expect(ce.box(['Equal', ['Sin', 0], 0]).evaluate().symbol).toBe('True');
    expect(s(['Factorial', 3], 6)).toBe('True');
  });

  test('a compound operand reads an assigned symbol', () => {
    const e = new ComputeEngine();
    e.assign('x', 5);
    expect(e.box(['Same', ['Add', 'x', 1], 6]).evaluate().symbol).toBe('True');
    expect(e.box(['IsSame', ['Add', 'x', 1], 6]).evaluate().symbol).toBe(
      'False'
    );
    expect(e.box(['Equal', ['Add', 'x', 1], 6]).evaluate().symbol).toBe('True');
  });

  test('Same reads a symbol while IsSame and .isSame() keep its identity', () => {
    const e = new ComputeEngine();
    e.assign('x', 5);
    expect(e.box(['Same', 'x', 5]).evaluate().symbol).toBe('True');
    expect(e.box(['IsSame', 'x', 5]).evaluate().symbol).toBe('False');
    expect(e.box(['Equal', 'x', 5]).evaluate().symbol).toBe('True');

    const x = e.symbol('x');
    expect(x.isSame(e.box(5))).toBe(false);
    expect(x.isSame(5)).toBe(false); // primitive overload
    // ...and the other direction of the same comparison.
    expect(e.box(5).isSame(x)).toBe(false);
    // The value questions still answer:
    expect(x.isEqual(5)).toBe(true);
    expect(x.is(5)).toBe(true); // numeric fallback, unchanged
  });

  test('two symbols holding the same value are still different symbols', () => {
    const e = new ComputeEngine();
    e.assign('a', 5);
    e.assign('b', 5);
    expect(e.symbol('a').isSame(e.symbol('b'))).toBe(false);
    expect(e.box(['Same', 'a', 'b']).evaluate().symbol).toBe('True');
    expect(e.box(['IsSame', 'a', 'b']).evaluate().symbol).toBe('False');
    // ...and a symbol is always the same as itself (reflexivity).
    const a = e.symbol('a');
    expect(a.isSame(a)).toBe(true);
    expect(e.symbol('a').isSame(e.symbol('a'))).toBe(true);
    expect(e.box(['Same', 'a', 'a']).evaluate().symbol).toBe('True');
  });

  test('strings', () => {
    expect(s({ str: 'a' }, { str: 'a' })).toBe('True');
    expect(s({ str: 'a' }, { str: 'b' })).toBe('False');
  });

  test('n-ary chain: every ADJACENT pair must match', () => {
    expect(s(1, 1, 1)).toBe('True');
    expect(s(1, 1, 2)).toBe('False');
  });

  test('collections compare as a whole (no broadcast), order-sensitively', () => {
    expect(s(['List', 1, 2], ['List', 1, 2])).toBe('True');
    expect(s(['List', 1, 2], ['List', 2, 1])).toBe('False');
    expect(
      s(
        ['Dictionary', ['Tuple', { str: 'a' }, 1]],
        ['Dictionary', ['Tuple', { str: 'a' }, 1]]
      )
    ).toBe('True');
  });

  test('absence is just another structure (no Kleene, no IEEE)', () => {
    // `Equal` is Kleene over `Missing` and IEEE over `NaN`; `Same` is neither
    // — it is total and structural.
    expect(s('Missing', 'Missing')).toBe('True');
    expect(s('Missing', 1)).toBe('False');
    expect(s('NaN', 'NaN')).toBe('True');
    expect(ce.box(['Equal', 'NaN', 'NaN']).evaluate().symbol).toBe('False');
  });

  test('NaN identity does not depend on interning', () => {
    // `"NaN"` and a bare `{num:"NaN"}` box to the interned `ce.NaN`, so
    // `isSame` used to succeed by object identity alone. Attaching metadata
    // (`sourceOffsets`, as the Epsil parser does) defeats interning and
    // produced a *fresh* number literal — and `Same` then answered `False`,
    // making the answer depend on provenance rather than on the value.
    const nan = (offsets: [number, number]) =>
      ({ num: 'NaN', sourceOffsets: offsets }) as any;
    expect(s(nan([0, 3]), nan([8, 11]))).toBe('True');
    expect(ce.box(nan([0, 3])).isSame(ce.box(nan([8, 11])))).toBe(true);
    // ...and `Equal` still says `False` (IEEE, unchanged).
    expect(ce.box(['Equal', nan([0, 3]), nan([8, 11])]).evaluate().symbol).toBe(
      'False'
    );
    // NaN is not the same as any other number leaf.
    expect(s(nan([0, 3]), 1)).toBe('False');
    expect(s(nan([0, 3]), 'PositiveInfinity')).toBe('False');
  });
});

describe('Chains SHORT-CIRCUIT: a chain is a conjunction of its adjacent pairs (ruled 2026-08-15)', () => {
  // `a < b < c` stops at the first adjacent pair that is `False`, so `c` is
  // never evaluated — the same rule as `And` (see `evaluateChainOperands` in
  // `library/relational-operator.ts`). Each `N(k)` logs when it runs and
  // returns `k`, so `calls` spells out which operands ran.
  const { ComputeEngine } = require('../../../src/compute-engine');
  const sc = new ComputeEngine();
  let calls: number[] = [];
  sc.declare('chN', {
    signature: '(number) -> number',
    evaluate: ([x]: any[]) => {
      calls.push(x.re);
      return x;
    },
  });
  const run = (json: any): any => {
    calls = [];
    return sc.expr(json).evaluate().json;
  };
  const N = (k: number) => ['chN', k];

  it('Less / LessEqual stop at the first failing pair', () => {
    expect(run(['Less', N(5), N(1), N(3)])).toBe('False');
    expect(calls).toEqual([5, 1]);
    expect(run(['Less', N(1), N(3), N(2)])).toBe('False');
    expect(calls).toEqual([1, 3, 2]);
    expect(run(['Less', N(1), N(2), N(3)])).toBe('True');
    expect(calls).toEqual([1, 2, 3]);
    expect(run(['LessEqual', N(5), N(1), N(3)])).toBe('False');
    expect(calls).toEqual([5, 1]);
  });

  it('Equal stops at the first unequal pair', () => {
    expect(run(['Equal', N(5), N(1), N(3)])).toBe('False');
    expect(calls).toEqual([5, 1]);
    expect(run(['Equal', N(1), N(1), N(1)])).toBe('True');
    expect(calls).toEqual([1, 1, 1]);
  });

  it('a pair with Missing is False, and a decided False wins over an undecided pair', () => {
    expect(run(['Less', 5, 1, 'Missing'])).toBe('False');
    expect(run(['Less', 5, 'Missing', 3])).toBe('False');
    expect(run(['Less', 'x', 1, 0])).toBe('False');
  });

  it('a collection-shaped operand makes the chain element-wise (no short-circuit)', () => {
    expect(run(['Less', 1, ['List', 2, 0], 3])).toEqual([
      'List',
      'True',
      'False',
    ]);
  });
});

describe('Exact ordering of number literals', () => {
  // `ExactNumericValue.lt/lte/gt/gte` used to compare the machine
  // projections (`this.re < other.re`). A magnitude outside the double
  // range has no double to compare — `10^400` and `10^500` both project to
  // `Infinity` — so `Less(10^400, 10^500)` and `Greater(10^500, 10^400)`
  // were BOTH `False`, and `a.isLess(b)` disagreed with `b.isGreater(a)`.
  test('two exact integers beyond the double range are ordered', () => {
    const a = ce.number(10n ** 400n);
    const b = ce.number(10n ** 500n);
    expect(ce.box(['Less', a, b]).evaluate().symbol).toBe('True');
    expect(ce.box(['Greater', b, a]).evaluate().symbol).toBe('True');
    expect(ce.box(['Less', b, a]).evaluate().symbol).toBe('False');
    expect(a.isLess(b)).toBe(true);
    expect(b.isGreater(a)).toBe(true);
    expect(a.isGreater(b)).toBe(false);
    expect(b.isLess(a)).toBe(false);
    expect(a.isLessEqual(b)).toBe(true);
    expect(b.isGreaterEqual(a)).toBe(true);
    // Negative magnitudes reverse the order.
    expect(a.neg().isGreater(b.neg())).toBe(true);
    expect(b.neg().isLess(a.neg())).toBe(true);
  });

  test('two exact rationals within an ulp of each other are ordered', () => {
    // `1 + 10^(-20)` and `1` round to the SAME double.
    const above = ce.parse('1+\\frac{1}{10^{20}}').evaluate();
    expect(above.isGreater(ce.One)).toBe(true);
    expect(ce.One.isLess(above)).toBe(true);
    expect(above.isLess(ce.One)).toBe(false);
    // Tiny magnitudes that both project to the double `0`.
    const tiny = ce.box(['Power', 10, -400]).evaluate();
    const tinier = ce.box(['Power', 10, -500]).evaluate();
    expect(tiny.isGreater(tinier)).toBe(true);
    expect(tinier.isLess(tiny)).toBe(true);
    expect(tiny.isGreater(ce.Zero)).toBe(true);
  });

  test('radicals are ordered exactly', () => {
    expect(ce.parse('\\sqrt{2}').isLess(ce.parse('\\sqrt{3}'))).toBe(true);
    expect(ce.parse('-\\sqrt{2}').isGreater(ce.parse('-\\sqrt{3}'))).toBe(true);
    // 7/5 = 1.4 < √2 < 3/2
    expect(ce.parse('\\frac{7}{5}').isLess(ce.parse('\\sqrt{2}'))).toBe(true);
    expect(ce.parse('\\frac{3}{2}').isGreater(ce.parse('\\sqrt{2}'))).toBe(
      true
    );
    // (a/b)√c against the same value spelled differently: 2√3 = √12.
    const x = ce.parse('2\\sqrt{3}');
    const y = ce.parse('\\sqrt{12}');
    expect(x.isLess(y)).toBe(false);
    expect(x.isGreater(y)).toBe(false);
  });

  test('a machine float and an exact value order the same way from both sides', () => {
    const big = ce.number(10n ** 400n);
    const half = ce.number(0.5);
    expect(half.isLess(big)).toBe(true);
    expect(big.isGreater(half)).toBe(true);
    expect(big.isLess(half)).toBe(false);
    const third = ce.parse('\\frac{1}{3}');
    expect(half.isLess(third)).toBe(false);
    expect(third.isLess(half)).toBe(true);
    expect(half.isGreater(third)).toBe(true);
  });

  test('the infinities and NaN keep their order', () => {
    const big = ce.number(10n ** 400n);
    expect(big.isLess(ce.PositiveInfinity)).toBe(true);
    expect(ce.PositiveInfinity.isGreater(big)).toBe(true);
    expect(big.isGreater(ce.NegativeInfinity)).toBe(true);
    expect(ce.NegativeInfinity.isLess(big)).toBe(true);
    expect(ce.box(['Less', big, 'NaN']).evaluate().symbol).not.toBe('True');
    expect(ce.box(['Greater', big, 'NaN']).evaluate().symbol).not.toBe('True');
  });
});

describe('Exact ordering against the other lanes (review pins)', () => {
  test('a finite bignum beyond the double range is not read as an infinity', () => {
    // `1.5·10^400` in the bignum lane projects `.re` to `Infinity` while its
    // bignum keeps the value; the exact lane must read its infinity FLAGS.
    const bn = ce.number(ce.bignum('1.5e400'));
    expect(ce.number(10n ** 500n).isGreater(bn)).toBe(true);
    expect(ce.number(10n ** 500n).isLess(bn)).toBe(false);
    expect(ce.number(10n ** 300n).isLess(bn)).toBe(true);
    expect(bn.isGreater(ce.number(10n ** 300n))).toBe(true);
    expect(bn.isLess(ce.number(10n ** 500n))).toBe(true);
  });

  test('an exact NaN operand is unordered from either side', () => {
    const half = ce.parse('\\frac{1}{2}');
    expect(half.isLess(ce.NaN)).not.toBe(true);
    expect(half.isGreater(ce.NaN)).not.toBe(true);
    expect(ce.NaN.isLess(half)).not.toBe(true);
    expect(ce.Zero.isLessEqual(ce.NaN)).not.toBe(true);
  });

  test('an exact value against a small integer literal', () => {
    expect(ce.parse('\\frac{1}{2}').isLess(1)).toBe(true);
    expect(ce.parse('\\frac{-3}{2}').isLess(-1)).toBe(true);
    expect(ce.parse('-\\sqrt{2}').isLess(-1)).toBe(true);
    expect(ce.parse('\\sqrt{2}').isGreater(1)).toBe(true);
    expect(ce.parse('\\sqrt{2}').isLess(2)).toBe(true);
    expect(ce.parse('\\frac{1}{2}').isLessEqual(0.5)).toBe(true);
    expect(ce.parse('\\frac{1}{2}').isLess(0.5)).toBe(false);
  });
});

/**
 * `.N()` promises a RESULT correct to the working precision (user decision,
 * 2026-09-30). A comparison jumps where its operands are equal, so two
 * operands whose exact values are known are compared exactly under `.N()`
 * too. A comparison with a FLOAT operand is decided at the precision of the
 * float. Each case was checked in Mathematica 15: `N[1/2 - 10^-30 < 1/2]` is
 * `True`, `1/2 - 10^-30 < 0.5` is `False`, `1/10 == 0.1` is `True`.
 */
describe('Comparison of exact operands under N', () => {
  const nearHalf = ['Subtract', ['Rational', 1, 2], ['Power', 10, -30]];
  const half = ['Rational', 1, 2];
  // 1.414213562373095048801689, just above √2 (checked with bigint below).
  const aboveSqrt2 = [
    'Rational',
    { num: '1414213562373095048801689' },
    { num: '1000000000000000000000000' },
  ];

  test('an exact difference below the working precision decides', () => {
    for (const [expr, expected] of [
      [['Less', nearHalf, half], 'True'],
      [['LessEqual', half, nearHalf], 'False'],
      [['Greater', half, nearHalf], 'True'],
      [['GreaterEqual', nearHalf, half], 'False'],
      [['Equal', nearHalf, half], 'False'],
      [['NotEqual', nearHalf, half], 'True'],
      [['Less', 0, nearHalf, half], 'True'],
      [['Less', 0, half, nearHalf], 'False'],
    ] as const) {
      const e = ce.box(expr as any);
      expect(e.N().json).toBe(expected);
      expect(e.evaluate().json).toBe(expected);
    }
  });

  test('a float operand is compared at its own precision', () => {
    expect(ce.box(['Less', nearHalf, 0.5]).N().json).toBe('False');
    expect(ce.box(['Equal', ['Rational', 1, 10], 0.1]).N().json).toBe('True');
    expect(ce.box(['Equal', ['Rational', 1, 10], 0.1]).evaluate().json).toBe(
      'True'
    );
  });

  test('two exact numbers are compared with no tolerance', () => {
    const q = 1414213562373095048801689n;
    expect(q * q > 2n * 10n ** 48n).toBe(true);
    expect(ce.box(['Less', ['Sqrt', 2], aboveSqrt2]).evaluate().json).toBe(
      'True'
    );
    expect(ce.box(['Less', ['Sqrt', 2], aboveSqrt2]).N().json).toBe('True');
    expect(ce.box(['Equal', ['Sqrt', 2], aboveSqrt2]).evaluate().json).toBe(
      'False'
    );
    expect(ce.box(['Less', aboveSqrt2, ['Sqrt', 2]]).evaluate().json).toBe(
      'False'
    );
    // 1/3 and 0.3333333333333 (as an exact rational) differ by 3·10⁻¹⁴.
    const third = ['Rational', 1, 3];
    const approx = [
      'Rational',
      { num: '3333333333333' },
      { num: '10000000000000' },
    ];
    expect(ce.box(['Equal', third, approx]).evaluate().json).toBe('False');
    expect(ce.box(['Less', approx, third]).evaluate().json).toBe('True');
  });

  test('the parse route compares the exact values', () => {
    expect(ce.parse('\\frac12 - 10^{-30} < \\frac12').N().json).toBe('True');
  });
});

describe('Element-wise comparison of exact operands under N', () => {
  // At 21 digits, the third element of Range(1, 3)/3 is 0.999…, but its
  // exact value is 1.
  const thirds = ['Divide', ['Range', 1, 3], 3];
  const exact = ['List', ['Rational', 1, 3], ['Rational', 2, 3], 1];

  test('a list against a scalar', () => {
    expect(ce.box(['Less', thirds, 1]).N().toString()).toBe(
      '[True,True,False]'
    );
    expect(ce.box(['LessEqual', 1, thirds]).N().toString()).toBe(
      '[False,False,True]'
    );
    expect(ce.box(['Equal', thirds, 1]).N().toString()).toBe(
      '[False,False,True]'
    );
    expect(ce.box(['NotEqual', thirds, 1]).N().toString()).toBe(
      '[True,True,False]'
    );
  });

  test('a list against a list', () => {
    expect(ce.box(['Less', thirds, exact]).N().toString()).toBe(
      '[False,False,False]'
    );
    expect(ce.box(['GreaterEqual', thirds, exact]).N().toString()).toBe(
      '[True,True,True]'
    );
  });

  test('a lazy list (more than 100 elements)', () => {
    const r = ce.box(['Less', ['Divide', ['Range', 1, 300], 3], 100]).N();
    const at = (k: number) => ce.box(['At', r, k]).evaluate().json;
    expect([at(299), at(300)]).toEqual(['True', 'False']);
  });

  test('the parse route and the async route', async () => {
    expect(
      ce.parse('\\frac{\\operatorname{Range}(1,3)}{3} < 1').N().toString()
    ).toBe('[True,True,False]');
    const r = await ce
      .box(['Less', thirds, 1])
      .evaluateAsync({ numericApproximation: true });
    expect(r.toString()).toBe('[True,True,False]');
  });

  test('a comparison far from a tie does not change', () => {
    expect(
      ce
        .box(['Less', ['Multiply', ['Range', 1, 3], 1.5], 3])
        .N()
        .toString()
    ).toBe('[True,False,False]');
  });
});

describe('Comparing exact constants that are not exact numbers', () => {
  // A comparison of exact constants (`π`, `e`, `ln 2`) is decided from
  // enclosures of their values at a precision that is raised until the
  // enclosures are disjoint (user decision 2026-09-30). At 21 digits, `π`
  // and these 36-digit rationals are equal. Mathematica:
  // `N[Pi - Q8, 5]` is `4.1972·10⁻³⁶`, `Pi < Q9` is `True`.
  const Q8 = [
    'Divide',
    { num: '314159265358979323846264338327950288' },
    ['Power', 10, 35],
  ];
  const Q9 = [
    'Divide',
    { num: '314159265358979323846264338327950289' },
    ['Power', 10, 35],
  ];
  const check = (op: string, a: unknown, b: unknown) => {
    const e = ce.box([op, a, b] as any);
    const r = e.evaluate().symbol;
    expect(e.N().symbol).toBe(r);
    return r;
  };

  test('a near tie beyond the working precision', () => {
    expect(check('Less', 'Pi', Q9)).toBe('True');
    expect(check('Less', 'Pi', Q8)).toBe('False');
    expect(check('Greater', 'Pi', Q8)).toBe('True');
    expect(check('LessEqual', 'Pi', Q8)).toBe('False');
    expect(check('GreaterEqual', 'Pi', Q9)).toBe('False');
    expect(check('Equal', 'Pi', Q9)).toBe('False');
    expect(check('NotEqual', 'Pi', Q9)).toBe('True');
    // `e − 271828182845904523536028747135266249/10³⁵` is `7.8·10⁻³⁶`.
    const E9 = [
      'Divide',
      { num: '271828182845904523536028747135266249' },
      ['Power', 10, 35],
    ];
    expect(check('Greater', 'ExponentialE', E9)).toBe('True');
  });

  test('far from a tie', () => {
    expect(check('Less', 'Pi', ['Rational', 355, 113])).toBe('True');
    expect(check('Equal', 'Pi', ['Rational', 355, 113])).toBe('False');
  });

  test('a value whose terms cancel at the working precision', () => {
    // `√(10⁶⁰ + 10⁴⁰) − 10³⁰` is `4999999999.9999999999875…`, and it is
    // `10¹⁰` at 21 digits. Mathematica: `… > 5·10⁹` is `False`, also
    // under `N`.
    const s = [
      'Subtract',
      ['Sqrt', ['Add', ['Power', 10, 60], ['Power', 10, 40]]],
      ['Power', 10, 30],
    ];
    const five = ['Multiply', 5, ['Power', 10, 9]];
    expect(check('Greater', s, five)).toBe('False');
    expect(check('Less', s, five)).toBe('True');
    expect(check('Equal', s, five)).toBe('False');
  });

  test('an enclosure that stays wide keeps the answer of the float', () => {
    // The error bound of `sin` grows with its argument. Mathematica, with
    // `$MaxExtraPrecision = 2000`: `sin(10²⁰⁰)` is `0.969171481070262959…`.
    const sin = ['Sin', ['Power', 10, 200]];
    expect(check('Less', sin, 2)).toBe('True');
    expect(check('Equal', sin, ['Rational', 1, 2])).toBe('False');
    expect(ce.box(sin).isEqual(ce.box(['Rational', 1, 2]))).toBe(false);
  });

  test('a JavaScript integer is an exact value', () => {
    const s = ce.box([
      'Subtract',
      ['Sqrt', ['Add', ['Power', 10, 60], ['Power', 10, 40]]],
      ['Power', 10, 30],
    ]);
    expect(s.isGreater(5000000000)).toBe(false);
    expect(s.isLess(5000000000)).toBe(true);
    expect(s.isGreater(ce.number(5000000000))).toBe(false);
  });

  test('two equal constants stay equal', () => {
    // The enclosures of `ln 6` and `ln 2 + ln 3` never separate, and the
    // two values are taken to be equal at the precision limit, as
    // Mathematica's `Log[6] == Log[2] + Log[3]` is `True` (also under `N`).
    const sum = ['Add', ['Ln', 2], ['Ln', 3]];
    expect(check('Equal', ['Ln', 6], sum)).toBe('True');
    expect(check('Less', ['Ln', 6], sum)).toBe('False');
  });

  test('the parse route', () => {
    const q9 = '\\frac{314159265358979323846264338327950289}{10^{35}}';
    expect(ce.parse(`\\pi < ${q9}`).evaluate().symbol).toBe('True');
    expect(ce.parse(`\\pi < ${q9}`).N().symbol).toBe('True');
    expect(ce.parse(`\\pi = ${q9}`).evaluate().symbol).toBe('False');
  });

  test('a float keeps the precision of the float', () => {
    expect(
      ce.box(['Equal', 'Pi', ce.parse('3.14159265358979323846')]).evaluate()
        .symbol
    ).toBe('True');
  });
});

describe('simplify() of a chain of three or more operands', () => {
  // The relational simplification read the first two operands only, and
  // its result dropped the others: `1 < 3 < 2` became `1 < 3`, which is
  // `True`.
  test.each([
    ['1 < 2 < 3', 'True'],
    ['1 < 3 < 2', 'False'],
    ['3 = 3 = 4', 'False'],
  ])('%s simplifies to %s', (latex, expected) => {
    expect(ce.parse(latex).simplify().json).toBe(expected);
  });

  test('a chain with symbols keeps every operand', () => {
    expect(ce.parse('2x < 4y < 6z').simplify().json).toEqual([
      'Less',
      ['Multiply', 2, 'x'],
      ['Multiply', 4, 'y'],
      ['Multiply', 6, 'z'],
    ]);
  });
});

describe('equivalence of two chains of three or more operands', () => {
  // The equivalence test of `Equal` read only the first two operands, so
  // `x = y = 1` and `x = y = 2` were equivalent.
  test('Equal chains with different last operands are not equivalent', () => {
    const a = ce.box(['Equal', 'x', 'y', 1]);
    expect(a.isIdenticallyEqual(ce.box(['Equal', 'x', 'y', 2]))).not.toBe(true);
    expect(a.isIdenticallyEqual(ce.box(['Equal', 'x', 'y', 1]))).toBe(true);
  });

  test('NotEqual chains with different last operands are not equivalent', () => {
    const a = ce.box(['NotEqual', 'x', ['Random'], 1]);
    expect(
      a.isIdenticallyEqual(ce.box(['NotEqual', 'x', ['Random'], 2]))
    ).not.toBe(true);
  });
});
