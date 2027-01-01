import { ComputeEngine } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

function link(source: string) {
  const unit = compileEpsil(source, { structured: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  return unit.program.link();
}

test('only reading a held expression starts Core, once per run', () => {
  const ignored = link('hold f(e)=[42]\nf(1/3)');
  const escaping = link('f(x)=ReleaseHold(Hold(x))\n[t=>f(t)]');
  const used = link('let h=Hold(p or not p)\nisTautology(ReleaseHold(h))');
  // Every new engine opens its system scope before doing any work.
  const scopes = jest.spyOn(ComputeEngine.prototype, 'pushScope');
  try {
    expect(ignored.run()).toEqual([42]);
    expect(() => escaping.run()).toThrow('Open symbolic result.');
    expect(scopes).not.toHaveBeenCalled();
    expect(used.run()).toBe(true);
    expect(new Set(scopes.mock.instances).size).toBe(1);
    expect(used.run()).toBe(true);
    expect(new Set(scopes.mock.instances).size).toBe(2);
  } finally {
    scopes.mockRestore();
  }
});

test('a declined exact symbolic operation tells the host why', () => {
  const unit = compileEpsil('print(integrate(x^2,(x,0,3)))', {
    structured: true, inputs: { gain: 'real' },
  });
  expect(unit.kind).toBe('declined');
  if (unit.kind === 'declined') expect(unit.message).toContain('exact symbolic');
});
