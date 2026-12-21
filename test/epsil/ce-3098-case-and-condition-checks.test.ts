import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { epsilDiagnosticMessage } from '../../src/epsil/diagnostic-message';

//
// CE-3098: the static check reads the cases of a `match`, which `Match`
// keeps raw, as the evaluation canonicalizes them when a case runs; and it
// warns when the condition of an `if` calls a function that nothing defines
// (`undecided-condition`).
//

/** The diagnostics of `epsil check` on `source`: the code, the source text
 * of the range and the replacement text of each fixit. */
function check(source: string): { code: string; at: string; fix?: string[] }[] {
  const { diagnostics } = checkEpsil(new ComputeEngine(), source);
  return diagnostics.map((d) => ({
    code: String(d.message[0]),
    at: source.slice(d.range[0], d.range[1]),
    ...(d.fixits === undefined ? {} : { fix: d.fixits.map((f) => f[2]) }),
  }));
}

describe('CE-3098: errors in the cases of a match', () => {
  test('a sum of strings in a case body is reported as in a function body', () => {
    expect(
      check(`function fv(v, f: string) {
  match f {
    "money" => "$" + String(v)
    _ => v
  }
}`)
    ).toEqual([
      {
        code: 'add-of-strings',
        at: '"$" + String(v)',
        fix: ['join("$", String(v))'],
      },
    ]);
  });

  test('the case body gives the diagnostic of the same body in an if', () => {
    const inMatch = check(
      'function fv(v) { match v { 1 => ln("a"); _ => 0 } }'
    );
    const inIf = check('function fv(v) { if v == 1 { ln("a") } else { 0 } }');
    expect(inMatch).toEqual(inIf);
    expect(inMatch).toHaveLength(1);
    expect(inMatch[0].at).toBe('"a"');
  });

  test('an error in a guard is reported', () => {
    expect(
      check('function fv(v) { match v { x if ln("a") > 0 => x; _ => 0 } }')
    ).toEqual([
      expect.objectContaining({ code: 'static-type-error', at: '"a"' }),
    ]);
  });

  test('a case of a nested match is read', () => {
    expect(
      check(
        'function fv(v, w) { match v { 1 => match w { 2 => "a" + "b"; _ => "" }; _ => "" } }'
      )
    ).toEqual([
      { code: 'add-of-strings', at: '"a" + "b"', fix: ['join("a", "b")'] },
    ]);
  });

  test('a pipe in a case body is read', () => {
    expect(
      check('function fv(v) { match v { 1 => [1, 2] |> filter("a"); _ => 0 } }')
    ).toEqual([
      expect.objectContaining({ code: 'static-type-error', at: '"a"' }),
    ]);
  });

  test('the capture of a case keeps the type that the case proves', () => {
    expect(
      check('function fv(v) { match v { x: integer => x + 1; _ => 0 } }')
    ).toEqual([]);
  });

  test('a case of a member of a conformance block is located in the member', () => {
    const source = `protocol P { function on(self: Self) -> string }
type S = tuple<real>
type S is P { function on(self: S) -> string { match 1 { 1 => "a" + "b"; _ => "" } } }`;
    expect(check(source)).toEqual([
      { code: 'add-of-strings', at: '"a" + "b"', fix: ['join("a", "b")'] },
    ]);
  });

  test.each([
    ['the last statement', 'fv(1)'],
    ['a statement that is not the last', 'fv(1)\n0'],
  ])('the run reports the error once, for a call in %s', (_name, calls) => {
    const { diagnostics } = executeEpsil(
      new ComputeEngine(),
      `function fv(v) { match v { 1 => "a" + "b"; _ => "" } }\n${calls}`
    );
    expect(diagnostics.map((d) => d.message[0])).toEqual(['add-of-strings']);
  });
});

describe('CE-3098: an if whose condition calls an unknown function', () => {
  test('a conditional expression is reported, with no suggestion', () => {
    const source = 'g(x) = "{x}" if isInteger(x) else "{N(x)}"\ng(2)';
    const { diagnostics } = checkEpsil(new ComputeEngine(), source);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe('warning');
    expect(diagnostics[0].message).toEqual([
      'undecided-condition',
      'isInteger',
      '',
    ]);
    expect(source.slice(diagnostics[0].range[0], diagnostics[0].range[1])).toBe(
      'isInteger(x)'
    );
    expect(epsilDiagnosticMessage(diagnostics[0])).toBe(
      '`isInteger` is not a function of the library or of the program: when the condition calls it, the condition is neither true nor false and stays unevaluated'
    );
  });

  test('a close library name is suggested, and the run warns once', () => {
    const source = 'if isPrme(3) { 1 } else { 2 }';
    expect(check(source)).toEqual([
      { code: 'undecided-condition', at: 'isPrme(3)' },
    ]);
    const { diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics.map((d) => d.message)).toEqual([
      ['undecided-condition', 'isPrme', 'isPrime'],
    ]);
    expect(epsilDiagnosticMessage(diagnostics[0])).toMatch(
      /Did you mean `isPrime`\?$/
    );
  });

  test('an operand of && in the condition is reported', () => {
    expect(check('if isPrime(3) && foo(2) { 1 } else { 2 }')).toEqual([
      { code: 'undecided-condition', at: 'foo(2)' },
    ]);
  });

  test('the condition of a while is reported', () => {
    expect(check('let i = 0\nwhile foo(i) { i += 1 }')).toEqual([
      { code: 'undecided-condition', at: 'foo(i)' },
    ]);
  });

  test('an if in a case of a match is reported', () => {
    expect(
      check('function fv(v) { match v { 1 => (1 if foo(v) else 2); _ => 0 } }')
    ).toEqual([{ code: 'undecided-condition', at: 'foo(v)' }]);
  });

  test.each([
    ['a library function', 'if isPrime(3) { 1 } else { 2 }'],
    ['a function defined later', 'f(x) = (1 if r(x) else 2)\nr(x) = x > 0'],
    ['a parameter', 'function g(h) { if h(1) { 1 } else { 2 } }'],
    ['a function value', 'let p = (x) => x > 1\nif p(2) { 1 } else { 2 }'],
    ['a comparison', 'if foo(2) > 1 { 1 } else { 2 }'],
    ['an operand after `true ||`', 'if true || foo(2) { 1 } else { 2 }'],
    ['an operand after `false &&`', 'if false && foo(2) { 1 } else { 2 }'],
  ])('%s is not reported', (_name, source) => {
    expect(check(source)).toEqual([]);
  });

  test('a function of the host is not reported', () => {
    const ce = new ComputeEngine();
    ce.declare('hostTest', {
      signature: '(integer) -> boolean',
      evaluate: () => ce.True,
    });
    expect(
      checkEpsil(ce, 'if hostTest(3) { 1 } else { 2 }').diagnostics
    ).toEqual([]);
  });
});
