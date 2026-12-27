import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileEpsil } from '../../src/epsil/compile-program.js';

function compile(source: string, experimentalWords = false) {
  const result = compileEpsil(source, { structured: true, experimentalWords });
  if (result.kind !== 'compiled') throw Error(result.message);
  return result.program;
}

test('prints polynomial coordinates with Core display spelling', () => {
  const logs: string[] = [];
  const entry = compile(
    'let p=(x1+1)^2\nprint(expand(p))\ncoefficientList(p,x1)'
  ).link({
    log: (line) => void logs.push(line),
  });
  expect(entry.run()).toEqual([1, 2, 1]);
  expect(logs).toEqual(['x1^2 + 2x1 + 1']);
});

test.each([
  [
    'let ps=[(x-k)^2 for k in 1..3]\nlet s=sum(expandAll(ps))\ncoefficientList(s,x)',
    [3, -12, 14],
  ],
  ['coefficientList(expand((x-i)*(x+i)),x)', [1, 0, 1]],
  ['coefficientList((x+2)*(x-3),x)', [1, -1, -6]],
  ['coefficientList(x-x,x)', [0]],
  ['let p=x-x\ncoefficientList(p,x)', [0]],
  // CE-4597: the leading terms cancel.
  ['coefficientList((x+1)^2-x^2,x)', [2, 1]],
  ['let p=polynomial([1e-20,2,1],x)\ncoefficientList(p,x)', [1e-20, 2, 1]],
  ['let p=polynomial([1,2,1],x)\nisTrue(expand(p)==(x+1)^2)', false],
  ['let p=polynomial([1,2,1],x)\nisTrue(expand(p)==x^2+2*x+1)', true],
  [
    'f(t)=t*t+2*t\nlet p=f(z)\n[coefficientList(p,z), isTrue(f(3)==15)]',
    [[1, 2, 0], true],
  ],
  ['let d=D(exp(sin(x)),x)\nd==cos(x)*exp(sin(x))', true],
] as const)('closes %s', (source, expected) => {
  const entry = compile(source).link();
  expect(entry.run()).toEqual(expected);
  expect(entry.run()).toEqual(expected);
});

test.each([
  'let p=polynomial([1,2],x)\np',
  'let p=x+1\np=x+2\ncoefficientList(p,x)',
  'let p=x\ncoefficientList(p,x)\n[p]',
  'let p=x\ncoefficientList(p,x)\nsin(p)',
  'let p=x+1\ncoefficientList(p,x)\np==1',
  'coefficientList(x^65,x)',
  'coefficientList(expand((x^3 + 1)^50),x)',
  'let k=1\ncoefficientList(x^(k-2),x)',
  'let p=x+1\ncoefficientList(p,x)\nlet q=p+y\ncoefficientList(q,y)',
  'let d=D(exp(sin(x)),x)\n[d==cos(x)*exp(sin(x)),d]',
])('declines before entry for %s', (source) => {
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test.each([
  'coefficientList(x^-1,x)',
  'coefficientList(1/x,x)',
  'coefficientList(x*x/x,x)',
  'coefficientList(sin(x-x)+x,x)',
  'let p=polynomial([1,2],x)\ncoefficientList(sin(p),x)',
  'let p=polynomial([1,2],x)\ncoefficientList(1/(p+1),x)',
])('requires Core to return a coefficient list for %s', (source) => {
  const entry = compile(source).link();
  expect(() => entry.run()).toThrow('Expected numerical coefficients.');
});

const app = readFileSync(
  join(__dirname, 'applications', 'interpolation-quadrature.epsil'),
  'utf8'
);
test('both interpolation algorithms recover each sample from the coefficients', () => {
  const helpers = app.slice(
    app.indexOf('function lagrange('),
    app.indexOf('// Runge')
  );
  const entry = compile(
    helpers +
      `
let xs = [0,1,3,4,6]
let ys = [1,3,2,5,4]
let p = lagrange(xs,ys,x)
let q = newtonEval(xs,dividedDifferences(xs,ys),x)
[coefficientList(expand(p),x),coefficientList(expandAll(q),x)]
`
  ).link();
  const rows = entry.run() as number[][];
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(row).toHaveLength(5);
    [0, 1, 3, 4, 6].forEach((x, i) =>
      expect(row.reduce((y, c) => x * y + c, 0)).toBeCloseTo(
        [1, 3, 2, 5, 4][i],
        10
      )
    );
  }
});

test.each([false, true])(
  'replays interpolation and quadrature with words=%s',
  (words) => {
    const logs: string[] = [];
    const actual = compile(app, words).link({
      log: (line) => void logs.push(line),
    });
    for (let run = 0; run < 2; run++) {
      expect(actual.run()).toBe('55 passed, 11 failed');
      expect(logs.splice(0).map((s) => s.split(': ')[0])).toEqual([
        'FAIL lagrange polynomial',
        'FAIL newton = lagrange',
        'FAIL newton reproduces data',
        'FAIL fitted polynomial',
        'FAIL integrate x e^-x',
        'FAIL clenshaw-curtis weights exact',
        'FAIL tanh-sinh ln(x)/(1+x)',
        'FAIL tanh-sinh vs mpmath',
        'FAIL tanh-sinh quarter circle',
        'FAIL cf of a rational',
        'FAIL pade order',
      ]);
    }
    // Measure the original residuals even when the new checks accept them.
    const strict = app.replace('actual ≈ expected', 'actual == expected');
    const entry = compile(strict, words).link({
      log: (line) => void logs.push(line),
    });
    expect(entry.run()).toBe('44 passed, 22 failed');
    expect(logs).toHaveLength(22);
    const first = logs.splice(0);
    expect(entry.run()).toBe('44 passed, 22 failed');
    expect(logs).toEqual(first);
    // A machine remainder survives the fourth step of the user loop.
    let r = 415 / 93;
    const terms = [];
    for (let i = 0; i < 10; i++) {
      const a = Math.floor(r);
      terms.push(a);
      if (r === a) break;
      r = 1 / (r - a);
    }
    expect(logs).toContain(
      'FAIL cf of a rational: ' + JSON.stringify(terms) + ' expected [4,2,6,7]'
    );
    const residuals = logs.filter(
      (line) =>
        !/^FAIL (cf of a rational|lagrange polynomial|newton = lagrange|fitted polynomial):/.test(
          line
        )
    );
    expect(residuals).toHaveLength(18);
    for (const line of residuals) {
      const [actual, expected] = line
        .slice(line.indexOf(': ') + 2)
        .split(' expected ')
        .map((s) => JSON.parse(s.replaceAll('(', '[').replaceAll(')', ']')));
      const values = [actual].flat(2);
      const reference = [expected].flat(2);
      expect(values).toHaveLength(reference.length);
      values.forEach((v, i) =>
        expect(Math.abs(v - reference[i])).toBeLessThan(1e-12)
      );
    }
  }
);
