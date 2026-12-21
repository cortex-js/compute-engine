import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3926: a list of free symbols at a parameter declared `list<symbol>`.
//
// The type of a list literal reads a free symbol as a number cell, so
// `[r, theta]` is typed `vector<2>`, and that type does not overlap
// `list<symbol>`. A free symbol alone has the type `unknown`, and is admitted
// at `symbol`. The list is now admitted as its symbols are
// (`freeSymbolCellsAdmitted()`, `validate.ts`).
//

function run(source: string): { lines: string[]; diagnostics: string[] } {
  const lines: string[] = [];
  const ce = new ComputeEngine();
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  const result = executeEpsil(ce, source);
  return { lines, diagnostics: messages(result.diagnostics) };
}

function messages(diagnostics: { message: unknown }[]): string[] {
  return diagnostics.map((d) =>
    Array.isArray(d.message) ? d.message.join(' | ') : String(d.message)
  );
}

function check(source: string): string[] {
  return messages(checkEpsil(new ComputeEngine(), source).diagnostics);
}

describe('CE-3926: A LIST OF FREE SYMBOLS AT `list<symbol>`', () => {
  const witness = `function dims(xs: list<symbol>) { length(xs) }
print(dims([r, theta]))`;

  test('the witness prints 2', () => {
    expect(run(witness)).toEqual({ lines: ['2'], diagnostics: [] });
  });

  test('the witness has no static error', () => {
    expect(check(witness)).toEqual([]);
  });

  test('a list of the length of the parameter is admitted', () => {
    expect(
      run(`function dims(xs: vector<symbol^2>) { length(xs) }
print(dims([r, theta]))`)
    ).toEqual({ lines: ['2'], diagnostics: [] });
  });

  test('a list of another length is refused', () => {
    expect(
      check(`function dims(xs: vector<symbol^2>) { length(xs) }
print(dims([r, theta, phi]))`)
    ).toEqual([
      expect.stringContaining('expected `list<symbol^2>`, got `vector<3>`'),
    ]);
  });

  test('a number element is refused', () => {
    expect(
      check(`function dims(xs: list<symbol>) { length(xs) }
print(dims([r, theta, 2]))`)
    ).toEqual([
      expect.stringContaining('expected `list<symbol>`, got `vector<3>`'),
    ]);
  });

  test('an element type that a symbol cannot have refuses the list', () => {
    expect(
      check(`function f(xs: list<string>) { length(xs) }
print(f([x, y]))`)
    ).toEqual([
      expect.stringContaining('expected `list<string>`, got `vector<2>`'),
    ]);
    expect(
      check(`function g(xs: list<list<symbol>>) { length(xs) }
print(g([x, y]))`)
    ).toEqual([
      expect.stringContaining('expected `list<list<symbol>>`, got `vector<2>`'),
    ]);
  });

  test('an optional and a variadic parameter admit the list', () => {
    expect(
      run(`function dims(xs: list<symbol> = []) { length(xs) }
print(dims([r, theta]))`)
    ).toEqual({ lines: ['2'], diagnostics: [] });
    const ce = new ComputeEngine();
    ce.declare('count', '(list<symbol>+) -> integer');
    expect(
      ce.box(['count', ['List', 'u', 'v'], ['List', 'w']]).toString()
    ).toBe('count([u,v], [w])');
  });

  test('the call of a function literal held by a name is typed by its body', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let h = (xs: list<symbol>) => xs');
    const call = ce.box(['h', ['List', 'u', 'v']]);
    expect(call.isValid).toBe(true);
    expect(call.type.toString()).toBe('list<symbol>');
  });

  test('the body receives the symbols', () => {
    expect(
      run(`function first(xs: list<symbol>) { xs[1] }
print(first([r, theta]))`)
    ).toEqual({ lines: ['r'], diagnostics: [] });
  });
});
