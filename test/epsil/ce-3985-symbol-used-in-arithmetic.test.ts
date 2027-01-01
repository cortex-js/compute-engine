import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3985: a free symbol that the program used in arithmetic, at a parameter
// declared `symbol` or `list<symbol>`.
//
// The use `r^2` infers the type `number` for `r`. That type describes the
// value that `r` stands for. With no value, `r` evaluates to itself, so the
// parameter receives a symbol (`freeSymbolsAdmitted()`, `validate.ts`).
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

const ONE = 'function one(x: symbol) { x }\n';
const DIMS = 'function dims(xs: list<symbol>) { xs }\n';

describe('CE-3985: A SYMBOL USED IN ARITHMETIC AT `symbol`', () => {
  test.each([
    ['a function', `${ONE}print(r^2)\nprint(one(r))`],
    ['with an assumption', `${ONE}assume(r > 0)\nprint(r^2)\nprint(one(r))`],
    [
      'a union',
      'function f(x: symbol | string) { x }\nprint(r^2)\nprint(f(r))',
    ],
    ['a function literal', 'let h = (x: symbol) => x\nprint(r^2)\nprint(h(r))'],
    ['a direct call', 'print(r^2)\nprint(((x: symbol) => x)(r))'],
  ])('%s receives the symbol', (_, source) => {
    expect(run(source)).toEqual({ lines: ['r^2', 'r'], diagnostics: [] });
    expect(check(source)).toEqual([]);
  });

  test.each([
    ['a function', `${DIMS}print(r^2)\nprint(dims([r, theta]))`],
    [
      'a function literal',
      'let h = (x: list<symbol>) => x\nprint(r^2)\nprint(h([r, theta]))',
    ],
  ])('%s receives the list of symbols', (_, source) => {
    expect(run(source)).toEqual({
      lines: ['r^2', '[r,theta]'],
      diagnostics: [],
    });
  });

  test.each([
    ['fresh symbols', ''],
    ['a symbol used in arithmetic', 'r^2\n'],
  ])('a variable declared `list<symbol>` or `symbol` holds %s', (_, use) => {
    expect(
      run(
        `${DIMS}${ONE}${use}let c: list<symbol> = [r, theta]
let s: symbol = r
print(dims(c))
print(one(s))`
      )
    ).toEqual({ lines: ['[r,theta]', 'r'], diagnostics: [] });
  });

  test('a variable declared `list<symbol>` refuses a number', () => {
    for (const value of ['[r, 2]', '[pi, theta]'])
      expect(
        run(`let c: list<symbol> = ${value}\nprint(c)`).diagnostics.join()
      ).toContain('expected `list<symbol>`');
    expect(
      run('let c: vector<symbol^3> = [r, theta]\nprint(c)').diagnostics
    ).not.toEqual([]);
  });

  test('a variable declared `collection<symbol>` holds a list of symbols', () => {
    for (const type of ['collection', 'indexed_collection'])
      expect(run(`let c: ${type}<symbol> = [r, theta]\nprint(c)`)).toEqual({
        lines: ['[r,theta]'],
        diagnostics: [],
      });
  });

  test('an alias of a union in a union holds a list of symbols', () => {
    expect(
      run(`type alias Names = list<symbol> | string
let c: Names | boolean = [r, theta]
print(c)`)
    ).toEqual({ lines: ['[r,theta]'], diagnostics: [] });
  });

  test('a declared variable is checked when its symbol gets a value', () => {
    const ce = new ComputeEngine();
    ce.declare('r', { inferred: true, type: 'number' });
    ce.declare('c', 'list<symbol>');
    ce.declare('s', 'symbol');
    ce.assign('c', ce.box(['List', 'r', 'theta']));
    ce.assign('s', ce.box('r'));
    expect(ce.box('c').evaluate().toString()).toBe('[r,theta]');
    expect(ce.box('s').evaluate().toString()).toBe('r');
    ce.assign('r', 2);
    expect(ce.box('c').evaluate().toString()).toContain('incompatible-type');
    expect(ce.box('s').evaluate().toString()).toContain('incompatible-type');
  });

  test('a function with a parameter of the same name reads the variable', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, ONE + DIMS);
    ce.declare('r', { inferred: true, type: 'number' });
    ce.declare('c', 'list<symbol>');
    ce.declare('s', 'symbol');
    ce.assign('c', ce.box(['List', 'r', 'theta']));
    ce.assign('s', ce.box('r'));
    const inBody = (body: Parameters<typeof ce.box>[0]) => {
      ce.assign('f', ce.box(['Function', body, 'r']));
      return ce.box(['f', 1]).evaluate().toString();
    };
    expect(inBody('c')).toBe('[r,theta]');
    expect(inBody('s')).toBe('r');
    expect(inBody(['dims', 'c'])).toBe('[r,theta]');
    expect(inBody(['one', 's'])).toBe('r');
  });

  test('a variable admits a list of symbols that holds a failed element', () => {
    const ce = new ComputeEngine();
    ce.declare('c', 'list<symbol | list<number>>');
    const failed = ce.box(['List', 1, ce.error('missing')]);
    ce.assign('c', ce.box(['List', 'r', failed]));
    expect(ce.box('c').evaluate().toString()).toBe('[r,[1,Error("missing")]]');
    ce.assign('c', ce.box(['List', 'r', ['List', 1, 2]]));
    expect(ce.box('c').evaluate().toString()).toBe('[r,[1,2]]');
  });

  test('the clause for a number is selected before the one for a symbol', () => {
    const clauses = (other: string) =>
      `function f(x: symbol) { "sym" }
function f(x: ${other}) { "other" }
print(r^2)
print(f(r))`;
    expect(run(clauses('number')).lines).toEqual(['r^2', 'other']);
    expect(run(clauses('string'))).toEqual({
      lines: ['r^2', 'sym'],
      diagnostics: [],
    });
  });

  test.each([
    ['a constant', `${ONE}one(pi)`, 'expected `symbol`'],
    ['a number', `${ONE}one(2)`, 'expected `symbol`, got `2`'],
    [
      'a symbol with a value',
      `${ONE}let r = 3\none(r)`,
      'expected `symbol`, got `number`',
    ],
    [
      'a symbol with a declared type',
      `${ONE}let r: number\none(r)`,
      'expected `symbol`, got `number`',
    ],
    [
      'a parameter with a declared type',
      `${ONE}function g(n: number) { one(n) }`,
      'expected `symbol`, got `number`',
    ],
    [
      'the variable of a comprehension',
      `${ONE}[one(k) for k in [1, 2, 3]]`,
      'expected `symbol`, got `integer`',
    ],
    [
      'the variable of a loop',
      `${ONE}for k in [1, 2, 3] { one(k) }`,
      'expected `symbol`, got `integer`',
    ],
    [
      'the variable of a comprehension in a list',
      `${DIMS}[dims([k]) for k in [1, 2, 3]]`,
      'expected `list<symbol>`',
    ],
    [
      'a constant in a list',
      `${DIMS}dims([pi, theta])`,
      'expected `list<symbol>`',
    ],
    [
      'a number in a list',
      `${DIMS}print(r^2)\ndims([r, 2])`,
      'expected `list<symbol>`',
    ],
    [
      'a symbol at a string parameter',
      'function s(x: string) { x }\nprint(r^2)\ns(r)',
      'expected `string`, got `number`',
    ],
  ])('%s is refused', (_, source, message) => {
    expect(check(source)).toEqual([expect.stringContaining(message)]);
  });

  test('a value assigned after the call was boxed is checked', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, ONE + DIMS);
    ce.declare('r', { inferred: true, type: 'number' });
    const one = ce.box(['one', 'r']);
    const dims = ce.box(['dims', ['List', 'r', 'theta']]);
    expect(one.evaluate().toString()).toBe('r');
    expect(dims.evaluate().toString()).toBe('[r,theta]');
    ce.assign('r', 2);
    expect(one.evaluate().toString()).toContain('incompatible-type');
    expect(dims.evaluate().toString()).toContain('incompatible-type');
  });
});
