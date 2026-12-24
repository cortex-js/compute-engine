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
    polynomialProvider('x', new Map([['Expand', 'recursive']]))
  ).toThrow(/Missing symbolic service/);
});

test('a closed scalar formula keeps its numerical kernel', () => {
  const program = compile('let p=(x+1)^2\nreplaceAll(evaluate(p),Rule(x,2))');
  expect(program.selection?.entries.map((x) => x.route)).toContain('formula');
  expect(program.link().run()).toBe(9);
});

test('runtime ownership is local to each link', () => {
  const a = polynomialProvider('x', new Map());
  const b = polynomialProvider('x', new Map());
  expect(Object.isFrozen(a.variable)).toBe(true);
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
