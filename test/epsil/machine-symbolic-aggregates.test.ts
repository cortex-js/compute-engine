import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

function compile(source: string, experimentalWords = false) {
  const unit = compileEpsil(source, { structured: true, experimentalWords });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  return unit.program;
}

test.each([
  ['let v=eigenvalues([[0,-1],[1,0]])\nim(v[1]*2)', 2],
  ['eigenvalues([[2,1],[1,2]])', [3, 1]],
  ['let q={u:x+1,v:2}\nreplaceAll(evaluate(q.u),Rule(x,3))+q.v', 6],
  [
    'let r=[{a:x+1,b:2},{a:x^2,b:3}]\nlet values=map(t=>t.a,r)\nreplaceAll(evaluate(values),Rule(x,3))',
    [4, 9],
  ],
  ['let a=(x+1,2)\nlet (b,c)=a\nreplaceAll(evaluate(b),Rule(x,3))+c', 6],
  [
    'type cell = tuple<value: any, index: integer>\nlet v=cell(x^2,2)\nreplaceAll(evaluate(v.value),Rule(x,3))',
    9,
  ],
  [
    'type kind = entry(u: any) | empty\nf(t)=match t {entry(v)=>v+1\nempty()=>0}\nreplaceAll(evaluate(f(entry(x))),Rule(x,3))',
    4,
  ],
  [
    'let A=[[x,1],[0,1]]\nlet v=linearSolve(A,[3,1])\nreplaceAll(evaluate(v[1]),Rule(x,2))',
    1,
  ],
  [
    'let b=[x,1]\nlet v=linearSolve([[1,1],[0,1]],b)\nreplaceAll(evaluate(v),Rule(x,4))',
    [3, 1],
  ],
  ['let p=x*x/x\ncoefficientList(p,x)', [1, 0]],
  ['let p=sin(x-x)+x\ncoefficientList(p,x)', [1, 0]],
  ['let p=sin(x)-sin(x)+x^2\ncoefficientList(p,x)', [1, 0, 0]],
  ['f(t)=t*t/t\nlet ps=[f(x),x+1]\ncoefficientList(ps[1],x)', [1, 0]],
  ['let p=apart((x^2-1)/(x-1),x)\ncoefficientList(p,x)', [1, 1]],
  [
    'let p=x\nlet q=x^2\nlet r=linearSolve([[1,1],[0,1]],[p,q])\ncoefficientList(r[1],x)',
    [-1, 1, 0],
  ],
  [
    'let p=sin(x)\nlet q=x^2-4\n[solve(evaluate(q)==0,x),replaceAll(evaluate(p),Rule(x,1))]',
    [[2, -2], Math.sin(1)],
  ],
  ['let p=exp(x)-exp(x)+x\nsolve(evaluate(p)==1,x)', [1]],
  ['let p=exp(x)\nsolve(evaluate(p)==0,x)', []],
  ['let q=x+1\nsolve(evaluate(q)==0,x)', [-1]],
  ['let q=x+1\nsolve(q==0,x)', [-1]],
  ['let q=x+1\nsolve(q,x)', [-1]],
  ['let q=x+1\nsolve(evaluate(q),x)', [-1]],
  ['let q=[x-2,x+1]\nsolve(q[1]==0,x)', [2]],
  ['let p=polynomial([1,2],x)\nlet q=polynomial([2,3],y)\nlet ps=[p,q]\nps[1]=q\nreplaceAll(evaluate(ps),Rule(x,1),Rule(y,2))', [7,7]],
  ['let q=linearSolve([[1,i],[0,1]],[1,1])\nim(q[1])', -1],
  ['let p=polynomial([1,1],x)\nim(replaceAll(evaluate(p),Rule(x,2*i)))', 2],
  [
    'let a=[[1,2],[3,4]]\nlet z=zeros(2,2)\nmatrixExp(z)',
    [
      [1, 0],
      [0, 1],
    ],
  ],
  ['argument(i)', 1.5707963267948966],
  ['let p=x^2-4\nsolve(evaluate(p)==0,x)', [2, -2]],
  ['let q=[x-2,x+1]\nsolve(evaluate(q[1])==0,x)', [2]],
  ['let q=linearSolve([[2,0],[0,1]],[[1],[2]])\nq', [[0.5], [2]]],
  [
    'let r=[{a:x+1,b:2}]\nlet q=first(r)\nreplaceAll(evaluate(q.a),Rule(x,3))',
    4,
  ],
] as const)('Core and the machine agree on %s', (source, expected) => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const interpreted = executeEpsil(ce, source, { mode: 'interpret' });
  expect(interpreted.diagnostics).toEqual([]);
  function box(
    x: number | readonly (number | readonly number[])[]
  ): ReturnType<typeof ce.number> {
    return typeof x === 'number'
      ? ce.number(x)
      : ce.function('List', x.map(box));
  }
  expect(interpreted.value.N().isEqual(box(expected))).toBe(true);
  const run = compile(source).link();
  expect(run.run()).toEqual(expected);
  expect(run.run()).toEqual(expected);
});

test.each([
  'let q={u:x,v:3}\nq.u',
  'let q={u:x,v:3}\nreplaceAll(evaluate(q.u),Rule(y,3))',
  'let a=(x,2)\na[-2]',
  'let r=[{a:x+1}]\nreplaceAll(evaluate(map(t=>t.a,r)),Rule(x,3))',
  'let r=[{a:x+1}]\nreplaceAll(evaluate([t.a for t in r]),Rule(x,3))',
  'let p=x+y\nsolve(evaluate(p)==0,x)',
  'let p=x+1\nsolve(evaluate(p)==0,y)',
  'let a=[[x,0],[0,1]]\nlinearSolve(a,[1,2])',
])('declines open or unsupported storage and solving for %s', (source) => {
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test.each([
  'let p=sin(x)\nsolve(evaluate(p)==0,x)',
  'let p=exp(x)\nsolve(evaluate(p)==2,x)',
])('never exports a parameterized root as a number for %s', (source) => {
  const entry = compile(source).link();
  expect(() => entry.run()).toThrow('Expected a numerical result.');
});

test.each([false, true])(
  'circuits and control completes twice with words=%s',
  (words) => {
    const source = readFileSync(
      join(__dirname, 'applications', 'circuits-and-control.epsil'),
      'utf8'
    );
    const logs: string[] = [];
    const run = compile(source, words).link({ log: (s) => void logs.push(s) });
    for (let i = 0; i < 2; i++) {
      logs.length = 0;
      expect(run.run()).toBe('66 passed, 1 failed');
      expect(
        logs.map((line) => line.split(': ')[0] + ': ' + line.split(': ')[1])
      ).toEqual(['FAIL DC: Tellegen power balance']);
    }
  }
);
