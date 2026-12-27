import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

function compile(source: string, experimentalWords = false) {
  const result = compileEpsil(source, { structured: true, experimentalWords });
  if (result.kind !== 'compiled') throw Error(result.message);
  return result.program;
}

test.each([
  ['let r=Rule(x,2)\nr=Rule(x,3)\nreplaceAll(evaluate(x),r)', 3],
  ['let r=Rule(x,2)\nreplaceAll(evaluate(legendreP(2,x)),r)', 5.5],
  ['let r=Rule(x,2)\nreplaceAll(evaluate(polynomial([1,2],x)),r)', 4],
  ['let r=Rule(x,2)\nreplaceAll(evaluate(erf(x)),r)', 0.9953222650189527],
  [
    'let r=Rule(x,2)\nlet q=Rule(x,3)\n[replaceAll(evaluate(x+1),t) for t in [r,q]]',
    [3, 4],
  ],
  ['let p=legendreP([1,2],x)\nisTrue(p==[x,legendreP(2,x)])', true],
  [
    'let p=legendreP(2,[x,x+1])\nisTrue(p==[legendreP(2,x),legendreP(2,x+1)])',
    true,
  ],
  ['let e=erf(x)\nlet f=apply(head(e), ...[tail(e)])\nisTrue(f==e)', true],
  ['let e=x\nlength([tail(e)])', 1],
  ['let e=x-x\nlength([tail(e)])', 1],
  [
    'f(e,v,p)=N(replaceAll(evaluate(e),Rule(evaluate(v),p)))\n[f(x^2,x,2),f(y+1,y,3)]',
    [4, 4],
  ],
  ['coefficientList(polynomialQuotient(x^2-1,x-1,x),x)', [1, 1]],
  ['coefficientList(polynomialRemainder(x^2+3,x-1,x),x)', [4]],
  ['coefficientList(polynomialGCD(x^2-1,x^2-x,x),x)', [1, -1]],
  ['resultant(x^2+1,x-2,x)', 5],
  ['coefficientList(legendreP(3,x),x)', [2.5, 0, -1.5, 0]],
  ['coefficientList(chebyshevT(3,x),x)', [4, 0, -3, 0]],
  ['coefficientList(chebyshevU(3,x),x)', [8, 0, -4, 0]],
  ['coefficientList(hermiteH(3,x),x)', [8, 0, -12, 0]],
  ['coefficientList(laguerreL(2,x),x)', [0.5, -2, 1]],
  ['let e=x^2+y\n[head(e)===Add,length([tail(e)])]', [true, 2]],
  [
    'let e=x+y\nlet f=apply(head(e), ...map(t=>2*t,[tail(e)]))\nisTrue(f==2*x+2*y)',
    true,
  ],
  ['let e=x+y\nmatch e {u + ...w => isTrue(u+w==e)\n_ => false}', true],
  ['let e=x^2\nmatch e {a^b => isTrue(a^2==e)\n_ => false}', true],
  ['let k=x\nlet r=Rule(evaluate(k),3)\nreplaceAll(evaluate(x^2),r)', 9],
  ['f(e,v,p)=replaceAll(evaluate(e),Rule(evaluate(v),p))\nf(x^2,x,3)', 9],
  ['f(e,r)=replaceAll(evaluate(e),r)\nf(x^2,Rule(x,3))', 9],
  [
    'let a=Rule(x,3)\nlet b=Rule(y,4)\nlet rs=[a,b]\nreplaceAll(evaluate([x+y,x*y]),rs)',
    [7, 12],
  ],
  [
    'let r=Rule(x,y+1)\nlet p=replaceAll(evaluate(x^2),r)\nreplaceAll(evaluate(p),Rule(y,3))',
    16,
  ],
  [
    'let r=Rule(sin(_u),cos(_u))\nlet e=sin(x)\nisTrue(replaceAll(evaluate(e),r)==cos(x))',
    true,
  ],
] as const)('Core and linked operations agree for %s', (source, expected) => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const result = executeEpsil(ce, source, { mode: 'interpret' });
  expect(result.diagnostics).toEqual([]);
  const json = (v: number | boolean) =>
    typeof v === 'number' ? v : v ? 'True' : 'False';
  const reference = ce.box(
    Array.isArray(expected)
      ? ['List', ...expected.map(json)]
      : json(expected as number | boolean)
  );
  expect(result.value.N().isEqual(reference)).toBe(true);
  const entry = compile(source).link();
  expect(entry.run()).toEqual(expected);
  expect(entry.run()).toEqual(expected);
});

test.each([
  'let e=x+y\n[tail(e)]',
  'let r=Rule(x,print(2))\nreplaceAll(evaluate(x),r)',
])('declines unsafe or unclosed uses of %s', (source) => {
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test.each([
  'let r=Rule(x,2)\n[replaceAll(evaluate(x),r),r]',
  'let r=Rule(x,y+1)\nreplaceAll(evaluate(x),r)',
  'let p=polynomial([1,2],x)\nreplaceAll(evaluate(p),Rule(x,x))',
])('keeps a residual expression or rule private for %s', (source) => {
  const entry = compile(source).link();
  expect(() => entry.run()).toThrow('Open symbolic result.');
});

test.each([false, true])(
  'polynomial algebra completes twice with words=%s',
  (words) => {
    const source = readFileSync(
      join(__dirname, 'applications', 'polynomial-algebra.epsil'),
      'utf8'
    );
    const logs: string[] = [];
    const entry = compile(source, words).link({
      log: (s) => void logs.push(s),
    });
    for (let i = 0; i < 2; i++) {
      logs.length = 0;
      expect(entry.run()).toBe('58 passed, 6 failed');
      expect(logs.map((line) => line.split(':')[0])).toEqual([
        'FAIL square-free',
        'FAIL legendre',
        'FAIL library legendre',
        'FAIL library chebyshev',
        'FAIL legendre orthogonal',
        'FAIL legendre norms',
      ]);
    }
  }
);

test('bounds residual expressions from stored rules before reuse', () => {
  const entry = compile(
    'let r=Rule(x,y^8)\nlet p=replaceAll(evaluate(x^32),r)\n' +
      'replaceAll(evaluate(p),Rule(y,1))'
  ).link();
  expect(() => entry.run()).toThrow('Symbolic expansion bound exceeds 128.');
});

test('declines a visible function result before running earlier effects', () => {
  const source =
    'print("before")\nlet r=Rule(x,2)\nlet a=replaceAll(evaluate(x+1),r)\n' +
    'function f(t:real){t+1}\n[a,f]';
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});
