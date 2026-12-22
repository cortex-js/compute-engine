import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

const app = readFileSync(
  join(__dirname, 'applications', 'optimization.epsil'),
  'utf8'
);
const start = app.indexOf('type objective');
const defs = app.slice(start, app.indexOf('function outer'));
const model =
  defs + app.slice(app.indexOf('let rosen ='), app.indexOf('// The gradient'));

function compare(source: string, expected: unknown) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const ref = executeEpsil(ce, source, { mode: 'interpret' });
  expect(ref.diagnostics).toEqual([]);
  expect(JSON.parse(ref.value.toString())).toEqual(expected);
  const unit = compileEpsil(source, { structured: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const log = jest.fn();
  const entry = unit.program.link({ log });
  const box = jest.spyOn(ComputeEngine.prototype, 'box');
  try {
    expect(entry.run()).toEqual(expected);
    expect(entry.run()).toEqual(expected);
    expect(box).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  } finally {
    box.mockRestore();
  }
}

test('the original BFGS section preserves the gradient and converges', () => {
  compare(
    app.slice(app.indexOf('let passed'), app.indexOf('/// Counts')) +
      app.slice(start, app.indexOf('// 6. Least squares')) +
      '\n[passed,failures,solution(rB),iterations(rB)]',
    [
      5,
      [],
      [
        expect.closeTo(0.9999999999405452, 11),
        expect.closeTo(0.9999999998784118, 11),
      ],
      35,
    ]
  );
});

test('the same forwarding parameter carries models with opposite variable orders', () => {
  compare(
    model +
      `let second=objective(3*u+v^2,[v,u])
function readBoth(o:objective,p:list){[valueAt(o,p),gradAt(o,p)]}
[readBoth(rosen,[2,3]),readBoth(second,[2,3])]`,
    [
      [101, [802, -200]],
      [13, [4, 3]],
    ]
  );
});

test('a different layout and factory parameter order', () => {
  compare(
    'function make(vs:list,t){ {axes:vs, val:t, twice:2*t} }\n' +
      defs.slice(defs.indexOf('function evalAt'), defs.indexOf('valueAt(ob:')) +
      `function read(r,p){evalAt(r.twice,r.axes,p)}
let a=make([y,x],x+y^2)
read(a,[3,2])`,
    22
  );
});

const active = model + 'valueAt(rosen,[2,3])\ngradAt(rosen,[2,3])\n';
test('a point is evaluated once for all gradient components', () => {
  compare(
    active +
      `let counter=0
function pt() scope {counter+=1
[2,3]}
let y=gradAt(rosen,pt())
[y,counter]`,
    [[802, -200], 1]
  );
});

test.each([
  'rosen',
  'rosen.expr',
  'rosen.vars',
  'rosen.grad[1]',
  'print(rosen.expr)',
  'let other=objective(u+v,[v,u])\nevalAt(rosen.expr,other.vars,[2,3])',
  'valueAt(rosen,[i,2])',
  'valueAt(rosen,transpose([2,3]))',
  'let p=[2,3]\np=[i,3]\nvalueAt(rosen,p)',
  'valueAt(rosen,[[1,2]])',
  'let p=[2,3]\np[1]=i\nvalueAt(rosen,p)',
  'function f(a){[valueAt(a,[1,1]),a]}\nf(rosen)',
  'let h=valueAt\nh(rosen,[2,3])',
  'let f=objective\nf(u-v,[u,v])',
  'let bad=objective(u-v,[u,u])\nvalueAt(bad,[2,3])',
  'let other=objective(u,[u])\ngradAt(other,[1])',
])('declines before entry: %s', (tail) => {
  expect(
    compileEpsil('print(1)\n' + active + tail, { structured: true }).kind
  ).toBe('declined');
});

test('unused fields with effects cannot disappear with the factory', () => {
  const source = active.replace(
    '{expr, vars, grad:',
    '{expr, vars, ignored:print(42), grad:'
  );
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});
