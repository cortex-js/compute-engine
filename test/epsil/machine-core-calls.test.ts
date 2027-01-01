import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Complex } from 'complex.js';
import {
  ComputeEngine,
  executeEpsil,
  compileHostProgram as publicHost,
} from '../../src/epsil.js';
import {
  compileEpsil,
  compileHostProgram,
} from '../../src/epsil/compile-program.js';
import {
  coreMonicSolve,
  coreNSolve,
} from '../../src/epsil/machine-core-calls.js';

function program(source: string, inputs: Record<string, 'real'> = {}) {
  const result = compileEpsil(source, { structured: true, inputs });
  if (result.kind !== 'compiled') throw Error(result.message);
  return result.program;
}
function reference(source: string) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const result = executeEpsil(ce, source, { mode: 'interpret' });
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return result.value;
}
function line(file: string, prefix: string) {
  const source = readFileSync(
    join(__dirname, 'applications', file + '.epsil'),
    'utf8'
  );
  const value = source.split('\n').find((x) => x.trim().startsWith(prefix));
  if (!value) throw Error(prefix);
  return value.trim();
}
const stationary =
  line('optimization', 'quartic(x) =') +
  '\n' +
  line('optimization', 'check("stationary point')
    .split('", ')[1]
    .split(', [')[0];
const cubic = line('optimization', 'N(solve(2 * w').slice(0, -1);
const quintic = line('polynomial-algebra', 'let libraryReal').split(' = ')[1];

test.each([
  [stationary, [0, 2.25]],
  [cubic, 1.1653730430624147],
  [quintic, [-1.518512152784912, 0.5084994846573329, 1.2435963905735432]],
  ['solve(x^2==x^2+1,x)', []],
  ['nSolve(x^2==x,x)', [1, 0]],
  ['f(t)=t^2-4*t\nsolve(D(f,x)==0,x)', [2]],
  ['f(t)=t^2-4*t\nsolve(D(f(x),x)==0,x)', [2]],
  ['nSolve(x^2==evaluate(4),x)', [2, -2]],
  ['[sum(integerDigits(100!)),continuedFraction(pi,5)[5]]', [648, 292]],
  ['N(goldenRatio)', 1.618033988749895],
  ['im([1,i])', [0, 1]],
] as const)('prepares %s once through Core', (source, expected) => {
  const ref = reference(source).N();
  expect(ref.operator === 'List' ? ref.ops!.map((v) => v.re) : ref.re).toEqual(
    expected
  );
  const unit = program(source);
  expect(unit.services).toEqual([]);
  const solve = jest.fn(coreNSolve);
  const entry = unit.link({ nSolve: solve });
  const box = jest.spyOn(ComputeEngine.prototype, 'box');
  try {
    expect(entry.run()).toEqual(expected);
    expect(entry.run()).toEqual(expected);
    expect(solve).not.toHaveBeenCalled();
    expect(box).not.toHaveBeenCalled();
  } finally {
    box.mockRestore();
  }
});

test.each([
  'let a=replaceAll(evaluate(y+1),Rule(y,3))',
  'let r=Rule(y,3)\nlet a=replaceAll(evaluate(y+1),r)',
])('prepares independent numerical roots alongside %s', (prefix) => {
  const source = prefix + '\n[a,nSolve(x^2==4,x),nSolve(x^2+1==0,x)]';
  expect(reference(source).toString()).toBe('[4,[2,-2],[i,-i]]');
  const unit = program(source);
  expect(unit.services).toEqual([]);
  const entry = unit.link();
  const expected = [4, [2, -2], [new Complex(0, 1), new Complex(0, -1)]];
  expect(entry.run()).toEqual(expected);
  expect(entry.run()).toEqual(expected);
});

test.each(['', 'let h=Hold(y)\n'])(
  'the solver cannot fold away a runtime assumption after %s',
  (prefix) => {
    const source = prefix + 'assume(x>0)\nnSolve(x^2==4,x)';
    expect(reference(source).toString()).toBe('[2]');
    expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
  }
);

test('unrestricted roots preserve order and complex values without sharing storage', () => {
  const raw = quintic.split('[im(')[0];
  const expected = reference(raw).ops!.map((v) => [v.re, v.im]);
  expect(expected).toHaveLength(5);
  const run = program(raw).link().run;
  const roots = run() as (number | Complex)[];
  expect(
    roots.map((x) => (typeof x === 'number' ? [x, 0] : [x.re, x.im]))
  ).toEqual(expected);
  const z = roots[3] as Complex;
  z.im = 0;
  roots.length = 0;
  const replay = run() as Complex[];
  expect(replay).toHaveLength(5);
  expect(replay[3].im).toBe(expected[3][1]);
});

const dynamic = 'nSolve(x^2==a,x)';
test.each([dynamic, 'nSolve(x^2==evaluate(a),x)'])(
  'reads the current coefficient once at each reached site in %s',
  (equation) => {
    const source = 'function roots(a){' + equation + '}\n[roots(4),roots(9)]';
    expect(reference(source).toString()).toBe('[[2,-2],[3,-3]]');
    const unit = program(source);
    expect(unit.services).toEqual(['nSolve']);
    const solve = jest.fn(coreNSolve);
    const entry = unit.link({ nSolve: solve });
    expect(solve).not.toHaveBeenCalled();
    expect(entry.run()).toEqual([
      [2, -2],
      [3, -3],
    ]);
    expect(entry.run()).toEqual([
      [2, -2],
      [3, -3],
    ]);
    expect(solve.mock.calls).toEqual([
      [2, 4],
      [2, 9],
      [2, 4],
      [2, 9],
    ]);
  }
);

test('changing the input reuses the artifact and skipped branches do no work', () => {
  const unit = program('if a==1 {[]} else {' + dynamic + '}', { a: 'real' });
  const solve = jest.fn(coreNSolve);
  const entry = unit.link({ nSolve: solve });
  expect(entry.run({ a: 1 })).toEqual([]);
  expect(solve).not.toHaveBeenCalled();
  expect(entry.run({ a: 0 })).toEqual([0]);
  expect(entry.run({ a: -4 })).toEqual([new Complex(0, 2), new Complex(0, -2)]);
  expect(entry.run({ a: 4 })).toEqual([2, -2]);
  expect(solve).toHaveBeenCalledTimes(3);
});

test('link failure precedes effects and service failure preserves one prefix and the site', () => {
  const source = 'print(1)\n' + dynamic;
  const unit = program(source, { a: 'real' });
  const log = jest.fn();
  expect(() => unit.link({ log })).toThrow(/nSolve/);
  expect(log).not.toHaveBeenCalled();
  const cause = Error('failed');
  const nSolve = jest.fn(() => {
    throw cause;
  });
  const entry = unit.link({ log, nSolve });
  expect(() => entry.run({ a: 4 })).toThrow(
    expect.objectContaining({
      cause,
      range: [source.indexOf(dynamic), source.length],
    })
  );
  expect(nSolve).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledTimes(1);
  expect(unit.link({ log, nSolve: coreNSolve }).run({ a: 9 })).toEqual([3, -3]);
});

test.each([
  'nSolve(sin(x)==x,x)',
  'nSolve(i^2+1==0,i)',
  'do {let u:real=1\nnSolve(u^2+1==0,u)}',
  '[nSolve(u^2+1==0,u) for u in 1..2]',
  'function roots(x:real){nSolve(x^2+1==0,x)}\nroots(1)',
  'function roots(){let u: real = 1\nnSolve(u^2+1==0,u)}\nroots()',
  'nSolve(x^2+1==0,x ∈ realNumbers)',
  'let x=3\nnSolve(x^2+1==0,x)',
  'let a=2\nnSolve(x^3==a,x)',
  'let h=Hold(y)\nlet a=2\nnSolve(x^2==a,x)',
  'let h=Hold(y)\nlet a=2\nnSolve(x^2+a*x-1==0,x)',
  'nSolve(x^6==1,x)',
  'nSolve(x^3*x^3-x^3*x^3==1,x)',
  'let a=i\n' + dynamic,
  'function roots(a){' + dynamic + '+x}\nroots(4)',
  'function f(t) console {print(t)\nt^2}\nsolve(D(f(x),x)==0,x)',
  'function f(t) console {print(t)\nt^2}\nsolve(D(f,x)==0,x)',
  'f(t)=t^2\nsolve(D(f(y),x)==0,x)',
  'solve(D(f(x),x)==0,x)\nf(t)=t^2+u',
])('declines unproven equation before execution: %s', (source) => {
  expect(compileEpsil('print(1)\n' + source, { structured: true }).kind).toBe(
    'declined'
  );
});

test.each(['solve(x^2==4,x)[1]', 'nSolve(x^2==4,x)[1]'])(
  'keeps %s outside the host profiles',
  (source) => {
    expect(publicHost(source).kind).toBe('declined');
    for (const policy of ['script', 'prelude'] as const)
      expect(compileHostProgram('print(1)\n' + source, { policy }).kind).toBe(
        'declined'
      );
  }
);

test('imaginary projection preserves NaN in a mask', () => {
  const source = 'im([NaN,i])==0';
  expect(reference(source).toString()).toBe('[False,False]');
  expect(program(source).link().run()).toEqual([false, false]);
});

test('a malformed service result fails with an independent source range on each run', () => {
  const bad = Array<number>(2);
  const entry = program(dynamic, { a: 'real' }).link({ nSolve: () => bad });
  for (let i = 0; i < 2; i++) {
    try {
      entry.run({ a: 4 });
      throw Error('Expected a failure');
    } catch (error) {
      const range = (error as { range: number[] }).range;
      expect(range).toEqual([0, dynamic.length]);
      range[0] = 3;
    }
  }
});
test('copies numerical service results without invoking their methods', () => {
  const roots = [2, -2];
  roots.map = jest.fn(() => {
    throw Error('called map');
  });
  const entry = program(dynamic, { a: 'real' }).link({ nSolve: () => roots });
  const result = entry.run({ a: 4 }) as number[];
  expect(result).toEqual([2, -2]);
  result[0] = 10;
  expect(entry.run({ a: 4 })).toEqual([2, -2]);
});

test.each([
  ['integrate(exp(x),(x,0,1))', Math.E - 1],
  ['simplify(integrate(x*exp(-x),(x,0,2)))', 1 - 3 * Math.exp(-2)],
  ['integrate(sin(x),(x,0,pi))', 2],
  ['let a=integrate(x^2*sin(x),(x,0,pi))\nsimplify(a)', Math.PI ** 2 - 4],
  ['integrate(5*x^4-x^3+1,(x,-1,1))', 4],
  ['integrate(sqrt(1-x^2),(x,0,1))', Math.PI / 4],
  ['integrate(sin(x)^2,(x,0,pi))', Math.PI / 2],
  ['integrate(x+y,(x,0,1),(y,0,1))', 1],
  ['integrate(r,(r,0,1),(t,0,2pi))', Math.PI],
  ['f(x)=integrate(x^2,(x,0,1))+x\nf(5)', 5 + 1 / 3],
])('prepares a closed definite integral in %s', (source, expected) => {
  expect(reference(source).N().re).toBeCloseTo(expected, 13);
  const unit = program(source);
  expect(unit.services).toEqual([]);
  const entry = unit.link();
  const box = jest.spyOn(ComputeEngine.prototype, 'box');
  try {
    expect(entry.run()).toBeCloseTo(expected, 13);
    expect(entry.run()).toBeCloseTo(expected, 13);
    expect(box).not.toHaveBeenCalled();
  } finally {
    box.mockRestore();
  }
});

test.each([
  'integrate(exp(x),x)',
  'integrate(exp(sin(x)),(x,0,1))',
  'integrate(sqrt(-x),(x,0,1))',
  'integrate(x,(x,0,random()))',
  'integrate(random()*x,(x,0,1))',
  'integrate(x+y,(x,0,1),(y,0,x))',
  'let a=2\nintegrate(a*x,(x,0,1))',
  'sin(t)=t+1\nintegrate(sin(x),(x,0,1))',
])('declines an unproven integral in %s', (source) => {
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test('closed definite integrals stay outside host policies', () => {
  const source = 'integrate(exp(x),(x,0,1))';
  expect(publicHost(source).kind).toBe('declined');
  for (const policy of ['script', 'prelude'] as const)
    expect(compileHostProgram(source, { policy }).kind).toBe('declined');
});

test('the seven consecutive definite integral checks in symbolic calculus', () => {
  const source = readFileSync(
    join(__dirname, 'applications', 'symbolic-calculus.epsil'),
    'utf8'
  );
  const section =
    source.slice(
      source.indexOf('let passed'),
      source.indexOf('function checkNear')
    ) +
    source.slice(
      source.indexOf('check("definite x^2"'),
      source.indexOf('// Numerical cross-check')
    ) +
    '\n[called, passed, length(failures)]';
  expect(reference(section).toString()).toBe('[7,7,0]');
  const logs: string[] = [];
  const entry = program(section).link({ log: (line) => logs.push(line) });
  expect(entry.run()).toEqual([7, 7, 0]);
  expect(entry.run()).toEqual([7, 7, 0]);
  expect(logs).toEqual([]);
});

test('chemistry computes the acid concentration through the linked solver', () => {
  const source = readFileSync(
    join(__dirname, 'applications', 'chemistry.epsil'),
    'utf8'
  );
  const section =
    source.slice(
      source.indexOf('function weakAcidH'),
      source.indexOf('// Python: pH of')
    ) +
    '\n' +
    line('chemistry', 'pH(h) =') +
    '\npH(weakAcidH(1.8e-5, 0.1))';
  const expected = reference(section).N().re;
  expect(expected).toBeCloseTo(2.8752770615501357, 12);
  const unit = program(section);
  expect(unit.services).toEqual(['monicSolve']);
  const monicSolve = jest.fn(coreMonicSolve);
  const entry = unit.link({ monicSolve });
  expect(monicSolve).not.toHaveBeenCalled();
  expect(entry.run()).toBeCloseTo(expected, 12);
  expect(entry.run()).toBeCloseTo(expected, 12);
  expect(monicSolve.mock.calls).toEqual([
    ['Solve', [1.8e-5, -(1.8e-5 * 0.1)]],
    ['Solve', [1.8e-5, -(1.8e-5 * 0.1)]],
  ]);
});

test.each([
  'let v=3\nsolve(x-v,x)',
  'let v=3\nsolve(x-evaluate(v)==0,x)',
  'let a=2\nsolve(x^2+evaluate(a)*x+1==0,x)',
  'let a=9007199254740991\nlet b=9007199254740990\nsolve(x^2+2*x+(a-b)==0,x)',
  'let a=1\nnSolve(x^2-evaluate(a)*x+2==0,x)',
  'let b=6\nsolve(x^3-evaluate(b)*x^2+11*x-6==0,x)',
  'let a=2\nnSolve(x^4+0*x^3-5*x^2+0*x+evaluate(a)==0,x)',
  'let a=1\nnSolve(x^5+0*x^4+0*x^3+0*x^2-4*x+evaluate(a)==0,x)',
])('keeps Core root order and multiplicity in %s', (source) => {
  const roots = reference(source)
    .N()
    .ops!.map((x) => (x.im === 0 ? x.re : new Complex(x.re, x.im)));
  const unit = program(source);
  expect(unit.services).toEqual(['monicSolve']);
  const entry = unit.link({ monicSolve: coreMonicSolve });
  expect(entry.run()).toEqual(roots);
  expect(entry.run()).toEqual(roots);
});

const livePolynomial = 'nSolve(x^2+evaluate(a)*x-evaluate(b)==0,x)';
test('links both equation services and only invokes the chosen branch', () => {
  const source = 'if a==0 {' + dynamic + '} else {' + livePolynomial + '}';
  const unit = program(source, { a: 'real', b: 'real' });
  const nSolve = jest.fn(coreNSolve);
  const monicSolve = jest.fn(coreMonicSolve);
  expect(() => unit.link({ nSolve })).toThrow(/monicSolve/);
  expect(() => unit.link({ monicSolve })).toThrow(/nSolve/);
  const entry = unit.link({ nSolve, monicSolve });
  expect(entry.run({ a: 0, b: 2 })).toEqual([0]);
  expect(monicSolve).not.toHaveBeenCalled();
  expect(entry.run({ a: 1, b: 2 })).toEqual([1, -2]);
  expect(entry.run({ a: 3, b: -2 })).toEqual([-1, -2]);
  expect(nSolve).toHaveBeenCalledTimes(1);
  expect(monicSolve.mock.calls).toEqual([
    ['NSolve', [1, -2]],
    ['NSolve', [3, 2]],
  ]);
});

test('a polynomial provider fault preserves the prefix and the solver site', () => {
  const source = 'print(1)\n' + livePolynomial;
  const unit = program(source, { a: 'real', b: 'real' });
  const log = jest.fn();
  const monicSolve = jest.fn(() => [NaN]);
  const entry = unit.link({ log, monicSolve });
  expect(() => entry.run({ a: 1, b: 1 })).toThrow(
    expect.objectContaining({
      range: [source.indexOf(livePolynomial), source.length],
    })
  );
  expect(log).toHaveBeenCalledTimes(1);
  expect(monicSolve).toHaveBeenCalledTimes(1);
});

test.each([
  'solve(x^2+a*x-b==0,x)',
  'solve(x^2+a*x-evaluate(b)==0,x)',
  'solve(x^2+evaluate(a)*x-evaluate(b)==0,x)',
])('reads every live coefficient in %s', (source) => {
  expect(reference('let a=1\nlet b=2\n' + source).toString()).toBe('[1,-2]');
  const unit = program(source, { a: 'real', b: 'real' });
  const entry = unit.link({ monicSolve: coreMonicSolve });
  expect(entry.run({ a: 1, b: 2 })).toEqual([1, -2]);
  expect(entry.run({ a: 3, b: -2 })).toEqual([-1, -2]);
});

test.each([
  'solve(x^2+x*x-b==0,x)',
  'solve(x^2+evaluate(x)*x-evaluate(b)==0,x)',
  'solve(x^2+evaluate(random())*x-evaluate(b)==0,x)',
  'solve(evaluate(a)*x^2+x-evaluate(b)==0,x)',
  'solve(x^2+evaluate(a)*x-evaluate(b)==0,x ∈ realNumbers)',
  'solve(x^2+evaluate(a)*y-evaluate(b)==0,x)',
])('declines an unverified live polynomial in %s', (source) => {
  expect(
    compileEpsil(source, {
      structured: true,
      inputs: { a: 'real', b: 'real' },
    }).kind
  ).toBe('declined');
});

test.each([
  'let a=9007199254740991\nsolve(x^2+2*x+(a+2-a-1)==0,x)',
  'let a=9007199254740993\nlet b=9007199254740992\nsolve(x^2+2*x+(a-b)==0,x)',
  'solve(x^2+2*x+evaluate(9007199254740993-9007199254740992)==0,x)',
  'function roots(a:real,b:real){solve(x^2+2*x+(a-b)==0,x)}\nroots(9007199254740993,9007199254740992)',
])('declines before rounding changes the number of roots in %s', (source) => {
  expect(reference(source).toString()).toBe('[-1]');
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test('coefficient intermediates preserve the multiplicity of polynomial roots', () => {
  const roots = 'solve(x^2+2*x+((a+2)-(a+1))==0,x)';
  const large = 'let a=9007199254740991\n' + roots;
  const small = 'let a=20\n' + roots;
  expect(reference(large).toString()).toBe('[-1]');
  expect(compileEpsil(large, { structured: true }).kind).toBe('declined');
  expect(
    compileEpsil(roots, { structured: true, inputs: { a: 'real' } }).kind
  ).toBe('declined');
  expect(program(small).link({ monicSolve: coreMonicSolve }).run()).toEqual([
    -1,
  ]);
});

test('a decimal product supplies the same coefficient with or without Evaluate', () => {
  const source = 'solve(x^2+2*x-0.1*0.2==0,x)';
  const roots = reference(source).N().ops!.map((x) => x.re);
  for (const formula of ['0.1*0.2', 'evaluate(0.1*0.2)']) {
    const unit = program(source.replace('0.1*0.2', formula));
    const result = unit.link({ monicSolve: coreMonicSolve }).run() as number[];
    expect(result).toHaveLength(2);
    roots.forEach((root, i) => expect(result[i]).toBeCloseTo(root, 12));
  }
});

test('fractional cancellation cannot erase a root', () => {
  const source =
    'let a=0.125\nsolve(x^2+2*x+((a+9007199254740990)-9007199254740989)==0,x)';
  expect(reference(source).ops).toHaveLength(2);
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test('unbounded coefficient arithmetic declines before it can overflow', () => {
  const source = 'solve(x^2+evaluate(a)*x-evaluate(a*a)==0,x)';
  expect(
    compileEpsil(source, { structured: true, inputs: { a: 'real' } }).kind
  ).toBe('declined');
});

test('nonfinite input fails at the equation before invoking the service', () => {
  const source = 'solve(x^2+evaluate(a)*x-evaluate(a)==0,x)';
  const unit = program(source, { a: 'real' });
  const monicSolve = jest.fn(coreMonicSolve);
  const entry = unit.link({ monicSolve });
  expect(() => entry.run({ a: Infinity })).toThrow(
    expect.objectContaining({ range: [0, source.length] })
  );
  expect(monicSolve).not.toHaveBeenCalled();
});

test('live polynomials stay outside the host policies', () => {
  const source = 'let a=1\nlet b=2\n' + livePolynomial;
  expect(publicHost(source).kind).toBe('declined');
  for (const policy of ['script', 'prelude'] as const)
    expect(compileHostProgram(source, { policy }).kind).toBe('declined');
});
