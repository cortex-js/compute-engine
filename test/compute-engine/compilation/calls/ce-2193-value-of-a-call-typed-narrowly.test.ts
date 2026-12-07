import { ComputeEngine, compile } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';

//
// CE-2193: a name whose value is a call of a function with a real parameter
// (`L := f(2)`) is typed from the argument (`vector<integer^2>`), but the
// compiled value is built through the real parameter. The check of the value
// against the type of the name refused the real lane. A real value is now
// read where the name is typed integer when the engine types the value itself
// as integer.
//

function engine(type: string): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('f', {
    type,
    value: ['Function', ['Block', ['List', 'x', ['Add', 'x', 1]]], 'x'],
  });
  ce.declare('L', { value: ce.box(['f', 2]) });
  return ce;
}

/** The value of the compiled `json` at `n = 1`, or the decline. */
function run(ce: ComputeEngine, json: unknown, options = {}) {
  const r = compile(
    ce.box(json as never) as Expression,
    {
      to: 'javascript',
      ...options,
    } as never
  ) as { success: boolean; run?: (x: unknown) => unknown; error?: string };
  return r.success ? r.run!({ n: 1 }) : `declined: ${r.error}`;
}

describe('CE-2193 THE VALUE OF A CALL TYPED MORE NARROWLY THAN ITS FUNCTION', () => {
  test.each([
    '(real) -> list<real^2>',
    '(broadcastable<real>) -> list<real^2>',
  ])(
    'an element of the value compiles with the interpreter value (%s)',
    (type) => {
      const ce = engine(type);
      expect(String(ce.box('L').type)).toBe('vector<integer^2>');
      // With `constantFold: false` the value of `L` is computed at run
      // time (`[2, 2 + 1]`), not read as a folded literal.
      for (const options of [{}, { constantFold: false }])
        for (const json of [
          ['At', 'L', 1],
          ['At', 'L', 2],
          ['Add', ['At', 'L', 2], 'n'],
          ['Mod', ['At', 'L', 2], 2],
        ]) {
          const expected = ce
            .box(json as never)
            .subs({ n: 1 })
            .evaluate().re;
          expect(run(ce, json, options)).toBe(expected);
        }
      expect(run(ce, 'L')).toEqual([2, 3]);
    }
  );

  test('GLSL compiles it', () => {
    const ce = engine('(real) -> list<real^2>');
    const r = compile(ce.box(['At', 'L', 1]), { to: 'glsl' });
    expect(r.success).toBe(true);
  });

  test('the bigint mode declines the real value', () => {
    const ce = engine('(real) -> list<real^2>');
    expect(run(ce, ['At', 'L', 1], { mode: 'bigint' })).toMatch(
      /declined: .*a real value: the bigint mode computes integers/
    );
  });

  test('a value that the engine does not type as integer still declines under a declared integer', () => {
    const ce = new ComputeEngine();
    ce.declare('Th', { type: 'integer', value: ce.box(['Divide', 'x', 2]) });
    expect(run(ce, ['Add', 'Th', 0])).toMatch(
      /declined: .*the value of `Th`, of another type than `integer`/
    );
  });
});
