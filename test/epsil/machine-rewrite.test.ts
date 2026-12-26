import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

function compile(source: string, experimentalWords = false) {
  const unit = compileEpsil(source, { structured: true, experimentalWords });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  return unit.program;
}

test.each([
  'function f(x: real) { x+x+1 }\nlet h=Hold(1/3)\nisTrue(f(2)==5 and f(ReleaseHold(h))==5/3)',
  'function f(x: real) { x<1 }\nlet h=Hold(1/3)\nisTrue(f(ReleaseHold(h)))',
  'function f(x: real) { (x+1)/3 }\nlet h=Hold(y)\nlet v=f(1)\nhead(v)===Rational',
  'let h=Hold(y)\n1<2',
  'isTrue(p or not p)',
  'isTrue(map(isTautology,[true,false])==[true,false])',
  'let quoted=Hold(p or not p)\nisTautology(ReleaseHold(quoted))',
  'let f=Hold(p and q)\nisSatisfiable(ReleaseHold(f))',
  'isTautology(equivalent(toCNF(not(p and q)),not p or not q))',
  'isTautology(equivalent(toDNF(xor(p,q)),(p and not q) or (q and not p)))',
  'let n=0\nfunction tick() scope {n+=1\ntrue}\nlet h=Hold(x)\nlet ok=(x==1) or true or tick()\nisTrue(ok and n==0)',
  'let n=0\nfunction tick() scope {n+=1\ntrue}\nlet ok=p and false and tick()\nisTrue(not ok and n==0 and isTautology(p or not p))',
  'let f=Hold(p)\nisTrue((ReleaseHold(f) or true) and (2/3<1))',
  'let a=2\nhold f(e)=[tail(e)]\nisTrue(length(f(a+1))==2)',
  'let a=3\nhold f(e)=head(e)\nf(a)===Integer',
  'let h=Hold(2/3)\nisTrue(ReleaseHold(h)<1)',
  'let h=Hold(sqrt(2))\nisTrue(ReleaseHold(h)>1)',
  'let n=1\nlet r=Rule(x,n)\nn=5\nisTrue(replaceAll(x,r)==1)',
  'hold f(e)=head(e)\nf(sin(1))===Sin',
  'hold f(e)=head(e)\nf(1+2)===Integer',
  'hold f(e)=head(e)\nf(exp(x))===Power',
  'let a=3\nlet h=Hold(a+1)\nf(a)=ReleaseHold(h)\nf(7)==8',
  'let a=3\nlet h=Hold(evaluate(a)+1)\na=7\nReleaseHold(h)==4',
  'let a=2\nlet h=Hold(Hold(evaluate(a)))\na=7\nReleaseHold(ReleaseHold(h))==7',
  'let a=Hold(x+1)\nisSame(ReleaseHold(a),x+1)',
  'let p=x+1\nreplaceAll(p,Rule(x,3))===p',
  'let p=2\nisTrue(replaceAll(p+1,Rule(x,4))==3)',
  'let n=1\nlet r=Rule(sin(_u),0,u=>u>n)\nisTrue(replaceAll(sin(2),r)==0)',
  'replaceAll(f(1,2,3),Rule(f(__xs),g(__xs)))===g(1,2,3)',
  'isTrue(replaceAll(x+y,[Rule(x,y),Rule(y,2)])==y+2)',
  'isTrue(fixedPoint(t=>replaceAll(evaluate(t),[Rule(x,y),Rule(y,2)]),x)==2)',
  'let r=[x,x+1]\nisTrue(replaceAll(evaluate(map(t=>t+1,r)),Rule(x,3))==[x+1,x+2])',
  'let r=[x,x+1]\nisTrue(replaceAll(evaluate([t+1 for t in r]),Rule(x,3))==[x+1,x+2])',
  'isTrue(replaceAll(evaluate(map(t=>t+1,[x,x+1])),Rule(x,3))==[4,5])',
  'let r=[x,x+1]\nlet q=map(t=>t+1,r)\nisTrue(replaceAll(evaluate(q),Rule(x,3))==[4,5])',
])('agrees with the interpreter twice for %s', (source) => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const result = executeEpsil(ce, source, { mode: 'interpret' });
  expect(result.diagnostics).toHaveLength(0);
  expect(result.value.toString()).toBe('True');
  const linked = compile(source).link();
  expect(linked.run()).toBe(true);
  expect(linked.run()).toBe(true);
});

test.each(['==', '==='])('checks every operand in a %s chain', (op) => {
  const source = 'let h=Hold(x)\nisTrue(1' + op + '1' + op + '2)';
  expect(compile(source).link().run()).toBe(false);
});

test('logs text for private exact numbers', () => {
  const log = jest.fn();
  compile('let h=Hold(1/3)\nprint(ReleaseHold(h))\nisTrue(true)')
    .link({ log })
    .run();
  expect(log).toHaveBeenCalledWith('1/3');
});

test('a held argument is not run until read', () => {
  const log = jest.fn();
  const linked = compile('hold f(e)=1\nf(print(2))==1').link({ log });
  expect(linked.run()).toBe(true);
  expect(log).not.toHaveBeenCalled();
});

test.each([
  'let h=Hold(x+1)\nh',
  'let a=2\nhold f(e)=[tail(e),0]\nlength(f(a+1))==3',
  'let h=Hold(x)\nisTrue((match f(1,2) {f(__xs)=>apply(Add,...xs)\n_=>0})==3)',
  'let h=Hold(x+1)\nReleaseHold(h)',
  'hold f(u,bind v)=u\nlet x=3\nf(x+1,x)===4',
  'hold f(e)=e\nlet g=f\ng(2)==2',
  'isTrue(replaceAll(x,Rule(_u,0,u=>print(u)))==0)',
  'let n=1\nlet r=Rule(sin(_u),0,u=>u>n)\nn=5\nisTrue(replaceAll(sin(2),r)==0)',
])('declines unproved syntax or storage for %s', (source) => {
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test.each([false, true])(
  'rewrite application replays with words=%s',
  (words) => {
    const source = readFileSync(
      join(__dirname, 'applications', 'rewrite-rules-and-transforms.epsil'),
      'utf8'
    );
    const log = jest.fn();
    const linked = compile(source, words).link({ log });
    for (let i = 0; i < 2; i++)
      expect(linked.run()).toBe('144 passed, 0 failed');
    expect(log).not.toHaveBeenCalled();
  },
  60000
);

test('concrete comparisons keep native short circuit alongside quotations', () => {
  const program = compile('let q=Hold(x)\nisTrue(1<2 and 2<3)');
  expect(program.code).toContain('&&');
  expect(program.code).not.toContain('R.logical(');
  expect(program.link().run()).toBe(true);
});

test.each(['symbol("p")', 'let f=toCNF(p or q)\n[[f]]'])(
  'keeps open propositions inside the runtime for %s',
  (source) => {
    const entry = compile(source).link();
    expect(() => entry.run()).toThrow('Open symbolic result.');
  }
);

const total = `function total(x: real) {
  let t=0
  for i in 1..1000 { t += x*i+1 }
  t
}
`;

test('a separate quotation keeps the numerical loop in one slice', () => {
  const unit = compileEpsil(
    total +
      'let q=Hold(2+3)\nlet v=total(2)\nisTrue(v==1002000 and ReleaseHold(q)==5)',
    { structured: true, inspectSelection: true }
  );
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const { program } = unit;
  expect(program.selection?.entries).toContainEqual(
    expect.objectContaining({ name: 'Loop', route: 'slice' })
  );
  expect(program.code).toContain('R.sym.raw');
  expect(program.code).not.toContain('R.sym.run("Multiply"');
  const linked = program.link();
  expect(linked.run()).toBe(true);
  expect(linked.run()).toBe(true);
});

test('direct machine parameters keep comparisons native', () => {
  const program = compile(
    'function inside(x: real) { x>0 and x<3 }\nlet h=Hold(y)\nisTrue(inside(2))'
  );
  expect(program.code).toContain('&&');
  expect(program.code).not.toContain('R.logical(');
  expect(program.link().run()).toBe(true);
});

test('reading a held parameter does not inject another Core call', () => {
  const unit = compileEpsil('hold f(e)=head(e)\nf(1+2)===Integer', {
    structured: true,
    inspectSelection: true,
  });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  expect(unit.program.link().run()).toBe(true);
  expect(unit.program.selection?.entries.map((x) => x.name)).toEqual([
    'Add',
    'Same',
  ]);
});
