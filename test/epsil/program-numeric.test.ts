import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil.js';
import { compileCell } from '../../src/epsil/compile-cell.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { ProgramFrame } from '../../src/epsil/program-frame.js';
import { createProgramRuntime } from '../../src/epsil/program-runtime.js';

const inputs = { offset: 'real' } as const;

describe('Standalone numerical Epsil programs', () => {
  test.each([
    ['offset * 2', 6, -12],
    ['offset / 3', 1, -2],
    ['sort([offset,2], (a,b) => a > b)[1]', 3, 2],
    ['sort([offset,4], x => abs(x))[1]', 3, 4],
    ['count([1,2,3], x => x < offset)', 2, 0],
    ['sum([1,...filter([offset,1], x => x > 1),2])', 6, 3],
    ['let xs = [offset,2]\nlet ys = [...xs,7]\nxs[1] = 10\nys[1]', 3, -6],
    ['let xs = filter([offset,1,2], x => x > 0)\nfirst(xs) + 10*last(xs)', 23, 21],
    ['round(offset / 2)', 2, -3],
    ['log2(abs(offset))', Math.log2(3), Math.log2(6)],
    ['log(abs(offset), 2)', Math.log2(3), Math.log2(6)],
    ['let xs = [offset,3]\nlet old = xs\nxs[1] += xs[2]\nxs[-1] = xs[1]\nsum(old) + sum(xs)', 18, -9],
    ['let xs = [offset,3]\nxs[[2,1]] = [xs[1],xs[2]]\nxs[2]', 3, -6],
    ['let xs = [offset,3]\n(xs[1],xs[2]) := (xs[2],xs[1])\nxs[2]', 3, -6],
    ['det([[offset,2],[1,4]])', 10, -26],
    ['count(sort([3,2,3,floor(offset)]),3)', 3, 2],
    ['determinant([[offset,2],[offset,2]])', 0, 0],
    ['let xs = [offset,10,2]\nlet ys = sort(xs)\nxs[1] + ys[2]', 6, -4],
    ['offset^(-2)', 1 / 9, 1 / 36],
    ['2^offset', 8, 1 / 64],
    ['(offset^2)^(1/2)', 3, 6],
    ['sum([x^2 for x in [offset,1,2] if x > 0])', 14, 5],
    ['sum([i*j for i in 1..3, j in 1..i]) + offset', 28, 19],
    ['let i = offset\nsum([i for i in 1..3]) + i', 9, 0],
    ['let a = offset\nlet xs = [i*a for i in 1..3]\na = 8\nsum(xs)', 18, -36],
    ['sum(flatten([[offset,1],[1,1]]^2))', 20, 29],
    ['if offset < 0 or offset > 4 { 1 } else { 0 }', 0, 1],
    ['max(abs(N([offset,1]) - N([1,3])))', 2, 7],
    ['let syms = listFrom(setFrom(["b","a","b"]))\nlength(syms) + offset', 5, -4],
    ['let bias = offset\nshift(x) = x + bias\nbias = bias + 1\nshift(2)', 6, -3],
    ['if offset > 0 { offset } else { -offset }', 3, 6],
    ['[offset, offset*2][2]', 6, -12],
    ['let a = offset\nfor i in 1..3 { a = a + i }\na', 9, 0],
    ['let a = offset\nif offset > 0 { a = a + 1 }\na', 4, -6],
  ] as const)('reuse with both signs of the input: %s', (source, pos, neg) => {
    const result = compileEpsil(source, { inputs });
    if (result.kind !== 'compiled') throw Error(result.message);
    const entry = result.program.link();
    expect(entry.run({ offset: 3 })).toBe(pos);
    expect(entry.run({ offset: -6 })).toBe(neg);
  });

  test('the hull comparator orders by both coordinates', () => {
    const file = readFileSync(
      join(__dirname, 'applications/computational-geometry.epsil'),
      'utf8'
    );
    const order = file.match(/^  let ps = sort\(points, .*$/m)?.[0];
    if (!order) throw Error('Expected the hull sort');
    const result = compileEpsil(
      `let points = [(2,3),(1,offset),(1,0)]
${order}
ps[1][2] + 10 * ps[3][1]`,
      { inputs }
    );
    if (result.kind !== 'compiled') throw Error(result.message);
    const entry = result.program.link();
    expect(entry.run({ offset: 2 })).toBe(20);
    expect(entry.run({ offset: -5 })).toBe(15);
  });

  test('forward and back substitution preserve their inputs', () => {
    const file = readFileSync(
      join(__dirname, 'applications/linear-algebra.epsil'),
      'utf8'
    );
    const definitions = file.match(/^function forwardSub\([^]*?^function backSub\([^]*?^}/m)?.[0];
    if (!definitions) throw Error('Expected both substitution functions');
    const result = compileEpsil(
      `${definitions}
let c = [offset,7]
let y: list<number> = forwardSub([[1,0],[2,1]],c)
let x = backSub([[1,2],[0,1]],y)
x[1] + y[1] + c[2]`,
      { inputs }
    );
    if (result.kind !== 'compiled') throw Error(result.message);
    expect(result.program.services).toEqual([]);
    const entry = result.program.link();
    // y = [a, 7 - 2a], x = [5a - 14, 7 - 2a].
    expect(entry.run({ offset: 2 })).toBe(5);
    expect(entry.run({ offset: -5 })).toBe(-37);
  });

  test('dynamic writes check the index on each run', () => {
    const result = compileEpsil('let xs = [1,2]\nxs[offset] = 7\nxs[2]', { inputs });
    if (result.kind !== 'compiled') throw Error(result.message);
    const entry = result.program.link();
    for (const offset of [0, 1.5, 3, -3])
      expect(() => entry.run({ offset })).toThrow(/out-of-range/);
    expect(entry.run({ offset: -1 })).toBe(7);
    expect(entry.run({ offset: 1 })).toBe(2);
  });

  test.each([
    'let xs = [1,2]\nxs[3] = offset\nsum(xs)',
    'let xs = [1,2]\nxs[1] = [offset,2]\nsum(xs)',
    'let xs: list<integer> = [1,2]\nxs[1] = offset\nsum(xs)',
  ])('declines an invalid list update: %s', (source) => {
    expect(compileEpsil(source, { inputs }).kind).toBe('declined');
  });

  // A function of the program with a library name is an ordinary function, and
  // the notation keeps the library operator.
  test.each([
    ['function Det(x) { 42 }\nDet(3) + offset', 45],
    ['function Power(x,y) { x + y }\noffset^2', 9],
    ['function Max(x) { x }\nMax(offset)', 3],
    ['function Sin(t) { t + 1 }\nsin(offset)', Math.sin(3)],
    ['function Sin(t) { t + 1 }\nSin(offset)', 4],
  ])('a function with a library name: %s', (source, expected) => {
    const result = compileEpsil(source, { inputs });
    if (result.kind !== 'compiled') throw Error(result.message);
    expect(result.program.link().run({ offset: 3 })).toBe(expected);
  });

  test('complementary error function for normal tails', () => {
    const result = compileEpsil('N(erfc(offset / sqrt(2)) / 2)', { inputs });
    if (result.kind !== 'compiled') throw Error(result.message);
    const entry = result.program.link();
    expect(entry.run({ offset: 1 })).toBeCloseTo(0.158655253931457, 12);
    expect(entry.run({ offset: -1 })).toBeCloseTo(0.841344746068543, 12);
  });

  test.each([false, true])('Newton iteration and call compile together (structured %s)', (structured) => {
    const file = readFileSync(
      join(__dirname, 'applications/orbital-mechanics.epsil'),
      'utf8'
    );
    const definition = file.match(/^function keplerE\([^]*?^}/m)?.[0];
    if (!definition) throw Error('Expected the keplerE definition');
    const source = definition + '\nkeplerE(angle,ecc)';
    const inputs = { angle: 'real', ecc: 'real' } as const;
    const result = structured
      ? compileEpsil(source, { inputs, structured: true })
      : compileEpsil(source, { inputs });
    if (result.kind !== 'compiled') throw Error(result.message);
    expect(result.program.services).toEqual([]);
    expect(result.program.code).toContain('Math.sin(');
    expect(result.program.code).toContain('Math.cos(');
    const entry = result.program.link();
    expect(entry.run({ angle: Math.PI / 6, ecc: 0.1 })).toBeCloseTo(
      0.5782551344400951,
      13
    );
    expect(entry.run({ angle: 1, ecc: 0 })).toBe(1);
  });

  test('a symbolic service sees the updated scalar after a loop', () => {
    const result = compileEpsil(
      'let a = offset\nfor i in 1..3 { a = a + i }\nsimplify(a*x)',
      { inputs }
    );
    if (result.kind !== 'compiled') throw Error(result.message);
    const symbolic = createProgramRuntime(new ComputeEngine());
    const value = result.program.link({ symbolic }).run({ offset: 3 });
    if (!symbolic.owns(value)) throw Error('Expected a symbolic result');
    expect(symbolic.unwrap(value).json).toEqual(['Multiply', 9, 'x']);
  });

  test.each([
    'if false { tan(offset) } else { 1 }',
    'det([[offset,2],[1,4],[1,3]])',
    'identityMatrix(3)',
    'sort([offset,2])',
    'count([offset,2],2)',
    'sum([1,...tan(offset)])',
    'sum(filter([offset,1], x => tan(x) > 0))',
    'let xs = [offset,1]\nmax(...xs)',
    'sort([offset,2], x => print(x))[1]',
    'sort([offset,2], x => y => y)[1]',
    'let f = x => x + 1\n1',
    'f(x) = tan(x)\n1',
    'sum([tan(i) for i in 1..3])',
    '[i for i in 1..3]',
    'let a = arrayFrom([1,2], "integer")\na[1]',
    'listFrom(setFrom([offset,1]))[1]',
    '(offset, 1)',
    'N(offset, 50)',
    'function f(t) -> real { [t,t] }\nf(offset)\n1',
    'let a = [offset, 1]\nsimplify(a*x)',
  ])('decline unsupported operations or representations: %s', (source) => {
    expect(compileEpsil(source, { inputs }).kind).toBe('declined');
  });

  test.each([
    'sin("a")\n1',
    'if false { sin("a") } else { 1 }',
    'length(filter([1,2], x => x + 1))\n1',
  ])(
    'detect a static error even when its value is unused: %s',
    (source) => {
      expect(compileEpsil(source).kind).toBe('invalid');
    }
  );

  test.each([
    '1/3',
    '[1,2][1]',
    'if true { 1 } else { 2 }',
    'max(1, 2)',
    'sum([1,2])',
    '2^3',
    'det([[1,2],[3,4]])',
    'identityMatrix(2)[1][1]',
    'sum([1,...[2,3]])',
    'length(filter([1,2], x => x > 1))',
    'sort([2,1])[1]',
    'sort([2,1], (a,b) => a < b)[1]',
    'let xs = [1,2]\nxs[1] = 2\nxs[1]',
    'function one(x) -> integer { 1 }\none(2)',
    'sum([i for i in 1..3])',
    'f(x) = x + 1\nf(2)',
  ])(
    'preserve the cell admission policy: %s',
    (source) => {
      expect(compileCell(source, new ProgramFrame()).kind).toBe('declined');
    }
  );
});

test('loop polls belong to the current statement even after a nested run throws', () => {
  const loop = 'for i in 1..4096 { a = a + i }';
  const source = 'let a = 0\n' + loop + '\nprint(a)\na';
  const result = compileEpsil(source, { checkpoints: true });
  if (result.kind !== 'compiled') throw Error(result.message);
  const print = jest.fn();
  let innerVisits = 0;
  const inner = result.program.link({
    print,
    check(start, end) {
      if (source.slice(start, end) === loop && ++innerVisits === 2)
        throw Error('inner');
    },
  });
  const seen: string[] = [];
  const outer = result.program.link({
    print,
    check(start, end) {
      seen.push(source.slice(start, end));
      if (seen.length === 3) expect(() => inner.run()).toThrow('inner');
      if (seen.length === 4) throw Error('outer');
    },
  });
  expect(() => outer.run()).toThrow('outer');
  expect(seen).toEqual(['let a = 0', loop, loop, loop]);
  expect(print).not.toHaveBeenCalled();
  expect(result.program.link({ print, check() {} }).run()).toBe(8390656);
  expect(print.mock.calls).toEqual([[8390656]]);
});

describe('Expression definitions from the application corpus', () => {
  function definitions(file: string, ...starts: string[]) {
    const source = readFileSync(
      join(__dirname, 'applications', file + '.epsil'),
      'utf8'
    ).split('\n');
    return starts.map((prefix) => {
      const start = source.findIndex((s) => s.startsWith(prefix));
      if (start < 0) throw Error('Missing definition ' + prefix);
      if (!prefix.startsWith('function ')) return source[start];
      const end = source.indexOf('}', start);
      if (end < 0) throw Error('Unterminated definition ' + prefix);
      return source.slice(start, end + 1).join('\n');
    }).join('\n');
  }

  test.each([
    ['statistics', ['avg('], 'avg([offset,2])'],
    ['statistics', ['function percentile('], 'percentile([offset,2,4,7],25)'],
    ['statistics', ['function percentile('], 'percentile([offset,2,4,7],100)'],
    ['statistics', ['function medianOf('], 'medianOf([offset,1,4])'],
    ['statistics', ['function medianOf('], 'medianOf([offset,1,4,7])'],
    [
      'computational-geometry',
      ['type alias P =', 'cross2(', 'dist2(', 'orient(', 'function inCircle('],
      'inCircle((0,0),(2,0),(0,2),(offset,1))',
    ],
    ['linear-algebra', ['column('], 'sum(column([[offset,2],[3,4]],1))'],
    ['linear-algebra', ['outer('], 'sum(flatten(outer([offset,1],[2,3])))'],
    ['linear-algebra', ['frobenius('], 'frobenius([[offset,0],[0,0]])'],
    [
      'computational-geometry',
      ['type alias P =', 'cross2(', 'orient('],
      'orient((0,0),(1,0),(1,offset))',
    ],
    ['linear-algebra', ['norm1('], 'norm1([[offset,2],[3,4]])'],
    ['linear-algebra', ['maxDiff('], 'maxDiff([[offset,1]],[[1,3]])'],
    ['computational-geometry', ['type alias P =', 'dist2('], 'dist2((offset,1),(1,3))'],
  ] as const)('%s runs without a host', (file, starts, call) => {
    const source = definitions(file, ...starts) + '\n' + call;
    const result = compileEpsil(source, { inputs });
    if (result.kind !== 'compiled') throw Error(result.message);
    expect(result.program.services).toEqual([]);
    const entry = result.program.link();
    for (const offset of [2, -5]) {
      const ce = new ComputeEngine({ precision: 'machine' });
      ce.jit = 'off';
      const reference = executeEpsil(ce, 'let offset = ' + offset + '\n' + source, {
        mode: 'interpret',
      });
      expect(reference.diagnostics).toEqual([]);
      expect(entry.run({ offset })).toBe(reference.value?.re);
    }
  });

  test('spread concatenates the two FFT halves in order on real inputs', () => {
    const halves = definitions('signal-processing', '    [...(evens +');
    const result = compileEpsil(
      `let evens = [offset,4]
let twiddled = [1,2]
let z = ${halves}
z[1] + 10*z[2] + 100*z[3] + 1000*z[4]`,
      { inputs }
    );
    if (result.kind !== 'compiled') throw Error(result.message);
    const entry = result.program.link();
    expect(entry.run({ offset: 2 })).toBe(2163);
    expect(entry.run({ offset: -5 })).toBe(1456);
  });

  test('the LU singularity filter captures the current matrix', () => {
    const result = compileEpsil(
      `let f = {U: [[1,2],[3,offset]]}
let n = 2
${definitions('linear-algebra', '  let zero = filter(')}
if length(zero) > 0 { first(zero) } else { 0 }`,
      { inputs }
    );
    if (result.kind !== 'compiled') throw Error(result.message);
    const entry = result.program.link();
    expect(entry.run({ offset: 0 })).toBe(2);
    expect(entry.run({ offset: 2 })).toBe(0);
  });

  test('Bareiss selects a pivot and exchanges rows only when needed', () => {
    const source = definitions('linear-algebra', 'rows(', 'function bareiss(');
    const result = compileEpsil(source + '\nbareiss([[offset,1],[1,3]])', {
      inputs,
    });
    if (result.kind !== 'compiled') throw Error(result.message);
    expect(result.program.services).toEqual([]);
    const entry = result.program.link();
    for (const offset of [0, 3, -6, 0])
      expect(entry.run({ offset })).toBe(3 * offset - 1);
  });

  test('run-length encoding appends numeric pairs inside a loop', () => {
    // Use plain integer pairs for the application's named tuple with an
    // arbitrary symbol payload.
    const result = compileEpsil(`let xs = [1,2,2,3]
let runs: list<tuple<integer,integer>> = []
let i = 1
while i <= length(xs) {
  let j = i
  while j < length(xs) and xs[j+1] == xs[i] { j += 1 }
  runs = [...runs, (j-i+1,xs[i])]
  i = j+1
}
100*length(runs) + 10*runs[2][1] + runs[3][2]`);
    if (result.kind !== 'compiled') throw Error(result.message);
    expect(result.program.link().run()).toBe(323);
  });

  test('a procedure consumes a scalar reduction of the frequency table', () => {
    const source = `let total = 0
function collect(t) scope { total = total + t }
${definitions('compression-codecs', 'function frequencies(')}
function maxCount() { max([pair[2] for pair in frequencies([2,1,2])]) }
collect(maxCount())
total`;
    const result = compileEpsil(source);
    if (result.kind !== 'compiled') throw Error(result.message);
    expect(result.program.link().run()).toBe(2);
  });

  test('a central moment raises each centered sample to the given power', () => {
    const source = definitions('statistics', 'avg(', 'moment(') +
      '\nmoment([1,offset,4],3)';
    const result = compileEpsil(source, { inputs });
    if (result.kind !== 'compiled') throw Error(result.message);
    const entry = result.program.link();
    expect(entry.run({ offset: 2 })).toBeCloseTo(20 / 27, 13);
    expect(entry.run({ offset: -5 })).toBe(-20);
  });

  test('nested comprehensions bind the rows of both matrix operands', () => {
    const definition = definitions('linear-algebra', 'function matmul(');
    const source = definition + '\nmatmul([[offset,2],[3,4]],[[1,2],[3,4]])[1][2]';
    const result = compileEpsil(source, { inputs });
    if (result.kind !== 'compiled') throw Error(result.message);
    const entry = result.program.link();
    expect(entry.run({ offset: 2 })).toBe(12);
    expect(entry.run({ offset: -5 })).toBe(-2);
  });

  test('a procedure calls a numerical wrapper over the sample mean', () => {
    const source = `let total = 0
function collect(x) scope { total = total + x }
${definitions('statistics', 'avg(')}
function sample(x: real) -> real { avg([x,2]) }
collect(sample(offset))
total`;
    const result = compileEpsil(source, { inputs });
    if (result.kind !== 'compiled') throw Error(result.message);
    const entry = result.program.link();
    expect(entry.run({ offset: 2 })).toBe(2);
    expect(entry.run({ offset: -5 })).toBe(-1.5);
  });

  test('N still requires a known element type for a list', () => {
    const source = definitions('signal-processing', 'maxDiff(') +
      '\nmaxDiff([offset,1],[1,3])';
    expect(compileEpsil(source, { inputs }).kind).toBe('declined');
  });
});

test('the LU initializer follows the input dimension on each invocation', () => {
  const source = `let n = length([x for x in [offset,1,2] if x > 0])
let L = N(identityMatrix(n)) * 0
let I = L + identityMatrix(n)
sum(flatten(I)) + I[n][n] - I[1][n]`;
  const result = compileEpsil(source, { inputs });
  if (result.kind !== 'compiled') throw Error(result.message);
  const entry = result.program.link();
  expect(entry.run({ offset: 3 })).toBe(4);
  expect(entry.run({ offset: -6 })).toBe(3);
});

test('a discarded integer return still requires an integer result', () => {
  const source = 'function f(x) -> integer { x }\nf(offset)\n1';
  const result = compileEpsil(source, { inputs });
  if (result.kind !== 'declined') throw Error('Expected a decline');
  expect(source.slice(...result.range)).toBe('x');
  expect(result.message).toContain('integer');
});
