import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

// The membership in a literal `Set` decides a pair of concrete values of two
// domains (a number, a string, a boolean constant, a literal list): they
// differ. Two literal lists are compared by value, element by element. A
// value with an unknown stays undecided.

const ce = new ComputeEngine();

function run(source: string): string {
  return executeEpsil(ce, source).value.toString();
}

describe('the witness of CE-3518', () => {
  test.each([
    ['[3,4] in set([1,2])', '"False"'],
    ['"b" in set("a",1)', '"False"'],
    ['["b","a"][set("a",1)]', '["a"]'],
    ['["b","a"][_ == "a" or _ == 1]', '["a"]'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });
});

describe('the membership in a small literal set', () => {
  test.each([
    ['[1,2] in set([1,2])', '"True"'],
    ['[1/2, 1] in set([0.5, 1])', '"True"'],
    ['[[1], "a"] in set([[1], "a"])', '"True"'],
    ['[[1], "a"] in set([[1], "b"])', '"False"'],
    ['[1] in set(1, "a")', '"False"'],
    ['[1] in set([1, 2], [2])', '"False"'],
    ['1 in set([1], "a", true)', '"False"'],
    ['true in set(1, "a", [true])', '"False"'],
    ['"a" in set(1, "a")', '"True"'],
    ['set([1,2],[3]) == set([3],[1,2])', '"True"'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a value with an unknown stays undecided', () => {
    const s = ce.box(['Set', ['List', 1, 2], "'a'"]);
    // `x` can be `2`
    expect(s.contains(ce.box(['List', 1, 'x']))).toBeUndefined();
    // The second elements differ, whatever `x` is
    expect(s.contains(ce.box(['List', 'x', 1]))).toBe(false);
    // `x` can be a string or a number
    expect(s.contains(ce.symbol('x'))).toBeUndefined();
    expect(ce.box(['Set', 'x', 1]).contains(ce.string('b'))).toBeUndefined();
    expect(
      ce.box(['Set', 'x', 1]).contains(ce.box(['List', 1]))
    ).toBeUndefined();
    // A tuple is a value, not a list (`Equal([1, 2], (1, 2))` is `False`)
    expect(
      ce.box(['Set', ['Tuple', 1, 2]]).contains(ce.box(['List', 1, 2]))
    ).toBe(false);
  });
});

describe('the witness of CE-3828', () => {
  // A relation is a set of pairs: the membership of a pair that is not in it
  // is false.
  test('the program as written', () => {
    const lines: string[] = [];
    const engine = new ComputeEngine();
    engine.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const source = [
      'let R = set((1, 2), (2, 3))',
      'print((2, 1) in R)',
      'print((1, 2) in R, (2, 1) in [(1, 2), (2, 3)], 3 in set(1, 2))',
      'print(forAll(x in set(1, 2), (x, 1) in set((1, 1), (2, 2))))',
    ].join('\n');
    executeEpsil(engine, source);
    expect(lines).toEqual(['false', 'true false false', 'false']);
  });

  test.each([
    ['(2, 1) not in set((1, 2), (2, 3))', '"True"'],
    ['contains(set((1, 2), (2, 3)), (2, 1))', '"False"'],
    ['(1, 2) in set((1, 2, 3), (1.5, 2))', '"False"'],
    ['(1/2, 1) in set((0.5, 1))', '"True"'],
    ['(1, (2, 3)) in set((1, (2, 4)))', '"False"'],
    ['3 in set((1, 2), 4)', '"False"'],
    ['[1, 2] in set((1, 2))', '"False"'],
    ['(1, 2) in set([1, 2])', '"False"'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a tuple with an unknown', () => {
    const s = ce.box(['Set', ['Tuple', 1, 2], ['Tuple', 2, 3]]);
    // `x` can be `1`
    expect(s.contains(ce.box(['Tuple', 'x', 2]))).toBeUndefined();
    // The second elements differ, whatever `x` is
    expect(s.contains(ce.box(['Tuple', 'x', 5]))).toBe(false);
  });
});

describe('the membership in a large literal set', () => {
  // More elements than the size from which the index is used (32).
  const lists: Expression[] = Array.from({ length: 20 }, (_, i) =>
    ce.box(['List', i, i + 1])
  );
  const strings: Expression[] = Array.from({ length: 20 }, (_, i) =>
    ce.string(`s${i}`)
  );
  const numbers: Expression[] = Array.from({ length: 20 }, (_, i) =>
    ce.number(100 + i)
  );
  const large = (xs: Expression[]) => ce.function('Set', xs);

  test('a list target', () => {
    const s = large([...lists, ...strings, ...numbers, ce.symbol('Pi')]);
    expect(s.contains(ce.box(['List', 3, 4]))).toBe(true);
    expect(s.contains(ce.box(['List', 3, 5]))).toBe(false);
    expect(s.contains(ce.box(['List', 3]))).toBe(false);
    expect(s.contains(ce.box(['List', 0.5, 1.5]))).toBe(false);
    expect(
      large([...lists, ce.box(['List', ['Rational', 1, 2], 1])]).contains(
        ce.box(['List', 0.5, 1])
      )
    ).toBe(true);
    expect(s.contains(ce.box(['List', 'x', 4]))).toBeUndefined();
    expect(
      large([...lists, ce.symbol('x')]).contains(ce.box(['List', 3, 5]))
    ).toBeUndefined();
  });

  test('a number or a string target', () => {
    const s = large([...lists, ...strings, ...numbers]);
    expect(s.contains(ce.number(105))).toBe(true);
    expect(s.contains(ce.number(5))).toBe(false);
    expect(s.contains(ce.symbol('Pi'))).toBe(false);
    expect(s.contains(ce.string('s3'))).toBe(true);
    expect(s.contains(ce.string('t'))).toBe(false);
    expect(s.contains(ce.symbol('True'))).toBe(false);
    expect(
      large([...numbers, ...strings, ce.symbol('x')]).contains(ce.number(5))
    ).toBeUndefined();
  });

  test('a tuple target', () => {
    const tuples: Expression[] = Array.from({ length: 20 }, (_, i) =>
      ce.box(['Tuple', i, i + 1])
    );
    const s = large([...tuples, ...lists, ...numbers]);
    expect(s.contains(ce.box(['Tuple', 3, 4]))).toBe(true);
    expect(s.contains(ce.box(['Tuple', 4, 3]))).toBe(false);
    expect(s.contains(ce.box(['Tuple', 3]))).toBe(false);
    expect(s.contains(ce.box(['Tuple', 0.5, 1.5]))).toBe(false);
    // A list is not a tuple, and a number is not a tuple
    expect(s.contains(ce.box(['List', 30, 31]))).toBe(false);
    expect(s.contains(ce.number(5))).toBe(false);
    expect(s.contains(ce.box(['Tuple', 'x', 4]))).toBeUndefined();
    expect(s.contains(ce.box(['Tuple', 'x', 40]))).toBe(false);
    expect(
      large([...tuples, ce.symbol('x')]).contains(ce.box(['Tuple', 3, 5]))
    ).toBeUndefined();
  });
});
