/**
 * The elements of a string are its grapheme clusters. `Reverse`, `Sort`,
 * `RandomShuffle` and `Unique` of a string return a string whose clusters
 * are formed again: a combining mark (U+0301) moved after a letter joins it.
 * So `Reverse(mark + "a")` is `"a" + mark`, one character where its source
 * has two.
 *
 * `Count`, `Length`, `IsEmpty` and `Contains` look through these wrappers
 * when the call is boxed (`peekWrappers`, `library/collections.ts`). They
 * keep a wrapper whose source can be a string, and count or search the
 * string that the wrapper returns.
 *
 * A lazy string view over a source that is not evaluated yet
 * (`Reverse(Sort("cab"))`) is joined over the value of its source
 * (`evaluateStringPreservingCollection`, `boxed-expression/boxed-function.ts`).
 */

import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();
const value = (json: unknown) => ce.box(json as never).evaluate().json;
const str = (s: string) => ({ str: s });
/** The combining acute accent, U+0301. */
const mark = String.fromCharCode(0x301);

describe('a size or membership query of a wrapper over a string', () => {
  test('the count of the string that the wrapper returns', () => {
    expect(value(['Length', ['Reverse', str(`${mark}a`)]])).toBe(1);
    expect(value(['Count', ['Reverse', str(`${mark}a`)]])).toBe(1);
    // `Sort(mark + "ba")` is `"ab" + mark`, two characters.
    expect(value(['Length', ['Sort', str(`${mark}ba`)]])).toBe(2);
    expect(value(['Length', ['Reverse', ['Sort', str(`${mark}ba`)]]])).toBe(2);
    expect(value(['IsEmpty', ['Reverse', str(`${mark}a`)]])).toBe('False');
  });

  test('the membership of the string that the wrapper returns', () => {
    // `"a" + mark` is one character: it holds neither `"a"` nor the mark
    // alone.
    expect(value(['Contains', ['Reverse', str(`${mark}a`)], str('a')])).toBe(
      'False'
    );
    expect(value(['Contains', ['Reverse', str(`${mark}a`)], str(mark)])).toBe(
      'False'
    );
    expect(value(['Contains', ['Unique', str('aab')], str('a')])).toBe('True');
  });

  test('the wrapper over a string is kept in the canonical form', () => {
    expect(ce.box(['Length', ['Reverse', str('abc')]]).json).toEqual([
      'Length',
      ['Reverse', "'abc'"],
    ]);
    // The count of a shuffled string depends on the draw, so only the form
    // is tested.
    expect(ce.box(['Length', ['RandomShuffle', str('abc')]]).json).toEqual([
      'Length',
      ['RandomShuffle', "'abc'"],
    ]);
    ce.declare('s1403', 'string');
    expect(ce.box(['Count', ['Sort', 's1403']]).json).toEqual([
      'Count',
      ['Sort', 's1403'],
    ]);
  });

  test('a list source is still read without the wrapper', () => {
    expect(ce.box(['Length', ['Reverse', ['List', 3, 1, 2]]]).json).toEqual([
      'Length',
      ['List', 3, 1, 2],
    ]);
  });

  test('the Epsil route', () => {
    const run = (source: string) =>
      executeEpsil(new ComputeEngine(), source).value.json;
    expect(run('length(reverse("\\u{301}a"))')).toBe(1);
    expect(run('length(sort("\\u{301}ba"))')).toBe(2);
  });
});

describe('a string view over a source that is not evaluated yet', () => {
  test('Reverse of a sorted string', () => {
    expect(value(['Reverse', ['Sort', str('cab')]])).toBe("'cba'");
    expect(value(['Reverse', ['Sort', str(`${mark}ba`)]])).toBe(`'b${mark}a'`);
  });

  test('Reverse of a string without duplicates', () => {
    expect(value(['Reverse', ['Unique', str('cab')]])).toBe("'bac'");
  });

  test('the other views of a sorted string', () => {
    const sorted = ['Sort', str('cab')];
    expect(value(['Take', sorted, 2])).toBe("'ab'");
    expect(value(['Take', ['Unique', str('cab')], 2])).toBe("'ca'");
    expect(value(['Drop', sorted, 1])).toBe("'bc'");
    expect(value(['Rest', sorted])).toBe("'bc'");
    expect(value(['RotateLeft', sorted, 1])).toBe("'bca'");
    expect(value(['Slice', sorted, 1, 2])).toBe("'ab'");
    expect(value(['Join', ['Take', sorted, 2], str('z')])).toBe("'abz'");
    expect(value(['Reverse', ['Take', sorted, 2]])).toBe("'ba'");
  });
});

describe('the count of a reordering of a string that is not evaluated yet', () => {
  const count = (json: unknown) => ce.box(json as never).count;

  test('a reordering whose characters are grouped again has no count', () => {
    // `Reverse(mark + "a")` is `"a" + mark`, one character.
    expect(count(['Reverse', str(`${mark}a`)])).toBeUndefined();
    expect(count(['RotateLeft', str(`${mark}a`), 1])).toBeUndefined();
    expect(count(['RotateRight', str(`${mark}a`), 1])).toBeUndefined();
    // The order of `Sort` and `RandomShuffle` is not known before the
    // evaluation.
    expect(count(['Sort', str(`${mark}a`)])).toBeUndefined();
    expect(count(['RandomShuffle', str(`${mark}a`)])).toBeUndefined();
    expect(count(['Sort', str('cab')])).toBeUndefined();
  });

  test('the count agrees with the evaluated string', () => {
    for (const json of [
      ['Reverse', str(`${mark}a`)],
      ['RotateLeft', str(`${mark}a`), 1],
      ['RotateRight', str(`${mark}a`), 1],
      ['RotateLeft', ['Reverse', str(`${mark}ab`)], 1],
      ['Take', ['Reverse', str(`${mark}a`)], 2],
      ['Reverse', str('héllo')],
      ['RotateLeft', str('abc'), 1],
    ]) {
      const c = count(json);
      const v = ce.box(json as never).evaluate();
      expect(typeof v.string).toBe('string');
      if (c !== undefined) expect(c).toBe(v.count);
    }
  });

  test('a reordering that keeps the characters keeps the count', () => {
    expect(count(['Reverse', str('héllo')])).toBe(5);
    expect(count(['RotateLeft', str('abc'), 1])).toBe(3);
    expect(count(['RotateRight', str('abc'), 2])).toBe(3);
    expect(count(['Reverse', ['List', 1, 2, 3]])).toBe(3);
    expect(count(['Sort', ['List', 3, 1, 2]])).toBe(3);
  });

  test('a rotation whose characters are grouped again evaluates to a string', () => {
    const text = (json: unknown) =>
      ce
        .box(json as never)
        .evaluate()
        .string?.normalize('NFD');
    expect(text(['RotateLeft', str(`${mark}a`), 1])).toBe(`a${mark}`);
    expect(text(['RotateRight', str(`${mark}a`), 1])).toBe(`a${mark}`);
    expect(text(['RotateLeft', str(`${mark}ab`), 1])).toBe(`ab${mark}`);
    ce.assign('s1770', ce.string(`${mark}a`));
    expect(ce.box(['Reverse', 's1770']).count).toBeUndefined();
    expect(text(['RotateLeft', 's1770', 1])).toBe(`a${mark}`);
  });

  test('the count over an application reads its value when it draws nothing', () => {
    expect(count(['Reverse', ['Unique', str('cab')]])).toBe(3);
    expect(value(['Reverse', ['Unique', str('cab')]])).toBe("'bac'");
    expect(count(['Reverse', ['Sort', str(`${mark}ba`)]])).toBe(2);
    // The value of the source is `mark + "a"`, two characters, and its
    // reverse is grouped again to one.
    expect(count(['Reverse', ['Unique', str(`${mark}a`)]])).toBeUndefined();
    // A shuffle would draw, so it is not evaluated for a count.
    expect(count(['Reverse', ['RandomShuffle', str('cab')]])).toBeUndefined();
  });

  test('Rest of a string that is not evaluated yet', () => {
    expect(value(['Rest', ['Unique', str('cab')]])).toBe("'ab'");
    expect(value(['Rest', ['Sort', str('cab')]])).toBe("'bc'");
  });

  test('Join of a view over a string that is not evaluated yet', () => {
    // The view has no count, and its walk reads nothing of the source by
    // position: the join evaluates the view first.
    for (const source of [
      ['Sort', str('cab')],
      ['Unique', str('abc')],
    ]) {
      expect(value(['Join', ['Take', source, 2], str('z')])).toBe("'abz'");
      expect(value(['Join', str('z'), ['Drop', source, 1]])).toBe("'zbc'");
      expect(value(['Join', ['Slice', source, 1, 2], str('z')])).toBe("'abz'");
      expect(value(['Join', ['RotateLeft', source, 1], str('z')])).toBe(
        "'bcaz'"
      );
    }
  });

  test('Join of a view gives the join of the value of the view', () => {
    const text = (json: unknown) =>
      ce
        .box(json as never)
        .evaluate()
        .string?.normalize('NFD');
    const view = ['Take', ['Reverse', str(`${mark}ab`)], 2];
    // `Reverse(mark + "ab")` is `"b" + "a" + mark`, two characters.
    expect(text(view)).toBe(`ba${mark}`);
    expect(text(['Join', view, str('z')])).toBe(`ba${mark}z`);
    expect(text(['Join', str('z'), view])).toBe(`zba${mark}`);
  });

  test('Rest of an empty lazy source with no count', () => {
    expect(
      value([
        'Sum',
        ['Rest', ['FlatMap', ['List', 1], ['Function', ['List'], 'x']]],
      ])
    ).toBe(0);
  });
});

// CE-3293: a lazy consumer (`Map`, `Filter`, `Join`) keeps the view
// unevaluated, so the view reads its source, an unevaluated eager operator
// whose value is a string, by position.
describe('CE-3293: a view over an unevaluated string, under a lazy consumer', () => {
  test.each([
    ['map(c => c, reverse(sort("cab")))', '["c","b","a"]'],
    ['map(c => c, take(unique("cab"), 2))', '["c","a"]'],
    ['map(c => c, sort("cab"))', '["a","b","c"]'],
    ['map(c => c, reverse("cab"))', '["b","a","c"]'],
    ['reverse(map(c => c, reverse(sort("cab"))))', '["a","b","c"]'],
    ['listFrom(reverse(map(c => c, reverse(sort("cab")))))', '["a","b","c"]'],
    ['map(c => c, characters(reverse(sort("cab"))))', '["c","b","a"]'],
    ['map(c => c, drop(sort("cab"), 1))', '["b","c"]'],
    ['map(c => c, rest(sort("cab")))', '["b","c"]'],
    ['map(c => c, most(sort("cab")))', '["a","b"]'],
    ['map(c => c, rotateLeft(sort("cab"), 1))', '["b","c","a"]'],
    ['map(c => c, rotateRight(sort("cab"), 1))', '["c","a","b"]'],
    ['map(c => c, reverse(sort("")))', '[]'],
    ['reverse(map(c => c, join(sort("cab"), "z")))', '["z","c","b","a"]'],
    ['reverse(map(c => c, append(sort("cab"), "z")))', '["z","c","b","a"]'],
    ['filter(reverse(sort("cab")), c => c != "b")', '"ca"'],
    ['flatMap(reverse(sort("cab")), c => [c, c])', '["c","c","b","b","a","a"]'],
    ['length(map(c => c, reverse(sort("cab"))))', '3'],
    ['most(sort("cab"))', '"ab"'],
    // A chain of string operators.
    ['map(c => c, most(sort(unique("cab"))))', '["a","b"]'],
    ['map(c => c, rotateLeft(sort(unique("cab")), 1))', '["b","c","a"]'],
    ['reverse(map(c => c, reverse(sort(unique("cab")))))', '["a","b","c"]'],
    ['filter(most(sort(unique("cab"))), c => c != "b")', '"a"'],
  ])('%s', (source, expected) => {
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe(expected);
  });

  const g = ['Function', 'g', 'g'];
  const sorted = ['Sort', str('cab')];
  test.each([
    [['Map', g, ['Reverse', sorted]], '["c","b","a"]'],
    [['Map', g, ['Take', ['Unique', str('cab')], 2]], '["c","a"]'],
    [['Reverse', ['Map', g, ['Reverse', sorted]]], '["a","b","c"]'],
    [['Reverse', ['Join', sorted, str('z')]], '"zcba"'],
    [
      ['Reverse', ['Map', g, ['Join', ['Characters', str('cab')], str('z')]]],
      '["z","b","a","c"]',
    ],
  ])('boxed, on both routes: %j', async (json, expected) => {
    expect(
      ce
        .box(json as never)
        .evaluate()
        .toString()
    ).toBe(expected);
    const async = await ce.box(json as never).evaluateAsync();
    expect(async.toString()).toBe(expected);
  });

  test('a view whose walk misses elements is not listed as an empty list', () => {
    // A chain that calls a user function is not evaluated for a count, so
    // `Most` reads no element of it.
    const source =
      'function f(n: integer) -> integer { n + 1 }\n' +
      'map(c => c, most(sort(unique(map(f, [1, 2])))))';
    expect(executeEpsil(new ComputeEngine(), source).value.toString()).not.toBe(
      '[]'
    );
  });

  test('an empty Take does not evaluate its source', () => {
    const local = new ComputeEngine();
    let calls = 0;
    local.declare('probe', {
      signature: '(string) -> string',
      evaluate: ([s]) => {
        calls += 1;
        return s;
      },
    });
    const take = local.box(['Take', ['probe', str('cab')], 0] as never);
    expect(take.isEmptyCollection).toBe(true);
    expect(calls).toBe(0);
  });

  test('a join that forms one character from two operands', () => {
    // `"a"` and `mark + "b"` join to two characters, of three.
    for (const first of [str('a'), ['Sort', str('a')]]) {
      const join = ['Join', first, str(`${mark}b`)];
      expect(ce.box(join as never).count).toBeUndefined();
      expect(value(['Length', join])).toBe(2);
      expect(value(['Rest', join])).toBe("'b'");
      expect(value(['Drop', join, 1])).toBe("'b'");
    }
    expect(ce.box(['Join', str('ab'), str('cd')]).count).toBe(4);
  });

  test('a string with no value keeps the view', () => {
    const local = new ComputeEngine();
    local.declare('u', 'string');
    const view = ['Map', g, ['Reverse', ['Sort', 'u']]];
    expect(
      local
        .box(view as never)
        .evaluate()
        .toString()
    ).toBe('Map((g) => g, Reverse(Sort(u)))');
  });
});
