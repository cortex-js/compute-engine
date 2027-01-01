import { ComputeEngine } from '../../src/compute-engine.js';
import { compileHostProgram } from '../../src/epsil/host-program.js';
import {
  compileEpsil,
  compileHostProgram as prepareHost,
} from '../../src/epsil/compile-program.js';
import { closedScalarCode } from '../../src/epsil/machine-math.js';

function twice(source: string, expected: unknown) {
  const unit = compileEpsil(source, { structured: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const entry = unit.program.link();
  expect(entry.run()).toEqual(expected);
  expect(entry.run()).toEqual(expected);
}

test('a prepared scalar expression can only read its own slots', () => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.declare('u', 'real');
  ce.declare('v', 'real');
  const vars = { u: 'input0', v: 'input1' };
  const expr = ce.box(['Add', 'u', 'v']);
  expect(closedScalarCode(expr, vars, ['u'])).toBeUndefined();
  expect(closedScalarCode(expr, vars)).toBeDefined();
});

test('a solver and a rule each read a mutable scalar at their call', () => {
  twice(
    `let t=4
function solveForT() {findRoot(x^2-t,[(x,1)]).parameters.x}
let a=solveForT()
t=9
[a,solveForT()]`,
    [expect.closeTo(2, 7), expect.closeTo(3, 7)]
  );
  twice('let t=4\nlet a=replaceAll(evaluate(x^2),Rule(x,t))\nt=9\na', 16);
  twice('let t=4\nlet a=replaceAll(evaluate(x^2),Rule(x,t))\nt=9\n[a,replaceAll(evaluate(x^2),Rule(x,t))]', [16,81]);
});

test.each([
  'let t=[4,9]\nfindRoot(x^2-t,[(x,1)])',
  'let t=(4,9)\nfindRoot(x^2-t,[(x,1)])',
  'let t=[[4,9]]\nfindRoot(x^2-t,[(x,1)])',
  'function f(t:list<real>){findRoot(x^2-t,[(x,1)])}\nf([4,9])',
  'function f(){let t=[4,9]\nfindRoot(x^2-t,[(x,1)])}\nf()',
  'function f(){let a=[4,9]\nlet t=a\nfindRoot(x^2-t,[(x,1)])}\nf()',
  'let t=[4,9]\nfindFit([1,3,5],m*x+t,[m],[x])',
])('decline a known collection capture before any output in %s', (body) => {
  const source = 'print(1)\n' + body;
  const result = compileEpsil(source, { structured: true });
  expect(result).toMatchObject({
    kind: 'declined',
    message: 'Expected a scalar solver capture.',
  });
  if (result.kind === 'declined')
    expect(source.slice(...result.range)).toBe('t');
});

test('scalar storage and broadcasting remain distinct', () => {
  twice('function f(x){x*x+1}\nf([1,2])', [2, 5]);
  twice('function f(x:real){x*x+1}\nf(0)', 1);
  twice('let t=0\nreplaceAll(evaluate(x^2),Rule(x,t))', 0);
});

test('a dynamic solver capture fails once at the call after prior output', () => {
  const unit = compileEpsil(
    'function f(t){findRoot(x^2-t,[(x,1)])}\nprint(1)\nf([4,9])',
    { structured: true }
  );
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const log = jest.fn();
  const entry = unit.program.link({ log });
  expect(() => entry.run()).toThrow('Expected finite solver inputs.');
  expect(log.mock.calls).toEqual([['1']]);
});

test.each([
  'findRoot(x^2-4,[(x,1)]).parameters.x',
  'findFit([1,3,5],m*x,[m],[x]).parameters.m',
])('host profiles decline standalone solver calls in %s', (source) => {
  expect(compileEpsil(source, { structured: true }).kind).toBe('compiled');
  expect(compileHostProgram(source).kind).toBe('declined');
  for (const policy of ['script', 'prelude'] as const)
    expect(prepareHost(source, { policy }).kind).toBe('declined');
});
