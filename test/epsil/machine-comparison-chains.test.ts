import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

const tick = `let n=0
function tick(x) scope {n=n*10+x
x}
`;
function compare(source: string, expected: unknown) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const ref = executeEpsil(ce, source, { mode: 'interpret' });
  expect(ref.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(
    JSON.parse(
      ref.value
        .toString()
        .replaceAll('True', 'true')
        .replaceAll('False', 'false')
    )
  ).toEqual(expected);
  const unit = compileEpsil(source, { structured: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const log = jest.fn();
  const linked = unit.program.link({ log });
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
  ['tick(1)<tick(2)<tick(3)<tick(4)', 1234, true],
  ['tick(1)<tick(3)<tick(2)<tick(4)', 132, false],
  ['tick(2)<=tick(2)<=tick(3)', 223, true],
  ['tick(4)>tick(3)', 43, true],
  ['tick(2)>=tick(3)', 23, false],
  ['tick(4)>tick(3)>tick(2)>tick(1)', 4321, true],
  ['tick(1)>tick(2)>tick(3)', 12, false],
  ['tick(4)>=tick(3)>=tick(3)', 433, true],
  ['tick(4)>=tick(2)>=tick(3)>=tick(1)', 423, false],
  ['tick(3)>2>tick(1)', 31, true],
  ['tick(1)==tick(1)==tick(1)', 111, true],
  ['tick(1)==tick(2)==tick(3)', 12, false],
  ['tick(1)!=tick(2)!=tick(1)', 121, true],
  ['tick(1)!=tick(1)!=tick(2)', 11, false],
  // Mixed syntax produces two separate comparisons.
  ['tick(1)<tick(2)<=tick(3)', 1223, true],
  ['tick(3)<tick(2)<=tick(1)', 32, false],
] as const)(
  'reads %s from left to right through the first false comparison',
  (expression, trace, value) => {
    compare(tick + 'let r=' + expression + '\n[n,r]', [trace, value]);
  }
);

test.each([
  ['1<2<3', true],
  ['1<=2<=3', true],
  ['1!=2!=1', true],
  ['1==1==2', false],
  ['0<NaN<2', false],
  ['0<i<2', false],
  ['0<(1+i)-i<3', true],
  ['0<[1,i]<3', [true, false]],
  ['function f(x){0<x<3}\nf(i)', false],
  ['function f(x){0<x<3}\nf([1,i])', [true, false]],
  ['[3,1]>[2,2]>[1,0]', [true, false]],
  ['3<1<[2,3]', [false, false]],
  ['function between(a,x,b){a<x<b}\nbetween(1,3,5)', true],
  ['function f(x){0<x<3}\nf([2,3])', [true, false]],
] as const)(
  'preserves comparison values and shapes for %s',
  (source, expected) => compare(source, expected)
);

test.each([
  tick + 'tick(3)<tick(2)<[tick(4),tick(5)]',
  tick + '[tick(1),tick(2)]<tick(3)<tick(4)',
  '[1,2]==[1,2]==1',
  'function f(x){3<1<x}\nf([2,3])',
])('declines before entry for %s', (source) => {
  expect(compileEpsil('print(1)\n' + source, { structured: true }).kind).toBe(
    'declined'
  );
});

test('a failed held comparison skips the next scalar test', () => {
  compare(
    `protocol Predicate {
 function test(self: Self) -> boolean
}
type Bounds = tuple<lo: integer, hi: integer> is Predicate {
 function test(self: Bounds) -> boolean {
   let inside = (x, high) => 0 < x < high
   inside(-1,false)
 }
}
test(Bounds(1,2))`,
    false
  );
});

test('equality chains validate and evaluate through MathJSON and LaTeX', () => {
  const ce = new ComputeEngine();
  for (const expr of [ce.box(['Equal', 1, 1, 2]), ce.parse('1=1=2')]) {
    expect(expr.isValid).toBe(true);
    expect(expr.evaluate().json).toEqual('False');
  }
});

test('Brent passes the original checks with eight evaluations', () => {
  const app = readFileSync(
    join(__dirname, 'applications', 'optimization.epsil'),
    'utf8'
  );
  const source =
    app.slice(app.indexOf('let passed'), app.indexOf('function bisect(')) +
    app.slice(
      app.indexOf('function brent('),
      app.indexOf('// 2. Minimization')
    ) +
    '\n[passed,failures,solution(rBrent),calls.calls]';
  compare(source, [3, [], expect.closeTo(2.0945514815423265, 13), 8]);
});
