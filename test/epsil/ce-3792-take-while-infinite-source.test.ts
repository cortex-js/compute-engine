import { ComputeEngine } from '../../src/compute-engine.js';
import { countWithPrefixWalk } from '../../src/compute-engine/collection-utils.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

//
// CE-3792: `takeWhile` on an infinite source.
//
// The prefix of an infinite source ends at the first element that fails the
// predicate, so it can be finite. Its count is known after a walk of the
// prefix. The walk is in `count`: `isFiniteCollection` stays quick, and is
// not known for such a prefix. A reader that needs every element takes a
// known count as the proof that the prefix is finite
// (`isFiniteWhenCounted()`), and a reader that needs a few elements does not
// walk the prefix.
//
// A prefix whose walk does not end (the predicate holds for every element
// the walk reads) has no count: it stays unevaluated, as before.
//

function run(source: string): string[] {
  const lines: string[] = [];
  const ce = new ComputeEngine();
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  executeEpsil(ce, source);
  return lines;
}

describe('CE-3792: TAKEWHILE ON AN INFINITE SOURCE', () => {
  test('the witness', () => {
    // `iterate(x => 2x, 1)` starts at `2` (`collections.md`, `iterate`):
    // the elements below 100 are 2, 4, 8, 16, 32 and 64.
    expect(
      run(`print(takeWhile(1..oo, x => x^2 < 50))
print(listFrom(takeWhile(1..oo, x => x^2 < 50)))
print(length(takeWhile(iterate(x => 2x, 1), y => y < 100)))
print(listFrom(takeWhile(take(1..oo, 100), x => x^2 < 50)))`)
    ).toEqual(['[1,2,3,4,5,6,7]', '[1,2,3,4,5,6,7]', '6', '[1,2,3,4,5,6,7]']);
  });

  test('the readers of a finite prefix', () => {
    expect(
      run(`let t = takeWhile(1..oo, x => x^2 < 50)
print(sum(t))
print(reverse(t))
print(isEmpty(t))
print(listFrom(takeWhile(1..oo, x => x < 0)))
print(takeWhile(iterate(x => 2x, 1), y => y < 100))
print(listFrom(takeWhile(filter(1..oo, x => isPrime(x)), y => y < 30)))
print(listFrom(takeWhile(cycle([1, 2, 3]), y => y < 3)))`)
    ).toEqual([
      '28',
      '[7,6,5,4,3,2,1]',
      'false',
      '[]',
      '[2,4,8,16,32,64]',
      '[2,3,5,7,11,13,17,19,23,29]',
      '[1,2]',
    ]);
  });

  test('a prefix whose walk does not end stays unevaluated', () => {
    expect(
      run(`print(length(takeWhile(1..oo, x => x > 0)))
print(takeWhile(1..oo, x => x < z))`)
    ).toEqual([
      'Length(TakeWhile(1..oo, (x) => 0 < x))',
      'TakeWhile(1..oo, (x) => x < z)',
    ]);
  });

  // The walk that finds the count fills the element memo, so the reader
  // that follows does not apply the predicate again. A read of the first
  // element does not walk the prefix.
  test('the predicate runs once for each element', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    let bound = Infinity;
    ce.declare('P', {
      signature: '(integer) -> boolean',
      pure: true,
      evaluate: ([x]) => {
        calls += 1;
        return x.re < bound ? ce.True : ce.False;
      },
    } as never);
    const read = (op: string, b: number): [string, number] => {
      calls = 0;
      bound = b;
      const value = ce
        .box([
          op,
          [
            'TakeWhile',
            ['Range', 1, { num: '+Infinity' }],
            ['Function', ['P', 'x'], 'x'],
          ],
        ] as never)
        .evaluate()
        .toString();
      return [value, calls];
    };
    // A reader that needs a few elements, of a prefix that does not end.
    const tw = [
      'TakeWhile',
      ['Range', 1, { num: '+Infinity' }],
      ['Function', ['P', 'x'], 'x'],
    ];
    const twice = ['Function', ['Multiply', 2, 'y'], 'y'];
    const above1 = ['Function', ['Greater', 'y', 1], 'y'];
    const reads = (json: unknown, b = Infinity): [string, number] => {
      calls = 0;
      bound = b;
      const value = ce
        .box(json as never)
        .evaluate()
        .toString();
      return [value, calls];
    };
    expect(reads(['At', tw, 3])).toEqual(['3', 3]);
    expect(reads(['Take', tw, 2])).toEqual(['[1,2]', 2]);
    expect(reads(['At', tw, ['Range', 1, 2]])).toEqual(['[1,2]', 2]);
    expect(reads(['First', ['Map', twice, tw]])).toEqual(['2', 1]);
    expect(reads(['First', ['Filter', tw, above1]])).toEqual(['2', 2]);
    expect(reads(['Find', tw, above1])).toEqual(['2', 2]);
    expect(reads(['IsEmpty', tw])[1]).toBe(1);
    expect(reads(['ListFrom', ['Zip', tw, ['List', 5, 6]]])).toEqual([
      '[(1, 5),(2, 6)]',
      3,
    ]);
    // Readers of the whole prefix, from the end or through another view.
    expect(reads(['Last', tw], 4)).toEqual(['3', 4]);
    expect(reads(['At', tw, -2], 4)).toEqual(['2', 4]);
    expect(reads(['ListFrom', ['Reverse', tw]], 4)).toEqual(['[3,2,1]', 4]);
    expect(reads(['Max', tw], 4)).toEqual(['3', 4]);
    expect(reads(['Mean', tw], 4)).toEqual(['2', 4]);
    expect(reads(['Reduce', tw, 'Multiply', 1], 4)).toEqual(['6', 4]);
    expect(reads(['CountIf', tw, above1], 4)).toEqual(['2', 4]);
    expect(reads(['Length', ['Filter', tw, above1]], 4)).toEqual(['2', 4]);
    expect(reads(['Multiply', 2, tw], 4)).toEqual(['[2,4,6]', 4]);
    expect(reads(['Length', ['Zip', tw, ['List', 5, 6]]], 4)[0]).toBe('2');
    // A reader of a few elements over another lazy form of the prefix.
    expect(reads(['First', ['Cycle', tw]])).toEqual(['1', 1]);
    expect(reads(['First', ['Multiply', 2, tw]])).toEqual(['2', 1]);
    expect(reads(['Length', ['List', tw, tw]])).toEqual(['2', 0]);
    expect(
      reads(['Take', ['Zip', tw, ['Range', 1, { num: '+Infinity' }]], 2])[1]
    ).toBeLessThanOrEqual(3);
    // The preview of a longer prefix does not search its end.
    expect(reads(tw)).toEqual(['[1,2,3,4,5,...]', 11]);
    // A comparison reads one element more than the other side has.
    expect(reads(['Equal', tw, ['List', 1, 2]])).toEqual(['"False"', 3]);
    expect(reads(['Equal', tw, ['List', 1, 2, 3]], 4)).toEqual(['"True"', 4]);
    const zip = ['Zip', tw, ['Range', 1, 1000]];
    const [verdict, zipCalls] = reads(['Equal', zip, ['List', 1, 2]]);
    expect(verdict).toBe('"False"');
    expect(zipCalls).toBeLessThanOrEqual(4);
    expect(reads(zip)[1]).toBeLessThanOrEqual(11);
    // The bound of the search.
    expect(reads(['Length', tw])[1]).toBe(1024);

    expect(read('First', Infinity)).toEqual(['1', 1]);
    expect(read('ListFrom', 4)).toEqual(['[1,2,3]', 4]);
    expect(read('Sum', 4)).toEqual(['6', 4]);
  });

  // An impure view is not walked for its finiteness: the memos do not keep
  // that walk, so each read would walk again. It stays unevaluated, and a
  // read of its first element applies the predicate once.
  test('a predicate with an effect', () => {
    expect(
      run(`let m = 0
function p(x) scope { m = m + 1; x < 3 }
print(listFrom(takeWhile(1..oo, p)), m)
print(first(takeWhile(1..oo, p)), m)`)
    ).toEqual(['ListFrom(TakeWhile(1..oo, p)) 0', '1 1']);
  });

  test('the count and the finiteness of the view', () => {
    const ce = new ComputeEngine();
    const view = (bound: number) =>
      ce.box([
        'TakeWhile',
        ['Range', 1, { num: '+Infinity' }],
        ['Function', ['Less', 'x', bound], 'x'],
      ] as never);
    // The facets stay quick: they do not search the end of the prefix.
    const v = view(8);
    expect(v.count).toBeUndefined();
    expect(v.isFiniteCollection).toBeUndefined();
    // A reader of every element asks for the search.
    expect(countWithPrefixWalk(v)).toBe(7);
    // The memo keeps the count.
    expect(v.count).toBe(7);
    // Past `ce.iterationLimit`, the count is not known.
    ce.iterationLimit = 100;
    expect(countWithPrefixWalk(view(500))).toBeUndefined();
  });

  // The search of the end is asked for by the reader. A read of a few elements
  // that runs a callback must not change what the callback reads: `length` in
  // a predicate finds the end of its own prefix.
  test('a prefix in a predicate of another view', () => {
    const T = 'takeWhile(1..oo, x => x < 8)';
    const value = (source: string): string => {
      const ce = new ComputeEngine();
      return String(executeEpsil(ce, source).value);
    };
    const f = `let f = takeWhile(1..10, k => k < length(${T}))`;
    expect(value(`${f}\n[length(take(f, 20)), sum(f)]`)).toBe('[6,21]');
    expect(value(`${f}\n[sum(f), length(take(f, 20))]`)).toBe('[21,6]');
    expect(
      value(
        `[1,2,3,4,5,6,7,8] |> dropWhile(k => k < length(${T})) |> take(5) |> length`
      )
    ).toBe('2');
    expect(
      value(`length(zip([k for k in 1..10 if k < length(${T})], 1..20))`)
    ).toBe('6');
  });

  // The value of an expression does not depend on the reader of the view, or
  // on an earlier read or print of it.
  test('the value does not depend on the reader', () => {
    const T = 'takeWhile(1..oo, x => x < 8)';
    const lines: string[] = [];
    const value = (source: string): string => {
      const ce = new ComputeEngine();
      ce.effects = {
        console: {
          log: (line: string) => void lines.push(line),
          readLine: () => undefined,
        },
      } as never;
      return String(executeEpsil(ce, source).value);
    };
    expect(value(`length(filter(1..20, k => k < sum(${T} + [1,2,3])))`)).toBe(
      '11'
    );
    const f = `let f = takeWhile(1..oo, k => k < sum(${T} + [1,2,3]))`;
    expect(value(`${f}\n[first(f), length(f), sum(f)]`)).toBe('[1,11,66]');
    expect(value(`${f}\n[sum(f), length(f), first(f)]`)).toBe('[66,11,1]');
    for (const read of ['length(t)', 'print(t)', 'sum(t)'])
      expect(value(`let t = ${T}\n${read}\nt + [1,2,3]`)).toBe('[2,4,6]');
    // A result of the predicate that is not a verdict does not end the prefix.
    expect(value(`listFrom(takeWhile(1..oo, k => k in ${T}))`)).toMatch(
      /^ListFrom\(/
    );
    expect(value(`sum(takeWhile(1..oo, k => k < norm(${T})))`)).not.toBe('0');
    expect(value(`isEmpty(takeWhile(1..oo, k => k in ${T}))`)).toMatch(
      /^IsEmpty\(/
    );
    expect(value(`takeWhile(1..oo, k => k in ${T})`)).not.toBe('[]');
    // The print of a prefix with an undecided predicate is one line.
    lines.length = 0;
    expect(value('let a = print(takeWhile(1..oo, x => x < z))\na')).toBe(
      '"Nothing"'
    );
    expect(lines.length).toBe(1);
    expect(value(`sum(${T} + 1)`)).toBe('35');
    expect(value(`sum(${T}^2)`)).toBe('140');
  });

  test('a known count is kept when a nested read skips a walk', () => {
    const ce = new ComputeEngine();
    const all = [
      'TakeWhile',
      ['Range', 1, { num: '+Infinity' }],
      ['Function', 'True', 'y'],
    ];
    const prefix = ce.box([
      'TakeWhile',
      ['Range', 1, { num: '+Infinity' }],
      ['Function', ['Less', 'x', ['Length', ['Take', all, 4]]], 'x'],
    ] as never);
    expect(prefix.at(-1)!.toString()).toBe('3');
    const zip = ce.box(['Zip', ['Take', all, 2], ['Range', 1, 10001]] as never);
    expect(countWithPrefixWalk(zip)).toBe(2);
  });

  // Each of these did not end, or computed thousands of elements that grow.
  test('a search is made only for a prefix, and only by a full reader', () => {
    const value = (source: string): string => {
      const ce = new ComputeEngine();
      return ce.withTimeLimit({ ms: 5000, label: 'test' }, () =>
        String(executeEpsil(ce, source).value)
      );
    };
    const T = 'takeWhile(1..oo, x => x < 8)';
    const growing = 'takeWhile(iterate(x => x^2, 2), x => x > 0)';
    expect(value(`first(2 * ${growing})`)).toBe('8');
    expect(value(growing)).toBe('[4,16,256,65536,4294967296,...]');
    expect(
      value(`length(zip(${T}, filter(1..oo, x => x < 3), [1,2,3,4]))`)
    ).toMatch(/^Length\(/);
    expect(value(`length(zip(${T}, 1..oo))`)).toBe('7');
    expect(value(`length(zip(${T}, ${T}))`)).toBe('7');
    expect(value(`${T} == 1..7`)).toBe('"True"');
    expect(value(`${T} == [1, 2]`)).toBe('"False"');
    expect(value(`count(${T}, x => x > 3)`)).toBe('4');
    expect(value(`listFrom(unique(${T}))`)).toBe('[1,2,3,4,5,6,7]');
  });
});
