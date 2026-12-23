import { ComputeEngine } from '../../src/compute-engine';
import type { MathJsonExpression } from '../../src/math-json/types';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';
import { describeError } from '../../src/epsil/static-diagnostics';

//
// `RuntimeError("code")` from Epsil: the way a program constructs an error
// VALUE of its own. A written `Error("code")` is a static diagnostic node
// (it invalidates the function literal around it, so the definition never
// takes effect); `RuntimeError` is an ordinary call whose evaluation yields
// the `Error` value, which then flows like any engine-raised failure —
// through application, `match`, and `if let v: !error = …`.
//

function run(source: string): ReturnType<typeof executeEpsil> {
  const ce = new ComputeEngine();
  const parseLatex = (latex: string): MathJsonExpression =>
    ce.parse(latex).json;
  return executeEpsil(ce, source, { parseLatex });
}

const G = 'function g(x) { if x > 0 { x } else { RuntimeError("neg") } }\n';

describe('EPSIL RuntimeError', () => {
  test('parses and serializes as an ordinary call', () => {
    const [ast, diags] = parseEpsil('RuntimeError("neg")');
    expect(diags).toEqual([]);
    expect(serializeEpsil(ast!)).toBe('RuntimeError("neg")');
  });

  test('a function that fails on purpose is defined, and returns the error', () => {
    const r = run(G + '[g(1), g(-1)]');
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('[1,Error("neg")]');
  });

  test('a written `Error(…)` in the same body still does not define the function', () => {
    // The contrast this operator exists for: the static node invalidates
    // the literal, the statement reports it, and `g` stays undefined.
    const r = run(
      'function g(x) { if x > 0 { x } else { Error("neg") } }\ng(1)'
    );
    expect(r.value?.toString()).toBe('g(1)');
    expect(r.diagnostics.map((d) => d.message[0])).toEqual(['runtime-error']);
  });

  test('`if let v: !error` refuses it and `match Error(c)` reads its code', () => {
    expect(
      run(
        G + 'if let v: !error = g(-2) { v } else { "recovered" }'
      ).value?.toString()
    ).toBe('"recovered"');
    expect(
      run(
        G + 'if let v: !error = g(2) { v * 10 } else { "recovered" }'
      ).value?.toString()
    ).toBe('20');
    expect(
      run(
        G + 'match g(-1) {\n  Error(c) => c\n  _ => "ok"\n}'
      ).value?.toString()
    ).toBe('"neg"');
  });

  test('a bare error value binds, and a non-final one is reported', () => {
    const bound = run('let e = RuntimeError("custom")\ne');
    expect(bound.value?.toString()).toBe('Error("custom")');
    // The `let` is a non-final statement whose value is an error: that is
    // the ordinary `runtime-error` diagnostic, raised in place.
    expect(bound.diagnostics.map((d) => d.message.slice(0, 2))).toEqual([
      ['runtime-error', 'custom'],
    ]);
    const structured = run('RuntimeError(ErrorCode("bad-arg", 3))');
    expect(structured.value?.toString()).toBe('Error(ErrorCode("bad-arg", 3))');
  });

  test('the code of an ErrorCode can be a local variable (CE-3910)', async () => {
    const source = `function fromLocal() {
  let code = "not-positive"
  RuntimeError(ErrorCode(code, 1))
}
fromLocal()`;
    const r = run(source);
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('Error(ErrorCode("not-positive", 1))');
    expect(describeError(r.value!.json)).toBe('not positive: 1');
    const async = await executeEpsilAsync(new ComputeEngine(), source);
    expect(async.value?.toString()).toBe('Error(ErrorCode("not-positive", 1))');
  });

  test('the code of an ErrorCode is read where the function binds it', () => {
    // The variable of the function that made the closure, not the variable of
    // the same name at the call.
    expect(
      run(`function mk() { let code = "inner"; () => RuntimeError(ErrorCode(code, 1)) }
let code = "outer"
let g = mk()
g()`).value?.toString()
    ).toBe('Error(ErrorCode("inner", 1))');
    // The value at the time of the call.
    expect(
      run(`let code = "first"
function f() { RuntimeError(ErrorCode(code, 1)) }
code = "second"
f()`).value?.toString()
    ).toBe('Error(ErrorCode("second", 1))');
  });

  test('an assignment as the code of an ErrorCode is refused', () => {
    // As in `RuntimeError(z := "q")`: `z` does not change.
    expect(
      run(`let z = "p"
let e = RuntimeError(ErrorCode(z := "q", 1))
z`).value?.toString()
    ).toBe('"p"');
    expect(
      run(`let z = "p"
RuntimeError(ErrorCode(z := "q", 1))`).value?.toString()
    ).toContain('"assignment-in-operand", "z"');
  });

  test('the code of an ErrorCode can be a computed string', () => {
    expect(
      run(`function f(x) {
  let kind = "neg"
  RuntimeError(ErrorCode(if x > 0 { "{kind}-value" } else { "zero" }, x))
}
[f(2), f(0)]`).value?.toString()
    ).toBe('[Error(ErrorCode("neg-value", 2)),Error(ErrorCode("zero", 0))]');
  });

  // CE-3720: the details are evaluated, as the code is. `evaluateAsync()` is
  // tested too: a detail after the first `await` must find the local variables.
  test.each([
    [
      'an interpolated string',
      `function check(x) { if x < 0 { RuntimeError(ErrorCode("negative", "value {x}")) } else { x } }
check(-2)`,
      'Error(ErrorCode("negative", "value -2"))',
      'negative: value -2',
    ],
    [
      'a local variable',
      `function f() { let at = 7; RuntimeError(ErrorCode("not-positive", at)) }
f()`,
      'Error(ErrorCode("not-positive", 7))',
      'not positive: 7',
    ],
    [
      'a variable that a closure captured',
      `function mk() { let d = "inner"; () => RuntimeError(ErrorCode("c", d, "is {d}")) }
let d = "outer"
let g = mk()
g()`,
      'Error(ErrorCode("c", "inner", "is inner"))',
      'c: inner, is inner',
    ],
    [
      'the rest variable of a pattern',
      `match [1, 2, 3] { [a, ...r] => RuntimeError(ErrorCode("c", a, r)); _ => 0 }`,
      'Error(ErrorCode("c", 1, 2, 3))',
      'c: 1, 2, 3',
    ],
    [
      'an expression that gives an error, which is the result',
      'RuntimeError(ErrorCode("neg", ln("a")))',
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")',
      'expected `number`, got `string` at `a`',
    ],
  ])(
    'a detail of an ErrorCode is evaluated: %s',
    async (_, source, value, message) => {
      const sync = run(source);
      const async = await executeEpsilAsync(new ComputeEngine(), source);
      for (const r of [sync, async]) {
        expect(r.diagnostics).toEqual([]);
        expect(r.value?.toString()).toBe(value);
        expect(describeError(r.value!.json)).toBe(message);
      }
    }
  );

  test('a detail of an ErrorCode is computed once', async () => {
    const source = `let n = 0
function tick() scope { n = n + 1; n }
let e = ErrorCode("r", tick())
[e, e, n]`;
    const value = '[ErrorCode("r", 1),ErrorCode("r", 1),1]';
    expect(run(source).value?.toString()).toBe(value);
    const async = await executeEpsilAsync(new ComputeEngine(), source);
    expect(async.value?.toString()).toBe(value);
  });

  test('an assignment as a detail of an ErrorCode is refused', () => {
    expect(
      run(`let z = 1
let e = RuntimeError(ErrorCode("q", z := 2))
z`).value?.toString()
    ).toBe('1');
    expect(
      run(`let z = 1
RuntimeError(ErrorCode("q", z := 2))`).value?.toString()
    ).toContain('"assignment-in-operand", "z"');
  });

  // CE-3154: the failing arm made the type of the whole `if` `never`, so a
  // record field computed by such a function was typed `never`, and a
  // callback that captured the record refused it.
  test('a field computed by a function that can fail keeps its type', () => {
    const r = run(`type alias key = record{n: integer, d: integer}
function inv(a: integer, m: integer) -> integer {
  if gcd(a, m) != 1 { RuntimeError("not-invertible") } else { modularInverse(a, m) }
}
function mk(n: integer) -> key { {n, d: inv(17, 3120)} }
dec(k: key, c: integer) = powerMod(c, k.d, k.n)
let k = mk(3233)
[65] |> map(m => dec(k, m), _)`);
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('[588]');
  });

  test('a function with a failing branch has the type of its other branch', () => {
    const r = run(
      'function inv(a: integer) -> integer { if a > 1 { RuntimeError("x") } else { 2 } }\ninv'
    );
    expect(r.value?.type.toString()).toBe('(a: integer) -> integer');
  });
});
