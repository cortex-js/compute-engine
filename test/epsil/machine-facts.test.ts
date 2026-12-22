import type { MathJsonExpression as Node } from '../../src/math-json/types.js';
import { machineFacts } from '../../src/epsil/machine-facts.js';
import type { EpsilProgramSites } from '../../src/epsil/program-sites.js';

test('source writes and complete use coverage are independent', () => {
  const name: Node = { sym: 'x', sourceOffsets: [0, 1] };
  const update: Node = { sym: 'x', sourceOffsets: [1, 2] };
  const read: Node = { sym: 'x', sourceOffsets: [2, 3] };
  const source: EpsilProgramSites = {
    bindings: [{ name: 'x', kind: 'local' }],
    sites: (['definition', 'read-write', 'read'] as const).map(
      (role, start) => ({
        role,
        start,
        end: start + 1,
        binding: 0,
        deferred: false,
        statement: 0,
      })
    ),
    statements: [],
    externalWrites: [],
  };
  const references = new Map([
    [name, 0],
    [update, 0],
  ]);
  const partial = machineFacts(source, new Map(), references);
  expect(partial.writeCount(0)).toBe(1);
  expect(partial.completeUses(name)).toBeUndefined();
  const duplicate = machineFacts(
    source,
    new Map(),
    new Map([...references, [{ ...update }, 0]])
  );
  expect(duplicate.completeUses(name)).toBeUndefined();
  const complete = machineFacts(
    source,
    new Map(),
    new Map([...references, [read, 0]])
  );
  expect(complete.completeUses(name)).toEqual([update, read]);
});

test('same spelling cannot substitute for a resolved library binding', () => {
  const local: Node = { fn: ['Add', 1, 2] };
  const library: Node = { fn: ['Add', 1, 2] };
  const facts = machineFacts(
    {
      bindings: [
        { name: 'Add', kind: 'local' },
        { name: 'Add', kind: 'library' },
      ],
      sites: [],
      statements: [],
      externalWrites: [],
    },
    new Map(),
    new Map([
      [local, 0],
      [library, 1],
    ])
  );
  expect(facts.library(local)).toBe(false);
  expect(facts.library(library)).toBe(true);
  expect(facts.library(['Add', 1, 2])).toBe(false);
});
