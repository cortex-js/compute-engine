import {
  compileEpsil,
  compileHostProgram,
} from '../../src/epsil/compile-program.js';
import { compileHostProgram as scalar } from '../../src/epsil.js';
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
    const selection = serviceSelection(plan.calls);
    for (const [node, call] of plan.calls)
      if (call.name === 'Log') selection.reference(node);
    expect(selection.required).toEqual(new Set(['Log/1', 'Log/2']));
    expect(() => selection.link({})).toThrow('Missing machine service');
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
