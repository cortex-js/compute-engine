import { compileEpsil } from '../../src/epsil/compile-program.js';
import { polynomialProvider } from '../../src/epsil/machine-polynomials.js';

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
    polynomialProvider(new Map([[0, 'x']]), new Map([['Expand', 'recursive']]))
  ).toThrow(/Missing symbolic service/);
});

test('a closed scalar formula keeps its numerical kernel', () => {
  const program = compile('let p=(x+1)^2\nreplaceAll(evaluate(p),Rule(x,2))');
  expect(program.selection?.entries.map((x) => x.route)).toContain('formula');
  expect(program.link().run()).toBe(9);
});

test('runtime ownership is local to each link', () => {
  const [a, c] = Object.values(polynomialProvider(
    new Map([[0, 'x'], [1, 'x']]), new Map()
  ));
  const b = polynomialProvider(new Map([[0, 'x']]), new Map())[0];
  expect(Object.isFrozen(a.variable)).toBe(true);
  expect(() => c.substitute(a.variable, 1)).toThrow(TypeError);
  expect(() => b.substitute(a.variable, 1)).toThrow(TypeError);
});

test.each([
  'simplify(p,x>0)',
  'replaceAll(evaluate(p),Rule(y,1))',
  'replaceAll(evaluate(p),Rule(x,print(1)))',
  'replaceAll(evaluate(p),Rule(x,x))',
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
  ['[coefficientList(x-x,x),coefficientList(y^2,y)]', [[0, 0], [1, 0, 0]]],
  ['let p=polynomial([2,3],x)\nlet q=polynomial(coefficientList(p,x),y)\nreplaceAll(evaluate(q),Rule(y,4))', 11],
] as const)('numerical exits separate symbolic uses in %s', (source, value) => {
  expect(compile(source).link().run()).toEqual(value);
});

test.each([
  'let a=p\ncoefficientList(a+q,x)',
  'f(t)=t+1\n[coefficientList(f(p),x),coefficientList(f(q),y)]',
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
  expect(result.message).toMatch(/rule for the polynomial coordinate/);
  expect(source.slice(...result.range)).toBe(bad);
});
