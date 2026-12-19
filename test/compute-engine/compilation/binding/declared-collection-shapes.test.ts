import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../../src/epsil/execute-epsil.js';

const squares = '[x^2 for x in s]';
const total = 'sum([i * t for i in 1..3])';

function program(expr: string, body: string) {
  return `function f(c) {
    let t = c[1]
    ${expr === squares ? 'let s = [t, 2 * t]' : ''}
    ${body}
  }`;
}

test.each([
  [squares, '[[1,2]]', '[1][2]', 4],
  [total, '[[1,2]]', '[2]', 12],
  [total, '[(1,2)]', '[2]', 12],
] as const)('index %s at %s', async (expr, input, index, expected) => {
  const src = program(expr, `let e = ${expr}\ne${index}`) + `\nf(${input})`;
  for (const execute of [executeEpsil, executeEpsilAsync]) {
    const r = await execute(new ComputeEngine(), src);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.value.json).toBe(expected);
  }
});

const sites = {
  local: (expr: string, type: string) => `let b: ${type} = ${expr}\nb`,
  argument: (expr: string) => `takeValue(${expr})`,
  result: (expr: string) => expr,
  field: (expr: string) => `BoxedValue(${expr}).item`,
};

for (const [expr, type, input, expected] of [
  [squares, 'list<number>', ['List', 1, 2], [9, 36]],
  [total, 'number', ['Tuple', 1, 2], 18],
] as const) {
  describe(expr, () => {
    for (const [site, body] of Object.entries(sites)) {
      test(site, () => {
        const ce = new ComputeEngine();
        const src =
          `type BoxedValue = tuple<item: ${type}>
function takeValue(v: ${type}) { v }
` +
          program(expr, body(expr, type)).replace(
            'f(c) {',
            site === 'result' ? `f(c) -> ${type} {` : 'f(c) {'
          );
        const r = executeEpsil(ce, src);
        expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
        const valid = ce.box(['f', ['List', 3]]);
        expect(compile(valid, { fallback: false }).run!({})).toEqual(expected);
        const invalid = ce.box(['f', ['List', [...input]]]);
        if (site === 'local')
          expect(invalid.evaluate().json).toEqual(
            expect.arrayContaining([
              [
                'ErrorCode',
                "'incompatible-type'",
                `'${type}'`,
                expect.any(String),
              ],
            ])
          );
        expect(() => compile(invalid, { fallback: false })).toThrow(
          /Could not compile/
        );
      });
    }
  });
}
