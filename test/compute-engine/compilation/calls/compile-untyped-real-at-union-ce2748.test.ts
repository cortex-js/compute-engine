/**
 * CE-2748: an argument made of a parameter of no stated type that holds a
 * real (CE-2104) proves the real arm of a parameter of a union type, as the
 * same argument made of a parameter `t: real` does: `(t) => sc(t / 100 + 1)`
 * with `sc(k: real | tuple<real, real>)` compiles to JavaScript with the
 * code of `(t: real) => sc(t / 100 + 1)`.
 *
 * Each program is compiled and run, and its value is compared with the
 * interpreter's.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

const PT = 'tuple<real, real>';
const prelude = `
function sc(k: real | ${PT}) -> real { if k is real { k * 2 } else { k[1] + k[2] } }
function lane(v: real | nothing) -> real { if v is nothing { -1 } else { v + 1 } }
function bound(b: tuple<${PT}, ${PT}> | dictionary = {->}) -> real {
  if b is dictionary { 0 } else { b[2][1] }
}
function g(x) { sc(x / 2 + 1) }
function f(x: any) -> real { if x is real { x * 2 } else { 0 } }
protocol Scalable {
  function scale(self: Self, k: real | ${PT}) -> Self
}
type Sc = tuple<kind: string, x: real> is Scalable {
  function scale(self: Sc, k: real | ${PT}) -> Sc {
    if k is real { Sc(self.kind, self.x * k) } else { Sc(self.kind, self.x * k[1]) }
  }
}
`;

type Run = {
  compiled?: unknown;
  error?: string;
  expected: unknown;
  code?: string;
};

/** `frame(t)` of the function literal `(t${param}) => program`. */
function run(program: string, param = '', t = 3): Run {
  const ce = new ComputeEngine();
  const diags = [
    ...executeEpsil(ce, prelude).diagnostics,
    ...executeEpsil(ce, `let frame = (t${param}) => ${program}`).diagnostics,
  ].filter((d) => d.severity === 'error');
  if (diags.length > 0) throw new Error(diags.map((d) => d.message).join('; '));
  const expected = ce.expr(['frame', t]).N().re;
  try {
    const r = compile(ce.expr('frame').evaluate(), {
      to: 'javascript',
      fallback: false,
    } as any) as any;
    return {
      compiled: r.run(t),
      expected,
      code: `${r.preamble ?? ''}\n${r.code}`,
    };
  } catch (e) {
    return { error: (e as Error).message.split('\n')[0], expected };
  }
}

/** The program compiles, gives the interpreter's value, and has the code
 *  of the same program with `t: real`. */
function asReal(program: string) {
  const r = run(program);
  expect(r.error).toBeUndefined();
  expect(r.compiled).toBeCloseTo(r.expected as number, 12);
  const typed = run(program, ': real');
  expect(typed.error).toBeUndefined();
  expect(r.code).toEqual(typed.code);
}

describe('CE-2748: a parameter of no stated type at a union parameter', () => {
  test('the real arm', () => {
    asReal('sc(t / 100 + 1)');
    asReal('sc(t) + sc((1, 2))');
  });
  test('the tuple arm', () => {
    asReal('sc((t / 100 + 1, 2))');
  });
  test('a union of scalar types', () => {
    asReal('lane(t * 2)');
    asReal('lane(t) + lane(nothing)');
  });
  test('a tuple of points', () => {
    asReal('bound(((0, 0), (t / 100 + 1, 4)))');
  });
  test('a member of a protocol', () => {
    asReal('Sc("a", 2).scale(t / 100 + 1).x');
  });
  test('a parameter of type `any`', () => {
    asReal('f(t / 100 + 1)');
    // `sqrt(t - 5)` is imaginary for `t = 3`: not of the lane `real`.
    expect(run('f(t) + f(sqrt(t - 5))').error).toBeDefined();
  });
  test('a parameter of a user function given a real', () => {
    asReal('g(t)');
  });
  test('an argument that is not a real declines', () => {
    // `sqrt(t - 5)` is imaginary for `t = 3`.
    expect(run('sc(sqrt(t - 5))').error).toContain(
      'which does not prove an arm of the union'
    );
    expect(run('sc((sqrt(t - 5), 2))').error).toContain(
      'which does not prove an arm of the union'
    );
    // The function `g` lowered for `g(t)` relies on a real at `x`.
    expect(run('g(t) + g(sqrt(t - 5))').error).toContain(
      'relies on a real at the parameter 1'
    );
  });
});
