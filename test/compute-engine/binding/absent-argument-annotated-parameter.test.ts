import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';
import {
  executeEpsil,
  parseEpsil,
  resolveLibraryNames,
} from '../../../src/epsil';

/** A `first(filter(…))` that finds nothing (`> 9`) or the point (`> 0`). */
const ABSENT = 'first(filter([(1, 2)], c => c[1] > 9))';
const PRESENT = 'first(filter([(1, 2)], c => c[1] > 0))';

function box(src: string) {
  const [program, diagnostics] = parseEpsil(src);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const ce = new ComputeEngine();
  const expr: any = ce.box(resolveLibraryNames(program, src, ce));
  return { ce, expr, call: expr.ops[expr.ops.length - 1] };
}

function run(src: string): { value: string; diagnostics: string[] } {
  const result: any = executeEpsil(new ComputeEngine(), src);
  return {
    value: String(result.value ?? result.result),
    diagnostics: (result.diagnostics ?? []).map((d: any) => String(d.message)),
  };
}

describe('an absent value at an annotated parameter', () => {
  test('a point that is not found is a NaN point: the body runs', () => {
    const src = `function f(p: tuple<number, number>) { p[1] + 1 }\nf(${ABSENT})`;
    expect(box(src).expr.evaluate().toString()).toBe('NaN');
    expect(run(src).value).toBe('NaN');
  });

  test.each([
    [
      'a list parameter',
      'function f(xs: list<number>) { length(xs) }',
      'f(first(filter([[1, 2]], c => c[1] > 9)))',
    ],
    [
      'a string parameter',
      'function f(s: string) { length(s) }',
      'f(first(filter(["a"], c => c == "z")))',
    ],
  ])('%s passes a failed lookup to the body', (_label, fn, call) => {
    const src = `${fn}\n${call}`;
    expect(box(src).expr.evaluate().json).toBe('Missing');
    expect(run(src)).toEqual({ value: '"Missing"', diagnostics: [] });
  });

  test('a present value is computed', () => {
    const src = `function f(p: tuple<number, number>) { p[1] + 1 }\nf(${PRESENT})`;
    expect(box(src).expr.evaluate().toString()).toBe('2');
    expect(run(src).value).toBe('2');
  });

  test('a restricted point whose condition fails is a NaN point', () => {
    const src =
      'function f(p: tuple<number, number>) { p[1] + 1 }\nlet a = -1\nf(If(a > 0, (1, 2)))';
    expect(run(src).value).toBe('NaN');
  });

  test('a NaN at a number parameter is a number: the body runs', () => {
    expect(run('function f(v: number) { v + 1 }\nf(NaN)').value).toBe('NaN');
  });

  test.each(['integer', 'real'])(
    'addition propagates Missing at a %s parameter',
    (type) => {
      const src = `function f(v: ${type}) { v + 1 }\nf(Missing)`;
      expect(run(src)).toEqual({ value: '"Missing"', diagnostics: [] });
      expect(box(src).call.isValid).toBe(true);
    }
  );

  test.each([
    ['a literal NaN', 'NaN'],
    ['a read that finds no number', 'first(filter([1, 2], c => c > 9))'],
    ['a restricted number whose condition fails', 'If(1 > 2, 3.5)'],
  ])('%s is accepted at an integer and a real parameter', (_label, arg) => {
    // The argument is a `NaN` value, not `Missing`: the case tests the
    // acceptance of `NaN`, not a call over an absent value.
    expect(run(arg).value).toBe('NaN');
    for (const type of ['integer', 'real']) {
      const src = `function f(v: ${type}) { v + 1 }\nf(${arg})`;
      expect(run(src)).toEqual({ value: 'NaN', diagnostics: [] });
      expect(box(src).expr.evaluate().toString()).toBe('NaN');
    }
  });

  test('an exact indeterminate form is accepted and keeps its name', () => {
    const src = 'function f(v: integer) { v + 1 }\nf(0/0)';
    expect(run(src)).toEqual({ value: 'NaN', diagnostics: [] });
  });

  test('NaN is accepted at a numeric variadic parameter', () => {
    const ce = new ComputeEngine();
    ce.declare('g', { signature: '(integer, integer*) -> unknown' });
    ce.assign(
      'g',
      ce.box(['Function', ['Add', 'a', 1], 'a', ['Spread', 'rest']])
    );
    expect(ce.box(['g', 1, 'NaN', 2]).isValid).toBe(true);
    expect(ce.box(['g', 1, 1.5, 2]).isValid).toBe(false);
  });

  test('the same function declared on the engine accepts NaN too', () => {
    const ce = new ComputeEngine();
    ce.declare('f', { signature: '(integer) -> unknown' });
    ce.assign('f', ce.box(['Function', ['Add', 'v', 1], 'v']));
    const call = ce.box(['f', 'NaN']);
    expect(call.isValid).toBe(true);
    expect(call.evaluate().toString()).toBe('NaN');
  });

  test('a call whose type is nan is accepted before it is evaluated', () => {
    // A function application reports `isNaN` only once it is evaluated, so
    // `f(g())` was refused at boxing where `f(NaN)` was accepted.
    const ce = new ComputeEngine();
    ce.declare('g', { signature: '() -> nan' });
    ce.assign('g', ce.box(['Function', 'NaN']));
    ce.declare('f', { signature: '(integer) -> unknown' });
    ce.assign('f', ce.box(['Function', ['Add', 'v', 1], 'v']));
    const call = ce.box(['f', ['g']]);
    expect(call.isValid).toBe(true);
    expect(call.evaluate().toString()).toBe('NaN');
    // A call whose type is not `nan` is still checked.
    ce.declare('s', { signature: '() -> string' });
    expect(ce.box(['f', ['s']]).isValid).toBe(false);
  });

  test('a number that is not NaN is still checked', () => {
    const src = 'function f(v: integer) { v + 1 }\nf(1.5)';
    expect(box(src).call.isValid).toBe(false);
    expect(run(src).value).toContain('incompatible-type');
  });

  test('a numeric coordinate read from an absent point gives NaN', () => {
    const src = 'function f(p: tuple<number, number>) { p[1] + 1 }\nf(Missing)';
    expect(box(src).call.isValid).toBe(true);
    expect(run(src)).toEqual({ value: 'NaN', diagnostics: [] });
  });

  test('a numeric parameter can test for absence', () => {
    expect(run('function f(v: number) { isMissing(v) }\nf(Missing)')).toEqual({
      value: 'True',
      diagnostics: [],
    });
  });
});

describe('an absent argument on the MathJSON routes', () => {
  test('a function literal applied directly', () => {
    const ce = new ComputeEngine();
    for (const [body, type] of [
      ['x', 'number'],
      [['Add', 'x', 1], 'integer'],
    ] as const) {
      const call = ce.box([
        'Apply',
        ['Function', body as any, ['Typed', 'x', `'${type}'`]],
        'Missing',
      ]);
      expect(call.isValid).toBe(true);
      expect(call.evaluate().toString()).toBe('"Missing"');
    }
  });

  test('a function with a declared signature', async () => {
    const ce = new ComputeEngine();
    ce.declare('g', { signature: '(number) -> unknown' });
    ce.assign('g', ce.box(['Function', 'x', 'x']));
    const call = ce.box(['g', 'Missing']);
    expect(call.isValid).toBe(true);
    expect(call.evaluate().toString()).toBe('"Missing"');
    expect((await call.evaluateAsync()).toString()).toBe('"Missing"');
    // With a `broadcastable` parameter, each element of a list is mapped
    // the same way.
    ce.declare('gb', { signature: '(broadcastable<number>) -> unknown' });
    ce.assign('gb', ce.box(['Function', 'x', 'x']));
    expect(ce.box(['gb', ['List', 1, 'Missing']]).evaluate().toString()).toBe(
      '[1,"Missing"]'
    );
  });

  test('the Epsil route answers the same', () => {
    expect(run('function g(x: number) { x }\ng(Missing)').value).toBe(
      '"Missing"'
    );
  });

  test('a string parameter receives Missing in a literal and a declared function', () => {
    const ce = new ComputeEngine();
    const body = ['IsMissing', 'x'];
    const literal = ['Function', body, ['Typed', 'x', "'string'"]];
    ce.declare('t', { signature: '(string) -> unknown' });
    ce.assign('t', ce.box(['Function', body, 'x']));
    for (const call of [['Apply', literal, 'Missing'], ['t', 'Missing']]) {
      expect(ce.box(call).evaluate().json).toBe('True');
    }
  });
});

describe('an absent value at a parameter with no annotation', () => {
  test('the body runs with the absent value, all parameters bare', () => {
    const src = `function f(p) { p[1] + 1 }\nf(${ABSENT})`;
    expect(box(src).expr.evaluate().toString()).toBe('NaN');
    expect(run(src)).toEqual({ value: 'NaN', diagnostics: [] });
  });

  // The definition is assigned twice, when it is canonicalized and when it
  // is evaluated. The second assignment must not stamp the INFERRED type of
  // the bare parameter `p` on the stored literal, or the application
  // enforces it as an annotation (`engine-declarations.ts`).
  test('the body runs with the absent value, another parameter annotated', () => {
    const src = `function f(p, n: number) { p[1] + n }\nf(${ABSENT}, 1)`;
    expect(box(src).expr.evaluate().toString()).toBe('NaN');
    expect(run(src)).toEqual({ value: 'NaN', diagnostics: [] });
  });
});

describe('an author who expects absence says so', () => {
  test('a parameter annotation cannot name `missing`', () => {
    const fn = 'function f(p: tuple<number, number> | missing) { 1 }';
    const { diagnostics } = run(`${fn}\nf(${PRESENT})`);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toContain('type-annotation-error');
  });

  test('`??` removes the absent case from the argument', () => {
    const src =
      'function f(xs: list<number>) { length(xs) }\nf(first(filter([[1, 2]], c => c[1] > 9)) ?? [0])';
    expect(run(src)).toEqual({ value: '1', diagnostics: [] });
  });
});

describe('the engine admits an argument that may be absent', () => {
  test('the call is valid, and its type has no `missing` member', () => {
    const { call } = box(
      `function f(p: tuple<number, number>) { p[1] + 1 }\nf(${PRESENT})`
    );
    expect(call.op1.type.toString()).toBe('tuple<integer, integer>');
    expect(call.isValid).toBe(true);
    expect(call.type.toString()).toBe('number');
  });

  test('also when another parameter of the function is bare', () => {
    const { call } = box(
      `function f(q, xs: list<number>) { length(xs) }\nf(1, first(filter([[1, 2]], c => c[1] > 0)))`
    );
    expect(call.isValid).toBe(true);
  });

  // The `missing` member of the call's type made the JavaScript target
  // decline `Length` over the result ("operand is not an indexed
  // collection"), while the interpreter computed the value.
  test('a list built through such a call compiles', () => {
    const { expr } = box(
      [
        'function g(r: tuple<number, number, number>, acc: list<tuple<number, number, number, number>>) { [...acc, (r[1], 2, 3, 4)] }',
        'let C = first(filter([(1.5, 2, 3)], c => c[1] > 0))',
        'let circles = [(2, 0.5, 0, 1)]',
        'for k in [1, 2] { circles = g(C, circles) }',
        'length(circles)',
      ].join('\n')
    );
    expect(expr.evaluate().toString()).toBe('3');
  });
});

// The Epsil static pre-pass does not report an argument that may be absent:
// a type does not show that a read may be absent (`docs/ERROR-MODEL.md`,
// "`Missing` is a result only").
describe('the Epsil static pre-pass does not report an argument that may be absent', () => {
  const F = 'function f(p: tuple<number, number>) { p[1] + 1 }';

  test.each([
    ['a `first(filter(…))` at an annotated parameter', `${F}\nf(${PRESENT})`],
    [
      'a variable in a loop over tuples',
      `${F}\nlet C = ${PRESENT}\nlet s = 0\nfor gap in [(C, C)] { s = s + f(gap[2]) }\ns`,
    ],
    [
      'a function literal bound with `let`',
      `let g = (p: tuple<number, number>) => p[1] + 1\ng(${PRESENT})`,
    ],
  ])('%s', (_label, src) => {
    expect(run(src).diagnostics).toEqual([]);
  });

  test.each([
    // The first element of a list literal that has one cannot be absent.
    ['the first element of a list literal', `${F}\nf(first([(1, 2), (3, 4)]))`],
    ['an argument with `??`', `${F}\nf(${PRESENT} ?? (0, 0))`],
    ['a bare parameter', `function f(p) { p[1] + 1 }\nf(${PRESENT})`],
    [
      'a bare parameter beside an annotated one',
      `function f(p, n: number) { p[1] + n }\nf(${PRESENT}, 1)`,
    ],
  ])('%s is not reported', (_label, src) => {
    expect(run(src).diagnostics).toEqual([]);
  });
});

describe('a value typed `never` is no assignment evidence', () => {
  // Inside the loop, a first read of the call's type, taken before the types
  // of the loop settled, was `never`. `never` matches every type, so the
  // assignment widening recorded `integer`, `circles` was typed
  // `integer | list<…>`, and the JavaScript target declined `Length`.
  test('a list reassigned in a loop over tuples keeps its list type', () => {
    const { expr } = box(
      [
        'function g(r: tuple<number, number, number>, depth: integer, acc: list<tuple<number, number, number, number>>) { [...acc, (r[1], 2, 3, depth)] }',
        'const A = (2, 0.5, 0)',
        'let C = first(filter([(1.5, 2, 3)], c => c[1] > 0))',
        'let circles = [(2, 0.5, 0, 1)]',
        'for gap in [(A, C), (A, C)] { circles = g(gap[1], 2, circles) }',
        'length(circles)',
      ].join('\n')
    );
    const last = expr.ops[expr.ops.length - 1];
    expect(last.op1.type.toString()).toBe(
      'list<tuple<number, number, number, number>>'
    );
  });
});

describe('a block-local function called with a list of points', () => {

  test('a point that is not found is a NaN point: NaN on both routes', () => {
    const src = `function f(p: broadcastable<tuple<number, number>>) { p[1] + 1 }\nf([(1, 2), ${ABSENT}])`;
    const { expr } = box(src);
    expect(expr.evaluate().toString()).toBe('[2,NaN]');
  });
});

// A signature cannot name `missing` at a parameter (`docs/ERROR-MODEL.md`,
// "`Missing` is a result only"). A function literal with a bare parameter
// still implements a signature whose parameter does not name it.
describe('A BARE PARAMETER UNDER A DECLARED PARAMETER', () => {
  test('a signature with a `missing` parameter is refused', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declare('f', { signature: '(string | missing) -> unknown' } as any)
    ).toThrow(/cannot be declared/);
  });

  test('a declared slot without missing is unchanged', () => {
    const ce = new ComputeEngine();
    ce.declare('h', { signature: '(string) -> boolean' } as any);
    expect(() =>
      ce.assign('h', ce.box(['Function', ['IsMissing', 's'], 's']))
    ).not.toThrow();
  });
});

// The compiled code caveats leave a call over an absent input unspecified.
describe('THE COMPILED CALL OF AN ANNOTATED PARAMETER WITH AN ABSENT ARGUMENT', () => {

  test.each([
    ['a direct call', 'function f(x: number) { x }\nf(Missing)'],
    [
      'a function literal bound with `const`',
      'const f = (x: number) => x\nf(Missing)',
    ],
  ])('%s with an absent argument: Missing', (_label, src) => {
    expect(box(src).expr.evaluate().toString()).toBe('"Missing"');
  });

  // The function is a value given to `map`, which calls it with each element
  // as it is: the call over the absent element gives `Missing`.
  test('a function value given to `map` maps an absent element to Missing', () => {
    expect(
      executeEpsil(
        new ComputeEngine(),
        'function f(x: number) { x }\nmap(f, [1, Missing])'
      ).value?.toString()
    ).toBe('[1,"Missing"]');
  });

  // A callback literal with a numeric parameter, given a list with an absent
  // element, maps the absent element to `Missing` in the interpreter, and a
  // sum over that list is `Missing`. A declared input cannot name `missing`,
  // so the compiled code is not checked with an absent element.
  test.each([
    ['map((x: number) => x, xs)', '["Missing",1,2]'],
    ['map((x: integer) => x + 1, xs)', '["Missing",2,3]'],
    ['filter(xs, (x: number) => x > 1)', '[2]'],
    ['sum(map((x: number) => x, xs))', '"Missing"'],
  ])('the callback route %s over an absent element', (src, expected) => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 'Missing', 1, 2]));
    const value = (executeEpsil(ce, src) as any).value;
    expect(value.toString()).toBe(expected);
  });

  // A parameter annotated `complex` maps an absent element to `Missing` in
  // the interpreter.
  test('a complex parameter maps an absent element to Missing', () => {
    const src = 'map((z: complex) => 2 * z, xs)';
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 'Missing', ['Complex', 1, 2], 3]));
    expect((executeEpsil(ce, src) as any).value.toString()).toBe(
      '["Missing",(2 + 4i),6]'
    );
  });

  // The compiled value of a user function body over an absent argument is
  // not specified (`docs/COMPILATION-MODEL.md`, "Caveats of compiled code",
  // the bullet "Everything computed from an absent value, except at a
  // discharge"; R4 of `docs/plans/2026-11-01-absent-value-contract.md`):
  // only the call with a present argument is checked.
  test('a function declared on the engine compiles a call with a present argument', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'number');
    ce.declare('g', { signature: '(number) -> unknown' });
    ce.assign('g', ce.box(['Function', 'x', ['Typed', 'x', "'number'"]]));
    const result = compile(ce.box(['g', 'y']), { to: 'javascript' });
    expect(result.success).toBe(true);
    expect(result.run({ y: 3 })).toBe(3);
  });

});

