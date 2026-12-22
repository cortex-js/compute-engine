import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

const fit = `let p = a*x+b
function sample(v,t) { replaceAll(evaluate(v), Rule(x,t)) }
function fit(es:list){
  let z=solve(es,[a,b])[1]
  replaceAll(evaluate(p),[Rule(a,z[1]),Rule(b,z[2])])
}
let f=fit([sample(p,1)-3,sample(p,2)-5])
let y=sample(f,7)`;

const integral = `function weighted(f, n:integer) {
  let h = 1/n
  let v = [integrate(f((k+z)*h)*z,(z,0,1))+integrate(f((k+z)*h)*(1-z),(z,0,1)) for k in 1..n]
  v
}`;

describe('Closed analytical helpers', () => {
  test.each([
    {
      source: `${fit}
y`,
      expected: 15,
    },
    {
      source: `${integral}
weighted(t=>pi*sin(pi*t),2)`,
      expected: [2, -2],
    },
    {
      source: `${integral}
[weighted(t=>2*t,1), weighted(t=>2,3)]`,
      expected: [[3], [2, 2, 2]],
    },
  ])('matches interpreted $source', ({ source, expected }) => {
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    const answer = executeEpsil(ce, source, { mode: 'interpret' });
    expect(answer.diagnostics).toEqual([]);
    const json = (v: unknown): unknown =>
      Array.isArray(v) ? ['List', ...v.map(json)] : v;
    expect(answer.value.json).toEqual(json(expected));
    const unit = compileEpsil(source, { structured: true });
    if (unit.kind !== 'compiled') throw Error(unit.message);
    const run = unit.program.link({
      log: (s) => {
        throw Error(s);
      },
    });
    const approximate = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(approximate) : expect.closeTo(v as number, 12);
    expect(run.run()).toEqual(approximate(expected));
    expect(run.run()).toEqual(approximate(expected));
  });

  test.each([
    `${integral}
weighted(t=>print(t),2)`,
    `${integral.replace('let h', 'n=n+1\nlet h')}
weighted(t=>t,2)`,
    `${integral.replace('let v', 'h=3\nlet v')}
weighted(t=>t,2)`,
    `${integral.replace('  v\n', '  [f,v]\n')}
weighted(t=>t,2)`,
    `${integral.replace('let v = ', '').replace('  v\n', '')}
weighted(t=>t,2)`,
    `${integral.replaceAll('(k+z)', '(k*z)')}
weighted(t=>sin(t),2)`,
    `${integral}
let w=weighted
w(t=>t,2)`,
    `${fit.replace('sample(p,1)-3', 'sample(p,1)^2-3')}
y`,
    `${fit.replace('sample(p,1)-3', 'sample(p,2)-5')}
y`,
    `${fit.replace('let z', 'print(es)\nlet z')}
y`,
    `${fit.replace('let z', 'es=[a,b]\nlet z')}
y`,
    `${fit}
fit`,
  ])('declines before entering unsupported helper: %s', (source) => {
    expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
  });
});
