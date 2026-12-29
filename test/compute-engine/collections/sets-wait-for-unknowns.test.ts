import { ComputeEngine } from '../../../src/compute-engine';

/**
 * ARCHITECTURE.md, "An early answer holds later": while a name has no value,
 * a set operation or a count of distinct elements gives an answer only when it
 * is right for every value of the name.
 */
const WAITS = null;

describe('A SET OPERATION WAITS WHILE AN UNKNOWN CAN CHANGE ITS ANSWER', () => {
  // The answer while `c` has no value (`WAITS`: unevaluated), and with `c = 3`.
  test.each<[unknown, string | null, string]>([
    [['Length', ['Set', 'c', 3]], WAITS, '1'],
    [['Count', ['Set', 'c', 3]], WAITS, '1'],
    [['Intersection', ['Set', 'c', 7], ['Set', 3, 7]], WAITS, 'Set(3, 7)'],
    [['Intersection', ['Set', 3, 7], ['Set', 'c', 7]], WAITS, 'Set(3, 7)'],
    [['SetMinus', ['Set', 'c', 7], ['Set', 3]], WAITS, 'Set(7)'],
    [['SetMinus', ['Set', 3, 7], 'c'], WAITS, 'Set(7)'],
    [['SymmetricDifference', ['Set', 'c', 7], ['Set', 3]], WAITS, 'Set(7)'],
    [['Length', ['Union', ['Set', 'c'], ['Set', 3]]], WAITS, '1'],
    [['Counts', ['List', 'c', 3]], WAITS, '{"3" -> 2}'],
    [
      ['GroupBy', ['List', 'c', 3], ['Function', 'k', 'k']],
      WAITS,
      '{"3" -> [3,3]}',
    ],
    // The answer is right for every value of `c`.
    [['Length', ['Set', 'c']], '1', '1'],
    [['Length', ['List', 'c', 3]], '2', '2'],
    [
      ['Intersection', ['Set', 'c', 7], ['Set', 'c', 7]],
      'Set(7, c)',
      'Set(3, 7)',
    ],
    [['SetMinus', ['Set', 'c'], 'c'], '"EmptySet"', '"EmptySet"'],
    // Nothing is unknown.
    [['SetMinus', ['Set', 3, 7], ['Set', 7]], 'Set(3)', 'Set(3)'],
    [['Length', ['Set', 'Pi', 3]], '2', '2'],
  ])('%j', (expr, unknown, known) => {
    const ce = new ComputeEngine();
    ce.declare('c', 'real');
    const early = ce.box(expr as any).evaluate();
    if (unknown === WAITS) expect(early.operator).toBe((expr as string[])[0]);
    else expect(early.toString()).toBe(unknown);
    ce.assign('c', 3);
    expect(early.evaluate().toString()).toBe(known);
    expect(
      ce
        .box(expr as any)
        .evaluate()
        .toString()
    ).toBe(known);
  });
});
