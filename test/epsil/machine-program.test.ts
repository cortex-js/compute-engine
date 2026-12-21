import { machineRuntime } from '../../src/epsil/machine-runtime.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

function prepare(source: string) {
  const result = compileEpsil(source, {structured:true, inputs:{offset:'real'}});
  if (result.kind !== 'compiled') throw Error(result.message);
  return result.program;
}

describe('Structured Epsil entry', () => {
  test('a closure reads its own activation and a procedure writes the enclosing count', () => {
    const program = prepare(`
type alias Amount = real
let total: Amount = 0
function scale(x) { y => x * y }
function record(n: real) scope console {
  total = total + n
  print("now {total}")
}
let f = scale(offset)
for t in [1,2] { record(f(t)) }
total`);
    expect(program.services).toEqual(['log']);
    expect(program.code).not.toContain('Amount');
    expect(()=>program.link()).toThrow();
    const lines: string[] = [];
    const linked = program.link({log:s=>lines.push(s)});
    expect(linked.run({offset:3})).toBe(9);
    expect(linked.run({offset:-1})).toBe(-3);
    expect(lines).toEqual(['now 3','now 9','now -1','now -3']);
  });

  test('an exception in a linked service stops execution without replay', () => {
    const program = prepare('print(offset)\nprint(offset*2)\n1');
    const log = jest.fn(()=>{throw Error('cancel');});
    const linked = program.link({log});
    expect(()=>linked.run({offset:1})).toThrow('cancel');
    expect(log).toHaveBeenCalledTimes(1);
  });

  test('numeric equality remains the strict comparison of machine numbers',()=>{
    expect(prepare('if offset + 0.2 == 0.3 {1} else {0}').link().run({offset:0.1})).toBe(0);
  });

  test('persistent lists and mutable object fields across nested calls',()=>{
    const program = prepare(`
type Counter = object{calls: integer}
function bump(c: Counter) { c.calls = c.calls+1 }
let c=Counter(calls:0)
let xs=[offset,3]
let ys=xs
for i in 1..2 { bump(c)
 xs[i] = xs[i]+c.calls }
sum(ys)+sum(xs)`);
    expect(program.link().run({offset:2})).toBe(13);
  });

  test('an unsupported operation in a dead branch still prevents entry',()=>{
    expect(compileEpsil('if false { simplify(x) } else { 1 }',{structured:true}).kind).toBe('declined');
  });
});

describe('Machine entry boundaries', () => {
  test.each([
    ['isMissing(nothing)', false],
    ['NaN ?? 3', 3],
    ['(nothing ?? 3) == nothing', true],
    ['indexOf([1,NaN],NaN)', 2],
    ['containsSequence([1,2,3],[2,3])', true],
    ['count([1,2])', 2],
    ['let t=1\nif true { let t=t*2\n t } else { 0 }', 2],
    ['function Print(t) { t+1 }\nPrint(1)', 2],
  ])('%s', (source, expected) => {
    expect(prepare(String(source)).link().run({ offset: 0 })).toBe(expected);
  });

  test('rejects missing inputs before effects and discards the log result', () => {
    const log = jest.fn(() => 123);
    const program = prepare('print(offset)');
    expect(() => program.link({ log, check: jest.fn() })).toThrow();
    const entry = program.link({ log });
    expect(() => entry.run({})).toThrow('Missing program input');
    expect(log).not.toHaveBeenCalled();
    expect(entry.run({ offset: 1 })).toBeNull();
  });

  test('declines parameter annotations that require implicit broadcasting', () => {
    const source = 'function positive(x: broadcastable<real>) { x > 0 }\npositive([1,-1])';
    expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
  });
});

test('machine dictionary keys and decimal rounding', () => {
  const runtime = machineRuntime();
  expect(runtime.Counts(['__proto__', 'a', '__proto__'])['__proto__']).toBe(2);
  expect(runtime.DecimalString(1.005, 2)).toBe('1.01');
  expect(runtime.DecimalString(-0.0004, 3)).toBe('0.000');
});

test('a failing log identifies the active site after a skipped print', () => {
  const source = 'if false {print(0)}\nprint(1)\nprint(2)';
  const cause = Error('stop');
  const log = jest.fn(() => { throw cause; });
  const entry = prepare(source).link({ log });
  expect(() => entry.run({ offset: 1 })).toThrow(
    expect.objectContaining({ cause, range: [source.indexOf('print(1)'), source.lastIndexOf('\n')] })
  );
  expect(log.mock.calls).toEqual([['1']]);
});
