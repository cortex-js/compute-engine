/**
 * CE-1508: the type of a recursive function literal whose result pairs a
 * value with its recursive call comes back, under the same hypothesis, at
 * several depths of the recursive calls, depending on which body caches are
 * warm. The signature memo keyed on one text of that type, so every read of
 * the type of a call missed several times and derived the signature again.
 *
 * The memo now accepts each text that gave the same signature under the same
 * conditions (`_deriveSignatureOnce`, `boxed-value-definition.ts`). These
 * tests check that a read after the first ones stores no new derivation and
 * that the reported type does not change.
 */
import { ComputeEngine } from '../../../../src/compute-engine';

type MathJson = Parameters<ComputeEngine['box']>[0];

const PAIR: MathJson = [
  'Which',
  ['Equal', 'n', 0],
  1,
  'True',
  ['Tuple', ['Length', 'n'], ['P', ['Subtract', 'n', 1], 'x']],
];

function engineWith(declared: string): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('P', declared);
  ce.assign('P', ce.box(['Function', PAIR, 'n', 'x']));
  return ce;
}

function signatureMemo(ce: ComputeEngine): unknown {
  return (ce.lookupDefinition('P') as any).value._signatureMemo;
}

describe('CE-1508 signature memo of a recursive pair', () => {
  test('a read after the first ones derives no new signature', () => {
    const ce = engineWith('(unknown, unknown) -> unknown');
    const first = String(ce.box(['P', ['List', 1], 2]).type);
    String(ce.box(['P', ['List', 1], 2]).type);
    const memo = signatureMemo(ce);
    const texts = (memo as { valueTypes: Set<string> }).valueTypes.size;
    // The type of the body comes back at several depths of its recursive
    // calls: the memo holds each of their texts.
    expect(texts).toBeGreaterThan(1);
    for (let i = 0; i < 5; i++)
      expect(String(ce.box(['P', ['List', 1], 2]).type)).toBe(first);
    expect(signatureMemo(ce)).toBe(memo);
    expect((memo as { valueTypes: Set<string> }).valueTypes.size).toBe(texts);
  });

  test('the type is the same as with the declaration `function`', () => {
    const unknownResult = engineWith('(unknown, unknown) -> unknown');
    const fn = engineWith('function');
    for (let i = 0; i < 3; i++)
      expect(String(unknownResult.box(['P', ['List', 1], 2]).type)).toBe(
        String(fn.box(['P', ['List', 1], 2]).type)
      );
  });

  test('a new value of a free name still changes the result', () => {
    const ce = new ComputeEngine();
    ce.declare('a', { type: 'integer', inferred: true });
    ce.declare('R', '(unknown) -> unknown');
    ce.assign(
      'R',
      ce.box([
        'Function',
        [
          'If',
          ['LessEqual', 'i', 0],
          0,
          ['Tuple', 'a', ['R', ['Subtract', 'i', 1]]],
        ],
        'i',
      ])
    );
    for (let i = 0; i < 3; i++) String(ce.box(['R', 2]).type);
    const before = String(ce.box(['R', 2]).type);
    ce.assign('a', ce.box(['List', 1, 2]));
    const after = String(ce.box(['R', 2]).type);
    expect(after).not.toBe(before);
    expect(after).toMatch(/tuple<vector<integer\^2>/);
  });
});
