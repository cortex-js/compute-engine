import { ComputeEngine } from '../../src/compute-engine';
import { checkSource } from '../../src/cli/check';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { withoutUnreadLocals } from '../utils';

//
// A `const` with no value is the static error `declaration-without-value`,
// with the payload `[name, "constant"]`: no assignment can give a constant
// a value, so the constant could never be read. A `let` with no value stays
// valid. The `Declare` canonical handler mints the error, so a MathJSON
// constant declaration with no value in a `Block` gives it too.
//

function checked(source: string) {
  return withoutUnreadLocals(checkSource(source).diagnostics).map((d) => ({
    message: d.message,
    at: source.slice(d.range[0], d.range[1]),
  }));
}

// The message of a static error: the kind, the description, the source of
// the statement and the code.
const MESSAGE = (name: string) => [
  'static-type-error',
  `The constant \`${name}\` is declared without a value, and no assignment can give it one: write \`const ${name} = …\`, or declare a variable with \`let ${name}\``,
  `const ${name}`,
  'declaration-without-value',
];

describe('A `const` WITH NO VALUE IS AN ERROR', () => {
  test.each([
    ['const c\nc', 'const c'],
    ['const c: integer\nc', 'const c: integer'],
    ['const c\nc = 1', 'const c'],
    ['let x = 1\nconst c\nx', 'const c'],
    ['function g() {\n  const c: integer\n  c\n}\ng()', 'const c: integer'],
    ['do {\n  const c\n  1\n}', 'const c'],
  ])('%j', (source, at) => {
    const diagnostics = checked(source);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].at).toBe(at);
    expect(JSON.stringify(diagnostics[0].message)).toContain(
      'declaration-without-value'
    );
    expect(JSON.stringify(diagnostics[0].message)).toContain(
      `The constant \`c\` is declared without a value`
    );
  });

  test('the message names the constant and the two remedies', () => {
    const [d] = checked('const rate\nrate');
    expect(d.message).toEqual(MESSAGE('rate'));
  });

  test.each([
    'const c\nc',
    // The name of a constant with no value is not a constant of the block:
    // the function statement does not give a second error,
    // `invalid-clause-definition`.
    'const f: (integer) -> integer\nfunction f(x) { x + 1 }\nf(2)',
    'const f: (integer) -> integer\nf(x) = x + 1\nf(2)',
  ])('the check and the run report it once: %j', (source) => {
    const checkedCodes = checked(source).map((d) => JSON.stringify(d.message));
    expect(checkedCodes).toHaveLength(1);
    expect(checkedCodes[0]).toContain('declaration-without-value');
    const result = executeEpsil(new ComputeEngine(), source);
    const codes = withoutUnreadLocals(result.diagnostics).map((d) =>
      JSON.stringify(d.message)
    );
    expect(codes).toHaveLength(1);
    expect(codes[0]).toContain('declaration-without-value');
  });
});

describe('A DECLARATION WITH A VALUE, OR A `let`, IS NOT REPORTED', () => {
  test.each([
    'const c = 2\nc',
    'const c: integer = 2\nc',
    'const (a, b) = (1, 2)\na + b',
    'let x: integer\nx = 3\nx',
    'let x\nx = 3\nx',
  ])('%j', (source) => {
    expect(checked(source)).toEqual([]);
  });
});

describe('MATHJSON: A CONSTANT `Declare` WITH NO VALUE', () => {
  const ce = new ComputeEngine();
  const constant = { dict: { constant: { sym: 'True' } } };

  test('in a block, it is the error with the payload "constant"', () => {
    expect(
      ce.box(['Block', ['Declare', 'c', constant], 'c'] as never).toString()
    ).toContain('ErrorCode("declaration-without-value", "c", "constant")');
    expect(
      ce
        .box(['Block', ['Declare', 'c', "'integer'", constant], 'c'] as never)
        .toString()
    ).toContain('ErrorCode("declaration-without-value", "c", "constant")');
  });

  test('the `{dict: …}` shorthand with the string "True" is a constant', () => {
    expect(
      ce
        .box([
          'Block',
          ['Declare', 'c', { dict: { constant: 'True' } }],
          'c',
        ] as never)
        .toString()
    ).toContain('ErrorCode("declaration-without-value", "c", "constant")');
    expect(
      ce
        .box([
          'Block',
          ['Declare', 'c', { dict: { constant: true } }],
          'c',
        ] as never)
        .toString()
    ).toContain('ErrorCode("declaration-without-value", "c", "constant")');
  });

  test('a destructuring pattern is named by its first name', () => {
    expect(
      ce
        .box([
          'Block',
          ['Declare', ['Tuple', 'a', 'b'], constant],
          'a',
        ] as never)
        .toString()
    ).toContain('ErrorCode("declaration-without-value", "a", "constant")');
  });

  test('with a value, it declares the constant', () => {
    expect(
      ce
        .box([
          'Block',
          ['Declare', 'c', "'integer'", 4, constant],
          'c',
        ] as never)
        .evaluate()
        .toString()
    ).toBe('4');
    expect(
      ce
        .box([
          'Block',
          [
            'Declare',
            'c',
            "'integer'",
            { dict: { constant: { sym: 'True' }, value: 3 } },
          ],
          'c',
        ] as never)
        .evaluate()
        .toString()
    ).toBe('3');
  });

  test('a constant declared `False` with no value is a valueless local', () => {
    expect(
      ce
        .box([
          'Block',
          [
            'Declare',
            'c',
            "'integer'",
            { dict: { constant: { sym: 'False' } } },
          ],
          ['Assign', 'c', 5],
          'c',
        ] as never)
        .evaluate()
        .toString()
    ).toBe('5');
  });
});
