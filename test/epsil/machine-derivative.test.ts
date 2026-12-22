import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import {
  compileEpsil,
  compileHostProgram,
} from '../../src/epsil/compile-program.js';

function application(name: string) {
  return readFileSync(join(__dirname, 'applications', name + '.epsil'), 'utf8');
}
const app = application('optimization');
const chem = application('chemistry');
function line(source: string, start: string) {
  const i = source.indexOf(start);
  return source.slice(i, source.indexOf('\n', i) + 1);
}
const wallis = line(app, 'wallis(x) =');
const newton =
  app.slice(app.indexOf('/// The result of'), app.indexOf('/// Counts')) +
  wallis +
  line(app, 'keplerEq(E) =') +
  app.slice(app.indexOf('function newton('), app.indexOf('let rNew ='));
const volume = chem.slice(
  chem.indexOf('type alias gasConstants'),
  chem.indexOf('// numpy.roots on the same cubic')
);
const rates =
  chem.slice(chem.indexOf('const k1 ='), chem.indexOf('bAnalytic(t) =')) +
  line(chem, 'bAnalytic(t) =') +
  line(chem, 'let tMax = ln(');
const slope = 'function slope(f,x){let d=derivative(f)\nd(x)}\n';
function compare(source: string, expected: unknown) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const ref = executeEpsil(ce, source, { mode: 'interpret' });
  expect(ref.diagnostics).toEqual([]);
  expect(JSON.parse(ref.value.toString())).toEqual(expected);
  const unit = compileEpsil(source, { structured: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const entry = unit.program.link();
  const box = jest.spyOn(ComputeEngine.prototype, 'box');
  try {
    expect(entry.run()).toEqual(expected);
    expect(entry.run()).toEqual(expected);
    expect(box).not.toHaveBeenCalled();
  } finally {
    box.mockRestore();
  }
}

test('Newton receives the derivative of each named argument', () => {
  compare(
    newton +
      '[solution(newton(wallis,2.0,1e-14))[-1],solution(newton(keplerEq,1.0,1e-14))[-1]]',
    [
      expect.closeTo(2.0945514815423265, 13),
      expect.closeTo(1.4987011335178484, 13),
    ]
  );
});
const polish =
  newton +
  app.slice(app.indexOf('type parkMiller ='), app.indexOf('let gen =')) +
  app.slice(
    app.indexOf('rastrigin(x) ='),
    app.indexOf('checkNear("annealing')
  ) +
  '\n[xSA,polished]';

test('the annealing result supplies a scalar to the anonymous Newton callback', () => {
  compare(polish, [
    expect.closeTo(-0.00220948248273, 12),
    expect.closeTo(0, 12),
  ]);
});
test('the gas cubic captures scalar parameters and immutable record fields', () => {
  compare(
    volume + 'vdwVolume(co2,50,300)',
    expect.closeTo(0.365691535878467, 13)
  );
});
test('the derivative of a difference of exponentials can be applied immediately', () => {
  compare(rates + 'derivative(bAnalytic)(tMax)', expect.closeTo(0, 14));
});
test('local closures bind fresh coefficients on each activation', () => {
  compare(
    'function by(a:real){let f=x=>a*x^2\nlet d=derivative(f)\nd(3)}\n[by(3),by(2)]',
    [18, 12]
  );
});
test('evaluates a derivative argument once', () => {
  compare(
    wallis +
      'let df=derivative(wallis)\nlet calls=0\nfunction next() scope {calls+=1\n2}\nlet y=df(next())\n[y,calls]',
    [10, 1]
  );
});
test('two lambdas at different call sites use distinct derivatives', () => {
  compare(slope + '[slope(x=>x^2,2),slope(x=>x^3,2)]', [4, 12]);
});

test('a typed formal receives both the original function and its derivative', () => {
  compare(
    'function slope(f:any,x){derivative(f)(x)+f(x)}\nslope(x=>x^2,3)',
    15
  );
});

test.each([
  polish.replace('converged(best, steps)', 'converged([best], steps)'),
  polish.replace('converged(best, steps)', 'converged(i, steps)'),
  wallis + 'derivative(wallis)(i)',
  wallis + 'derivative(wallis)([2,3])',
  wallis + 'let df=derivative(wallis)\ndf',
  wallis + 'let df=derivative(wallis)\nlet h=df\nh(2)',
  wallis + 'let df=derivative(wallis)\nlet z=2\nz=i\ndf(z)',
  'let k=2\nlet f=x=>k*x\nk=3\nderivative(f)(2)',
  'let r=0\nfunction f(x) scope {r+=1\nx*x}\nderivative(f)(2)',
  slope + 'let h=slope\nh(x=>x^2,2)',
  slope + 'slope(x=>x^2,2)\nslope(x=>x+random(),3)',
  slope + 'slope(x=>x^2,2)\nslope(x=>x^2,[2,3])',
])('rejects unproven derivatives before entry %#', (source) => {
  expect(compileEpsil('print(1)\n' + source, { structured: true }).kind).toBe(
    'declined'
  );
});
test('host profiles stay closed', () => {
  expect(compileHostProgram(wallis + 'derivative(wallis)(2)').kind).toBe(
    'declined'
  );
});
