import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// A user binding shadows a library name, whichever spelling the name has
// (user decision 2026-09-27; `src/epsil/docs/naming.md`, "User names and
// shadowing"). Two groups of capitalized names ignored the binding, with no
// diagnostic:
//
// - The interned constants (`Pi`, `ExponentialE`, …): the engine hands out
//   one shared symbol per name, bound at startup to the library definition,
//   and returned it without looking the name up
//   (`createSymbolExpression`, `engine-expression-entrypoints.ts`).
// - The heads canonicalization folds by name (`Square(3)` → `9`, `Divide(3,
//   4)` → `3/4`): the short path skips the definition lookup
//   (`makeNumericFunction` and the literal fold in `boxFunction`,
//   `boxed-expression/box.ts`).
//
function run(source: string): string {
  const r = executeEpsil(new ComputeEngine(), source);
  return r.value.toString();
}

// A binding in a NESTED scope (a block, a function body) shadows an interned
// constant. At the top level of a program, a `let` of a library constant whose
// name results carry in MathJSON (`Pi`, `ExponentialE`) is refused, as
// `ce.declare('Pi', …)` is: see the next group.
describe('a user binding shadows an interned library constant', () => {
  test.each([
    ['let x = 1\ndo { let Pi = 3; Pi }', '3'],
    ['let x = 1\ndo { let Pi = 3; Pi + 1 }', '4'],
    ['function g() { let Pi = 3\n Pi }\ng()', '3'],
    ['let x = 1\ndo { let ExponentialE = 3; ExponentialE }', '3'],
    // The absence markers `Nothing`, `Missing` and `Undefined` are the
    // exception: a binding of one is an error
    // (`test/epsil/absence-marker-binding.test.ts`).
  ])('%j', (source, value) => {
    expect(run(source)).toBe(value);
  });

  test('the library constant is unchanged where nothing shadows it', () => {
    const ce = new ComputeEngine();
    expect(ce.box('Pi')).toBe(ce.Pi);
    expect(run('let x = 3\nsin(Pi / 2)')).toBe('1');
    // A binding in one engine does not leak into another.
    const other = new ComputeEngine();
    executeEpsil(other, 'let Pi = 3');
    expect(new ComputeEngine().box('Pi').N().re).toBeCloseTo(Math.PI, 12);
  });
});

// A top-level `let` of `Pi` would bind it in the global scope, where the
// MathJSON name `"Pi"` of a result built with the library π would read the
// user value when boxed again. It is refused with a run-time error, and `Pi`
// stays π.
describe('a top-level binding of a library constant is refused', () => {
  test.each([
    ['let Pi = 3\nPi', 'pi', 'Pi'],
    ['let Pi = 3\nPi + 1', '1 + pi', 'Pi'],
    // The plain-text serializer quotes a multi-letter symbol name.
    ['const GoldenRatio = 3\nGoldenRatio', '"GoldenRatio"', 'GoldenRatio'],
  ])('%j', (source, value, name) => {
    const r = executeEpsil(new ComputeEngine(), source);
    expect(r.value.toString()).toBe(value);
    expect(r.diagnostics.map((d) => d.message)).toEqual([
      [
        'runtime-error',
        `Cannot declare \`${name}\` in the global scope: it is a library constant (declare it in a nested scope)`,
        '',
        `Cannot declare \`${name}\` in the global scope: it is a library constant (declare it in a nested scope)`,
      ],
    ]);
  });

  // `e` and `i` are input spellings: they box to `ExponentialE` and to the
  // complex literal `0 + 1i`, so no result carries them, and a program can
  // use them as variables.
  test.each([
    ['let e = 3\ne^2', '9'],
    ['let i = 1\ni + 1', '2'],
  ])('%j', (source, value) => {
    expect(run(source)).toBe(value);
  });
});

describe('a user function shadows a head that canonicalization folds', () => {
  test.each([
    ['function Square(x) { x + 100 }\nSquare(3)', '103'],
    ['function Sqrt(x) { x + 100 }\nSqrt(4)', '104'],
    ['function Negate(x) { x + 100 }\nNegate(3)', '103'],
    ['function Exp(x) { x + 100 }\nExp(1)', '101'],
    ['function Ln(x) { x + 100 }\nLn(1)', '101'],
    ['function Divide(x, y) { x + y + 100 }\nDivide(3, 4)', '107'],
    ['function Power(x, y) { 100 }\nPower(3, 4)', '100'],
  ])('%j', (source, value) => {
    expect(run(source)).toBe(value);
  });

  test('a math-style definition of a library head is refused', () => {
    // `Square(x) = …` would replace `Square` for every later computation on
    // the engine, so it is the parse error `assignment-to-library-function`;
    // the `function` statement above is the way to shadow it.
    const r = executeEpsil(
      new ComputeEngine(),
      'Square(x) = x + 100\nSquare(3)'
    );
    expect(r.diagnostics.map((d) => d.message)).toEqual([
      ['assignment-to-library-function', 'Square'],
    ]);
  });

  test('the library operator folds where nothing shadows it', () => {
    expect(run('Square(3)')).toBe('9');
    expect(run('Negate(3)')).toBe('-3');
    expect(run('Divide(3, 4)')).toBe('3/4');
    expect(run('sqrt(4)')).toBe('2');
  });

  test('a parameter named like a folded head is the argument', () => {
    // The parameter is declared on its first reference, so the body is boxed
    // while the lookup still finds the library `Square`.
    expect(run('((Square) => Square(3))(x => x + 100)')).toBe('103');
  });

  test('compiled code calls the user function of a shadowed head', () => {
    // The target lowers `Square` as the library operator (`y * y`), which is
    // not what the interpreter calls. The compiled code calls the user
    // function instead, as for a user function with another name.
    const ce = new ComputeEngine();
    ce.declare('y', 'real');
    ce.box([
      'DefineFunction',
      'Square',
      ['Function', ['Add', 'x', 100], 'x'],
    ]).evaluate();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const f = compile(ce.box(['Square', 'y']));
      expect(f.success).toBe(true);
      expect(f.run!({ y: 2 })).toBe(102);
    } finally {
      warn.mockRestore();
    }
    const plain = new ComputeEngine();
    plain.declare('y', 'real');
    expect(compile(plain.box(['Square', 'y'])).success).toBe(true);
  });

  test('the box route agrees', () => {
    const ce = new ComputeEngine();
    ce.box([
      'DefineFunction',
      'Square',
      ['Function', ['Add', 'x', 100], 'x'],
    ]).evaluate();
    expect(ce.box(['Square', 3]).evaluate().toString()).toBe('103');
  });
});

// A call bound to a definition that a program made for a library name is
// written as a call of that name: the notation of the library operator
// (`2^2` for `Square`) shows another operator, and its LaTeX reads back as
// that operator (CE-2714).
describe('a call of a program definition of a library name displays as a call', () => {
  test.each([
    [
      'type Square = tuple<side: real>\nSquare(2)',
      'Square(2)',
      '\\operatorname{Square}(2)',
    ],
    [
      'type Sqrt = tuple<a: real>\n[Sqrt(4), Sqrt(9)]',
      '[Sqrt(4),Sqrt(9)]',
      '\\bigl\\lbrack\\operatorname{Sqrt}(4), \\operatorname{Sqrt}(9)\\bigr\\rbrack',
    ],
    [
      'type Square = tuple<side: real>\nfunction unit() { Square(1) }\nunit()',
      'Square(1)',
      '\\operatorname{Square}(1)',
    ],
    [
      'function Sqrt(x) { x + 100 }\n(y) => Sqrt(y)',
      '(y) => Sqrt(y)',
      'y\\mapsto\\operatorname{Sqrt}(y)',
    ],
    [
      'function Sqrt(x: real) -> real { x + 100 }\nfunction Sqrt(x: string) -> real { 1 }\n(y) => Sqrt(y)',
      '(y) => Sqrt(y)',
      'y\\mapsto\\operatorname{Sqrt}(y)',
    ],
  ])('%j', (source, text, latex) => {
    const ce = new ComputeEngine();
    const r = executeEpsil(ce, source);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe(text);
    expect(r.value.latex).toBe(latex);
  });

  test('a value in a dictionary', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      'type Square = tuple<side: real>\n{"a" -> Square(2)}'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('{"a" -> Square(2)}');
    expect(r.value.latex).toBe(
      '\\operatorname{Dictionary}(\\operatorname{KeyValuePair}(\\text{a}, \\operatorname{Square}(2)))'
    );
  });

  test('the LaTeX reads back as a call of the program definition', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(ce, 'type Square = tuple<side: real>\nSquare(2)');
    const back = ce.parse(r.value.latex);
    expect(back.json).toEqual(['Square', 2]);
    expect(back.type.toString()).toBe('Square');
  });

  test('a function value assigned to a library name', () => {
    const ce = new ComputeEngine();
    ce.assign('Sqrt', ce.parse('x \\mapsto x+1'));
    const call = ce.box(['Sqrt', 'q']);
    expect(call.toString()).toBe('Sqrt(q)');
    expect(call.latex).toBe('\\operatorname{Sqrt}(q)');
  });

  test('a parameter named like a library operator is spelled as its calls', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Add', ['Sin', 0], ['Sin', 'x']], 'Sin']);
    expect(f.toString()).toBe('("Sin") => Sin(x) + Sin(0)');
    expect(f.latex).toBe(
      '\\mathrm{Sin}\\mapsto\\operatorname{Sin}(x)+\\operatorname{Sin}(0)'
    );
    expect(ce.parse(f.latex).json).toEqual([
      'Function',
      ['Block', ['Add', ['Sin', 'x'], ['Sin', 0]]],
      'Sin',
    ]);
  });

  test('a library power written as `Square` keeps its notation', () => {
    // The LaTeX serializer receives `Power(x, 2)` as `["Square", "x"]`, the
    // same form as the value of the type `Square`: both keep the library
    // notation, which never shows a library call as a call of the type.
    const ce = new ComputeEngine();
    const power = ce.box(['Power', 'x', 2]);
    executeEpsil(ce, 'type Square = tuple<side: real>');
    const list = ce.function('List', [ce.box(['Square', 'x']), power]);
    expect(list.toString()).toBe('[Square(x),x^2]');
    expect(list.latex).toBe('\\bigl\\lbrack x^2, x^2\\bigr\\rbrack');
  });

  test('a call of the library operator keeps its notation', () => {
    const ce = new ComputeEngine();
    const square = ce.box(['Square', 'x']);
    expect(square.toString()).toBe('x^2');
    expect(square.latex).toBe('x^2');
    // A call made before the program declares the name stays a call of the
    // library operator
    executeEpsil(ce, 'type Square = tuple<side: real>');
    expect(square.toString()).toBe('x^2');
    expect(square.latex).toBe('x^2');
  });

  test('a parameter `Square` and a call of it, next to a library power', () => {
    const ce = new ComputeEngine();
    const symbolOnly = ce.box([
      'Function',
      ['List', 'Square', ['Power', 'x', 2]],
      'Square',
    ]);
    expect(symbolOnly.latex).toBe(
      '\\mathrm{Square}\\mapsto\\bigl\\lbrack\\mathrm{Square}, x^2\\bigr\\rbrack'
    );
    const mixed = ce.box([
      'Function',
      ['List', ['Square', 2], ['Power', 'x', 2]],
      'Square',
    ]);
    expect(mixed.latex).toBe(
      '\\mathrm{Square}\\mapsto\\bigl\\lbrack\\operatorname{Square}(2), x^2\\bigr\\rbrack'
    );
    expect(ce.parse(mixed.latex).json).toEqual([
      'Function',
      ['Block', ['List', ['Square', 2], ['Power', 'x', 2]]],
      'Square',
    ]);
  });

  test('a declared symbol `N` costs no second serialization (CE-2882)', () => {
    // A symbol cannot have the display form of a call, so the serializer
    // does not compare the display form of each call with `N`
    const latex = '\\sin(Nx)^2+\\frac{\\cos(2Nx)}{N^2}+\\sqrt{N}';
    const count = (declare: boolean): [string, number] => {
      const ce = new ComputeEngine();
      if (declare) ce.declare('N', 'integer<1..20>');
      const expr = ce.parse(latex);
      const proto = Object.getPrototypeOf(expr);
      const spy = jest.spyOn(proto, 'toMathJson');
      try {
        const result = expr.latex;
        return [result, spy.mock.calls.length];
      } finally {
        spy.mockRestore();
      }
    };
    const [plain, plainCalls] = count(false);
    const [declared, declaredCalls] = count(true);
    expect(declared).toBe('\\sqrt{N}+\\frac{\\cos(2Nx)}{N^2}+\\sin(Nx)^2');
    expect(declared).toBe(plain);
    expect(declaredCalls).toBe(plainCalls);
  });

  test('a host operator definition of a library name keeps its notation', () => {
    const ce = new ComputeEngine();
    ce.declare('Sqrt', {
      ...ce.lookupDefinition('Sqrt')!.operator!,
      canonical: (ops, { engine }) => engine._fn('Sqrt', ops),
    });
    expect(ce.box(['Sqrt', 8]).toString()).toBe('sqrt(8)');
    expect(ce.box(['Sqrt', 8]).latex).toBe('\\sqrt{8}');
  });
});
