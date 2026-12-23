import type { Expression } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';
import { ScalarCatalog } from '../../src/epsil/machine-catalog.js';

function build(source: string, catalog: ScalarCatalog) {
  return compileEpsil(source, {
    structured: true,
    inspectSelection: true,
    inputs: { x: 'real', y: 'real' },
    catalog,
  });
}

function compiled(source: string, catalog: ScalarCatalog) {
  const result = build(source, catalog);
  if (result.kind !== 'compiled') throw new Error(result.message);
  return result.program;
}

const predicate = {
  signature: '(real) -> boolean',
  evaluate: ([x]: readonly Expression[]) => x.re > 1 ? x.engine.True : x.engine.False,
};

function family(name: string, member = predicate, factory?: () => (x: number) => boolean) {
  return new ScalarCatalog({
    contract: 'scalar-v1',
    definitions: { [name]: member },
    cases: {
      [name]: [-0, Number.MAX_VALUE].map((x) => ({
        args: [x],
        expected: member.signature.endsWith('real') ? x : x > 1,
      })),
    },
    native: factory
      ? [{ name, arity: 1, result: 'boolean', abi: 1, create: factory }]
      : undefined,
  });
}

test.each(['aboveTrial', 'anotherPredicate'])(
  'a fresh definition %s runs on one link without static calls',
  (name) => {
    const evaluate = jest.fn(predicate.evaluate);
    const catalog = family(name, { ...predicate, evaluate });
    const source = name + '(x)';
    const program = compiled(source, catalog);
    expect(program.services).toEqual(['scalars']);
    expect(program.selection?.entries).toContainEqual(expect.objectContaining({
      name, route: 'injected-core', implementation: 'core/' + name + '/0',
    }));
    expect(program.code).not.toContain(name);
    const { run } = program.link({ scalars: catalog.provider() });
    expect(evaluate).not.toHaveBeenCalled();
    for (const x of [2, -0, 1, Number.MAX_VALUE]) {
      const reference = family(name).engine();
      reference.jit = 'off';
      reference.declare('x', 'real');
      reference.assign('x', x);
      const { value } = executeEpsil(reference, source, { mode: 'interpret' });
      expect(value?.json).toBe(x > 1 ? 'True' : 'False');
      expect(run({ x, y: 0 })).toBe(value?.json === 'True');
    }
    expect(evaluate).toHaveBeenCalledTimes(4);
  }
);

test('one retained native implementation, two reached sites and no Core', () => {
  const evaluate = jest.fn(predicate.evaluate);
  const native = jest.fn((x: number) => x > 1);
  const factory = jest.fn(() => native);
  const catalog = family('aboveTrial', { ...predicate, evaluate }, factory);
  const source = 'print(1)\n[aboveTrial(x),aboveTrial(y)]';
  const program = compiled(source, catalog);
  const log = jest.fn();
  expect(() => program.link({ log, scalars: catalog.provider({ native: false }) }))
    .toThrow(/native/);
  expect(log).not.toHaveBeenCalled();
  const { run } = program.link({ log, scalars: catalog.provider({ core: false }) });
  expect(factory).toHaveBeenCalledTimes(1);
  expect(run({ x: 2, y: 1 })).toEqual([true, false]);
  expect(native.mock.calls).toEqual([[2], [1]]);
  expect(evaluate).not.toHaveBeenCalled();
  expect(log.mock.calls).toEqual([['1']]);
  expect(program.selection?.entries.filter((e) => e.route === 'native')).toHaveLength(2);
  const general = family('aboveTrial', { ...predicate, evaluate });
  const otherLog = jest.fn();
  const generalRun = compiled(source, general).link({
    log: otherLog, scalars: general.provider(),
  });
  expect(generalRun.run({ x: 2, y: 1 })).toEqual([true, false]);
  expect(otherLog.mock.calls).toEqual(log.mock.calls);
  expect(evaluate).toHaveBeenCalledTimes(2);
});

test('an additional arm uses the existing adapter and preserves argument order', () => {
  const catalog = new ScalarCatalog({
    contract: 'scalar-v1',
    definitions: {
      aboveTrial: {
        signature: '((real) -> boolean) & ((real, real) -> boolean)',
        evaluate: ([x, y]) => x.re > (y?.re ?? 1) ? x.engine.True : x.engine.False,
      },
    },
    cases: { aboveTrial: [
      { args: [0], expected: false },
      { args: [2, 3], expected: false },
    ] },
    native: [{
      name: 'aboveTrial', abi: 1, result: 'boolean', arity: 1,
      create: () => (x) => x > 1,
    }],
  });
  catalog.validate();
  const program = compiled('[aboveTrial(x), aboveTrial(y,x)]', catalog);
  const routes = program.selection?.entries.filter((e) => e.name === 'aboveTrial');
  expect(routes?.map((e) => e.route)).toEqual(['native', 'injected-core']);
  expect(() => program.link({ scalars: catalog.provider({ core: false }) }))
    .toThrow(/Core/);
  expect(program.link({ scalars: catalog.provider() }).run({ x: 3, y: 2 }))
    .toEqual([true, false]);
});

test('a numeric result crosses a nested arithmetic boundary without folding', () => {
  const catalog = family('passReal', {
    signature: '(real) -> real',
    evaluate: ([x]) => x,
  });
  const { run } = compiled('[passReal(x), passReal(y)+1]', catalog)
    .link({ scalars: catalog.provider() });
  expect(run({ x: -0, y: 2 })).toEqual([-0, 3]);
  expect(run({ x: Number.MIN_VALUE, y: 3 })).toEqual([Number.MIN_VALUE, 4]);
});

test('skipped branches, shadowing, and declined intermediate inputs', () => {
  const evaluate = jest.fn(predicate.evaluate);
  const catalog = family('aboveTrial', { ...predicate, evaluate });
  const source = 'if x>0 {aboveTrial(x)} else {false}';
  const { run } = compiled(source, catalog).link({ scalars: catalog.provider() });
  expect(run({ x: -2, y: 0 })).toBe(false);
  const local = compiled('function aboveTrial(t){t+2}\naboveTrial(x)', catalog);
  expect(local.services).toEqual([]);
  expect(local.link().run({ x: 2, y: 0 })).toBe(4);
  for (const arg of ['x*x', '1', 'x+1'])
    expect(build('print(1)\naboveTrial(' + arg + ')', catalog).kind).toBe('declined');
  expect(evaluate).not.toHaveBeenCalled();
});

test('invalid links and inputs fail before effects', () => {
  const catalog = family('aboveTrial');
  const log = jest.fn();
  const program = compiled('print(1)\naboveTrial(x)', catalog);
  for (const scalars of [undefined, family('aboveTrial').provider(), catalog.provider({ core: false })])
    expect(() => program.link({ scalars, log })).toThrow();
  const { run } = program.link({ log, scalars: catalog.provider() });
  expect(() => run({ x: Infinity, y: 0 })).toThrow(/finite/);
  catalog.retire();
  expect(() => run({ x: 4, y: 0 })).toThrow(/Stale/);
  expect(log).not.toHaveBeenCalled();
});

test.each(['throw', 'wrong result'])('provider %s reports the reached site once', (failure) => {
  const evaluate = jest.fn(([x]: readonly Expression[]) => {
    if (failure === 'throw') throw new Error('stop');
    return x;
  });
  const catalog = family('aboveTrial', { ...predicate, evaluate });
  const log = jest.fn();
  const { run } = compiled('print(1)\naboveTrial(x)\nprint(2)', catalog)
    .link({ log, scalars: catalog.provider() });
  for (let i = 0; i < 2; i++) {
    try {
      run({ x: 1, y: 0 });
      throw new Error('Expected failure.');
    } catch (error) {
      expect(error).toMatchObject({ range: [9, 22] });
      (error as { range: number[] }).range[0] = 0;
    }
  }
  expect(log.mock.calls).toEqual([['1'], ['1']]);
  expect(evaluate).toHaveBeenCalledTimes(2);
});

test.each(['Length', 'Sin', 'sin', 'length', 'constructor'])(
  'cannot replace %s', (name) => expect(() => family(name)).toThrow(/Reserved/)
);

test('cancellation before entry and at a reached call never retries', () => {
  const abort = new AbortController();
  const evaluate = jest.fn(predicate.evaluate);
  const catalog = family('aboveTrial', { ...predicate, evaluate });
  const log = jest.fn(() => abort.abort());
  const { run } = compiled('print(1)\naboveTrial(x)', catalog)
    .link({ log, scalars: catalog.provider({ signal: abort.signal }) });
  expect(() => run({ x: 1, y: 0 })).toThrow(/Scalar service/);
  expect(() => run({ x: 1, y: 0 })).toThrow(/abort/i);
  expect(log).toHaveBeenCalledTimes(1);
  expect(evaluate).not.toHaveBeenCalled();
});

test('a family cannot silently add untested arms or a held definition', () => {
  expect(() => family('trial', {
    ...predicate, signature: '(real, real) -> boolean',
  })).toThrow(/tested/);
  const held = { ...predicate, lazy: true };
  expect(() => family('trial', held)).toThrow(/synchronous/);
  expect(() => family('trial', {
    ...predicate, signature: '(real) console -> boolean',
  })).toThrow();
});

test('library validation catches a wrong native answer', () => {
  const broken = family('trial', predicate, () => () => true);
  expect(() => broken.validate()).toThrow(/conformance/);
});

test.each(['x=x*x', 'x+=1'])('external write %s declines before entry', (write) => {
  const source = 'print(1)\n' + write + '\n';
  expect(build(source + 'aboveTrial(x)', family('aboveTrial'))).toMatchObject({
    kind: 'declined', range: [9, 10],
  });
  expect(compileEpsil(source + 'x', {
    structured: true, inputs: { x: 'real' },
  }).kind).toBe('declined');
});
