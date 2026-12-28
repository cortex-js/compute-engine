/**
 * `ce.bindImport()`, `ce.importResolver`, and the `Import` and `Export`
 * statements of a `Program`
 * (`docs/SCOPING-MODEL.md`, "Import views"). An import is a read-only VIEW: the importing scope holds the
 * same definition object as the exporting scope. A read is live, a function
 * runs in the scope where it was defined, and a write through the view is
 * refused (`read-only-import`) while the owner still writes its binding.
 */
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compile.js';
import { protocolsWithMember } from '../../../../src/compute-engine/engine-protocols.js';

type Scope = ReturnType<ComputeEngine['createScope']>;

// The attributes of `const name = value` and `let name = value`, as Epsil
// writes them.
const constant = (value: unknown) => [
  'Dictionary',
  ['KeyValuePair', 'value', value],
  ['KeyValuePair', 'constant', 'True'],
];
const variable = (value: unknown) => [
  'Dictionary',
  ['KeyValuePair', 'value', value],
];
const fn = (body: unknown, ...params: string[]) => [
  'Function',
  ['Block', body],
  ...params,
];

let ce: ComputeEngine;

/** Box `json` in `scope` and evaluate it there; the MathJSON of the value. */
function run(scope: Scope, json: unknown): unknown {
  return ce._inScope(scope, () => ce.box(json as any).evaluate().json);
}

/** The MathJSON of the canonical form of `json`, boxed in `scope`. */
function canonical(scope: Scope, json: unknown): unknown {
  return ce._inScope(scope, () => ce.box(json as any).json);
}

/** The error value `code` with the argument `name`. */
const error = (code: string, ...names: string[]) => [
  'Error',
  ['ErrorCode', `'${code}'`, ...names.map((name) => `'${name}'`)],
];

/** The exporter: a scope with a constant `threshold`, a variable `v`, a
 * function `scale` that reads the constant local `k`. */
function exporter(): Scope {
  const scope = ce.createScope({});
  run(scope, [
    'Program',
    ['Declare', 'k', constant(2)],
    ['Declare', 'threshold', constant(5)],
    ['Declare', 'v', variable(1)],
    ['DefineFunction', 'scale', fn(['Multiply', 'k', 'x'], 'x')],
  ]);
  return scope;
}

/** What the owner sees: the value of each name, and the type and the
 * definition object of each binding. */
function ownerState(owner: Scope) {
  return {
    values: run(owner, ['List', 'threshold', 'v', ['scale', 3]]),
    types: ['threshold', 'v', 'scale'].map((name) =>
      ce._inScope(owner, () => ce.box(name).type.toString())
    ),
    defs: ['threshold', 'v', 'scale'].map((name) => owner.bindings.get(name)),
  };
}

beforeEach(() => {
  ce = new ComputeEngine();
});

describe('bindImport(): a view of a definition of another scope', () => {
  test.each([false, true])(
    'a canonical handler receives the imported name (lazy: %s)',
    (lazy) => {
      const source = ce.createScope({});
      const target = ce.createScope({});
      ce.declare('area', {
        lazy,
        signature: '(any) -> any',
        canonical: (_, { engine, operator }) => engine.string(operator ?? ''),
      }, source);
      ce.bindImport('measure', { scope: source, name: 'area' }, target);
      expect(run(target, ['measure', 3])).toBe("'measure'");
    }
  );

  test('a view of a constant reads its value', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('threshold', { scope: owner }, importer);
    expect(importer.bindings.get('threshold')).toBe(
      owner.bindings.get('threshold')
    );
    expect(run(importer, ['Add', 'threshold', 1])).toEqual(6);
  });

  test('a view of a variable reads the value that the owner writes later', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('v', { scope: owner }, importer);
    expect(run(importer, 'v')).toEqual(1);
    run(owner, ['Program', ['Assign', 'v', 7]]);
    expect(run(importer, 'v')).toEqual(7);
  });

  test('a viewed function reads the locals of its own scope', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('scale', { scope: owner }, importer);
    // The importer has a local `k` too: `scale` reads the owner's `k = 2`.
    expect(
      run(importer, [
        'Program',
        ['Declare', 'k', variable(100)],
        ['List', ['scale', 3], 'k'],
      ])
    ).toEqual(['List', 6, 100]);
  });

  test('the source name can differ from the local name', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('limit', { scope: owner, name: 'threshold' }, importer);
    expect(run(importer, 'limit')).toEqual(5);
  });

  test.each([
    ['Assign', ['Assign', 'v', 9], 'v'],
    ['AddTo', ['AddTo', 'v', 9], 'v'],
    ['Assign to a constant', ['Assign', 'threshold', 9], 'threshold'],
    [
      'Assign of a function literal',
      ['Assign', 'scale', ['Function', 0, 'x']],
      'scale',
    ],
  ])(
    'a write through a view (%s) is refused and leaves the owner unchanged',
    (_label, statement, name) => {
      const owner = exporter();
      const importer = ce.createScope({});
      for (const n of ['threshold', 'v', 'scale'])
        ce.bindImport(n, { scope: owner }, importer);
      const before = ownerState(owner);
      expect(run(importer, ['Program', statement])).toEqual(
        error('read-only-import', name as string)
      );
      expect(ownerState(owner)).toEqual(before);
      expect(importer.bindings.get(name as string)).toBe(
        owner.bindings.get(name as string)
      );
    }
  );

  test.each([
    ['DefineFunction', ['DefineFunction', 'scale', fn(0, 'x')], 'scale'],
    ['DefineFunction of a variable', ['DefineFunction', 'v', fn(0, 'x')], 'v'],
    ['Declare', ['Declare', 'threshold', variable(9)], 'threshold'],
  ])(
    'a declaration (%s) through a view is refused outside a Program, and replaces the view at the top level of a Program',
    (_label, statement, name) => {
      const owner = exporter();
      const importer = ce.createScope({});
      for (const n of ['threshold', 'v', 'scale'])
        ce.bindImport(n, { scope: owner }, importer);
      const before = ownerState(owner);
      // Outside a `Program`, a `Declare` gives the error value and a
      // `DefineFunction` throws it to the host.
      let outcome: unknown;
      try {
        outcome = run(importer, statement);
      } catch (e) {
        outcome = error('read-only-import', (e as any).importName);
      }
      expect(outcome).toEqual(error('read-only-import', name as string));
      expect(importer.bindings.get(name as string)).toBe(
        owner.bindings.get(name as string)
      );
      expect(ownerState(owner)).toEqual(before);
      run(importer, ['Program', statement]);
      expect(importer.bindings.get(name as string)).not.toBe(
        owner.bindings.get(name as string)
      );
      expect(ownerState(owner)).toEqual(before);
    }
  );

  test('a Declare outside a Program is refused', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('v', { scope: owner }, importer);
    const before = ownerState(owner);
    expect(run(importer, ['Declare', 'v', 'integer', 3])).toEqual(
      error('read-only-import', 'v')
    );
    expect(run(importer, ['Declare', 'v', 'integer'])).toEqual(
      error('read-only-import', 'v')
    );
    expect(ownerState(owner)).toEqual(before);
  });

  test('the host writes through a view are refused', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('v', { scope: owner }, importer);
    const before = ownerState(owner);
    const name = (f: () => void) => {
      try {
        ce._inScope(importer, f);
      } catch (e) {
        return (e as Error).name;
      }
      return 'no error';
    };
    expect(name(() => ce.assign('v', 3))).toBe('ReadOnlyImportError');
    expect(
      name(() => {
        ce.box('v').value = 4;
      })
    ).toBe('ReadOnlyImportError');
    expect(name(() => ce.undeclare('v'))).toBe('ReadOnlyImportError');
    expect(ownerState(owner)).toEqual(before);
  });

  test('imports share assignments and retain the binding until refreshed', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('v', { scope: owner }, importer);
    ce.bindImport('scale', { scope: owner }, importer);
    const old = run(importer, ['scale', 3]);
    run(owner, ['Program', ['Assign', 'v', 8]]);
    run(owner, ['Program', ['DefineFunction', 'scale', fn(['Add', 'x', 1], 'x')]]);
    expect(run(importer, ['List', 'v', ['scale', 3]])).toEqual(['List', 8, old]);
    ce.bindImport('scale', { scope: owner }, importer);
    expect(run(importer, ['scale', 3])).toBe(4);
  });

  test('a declaration in a nested scope shadows a view', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('threshold', { scope: owner }, importer);
    expect(
      run(importer, [
        'Program',
        ['Declare', 'r', variable(0)],
        [
          'Assign',
          'r',
          ['Block', ['Declare', 'threshold', variable(9)], 'threshold'],
        ],
        // A parameter shadows the view too.
        ['DefineFunction', 'g', fn('threshold', 'threshold')],
        ['List', 'r', ['g', 3], 'threshold'],
      ])
    ).toEqual(['List', 9, 3, 5]);
    expect(run(owner, 'threshold')).toEqual(5);
  });

  test('a symbol boxed in the importing scope is refused from any scope', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('v', { scope: owner }, importer);
    const v = ce._inScope(importer, () => ce.box('v'));
    expect(() => {
      v.value = 4;
    }).toThrow(/imported name/);
    expect(run(owner, 'v')).toEqual(1);
  });

  test('disposing the importing scope leaves the owner definitions alone', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('threshold', { scope: owner }, importer);
    const def = owner.bindings.get('threshold') as unknown as {
      value: { _releaseConfigurationChange: () => boolean };
    };
    // `dispose()` releases the configuration listener of each definition
    // that the scope owns (a precision-dependent constant would keep a
    // stale value): a view is not owned.
    const release = jest.spyOn(def.value, '_releaseConfigurationChange');
    importer.dispose();
    expect(release).not.toHaveBeenCalled();
    release.mockRestore();
    expect(run(owner, 'threshold')).toEqual(5);
  });

  test('a binding that replaces a removed view is not a view', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('v', { scope: owner }, importer);
    // A restore point, or another route, removes the binding; an own
    // declaration of the name follows.
    importer.bindings.delete('v');
    ce._inScope(importer, () => ce.declare('v', { type: 'integer', value: 2 }));
    expect(run(importer, ['Program', ['Assign', 'v', 3], 'v'])).toEqual(3);
    expect(run(owner, 'v')).toEqual(1);
  });

  test('bindImport() throws when the source scope has no such binding', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    expect(() => ce.bindImport('nope', { scope: owner }, importer)).toThrow(
      /no binding/
    );
    // A binding of an outer scope of the source is not an own binding.
    const inner = ce.createScope({}, owner);
    expect(() => ce.bindImport('v', { scope: inner }, importer)).toThrow(
      /no binding/
    );
    expect(importer.bindings.has('nope')).toBe(false);
  });

  test('bindImport() throws when the scope declares the name', () => {
    const owner = exporter();
    const importer = ce.createScope({ v: 'integer' });
    const own = importer.bindings.get('v');
    expect(() => ce.bindImport('v', { scope: owner }, importer)).toThrow(
      /already declares/
    );
    expect(importer.bindings.get('v')).toBe(own);
  });

  test('a view can be bound again, to the same or another definition', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('x', { scope: owner, name: 'v' }, importer);
    ce.bindImport('x', { scope: owner, name: 'v' }, importer);
    expect(run(importer, 'x')).toEqual(1);
    // A host that runs the exporter again binds the new definition.
    const rerun = exporter();
    run(rerun, ['Program', ['Assign', 'v', 42]]);
    ce.bindImport('x', { scope: rerun, name: 'v' }, importer);
    expect(importer.bindings.get('x')).toBe(rerun.bindings.get('v'));
    expect(run(importer, 'x')).toEqual(42);
    // Still a view.
    expect(run(importer, ['Program', ['Assign', 'x', 0]])).toEqual(
      error('read-only-import', 'x')
    );
  });

  test('the default scope is the current lexical scope', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce._inScope(importer, () => ce.bindImport('v', { scope: owner }));
    expect(importer.bindings.get('v')).toBe(owner.bindings.get('v'));
  });
});

describe('bindImport(): a type and a protocol of another scope', () => {
  /** A scope that declares the type `Point`, with its constructor, the
   * type `Tag`, with none, and the protocol `Shape`. */
  function typeOwner(): Scope {
    const scope = ce.createScope({});
    ce._inScope(scope, () => {
      ce.declareType('Point', 'tuple<x: real, y: real>');
      ce.declareType('Tag', 'string', { mint: false });
      ce.declareProtocol('Shape', {
        functions: { area: '(self: Self) -> real' },
      });
    });
    return scope;
  }

  test('the record of a type resolves in the importer, under an alias too', () => {
    const owner = typeOwner();
    const record = ce._inScope(owner, () => ce._typeResolver.resolve('Point'));
    const importer = ce.createScope({});
    ce.bindImport('Point', { scope: owner }, importer);
    ce.bindImport('P', { scope: owner, name: 'Point' }, importer);
    ce._inScope(importer, () => {
      expect(ce._typeResolver.resolve('Point')).toBe(record);
      expect(ce._typeResolver.resolve('P')).toBe(record);
      expect(ce._typeResolver.names).toContain('P');
    });
    // A scope under the importer sees the view; another scope does not.
    const child = ce.createScope({}, importer);
    expect(ce._inScope(child, () => ce._typeResolver.resolve('P'))).toBe(
      record
    );
    expect(
      ce._inScope(ce.createScope({}), () => ce._typeResolver.resolve('P'))
    ).toBeUndefined();
  });

  test('the constructor comes with the type, and makes a value of one type', () => {
    const owner = typeOwner();
    const importer = ce.createScope({});
    ce.bindImport('P', { scope: owner, name: 'Point' }, importer);
    expect(importer.bindings.get('P')).toBe(owner.bindings.get('Point'));
    const made = ce._inScope(importer, () => ce.box(['P', 1, 2]).evaluate());
    expect(made.type.toString()).toBe('Point');
    const own = ce._inScope(owner, () => ce.box(['Point', 1, 2]).evaluate());
    expect(made.type.matches(own.type)).toBe(true);
  });

  test('a type with no constructor and a protocol are imported', () => {
    const owner = typeOwner();
    const importer = ce.createScope({});
    ce.bindImport('Tag', { scope: owner }, importer);
    ce.bindImport('Figure', { scope: owner, name: 'Shape' }, importer);
    expect(importer.bindings.has('Tag')).toBe(false);
    ce._inScope(importer, () => {
      expect(ce._typeResolver.resolve('Tag')?.name).toBe('Tag');
      expect(ce._typeResolver.protocolKey?.('Figure')).toBe('Shape');
    });
  });

  test('unbindImport() removes the type and its constructor', () => {
    const owner = typeOwner();
    const importer = ce.createScope({});
    ce.bindImport('Point', { scope: owner }, importer);
    expect(ce.unbindImport('Point', importer)).toBe(true);
    expect(importer.bindings.has('Point')).toBe(false);
    expect(
      ce._inScope(importer, () => ce._typeResolver.resolve('Point'))
    ).toBeUndefined();
    expect(ce.unbindImport('Point', importer)).toBe(false);
  });

  test('bindImport() throws when the scope declares the type', () => {
    const owner = typeOwner();
    const importer = ce.createScope({});
    ce._inScope(importer, () => ce.declareType('Tag', 'integer'));
    expect(() => ce.bindImport('Tag', { scope: owner }, importer)).toThrow(
      /already declares/
    );
  });

  test('a declaration that fails leaves the import it would replace', () => {
    const owner = typeOwner();
    const record = ce._inScope(owner, () => ce._typeResolver.resolve('Point'));
    const importer = ce.createScope({});
    ce.bindImport('Point', { scope: owner }, importer);
    ce.bindImport('Shape', { scope: owner }, importer);
    expect(() =>
      ce._inScope(importer, () => ce.declareType('Point', 'list<'))
    ).toThrow();
    expect(() =>
      ce._inScope(importer, () =>
        ce.declareProtocol('Shape', { functions: { area: 'not a type<' } })
      )
    ).toThrow();
    expect(importer.bindings.get('Point')).toBe(owner.bindings.get('Point'));
    ce._inScope(importer, () => {
      expect(ce._typeResolver.resolve('Point')).toBe(record);
      expect(ce._typeResolver.protocolKey?.('Shape')).toBe('Shape');
    });
    // A declaration that succeeds replaces it.
    ce._inScope(importer, () => ce.declareType('Point', 'tuple<a: real>'));
    expect(
      ce._inScope(importer, () => ce._typeResolver.resolve('Point'))
    ).not.toBe(record);
  });

  test('a protocol of a nearer scope shadows the view of an outer one', () => {
    const owner = typeOwner();
    const shape = ce._inScope(owner, () =>
      protocolsWithMember(ce as never, 'area')
    );
    expect(shape.length).toBe(1);
    const importer = ce.createScope({});
    ce.bindImport('Shape', { scope: owner }, importer);
    expect(
      ce._inScope(importer, () => protocolsWithMember(ce as never, 'area'))
    ).toEqual(shape);
    const child = ce.createScope({}, importer);
    ce._inScope(child, () =>
      ce.declareProtocol('Shape', {
        functions: { area: '(self: Self) -> real' },
      })
    );
    const seen = ce._inScope(child, () =>
      protocolsWithMember(ce as never, 'area')
    );
    expect(seen).not.toContain(shape[0]);
    expect(seen.length).toBe(1);
  });

  test('an imported member reaches its protocol until it is unbound', () => {
    const owner = typeOwner();
    const importer = ce.createScope({});
    const seen = () =>
      ce._inScope(importer, () => protocolsWithMember(ce as never, 'area'))
        .length;
    expect(seen()).toBe(0);
    ce.bindImport('area', { scope: owner }, importer);
    expect(seen()).toBe(1);
    // The member that the reach serves is the name of the dispatcher.
    ce.bindImport('measure', { scope: owner, name: 'area' }, importer);
    ce.unbindImport('area', importer);
    expect(seen()).toBe(1);
    ce.unbindImport('measure', importer);
    expect(seen()).toBe(0);
  });

  test('a rollback point of the type registry takes back a view', () => {
    const owner = typeOwner();
    const importer = ce.createScope({});
    const restoreTypes = ce._typeRegistryRollbackPoint();
    const restoreProtocols = ce._protocolRegistryRollbackPoint();
    ce.bindImport('Tag', { scope: owner }, importer);
    ce.bindImport('Shape', { scope: owner }, importer);
    restoreTypes();
    restoreProtocols();
    ce._inScope(importer, () => {
      expect(ce._typeResolver.resolve('Tag')).toBeUndefined();
      expect(ce._typeResolver.protocolKey?.('Shape')).toBeUndefined();
    });
  });
});

describe('Program: Import', () => {
  test('an Import binds each item through ce.importResolver', () => {
    const owner = exporter();
    const requests: unknown[] = [];
    ce.importResolver = (request) => {
      requests.push(request);
      return { scope: owner };
    };
    const importer = ce.createScope({});
    expect(
      run(importer, [
        'Program',
        ['Import', 'Nothing', 'scale', 'threshold'],
        ['Import', "'lib'", 'v'],
        ['List', ['scale', 'threshold'], 'v'],
      ])
    ).toEqual(['List', 10, 1]);
    expect(requests).toEqual([
      { name: 'scale' },
      { name: 'threshold' },
      { specifier: 'lib', name: 'v' },
    ]);
    expect(importer.bindings.get('scale')).toBe(owner.bindings.get('scale'));
    // The statement keeps its operands and has the value `Nothing`.
    expect(run(importer, ['Program', ['Import', 'Nothing', 'v']])).toEqual(
      'Nothing'
    );
  });

  test('an Import is handled before every other statement', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    const importer = ce.createScope({});
    expect(
      run(importer, [
        'Program',
        ['Declare', 'y', variable(['scale', 4])],
        ['Import', 'Nothing', 'scale'],
        'y',
      ])
    ).toEqual(8);
  });

  test('a rename: Tuple(name, local)', () => {
    const owner = exporter();
    const requests: unknown[] = [];
    // The answer names no source name: the requested name `threshold` is
    // looked up in the source scope, not the local name `lim`.
    ce.importResolver = (request) => {
      requests.push(request);
      return { scope: owner };
    };
    const importer = ce.createScope({});
    expect(
      run(importer, [
        'Program',
        ['Import', 'Nothing', ['Tuple', 'threshold', 'lim']],
        'lim',
      ])
    ).toEqual(5);
    expect(requests).toEqual([{ name: 'threshold' }]);
    expect(importer.bindings.has('threshold')).toBe(false);
    expect(importer.bindings.get('lim')).toBe(owner.bindings.get('threshold'));
  });

  test('a whole-source import: Tuple(default, local, Whole)', () => {
    const owner = exporter();
    const requests: unknown[] = [];
    ce.importResolver = (request) => {
      requests.push(request);
      return { scope: owner, name: 'threshold' };
    };
    const importer = ce.createScope({});
    expect(
      run(importer, [
        'Program',
        ['Import', "'logo'", ['Tuple', 'default', 'logo', 'Whole']],
        'logo',
      ])
    ).toEqual(5);
    expect(requests).toEqual([
      { specifier: 'logo', name: 'default', whole: true },
    ]);
    expect(importer.bindings.get('logo')).toBe(owner.bindings.get('threshold'));
    // An unresolved whole-source import adds the marker `whole`.
    ce.importResolver = () => undefined;
    expect(
      run(ce.createScope({}), [
        'Program',
        ['Import', "'logo'", ['Tuple', 'default', 'logo', 'Whole']],
      ])
    ).toEqual(error('unresolved-import', 'default', 'logo', 'whole'));
    // The first name is `default`.
    expect(
      run(ce.createScope({}), [
        'Program',
        ['Import', "'logo'", ['Tuple', 'other', 'logo', 'Whole']],
      ])
    ).toEqual(error('unexpected-argument', '("other", "logo", "Whole")'));
    // The item needs a specifier, and is not an export item.
    expect(
      run(ce.createScope({}), [
        'Program',
        ['Import', 'Nothing', ['Tuple', 'default', 'logo', 'Whole']],
      ])
    ).toEqual(error('unexpected-argument', '("default", "logo", "Whole")'));
  });

  test('a resolver answer that names another source name', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner, name: 'threshold' });
    expect(
      run(ce.createScope({}), [
        'Program',
        ['Import', 'Nothing', ['Tuple', 'limit', 'lim']],
        'lim',
      ])
    ).toEqual(5);
  });

  test('with no resolver, an Import is unresolved', () => {
    const importer = ce.createScope({});
    expect(
      run(importer, ['Program', ['Import', 'Nothing', 'scale'], 1])
    ).toEqual(error('unresolved-import', 'scale'));
  });

  test('with no resolver, a specifier is not supported', () => {
    expect(
      run(ce.createScope({}), ['Program', ['Import', "'lib.epsil'", 'scale']])
    ).toEqual(error('unsupported-specifier', 'lib.epsil'));
    // With a resolver that gives no answer, the import is unresolved.
    ce.importResolver = () => undefined;
    expect(
      run(ce.createScope({}), ['Program', ['Import', "'lib.epsil'", 'scale']])
    ).toEqual(error('unresolved-import', 'scale', 'lib.epsil'));
  });

  test('a failed import binds none of the items of the program', () => {
    const owner = exporter();
    ce.importResolver = ({ name }) =>
      name === 'nope' ? undefined : { scope: owner };
    const importer = ce.createScope({});
    expect(
      run(importer, [
        'Program',
        ['Import', 'Nothing', 'v', 'threshold'],
        ['Import', 'Nothing', 'nope'],
      ])
    ).toEqual(error('unresolved-import', 'nope'));
    expect(importer.bindings.has('v')).toBe(false);
    expect(importer.bindings.has('threshold')).toBe(false);
    // A later program in the scope declares these names freely.
    expect(
      run(importer, ['Program', ['Declare', 'v', constant(3)], ['Add', 'v', 1]])
    ).toEqual(4);
  });

  test('a resolver with no answer, or a scope with no binding, is unresolved', () => {
    const owner = exporter();
    ce.importResolver = ({ name }) =>
      name === 'gone' ? { scope: owner } : undefined;
    const importer = ce.createScope({});
    expect(run(importer, ['Program', ['Import', 'Nothing', 'w']])).toEqual(
      error('unresolved-import', 'w')
    );
    expect(run(importer, ['Program', ['Import', 'Nothing', 'gone']])).toEqual(
      error('unresolved-import', 'gone')
    );
  });

  test('All with a resolver that does not list names is unsupported', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    expect(
      run(ce.createScope({}), ['Program', ['Import', "'lib'", 'All']])
    ).toEqual(['Error', "'unsupported-import-all'"]);
  });

  test('All imports each name that the resolver lists, and no other', () => {
    const owner = exporter();
    const requests: unknown[] = [];
    ce.importResolver = (request) => {
      requests.push(request);
      return request.all ? { names: ['threshold', 'scale'] } : { scope: owner };
    };
    const importer = ce.createScope({});
    expect(
      run(importer, [
        'Program',
        ['Import', "'lib'", 'All'],
        ['List', 'threshold', ['scale', 3]],
      ])
    ).toEqual(['List', 5, 6]);
    // The list, then one request for each name of the list.
    expect(requests).toEqual([
      { specifier: 'lib', name: '*', all: true },
      { specifier: 'lib', name: 'threshold' },
      { specifier: 'lib', name: 'scale' },
    ]);
    // `k` and `v` are bindings of the owner that it did not list.
    expect(importer.bindings.has('k')).toBe(false);
    expect(importer.bindings.has('v')).toBe(false);
  });

  test('a name of All that the program declares is a conflict', () => {
    const owner = exporter();
    ce.importResolver = (request) =>
      request.all ? { names: ['threshold'] } : { scope: owner };
    const importer = ce.createScope({});
    expect(
      run(importer, [
        'Program',
        ['Import', "'lib'", 'All'],
        ['Declare', 'threshold', constant(1)],
      ])
    ).toEqual(error('import-conflict', 'threshold'));
    // The owner's constant is unchanged.
    expect(run(owner, 'threshold')).toEqual(5);
  });

  test('a listed name with no binding in the scope is unresolved', () => {
    const owner = exporter();
    ce.importResolver = (request) =>
      request.all ? { names: ['missing'] } : { scope: owner };
    expect(
      run(ce.createScope({}), ['Program', ['Import', "'lib'", 'All']])
    ).toEqual(error('unresolved-import', 'missing', 'lib'));
  });

  test('two imports of one local name conflict', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    const importer = ce.createScope({});
    expect(
      run(importer, [
        'Program',
        ['Import', 'Nothing', 'v'],
        ['Import', 'Nothing', ['Tuple', 'threshold', 'v']],
        'v',
      ])
    ).toEqual(error('import-conflict', 'v'));
  });

  test('an import and a top-level declaration of one name conflict', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    for (const declaration of [
      ['Declare', 'scale', variable(1)],
      ['DefineFunction', 'scale', fn(0, 'x')],
    ]) {
      const importer = ce.createScope({});
      expect(
        run(importer, [
          'Program',
          ['Import', 'Nothing', 'scale'],
          declaration,
          ['scale', 3],
        ])
      ).toEqual(error('import-conflict', 'scale'));
      // The owner's function is unchanged.
      expect(run(owner, ['scale', 3])).toEqual(6);
    }
  });

  test('an import of a name that the scope declares conflicts', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    const importer = ce.createScope({ v: 'integer' });
    expect(run(importer, ['Program', ['Import', 'Nothing', 'v']])).toEqual(
      error('import-conflict', 'v')
    );
  });

  test('a program run again in the same scope binds its imports again', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    const importer = ce.createScope({});
    const program = ['Program', ['Import', 'Nothing', 'v'], ['Add', 'v', 1]];
    expect(run(importer, program)).toEqual(2);
    run(owner, ['Program', ['Assign', 'v', 10]]);
    expect(run(importer, program)).toEqual(11);
  });

  test('a later program replaces a view of its scope by a declaration', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    const importer = ce.createScope({});
    expect(
      run(importer, [
        'Program',
        ['Import', 'Nothing', 'threshold'],
        'threshold',
      ])
    ).toEqual(5);
    expect(
      run(importer, [
        'Program',
        ['Declare', 'threshold', constant(3)],
        'threshold',
      ])
    ).toEqual(3);
    expect(importer.bindings.get('threshold')).not.toBe(
      owner.bindings.get('threshold')
    );
    expect(run(owner, 'threshold')).toEqual(5);
    // The name is an own constant now: an assignment is `constant-assignment`.
    expect(run(importer, ['Program', ['Assign', 'threshold', 1]])).toEqual(
      error('constant-assignment', 'threshold')
    );
  });

  test('the initializer of a declaration that replaces a view reads the view', () => {
    const owner = ce.createScope({});
    run(owner, ['Program', ['Declare', 'z', variable(9)]]);
    ce.importResolver = () => ({ scope: owner });
    const importer = ce.createScope({});
    expect(run(importer, ['Program', ['Import', 'Nothing', 'z'], 'z'])).toEqual(
      9
    );
    expect(
      run(importer, [
        'Program',
        ['Declare', 'z', variable(['Add', 'z', 1])],
        'z',
      ])
    ).toEqual(10);
    // `z` is an ordinary variable of the importing scope now.
    expect(importer.bindings.get('z')).not.toBe(owner.bindings.get('z'));
    expect(run(importer, ['Program', ['Assign', 'z', 20], 'z'])).toEqual(20);
    expect(run(owner, 'z')).toEqual(9);
  });

  test('a refused replacement of a view leaves the view', () => {
    const owner = ce.createScope({});
    run(owner, ['Program', ['Declare', 'z', variable(9)]]);
    ce.importResolver = () => ({ scope: owner });
    const importer = ce.createScope({});
    run(importer, ['Program', ['Import', 'Nothing', 'z']]);
    // The value does not match the declared type: the declaration fails.
    const refused = run(importer, [
      'Program',
      ['Declare', 'z', "'integer'", "'abc'"],
    ]);
    expect((refused as unknown[])[0]).toEqual('Error');
    expect(importer.bindings.get('z')).toBe(owner.bindings.get('z'));
    expect(run(importer, 'z')).toEqual(9);
    // Still a view.
    expect(run(importer, ['Program', ['Assign', 'z', 1]])).toEqual(
      error('read-only-import', 'z')
    );
    expect(run(owner, 'z')).toEqual(9);
  });

  test('an export of a name that replaces a view is decided by the declaration', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    const importer = ce.createScope({});
    run(importer, ['Program', ['Import', 'Nothing', 'v']]);
    expect(
      run(importer, [
        'Program',
        ['Declare', 'v', variable(2)],
        ['Export', 'v'],
        ['Assign', 'v', 3],
      ])
    ).toEqual(error('invalid-export', 'v'));
    // Nothing ran: the owner's `v` is unchanged.
    expect(run(owner, 'v')).toEqual(1);
    const other = ce.createScope({});
    run(other, ['Program', ['Import', 'Nothing', 'v']]);
    expect(
      run(other, [
        'Program',
        ['Declare', 'v', constant(2)],
        ['Export', 'v'],
        ['Add', 'v', 1],
      ])
    ).toEqual(3);
  });

  test('a successful replacement of a view is owned by the scope', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    const importer = ce.createScope({});
    run(importer, ['Program', ['Import', 'Nothing', 'v']]);
    run(importer, ['Program', ['Declare', 'v', variable(2)]]);
    const own = importer.bindings.get('v') as unknown as {
      value: { _releaseConfigurationChange: () => boolean };
    };
    const imported = owner.bindings.get('v') as unknown as {
      value: { _releaseConfigurationChange: () => boolean };
    };
    expect(own).not.toBe(imported);
    const releaseOwn = jest.spyOn(own.value, '_releaseConfigurationChange');
    const releaseImported = jest.spyOn(
      imported.value,
      '_releaseConfigurationChange'
    );
    importer.dispose();
    // Not borrowed: `dispose()` releases the scope's own definition.
    expect(releaseOwn).toHaveBeenCalled();
    expect(releaseImported).not.toHaveBeenCalled();
  });

  test('a refused replacement of a view keeps it borrowed', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    const importer = ce.createScope({});
    run(importer, ['Program', ['Import', 'Nothing', 'v']]);
    run(importer, ['Program', ['Declare', 'v', "'integer'", "'abc'"]]);
    const imported = owner.bindings.get('v') as unknown as {
      value: { _releaseConfigurationChange: () => boolean };
    };
    expect(importer.bindings.get('v')).toBe(imported);
    expect(run(importer, ['Program', ['Assign', 'v', 3]])).toEqual(
      error('read-only-import', 'v')
    );
    const release = jest.spyOn(imported.value, '_releaseConfigurationChange');
    importer.dispose();
    expect(release).not.toHaveBeenCalled();
  });

  test('a later program cannot assign a view of its scope', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    const importer = ce.createScope({});
    run(importer, ['Program', ['Import', 'Nothing', 'v']]);
    expect(run(importer, ['Program', ['Assign', 'v', 3]])).toEqual(
      error('read-only-import', 'v')
    );
    expect(run(owner, 'v')).toEqual(1);
  });

  test('an import and a declaration of a view left in the scope conflict', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    const importer = ce.createScope({});
    run(importer, ['Program', ['Import', 'Nothing', 'v']]);
    expect(
      run(importer, [
        'Program',
        ['Import', 'Nothing', 'v'],
        ['Declare', 'v', variable(3)],
      ])
    ).toEqual(error('import-conflict', 'v'));
    expect(importer.bindings.get('v')).toBe(owner.bindings.get('v'));
    expect(run(owner, 'v')).toEqual(1);
  });

  test('an import does not skip the type declarations of the program', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    expect(
      run(ce.createScope({}), [
        'Program',
        ['Import', 'Nothing', 'threshold'],
        ['DeclareType', 'meters', "'real'", { dict: { alias: true } }],
        ['Declare', 'd', "'meters'", ['Multiply', 2, 'threshold']],
        'd',
      ])
    ).toEqual(10);
  });

  test('R5: a failed import runs no statement', () => {
    ce.importResolver = () => undefined;
    const importer = ce.createScope({});
    run(importer, ['Program', ['Declare', 'w', variable(0)]]);
    // The `Assign` comes before the `Import` in the source.
    expect(
      run(importer, [
        'Program',
        ['Assign', 'w', 5],
        ['Import', 'Nothing', 'nope'],
        'w',
      ])
    ).toEqual(error('unresolved-import', 'nope'));
    expect(run(importer, 'w')).toEqual(0);
  });

  test('R5 holds for evaluateAsync()', async () => {
    ce.importResolver = () => undefined;
    const importer = ce.createScope({});
    run(importer, ['Program', ['Declare', 'w', variable(0)]]);
    const expr = ce._inScope(importer, () =>
      ce.box([
        'Program',
        ['Assign', 'w', 5],
        ['Import', 'Nothing', 'nope'],
      ] as any)
    );
    const value = await ce._inScope(importer, () => expr.evaluateAsync());
    expect(value.json).toEqual(error('unresolved-import', 'nope'));
    expect(run(importer, 'w')).toEqual(0);
  });
});

describe('a view in an outer scope', () => {
  // A notebook: the host binds an export of a cell as a view in the scope of
  // the section, and the cell, whose scope is a child of the section scope,
  // runs again.
  const scaleBy = (k: number) => [
    'DefineFunction',
    'scale',
    fn(['Multiply', k, 'x'], 'x'),
  ];

  test('a function statement of a child program shadows the view', () => {
    const owner = exporter();
    const group = ce.createScope({});
    ce.bindImport('scale', { scope: owner }, group);
    const child = ce.createScope({}, group);
    expect(run(child, ['Program', scaleBy(5), ['scale', 3]])).toEqual(15);
    expect(child.bindings.get('scale')).not.toBe(owner.bindings.get('scale'));
    expect(run(group, ['scale', 3])).toEqual(6);
    expect(run(owner, ['scale', 3])).toEqual(6);
  });

  test('a function with the scope effect shadows the view', () => {
    const owner = exporter();
    const group = ce.createScope({});
    ce.bindImport('scale', { scope: owner }, group);
    const child = ce.createScope({}, group);
    expect(
      run(child, [
        'Program',
        ['Declare', 'calls', variable(0)],
        [
          'DefineFunction',
          'scale',
          [
            'Function',
            [
              'Typed',
              [
                'Block',
                ['Assign', 'calls', ['Add', 'calls', 1]],
                ['Multiply', 5, 'x'],
              ],
              "'(x: unknown) scope -> unknown'",
            ],
            'x',
          ],
        ],
        ['List', ['scale', 3], 'calls'],
      ])
    ).toEqual(['List', 15, 1]);
    expect(run(owner, ['scale', 3])).toEqual(6);
  });

  test('the new function takes no declared signature of the view', () => {
    const owner = ce.createScope({});
    ce._inScope(owner, () => {
      ce.declare('scale', '(integer) -> integer');
      ce.assign('scale', ['Function', ['Multiply', 2, 'x'], 'x']);
    });
    const group = ce.createScope({});
    ce.bindImport('scale', { scope: owner }, group);
    const child = ce.createScope({}, group);
    expect(
      run(child, [
        'Program',
        ['DefineFunction', 'scale', fn(['Add', 's', 0.5], 's')],
        ['scale', 0.25],
      ])
    ).toEqual(0.75);
    expect(run(owner, ['scale', 3])).toEqual(6);
  });

  test('a cell run again, then bound again by the host', () => {
    const group = ce.createScope({});
    const cell = (k: number) => {
      const scope = ce.createScope({}, group);
      const value = run(scope, [
        'Program',
        scaleBy(k),
        ['Export', 'scale'],
        ['scale', 3],
      ]);
      return { scope, value };
    };
    const first = cell(2);
    expect(first.value).toEqual(6);
    ce.bindImport('scale', { scope: first.scope }, group);
    const second = cell(5);
    expect(second.value).toEqual(15);
    expect(run(first.scope, ['scale', 3])).toEqual(6);
    expect(run(group, ['scale', 3])).toEqual(6);
    ce.bindImport('scale', { scope: second.scope }, group);
    expect(run(group, ['scale', 3])).toEqual(15);
  });
});

describe('unbindImport()', () => {
  test('removes a view and leaves the owner definition', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('v', { scope: owner }, importer);
    const def = owner.bindings.get('v');
    expect(ce.unbindImport('v', importer)).toBe(true);
    expect(importer.bindings.has('v')).toBe(false);
    expect(owner.bindings.get('v')).toBe(def);
    expect(run(owner, 'v')).toEqual(1);
    // The name can be declared in the scope now.
    expect(
      run(importer, ['Program', ['Declare', 'v', variable(4)], ['Add', 'v', 1]])
    ).toEqual(5);
    expect(run(owner, 'v')).toEqual(1);
  });

  test('the caches advance: a name reads the binding of an ancestor', () => {
    const owner = exporter();
    const ancestor = ce.createScope({ v: 'string' });
    const importer = ce.createScope({}, ancestor);
    ce.bindImport('v', { scope: owner }, importer);
    const before = ce._inScope(importer, () => ce.box(['List', 'v']));
    // The view holds a number, not a string.
    expect(before.type.matches('list<string>')).toBe(false);
    const typeVersion = ce._typeVersion;
    const definitionVersion = ce._definitionVersion;
    expect(ce.unbindImport('v', importer)).toBe(true);
    expect(ce._typeVersion).toBeGreaterThan(typeVersion);
    expect(ce._definitionVersion).toBeGreaterThan(definitionVersion);
    const after = ce._inScope(importer, () => ce.box(['List', 'v']));
    expect(after.type.toString()).toBe('list<string^1>');
  });

  test('the default scope is the current lexical scope', () => {
    const owner = exporter();
    const importer = ce.createScope({});
    ce.bindImport('v', { scope: owner }, importer);
    expect(ce._inScope(importer, () => ce.unbindImport('v'))).toBe(true);
    expect(importer.bindings.has('v')).toBe(false);
  });

  test('returns false for a name that is not a view', () => {
    const owner = exporter();
    const importer = ce.createScope({ w: 'integer' });
    expect(ce.unbindImport('w', importer)).toBe(false);
    expect(importer.bindings.has('w')).toBe(true);
    expect(ce.unbindImport('nope', importer)).toBe(false);
    // The owner's own binding is not a view of the owner.
    expect(ce.unbindImport('v', owner)).toBe(false);
    expect(run(owner, 'v')).toEqual(1);
  });
});

describe('Program: Export', () => {
  test('an export of a constant, and of a function declared after it', () => {
    const scope = ce.createScope({});
    expect(
      run(scope, [
        'Program',
        ['Export', 'f', ['Tuple', 'c', 'limit']],
        ['Declare', 'c', constant(3)],
        ['DefineFunction', 'f', fn(['Multiply', 'c', 'x'], 'x')],
        ['f', 2],
      ])
    ).toEqual(6);
  });

  test('a re-export of a view, imported by a third scope', () => {
    const owner = exporter();
    const middle = ce.createScope({});
    ce.importResolver = () => ({ scope: owner });
    expect(
      run(middle, [
        'Program',
        ['Import', 'Nothing', 'scale'],
        ['Export', ['Tuple', 'scale', 'twice']],
        ['scale', 1],
      ])
    ).toEqual(2);
    ce.importResolver = ({ name }) =>
      name === 'twice' ? { scope: middle, name: 'scale' } : undefined;
    const last = ce.createScope({});
    expect(
      run(last, ['Program', ['Import', 'Nothing', 'twice'], ['twice', 5]])
    ).toEqual(10);
    expect(last.bindings.get('twice')).toBe(owner.bindings.get('scale'));
  });

  test('an export of a variable is invalid, and the program does not run', () => {
    const scope = ce.createScope({});
    expect(
      run(scope, [
        'Program',
        ['Declare', 'v', variable(1)],
        ['Export', 'v'],
        ['Assign', 'v', 2],
      ])
    ).toEqual(error('invalid-export', 'v'));
    // The declaration did not run: `v` has no value.
    expect(run(scope, 'v')).toEqual(error('read-before-initialization', 'v'));
  });

  test('an export of an unknown name is invalid', () => {
    expect(run(ce.createScope({}), ['Program', ['Export', 'u'], 1])).toEqual(
      error('invalid-export', 'u')
    );
  });

  test('two exports of one public name', () => {
    expect(
      run(ce.createScope({}), [
        'Program',
        ['Declare', 'a', constant(1)],
        ['Declare', 'b', constant(2)],
        ['Export', 'a'],
        ['Export', ['Tuple', 'b', 'a']],
      ])
    ).toEqual(error('duplicate-export', 'a'));
  });
});

describe('Import and Export outside a Program', () => {
  test('alone', () => {
    expect(ce.box(['Import', 'Nothing', 'x']).json).toEqual([
      'Error',
      "'misplaced-import'",
    ]);
    expect(ce.box(['Export', 'x']).json).toEqual([
      'Error',
      "'misplaced-export'",
    ]);
  });

  test('in a Block of a Program', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    const scope = ce.createScope({});
    expect(
      canonical(scope, [
        'Program',
        ['Block', ['Import', 'Nothing', 'v'], ['Export', 'v'], 1],
      ])
    ).toEqual([
      'Program',
      [
        'Block',
        ['Error', "'misplaced-import'"],
        ['Error', "'misplaced-export'"],
        1,
      ],
    ]);
    expect(scope.bindings.has('v')).toBe(false);
  });
});

describe('Compilation', () => {
  test('a Program with an Import falls back to the interpreter', () => {
    const owner = exporter();
    ce.importResolver = () => ({ scope: owner });
    const scope = ce.createScope({});
    const expr = ce._inScope(scope, () =>
      ce.box([
        'Program',
        ['Import', 'Nothing', 'threshold'],
        ['Add', 'threshold', 1],
      ])
    );
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const result = ce._inScope(scope, () => compile(expr));
      expect(result.success).toBe(false);
      expect(result.run?.()).toEqual(6);
    } finally {
      warn.mockRestore();
    }
  });
});
