import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';
import { epsilSignatureHelp } from '../../src/epsil/signature-help';

//
// CE-2940: a function written with an empty parameter list has no
// parameter, also when its body mentions a placeholder `_`. The `_` of a
// callback (`map(_ + 1, xs)`) made the function a function of `_1`, and a
// call `f()` gave a function. (The `_` of a `match` pattern is CE-2942.)
// The parser gives such a literal the signature string `"() -> unknown"`
// as its parameter operand, so the engine does not read the placeholders
// of the body as its parameters.
//

function run(source: string): { value: string; codes: string[] } {
  const r = executeEpsil(new ComputeEngine(), source);
  return {
    value: r.value.toString(),
    codes: r.diagnostics.map((d) => String(d.message[3] ?? d.message[0])),
  };
}

describe('a function with no parameter whose body mentions `_`', () => {
  test('a `function` with a callback written with `_`', () => {
    expect(run('function f() { map(_ + 1, [1, 2]) }\nf()')).toEqual({
      value: '[2,3]',
      codes: [],
    });
  });

  test('a `let` before the callback', () => {
    expect(
      run('function f() {\n  let a = 1\n  map(_ + a, [1, 2])\n}\nf()').value
    ).toBe('[2,3]');
  });

  test('a declared result type', () => {
    expect(
      run('function f() -> list<integer> { map(_ + 1, [1, 2]) }\nf()').value
    ).toBe('[2,3]');
  });

  test('an effect specifier', () => {
    expect(run('function f() pure { map(_ + 1, [1, 2]) }\nf()')).toEqual({
      value: '[2,3]',
      codes: [],
    });
    // The `_` of a destructuring is not a placeholder of the engine, but the
    // parser gives the literal the signature string too.
    expect(run('function f() pure { let (a, _) = (1, 2); a }\nf()')).toEqual({
      value: '1',
      codes: [],
    });
  });

  test('a lambda `() => …`', () => {
    expect(run('let h = () => map(_ + 1, [1, 2])\nh()').value).toBe('[2,3]');
  });

  test('a lambda passed as an argument', () => {
    expect(
      run('function g(k) { k() }\ng(() => map(_ * 2, [1, 2]))').value
    ).toBe('[2,4]');
  });

  test('a definition in math form `f() := …`', () => {
    expect(run('f() := map(_ + 1, [1, 2])\nf()').value).toBe('[2,3]');
  });

  test('a predicate that reads a local', () => {
    expect(
      run('function f() {\n  let a = 2\n  filter([1, 2, 3], _ > a)\n}\nf()')
        .value
    ).toBe('[3]');
  });

  test('a call with an argument is refused', () => {
    expect(run('function f() { map(_ + 1, [1, 2]) }\nf(5)').codes).toContain(
      'unexpected-argument'
    );
  });
});

describe('the lowering of a function with no parameter', () => {
  const literal = (source: string) =>
    JSON.stringify(parseEpsil(source)[0]).includes('() -> unknown');

  test('a body with a placeholder has the signature string', () => {
    expect(literal('function f() { map(_ + 1, [1, 2]) }')).toBe(true);
    expect(literal('let h = () => map(_ + 1, [1, 2])')).toBe(true);
  });

  test('a body with no placeholder has none', () => {
    expect(literal('function f() { map(x => x + 1, [1, 2]) }')).toBe(false);
    // The `_` of a pipe stage belongs to the stage.
    expect(literal('function f() { [1, 2] |> _ * 2 }')).toBe(false);
  });

  test('a function with a parameter has none', () => {
    expect(literal('function f(y) { map(_ + y, [1, 2]) }')).toBe(false);
  });

  test('the lambda is written back with its empty parameter list', () => {
    const source = 'let h = () => map(_ + 1, [1, 2])\nh()';
    expect(serializeEpsil(parseEpsil(source)[0])).toBe(source);
  });

  test('the signature of the function has no parameter', () => {
    const source = 'function f() { map(_ + 1, [1, 2]) }\nf()';
    const help = epsilSignatureHelp(
      new ComputeEngine(),
      source,
      source.length - 1
    );
    expect(help?.signatures[0].label).toBe('f()');
  });
});
