import { ComputeEngine } from '../../../src/compute-engine';

import '../../utils'; // For snapshot serializers

// Set-builder (comprehension) expressions — REVIEW.md item G10.
//
// A `Set` whose second operand is an `Element`/`Condition` indexing-set form
// binding a variable of the body is a comprehension, not a 2-element literal
// set: its elements are the distinct substituted bodies over the (filtered)
// domain. Found via Fungrim entry 7b27cd (Count/Totient identity), where
// `Count({k ∈ 1..n : gcd(n,k) = 1})` returned 2 for every n.

function freshEngine(): ComputeEngine {
  return new ComputeEngine();
}

// The Fungrim 7b27cd shape: ["Set", k, ["Element", k, domain, cond?]]
function totientSet(n: number | string) {
  return [
    'Set',
    'k',
    ['Element', 'k', ['Range', 1, n], ['Equal', ['GCD', n, 'k'], 1]],
  ];
}

describe('Disambiguation: literal sets are unaffected', () => {
  const ce = freshEngine();

  test('{1, 2} is a 2-element literal set', () => {
    const s = ce.expr(['Set', 1, 2]);
    expect(s.count).toBe(2);
    expect(s.isEmptyCollection).toBe(false);
    expect(s.isFiniteCollection).toBe(true);
    expect([...s.each()].map((x) => x.toString())).toEqual(['1', '2']);
  });

  test('{x, y} (literal symbols) is a 2-element literal set', () => {
    const s = ce.expr(['Set', 'x', 'y']);
    expect(s.count).toBe(2);
    expect(s.evaluate().json).toEqual(['Set', 'x', 'y']);
  });

  test('literal sets deduplicate at canonicalization', () => {
    expect(ce.expr(['Set', 1, 2, 2]).count).toBe(2);
    expect(ce.expr(['Set', ['Add', 1, 1], 2]).count).toBe(1);
  });

  test('an Element proposition not binding a body variable stays literal', () => {
    // {x, k ∈ S}: `k` does not occur in the body `x`
    const s = ce.expr(['Set', 'x', ['Element', 'k', ['Range', 1, 5]]]);
    expect(s.count).toBe(2);
  });

  test('three-valued contains on literal sets', () => {
    const s = ce.expr(['Set', 1, 2]);
    expect(s.contains(ce.number(1))).toBe(true);
    expect(s.contains(ce.number(3))).toBe(false);
    // A symbolic target is indeterminate, not refuted
    expect(s.contains(ce.symbol('omega'))).toBeUndefined();
  });
});

describe('Count/Totient identity (Fungrim 7b27cd)', () => {
  const ce = freshEngine();

  test('Count({k ∈ 1..n : gcd(n,k) = 1}) = Totient(n) for n = 2..8', () => {
    for (let n = 2; n <= 8; n++) {
      const count = ce.expr(['Count', totientSet(n)]).evaluate();
      const totient = ce.expr(['Totient', n]).evaluate();
      expect(count.isSame(totient)).toBe(true);
    }
  });

  test('end-to-end with n declared integer and a literal substituted', () => {
    ce.pushScope();
    ce.declare('n', 'integer');
    const count = ce.expr(['Count', totientSet('n')]);
    for (let n = 2; n <= 8; n++) {
      const result = count.subs({ n }).evaluate();
      const totient = ce.expr(['Totient', n]).evaluate();
      expect(result.isSame(totient)).toBe(true);
    }
    ce.popScope();
  });
});

describe('Comprehension collection handlers', () => {
  const ce = freshEngine();

  test('count is the cardinality of the filtered domain', () => {
    expect(ce.expr(totientSet(5)).count).toBe(4);
  });

  test('each() iterates the filtered, substituted bodies', () => {
    const s = ce.expr(totientSet(5));
    expect([...s.each()].map((x) => x.toString())).toEqual([
      '1',
      '2',
      '3',
      '4',
    ]);
  });

  test('equal substituted bodies collapse (a set is a set)', () => {
    // {k mod 2 : k ∈ 1..4} = {0, 1}, in the canonical order
    const s = ce.expr([
      'Set',
      ['Mod', 'k', 2],
      ['Element', 'k', ['Range', 1, 4]],
    ]);
    expect(s.count).toBe(2);
    expect(s.evaluate().json).toEqual(['Set', 0, 1]);
  });

  test('empty comprehension', () => {
    const s = ce.expr([
      'Set',
      'k',
      ['Element', 'k', ['Range', 1, 5], ['Equal', 'k', 10]],
    ]);
    expect(s.count).toBe(0);
    expect(s.isEmptyCollection).toBe(true);
    expect(ce.expr(['Count', s]).evaluate().json).toEqual(0);
  });

  test('evaluate materializes small comprehensions as literal sets', () => {
    expect(ce.expr(totientSet(5)).evaluate().json).toEqual(['Set', 1, 2, 3, 4]);
  });

  test('large enumerable comprehensions count but stay symbolic on evaluate', () => {
    // 200 elements: above MAX_SIZE_EAGER_COLLECTION (100), below the
    // enumeration cap (1000)
    const s = ce.expr(['Set', 'k', ['Element', 'k', ['Range', 1, 200]]]);
    expect(s.count).toBe(200);
    expect(ce.expr(['Count', s]).evaluate().json).toEqual(200);
    const evaluated = s.evaluate();
    expect(evaluated.operator).toBe('Set');
    expect(evaluated.nops).toBe(2);
  });

  test('Sum over a comprehension uses the comprehension elements', () => {
    expect(
      ce
        .expr(['Sum', ['Set', 'k', ['Element', 'k', ['Range', 1, 5]]]])
        .evaluate().json
    ).toEqual(15);
    // Deduplication applies before summing: {k mod 2 : k ∈ 1..4} = {1, 0}
    expect(
      ce
        .expr([
          'Sum',
          ['Set', ['Mod', 'k', 2], ['Element', 'k', ['Range', 1, 4]]],
        ])
        .evaluate().json
    ).toEqual(1);
  });
});

describe('Symbolic domains stay symbolic', () => {
  const ce = freshEngine();
  ce.declare('n', 'integer');

  test('count is undefined for a symbolic domain', () => {
    expect(ce.expr(totientSet('n')).count).toBeUndefined();
  });

  test('Count stays unevaluated — never the literal 2', () => {
    const count = ce.expr(['Count', totientSet('n')]).evaluate();
    expect(count.json).toEqual(['Count', totientSet('n')]);
  });

  test('evaluate returns the canonical comprehension unchanged', () => {
    const s = ce.expr(totientSet('n'));
    expect(s.evaluate().json).toEqual(totientSet('n'));
  });

  test('infinite domains are not enumerable', () => {
    const s = ce.expr(['Set', 'k', ['Element', 'k', 'Integers']]);
    expect(s.count).toBeUndefined();
    expect(s.evaluate().json).toEqual([
      'Set',
      'k',
      ['Element', 'k', 'Integers'],
    ]);
  });
});

describe('Three-valued contains on comprehensions', () => {
  const ce = freshEngine();

  test('finite domains decide by enumeration', () => {
    const s = ce.expr(totientSet(5));
    expect(s.contains(ce.number(4))).toBe(true);
    expect(s.contains(ce.number(5))).toBe(false);
    // Symbolic target over a finite enumeration: indeterminate
    expect(s.contains(ce.symbol('omega'))).toBeUndefined();
  });

  test('infinite identity-body comprehensions decide via the domain', () => {
    // {k : k ∈ ℤ}
    const s = ce.expr(['Set', 'k', ['Element', 'k', 'Integers']]);
    expect(s.contains(ce.number(3))).toBe(true);
    expect(s.contains(ce.expr(['Rational', 1, 2]))).toBe(false);
    expect(s.contains(ce.symbol('x'))).toBeUndefined();
  });

  test('conditions filter literal candidates over infinite domains', () => {
    // {k ∈ ℤ : k > 0}
    const s = ce.expr([
      'Set',
      'k',
      ['Element', 'k', 'Integers', ['Greater', 'k', 0]],
    ]);
    expect(s.contains(ce.number(3))).toBe(true);
    expect(s.contains(ce.number(-3))).toBe(false);
    expect(s.contains(ce.expr(['Rational', 1, 2]))).toBe(false);
    // Symbolic target: the condition cannot be safely evaluated
    expect(s.contains(ce.symbol('x'))).toBeUndefined();
  });

  test('non-identity bodies over non-enumerable domains are indeterminate', () => {
    // {2k : k ∈ ℤ}: 3 is not in it, but we conservatively do not decide
    const s = ce.expr([
      'Set',
      ['Multiply', 2, 'k'],
      ['Element', 'k', 'Integers'],
    ]);
    expect(s.contains(ce.number(3))).toBeUndefined();
  });
});

describe('LaTeX-parsed set-builder forms', () => {
  const ce = freshEngine();

  test('\\{ k \\mid k \\in S \\} over a finite set enumerates', () => {
    const s = ce.parse('\\{ k \\mid k \\in \\{1,2,3\\} \\}');
    expect(s.count).toBe(3);
  });

  test('\\{ k \\mid k \\in \\Z \\} is not a 2-element set', () => {
    const s = ce.parse('\\{ k \\mid k \\in \\Z \\}');
    expect(s.count).toBeUndefined();
    expect(s.contains(ce.number(3))).toBe(true);
    expect(s.contains(ce.expr(['Rational', 1, 2]))).toBe(false);
  });

  test('\\{ k \\in \\Z \\mid k > 0 \\} is not a 2-element set', () => {
    const s = ce.parse('\\{ k \\in \\Z \\mid k > 0 \\}');
    expect(s.count).toBeUndefined();
    expect(s.contains(ce.number(3))).toBe(true);
    expect(s.contains(ce.number(-3))).toBe(false);
  });

  test('\\{ x \\mid x > 0 \\} (unknown domain) stays symbolic', () => {
    const s = ce.parse('\\{ x \\mid x > 0 \\}');
    expect(s.count).toBeUndefined();
    // The Condition operand is preserved, not treated as a literal element
    expect(s.evaluate().operator).toBe('Set');
    expect(s.evaluate().nops).toBe(2);
  });

  // The condition reads `x`, which has no value: at each element it is
  // neither True nor False, so the elements are not known. Before, each
  // such element was dropped as if the condition were False, and the set
  // was empty.
  test('\\{ k \\mid k \\in \\{1,2,3\\}, k > x \\} (undecided condition) stays symbolic', () => {
    const ce2 = freshEngine();
    const s = ce2.parse('\\{ k \\mid k \\in \\{1, 2, 3\\}, k > x \\}');
    expect(s.count).toBeUndefined();
    expect(s.evaluate().nops).toBe(2);
    ce2.assign('x', 1);
    expect(s.evaluate().json).toEqual(['Set', 2, 3]);
  });

  // An absent verdict reads as False on both routes: the mask list is
  // shorter than the domain, so `At` gives Missing at k = 3.
  test('an absent condition drops the element, sync and async', async () => {
    const ce2 = freshEngine();
    const s = ce2.expr([
      'Set',
      'k',
      ['Element', 'k', ['Range', 1, 3], ['At', ['List', 'True', 'False'], 'k']],
    ]);
    expect(s.evaluate().json).toEqual(['Set', 1]);
    expect((await s.evaluateAsync()).json).toEqual(['Set', 1]);
  });
});

// A comma-separated condition list after the `:` or `\mid` — `{k : k ∈ S, k > 1}`
// — used to parse as a literal set with the condition as a SECOND element
// (`Set(Colon(k, k ∈ S), k > 1)`), so the expression evaluated to itself. The
// parser now joins the conditions under `And` inside the `Condition` operand,
// the same shape the single-condition form produces.
describe('LaTeX set-builder with a comma-separated condition list', () => {
  const ce = freshEngine();

  test('\\{ k : k \\in S, k > 1 \\} parses to one Condition operand', () => {
    const s = ce.parse('\\{ k : k \\in \\{1, 2, 3\\}, k > 1 \\}');
    expect(s.json).toEqual([
      'Set',
      'k',
      [
        'Condition',
        ['And', ['Element', 'k', ['Set', 1, 2, 3]], ['Greater', 'k', 1]],
      ],
    ]);
    expect(s.evaluate().json).toEqual(['Set', 2, 3]);
  });

  test('the body may be an expression of the bound variable', () => {
    const s = ce.parse('\\{ 2k : k \\in \\{1, 2, 3\\}, k > 1 \\}');
    expect(s.evaluate().json).toEqual(['Set', 4, 6]);
  });

  test('every extra element is a further condition', () => {
    const s = ce.parse('\\{ k : k \\in \\{1, 2, 3\\}, k > 1, k < 3 \\}');
    expect(s.evaluate().json).toEqual(['Set', 2]);
  });

  test('\\mid takes the same condition list as the colon', () => {
    const s = ce.parse('\\{ k \\mid k \\in \\{1, 2, 3\\}, k > 1 \\}');
    expect(s.evaluate().json).toEqual(['Set', 2, 3]);
  });

  test('the domain may sit on the left of the colon', () => {
    const s = ce.parse('\\{ k \\in \\{1, 2, 3\\} : k > 1, k < 3 \\}');
    expect(s.json).toEqual([
      'Set',
      ['Element', 'k', ['Set', 1, 2, 3]],
      ['Condition', ['And', ['Greater', 'k', 1], ['Less', 'k', 3]]],
    ]);
    expect(s.evaluate().json).toEqual(['Set', 2]);
  });

  test('an unknown domain with two conditions stays a comprehension', () => {
    const s = ce.parse('\\{ x : x > 0, x < 5 \\}');
    expect(s.json).toEqual([
      'Set',
      'x',
      ['Condition', ['And', ['Greater', 'x', 0], ['Less', 'x', 5]]],
    ]);
    expect(s.count).toBeUndefined();
    // The Condition operand is preserved, not treated as a literal element
    expect(s.evaluate().operator).toBe('Set');
    expect(s.evaluate().nops).toBe(2);
  });

  test('a trailing comma adds no condition', () => {
    expect(ce.parse('\\{ k : k \\in \\{1, 2, 3\\}, \\}').json).toEqual(
      ce.parse('\\{ k : k \\in \\{1, 2, 3\\} \\}').json
    );
    expect(ce.parse('\\{ k : k \\in \\{1, 2, 3\\}, k > 1, \\}').json).toEqual(
      ce.parse('\\{ k : k \\in \\{1, 2, 3\\}, k > 1 \\}').json
    );
  });

  test('the serialized form parses back to the same expression', () => {
    for (const src of [
      '\\{ k : k \\in \\{1, 2, 3\\}, k > 1 \\}',
      '\\{ x : x > 0, x < 5 \\}',
      '\\{ k \\in \\{1, 2, 3\\} : k > 1, k < 3 \\}',
    ]) {
      const e = ce.parse(src);
      const back = ce.parse(e.toLatex({ materialization: false }));
      expect(back.isSame(e)).toBe(true);
    }
  });

  test('a compact piecewise with a comparison left side is unchanged', () => {
    expect(ce.parse('\\{ x < 0 : 1, x \\}').json).toEqual([
      'Which',
      ['Less', 'x', 0],
      1,
      'True',
      'x',
    ]);
  });
});

// Removing duplicates compares an element only with the kept elements that
// have its hash (CE-316). Before, each element was compared with every kept
// element: 900 distinct elements cost about 810 000 `isSame` calls.
describe('duplicate removal counts comparisons by hash bucket', () => {
  /** Run `f` and return how many `isSame` calls the expression classes got. */
  function countIsSame(ce: ComputeEngine, f: () => void): number {
    let calls = 0;
    const patched = new Set<object>();
    const restore: Array<() => void> = [];
    for (const sample of [ce.number(1), ce.number(2.5), ce.symbol('x')]) {
      let p = Object.getPrototypeOf(sample);
      while (p !== null && p !== Object.prototype) {
        const own = Object.getOwnPropertyDescriptor(p, 'isSame');
        if (own !== undefined && !patched.has(p)) {
          patched.add(p);
          const proto = p;
          const original = own.value;
          // Keep the method non-enumerable, as a class method is: an
          // enumerable `isSame` would be copied into operator definitions.
          Object.defineProperty(proto, 'isSame', {
            ...own,
            value: function (this: unknown, ...args: unknown[]) {
              calls += 1;
              return original.apply(this, args);
            },
          });
          restore.push(() => Object.defineProperty(proto, 'isSame', own));
        }
        p = Object.getPrototypeOf(p);
      }
    }
    try {
      f();
    } finally {
      restore.forEach((r) => r());
    }
    return calls;
  }

  test('a comprehension over 900 elements', () => {
    const ce = freshEngine();
    const s = ce.expr([
      'Set',
      ['Multiply', 'k', 'k'],
      ['Element', 'k', ['Range', 1, 900]],
    ]);
    let count: unknown;
    const calls = countIsSame(ce, () => {
      count = ce.expr(['Count', s]).evaluate().json;
    });
    expect(count).toBe(900);
    expect(calls).toBeLessThan(20000);
  });

  test('a symmetric difference of two sets of 600 elements', () => {
    const ce = freshEngine();
    const range = (from: number) =>
      Array.from({ length: 600 }, (_, i) => i + from);
    const d = ce.expr([
      'SymmetricDifference',
      ['Set', ...range(0)],
      ['Set', ...range(300)],
    ]);
    let result: ReturnType<typeof d.evaluate> | undefined;
    const calls = countIsSame(ce, () => {
      result = d.evaluate();
    });
    expect(result!.nops).toBe(600);
    expect(calls).toBeLessThan(20000);
  });
});

// Boxing replaces `i` and `e` by the value of a constant. The variable of a
// set-builder with one of these names is still a variable.
describe('CE-4705: a variable with the name of a constant', () => {
  const squares = (v: string) => [
    'Set',
    ['Power', v, 2],
    ['Element', v, ['Range', 1, 5]],
  ];

  test('the squares of `i`, written in LaTeX', () => {
    const ce = freshEngine();
    const s = ce.parse('\\{i^2 \\mid i \\in \\{1,2,3\\}\\}');
    expect(s.evaluate().json).toEqual(['Set', 1, 4, 9]);
  });

  test('the length of the set of the squares of `i`, in MathJSON', () => {
    const ce = freshEngine();
    const s = ce.box([
      'Length',
      ['Set', ['Power', 'i', 2], ['Element', 'i', ['Range', 1, 5]]],
    ]);
    expect(s.evaluate().json).toBe(5);
  });

  test.each(['x', 'i', 'e', 'Pi', 'ImaginaryUnit', 'Half'])(
    'the variable `%s`',
    async (v) => {
      const ce = freshEngine();
      const s = ce.expr(squares(v));
      expect(s.json).toEqual(squares(v));
      expect(s.freeVariables).toEqual([]);
      expect(s.isSame(ce.expr(squares(v)))).toBe(true);
      expect(s.evaluate().json).toEqual(['Set', 1, 4, 9, 16, 25]);
      expect((await s.evaluateAsync()).json).toEqual(['Set', 1, 4, 9, 16, 25]);
      expect(s.count).toBe(5);
      expect(s.contains(ce.number(4))).toBe(true);
      expect(s.contains(ce.number(5))).toBe(false);
    }
  );

  test.each(['x', 'i', 'e'])('the condition reads the variable `%s`', (v) => {
    const ce = freshEngine();
    const value = (latex: string) =>
      ce.parse(latex.replaceAll('V', v)).evaluate().json;
    expect(value('\\{V \\in \\{1,2,3\\} \\mid V > 1\\}')).toEqual([
      'Set',
      2,
      3,
    ]);
    expect(value('\\{V^2 \\mid V \\in \\{1,2,3,4\\}, V > 2\\}')).toEqual([
      'Set',
      9,
      16,
    ]);
    expect(value('3 \\in \\{V \\in \\N \\mid V > 1\\}')).toBe('True');
  });

  test('the domain and the expressions around the set read the constant', () => {
    const ce = freshEngine();
    const s = ce.parse('\\{i^2 \\mid i \\in \\{1, i\\}\\}');
    expect(s.evaluate().json).toEqual(['Set', -1, 1]);
    expect(ce.parse('i^2').evaluate().json).toBe(-1);
    // Without a condition, `i` is an element: the imaginary unit.
    expect(ce.expr(['Set', 'i', 2]).has('i')).toBe(false);
  });

  test.each(['x', 'i', 'e'])(
    'parentheses and a `Sequence` are read as for `x`: `%s`',
    (v) => {
      const ce = freshEngine();
      const value = (...ops: any[]) => ce.expr(['Set', ...ops]).evaluate().json;
      const square = ['Power', v, 2];
      const range = ['Range', 1, 3];
      const squares = ['Set', 1, 4, 9];
      const membership = ['Element', v, range];
      expect(value(square, ['Delimiter', membership])).toEqual(squares);
      expect(value(square, ['Delimiter', membership, "'(,)'"])).toEqual(
        squares
      );
      expect(value(square, ['Element', ['Delimiter', v], range])).toEqual(
        squares
      );
      expect(value(['Delimiter', square], membership)).toEqual(squares);
      expect(value(['Sequence', square, membership])).toEqual(squares);
      // Three elements, not a set-builder.
      expect(ce.expr(['Set', ['Sequence', v, 2], membership] as any).nops).toBe(
        3
      );
    }
  );

  test('a set that a function returns keeps its variable', () => {
    const ce = freshEngine();
    ce.assign(
      'f',
      ce.expr([
        'Function',
        ['Set', ['Multiply', 't', 'i'], ['Element', 'i', ['Range', 1, 'q']]],
        't',
      ])
    );
    const s = ce.expr(['f', 7]).evaluate();
    expect(s.freeVariables).toEqual(['q']);
    expect(s.subs({ q: 2 }).evaluate().json).toEqual(['Set', 7, 14]);
    ce.assign('q', 3);
    expect(s.evaluate().json).toEqual(['Set', 7, 14, 21]);
  });

  test('an enclosing sum with the same index', () => {
    const ce = freshEngine();
    const body = [
      'Length',
      ['Set', ['Add', 'i', 1], ['Element', 'i', ['Range', 1, 'i']]],
    ];
    const s = ce.expr(['Sum', body, ['Limits', 'i', 1, 4]] as any);
    expect(s.evaluate().json).toBe(10);
  });
});
