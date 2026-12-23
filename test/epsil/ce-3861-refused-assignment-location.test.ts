import { ComputeEngine } from '../../src/compute-engine';
import {
  executeEpsil,
  executeEpsilAsync,
  type ExecuteEpsilResult,
} from '../../src/epsil/execute-epsil';

//
// The type of the value of an assignment in a function body can be known only
// when the program runs. The error of a refused assignment is reported at the
// assignment, with a note at the code that ran it.
//

const RAN_BY = 'the assignment runs when this code is evaluated';

type Report = { line: number; at: string; notes: [string, string?][] };

function report(
  src: string,
  range: readonly [number, number],
  notes: ExecuteEpsilResult['valueNotes']
): Report {
  return {
    line: src.slice(0, range[0]).split('\n').length,
    at: src.slice(range[0], range[1]),
    notes: (notes ?? []).map((note) =>
      note.range === undefined
        ? [note.message]
        : [note.message, src.slice(note.range[0], note.range[1])]
    ),
  };
}

/** Where the error that the last statement gives is reported. */
function valueReport(src: string, result: ExecuteEpsilResult): Report {
  expect(result.value.errors).not.toHaveLength(0);
  return report(src, result.valueRange!, result.valueNotes);
}

/** Where each `runtime-error` diagnostic is reported. */
function runtimeErrors(src: string): Report[] {
  return executeEpsil(new ComputeEngine(), src)
    .diagnostics.filter((d) => d.message[0] === 'runtime-error')
    .map((d) => report(src, d.range, d.notes));
}

const run = (src: string) =>
  valueReport(src, executeEpsil(new ComputeEngine(), src));

const H = `function h(v) {
  let n = 0
  n = v
  n
}
`;

const G = `type opt<T> = T | boolean
function g(v) {
  let found = opt(false)
  if v > 0 { found = opt(v) }
  found
}
`;

describe('CE-3861: a refused assignment in a function body', () => {
  test('the witness: an assignment in the body', async () => {
    const src = `${H}h("a")\n`;
    const expected = { line: 3, at: 'n = v', notes: [[RAN_BY, 'h("a")']] };
    const result = executeEpsil(new ComputeEngine(), src);
    expect(valueReport(src, result)).toEqual(expected);
    expect(result.value.json).toEqual([
      'Error',
      ['ErrorCode', "'incompatible-type'", "'number'", "'string'"],
      "'n'",
    ]);
    expect(
      valueReport(src, await executeEpsilAsync(new ComputeEngine(), src))
    ).toEqual(expected);
  });

  test('the witness: an assignment in an `if`, with no note about `If`', () => {
    expect(run(`${G}g(3)\n`)).toEqual({
      line: 4,
      at: 'found = opt(v)',
      notes: [[RAN_BY, 'g(3)']],
    });
  });

  test.each([
    ['n += v', 'function h(v) {\n  let n = 0\n  n += v\n  n\n}\nh([1, 2])'],
    [
      'let n: number = v',
      'function h(v) {\n  let n: number = v\n  n\n}\nh("a")',
    ],
    ['n = v', 'function h(v) -> number {\n  let n = 0\n  n = v\n}\nh("a")'],
    [
      'n = x',
      'function h(v) {\n  let n = 0\n  for x in v { n = x }\n  n\n}\nh([1, "a"])',
    ],
    [
      '(a, b) := (1, v)',
      'function h(v) {\n  let a = 0\n  let b = 0\n  (a, b) := (1, v)\n  a + b\n}\nh("a")',
    ],
    [
      'xs[1] = v',
      'function h(v) {\n  let xs: list<number> = [1, 2]\n  xs[1] = v\n  xs\n}\nh("a")',
    ],
    ['n = v', `${H}[1, h("a")]`],
    ['n = v', `${H}map(h, [1, "a"])`],
    // The variable `m` takes any value: the error is made in `h`.
    [
      'n = v',
      `${H}function k(v) {\n  let m: any = 0\n  m = h(v)\n  m\n}\nk("a")`,
    ],
  ])('`%s` is underlined', (at, src) => {
    expect(run(src).at).toBe(at);
  });

  test('a statement that is not the last one', () => {
    expect(runtimeErrors(`${G}let r = g(3)\n0`)).toEqual([
      { line: 4, at: 'found = opt(v)', notes: [[RAN_BY, 'let r = g(3)']] },
    ]);
  });

  test('two calls give two errors, each with its call', () => {
    expect(
      runtimeErrors(`${H}let a = [1, h("a")]\nlet b = [2, h("b")]\n0`)
    ).toEqual([
      { line: 3, at: 'n = v', notes: [[RAN_BY, 'h("a")']] },
      { line: 3, at: 'n = v', notes: [[RAN_BY, 'h("b")']] },
    ]);
  });

  test('a discarded value of a function body that holds the error', () => {
    expect(
      runtimeErrors(`${H}function k(v) {\n  let xs = [1, h(v)]\n  3\n}\nk("a")`)
    ).toEqual([{ line: 3, at: 'n = v', notes: [[RAN_BY, 'h(v)']] }]);
  });

  test('a block of the top level has no note: the statement holds it', () => {
    expect(runtimeErrors('let n = 0\nfor x in [1, "a"] { n = x }\nn')).toEqual([
      { line: 2, at: 'n = x', notes: [] },
    ]);
  });
});

describe('CE-3861: the errors that keep their place', () => {
  test('a later statement that reads the variable that holds the error', () => {
    expect(run(`${G}let r = g(3)\nr`)).toEqual({ line: 8, at: 'r', notes: [] });
  });

  test('a function of an earlier program: the call, with no note', () => {
    // The range of the assignment is in the source of the earlier program.
    const ce = new ComputeEngine();
    executeEpsil(ce, G);
    const src = `let a = 1\n\n\ng(3)${' '.repeat(200)}`;
    expect(valueReport(src, executeEpsil(ce, src))).toEqual({
      line: 4,
      at: 'g(3)',
      notes: [],
    });
  });

  test('an error that the body makes in a call, not in an assignment', () => {
    expect(
      run('function h(v) {\n  let n: any = 0\n  n = ln(v)\n  n\n}\nh("a")').at
    ).toBe('h("a")');
  });

  test('an assignment that the static check reports is reported once', () => {
    const src = 'function h() {\n  let n = 0\n  n = "a"\n  n\n}\nh()\n0';
    expect(runtimeErrors(src)).toEqual([]);
  });
});

// `ln("a")`, with `v` holding `"a"`.
const LN_ERROR = [
  'Error',
  ['ErrorCode', "'incompatible-type'", "'complex | infinity'", "'string'"],
  "'a'",
  ['ErrorTrace', ['ErrorFrame', "'Ln'", 1]],
];

describe('CE-4112: a refused value that is an error gives that error', () => {
  const witness = (declaration: string) =>
    `function f(v) {\n  ${declaration}\n  n = ln(v)\n  n\n}\nf("a")\n`;

  test('the witness: the cause, as with `let n: any = 0`', async () => {
    const src = witness('let n = 0');
    const result = executeEpsil(new ComputeEngine(), src);
    expect(result.value.json).toEqual(LN_ERROR);
    const any = witness('let n: any = 0');
    const expected = executeEpsil(new ComputeEngine(), any);
    expect(expected.value.json).toEqual(LN_ERROR);
    expect(valueReport(src, result)).toEqual(valueReport(any, expected));
    const asynchronous = await executeEpsilAsync(new ComputeEngine(), src);
    expect(asynchronous.value.json).toEqual(LN_ERROR);
  });

  test.each([
    ['a call', 'let m = 0\n  m = h(v)\n  m'],
    ['a declared type', 'let m: number = 0\n  m = h(v)\n  m'],
    ['a declaration', 'let m: number = h(v)\n  m'],
    ['a loop', 'let m = 0\n  for x in [1, v] { m = h(x) }\n  m'],
    [
      'a name of a pattern',
      'let a = 0\n  let b = 0\n  (a, b) := (1, h(v))\n  a',
    ],
    ['a whole pattern', 'let a = 0\n  let b = 0\n  (a, b) := h(v)\n  a'],
    ['a declared pattern', 'let (a, b) = h(v)\n  a'],
  ])('%s', (_name, body) => {
    const src = `function h(v) { ln(v) }\nfunction f(v) {\n  ${body}\n}\nf("a")`;
    const { value } = executeEpsil(new ComputeEngine(), src);
    expect(value.json).toEqual(LN_ERROR);
  });

  test('the diagnostic of a statement at the top level has the cause', () => {
    const src = 'function h(v) { ln(v) }\nlet n = 7\nn = h("a")\nn';
    const result = executeEpsil(new ComputeEngine(), src);
    expect(result.value.json).toEqual(7);
    expect(result.diagnostics.map((d) => d.message)).toEqual([
      [
        'runtime-error',
        'expected `complex | infinity`, got `string` at `a`',
        'in Ln argument 1',
        'incompatible-type',
      ],
    ]);
  });

  test('a pattern of a loop or a comprehension', () => {
    const h = 'function h(v) { ln(v) }\n';
    const loop = `${h}for (p, q) in [(1, 2), h("a")] { p }\n1`;
    // One diagnostic, at the failed element.
    expect(runtimeErrors(loop).map((d) => d.at)).toEqual(['h("a")']);
    const comprehension = `${h}[p for (p, q) in [(1, 2), h("a")]]`;
    expect(executeEpsil(new ComputeEngine(), comprehension).value.json).toEqual(
      ['List', 1, LN_ERROR]
    );
  });

  test('each form of `Assign` and `Declare`; no variable changes', () => {
    const ce = new ComputeEngine();
    ce.declare('h', {
      signature: '(any) -> any',
      evaluate: () => ce.error('failed'),
    });
    for (const name of ['n', 'x_1', 'a', 'b']) {
      ce.declare(name, 'number');
      ce.assign(name, 7);
    }
    const failed = ['Error', "'failed'"];
    expect(ce.box(['Assign', 'n', ['h', 1]]).evaluate().json).toEqual(failed);
    expect(
      ce.box(['Assign', ['Subscript', 'x', 1], ['h', 1]]).evaluate().json
    ).toEqual(failed);
    expect(
      ce.box(['Assign', ['Tuple', 'a', 'b'], ['Tuple', 1, ['h', 1]]]).evaluate()
        .json
    ).toEqual(failed);
    expect(
      ce
        .box([
          'Assign',
          ['Tuple', 'a', ['Tuple', 'b', 'n']],
          ['Tuple', 1, ['h', 1]],
        ])
        .evaluate().json
    ).toEqual(failed);
    expect(
      ce
        .box([
          'Declare',
          ['Tuple', 'q', 'r'],
          "'number'",
          ['Tuple', 1, ['h', 1]],
        ])
        .evaluate().json
    ).toEqual(failed);
    for (const name of ['n', 'x_1', 'a', 'b'])
      expect(ce.box(name).evaluate().json).toEqual(7);
    expect(ce.box('q').evaluate().json).toEqual('q');
  });

  test('a write to a constructor keeps its own error', () => {
    const src =
      'type P = object{x: number}\nfunction h(v) { ln(v) }\nP = h("a")\n1';
    const [message] = executeEpsil(new ComputeEngine(), src).diagnostics.map(
      (d) => d.message
    );
    expect(message[1]).toMatch(/at `P`$/);
  });
});
