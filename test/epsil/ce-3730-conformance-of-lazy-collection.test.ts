import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3730: `x is P` and `conforms(x, "P")` when `x` holds a finite lazy
// collection (the value of `map`, of `filter` or of a comprehension). The
// collection is listed, so that the type of its elements is exact; it stayed
// `Conforms(x, "P")`.
//

const PLUS = `protocol Plus { function plus(self: Self, other: Self) -> Self }
type integer is Plus { function plus(self, other: integer) -> integer { self + other } }
type list<T> is Plus where T is Plus {
  function plus(self, other: Self) -> Self { map((a, b) => plus(a, b), self, other) }
}
`;

function printed(source: string): string[] {
  const lines: string[] = [];
  const ce = new ComputeEngine();
  const log = console.log;
  console.log = (...args: unknown[]) => lines.push(args.join(' '));
  try {
    executeEpsil(ce, source);
  } finally {
    console.log = log;
  }
  return lines;
}

/** What `print` shows of the value of the last line of `source`. */
function value(source: string): string {
  const lines = source.split('\n');
  const last = lines.pop();
  return printed([...lines, `print(${last})`].join('\n')).join('\n');
}

describe('CE-3730: CONFORMANCE OF A LAZY COLLECTION', () => {
  test('the witness', () => {
    expect(
      printed(
        PLUS +
          `let a = map(x => x + 1, [1, 2])
let b: list<integer> = map(x => x + 1, [1, 2])
let c = [x + 1 for x in [1, 2]]
print(a is Plus, b is Plus, c is Plus, [2, 3] is Plus, type(a), type(b))`
      )
    ).toEqual([
      'true true true true TypeFrom("list<number>") TypeFrom("list<integer>")',
    ]);
  });

  test('conforms() of a map', () => {
    expect(value(PLUS + `conforms(map(x => x + 1, [1, 2]), "Plus")`)).toBe(
      'true'
    );
  });

  test('a list whose elements do not conform', () => {
    expect(value(PLUS + `map(x => x / 2, [1, 2]) is Plus`)).toBe('false');
  });

  test('a nested comprehension', () => {
    expect(
      value(
        PLUS + `let n = [[x * y for x in [1, 2]] for y in [1, 2]]\nn is Plus`
      )
    ).toBe('true');
  });

  test('a filter', () => {
    expect(value(PLUS + `filter([1, 2, 3], x => x > 1) is Plus`)).toBe('true');
  });

  test('a map over a set', () => {
    expect(
      value(`protocol P {}
protocol Q {}
type set<T> is P where T is Q
type integer is Q
map(x => x + 1, set(1, 2)) is P`)
    ).toBe('true');
  });

  test('in a function, for each argument', () => {
    expect(
      value(
        PLUS +
          `function f(xs) { map(x => x + 1, xs) is Plus }\n[f([1, 2]), f([0.5])]`
      )
    ).toBe('[true,false]');
  });

  test('an infinite collection stays unevaluated', () => {
    expect(value(PLUS + `map(x => x + 1, 1..oo) is Plus`)).toBe(
      'Conforms(Map((x) => x + 1, 1..oo), "Plus")'
    );
  });

  test('a collection longer than maxCollectionSize stays unevaluated', () => {
    expect(value(PLUS + `map(x => x + 1, 1..10000000) is Plus`)).toBe(
      'Conforms(Map((x) => x + 1, 1..10000000), "Plus")'
    );
  });

  test('a range is tested by its type `range`', () => {
    expect(
      value(`protocol Q {}
type range is Q
[1..3 is Q, 1..10000000 is Q, [1, 2, 3] is Q]`)
    ).toBe('[true,true,false]');
    // A range also conforms by the type of its list.
    expect(value(PLUS + `[1..3 is Plus, map(x => x, 1..3) is Plus]`)).toBe(
      '[true,true]'
    );
    // A range that is not listed and whose type does not conform: undecided.
    expect(value(PLUS + `1..10000000 is Plus`)).toBe(
      'Conforms(1..10000000, "Plus")'
    );
  });

  test('an infinite range stays unevaluated: its type is not `range`', () => {
    expect(
      value(`protocol Q {}
type range is Q
1..oo is Q`)
    ).toBe('Conforms(1..oo, "Q")');
  });

  test('the function of a comprehension runs once for each element', () => {
    expect(
      printed(
        PLUS +
          `function f(x) {
  print("f", x)
  x
}
print([f(x) for x in [1, 2]] is Plus)`
      )
    ).toEqual(['f 1', 'f 2', 'true']);
  });

  test('an undecided test keeps the list, and does not list again', () => {
    expect(
      printed(
        PLUS +
          `function g(x) {
  print("g", x)
  y => y + x
}
let r = [g(x) for x in [1, 2]] is Plus
print(r)
print(r)`
      )
    ).toEqual([
      'g 1',
      'g 2',
      'Conforms([(y) => y + 1,(y) => y + 2], "Plus")',
      'Conforms([(y) => y + 1,(y) => y + 2], "Plus")',
    ]);
  });
});
