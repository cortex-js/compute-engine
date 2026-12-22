import { ComputeEngine } from '../../../src/compute-engine';
import {
  noteResolvedDependent,
  provisionalRegistryRollbackPoint,
  refreshResolvedSource,
  registerProvisionalDependents,
  setProvisionalLiteral,
  takeProvisionalDependents,
  takeResolvedDependents,
  unregisterProvisionalDependent,
} from '../../../src/compute-engine/boxed-expression/provisional-application';

const SOURCE = { ops: [], scope: undefined, reads: undefined };

test('outer rollback restores registration order across nested writes', () => {
  const ce = new ComputeEngine();
  const literal = {};
  setProvisionalLiteral(literal, {
    ...SOURCE,
    heads: new Set(['pending']),
  });
  const [a, b, c] = ['alpha', 'beta', 'gamma'].map((name) => {
    ce.declare(name, 'unknown');
    return ce.lookupDefinition(name)!.value!;
  });
  const add = (def: typeof a) =>
    registerProvisionalDependents(ce, literal, def);
  const take = () =>
    takeProvisionalDependents(ce, 'pending')?.map((d) => d.name);
  add(a);
  add(b);
  const outer = provisionalRegistryRollbackPoint(ce);
  add(c);
  // The inner point restores the set and the next write changes it.
  // The outer point must still have its own copy in the original order.
  const refused = provisionalRegistryRollbackPoint(ce);
  expect(take()).toEqual(['alpha', 'beta', 'gamma']);
  refused('restore');
  const inner = provisionalRegistryRollbackPoint(ce);
  unregisterProvisionalDependent(a);
  add(a);
  inner('keep');
  takeProvisionalDependents(ce, 'pending', (d) => d === b);
  expect(take()).toEqual(['gamma', 'alpha']);
  outer('restore');
  expect(take()).toEqual(['alpha', 'beta']);
  // A registration introduced inside the point must also disappear.
  noteResolvedDependent(ce, 'pending', c, SOURCE, ce.One);
  expect(takeResolvedDependents(ce, 'pending')).toBeUndefined();
});

test('rollback restores a resolved source and its reverse membership', () => {
  const ce = new ComputeEngine();
  ce.assign('caller', ce.box(['Function', ['callee', 'x'], 'x']));
  const def = ce.lookupDefinition('caller')!.operator!;
  noteResolvedDependent(ce, 'prior', def, SOURCE, ce.One);
  noteResolvedDependent(ce, 'other', def, SOURCE, ce.One);
  const finish = provisionalRegistryRollbackPoint(ce);
  refreshResolvedSource(def, ce.Zero);
  takeResolvedDependents(ce, 'prior');
  takeResolvedDependents(ce, 'other');
  finish('restore');
  expect(takeResolvedDependents(ce, 'prior')?.[0].installed).toBe(ce.One);
  unregisterProvisionalDependent(def);
  expect(takeResolvedDependents(ce, 'other')).toBeUndefined();
});
