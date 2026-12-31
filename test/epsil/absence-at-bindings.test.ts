import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil.js';

// A declared type checks present parts. A whole error still stops the call.
describe.each([executeEpsil, executeEpsilAsync])('user bindings (%p)', (run) => {
  async function result(source: string) {
    const r = await run(new ComputeEngine(), source);
    expect(r.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    return r.value.json;
  }

  test.each(['string', 'real', 'tuple<number, number>', 'list<string>'])(
    'a %s parameter and a variable admit the same absent value',
    async (type) => {
      const program = `let trace = 0
function accept(v: ${type}) scope { trace += 1; (isMissing(v), trace) }
let saved: ${type} = Missing
(accept(saved), accept(Missing))`;
      expect(await result(program)).toEqual([
        'Tuple', ['Tuple', 'True', 1], ['Tuple', 'True', 2],
      ]);
    }
  );

  test.each(['real', 'tuple<real, real>', 'string'])(
    'mapping and direct calls agree at broadcastable<%s>',
    async (type) => {
      for (const n of [2, 150]) {
        expect(await result(`f(x: broadcastable<${type}>) = 7
(f(Missing), f(repeat(Missing, ${n}))[1])`)).toEqual(['Tuple', 7, 7]);
      }
    }
  );

  test('ties use declaration order and a failed assertion stops the call', async () => {
    for (const [first, second] of [['string', 'real'], ['real', 'string']]) {
      expect(await result(`f(x: ${first}) = 1
f(x: ${second}) = 2
f(Missing)`)).toBe(1);
    }
    expect(await result(`f(x: real) = 7
f(Missing?!)`)).toMatchObject({ 0: 'Error', 1: "'expected-present'" });
  });

  test('a literal clause still requires a matching value', async () => {
    expect(await result(`f(0) = 1
f(x: real) = 7
(f(0), f(Missing), f(2))`)).toEqual(['Tuple', 1, 7, 7]);
  });
});
