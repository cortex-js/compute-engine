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

  test('Newton iteration and call compile together without host services', () => {
    const file = readFileSync(
      join(__dirname, 'applications/orbital-mechanics.epsil'),
      'utf8'
    );
    const definition = file.match(/^function keplerE\([^]*?^}/m)?.[0];
    if (!definition) throw Error('Expected the keplerE definition');
    const result = compileEpsil(definition + '\nkeplerE(angle,ecc)', {
      inputs: { angle: 'real', ecc: 'real' },
    });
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
    'f(x) = tan(x)\n1',
    'sum([tan(i) for i in 1..3])',
    'function Power(x,y) { x + y }\noffset^2',
    '[i for i in 1..3]',
    'function Max(x) { x }\nMax(offset)',
    'let a = arrayFrom([1,2], "integer")\na[1]',
    'listFrom(setFrom([offset,1]))[1]',
    '(offset, 1)',
    'N(offset, 50)',
    'function Sin(t) { t + 1 }\nsin(offset)',
    'function f(t) -> real { [t,t] }\nf(offset)\n1',
    'let a = [offset, 1]\nsimplify(a*x)',
  ])('decline unsupported operations or representations: %s', (source) => {
    expect(compileEpsil(source, { inputs }).kind).toBe('declined');
  });

  test.each(['sin("a")\n1', 'if false { sin("a") } else { 1 }'])(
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
  function lines(file: string, ...starts: string[]) {
    const source = readFileSync(
      join(__dirname, 'applications', file + '.epsil'),
      'utf8'
    ).split('\n');
    return starts.map((prefix) => {
      const line = source.find((s) => s.startsWith(prefix));
      if (!line) throw Error('Missing definition ' + prefix);
      return line;
    }).join('\n');
  }

  test.each([
    ['statistics', ['avg('], 'avg([offset,2])'],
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
    const source = lines(file, ...starts) + '\n' + call;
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

  test('a central moment raises each centered sample to the given power', () => {
    const source = lines('statistics', 'avg(', 'moment(') +
      '\nmoment([1,offset,4],3)';
    const result = compileEpsil(source, { inputs });
    if (result.kind !== 'compiled') throw Error(result.message);
    const entry = result.program.link();
    expect(entry.run({ offset: 2 })).toBeCloseTo(20 / 27, 13);
    expect(entry.run({ offset: -5 })).toBe(-20);
  });

  test('nested comprehensions bind the rows of both matrix operands', () => {
    const file = readFileSync(
      join(__dirname, 'applications/linear-algebra.epsil'),
      'utf8'
    );
    const definition = file.match(/^function matmul\([^]*?^}/m)?.[0];
    if (!definition) throw Error('Expected the matmul definition');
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
${lines('statistics', 'avg(')}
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
    const source = lines('signal-processing', 'maxDiff(') +
      '\nmaxDiff([offset,1],[1,3])';
    expect(compileEpsil(source, { inputs }).kind).toBe('declined');
  });
});
