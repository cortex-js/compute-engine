import { ComputeEngine, isFunction } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

describe('Integer base cases in machine overloads', () => {
  test.each([
    'f(0)=10\nf(n:integer)=20\n[f(0),f(1),f(0.0)]',
    'f(n:integer)=20\nf(0)=10\n[f(0),f(1)]',
    'f(0,k:integer)=k\nf(n:integer,k:integer)=n+k+1\n[f(0,1),f(2,4)]',
    'f(0,0)=5\nf(a:integer,b:integer)=42\n[f(0,0),f(0,1)]',
    'f(0)=1\nf(1)=2\nf(n:integer)=f(n-1)+f(n-2)\nmap(f,0..6)',
    `f(0)=10
     f(n:integer)=20
     let calls=0
     function tick() scope {calls+=1
       0}
     let y=f(tick())
     [calls,y]`,
  ])('dispatches %s', (source) => {
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    const ref = executeEpsil(ce, source, { mode: 'interpret' });
    if (!isFunction(ref.value, 'List')) throw Error('Expected a list.');
    const expected = ref.value.ops.map((x) => x.re);
    const unit = compileEpsil(source, { structured: true });
    if (unit.kind !== 'compiled') throw Error(unit.message);
    const entry = unit.program.link();
    for (let i = 0; i < 2; i++) expect(entry.run()).toStrictEqual(expected);
  });

  test.each([
    'f(0)=0\nf(n:real)=n\nf(0)',
    'f(0)=0\nf(1)=1\nf(0)',
    'f(2.7)=1\nf(n:integer)=2\nf(2)',
    'f(0,k:integer)=1\nf(n:integer,1)=2\nf(n:integer,k:integer)=3\nf(1,2)',
  ])('declines unsupported or overlapping clauses in %s', (source) => {
    expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
  });
});
