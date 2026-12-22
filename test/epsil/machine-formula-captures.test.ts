import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

const app = readFileSync(
  join(__dirname, 'applications', 'optimization.epsil'),
  'utf8'
);
const head = app.slice(app.indexOf('let passed'), app.indexOf('/// Counts'));
const defs = app.slice(
  app.indexOf('type objective'),
  app.indexOf('function outer')
);
const sample = defs.slice(
  defs.indexOf('function evalAt'),
  defs.indexOf('valueAt(ob:')
);
const snapshot =
  defs +
  `function build(k) {
  let q=k
  let m=objective(q*u^2+v,[u,v])
  q=17
  [valueAt(m,[3,1]),gradAt(m,[3,1])]
}
[build(2),build(4)]`;
const system =
  head +
  sample +
  app.slice(app.indexOf('const system2'), app.indexOf('// 8. Simulated')) +
  '\n[passed,failures,solution(rSys)]';
const constrained =
  head +
  app.slice(app.indexOf('type objective'), app.indexOf('let rosen =')) +
  app.slice(app.indexOf('const fC ='), app.indexOf('let al ='));
const solve =
  constrained +
  'let al=augmentedLagrangian(fC,cC,[u,v],[0.0,0.0],10,3)\n[al.x,al.lambda,al.violations]';

function replay(source: string, expected: unknown) {
  const c = compileEpsil(source, { structured: true });
  if (c.kind !== 'compiled') throw Error(c.message);
  const log = jest.fn();
  const linked = c.program.link({ log });
  const box = jest.spyOn(ComputeEngine.prototype, 'box');
  try {
    expect(linked.run()).toEqual(expected);
    expect(linked.run()).toEqual(expected);
    expect(log).not.toHaveBeenCalled();
    expect(box).not.toHaveBeenCalled();
  } finally {
    box.mockRestore();
  }
}

test.each([
  [
    'coefficient snapshots',
    snapshot,
    [
      [19, [12, 1]],
      [37, [24, 1]],
    ],
  ],
  [
    'two coefficients with reversed coordinates',
    defs +
      `function sampleModel(a,b) {
  let t=a
  let w=b
  let m=objective(t*u^2+w*v,[v,u])
  t=19
  w=23
  [valueAt(m,[5,2]),gradAt(m,[5,2])]
}
sampleModel(3,7)`,
    [47, [7, 12]],
  ],
  [
    'Newton system and symbolic Jacobian',
    system,
    [
      5,
      [],
      [
        expect.closeTo(1.00416873847469, 12),
        expect.closeTo(-1.72963728702589, 12),
      ],
    ],
  ],
] as const)('%s agree with JIT-off execution', (_name, source, expected) => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const r = executeEpsil(ce, source, { mode: 'interpret' });
  expect(r.diagnostics).toEqual([]);
  expect(JSON.parse(r.value.toString())).toEqual(expected);
  replay(source, expected);
});

test('the original constrained solver rebuilds the objective each round', () => {
  // Independent oracle from the stationary equations of the inner solve.
  // x = 2/(1+lambda), y = 1+lambda/2 and lambda = old + 10*(x^2-y).
  let lambda = 0;
  const history = [];
  for (let i = 0; i < 3; i++) {
    let lo = 0,
      hi = 1;
    for (let j = 0; j < 60; j++) {
      const m = (lo + hi) / 2;
      if (m < lambda + 10 * ((2 / (1 + m)) ** 2 - 1 - m / 2)) lo = m;
      else hi = m;
    }
    history.push(expect.closeTo((lo - lambda) / 10, 8));
    lambda = lo;
  }
  replay(solve, [
    [expect.closeTo(2 / (1 + lambda), 8), expect.closeTo(1 + lambda / 2, 8)],
    expect.closeTo(lambda, 8),
    history,
  ]);
});

test('a failed inner solve retains its NaN sentinel and stops at the list boundary', () => {
  const c = compileEpsil(
    solve.replace('bfgs(LA, x, 1e-10)', 'bfgs(LA, x, 1e-10, 0)'),
    { structured: true }
  );
  if (c.kind !== 'compiled') throw Error(c.message);
  expect(() => c.program.link({ log: jest.fn() }).run()).toThrow(
    'Expected real substitution values'
  );
});

test.each([
  solve.replace('let cx = evalAt', 'print(x)\n    let cx = evalAt'),
  solve.replace(
    'function evalAt(e, vars: list, p: list)',
    'function evalAt(e, vars: list, p)'
  ),
  snapshot.replace('q=17', 'q=i'),
  snapshot.replace('q=17', 'q=[1]'),
  snapshot.replace('q*u', 'random()*q*u'),
  snapshot.replace('q=17', 'print(m)'),
  solve.replace('converged(x, k) => x', 'converged(x, k) => k'),
  solve.replace('converged(x, k) => x', 'converged(x, k) => [x]'),
  solve.replace('converged(x, k) }', 'converged(k, k) }'),
  solve.replace(
    'let x = x0\n  let lam',
    'print(vars)\n  let x = x0\n  let lam'
  ),
  solve.replace('let x = x0\n  let lam', 'print(f)\n  let x = x0\n  let lam'),
  solve + '\naugmentedLagrangian(fC,cC,[v,u],[1,2],1,1)',
  solve + '\naugmentedLagrangian(cC,fC,[u,v],[1,2],1,1)',
])('rejects unproven input or output before entry %#', (source) => {
  const c = compileEpsil('print(1)\n' + source, { structured: true });
  expect(c.kind).toBe('declined');
});
