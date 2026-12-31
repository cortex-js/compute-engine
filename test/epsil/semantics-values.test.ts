import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

function evaluate(source: string) {
  const result = executeEpsil(new ComputeEngine(), source);
  expect(result.diagnostics).toEqual([]);
  return result.value.json;
}

describe('Absence and the parts a calculation needs', () => {
  test.each([
    ['["a"][2]', '"a"'],
    ['[2][2]', '2'],
    ['[(1, 2)][2]', '(1, 2)'],
  ])('a fallback replaces only the absent value of %s', (absent, present) => {
    expect(evaluate(`${absent} ?? ${present}`)).toEqual(evaluate(present));
    expect(evaluate(`${present} ?? ${absent}`)).toEqual(evaluate(present));
    expect(evaluate(`isMissing(${absent})`)).toBe('True');
    expect(evaluate(`isMissing(${present})`)).toBe('False');
  });

  test.each(['Missing', '["a"][2]'])(
    'passing and storing a list both preserve the position of %s',
    (cell) => {
      const list = `["a", ${cell}, "b"]`;
      const read = '[length(xs), xs[1], xs[2] ?? "fallback", xs[3]]';
      const stored = evaluate(`let xs: list<string> = ${list}\n${read}`);
      const passed = evaluate(
        `function inspect(xs: list<string>) { ${read} }\ninspect(${list})`
      );
      expect(stored).toEqual(['List', 3, "'a'", "'fallback'", "'b'"]);
      expect(passed).toEqual(stored);
    }
  );
});

describe('A saved map keeps the values its callback reads', () => {
  test.each(['offset', 'wrapped'])('through %s', (callback) => {
    const result = evaluate(`
      let k = 1
      function offset(0) { 0 }
      function offset(n: integer) { n + k }
      function wrapped(n: integer) { offset(n) }
      let xs = map(${callback}, 1..3)
      k = 5
      let ys = map(${callback}, 1..3)
      [xs[1], xs[3], ys[1], ys[3]]
    `);
    expect(result).toEqual(['List', 2, 4, 6, 8]);
  });
});
