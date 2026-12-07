/**
 * CE-2080: `String` of a number operand in compiled JavaScript, the
 * interpolation `"t = \(t)"` of a timer function that shows a time or a
 * score in a label.
 *
 * The interpreter writes an integer and a machine number as the text of
 * the double, except the infinities (`+oo`, `-oo`). It keeps an exact value
 * that is not an integer, and writes it as a fraction or a radical
 * (`"\(t / 1000)"` is `"2/125"` at `t = 16`). So compiled code writes the
 * text of an operand of a static type of integer, and of an input that the
 * host gives as a number, and declines another number operand
 * (`stringOf()` of `lower-strings.ts`).
 *
 * Each program is compiled and run, and its value is compared with the
 * interpreter's.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import { isString } from '../../../../src/compute-engine/boxed-expression/type-guards';
import { executeEpsil } from '../../../../src/epsil';

function run(
  fn: string,
  args: unknown[],
  prelude = ''
): { compiled?: unknown; error?: string; expected?: unknown } {
  const ce = new ComputeEngine();
  const diags = [
    ...executeEpsil(ce, prelude).diagnostics,
    ...executeEpsil(ce, `let frame = ${fn}`).diagnostics,
  ].filter((d) => d.severity === 'error');
  if (diags.length > 0) throw new Error(diags.map((d) => d.message).join('; '));
  const value = ce
    .expr([
      'frame',
      ...args.map((a) => (typeof a === 'string' ? { str: a } : a)),
    ] as any)
    .evaluate();
  const expected = isString(value) ? value.string : value.toString();
  try {
    const r = compile(ce.expr('frame').evaluate(), {
      to: 'javascript',
      fallback: false,
    } as any) as any;
    return { compiled: r.run(...args), expected };
  } catch (e) {
    return { error: (e as Error).message.split('\n')[0], expected };
  }
}

function same(fn: string, ...args: unknown[]) {
  const r = run(fn, args);
  expect(r.error).toBeUndefined();
  expect(r.compiled).toEqual(r.expected);
}

function declines(fn: string, ...args: unknown[]) {
  expect(run(fn, args).error).toContain(
    'String of an operand that is not a string, an integer or a number input'
  );
}

describe('CE-2080: String of a number in compiled JavaScript', () => {
  test.each([1.5, 16, 0, -0, -2.25, 0.1 + 0.2, 1 / 3, 1e21, 1e-7, NaN])(
    'a real parameter, at %p',
    (t) => {
      same('(t: real) => "t = \\(t)"', t);
      same('(t: real) => String(t)', t);
    }
  );

  test('a parameter of no declared type', () => {
    same('(t) => "t = \\(t)"', 1.5);
    same('(t) => "t = \\(t)"', Infinity);
    same('(t) => "t = \\(t)"', -Infinity);
  });

  test('an integer parameter, and an integer that the body computes', () => {
    same('(n: integer) => "n = \\(n)"', 3);
    same('(n: integer) => "n = \\(n)"', -7);
    same('(t: real) => "score: \\(round(t * 10))"', 16.66);
    same('(t: real) => "\\(floor(t)) s"', 2.5);
  });

  test('an integer loop variable', () => {
    same(
      '(n: integer) => do {\n let s = ""\n for i in 1..n { s = "\\(s)\\(i)," }\n s\n}',
      4
    );
  });

  test('a number literal is the interpreter text of it', () => {
    same('(s: string) => String(s, 1.5, 3)', 'x');
  });

  test('several operands, and a conditional', () => {
    same('(t: real, n: integer) => "\\(n): \\(t) and \\(t)"', 0.5, 2);
    same('(t: real) => if t > 0 { "p\\(t)" } else { "neg" }', 2.5);
    same('(t: real) => if t > 0 { "p\\(t)" } else { "neg" }', -1);
  });

  test('a real computed from an input declines', () => {
    // The interpreter gives "2/125" at 16, and "1/2" for `n / 2` at 1.
    declines('(t: real) => "t = \\(t / 1000)"', 16);
    declines('(n: integer) => "\\(n / 2)"', 1);
    declines('(t: real) => "\\(sin(t))"', 1);
    declines('(t: real) => do {\n let u = t * 2\n "\\(u)"\n}', 1);
  });

  test('a variable of the engine that the body assigns declines', () => {
    // The entry reads its double; the interpreter writes "x = 1/3".
    expect(
      run('() => do {\n let s = "x = \\(x)"\n x = 2\n s\n}', [], 'let x = 1/3')
        .error
    ).toContain(
      'String of an operand that is not a string, an integer or a number input'
    );
    // The same, through the parameter of a function literal applied at once.
    expect(
      run(
        '() => do {\n let s = ((y) => "\\(y)")(x)\n x = 2\n s\n}',
        [],
        'let x = 1/3'
      ).error
    ).toContain(
      'String of an operand that is not a string, an integer or a number input'
    );
  });

  test('a function literal applied to an input', () => {
    same('(t: real) => ((y) => "\\(y)")(t)', 0.1);
  });

  test('a boolean and a list decline', () => {
    declines('(b: boolean) => "\\(b)"', true);
    declines('(l: list<real>) => String(l)', [1, 2]);
  });
});
