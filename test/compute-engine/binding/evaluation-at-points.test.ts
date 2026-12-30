import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil, executeEpsilAsync } from '../../../src/epsil.js';

describe.each(['sync', 'async'])('Evaluation at points (%s)', (mode) => {
  async function evaluate(source: string, ce: ComputeEngine) {
    const result =
      mode === 'sync'
        ? executeEpsil(ce, source)
        : await executeEpsilAsync(ce, source);
    return result.value;
  }

  async function run(source: string, ce = new ComputeEngine()) {
    return (await evaluate(source, ce)).json;
  }

  test.each(['n^2 + 1', 'e', 'e + 1', '5', 'n*x'])(
    'a point never chooses parameters for %s',
    async (formula) => {
      const ce = new ComputeEngine();
      const setup = 'let e = n^2 + 1';
      const call = `evaluateAt(${formula}, 3)`;
      for (const source of [setup + '\n' + call, call, 'let n = 7\n' + call])
        expect(JSON.stringify(await run(source, ce))).toContain('incompatible-type');
      expect(await run('evaluateAt(t => t^2 + 1, 3)', ce)).toBe(10);
    }
  );

  test('a named function can take a tuple of coordinates', async () => {
    expect(await run('let f = (a,b) => a*b\nevaluateAt(f, (2,3))')).toBe(6);
  });

  test.each(['a + 1', 't => t + a'])(
    'a call resolved later to %s must supply a function',
    async (body) => {
      const ce = new ComputeEngine();
      const value = await evaluate('evaluateAt(g(y), 3)', ce);
      expect(value.json).toEqual(['EvaluateAt', ['g', 'y'], 3]);
      await run(`function g(a) { ${body} }`, ce);
      const later =
        mode === 'sync' ? value.evaluate() : await value.evaluateAsync();
      if (body === 'a + 1')
        expect(JSON.stringify(later.json)).toContain('incompatible-type');
      else expect(later.json).toEqual(['Add', 'y', 3]);
    }
  );

  test.each([
    ['3', 9],
    ['1, 3', 8],
  ] as const)('read one function for %s', async (points, expected) => {
    const result = await run(`let calls = 0
function make() scope { calls += 1; t => t^2 }
(evaluateAt(make(), ${points}), calls)`);
    expect(result).toEqual(['Tuple', expected, 1]);
  });
});

test('a declared scalar cannot supply the result type of a call', () => {
  const ce = new ComputeEngine();
  ce.declare('n', 'integer');
  expect(ce.box(['EvaluateAt', 'n', 3]).type.toString()).toBe('error');
});
