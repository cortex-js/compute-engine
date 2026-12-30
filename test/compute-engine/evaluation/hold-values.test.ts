import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

/**
 * `HoldValues` is a binder: it shields the assigned free symbols of its body
 * (all of them, or a listed subset), making them pure symbols — their declared
 * type and in-scope assumptions apply, their assigned value does NOT — then
 * evaluates the body. See §F of
 * `docs/SCOPING-MODEL.md`.
 *
 * Every behavior is pinned on BOTH the `ce.box(['HoldValues', …])` route AND
 * the `ce.parse('\\operatorname{HoldValues}(…)')` route, because a lazy
 * operator with no `canonical`-side value substitution is inert on the
 * box/parse routes unless its evaluate handler canonicalizes each held operand.
 */

describe('HoldValues — all-symbols form', () => {
  test('Together shielded (box route)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('a', 3);
    const r = ce
      .box([
        'HoldValues',
        [
          'Together',
          ['Add', ['Divide', 1, 'x'], ['Divide', 'a', ['Power', 'x', 2]]],
        ],
      ])
      .evaluate();
    expect(r.isSame(ce.parse('\\frac{a+x}{x^2}'))).toBe(true);
  });

  test('Together shielded (parse route)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('a', 3);
    const r = ce
      .parse(
        '\\operatorname{HoldValues}(\\operatorname{Together}(\\frac{1}{x}+\\frac{a}{x^2}))'
      )
      .evaluate();
    expect(r.isSame(ce.parse('\\frac{a+x}{x^2}'))).toBe(true);
  });

  test('without the wrapper the values substitute (box route)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('a', 3);
    const r = ce
      .box([
        'Together',
        ['Add', ['Divide', 1, 'x'], ['Divide', 'a', ['Power', 'x', 2]]],
      ])
      .evaluate();
    expect(r.isSame(ce.parse('\\frac{8}{25}'))).toBe(true);
  });

  test('Simplify(Abs(w)) shielded stays symbolic (box route)', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    const r = ce.box(['HoldValues', ['Simplify', ['Abs', 'w']]]).evaluate();
    expect(r.isSame(ce.parse('|w|'))).toBe(true);
  });

  test('Simplify(Abs(w)) shielded stays symbolic (parse route)', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    const r = ce
      .parse('\\operatorname{HoldValues}(\\operatorname{Simplify}(|w|))')
      .evaluate();
    expect(r.isSame(ce.parse('|w|'))).toBe(true);
  });

  test('without the wrapper Simplify(Abs(w)) folds to the value (box route)', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    const r = ce.box(['Simplify', ['Abs', 'w']]).evaluate();
    expect(r.isSame(5)).toBe(true);
  });

  test('pass-through with no assigned symbols (box route)', () => {
    const ce = new ComputeEngine();
    const r = ce.box(['HoldValues', ['Add', 1, 2]]).evaluate();
    expect(r.isSame(3)).toBe(true);
  });

  test('pass-through with no assigned symbols (parse route)', () => {
    const ce = new ComputeEngine();
    const r = ce.parse('\\operatorname{HoldValues}(1+2)').evaluate();
    expect(r.isSame(3)).toBe(true);
  });
});

describe('HoldValues — subset form', () => {
  test('shield only [a]; x still resolves (box route)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('a', 3);
    const r = ce
      .box(['HoldValues', ['Add', ['Power', 'x', 2], 'a'], ['List', 'a']])
      .evaluate();
    // x -> 5 folds to 25; a is shielded and stays symbolic.
    expect(r.isSame(ce.parse('25 + a'))).toBe(true);
  });

  test('shield only [a]; x still resolves (parse route)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('a', 3);
    const r = ce
      .parse('\\operatorname{HoldValues}(x^2+a, \\lbrack a\\rbrack)')
      .evaluate();
    expect(r.isSame(ce.parse('25 + a'))).toBe(true);
  });

  test('single-symbol spec shields that symbol (box route)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('a', 3);
    // Shield x; a -> 3 resolves.
    const r = ce
      .box(['HoldValues', ['Add', ['Power', 'x', 2], 'a'], 'x'])
      .evaluate();
    expect(r.isSame(ce.parse('x^2 + 3'))).toBe(true);
  });
});

describe('HoldValues — assumptions survive the shield', () => {
  test('assume(w>0) with w:=5 → w (box route)', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('w > 0'));
    ce.assign('w', 5);
    const r = ce.box(['HoldValues', ['Simplify', ['Abs', 'w']]]).evaluate();
    expect(r.isSame(ce.symbol('w'))).toBe(true);
  });

  test('assume(w>0) with w:=5 → w (parse route)', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('w > 0'));
    ce.assign('w', 5);
    const r = ce
      .parse('\\operatorname{HoldValues}(\\operatorname{Simplify}(|w|))')
      .evaluate();
    expect(r.isSame(ce.symbol('w'))).toBe(true);
  });
});

describe('HoldValues — globals intact and nesting', () => {
  test('global value still evaluates afterwards (box route)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.box(['HoldValues', ['Add', ['Power', 'x', 2], 1]]).evaluate();
    expect(ce.symbol('x').evaluate().isSame(5)).toBe(true);
  });

  test('global value still evaluates afterwards (parse route)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.parse('\\operatorname{HoldValues}(x^2+1)').evaluate();
    expect(ce.symbol('x').evaluate().isSame(5)).toBe(true);
  });

  test('nested HoldValues stays value-blind (box route)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('a', 3);
    const r = ce
      .box(['HoldValues', ['HoldValues', ['Add', ['Power', 'x', 2], 'a']]])
      .evaluate();
    expect(r.isSame(ce.parse('x^2 + a'))).toBe(true);
  });

  test('nested HoldValues stays value-blind (parse route)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('a', 3);
    const r = ce
      .parse('\\operatorname{HoldValues}(\\operatorname{HoldValues}(x^2+a))')
      .evaluate();
    expect(r.isSame(ce.parse('x^2 + a'))).toBe(true);
  });
});

describe('HoldValues — interaction with the evaluate-first Simplify operator', () => {
  // The `Simplify` operator evaluates its argument first; inside a
  // `HoldValues`, the shielded symbol has no value, so the evaluation leaves
  // it symbolic and the simplification rules act on the symbolic form.
  test('Simplify(x^2 + x) shielded (box route)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const shielded = ce
      .box(['HoldValues', ['Simplify', ['Add', ['Power', 'x', 2], 'x']]])
      .evaluate();
    expect(shielded.isSame(ce.parse('x^2 + x'))).toBe(true);
    // Contrast: the bare Simplify operator substitutes the value.
    const bare = ce
      .box(['Simplify', ['Add', ['Power', 'x', 2], 'x']])
      .evaluate();
    expect(bare.isSame(30)).toBe(true);
  });

  test('Simplify(x^2 + x) shielded (parse route)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const shielded = ce
      .parse('\\operatorname{HoldValues}(\\operatorname{Simplify}(x^2+x))')
      .evaluate();
    expect(shielded.isSame(ce.parse('x^2 + x'))).toBe(true);
    const bare = ce.parse('\\operatorname{Simplify}(x^2+x)').evaluate();
    expect(bare.isSame(30)).toBe(true);
  });
});

describe('HoldValues — .N() route leaves shielded symbols symbolic', () => {
  test('N() of a shielded Together stays symbolic (box route)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('a', 3);
    const r = ce
      .box([
        'HoldValues',
        [
          'Together',
          ['Add', ['Divide', 1, 'x'], ['Divide', 'a', ['Power', 'x', 2]]],
        ],
      ])
      .N();
    expect(r.isSame(ce.parse('\\frac{a+x}{x^2}'))).toBe(true);
  });
});

describe('A raw Function with no body inside Hold', () => {
  it('does not throw when its type is read or when it is evaluated', () => {
    const ce = new ComputeEngine();
    const h = ce.box(['Hold', ['Function']] as any);
    expect(() => h.type).not.toThrow();
    expect(() => h.evaluate()).not.toThrow();
  });
});

// The elements of a lazy collection are computed when they are read, which is
// after the values are visible again.
describe('CE-4595: HoldValues of a lazy list', () => {
  const value = (source: string): string =>
    executeEpsil(new ComputeEngine(), source).value!.toString();

  test('a comprehension gives the same list as the written list', () => {
    expect(
      value(
        'let x = 5\n(HoldValues([x * k for k in 1..2]), HoldValues([x, 2x]))'
      )
    ).toBe('([x,2x], [x,2x])');
  });

  test('a call that returns a comprehension', () => {
    expect(
      value(
        'let x = 5\nfunction l(u) { [u * k for k in 1..2] }\nHoldValues(l(x))'
      )
    ).toBe('[x,2x]');
  });

  test.each([
    ['HoldValues(map(k => k*x, [1, 2]))', '[x,2x]'],
    ['HoldValues(map(k => k*x, Set(1, 2)))', 'Set(x, 2x)'],
    ['HoldValues(reverse([x * k for k in 1..2]))', '[2x,x]'],
    [
      'HoldValues([[x * k * j for k in 1..2] for j in 1..2])',
      '[[x,2x],[2x,4x]]',
    ],
    ['HoldValues([x * k + y for k in 1..2], [y])', '[y + 5,y + 10]'],
    ['HoldValues([x * k for k in 1..2], y)', '[5,10]'],
    // The condition is not decided while the value of `x` is hidden, so the
    // comprehension stays unevaluated. Its elements are read when `x` has its
    // value again.
    ['HoldValues([k for k in 1..9 if k > x])', '[6,7,8,9]'],
    [
      '[k for k in 1..9 if k > z]',
      'Comprehension(k, Element(k, 1..9, z < k))',
    ],
  ])('%s', (body, expected) => {
    expect(value(`let x = 5\nlet y = 2\n${body}`)).toBe(expected);
  });

  test('a parameter and a local variable, as in the written list', () => {
    const l = 'function l(u) { [u * k for k in 1..2] }\nlet x = 5\n';
    for (const list of ['[v, 2v]', '[v * k for k in 1..2]', 'l(v)']) {
      expect(
        value(`${l}function m(v) { HoldValues(${list}) }\n(m(x), m(3), m(z))`)
      ).toBe('([5,10], [3,6], [z,2z])');
      expect(
        value(`${l}function g(c) { let v = c; HoldValues(${list}) }\ng(3)`)
      ).toBe('[v,2v]');
    }
  });

  test('box route, evaluate() and N()', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'HoldValues',
      [
        'Map',
        ['Function', ['Divide', ['Multiply', 'x', 'k'], 4], 'k'],
        ['Range', 1, 2],
      ],
    ]);
    expect(e.evaluate().toString()).toBe('[1/4 * x,1/2 * x]');
    expect(e.N().toString()).toBe('[0.25 * x,0.5 * x]');
    // The value of `x` is visible again.
    expect(e.evaluate().evaluate().toString()).toBe('[5/4,5/2]');
  });

  test('parse route', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.parse(
      '\\operatorname{HoldValues}(\\operatorname{Map}(k\\mapsto kx, \\lbrack1,2\\rbrack))'
    );
    expect(e.evaluate().toString()).toBe('[x,2x]');
    expect(ce.symbol('x').evaluate().toString()).toBe('5');
  });

  // A collection that is not listed gives the answers of a read that sees the
  // values, not those computed while the values were hidden.
  test.each([
    ['HoldValues(takeWhile([1, 7, 9], k => k < x))', '[1]'],
    ['HoldValues(dropWhile([1, 7, 9], k => k < x))', '[7,9]'],
    ['count(HoldValues(takeWhile([1, 7, 9], k => k < x)))', '1'],
    ['HoldValues(map(k => 2k, takeWhile([1, 7, 9], k => k < x)))', '[2]'],
  ])('not listed: %s', (body, expected) => {
    expect(value(`let x = 5\n${body}`)).toBe(expected);
  });

  test('a function called while a value is hidden, and called again after', () => {
    expect(
      value(
        'let x = 5\nfunction f(k) { k < x }\nlet a = HoldValues(f(1), x)\n(a, HoldValues(f(1), x), f(1), HoldValues(f(1), x))'
      )
    ).toBe('(True, 1 < x, True, 1 < x)');
  });

  test('a list whose rows do not all fit is not listed in part', () => {
    const grid = (n: number) => {
      const ce = new ComputeEngine();
      ce.maxCollectionSize = 10;
      return executeEpsil(
        ce,
        `let x = 5\nHoldValues([[x * j * k for k in 1..${n}] for j in 1..${n}])[1]`
      ).value!.toString();
    };
    expect(grid(2)).toBe('[x,2x]');
    expect(grid(4)).toBe('[5,10,15,20]');
  });

  test('a list whose elements have an effect is computed once', () => {
    let calls = 0;
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.declare('tick', {
      signature: '(number) -> number',
      pure: false,
      evaluate: (ops) => {
        calls += 1;
        return ops[0];
      },
    });
    const { value: v } = executeEpsil(
      ce,
      'HoldValues([(x * tick(k), 1..x) for k in 1..2])'
    );
    expect(v!.toString()).toBe('[(x, 1..x),(2x, 1..x)]');
    expect(calls).toBe(2);

    // The effect is in the stored value of a variable.
    ce.assign('r', ce.box(['tick', 1]));
    calls = 0;
    const stored = ce
      .box([
        'HoldValues',
        [
          'Map',
          [
            'Function',
            ['Tuple', ['Add', 'r', 'k', 'x'], ['Range', 1, 'x']],
            'k',
          ],
          ['List', 1, 2],
        ],
        'x',
      ])
      .evaluate();
    const callsBefore = calls;
    expect(callsBefore).toBeGreaterThan(0);
    expect([...stored.each()].length).toBe(2);
    expect(calls).toBe(callsBefore);
  });

  test('a range between constants does not prevent the listing', () => {
    expect(value('let x = 5\nHoldValues([(x * k, 1..pi) for k in 1..2])')).toBe(
      '[(x, 1..pi),(2x, 1..pi)]'
    );
  });

  test('an endless collection stays lazy', () => {
    const { value: v } = executeEpsil(
      new ComputeEngine(),
      'let x = 5\nHoldValues([x * k for k in 1..oo])'
    );
    expect(v!.isLazyCollection).toBe(true);
  });
});
