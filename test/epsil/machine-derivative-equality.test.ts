import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

const app = readFileSync(
  join(__dirname, 'applications', 'optimization.epsil'),
  'utf8'
);
const wallis =
  app.slice(app.indexOf('let passed'), app.indexOf('function checkNear')) +
  app.split('\n').find((line) => line.startsWith('wallis(x) =')) +
  '\n' +
  app
    .split('\n')
    .find((line) => line.startsWith('check("symbolic derivative"')) +
  '\n[passed,failures]';

test.each([
  [wallis, [1, []]],
  ['f(t)=t^3-2*t-5\nD(f(x),x)==3x^2-2', true],
  ['6x==D(x^3,x,x)', true],
  ['[D(x^3,x)==3x^2,D(y^2,y)==2y]', [true, true]],
  ['function same(a,b){a==b}\n[same(D(x^2,x),2x),same(1,2)]', [true, false]],
  ['[D(x^2,x)==2x,replaceAll(evaluate(x+1),Rule(x,3))]', [true, 4]],
] as const)(
  'closed derivative equality agrees twice for %s',
  (source, expected) => {
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    const ref = executeEpsil(ce, source, { mode: 'interpret' });
    expect(ref.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const json = (v: unknown): unknown =>
      Array.isArray(v)
        ? ['List', ...v.map(json)]
        : v === true
          ? 'True'
          : v === false
            ? 'False'
            : v;
    expect(ref.value.json).toEqual(json(expected));
    const unit = compileEpsil(source, { structured: true });
    if (unit.kind !== 'compiled') throw Error(unit.message);
    const log = jest.fn();
    const entry = unit.program.link({ log });
    const box = jest.spyOn(ComputeEngine.prototype, 'box');
    try {
      expect(entry.run()).toEqual(expected);
      expect(entry.run()).toEqual(expected);
      expect(log).not.toHaveBeenCalled();
      expect(box).not.toHaveBeenCalled();
    } finally {
      box.mockRestore();
    }
  }
);

test.each([
  'D(x^2,x)==3x',
  'D(x^2,x)==2y',
  'let x=3\nD(x^2,x)==2x',
  'let n=2\nD(n*x^2,x)==4x',
  'function same(a,b,c){a==b}\nsame(D(x^2,x),2x)',
  'function echo(a,b){print(a)\na==b}\necho(D(x^2,x),2x)',
  'function compare(a,b){a(1)==b(2)}\ncompare(D(x^2,x),2x)',
  'function check(a,b) console {if a(1)==b(2) {1} else {print(a)\n0}}\ncheck(D(x^2,x),2x)',
  'function leak(a,b){[a==b,a]}\nleak(D(x^2,x),2x)',
  'function tick(t) console {print(t)\nt}\nD(tick(x),x)==2x',
  'function tick(t) console {print(t)\nt}\nD(x^2,x)==2x+0*tick(1)',
  'D(x^2,x)',
])('declines before entry for %s', (source) => {
  expect(compileEpsil('print(1)\n' + source, { structured: true }).kind).toBe(
    'declined'
  );
});

test('a proven identity never generates a callable derivative', () => {
  const unit = compileEpsil('D(x^3,x)==3x^2',{structured:true});
  if (unit.kind !== 'compiled') throw Error(unit.message);
  expect(unit.program.link().run()).toBe(true);
  expect(unit.program.code).not.toContain('epsilCoordinate');
});
