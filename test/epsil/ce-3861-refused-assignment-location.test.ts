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

describe('storing an error preserves the failure and its location', () => {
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
      'let a = 0\n  let b = 0\n  (a, b) := (1, h(v))\n  b',
    ],
    ['a whole pattern', 'let a = 0\n  let b = 0\n  (a, b) := h(v)\n  a'],
    ['a declared pattern', 'let (a, b) = h(v)\n  a'],
  ])('%s', (_name, body) => {
    const src = `function h(v) { ln(v) }\nfunction f(v) {\n  ${body}\n}\nf("a")`;
    const { value } = executeEpsil(new ComputeEngine(), src);
    expect(value.json).toEqual(LN_ERROR);
  });

  // CE-5497 and CE-5495. Storing a value does not demand its failed parts.
  test.each([
    ['let x: number = numberFrom("bad")', 'x', 'error'],
    ['let x = 1\nx = numberFrom("bad")', 'x', 'error'],
    ['let x = numberFrom("bad")', 'x', 'error'],
    ['let x: any = numberFrom("bad")', 'x', 'error'],
    [
      'type B = object{x: integer}\nlet b = B(x: 1)\nb.x = numberFrom("bad")',
      'b.x',
      'error',
    ],
    [
      'let a = arrayFrom([1, 2], "any")\na[1] = numberFrom("bad")',
      'a[1]',
      'error',
    ],
    ['let x = 1\nx = numberFrom("bad")\nx = 2', 'x', '2'],
    ['let x: list<number> = [1, numberFrom("bad")]', 'x[1]', '1'],
    ['let x: tuple<number, number> = (1, numberFrom("bad"))', 'x[1]', '1'],
    [
      'let x: record{a: number, b: number} = {a: 1, b: numberFrom("bad")}',
      'x.a',
      '1',
    ],
    ['let x: list<number> = [1, 2]\nx[2] = numberFrom("bad")', 'x[2]', 'error'],
  ])(
    'a stored failure remains readable after %s',
    async (store, read, expected) => {
      for (const execute of [executeEpsil, executeEpsilAsync]) {
        const result = await execute(new ComputeEngine(), store + '\n' + read);
        if (expected === 'error')
          expect(result.value.toString()).toContain('invalid-number');
        else expect(result.value.toString()).toBe(expected);
        expect(
          result.diagnostics.some((d) => d.message.includes('invalid-number'))
        ).toBe(true);
      }
    }
  );

  test.each([
    ['let x = 1\nx = Error("bad")', 'x'],
    ['let x = [1, 2]\nx[2] = Error("bad")', 'x[2]'],
  ])('an error written in place is stored by %s', (store, read) => {
    const r = executeEpsil(new ComputeEngine(), store + '\n' + read);
    expect(r.value.toString()).toBe('Error("bad")');
    expect(r.diagnostics.some((d) => d.message.includes('bad'))).toBe(true);
  });

  test.each([
    [
      'let m = [[1, 2], [3, 4]]',
      'm[1][2] = numberFrom("bad")',
      '(m[1][1], isError(m[1][2]), m[2][2])',
      '(1, True, 4)',
    ],
    [
      'let x = [1, 2, 3]',
      'x[1..2] = numberFrom("bad")',
      '(isError(x[1]), isError(x[2]), x[3])',
      '(True, True, 3)',
    ],
    [
      'let x = [1, 2, 3]',
      'x[[true, false, true]] = [numberFrom("bad"), 5]',
      '(isError(x[1]), x[2], x[3])',
      '(True, 2, 5)',
    ],
    ['let x = 1', 'x += numberFrom("bad")', 'isError(x)', 'True'],
    [
      'let x = [1, 2]',
      'x[2] += numberFrom("bad")',
      '(x[1], isError(x[2]))',
      '(1, True)',
    ],
    [
      'let x = [1, 2, 3]',
      'x[1..2] += numberFrom("bad")',
      '(isError(x[1]), isError(x[2]), x[3])',
      '(True, True, 3)',
    ],
    [
      'let x = arrayFrom([1, 2], "any")',
      'x[1] += numberFrom("bad")',
      '(isError(x[1]), x[2])',
      '(True, 2)',
    ],
    [
      'let xs = [1, 2, 3]',
      'parallel for i in 1..1 { xs[[1,2]] += [numberFrom("bad"), 2] }',
      '(isError(xs[1]), xs[2], xs[3])',
      '(True, 4, 3)',
    ],
    ['let x = [1, numberFrom("bad"), 3]', 'x[1..2] = [4, 5]', 'x', '[4,5,3]'],
  ])(
    'a write keeps other cells in %s, %s',
    async (declaration, write, read, expected) => {
      for (const evaluate of [executeEpsil, executeEpsilAsync]) {
        const r = await evaluate(
          new ComputeEngine(),
          [declaration, write, read].join('\n')
        );
        expect(r.value.toString()).toBe(expected);
        expect(
          r.diagnostics.some((d) => d.message[3] === 'invalid-number')
        ).toBe(true);
      }
    }
  );

  test.each([
    ['(xs[1], y) := (numberFrom("bad"), 5)', '(True, 5)'],
    ['(xs[4], y) := (numberFrom("bad"), 5)', '(False, 3)'],
    ['(xs[1], y) := (numberFrom("bad"), "wrong")', '(False, 3)'],
    ['(xs[1], y) := numberFrom("bad")', '(False, 3)'],
    ['(y, xs[1]) := (5, "wrong")', '(False, 3)'],
  ])(
    'a mixed assignment checks all leaves and writes every admitted value: %s',
    (write, expected) => {
      const r = executeEpsil(
        new ComputeEngine(),
        [
          'let xs: list<number> = [1, 2]',
          'let y: number = 3',
          write,
          '(isError(xs[1]), y)',
        ].join('\n')
      );
      expect(r.value.toString()).toBe(expected);
      expect(r.diagnostics.length).toBeGreaterThan(0);
    }
  );

  test.each([
    ['[1,1,1]', '[numberFrom("bad"),1]', '(True, 3, 2)'],
    ['[numberFrom("bad"),1,1]', '[1,1]', '(False, 3, 2)'],
    ['[1,1,1]', '[1,1]', '(False, 3, 2)'],
  ])(
    'parallel selection stores all contributions just as the serial loop does',
    (initial, delta, expected) => {
      for (const loop of ['for', 'parallel for']) {
        const source = [
          'let xs: list<number> = ' + initial,
          'let n = 0',
          loop + ' i in 1..2 { xs[[2,3]] += ' + delta + '; n += 1 }',
          '(isError(xs[2]), xs[3], n)',
        ].join('\n');
        const result = executeEpsil(new ComputeEngine(), source);
        expect(result.value.toString()).toBe(expected);
        const reports = result.diagnostics.filter(
          (d) => d.message[3] === 'invalid-number'
        );
        expect(reports).toHaveLength(source.includes('numberFrom') ? 1 : 0);
      }
    }
  );

  test.each(['Assign', 'AddTo'])(
    'an invalid target is the error of %s',
    (operator) => {
      const ce = new ComputeEngine();
      const target = ce.error('bad-target');
      const result = ce.box([operator, target.json, 5]).evaluate();
      expect(result.operator).toBe('Error');
      expect(result.toString()).toContain('bad-target');
    }
  );

  test('an expression array can store a tagged value with a failed part', () => {
    const source =
      'type Maybe = Empty | Some(v: list<number>)\nlet x = Some([1, numberFrom("bad")])\nlet a = arrayFrom([1], "any")\na[1] = x\na[1]';
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.value.operator).toBe('Some');
    expect(result.value.toString()).toContain('invalid-number');
  });

  test.each(['b.p', 'a[1]'])(
    '%s checks a successful part even beside an error',
    (target) => {
      for (const first of ['1', 'numberFrom("bad")']) {
        const ce = new ComputeEngine();
        ce.declare('q', 'real');
        const source =
          'type B = object{p: tuple<number, number>}\nlet b = B(p: (5, 6))\nlet a = arrayFrom([(5, 6)], "tuple<number, number>")\n' +
          target +
          ' = (' +
          first +
          ', if q > 0 { "s" } else { 3 })\n' +
          target;
        const result = executeEpsil(ce, source);
        expect(result.value.toString()).toBe('(5, 6)');
        expect(
          result.diagnostics.some((d) => d.message[3] === 'incompatible-type')
        ).toBe(true);
      }
    }
  );

  test('an invalid list index is refused before storing the failed replacement', () => {
    const source = 'let x = [1, 2]\nx[5] = numberFrom("bad")\nx';
    const r = executeEpsil(new ComputeEngine(), source);
    expect(r.value.toString()).toBe('[1,2]');
    expect(r.diagnostics.map((d) => d.message[3])).toContain('out-of-range');
  });

  test('the diagnostic of a statement at the top level has the cause', () => {
    const src = 'function h(v) { ln(v) }\nlet n = 7\nn = h("a")\nn';
    const result = executeEpsil(new ComputeEngine(), src);
    expect(result.value.json).toEqual(LN_ERROR);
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

  test('each form of `Assign` and `Declare` stores the values of the matched leaves', () => {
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
    ).toEqual(['Tuple', 1, failed]);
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
    ).toEqual(['Tuple', 1, failed]);
    for (const name of ['n', 'x_1', 'b', 'r'])
      expect(ce.box(name).evaluate().json).toEqual(failed);
    for (const name of ['a', 'q']) expect(ce.box(name).evaluate().json).toBe(1);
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
