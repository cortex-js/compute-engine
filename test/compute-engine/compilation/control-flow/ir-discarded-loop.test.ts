import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

// The traversal in monkey-interpreter.epsil's compileNode. A leaf emits
// a value, a group ends in a loop, and the caller observes only the state.
const visitor = `
  type Output = object{digits: integer}
  type Tree = leaf(v: integer) | group(children: list<Tree>)
  function walk(o: Output, t: Tree) {
    match t {
      group(ss) => { for s in ss { walk(o, s) } }
      leaf(k) => { o.digits = 10 * o.digits + k; o.digits }
    }
  }
  function visit(o: Output) {
    walk(o, group([leaf(1), group([leaf(2), leaf(3)])]))
    o.digits
  }
`;

function setup(source = visitor) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, source + '\nOutput(digits: 0)');
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return (name: string) => ce.function(name, [value]);
}

test.each([false, true])('recursive match preserves effects, folding %s', (fold) => {
  const call = setup()('visit');
  const reference = setup()('visit');
  const code = compile(call, { fallback: false, constantFold: fold });
  for (const digits of [123, 123123]) {
    expect(reference.evaluate().re).toBe(digits);
    expect(code.run!({})).toBe(digits);
  }
});

test('nested passes still share the iteration budget', () => {
  const code = compile(setup()('visit'), {
    fallback: false,
    constantFold: false,
    iterationBudget: 2,
  });
  expect(() => code.run!({})).toThrow(/iterationBudget/);
});

const branches = `
  type Output = object{digits: integer}
  function count(o: Output, n: integer) {
    if n == 0 { o.digits = o.digits + 1; o.digits }
    else { for i in 1..2 { count(o, n - 1) } }
  }
  function visit(o: Output) { count(o, 2); o.digits }
  function read(o: Output) { count(o, 2); count(o, 0) }
`;

const options = { fallback: false, constantFold: false } as const;

test('a final conditional can run as a statement', () => {
  expect(compile(setup(branches)('visit'), options).run!({})).toBe(4);
});

test('a later value reader cannot reuse a statement call', () => {
  const call = setup(branches)('read');
  expect(call.evaluate().re).toBe(5);
  expect(() => compile(call, options)).toThrow(/value of a `Loop`/);
});

test('the recursive call itself cannot read a discarded result', () => {
  const call = setup(branches.replace(
    'count(o, n - 1)',
    'o.digits = count(o, n - 1) + 1'
  ))('visit');
  expect(() => compile(call, options)).toThrow(/loop result|value of a `Loop`/);
});

test('a mapped invocation cannot use the scalar statement specialization', () => {
  const source = branches
    .replace('n: integer', 'n: broadcastable<integer>')
    .replace('count(o, 2)', 'count(o, [1, 2])');
  const call = setup(source)('visit');
  expect(call.evaluate().re).toBe(6);
  expect(() => compile(call, options)).toThrow(/mapped call/);
});

test('discarding the result still checks an explicit result annotation', () => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(
    ce,
    visitor.replace('t: Tree) {', 't: Tree) -> nothing {') +
      '\nOutput(digits: 0)'
  );
  expect(diagnostics.some((d) => d.severity === 'error')).toBe(true);
  const call = ce.function('visit', [value]);
  expect(() => compile(call, options)).toThrow(/declared result/);
});
