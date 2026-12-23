/**
 * `mode: 'bigint'` on the Epsil corpus (`test/epsil/corpus/`): each program
 * that compiles in the mode gives the value that the program states (its
 * last `// ➔` line, the interpreter's value, which `test/epsil/corpus.test.ts`
 * checks). A program that declines runs on the interpreter and is not read
 * here; the list of the programs that compile is pinned, so that a program
 * that stops compiling is seen. A program whose value is a rational throws a
 * `RangeError` where the code computes it (the code gives no value there,
 * never another value): it is pinned in a list of its own.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compile.js';
import type { CompilationResult } from '../../../../src/compute-engine/compilation/types.js';
import { parseSource } from '../../../../src/cli/check.js';
import { resolveLibraryNames } from '../../../../src/epsil/resolve-library-names.js';

const CORPUS_DIR = join(__dirname, '../../../epsil/corpus');

function collect(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((entry) => {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) return collect(path);
      return entry.endsWith('.epsil') ? [path] : [];
    });
}

/** A value as a tree: a list or a tuple is an array of its elements (the
 *  compiled entry returns both as an array), and a scalar is its text. */
type Tree = string | Tree[];

/** The value of compiled code: a `bigint` as its digits, a boolean as
 *  `True` or `False`, and a string in quotes, so that the string `"12"`
 *  never equals the integer 12. */
function tree(x: unknown): Tree {
  if (typeof x === 'bigint') return String(x);
  if (typeof x === 'boolean') return x ? 'True' : 'False';
  if (typeof x === 'string') return `"${x}"`;
  if (Array.isArray(x)) return x.map(tree);
  return String(x);
}

/** The text of the engine (`([1, 2], True)`) as a tree: `[…]` and `(…)`
 *  keep their nesting and their arity; a string is its text, and another
 *  scalar is its text with no whitespace and no quotes (`"True"` is
 *  `True`). */
function parsed(text: string): Tree {
  let i = 0;
  const value = (): Tree => {
    while (text[i] === ' ') i++;
    const open = text[i];
    if (open === '[' || open === '(') {
      const close = open === '[' ? ']' : ')';
      i++;
      const items: Tree[] = [];
      while (text[i] === ' ') i++;
      if (text[i] === close) {
        i++;
        return items;
      }
      for (;;) {
        items.push(value());
        while (text[i] === ' ') i++;
        if (text[i] === ',') i++;
        else if (text[i] === close) {
          i++;
          return items;
        } else throw new Error(`cannot read ${JSON.stringify(text)} at ${i}`);
      }
    }
    // A string: its text in quotes, which can hold a comma or a space.
    if (text[i] === '"') {
      const end = text.indexOf('"', i + 1);
      if (end < 0) throw new Error(`cannot read ${JSON.stringify(text)} at ${i}`);
      const s = text.slice(i, end + 1);
      i = end + 1;
      return s;
    }
    const start = i;
    while (i < text.length && !',)]'.includes(text[i])) i++;
    return text.slice(start, i).replace(/[\s"]/g, '');
  };
  const v = value();
  if (text.slice(i).trim() !== '')
    throw new Error(`cannot read ${JSON.stringify(text)} at ${i}`);
  return v;
}

type Outcome =
  | { status: 'declined' }
  | { status: 'not-an-integer'; expected: string }
  | { status: 'compiled'; value: Tree; expected: string };

function route(source: string, name: string): Outcome {
  const ce = new ComputeEngine();
  const { ast, diagnostics } = parseSource(source, name, ce);
  if (ast === null || diagnostics.some((d) => d.severity === 'error'))
    return { status: 'declined' };
  resolveLibraryNames(ast, source, ce);
  let r: CompilationResult<'javascript'>;
  try {
    r = compile<'javascript'>(ce.box(ast), {
      mode: 'bigint',
      fallback: false,
    } as never) as CompilationResult<'javascript'>;
  } catch {
    return { status: 'declined' };
  }
  if (r.success === false || (r.freeSymbols ?? []).length > 0)
    return { status: 'declined' };
  if (r.calling === 'lambda') return { status: 'declined' };
  // The last exact expectation (a `≈` one is a double).
  const expected = [...source.matchAll(/^\/\/ ➔ (?!≈)(.+)$/gm)].at(-1)![1];
  try {
    return { status: 'compiled', value: tree(r.run!({} as never)), expected };
  } catch (e) {
    // The message of the mode (`bexactDiv`, `bpow`), not that of `BigInt()`
    // of a double, which would be a defect.
    if (
      e instanceof RangeError &&
      /^The (quotient|power) .* is not an integer/.test(e.message)
    )
      return { status: 'not-an-integer', expected };
    throw e;
  }
}

describe('bigint mode: the Epsil corpus', () => {
  const programs = collect(CORPUS_DIR)
    .map((path) => ({
      name: relative(CORPUS_DIR, path).replace(/\\/g, '/'),
      source: readFileSync(path, 'utf8'),
    }))
    // A program with a stated exact value, which the interpreter gives.
    .filter(
      ({ source }) =>
        !/^\/\/ corpus: /m.test(source) && /^\/\/ ➔ (?!≈)/m.test(source)
    );
  // Each program is compiled once, by the first test that reads it.
  const outcomes = new Map<string, Outcome>();
  const outcome = (name: string, source: string): Outcome => {
    let r = outcomes.get(name);
    if (r === undefined) outcomes.set(name, (r = route(source, name)));
    return r;
  };

  test.each(programs.map((p) => [p.name, p.source]))(
    '%s gives its stated value where it compiles',
    (name, source) => {
      const r = outcome(name, source);
      if (r.status === 'declined') return;
      // The interpreter's value holds a rational.
      if (r.status === 'not-an-integer') {
        expect(r.expected).toMatch(/\d\/\d/);
        return;
      }
      expect(r.value).toEqual(parsed(r.expected));
    }
  );

  test('the programs whose code throws at a value that is not an integer', () => {
    const throwing = programs
      .filter((p) => outcome(p.name, p.source).status === 'not-an-integer')
      .map((p) => p.name)
      .sort();
    expect(throwing).toEqual(['translated/celsius.epsil']);
  });

  test('the programs that compile in the mode', () => {
    const compiled = programs
      .filter((p) => outcome(p.name, p.source).status === 'compiled')
      .map((p) => p.name)
      .sort();
    expect(compiled).toEqual([
    'euler/001-multiples-of-3-or-5.epsil',
    'euler/002-even-fibonacci.epsil',
    'euler/003-largest-prime-factor.epsil',
    'euler/004-largest-palindrome-product.epsil',
    'euler/005-smallest-multiple.epsil',
    'euler/006-sum-square-difference.epsil',
    'euler/007-10001st-prime.epsil',
    'euler/009-pythagorean-triplet.epsil',
    'euler/010-summation-of-primes.epsil',
    'euler/012-highly-divisible-triangular-number.epsil',
    'euler/015-lattice-paths.epsil',
    'euler/016-power-digit-sum.epsil',
    'euler/020-factorial-digit-sum.epsil',
    'euler/021-amicable-numbers.epsil',
    'euler/025-1000-digit-fibonacci.epsil',
    'euler/028-number-spiral-diagonals.epsil',
    'euler/029-distinct-powers.epsil',
    'euler/030-digit-fifth-powers.epsil',
    'euler/034-digit-factorials.epsil',
    'euler/036-double-base-palindromes.epsil',
    'euler/048-self-powers.epsil',
    'euler/097-large-non-mersenne-prime.epsil',
    'exercism/acronym.epsil',
    'exercism/all-your-base.epsil',
    'exercism/armstrong-numbers.epsil',
    'exercism/binary-search.epsil',
    'exercism/collatz-conjecture.epsil',
    'exercism/difference-of-squares.epsil',
    'exercism/grains.epsil',
    'exercism/isogram.epsil',
    'exercism/largest-series-product.epsil',
    'exercism/leap.epsil',
    'exercism/luhn.epsil',
    'exercism/nth-prime.epsil',
    'exercism/perfect-numbers.epsil',
    'exercism/prime-factors.epsil',
    'exercism/raindrops.epsil',
    'exercism/reverse-string.epsil',
    'exercism/sieve.epsil',
    'exercism/sum-of-multiples.epsil',
    'exercism/two-fer.epsil',
    'language/descending-range.epsil',
    'language/effects-local-read-by-lambda.epsil',
    'language/lazy-collection-in-tuple.epsil',
    'language/length-changes-later-static-types.epsil',
    'language/loop-iteration-limit.epsil',
    'language/spread-of-lazy-collection.epsil',
    'rosetta/100-doors-by-squares.epsil',
    'rosetta/ackermann.epsil',
    'rosetta/binary-digits.epsil',
    'rosetta/bubble-sort.epsil',
    'rosetta/digital-root.epsil',
    'rosetta/fibonacci-matrix.epsil',
    'rosetta/greatest-subsequential-sum.epsil',
    'rosetta/happy-numbers.epsil',
    'rosetta/harshad-numbers.epsil',
    'rosetta/josephus.epsil',
    'rosetta/kaprekar-numbers.epsil',
    'rosetta/mutual-recursion.epsil',
    'rosetta/tokenize-string.epsil',
    'rosetta/vector-products.epsil',
    'translated/even-squares.epsil',
    'translated/filter-with-function.epsil',
    'translated/in-function.epsil',
    'translated/long-words-count.epsil',
    'translated/long-words.epsil',
    'translated/max-by-hand.epsil',
    'translated/running-total.epsil',
    'translated/spread-append.epsil',
    'translated/vowels.epsil',
    'translated/while-countdown.epsil',
    'workflows/qualifying.epsil',
    'workflows/station-balance.epsil',
    'workflows/stereo.epsil',
    'workflows/ticket-sales.epsil',
    ]);
  });
});
