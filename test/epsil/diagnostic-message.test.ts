import {
  ComputeEngine,
  checkEpsil,
  epsilDiagnosticMessage,
  executeEpsil,
} from '../../src/epsil';

// `epsilDiagnosticMessage` gives the text of a diagnostic for display: the
// sentence of its message tuple, without the code.

const messages = (source: string) =>
  checkEpsil(new ComputeEngine(), source).diagnostics.map((d) =>
    epsilDiagnosticMessage(d)
  );

describe('epsilDiagnosticMessage', () => {
  test('a type annotation error is the sentence of the type parser', () => {
    expect(messages('let x: notatype = 1')).toEqual([
      'Unknown type `notatype`',
    ]);
  });

  test('a missing type is "Expected a type"', () => {
    expect(messages('let x: = 1')).toContain('Expected a type');
  });

  test('a syntax error is a sentence', () => {
    expect(messages('foo(1')).toEqual(['Expected closing bracket `)`']);
    expect(messages('let s = "abc')).toEqual([
      'Expected closing string delimiter `"`',
    ]);
    // An extended string names its closing delimiter (CE-1659).
    expect(messages('let s = #"abc')).toEqual([
      'Expected closing string delimiter `"#`',
    ]);
    expect(messages('let s = ##"abc')).toEqual([
      'Expected closing string delimiter `"##`',
    ]);
  });

  test('a static type error has no label, and does not quote the source', () => {
    expect(messages('let x: real = "a"')).toEqual([
      'The value `"a"` of type `string` is not compatible with the declared type `real`',
    ]);
    // A function name used as a value is in a code span, as it is typed
    // (CE-1660).
    expect(messages('const A : matrix = onesMatrix')).toEqual([
      'The value `onesMatrix` of type `(rows: integer, columns: integer?) -> matrix` is not compatible with the declared type `matrix`',
    ]);
    // An error that is not a type error has no label either.
    expect(messages('ln(1, 2, 3)')).toEqual(['Unexpected argument']);
  });

  test('the text names the operand only when the range is wider', () => {
    // The range is the operand `"a"`.
    expect(messages('sin("a")')).toEqual([
      'Expected `complex | quantity`, got `string`',
    ]);
    // The range is the call `t()`, wider than the name `t`.
    expect(messages('let t = 1\nt()')).toEqual([
      'Expected a function, got `number` at `t`',
    ]);
  });

  test('a runtime error follows the same rule', () => {
    const runtime = (source: string) =>
      executeEpsil(new ComputeEngine(), source)
        .diagnostics.filter((d) => d.message[0] === 'runtime-error')
        .map((d) => [
          epsilDiagnosticMessage(d),
          source.slice(d.range[0], d.range[1]),
        ]);
    // The range is the call, wider than the operand `"a"`.
    expect(runtime('function g(x) { take([1, 2, 3], x) }\ng("a")\n1')).toEqual([
      ['Expected `number`, got `string` at `a`', 'g("a")'],
    ]);
    // The check reports `"a"` in `take([1, 2, 3], "a")`, so the run does not
    // report it again (CE-2549).
    expect(runtime('take([1, 2, 3], "a")\n1')).toEqual([]);
    // The fifth element of the message is the description without the site,
    // present when the range is the site.
    const text = (message: (string | number)[]) =>
      epsilDiagnosticMessage({ severity: 'error', message, range: [0, 1] });
    const long = 'expected `number`, got `string` at `s`';
    expect(
      text([
        'runtime-error',
        long,
        '',
        'incompatible-type',
        'expected `number`, got `string`',
      ])
    ).toBe('Expected `number`, got `string`');
    expect(text(['runtime-error', long, '', 'incompatible-type'])).toBe(
      'Expected `number`, got `string` at `s`'
    );
  });

  test('one mistake gives one diagnostic: the run does not repeat the check', () => {
    const source = 'let s = "x"\nprint(s * 2)\n1';
    const { diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics.map((d) => [d.message[0], d.code])).toEqual([
      ['static-type-error', 'incompatible-type'],
    ]);
    expect(source.slice(diagnostics[0].range[0], diagnostics[0].range[1])).toBe(
      's'
    );
  });

  test('a loop condition that is not a boolean gives one diagnostic (CE-2549)', () => {
    const source = 'let n = 3\nwhile n { break }\nn';
    const { diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics.map((d) => [d.message[0], d.code])).toEqual([
      ['static-type-error', 'incompatible-type'],
    ]);
    expect(source.slice(diagnostics[0].range[0], diagnostics[0].range[1])).toBe(
      'n'
    );
    // An `if` gives the same single diagnostic.
    expect(
      executeEpsil(new ComputeEngine(), 'let n = 3\nif n { 1 } else { 2 }')
        .diagnostics.length
    ).toBe(1);
  });

  test('a function whose loop condition is not a boolean gives one diagnostic (CE-2553)', () => {
    // The definition of `h` gave a second error, `Invalid function () =>
    // Loop(…)`, with the range of the `function` statement.
    const diagnosticsOf = (source: string) =>
      executeEpsil(new ComputeEngine(), source).diagnostics.map((d) => [
        d.message[0],
        d.code,
        source.slice(d.range[0], d.range[1]),
      ]);
    const one = [['static-type-error', 'incompatible-type', 'n']];
    expect(
      diagnosticsOf(
        'let n = 3\nfunction h() { while n { break } }\nh()\nh()\n0'
      )
    ).toEqual(one);
    expect(
      diagnosticsOf('let n = 3\nfunction h() { if n { 1 } else { 2 } }\nh()\n0')
    ).toEqual(one);
    expect(diagnosticsOf('let n = 3\nh() = if n { 1 } else { 2 }\n0')).toEqual(
      one
    );
    // A function statement in a function body, and an error in a list
    // literal of the body.
    expect(
      diagnosticsOf(
        'let n = 3\nfunction f() { function h() { while n { break } }\n1 }\nf()\n0'
      )
    ).toEqual(one);
    expect(
      diagnosticsOf('let n = 3\nfunction h() { [1, if n { 1 } else { 2 }] }\n0')
    ).toEqual(one);
  });

  test('the definition of a function whose body holds an error is that error (CE-2553)', () => {
    const ce = new ComputeEngine();
    ce.declare('m', 'integer');
    const value = ce
      .box(['DefineFunction', 'h', ['Function', ['If', 'm', 1, 2]]])
      .evaluate();
    expect(value.operator).toBe('Error');
    expect(JSON.stringify(value.json)).toContain('incompatible-type');
    expect(JSON.stringify(value.json)).toContain(`["ErrorFrame","'If'",1]`);
    // A later clause with such a body is installed: its definition is not
    // an error.
    ce.box([
      'DefineFunction',
      'k',
      ['Function', 1, ['Typed', 'x', "'string'"]],
    ]).evaluate();
    const second = ce
      .box([
        'DefineFunction',
        'k',
        [
          'Function',
          ['If', ['Greater', 'x', 0], 7, ['If', 'm', 1, 2]],
          ['Typed', 'x', "'integer'"],
        ],
      ])
      .evaluate();
    expect(second.isSame(ce.Nothing)).toBe(true);
    expect(ce.box(['k', 5]).evaluate().re).toBe(7);
  });

  test('an error message that the program wrote is unchanged', () => {
    const source =
      'function chk(n) { if n < 0 { Error("n must be positive") } else { n } }\nchk(-1)\n1';
    expect(
      executeEpsil(new ComputeEngine(), source).diagnostics.map(
        epsilDiagnosticMessage
      )
    ).toEqual(['n must be positive']);
  });

  test('a sentence does not suggest what the language refuses', () => {
    // `_` has no value to compare with.
    expect(messages('let v = 1\nmatch v { _ => 1; 2 => 0 }')).toEqual([
      'The pattern `_` matches every value, so the cases after it never run. Move this case to the end',
    ]);
    expect(
      messages('let v = 1\nlet x = 3\nmatch v { x => 1; 2 => 0 }')[0]
    ).toContain('or write `= x`');
    expect(messages('match (2, 3) { (pi, x) => x }')).toEqual([
      'The pattern `pi` binds a new variable that the case never uses. Write `= pi` to match the constant or `_` to ignore the value',
    ]);
    // An assignment is the remedy for a variable only.
    expect(messages('const k = 1\nconst k = 2')).toEqual([
      '`k` is already declared in this scope. Choose another name. To change the value of a variable, write `k = …`',
    ]);
  });

  test('a limit that stops a statement is a sentence, not the error value (CE-2522)', () => {
    const recursion = executeEpsil(
      new ComputeEngine(),
      'function f(n) { f(n + 1) + 1 }\nlet r = f(1)\n1'
    ).diagnostics;
    // The cause stays in `message[1]` for a host; `message[2]` is the
    // description of the error value, as for a `runtime-error`.
    expect(recursion.map((d) => d.message)).toEqual([
      [
        'evaluation-canceled',
        'recursion-depth-exceeded',
        'Recursion limit exceeded',
      ],
    ]);
    expect(recursion.map(epsilDiagnosticMessage)).toEqual([
      'Recursion limit exceeded: a function calls itself without end, or deeper than the recursion limit allows',
    ]);

    const ce = new ComputeEngine();
    ce.iterationLimit = 100;
    expect(
      executeEpsil(
        ce,
        'let c = 0\nwhile c >= 0 { c = c + 1 }\n1'
      ).diagnostics.map(epsilDiagnosticMessage)
    ).toEqual([
      'Iteration limit exceeded: a loop ran more times than the iteration limit allows, possibly without end',
    ]);

    // A time limit ends the program. A span of 0 ms has expired when it
    // starts, so the result does not depend on the speed of the machine.
    const timed = new ComputeEngine();
    expect(
      timed
        .withTimeLimit({ ms: 0, label: 'test:ce-2522' }, () =>
          executeEpsil(timed, 'x = 1\ny = 2\nz = 3')
        )
        .diagnostics.map(epsilDiagnosticMessage)
    ).toEqual(['Time limit exceeded: the program stopped']);

    // A description that says more than the name of the limit is the text:
    // here it names the option that sets the limit.
    expect(
      executeEpsil(
        new ComputeEngine(),
        'let k = 0\nfor i in 1..1000 { k += i }\nlet after = 1\nafter',
        { mode: 'compile', iterationBudget: 10 }
      ).diagnostics.map(epsilDiagnosticMessage)
    ).toEqual([
      'Compiled code ran more than 10 `Loop` passes in one call, the limit that the `iterationBudget` option sets',
    ]);
  });

  test('`xs.push(e)`: the run does not report the call a second time', () => {
    const { diagnostics } = executeEpsil(
      new ComputeEngine(),
      'let xs = [1, 2]\nxs.push(3)\n1'
    );
    expect(diagnostics.map((d) => d.message[0])).toEqual([
      'list-changed-in-place',
    ]);
  });

  test('no text starts with the code of the diagnostic', () => {
    for (const source of [
      'let x: notatype = 1',
      'let x: = 1',
      'foo(1',
      'let true = 1',
      'foo::x',
      '{a: 1, a: 2}',
      'let v = 1\nmatch v {\n  x => 1\n  _ => 2\n}',
      '/* abc',
      '(a, b) = (b, a)',
      'let = 3',
      'let Module = 1',
      'let x = 1\nlet x = 2',
    ]) {
      const ce = new ComputeEngine();
      for (const d of checkEpsil(ce, source).diagnostics) {
        const code = Array.isArray(d.message) ? d.message[0] : d.message;
        const text = epsilDiagnosticMessage(d);
        expect(text.startsWith(code)).toBe(false);
        expect(text.startsWith(code.replaceAll('-', ' '))).toBe(false);
      }
    }
  });
});

// What the warning tells the user to write must be accepted (CE-4713).
describe('the text of type-not-callable', () => {
  const run = (source: string) => {
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    return [
      value.toString(),
      diagnostics.map((d) => epsilDiagnosticMessage(d)),
    ];
  };

  test('a distinct record type needs a constructor function', () => {
    const declaration = 'type R = record{v: list<integer>}\n';
    const [, warnings] = run(`${declaration}let r = R({v: [1, 2]})`);
    expect(warnings).toEqual([
      '`R` is a type with no constructor. Declare a constructor function with typed parameters after the type: `function R(…) { {…} }`. To accept a plain record instead, declare the type with `type alias`',
    ]);

    // A plain record is refused, so the text does not recommend it.
    expect(run(`${declaration}const p: R = {v: [1, 2]}`)[1]).toEqual([
      'The value `{"v": [1, 2]}` of type `record{v: vector<integer^2>}` is not compatible with the declared type `R`',
    ]);

    expect(
      run(
        `${declaration}function R(v: list<integer>) { {v: v} }\nlet r = R({v: [1, 2]})\n(r is R, r == R([1, 2]))`
      )
    ).toEqual(['(True, True)', []]);
    expect(
      run(
        'type alias R = record{v: list<integer>}\nconst p: R = {v: [1, 2]}\np.v'
      )
    ).toEqual(['[1,2]', []]);
  });

  test('an alias is written as an annotation', () => {
    expect(
      run('type alias R = record{v: list<integer>}\nR({v: [1, 2]})')[1]
    ).toEqual([
      '`R` is a type, not a function. To give a value this type, annotate its declaration: `const p: R = …`',
    ]);
  });

  test('a generic alias takes its type arguments in the annotation', () => {
    const declaration = 'type alias P<T> = tuple<T, T>\n';
    expect(run(`${declaration}P(1, 2)`)[1]).toEqual([
      '`P` is a type, not a function. To give a value this type, annotate its declaration: `const p: P<…> = …`',
    ]);
    expect(run(`${declaration}const p: P<integer> = (1, 2)\np`)).toEqual([
      '(1, 2)',
      [],
    ]);
  });

  test('an alias of a tuple with named fields is declared with `type`', () => {
    expect(
      run('type alias Pt = tuple<x: number, y: number>\nPt(1, 2)')[1]
    ).toEqual([
      '`Pt` is an alias of a tuple with named fields, and has no constructor. Declare it with `type`, not with `type alias`, to call `Pt(…)`',
    ]);
    expect(run('type Pt = tuple<x: number, y: number>\nPt(1, 2).x')).toEqual([
      '1',
      [],
    ]);
  });
});
