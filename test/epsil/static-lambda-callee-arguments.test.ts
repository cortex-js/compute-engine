import { ComputeEngine } from '../../src/compute-engine';
import type { MathJsonExpression } from '../../src/math-json/types';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { compileEpsil } from '../../src/epsil/compile-program';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import {
  describeError,
  staticDiagnostics,
} from '../../src/epsil/static-diagnostics';

// Diagnostic value facts follow straight-line writes without changing a
// binding's type. Literal annotations remain properties of the stored value.

function run(source: string): ReturnType<typeof executeEpsil> {
  const ce = new ComputeEngine();
  const parseLatex = (latex: string): MathJsonExpression =>
    ce.parse(latex).json;
  return executeEpsil(ce, source, { parseLatex });
}

/** `[description, code, range]` of each static diagnostic of `source`. */
function check(
  source: string,
  ce = new ComputeEngine()
): [string, string, [number, number, number]][] {
  const [ast] = parseEpsil(source);
  return staticDiagnostics(ce, ast!, source).map((d) => [
    String(d.message[1]),
    String(d.message[3]),
    d.range,
  ]);
}

describe('EPSIL STATIC — arguments of a call to a function literal', () => {
  test('a literal argument the parameter annotation refuses is reported', () => {
    const src = 'let k = (n: integer) => n + 1\nk(1.5)';
    expect(check(src)).toEqual([
      [
        'expected `integer`, got `1.5` at `1.5`',
        'incompatible-type',
        [src.indexOf('1.5)'), src.indexOf('1.5)') + 3, src.indexOf('1.5)')],
      ],
    ]);
    // The run time still refuses at the application, with an error value —
    // the linter is stricter than the engine, the engine is unchanged.
    const { value } = run(src);
    expect(value.operator).toBe('Error');
  });

  test('the diagnostic matches the annotated spellings of the same callee', () => {
    const literal = check('let k = (n: integer) => n + 1\nk(1.5)');
    const annotated = check(
      'let k: (n: integer) -> integer = (n) => n + 1\nk(1.5)'
    );
    const clause = check('k(n: integer) = n + 1\nk(1.5)');
    const strip = (d: (typeof literal)[number]) => [d[0], d[1]];
    expect(literal.map(strip)).toEqual(annotated.map(strip));
    expect(literal.map(strip)).toEqual(clause.map(strip));
  });

  test('a const callable value keeps its literal argument annotation', () => {
    expect(check('const k = (n: integer) => n + 1\nk(1.5)').map((d) => d[1])).toEqual(['incompatible-type']);
  });

  test('a function value cannot replace a scalar Program binding', () => {
    const source = 'let k = 0\nk := (n: integer) => n + 1\nk(1.5)';
    expect(check(source).map((d) => d[1])).toEqual([
      'assignment-type-mismatch', 'expected-function',
    ]);
    const ce = new ComputeEngine();
    executeEpsil(ce, source);
    expect(ce.symbol('k').evaluate().json).toBe(0);
  });

  test('a conforming call is clean', () => {
    expect(check('let k = (n: integer) => n + 1\nk(2)')).toEqual([]);
    expect(run('let k = (n: integer) => n + 1\nk(2)').value.re).toBe(3);
  });

  test('a wrong string argument, and a wrong second argument', () => {
    expect(
      check('let k = (n: integer) => n + 1\nk("a")').map((d) => d[1])
    ).toEqual(['incompatible-type']);
    const src = 'let k = (n: integer, m: string) => n\nk(1, 2)';
    expect(check(src)).toEqual([
      [
        'expected `string`, got `2` at `2`',
        'incompatible-type',
        [src.lastIndexOf('2'), src.lastIndexOf('2') + 1, src.lastIndexOf('2')],
      ],
    ]);
  });

  test('an integer argument is quoted as a value, never read as a position', () => {
    // The site of a type error is the offending operand. When that operand
    // is an integer literal, the message quotes it like any other value: it
    // read "got `3` for argument 3" for the SECOND argument, and "got `5`
    // for argument 5" for the first argument of `Take(5, 2)`.
    const src = 'let k = (n: integer, m: string) => n\nk(1, 3)';
    expect(check(src).map((d) => d[0])).toEqual([
      'expected `string`, got `3` at `3`',
    ]);
    expect(check('Take(5, 2)').map((d) => d[0])).toEqual([
      'expected `indexed_collection`, got `5` at `5`',
    ]);
    // The error VALUE of the call at run time, whose site is the integer
    // `3`, reads the same way.
    expect(describeError(run(src).value.json)).toBe(
      'expected `string`, got `3` at `3`'
    );
  });

  test('a symbol argument is checked against its assignment evidence', () => {
    // `let x = 1.5` records `x`'s evidence for the pass, and a `1.5` can
    // never be an `integer` — the same line the annotated callee draws.
    expect(
      check('let k = (n: integer) => n + 1\nlet x = 1.5\nk(x)').map((d) => d[1])
    ).toEqual(['incompatible-type']);
    // Evidence that merely OVERLAPS the parameter (`g()` is `unknown`) stays
    // silent: a provisional type is not a refutation.
    expect(check('let k = (n: integer) => n + 1\nlet x = g()\nk(x)')).toEqual(
      []
    );
  });

  test('a collection argument at a scalar parameter is refused', () => {
    // A declared scalar parameter does not map over a list.
    expect(
      check('let k = (n: integer) => n + 1\nk([1, 2])').map((d) => d[1])
    ).toEqual(['incompatible-type']);
    expect(
      run('let k = (n: integer) => n + 1\nk([1, 2])').value.toString()
    ).toBe(
      'Error(ErrorCode("incompatible-type", "integer", "vector<integer^2>"), [1,2])'
    );
  });

  test('a parameter that shadows the callee name is not checked against it', () => {
    expect(
      check('let k = (n: integer) => n + 1\nlet f = (k) => k(1.5)')
    ).toEqual([]);
  });

  test('a named call to a `let`-bound literal resolves its parameter names', () => {
    // Before the literal's signature was pinned, `k(n: 2)` drew a false
    // `argument-names-unavailable` for a program that runs fine.
    expect(check('let k = (n: integer) => n + 1\nk(n: 2)')).toEqual([]);
    expect(run('let k = (n: integer) => n + 1\nk(n: 2)').value.re).toBe(3);
    expect(
      check('let k = (n: integer) => n + 1\nk(n: 1.5)').map((d) => d[1])
    ).toEqual(['incompatible-type']);
    expect(
      check('let k = (n: integer) => n + 1\nk(m: 2)').map((d) => d[1])
    ).toEqual(['argument-name-unknown']);
  });

  test('an unsaturated call is a partial application, not a missing argument', () => {
    // Applying the literal to fewer arguments than it has parameters yields
    // the residual literal at run time, so only the supplied prefix is
    // checked — as the literal's own application checks it.
    const decl = 'let k = (x: integer, y: integer) => x + y\n';
    expect(check(decl + 'k(1)')).toEqual([]);
    expect(run(decl + 'k(1)').value.operator).toBe('Function');
    expect(check(decl + 'k(1.5)').map((d) => d[1])).toEqual([
      'incompatible-type',
    ]);
    expect(check(decl + 'k(1, 2, 3)').map((d) => d[1])).toEqual([
      'unexpected-argument',
    ]);
    // A DECLARED signature keeps the whole check: its application reports
    // the missing argument.
    expect(
      check(
        'let k: (x: integer, y: integer) -> integer = (x, y) => x + y\nk(1)'
      ).map((d) => d[1])
    ).toEqual(['missing']);
  });

  test('a bare parameter admits any argument, the absence marker included', () => {
    const decl = 'let k = (x, n: integer) => n\n';
    expect(check(decl + 'k("a", 1)')).toEqual([]);
    expect(check(decl + 'k([1], 1)')).toEqual([]);
    expect(check(decl + 'let x = Nothing\nk(x, 1)')).toEqual([]);
    expect(check(decl + 'k(1, "a")').map((d) => d[1])).toEqual([
      'incompatible-type',
    ]);
  });

  describe('reassignment mirrors the run time', () => {
    test('successive replacements use the latest function value', () => {
      // Assignments preserve the coarse function binding. Every replacement
      // succeeds, and the call is checked against the latest reaching value.
      const src =
        'let k = (n: integer) => n\nk = (s: string) => s\nk = (n: integer) => n\n';
      expect(check(src + 'k("a")').map((d) => d[1])).toEqual(['incompatible-type']);
      const { value, diagnostics } = run(src + 'k("a")');
      expect(diagnostics.map((d) => d.message[0])).toEqual(['static-type-error']);
      expect(value.operator).toBe('Error');
      expect(check(src + 'k(1)')).toEqual([]);
    });

    test('an unannotated replacement literal is a replacement too', () => {
      expect(check('let k = (n: integer) => n\nk = (s) => s\nk("a")')).toEqual(
        []
      );
    });

    test('a `let` binding reassigned to another literal is checked against the NEW one', () => {
      // The run time replaces a `let` binding on assignment.
      const base = 'let k = (n: integer) => n + 1\nk = (s: string) => s\n';
      expect(check(base + 'k("a")')).toEqual([]);
      expect(run(base + 'k("a")').value.toString()).toBe('"a"');
      expect(check(base + 'k(1)').map((d) => d[1])).toEqual([
        'incompatible-type',
      ]);
      expect(run(base + 'k(1)').value.operator).toBe('Error');
    });

    test('a `const` binding keeps its FIRST signature', () => {
      // The run time refuses the reassignment of a constant and keeps the
      // original binding (`constant-assignment`), so the static line against
      // the first signature is a true prediction.
      const src =
        'const k = (n: integer) => n + 1\nk = (s: string) => s\nk("a")';
      expect(check(src).map((d) => d[1])).toEqual([
        'constant-assignment',
        'incompatible-type',
      ]);
      // A whole run reports both static lines, and the run does not report
      // the refused reassignment a second time.
      const { value, diagnostics } = run(src);
      expect(diagnostics.map((d) => d.message[0])).toEqual([
        'static-type-error',
        'static-type-error',
      ]);
      expect(value.operator).toBe('Error');
    });

    test('a `:=` to an undeclared name is an error at each assignment', () => {
      // `:=` writes a variable that is in scope and never makes one: with no
      // `let k`, neither assignment binds `k`, and the call stays unevaluated.
      const src = 'k := (n: integer) => n + 1\nk := (s: string) => s\nk("a")';
      expect(check(src).map((d) => d[1])).toEqual([
        'assignment-to-undeclared-variable',
        'assignment-to-undeclared-variable',
      ]);
      const { value, diagnostics } = run(src);
      expect(diagnostics.map((d) => d.message[3])).toEqual([
        'assignment-to-undeclared-variable',
        'assignment-to-undeclared-variable',
      ]);
      expect(value.operator).toBe('k');
    });

    test('a refused nonfunction write retains the earlier callable fact', () => {
      const source = 'let k = (n: integer) => n + 1\nk = 5\nk("a")';
      expect(check(source).map((d) => d[1])).toEqual([
        'assignment-type-mismatch', 'incompatible-type',
      ]);
      expect(run(source).value.operator).toBe('Error');
    });
  });

  describe('across cells', () => {
    test("a previous cell's `let` binding is checked in the next cell", () => {
      const ce = new ComputeEngine();
      executeEpsil(ce, 'let k = (n: integer) => n + 1');
      expect(check('k(1.5)', ce).map((d) => d[1])).toEqual([
        'incompatible-type',
      ]);
      expect(check('k(2)', ce)).toEqual([]);
    });

    test("reassigning a previous cell's binding checks against the NEW literal", () => {
      const ce = new ComputeEngine();
      executeEpsil(ce, 'let k = (n: integer) => n + 1');
      expect(check('k = (s: string) => s\nk("a")', ce)).toEqual([]);
      expect(check('k = (s: string) => s\nk(1)', ce).map((d) => d[1])).toEqual([
        'incompatible-type',
      ]);
    });

    test('an unannotated replacement in the next cell drops the old signature', () => {
      const ce = new ComputeEngine();
      executeEpsil(ce, 'let k = (n: integer) => n');
      expect(check('k = (s) => s\nk("a")', ce)).toEqual([]);
      expect(check('k = (s) => s\nk(1)', ce)).toEqual([]);
    });

    test('a second reassignment in the next cell is checked against its latest value', () => {
      const ce = new ComputeEngine();
      executeEpsil(ce, 'let k = (n: integer) => n');
      const src = 'k = (s: string) => s\nk = (n: integer) => n\n';
      expect(check(src + 'k("a")', ce).map((d) => d[1])).toEqual(['incompatible-type']);
      expect(check(src + 'k(1)', ce)).toEqual([]);
    });

    test('the pass leaves the engine as it found it', () => {
      const ce = new ComputeEngine();
      executeEpsil(ce, 'let k = (n: integer) => n + 1');
      check('k = (s: string) => s\nk(1)', ce);
      check('k(1.5)', ce);
      expect(ce.box('k').type.toString()).toBe('function');
      // Outside the pass, boxing still admits the call: the literal refuses
      // it at the application, as before.
      expect(ce.box(['k', 1.5]).isValid).toBe(true);
      expect(ce.box(['k', 1.5]).evaluate().operator).toBe('Error');
    });
  });
});

describe('AN ALIAS OF A BINDING THAT HOLDS A FUNCTION LITERAL', () => {
  // `let g = k` copies the literal that `k` holds, so the calls of `g` are
  // checked against the same signature as the calls of `k`
  // (diagnostic-flow.ts).
  test.each([
    ['let k = (n: integer) => n + 1\nlet g = k\ng(1.5)'],
    ['let k = (n: integer) => n + 1\nconst g = k\ng(1.5)'],
  ])('%s is reported', (source) => {
    expect(check(source).map((d) => d[1])).toEqual(['incompatible-type']);
    // The run time refuses the argument too, with an error value.
    expect(run(source).value.operator).toBe('Error');
  });

  test('an alias assigned with `:=` to an undeclared name is an error', () => {
    const source = 'let k = (n: integer) => n + 1\ng := k\ng(1.5)';
    expect(check(source).map((d) => d[1])).toEqual([
      'assignment-to-undeclared-variable',
    ]);
  });

  test('a valid call of the alias is not reported', () => {
    const source = 'let k = (n: integer) => n + 1\nlet g = k\ng(2)';
    expect(check(source)).toEqual([]);
    expect(run(source).value.re).toBe(3);
  });

  test('the alias takes the signature in force when the statement runs', () => {
    const source =
      'let k = (n: integer) => n + 1\nk = (s: string) => s\nlet g = k\n';
    expect(check(source + 'g("a")')).toEqual([]);
    expect(check(source + 'g(1)').map((d) => d[1])).toEqual([
      'incompatible-type',
    ]);
  });
});

describe('A LIBRARY OPERATOR CALLED WITH A BINDING THAT HOLDS A VALUE', () => {
  // The value that a binding holds is checked against the signature with
  // the positions that boxing maps: a list at a parameter declared
  // `broadcastable<T>` is mapped, not compared whole with `T`.
  test.each([
    ['let a = [1, 2, 3, 4]\nquantile(a, [0.5, 0.9])'],
    ['let q = [0.5, 0.9]\nquantile([1, 2, 3, 4], q)'],
  ])('%s is not reported', (source) => {
    const r = run(source);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('[2.5,3.7]');
  });

  test('a list of strings at the probability is still reported', () => {
    const r = run('let a = [1, 2, 3, 4]\nquantile(a, ["x"])');
    expect(r.diagnostics.map((d) => d.code)).toEqual(['incompatible-type']);
  });

  // The signature of `Negate` and `Divide` names numbers only; a point is an
  // operand by the rule of the arithmetic operators (CE-4867).
  test.each([
    ['let p = (1, 2)\nprint(-p)', '(-1, -2)'],
    ['let p = (1, 2)\nprint((3, 4) - p)', '(2, 2)'],
    ['let p = (1, 2)\nprint([(3, 4), (5, 6)] - p)', '[(2, 2),(4, 4)]'],
    ['let p: tuple<number, number> = (1, 2)\nprint(-p)', '(-1, -2)'],
    ['let p = (1, 2)\nprint(-1 * p)', '(-1, -2)'],
    ['let p = (1, 2)\nprint(p / -1)', '(-1, -2)'],
    ['let p = (1, 2)\nlet k = 2\nprint(p / k)', '(1/2, 1)'],
    ['let p: value = (1, 2)\nprint(-p)', '(-1, -2)'],
  ])('a point: %s is not reported', (source, printed) => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(run(source).diagnostics).toEqual([]);
      expect(log.mock.calls.map((args) => args.join(' '))).toEqual([printed]);
    } finally {
      log.mockRestore();
    }
  });

  test('a program that changes the sign of a point compiles', () => {
    const compiled = compileEpsil('let p = (1, 2)\n(-p)[1]');
    if (compiled.kind !== 'compiled') throw new Error(compiled.message);
    expect(compiled.program.link().run()).toBe(-1);
  });

  // The declared type `value` admits the point at boxing, so only the value
  // of the binding shows the error.
  test.each([
    ['a divisor', 'let p: value = (1, 2)\n5 / p'],
    ['a power', 'let p: value = (1, 2)\np^2'],
    ['a string coordinate', 'let p: value = ("a", 2)\n-p'],
    ['a list coordinate', 'let p: value = ([1, 2], 3)\n-p'],
    ['a string', 'let p: value = "a"\n-p'],
  ])('a point: %s is still reported', (_label, source) => {
    const errors = run(source).diagnostics;
    expect(errors.map((d) => d.code)).toEqual(['incompatible-type']);
  });
});
