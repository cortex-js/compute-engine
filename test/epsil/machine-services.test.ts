import type { MathJsonExpression as Node } from '../../src/math-json/types.js';
import {
  compileEpsil,
  compileHostProgram,
} from '../../src/epsil/compile-program.js';
import { compileHostProgram as scalar } from '../../src/epsil.js';
import { machineRuntime } from '../../src/epsil/machine-runtime.js';
import { serviceSelection } from '../../src/epsil/machine-services.js';

const integral = 'nIntegrate(x => exp(-x),0,1)';
const impure = 'nIntegrate(x => random(),0,1)';

test.each([
  [integral, impure],
  [impure, integral],
])('check every integrand in %s then %s', (a, b) => {
  expect(
    compileEpsil(['print(1)', a, b].join('\n'), { structured: true })
  ).toMatchObject({
    kind: 'declined',
    message: 'Expected a pure real integrand.',
  });
});

test.each([integral, 'quantile([1,2,3],0.5)'])(
  'host profiles refuse %s before entry',
  (source) => {
    expect(scalar(source).kind).toBe('declined');
    for (const policy of ['script', 'prelude'] as const)
      expect(compileHostProgram('print(1)\n' + source, { policy }).kind).toBe(
        'declined'
      );
  }
);

test('repeated lowering preserves calls, sites, code and linked slots', () => {
  const emitter = jest.requireActual<
    typeof import('../../src/epsil/machine-program.js')
  >('../../src/epsil/machine-program.js');
  const emit = emitter.lowerMachineProgram;
  const snapshot = (plan: Parameters<typeof emit>[1]) =>
    JSON.stringify(
      [...plan.calls.values()].map(({ signature: _signature, ...rest }) => rest)
    );

  let before: string | undefined;
  const lower = jest
    .spyOn(emitter, 'lowerMachineProgram')
    .mockImplementationOnce((...args) => {
      before = snapshot(args[1]);
      return emit(...args);
    });
  try {
    const source =
      '[log(100),log(8,2),quantile([1,2,3],[0,0.5,1]),' + integral + ']';
    const result = compileEpsil(source, { structured: true });
    if (result.kind !== 'compiled') throw Error(result.message);
    const args = lower.mock.calls[0];
    const plan = args[1];
    const one = emitter.lowerMachineProgram(...args);
    const two = emitter.lowerMachineProgram(...args);
    expect(snapshot(plan)).toBe(before);
    expect(one.code).toEqual(result.program.code);
    expect(one.code).toBe(two.code);
    expect(one.logs).toEqual(two.logs);
    const { ops } = one.runtime();
    expect(Object.isFrozen(ops)).toBe(true);
    for (const match of one.code.matchAll(/R\.ops\[(\d+)\]/g))
      expect(typeof ops[Number(match[1])]).toBe('function');
    const selection = serviceSelection(plan.calls, plan.sites.products);
    for (const [node, call] of plan.calls)
      if (call.name === 'Log') selection.reference(node);
    expect(selection.required).toEqual(new Set(['Log/1', 'Log/2']));
    expect(() => selection.link({}, {}, {})).toThrow('Missing machine service');
    const entry = result.program.link();
    for (let i = 0; i < 2; i++)
      expect(entry.run()).toEqual([
        2,
        3,
        [1, 2, 3],
        expect.closeTo(1 - Math.exp(-1), 12),
      ]);
  } finally {
    lower.mockRestore();
  }
});

test('implicit helper kernels survive without ordinary arithmetic calls', () => {
  const result = compileEpsil('let x=9007199254740990\nx+=1\n(x*3+1)%16', {
    structured: true,
  });
  if (result.kind !== 'compiled') throw Error(result.message);
  expect(result.program.code).toContain('R.residue(');
  expect(result.program.link().run()).toBe(14);
});

test('check implicit arithmetic dependencies before entry at the source site', () => {
  const site: Node = { fn: ['Mod', 12, 5] };
  const selection = serviceSelection(new Map(), new Set());
  selection.helper(site, 'residue');
  expect(selection.required).toEqual(new Set(['Multiply', 'Add', 'Mod']));
  const runtime = machineRuntime({});
  expect(typeof runtime.Add).toBe('function');
  expect(() => selection.link({}, runtime, {})).toThrow(
    expect.objectContaining({
      node: site,
      message: 'Missing machine service `Add`.',
    })
  );
  const op = jest.fn();
  expect(() => selection.link({ Add: op, Multiply: op }, {}, {})).toThrow(
    'Missing machine service `Mod`'
  );
  expect(selection.link({ Add: op, Multiply: op, Mod: op }, {}, {})).toEqual(
    []
  );
  expect(op).not.toHaveBeenCalled();
});

test('matrix dispatch requires its kernel even without a direct service slot', () => {
  const selection = serviceSelection(
    new Map(),
    new Set<Node>([{ fn: ['Multiply', 'a', 'b'] }])
  );
  expect(selection.tensorOps).toEqual(new Set(['MatrixMultiply']));
  expect(() => selection.link({}, {}, {})).toThrow(
    'Missing machine service `MatrixMultiply`'
  );
});

test('scalar and prelude policies distinguish zero from an absent initializer', () => {
  expect(scalar('let x:real\nx').kind).toBe('declined');
  expect(compileHostProgram('let x:real\nx', { policy: 'prelude' }).kind).toBe(
    'declined'
  );
  const source = 'let x=0\nx';
  const unit = scalar(source);
  const prelude = compileHostProgram(source, { policy: 'prelude' });
  if (unit.kind !== 'compiled' || prelude.kind !== 'compiled')
    throw Error('Expected both host profiles to compile.');
  const script = unit.program.link();
  const snapshot = prelude.program.link({});
  if (script.kind !== 'linked' || snapshot.kind !== 'linked')
    throw Error('Expected both host profiles to link.');
  expect(script.run()).toMatchObject({ kind: 'completed', value: 0 });
  expect(snapshot.run()).toMatchObject({
    kind: 'completed',
    snapshot: { values: { x: 0 } },
  });
});

test('binary extrema use the installed scalar IR kernels with list threading', () => {
  const source = '[elementMax([1,-2],0),elementMin([3,1],[2,5]),elementMax(-Infinity,3),elementMin(1,NaN)]';
  const unit = compileEpsil(source, { structured: true, inspectSelection: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  expect(unit.program.selection?.math).toEqual(
    expect.arrayContaining(['ElementMax', 'ElementMin'])
  );
  const entry = unit.program.link();
  expect(entry.run()).toEqual([[1, 0], [2, 1], 3, NaN]);
  expect(entry.run()).toEqual([[1, 0], [2, 1], 3, NaN]);
  expect(scalar(source).kind).toBe('declined');
  expect(compileEpsil('elementMax(1,2,3)', { structured: true }).kind).toBe('declined');
  const mismatch = compileEpsil('elementMin([1,2],[3])', { structured: true });
  if (mismatch.kind !== 'compiled') throw Error(mismatch.message);
  expect(() => mismatch.program.link().run()).toThrow(/dimensions/);
});

test('a binary registration leaves lexical definitions and host policy intact', () => {
  for (const source of ['elementMax(1,2)', 'elementMin([1,2],2)']) {
    expect(scalar(source).kind).toBe('declined');
    for (const policy of ['script', 'prelude'] as const)
      expect(compileHostProgram(source, { policy }).kind).toBe('declined');
  }
  const unit = compileEpsil('elementMax(x,y)=x+y\nelementMax(2,3)', {
    structured: true,
    inspectSelection: true,
  });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  expect(unit.program.selection?.math).not.toContain('ElementMax');
  expect(unit.program.link().run()).toBe(5);
  expect(
    compileEpsil('elementMax(...[1,2],3)', { structured: true }).kind
  ).toBe('declined');
});
