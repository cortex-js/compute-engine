import { ComputeEngine } from '../../src/compute-engine';
import { checkSource } from '../../src/cli/check';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { epsilDiagnosticMessage } from '../../src/epsil/diagnostic-message';
import type { ParsingDiagnostic } from '../../src/epsil/diagnostics';

/** The code, the text and the source line of each error. */
function errors(diagnostics: readonly ParsingDiagnostic[], source: string) {
  return diagnostics
    .filter((d) => d.severity === 'error')
    .map((d) => [
      d.code ?? d.message[0],
      epsilDiagnosticMessage(d),
      source.slice(0, d.range[0]).split('\n').length,
    ]);
}

function check(source: string) {
  return errors(checkSource(source).diagnostics, source);
}

function run(source: string) {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  return { value: value.toString(), errors: errors(diagnostics, source) };
}

const EXTENDS_GENERIC = (name: string) =>
  `Generic clause unsupported — \`${name}\` is defined by a generic function; it cannot be extended with clauses`;
const ADDS_GENERIC = (name: string) =>
  `Generic clause unsupported — A generic clause cannot be added to \`${name}\`, which is already defined; generic functions are single-clause`;

describe('CE-4082: A SECOND CLAUSE OF A GENERIC FUNCTION', () => {
  const WITNESS =
    'function id(x: T) -> T where T { x }\nfunction id(x: integer) { 3 }\n';
  const CODE = 'generic-clause-unsupported';

  test('the witness: the check gives the error of the run', () => {
    const expected = [[CODE, EXTENDS_GENERIC('id'), 2]];
    expect(check(WITNESS)).toEqual(expected);
    const ran = run(WITNESS);
    // One report, and the value of the last statement is the error.
    expect(ran.errors).toEqual(expected);
    expect(ran.value).toContain(CODE);
  });

  test('a note shows the first definition', () => {
    const [d] = checkSource(WITNESS).diagnostics;
    expect(WITNESS.slice(d.range[0], d.range[1])).toBe(
      'function id(x: integer) { 3 }'
    );
    const [start, end] = d.notes![0].range!;
    expect(WITNESS.slice(start, end)).toBe(
      'function id(x: T) -> T where T { x }'
    );
  });

  test.each([
    [
      'the generic definition is the second one',
      'function id(x: integer) { 3 }\nfunction id(x: T) -> T where T { x }\n1',
      ADDS_GENERIC('id'),
      2,
    ],
    [
      'two generic definitions',
      'function id<T>(x: T) -> T { x }\nfunction id<T>(y: T) -> T { y }\n1',
      EXTENDS_GENERIC('id'),
      2,
    ],
    [
      'an ordinary clause after a refused generic one is accepted',
      'function f(x: integer) { 3 }\nfunction f(x: T) -> T where T { x }\nfunction f(x: string) { 4 }\n1',
      ADDS_GENERIC('f'),
      2,
    ],
    [
      'an assignment between the two leaves the function defined',
      'function f(x: integer) { 3 }\nf = (x) => 42\nfunction f(x: T) -> T where T { x }\n1',
      ADDS_GENERIC('f'),
      3,
    ],
    [
      'a name declared with a generic signature',
      'let f: (T) -> T where T\nfunction f(x) { x }\nfunction f(x: integer) { 3 }\n1',
      EXTENDS_GENERIC('f'),
      3,
    ],
    [
      'the name of a library function',
      'function sort(x: T) -> T where T { x }\nfunction sort(x: string) { 2 }\n1',
      EXTENDS_GENERIC('sort'),
      2,
    ],
    [
      'a definition with a documentation comment',
      '/// Doc.\nfunction f(x: T) -> T where T { x }\nfunction f(x: string) { 2 }\n1',
      EXTENDS_GENERIC('f'),
      3,
    ],
  ])('%s', (_, source, text, line) => {
    const expected = [[CODE, text, line]];
    expect(check(source)).toEqual(expected);
    expect(run(source)).toEqual({ value: '1', errors: expected });
  });

  test.each([
    ['one generic definition', 'function f<T>(x: T) -> T { x }\nf(2)', '2'],
    [
      'clauses that shadow a generic library function',
      'function sort(x: integer) { 1 }\nfunction sort(x: string) { 2 }\nsort("a")',
      '2',
    ],
    [
      'one definition of a name declared with a generic signature',
      'let f: (T) -> T where T\nfunction f(x) { x }\nf(2)',
      '2',
    ],
  ])('no error: %s', (_, source, value) => {
    expect(check(source)).toEqual([]);
    expect(run(source)).toEqual({ value, errors: [] });
  });

  test.each([
    [
      // The effects of the first definition refuse it, so the generic one is
      // the only definition of the name.
      'its effects',
      'function f(x: integer) pure -> integer { print(1); 3 }\nfunction f(x: T) -> T where T { x }\nf("a")',
    ],
    [
      'an attribute that a generic function cannot have',
      'hold function f(x: T) -> T where T { x }\nfunction f(x: string) { 2 }\nf("a")',
    ],
    [
      'a parameter type that its declaration does not allow',
      'let f: (T) -> T where T\nfunction f(x: integer) { 3 }\nfunction f(x) { x }\nf(2)',
    ],
    [
      'a number of parameters that its declaration does not allow',
      'let f: (T) -> T where T\nfunction f(x, y) { x }\nfunction f(x) { x }\nf(2)',
    ],
    [
      'a type of the same name',
      'type id = tuple<x: integer>\nfunction id(x: T) -> T where T { x }\nfunction id(x: integer) { 3 }\n1',
    ],
  ])('a first definition refused for %s is not a first clause', (_, source) => {
    expect(check(source).map(([code]) => code)).not.toContain(CODE);
    expect(JSON.stringify(run(source))).not.toContain('Generic clause');
  });

  test('each definition after a generic function has one error', () => {
    const source =
      'function f(x: T) -> T where T { x }\nfunction f(x: integer) { 3 }\nfunction f(y: integer) { 4 }\n1';
    const expected = [2, 3].map((line) => [CODE, EXTENDS_GENERIC('f'), line]);
    expect(check(source)).toEqual(expected);
    expect(run(source).errors).toEqual(expected);
  });

  test('a call in an earlier function is checked against the first definition', () => {
    const source =
      'function g(x) { w(x, 1, 2) }\nfunction w<T>(x: T) -> T { x }\nfunction w<U>(x: U) -> U { x }\n2';
    expect(check(source).map(([code, , line]) => [code, line])).toEqual([
      ['unexpected-argument', 1],
      [CODE, 3],
    ]);
  });

  test('the note shows the first definition that is accepted', () => {
    const source =
      'function f(x: integer) pure -> integer { print(1); 3 }\nfunction f(x: T) -> T where T { x }\nfunction f(x: string) { 4 }\n1';
    const d = checkSource(source).diagnostics.find((d) => d.code === CODE)!;
    const [start, end] = d.notes![0].range!;
    expect(source.slice(start, end)).toBe(
      'function f(x: T) -> T where T { x }'
    );
  });

  test('a second definition refused for an attribute has that error only', () => {
    const source =
      'function f(x: integer) { 3 }\nhold function f(x: T) -> T where T { x }\n1';
    expect(check(source)).toEqual([]);
    const ran = run(source).errors;
    expect(ran).toHaveLength(1);
    expect(ran[0][1]).toContain('cannot be a hold function');
  });

  test('a name that an earlier program on the engine defines', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function f(x: integer) { 3 }');
    const source =
      'function f(x: T) -> T where T { x }\nfunction f(x: string) { 4 }\n1';
    const expected = [[CODE, ADDS_GENERIC('f'), 1]];
    // The check leaves the definition of the engine as it was.
    for (const _ of [1, 2])
      expect(errors(checkEpsil(ce, source).diagnostics, source)).toEqual(
        expected
      );
    expect(executeEpsil(ce, 'f(1)').value.toString()).toBe('3');
    expect(errors(executeEpsil(ce, source).diagnostics, source)).toEqual(
      expected
    );
    expect(executeEpsil(ce, 'f("a")').value.toString()).toBe('4');
  });

  test('one definition of a name that an earlier program defines', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function f(x: T) -> T where T { x }');
    const source = 'function f(x: integer) { 3 }\n1';
    const expected = [[CODE, EXTENDS_GENERIC('f'), 1]];
    expect(errors(checkEpsil(ce, source).diagnostics, source)).toEqual(
      expected
    );
    expect(errors(executeEpsil(ce, source).diagnostics, source)).toEqual(
      expected
    );
    expect(executeEpsil(ce, 'f("a")').value.toString()).toBe('"a"');
  });
});
