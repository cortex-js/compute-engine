/**
 * CE-1703: a function literal applied in place maps a list at a parameter
 * declared `broadcastable<real>`, as the call of a name that holds the
 * literal does. The untyped parameter `k` binds its list whole.
 * The check of the arguments read the signature in which a bare parameter is
 * relaxed to `any`, so it did not see a mapped slot, and it checked the whole
 * list against the declared type.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

const lit = [
  'Function',
  ['Add', 'k', 'x'],
  'k',
  ['Typed', 'x', "'broadcastable<real>'"],
];

describe('a list at a declared scalar parameter of a literal', () => {
  const ce = new ComputeEngine();
  const run = (expr: unknown) =>
    JSON.stringify(ce.box(expr as never).evaluate().json);

  test('the witness: Apply of the literal maps as the named call does', () => {
    ce.assign('kx', lit as never);
    expect(run(['kx', ['List', 1, 2], ['List', 10, 20]])).toBe(
      '["List",["List",11,12],["List",21,22]]'
    );
    expect(run(['Apply', lit, ['List', 1, 2], ['List', 10, 20]])).toBe(
      '["List",["List",11,12],["List",21,22]]'
    );
    expect(run(['Apply', lit, 1, ['List', 10, 20]])).toBe('["List",11,21]');
  });

  test('a name declared `function` that holds the literal maps too', () => {
    ce.declare('kf', 'function');
    ce.assign('kf', lit as never);
    expect(run(['kf', ['List', 1, 2], ['List', 10, 20]])).toBe(
      '["List",["List",11,12],["List",21,22]]'
    );
    expect(run(['kf', 1, ['List', 10, 20]])).toBe('["List",11,21]');
  });

  test('a sibling that binds whole is not part of the map', () => {
    const three = [
      'Function',
      ['Add', ['Length', 'L'], 'k', 'x'],
      'L',
      'k',
      ['Typed', 'x', "'broadcastable<real>'"],
    ];
    expect(
      run(['Apply', three, ['List', 1, 2, 6], ['List', 1, 2], ['List', 10, 20]])
    ).toBe('["List",["List",14,15],["List",24,25]]');
  });

  test('beside a parameter typed by its use as a tuple, the list is refused', () => {
    // `p` binds whole (`tuple<number>`, from `p[1]`), and the application
    // of the literal does not map at `x` (CE-1928): the call is refused
    // when it is boxed, as its value is an error.
    const D = [
      'Function',
      ['Add', ['At', 'p', 1], 'x'],
      'p',
      ['Typed', 'x', "'real'"],
    ];
    const call = ce.box([
      'Apply',
      D,
      ['List', 1, 2],
      ['List', 10, 20],
    ] as never);
    expect(call.isValid).toBe(false);
    expect(JSON.stringify(call.evaluate().json)).toContain(
      "'incompatible-type'"
    );
  });

  test('a partial application is one function; the full call maps', () => {
    const three = [
      'Function',
      ['Add', 'k', 'x', 'y'],
      'k',
      ['Typed', 'x', "'broadcastable<real>'"],
      'y',
    ];
    const call = ce.box([
      'Apply',
      three,
      ['List', 1, 2],
      ['List', 10, 20],
    ] as never);
    expect(call.isValid).toBe(true);
    expect((call.evaluate().json as unknown[])[0]).toBe('Function');
    // `k` binds whole, `x` maps when the last argument arrives.
    const want = ['List', ['List', 16, 17], ['List', 26, 27]];
    expect(ce.box(['Apply', call.json, 5] as never).evaluate().json).toEqual(
      want
    );
    expect(
      ce
        .box(['Apply', three, ['List', 1, 2], ['List', 10, 20], 5] as never)
        .evaluate().json
    ).toEqual(want);
  });

  test('a value that does not fit is still refused', () => {
    expect(run(['Apply', lit, 1, "'abc'"])).toContain("'incompatible-type'");
    // Each element is checked: the string element is the error, the other
    // element is mapped.
    const mixed = run(['Apply', lit, 1, ['List', "'abc'", 2]]);
    expect(mixed).toMatch(/^\["List",\["Error",/);
    expect(mixed).toMatch(/,3\]$/);
    // A list at a parameter declared as a list is not mapped.
    const whole = [
      'Function',
      ['Add', 'k', 'x'],
      ['Typed', 'k', "'list<real>'"],
      ['Typed', 'x', "'real'"],
    ];
    expect(run(['Apply', whole, ['List', 1, 2], ['List', 1, 2]])).toContain(
      "'incompatible-type'"
    );
  });
});

describe('the Epsil static check of the same calls', () => {
  const check = (source: string) => {
    const r = executeEpsil(new ComputeEngine(), source);
    return {
      codes: r.diagnostics.map((d) => d.code),
      value: r.value?.toString(),
    };
  };

  test('a literal applied in place gives no diagnostic', () => {
    expect(
      check('((k, x: broadcastable<real>) => k + x)([1, 2], [10, 20])')
    ).toEqual({
      codes: [],
      value: '[[11,12],[21,22]]',
    });
    expect(
      check('((k, x: broadcastable<real>) => k + x)(1, "a")').codes
    ).toEqual(['incompatible-type']);
  });

  test('a `let` that holds the literal gives no diagnostic', () => {
    expect(
      check(
        'let kx = (k, x: broadcastable<real>) => k + x\nkx([1, 2], [10, 20])'
      )
    ).toEqual({ codes: [], value: '[[11,12],[21,22]]' });
    expect(
      check('let kx = (k, x: broadcastable<real>) => k + x\nkx(1, [10, 20])')
    ).toEqual({ codes: [], value: '[11,21]' });
  });

  test('CE-1929: a `let` beside a parameter that binds whole maps the list only at `broadcastable<T>`', () => {
    // `p` has no declared type and binds whole. `x` maps where it is
    // declared `broadcastable<real>`, and refuses a list where it is
    // declared `real`.
    expect(
      check(
        'let f = (p, x: broadcastable<real>) => p[1] + x\nf([1, 2], [10, 20])'
      )
    ).toEqual({ codes: [], value: '[11,21]' });
    expect(
      check('let f = (p, x: real) => p[1] + x\nf([1, 2], [10, 20])').codes
    ).toEqual(['incompatible-type']);
    expect(
      check('let f = (p, x: real) => p[1] + x\nf([1, 2], "a")').codes
    ).toEqual(['incompatible-type']);
    expect(
      check('let f = (L: list<real>, x: real) => L[1] + x\nf([1, 2], [10, 20])')
        .codes
    ).toEqual(['incompatible-type']);
  });
});
