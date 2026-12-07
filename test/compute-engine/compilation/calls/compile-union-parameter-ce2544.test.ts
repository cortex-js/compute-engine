/**
 * CE-2544: a parameter of a user function declared with a union type
 * (`radius: real | dictionary`) compiles to JavaScript as a parameter of
 * type `any` does: the function is compiled once for the type of the
 * argument of each call, and a test of the type of the parameter is decided
 * in each copy. No test of a type runs. The static type of each argument
 * must prove the union; otherwise the compilation declines.
 *
 * Each program is compiled and run, and its value is compared with the
 * interpreter's.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

/** The functions of the tests, with each union parameter of type `U`. */
const prelude = (union: boolean) => {
  const u = (type: string) => (union ? type : 'any');
  return `
type Sh = tuple<kind: string, x: real>
let unit = 10
function r(w: real, radius: ${u('real | dictionary')} = 0) -> real {
  if radius is dictionary { w + radius["a"] } else if radius is real { w + radius } else { 0 }
}
function lane(v: ${u('integer | boolean | nothing')}) -> real {
  if v is nothing { -1 } else if v is boolean { 0 } else { v }
}
function fscale(s: Sh, k: ${u('real | tuple<real, real>')}) -> Sh {
  if k is real { Sh(s.kind, s.x * k) } else { Sh(s.kind, s.x * k[1]) }
}
protocol Scalable {
  function scale(self: Self, k: ${u('real | tuple<real, real>')}) -> Self
}
type Sc = tuple<kind: string, x: real> is Scalable {
  function scale(self: Sc, k: ${u('real | tuple<real, real>')}) -> Sc {
    if k is real { Sc(self.kind, self.x * k) } else { Sc(self.kind, self.x * k[1]) }
  }
}
function rot(p: tuple<real, real>, about: ${u('tuple<real, real> | string')} = "default") -> real {
  if about == "default" { p[1] } else { p[1] - about[1] }
}
function wx(f: ${u('Sh | real')}) -> real { if f is real { f } else { f.x } }
function tot(v: ${u('real | list<real>')}) -> real { if v is real { v } else { sum(v) } }
function inner(v: ${u('real | string')}) -> real { if v is string { 0 } else { v + 1 } }
function outer(v: ${u('real | dictionary')}) -> real {
  if v is dictionary { 0 } else { inner(v) * 2 }
}
function scaled(v: ${u('real | dictionary')}) -> real {
  let step = unit * 2
  if v is dictionary { step } else { step + inner(v) }
}
`;
};

type Run = {
  compiled?: unknown;
  error?: string;
  expected: unknown;
  code?: string;
};

function run(program: string, t = 3, union = true, to = 'javascript'): Run {
  const ce = new ComputeEngine();
  const diags = [
    ...executeEpsil(ce, prelude(union)).diagnostics,
    ...executeEpsil(ce, `let frame = (t: real) => ${program}`).diagnostics,
  ].filter((d) => d.severity === 'error');
  if (diags.length > 0) throw new Error(diags.map((d) => d.message).join('; '));
  const expected = ce.expr(['frame', t]).evaluate().json;
  try {
    const r = compile(ce.expr('frame').evaluate(), {
      to,
      fallback: false,
    } as any) as any;
    return {
      compiled: to === 'javascript' ? r.run(t) : undefined,
      expected,
      code: `${r.preamble ?? ''}\n${r.code}`,
    };
  } catch (e) {
    return { error: (e as Error).message.split('\n')[0], expected };
  }
}

/** The program compiles, gives the interpreter's value, and has the code of
 *  the same program with each union parameter declared `any`. */
function same(program: string, t = 3) {
  const r = run(program, t);
  expect(r.error).toBeUndefined();
  expect(r.compiled).toEqual(r.expected);
  const any = run(program, t, false);
  expect(any.error).toBeUndefined();
  expect(r.code).toEqual(any.code);
}

function declines(program: string, reason: string, to = 'javascript') {
  expect(run(program, 3, true, to).error).toContain(reason);
}

describe('CE-2544: a parameter of a union type', () => {
  test('a real or a dictionary, with a default', () => {
    same('r(t, 2) + r(t, {a -> 1})');
    same('r(t)');
    same('r(t, {a -> t})');
  });
  test('no test of a type is in the code', () => {
    const r = run('r(t, 2) + r(t, {a -> 1})');
    expect(r.code).not.toMatch(/typeof|isArray|instanceof/);
    // One function for each type of argument.
    expect(new Set(r.code?.match(/const u\d+_r = /g)).size).toBe(2);
  });
  test('a test of the type of a parameter of scalar types', () => {
    same('lane(3) + t');
    same('lane(true) + t');
    same('lane(nothing) + t');
    same('lane(3) + lane(false) + lane(nothing) + t');
  });
  test('a real or a point, stored in a field of a record', () => {
    same('fscale(Sh("a", t), 3).x');
    same('fscale(Sh("a", t), (5, 6)).x');
    same('fscale(Sh("a", t), t).x + fscale(Sh("a", t), (t, 1)).x');
  });
  test('a member of a protocol', () => {
    same('Sc("a", t).scale(3).x');
    same('Sc("a", t).scale((5, 6)).x');
  });
  test('a point or a string, with a default', () => {
    same('rot((t, 2))');
    same('rot((t, 2), (5, 5))');
    same('rot((t, 2)) + rot((t, 2), (5, 5))');
  });
  test('a record of a named type or a real', () => {
    same('wx(t) + wx(Sh("a", 4))');
  });
  test('a real or a list of reals', () => {
    same('tot(t) + tot([t, 2, 3])');
  });
  test('a parameter given to another parameter', () => {
    same('outer(t) + outer({a -> 1})');
  });
  test('a body with a local, a variable of the program and a call', () => {
    same('scaled(t) + scaled({a -> 1})');
  });
  test('a name of the caller that a function of a union parameter also reads', () => {
    // `unit` in the body of `scaled` is the variable of the program, not
    // the local of the caller.
    same('do { let unit = 1; scaled(t) + unit }');
  });

  test('an argument whose static type does not prove an arm declines', () => {
    // `sqrt(t - 5)` is imaginary for `t = 3`: the interpreter gives an
    // `incompatible-type` error.
    declines(
      'inner(sqrt(t - 5))',
      'an argument of `inner` of type `complex` for the parameter `v` of type `real | string`, which does not prove an arm of the union'
    );
    declines(
      'fscale(Sh("a", t), sqrt(t - 5)).x',
      'which does not prove an arm of the union'
    );
  });
  test('an argument of another type is a static error', () => {
    expect(() => run('r(t, "round")')).toThrow(/dictionary \| real/);
  });
  test('the other targets decline', () => {
    declines('tot(t)', 'is not a scalar (`list<real> | real`)', 'glsl');
    declines('tot(t)', 'is not a scalar (`list<real> | real`)', 'interval-js');
  });
  test('an input of a union type declines (R4)', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'real | tuple<real, real>');
    ce.declare('f', { type: 'function' } as any);
    ce.assign('f', ce.expr(['Function', ['Multiply', 2, 'u'], 'u']));
    const r = compile(ce.expr(['f', 'y']), { to: 'javascript' }) as any;
    expect(r.success).toBe(false);
    expect(r.diagnostic?.code).toBe('outside-profile');
  });
  test('a union stated in a declared signature', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'real');
    ce.declare('f', '(real | dictionary) -> real');
    ce.assign(
      'f',
      ce.expr([
        'Function',
        [
          'If',
          ['MatchesType', 'k', ['TypeFrom', "'dictionary'"]],
          0,
          ['Add', 'k', 1],
        ],
        'k',
      ])
    );
    const call = ce.expr(['Add', ['f', 't'], ['f', { dict: { a: 1 } }]]);
    const r = compile(call, { to: 'javascript' }) as any;
    expect(r.success).toBe(true);
    ce.assign('t', 3);
    expect(r.run({ t: 3 })).toBe(call.evaluate().re);
    expect(r.run({ t: 3 })).toBe(4);
  });
  test('a recursive function', () => {
    for (const [arg, value] of [
      ['t', 4],
      [['Tuple', 't', 2], 10],
    ] as const) {
      const ce = new ComputeEngine();
      ce.declare('t', 'real');
      executeEpsil(
        ce,
        'function walk(k: real | tuple<real, real>, n: integer) -> real { if n == 0 { if k is real { k } else { 7 } } else { walk(k, n - 1) + 1 } }'
      );
      const call = ce.expr(['walk', arg, 3] as never);
      const r = compile(call, { to: 'javascript' }) as any;
      expect(r.success).toBe(true);
      ce.assign('t', 1);
      expect(call.evaluate().re).toBe(value);
      expect(r.run({ t: 1 })).toBe(value);
    }
  });
  test('a union that the engine inferred for a parameter of no stated type', () => {
    // `L` has no stated type: the union that the engine infers for it from
    // the body types the body only (P1), and the function is lowered as
    // before (CE-1697).
    const ce = new ComputeEngine();
    ce.declare('Lx', 'list<real>');
    ce.declare('Nx', 'list<integer>');
    ce.assign(
      'k',
      ce.expr([
        'Function',
        [
          'Which',
          ['Equal', 'n', 0],
          0,
          'True',
          ['Add', ['Mean', 'L'], ['k', 'L', ['Subtract', 'n', 1]]],
        ],
        'L',
        ['Typed', 'n', "'broadcastable<integer>'"],
      ])
    );
    const r = compile(ce.expr(['k', 'Lx', 'Nx']), { to: 'javascript' }) as any;
    expect(r.success).toBe(true);
    expect(r.run({ Lx: [1, 2, 6], Nx: [1, 2] })).toEqual([3, 6]);
  });
  test('a body that shares its nodes, too large to write out', () => {
    // 2^17 nodes as a tree: the function is not boxed again (`asAny()`), and
    // is lowered as it is written.
    const ce = new ComputeEngine();
    ce.declare('t', 'real');
    let body = ce.expr(['Add', 'k', 1]);
    for (let i = 0; i < 16; i++)
      body = ce.function('Arctan2', [body, ce.function('Cos', [body])]);
    ce.declare('g', 'function');
    ce.assign(
      'g',
      ce.function('Function', [
        body,
        ce.expr(['Typed', 'k', "'real | dictionary'"]),
      ])
    );
    const call = ce.expr(['g', 't']);
    const r = compile(call, { to: 'javascript' }) as any;
    expect(r.success).toBe(true);
    ce.assign('t', 1);
    expect(r.run({ t: 1 })).toBeCloseTo(call.N().re, 12);
  });
});
