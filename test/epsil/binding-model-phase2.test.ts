import { ComputeEngine } from '../../src/compute-engine';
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
