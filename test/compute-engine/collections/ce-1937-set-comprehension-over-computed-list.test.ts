import { ComputeEngine } from '../../../src/compute-engine';

//
// CE-1937: a set comprehension over a computed list of two integers
// (`{k | k ∈ Sort([5, 1])}`) held every integer between them, because the
// evaluated domain was read as a written `[a, b]`, which is a range. A lazy
// view (`Take`, `Reverse`) evaluates to itself, so it was not read at all.
// The evaluated domain is now read as a collection.
//

const ce = new ComputeEngine();
const value = (latex: string) => ce.parse(latex).evaluate().json;

describe('CE-1937 SET COMPREHENSION OVER A COMPUTED LIST', () => {
  test.each([
    ['\\{k \\mid k \\in \\operatorname{Sort}([5,1])\\}', ['Set', 1, 5]],
    ['\\{k \\mid k \\in \\operatorname{Take}([1,5,7],2)\\}', ['Set', 1, 5]],
    ['\\{k \\mid k \\in \\operatorname{Reverse}([1,5])\\}', ['Set', 1, 5]],
    ['\\{k^2 \\mid k \\in \\operatorname{Sort}([3,2,1])\\}', ['Set', 1, 4, 9]],
  ])('%s', (latex, expected) => {
    expect(value(latex)).toEqual(expected);
  });

  test('A written list of two integers is still a range', () => {
    expect(value('\\{k \\mid k \\in [1,4]\\}')).toEqual(['Set', 1, 2, 3, 4]);
  });

  test('A written range of more than 1000 integers stays unevaluated', async () => {
    // A written `List` of two integers is a range, which is too large here:
    // it is not read as the two-element list it evaluates to.
    const e = ce.expr([
      'Set',
      'k',
      ['Condition', ['Element', 'k', ['List', 1, 1001]]],
    ]);
    expect(e.evaluate().json).toEqual(e.json);
    expect((await e.evaluateAsync()).json).toEqual(e.json);
  });

  test('A symbol whose value is a list of two integers is a list', () => {
    const ce = new ComputeEngine();
    ce.assign('S', ce.expr(['List', 1, 5]));
    const e = ce.expr(['Set', 'k', ['Condition', ['Element', 'k', 'S']]]);
    expect(e.evaluate().json).toEqual(['Set', 1, 5]);
    expect(e.contains(ce.number(3))).toBe(false);
  });

  test('A range with an assigned bound is still enumerated', () => {
    const ce = new ComputeEngine();
    ce.assign('n', 3);
    const e = ce.expr([
      'Set',
      'k',
      ['Condition', ['Element', 'k', ['Range', 1, 'n']]],
    ]);
    expect(e.evaluate().json).toEqual(['Set', 1, 2, 3]);
  });

  test('A condition filters the elements of the computed list', () => {
    expect(
      value('\\{k \\mid k \\in \\operatorname{Sort}([5,1,7]), k>2\\}')
    ).toEqual(['Set', 5, 7]);
  });

  test('A view of a declared list with no value stays unevaluated', () => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<integer>');
    const e = ce.expr([
      'Set',
      'k',
      ['Condition', ['Element', 'k', ['Take', 'L', 2]]],
    ]);
    expect(e.evaluate().operator).toBe('Set');
    expect(e.evaluate().json).toEqual(e.json);
  });

  test('A string domain is not read as its characters', () => {
    const e = ce.expr(['Set', 'k', ['Condition', ['Element', 'k', "'abc'"]]]);
    expect(e.evaluate().json).toEqual(e.json);
  });

  test('The asynchronous evaluation gives the same elements', async () => {
    const e = ce.parse('\\{k \\mid k \\in \\operatorname{Sort}([5,1])\\}');
    expect((await e.evaluateAsync()).json).toEqual(['Set', 1, 5]);
    const t = ce.parse('\\{k \\mid k \\in \\operatorname{Take}([1,5,7],2)\\}');
    expect((await t.evaluateAsync()).json).toEqual(['Set', 1, 5]);
  });
});
