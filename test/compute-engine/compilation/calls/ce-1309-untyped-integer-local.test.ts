import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil/execute-epsil.js';

//
// CE-1309. A local with no declared type whose value is an integer, and
// whose reads have an integer engine type, is an integer in compiled code:
// a function declared `-> integer` that counts in a loop compiles, and so
// does a condition on a call of a function that calls it. A local that a
// write makes a real stays a real.
//

const OTHELLO = `
function ray(B: list<integer>, k: integer, p: integer, dx: integer, dy: integer) -> integer {
  let col = k - 1 - 8 * floor((k - 1) / 8) + dx
  let row = floor((k - 1) / 8) + dy
  let n = 0
  let found = 0
  for j in 1..7 {
    if col < 0 || col > 7 || row < 0 || row > 7 { break }
    let v = B[1 + col + 8 * row]
    if v == -p {
      n = n + 1
    } else {
      if v == p { found = n }
      break
    }
    col = col + dx
    row = row + dy
  }
  found
}
function flips(B: list<integer>, k: integer, p: integer) -> integer {
  let n = 0
  if k >= 1 && k <= 64 && p != 0 {
    if B[k] == 0 {
      for dx in -1..1 {
        for dy in -1..1 {
          if dx != 0 || dy != 0 { n = n + ray(B, k, p, dx, dy) }
        }
      }
    }
  }
  n
}
function legal(B: list<integer>, p: integer) -> list<integer> {
  [k for k in 1..64 if flips(B, k, p) > 0]
}
`;

const START = Array.from({ length: 65 }, (_, i) =>
  i === 27 || i === 36 ? -1 : i === 28 || i === 35 || i === 64 ? 1 : 0
);
// A board after a few moves.
const LATER = START.map((x, i) =>
  [19, 20, 26, 29, 37, 44].includes(i) ? -1 : [21, 34, 43].includes(i) ? 1 : x
);

function engine(program: string): ComputeEngine {
  const ce = new ComputeEngine();
  expect(executeEpsil(ce, program).diagnostics).toEqual([]);
  ce.declare('L', 'list<integer>');
  ce.declare('K', 'integer');
  ce.declare('P', 'integer');
  return ce;
}

/** The interpreter's value of `expr` with the board in place of `L`. */
function interpreted(ce: ComputeEngine, expr: unknown, board: number[]) {
  const at = (x: unknown): unknown =>
    x === 'L' ? ['List', ...board] : Array.isArray(x) ? x.map(at) : x;
  return ce.box(at(expr) as never).evaluate().json;
}

describe('CE-1309: a condition on a call of a function that calls another', () => {
  const ce = engine(OTHELLO.replace(/let (col|row|found|n|v) =/g, 'let $1: integer ='));
  test.each(['javascript', 'interval-js'])('compiles on %s', (to) => {
    const exprs = [
      ['If', ['Greater', ['flips', 'L', 20, 1], 0], 1, 0],
      ['legal', 'L', 1],
    ];
    for (const expr of exprs)
      expect(
        compile(ce.box(expr as never), { to, fallback: false } as never).success
      ).toBe(true);
  });

  test.each([
    ['the start', START],
    ['a later board', LATER],
  ])('the values on %s are those of the interpreter', (_, board) => {
    const original = engine(OTHELLO);
    original.jit = 'off';
    const condition = ['If', ['Greater', ['flips', 'L', 'K', 'P'], 0], 1, 0];
    const f = compile(original.box(condition as never), { fallback: false } as never);
    for (const p of [1, -1]) {
      const expected: number[] = [];
      for (let k = 1; k <= 64; k++) {
        const at = (x: unknown): unknown =>
          x === 'K' ? k : x === 'P' ? p : Array.isArray(x) ? x.map(at) : x;
        const value = interpreted(original, at(condition), board);
        expect(f.run!({ L: board, K: k, P: p })).toBe(value);
        if (value === 1) expected.push(k);
      }
      expect(expected.length).toBeGreaterThan(0);
      const legal = compile(original.box(['legal', 'L', p] as never), {
        fallback: false,
      } as never);
      expect(legal.run!({ L: board })).toEqual(expected);
    }
  });
});

describe('CE-1309: the lane of a local with no declared type', () => {
  const run = (body: string, result = 'integer') => {
    const ce = engine(
      `function f(B: list<integer>, k: integer) -> ${result} {\n${body}\n}`
    );
    const r = compile(ce.box(['f', 'L', 3] as never), {
      fallback: false,
    } as never);
    return r.run!({ L: [1, 2, 3, 4, 5, 6, 7] });
  };

  test('a count in a loop is an integer', () => {
    expect(run('let n: integer = 0\nfor j in 1..k { n = n + B[j] }\nn')).toBe(6);
  });

  test('a local that a loop makes a real stays a real', () => {
    expect(run('let t = 0\nfor j in 1..k { t = t + 0.5 }\nt', 'real')).toBe(
      1.5
    );
  });

  test('a real write to a counted local still declines at an integer result', () => {
    expect(() =>
      run('let t = 0\nfor j in 1..k { t = t + 0.5 }\nt', 'integer')
    ).toThrow(/a body of `f` that is not `integer`/);
  });
});

describe('CE-3230: integer locals across loop passes', () => {
  test.each([
    'let x = 0; while x < k { x = x + 1 }; x',
    'let x = 1; for j in 1..k { x = (13*x+5)%256 }; x',
    'let (x,y) = (0,0); for j in 1..k { (x,y) := (x+1,y+0.5) }; x',
    'let x = 0; for j in 1..k { if j > 2 { x += 1 } else { x = x-2 } }; x',
  ])('keeps the integer in %s', (body) => {
    const ce = engine(`function f(k: integer) -> integer { ${body} }`);
    ce.jit = 'off';
    const f = compile(ce.box(['f', 'K']), { fallback: false });
    for (const K of [0, 1, 5, 20])
      expect(f.run!({ K })).toBe(ce.box(['f', K]).evaluate().re);
  });

  test('a variable power can write a fraction to an integer initializer', () => {
    const ce = engine('function f(k: integer) { let x = 2; x = x^k; x }');
    ce.jit = 'off';
    const f = compile(ce.box(['f', 'K']), { fallback: false });
    for (const K of [-1, 0, 3])
      expect(f.run!({ K })).toBe(ce.box(['f', K]).evaluate().re);
  });

  test('a block with more real accumulators than widening retries', () => {
    const names = Array.from({ length: 17 }, (_, i) => 'u' + i);
    const ce = engine(`function f(t: real) -> real {
      ${names.map((x) => `let ${x} = 0`).join('\n')}
      for i in 1..3 { ${names.map((x) => `${x} += t`).join('; ')} }
      ${names.join('+')}
    }`);
    ce.jit = 'off';
    const call = ce.box(['f', 0.5]);
    expect(compile(call, { fallback: false }).run!({})).toBe(call.evaluate().re);
  });

  test.each([
    'x = x/2',
    'if j > 2 { x += 0.5 }',
    'if j > 2 { x = 0.5 }; x = 1',
    '(x,y) := (y,x+0.5)',
  ])('checks every write even at a zero-trip call: %s', (write) => {
    const ce = engine(`function f(k: integer) -> integer {
      ${write.startsWith('(') ? 'let (x,y) = (0,0)' : 'let x = 0'}
      for j in 1..k { ${write} }
      x
    }`);
    expect(() => compile(ce.box(['f', 0]), { fallback: false }))
      .toThrow(/a body of `f` that is not `integer`/);
  });
});
