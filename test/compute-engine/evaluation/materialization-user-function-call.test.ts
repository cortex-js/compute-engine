import { ComputeEngine } from '../../../src/compute-engine';

// `evaluate({ materialization: true })` of a call to a user function lists
// the lazy collection that the call answers, whether the name has a declared
// signature (a value definition, applied by `applyFunctionLiteral`) or not
// (an operator definition). Before, the call of the declared function gave
// the `Map` view, and only `evaluateAsync()` listed it.

const BODY = [
  'Function',
  ['Map', ['Function', ['Add', 'y', 'k'], 'y'], ['List', 1, 2]],
  'k',
];

function engine(declared: boolean): ComputeEngine {
  const ce = new ComputeEngine();
  if (declared) ce.declare('g', { signature: '(integer) -> list<number>' });
  ce.assign('g', ce.box(BODY as any));
  return ce;
}

describe('materialization of the result of a user function call', () => {
  test.each([
    ['declared', true],
    ['not declared', false],
  ])('%s: evaluate() lists the view', (_, declared) => {
    const ce = engine(declared);
    const value = ce.box(['g', 10]).evaluate({ materialization: true });
    expect(value.operator).toBe('List');
    expect(value.json).toEqual(['List', 11, 12]);
  });

  test.each([
    ['declared', true],
    ['not declared', false],
  ])('%s: evaluateAsync() lists the view', async (_, declared) => {
    const ce = engine(declared);
    const value = await ce
      .box(['g', 10])
      .evaluateAsync({ materialization: true });
    expect(value.operator).toBe('List');
    expect(value.json).toEqual(['List', 11, 12]);
  });

  test('declared: with no option, the view stays lazy', () => {
    const ce = engine(true);
    const value = ce.box(['g', 10]).evaluate();
    expect(value.operator).toBe('Map');
    expect(value.toString()).toMatchInlineSnapshot(`"[11,12]"`);
  });
});
