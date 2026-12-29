import { ComputeEngine } from '../../../src/compute-engine';

/**
 * ARCHITECTURE.md, "A search does not wait for a variable to get a value": an
 * expression that is not known yet is a different expression from every other one,
 * and the answer is final. `Element` asks whether a statement is true, and waits.
 */
const IF = ['If', ['Less', 1, 'c'], 3, 5];

describe('A SEARCH COMPARES EXPRESSIONS AS THEY ARE NOW', () => {
  test.each<[unknown, string, string]>([
    [['IndexOf', ['List', 'c', 7], 3], '0', '1'],
    [['Count', ['List', 'c', 7], 3], '0', '1'],
    [['Contains', ['List', 'c', 7], 3], 'False', 'True'],
    [['IndexOf', ['List', IF, 7], 3], '0', '1'],
    [['IndexOf', ['List', 3, 7], 'c'], '0', '1'],
    [['IndexOf', ['List', 3, 7], IF], '0', '1'],
    // A search over symbols answers.
    [['IndexOf', ['List', 'c', 'b'], 'b'], '2', '2'],
  ])('%j', (expr, unknown, known) => {
    const ce = new ComputeEngine();
    ce.declare('c', 'real');
    const answer = ce.box(expr as any).evaluate();
    expect(answer.toString()).toBe(unknown);
    ce.assign('c', 3);
    expect(answer.evaluate().toString()).toBe(unknown);
    expect(
      ce
        .box(expr as any)
        .evaluate()
        .toString()
    ).toBe(known);
  });

  test('Element waits', () => {
    const ce = new ComputeEngine();
    ce.declare('c', 'real');
    const answer = ce.box(['Element', 3, ['List', 'c', 7]] as any).evaluate();
    expect(answer.toString()).toBe('Element(3, [c,7])');
    ce.assign('c', 3);
    expect(answer.evaluate().toString()).toBe('True');
  });
});
