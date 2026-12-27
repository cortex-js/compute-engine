import { ComputeEngine } from '../../src/compute-engine';
import { isMutableArray } from '../../src/compute-engine/boxed-expression/type-guards';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';

// An unknown call stays an inert application. The did-you-mean warning
// (`unknown-function`) was found only in the RESULT of a statement, so a call
// that does not reach the result (the source of a loop that runs zero times,
// a condition, a function body, a branch that is not taken) gave no warning.
// The canonical form of each statement is now scanned too.

function run(
  source: string,
  ce = new ComputeEngine()
): { value: unknown; diagnostics: string[][] } {
  const result = executeEpsil(ce, source);
  return {
    value: result.value.json,
    diagnostics: result.diagnostics.map((d) =>
      (Array.isArray(d.message) ? d.message : [d.message]).map(String)
    ),
  };
}

describe('unknown call that does not reach the result', () => {
  test.each([
    ['synchronous', executeEpsil],
    ['asynchronous', executeEpsilAsync],
  ] as const)(
    '%s diagnostics skip stored array cells',
    async (_name, execute) => {
      const ce = new ComputeEngine();
      const setup = executeEpsil(
        ce,
        `
type alias Byte = integer<0..255>
type Pixel = tuple<r: Byte, g: Byte, b: Byte, a: Byte>
type Frame = tuple<pixels: array<Pixel>, id: integer>
`
      );
      expect(setup.diagnostics).toEqual([]);
      const pixels = ce.array(new Uint8Array(4 * 128), 'Pixel');
      if (!isMutableArray(pixels)) throw new Error('Expected an array');
      const readCell = jest.spyOn(pixels, '_peek');
      ce.declare('hostArray', {
        signature: '() -> array<Pixel>',
        pure: false,
        evaluate: () => pixels,
      });
      const result = await execute(
        ce,
        `
let direct = hostArray()
let nested = Frame(hostArray(), 4)
function unresolved() { rnage(1) }
1
`
      );
      expect(result.value.json).toBe(1);
      expect(result.diagnostics.map((d) => d.message)).toEqual([
        ['unknown-function', 'rnage', 'Range'],
      ]);
      expect(readCell).not.toHaveBeenCalled();
    }
  );

  test('the source of a for loop', () => {
    expect(run('for i in range(1, 3) { i }')).toEqual({
      value: ['Error', "'unresolved-loop-domain'"],
      diagnostics: [['unknown-function', 'range', 'Range']],
    });
    expect(run('let s = 0; for i in rnage(1, 3) { s = s + i }; s')).toEqual({
      value: 0,
      diagnostics: [
        [
          'runtime-error',
          'cannot compute the collection of the `for` loop',
          '',
          'unresolved-loop-domain',
        ],
        ['unknown-function', 'rnage', 'Range'],
      ],
    });
  });

  test('a function body, a branch not taken, a while body', () => {
    expect(run('function k(n) { rnage(n) }; 1').diagnostics).toEqual([
      ['unknown-function', 'rnage', 'Range'],
    ]);
    expect(run('let n = 1; if (n > 5) { rnage(n) } else { 0 }')).toEqual({
      value: 0,
      diagnostics: [['unknown-function', 'rnage', 'Range']],
    });
    expect(
      run('let s = 0; while (s > 5) { s = rnage(s) }; s').diagnostics
    ).toEqual([['unknown-function', 'rnage', 'Range']]);
  });

  test('a print-like name in a function body', () => {
    expect(run('function q() { puts(1) }; 1').diagnostics).toEqual([
      ['print-not-available', 'puts'],
    ]);
  });

  test('a call in the result and in the canonical form is reported once', () => {
    expect(run('let r = rnage(2); [rnage(1), r]').diagnostics).toEqual([
      ['unknown-function', 'rnage', 'Range'],
    ]);
    expect(run('rnage(1)').diagnostics).toEqual([
      ['unknown-function', 'rnage', 'Range'],
    ]);
  });

  test('a name that the program binds is not reported', () => {
    // A parameter.
    expect(run('function g(rnage) { rnage(1) }; g((x) => x)')).toEqual({
      value: 1,
      diagnostics: [],
    });
    // A local function of a body.
    expect(run('function h() { let rnage = (z) => z; rnage(1) }; h()')).toEqual(
      { value: 1, diagnostics: [] }
    );
    // A function value bound by a later statement.
    expect(run('function q() { rnage(1) }; let rnage = (z) => z; q()')).toEqual(
      { value: 1, diagnostics: [] }
    );
    // A function defined by a later statement.
    expect(
      run('function q() { rangee(1) }; function rangee(a) { a }; q()')
    ).toEqual({ value: 1, diagnostics: [] });
  });

  // CE-1778: the value of `let f = () => redraw()` is the lambda, and its
  // body is not evaluated. `draw` is a near name, as in a notebook whose
  // prelude defines it.
  test('a bound function called in the body of a lambda value', () => {
    const prelude = 'function draw(x) { x }; ';
    expect(
      run(prelude + 'let redraw = () => 1; let f = () => redraw(); f()')
    ).toEqual({ value: 1, diagnostics: [] });
    expect(
      run(
        prelude + 'let redraw = () => 1; let f = (e) => do { redraw() }; f(1)'
      )
    ).toEqual({ value: 1, diagnostics: [] });
    // Bound by a later statement.
    expect(
      run(prelude + 'let f = () => redraw(); let redraw = () => 1; f()')
    ).toEqual({ value: 1, diagnostics: [] });
    // Bound by an earlier program on the same engine.
    const ce = new ComputeEngine();
    executeEpsil(ce, prelude + 'let redraw = () => 1');
    expect(run('let f = () => redraw(); f()', ce)).toEqual({
      value: 1,
      diagnostics: [],
    });
    // A parameter of a lambda of an earlier program.
    executeEpsil(ce, 'let g = (rnage) => rnage(1)');
    expect(run('g', ce).diagnostics).toEqual([]);
    // The lambda is the final value of the program.
    expect(
      run(prelude + 'let redraw = () => 1; () => redraw()').diagnostics
    ).toEqual([]);
  });

  // CE-3130: the value of `f(2)` is a lazy comprehension, and its body holds
  // the calls of the local functions of `f`. `colOf` is near `Colon`.
  test('a local function called in the body of a lazy comprehension', () => {
    expect(
      run(`function f(n: integer) {
  let side = n^2
  rowOf(s) = floor(s / side)
  colOf(s) = Mod(s, side)
  let squares = 1..side
  [rowOf(s) + colOf(s) for s in squares]
}
f(2)`).diagnostics
    ).toEqual([]);
    // A name that the program does not bind is still reported.
    expect(
      run('function f(n: integer) { [colOf(s) for s in 1..n] }; f(2)')
        .diagnostics
    ).toEqual([['unknown-function', 'colOf', 'Colon']]);
  });

  test('an unbound function called in the body of a lambda value', () => {
    expect(run('function draw(x) { x }; let f = () => redraw(); 1')).toEqual({
      value: 1,
      diagnostics: [['unknown-function', 'redraw', 'draw']],
    });
    // The lambda comes from an earlier program: no statement of this program
    // holds its body.
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let f = () => rnage(1)');
    expect(run('f', ce).diagnostics).toEqual([
      ['unknown-function', 'rnage', 'Range'],
    ]);
  });

  test('a capture of a match pattern is a binding', () => {
    // The capture `puts` is lowered to the wildcard `_puts`, and the body
    // calls the bare name: the call invokes the captured function.
    expect(run('let f = (x) => x; match f { puts => puts(1) }')).toEqual({
      value: 1,
      diagnostics: [],
    });
    // A misspelled library call in a match body is still reported.
    expect(run('function k(v) { match v { n => rnage(n) } }; 1')).toEqual({
      value: 1,
      diagnostics: [['unknown-function', 'rnage', 'Range']],
    });
  });

  test('a function bound outside the program is not reported', () => {
    // A binding of an earlier program on the same engine.
    const ce = new ComputeEngine();
    run('let rnage = (z) => z', ce);
    expect(run('function q() { rnage(1) }; q()', ce)).toEqual({
      value: 1,
      diagnostics: [],
    });
    // A declaration of the host.
    const host = new ComputeEngine();
    host.declare('rnage', 'function');
    expect(run('for i in rnage(1, 3) { i }', host).diagnostics).toEqual([]);
  });

  // CE-3271: a function that is refused has no definition, so its calls stay
  // inert. The error of the definition is the only diagnostic.
  describe('a call of a function whose definition was refused', () => {
    const codes = (source: string) =>
      executeEpsil(new ComputeEngine(), source).diagnostics.map((d) => [
        d.severity,
        d.message[0],
        d.message[3],
      ]);
    // The static check reports the refused definition (CE-3782).
    const refused = [['error', 'static-type-error', 'scope-not-declared']];

    test('the program of the issue', () => {
      const source = `let n = 0
function swap1() {
  n := n + 1
}
swap1()
n
`;
      expect(run(source).value).toBe(0);
      expect(codes(source)).toEqual(refused);
    });

    test.each([
      ['an equation', 'let n = 0\nswap1(x) = do { n := n + x }\nswap1(1)'],
      [
        'an exported function',
        'let n = 0\nexport function swap1() { n := n + 1 }\nswap1()',
      ],
      [
        'a call in a function before the definition',
        'let n = 0\nfunction g() { swap1() }\nfunction swap1() { n := n + 1 }\ng()',
      ],
      ['a print-like name', 'let n = 0\nfunction puts(x) { n := x }\nputs(1)'],
    ])('%s', (_name, source) => {
      expect(codes(source)).toEqual(refused);
    });

    test('another unknown call is still reported', () => {
      expect(
        run(
          'let n = 0\nfunction swap1() { n := n + 1 }\nswap1() + rnage(1)'
        ).diagnostics.slice(1)
      ).toEqual([['unknown-function', 'rnage', 'Range']]);
    });

    test('a local function called outside its body is still reported', () => {
      expect(
        run('function f() { function rnage(x) { x }; rnage(1) }\nrnage(2)')
          .diagnostics
      ).toEqual([['unknown-function', 'rnage', 'Range']]);
    });
  });

  test('a second run of the program on the same engine reports again', () => {
    // Boxing `rnage(1, 3)` declares `rnage` as a function with no value. That
    // declaration does not stop the warning in a later program.
    const ce = new ComputeEngine();
    const source = 'for i in rnage(1, 3) { i }';
    expect(run(source, ce).diagnostics).toEqual([
      ['unknown-function', 'rnage', 'Range'],
    ]);
    expect(run(source, ce).diagnostics).toEqual([
      ['unknown-function', 'rnage', 'Range'],
    ]);
  });

  test('the asynchronous driver reports the same warning', async () => {
    const ce = new ComputeEngine();
    const result = await executeEpsilAsync(ce, 'for i in rnage(1, 3) { i }');
    expect(result.value.json).toEqual(['Error', "'unresolved-loop-domain'"]);
    expect(
      result.diagnostics.map((d) =>
        (Array.isArray(d.message) ? d.message : [d.message]).map(String)
      )
    ).toEqual([['unknown-function', 'rnage', 'Range']]);
  });
});
