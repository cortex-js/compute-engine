import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';
import { declareHidden, withoutUnreadLocals } from '../utils';

//
// A list with a failed cell is a collection that can be iterated
// (`docs/ERROR-MODEL.md` §3). A `for` loop, a `map` and a comprehension read
// every cell, and give the failed cell to the body as the value of the
// element. What the body computes with it follows the ordinary error rules,
// and a nested statement that discards a value holding the error is
// reported (`nested-statement-diagnostics.test.ts`).
//
// Before, `isCollection` was `false` for the list: the loop ran no turn, a
// `map` returned the list unchanged, and a comprehension stayed unevaluated.
//

const G = 'function g(x) { 1/x }\nlet xs = [1, g("a"), 3]\n';

const ERR = 'Error(ErrorCode("incompatible-type", "number", "string"), "a")';

function run(body: string): {
  value: string;
  at: string[];
  codes: string[];
} {
  const source = G + body;
  const result = executeEpsil(new ComputeEngine(), source);
  return {
    value: result.value.toString(),
    // The source text under each diagnostic, and where it starts.
    at: result.diagnostics.map(
      (d) => `${d.range[0]}:${source.slice(d.range[0], d.range[1])}`
    ),
    codes: result.diagnostics.map((d) => String(d.message[0])),
  };
}

/** The diagnostic of the `let xs` statement, which holds the failed cell. It
 * underlines the element `g("a")` of the list. */
const LET_XS = `${G.indexOf('g("a")')}:g("a")`;

/** The failed cell of a list literal: a diagnostic of a statement whose value
 * holds the list underlines it. */
const CELL = 'g("a")';

describe('EPSIL ITERATION OVER A LIST WITH A FAILED CELL', () => {
  test('a loop over the variable runs one turn for each cell', () => {
    const r = run('let n = 0\nfor x in xs { n = n + 1 }\nn');
    expect(r.value).toBe('3');
    expect(r.at).toEqual([LET_XS]);
  });

  test('a loop over a literal in the header runs one turn for each cell', () => {
    const r = run('let n = 0\nfor x in [1, g("a"), 3] { n = n + 1 }\nn');
    expect(r.value).toBe('3');
  });
});

describe('EPSIL A FAILED CELL IN A LOOP OR COMPREHENSION HEADER', () => {
  // No statement holds the value of a header, so a failed cell in it is
  // reported at the header, also when the body does not use the index.

  /** The diagnostics of a program, with the line of each one. */
  function report(body: string): {
    value: string;
    at: string[];
    lines: number[];
    messages: unknown[];
  } {
    const source = G + body;
    const result = executeEpsil(new ComputeEngine(), source);
    // Some bodies below bind a local that they never read.
    return {
      value: result.value.toString(),
      at: withoutUnreadLocals(result.diagnostics).map(
        (d) => `${d.range[0]}:${source.slice(d.range[0], d.range[1])}`
      ),
      lines: result.diagnostics.map(
        (d) => source.slice(0, d.range[0]).split('\n').length
      ),
      messages: result.diagnostics.map((d) => d.message),
    };
  }

  /** The `at` entry of the first occurrence of `text` in `body`. */
  const atText = (body: string, text: string): string =>
    `${G.length + body.indexOf(text)}:${text}`;

  const LITERAL = '[1, g("a"), 3]';

  test('a literal header is reported as the `let` statement is', () => {
    const body = `let n = 0\nfor x in ${LITERAL} { n = n + 1 }\nn`;
    const r = report(body);
    // The loop still runs one turn for each cell.
    expect(r.value).toBe('3');
    expect(r.at).toEqual([LET_XS, atText(body, CELL)]);
    // Line 2 is the `let xs` statement of the prefix; line 4 is the loop.
    expect(r.lines).toEqual([2, 4]);
    // The same code and message as the statement.
    expect(r.messages[1]).toEqual(r.messages[0]);
    expect(r.messages[1]).toEqual([
      'runtime-error',
      'expected `number`, got `string` at `a`',
      '',
      'incompatible-type',
    ]);
  });

  test('a failed cell and its refused numeric store are one diagnostic', () => {
    // The type of `n` refuses the error of the cell, and the variable keeps
    // the preceding value. The assignment gives that same error, which is
    // reported once, at the cell.
    for (const [store, kept] of [
      ['n = n + x', '1'],
      ['n = h(x) + 1', '3'],
    ]) {
      const body = `function h(y) { y * 2 }\nlet n = 0\nfor x in ${LITERAL} { ${store} }\nn`;
      const r = report(body);
      expect(r.value).toBe(kept);
      expect(r.at).toEqual([LET_XS, atText(body, CELL)]);
      expect(r.messages[1]).toEqual(r.messages[0]);
    }
  });

  test('a failed call in a header is reported once', () => {
    // The parameter of `g` is typed, so the error is at the call. The value
    // of the argument is hidden from the static check, so that the run finds
    // the error.
    const source =
      'function g(s: number) -> number { s + 1 }\nlet s = 0\nfor x in [1, g(hidden("a")), 3] { s = s + x }\ns';
    const result = executeEpsil(declareHidden(new ComputeEngine()), source);
    const at = result.diagnostics.map(
      (d) => `${String(d.message[0])} ${source.slice(d.range[0], d.range[1])}`
    );
    // The refused store `s = s + x` gives the same error, with no diagnostic
    // of its own.
    expect(at).toEqual(['runtime-error hidden("a")']);
  });

  test('a header that is a variable is not reported a second time', () => {
    expect(report('let n = 0\nfor x in xs { n = n + 1 }\nn').at).toEqual([
      LET_XS,
    ]);
    expect(report('let n = 0\n[1 for x in xs]\nn').at).toEqual([LET_XS]);
  });

  test('the header of an inner loop is reported once', () => {
    const body = `let n = 0\nfor i in [1, 2] { for x in ${LITERAL} { n = n + 1 } }\nn`;
    const r = report(body);
    expect(r.value).toBe('6');
    expect(r.at).toEqual([LET_XS, atText(body, CELL)]);
  });

  test('a header in a function body is reported once for all calls', () => {
    const body = `function h() { let n = 0\nfor x in ${LITERAL} { n = n + 1 }\nn }\nh() + h()`;
    const r = report(body);
    expect(r.value).toBe('6');
    expect(r.at).toEqual([LET_XS, atText(body, CELL)]);
  });

  test('an inner header that reads the failed cell is reported', () => {
    // As a statement of the loop body that holds the failed cell is.
    const body = 'let n = 0\nfor x in xs { for y in [x, 2] { n = n + 1 } }\nn';
    const r = report(body);
    expect(r.value).toBe('6');
    // The element `x` of the header `[x, 2]` holds the failed cell.
    const inHeader = G.length + body.indexOf('[x, 2]') + 1;
    expect(r.at).toEqual([LET_XS, `${inHeader}:x`]);
  });

  test('a header that the static check reports is not reported again by the run', () => {
    // The run finds the error of the static check at the cell `1/"a"`, and
    // does not repeat it (CE-2549). The `runtime-error` is the one of
    // `let xs`.
    const body = 'let n = 0\nfor x in [1, 1/"a", 3] { n = n + 1 }\nn';
    const r = report(body);
    expect(r.value).toBe('3');
    // The static check runs before the program, so its report is first.
    expect(r.messages.map((m) => (m as unknown[])[0])).toEqual([
      'static-type-error',
      'runtime-error',
    ]);
    expect(r.at).toEqual([atText(body, '"a"'), LET_XS]);
  });

  test('a comprehension header is reported when the run reads the list', () => {
    const body = `let ys = [1 for x in ${LITERAL}]\nlet t = 0\nfor y in ys { t = t + y }\nt`;
    const r = report(body);
    expect(r.value).toBe('3');
    expect(r.at).toEqual([LET_XS, atText(body, CELL)]);

    const sum = `sum([1 for x in ${LITERAL}])`;
    expect(report(sum).at).toEqual([LET_XS, atText(sum, CELL)]);
  });

  test('a comprehension that is the value of the program is read by the host', () => {
    // A comprehension is a lazy list: the header is evaluated when the list
    // is read. The value of the last statement is read by the host, after
    // the run, so the header is not reported. The failed cell is in the
    // value when the body uses the index.
    const r = report(`[x for x in ${LITERAL}]`);
    expect(r.value).toBe(`[1,${ERR},3]`);
    expect(r.at).toEqual([LET_XS]);
  });

  test('the body receives the failed cell as the value', () => {
    const r = run('let n = 0\nfor x in xs { if isError(x) { n = n + 1 } }\nn');
    expect(r.value).toBe('1');
    expect(r.at).toEqual([LET_XS]);
  });

  test('a list built in the loop keeps the failed cell, and the statement depends on the failed one', () => {
    const body = 'let ys = []\nfor x in xs { ys = [...ys, x + 1] }\nys';
    const r = run(body);
    expect(r.value).toBe(`[2,${ERR},4]`);
    // The loop reads `xs`, whose statement failed: one `depends-on-failed`.
    expect(r.codes).toEqual(['runtime-error', 'depends-on-failed']);
    // The second report is in the loop body: the operand `x` of `x + 1`,
    // which holds the failed cell. Its note names the statement of `xs`.
    const xInBody = (G + body).indexOf('x + 1');
    expect(r.at).toEqual([LET_XS, `${xInBody}:x`]);
    const source = G + body;
    const note = executeEpsil(new ComputeEngine(), source).diagnostics[1]
      .notes![0].range!;
    expect(source.slice(note[0], note[1])).toBe('let xs = [1, g("a"), 3]');
  });

  test('a failed operation cannot replace a finalized numeric slot', () => {
    const r = run('let t = 0\nfor x in xs { t = t + x }\nt');
    expect(r.value).toBe('1');
  });

  test('map applies the function to each cell', () => {
    expect(run('map((u) => u + 1, xs)').value).toBe(`[2,${ERR},4]`);
  });

  test('a comprehension reads each cell', () => {
    expect(run('[x + 1 for x in xs]').value).toBe(`[2,${ERR},4]`);
    expect(run('[x for x in [1, g("a"), 3]]').value).toBe(`[1,${ERR},3]`);
    // The failed cell of the header is in the value of the last statement,
    // so it is not reported as a diagnostic at the header too.
    expect(run('[x for x in [1, g("a"), 3]]').at).toEqual([LET_XS]);
    expect(run('[isError(x) for x in xs]').value).toBe('[False,True,False]');
  });

  test('a guard that fails on the cell keeps the error in place', () => {
    // As `filter` keeps the error of its predicate.
    expect(run('[x * 2 for x in xs if x > 1]').value).toBe(`[${ERR},6]`);
    expect(run('filter(xs, (u) => u > 1)').value).toBe(`[${ERR},3]`);
  });

  test('length counts the cell; an aggregate answers the error', () => {
    expect(run('length(xs)').value).toBe('3');
    expect(run('sum(xs)').value).toBe(ERR);
    expect(run('max(xs)').value).toBe(ERR);
    expect(run('sort(xs)').value).toBe(ERR);
    expect(run('first(xs)').value).toBe('1');
    expect(run('xs[2]').value).toBe(ERR);
    expect(run('xs + 1').value).toBe(`[2,${ERR},4]`);
  });
});

describe('EPSIL OPERATORS OVER A NESTED FAILED CELL', () => {
  // `ys` holds a cell that is itself a list with an error.
  const NESTED = 'let ys = [[1, g("a")], [3]]\n';

  test('a callback receives the inner list as a value', () => {
    // Before: `[NaN, 1]` (a wrong value with no error).
    expect(run(NESTED + 'map((u) => 1, ys)').value).toBe('[1,1]');
    // Before: the filter stayed unevaluated.
    expect(run(NESTED + 'filter(ys, (u) => true)').value).toBe(
      `[[1,${ERR}],[3]]`
    );
    // Before: `Error("Invalid filter predicate. ")`.
    expect(run(NESTED + 'count(ys, (u) => true)').value).toBe('2');
  });

  test('a function applied to a bare failed cell is the error', () => {
    expect(run('map((u) => 1, [1, g("a"), 3])').value).toBe(`[1,${ERR},1]`);
  });

  test('an aggregate answers the error inside the cell', () => {
    // Before: the inner list `[1, Error(…)]`.
    expect(run('mean([[1, g("a")], 3])').value).toBe(ERR);
    expect(run(NESTED + 'sort(ys)').value).toBe(ERR);
    expect(run(NESTED + 'max(ys)').value).toBe(ERR);
  });

  test('a broadcast keeps the error in the inner list', () => {
    expect(run('[[1, g("a")], 3] + 1').value).toBe(`[[2,${ERR}],4]`);
  });
});

describe('EPSIL MEMBERSHIP AND EQUALITY OVER A FAILED CELL', () => {
  test('a match among the valid cells decides membership', () => {
    expect(run('1 in xs').value).toBe('True');
    // Before: `False`, although the failed cell could be `2`.
    expect(run('2 in xs').value).toBe(ERR);
  });

  test('equality that depends on the failed cell is the error', () => {
    // Before: `True`.
    expect(run('xs == xs').value).toBe(ERR);
    // A valid cell that differs decides.
    expect(run('xs == [2, 2, 3]').value).toBe('False');
  });

  test('a user predicate applied to a bare failed cell is the error', () => {
    expect(run('count(xs, (u) => true)').value).toBe(ERR);
  });
});

describe('EPSIL DEDUP AND A MAPPED SOURCE WITH A FAILED ELEMENT', () => {
  test('dedup needs the value of the failed cell', () => {
    // Before: `[1, Error(…), 1]`.
    expect(run('dedup([1, g("a"), 1])').value).toBe(ERR);
    // One element: no comparison.
    expect(run('dedup([g("a")])').value).toBe(`[${ERR}]`);
  });

  test('membership in a mapped list reads the failed element', () => {
    expect(run('1 in map((u) => 1/u, [1, "a"])').value).toBe('True');
    expect(run('5 in map((u) => 1/u, [1, "a"])').value).toBe(ERR);
  });
});

describe('EPSIL A PIPE INTO MAP OVER A LIST WITH A FAILED CELL', () => {
  // The pipe applies its stage as a function literal (`_ => map(f, _)`).
  // The value of the call substitutes the piped list for the parameter in
  // the result. Before, an operand with a failed cell made that rebuild raw
  // (unbound), and the `Map` stayed unevaluated.

  test('the pipe form gives the value of the direct call', () => {
    const direct = run('map((u) => u, [1, g("a"), 3])').value;
    expect(direct).toBe(`[1,${ERR},3]`);
    expect(run('[1, g("a"), 3] |> map((u) => u, _)').value).toBe(direct);
    expect(run('xs |> map((u) => u, _)').value).toBe(direct);
    expect(run('[1, g("a"), 3] |> map((u) => u + 1)').value).toBe(
      `[2,${ERR},4]`
    );
    expect(run('((z) => map((u) => u, z))([1, g("a"), 3])').value).toBe(direct);
  });

  test('a loop over the pipe form runs one turn for each cell', () => {
    const r = run(
      'let ys = xs |> map((u) => u, _)\nlet n = 0\nfor y in ys { n = n + 1 }\nn'
    );
    expect(r.value).toBe('3');
  });

  test('a pipe over a valid list is unchanged', () => {
    expect(run('[1, 2, 3] |> map((u) => u, _)').value).toBe('[1,2,3]');
    expect(run('[1, 2, 3] |> map((u) => 2 * u)').value).toBe('[2,4,6]');
  });
});

describe('EPSIL A MAP OR FILTER VIEW OVER A LITERAL WITH A FAILED CELL', () => {
  // A `Map` or `Filter` view keeps its source unevaluated: the value of the
  // statement holds no error, but each read of the view gives the error of
  // the failed cell. The statement is reported, as a statement whose value
  // holds the error is.

  function report(body: string): { value: string; at: string[] } {
    const source = G + body;
    const result = executeEpsil(new ComputeEngine(), source);
    // Some bodies below bind a local that they never read.
    return {
      value: result.value.toString(),
      at: withoutUnreadLocals(result.diagnostics).map(
        (d) => `${d.range[0]}:${source.slice(d.range[0], d.range[1])}`
      ),
    };
  }

  const atText = (body: string, text: string): string =>
    `${G.length + body.indexOf(text)}:${text}`;

  test('a `map` statement is reported', () => {
    const stmt = 'let ys = map((u) => u, [1, g("a"), 3])';
    const body = `${stmt}\n1`;
    expect(report(body).at).toEqual([LET_XS, atText(body, stmt)]);
  });

  test('a `filter` statement is reported', () => {
    const stmt = 'let ys = filter([1, g("a"), 3], (u) => true)';
    const body = `${stmt}\n1`;
    expect(report(body).at).toEqual([LET_XS, atText(body, stmt)]);
  });

  test('a callback that ignores its argument does not change the report', () => {
    const stmt = 'let ys = map((u) => 1, [1, g("a"), 3])';
    const body = `${stmt}\n1`;
    expect(report(body).at).toEqual([LET_XS, atText(body, stmt)]);
  });

  test('a nested statement is reported once', () => {
    const stmt = 'let ys = map((u) => u, [1, g("a"), 3])';
    const body = `let t = 0\nfor k in [1, 2] { ${stmt}; t = t + 1 }\nt`;
    const r = report(body);
    expect(r.value).toBe('2');
    expect(r.at).toEqual([LET_XS, atText(body, stmt)]);
  });

  test('a view with no failed cell is not reported', () => {
    expect(report('let ys = map((u) => u, [1, g(2), 3])\n1').at).toEqual([
      LET_XS,
    ]);
  });

  test('an inner list with a failed cell is a value for the callback', () => {
    // `(u) => 1` gives `1` for the cell `[1, g("a")]`.
    expect(report('let ys = map((u) => 1, [[1, g("a")], 3])\n1').at).toEqual([
      LET_XS,
    ]);
  });

  test('a cell with an effect runs once, when the view is assigned', () => {
    const ce = new ComputeEngine();
    const printed: string[] = [];
    ce.effects = {
      console: {
        log: (line) => {
          printed.push(line);
        },
        readLine: () => '',
      },
    };
    const result = executeEpsil(
      ce,
      G +
        'function h(x) { print("ran"); 1/x }\nlet ys = map((u) => u, [1, h("a"), 3])\n1'
    );
    // The assignment lists a view that has an effect (CE-3190).
    expect(printed).toEqual(['ran']);
    // The `let xs` statement of the prefix, and the failed cell of `ys`, which
    // the assignment computes.
    expect(result.diagnostics.length).toBe(2);
    // A read of the view does not run the effect again.
    executeEpsil(ce, 'for y in ys { 0 }\n1');
    expect(printed).toEqual(['ran']);
  });

  test('a step budget that the check spends stops the program', () => {
    // The pure cell `g(2)` runs a long loop. The check is where the budget
    // runs out, and the cancellation is reported at the statement, as for a
    // statement that spends the budget.
    const ce = new ComputeEngine();
    const stmt = 'let ys = map((u) => u, [1, g(2), 3])';
    const source = `function g(x) { let s = 0; for i in 1..200000 { s = s + i }; s / x }\n${stmt}\n1`;
    const result = ce.withStepBudget({ steps: 200 }, () =>
      executeEpsil(ce, source)
    );
    expect(
      result.diagnostics.map((d) => [
        d.message[0],
        d.message[1],
        source.slice(d.range[0], d.range[1]),
      ])
    ).toEqual([['evaluation-canceled', 'step-budget', stmt]]);
  });
});

describe('EPSIL AN OPERATOR OVER A COMPUTED LIST WITH A FAILED CELL (CE-4175)', () => {
  const value = (source: string): string =>
    executeEpsil(new ComputeEngine(), source).value.toString();
  const L = '[4, 2, 7, Error("no")]';

  test.each([
    ['dedup(reverse([4, 2, 7, Error("no")]))', 'Error("no")'],
    [
      'scan(reverse([4, 2, 7, Error("no")]), (a, b) => a + b)',
      '[Error("no"),Error("no"),Error("no"),Error("no")]',
    ],
    ['sum(reverse([4, 2, 7, Error("no")]))', 'Error("no")'],
    [
      'map(w => w * 2, reverse([4, 2, 7, Error("no")]))',
      '[Error("no"),14,4,8]',
    ],
  ])('%s', async (source, expected) => {
    expect(value(source)).toBe(expected);
    const result = await executeEpsilAsync(new ComputeEngine(), source);
    expect(result.value.toString()).toBe(expected);
  });

  test.each([
    [`filter(reverse(${L}), w => w > 3)`, '[Error("no"),7,4]'],
    [`reduce(reverse(${L}), (a, b) => a + b)`, 'Error("no")'],
    [`argMax(reverse(${L}))`, 'Error("no")'],
    [`differences(reverse(${L}))`, '[Error("no"),-5,2]'],
    [`length(reverse(${L}))`, '4'],
    [`sum(rest(${L}))`, 'Error("no")'],
    [`dedup(take(${L}, 4))`, 'Error("no")'],
    [`map(w => w * 2, drop(${L}, 1))`, '[4,14,Error("no")]'],
    // The view leaves the failed cell out.
    [`sum(most(${L}))`, '13'],
    [`dedup(most(${L}))`, '[4,2,7]'],
  ])('a view: %s', (source, expected) => {
    expect(value(source)).toBe(expected);
  });

  test.each([
    [`sum(sin(${L}))`, 'Error("no")'],
    [`sin(sum(reverse(${L})))`, 'Error("no")'],
    [`[sum(reverse(${L})), 1]`, '[Error("no"),1]'],
    [`function reverse(x) { 5 }\nsum(reverse(${L}))`, '5'],
    [`do { let f = xs => sum(reverse(xs)); f(${L}) }`, 'Error("no")'],
  ])('another application: %s', (source, expected) => {
    expect(value(source)).toBe(expected);
  });

  test('an operand that is an error, or a tuple that holds one, stays', () => {
    expect(value('sum(reverse(Error("no")))')).toBe('Error("no")');
    expect(value('sum(reverse((4, Error("no"))))')).toBe(
      'sum(Reverse((4, Error("no"))))'
    );
  });
});

describe('EPSIL A MAP OVER ROWS THAT HOLD AN ERROR (CE-4821)', () => {
  const BAD = 'Error(ErrorCode("invalid-number", "bad"), "\\"bad\\"")';
  const L = 'let l = [{a: numberFrom("bad"), b: 2}, {a: 1, b: 5}]\n';
  const value = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value.toString();
  const valueAsync = async (source: string) =>
    (await executeEpsilAsync(new ComputeEngine(), source)).value.toString();

  // CE-4849. A tuple is one value, and passing it does not read its parts.
  test.each([
    ['map(t => t[1], l)', '[2,1]'],
    ['map(t => first(t), l)', '[2,1]'],
    ['map(t => t[2], l)', `[${BAD},2]`],
    ['map(t => length(t), l)', '[2,2]'],
    ['(t => t[1])(p)', '2'],
    ['minBy(l, t => t[1])', '(1, 2)'],
    ['filter(l, t => t[1] == 1)', '[(1, 2)]'],
    ['reduce(l, (a, t) => a + t[1], 0)', '3'],
    ['((t: tuple<number, number>) => 3)(p)', '3'],
    ['p + (1, 1)', BAD],
    ['l + (1, 1)', `[${BAD},(2, 3)]`],
    ['(2, Error("k")) + (1, 1)', 'Error("k")'],
    ['(2, Error("k")) == (2, 1)', 'Error("k")'],
    ['(2, Error("k")) != (1, 1)', 'True'],
    ['(1, 2) == [1, Error("k")]', 'False'],
    ['[1, Error("k")] != (1, 2)', 'True'],
    ['(1, Error("t")) == [1, Error("k")]', 'False'],
    ['[(1, 2)] == [[1, Error("k")]]', 'False'],
    ['[1, 2] == [1, Error("k")]', 'Error("k")'],
    ['N(l |> map(t => 1))', '[1,1]'],
    ['p == (2, 1)', BAD],
    ['p == (1, 3)', 'False'],
    ['(p[2], 1) == (0, 2)', 'False'],
  ])('a tuple with a failed coordinate in %s', async (call, expected) => {
    const source = 'let p: any = (2, numberFrom("bad"))\nlet l = [p, (1, 2)]\n' + call;
    expect(value(source)).toBe(expected);
    expect(await valueAsync(source)).toBe(expected);
  });

  test.each([
    ['p + (1, 1)', '(2, 3)'],
    ['p == (1, 2)', 'True'],
  ])('a failed branch in a coordinate is read on demand by %s', (call, good) => {
    for (const q of [1, -1]) {
      const ce = new ComputeEngine();
      const program = 'let p = (1, if q > 0 { 2 } else { Error("bad") })\n' + call;
      const held = executeEpsil(ce, program).value;
      ce.assign('q', q);
      expect(held.evaluate().toString()).toBe(q === 1 ? good : 'Error("bad")');
    }
  });

  test.each(['((t: tuple<number, number>) => 7)(p)',
    'first(map((t: tuple<number, number>) => 7, [p]))'])(
    '%s rechecks a conditional coordinate once its value is known', (call) => {
      for (const q of [1, -1]) {
        const ce = new ComputeEngine();
        const program = 'let p: any = (1, if q > 0 { "s" } else { Error("bad") })\n' + call;
        const held = executeEpsil(ce, program).value;
        ce.assign('q', q);
        const result = held.evaluate();
        if (q > 0) expect(result.toString()).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
        else expect(result.json).toBe(7);
      }
    }
  );

  test('a failed coordinate does not turn a plain tuple into a nominal value', () => {
    const setup = 'type P = tuple<x: integer, y: integer>\n';
    for (const coord of ['2', 'numberFrom("bad")']) {
      const call = `let p: any = (1, ${coord})\n((t: P) => 3)(p)`;
      expect(value(setup + call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    }
    expect(value(setup + '((t: P) => 3)(P(1, 2))')).toBe('3');
  });

  // CE-4945. A failed cell contributes no type constraint. Other cells,
  // container kind and length are still known at the call.
  test.each([
    ['[numberFrom("bad"), 2]', 'integer', false],
    ['[numberFrom("bad"), 2]', 'list<string>', false],
    ['[numberFrom("bad"), 2]', 'vector<3>', false],
    ['[numberFrom("bad"), 2]', 'list<number>', true],
    ['[numberFrom("bad"), 2]', 'dictionary<number>', false],
    ['[numberFrom("bad"), 2]', 'record{a: number}', false],
    ['([numberFrom("bad"), 2], 1)', 'tuple<string, number>', false],
    ['([numberFrom("bad"), 2], 1)', 'tuple<list<number>, number>', true],
  ])('passes %s at %s only when the good parts fit', (arg, type, fits) => {
    const call = `let p: any = ${arg}\n((t: ${type}) => 3)(p)`;
    if (fits) expect(value(call)).toBe('3');
    else expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });

  test.each(['integer', 'tuple<string, number>', 'tuple<number>'])(
    'the successful parts of a tuple must fit %s', (type) => {
      const call = `let p: any = (2, numberFrom("bad"))\n((t: ${type}) => 3)(p)`;
      expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    }
  );

  test('the witness: the callback reads the good entry of the row', () => {
    expect(
      value(
        'let l = [{a: numberFrom("bad"), b: 2}, {a: 1, b: 5}]\nl |> map(x => x["b"])'
      )
    ).toBe('[2,5]');
    expect(value(L + '[x["b"] for x in l]')).toBe('[2,5]');
    expect(value(L + 'l |> map(x => x.b)')).toBe('[2,5]');
    expect(value(L + 'l["b"]')).toBe('[2,5]');
    expect(value(L + 'sum(l |> map(x => x.b))')).toBe('7');
  });

  test('text in the entry, and an absent marker that is not a number', () => {
    expect(
      value(
        'let m = [{a: numberFrom("bad"), b: "u"}, {a: 1, b: "v"}]\nm |> map(x => x["b"])'
      )
    ).toBe('["u","v"]');
  });

  // CE-4807 and CE-4943. A named callback and a captured source read the
  // same fields as a callback that receives its row directly.
  test.each([
    ['map(f, l)', '[2,5]'],
    ['reduce(l, g, 0)', '7'],
    ['filter(l, h)', '[{"a" -> 1, "b" -> 5}]'],
    ['((x, y) => x.b + y)(l[1])(3)', '5'],
    ['let d = filter(l[1], e => True)\nd["b"]', '2'],
    ['let d = filter(l[1], e => True)\nd.b', '2'],
    ['N(l |> map(x => x["b"]))', '[2,5]'],
    ['(1..2) |> map(i => l[i].b)', '[2,5]'],
  ])('reads the good field in %s', async (call, expected) => {
    const setup = L + 'function f(x) { x.b }\nfunction g(s, x) { s + x.b }\nfunction h(x) { x.b > 3 }\n';
    expect(value(setup + call)).toBe(expected);
    expect(await valueAsync(setup + call)).toBe(expected);
  });

  test('the asynchronous route gives the same values', async () => {
    expect(await valueAsync(L + 'l |> map(x => x["b"])')).toBe('[2,5]');
    expect(await valueAsync(L + 'l |> map(x => x.b + 1)')).toBe('[3,6]');
  });

  test.each([
    ['l |> map(x => x["a"])', `[${BAD},1]`],
    ['l |> map(x => 3)', '[3,3]'],
    ['l |> map(x => length(x))', '[2,2]'],
    ['l |> map(x => x.b + 1)', '[3,6]'],
    ['l |> map(x => x["b"]) |> map(y => y + 1)', '[3,6]'],
    ['(l |> map(x => x["b"]))[1]', '2'],
    ['Map((x, y) => x["b"], l, l)', '[2,5]'],
    ['(l |> map(x => x))[1]["b"]', '2'],
  ])('%s', (source, expected) => {
    expect(value(L + source)).toBe(expected);
  });

  test('a generic parameter accepts the row', () => {
    const f = 'function f<T>(x: dictionary<T>) -> any { x["b"] }\n';
    expect(value(L + f + '[f(l[1]), f(l[2])]')).toBe('[2,5]');
    const g = 'function g(x: T) -> any where T { 3 }\n';
    expect(value(L + g + '[g(l[1]), g(l[2])]')).toBe('[3,3]');
  });

  // The rows are typed `any`, so only the evaluation checks the type.
  test.each([
    'function f<T>(x: list<T>) -> any { 3 }',
    'function f<T>(x: tuple<T, T>) -> any { 3 }',
    'function f(x: T) -> any where T: number { 3 }',
    'function f<T>(x: record{a: T, b: string}) -> any { 3 }',
    'function f(x: collection<number>) { 3 }',
    'function f(x: integer) { 3 }',
  ])('a parameter that cannot hold the row refuses it: %s', (f) => {
    for (const a of ['numberFrom("bad")', '1'])
      expect(
        value(`let m: list<any> = [{a: ${a}, b: 2}]\n${f}\nf(m[1])`)
      ).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });

  // A valid entry is judged as it is in a row with no error: `Missing` is
  // accepted where a number is declared.
  test('an annotated parameter accepts a row with a missing entry', () => {
    const rows =
      'let m: list<any> = [{a: numberFrom("bad"), b: Missing}, {a: 1, b: 5}]\n';
    expect(value(rows + 'm |> map((x: dictionary<number>) => x["b"])')).toBe(
      '["Missing",5]'
    );
  });

  test('other operators that call a function with the row', () => {
    expect(value(L + 'length(l |> filter(x => x["b"] > 1))')).toBe('2');
    expect(value(L + 'l |> flatMap(x => [x.b])')).toBe('[2,5]');
    expect(value(L + 'Reduce(l, (s, x) => s + x.b, 0)')).toBe('7');
    expect(value(L + 'Any(l, x => x.b == 2)')).toBe('True');
    expect(value(L + '(x => x.b)(l[1])')).toBe('2');
  });
});
