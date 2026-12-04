import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';

/**
 * The interpreter evaluates the whole value of a destructuring `let` before
 * it binds any name of the pattern, so an element that reads a name of the
 * pattern reads the binding from before the statement. The compiled
 * declaration of that name hides the earlier binding in the same scope: the
 * per-leaf form read the value just bound (300 became 6 below). Such a
 * statement is not compiled on any target, and the interpreter evaluates it.
 */
describe('A destructuring let whose value reads a name of the pattern', () => {
  const loop = (body: unknown, hi = 3): unknown => [
    'Loop',
    body,
    ['Element', 'k', ['Range', 1, hi]],
  ];
  const CASES: Array<{ name: string; json: unknown; expected: number }> = [
    {
      name: 'an element reads the outer value of a leaf',
      json: [
        'Block',
        ['Declare', 'a', 'integer', 100],
        ['Declare', 's', 'number', 0],
        loop([
          'Block',
          ['Declare', ['Tuple', 'a', 'b'], 'unknown', ['Tuple', 'k', 'a']],
          ['Assign', 's', ['Add', 's', 'b']],
        ]),
        's',
      ],
      expected: 300,
    },
    {
      name: 'a swap of two outer values',
      json: [
        'Block',
        ['Declare', 'a', 'integer', 1],
        ['Declare', 'b', 'integer', 2],
        ['Declare', 's', 'number', 0],
        loop([
          'Block',
          ['Declare', ['Tuple', 'a', 'b'], 'unknown', ['Tuple', 'b', 'a']],
          ['Assign', 's', ['Add', ['Multiply', 10, 's'], 'a']],
        ]),
        's',
      ],
      // Each turn reads a = 2 (the outer b): 2, 22, 222.
      expected: 222,
    },
  ];

  test.each(CASES)('$name: the interpreter value', ({ json, expected }) => {
    const ce = new ComputeEngine();
    expect(ce.box(json as any).evaluate().re).toBe(expected);
  });

  test.each(CASES)(
    '$name: the JavaScript fallback gives the interpreter value',
    ({ json, expected }) => {
      const ce = new ComputeEngine();
      const result = compile(ce.box(json as any), { to: 'javascript' });
      expect(result.success).toBe(false);
      expect(result.run!({})).toBe(expected);
    }
  );
});
