import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { checkSource } from '../../src/cli/check';

//
// A program with a parse error gets the static check on its top-level
// statements that hold no error and read no name that a statement with an
// error may bind (CE-2184).
//

function codes(source: string): [string, number][] {
  return checkEpsil(new ComputeEngine(), source).diagnostics.map((d) => [
    d.message[0] as string,
    d.range[0],
  ]);
}

describe('the statements that hold no error are checked', () => {
  test.each([
    [
      'the error last',
      'let a: integer = "one"\nlet b: string = 2 + 3\nlet c = (1 + 2',
      [
        ['closing-bracket-expected', 53],
        ['static-type-error', 0],
        ['static-type-error', 23],
      ],
    ],
    [
      'the error first',
      'let c = (1 + 2\nlet a: integer = "one"\nlet b: string = 2 + 3',
      [
        ['closing-bracket-expected', 8],
        ['static-type-error', 15],
        ['static-type-error', 38],
      ],
    ],
    [
      'the error in the middle',
      'let a: integer = "one"\nlet c = (1 + 2\nlet b: string = 2 + 3',
      [
        ['closing-bracket-expected', 31],
        ['static-type-error', 0],
        ['static-type-error', 38],
      ],
    ],
  ])('%s', (_, source, expected) => {
    expect(codes(source)).toEqual(expected);
  });

  test('executeEpsil and epsil check report the same, and nothing runs', () => {
    const source = 'let a: integer = "one"\nlet c = (1 + 2';
    const r = executeEpsil(new ComputeEngine(), source);
    expect(r.value.json).toBe('Nothing');
    expect(r.diagnostics.map((d) => d.message[0])).toEqual([
      'closing-bracket-expected',
      'static-type-error',
    ]);
    expect(checkSource(source).diagnostics.map((d) => d.message[0])).toEqual([
      'closing-bracket-expected',
      'static-type-error',
    ]);
  });
});

describe('a call of a function that a statement with an error defines', () => {
  test('is not checked against the definition of the engine', () => {
    // On a shared engine, `g` still has the definition of an earlier run.
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function g(x: real) { x + 1 }');
    const r = checkEpsil(
      ce,
      'function g(x: real) { "a" + x + }\nlet h: string = g(1)'
    );
    expect(r.diagnostics.map((d) => d.message[0])).not.toContain(
      'static-type-error'
    );
  });
});

describe('the text scan for bindings', () => {
  test('skips comments and strings', () => {
    expect(
      codes('// let a = 0\nlet a: integer = "one"\nlet c = (1 + 2')
    ).toEqual([
      ['closing-bracket-expected', 44],
      ['static-type-error', 13],
    ]);
  });

  test('skips a nested block comment', () => {
    expect(
      codes(
        '/* a /* b */ let a = 0 */\nlet a: integer = "one"\nlet c = (1 + 2'
      ).map(([code]) => code)
    ).toEqual(['closing-bracket-expected', 'static-type-error']);
  });

  test('skips a string of several lines', () => {
    expect(
      codes(
        'let s = """\nlet a = 0\n\\q"""\nlet a: integer = "one"\nlet c = (1 + 2'
      ).map(([code]) => code)
    ).toContain('static-type-error');
  });

  test.each([
    [
      'a name in backticks',
      'let `z`: list< = 0\nlet spacer = 0\nlet q: string = `z`',
    ],
    [
      'a name with a subscript',
      'let x₁: list< = 0\nlet spacer = 0\nlet q: string = x₁',
    ],
    ['a type name', 'type alias T = integer\n)\nlet spacer = 0\nlet x: T = 1'],
  ])('reads %s', (_, source) => {
    expect(codes(source).map(([code]) => code)).not.toContain(
      'static-type-error'
    );
  });

  test('reads a name that is not ASCII', () => {
    expect(
      codes('let α = foo(\nlet q: string = α').map(([code]) => code)
    ).not.toContain('static-type-error');
  });
});

describe('a statement whose types are a guess is not checked', () => {
  test.each([
    // The type of `z` is unknown; `z` as an unknown name is a number.
    ['a read of a name the error binds', 'let z = foo(\nlet q: string = z'],
    [
      'a function before it that reads the name',
      'function f() { g + 1 }\nlet g = (1\nlet h: string = f()',
    ],
    // `+` took the `let` of the next line, and the error is between the
    // two statements.
    ['a statement next to the error', 'let z = "abc" +\nlet q: string = z'],
    ['a name assigned in the broken text', 'let xs = []\nxs = [1\nxs += [2]'],
    [
      'a name that a destructuring of the name binds',
      'let z = foo(\nlet (a, b) = z\nlet q: string = a',
    ],
  ])('%s', (_, source) => {
    expect(codes(source).map(([code]) => code)).not.toContain(
      'static-type-error'
    );
    expect(codes(source).map(([code]) => code)).not.toContain(
      'add-to-one-element-list'
    );
  });
});
