import { ComputeEngine, isSymbol } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

function reference(source: string) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const { value } = executeEpsil(ce, source, { mode: 'interpret' });
  if (isSymbol(value, 'True')) return true;
  if (isSymbol(value, 'False')) return false;
  throw Error('Expected a boolean.');
}

function verify(source: string, expected: boolean) {
  const unit = compileEpsil(source, { structured: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const entry = unit.program.link();
  for (let i = 0; i < 2; i++) expect(entry.run()).toBe(expected);
}

const pair = `function pair(xs:list<integer>) {
  let y=xs
  for i in 1..3 {
    let row=y/y[1]
    y=row
  }
  (y[1],y)
}
let (a,b)=pair([2,3])
`;

describe('Rational origin at machine precision', () => {
  test.each([
    '2.7 is rational',
    '27/10 is rational',
    'let x=1/0\nx is rational',
    'let x=0/0\nx is rational',
    'let x=1\nfor i in 1..4 {x=x/3}\nx is rational',
    pair + 'a is rational',
    pair + 'all(b,v=>v is rational)',
  ])('checks %s', (source) => verify(source, reference(source)));

  test.each([
    'let x=2.7\nx is rational',
    'let x=1\nx=2.7\nx is rational',
    'let x=[1,2]\nx[1]=2.7\nall(x,v=>v is rational)',
    'let x=1\nfunction change() scope {x=2.7}\nchange()\nx is rational',
    'let x=2^(1/2)\nx is rational',
    'let x=sin(1)\nx is rational',
    'let x=round(1.2)\nx is rational',
    'let x=9007199254740992\nx is rational',
    'function f(x){x is rational}\nf(1/3)',
    'function f(x:list){(x[1],x)}\nlet (a,b)=f([1,2.7])\na is rational',
  ])('declines before entry for %s', (source) => {
    expect(
      compileEpsil('print("before")\n' + source, { structured: true }).kind
    ).toBe('declined');
  });

  test('a rounded denominator can differ from exact cancellation', () => {
    const source =
      'let a=1/10\nlet b=2/10\nlet c=3/10\nlet x=1/(a+b-c)\nx is rational';
    expect(reference(source)).toBe(false);
    verify(source, Number.isFinite(1 / (1 / 10 + 2 / 10 - 3 / 10)));
  });

  test('an overflowing rational computation leaves the finite domain', () => {
    const source =
      'let a=9007199254740991\nfor i in 1..5 {a=a*a}\na is rational';
    expect(reference(source)).toBe(true);
    let a = Number.MAX_SAFE_INTEGER;
    for (let i = 0; i < 5; i++) a *= a;
    verify(source, Number.isFinite(a));
  });
});
