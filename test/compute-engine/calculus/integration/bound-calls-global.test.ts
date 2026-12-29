import { ComputeEngine } from '../../../../src/compute-engine.js';

// CE-3657. A bound is a value computation (`docs/SCOPING-MODEL.md`): a
// function that a bound calls reads its free names in its own scope, also
// when such a name is the name of an integration variable. With `x := 5` and
// `g := t ↦ x`, `g(0)` is `5` in every bound.

const numbers = (e: { N(): { json: unknown } }) =>
  JSON.parse(
    JSON.stringify(e.N().json, (_, v) =>
      Array.isArray(v) && v[0] === 'Measurement'
        ? Number(typeof v[1] === 'object' ? v[1].num : v[1])
        : v
    )
  );

function engine() {
  const ce = new ComputeEngine();
  ce.assign('x', 5);
  ce.assign('g', ce.box(['Function', 'x', 't']));
  return ce;
}

describe('A bound that calls a function which reads a global variable', () => {
  test('the first witness of CE-3657, as written', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, ['g', 0]],
    ]);
    expect(e.evaluate().toString()).toBe('[5,10]');
    const [a, b] = numbers(e).slice(1);
    expect(a).toBeCloseTo(5, 12);
    expect(b).toBeCloseTo(10, 12);
  });

  test('the second witness of CE-3657, as written', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, ['Add', 'x', ['g', 0]]],
    ]);
    expect(e.evaluate().toString()).toBe('[11/2,12]');
    const [a, b] = numbers(e).slice(1);
    expect(a).toBeCloseTo(5.5, 12);
    expect(b).toBeCloseTo(12, 12);
  });

  test('an outer limit that names no variable', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, ['Add', 'x', ['g', 0]]],
    ]);
    expect(e.evaluate().toString()).toBe('[11/2,12]');
    const [a, b] = numbers(e).slice(1);
    expect(a).toBeCloseTo(5.5, 12);
    expect(b).toBeCloseTo(12, 12);
  });

  test('a scalar bound, in a new engine', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, 1],
      ['Limits', 'y', 0, ['g', 0]],
    ]);
    expect(e.evaluate().toString()).toBe('5');
    expect(numbers(e)).toBeCloseTo(5, 12);
  });

  test('a bound that reads the outer variable', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, 1],
      ['Limits', 'y', 0, ['Add', 'x', ['g', 0]]],
    ]);
    expect(e.evaluate().toString()).toBe('11/2');
    expect(numbers(e)).toBeCloseTo(5.5, 12);
  });

  // A function that the integrand calls reads the global in the same way.
  test('a call in the integrand', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', ['g', 0], 'x'],
      ['Limits', 'x', 0, 1],
    ]);
    expect(e.evaluate().toString()).toBe('5');
  });

  // The index of a `Sum` in a bound is bound there: the call `g(k)` is
  // evaluated with the sum, not alone.
  test('a call under a binder of the bound', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, 1],
      [
        'Limits',
        'y',
        0,
        ['Sum', ['Add', 'k', ['g', 'k']], ['Limits', 'k', 1, 2]],
      ],
    ]);
    expect(e.evaluate().toString()).toBe('13');
  });

  // A branch of an `If` is evaluated only when the condition selects it.
  test('a call in a branch that the condition does not select', () => {
    const ce = engine();
    let calls = 0;
    ce.declare('c', {
      signature: '() -> number',
      evaluate: () => {
        calls += 1;
        return ce.One;
      },
    });
    ce.assign('f', ce.box(['Function', ['Add', 'x', ['c']], 't']));
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, 1],
      ['Limits', 'y', 0, ['If', ['GreaterEqual', 'x', 0], 1, ['f', 0]]],
    ]);
    expect(e.evaluate().toString()).toBe('1');
    expect(calls).toBe(0);
  });
});

// CE-3917. The argument of the call is the outer integration variable, and
// the body of the function reads the global of the same name.
describe('A bound that calls a function on the outer variable', () => {
  function engineWithH() {
    const ce = engine();
    ce.assign('h', ce.box(['Function', ['Add', 'x', 't'], 't']));
    return ce;
  }
  type Json = Parameters<ComputeEngine['box']>[0];
  const area = (
    ce: ComputeEngine,
    bound: Json,
    outer: Json = ['Limits', 'x', 0, 1]
  ) =>
    ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      outer,
      ['Limits', 'y', 0, bound],
    ] as Json);

  test('the first witness of CE-3917, as written', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('h', ce.box(['Function', ['Add', 'x', 't'], 't']));
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, 1],
      ['Limits', 'y', 0, ['h', 'x']],
    ]);
    expect(e.evaluate().toString()).toBe('11/2');
    expect(numbers(e)).toBeCloseTo(5.5, 12);
    // The bound is computed at each evaluation, and no symbol is left behind.
    ce.assign('x', 7);
    expect(e.evaluate().toString()).toBe('15/2');
    expect(ce.lookupDefinition('x_1')).toBeUndefined();
  });

  test('the second witness of CE-3917, a sum in the bound', () => {
    const ce = engineWithH();
    const e = area(ce, [
      'Sum',
      ['Add', 'x', ['h', 'k']],
      ['Limits', 'k', 1, 2],
    ]);
    expect(e.evaluate().toString()).toBe('14');
    expect(numbers(e)).toBeCloseTo(14, 12);
  });

  test('evaluateAsync() gives the same value', async () => {
    const e = area(engineWithH(), ['h', 'x']);
    expect((await e.evaluateAsync()).toString()).toBe('11/2');
  });

  test.each<[string, Json, string]>([
    ['a product with the variable', ['Multiply', 'x', ['h', 'x']], '17/6'],
    ['a power of the call', ['Power', ['h', 'x'], 2], '91/3'],
    ['a call of a call', ['h', ['h', 'x']], '21/2'],
    ['a call that drops its argument', ['g', 'x'], '5'],
    [
      'a branch that the variable selects',
      ['If', ['Greater', 'x', ['Rational', 1, 2]], ['h', 'x'], 1],
      '27/8',
    ],
  ])('%s', (_, bound, expected) => {
    const e = area(engineWithH(), bound);
    expect(e.evaluate().toString()).toBe(expected);
    const [n, d = 1] = expected.split('/').map(Number);
    expect(numbers(e)).toBeCloseTo(n / d, 10);
  });

  test('an outer limit that names no variable', () => {
    const e = area(engineWithH(), ['h', 'x'], ['Limits', 'Nothing', 0, 1]);
    expect(e.evaluate().toString()).toBe('11/2');
    expect(numbers(e)).toBeCloseTo(5.5, 12);
  });

  test('a branch in the body of the function', () => {
    const ce = engineWithH();
    const condition = ['Greater', 't', ['Rational', 1, 2]];
    ce.assign(
      'f',
      ce.box(['Function', ['If', condition, ['Add', 'x', 't'], 1], 't'] as Json)
    );
    const e = area(ce, ['f', 'x']);
    expect(e.evaluate().toString()).toBe('27/8');
    expect(numbers(e)).toBeCloseTo(27 / 8, 10);
  });

  test('a branch that calls a function with several statements', () => {
    const ce = engineWithH();
    ce.assign(
      'f',
      ce.box([
        'Function',
        [
          'Block',
          ['Declare', 'b'],
          ['Assign', 'b', ['Add', 'x', 't']],
          ['Multiply', 'b', 2],
        ],
        't',
      ])
    );
    const condition = ['Greater', 'x', ['Rational', 1, 2]];
    const e = area(ce, ['If', condition, ['f', 'x'], 1] as Json);
    expect(e.evaluate().toString()).toBe('25/4');
    expect(numbers(e)).toBeCloseTo(25 / 4, 10);
  });

  /** An engine where the globals `x` and `y` have no value. */
  function engineWithNoValue() {
    const ce = new ComputeEngine();
    const define = (name: string, body: Json) =>
      ce.assign(name, ce.box(['Function', body, 't'] as Json));
    define('g', 'x');
    define('h', ['Add', 'x', 't']);
    define('k', ['Add', 'y', 't']);
    define('m', ['Add', 'x', 'y', 't']);
    define('f', [
      'If',
      ['Greater', 't', ['Rational', 1, 2]],
      ['Add', 'x', 't'],
      1,
    ]);
    return ce;
  }

  // When the global `x` has no value, the `x` that a call leaves in the bound is
  // the variable of the outer integral: `h(x)` is `2x`.
  test.each<[string, Json, string]>([
    ['the variable and a parameter', ['h', 'x'], '1'],
    ['a call that drops its argument', ['g', 0], '1/2'],
    ['the variable and a call', ['Add', 'x', ['g', 0]], '1'],
    [
      'the variable of this limit and a call',
      ['Add', 'y', ['g', 0]],
      'y + 1/2',
    ],
    ['a sum', ['Sum', ['h', 'k'], ['Limits', 'k', 1, 2]], '4'],
    ['a branch in the body', ['f', 'x'], '5/4'],
  ])('no value for the global (CE-4139): %s', async (_, bound, expected) => {
    const e = area(engineWithNoValue(), bound);
    expect(e.evaluate().toString()).toBe(expected);
    expect((await e.evaluateAsync()).toString()).toBe(expected);
  });

  test('a global that gets a value later', () => {
    const ce = engineWithNoValue();
    const e = area(ce, ['h', 'x']);
    expect(e.evaluate().toString()).toBe('1');
    ce.assign('x', 5);
    expect(e.evaluate().toString()).toBe('11/2');
  });

  test('the outermost of three variables (CE-4139)', () => {
    const e = engineWithNoValue().box([
      'Integrate',
      ['Function', 1, 'x', 'y', 'z'],
      ['Limits', 'x', 0, 1],
      ['Limits', 'y', 0, 1],
      ['Limits', 'z', 0, ['h', 'y']],
    ]);
    expect(e.evaluate().toString()).toBe('1');
  });

  // The value of the bound is put in after the integral over `x` is computed:
  // the global is not taken for a variable of this limit or of an inner one.
  test('a global named as the variable of this limit or of an inner one', () => {
    const ce = engineWithNoValue();
    const own = ce.box([
      'Integrate',
      ['Function', 'x', 'x'],
      ['Limits', 'x', 0, ['g', 0]],
    ]);
    expect(own.evaluate().toString()).toBe('1/2 * x^2');
    const inner = ce.box([
      'Integrate',
      ['Function', ['Multiply', 'x', 'y'], 'x', 'y'],
      ['Limits', 'x', 0, ['k', 0]],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(inner.evaluate().toString()).toBe('1/8 * y^4');
    expect(area(ce, ['k', 'x']).evaluate().toString()).toBe('y + 1/2');
  });

  // With no closed form, the integral keeps the call, which reads the global
  // when it has a value.
  test.each(['g', 'h'])('a bound %s(1) of an integral over x^x', (f) => {
    const ce = engineWithNoValue();
    const value = ce
      .box([
        'Integrate',
        ['Function', ['Power', 'x', 'x'], 'x'],
        ['Limits', 'x', 0, [f, 1]],
      ])
      .evaluate();
    ce.assign('x', f === 'g' ? 2 : 1);
    expect(numbers(value)).toBeCloseTo(2.8338767, 6);
  });

  // `m(x)` is `5 + y + x`, where only the last `x` is the variable.
  test('a global with a value and one with no value (CE-4139)', () => {
    const ce = engineWithNoValue();
    ce.assign('x', 5);
    expect(area(ce, ['m', 'x']).evaluate().toString()).toBe('y + 11/2');
    // The bound of the outer limit, whose variable is `x`.
    const outer = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, ['m', 0]],
      ['Limits', 'y', 0, 1],
    ]);
    expect(outer.evaluate().toString()).toBe('y + 5');
  });

  // `a` holds `x`, so `k(a)` is `5 + x`.
  test('a formula that an argument holds (CE-4139)', () => {
    const ce = engineWithNoValue();
    ce.assign('a', ce.symbol('x'));
    ce.assign('y', 5);
    expect(area(ce, ['k', 'a']).evaluate().toString()).toBe('11/2');
  });

  test('a bound with an effect runs once (CE-4139)', async () => {
    const ce = engineWithNoValue();
    let calls = 0;
    ce.declare('c', {
      signature: '() -> number',
      effects: 'any',
      evaluate: () => {
        calls += 1;
        return ce.One;
      },
    });
    const e = area(ce, ['Add', ['h', 'x'], ['c']]);
    expect(e.evaluate().toString()).toBe('2');
    expect(calls).toBe(1);
    expect(numbers(e)).toBeCloseTo(2, 10);
    expect(calls).toBe(2);
    expect((await e.evaluateAsync()).toString()).toBe('2');
    expect(calls).toBe(3);
  });

  // The index of the sum in the body has the name of the variable:
  // `g(x) + f(x)` is `5 + Σ_{j=1}^{3} x·j^n`.
  test('a function whose sum has an index named as the variable', () => {
    const ce = engineWithH();
    const term = ['Multiply', 't', ['Power', 'x', 'n']];
    ce.assign(
      'f',
      ce.box(['Function', ['Sum', term, ['Limits', 'x', 1, 3]], 't'] as Json)
    );
    const value = area(ce, ['Add', ['g', 'x'], ['f', 'x']]).evaluate();
    expect(value.subs({ n: 1 }).N().re).toBeCloseTo(8, 12);
    expect(value.subs({ n: 2 }).N().re).toBeCloseTo(12, 12);
  });

  test('a symbol of the user with the name x_1', () => {
    const ce = engineWithH();
    ce.assign('x_1', 100);
    const e = area(ce, ['Add', ['h', 'x'], 'x_1']);
    expect(e.evaluate().toString()).toBe('211/2');
  });

  // Each random value is in [0, 1), so the integral of `h(x) + Random()` is
  // in [5.5, 6.5), and that of `x + Random()` is in [0.5, 1.5).
  test('a bound with an effect, with an outer variable that is not named', () => {
    const ce = engineWithH();
    const outer: Json = ['Limits', 'Nothing', 0, 1];
    const a = area(ce, ['Add', ['h', 'x'], ['Random']], outer).evaluate().re;
    expect(a).toBeGreaterThanOrEqual(5.5);
    expect(a).toBeLessThan(6.5);
    const b = area(ce, ['Add', 'x', ['Random']], outer).evaluate().re;
    expect(b).toBeGreaterThanOrEqual(0.5);
    expect(b).toBeLessThan(1.5);
  });

  // The sum binds its index, also when it has the name of a variable of the
  // integral: `h(1) + h(2)` is `6 + 7`.
  test.each(['x', 'y'])('a sum in the bound with the index %s', (index) => {
    const ce = engineWithH();
    const e = area(ce, ['Sum', ['h', index], ['Limits', index, 1, 2]]);
    expect(e.evaluate().toString()).toBe('13');
    expect(numbers(e)).toBeCloseTo(13, 12);
  });

  test('an effect in the bound sees the variable by its name', () => {
    const ce = engineWithH();
    const seen: string[] = [];
    ce.declare('show', {
      signature: '(number) -> number',
      effects: 'any',
      lazy: true,
      evaluate: (ops) => {
        seen.push(ops[0].toString());
        return ce.One;
      },
    });
    area(ce, ['show', 'x']).evaluate();
    expect(seen).toEqual(['x']);
  });

  test('an evaluation of the bound that throws leaves no scope', () => {
    const ce = engineWithH();
    ce.declare('fail', {
      signature: '(number) -> number',
      evaluate: () => {
        throw new Error('stop');
      },
    });
    ce.assign('f', ce.box(['Function', ['Add', 'x', ['fail', 't']], 't']));
    const depth = ce.contextStack.length;
    expect(() => area(ce, ['f', 'x']).evaluate()).toThrow('stop');
    expect(ce.contextStack.length).toBe(depth);
    expect(area(ce, ['h', 'x']).evaluate().toString()).toBe('11/2');
  });
});
