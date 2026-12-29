import {
  ComputeEngine,
  compile,
  createDocumentEnvironment,
  type DeclareDocumentInput,
  type DocumentImports,
  type DocumentRowTypeContract,
  type DocumentSourceRow,
  type DocumentSyntax,
  type DocumentTypePolicy,
  type Expression,
  type InspectableScope,
} from '../../../src/compute-engine';
import { ConstantAssignmentError } from '../../../src/compute-engine/constant-assignment-error';

const operatorOf = (json: unknown) =>
  Array.isArray(json) ? json[0] : undefined;

const syntax: DocumentSyntax = {
  split: (source) =>
    source.startsWith('v=') ? { head: 'v', body: '' } : undefined,
  recognize: (row) => ({
    role: 'value',
    head: { name: 'v', params: [] },
    bodyJson: ['List', Number(row.latex.slice(2))],
  }),
  normalize: (raw) => raw,
};
const rows = (n: number) => [
  { id: 'v', latex: 'v=' + n, valueType: 'list<number>' },
];
/** Prepare `input` and return the JSON of the row error of `id`. */
const rowError = (
  imports: DocumentImports,
  input: DocumentSourceRow[],
  documentSyntax: DocumentSyntax,
  id: string
) => {
  const revision = imports.prepare(input, documentSyntax);
  // Every input row has a raw entry, also a rejected fallback row.
  expect([...revision.rawRows.keys()].sort()).toEqual(
    input.map((row) => row.id).sort()
  );
  const error = revision.rowErrors.get(id)?.json;
  revision.dispose();
  return JSON.stringify(error);
};

test('disposing a factory leaves its existing children alive until they close', () => {
  const ce = new ComputeEngine();
  const create = jest.spyOn(ce, 'createScope');
  const environment = createDocumentEnvironment(ce, () =>
    ce.assign('profileValue', 5)
  );
  const imports = environment.createImports((input) =>
    input('slider', 'number')
  );
  const profileDisposal = jest.spyOn(create.mock.results[0].value, 'dispose');
  const importDisposal = jest.spyOn(create.mock.results[1].value, 'dispose');
  const first = imports.prepare(rows(1), syntax);

  environment.dispose();
  environment.dispose();
  expect(() => environment.createImports(() => {})).toThrow(
    'Document environment is disposed'
  );
  expect(profileDisposal).not.toHaveBeenCalled();
  const second = imports.prepare(rows(2), syntax);
  const readFirst = ce.expr('v', { scope: first.scope });
  const readSecond = ce.expr('v', { scope: second.scope });
  const pass = first.createValuePass(new Set(['v']));

  imports.dispose();
  imports.dispose();
  expect(() => imports.prepare(rows(3), syntax)).toThrow(
    'Document import factory is disposed'
  );
  expect(importDisposal).not.toHaveBeenCalled();
  expect(pass.run(() => readFirst.evaluate().json)).toEqual(['List', 1]);
  expect(readSecond.evaluate().json).toEqual(['List', 2]);

  second.dispose();
  expect(importDisposal).not.toHaveBeenCalled();
  expect(readFirst.evaluate().json).toEqual(['List', 1]);
  first.dispose();
  first.dispose();
  expect(importDisposal).toHaveBeenCalledTimes(1);
  expect(profileDisposal).toHaveBeenCalledTimes(1);
  expect(() => first.createValuePass(new Set())).toThrow(
    'Document revision is disposed'
  );
  expect(() => pass.run(() => readFirst.evaluate())).toThrow(
    'Document revision is disposed'
  );
  expect(() => pass.retain('v', readFirst, readFirst)).toThrow(
    'Document revision is disposed'
  );
  expect(() => first.collectionWriteError('v', readFirst)).toThrow(
    'Document revision is disposed'
  );
});

test('failed late preparation releases the draft and leaves an earlier revision usable', () => {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports(() => {});
  const first = imports.prepare(rows(1), syntax);
  const originalStack = ce.contextStack;
  const createScope = ce.createScope.bind(ce);
  const created: InspectableScope[] = [];
  jest.spyOn(ce, 'createScope').mockImplementation((bindings, parent) => {
    const scope = createScope(bindings, parent);
    created.push(scope);
    jest.spyOn(scope, 'dispose');
    return scope;
  });
  const fault = new Error('host normalization failed');
  expect(() =>
    imports.prepare([...rows(7), { id: 'preview', latex: 'v' }], {
      ...syntax,
      normalize() {
        expect(ce.expr('v').evaluate().json).toEqual(['List', 7]);
        throw fault;
      },
    })
  ).toThrow(fault);
  expect(created[0].dispose).toHaveBeenCalledTimes(1);
  expect(ce.contextStack).toEqual(originalStack);
  expect(ce.lookupDefinition('v')).toBeUndefined();
  expect(ce.expr('v', { scope: first.scope }).evaluate().json).toEqual([
    'List',
    1,
  ]);

  const next = imports.prepare(rows(3), syntax);
  expect(ce.expr('v', { scope: next.scope }).evaluate().json).toEqual([
    'List',
    3,
  ]);
  const parent = next.scope.parent as InspectableScope;
  const parentDisposal = jest.spyOn(parent, 'dispose');
  imports.dispose();
  next.dispose();
  first.dispose();
  expect(parentDisposal).toHaveBeenCalledTimes(1);
  environment.dispose();
});

test('failed and asynchronous initializers close their input capability', async () => {
  const ce = new ComputeEngine();
  const create = jest.spyOn(ce, 'createScope');
  expect(() =>
    createDocumentEnvironment(ce, async () => {
      throw new Error('async profile failure');
    })
  ).toThrow('Document initialization must be synchronous');
  expect(ce.lookupDefinition('slider')).toBeUndefined();

  const environment = createDocumentEnvironment(ce, () => {});
  const profileDisposal = jest.spyOn(create.mock.results[1].value, 'dispose');
  let escaped: DeclareDocumentInput | undefined;
  const fault = new Error('host import failure');
  expect(() =>
    environment.createImports((declareInput) => {
      escaped = declareInput;
      declareInput('slider', 'number');
      throw fault;
    })
  ).toThrow(fault);
  expect(() => escaped?.('late', 'number')).toThrow(
    'Document imports are already prepared'
  );

  let lateFailure: unknown;
  expect(() =>
    environment.createImports(async (declareInput) => {
      await Promise.resolve();
      try {
        declareInput('late', 'number');
      } catch (error) {
        lateFailure = error;
      }
    })
  ).toThrow('Document initialization must be synchronous');
  await Promise.resolve();
  expect(lateFailure).toEqual(
    new Error('Document imports are already prepared')
  );
  expect(ce.lookupDefinition('slider')).toBeUndefined();
  expect(ce.lookupDefinition('late')).toBeUndefined();

  environment.dispose();
  expect(profileDisposal).toHaveBeenCalledTimes(1);
});

test('duplicate row identities fail before parsing and writable roles are revision-local', () => {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports(() => {});
  const roles = new Set(['v']);
  const first = imports.prepare(rows(1), syntax, roles);
  roles.clear();
  const next = imports.prepare(rows(2), syntax, roles);
  const value = ce.expr(['List', 4, 5]);
  expect(first.collectionWriteError('v', value)).toBeUndefined();
  expect(next.collectionWriteError('v', value)).toBe(
    'v has no prepared writable slot'
  );

  const split = jest.fn(syntax.split);
  expect(() =>
    imports.prepare([...rows(3), ...rows(4)], { ...syntax, split })
  ).toThrow('Duplicate Document row ID: v');
  expect(split).not.toHaveBeenCalled();
  expect(ce.expr('v', { scope: first.scope }).evaluate().json).toEqual([
    'List',
    1,
  ]);
  expect(ce.expr('v', { scope: next.scope }).evaluate().json).toEqual([
    'List',
    2,
  ]);
  first.dispose();
  next.dispose();
  imports.dispose();
  environment.dispose();
});

test('one redraw shares reads, rejects async callbacks and takes fresh inputs in a new pass', async () => {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports((declareInput) => {
    declareInput('slider', 'number');
    ce.assign('slider', 2);
  });
  const revision = imports.prepare(rows(1), {
    ...syntax,
    recognize: () => ({
      role: 'value',
      head: { name: 'v', params: [] },
      bodyJson: ['List', 'slider'],
    }),
  });
  const read = () => ce.expr('v', { scope: revision.scope }).evaluate();
  const first = revision.createValuePass(new Set(['v']));
  const sampled = first.run(read);
  expect(sampled.json).toEqual(['List', 2]);
  expect(first.run(read)).toBe(sampled);
  expect(() =>
    first.run(async () => {
      throw new Error('async pass failure');
    })
  ).toThrow('Document value pass reads must be synchronous');
  await Promise.resolve();

  ce._inScope(revision.scope, () => ce.assign('slider', 9));
  const next = revision.createValuePass(new Set(['v']));
  expect(next.run(read).json).toEqual(['List', 9]);
  expect(() =>
    ce._inScope(revision.scope, () => ce.assign('slider', ce.string('bad')))
  ).toThrow();
  expect(next.run(read).json).toEqual(['List', 9]);
  revision.dispose();
  imports.dispose();
  environment.dispose();
});

describe('each selected document definition owns its sample', () => {
  // Twenty draws: two passes give the same list with probability 0.
  const draws = [
    'Comprehension',
    ['Random'],
    ['Element', 'n', ['Range', 1, 20]],
  ];
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports(() => {});
  /** The elements of `H` in two reads of each of two passes. */
  const passes = (body: unknown, g: unknown = 0) => {
    const revision = imports.prepare(
      [
        { id: 'G', latex: 'G' },
        { id: 'H', latex: 'H' },
      ],
      {
        split: (source) => ({ head: source, body: '' }),
        recognize: (row) => ({
          role: 'value',
          head: { name: row.id, params: [] },
          bodyJson: (row.id === 'G' ? g : body) as never,
        }),
        normalize: (raw) => raw,
      }
    );
    expect(revision.rowErrors.size).toBe(0);
    const read = () =>
      [...ce.expr('H', { scope: revision.scope }).evaluate().each()].map(
        (x) => x.N().re
      );
    const result = [0, 1].map(() => {
      const pass = revision.createValuePass(new Set(['H']));
      return [pass.run(read), pass.run(read)];
    });
    revision.dispose();
    return result;
  };
  afterAll(() => {
    imports.dispose();
    environment.dispose();
  });

  test.each([
    [
      'ListJoin of a range and a comprehension',
      ['ListJoin', ['Range', 1, 3], draws],
    ],
    ['ListJoin of two comprehensions', ['ListJoin', draws, draws]],
    ['Reverse of a comprehension', ['Reverse', draws]],
  ])('%s', (_, body) => {
    const [[a, b], [c, d]] = passes(body);
    expect(b).toEqual(a);
    expect(d).toEqual(c);
    expect(c).not.toEqual(a);
    expect(c.slice(-20)).not.toEqual(a.slice(-20));
  });

  test.each(['G', 'H', 'J'])(
    'rereading a stored sample then rerunning %s first',
    (first) => {
      const engine = new ComputeEngine();
      let calls = 0;
      engine.effects = { entropy: { random: () => ++calls / 16 } };
      const env = createDocumentEnvironment(engine, () => {});
      const doc = env.createImports(() => {});
      const revision = doc.prepare(
        ['G', 'H', 'J'].map((id) => ({ id, latex: id })),
        {
          split: (source) => ({ head: source, body: '' }),
          recognize: (row) => ({
            role: 'value',
            head: { name: row.id, params: [] },
            bodyJson:
              row.id === 'G'
                ? [
                    'Comprehension',
                    ['Random'],
                    ['Element', 'k', ['Range', 1, 2]],
                  ]
                : ['Reverse', row.id === 'H' ? 'G' : 'H'],
          }),
          normalize: (raw) => raw,
        }
      );
      try {
        expect(revision.rowErrors.size).toBe(0);
        const read = (name: string) =>
          [
            ...engine.expr(name, { scope: revision.scope }).evaluate().each(),
          ].map((x) => x.re);
        for (let i = 0; i < 2; i++) {
          const pass = revision.createValuePass(new Set(['H', 'J']));
          expect(pass.run(() => read('H'))).toEqual([2 / 16, 1 / 16]);
          expect(pass.run(() => read('J'))).toEqual([1 / 16, 2 / 16]);
          expect(calls).toBe(2);
        }
        const rerun = revision.createValuePass(new Set(['G', 'H', 'J']));
        expect(rerun.run(() => read(first))).toEqual(
          first === 'H' ? [4 / 16, 3 / 16] : [3 / 16, 4 / 16]
        );
        expect(rerun.run(() => read('G'))).toEqual([3 / 16, 4 / 16]);
        expect(rerun.run(() => read('H'))).toEqual([4 / 16, 3 / 16]);
        expect(rerun.run(() => read('J'))).toEqual([3 / 16, 4 / 16]);
        expect(calls).toBe(4);
      } finally {
        revision.dispose();
        doc.dispose();
        env.dispose();
      }
    }
  );

  test('one pass shares the draws of a row among the rows that read it', () => {
    const revision = imports.prepare(
      [
        { id: 'G', latex: 'G' },
        { id: 'H', latex: 'H' },
        { id: 'J', latex: 'J' },
      ],
      {
        split: (source) => ({ head: source, body: '' }),
        recognize: (row) => ({
          role: 'value',
          head: { name: row.id, params: [] },
          bodyJson: (row.id === 'G'
            ? draws
            : row.id === 'H'
              ? ['Reverse', 'G']
              : ['ListJoin', 'G', 'G']) as never,
        }),
        normalize: (raw) => raw,
      }
    );
    expect(revision.rowErrors.size).toBe(0);
    const elements = (name: string) =>
      [...ce.expr(name, { scope: revision.scope }).evaluate().each()].map(
        (x) => x.N().re
      );
    // G, H and J in one pass: H reverses G's draws, and J joins them twice.
    const pass = revision.createValuePass(new Set(['G', 'H', 'J']));
    const [g, h, j] = pass.run(() => ['G', 'H', 'J'].map(elements));
    expect(h).toEqual([...g].reverse());
    expect(j).toEqual([...g, ...g]);
    // Only J in the pass: its two operands are one draw set.
    const alone = revision
      .createValuePass(new Set(['J']))
      .run(() => elements('J'));
    expect(alone.slice(20)).toEqual(alone.slice(0, 20));
    revision.dispose();
  });
});

test('failed profile and import initialization cannot publish a type or constructor', () => {
  const ce = new ComputeEngine();
  const registryError = /Type and protocol registries are read-only/;
  // The profile may declare types (T4 of
  // `docs/plans/2026-11-30-scoped-types-and-protocols.md`): what it declares
  // belongs to the profile scope, so a profile that fails publishes nothing.
  const profileFault = new Error('refuse profile');
  expect(() =>
    createDocumentEnvironment(ce, () => {
      ce.declareType('FailedProfileType', 'tuple<amount: integer>');
      throw profileFault;
    })
  ).toThrow(profileFault);
  expect(() => ce.type('FailedProfileType')).toThrow();
  expect(ce.lookupDefinition('FailedProfileType')).toBeUndefined();

  // A failed profile releases its lease. The next environment can declare
  // the types that its rows read.
  const environment = createDocumentEnvironment(ce, () =>
    ce.declareType('HostScalar', 'integer', { alias: true })
  );
  const fault = new Error('refuse imports');
  expect(() =>
    environment.createImports((input) => {
      input('slider', 'HostScalar');
      expect(() =>
        ce.declareType('DocumentProbe', 'tuple<amount: integer>')
      ).toThrow(registryError);
      expect(() => ce.declareProtocol('DocumentProtocol', {})).toThrow(
        registryError
      );
      throw fault;
    })
  ).toThrow(fault);
  expect(() => ce.type('DocumentProbe')).toThrow();
  expect(ce.lookupDefinition('DocumentProbe')).toBeUndefined();
  expect(ce._protocolRegistry.DocumentProtocol).toBeUndefined();
  expect(ce.lookupDefinition('slider')).toBeUndefined();

  const imports = environment.createImports((input) =>
    input('slider', 'HostScalar')
  );
  imports.dispose();
  environment.dispose();
});

test('two live revisions share stable external type and protocol registries', () => {
  const ce = new ComputeEngine();
  const registryError = /Type and protocol registries are read-only/;
  ce.declareType('HostScalar', 'integer', { alias: true, fromStatement: true });
  const promise = ce._typeResolver.forward('ExistingPromise');
  ce.declareProtocol('HostMarker', {});
  ce.declareProtocolImplementation('integer', 'HostMarker', {});
  // The rows read the types of the profile scope, not those of the root.
  const environment = createDocumentEnvironment(ce, () =>
    ce.declareType('HostScalar', 'integer', { alias: true })
  );
  const makeImports = () =>
    environment.createImports((input) => input('slider', 'HostScalar'));
  const imports = makeImports();
  const secondImports = makeImports();
  const first = imports.prepare(rows(1), syntax);
  const second = secondImports.prepare(rows(2), syntax);

  const firstRead = ce.expr('v', { scope: first.scope });
  const secondRead = ce.expr('v', { scope: second.scope });
  const failed = new Error('refuse replacement');
  expect(() =>
    environment.createImports(() => {
      expect(() =>
        ce.declareType('HostScalar', 'string', {
          alias: true,
          fromStatement: true,
        })
      ).toThrow(registryError);
      expect(() =>
        ce.declareProtocolImplementation('string', 'HostMarker', {})
      ).toThrow(registryError);
      throw failed;
    })
  ).toThrow(failed);
  const type = ce.box([
    'Program',
    ['DeclareType', 'RevisionType', { str: 'integer' }],
  ]);
  expect(type.toString()).toMatch(registryError);
  expect(ce.lookupDefinition('RevisionType')).toBeUndefined();
  const protocol = ce.box(['Program', ['DeclareProtocol', 'RevisionProtocol']]);
  expect(protocol.toString()).toMatch(registryError);
  expect(ce._protocolRegistry.RevisionProtocol).toBeUndefined();
  const conformance = ce.box([
    'Program',
    ['DeclareConformance', { str: 'string' }, ['List', 'HostMarker']],
  ]);
  expect(conformance.toString()).toMatch(registryError);
  const sum = ce.box([
    'Program',
    [
      'DeclareSumType',
      { sym: 'RevisionSum' },
      ['Tuple', { str: 'revisionA' }, { str: 'nothing' }],
      ['Tuple', { str: 'revisionB' }, { str: 'boolean' }],
    ],
  ]);
  expect(sum.toString()).toMatch(registryError);
  expect(() => ce.type('RevisionSum')).toThrow();
  expect(ce.lookupDefinition('revisionA')).toBeUndefined();
  expect(() => ce._typeResolver.forward('RevisionPromise')).toThrow(
    registryError
  );
  expect(ce._typeRegistry.RevisionPromise).toBeUndefined();
  expect(() => ce.type('type ExistingPromise<integer>')).toThrow(registryError);
  expect(ce._typeRegistry.ExistingPromise).toBe(promise);
  expect(ce.type('HostScalar').matches('integer')).toBe(true);
  expect(ce._typeResolver.conformsTo!('integer', 'HostMarker')).toBe(true);
  expect(ce._typeResolver.conformsTo!('string', 'HostMarker')).toBe(false);
  expect(firstRead.evaluate().json).toEqual(['List', 1]);
  expect(secondRead.evaluate().json).toEqual(['List', 2]);

  // The registry lease belongs to the live profile, not its factory handle.
  environment.dispose();
  imports.dispose();
  secondImports.dispose();
  first.dispose();
  expect(() =>
    ce.declareType('HostScalar', 'string', { alias: true, fromStatement: true })
  ).toThrow(registryError);
  expect(secondRead.evaluate().json).toEqual(['List', 2]);
  const otherEnvironment = createDocumentEnvironment(ce, () => {});
  second.dispose();
  expect(() =>
    ce.declareType('HostScalar', 'string', { alias: true, fromStatement: true })
  ).toThrow(registryError);
  otherEnvironment.dispose();

  ce.declareType('ExistingPromise', 'integer', { alias: true });
  // A name is declared once per scope: the root's `HostScalar` stays.
  expect(() =>
    ce.declareType('HostScalar', 'string', { alias: true, fromStatement: true })
  ).toThrow(/already declared in this scope/);
  ce.declareProtocolImplementation('string', 'HostMarker', {});
  expect(ce.type('HostScalar').matches('integer')).toBe(true);
  expect(ce._typeResolver.conformsTo!('string', 'HostMarker')).toBe(true);
});

test('failed import initialization leaves no value-kind registration', () => {
  const ce = new ComputeEngine();
  const registryError = /Value-kind registrations are read-only/;
  ce.declareType('docprobe', 'value', { mint: false });
  const definition = {
    signature: '(integer) -> docprobe' as const,
    arithmetic: { negate: () => undefined },
  };
  // A type declared at the root is not visible to a document: the profile
  // declares the one the imports read (a record of its own, `docprobe#2`).
  const environment = createDocumentEnvironment(ce, () => {
    ce.declareType('docprobe', 'value', { mint: false });
  });
  const fault = new Error('refuse imports');
  expect(() =>
    environment.createImports(() => {
      expect(() => ce.declare('DocKind', definition)).toThrow(registryError);
      expect(ce.lookupDefinition('DocKind')).toBeUndefined();
      throw fault;
    })
  ).toThrow(fault);
  expect(ce.lookupDefinition('DocKind')).toBeUndefined();
  expect(ce._kindRegistry.types.has('docprobe')).toBe(false);
  expect(ce._kindRegistry.withValues.has('docprobe')).toBe(false);

  environment.dispose();
  ce.declare('DocKind', definition);
  expect(ce._kindRegistry.types.has('docprobe')).toBe(true);
});

test('a live revision protects a saved value’s kind arithmetic', () => {
  const ce = new ComputeEngine();
  const registryError = /Value-kind registrations are read-only/;
  ce.declareType('docprobe', 'value', { mint: false });
  ce.declare('DocKind', {
    signature: '(integer) -> docprobe',
    arithmetic: { negate: () => ce.box(['DocKind', -7]) },
  });
  const saved = ce.box(['DocKind', 7]);
  const negated = () =>
    ce.expr(['Negate', saved], { form: 'structural' }).canonical.evaluate()
      .json;
  const binding = ce.lookupDefinition('DocKind');
  expect(negated()).toEqual(['DocKind', -7]);

  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports(() => {});
  const revision = imports.prepare(rows(1), syntax);
  environment.dispose();
  imports.dispose();

  ce.assign('ordinary', 9);
  expect(() => ce.undeclare(['ordinary', 'DocKind'])).toThrow(registryError);
  expect(ce.expr('ordinary').evaluate().json).toBe(9);
  expect(() =>
    ce.declare('DocKind', { arithmetic: undefined }, { extend: true })
  ).toThrow(registryError);
  expect(() =>
    ce.declare(
      'DocKind',
      {
        arithmetic: { negate: () => ce.box(['DocKind', -8]) },
      },
      { extend: true }
    )
  ).toThrow(registryError);
  expect(() => ce.assign('DocKind', 2)).toThrow(registryError);
  expect(() =>
    ce.loadLibrary({
      name: 'late-kind',
      definitions: {
        OrdinaryLate: { signature: '(integer) -> integer' },
        KindLate: {
          signature: '(integer) -> docprobe',
          arithmetic: { negate: () => undefined },
        },
      },
    })
  ).toThrow(registryError);
  expect(ce.lookupDefinition('OrdinaryLate')).toBeUndefined();
  expect(ce.lookupDefinition('KindLate')).toBeUndefined();
  expect(ce.lookupDefinition('DocKind')).toBe(binding);
  expect(negated()).toEqual(['DocKind', -7]);
  expect(ce.expr('v', { scope: revision.scope }).evaluate().json).toEqual([
    'List',
    1,
  ]);

  revision.dispose();
  ce.undeclare(['ordinary', 'DocKind']);
  expect(ce.lookupDefinition('ordinary')).toBeUndefined();
  expect(ce.lookupDefinition('DocKind')).toBeUndefined();
  expect(negated()).toEqual(['Negate', ['DocKind', 7]]);
});

test('published bindings and namespaces refuse writes through the active scope', () => {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports(() => {});
  const revision = imports.prepare(rows(1), syntax);
  const retained = ce.expr('v', { scope: revision.scope });
  const value = ce.box(['List', 7]);
  ce.pushScope(revision.scope);
  try {
    expect(() => ce.assign('v', value)).toThrow(ConstantAssignmentError);
    expect(() => ce.undeclare('v')).toThrow(ConstantAssignmentError);
    expect(() => ce.declare('added', 'integer')).toThrow(
      ConstantAssignmentError
    );
    expect(() => ce.assign('added', 9)).toThrow(ConstantAssignmentError);
    expect(() => ce.box(['Assign', 'v', ['List', 7]]).evaluate()).toThrow(
      ConstantAssignmentError
    );
    expect(() => ce.withValues({ v: value }, () => {})).toThrow(
      ConstantAssignmentError
    );
    expect(ce.box(['Add', 'added', 1]).evaluate().json).toEqual([
      'Add',
      'added',
      1,
    ]);
    expect(ce.lookupDefinition('added')).toBeUndefined();
    expect(retained.evaluate().json).toEqual(['List', 1]);

    ce.pushScope();
    try {
      ce.declare('scratch', 'integer');
      ce.assign('scratch', 9);
      expect(ce.box('scratch').evaluate().json).toBe(9);
      expect(() => ce.assign('v', value)).toThrow(ConstantAssignmentError);
    } finally {
      ce.popScope();
    }
    expect(ce.lookupDefinition('scratch')).toBeUndefined();
  } finally {
    ce.popScope();
    revision.dispose();
    imports.dispose();
    environment.dispose();
  }
});

test('published writable rows and declared inputs admit value writes only', () => {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports((input) =>
    input('slider', 'number')
  );
  const revision = imports.prepare(rows(1), syntax, new Set(['v', 'absent']));
  const value = ce.box(['List', 7, 8]);
  ce.pushScope(revision.scope);
  try {
    const binding = ce.lookupDefinition('v');
    expect(revision.collectionWriteError('v', value)).toBeUndefined();
    ce.assign('v', value);
    expect(ce.box('v').evaluate().json).toEqual(['List', 7, 8]);
    expect(ce.lookupDefinition('v')).toBe(binding);
    expect(() => ce.assign('v', ce.string('wrong'))).toThrow();
    expect(() => ce.undeclare('v')).toThrow(ConstantAssignmentError);
    expect(() => ce.assign('absent', 9)).toThrow(ConstantAssignmentError);
    ce.assign('slider', 3);
    expect(ce.box('slider').evaluate().json).toBe(3);
    expect(
      ce.withValues({ slider: 8 }, () => ce.box('slider').evaluate().json)
    ).toBe(8);
    expect(ce.box('slider').evaluate().json).toBe(3);
  } finally {
    ce.popScope();
    revision.dispose();
    imports.dispose();
    environment.dispose();
  }
});

test('a refused retype or value write of a sealed binding leaves its assumptions', () => {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports((input) => input('s', 'real'));
  const revision = imports.prepare(rows(1), syntax);
  ce.pushScope(revision.scope);
  try {
    ce.assume(ce.box(['Greater', 's', 0]));
    expect(ce.box('s').isPositive).toBe(true);
    expect(() => {
      ce.box('s').type = 'integer';
    }).toThrow(ConstantAssignmentError);
    expect(ce.box('s').type.toString()).toBe('real');
    expect(ce.box('s').isPositive).toBe(true);
    expect(() => {
      ce.box('v').value = ce.box(['List', 7]);
    }).toThrow(ConstantAssignmentError);
    expect(ce.box('v').evaluate().json).toEqual(['List', 1]);
  } finally {
    ce.popScope();
    revision.dispose();
    imports.dispose();
    environment.dispose();
  }
});

test('the interpreter fallback of a declined compilation runs with free inputs in a revision scope', () => {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports(() => {});
  const rowSyntax: DocumentSyntax = {
    split: (source) => {
      const i = source.indexOf('=');
      return i <= 0
        ? undefined
        : { head: source.slice(0, i), body: source.slice(i + 1) };
    },
    recognize: (row) => ({
      role: 'value',
      head: { name: row.latex.slice(0, row.latex.indexOf('=')), params: [] },
    }),
    normalize: (raw) => raw,
  };
  const revision = imports.prepare(
    [
      { id: 'K', latex: 'K=3' },
      { id: 'p', latex: 'p=[10,20,30]' },
    ],
    rowSyntax
  );
  expect(revision.rowErrors.size).toBe(0);
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  ce.pushScope(revision.scope);
  try {
    // `Expand` makes each compilation decline: `run` is the interpreter.
    const declined = (json: unknown) => {
      const result = compile(ce.box(json as never), { to: 'javascript' });
      expect(result.success).toBe(false);
      return result.run as (vars: Record<string, unknown>) => unknown;
    };
    // A free input that is not a row is substituted, as a compiled run
    // reads it, and no name is declared.
    expect(declined(['Expand', ['Add', 'K', 'Q']])({ Q: 4 })).toBe(7);
    expect(declined(['Expand', ['At', 'p', 's']])({ s: 2 })).toBe(20);
    expect(
      declined(['Expand', ['Add', ['At', 'L', 2], 'K']])({ L: [5, 6, 7] })
    ).toBe(9);
    // An input named `__proto__` is a name like any other.
    expect(
      declined(['Expand', ['Add', 'K', '__proto__']])(
        JSON.parse('{"__proto__": 4}')
      )
    ).toBe(7);
    // The variable of a binder of the same name is not substituted.
    expect(
      declined(['Expand', ['Add', 'Q', ['Sum', 'Q', ['Limits', 'Q', 1, 3]]]])({
        Q: 10,
      })
    ).toBe(16);
    // A row read with no run argument.
    expect(declined(['Expand', ['Add', 'K', 1]])({})).toBe(4);
    // A run argument does not write a published row.
    expect(() => declined(['Expand', ['Add', 'K', 1]])({ K: 5 })).toThrow(
      ConstantAssignmentError
    );
    expect(() =>
      declined(['Expand', ['At', 'p', 's']])({ p: [1, 2, 3], s: 2 })
    ).toThrow(ConstantAssignmentError);
  } finally {
    ce.popScope();
    warn.mockRestore();
  }
  // No scope of the revision chain, the system scope included, holds a
  // declaration of the inputs.
  let root = revision.scope;
  for (
    let scope: typeof revision.scope | null = revision.scope;
    scope;
    scope = scope.parent
  ) {
    root = scope;
    for (const name of ['Q', 's', 'L'])
      expect(scope.bindings.has(name)).toBe(false);
  }
  ce.assign('Q', 9);
  expect(ce.context.lexicalScope.bindings.has('Q')).toBe(true);
  expect(root.bindings.has('Q')).toBe(false);
  revision.dispose();
  imports.dispose();
  environment.dispose();
});

test('the interpreter fallback of a declined compilation reads a declared input through a row', () => {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports((input) => input('Q', 'real'));
  const revision = imports.prepare(
    [
      { id: 'g', latex: 'g=Q+1' },
      { id: 'h', latex: 'h=2g' },
      { id: 'w', latex: 'w=Q+3' },
      { id: 'f', latex: 'f(x)=x+Q' },
    ],
    latexSyntax(ce),
    new Set(['w'])
  );
  expect(revision.rowErrors.size).toBe(0);
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  ce.pushScope(revision.scope);
  try {
    const runOf = (json: unknown, success: boolean) => {
      const result = compile(ce.box(json as never), { to: 'javascript' });
      expect(result.success).toBe(success);
      return result.run as (vars: Record<string, unknown>) => unknown;
    };
    // `Expand` makes each compilation decline: its `run` is the
    // interpreter, and gives the value of the compiled run.
    for (const [body, q4, q10] of [
      [['Add', 'g', 0], 5, 11],
      [['Add', 'h', 0], 10, 22],
      [['Add', 'w', 0], 7, 13],
      [['f', 2], 6, 12],
    ] as const) {
      const compiled = runOf(body, true);
      const declined = runOf(['Expand', body], false);
      expect(compiled({ Q: 4 })).toBe(q4);
      expect(declined({ Q: 4 })).toBe(q4);
      // A second run with another value is not served the first one.
      expect(compiled({ Q: 10 })).toBe(q10);
      expect(declined({ Q: 10 })).toBe(q10);
    }
  } finally {
    ce.popScope();
    warn.mockRestore();
  }
  revision.dispose();
  imports.dispose();
  environment.dispose();
});

test('a stated result type or effect is checked when some formals are unannotated', () => {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports(() => {});
  const fnSyntax = (
    body: Parameters<DocumentSyntax['normalize']>[0]
  ): DocumentSyntax => ({
    split: () => ({ head: 'f', body: '' }),
    recognize: () => ({
      role: 'function',
      head: { name: 'f', params: ['x'] },
      bodyJson: body,
    }),
    normalize: (raw) => raw,
  });
  expect(
    rowError(
      imports,
      [{ id: 'f', latex: 'f', effects: 'pure' }],
      fnSyntax(['Add', 'x', ['Random']]),
      'f'
    )
  ).toContain('does not match');
  expect(
    rowError(
      imports,
      [{ id: 'f', latex: 'f', resultType: 'list<number>' }],
      fnSyntax(['Add', 'x', 1]),
      'f'
    )
  ).toContain('does not match');
  const ok = imports.prepare(
    [{ id: 'f', latex: 'f', effects: 'pure', resultType: 'number' }],
    fnSyntax(['Add', 'x', 1])
  );
  expect(ok.rowErrors.size).toBe(0);
  ok.dispose();
  const promised = imports.prepare(
    [{ id: 'f', latex: 'f', resultType: 'real' }],
    fnSyntax(['Power', 'x', 2])
  );
  expect(promised.rowErrors.size).toBe(0);
  promised.dispose();
  const named = imports.prepare(
    [{ id: 'f', latex: 'f', effects: 'pure' }],
    fnSyntax(['Add', 'x', 1])
  );
  expect(
    ce
      .expr(['f', ['NamedArgument', "'x'", 2]], { scope: named.scope })
      .evaluate().json
  ).toEqual(3);
  named.dispose();
  imports.dispose();
  environment.dispose();
});

test('a stated result is a promise with or without formal annotations', () => {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports(() => {});
  const sqrtSyntax: DocumentSyntax = {
    split: () => ({ head: 'f', body: '' }),
    recognize: () => ({
      role: 'function',
      head: { name: 'f', params: ['x'] },
      bodyJson: ['Sqrt', 'x'],
    }),
    normalize: (raw) => raw,
  };
  // The inferred result of Sqrt(x) for a real x is complex: not a subtype
  // of real, but not disjoint from it.
  for (const formalTypes of [undefined, { x: 'real' }]) {
    const revision = imports.prepare(
      [{ id: 'f', latex: 'f', resultType: 'real', formalTypes }],
      sqrtSyntax
    );
    expect(revision.rowErrors.size).toBe(0);
    expect(
      ce.expr(['f', 4], { scope: revision.scope }).evaluate().json
    ).toEqual(2);
    revision.dispose();
    expect(
      rowError(
        imports,
        [{ id: 'f', latex: 'f', resultType: 'list<real>', formalTypes }],
        sqrtSyntax,
        'f'
      )
    ).toContain('does not match');
  }
  // A fully annotated row still refuses effects beyond the stated ones.
  expect(
    rowError(
      imports,
      [
        {
          id: 'f',
          latex: 'f',
          resultType: 'real',
          effects: 'pure',
          formalTypes: { x: 'real' },
        },
      ],
      {
        ...sqrtSyntax,
        recognize: () => ({
          role: 'function',
          head: { name: 'f', params: ['x'] },
          bodyJson: ['Add', 'x', ['Random']],
        }),
      },
      'f'
    )
  ).toContain('does not match');
  imports.dispose();
  environment.dispose();
});

test('a field value is checked against its stated value type', () => {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports(() => {});
  const fieldSyntax: DocumentSyntax = {
    ...syntax,
    fieldAxes: new Set(['x']),
    recognize: () => ({
      role: 'value',
      head: { name: 'v', params: [] },
      bodyJson: 'x',
    }),
  };
  expect(
    rowError(
      imports,
      [{ id: 'v', latex: 'v=', valueType: 'list<number>' }],
      fieldSyntax,
      'v'
    )
  ).toContain('v: initializer does not match list<number>');
  const ok = imports.prepare(
    [{ id: 'v', latex: 'v=', valueType: 'real' }],
    fieldSyntax
  );
  expect(ok.definitions[0].fieldParameters).toEqual(['x']);
  ok.dispose();
  imports.dispose();
  environment.dispose();
});

// Rows parsed by the CE LaTeX parser through the fast definition path.
// `f(x)` has the raw head `["InvisibleOperator", "f", ["Delimiter", "x"]]`.
const latexSyntax = (ce: ComputeEngine): DocumentSyntax => ({
  split(source) {
    const i = source.indexOf('=');
    return i <= 0
      ? undefined
      : { head: source.slice(0, i), body: source.slice(i + 1) };
  },
  recognize(row, _names, raw) {
    const entry = raw ?? ce.parse(row.latex, { form: 'raw' }).json;
    if (!Array.isArray(entry) || entry.length !== 3) return undefined;
    const head = entry[1];
    if (typeof head === 'string')
      return { role: 'value', head: { name: head, params: [] } };
    if (
      Array.isArray(head) &&
      head[0] === 'InvisibleOperator' &&
      typeof head[1] === 'string' &&
      Array.isArray(head[2]) &&
      head[2][0] === 'Delimiter'
    ) {
      const params = head[2].slice(1);
      if (params.every((p) => typeof p === 'string'))
        return {
          role: 'function',
          head: { name: head[1], params: params as string[] },
        };
    }
    return undefined;
  },
  normalize: (raw) => raw,
});

describe('row content errors are reported per row', () => {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports(() => {});
  afterAll(() => {
    imports.dispose();
    environment.dispose();
  });
  const prepare = (input: DocumentSourceRow[], writable?: Set<string>) => {
    const revision = imports.prepare(input, latexSyntax(ce), writable);
    // Every input row has a raw entry, also an error row.
    expect([...revision.rawRows.keys()].sort()).toEqual(
      input.map((row) => row.id).sort()
    );
    return revision;
  };
  const error = (
    revision: ReturnType<typeof prepare>,
    id: string
  ): string | undefined => {
    const diagnostic = revision.rowErrors.get(id);
    return diagnostic === undefined
      ? undefined
      : JSON.stringify(diagnostic.json);
  };
  const value = (revision: ReturnType<typeof prepare>, expr: string) =>
    ce.parse(expr, { scope: revision.scope }).evaluate().json;

  test('a valid row recognized without a raw entry has its own parse', () => {
    // The comma at depth 0 sends `h` to the fallback recognition, and this
    // host returns no `rawEntry` there.
    const revision = prepare([
      { id: 'h', latex: 'h=\\{1,2\\}' },
      { id: 'g', latex: 'g(x)=x' },
    ]);
    expect(revision.rowErrors.size).toBe(0);
    expect(operatorOf(revision.rawRows.get('h'))).toBe('Equal');
    revision.dispose();
  });

  test('a head that a later row changes is a row error', () => {
    // This host reads `f` as a function only once `g` is declared, so the
    // confirming call (which sees the later row `g`) gives another head.
    const base = latexSyntax(ce);
    const headSyntax: DocumentSyntax = {
      ...base,
      recognize(row, names, raw) {
        const found = base.recognize(row, names, raw);
        if (found?.head.name !== 'f' || names.has('g')) return found;
        return { role: 'value', head: { name: 'f', params: [] } };
      },
    };
    const rows: DocumentSourceRow[] = [
      { id: 'f', latex: 'f(x)=x+1' },
      { id: 'g', latex: 'g=1' },
    ];
    const revision = imports.prepare(rows, headSyntax);
    expect([...revision.rawRows.keys()].sort()).toEqual(['f', 'g']);
    expect(error(revision, 'f')).toContain('Definition head changed');
    // The row keeps its parsed entry, not the diagnostic.
    expect(operatorOf(revision.rawRows.get('f'))).toBe('Equal');
    expect(error(revision, 'g')).toBeUndefined();
    expect(value(revision, 'g')).toBe(1);
    revision.dispose();
  });

  test('a value cycle through a subscript rejects its component', () => {
    const revision = prepare([
      { id: 'a', latex: 'a=b_1' },
      { id: 'b', latex: 'b=a_1' },
      { id: 'c', latex: 'c=2' },
      { id: 'd', latex: 'd=a_1' },
    ]);
    expect(error(revision, 'b')).toContain('Value initialization cycle');
    expect(error(revision, 'a')).toContain('invalid-document-dependency');
    expect(error(revision, 'd')).toContain('invalid-document-dependency');
    expect(revision.rowReferences.get('d')).toContain('a');
    expect(error(revision, 'c')).toBeUndefined();
    expect(value(revision, 'c')).toBe(2);
    revision.dispose();
  });

  test('a reader of a rejected indexed base gets a dependency error', () => {
    for (const base of [
      { id: 'L', latex: 'L=[1,2]', valueType: 'string' },
      { id: 'L', latex: 'L=[1,2]+&' },
    ]) {
      const revision = prepare([{ id: 'y', latex: 'y=L_1' }, base]);
      expect(error(revision, 'L')).toBeDefined();
      expect(error(revision, 'y')).toContain('invalid-document-dependency');
      expect(revision.rowReferences.get('y')).toContain('L');
      revision.dispose();
    }
  });

  test('a valid indexed base absorbed into a name adds no reference', () => {
    const revision = prepare([
      { id: 'a', latex: 'a=1' },
      { id: 'y', latex: 'y=a_1' },
    ]);
    expect(revision.rowErrors.size).toBe(0);
    expect(revision.rowReferences.get('y')).not.toContain('a');
    revision.dispose();
  });

  test('a LaTeX value row named as a library operator (CE-3409)', () => {
    const rows = (...sources: string[]) =>
      sources.map((latex) => ({ id: latex, latex }));
    for (const body of ['t\\mapsto 2t', '(t\\mapsto 2t)']) {
      const input = rows('w=\\sin(3)+1', '\\sin=' + body);
      for (const order of [input, [...input].reverse()]) {
        const revision = prepare(order);
        expect(revision.rowErrors.size).toBe(0);
        expect(value(revision, 'w')).toBe(7);
        revision.dispose();
      }
    }
    // The form of the body is read after the host lowers it.
    const lowering: DocumentSyntax = {
      ...latexSyntax(ce),
      lowerBody: (body, row) =>
        row.latex === '\\sin=5' ? ['Function', body, 't'] : body,
    };
    const lowered = rows('w=\\sin(3)+1', '\\sin=5');
    for (const order of [lowered, [...lowered].reverse()]) {
      const revision = imports.prepare(order, lowering);
      expect(value(revision, 'w')).toBe(6);
      revision.dispose();
    }
    // The walk of `v` reads the body of `\sin`, which holds no function. This
    // must not prepare `E`, which reads `v`: there is no cycle.
    const input = rows('v(n)=\\sin(n)', '\\sin=E_1', 'E=[v(1),2]');
    for (const order of [input, [...input].reverse()]) {
      const revision = prepare(order);
      expect(revision.rowErrors.size).toBe(0);
      expect(value(revision, 'v(3)')).toEqual(['Sin', 3]);
      // `E_1` in the body of `\sin` reads the list `E`, which is settled.
      expect(ce.expr('Sin', { scope: revision.scope }).evaluate().json).toEqual(
        ['Sin', 1]
      );
      revision.dispose();
    }
  });

  test('a blank definition body is a row error on both parse paths', () => {
    // `f(x)=` has an empty split body and takes the recognition path;
    // `f(x)= ` takes the definition parser.
    for (const latex of ['f(x)=', 'f(x)= ']) {
      const revision = prepare([
        { id: 'f', latex },
        { id: 'g', latex: 'g=1' },
      ]);
      expect(error(revision, 'f')).toContain('Incomplete definition body');
      expect(error(revision, 'g')).toBeUndefined();
      expect(value(revision, 'g')).toBe(1);
      revision.dispose();
    }
  });

  test('a body that the definition parser cannot finish is a row error', () => {
    for (const body of ['x+1&', ' ']) {
      const revision = prepare([
        { id: 'f', latex: 'f(x)=' + body },
        { id: 'g', latex: 'g(x)=2x' },
        { id: 'h', latex: 'h(x)=f(x)' },
      ]);
      expect(error(revision, 'f')).toContain('Incomplete definition body');
      expect(JSON.stringify(revision.rawRows.get('f'))).toContain(
        'Incomplete definition body'
      );
      expect(error(revision, 'h')).toContain('invalid-document-dependency');
      expect(error(revision, 'g')).toBeUndefined();
      expect(value(revision, 'g(3)')).toBe(6);
      revision.dispose();
    }
  });

  test('a body that contradicts its stated type rejects the row and its readers', () => {
    const fn = prepare([
      { id: 'f', latex: 'f(x)=x+1', resultType: 'list<number>' },
      { id: 'c', latex: 'c=f(1)' },
      { id: 'd', latex: 'd=2' },
    ]);
    expect(error(fn, 'f')).toContain('does not match');
    expect(error(fn, 'c')).toContain('invalid-document-dependency');
    expect(value(fn, 'd')).toBe(2);
    fn.dispose();
    const v = prepare([
      { id: 'a', latex: 'a=1', valueType: 'string' },
      { id: 'c', latex: 'c=a+1' },
      { id: 'd', latex: 'd=2' },
    ]);
    expect(error(v, 'a')).toContain('a: initializer does not match string');
    expect(error(v, 'c')).toContain('invalid-document-dependency');
    expect(value(v, 'd')).toBe(2);
    v.dispose();
  });

  test('a body that applies an undeclared function is a row error', () => {
    const revision = prepare([
      { id: 'g', latex: 'g(t)=2h(t)' },
      { id: 'c', latex: 'c=2' },
    ]);
    expect(error(revision, 'g')).toContain('provisional heads h');
    expect(value(revision, 'c')).toBe(2);
    revision.dispose();
  });

  test('a reader of an error row sees no value of an earlier revision', () => {
    const good = prepare([
      { id: 'a', latex: 'a=1' },
      { id: 'c', latex: 'c=a+1' },
    ]);
    expect(value(good, 'c')).toBe(2);
    const bad = prepare([
      { id: 'a', latex: 'a=1', valueType: 'string' },
      { id: 'c', latex: 'c=a+1' },
    ]);
    expect(error(bad, 'c')).toContain('invalid-document-dependency');
    expect(value(bad, 'c')).not.toBe(2);
    expect(value(bad, 'a')).not.toBe(1);
    expect(value(good, 'c')).toBe(2);
    bad.dispose();
    good.dispose();
  });

  test('an error row refuses a held value, also when it is writable', () => {
    const revision = prepare(
      [
        { id: 'a', latex: 'a=b_1' },
        { id: 'b', latex: 'b=a_1' },
        { id: 'v', latex: 'v=1', valueType: 'string' },
      ],
      new Set(['a', 'b', 'v'])
    );
    const held = ce.box(5);
    for (const name of ['a', 'b', 'v']) {
      expect(typeof revision.collectionWriteError(name, held)).toBe('string');
      ce.pushScope(revision.scope);
      try {
        expect(() => ce.assign(name, held)).toThrow(ConstantAssignmentError);
      } finally {
        ce.popScope();
      }
      expect(value(revision, name)).not.toBe(5);
    }
    revision.dispose();
  });

  test('a recursion with no base case is a row error', () => {
    for (const { input, failed, dependent } of [
      {
        input: [{ id: 'f', latex: 'f(x)=f(x-1)+1' }],
        failed: 'f',
        dependent: undefined,
      },
      {
        input: [
          { id: 'f', latex: 'f(x)=g(x)+1' },
          { id: 'g', latex: 'g(x)=f(x)' },
        ],
        failed: 'g',
        dependent: 'f',
      },
    ]) {
      const revision = prepare([...input, { id: 'y', latex: 'y=f(2)' }]);
      expect(error(revision, failed)).toContain(
        'Recursive definition with no base case: ' + failed
      );
      if (dependent !== undefined)
        expect(error(revision, dependent)).toContain(
          'invalid-document-dependency'
        );
      expect(error(revision, 'y')).toContain('invalid-document-dependency');
      // A call is an error value, not a recursion-limit throw.
      expect(operatorOf(value(revision, 'f(3)'))).toBe('Error');
      revision.dispose();
    }
  });

  test('a recursion with an arm that may not recurse is accepted', () => {
    for (const [latex, result] of [
      [
        'f(n)=\\begin{cases}1&n\\le0\\\\n f(n-1)&\\text{otherwise}\\end{cases}',
        6,
      ],
      // The call is under a short-circuit `And`.
      ['f(x)=x>0\\land f(x-1)', 'False'],
      // The call is under the binder of a `Sum`.
      ['f(x)=1+\\sum_{k=1}^{x-1}f(k)', 4],
      ['f(x)=x^2', 9],
    ] as const) {
      const revision = prepare([{ id: 'f', latex }]);
      expect(revision.rowErrors.size).toBe(0);
      expect(value(revision, 'f(3)')).toBe(result);
      revision.dispose();
    }
    // The only call is under `Hold`, which is not a strict operator.
    const holdSyntax: DocumentSyntax = {
      split: () => ({ head: 'f', body: '' }),
      recognize: () => ({
        role: 'function',
        head: { name: 'f', params: ['x'] },
        bodyJson: ['Hold', ['f', ['Subtract', 'x', 1]]],
      }),
      normalize: (raw) => raw,
    };
    const revision = imports.prepare([{ id: 'f', latex: 'f' }], holdSyntax);
    expect(revision.rowErrors.size).toBe(0);
    expect(operatorOf(value(revision, 'f(3)'))).toBe('Hold');
    revision.dispose();
  });
});

describe('a parameter read only as a join operand', () => {
  type Json = Parameters<DocumentSyntax['normalize']>[0];
  const joinSyntax = (bodyJson: Json): DocumentSyntax => ({
    split: () => ({ head: 'f', body: '' }),
    recognize: () => ({
      role: 'function',
      head: { name: 'f', params: ['y'] },
      bodyJson,
    }),
    normalize: (raw) => raw,
  });
  const call = (revision: { scope: InspectableScope }, arg: unknown) =>
    JSON.stringify(
      ce.expr(['f', arg as Json], { scope: revision.scope }).evaluate().json
    );
  let ce: ComputeEngine;
  beforeEach(() => {
    ce = new ComputeEngine();
  });

  // A join takes a scalar operand as one element, so the parameter is any
  // value: a scalar argument is admitted, and a list argument is spliced,
  // not broadcast over.
  for (const head of ['ListJoin', 'Join']) {
    test(head + ': a scalar is one element and a list is spliced', () => {
      const environment = createDocumentEnvironment(ce, () => {});
      const imports = environment.createImports(() => {});
      for (const extra of [{}, { resultType: 'list<any>' }]) {
        const revision = imports.prepare(
          [{ id: 'f', latex: 'f', ...extra }],
          joinSyntax([head, ['List', 1, 2], 'y'])
        );
        expect(revision.rowErrors.size).toBe(0);
        expect(call(revision, 7)).toBe('["List",1,2,7]');
        expect(call(revision, ['List', 3, 4])).toBe('["List",1,2,3,4]');
        revision.dispose();
      }
      imports.dispose();
      environment.dispose();
    });
  }

  test('a spread parameter takes a scalar argument', () => {
    const environment = createDocumentEnvironment(ce, () => {});
    const imports = environment.createImports(() => {});
    const revision = imports.prepare(
      [{ id: 'f', latex: 'f' }],
      joinSyntax(['List', ['Spread', 'y'], 0])
    );
    expect(call(revision, 5)).toBe('["List",5,0]');
    expect(call(revision, ['List', 9])).toBe('["List",9,0]');
    revision.dispose();
    imports.dispose();
    environment.dispose();
  });

  test('a parameter that another operator reads keeps its inferred type', () => {
    const environment = createDocumentEnvironment(ce, () => {});
    const imports = environment.createImports(() => {});
    const revision = imports.prepare(
      [{ id: 'f', latex: 'f' }],
      joinSyntax(['ListJoin', ['List', 1, 2], 'y', ['Length', 'y']])
    );
    expect(ce.expr('f', { scope: revision.scope }).type.toString()).toBe(
      '(y: collection) -> list<any>'
    );
    expect(call(revision, 7)).toContain('incompatible-type');
    expect(call(revision, ['List', 3, 4])).toBe('["List",1,2,3,4,2]');
    revision.dispose();
    imports.dispose();
    environment.dispose();
  });
});

describe('the result of a recursive function with no stated result', () => {
  type Json = Parameters<DocumentSyntax['normalize']>[0];
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports(() => {});
  afterAll(() => {
    imports.dispose();
    environment.dispose();
  });
  // Each row is a function definition given as the JSON of its body.
  const prepare = (defs: Record<string, [string[], Json]>) =>
    imports.prepare(
      Object.keys(defs).map((id) => ({ id, latex: id })),
      {
        split: () => ({ head: 'f', body: '' }),
        recognize: (row) => ({
          role: 'function',
          head: { name: row.id, params: defs[row.id][0] },
          bodyJson: defs[row.id][1],
        }),
        normalize: (raw) => raw,
      }
    );
  const typeOf = (revision: { scope: InspectableScope }, name: string) =>
    ce.expr(name, { scope: revision.scope }).type.toString();
  const call = (revision: { scope: InspectableScope }, expr: Json) =>
    JSON.stringify(ce.expr(expr, { scope: revision.scope }).evaluate().json);
  const step = (name: string, ...args: Json[]): Json => [
    name,
    ['Subtract', args[0], 1],
    ...args.slice(1),
  ];
  const cases = (k: string, base: Json, recursive: Json): Json => [
    'Which',
    ['LessEqual', k, 0],
    base,
    'True',
    recursive,
  ];

  test('is the join of its base arms, widened, when the body confirms it', () => {
    const revision = prepare({
      r: [
        ['n'],
        cases('n', ['Tuple', 0, 0], ['Add', step('r', 'n'), ['Tuple', 1, 1]]),
      ],
      s: [
        ['n'],
        cases('n', ['Tuple', 0, 0], ['Add', step('s', 'n'), ['Tuple', 'n', 1]]),
      ],
      C: [
        ['k', 'q'],
        cases(
          'k',
          ['Tuple', 0, 0],
          ['Add', step('C', 'k', 'q'), ['Tuple', 'q', 'q']]
        ),
      ],
      z: [['n'], cases('n', 1, ['Multiply', step('z', 'n'), 'ImaginaryUnit'])],
      f: [['n'], cases('n', 1, ['Multiply', 'n', step('f', 'n')])],
      M: [
        ['n'],
        cases('n', ['List', 0], ['Join', step('M', 'n'), ['List', 'n']]),
      ],
      e: [['n'], cases('n', 1, step('o', 'n'))],
      o: [['n'], cases('n', 0, step('e', 'n'))],
    });
    expect(revision.rowErrors.size).toBe(0);
    expect(typeOf(revision, 'r')).toBe(
      '(unknown) pure -> tuple<number, number>'
    );
    expect(call(revision, ['r', 3])).toBe('["Tuple",3,3]');
    expect(typeOf(revision, 's')).toBe(
      '(unknown) pure -> tuple<number, number>'
    );
    expect(call(revision, ['s', 3])).toBe('["Tuple",6,3]');
    // `(q, q)` with `q` unknown keeps unknown components: a tuple is not a
    // collection, so the sum is not read componentwise as numbers (CE-1983).
    expect(typeOf(revision, 'C')).toBe('(unknown, unknown) pure -> unknown');
    expect(call(revision, ['C', 2, 3])).toBe('["Tuple",6,6]');
    expect(typeOf(revision, 'z')).toBe('(unknown) pure -> number');
    expect(call(revision, ['z', 3])).toBe('["Complex",0,-1]');
    expect(typeOf(revision, 'f')).toBe('(unknown) pure -> number');
    expect(call(revision, ['f', 3])).toBe('6');
    expect(typeOf(revision, 'M')).toBe('(unknown) pure -> list<number>');
    expect(call(revision, ['M', 2])).toBe('["List",0,1,2]');
    expect(typeOf(revision, 'e')).toBe('(unknown) pure -> number');
    expect(typeOf(revision, 'o')).toBe('(unknown) pure -> number');
    expect(call(revision, ['e', 3])).toBe('0');
    revision.dispose();
  });

  test('stays open when no guess is made or the body refuses it', () => {
    const revision = prepare({
      // The base arm is a parameter: the guess would be `unknown`.
      P: [
        ['k', 'q'],
        cases('k', 'q', ['Add', step('P', 'k', 'q'), ['Tuple', 1, 2]]),
      ],
      // `(0, 0) + q` with `q` unknown is a `tuple<number, number>`: a number
      // `q` has no sum with a point (CE-1319). So the guess holds.
      B: [
        ['k', 'q'],
        cases('k', ['Tuple', 0, 0], ['Add', step('B', 'k', 'q'), 'q']),
      ],
      // A list recursion keeps `list<any>`: `[]` gives the open guess
      // `list<unknown>`.
      L: [
        ['n'],
        cases('n', ['List'], ['ListJoin', step('L', 'n'), ['List', 'n']]),
      ],
    });
    expect(revision.rowErrors.size).toBe(0);
    expect(typeOf(revision, 'P')).toBe('(unknown, unknown) pure -> unknown');
    expect(call(revision, ['P', 3, ['Tuple', 1, 1]])).toBe('["Tuple",4,7]');
    expect(typeOf(revision, 'B')).toBe(
      '(unknown, unknown) pure -> tuple<number, number>'
    );
    expect(call(revision, ['B', 2, ['Tuple', 1, 3]])).toBe('["Tuple",2,6]');
    expect(typeOf(revision, 'L')).toBe('(unknown) pure -> list<any>');
    expect(call(revision, ['L', 3])).toBe('["List",1,2,3]');
    revision.dispose();
  });
});

describe('Document type policy', () => {
  const fromCallSites: DocumentTypePolicy = ({ definitions }) =>
    new Map(
      definitions.flatMap((row) => {
        const type = row.callSiteTypes?.[0];
        return type === undefined
          ? []
          : [[row.id, { formalTypes: { [row.params[0]]: type } }]];
      })
    );

  function document() {
    const ce = new ComputeEngine();
    const environment = createDocumentEnvironment(ce, () => {});
    const imports = environment.createImports(() => {});
    return {
      ce,
      prepare(rows: DocumentSourceRow[], typePolicy = fromCallSites) {
        return imports.prepare(rows, latexSyntax(ce), undefined, {
          typePolicy,
        });
      },
      dispose() {
        imports.dispose();
        environment.dispose();
      },
    };
  }

  test('scalar-to-point edits and their reversal agree with a fresh document', () => {
    const editing = document();
    function prepare(doc: ReturnType<typeof document>, argument: string) {
      const revision = doc.prepare([
        { id: 'f', latex: 'f(p)=p' },
        { id: 'v', latex: 'v=f(' + argument + ')' },
        { id: 'bad', latex: 'b(q)=q', formalTypes: { q: 'bad-type(' } },
      ]);
      try {
        return {
          contracts: [...revision.promotedContracts!],
          type: String(doc.ce.expr('f', { scope: revision.scope }).type),
          diagnostics: [...revision.rowErrors].map(([id, error]) => [
            id,
            error.json,
          ]),
          value: doc.ce.expr('v', { scope: revision.scope }).evaluate().json,
        };
      } finally {
        revision.dispose();
      }
    }
    try {
      for (const [argument, expectedType, expectedValue] of [
        ['2', 'real', 2],
        ['(1,2)', 'tuple<real, real>', ['Tuple', 1, 2]],
        ['2', 'real', 2],
      ] as const) {
        const fresh = document();
        try {
          const result = prepare(editing, argument);
          expect(result).toEqual(prepare(fresh, argument));
          expect(result.contracts).toEqual([
            ['f', { formalTypes: { p: expectedType } }],
          ]);
          expect(result.diagnostics.map(([id]) => id)).toEqual(['bad']);
          expect(result.value).toEqual(expectedValue);
        } finally {
          fresh.dispose();
        }
      }
    } finally {
      editing.dispose();
    }
  });

  test('uses the types of newly typed callers as further evidence', () => {
    const doc = document();
    const revision = doc.prepare([
      { id: 'd', latex: 'd(p)=\\sqrt{p.x^2+p.y^2}' },
      { id: 'g', latex: 'g(q)=d(q)' },
      { id: 'v', latex: 'v=g((3,4))' },
    ]);
    try {
      expect(revision.rowErrors.size).toBe(0);
      expect(revision.promotedContracts!.get('d')).toEqual({
        formalTypes: { p: 'tuple<real, real>' },
      });
      expect(revision.promotedContracts!.get('g')).toEqual({
        formalTypes: { q: 'tuple<real, real>' },
      });
      expect(doc.ce.expr('v', { scope: revision.scope }).evaluate().json).toBe(
        5
      );
    } finally {
      revision.dispose();
      doc.dispose();
    }
  });

  test('backs out contracts that invalidate a definition or formula and keeps independent ones', () => {
    const doc = document();
    const revision = doc.prepare(
      [
        { id: 'f', latex: 'f(p)=p' },
        { id: 'plot', latex: 'f(2)' },
        { id: 'g', latex: 'g(p)=p' },
        { id: 'a', latex: 'a=g(2)' },
        { id: 'h', latex: 'h(p)=p+1' },
        { id: 'b', latex: 'b=h(2)' },
        { id: 'k', latex: 'k(q)=q', formalTypes: { q: 'integer' } },
        { id: 'r', latex: 'r(q)=q+1' },
      ],
      () =>
        new Map<string, DocumentRowTypeContract>([
          ['f', { formalTypes: { p: 'tuple<real, real>' } }],
          ['g', { formalTypes: { p: 'tuple<real, real>' } }],
          ['h', { formalTypes: { p: 'real' } }],
          ['k', { formalTypes: { q: 'string' } }],
          ['r', { formalTypes: { q: 'real' }, resultType: 'string' }],
        ])
    );
    try {
      expect(revision.rowErrors.size).toBe(0);
      // Each type is accepted or rejected alone: `r` keeps the type of `q`.
      expect([...revision.promotedContracts!]).toEqual([
        ['h', { formalTypes: { p: 'real' } }],
        ['r', { formalTypes: { q: 'real' } }],
      ]);
      // `k` states the type of `q`, so the policy cannot propose one.
      expect([...revision.rejectedContracts!]).toEqual([
        ['f', { formalTypes: { p: 'tuple<real, real>' } }],
        ['g', { formalTypes: { p: 'tuple<real, real>' } }],
        ['r', { resultType: 'string' }],
      ]);
      const scope = revision.scope;
      expect(doc.ce.parse('f(2)', { scope }).evaluate().json).toBe(2);
      expect(doc.ce.expr('a', { scope }).evaluate().json).toBe(2);
      expect(doc.ce.expr('b', { scope }).evaluate().json).toEqual(3);
      expect(String(doc.ce.expr('k', { scope }).type)).toContain('integer');
    } finally {
      revision.dispose();
      doc.dispose();
    }
  });

  test('declines a promotion that gives an open formula an error type', () => {
    const doc = document();
    const revision = doc.prepare(
      [
        { id: 'f', latex: 'f(p)=p' },
        { id: 'width', latex: '\\operatorname{Field}(f(Q),\\text{width})' },
        { id: 'g', latex: 'g(q)=q+1' },
        { id: 'v', latex: 'v=g(2)' },
      ],
      () =>
        new Map([
          ['f', { formalTypes: { p: 'real' } }],
          ['g', { formalTypes: { q: 'real' } }],
        ])
    );
    try {
      const { ce } = doc;
      const { scope } = revision;
      const formula = ce.box(revision.rawRows.get('width')!, { scope });
      expect(formula.isValid).toBe(true);
      expect(formula.type.type).toBe('unknown');
      expect(formula.evaluate().operator).toBe('Field');
      expect(revision.rowErrors.size).toBe(0);
      expect([...revision.promotedContracts!]).toEqual([
        ['g', { formalTypes: { q: 'real' } }],
      ]);
      expect(ce.expr('v', { scope }).evaluate().json).toBe(3);
    } finally {
      revision.dispose();
      doc.dispose();
    }
  });

  test('the host can choose between elementwise calls and whole-list arguments', () => {
    const doc = document();
    const rows = [
      { id: 'f', latex: 'f(p)=[p,p]' },
      { id: 'v', latex: 'v=f([1,2])' },
    ];
    try {
      // Only a `broadcastable<T>` parameter maps (parameter-binding model,
      // P3); a parameter declared `real` refuses a list (P2).
      for (const [type, value] of [
        ['broadcastable<real>', ['List', ['List', 1, 1], ['List', 2, 2]]],
        ['list<real>', ['List', ['List', 1, 2], ['List', 1, 2]]],
      ] as const) {
        const revision = doc.prepare(rows, ({ definitions }) => {
          if (definitions[0].callSiteTypes?.[0] === undefined) return new Map();
          return new Map([['f', { formalTypes: { p: type } }]]);
        });
        try {
          expect(revision.rowErrors.size).toBe(0);
          expect(revision.promotedContracts!.get('f')).toEqual({
            formalTypes: { p: type },
          });
          expect(
            doc.ce.expr('v', { scope: revision.scope }).evaluate().json
          ).toEqual(value);
        } finally {
          revision.dispose();
        }
      }
    } finally {
      doc.dispose();
    }
  });

  test('the type of a call passes through a chain of functions', () => {
    const doc = document();
    const names = ['a', 'b', 'c', 'd', 'g', 'h'];
    const revision = doc.prepare([
      { id: 'v', latex: 'v=a((1,2))' },
      ...names.map((name, i) => ({
        id: name,
        latex: `${name}(p)=${i < 5 ? names[i + 1] + '(p)' : 'p+p'}`,
      })),
    ]);
    try {
      expect(revision.rowErrors.size).toBe(0);
      expect([...revision.promotedContracts!]).toEqual(
        names.map((name) => [name, { formalTypes: { p: 'tuple<real, real>' } }])
      );
      expect(revision.rejectedContracts!.size).toBe(0);
      expect(
        doc.ce.expr('v', { scope: revision.scope }).evaluate().json
      ).toEqual(['Tuple', 2, 4]);
    } finally {
      revision.dispose();
      doc.dispose();
    }
  });

  test('the policy sees a rejected type and can propose another', () => {
    const doc = document();
    const seen: unknown[] = [];
    const revision = doc.prepare(
      [
        { id: 'f', latex: 'f(p)=p+1' },
        { id: 'v', latex: 'v=f(2)' },
      ],
      ({ promotedContracts, rejectedContracts }) => {
        seen.push([[...promotedContracts!], [...rejectedContracts!]]);
        const p = rejectedContracts!.has('f') ? 'real' : 'string';
        return new Map([['f', { formalTypes: { p } }]]);
      }
    );
    try {
      expect(seen).toEqual([
        [[], []],
        [[], [['f', { formalTypes: { p: 'string' } }]]],
        [[['f', { formalTypes: { p: 'real' } }]], []],
      ]);
      expect(revision.rowErrors.size).toBe(0);
      expect(revision.rejectedContracts!.size).toBe(0);
    } finally {
      revision.dispose();
      doc.dispose();
    }
  });

  test('an accepted type that refuses a call typed later is withdrawn', () => {
    const doc = document();
    // `b` gets a number from `w` in the first round, and the point of `v`,
    // through `z` and `a`, in the third.
    const revision = doc.prepare([
      { id: 'b', latex: 'b(p)=p+p' },
      { id: 'w', latex: 'w=b(2)' },
      { id: 'a', latex: 'a(p)=b(p)' },
      { id: 'z', latex: 'z(p)=a(p)' },
      { id: 'v', latex: 'v=z((3,4))' },
    ]);
    try {
      expect(revision.rowErrors.size).toBe(0);
      const point = { formalTypes: { p: 'tuple<real, real>' } };
      expect(revision.promotedContracts!.get('z')).toEqual(point);
      expect(revision.promotedContracts!.get('a')).toEqual(point);
      // The first type of `b`, `real`, refuses the call in `a`.
      expect(revision.promotedContracts!.get('b')).toEqual({
        formalTypes: { p: 'real | tuple<real, real>' },
      });
      expect(revision.rejectedContracts!.size).toBe(0);
      const { scope } = revision;
      expect(doc.ce.expr('w', { scope }).evaluate().json).toBe(4);
      expect(doc.ce.expr('v', { scope }).evaluate().json).toEqual([
        'Tuple',
        6,
        8,
      ]);
    } finally {
      revision.dispose();
      doc.dispose();
    }
  });

  test.each([
    ['alone', undefined, []],
    // The evidence of the refused calls of `b` is the same before and after
    // the call in `a` is refused.
    [
      'beside a call that is refused from the start',
      { q: 'real' },
      [{ id: 'k', latex: 'k=b((1,2),(3,4))' }],
    ],
  ])(
    'only the parameter that refuses is withdrawn, %s',
    (_label, stated, others) => {
      const { ce, dispose } = document();
      const environment = createDocumentEnvironment(ce, () => {});
      const imports = environment.createImports(() => {});
      const base = latexSyntax(ce);
      // `b` has two parameters, which `latexSyntax()` does not read.
      const syntax: DocumentSyntax = {
        ...base,
        recognize: (row, ...rest) =>
          row.id === 'b'
            ? { role: 'function', head: { name: 'b', params: ['p', 'q'] } }
            : base.recognize(row, ...rest),
      };
      const revision = imports.prepare(
        [
          { id: 'b', latex: 'b(p,q)=p q', formalTypes: stated },
          { id: 'w', latex: 'w=b(2,2)' },
          { id: 'a', latex: 'a(p)=b(p,3)' },
          { id: 'z', latex: 'z(p)=a(p)' },
          { id: 'v', latex: 'v=z((3,4))' },
          ...others,
        ],
        syntax,
        undefined,
        {
          typePolicy: ({ definitions }) =>
            new Map(
              definitions.map((row) => [
                row.id,
                {
                  formalTypes: Object.fromEntries(
                    row.params.flatMap((param, i) => {
                      const type = row.callSiteTypes?.[i];
                      return type === undefined ? [] : [[param, type]];
                    })
                  ),
                },
              ])
            ),
        }
      );
      try {
        expect(revision.promotedContracts!.get('a')).toEqual({
          formalTypes: { p: 'tuple<real, real>' },
        });
        expect(revision.promotedContracts!.get('b')).toEqual({
          formalTypes: {
            p: 'real | tuple<real, real>',
            ...(stated === undefined ? { q: 'real' } : {}),
          },
        });
        expect(revision.rejectedContracts!.has('b')).toBe(false);
      } finally {
        revision.dispose();
        imports.dispose();
        environment.dispose();
        dispose();
      }
    }
  );

  test('a withdrawal that shows another refusal withdraws that type too', () => {
    const doc = document();
    // With the point type of `h`, `f` refuses its argument. `k` reads `h`, so
    // the refusal of `g` shows only once the type of `f` is withdrawn.
    const revision = doc.prepare([
      { id: 'f', latex: 'f(t)=t' },
      { id: 'g', latex: 'g(t)=t' },
      { id: 'w', latex: 'w=f(2)' },
      { id: 'u', latex: 'u=g(2)' },
      { id: 'h', latex: 'h(t)=f(t)' },
      { id: 'k', latex: 'k(t)=g(h(t))' },
      { id: 'z', latex: 'z(t)=h(t)' },
      { id: 'v', latex: 'v=z((3,4))' },
    ]);
    try {
      expect(revision.rowErrors.size).toBe(0);
      const point = { formalTypes: { t: 'tuple<real, real>' } };
      const both = { formalTypes: { t: 'real | tuple<real, real>' } };
      expect([...revision.promotedContracts!]).toEqual([
        ['f', both],
        ['g', both],
        ['h', point],
        ['z', point],
      ]);
    } finally {
      revision.dispose();
      doc.dispose();
    }
  });

  test('a policy that never stops proposing rejected types ends', () => {
    const doc = document();
    let calls = 0;
    const revision = doc.prepare(
      [
        { id: 'f', latex: 'f(p)=p' },
        { id: 'v', latex: 'v=f(2)' },
      ],
      () => {
        const type = 'tuple<' + Array(++calls).fill('string').join(', ') + '>';
        return new Map([['f', { formalTypes: { p: type } }]]);
      }
    );
    try {
      expect(calls).toBe(4);
      expect(revision.promotedContracts!.size).toBe(0);
      expect(revision.rejectedContracts!.has('f')).toBe(true);
      expect(revision.rowErrors.size).toBe(0);
    } finally {
      revision.dispose();
      doc.dispose();
    }
  });

  test.each([
    // The type refuses the argument of the call in `v7`.
    ['tuple<real, real>', 'v7=f_7(2)', ''],
    // The type makes the body of `f_7` an error.
    ['string', 'v7=2', ''],
    // The row is an error with or without the type.
    ['real', 'v7=2', 'f_{7}(p)=p+\\sin((1,2),3)'],
  ])('one bad type of many (%s) costs one more draft', (bad, call, body) => {
    const { ce, dispose } = document();
    const environment = createDocumentEnvironment(ce, () => {});
    const imports = environment.createImports(() => {});
    const syntax = latexSyntax(ce);
    let drafts = 0;
    const rows = Array.from({ length: 16 }, (_, i) => [
      { id: 'f' + i, latex: (i === 7 && body) || `f_{${i}}(p)=p+1` },
      { id: 'v' + i, latex: i === 7 ? call : `v${i}=f_{${i}}(2)` },
    ]).flat();
    const revision = imports.prepare(
      rows,
      {
        ...syntax,
        split(source) {
          if (source === rows[0].latex) drafts += 1;
          return syntax.split(source);
        },
      },
      undefined,
      {
        typePolicy: ({ definitions }) =>
          new Map(
            definitions
              .filter(({ role }) => role === 'function')
              .map(({ id }) => [
                id,
                { formalTypes: { p: id === 'f7' ? bad : 'real' } },
              ])
          ),
      }
    );
    try {
      expect(revision.promotedContracts!.size).toBe(15);
      expect([...revision.rejectedContracts!]).toEqual([
        ['f7', { formalTypes: { p: bad } }],
      ]);
      // No type, every type, and every type but the bad one.
      expect(drafts).toBe(3);
    } finally {
      revision.dispose();
      imports.dispose();
      environment.dispose();
      dispose();
    }
  });
});

describe('call-site types', () => {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports(() => {});
  afterAll(() => {
    imports.dispose();
    environment.dispose();
  });
  const callSiteTypes = (input: DocumentSourceRow[]) => {
    const revision = imports.prepare(input, latexSyntax(ce));
    expect(revision.rowErrors.size).toBe(0);
    const result = Object.fromEntries(
      revision.definitions.map((d) => [d.name, d.callSiteTypes])
    );
    revision.dispose();
    return result;
  };
  const d = { id: 'd', latex: 'd(p)=\\sqrt{p.x^2+p.y^2}' };
  const h = { id: 'h', latex: 'h(v)=v' };

  test('join the widened argument types of every call', () => {
    const points = [
      d,
      { id: 'A', latex: 'A=d((3,4))' },
      { id: 'B', latex: 'B=d((1,2))' },
    ];
    expect(callSiteTypes(points)).toEqual({
      d: ['tuple<real, real>'],
      A: undefined,
      B: undefined,
    });
    // A point and a list of points give their union.
    expect(
      callSiteTypes([...points, { id: 'C', latex: 'C=d([(3,4),(6,8)])' }]).d
    ).toEqual(['list<tuple<real, real>^2> | tuple<real, real>']);
    // A list keeps its length; two lengths give the type join.
    expect(callSiteTypes([h, { id: 'A', latex: 'A=h([1,2,3])' }]).h).toEqual([
      'vector<real^3>',
    ]);
    expect(
      callSiteTypes([
        h,
        { id: 'A', latex: 'A=h([1,2,3])' },
        { id: 'B', latex: 'B=h([1,2])' },
      ]).h
    ).toEqual(['vector<real^2> | vector<real^3>']);
    // A number that may be complex is a `number`.
    expect(
      callSiteTypes([
        h,
        { id: 'A', latex: 'A=h(2.5)' },
        { id: 'B', latex: 'B=h(i)' },
      ]).h
    ).toEqual(['number']);
  });

  test('is undefined with no call or with an open argument', () => {
    expect(callSiteTypes([d]).d).toEqual([undefined]);
    // `q` is inferred as `collection<any> | tuple`, which has an open part.
    expect(
      callSiteTypes([
        d,
        { id: 'g', latex: 'g(q)=d(q)' },
        { id: 'E', latex: 'E=g((1,1))' },
      ])
    ).toEqual({ d: [undefined], g: ['tuple<real, real>'], E: undefined });
  });

  test('ignore an open argument when another call has a closed one', () => {
    const rows = [
      d,
      { id: 'g', latex: 'g(q)=d(q)' },
      { id: 'E', latex: 'E=g((1,1))' },
      { id: 'A', latex: 'A=d((3,4))' },
    ];
    const entry = callSiteTypes(rows).d;
    expect(entry).toEqual(['tuple<real, real>']);
    // The entry describes the closed call only. Declared as the formal type,
    // it still accepts a call with an `unknown` argument.
    const revision = imports.prepare(
      [
        { ...d, formalTypes: { p: entry[0]! } },
        { id: 'g', latex: 'g(q)=d(q)', formalTypes: { q: 'unknown' } },
        { id: 'A', latex: 'A=d((3,4))' },
      ],
      latexSyntax(ce)
    );
    expect(revision.rowErrors.size).toBe(0);
    expect(
      ce.parse('g((3,4))', { scope: revision.scope }).evaluate().json
    ).toEqual(5);
    revision.dispose();
  });

  test('read a typed formal as shadowing the function of its name', () => {
    // The call `f(1)` in `g` calls the formal `f`, not the row `f`.
    expect(
      callSiteTypes([
        { id: 'f', latex: 'f(x)=x' },
        { id: 'A', latex: 'A=f((1,2))' },
        {
          id: 'g',
          latex: 'g(f)=f(1)',
          formalTypes: { f: '(real) -> real' },
        },
      ]).f
    ).toEqual(['tuple<real, real>']);
  });

  describe('of rows given as JSON', () => {
    type Json = Parameters<DocumentSyntax['normalize']>[0];
    const h: [string[], Json] = [['v'], 'v'];
    // A row with parameters is a function, a row without is a value.
    const jsonCallSiteTypes = (defs: Record<string, [string[], Json]>) => {
      const revision = imports.prepare(
        Object.keys(defs).map((id) => ({ id, latex: id })),
        {
          split: () => ({ head: 'f', body: '' }),
          recognize: (row) => ({
            role: defs[row.id][0].length > 0 ? 'function' : 'value',
            head: { name: row.id, params: defs[row.id][0] },
            bodyJson: defs[row.id][1],
          }),
          normalize: (raw) => raw,
        }
      );
      expect(revision.rowErrors.size).toBe(0);
      const result = revision.definitions.find(
        (d) => d.name === 'h'
      )!.callSiteTypes;
      revision.dispose();
      return result;
    };
    const point: [string[], Json] = [[], ['h', ['Tuple', 1, 2]]];

    test('are undefined when the function is read as a value', () => {
      expect(
        jsonCallSiteTypes({ h, k: [['u'], 'u'], A: point, B: [[], ['k', 'h']] })
      ).toEqual([undefined]);
    });

    test('read the operands of a document function named Hold', () => {
      // `Hold` is a row of the document, not the library operator: `h` is
      // read as a value.
      expect(
        jsonCallSiteTypes({
          h,
          Hold: [['y'], 'y'],
          A: point,
          B: [[], ['Hold', 'h']],
        })
      ).toEqual([undefined]);
    });

    test('skip the operands of Hold', () => {
      expect(
        jsonCallSiteTypes({ h, A: point, B: [[], ['Hold', ['h', 'x']]] })
      ).toEqual(['tuple<real, real>']);
    });

    test('join the arms of a union that widen to the same type', () => {
      // `(1.5, 2, 0)` and `(1, 2.5, 3)` have different literal types that
      // both widen to `tuple<real, real, real>`.
      expect(
        jsonCallSiteTypes({
          h,
          A: [[], ['h', ['List', ['Tuple', 1.5, 2, 0], ['Tuple', 1, 2.5, 3]]]],
        })
      ).toEqual(['list<tuple<real, real, real>^2>']);
    });

    test('read the values of a dictionary', () => {
      expect(
        jsonCallSiteTypes({
          h,
          A: [[], ['Dictionary', ['KeyValuePair', "'k'", ['h', 1]]]],
        })
      ).toEqual(['real']);
    });

    test('are undefined for a record with an open field named name', () => {
      const record = (value: Json): [string[], Json] => [
        [],
        ['h', ['Dictionary', ['KeyValuePair', "'name'", value]]],
      ];
      expect(jsonCallSiteTypes({ h, A: record('x') })).toEqual([undefined]);
      expect(jsonCallSiteTypes({ h, A: record(1) })).toEqual([
        'record{name: integer}',
      ]);
    });
  });

  describe('of a call that a stated type refuses (CE-4026, CE-4028)', () => {
    type Json = Parameters<DocumentSyntax['normalize']>[0];
    type Row = {
      params?: string[];
      body: Json;
      formalTypes?: Record<string, string>;
    };
    const NUMBER = 'broadcastable<number>';
    const POINT = 'broadcastable<tuple<real, real>>';
    const s = (q?: string): Row => ({
      params: ['q'],
      body: ['Multiply', 2, 'q'],
      ...(q === undefined ? {} : { formalTypes: { q } }),
    });
    const g: Row = { params: ['x'], body: 'x' };
    const pointCall: Json = ['s', ['Tuple', 1, 2]];
    const prepareRows = (
      defs: Record<string, Row>,
      formulas: Json[] = [],
      previous?: ReturnType<typeof imports.prepare>
    ) =>
      imports.prepare(
        [
          ...Object.entries(defs).map(([id, { formalTypes }]) => ({
            id,
            latex: id,
            ...(formalTypes === undefined ? {} : { formalTypes }),
          })),
          ...formulas.map((_, i) => ({ id: 'F' + i, latex: '0' })),
        ],
        {
          split: (source) =>
            source in defs ? { head: source, body: '' } : undefined,
          recognize: ({ id }) =>
            id in defs
              ? {
                  role: defs[id].params === undefined ? 'value' : 'function',
                  head: { name: id, params: defs[id].params ?? [] },
                  bodyJson: defs[id].body,
                }
              : undefined,
          normalize: (raw) => raw,
          lowerBody: (raw, { id }) =>
            id in defs ? raw : formulas[Number(id.slice(1))],
          fieldAxes: new Set(['t']),
        },
        undefined,
        previous === undefined ? undefined : { previous }
      );
    /** The types of the valid calls, then those of the refused calls. */
    const entriesOf = (
      revision: ReturnType<typeof imports.prepare>,
      name = 's'
    ) => {
      const row = revision.definitions.find((d) => d.name === name)!;
      return [row.callSiteTypes, row.refusedCallSiteTypes];
    };
    const entries = (
      defs: Record<string, Row>,
      formulas: Json[] = [],
      name = 's'
    ) => {
      const revision = prepareRows(defs, formulas);
      const result = entriesOf(revision, name);
      revision.dispose();
      return result;
    };

    test('give the type of a refused literal in a formula row', () => {
      expect(entries({ s: s(NUMBER) }, [pointCall])).toEqual([
        [undefined],
        ['tuple<real, real>'],
      ]);
      expect(entries({ s: s(POINT) }, [['s', 3]])).toEqual([
        [undefined],
        ['real'],
      ]);
      // A refused call inside another expression, and beside a valid call.
      expect(
        entries({ s: s(NUMBER) }, [
          ['Add', pointCall, 1],
          ['s', 3],
        ])
      ).toEqual([['real'], ['tuple<real, real>']]);
    });

    test('are apart from the types of the valid calls', () => {
      const x = { x: NUMBER };
      const A: Row = { body: pointCall };
      expect(
        entries({
          s: s(POINT),
          A,
          g: { params: ['x'], body: ['s', 'x'], formalTypes: x },
        })
      ).toEqual([['tuple<real, real>'], ['number']]);
      // The other calls of a row with a refused call are in neither field.
      const r: Row = { params: ['p'], body: 'p' };
      const both: Row = {
        params: ['x'],
        body: ['List', ['s', 'x'], ['r', 'x']],
        formalTypes: x,
      };
      const B: Row = { body: ['r', ['Tuple', 1, 2]] };
      expect(entries({ s: s(POINT), r, B, both }, [], 'r')).toEqual([
        ['tuple<real, real>'],
        [undefined],
      ]);
      expect(entries({ s: s(POINT), r, B, both })).toEqual([
        [undefined],
        ['number'],
      ]);
    });

    test('do not change when the function is read as a value', () => {
      const asValue: Json = ['List', 's'];
      expect(entries({ s: s(NUMBER) }, [['s', 3], pointCall, asValue])).toEqual(
        [[undefined], ['tuple<real, real>']]
      );
      // In the row of the refused call: the valid calls keep their types.
      expect(
        entries({ s: s(NUMBER) }, [
          ['s', 3],
          ['List', pointCall, asValue],
        ])
      ).toEqual([['real'], ['tuple<real, real>']]);
    });

    test('are types of valid calls when the call boxes without an error', () => {
      const C: Row = { body: ['Tuple', 1, 2] };
      expect(entries({ s: s(NUMBER), C }, [['s', 'C']])).toEqual([
        ['tuple<real, real>'],
        [undefined],
      ]);
    });

    test('give the types of the other arguments of the call', () => {
      const k: Row = {
        params: ['a', 'b'],
        body: ['Multiply', 'a', 'b'],
        formalTypes: { a: NUMBER, b: NUMBER },
      };
      expect(entries({ k }, [['k', 2, ['Tuple', 1, 2]]], 'k')).toEqual([
        [undefined, undefined],
        ['real', 'tuple<real, real>'],
      ]);
    });

    test('give the type of a point with more coordinates than stated', () => {
      const f: Row = {
        params: ['p', 'q'],
        body: ['Multiply', ['At', 'p', 1], 'q'],
        formalTypes: { p: 'tuple<real, real>' },
      };
      expect(entries({ f }, [['f', ['Tuple', 1, 2, 3], 4]], 'f')).toEqual([
        [undefined, undefined],
        ['tuple<real, real, real>', 'real'],
      ]);
    });

    test('give the type of a refused literal in a definition row', () => {
      for (const row of [
        { body: pointCall },
        { params: ['x'], body: ['Add', 'x', pointCall] },
        // A field: the row reads the axis `t`.
        { body: ['List', 't', pointCall] },
      ] as Row[]) {
        const revision = prepareRows({ s: s(NUMBER), A: row });
        // The row is still an error.
        expect([...revision.rowErrors.keys()]).toEqual(['A']);
        expect(entriesOf(revision)).toEqual([
          [undefined],
          ['tuple<real, real>'],
        ]);
        // A revision that reuses the row gives the same entry.
        const next = prepareRows({ s: s(NUMBER), A: row }, [], revision);
        expect([...next.rowErrors.keys()]).toEqual(['A']);
        expect(entriesOf(next)).toEqual([[undefined], ['tuple<real, real>']]);
        expect(next.scope.bindings.get('A')).toBe(
          revision.scope.bindings.get('A')
        );
        next.dispose();
        revision.dispose();
      }
    });

    test('leave a refused argument that reads a field axis open', () => {
      const defs = { s: s(NUMBER), A: { body: ['s', ['Tuple', 't', 1]] } };
      expect(entries(defs as Record<string, Row>)).toEqual([
        [undefined],
        [undefined],
      ]);
      expect(entries({ s: s(NUMBER) }, [['s', ['Tuple', 't', 1]]])).toEqual([
        [undefined],
        [undefined],
      ]);
    });

    test('give nothing from a row with another error', () => {
      for (const other of [
        ['Sin', ['Tuple', 1, 2]],
        ['s', 1, 2],
        ['Error', "'written'"],
        // An error that the source of the row holds is not a refusal.
        [
          's',
          [
            'Error',
            ['ErrorCode', "'incompatible-type'", "'number'", "'string'"],
            3,
          ],
        ],
      ] as Json[]) {
        const body: Json = ['List', pointCall, other];
        expect(entries({ s: s(NUMBER) }, [body])).toEqual([
          [undefined],
          [undefined],
        ]);
        expect(entries({ s: s(NUMBER), A: { body } })).toEqual([
          [undefined],
          [undefined],
        ]);
      }
    });

    test('are undefined for a function called with a refused call', () => {
      // The call of `g` is in a row that is an error, and `g` refuses nothing.
      expect(
        entries(
          { s: s(NUMBER), g },
          [
            ['g', pointCall],
            ['g', 2],
          ],
          'g'
        )
      ).toEqual([['real'], [undefined]]);
      // `g(s(C))` boxes without an error, with an argument of type `error`.
      expect(
        entries(
          { s: s(NUMBER), g, C: { body: ['Tuple', 1, 2] } },
          [
            ['g', ['s', 'C']],
            ['g', 2],
          ],
          'g'
        )
      ).toEqual([[undefined], [undefined]]);
    });
  });

  test('are undefined for an argument of a transparent alias type', () => {
    // The registries are read-only while a Document is live: the profile of
    // an engine of its own declares the alias, in the profile scope that the
    // rows read.
    const engine = new ComputeEngine();
    const env = createDocumentEnvironment(engine, () => {
      engine.declareType('OpenRows', 'list<any>', { alias: true });
    });
    const imp = env.createImports(() => {});
    const bodies: Record<string, [string[], unknown]> = {
      h: [['v'], 'v'],
      g: [['q'], ['h', 'q']],
    };
    const revision = imp.prepare(
      [
        { id: 'h', latex: 'h' },
        { id: 'g', latex: 'g', formalTypes: { q: 'OpenRows' } },
      ],
      {
        split: () => ({ head: 'f', body: '' }),
        recognize: (row) => ({
          role: 'function',
          head: { name: row.id, params: bodies[row.id][0] },
          bodyJson: bodies[row.id][1] as never,
        }),
        normalize: (raw) => raw,
      }
    );
    expect(revision.rowErrors.size).toBe(0);
    expect(
      revision.definitions.find((d) => d.name === 'h')!.callSiteTypes
    ).toEqual([undefined]);
    revision.dispose();
    imp.dispose();
    env.dispose();
  });

  describe('of formula rows', () => {
    type Json = Parameters<DocumentSyntax['normalize']>[0];
    const engine = new ComputeEngine();
    const env = createDocumentEnvironment(engine, () => {});
    // The axis `t` is also an input declared `real`.
    const imp = env.createImports((input) => {
      input('s', 'real');
      input('t', 'real');
    });
    afterAll(() => {
      imp.dispose();
      env.dispose();
    });
    const defs: Record<string, [string[], Json]> = {
      g: [['v'], 'v'],
      d: [
        ['p'],
        [
          'Sqrt',
          ['Add', ['Square', ['At', 'p', 1]], ['Square', ['At', 'p', 2]]],
        ],
      ],
      // `P(k, q) = q` when `k <= 0`, else `P(k - 1, q) + (1, 1)`.
      P: [
        ['k', 'q'],
        [
          'Which',
          ['LessEqual', 'k', 0],
          'q',
          'True',
          ['Add', ['P', ['Subtract', 'k', 1], 'q'], ['Tuple', 1, 1]],
        ],
      ],
      // `H(f) = f(1)`, with `f: (real) -> real`.
      H: [['f'], ['f', 1]],
    };
    // A row whose ID is in `defs` is a function definition given as JSON,
    // and one whose ID is in `values` a value row. Any other row is a
    // formula row, parsed from its LaTeX, or given as `{ json }`.
    type Formula = string | { json: Json };
    const prepareRows = (
      formulas: Formula[],
      values: Record<string, Json> = {}
    ) => {
      const json = new Map<string, Json>();
      return imp.prepare(
        [
          ...Object.keys(defs).map((id) => ({
            id,
            latex: id,
            ...(id === 'H' ? { formalTypes: { f: '(real) -> real' } } : {}),
          })),
          ...Object.keys(values).map((id) => ({ id, latex: id })),
          ...formulas.map((formula, i) => {
            if (typeof formula === 'string')
              return { id: 'F' + i, latex: formula };
            json.set('F' + i, formula.json);
            return { id: 'F' + i, latex: '0' };
          }),
        ],
        {
          split: (source) =>
            source in defs || source in values
              ? { head: 'f', body: '' }
              : undefined,
          recognize: (row) =>
            row.id in defs
              ? {
                  role: 'function',
                  head: { name: row.id, params: defs[row.id][0] },
                  bodyJson: defs[row.id][1],
                }
              : row.id in values
                ? {
                    role: 'value',
                    head: { name: row.id, params: [] },
                    bodyJson: values[row.id],
                  }
                : undefined,
          normalize: (raw) => raw,
          lowerBody: (raw, row) => json.get(row.id) ?? raw,
          fieldAxes: new Set(['x', 't']),
        }
      );
    };
    const formulaCallSiteTypes = (
      formulas: Formula[],
      values: Record<string, Json> = {}
    ) => {
      const revision = prepareRows(formulas, values);
      expect(revision.rowErrors.size).toBe(0);
      expect(revision.definitions.map((def) => def.name)).toEqual([
        ...Object.keys(defs),
        ...Object.keys(values),
      ]);
      const result = Object.fromEntries(
        revision.definitions.map((def) => [def.name, def.callSiteTypes])
      );
      revision.dispose();
      return result;
    };

    test('give the types of the arguments of their calls', () => {
      // The recursive call gives `k - 1` and the open `q`; the plot row
      // gives the point, and its axis `t` is open.
      expect(formulaCallSiteTypes([]).P).toEqual(['number', undefined]);
      expect(formulaCallSiteTypes(['(P(t,(1,0)))']).P).toEqual([
        'number',
        'tuple<real, real>',
      ]);
      expect(
        formulaCallSiteTypes(['g(2.5)', '\\sum_{k=1}^{3} g(k)']).g
      ).toEqual(['real']);
    });

    test('read a free name as the input of that name, or as open', () => {
      // `s` is an input declared `real`; `u` is not declared.
      expect(formulaCallSiteTypes(['d((s,1))']).d).toEqual([
        'tuple<real, real>',
      ]);
      expect(formulaCallSiteTypes(['y=d((u,1))']).d).toEqual([undefined]);
    });

    test('read an argument that reads a field axis or value as open', () => {
      // `x` and `t` are field axes, and `V` a field value that reads `x`.
      // The other arguments of the row still give evidence.
      expect(formulaCallSiteTypes(['(P(x,(1,0)))']).P).toEqual([
        'number',
        'tuple<real, real>',
      ]);
      const V = { V: ['Add', 'x', 1] as Json };
      expect(formulaCallSiteTypes(['(P(V,(1,0)))'], V).P).toEqual([
        'number',
        'tuple<real, real>',
      ]);
      expect(formulaCallSiteTypes(['g(V)'], V).g).toEqual([undefined]);
      // The axis `t` is open even though an input of that name is `real`.
      expect(formulaCallSiteTypes(['g(t)', 'g(t+1)']).g).toEqual([undefined]);
      // The index of a sum named `t` is not the axis.
      expect(formulaCallSiteTypes(['\\sum_{t=1}^{3} g(t)']).g).toEqual([
        'real',
      ]);
    });

    test('read the arguments of a call in a field definition', () => {
      // `c` reads the axis `t`, so it is a field. The arguments that do not
      // read an axis or a field value give evidence.
      expect(
        formulaCallSiteTypes([], {
          c: ['Add', ['P', 't', ['Tuple', 1, 0]], ['g', ['Tuple', 1, 2]]],
        })
      ).toMatchObject({
        P: ['number', 'tuple<real, real>'],
        g: ['tuple<real, real>'],
      });
      expect(formulaCallSiteTypes([], { c: ['g', 't'] }).g).toEqual([
        undefined,
      ]);
      // `V` is a field value: an argument that reads it is open.
      expect(
        formulaCallSiteTypes([], {
          V: ['Add', 'x', 1],
          c: ['Add', 't', ['g', 'V']],
        }).g
      ).toEqual([undefined]);
    });

    describe('with one point of the field at a time (CE-3076)', () => {
      type Samples = DocumentSyntax['fieldSamples'];
      // `rows` gives the formals and the body of each row. A name that
      // starts with `r` is a formula row: it has a body or, in `latex`, its
      // source. `u` and `v` are the field axes.
      const callSites = (
        rows: Record<
          string,
          { params?: string[]; body?: Json; latex?: string }
        >,
        inputs: Record<string, string>,
        fieldSamples?: Samples
      ) => {
        const imports = env.createImports((input) => {
          for (const name of Object.keys(inputs)) input(name, inputs[name]);
        });
        const revision = imports.prepare(
          Object.keys(rows).map((id) => ({ id, latex: rows[id].latex ?? id })),
          {
            split: (head) => ({ head, body: '' }),
            recognize: ({ id }) =>
              id.startsWith('r')
                ? undefined
                : {
                    role: rows[id].params ? 'function' : 'value',
                    head: { name: id, params: rows[id].params ?? [] },
                    bodyJson: rows[id].body,
                  },
            normalize: (raw) => raw,
            lowerBody: (raw, { id }) =>
              id.startsWith('r') ? (rows[id].body ?? raw) : raw,
            fieldAxes: new Set(['u', 'v']),
            fieldSamples,
          }
        );
        expect(revision.rowErrors.size).toBe(0);
        const result = Object.fromEntries(
          revision.definitions
            .filter(({ role }) => role === 'function')
            .map((def) => [def.name, def.callSiteTypes])
        );
        revision.dispose();
        imports.dispose();
        return result;
      };
      const real = { u: 'real', v: 'real' };
      const a = { body: ['Tuple', 'u', 'v', 3] as Json };
      const f = { params: ['p'], body: ['Multiply', 2, 'p'] as Json };
      const g = { params: ['q'], body: 'q' as Json };

      test('a point with coordinates on the axes is a tuple', () => {
        const rows = { a, f, r: { latex: 'f(a)' } };
        expect(callSites(rows, real, 'scalar').f).toEqual([
          'tuple<real, real, real>',
        ]);
        expect(callSites(rows, real).f).toEqual([undefined]);
        // The constant point gives the same type.
        const constant = { ...rows, a: { body: ['Tuple', 1, 2, 3] as Json } };
        expect(callSites(constant, real).f).toEqual([
          'tuple<real, real, real>',
        ]);
      });

      test('the evidence goes through a chain of field definitions', () => {
        // In a field definition an axis is a `real`, also when the host
        // declares no input of that name.
        const rows = {
          a,
          f,
          g,
          b: { body: ['f', 'a'] as Json },
          c: { body: ['g', 'b'] as Json },
        };
        expect(callSites(rows, {}, 'scalar')).toEqual({
          f: ['tuple<real, real, real>'],
          g: ['tuple<real, real, real>'],
        });
        expect(callSites(rows, {})).toEqual({
          f: [undefined],
          g: [undefined],
        });
      });

      test('an axis that is not known to be a number is open', () => {
        const point = { a, g, r: { body: ['g', 'a'] as Json } };
        // One axis is a list, has no declaration, or is a string.
        for (const inputs of [
          { u: 'list<real>', v: 'real' },
          { v: 'real' },
          { u: 'string', v: 'real' },
        ] as Record<string, string>[])
          expect(callSites(point, inputs, 'scalar').g).toEqual([undefined]);
        // The comparison is a boolean, and its axis is still not known.
        const test = { g, r: { body: ['g', ['Greater', 'u', 1]] as Json } };
        expect(callSites(test, {}, 'scalar').g).toEqual([undefined]);
        expect(callSites(test, real, 'scalar').g).toEqual(['boolean']);
      });

      test('an axis name that a binder binds has the type of its binding', () => {
        const under = (body: Json) =>
          callSites({ a, g, r: { body } }, real, 'scalar').g;
        // The parameter `u` has no type; the index `u` is an integer.
        expect(under(['Function', ['g', 'a'], 'u'])).toEqual([undefined]);
        expect(
          under(['Function', ['g', 'a'], ['Typed', 'u', "'real'"]])
        ).toEqual(['tuple<real, real, real>']);
        expect(under(['Sum', ['g', 'a'], ['Limits', 'u', 1, 3]])).toEqual([
          'tuple<real, real, real>',
        ]);
      });

      test('a list result stays a list, and an open type stays open', () => {
        const list = {
          L: { body: ['List', 'u', ['Add', 'u', 1]] as Json },
          g,
          r: { body: ['g', 'L'] as Json },
        };
        expect(callSites(list, real, 'scalar').g).toEqual(['vector<real^2>']);
        const open = { g, r: { body: ['g', ['Tuple', 'u', 'w']] as Json } };
        expect(callSites(open, real, 'scalar').g).toEqual([undefined]);
        // The `Block` gives the field a list of samples of `u`.
        const block = {
          a,
          g,
          r: {
            body: [
              'Block',
              ['Declare', 'u', "'list<real>'"],
              ['Assign', 'u', ['List', 1, 2]],
              ['g', 'a'],
            ] as Json,
          },
        };
        expect(callSites(block, real, 'scalar').g).toEqual([
          'list<tuple<real, real, real>>',
        ]);
      });

      test('the field argument joins the arguments of the other calls', () => {
        const rows = {
          a,
          g,
          r1: { body: ['g', 'a'] as Json },
          r2: { body: ['g', ['List', 1, 2]] as Json },
        };
        expect(callSites(rows, real, 'scalar').g).toEqual([
          'tuple<real, real, real> | vector<real^2>',
        ]);
        expect(callSites(rows, real).g).toEqual(['vector<real^2>']);
      });
    });

    test('read each row in a scope of its own', () => {
      // The declaration of `u` in one row does not type `u` in another.
      const declares: Formula = {
        json: ['Program', ['Declare', 'u', "'real'"], ['d', ['Tuple', 1, 2]]],
      };
      expect(formulaCallSiteTypes([declares, 'g(u)']).g).toEqual([undefined]);
    });

    test('leave the signature of a function passed as a value unchanged', () => {
      const signatures = (formulas: Formula[]) => {
        const revision = prepareRows(formulas);
        const result = ['g', 'd', 'P', 'H'].map((name) =>
          engine.expr(name, { scope: revision.scope }).type.toString()
        );
        revision.dispose();
        return result;
      };
      expect(
        signatures([
          { json: ['Map', ['List', 1, 2], 'g'] },
          { json: ['H', 'g'] },
          { json: ['H', 'd'] },
          '(P(2,(1,0)))',
        ])
      ).toEqual(signatures([]));
    });

    test('give no evidence, and no error, for an invalid row', () => {
      expect(formulaCallSiteTypes(['g(\\frac{1}{})']).g).toEqual([undefined]);
      expect(formulaCallSiteTypes(['g(\\frac{1}{})', 'g(2)']).g).toEqual([
        'real',
      ]);
    });

    test('are undefined when the row reads the function as a value', () => {
      expect(formulaCallSiteTypes(['g(2)', 'g']).g).toEqual([undefined]);
    });

    test('do not declare the free names of the row in the revision', () => {
      const revision = prepareRows(['(P(t,(1,0)))', 'd((u,1))']);
      expect([...revision.scope.bindings.keys()].sort()).toEqual([
        'H',
        'P',
        'd',
        'g',
      ]);
      revision.dispose();
    });
  });

  test('do not change the contract of the function', () => {
    const revision = imports.prepare(
      [h, { id: 'A', latex: 'A=h(2)' }],
      latexSyntax(ce)
    );
    expect(revision.definitions[0].callSiteTypes).toEqual(['real']);
    expect(
      ce.parse('h("ab")', { scope: revision.scope }).evaluate().json
    ).toEqual("'ab'");
    revision.dispose();
  });
});

describe('rows given as the JSON of their bodies, over the axes x and y', () => {
  type Json = Parameters<DocumentSyntax['normalize']>[0];
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports((input) => {
    input('x', 'real');
    input('y', 'real');
  });
  afterAll(() => {
    imports.dispose();
    environment.dispose();
  });
  // A row with parameters is a function definition, one without a value.
  const prepare = (
    defs: Record<string, [string[], Json]>,
    stated: Partial<DocumentSourceRow> = {}
  ) =>
    imports.prepare(
      Object.keys(defs).map((id) => ({ id, latex: id, ...stated })),
      {
        split: (source) =>
          source in defs ? { head: source, body: '' } : undefined,
        recognize: (row) => ({
          role: defs[row.id][0].length === 0 ? 'value' : 'function',
          head: { name: row.id, params: defs[row.id][0] },
          bodyJson: defs[row.id][1],
        }),
        normalize: (raw) => raw,
        fieldAxes: new Set(['x', 'y']),
      }
    );
  const errors = (revision: { rowErrors: ReadonlyMap<string, Expression> }) =>
    JSON.stringify([...revision.rowErrors].map(([id, e]) => [id, e.json]));
  const value = (revision: { scope: InspectableScope }, expr: Json) =>
    JSON.stringify(ce.expr(expr, { scope: revision.scope }).evaluate().json);
  const n1 = (name: string, ...args: Json[]): Json => [
    name,
    ['Subtract', 'n', 1],
    ...args,
  ];
  const cases = (base: Json, recursive: Json): Json => [
    'Which',
    ['Equal', 'n', 0],
    base,
    'True',
    recursive,
  ];

  describe('a function row named as a library operator (CE-3404)', () => {
    const inBothOrders = (defs: Record<string, [string[], Json]>, expr: Json) =>
      [Object.entries(defs), Object.entries(defs).reverse()].map((entries) => {
        const revision = prepare(Object.fromEntries(entries));
        try {
          expect(errors(revision)).toBe('[]');
          return value(revision, expr);
        } finally {
          revision.dispose();
        }
      });

    // `D` is the witness of CE-3404; `Q` names no library operator.
    test.each([
      'D',
      'Q',
      'Hold',
      'ReleaseHold',
      'CanonicalForm',
      'IsSame',
      'Rule',
      'ReplaceAll',
      'JacobianMatrix',
      'Integrate',
      'Limit',
      'Series',
      'Solve',
      'NSolve',
    ])('a row that calls `%s` can be above the row that defines it', (name) => {
      expect(
        inBothOrders(
          {
            V: [['i'], ['Add', [name, 'i'], 1]],
            [name]: [['i'], ['Multiply', 2, 'i']],
          },
          ['V', 3]
        )
      ).toEqual(['7', '7']);
    });

    test('its operands are read as the operands of any call', () => {
      // The library `Sum` and `D` bind their second operand: `c` is a row.
      for (const name of ['Sum', 'D'])
        expect(
          inBothOrders(
            {
              V: [['i'], [name, ['Q', 'i'], 'c']],
              [name]: [
                ['a', 'b'],
                ['Multiply', 'a', 'b'],
              ],
              Q: [['i'], ['Add', 'i', 1]],
              c: [[], 5],
            },
            ['V', 3]
          )
        ).toEqual(['20', '20']);
    });

    test('a recursion through it is a recursion', () => {
      expect(
        inBothOrders(
          {
            V: [['n'], cases(0, ['Add', 1, n1('D')])],
            D: [['n'], cases(0, ['Add', 10, n1('V')])],
          },
          ['V', 3]
        )
      ).toEqual(['12', '12']);
    });

    test('the library operator is read when no row defines the name', () => {
      expect(
        inBothOrders(
          {
            V: [['t'], ['D', ['Q', 't'], 't']],
            Q: [['i'], ['Power', 'i', 2]],
          },
          ['V', 3]
        )
      ).toEqual(['6', '6']);
    });

    test('a qualified call of the library operator does not read the row', () => {
      // The row `Integrate` reads `c`. If `c` read the row `Integrate`, the
      // two rows would be an initialization cycle.
      expect(
        inBothOrders(
          {
            c: [
              [],
              [
                'Apply',
                ['Module', 'Integrate'],
                't',
                ['Limits', 't', 0, 2],
              ] as Json,
            ],
            Integrate: [['i'], ['Multiply', 'c', 'i']],
          },
          ['Integrate', 3]
        )
      ).toEqual(['6', '6']);
    });
  });

  describe('a value row named as a library operator (CE-3409)', () => {
    type Defs = Record<string, [string[], Json]>;
    const double: Json = ['Function', ['Multiply', 2, 't'], 't'];
    const V = (name: string): [string[], Json] => [
      ['i'],
      ['Add', [name, 'i'], 1],
    ];
    /** The row errors (sorted by row) and the value, in both orders. */
    const inBothOrders = (defs: Defs, expr: Json) =>
      [Object.entries(defs), Object.entries(defs).reverse()].map((entries) => {
        const revision = prepare(Object.fromEntries(entries));
        try {
          return {
            errors: JSON.stringify(
              [...revision.rowErrors].map(([id, e]) => [id, e.json]).sort()
            ),
            value: value(revision, expr),
          };
        } finally {
          revision.dispose();
        }
      });

    // `D` is the witness of CE-3409; `Q` names no library operator.
    test.each(['D', 'Sin', 'Hold', 'Q'])(
      'a call of `%s`, whose value is a function, is a row error in either order',
      (name) => {
        const error = `["Error","'V: provisional heads ${name}'"]`;
        const expected = { errors: `[["V",${error}]]`, value: error };
        expect(
          inBothOrders({ V: V(name), [name]: [[], double] }, ['V', 3])
        ).toEqual([expected, expected]);
      }
    );

    // The witness of CE-3513: the form of the body of `D` does not tell that
    // it holds a function, or the row has an error. The settled row decides.
    test.each([
      ['If', ['If', 'True', double, double], 'provisional heads D'],
      ['Block', ['Block', double], 'provisional heads D'],
    ] as [string, Json, string][])(
      'a call of a row `D` that computes a function (%s) is a row error in either order',
      (_, body, message) => {
        const error = `["Error","'V: ${message}'"]`;
        const expected = { errors: `[["V",${error}]]`, value: error };
        expect(inBothOrders({ V: V('D'), D: [[], body] }, ['V', 3])).toEqual([
          expected,
          expected,
        ]);
      }
    );

    test('a call of a row `D` that has an error is a dependency error in either order', () => {
      const dependency = `["Error",["ErrorCode","'invalid-document-dependency'","'D'"]]`;
      const expected = {
        errors: `[["D",["Error","'missing'"]],["V",${dependency}]]`,
        value: dependency,
      };
      expect(
        inBothOrders(
          { V: [['i'], ['D', ['Power', 'i', 2], 'i']], D: [[], ['Sqrt']] },
          ['V', 3]
        )
      ).toEqual([expected, expected]);
    });

    test('a row `D` that reads the caller through another row is not settled first', () => {
      const derivative: Json = ['D', ['Power', 'i', 2], 'i'];
      const expected = { errors: '[]', value: '["List",6,2,2]' };
      expect(
        inBothOrders(
          { V: [['i'], derivative], D: [[], 'E'], E: [[], ['V', 1]] },
          ['List', ['V', 3], 'D', 'E']
        )
      ).toEqual([expected, expected]);
    });

    test('a row that reads the caller through a row with a free symbol', () => {
      const expected = {
        errors: '[]',
        value: '["List",6,["Add","a",2],["Add","a",2]]',
      };
      expect(
        inBothOrders(
          {
            E: [[], ['Add', ['V', 1], 'a']],
            V: [['i'], ['D', ['Power', 'i', 2], 'i']],
            D: [[], 'E'],
          },
          ['List', ['V', 3], 'D', 'E']
        )
      ).toEqual([expected, expected]);
    });

    test('the operands of a call of a row `Hold` that holds a function are read', () => {
      // `Hold` quotes `x`; the function that the row holds reads it, so `W`
      // is a field over `x` in either order.
      const defs: Defs = {
        W: [[], ['Hold', 'x']],
        Hold: [[], ['If', 'True', double, double]],
      };
      for (const entries of [
        Object.entries(defs),
        Object.entries(defs).reverse(),
      ]) {
        const revision = prepare(Object.fromEntries(entries));
        try {
          expect(errors(revision)).toBe('[]');
          expect(
            revision.definitions.find((d) => d.name === 'W')?.fieldParameters
          ).toEqual(['x']);
          expect(revision.rowReferences.get('W')).toEqual(['Hold', 'x']);
        } finally {
          revision.dispose();
        }
      }
    });

    test('a call under the call of a row `Hold` that holds a function is read', () => {
      const identity: Json = ['Function', 't', 't'];
      const dependency = `["Error",["ErrorCode","'invalid-document-dependency'","'D'"]]`;
      const expected = {
        errors: `[["D",["Error","'missing'"]],["W",${dependency}]]`,
        value: dependency,
      };
      expect(
        inBothOrders(
          {
            W: [[], ['Hold', ['D', ['Power', 'x', 2], 'x']]],
            Hold: [[], ['If', 'True', identity, identity]],
            D: [[], ['Sqrt']],
          },
          'W'
        )
      ).toEqual([expected, expected]);
    });

    test('a settled row `D` that holds no function is not read by a call of `D`', () => {
      const expected = { errors: '[]', value: '6' };
      expect(
        inBothOrders(
          {
            V: [['i'], ['D', ['Power', 'i', 2], 'i']],
            D: [[], ['If', 'True', 1, 2]],
          },
          ['V', 3]
        )
      ).toEqual([expected, expected]);
    });

    test('a call of a row `Hold` that holds no function quotes the caller in every order (CE-3593)', () => {
      // `Hold = 5` holds no function, so `Hold(V)` calls the library `Hold`,
      // which quotes `V`: `D` does not read `V`, and its type decides.
      const rows: Defs = {
        V: [['i'], ['D', ['Power', 'i', 2], 'i']],
        D: [[], ['Block', ['Hold', 'V'], double]],
        Hold: [[], 5],
      };
      const orders = [
        ['V', 'D', 'Hold'],
        ['V', 'Hold', 'D'],
        ['D', 'V', 'Hold'],
        ['D', 'Hold', 'V'],
        ['Hold', 'V', 'D'],
        ['Hold', 'D', 'V'],
      ];
      const expected = {
        errors: '[]',
        value:
          '["Apply",["Block",["Hold","V"],["Function",["Block",["Multiply",2,"t"]],"t"]],9,3]',
        references: '[["D",["Hold"]],["Hold",[]],["V",["D"]]]',
      };
      for (const order of orders) {
        const revision = prepare(
          Object.fromEntries(order.map((name) => [name, rows[name]]))
        );
        try {
          expect({
            errors: errors(revision),
            value: value(revision, ['V', 3]),
            references: JSON.stringify([...revision.rowReferences].sort()),
          }).toEqual(expected);
        } finally {
          revision.dispose();
        }
      }
    });

    test('a call of the library `D` in a row reads the argument when a row `D` holds a function, in every order (CE-3617)', () => {
      // The row `D` reads `V`, so the call in `V` is the qualified call of
      // the library `D`.
      const rows: Defs = {
        V: [['i'], ['D', ['Power', 'i', 2], 'i']],
        D: [[], ['W', 'V']],
        W: [['u'], double],
      };
      const orders = [
        ['V', 'D', 'W'],
        ['V', 'W', 'D'],
        ['D', 'V', 'W'],
        ['D', 'W', 'V'],
        ['W', 'V', 'D'],
        ['W', 'D', 'V'],
      ];
      for (const order of orders) {
        const revision = prepare(
          Object.fromEntries(order.map((name) => [name, rows[name]]))
        );
        try {
          expect({ order, value: value(revision, ['V', 3]) }).toEqual({
            order,
            value: '6',
          });
        } finally {
          revision.dispose();
        }
      }
    });

    test('a cycle of value rows with two calls in each row is prepared in milliseconds (CE-3679)', () => {
      // `T(i) = R1(i)` and `Rk = [R(k+1)(T), R(k+2)(T), T]`: while no row is
      // walked or settled, whether a row reads another is computed once, not
      // again for each caller, so the time does not grow exponentially with
      // n. Each n takes a few milliseconds; the time bound is a hang guard
      // (CODING-STYLEGUIDE.md).
      for (const n of [9, 11]) {
        const defs: Defs = { T: [['i'], ['R1', 'i']] };
        for (let k = 1; k <= n; k++) {
          const calls: Json[] = [];
          if (k + 1 <= n) calls.push(['R' + (k + 1), 'T']);
          if (k + 2 <= n) calls.push(['R' + (k + 2), 'T']);
          defs['R' + k] = [[], ['List', ...calls, 'T']];
        }
        const start = performance.now();
        const revision = prepare(defs);
        const elapsed = performance.now() - start;
        try {
          // Every row ends with a cycle or a dependency error: one row, `R9`,
          // holds the cycle error, and each other row a dependency on it.
          const kinds = [...revision.rowErrors].map(([id, error]) => {
            const json = JSON.stringify(error.json);
            if (json.startsWith(`["Error","'Value initialization cycle: `))
              return id + ': cycle';
            return json ===
              `["Error",["ErrorCode","'invalid-document-dependency'","'R9'"]]`
              ? 'dependency'
              : id + ': ' + json;
          });
          expect(kinds.filter((kind) => kind !== 'dependency')).toEqual([
            'R9: cycle',
          ]);
          expect(kinds.length).toBe(n + 1);
          expect(elapsed).toBeLessThan(30_000);
        } finally {
          revision.dispose();
        }
      }
    });

    test('a row `Apply` that holds no function is read as a call of the library operator', () => {
      const expected = { errors: '[]', value: '6' };
      expect(
        inBothOrders(
          {
            // `Apply` and `Hold` are settled before the walk of `W`.
            Apply: [[], 5],
            Hold: [[], 5],
            W: [[], ['Hold', 'V']],
            V: [['i'], ['Multiply', 2, 'i']],
          },
          ['V', 3]
        )
      ).toEqual([expected, expected]);
    });

    test('a qualified call of `Hold` quotes its operand with a row `Apply` that holds no function', () => {
      // `W` quotes `V`, so `V` and `W` are not an initialization cycle.
      const rows = (order: string[]) => {
        const defs: Defs = {
          Apply: [[], 5],
          W: [[], ['Apply', ['Module', 'Hold'], 'V']],
          V: [[], ['Add', ['Length', 'W'], 0]],
        };
        return Object.fromEntries(order.map((name) => [name, defs[name]]));
      };
      for (const order of [
        ['Apply', 'W', 'V'],
        ['Apply', 'V', 'W'],
        ['V', 'W', 'Apply'],
      ]) {
        const revision = prepare(rows(order));
        try {
          expect(errors(revision)).toBe('[]');
        } finally {
          revision.dispose();
        }
      }
    });

    test('a call of a parameter named like a row `Hold` that holds no function reads its operands', () => {
      // In `F(Hold) = Hold(V)`, `Hold` is the parameter, not the library
      // operator: the call reads `V` when the row `Hold` is settled first.
      // When it is not, the walk of `F` reads the call as one of the library
      // `Hold` (CE-3621).
      for (const order of [
        ['Hold', 'V', 'F'],
        ['V', 'Hold', 'F'],
      ]) {
        const defs: Defs = {
          Hold: [[], 5],
          V: [[], 3],
          F: [['Hold'], ['Hold', 'V']],
        };
        const revision = prepare(
          Object.fromEntries(order.map((name) => [name, defs[name]]))
        );
        try {
          // A call of a parameter is refused as such (`provisional heads`).
          expect(revision.rowReferences.get('F')).toContain('V');
        } finally {
          revision.dispose();
        }
      }
    });

    test('a call of a row `Sum` that holds no function binds its index in every order', () => {
      // The index `k` is not the row `k`, which reads `V`.
      const rows: Defs = {
        Sum: [[], 5],
        V: [[], ['Sum', 'k', ['Limits', 'k', 1, 3]]],
        k: [[], ['Add', 'V', 0]],
      };
      const orders = [
        ['Sum', 'V', 'k'],
        ['Sum', 'k', 'V'],
        ['V', 'Sum', 'k'],
        ['V', 'k', 'Sum'],
        ['k', 'Sum', 'V'],
        ['k', 'V', 'Sum'],
      ];
      for (const order of orders) {
        const revision = prepare(
          Object.fromEntries(order.map((name) => [name, rows[name]]))
        );
        try {
          expect([errors(revision), value(revision, 'V')]).toEqual(['[]', '6']);
        } finally {
          revision.dispose();
        }
      }
    });

    test('a call of a row `Block` that holds no function binds its locals', () => {
      // The local `z` of the `Block` is not the row `z`, which has an error.
      const expected = {
        errors: '[["z",["Error","\'missing\'"]]]',
        value: '2',
      };
      expect(
        inBothOrders(
          {
            Block: [[], 5],
            G: [
              ['u'],
              ['Block', ['Declare', 'z', "'integer'"], ['Assign', 'z', 2], 'z'],
            ],
            z: [[], ['Sqrt']],
          },
          ['G', 1]
        )
      ).toEqual([expected, expected]);
    });

    test('a parameter that shadows a row `D` with an error is not a dependency', () => {
      // A call of a parameter is refused as such, not as a read of `D`.
      const error = `["Error","'V: provisional heads D'"]`;
      const expected = {
        errors: `[["D",["Error","'missing'"]],["V",${error}]]`,
        value: error,
      };
      expect(
        inBothOrders({ V: [['D'], ['D', 3]], D: [[], ['Sqrt']] }, ['V', double])
      ).toEqual([expected, expected]);
    });

    test('a call of a row `ErrorCode` waits for the row', () => {
      const expected = { errors: '[]', value: '7' };
      const rows: [string[], Json][] = [
        [['i'], ['Multiply', 2, 'i']],
        [[], double],
      ];
      for (const ErrorCode of rows)
        expect(
          inBothOrders({ V: V('ErrorCode'), ErrorCode }, ['V', 3])
        ).toEqual([expected, expected]);
    });

    test('a value row that calls it reads its value', () => {
      const expected = { errors: '[]', value: '6' };
      for (const name of ['D', 'Sin'])
        expect(
          inBothOrders({ W: [[], [name, 3]], [name]: [[], double] }, 'W')
        ).toEqual([expected, expected]);
    });

    test('a row that names a function holds a function', () => {
      const expected = { errors: '[]', value: '6' };
      expect(
        inBothOrders(
          {
            W: [[], ['D', 3]],
            D: [[], 'G'],
            G: [[], 'Q'],
            Q: [['i'], ['Multiply', 2, 'i']],
          },
          'W'
        )
      ).toEqual([expected, expected]);
      // Rows that only name each other are a cycle, and so is their caller.
      for (const result of inBothOrders(
        { W: [[], ['D', 3]], D: [[], 'G'], G: [[], 'D'] },
        'W'
      )) {
        expect(result.errors).toContain('Value initialization cycle');
        expect(result.value).toContain('invalid-document-dependency');
      }
    });

    test('a call of any other value row is a call of the library operator', () => {
      const derivative: Json = ['D', ['Power', 'i', 2], 'i'];
      expect(
        inBothOrders({ V: [['i'], derivative], D: [[], 5] }, ['V', 3])
      ).toEqual([
        { errors: '[]', value: '6' },
        { errors: '[]', value: '6' },
      ]);
      // `D` reads `V`: the call of `D` in `V` is not an initialization cycle.
      expect(
        inBothOrders({ V: [['i'], derivative], D: [[], ['V', 1]] }, 'D')
      ).toEqual([
        { errors: '[]', value: '2' },
        { errors: '[]', value: '2' },
      ]);
    });

    test('the body of the row itself calls the library operator', () => {
      // The derivative `2c` at the value of the row `c`.
      const expected = { errors: '[]', value: '10' };
      expect(
        inBothOrders(
          { D: [[], ['D', ['Power', 'c', 2], 'c']], c: [[], 5] },
          'D'
        )
      ).toEqual([expected, expected]);
    });
  });

  test('a cached field call cannot resolve to a different generated helper in a later revision', () => {
    const first = prepare({
      A: [[], ['Add', 'x', 1]],
      B: [[], ['Add', 'x', 10]],
    });
    const firstHead = ce.expr('A', { scope: first.scope }).operator;
    try {
      expect(errors(first)).toBe('[]');
      expect(first.definitions[0]).toMatchObject({
        name: 'A',
        fieldHelper: firstHead,
        fieldParameters: ['x'],
      });
      const cachedCall = ce.expr([firstHead, 3], { scope: first.scope });
      const second = prepare({
        B: [[], ['Add', 'x', 20]],
        A: [[], ['Add', 'x', 2]],
        c: [[], 1],
      });
      try {
        expect(errors(second)).toBe('[]');
        const secondHead = ce.expr('B', { scope: second.scope }).operator;
        expect(second.definitions[0].fieldHelper).toBe(secondHead);
        expect(second.definitions[2].fieldHelper).toBeUndefined();
        expect(second.scope.bindings.has(firstHead)).toBe(false);
        expect(cachedCall.evaluate().json).toBe(4);
        expect(value(second, [secondHead, 3])).toBe('23');
      } finally {
        second.dispose();
      }
    } finally {
      first.dispose();
    }
    const third = prepare({ C: [[], ['Add', 'x', 30]] });
    try {
      expect(errors(third)).toBe('[]');
      expect(third.scope.bindings.has(firstHead)).toBe(false);
      expect(third.definitions[0].fieldHelper).toBeDefined();
    } finally {
      third.dispose();
    }
  });

  describe('a recursive function with no stated types', () => {
    test('binds when the body narrows a parameter (CE-1692)', () => {
      const revision = prepare({
        // `g(P)` reads `P` as a point: `P` is `collection<any> | tuple`.
        g: [['P'], ['Multiply', ['PointX', 'P'], ['Tuple', 1, 0]]],
        f: [
          ['P', 'n'],
          cases(
            ['Tuple', 0, 0],
            ['Add', ['g', 'P'], ['f', 'P', ['Subtract', 'n', 1]]]
          ),
        ],
        c: [[], ['f', ['Tuple', 1, 2], 2]],
        a: [
          ['p'],
          [
            'Which',
            ['Equal', ['PointX', 'p'], 0],
            0,
            'True',
            ['b', ['Tuple', ['Subtract', ['PointX', 'p'], 1], 0]],
          ],
        ],
        b: [['q'], ['Add', ['a', 'q'], ['PointX', 'q']]],
        d: [[], ['a', ['Tuple', 3, 5]]],
      });
      expect(errors(revision)).toBe('[]');
      expect(value(revision, ['f', ['Tuple', 1, 2], 2])).toBe('["Tuple",2,0]');
      expect(value(revision, 'c')).toBe('["Tuple",2,0]');
      expect(value(revision, 'd')).toBe('3');
      revision.dispose();
    });

    test('takes a list argument whole when the body consumes it (CE-1692)', () => {
      const revision = prepare({
        K: [['n', 'x'], cases(['Mean', 'x'], n1('K', 'x'))],
        c: [[], ['K', 3, ['List', 1, 2, 6]]],
      });
      expect(errors(revision)).toBe('[]');
      // Not `[1, 2, 6]`: the list is not broadcast over `x`.
      expect(value(revision, ['K', 0, ['List', 1, 2, 6]])).toBe('3');
      expect(value(revision, 'c')).toBe('3');
      revision.dispose();
    });

    test('opens a parameter that index reads type as a tuple', () => {
      // `p[1]` types `p` as `tuple<number>`; the contract takes the indexed
      // collection, as for a function that is not recursive.
      const revision = prepare({
        I: [['n', 'p'], cases(0, ['Add', ['At', 'p', 1], n1('I', 'p')])],
      });
      expect(errors(revision)).toBe('[]');
      expect(value(revision, ['I', 3, ['List', 5, 6]])).toBe('15');
      expect(value(revision, ['I', 3, ['Tuple', 5, 6]])).toBe('15');
      revision.dispose();
    });

    test('binds a cycle of three members that each narrow a parameter', () => {
      // Each member's check refuses its own parameter, so the retry takes
      // more than one round.
      const step = (next: string): unknown => [
        'Which',
        ['Equal', 'n', 0],
        0,
        'True',
        ['Add', [next, 'p', ['Subtract', 'n', 1]], ['PointX', 'p']],
      ];
      const revision = prepare({
        a: [['p', 'n'], step('b')],
        b: [['p', 'n'], step('c')],
        c: [['p', 'n'], step('a')],
      });
      expect(errors(revision)).toBe('[]');
      expect(value(revision, ['a', ['Tuple', 2, 7], 3])).toBe('6');
      revision.dispose();
    });

    test('a list at the other parameter is mapped over (CE-1697)', () => {
      // The narrowed `P` admits a list and binds its argument whole; the list
      // at `n: broadcastable<integer>` is mapped, one call per count. Bound
      // whole, as an untyped `n` is, `n = 0` never holds for the whole list
      // and the recursion does not end.
      const revision = prepare(
        {
          g: [['P'], ['Multiply', ['PointX', 'P'], ['Tuple', 1, 0]]],
          f: [
            ['P', 'n'],
            cases(
              ['Tuple', 0, 0],
              ['Add', ['g', 'P'], ['f', 'P', ['Subtract', 'n', 1]]]
            ),
          ],
          K: [['n', 'q'], cases(['Mean', 'q'], n1('K', 'q'))],
        },
        { formalTypes: { n: 'broadcastable<integer>' } }
      );
      expect(errors(revision)).toBe('[]');
      expect(value(revision, ['f', ['Tuple', 1, 2], ['List', 1, 2]])).toBe(
        '["List",["Tuple",1,0],["Tuple",2,0]]'
      );
      expect(value(revision, ['K', ['List', 0, 1], ['List', 1, 2, 6]])).toBe(
        '["List",3,3]'
      );
      revision.dispose();
    });

    test('with no base case is still a row error', () => {
      const revision = prepare({
        a: [['p'], ['b', 'p']],
        b: [['q'], ['Add', ['a', 'q'], ['PointX', 'q']]],
      });
      expect(errors(revision)).toContain(
        'Recursive definition with no base case: b'
      );
      revision.dispose();
    });

    test('is refused when a stated type is disjoint from the body', () => {
      const K: [string[], Json] = [
        ['n', 'x'],
        cases(['Mean', 'x'], ['Add', n1('K', 'x'), 1]),
      ];
      for (const stated of [
        { resultType: 'string' },
        { formalTypes: { x: 'string' } },
      ]) {
        const revision = prepare({ K }, stated);
        expect(errors(revision)).toContain('incompatible-type');
        revision.dispose();
      }
      const revision = prepare({ K }, { formalTypes: { x: 'list<number>' } });
      expect(errors(revision)).toBe('[]');
      expect(value(revision, ['K', 2, ['List', 1, 2, 6]])).toBe('5');
      revision.dispose();
    });
  });

  describe('a function that passes its parameter whole to another row (CE-1696)', () => {
    const S: [string[], Json] = [['x'], ['Mean', 'x']];
    const type = (revision: { scope: InspectableScope }, name: string) =>
      ce.expr(name, { scope: revision.scope }).type.toString();

    test('takes a list argument whole when the callee does', () => {
      const revision = prepare({
        S,
        T: [['x'], ['S', 'x']],
        U: [['x'], ['T', 'x']],
      });
      expect(errors(revision)).toBe('[]');
      expect(type(revision, 'T')).toBe(
        '(x: collection<number> | collection<tuple> | value) -> number'
      );
      expect(value(revision, ['T', ['List', 1, 2, 6]])).toBe('3');
      expect(value(revision, ['U', ['List', 1, 2, 6]])).toBe('3');
      expect(value(revision, ['T', 4])).toBe('4');
      revision.dispose();
    });

    test('maps a list argument when the callee does', () => {
      const revision = prepare({
        R: [['x'], ['Sin', 'x']],
        Q: [['x'], ['R', 'x']],
      });
      expect(errors(revision)).toBe('[]');
      expect(value(revision, ['Q', ['List', 0, 1]])).toBe(
        '["List",0,["Sin",1]]'
      );
      revision.dispose();
    });

    test('a parameter also used element-wise', () => {
      // With `Sin` as the callee, every use is element-wise and the call
      // maps. With `Mean`, the list is bound whole, as for `ce.assign()`:
      // `Mean([1, 2, 6]) + [1, 2, 6]`.
      const revision = prepare({
        R: [['x'], ['Sin', 'x']],
        P: [['x'], ['Add', ['R', 'x'], 'x']],
        S,
        T: [['x'], ['Add', ['S', 'x'], 'x']],
      });
      expect(errors(revision)).toBe('[]');
      expect(value(revision, ['P', ['List', 0, 1]])).toBe(
        '["List",0,["Add",1,["Sin",1]]]'
      );
      expect(value(revision, ['T', ['List', 1, 2, 6]])).toBe('["List",4,5,9]');
      revision.dispose();
    });

    test('a recursive caller', () => {
      const revision = prepare({
        S,
        K: [['n', 'x'], cases(['S', 'x'], n1('K', 'x'))],
      });
      expect(errors(revision)).toBe('[]');
      expect(value(revision, ['K', 2, ['List', 1, 2, 6]])).toBe('3');
      revision.dispose();
    });
  });

  describe('a Block that declares the axes as locals (CE-1693)', () => {
    const d: [string[], Json] = [[], ['Add', 'x', 'y']];
    const declare = (axis: string, values: number[]): Json => [
      'Declare',
      axis,
      "'unknown'",
      ['List', ...values],
    ];

    test('reads no axis through a field macro', () => {
      const revision = prepare({
        d,
        A: [
          [],
          [
            'Delimiter',
            ['Block', declare('x', [1, 2]), declare('y', [3, 4]), 'd'],
          ],
        ],
        B: [[], ['Add', 'A', 1]],
        L: [[], ['Length', 'A']],
        g: [['s'], ['Multiply', ['At', 'A', 1], 's']],
        G: [[], ['g', 2]],
      });
      expect(errors(revision)).toBe('[]');
      expect(
        Object.fromEntries(
          revision.definitions.map((def) => [def.name, def.fieldParameters])
        )
      ).toEqual({
        d: ['x', 'y'],
        A: undefined,
        B: undefined,
        L: undefined,
        g: undefined,
        G: undefined,
      });
      expect(value(revision, 'A')).toBe('["List",4,6]');
      expect(value(revision, 'B')).toBe('["List",5,7]');
      expect(value(revision, 'L')).toBe('2');
      expect(value(revision, 'G')).toBe('8');
      revision.dispose();
    });

    test('keeps an axis that is not declared before the read', () => {
      const revision = prepare({
        d,
        // `y` is not declared.
        A: [[], ['Block', declare('x', [1, 2]), 'd']],
        // A nested Block declares `y`.
        C: [
          [],
          ['Block', declare('x', [1, 2]), ['Block', declare('y', [3, 4]), 'd']],
        ],
        // One read is outside the Block.
        E: [
          [],
          [
            'Add',
            'd',
            ['Block', declare('x', [1, 2]), declare('y', [3, 4]), 'd'],
          ],
        ],
      });
      expect(
        Object.fromEntries(
          revision.definitions.map((def) => [def.name, def.fieldParameters])
        )
      ).toEqual({ d: ['x', 'y'], A: ['y'], C: undefined, E: ['x', 'y'] });
      expect(value(revision, 'C')).toBe('["List",4,6]');
      revision.dispose();
    });
  });
});

// T4 of `docs/plans/2026-11-30-scoped-types-and-protocols.md`: the profile of
// a Document environment may declare types and protocols, in the profile
// scope; the registries become read-only when the profile is sealed.
test('the profile declares types and protocols that the rows read', () => {
  const ce = new ComputeEngine();
  const registryError = /Type and protocol registries are read-only/;
  const environment = createDocumentEnvironment(ce, () => {
    ce.declareType('ProfileScalar', 'integer', { alias: true });
    ce.declareProtocol('ProfileMarker', {});
    ce.declareProtocolImplementation('integer', 'ProfileMarker', {});
  });
  // Sealed: nothing more is declared while the environment is live.
  expect(() => ce.declareType('Later', 'integer')).toThrow(registryError);
  // The root does not see the types of the profile.
  expect(() => ce.type('ProfileScalar')).toThrow();
  const imports = environment.createImports((input) =>
    input('slider', 'ProfileScalar')
  );
  const revision = imports.prepare(rows(1), syntax);
  expect(revision.rowErrors.size).toBe(0);
  expect(ce.expr('v', { scope: revision.scope }).evaluate().json).toEqual([
    'List',
    1,
  ]);
  revision.dispose();
  imports.dispose();
  environment.dispose();
  expect(() => ce.declareType('Later', 'integer')).not.toThrow();
});

// CE-3520: a value row that only names an input with no stated type has the
// type `unknown`, and it is read as that input: a use does not make it a
// possible list, as it does for the index of a comprehension (CE-3455).
describe('CE-3520: a value row that is another name for an unknown', () => {
  const prepareRows = (
    bodies: Record<string, unknown>,
    read: (ce: ComputeEngine, revision: { scope: InspectableScope }) => void
  ) => {
    const ce = new ComputeEngine();
    const environment = createDocumentEnvironment(ce, () => {});
    const imports = environment.createImports(() => {});
    const revision = imports.prepare(
      Object.keys(bodies).map((id) => ({ id, latex: id })),
      {
        split: (head) => ({ head, body: '' }),
        recognize: ({ id }) => ({
          role: 'value',
          head: { name: id, params: [] },
          bodyJson: bodies[id] as never,
        }),
        normalize: (raw) => raw,
      }
    );
    expect(revision.rowErrors.size).toBe(0);
    read(ce, revision);
    revision.dispose();
    imports.dispose();
    environment.dispose();
  };
  const typeOf = (bodies: Record<string, unknown>, name: string) => {
    let type = '';
    prepareRows(bodies, (ce, revision) => {
      type = ce.expr(name, { scope: revision.scope }).type.toString();
    });
    return type;
  };

  test('arithmetic over the alias has the type of arithmetic over the input', () => {
    expect(typeOf({ d: ['Add', 'a', ['Power', 'a', 2]] }, 'd')).toBe('number');
    expect(typeOf({ c: 'a', d: ['Add', 'c', ['Power', 'c', 2]] }, 'd')).toBe(
      'number'
    );
    // The cells of Tycho's solver: the row stays a scalar definition.
    expect(typeOf({ b: 'a', c: ['Add', 'b', 1] }, 'c')).not.toContain('list');
  });

  test('a list scaled by the alias is a list of scalars', () => {
    const type = typeOf(
      { b: 'a', K: ['Multiply', 'b', ['List', 1, 2, 3]], s: ['Add', 'K', 't'] },
      's'
    );
    expect(type).toBe('vector<3>');
  });

  test('a row over an alias of an alias is a scalar too', () => {
    expect(
      typeOf({ b: 'a', c: 'b', d: ['Add', 'c', ['Power', 'c', 2]] }, 'd')
    ).toBe('number');
  });

  // CE-3522: a row over the alias is not typed from its other operands alone.
  test('a sum over the alias is not a whole number', () => {
    const bodies = { b: 'a', c: ['Add', 'b', 1] };
    expect(typeOf(bodies, 'c')).toBe('number');
    prepareRows(bodies, (ce, revision) => {
      const scope = revision.scope;
      const sin = ce.expr(['Sin', ['Multiply', 'Pi', 'c']], { scope });
      expect(sin.simplify().json).not.toEqual(0);
      expect(sin.simplify().is(0)).not.toBe(true);
      const member = ce.expr(['Element', 'c', 'Integers'], { scope });
      expect(member.evaluate().symbol).not.toBe('True');
      expect(member.evaluate().operator).toBe('Element');
    });
    expect(typeOf({ b: 'a', d: ['Add', 'b', ['Rational', 1, 2]] }, 'd')).toBe(
      'number'
    );
  });

  test('a list scaled by the alias has the cells of the input', () => {
    expect(
      typeOf({ b: 'a', K: ['Multiply', 'b', ['List', 1, 2, 3]] }, 'K')
    ).toBe('vector<3>');
    expect(typeOf({ K: ['Multiply', 'a', ['List', 1, 2, 3]] }, 'K')).toBe(
      'vector<3>'
    );
    expect(typeOf({ b: 'a', M: ['Add', 'b', ['List', 1, 2, 3]] }, 'M')).toBe(
      'vector<3>'
    );
  });

  test('a sum or a difference of the alias and lists has the cells of the input', () => {
    const L = ['List', 1, 2, 3];
    for (const [body, input] of [
      [
        ['Subtract', 'b', L],
        ['Subtract', 'a', L],
      ],
      [
        ['Add', 'b', L, L],
        ['Add', 'a', L, L],
      ],
    ]) {
      expect(typeOf({ b: 'a', S: body }, 'S')).toBe('vector<3>');
      expect(typeOf({ S: input }, 'S')).toBe('vector<3>');
    }
  });

  test('the index of a comprehension in a row can still be a list', () => {
    const type = typeOf(
      {
        s: ['Comprehension', ['Power', 'x', 2], ['Element', 'x', 'q']],
      },
      's'
    );
    expect(type).toContain('list<any>');
  });
});

describe('CE-4222: a row can define the letter of the imaginary unit', () => {
  /** Prepare `lines` with the option `imaginaryUnit: unit`. Return the heads
   * that `recognize` gets, the raw rows and the values of the value rows. */
  function prepareLines(unit: string | undefined, lines: string[]) {
    const ce = new ComputeEngine();
    if (unit !== undefined)
      ce.latexOptions = { ...ce.latexOptions, imaginaryUnit: unit };
    const environment = createDocumentEnvironment(ce, () => {});
    const imports = environment.createImports(() => {});
    const heads: unknown[] = [];
    const revision = imports.prepare(
      lines.map((latex) => ({ id: latex, latex })),
      {
        split: (source) => {
          const i = source.indexOf('=');
          return i <= 0
            ? undefined
            : { head: source.slice(0, i), body: source.slice(i + 1) };
        },
        recognize: (row, _names, raw) => {
          if (Array.isArray(raw)) heads.push(raw[1]);
          const head = row.latex.slice(0, row.latex.indexOf('='));
          const call = /^(\w)\((\w)\)$/.exec(head);
          return call
            ? { role: 'function', head: { name: call[1], params: [call[2]] } }
            : { role: 'value', head: { name: head, params: [] } };
        },
        normalize: (raw) => raw,
      }
    );
    try {
      expect([...revision.rowErrors]).toEqual([]);
      const values: Record<string, unknown> = {};
      for (const { name, role } of revision.definitions)
        if (role === 'value')
          values[name] = ce
            .expr(name, { scope: revision.scope })
            .evaluate().json;
      return { heads, raw: [...revision.rawRows.values()], values };
    } finally {
      revision.dispose();
      imports.dispose();
      environment.dispose();
    }
  }

  test('the rows `j=5` and `f=j+1` with the unit `j`', () => {
    const { heads, raw, values } = prepareLines('j', ['j=5', 'f=j+1']);
    expect(new Set(heads)).toEqual(new Set(['j', 'f']));
    expect(raw).toEqual([
      ['Equal', 'j', 5],
      ['Equal', 'f', ['Add', 'j', 1]],
    ]);
    expect(values).toEqual({ j: 5, f: 6 });
  });

  test.each([
    ['j', 'j'],
    ['i', 'i'],
    [undefined, 'i'],
  ])('with the option %s, the letter %s follows the scope', (unit, letter) => {
    const values = (...lines: string[]) =>
      prepareLines(
        unit,
        lines.map((line) => line.replaceAll('#', letter))
      ).values;
    // No row defines the letter: it is the unit.
    expect(values('f=#+1')).toEqual({ f: ['Complex', 1, 1] });
    // The row that defines it can come later.
    expect(values('f=#+1', '#=5')).toEqual({ f: 6, [letter]: 5 });
    // A formal shadows the unit.
    expect(values('g(#)=2#', 'h=g(3)')).toEqual({ h: 6 });
    // The letter can be the name of a function row.
    expect(values('#(x)=2x', 'f=#(3)')).toEqual({ f: 6 });
    // The commands are the unit, also when a row defines the letter.
    expect(values('#=5', 'f=2\\imaginaryJ+1', 'k=2\\imaginaryI')).toEqual({
      [letter]: 5,
      f: ['Complex', 1, 2],
      k: ['Complex', 0, 2],
    });
  });

  test('a formula row reads the letter that a row defines', () => {
    const lines = ['j=5', 'j^2+3j'];
    expect(prepareLines('j', lines).raw[1]).toEqual([
      'Add',
      ['Power', 'j', 2],
      ['InvisibleOperator', 3, 'j'],
    ]);
  });
});
