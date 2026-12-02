import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-2199: a constructor function whose declared result is its own type
// (`function P(r: real) -> P { (r, 2 * r) }`) returns the payload from its
// body. The constructor checks the payload against the definition of the
// type and tags it; the declared result does not check the payload against
// the nominal type. `P(3)` gave an `incompatible-type` error.
//

function run(source: string): { value: string; diagnostics: number } {
  const r = executeEpsil(new ComputeEngine(), source);
  return { value: r.value.toString(), diagnostics: r.diagnostics.length };
}

const P = `type P = tuple<x: real, y: real>
function P(r: real) -> P { (r, 2 * r) }
`;

describe('a constructor function declared of its own type', () => {
  test('a tuple payload makes a value of the type', () => {
    expect(run(`${P}P(3)`)).toEqual({ value: 'P(3, 6)', diagnostics: 0 });
  });

  test('the same function with no declared result', () => {
    expect(
      run(`type P = tuple<x: real, y: real>
function P(r: real) { (r, 2 * r) }
P(3)`)
    ).toEqual({ value: 'P(3, 6)', diagnostics: 0 });
  });

  test('a record payload makes a value of the type', () => {
    expect(
      run(`type Q = record{x: real, y: real}
function Q(r: real) -> Q { {x -> r, y -> 2 * r} }
Q(3)`)
    ).toEqual({ value: 'Q({"x" -> 3, "y" -> 6})', diagnostics: 0 });
  });

  test('the value has the fields of the type', () => {
    expect(run(`${P}let q: P = P(3)\nq.y`)).toEqual({
      value: '6',
      diagnostics: 0,
    });
  });

  test('a numeric evaluation', () => {
    expect(run(`${P}N(P(1/4))`)).toEqual({
      value: 'P(0.25, 0.5)',
      diagnostics: 0,
    });
  });

  test('a payload outside the definition is an error of the definition', () => {
    expect(
      run(`type P = tuple<x: real, y: real>
function P(r: real) -> P { (r, "a") }
P(3)`).value
    ).toBe(
      'Error(ErrorCode("incompatible-type", "tuple<x: real, y: real>", "tuple<integer, string>"), (3, "a"))'
    );
  });

  test('another function declared of the type still requires a value of it', () => {
    // A tuple is not a value of the nominal type.
    expect(
      run(`${P}function f(r: real) -> P { (r, 2 * r) }
f(3)`).value
    ).toBe(
      'Error(ErrorCode("incompatible-type", "P", "tuple<integer, integer>"), (3, 6))'
    );
  });

  test('one literal that is the constructor and an ordinary function', () => {
    // The constructor gives the payload of its literal; the ordinary
    // function still checks its declared result, before and after a call of
    // the constructor with the same argument.
    const ce = new ComputeEngine();
    ce.declareType('P', 'tuple<x: real, y: real>');
    const literal = ce.box([
      'Function',
      ['Typed', ['Tuple', 'r', ['Multiply', 2, 'r']], "'P'"],
      ['Typed', 'r', "'real'"],
    ]);
    ce.assign('P', literal);
    ce.assign('f', literal);
    const error =
      'Error(ErrorCode("incompatible-type", "P", "tuple<integer, integer>"), (3, 6))';
    expect(ce.box(['f', 3]).evaluate().toString()).toBe(error);
    expect(ce.box(['P', 3]).evaluate().toString()).toBe('P(3, 6)');
    expect(ce.box(['f', 3]).evaluate().toString()).toBe(error);
  });

  test('a call of the ordinary function in the body of the constructor', () => {
    // `P(1)` calls `f(0)`, an application of the same literal through the
    // ordinary function: its declared result is checked.
    const ce = new ComputeEngine();
    ce.declareType('P', 'tuple<x: real, y: real>');
    const literal = ce.box([
      'Function',
      [
        'Typed',
        [
          'If',
          ['Greater', 'r', 0],
          ['f', ['Subtract', 'r', 1]],
          ['Tuple', 'r', ['Multiply', 2, 'r']],
        ],
        "'P'",
      ],
      ['Typed', 'r', "'real'"],
    ]);
    ce.assign('P', literal);
    ce.assign('f', literal);
    expect(ce.box(['P', 0]).evaluate().toString()).toBe('P(0, 0)');
    expect(ce.box(['P', 1]).evaluate().isValid).toBe(false);
  });

  test('the compiled constructor gives the value of the interpreter', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'real');
    executeEpsil(
      ce,
      `${P}function mk(t: real) { P(t) }
function rd(t: real) { let v = P(t); v.x + v.y }`
    );
    const mk: any = compile(ce.box(['mk', 't']), {
      to: 'javascript',
      fallback: false,
    } as any);
    expect(mk.run({ t: 2 })).toEqual({ x: 2, y: 4 });
    expect(ce.box(['mk', 't']).subs({ t: 2 }).evaluate().toString()).toBe(
      'P(2, 4)'
    );
    const rd: any = compile(ce.box(['rd', 't']), {
      to: 'javascript',
      fallback: false,
    } as any);
    expect(rd.run({ t: 2 })).toBe(6);
  });
});
