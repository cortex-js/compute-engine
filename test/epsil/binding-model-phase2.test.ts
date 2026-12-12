import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil.js';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// The parameter-binding model, phase 2, on the Epsil surface
// (docs/plans/2026-11-28-binding-model-phase2-implementation.md):
//
// - A partial application of a `let` that holds a function literal is one
//   residual that holds the list whole; the completing call maps.
// - P2 beside a map: a list that reaches a parameter declared `number`
//   through a `let` is the same type error as the list written in place.
// - A callback declared with a scalar parameter refuses a row.
//

function run(source: string): {
  codes: string[];
  value: unknown;
} {
  const ce = new ComputeEngine();
  const result = executeEpsil(ce, source);
  return {
    codes: result.diagnostics.map((d) => String(d.code)),
    value: result.value.json,
  };
}

describe('A PARTIAL APPLICATION OF A let THAT HOLDS A LITERAL', () => {
  const L = 'let L = (x: broadcastable<real>, y: real) => x + y\n';
  test('L([1, 2])(10) maps once', () => {
    expect(run(`${L}L([1, 2])(10)`).value).toEqual(['List', 11, 12]);
  });
  test('through a name', () => {
    expect(run(`${L}let M = L([1, 2])\nM(10)`).value).toEqual(['List', 11, 12]);
  });
  test('the full call', () => {
    expect(run(`${L}L([1, 2], 10)`).value).toEqual(['List', 11, 12]);
  });
  test('three parameters', () => {
    const L3 =
      'let L = (x: broadcastable<real>, y: real, z: real) => x + 10 * y + 100 * z\n';
    expect(run(`${L3}L([1, 2])(3)(4)`).value).toEqual(['List', 431, 432]);
    expect(run(`${L3}L([1, 2], 3)(4)`).value).toEqual(['List', 431, 432]);
  });
});

describe('P2 BESIDE A MAP', () => {
  const f = 'function f(a: broadcastable<number>, b: number) { a + b }\n';
  test('a list through a let is the error of the list in place', () => {
    const late = run(`${f}let u = [3, 4]\nf([1, 2], u)`);
    const inPlace = run(`${f}f([1, 2], [3, 4])`);
    expect(JSON.stringify(late.value)).toMatch(/incompatible-type/);
    expect(JSON.stringify(inPlace.value)).toMatch(/incompatible-type/);
  });
  test('an empty list at the mapped parameter: the same error', () => {
    const late = run(`${f}let u = [3, 4]\nf([], u)`);
    expect(JSON.stringify(late.value)).toMatch(/incompatible-type/);
  });
  test('named arguments: the same error, and a number maps', () => {
    const late = run(`${f}let u = [3, 4]\nf(b: u, a: [1, 2])`);
    expect(JSON.stringify(late.value)).toMatch(/incompatible-type/);
    expect(run(`${f}let u = 5\nf(b: u, a: [1, 2])`).value).toEqual([
      'List',
      6,
      7,
    ]);
  });
});

describe('A PARTIAL APPLICATION WITH A DEFAULT OR A REST PARAMETER', () => {
  test('one residual; the completed call maps once', () => {
    const L = 'let L = (x: broadcastable<real>, y: real, k = 2) => x + y + k\n';
    expect(run(`${L}L([1, 2])(10)`).value).toEqual(['List', 13, 14]);
    const R = 'let R = (x: broadcastable<real>, y: real, ...r) => x + y\n';
    expect(run(`${R}R([1, 2])(10)`).value).toEqual(['List', 11, 12]);
  });
  test('the full call with a list at the strict parameter is typed error', () => {
    const ce = new ComputeEngine();
    const L = 'let L = (x: broadcastable<real>, y: real) => x + y';
    executeEpsil(ce, L);
    expect(ce.box(['L', 10, ['List', 1, 2]]).type.toString()).toBe('error');
    expect(JSON.stringify(run(`${L}\nL(10, [1, 2])`).value)).toMatch(
      /incompatible-type/
    );
  });
  test('a list at the strict parameter of the residual is an error', () => {
    const L = 'let L = (x: broadcastable<real>, y: real) => x + y\n';
    expect(JSON.stringify(run(`${L}L(10)([1, 2])`).value)).toMatch(
      /incompatible-type/
    );
  });
});

describe('A CALLBACK DECLARED WITH A SCALAR PARAMETER', () => {
  const rows = '[[1, 2], [3, 4, 5]]';
  test('map(f, rows) with f(x: number) is a type error', () => {
    const r = run(`function f(x: number) { 2 * x }\nmap(f, ${rows})`);
    expect(JSON.stringify([r.codes, r.value])).toMatch(/incompatible-type/);
  });
  test('broadcastable<number> and no declaration map each row', () => {
    for (const param of ['x: broadcastable<number>', 'x'])
      expect(
        run(`function f(${param}) { 2 * x }\nmap(f, ${rows})`).value
      ).toEqual(['List', ['List', 2, 4], ['List', 6, 8, 10]]);
  });
});

describe('A BROADCASTABLE CALLBACK (CE-2842)', () => {
  const f = 'function f(x: broadcastable<real>) pure -> real { 1 }\n';

  test('a callback that promises one number for a whole list cannot map', () => {
    const source =
      f + 'function run(g: (list<real>) pure -> real) { g([1,2]) }\nrun(f)';
    const checked = checkEpsil(new ComputeEngine(), source);
    expect(checked.diagnostics.map((d) => d.code)).toContain('incompatible-type');
    expect(run(source).codes).toContain('incompatible-type');
  });

  test('a scalar call and a declared map both accept the callback', () => {
    const scalar = f + 'function run(g: (real) pure -> real) { g(2) }\nrun(f)';
    expect(run(scalar)).toEqual({ codes: [], value: 1 });
    const mapped =
      f + 'function run(g: (broadcastable<real>) pure -> real) { g([1,2]) }\nrun(f)';
    expect(run(mapped)).toEqual({ codes: [], value: ['List', 1, 1] });
  });
});
