/**
 * `mode: 'bigint'` (`docs/COMPILATION-MODEL.md`, "The `bigint` mode"): a list
 * local that its block writes compiles as on JavaScript, with `bigint`
 * elements.
 *
 * - Written in place (`xs[i] = v`, `xs[i] += v`, a selection): the local owns
 *   a copy, and the index is checked (`_SYS.bwix`).
 * - Written whole (`xs = [...xs, v]`): an append in a loop is a push, as in
 *   the default mode.
 * - A parameter declared `list` is a list of integers; `list<number>` keeps
 *   its lane and declines.
 * - Each program gives the interpreter's value, with the passes and with
 *   none.
 * - The declines that remain.
 */

import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compile.js';
import type { CompilationResult } from '../../../../src/compute-engine/compilation/types.js';
import { compileSlice } from '../../../../src/compute-engine/compilation/ir/index.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { toBigint } from '../../../../src/compute-engine/boxed-expression/numerics.js';
import { parseSource } from '../../../../src/cli/check.js';
import { resolveLibraryNames } from '../../../../src/epsil/resolve-library-names.js';
import { executeEpsil } from '../../../../src/epsil/execute-epsil.js';

/** A value as a tree: a list or a tuple is an array of its elements, and a
 *  scalar is its text. */
type Tree = string | Tree[];

/** The value of compiled code: a `bigint` as its digits, a boolean as
 *  `True` or `False`. A `number` is marked with `#`, so that it never equals
 *  the text of an integer of the interpreter: the mode gives a `bigint`. */
function tree(x: unknown): Tree {
  if (typeof x === 'bigint') return String(x);
  if (typeof x === 'boolean') return x ? 'True' : 'False';
  if (Array.isArray(x)) return x.map(tree);
  if (typeof x === 'number') return `#${x}`;
  return String(x);
}

/** The text of the engine (`([1, 2], True)`) as a tree. */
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
    const start = i;
    while (i < text.length && !',)]'.includes(text[i])) i++;
    return text.slice(start, i).replace(/[\s"]/g, '');
  };
  return value();
}

/** The program `source`, a `Block` of its statements, as `compile()` reads
 *  a `Program`. */
function boxed(source: string): Expression {
  const ce = new ComputeEngine();
  const { ast } = parseSource(source, 'test.epsil', ce);
  resolveLibraryNames(ast!, source, ce);
  const e = ce.box(ast!);
  return isFunction(e, 'Program') ? ce._fn('Block', e.ops) : e;
}

/** `source` compiles in the mode, with the passes and with none, and both
 *  give the interpreter's value. The code with the passes, its preamble
 *  first. */
function agrees(source: string): string {
  const r = compile(boxed(source), {
    mode: 'bigint',
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
  expect(r.mode).toBe('bigint');
  const plain = compileSlice(boxed(source), {
    target: 'javascript',
    mode: 'bigint',
    passes: false,
  });
  const want = parsed(
    executeEpsil(new ComputeEngine(), source).value.toString()
  );
  expect(tree(r.run!({} as never))).toEqual(want);
  expect(tree(plain.run({}))).toEqual(want);
  return `${r.preamble ?? ''}\n${r.code}`;
}

/** The message of the decline of `source` in the mode. */
function declines(source: string): string {
  try {
    compile(boxed(source), { mode: 'bigint', fallback: false } as never);
  } catch (e) {
    return String(e);
  }
  throw new Error(`${source} compiles`);
}

/** The error that the code of `source` throws, with the passes and with
 *  none: the class and the message of each. */
function throws(source: string): string[] {
  const r = compile(boxed(source), {
    mode: 'bigint',
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
  const plain = compileSlice(boxed(source), {
    target: 'javascript',
    mode: 'bigint',
    passes: false,
  });
  return [() => r.run!({} as never), () => plain.run({})].map((run) => {
    try {
      run();
    } catch (e) {
      return `${(e as Error).constructor.name}: ${(e as Error).message}`;
    }
    return 'no throw';
  });
}

describe('bigint mode: a list local written in place', () => {
  test('an element written and added to, from the end too', () => {
    const code = agrees(`
      f(i, a, b) = do {
        let xs = [1, 2, 3, 4]
        xs[i] = a
        xs[-1] += b
        xs[1] += xs[2] * b
        xs
      }
      (f(2, 10, 5), f(-3, 0, -1), f(4, 2^70, 2^64 + 1))`);
    expect(code).toMatch(/_SYS\.bwix/);
    expect(code).toMatch(/\.slice\(\)/);
  });

  test('a list built and written in a loop, read after it and returned from a function', () => {
    agrees(`
      squares(n) = do {
        let xs = [0 for k in 1..n]
        for i in 1..n { xs[i] = i * i }
        xs
      }
      (squares(0), squares(1), squares(5), sum(squares(30)))`);
  });

  test('a read in the loop that writes, and a copy before the write', () => {
    agrees(`
      let xs = [3, 1, 4, 1]
      let ys = xs
      let s = 0
      for i in 1..length(xs) { xs[i] = xs[i] * 2; s += xs[i] }
      (xs, ys, s, length(xs))`);
  });

  test('a list of booleans', () => {
    const code = agrees(`
      let bs = [true, false, true]
      bs[2] = true
      bs[-1] = false
      (bs, bs[2], length(bs))`);
    expect(code).toMatch(/_SYS\.bat/);
  });

  test('a selection: a list of positions and a span', () => {
    agrees(`
      let xs = [4, 3, 2, 1]
      for p in [[1, 2], [3, 4], [4, 1]] { xs[p] += [-1, 1] }
      xs`);
    agrees(`
      let xs = [1, 10, 2, 20, 3, 30]
      let n = length(xs)
      xs[1..n by 2] = xs[1..n by 2] |> _ * 3
      xs`);
  });

  test('an index 0 or out of range throws where the interpreter keeps the list', () => {
    for (const i of ['0', '4', '-4', '2^70'])
      expect(
        throws(`
          f(i) = do {
            let xs = [1, 2, 3]
            xs[i] = 7
            xs
          }
          f(${i})`)
      ).toEqual(
        Array(2).fill(
          `Error: out-of-range: the index ${i === '2^70' ? 2n ** 70n : i} of a list of 3 elements`
        )
      );
  });

  test('a duplicate position of a selection throws', () => {
    expect(
      throws(`
        f(i, j) = do {
          let xs = [1, 2, 3]
          xs[[i, j]] = [5, 6]
          xs
        }
        f(1, -3)`)
    ).toEqual(Array(2).fill('RangeError: duplicate selection position'));
  });

  test('a read out of range in the loop that writes is the pole', () => {
    const r = compile(
      boxed(`
        let xs = [1, 2, 3]
        let t = 0
        for i in 1..3 { t += xs[i + 1]; xs[i] = 0 }
        t`),
      { mode: 'bigint', fallback: false } as never
    ) as CompilationResult<'javascript'>;
    expect(r.run!({} as never)).toBeNaN();
  });
});

describe('bigint mode: a list local written whole', () => {
  test('an append in a for loop is a push', () => {
    const code = agrees(`
      let xs = []
      for i in 1..5 { xs = [...xs, i * i, -i] }
      (xs, length(xs), sum(xs))`);
    expect(code).toMatch(/\.push\(/);
    // The one array allocated is the empty list: no pass copies the list.
    expect(code.match(/new Array\(/g)).toHaveLength(1);
  });

  test('an append of a list of a run-time length counts with a number', () => {
    const code = agrees(`
      let xs = []
      for i in 1..4 { xs = [...xs, ...[k * i for k in 1..i]] }
      xs`);
    expect(code).toMatch(/\.push\(/);
    expect(code).toMatch(/Number\(v\d+\)/);
  });

  test('an append in a while loop and under an if, in a function', () => {
    agrees(`
      factors(n) = do {
        let m = n
        let d = 2
        let fs = []
        while d * d <= m {
          if m % d == 0 { fs = [...fs, d]; m = m / d } else { d = d + 1 }
        }
        [...fs, m] if m > 1 else fs
      }
      (factors(1), factors(12), factors(901255), factors(3 * 2^70), factors(-5))`);
    agrees(`
      multiples(n) = do {
        let out = []
        for k in 1..n { if k % 3 == 0 { out = [...out, k] } }
        out
      }
      (multiples(0), multiples(2), multiples(10))`);
  });

  test('a prepend, a read of the list in the loop and after it', () => {
    agrees(`
      let acc = []
      let k = 0
      while k < 4 { acc = [k, ...acc]; k += 1 }
      acc`);
    agrees(`
      let xs = [1, 2]
      for i in 1..5 { xs = [...xs, xs[i] + xs[i + 1]] }
      (xs, xs[-1])`);
    agrees(`
      let xs = [1, 2, 3]
      let s = 0
      for i in 1..length(xs) { s += xs[i]; xs = [...xs, i] }
      (s, xs)`);
  });

  test('a value that is not an integer throws a RangeError', () => {
    expect(
      throws(`
        let fs = []
        for c in [0, 37] { fs = [...fs, c * 9 / 5 + 32] }
        fs`)
    ).toEqual(
      Array(2).fill('RangeError: The quotient 493/5 is not an integer (the bigint mode)')
    );
  });
});

describe('bigint mode: a parameter declared `list`', () => {
  test('is a list of integers', () => {
    agrees(`
      bubbleSort(xs: list) = do {
        let ys = xs
        let n = length(ys)
        if n > 1 {
          for i in 1..(n - 1) {
            for j in 1..(n - i) {
              if ys[j] > ys[j + 1] {
                ys = [...take(ys, j - 1), ys[j + 1], ys[j], ...drop(ys, j + 1)]
              }
            }
          }
        }
        ys
      }
      (bubbleSort([5, 3, 2^70, 1, -2^64]), bubbleSort([]), bubbleSort([1]))`);
  });

  test('a declared element type keeps its lane: `list<number>` declines', () => {
    expect(
      declines(`
        total(xs: list<number>) = sum(xs)
        total([1, 2, 3])`)
    ).toMatch(/a real value: the bigint mode computes integers and booleans only/);
  });
});

describe('bigint mode: the list locals that still decline', () => {
  test('a list local written in place read in a function literal', () => {
    expect(
      declines(`
        let xs = [5, 6, 7]
        xs[2] = 0
        let g = (k) => xs[k]
        g(2)`)
    ).toMatch(/read in a function literal \(a capture\)/);
  });

  test('a write in place and a write whole of one local', () => {
    expect(
      declines(`
        let xs = [1, 2, 3]
        xs = [...xs, 10]
        xs[1] = 7
        xs`)
    ).toMatch(/a write to a constant/);
  });

  test('an append of points', () => {
    expect(
      declines(`
        let points = []
        for x in 1..2 { for y in 1..3 { points = append(points, (x, y)) } }
        length(points)`)
    ).toMatch(/an element of `Append`/);
  });
});

describe('bigint mode: a list local and the pass loopReads', () => {
  // `JSON` with an input list `J`: the proof of `loopReads` reads the length
  // of the type of the list, which is the length carried by the loop.
  const ce = new ComputeEngine();
  ce.declare('J', 'list<integer>');
  const both = (json: unknown, J: bigint[]) => {
    const r = compile(ce.box(json as never), {
      mode: 'bigint',
      fallback: false,
    } as never) as CompilationResult<'javascript'>;
    const plain = compileSlice(ce.box(json as never), {
      target: 'javascript',
      mode: 'bigint',
      passes: false,
    });
    return { code: r.code, values: [r.run!({ J } as never), plain.run({ J })] };
  };
  const interpreted = (json: unknown, J: bigint[]) => {
    const r = ce
      .box(json as never)
      .subs({ J: ce.function('List', J.map((x) => ce.number(x))) })
      .evaluate();
    if (isSymbol(r, 'True') || isSymbol(r, 'False')) return isSymbol(r, 'True');
    return isNumber(r) && r.isInteger === true ? toBigint(r)! : undefined;
  };

  test('a list that its loop writes whole keeps its reads checked', () => {
    // At each pass `L` loses its first element: `L[i]` is out of range from
    // the middle of the loop, where the interpreter gives an error.
    const json = [
      'Block',
      ['Declare', 'L', "'list<integer>'", 'J'],
      ['Declare', 's', "'integer'", 0],
      [
        'Loop',
        [
          'Block',
          ['Assign', 's', ['Add', 's', ['At', 'L', 'i']]],
          ['Assign', 'L', ['Rest', 'L']],
        ],
        ['Element', 'i', ['Range', 1, ['Length', 'L'], 1]],
      ],
      's',
    ];
    for (const J of [[], [7n], [2n ** 70n]]) {
      const { code, values } = both(json, J);
      expect(code).toMatch(/_SYS\.bat/);
      for (const v of values) expect(v).toBe(interpreted(json, J));
    }
    for (const J of [[1n, 2n], [3n, 1n, 4n, 1n, 5n]]) {
      expect(interpreted(json, J)).toBeUndefined();
      for (const v of both(json, J).values) expect(v).toBeNaN();
    }
  });

  test('a list that its loop writes in place is read with a check', () => {
    const json = [
      'Block',
      ['Declare', 'L', "'list<integer>'", 'J'],
      ['Declare', 's', "'integer'", 0],
      [
        'Loop',
        [
          'Block',
          ['Assign', ['At', 'L', 'i'], ['Multiply', 2, ['At', 'L', 'i']]],
          ['Assign', 's', ['Add', 's', ['At', 'L', 'i']]],
        ],
        ['Element', 'i', ['Range', 1, ['Length', 'J'], 1]],
      ],
      's',
    ];
    for (const J of [[], [7n], [3n, 1n, 4n, 2n ** 70n]]) {
      const { code, values } = both(json, J);
      expect(code).toMatch(/_SYS\.bat\(/);
      for (const v of values) expect(v).toBe(interpreted(json, J));
    }
  });
});
