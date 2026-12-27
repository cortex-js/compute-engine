import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { symbolicProvider } from '../../src/epsil/machine-symbolic.js';

function compile(source: string) {
  const result = compileEpsil(source, {
    structured: true,
    inspectSelection: true,
  });
  if (result.kind !== 'compiled') throw Error(result.message);
  return result.program;
}

test('one lexical value feeds symbolic and numerical consumers', () => {
  const program = compile(
    'let p=polynomial([1,2,1],x)\nlet q=simplify(expand(p))\n' +
      '[coefficientList(q,x),replaceAll(evaluate(q),Rule(x,3))]'
  );
  for (const name of [
    'Polynomial',
    'Expand',
    'Simplify',
    'CoefficientList',
    'ReplaceAll',
  ])
    expect(program.selection?.entries).toContainEqual(
      expect.objectContaining({ name, route: 'injected-core' })
    );
  const entry = program.link();
  expect(entry.run()).toEqual([[1, 2, 1], 16]);
  expect(entry.run()).toEqual([[1, 2, 1], 16]);
});

test('sampling preserves the captured expression across calls', () => {
  const program = compile(
    'let p=polynomial([1,2],x)\nf(t:real)=replaceAll(evaluate(p),Rule(x,t))\n[f(0),f(3)]'
  );
  expect(program.link().run()).toEqual([2, 5]);
});

test('substitution preserves collection shape and fractional results', () => {
  const program = compile(
    'let p=polynomial([1,2],x)\nlet ps=[p+k for k in 1..3]\n' +
      '[replaceAll(evaluate(simplify(ps)),Rule(x,3)),replaceAll(evaluate(p/2),[Rule(x,3)])]'
  );
  expect(program.link().run()).toEqual([[6, 7, 8], 2.5]);
});

test('linking checks the installed symbolic contract', () => {
  expect(() =>
    symbolicProvider(new Map([[0, 'x']]), new Map([['Expand', 'coefficients']]))
  ).toThrow(/Missing symbolic service/);
});

test('a closed scalar formula keeps its numerical kernel', () => {
  const program = compile('let p=(x+1)^2\nreplaceAll(evaluate(p),Rule(x,2))');
  expect(program.selection?.entries.map((x) => x.route)).toContain('formula');
  expect(program.link().run()).toBe(9);
});

test('runtime ownership is local to each link', () => {
  const a = symbolicProvider(new Map([[0, 'x'], [1, 'x']]), new Map());
  const b = symbolicProvider(new Map([[0, 'x']]), new Map());
  expect(Object.isFrozen(a.variables[0])).toBe(true);
  expect(a.variables[1].toString()).toBe('x');
  expect(a.variables[0].same(a.variables[1])).toBe(false);
  expect(() => a.substitute(a.variables[1], [0], 1)).toThrow(TypeError);
  expect(a.substitute(a.variables[1], [1], 2)).toBe(2);
  expect(() => b.substitute(a.variables[0], [0], 1)).toThrow(TypeError);
});

test.each([
  'simplify(p,x>0)',
  'replaceAll(evaluate(p),Rule(y,1))',
  'replaceAll(evaluate(p),Rule(x,print(1)))',
  'simplify(p)',
])('declines unsupported or escaping use %s', (use) => {
  const source = 'let p=polynomial([1,2],x)\n' + use;
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test('independent coordinates retain their own consumers and a numerical kernel', () => {
  const program = compile(`let p=polynomial([1,2],x)
let q=polynomial([2,0,3],y)
let r=(z+1)^2
let s=simplify(p)
[coefficientList(s,x),coefficientList(q,y),
 replaceAll(evaluate(s),Rule(x,3)),replaceAll(evaluate(q),Rule(y,4)),
 replaceAll(evaluate(r),Rule(z,2))]`);
  const entries = program.selection!.entries;
  expect(entries.some((e) => e.route === 'formula')).toBe(true);
  expect(entries.filter((e) =>
    e.name === 'ReplaceAll' && e.route === 'injected-core'
  )).toHaveLength(2);
  const entry = program.link();
  for (let i = 0; i < 2; i++)
    expect(entry.run()).toEqual([[1, 2], [2, 0, 3], 5, 35, 9]);
});

test.each([
  ['let p=x+1\ncoefficientList(p,x)\nlet q=y\ncoefficientList(q,y)', [1, 0]],
  ['[coefficientList(x-x,x),coefficientList(y^2,y)]', [[0], [1, 0, 0]]],
  ['let p=polynomial([2,3],x)\nlet q=polynomial(coefficientList(p,x),y)\nreplaceAll(evaluate(q),Rule(y,4))', 11],
] as const)('numerical exits separate symbolic uses in %s', (source, value) => {
  expect(compile(source).link().run()).toEqual(value);
});

test.each([
  'let a=p\ncoefficientList(a+q,x)',
  '[coefficientList(q,y),replaceAll(evaluate(p),Rule(y,1))]',
  '[coefficientList(p,x),q]',
  '[coefficientList(p,x),replaceAll(evaluate(q),Rule(y,print(1)))]',
])('rejects connected or unsafe uses before entry in %s', (use) => {
  const source = 'let p=polynomial([1,2],x)\nlet q=polynomial([2,3],y)\n' + use;
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test('a mapped parameter can return a handle or consume it numerically', () => {
  const program = compile(`let p=polynomial([1,2],x)
let ps=map(t=>expand(t+1),[p,p*2,3])
let q=polynomial([2,1],y)
[map(t=>replaceAll(evaluate(t),Rule(x,3)),ps),
 replaceAll(evaluate(q),Rule(y,2))]`);
  expect(program.link().run()).toEqual([[6, 11, 4], 5]);
});

test.each([
  'map(t=>t+1,[p,p])',
  'map(t=>sin(t),[p,p])',
  'replaceAll(evaluate(map(t=>t+1,p)),Rule(x,2))',
  'let ps=[p,p]\ncoefficientList(ps,x)',
  'let ps=map(t=>t+1,[p,p])\ncoefficientList(expandAll(ps),x)',
  'replaceAll(evaluate([p,"text"]),Rule(x,1))',
])('declines unsafe collection use %s', (use) => {
  const source = 'let p=polynomial([1,2],x)\n' + use;
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test('materialization leaves unrelated identities and rule order intact', () => {
  const program = compile(`let p=polynomial([1,2],x)
let d=D(exp(sin(z)),z)
[coefficientList(p,x),d==cos(z)*exp(sin(z)),
 replaceAll(evaluate(a-b),[Rule(b,3),Rule(a,5)])]`);
  expect(program.link().run()).toEqual([[1, 2], true, 2]);
});

test('a mismatched rule identifies the failing consumer', () => {
  const bad = 'replaceAll(evaluate(p),Rule(y,1))';
  const source = 'let p=polynomial([1,2],x)\n[coefficientList(p,x),' + bad + ']';
  const result = compileEpsil(source, { structured: true });
  if (result.kind !== 'declined') throw Error(result.kind);
  expect(result.message).toMatch(/rule for each symbolic variable/);
  expect(source.slice(...result.range)).toBe(bad);
});

test('one helper has independent symbolic callers and a native caller', () => {
  const program = compile(`let p=polynomial([1,2],x)
let q=polynomial([2,3],y)
f(t)=t+1
[coefficientList(f(p),x),coefficientList(f(q),y),f(2)]`);
  expect(program.link().run()).toEqual([[1,3],[2,4],3]);
});

test.each([
  [`let p=polynomial([1,2],x)
let q=polynomial([2,3],y)
replaceAll(evaluate(sin(p)+q/(p+1)),[Rule(y,4),Rule(x,1)])`,
    Math.sin(3) + 11 / 4],
  [`let f=(sin(x)+y)/(x-y)
replaceAll(evaluate(f),Rule(y,1),Rule(x,2))`, Math.sin(2) + 1],
  [`let ps=map(t=>exp(t)+1,[x,y,0])
replaceAll(evaluate(ps),Rule(x,1),Rule(y,2))`, [Math.E+1,Math.exp(2)+1,2]],
  [`let ps=[polynomial([1,0],x),y,0]
replaceAll(evaluate(simplify(ps[2]+ps[1])),Rule(x,1),Rule(y,2))`, 3],
  [`function f(t){let z=sin(t)+y
z/(t+1)}
let p=f(x)
replaceAll(evaluate(p),Rule(x,1),Rule(y,2))`, (Math.sin(1)+2)/2],
  [`let p=polynomial([1,2],x)
f(t)=sin(t)+1
[f(0),replaceAll(evaluate(f(p)),Rule(x,1))]`, [1,Math.sin(3)+1]],
] as const)('materialized values agree with Core for %s', (source, expected) => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const result = executeEpsil(ce, source, { mode: 'interpret' });
  expect(result.diagnostics).toEqual([]);
  const values = result.value.N();
  const target = Array.isArray(expected)
    ? expected.map((v) => expect.closeTo(v, 13))
    : expect.closeTo(expected as number, 13);
  expect(values.json).toEqual(Array.isArray(target) ? ['List', ...target] : target);
  const program = compile(source);
  expect(program.selection?.entries).toContainEqual(
    expect.objectContaining({ name: 'ReplaceAll', route: 'injected-core' })
  );
  const entry = program.link();
  expect(entry.run()).toEqual(target);
  expect(entry.run()).toEqual(target);
});

test.each([
  'replaceAll(evaluate(p+q),Rule(x,1))',
  'replaceAll(evaluate(sin(p)+q),[Rule(x,1),Rule(y,print(2))])',
  'coefficientList(sin(p),x)',
  'coefficientList(1/(p+1),x)',
  'let ps=[p,q]\nps[1]',
  'let ps=[p,q]\nps[1]=q\nreplaceAll(evaluate(ps),Rule(x,1),Rule(y,2))',
])('rejects an open or unsupported symbolic operation %s', (body) => {
  const source = 'let p=polynomial([1,2],x)\nlet q=polynomial([2,3],y)\n' + body;
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test('a structural consumer needs neither a constructor nor a rule', () => {
  const program = compile('let p=expand((x+y)^2)\nisTrue(p==x^2+2*x*y+y^2)');
  expect(program.link().run()).toBe(true);
});

test('Core decides whether expansion descends into a list', () => {
  const logs: string[] = [];
  const entry = compile(`let ps=[(x+1)^2]
print(expand(ps))
print(expandAll(ps))
replaceAll(evaluate(ps),Rule(x,3))`).link({ log: (s) => void logs.push(s) });
  expect(entry.run()).toEqual([16]);
  expect(logs).toEqual(['[(x + 1)^2]', '[x^2 + 2x + 1]']);
});

test('closed scalar projections still use numerical kernels', () => {
  const program = compile(`let ps=[x,y,0]
replaceAll(evaluate(simplify(ps[2]+ps[1])),Rule(x,1),Rule(y,2))`);
  expect(program.selection?.entries.map((x) => x.route)).toContain('formula');
  expect(program.link().run()).toBe(3);
});

test('reciprocals and signed points sample as machine numbers', () => {
  const program = compile(`let p=polynomial([1,2],x)
[replaceAll(evaluate(p^-1),Rule(x,2)),
 replaceAll(evaluate(a/b),Rule(a,2),Rule(b,-1))]`);
  expect(program.link().run()).toEqual([0.25,-2]);
});

test('a transform preserves the expansion budget of each list element', () => {
  const program = compile(`let p=polynomial([1,0],x)
let ps=expand([(p^64)^2,y])
replaceAll(evaluate(ps[2]*p),Rule(x,1),Rule(y,2))`);
  expect(program.link().run()).toBe(2);
});

test.each([
  [
    'let h=Hold(x)\nlet p=x^2+2*x+1\n[replaceAll(evaluate(p),Rule(x,k)) for k in 1..4]',
    [4, 9, 16, 25],
  ],
  [
    'let h=Hold(y)\nreplaceAll(evaluate(x^2+2*y),[Rule(y,2),Rule(x,3)])',
    13,
  ],
  [
    'let h=Hold(x)\nlet p=x^2+1\nfunction f(k:real){replaceAll(evaluate(p),Rule(x,k))}\nf(2)',
    5,
  ],
] as const)('compiles a numerical point alongside quotations for %s', (source, expected) => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const result = executeEpsil(ce, source, { mode: 'interpret' });
  expect(result.diagnostics).toHaveLength(0);
  expect(result.value.json).toEqual(
    typeof expected === 'number' ? expected : ['List', ...expected]
  );
  const program = compile(source);
  expect(program.selection?.entries).toContainEqual(
    expect.objectContaining({ name: 'ReplaceAll', route: 'slice' })
  );
  const entry = program.link();
  expect(entry.run()).toEqual(expected);
  expect(entry.run()).toEqual(expected);
});

test('one expression supports both stored rules and numerical points', () => {
  const program = compile(
    'let p=x^2+1\nlet r=Rule(x,2)\n' +
      '[replaceAll(evaluate(p),r),replaceAll(evaluate(p),Rule(x,4)),head(p)===Add]'
  );
  const routes = program.selection?.entries
    .filter((x) => x.name === 'ReplaceAll')
    .map((x) => x.route);
  expect(routes).toEqual(['injected-core', 'slice']);
  expect(program.link().run()).toEqual([5, 17, true]);
});

test('an exact rule value stays available for structural inspection', () => {
  const program = compile(
    'let h=Hold(x)\nlet q=replaceAll(evaluate(x+1),Rule(x,1/3))\n' +
      '[head(q)===Rational,q]'
  );
  expect(program.link().run()).toEqual([true, 4 / 3]);
});

test.each([
  'let a=replaceAll(evaluate(y+1),Rule(y,3))',
  'let r=Rule(y,3)\nlet a=replaceAll(evaluate(y+1),r)',
])('prepares an independent integral alongside %s', (prefix) => {
  const source = prefix + '\n[a,integrate(x^2,(x,0,3))]';
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const ref = executeEpsil(ce, source, { mode: 'interpret' });
  expect(ref.diagnostics).toEqual([]);
  expect(ref.value.json).toEqual(['List', 4, 9]);
  const program = compile(source);
  expect(program.selection?.entries).toContainEqual(
    expect.objectContaining({ name: 'Integrate', route: 'prepared-core' })
  );
  const entry = program.link();
  expect(entry.run()).toEqual([4, 9]);
  expect(entry.run()).toEqual([4, 9]);
});

test('only the returned samples approximate the shared formula', () => {
  const source = `let r=Rule(y,3)
let a=replaceAll(evaluate(y+1),r)
let p=sin(x/250)
let b=replaceAll(evaluate(p),Rule(x,1))
[a,head(b)===Sin,continuedFraction(pi,4),
 [replaceAll(evaluate(p),Rule(x,k)) for k in 1..250]]`;
  const program = compile(source);
  expect(program.selection?.entries
    .filter((x) => x.name === 'ReplaceAll')
    .map((x) => x.route)).toEqual(['injected-core', 'injected-core', 'slice']);
  const entry = program.link();
  for (let run = 0; run < 2; run++) {
    const [a, exact, prefix, samples] = entry.run() as unknown[];
    expect([a, exact, prefix]).toEqual([4, true, [3, 7, 15, 1]]);
    expect(samples).toHaveLength(250);
    (samples as number[]).forEach((x, i) =>
      expect(x).toBeCloseTo(Math.sin((i + 1) / 250), 14)
    );
  }
});

test.each([
  ['let r=Rule(y,3)\nreplaceAll(evaluate(cos(x/3)),Rule(x,1))', Math.cos(1 / 3)],
  ['let q=Hold(y)\nreplaceAll(evaluate(floor(x/100*100)),Rule(x,29))', 29],
  ['let q=Hold(y)\n[head(t)===Rational for t in [replaceAll(evaluate(x/3),Rule(x,1))]]', [true]],
] as const)('respects the use of a point in %s', (source, expected) => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const ref = executeEpsil(ce, source, { mode: 'interpret' });
  expect(ref.diagnostics).toEqual([]);
  expect(ref.value.N().json).toEqual(typeof expected === 'number' ? expected : ['List', 'True']);
  expect(compile(source).link().run()).toEqual(expected);
});

test('a prepared number cannot replace a stored exact integral', () => {
  const source = 'let q=Hold(y)\nlet a=integrate(x,(x,0,1))\nhead(a)===Rational';
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test.each(['[sin(a),sin(a)]', '[sin(a) for k in 1..2]'])(
  'approximates both whole and elementwise formula results in %s',
  (result) => {
    const source = 'let p=x^2\nlet a=integrate(evaluate(p),(x,0,1))\n' + result;
    const expected = [Math.sin(1 / 3), Math.sin(1 / 3)];
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    const ref = executeEpsil(ce, source, { mode: 'interpret' });
    expect(ref.diagnostics).toEqual([]);
    expect(ref.value.N().json).toEqual(['List', ...expected]);
    expect(compile(source).link().run()).toEqual(expected);
  }
);
