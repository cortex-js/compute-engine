import { ComputeEngine } from '../../../src/compute-engine';

/**
 * ARCHITECTURE.md, "An early answer holds later": while a name has no value, a
 * search gives an answer only when it is right for every value of the name.
 * Then evaluating early and assigning later agrees with assigning first.
 */
const IF = ['If', ['Less', 1, 'c'], 3, 5];
const WAITS = null;

describe('A SEARCH WAITS WHILE AN UNKNOWN CAN CHANGE ITS ANSWER', () => {
  // The answer while `c` has no value (`WAITS`: unevaluated), and with `c = 3`.
  test.each<[unknown, string | null, string]>([
    // An unknown element, or an unknown value searched for.
    [['IndexOf', ['List', 'c', 7], 3], WAITS, '1'],
    [['Count', ['List', 'c', 3], 3], WAITS, '2'],
    [['Contains', ['List', 'c', 7], 3], WAITS, 'True'],
    [['Element', 3, ['List', 'c', 7]], WAITS, 'True'],
    [['Unique', ['List', 'c', 3]], WAITS, '[3]'],
    [['Tally', ['List', 'c', 3]], WAITS, '([3], [2])'],
    [['IndexOf', ['List', 3, 7], 'c'], WAITS, '1'],
    [['Count', ['List', 3, 7], 'c'], WAITS, '1'],
    [['Contains', ['List', 3, 7], 'c'], WAITS, 'True'],
    // An `If` whose condition is not decided is an unknown too.
    [['IndexOf', ['List', IF, 7], 3], WAITS, '1'],
    [['IndexOf', ['List', 3, 7], IF], WAITS, '1'],
    [['Unique', ['List', IF, 3]], WAITS, '[3]'],
    // `c` can get the value of `b`.
    [['IndexOf', ['List', 'c', 'b'], 'b'], WAITS, 'IndexOf([3,b], b)'],
    // The answer is right for every value of `c`.
    [['IndexOf', ['List', 3, 'c'], 3], '1', '1'],
    [['IndexOf', ['List', 'c', 7], 'c'], '1', '1'],
    [['Contains', ['List', 'c', 3], 3], 'True', 'True'],
    [['Unique', ['List', 'c', 'c']], '[c]', '[3]'],
    [['Count', ['List', 'c', 'c'], 'c'], '2', '2'],
    // A search for a sequence. The `7` decides the last three.
    [['StartsWith', ['List', 'c', 7], ['List', 3]], WAITS, 'True'],
    [['EndsWith', ['List', 7, 'c'], ['List', 3]], WAITS, 'True'],
    [['ContainsSequence', ['List', 7, 'c'], ['List', 7, 3]], WAITS, 'True'],
    [['RangeOf', ['List', 'c', 1, 3, 1], ['List', 3, 1]], WAITS, '[1,2]'],
    [['StartsWith', ['List', 'c', 7], ['List', 3, 8]], 'False', 'False'],
    [['ContainsSequence', ['List', 'c', 7], ['List', 7]], 'True', 'True'],
    [['RangeOf', ['List', 7, 'c'], ['List', 7]], '[1]', '[1]'],
    // Nothing is unknown.
    [['IndexOf', ['List', 1, 7], 3], '0', '0'],
    [['Count', ['List', 'Pi', 7], 3], '0', '0'],
    // `Missing` is found only where `Missing` is.
    [['IndexOf', ['List', 'Missing', 'c'], 'c'], '2', '2'],
  ])('%j', (expr, unknown, known) => {
    const ce = new ComputeEngine();
    ce.declare('c', 'real');
    const early = ce.box(expr as any).evaluate();
    if (unknown === WAITS) expect(early.operator).toBe((expr as string[])[0]);
    else expect(early.toString()).toBe(unknown);
    ce.assign('c', 3);
    expect(early.evaluate().toString()).toBe(known);
    const late = ce.box(expr as any).evaluate();
    expect(late.toString()).toBe(known);
  });
});
