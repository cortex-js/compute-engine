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

test.each(['', 'let r=Rule(y,3)\n'])(
  'an exact read leaves the numerical helper intact with prefix %j',
  (prefix) => {
    for (const print of ['', 'print(a)\n']) {
      const program = compile(
        prefix + 'let f=x/3\nlet a=f |> x -> 1\ng(t)=t*t+1\n' + print + 'g(N(a))'
      );
      const log = jest.fn();
      const entry = program.link({ log });
      for (let i = 0; i < 2; i++) expect(entry.run()).toBe(10 / 9);
      expect(log.mock.calls.flat()).toEqual(print ? ['1/3', '1/3'] : []);
      for (const name of ['Multiply', 'Add'])
        expect(program.selection?.entries).toContainEqual(
          expect.objectContaining({ name, route: 'slice' })
        );
    }
  }
);

test('a proven real helper emits its arithmetic only once', () => {
  const program = compile('g(t:real)=t*t+1\ng(N(2))');
  expect(program.link().run()).toBe(5);
  expect(
    program.selection?.entries.filter((e) => e.name === 'Multiply')
  ).toHaveLength(1);
});

test('the helper reads each argument once across scalar, list and complex calls', () => {
  const program = compile(
    'let f=x/3\nlet a=f |> x -> 1\nlet n=0\nfunction sample() scope {n+=1\na}\n' +
      'g(t)=t*t+1\nprint(a)\n[g(N(sample())),n,g(N([1,2])),g(N(1+i))]'
  );
  const log = jest.fn();
  const entry = program.link({ log });
  for (let i = 0; i < 2; i++)
    expect(entry.run()).toEqual([10 / 9, 1, [2, 5], { re: 1, im: 2 }]);
  expect(log.mock.calls.flat()).toEqual(['1/3', '1/3']);
});

test('an exact caller keeps its argument and result through the helper', () => {
  const log = jest.fn();
  const entry = compile(
    'let f=x/3\nlet a=f |> x -> 1\ng(t)=t*t+1\nprint(g(a))\ng(N(a))'
  ).link({ log });
  expect(entry.run()).toBe(10 / 9);
  expect(log.mock.calls).toEqual([['10/9']]);
});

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

test.each(['', 'let q=Hold(y)\n'])('a stored integral preserves exact structure with %s', (prefix) => {
  const source = prefix + 'let a=integrate(x,(x,0,1))\nprint(a)\nhead(a)===Rational';
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const lines: string[] = [];
  ce.effects = {console:{log: line => void lines.push(line), readLine: () => undefined}};
  const ref = executeEpsil(ce, source, {mode:'interpret'});
  expect(lines).toEqual(['1/2']);
  expect(ref.value.toString()).toBe('True');
  const log = jest.fn();
  const entry = compile(source).link({log});
  expect(entry.run()).toBe(true);
  expect(entry.run()).toBe(true);
  expect(log.mock.calls).toEqual([['1/2'],['1/2']]);
});

test.each([
  ['let a=integrate(x^2,(x,0,1))', '1/3', 1 / 3],
  ['let p=x^2\nlet a=integrate(p,(x,0,1))', '1/3', 1 / 3],
  ['const p=sin(x)\nlet a=integrate(evaluate(p),(x,0,1))', '1 - cos(1)', 1 - Math.cos(1)],
] as const)('prepares both observations of %s', (decl, text, value) => {
  const program = compile(decl + '\nprint("area",a)\n[a,N(a)]');
  expect(program.code).not.toContain('R.sym.');
  expect(program.selection?.entries).toContainEqual(
    expect.objectContaining({ name: 'Integrate', route: 'prepared-core' })
  );
  const log = jest.fn();
  const entry = program.link({ log });
  log.mockImplementationOnce(() => {
    expect(entry.run()).toEqual([value, value]);
  });
  expect(entry.run()).toEqual([value, value]);
  log.mockImplementationOnce(() => { throw Error('stop'); });
  expect(() => entry.run()).toThrow('stop');
  expect(entry.run()).toEqual([value, value]);
  expect(log.mock.calls.flat()).toEqual(Array(4).fill('area ' + text));
});

test('a prepared print still reads its binding before logging', () => {
  const source =
    'function show() console {print(a)}\nshow()\n' +
    'let a=integrate(x^2,(x,0,1))\nN(a)';
  const log = jest.fn();
  expect(() => compile(source).link({ log }).run()).toThrow(ReferenceError);
  expect(log).not.toHaveBeenCalled();
});

test('a later write or a second formula read keeps the live values', () => {
  const source = 'let p=x^2\nlet a=integrate(p,(x,0,1))\n';
  const log = jest.fn();
  for (const extra of ['a=2\nprint(a)', 'print(p)']) {
    const program = compile(source + 'print(a)\n' + extra + '\nN(a)');
    expect(program.link({ log }).run()).toBe(extra === 'print(p)' ? 1 / 3 : 2);
  }
  expect(log.mock.calls.flat()).toEqual(['1/3', '2', '1/3', 'x^2']);
});

test.each([
  ['let p=x^2', 'p', '1/3'],
  ['const p=x^2/2', 'evaluate(p)', '1/6'],
  ['let p=sin(x)', 'p', '1 - cos(1)'],
])('prepares a closed initializer once for %s', (decl, body, expected) => {
  const source =
    decl + '\nlet a=integrate(' + body + ',(x,0,1))\nprint(a)\n[a,p |> x -> 3]';
  const program = compile(source);
  expect(program.code).toContain('R.sym.constant(');
  expect(program.code).not.toContain('R.sym.run("Integrate"');
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const lines: string[] = [];
  ce.effects = {
    console: { log: (s) => void lines.push(s), readLine: () => undefined },
  };
  const ref = executeEpsil(ce, source, { mode: 'interpret' });
  expect(lines).toEqual([expected]);
  const log = jest.fn();
  const entry = program.link({ log });
  for (let i = 0; i < 2; i++) {
    const [area, sample] = entry.run() as number[];
    expect(area).toBeCloseTo(ref.value.at(1)!.N().re, 14);
    expect(sample).toBeCloseTo(ref.value.at(2)!.N().re, 14);
  }
  expect(log.mock.calls.flat()).toEqual([...lines, ...lines]);
});

test('a prepared integral still reads the binding when the helper runs', () => {
  const head = 'area(t)=integrate(p,(x,0,1))\n';
  const tail = '\nprint(a)\nN(a)';
  const log = jest.fn();
  const early = compile(head + 'let a=area(2)\nlet p=x^2' + tail);
  expect(() => early.link({ log }).run()).toThrow(ReferenceError);
  expect(log).not.toHaveBeenCalled();
  const ready = compile(head + 'let p=x^2\nlet a=area(2)' + tail);
  expect(ready.code).toContain('R.sym.constant(');
  expect(ready.link({ log }).run()).toBe(1 / 3);
  expect(log.mock.calls).toEqual([['1/3']]);
});

test.each([
  ['let x=5\nlet p=x^2', ['25']],
  ['let p=x^2\nfunction bump() scope {p=x^3}\nbump()', ['1/4']],
  ['function make() console {print(7)\nx^2}\nlet p=make()', ['7', '1/3']],
  ['let p=x^2\nassume(x>0)', ['1/3']],
])('keeps a context-dependent integral live for %s', (prefix, expected) => {
  const program = compile(prefix + '\nlet a=integrate(p,(x,0,1))\nprint(a)\nN(a)');
  expect(program.code).toContain('R.sym.run("Integrate"');
  const log = jest.fn();
  const entry = program.link({ log });
  entry.run();
  entry.run();
  expect(log.mock.calls.flat()).toEqual([...expected, ...expected]);
});

test.each(['x^2', 'p'])(
  'a second helper call does not erase an exact integral of %s',
  (body) => {
    const source =
      'let p=x^2\nlet a=integrate(' + body + ',(x,0,1))\n' +
      'function use(t) console {print(t)\nN(t)}\nuse(2)\nuse(a)';
    const log = jest.fn();
    const entry = compile(source).link({ log });
    expect(entry.run()).toBe(1 / 3);
    expect(log.mock.calls.flat()).toEqual(['2', '1/3']);
  }
);

test.each([
  'hold area(p)=integrate(p,(x,0,1))\nlet x=5\nlet a=area(x^2)',
  'let p=x=>x^2\nlet a=integrate(p,(x,0,1))',
  'area(p)=integrate(p,(x,0,1))\nlet a=area(x=>x^2)',
  'let p=x^2\narea(x)=integrate(p,(x,0,x))\nlet a=area(2)',
  'let p=x^2\narea(x)=integrate(p,(x,x+1,4))\nlet a=area(2)',
])('declines an unproved formula or integration bound before effects in %s', (body) => {
  const source = body + '\nprint(a)\nN(a)';
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test.each(['p', 'evaluate(p)'])(
  'a returned integral and substitutions into %s have independent uses',
  (body) => {
    const prefix = 'let p=x^2\nlet a=integrate(' + body + ',(x,0,1))\n';
    const result = '[a,p |> x -> 3,[p |> x -> k for k in 1..3]]';
    const expected = [1 / 3, 9, [1, 4, 9]];
    for (const use of ['', 'print(a)\n', 'let r=Rule(y,3)\n']) {
      const log = jest.fn();
      const entry = compile(prefix + use + result).link({ log });
      expect(entry.run()).toEqual(expected);
      expect(entry.run()).toEqual(expected);
      expect(log.mock.calls.flat()).toEqual(
        use === 'print(a)\n' ? ['1/3', '1/3'] : []
      );
    }
  }
);

test.each([
  ['let p=x^2\nlet a=integrate(p,(x,0,1))\nprint(first([a]))\nN(a)', '1/3'],
  ['let p=x^2\nlet a=integrate(evaluate(p),(x,0,1))\nlet s=sin(a)\nprint(s)\n1', 'sin(1/3)'],
  ['let p=x^2\np=x^3\nlet a=integrate(p,(x,0,1))\nprint(a)\nN(a)', '1/4'],
  ['area(p)=integrate(p,(x,0,1))\nlet a=area(x^2)\nprint(a)\nN(a)', '1/3'],
  ['let p=x^2\narea(t)=integrate(p,(x,0,t))\nlet a=area(2)\nprint(a)\nN(a)', '8/3'],
  ...['x^2', 'p'].map((body) => [
    'let p=x^2\nlet a=integrate(' + body + ',(x,0,1))\n' +
      'function use(t) console {print(t)\nN(t)}\nuse(a)',
    '1/3',
  ]),
])('preserves exact output before approximation in %s', (source, expected) => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const lines: string[] = [];
  ce.effects = { console: { log: (s) => void lines.push(s), readLine: () => undefined } };
  const ref = executeEpsil(ce, source, { mode: 'interpret' });
  expect(ref.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(lines).toEqual([expected]);
  const log = jest.fn();
  const entry = compile(source).link({ log });
  for (let i = 0; i < 2; i++) expect(entry.run()).toBe(ref.value.re);
  expect(log.mock.calls.flat()).toEqual([...lines, ...lines]);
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

test.each(['p', 'evaluate(p)'])('samples %s by value with or without a stored rule', (target) => {
  for (const prefix of ['', 'let r=Rule(y,3)\n']) {
    const program = compile(prefix + 'let p=sin(x/250)\n[replaceAll(' + target + ',Rule(x,k)) for k in 1..3]');
    const site = program.selection?.entries.find(x => x.name === 'ReplaceAll');
    expect(site?.route).toBe(prefix ? 'slice' : 'helper');
    const entry = program.link();
    for (const samples of [entry.run(),entry.run()])
      expect(samples).toEqual([1,2,3].map(k => Math.sin(k/250)));
  }
});

test.each(['p', 'evaluate(p)'])('preserves exact uses of a substitution into %s', (target) => {
  const point = 'replaceAll(' + target + ',Rule(x,1))';
  for (const body of ['print('+point+')\n1','let q='+point+'\nprint(q)\n1']) {
    const log = jest.fn();
    expect(compile('let p=x/3\n' + body).link({log}).run()).toBe(1);
    expect(log).toHaveBeenCalledWith('1/3');
  }
  expect(compile('let p=x/3\nlet q='+point+'\nhead(q)===Rational').link().run()).toBe(true);
  expect(compile('let p=x+1\nlet q=replaceAll('+target+',Rule(x,1/3))\nreplaceAll(q,Rule(y,3))').link().run()).toBe(4/3);
  expect(compile('let p=x+y\nlet q='+point+'\nreplaceAll(q,Rule(y,3))').link().run()).toBe(4);
});

test.each(['p', 'evaluate(p)'])('keeps the unsupplied coordinate of %s', (target) => {
  const source = `let p=x+y\nlet q=replaceAll(${target},Rule(x,1))\nq-y`;
  expect(compile(source).link().run()).toBe(1);
});

test.each(['p', 'evaluate(p)'])('preserves exact arithmetic before rounding %s', (target) => {
  const source = `let p=x/49\nlet q=replaceAll(${target},Rule(x,1))\n[floor(q*49),q*49==1]`;
  expect(compile(source).link().run()).toEqual([1, true]);
});

test('a second coordinate does not change the domain of an independent root',()=>{
  expect(compile('[replaceAll(evaluate(sqrt(x)),Rule(x,4)),replaceAll(evaluate(y+1),Rule(y,3))]').link().run()).toEqual([2,4]);
});

test.each([
  'f(t)=replaceAll(p,Rule(x,t))\nprint(f(1))',
  'let q=replaceAll(evaluate(p),Rule(x,1))\nf(t)=print(t)\nf(q)',
])('a function preserves an exact point for printing in %s', (body) => {
  const log = jest.fn();
  expect(compile('let p=x/3\n' + body + '\n1').link({log}).run()).toBe(1);
  expect(log).toHaveBeenCalledWith('1/3');
});

test.each(['p', 'evaluate(p)'])('reads the current value of %s before substituting', (target) => {
  const at = 'replaceAll('+target+',Rule(x,2))';
  expect(compile('let p=3\n'+at).link().run()).toBe(3);
  expect(compile('let p=x+1\np=x+2\n'+at).link().run()).toBe(4);
  expect(compile('let p=x+1\nreplaceAll('+target+',Rule(x,1/3))').link().run()).toBe(4/3);
  expect(compile('let p=sin(x/3)\n[head(p)===Sin,'+at+']').link().run()).toEqual([true,Math.sin(2/3)]);
});

test('structural observation of the model leaves sampling local', () => {
  const program = compile('let p=sin(x/3)\n[head(p)===Sin,[replaceAll(p,Rule(x,k)) for k in 1..3]]');
  expect(program.selection?.entries).toContainEqual(expect.objectContaining({name:'ReplaceAll',route:'slice'}));
  expect(program.link().run()).toEqual([true,[1,2,3].map(k => Math.sin(k/3))]);
});

test.each(['p','evaluate(p)'])('applies ordered rules to %s', (target) => {
  const prefix = 'let p=x+1\n';
  expect(compile('replaceAll(evaluate(x), Rule(x,1), Rule(x,2))').link().run()).toBe(1);
  expect(compile(prefix+'replaceAll('+target+',Rule(x,2),Rule(x,3))').link().run()).toBe(3);
  expect(compile(prefix+'let n=2\nn+=3\nreplaceAll('+target+',Rule(x,n))').link().run()).toBe(6);
});

test.each([
  ['print([q for i in 1..2])', '[1/3,1/3]'],
  ['print(if true {q} else {0})', '1/3'],
  ['print(first([q]))', '1/3'],
  ['f(t)=print([t])\nf(q)', '[1/3]'],
  ['f(t)=t\nprint(f(q))', '1/3'],
  ['function f(t) console {print(t)\nt+1}\nf(q)', '1/3'],
] as const)('exact local arguments reach %s', (body,expected) => {
  const log=jest.fn();
  const entry=compile('let p=x/3\nlet q=replaceAll(p,Rule(x,1))\n'+body+'\n1').link({log});
  expect(entry.run()).toBe(1);
  expect(log.mock.calls).toEqual([[expected]]);
});

test.each([
  'f(t)=t\nprint(f(q))\nprint(f(2))',
  'function f(t) console {print(t)\nt+1}\nf(q)\nf(2)',
])('different callers preserve exact local arguments for %s', body=>{
  const log=jest.fn();
  const entry=compile('let p=x/3\nlet q=replaceAll(p,Rule(x,1))\n'+body+'\n1').link({log});
  expect(entry.run()).toBe(1);
  expect(log.mock.calls).toEqual([['1/3'],['2']]);
});

test.each(['for v in [replaceAll(evaluate(f),Rule(x,1))] {print(v)}',
'for v in [replaceAll(f,Rule(x,1))] {print(v)}',
'let show=v=>print(v)\nshow(replaceAll(f,Rule(x,1)))'])('preserves exact values beyond a direct consumer in %s', body=>{
  const log=jest.fn();
  expect(compile('let f=x/3\n'+body+'\n1').link({log}).run()).toBe(1);
  expect(log.mock.calls).toEqual([['1/3']]);
});

test('a prepared exact integral leaves independent integer digits intact',()=>{
  const log=jest.fn();
  expect(compile('print(integrate(x^2,(x,0,1)))\nprint(sum(integerDigits(100!)))\n1').link({log}).run()).toBe(1);
  expect(log.mock.calls).toEqual([['1/3'],['648']]);
});

test.each(['f','evaluate(f)'])('a rule list outside a model helper applies to %s', target=>{
  expect(compile('let f=x+y\nlet v=[x,y]\nlet p=[1,2]\nreplaceAll('+target+',[Rule(evaluate(v[i]),p[i]) for i in 1..length(v)])').link().run()).toBe(3);
});

test.each([
  ['print(replaceAll(evaluate(D(evaluate(x^2/3),x)),Rule(x,1)))', '2/3'],
  ['let fs=[x/3]\nprint(replaceAll(evaluate(fs[1]),Rule(x,1)))', '1/3'],
  ['function at(e) {replaceAll(evaluate(e),Rule(x,1))}\nprint(at(x/3))', '1/3'],
  ['let p=x/3\nlet ps=[1,2]\nprint(replaceAll(p,Rule(x,ps[1])))', '1/3'],
])('model inputs cannot override an exact observation in %s', (body, expected) => {
  const log=jest.fn();
  expect(compile(body+'\n1').link({log}).run()).toBe(1);
  expect(log.mock.calls).toEqual([[expected]]);
});

test.each(['p', 'evaluate(p)'])('an observed substitution into %s preserves a large integer', (target) => {
  const log = jest.fn();
  const source = 'let p=x^40\nlet q=replaceAll(' + target + ',Rule(x,3))\nprint(q)\n1';
  expect(compile(source).link({ log }).run()).toBe(1);
  expect(log).toHaveBeenCalledWith('12157665459056928801');
});

test('two substitutions delivered to the same printer both stay exact', () => {
  const source = 'let p=x^40\nprint([replaceAll(evaluate(p),Rule(x,2)),replaceAll(evaluate(p),Rule(x,3))])\n1';
  const log = jest.fn();
  expect(compile(source).link({ log }).run()).toBe(1);
  expect(log).toHaveBeenCalledWith('[1099511627776,12157665459056928801]');
});

test('a standalone requirement points to the exact use of a shared formula', () => {
  const exact = 'replaceAll(evaluate(p),Rule(x,2))';
  const source =
    'let p=x/3\nlet a=replaceAll(evaluate(p),Rule(x,1))\n' +
    'print(' + exact + ')\n[a,z]';
  const result = compileEpsil(source, {
    structured: true,
    inputs: { z: 'real' },
  });
  if (result.kind !== 'declined') throw Error(result.kind);
  expect(source.slice(...result.range)).toBe(exact);
});

test.each([
  ['print(abs(a))', ['1/3']],
  ['function f(){a}\nlet g=f\nprint(g())', ['1/3']],
  ['function show(v) console {print(v+v)}\nshow(a)\nshow(a)', ['2/3','2/3']],
  ['print({v: a})', ['{"v" -> 1/3}']],
  ['let t:number=0\nt=a\nprint(t)', ['1/3']],
  ['function show(v) console {print(v)\nprint(v)}\nshow(a)', ['1/3', '1/3']],
] as const)('preserves a closed value through %s', (use, expected) => {
  const source = 'let a=integrate(x^2,(x,0,1))\n' + use + '\n1';
  const log = jest.fn();
  expect(compile(source).link({ log }).run()).toBe(1);
  expect(log.mock.calls.flat()).toEqual(expected);
});
