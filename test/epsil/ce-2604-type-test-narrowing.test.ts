import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import type { Expression } from '../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../src/math-json/types';

//
// CE-2604: in an arm of `if v is T`, a parameter `v` declared with a union
// type has the narrowed type: the meet of its declared type and `T` in the
// then arm, the other arms of the union in the else arm. So a function that
// passes `radius: real | dictionary` to a `dictionary` parameter after the
// test `radius is dictionary` is defined. A parameter that the body assigns
// is not narrowed, and an argument of a union type with no test stays a
// static error.
//

const SHAPE = 'function shape(a: real, opts: dictionary) -> real { a }';

/** The value of `call` after the definitions `defs`, and the messages of the
 * diagnostics of each definition. */
function run(
  defs: string[],
  call: string
): { messages: string[]; value: unknown } {
  const ce = new ComputeEngine();
  const messages: string[] = [];
  for (const def of defs) {
    const r = executeEpsil(ce, def);
    for (const d of r.diagnostics ?? [])
      messages.push(
        Array.isArray(d.message) ? String(d.message[1]) : String(d.message)
      );
  }
  return { messages, value: executeEpsil(ce, call).value?.json };
}

describe('CE-2604: narrowing in the arm of a type test', () => {
  test('the then arm of `is dictionary`', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, radius: real | dictionary) -> real { if radius is dictionary { shape(w, radius) } else { w + radius } }',
        ],
        'f(1, {->}) + f(1, 2)'
      )
    ).toEqual({ messages: [], value: 4 });
  });

  test('the else arm of `is real`', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, radius: real | dictionary) -> real { if radius is real { w + radius } else { shape(w, radius) } }',
        ],
        'f(1, {->}) + f(1, 2)'
      )
    ).toEqual({ messages: [], value: 4 });
  });

  test('a union of a tuple and a dictionary', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, bounds: tuple<real, real> | dictionary) -> real { if bounds is dictionary { shape(w, bounds) } else { w + bounds[1] } }',
        ],
        'f(1, {->}) + f(1, (2, 3))'
      )
    ).toEqual({ messages: [], value: 4 });
  });

  test('a negated test exchanges the arms', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(r: real | dictionary) -> real { if !(r is real) { shape(1, r) } else { r } }',
        ],
        'f({->}) + f(3)'
      )
    ).toEqual({ messages: [], value: 4 });
  });

  test('a union of three types and nested tests', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(r: real | string | dictionary) -> real { if r is dictionary { shape(1, r) } else { if r is real { r } else { 7 } } }',
        ],
        'f({->}) + f(3) + f("x")'
      )
    ).toEqual({ messages: [], value: 11 });
  });

  test('a function literal made in the arm', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(r: real | dictionary) -> real { if r is dictionary { let g = () => shape(1, r)\n g() } else { r } }',
        ],
        'f({->}) + f(3)'
      )
    ).toEqual({ messages: [], value: 4 });
  });

  test('a record arm at a record parameter', () => {
    expect(
      run(
        [
          'function g(r: record{a: real}) -> real { r.a }',
          'function f(v: real | record{a: real}) -> real { if v is real { v } else { g(v) } }',
        ],
        'f({a -> 3}) + f(2)'
      )
    ).toEqual({ messages: [], value: 5 });
  });

  test('the arm whose type the test excludes is a static error', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, radius: real | dictionary) -> real { if radius is real { shape(w, radius) } else { w } }',
        ],
        'f(1, 2)'
      ).messages
    ).toEqual(['expected `dictionary`, got `real` at `radius`']);
  });

  test('a union argument with no test is a static error', () => {
    expect(
      run(
        [
          'function g(r: record{a: real}) -> real { r.a }',
          'function h(v: real | record{a: real}) -> real { g(v) }',
        ],
        'h(2)'
      ).messages
    ).toEqual([
      'expected `record{a: real}`, got `real | record{a: real}` at `v`',
    ]);
  });

  test('a parameter that the body assigns is not narrowed', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(r: real | dictionary) -> real { r = 2\n if r is dictionary { shape(1, r) } else { 1 } }',
        ],
        'f({->})'
      ).messages
    ).toEqual(['expected `dictionary`, got `dictionary | real` at `r`']);
  });

  test('a parameter that a local function assigns is not narrowed', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(r: real | dictionary) -> real { function set() { r = 2 }\n if r is dictionary { set()\n shape(1, r) } else { 1 } }',
        ],
        'f({->})'
      ).messages
    ).toEqual(['expected `dictionary`, got `dictionary | real` at `r`']);
  });

  test('a loop index with the name of the parameter stops the narrowing', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(r: real | dictionary) -> real { for r in [1] { 0 }\n if r is dictionary { shape(1, r) } else { 1 } }',
        ],
        'f({->})'
      ).messages
    ).toEqual(['expected `dictionary`, got `dictionary | real` at `r`']);
  });

  test('the type of an occurrence in the arm is narrowed', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'function f(r: real | dictionary) { if r is real { r } else { 0 } }'
    );
    expect(ce.box('f').type.toString()).toBe('(r: dictionary | real) -> real');
    expect(executeEpsil(ce, 'f(2) + f({->})').value?.json).toBe(2);
  });
});

/** The types of the occurrences of `r` in the body of the function literal
 * `fn`, in the order of a walk. */
function typesOfR(fn: Expression): string[] {
  const out: string[] = [];
  const walk = (e: Expression): void => {
    if (e.symbol === 'r') out.push(e.type.toString());
    for (const op of e.ops ?? []) walk(op);
  };
  walk(fn.ops![0]);
  return out;
}

describe('CE-2604: narrowing on the MathJSON route', () => {
  const ce = new ComputeEngine();
  const raw = (json: MathJsonExpression): Expression =>
    ce.box(json, { form: 'raw' });
  const R = raw(['Typed', 'r', { str: 'real | string' }]);

  test('a boxed function literal', () => {
    const fn = ce.box([
      'Function',
      ['If', ['MatchesType', 'r', { str: 'real' }], 'r', ['Length', 'r']],
      ['Typed', 'r', { str: 'real | string' }],
    ]);
    // The subject of the test, the then arm, the else arm.
    expect(typesOfR(fn)).toEqual(['real | string', 'real', 'string']);
  });

  test('a raw node shared between the two arms', () => {
    const t = raw(['Block', ['Add', 'r', 1]]);
    const body = ce.function(
      'If',
      [raw(['MatchesType', 'r', { str: 'real' }]), t, t],
      { form: 'raw' }
    );
    const fn = ce.function('Function', [body, R]);
    expect(typesOfR(fn)).toEqual(['real | string', 'real', 'string']);
  });

  test('a raw node shared between an arm and the code after the If', () => {
    const u = raw(['Add', 'r', 1]);
    const body = ce.function(
      'Block',
      [
        ce.function(
          'If',
          [raw(['MatchesType', 'r', { str: 'real' }]), u, raw(0)],
          { form: 'raw' }
        ),
        u,
      ],
      { form: 'raw' }
    );
    const fn = ce.function('Function', [body, R]);
    expect(typesOfR(fn)).toEqual(['real | string', 'real', 'real | string']);
  });
});
