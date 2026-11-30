import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';

//
// CE-1408: a `Break()` or `Continue()` outside a loop. The parser reports
// the call form as `control-outside-loop`, as it reports the keywords, and
// an Epsil program with that parse error does not run (CE-2182). In
// MathJSON, a `Break` or a `Continue` that reaches a statement of a
// `Block`, or the end of a function body, is the error
// `control-outside-loop`: the block goes on with the next statement, and a
// loop of the caller does not end. A case of a `match` is not a function
// boundary.
//

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.iterationLimit = 200;
  return ce;
}

function messages(r: { diagnostics: { message: unknown }[] }): string[] {
  return r.diagnostics.map((d) =>
    Array.isArray(d.message) ? d.message.join(' | ') : String(d.message)
  );
}

function run(source: string): { value: string; diagnostics: string[] } {
  const r = executeEpsil(engine(), source);
  return {
    value: r.value.json === 'Nothing' ? 'Nothing' : r.value.toString(),
    diagnostics: messages(r),
  };
}

describe('CE-1408: Break and Continue outside a loop', () => {
  // The parse error; a program with it does not run (CE-2182), and the
  // run-time rule is in "CE-1408: MathJSON".
  test.each([
    ['the keyword', 'let s = 0; do { break }; s = 5; s', ['break']],
    ['Break() in a do block', 'let s = 0; do { Break() }; s = 5; s', ['Break()']],
    ['Continue() in an if', 'let s = 0; if true { Continue() }; s', ['Continue()']],
    ['Break() alone', 'Break()', ['Break()']],
    [
      'Break(x) in a lambda',
      'let s = 0; let g = x => Break(x); for i in 1..5 { g(i) }; s',
      ['Break()'],
    ],
    [
      'Break(x) in a callback of fixedPoint',
      'fixedPoint(x => if x > 10 { Break(x) } else { x + 1 }, 0)',
      ['Break()'],
    ],
    [
      'each stray Break()',
      'let g = () => Break()\nfor i in 1..3 { g() }; if false { Break() }',
      ['Break()', 'Break()'],
    ],
  ])('%s is the parse error control-outside-loop', (_, source, forms) => {
    expect(
      parseEpsil(source)[1].map((d) => (d.message as string[]).join(' | '))
    ).toEqual(forms.map((f) => `control-outside-loop | ${f}`));
  });

  test('a function of the program named Break is an ordinary call', () => {
    expect(run('function Break() { 3 }; Break()')).toEqual({
      value: '3',
      diagnostics: [],
    });
  });

  test('Break() and Continue() inside a loop still control it', () => {
    expect(
      run(
        'let s = 0; for i in 1..5 { s = s + i; if i == 2 { Break() } }; s'
      )
    ).toEqual({ value: '3', diagnostics: [] });
    expect(
      run(
        'let s = 0; for i in 1..5 { if i == 2 { Continue() }; s = s + i }; s'
      )
    ).toEqual({ value: '13', diagnostics: [] });
  });

  test('a match case in a loop passes break and continue to the loop', () => {
    expect(
      run(
        'let s = 0; while true { s = s + 1; match s { 3 => break\n _ => continue } }; s'
      )
    ).toEqual({ value: '3', diagnostics: [] });
    // A case with a capture and a guard.
    expect(
      run(
        'let s = 0; for i in 1..5 { s = s + i; match i { k if k > 2 => Break()\n _ => Continue() } }; s'
      )
    ).toEqual({ value: '6', diagnostics: [] });
  });

  test('the asynchronous route gives the same result', async () => {
    const r = await executeEpsilAsync(
      engine(),
      'let s = 0; do { Break() }; s = 5; s'
    );
    expect(r.value.json).toBe('Nothing');
    expect(messages(r)).toEqual(['control-outside-loop | Break()']);
  });
});

describe('CE-1408: MathJSON', () => {
  test('a Break that leaves a function literal is an error', () => {
    const ce = engine();
    expect(
      ce
        .box([
          'Block',
          ['Declare', 's', 'integer'],
          ['Assign', 's', 0],
          [
            'Loop',
            [
              'Block',
              ['Assign', 's', ['Add', 's', 'i']],
              ['Apply', ['Function', ['Break']]],
            ],
            ['Element', 'i', ['Range', 1, 4]],
          ],
          's',
        ])
        .evaluate().json
    ).toEqual([
      'Error',
      ['ErrorCode', "'control-outside-loop'", "'Break'", "'function'"],
      "'Break()'",
    ]);
  });

  test('a Break returned by Return from a function literal is an error', () => {
    const ce = engine();
    expect(
      ce
        .box([
          'Apply',
          ['Function', ['Block', ['Return', ['Break', 'x']]], 'x'],
          3,
        ])
        .evaluate().json
    ).toEqual([
      'Error',
      ['ErrorCode', "'control-outside-loop'", "'Break'", "'function'"],
      "'Break(3)'",
    ]);
  });

  test('a Break that leaves a function literal under N() is an error', () => {
    // With an exact argument, `.N()` takes a path of its own.
    const ce = engine();
    const value = ce
      .box(['Apply', ['Function', ['Break', 'x'], 'x'], ['Rational', 1, 3]])
      .N();
    expect(value.operator).toBe('Error');
    expect(value.op1.json).toEqual([
      'ErrorCode',
      "'control-outside-loop'",
      "'Break'",
      "'function'",
    ]);
  });

  test('a Break in a Match case ends the loop around the Match', () => {
    const ce = engine();
    expect(
      ce
        .box([
          'Block',
          ['Declare', 's', 'integer'],
          ['Assign', 's', 0],
          [
            'Loop',
            [
              'Block',
              ['Assign', 's', ['Add', 's', 'i']],
              [
                'Match',
                'i',
                ['MatchCase', 2, ['Break']],
                ['MatchCase', '_', ['Continue']],
              ],
            ],
            ['Element', 'i', ['Range', 1, 4]],
          ],
          's',
        ])
        .evaluate().json
    ).toBe(3);
  });

  test('a Break statement of a Program does not end it', () => {
    const ce = engine();
    expect(ce.box(['Program', ['Break'], 5]).evaluate().json).toBe(5);
  });

  test('a Break as the last statement of a Program is its error value', () => {
    const ce = engine();
    expect(ce.box(['Program', ['Break']]).evaluate().json).toEqual([
      'Error',
      ['ErrorCode', "'control-outside-loop'", "'Break'", "'program'"],
      "'Break()'",
    ]);
  });
});
