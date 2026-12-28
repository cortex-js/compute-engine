import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil.js';

function run(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return value.toString();
}

describe('SetFrom of one collection constructor', () => {
  test.each([
    ['Repeat', 7, 7],
    ['Zeros', 0, 0],
    ['Ones', 1, 1],
  ] as const)('%s needs no list of copies', (name, value, expected) => {
    const ce = new ComputeEngine();
    const lists = jest.spyOn(ce, '_list');
    const nodes = jest.spyOn(ce, '_fn');
    for (const n of [0, -2, 3, 1000000]) {
      const source = name === 'Repeat' ? [name, value, n] : [name, n];
      const result = ce.expr(['SetFrom', source as never]).evaluate();
      expect(result.json).toEqual(n > 0 ? ['Set', expected] : ['Set']);
    }
    expect(lists).not.toHaveBeenCalled();
    expect(nodes.mock.calls.filter(([head]) => head === 'List')).toEqual([]);
  });

  test('list values are evaluated before deduplication and canonical ordering', () => {
    expect(
      run(`let calls = 0
function next() scope { calls = calls + 1; calls }
let s = setFrom([next(), 3, next(), 1])
(listFrom(s), calls)`)
    ).toBe('([1,2,3], 2)');
  });

  test('counts run once and an impure cell runs once per copy', () => {
    expect(
      run(`let calls = 0
function next() scope { calls = calls + 1; calls }
let a = setFrom(repeat(7, next()))
let b = setFrom(zeros(next()))
let c = setFrom(repeat(next(), 3))
let d = setFrom(repeat(next(), 0))
[calls, length(a), length(b), length(c), length(d)]`)
    ).toBe('[5,1,1,3,0]');
  });

  test('a user Repeat keeps its definition', () => {
    expect(
      run(`function Repeat(v, n) { [v, n] }
listFrom(setFrom(Repeat(7, 2)))`)
    ).toBe('[2,7]');
  });

  test('a long repeated tuple contributes one tuple, not its fields', () => {
    const ce = new ComputeEngine();
    const n = ce.maxCollectionSize + 1;
    ce.assign('r', ce.expr(['Repeat', ['Tuple', 4, 5], n]).evaluate());
    expect(ce.expr(['SetFrom', 'r']).evaluate().json).toEqual([
      'Set',
      ['Tuple', 4, 5],
    ]);
  });

  test('the numeric mode reaches the repeated value', () => {
    const ce = new ComputeEngine();
    const call = ce.expr(['SetFrom', ['Repeat', ['Rational', 1, 2], 3]]);
    expect(call.evaluate().json).toEqual(['Set', ['Rational', 1, 2]]);
    expect(call.N().json).toEqual(['Set', 0.5]);
  });

  test('infinite, symbolic and unsafe positive counts stay unresolved', () => {
    const ce = new ComputeEngine();
    for (const op of [
      ['Repeat', 0],
      ['Repeat', 0, 'n'],
      ['Zeros', 'n'],
      ['Repeat', 1, { num: '123456789012345678901' }],
    ]) {
      const call = ce.expr(['SetFrom', op as never]);
      expect(call.evaluate().json).toEqual(call.json);
    }
    for (const head of ['Repeat', 'Zeros', 'Ones']) {
      const n = { num: '-123456789012345678901' };
      const source = head === 'Repeat' ? [head, 1, n] : [head, n];
      expect(ce.expr(['SetFrom', source as never]).evaluate().json).toEqual([
        'Set',
      ]);
    }
  });

  test('restrictions and absent cells keep their collection behavior', () => {
    const ce = new ComputeEngine();
    expect(
      ce.expr(['SetFrom', ['Repeat', ['If', 'p', 1], 3]]).evaluate().json
    ).toEqual(['Which', 'p', ['Set', 1], 'True', ['Set', 'NaN']]);
    // The cells are absent when the condition is false, not the list.
    const restricted = ce.expr(['SetFrom', ['Repeat', ['If', 'p', 1], 3]]);
    const held = restricted.evaluate();
    ce.assign('p', ce.False);
    expect(held.evaluate().json).toEqual(['Set', 'NaN']);
    expect(restricted.evaluate().json).toEqual(['Set', 'NaN']);
    for (const v of ['Missing', 'Nothing'])
      expect(ce.expr(['SetFrom', ['Repeat', v, 2]]).evaluate().json).toEqual([
        'Set',
        v,
      ]);
    expect(ce.expr(['SetFrom', ['Zeros', 'Missing']]).evaluate().json).toBe(
      'Missing'
    );
  });

  test('a bad count still reports the source and the caller', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'any');
    ce.assign('n', 1.5);
    const result = ce.expr(['SetFrom', ['Repeat', 0, 'n']]).evaluate();
    expect(result.operator).toBe('Error');
    expect((result.json as any).at(-1)).toEqual([
      'ErrorTrace',
      ['ErrorFrame', "'Repeat'", 2],
      ['ErrorFrame', "'SetFrom'", 1],
    ]);
  });

  test('an async-only count is awaited', async () => {
    const ce = new ComputeEngine();
    ce.declare('Slow', {
      signature: '(integer) -> integer',
      evaluateAsync: async ([n]) => n,
    });
    const call = ce.expr(['SetFrom', ['Repeat', 4, ['Slow', 3]]]);
    expect((await call.evaluateAsync()).json).toEqual(['Set', 4]);
  });
});
