import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-1748: a `function` statement whose body reads the value of its own
// call (`let y = rec(t - 1)`, then `y + 1` under `-> nothing`) is refused
// when it runs, with the error of the body: "expected `number`, got
// `nothing` at `y`", as for the same body with a function defined before.
// Before, the message said that the initializer is not a function.
//
// CE-1933: the static check reports that error too. While the body is
// boxed, the self-call has no result type: a later clause of the same name
// or a broadcast over a list can give it another result than the stated
// one. The static check reads the body a second time when every statement
// of the program is installed, and the self-call then has the type that the
// installed clauses give it.
//

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('figureDraw', {
    signature: '(any) -> nothing',
    pure: false,
    evaluate: () => ce.symbol('Nothing'),
  });
  return ce;
}

/** The messages of the error diagnostics of a run of `source`, and the value
 * of the run. */
function run(source: string): { errors: string[]; value: string } {
  const r = executeEpsil(engine(), source);
  return {
    errors: r.diagnostics
      .filter((d) => d.severity === 'error')
      .map((d) => String(d.message)),
    value: r.value.toString(),
  };
}

const READS_SELF_CALL = `function rec3(t: real) -> nothing { if t > 0 { let y = rec3(t - 1)
  figureDraw(y + 1) } else { figureDraw(0) } }`;

const BODY_ERROR = 'expected `number`, got `nothing` at `y`';

describe('CE-1748: a function whose body reads a Nothing self-call', () => {
  test('alone, the value of the program is the error of the body', () => {
    const { errors, value } = run(READS_SELF_CALL);
    // The static check reports the error (CE-1933).
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(BODY_ERROR);
    expect(value).toBe(
      'Error(ErrorCode("incompatible-type", "number", "nothing"), y)'
    );
  });

  test.each([
    ['after another statement', `const a = 1\n${READS_SELF_CALL}`],
    ['before another statement', `${READS_SELF_CALL}\nconst a = 1`],
  ])('%s, the error of the body is reported once', (_, src) => {
    // The error of the static check (CE-1933). The refusal of the definition
    // when it runs has the same description inside the range of the
    // statement, so the run does not report it again (CE-2549).
    const { errors } = run(src);
    expect(errors).toHaveLength(1);
    for (const error of errors) {
      expect(error).toContain(BODY_ERROR);
      expect(error).not.toContain('initializer is not a function');
    }
  });

  test('the same body with a function defined before gives the same error', () => {
    const { errors } = run(`function nr(t: real) -> nothing { figureDraw(0) }
function g(t: real) -> nothing { if t > 0 { let y = nr(t)
  figureDraw(y + 1) } else { figureDraw(0) } }`);
    expect(errors[0]).toContain(BODY_ERROR);
  });

  test.each([
    [
      'a self-call whose value is not read',
      `const a = 1
function rec4(t: real) -> nothing { if t > 0 { rec4(t - 1) } else { figureDraw(0) } }
rec4(2)`,
      // The text of the symbol `Nothing`.
      '"Nothing"',
    ],
    [
      'a stated result `real`',
      `const a = 1
function rec5(t: real) -> real { if t > 0 { let y = rec5(t - 1)
  y + 1 } else { 0 } }
rec5(3)`,
      '3',
    ],
    [
      // The self-call `f("s")` reaches the second clause, of result `real`.
      'a self-call that reaches a clause defined later',
      `function f(x: real) -> string { if x > 0 { let y = f("s")
  String(y + 1) } else { "n" } }
function f(x: string) -> real { 5 }
f(1)`,
      '"6"',
    ],
    [
      // The self-call over a list maps over a `broadcastable<integer>`
      // parameter, and gives a list.
      'a self-call that broadcasts',
      `function fib(n: broadcastable<integer>) -> number { if n <= 1 { n } else { let ys = fib([n - 1, n - 2])
  ys[1] + ys[2] } }
fib(5)`,
      '5',
    ],
  ])('%s is accepted', (_, src, value) => {
    expect(run(src)).toEqual({ errors: [], value });
  });

  test('a callback with an error in a branch that does not run keeps its list type', () => {
    // The static check reports the error in the branch; the run of `map`
    // never reaches it, and the declared list accepts the result.
    const r = executeEpsil(
      new ComputeEngine(),
      'let ys: list<real> = map((x) => if x > 0 { x } else { x + "s" }, [1, 2])\nys'
    );
    expect(r.value.toString()).toBe('[1,2]');
  });

  test('the run does not repeat the static error when it refuses the definition', () => {
    // As for a body that calls a function defined before, whose error the
    // static check always reported (CE-2549).
    const r = executeEpsil(engine(), `${READS_SELF_CALL}\nconst a = 1\na`);
    expect(r.diagnostics.map((d) => d.message[0])).toEqual([
      'static-type-error',
    ]);
    expect(r.value.toString()).toBe('1');
  });

  test('a declared signature does not call a literal with an error "not a function"', () => {
    const ce = new ComputeEngine();
    ce.declare('kk', '(real) -> real');
    expect(() =>
      ce.assign(
        'kk',
        ce.expr([
          'Function',
          ['If', ['Greater', 'x', 0], 'x', ['Add', 'x', "'s'"]],
          'x',
        ])
      )
    ).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining('not a function'),
      })
    );
  });
});

/** The diagnostics of the static check of `source`: the message and the
 * source text of the range of each. */
function check(source: string): { message: unknown; at: string }[] {
  return checkEpsil(engine(), source).diagnostics.map((d) => ({
    message: d.message,
    at: source.slice(d.range[0], d.range[1]),
  }));
}

describe('CE-1933: the static check reads the body of a function that calls itself', () => {
  const STATIC_BODY_ERROR = {
    message: [
      'static-type-error',
      BODY_ERROR,
      'y + 1',
      'incompatible-type',
      // The range is `y`: the text does not name it a second time.
      'expected `number`, got `nothing`',
    ],
    at: 'y',
  };

  test('an error in a body that reads the value of the self-call is reported', () => {
    expect(check(READS_SELF_CALL)).toEqual([STATIC_BODY_ERROR]);
  });

  test('the report is the report of the same body with a function defined before', () => {
    expect(
      check(`function nr(t: real) -> nothing { figureDraw(0) }
function g(t: real) -> nothing { if t > 0 { let y = nr(t)
  figureDraw(y + 1) } else { figureDraw(0) } }`)
    ).toEqual([STATIC_BODY_ERROR]);
  });

  test.each([
    [
      'with no stated result',
      `function rec(t: real) { if t > 0 { let y = rec(t - 1)
  figureDraw(y + 1) } else { figureDraw(0) } }`,
    ],
    [
      'with a parameter that has no type',
      `function rec(t) -> nothing { if t > 0 { let y = rec(t - 1)
  figureDraw(y + 1) } else { figureDraw(0) } }`,
    ],
  ])('the error is reported %s', (_, src) => {
    expect(check(src)).toEqual([STATIC_BODY_ERROR]);
  });

  test('a self-call with an argument that no clause accepts is reported', () => {
    expect(
      check('function f(x: real) -> real { if x > 0 { f("s") } else { 0 } }')
    ).toEqual([
      {
        message: [
          'static-type-error',
          'expected `real`, got `string` at `s`',
          'f("s")',
          'incompatible-type',
          'expected `real`, got `string`',
        ],
        at: '"s"',
      },
    ]);
  });

  test.each([
    [
      'a self-call whose value is not read',
      `function rec4(t: real) -> nothing { if t > 0 { rec4(t - 1) } else { figureDraw(0) } }`,
    ],
    [
      'a stated result that the body accepts',
      `function rec5(t: real) -> real { if t > 0 { let y = rec5(t - 1)
  y + 1 } else { 0 } }`,
    ],
    [
      // The self-call `f("s")` reaches the second clause, of result `real`.
      'a self-call that reaches a clause defined later',
      `function f(x: real) -> string { if x > 0 { let y = f("s")
  String(y + 1) } else { "n" } }
function f(x: string) -> real { 5 }`,
    ],
    [
      // The self-call over a list broadcasts, and gives a list: the parameter
      // is declared `broadcastable<integer>`. Declared `integer`, it refuses
      // the list.
      'a self-call that broadcasts',
      `function fib(n: broadcastable<integer>) -> number { if n <= 1 { n } else { let ys = fib([n - 1, n - 2])
  ys[1] + ys[2] } }`,
    ],
    [
      // The declared signature types the self-call when the body is first
      // read, with `n` an integer: the body is not read a second time, where
      // `n` would have no type and `n - 1` would not be an integer.
      'a function with a declared signature and a parameter with no type',
      `let fact: (integer) -> integer
function fact(n) { if n <= 1 { 1 } else { n * fact(n - 1) } }`,
    ],
  ])('%s gives no static error', (_, src) => {
    expect(check(src)).toEqual([]);
  });

  test('a body that holds another error is reported with that error only', () => {
    // The clause of a body with an error is not installed, so the self-call
    // has no signature to be typed against: the error of `y + 1` shows when
    // `t + "s"` is corrected.
    expect(
      check(`function rec(t: real) -> nothing { if t > 0 { let y = rec(t - 1)
  figureDraw(y + 1) } else { figureDraw(t + "s") } }`).map(
        (d) => (d.message as string[])[1]
      )
    ).toEqual(['expected `number`, got `string` at `s`']);
  });

  test('the check defines no function on the engine', () => {
    const ce = engine();
    checkEpsil(ce, READS_SELF_CALL);
    expect(ce.lookupDefinition('rec3')).toBeUndefined();
  });
});

describe('CE-2217: the static check reads the body of a function that calls a function defined later', () => {
  const STATIC_BODY_ERROR = {
    message: [
      'static-type-error',
      BODY_ERROR,
      'y + 1',
      'incompatible-type',
      // The range is `y`: the text does not name it a second time.
      'expected `number`, got `nothing`',
    ],
    at: 'y',
  };

  test.each([
    [
      'a function defined later',
      `function g(t: real) -> nothing { if t > 0 { let y = nr(t)
  figureDraw(y + 1) } else { figureDraw(0) } }
function nr(t: real) -> nothing { figureDraw(0) }
const a = 1
a`,
    ],
    [
      'two functions that call each other',
      `function a(t: real) -> nothing { if t > 0 { let y = b(t - 1)
  figureDraw(y + 1) } else { figureDraw(0) } }
function b(t: real) -> nothing { a(t) }`,
    ],
  ])(
    'an error in a body that reads the value of a call of %s is reported',
    (_, src) => {
      expect(check(src)).toEqual([STATIC_BODY_ERROR]);
    }
  );

  test('the run reports the static error, then the refusal of the definition', () => {
    const r = executeEpsil(
      engine(),
      `function g(t: real) -> nothing { if t > 0 { let y = nr(t)
  figureDraw(y + 1) } else { figureDraw(0) } }
function nr(t: real) -> nothing { figureDraw(0) }
const a = 1
a`
    );
    expect(r.diagnostics.map((d) => d.message[0])).toEqual([
      'static-type-error',
      'runtime-error',
    ]);
    expect(r.value.toString()).toBe('1');
  });

  test.each([
    [
      'a call whose value is not read',
      `function g(t: real) -> nothing { if t > 0 { nr(t) } else { figureDraw(0) } }
function nr(t: real) -> nothing { figureDraw(0) }
g(1)`,
      '"Nothing"',
    ],
    [
      'a result that the body accepts',
      `function g(t: real) -> real { let y = h(t)
  y + 1 }
function h(t: real) -> real { 2 * t }
g(3)`,
      '7',
    ],
  ])('%s gives no error', (_, src, value) => {
    expect(check(src)).toEqual([]);
    expect(run(src)).toEqual({ errors: [], value });
  });
});

describe('CE-2268: the static check reads the body of a function with a declared signature that calls a function defined later', () => {
  const STATIC_BODY_ERROR = {
    message: [
      'static-type-error',
      BODY_ERROR,
      'y + 1',
      'incompatible-type',
      // The range is `y`: the text does not name it a second time.
      'expected `number`, got `nothing`',
    ],
    at: 'y',
  };

  test.each([
    [
      'with typed parameters',
      `let g: (real) -> nothing
function g(t: real) -> nothing { if t > 0 { let y = nr(t)
  figureDraw(y + 1) } else { figureDraw(0) } }
function nr(t: real) -> nothing { figureDraw(0) }
g(1)`,
    ],
    [
      'with a parameter that has no type',
      `let g: (real) -> nothing
function g(t) { if t > 0 { let y = nr(t)
  figureDraw(y + 1) } else { figureDraw(0) } }
function nr(t: real) -> nothing { figureDraw(0) }
g(1)`,
    ],
  ])('an error in the body is reported %s', (_, src) => {
    expect(check(src)).toEqual([STATIC_BODY_ERROR]);
    // The run reports the error of the static check.
    expect(run(src).errors).toEqual([expect.stringContaining(BODY_ERROR)]);
  });

  test.each([
    [
      // The second read types `n` with the declared `integer`, as the first
      // read does: with no type, `n - 1` is not an integer and `h` refuses it.
      'a parameter with no type that the declared signature types',
      `let g: (integer) -> integer
function g(n) { h(n - 1) }
function h(n: integer) -> integer { n }
g(4)`,
      '3',
    ],
    [
      // The call `f("s")` reaches the second clause of `f`, of result `real`.
      'a call that reaches a clause defined later',
      `let g: (real) -> string
function g(x: real) -> string { if x > 0 { let y = f("s")
  String(y + 1) } else { "n" } }
function f(x: real) -> string { "a" }
function f(x: string) -> real { 5 }
g(1)`,
      '"6"',
    ],
  ])('%s gives no error', (_, src, value) => {
    expect(check(src)).toEqual([]);
    expect(run(src)).toEqual({ errors: [], value });
  });
});
