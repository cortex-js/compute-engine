import { ComputeEngine, isFunction, isNumber, isString, isSymbol, type Expression } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

// Only project values for which the machine representation is known.
// Preserve tuple identity even though Jest ignores non-enumerable markers.
function reference(x: Expression): unknown {
  if (isFunction(x) && (x.operator === 'List' || x.operator === 'Tuple'))
    return [x.operator, ...x.ops.map(reference)];
  if (isString(x)) return x.string;
  if (isSymbol(x)) {
    if (x.symbol === 'True' || x.symbol === 'False') return x.symbol === 'True';
    if (x.symbol === 'Nothing') return null;
  }
  if (isNumber(x) && x.im === 0) return x.re;
  throw Error('Unsupported reference value ' + x.toString());
}

function machine(x: unknown): unknown {
  if (!Array.isArray(x)) return x;
  const shape = '_tuple' in x ? 'Tuple' : '_array' in x ? 'Array' : 'List';
  return [shape, ...x.map(machine)];
}

function compare(source: string) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const lines: string[] = [];
  ce.effects = {
    console: { log: (line) => void lines.push(line), readLine: () => undefined },
  };
  const result = executeEpsil(ce, source, { mode: 'interpret' });
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const expected = reference(result.value!);
  const compiled = compileEpsil(source, { structured: true });
  if (compiled.kind !== 'compiled') throw Error(compiled.message);
  const actual: string[] = [];
  const entry = compiled.program.link({ log: (line) => actual.push(line) });
  for (let i = 0; i < 2; i++) {
    actual.length = 0;
    expect(machine(entry.run())).toStrictEqual(expected);
    expect(actual).toEqual(lines);
  }
}

describe('Structured execution against the interpreter', () => {
  // Compare only final quotients with exact intermediates. Rounding before
  // a branch is observable and has separate binary64 expectations.
  test.each([
    ...['+', '-', '*', '/'].map((op) =>
      'let xs = [-4, 0, 7]\n[x ' + op + ' 3 for x in xs]'
    ),
    ...['1', '-1', '[3,1]', '1..2'].map((index) => '[3,5,7][' + index + ']'),
    'type alias Distance = real\nfunction twice(n: Distance) -> Distance {2*n}\ntwice(4)',
    'let t=3\nif true { let t=t*2\n let f=x=>x+t\n f(1) } else {0}',
    'match [1,2,3] { [...before,x] => [before] }',
    'function poly(x: real) { x*x+3*x-1 }\n[poly(2),poly(-4)]',
    'function add(x: real) { y => x*x+2*x+y }\nlet f=add(3)\nf(2)',
    'function total(x: real) { let t=0\nfor i in 1..10 {t+=x*i+1}\nt }\n[total(2),total(-3)]',
    'function f(x: real) {let y=x+2\ny=y*2\ny-1}\nf(3)',
    'function f(x: real) {let y=x\nwhile y>0 and y<10 {y=y-2}\ny}\n[f(5),f(0),f(12)]',
    'function f(x: real) {let y=0\nfor i in 1..3 {y+=x*i\nprint(y)}\ny}\nf(3)',
    'let n=0\nfunction f(x: real) scope {n+=x*x+1\nn}\n[f(2),f(3)]',
    'function f(x: real) { floor(abs(x)+1)+ceil(x/2) }\nf(-3)',
    '[product([2,3,4]),log(100),log(8,2)]',
    'function make(x) { y => x+y }\nlet a=make(2)\nlet b=make(7)\n[a(3),b(3)]',
    'function f(x) { x+1 }\nmap(f,[1,2])',
    'let xs=[1,2]\nlet ys=xs\nxs[1]=4\n[ys,xs]',
    'let n=0\nfor x in [3,2,1] { n+=x\nprint(n) }\nn',
    'match (1,2) { (x,y) => (y,x) }',
    'withRandomSeed(7, randomChoice([1,2,3],4))',
    'characters("abc") == characters("abc")',
    'stringJoin(["one","two"],"-")',
    '[1,2][8] ?? 5',
    'isError(NaN)',
    'isError([1][2])',
    'isError(numberFrom("bad"))',
    'function f(x) { let a=x\n a+=1 }\nf(3)',
    'let xs=[1,2]\nxs[1]+=3',
    'let x=2\nx=4',
    'function f() {let a=2}\nisMissing(f())',
    'function f(x) { if x {3} }\nf(false) ?? 7',
    'function f() {1}\nf()\nfunction g() {3}',
    '1\ntype alias Amount = real',
    'function f() {1}',
    '/// Increase by one\nfunction inc(x) {x+1}\ninc(2)',
    'function bad() {RuntimeError("bad")}\nisError(bad())',
    '[[1,2],[3,4]]*2',
    ...['<', '<=', '>', '>=', '==', '!='].flatMap((op) =>
      ['xs @ 2', '2 @ xs', 'xs @ [2,2,1]'].map((s) =>
        'let xs=[1,2,3]\n' + s.replace('@', op)
      )
    ),
    '[[1,2],[3,4]] == 2',
    '[1 m,2 m] == 100 cm',
    '[1 m,2 m] != 1 m',
    '[1 m,2 m] < 2 m',
    'f(3)\nfunction f(x) { x+1 }',
    ...['+', '-', '*', '/', '<', '>', '<=', '>=', '==', '!='].map((op) =>
      'let n=0\nfunction tick(x) scope { n=n*10+x\nx }\nlet ok=tick(3)' +
      op + 'tick(2)\n[n,ok]'
    ),
    'if [1,2] == [1,2] {1} else {0}',
    'not [true,false]',
    'let a=[1,2]\nmatch (a,1) {(x,x)=>1\n_=>0}',
    'let n=0\nfunction tick(x) scope {n+=1\nx}\nlet b=false and tick(true)\n[n,b]',
  ])('%s', compare);
});

describe('Unsupported semantics decline before entry', () => {
  test.each([
    'function f(x: integer) {1}\nfunction f(x: string) {2}\nf(1)',
    'function f(x) {x}\nfunction f(x,y) {x+y}\nf(1)',
    'RuntimeError("bad")',
    'let y=RuntimeError("bad")\nprint("after")',
    'function bad(){RuntimeError("oops")}\nlet x=bad()\n1',
    'let x=numberFrom("bad")\n3',
    '1 != 2 != 2',
    'let n=0\nfunction tick(x) scope {n+=x\nx}\ntick(3)+tick(1)+tick(2)',
    'let n=0\nfunction tick(x) scope {n+=x\nx}\n(tick(3)+0)+tick(1)',
    'function bad() {RuntimeError("bad")}\nbad()\n1',
    'let n=0\nfunction tick() scope {n+=1\nn}\nhold ignore(x)=42\nignore(tick())\nn',
    '[[1,2],[3,4]]*[1,2]',
    '[[1,2],[3,4]]^2',
    'if [true,false] {1} else {2}',
    'let xs=[1,2]\nif xs<2 {1} else {0}',
    'function f(x: list<boolean>) {if x {1} else {2}}\nf([true,false])',
    'let flag=false and [true,false]\nflag',
    'let flags=[true,false]\ntrue or flags',
    'RuntimeError("bad")\nprint("after")',
    ...['<', '<=', '>', '>='].map((op) => '1 ' + op + ' 2 ' + op + ' 1'),
  ])('%s', (source) => {
    const result = compileEpsil('print("before")\n' + source, { structured: true });
    expect(result.kind).toBe('declined');
  });
});
