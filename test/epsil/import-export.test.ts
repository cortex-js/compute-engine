import {
  ComputeEngine,
  checkEpsil,
  epsilCompletions,
  epsilDefinition,
  epsilDiagnosticMessage,
  epsilHover,
  epsilSignatureHelp,
  executeEpsil,
  executeEpsilAsync,
  programInterface,
} from '../../src/epsil';
import type { ParsingDiagnostic } from '../../src/epsil/diagnostics';
import { ERROR_EXPLANATIONS } from '../../src/epsil/error-explanations';
import { documentBindings } from '../../src/epsil/occurrences';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';
import type { ImportResolver } from '../../src/compute-engine/global-types';
import { withoutUnreadLocals } from '../utils';
import { compile } from '../../src/compile';

// The wiring of `import` and `export` into Epsil
// (`docs/EPSIL-LANGUAGE-MODEL.md`, "Imports and exports"): the option `resolveImport`
// of the run, of the check and of the editor functions, the rules R1 to R6
// at the level of the source, the static diagnostics and their ranges, and
// the messages of the new codes. The engine (`ce.bindImport()`, the
// `Import` and `Export` statements of a `Program`) is tested in
// `test/compute-engine/import-export.test.ts`, the syntax in
// `import-export-syntax.test.ts`.

type Scope = ReturnType<ComputeEngine['createScope']>;

/** The exporter of most tests: a cell whose function `scale` reads its
 * local `k`. */
const CELL_A = [
  'let k = 2',
  '/// Scales a number by the factor of this cell.',
  'export function scale(x: real) -> real { k * x }',
  'export const threshold = 5',
  'const hidden = 1',
].join('\n');

let ce: ComputeEngine;
let group: Scope;
let cellA: Scope;

/** A resolver that answers with the exports of `source`, run in `scope`:
 * the notebook profile, built from `programInterface()`. */
function resolverOf(source: string, scope: Scope): ImportResolver {
  const exports = new Map(
    programInterface(source).exports.map((e) => [e.name, e.local])
  );
  return ({ name }) => {
    const local = exports.get(name);
    return local === undefined ? undefined : { scope, name: local };
  };
}

/** Run `source` in `scope`, with the options of `executeEpsil()`. */
function runIn(
  scope: Scope,
  source: string,
  options?: Parameters<typeof executeEpsil>[2]
) {
  return ce._inScope(scope, () => executeEpsil(ce, source, options));
}

/** A new cell of the notebook: a scope of `group`. */
function cell(): Scope {
  return ce.createScope({}, group);
}

/** The diagnostics of `source`, each with its engine code (or its parser
 * code) and the text that its range covers. The wording of a message is
 * tested where it is the subject. */
function located(source: string, diagnostics: readonly ParsingDiagnostic[]) {
  return diagnostics.map((d) => ({
    code:
      d.code ?? (Array.isArray(d.message) ? d.message[0] : String(d.message)),
    at: source.slice(d.range[0], d.range[1]),
  }));
}

beforeEach(() => {
  ce = new ComputeEngine();
  group = ce.createScope({});
  cellA = ce.createScope({}, group);
  const result = runIn(cellA, CELL_A);
  expect(result.diagnostics).toEqual([]);
});

describe('the notebook case', () => {
  test('a cell imports a function of a sibling cell that reads a local of that cell', () => {
    const cellB = cell();
    const result = runIn(
      cellB,
      'import scale, threshold\nlet k = 100\n[scale(3), k, threshold]',
      { resolveImport: resolverOf(CELL_A, cellA) }
    );
    expect(result.diagnostics).toEqual([]);
    // `scale` reads the `k = 2` of cell A, not the `k = 100` of cell B.
    expect(result.value.json).toEqual(['List', 6, 100, 5]);
  });

  test('R3: an import is a view: a later write of the exporter is seen', () => {
    const cellB = cell();
    const resolveImport = resolverOf(CELL_A, cellA);
    runIn(cellB, 'import scale\nscale(1)', { resolveImport });
    runIn(cellA, 'k = 10');
    expect(runIn(cellB, 'scale(1)').value.json).toEqual(10);
  });

  test('a name that the exporter does not export does not resolve', () => {
    const result = runIn(cell(), 'import hidden\nhidden', {
      resolveImport: resolverOf(CELL_A, cellA),
    });
    expect(result.value.json).toEqual([
      'Error',
      ['ErrorCode', "'unresolved-import'", "'hidden'"],
    ]);
  });

  test('a re-export is imported by a third cell', () => {
    const cellB = cell();
    const sourceB = 'import scale\nexport scale as twice';
    expect(
      runIn(cellB, sourceB, { resolveImport: resolverOf(CELL_A, cellA) })
        .diagnostics
    ).toEqual([]);
    const result = runIn(cell(), 'import twice\ntwice(5)', {
      resolveImport: resolverOf(sourceB, cellB),
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual(10);
  });

  test('a specifier is given to the resolver', () => {
    const requests: unknown[] = [];
    const result = runIn(cell(), 'from "cells/a" import threshold\nthreshold', {
      resolveImport: (request) => {
        requests.push(request);
        return { scope: cellA };
      },
    });
    // Once by the static check of the run, once by the run.
    expect(requests).toEqual([
      { specifier: 'cells/a', name: 'threshold' },
      { specifier: 'cells/a', name: 'threshold' },
    ]);
    expect(result.value.json).toEqual(5);
  });
});

describe('a whole-source import', () => {
  /** A resolver of one source `logo` whose value is the constant
   * `threshold` of cell A, answered for the export `default`. */
  function logoResolver(requests: unknown[]): ImportResolver {
    return (request) => {
      requests.push(request);
      return request.specifier === 'logo' && request.name === 'default'
        ? { scope: cellA, name: 'threshold' }
        : undefined;
    };
  }

  test('the resolver is asked for `default`, with `whole`', () => {
    const requests: unknown[] = [];
    const result = runIn(cell(), 'import "logo" as logo\nlogo + 1', {
      resolveImport: logoResolver(requests),
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual(6);
    // Once by the static check of the run, once by the run.
    expect(requests).toEqual([
      { specifier: 'logo', name: 'default', whole: true },
      { specifier: 'logo', name: 'default', whole: true },
    ]);
  });

  test('the same resolver serves `from "…" import default as …`', () => {
    const requests: unknown[] = [];
    const result = runIn(
      cell(),
      'from "logo" import default as logo\nlogo + 1',
      { resolveImport: logoResolver(requests) }
    );
    expect(result.value.json).toEqual(6);
    expect(requests[0]).toEqual({ specifier: 'logo', name: 'default' });
  });

  test('an unresolved source is reported at the item', () => {
    const source = 'import "nope" as n\nn';
    expect(
      located(
        source,
        checkEpsil(ce, source, { resolveImport: logoResolver([]) }).diagnostics
      )
    ).toEqual([
      {
        code: 'unresolved-import',
        at: '"nope" as n',
      },
    ]);
  });

  test('`from "…" import default as …` keeps the message that names the name', () => {
    const source = 'from "nope" import default as n\nn';
    expect(
      checkEpsil(ce, source, {
        resolveImport: logoResolver([]),
      }).diagnostics.map(epsilDiagnosticMessage)
    ).toEqual(['`default` cannot be imported from `nope`']);
  });

  test('hover and completion ask the resolver with `whole`', () => {
    const requests: unknown[] = [];
    const source = 'import "logo" as logo\nlogo + 1';
    expect(
      epsilHover(ce, source, source.lastIndexOf('logo') + 1, {
        resolveImport: logoResolver(requests),
      })
    ).toMatchObject({ name: 'logo', kind: 'variable', detail: 'integer' });
    expect(requests).toContainEqual({
      specifier: 'logo',
      name: 'default',
      whole: true,
    });
    const items = epsilCompletions(ce, 'import "logo" as logo\nlo', 25, {
      resolveImport: logoResolver([]),
    }).items.filter((i) => i.label === 'logo');
    expect(items).toEqual([
      expect.objectContaining({ kind: 'variable', detail: 'integer' }),
    ]);
  });

  test('definition: the item is the definition site of the local name', () => {
    const source = 'import "logo" as logo\nlogo';
    expect(epsilDefinition(ce, source, source.length - 1)).toEqual({
      name: [17, 21],
      header: [7, 21],
    });
  });
});

describe('the rules at the level of the source', () => {
  test('R1: imports come first, at the top level', () => {
    for (const [source, code] of [
      ['let x = 1\nimport scale', 'import-not-first'],
      ['if true { import scale }', 'misplaced-import'],
      ['function f() { export f }', 'misplaced-export'],
    ]) {
      const result = runIn(cell(), source, {
        resolveImport: resolverOf(CELL_A, cellA),
      });
      expect(result.diagnostics.map((d) => d.message[0])).toContain(code);
    }
  });

  test('R2: an assignment to an imported name is refused, and the program goes on', () => {
    const result = runIn(cell(), 'import threshold\nthreshold = 3\nthreshold', {
      resolveImport: resolverOf(CELL_A, cellA),
    });
    expect(result.value.json).toEqual(5);
    // One report, by the static check: the run does not report it again.
    expect(
      located('import threshold\nthreshold = 3\nthreshold', result.diagnostics)
    ).toEqual([
      {
        code: 'read-only-import',
        at: 'threshold = 3',
      },
    ]);
    expect(runIn(cellA, 'threshold').value.json).toEqual(5);
  });

  test('R2: a local of a block or a function shadows an import', () => {
    const result = runIn(
      cell(),
      [
        'import threshold',
        'function f() { let threshold = 1; threshold = 2; threshold }',
        '[f(), threshold]',
      ].join('\n'),
      { resolveImport: resolverOf(CELL_A, cellA) }
    );
    // The local `threshold` is assigned again before it is read.
    expect(result.diagnostics.map((d) => d.message)).toEqual([
      ['overwritten-before-read', 'threshold'],
    ]);
    expect(result.value.json).toEqual(['List', 2, 5]);
  });

  test('R2: an imported name wins over a library name', () => {
    const result = runIn(cell(), 'import scale as sin\n[sin(2), std::sin(0)]', {
      resolveImport: resolverOf(CELL_A, cellA),
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual(['List', 4, 0]);
  });

  test('R2: a host name with the spelling of a library name is the import', () => {
    const result = runIn(cell(), 'import pi\npi + 1', {
      resolveImport: ({ name }) =>
        name === 'pi' ? { scope: cellA, name: 'threshold' } : undefined,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual(6);
  });

  test('R2: a second declaration of an imported name', () => {
    for (const [source, at] of [
      ['import threshold, scale as threshold\n1', 'scale as threshold'],
      ['import threshold\nlet threshold = 1', 'threshold'],
    ]) {
      const result = runIn(cell(), source, {
        resolveImport: resolverOf(CELL_A, cellA),
      });
      expect(result.value.json).toEqual([
        'Error',
        ['ErrorCode', "'import-conflict'", "'threshold'"],
      ]);
      expect(located(source, result.diagnostics)).toEqual([
        {
          code: 'import-conflict',
          at,
        },
      ]);
    }
  });

  test('R4: only a constant or a function is exported', () => {
    const source = 'export let n = 1';
    const result = runIn(cell(), source);
    expect(result.value.json).toEqual([
      'Error',
      ['ErrorCode', "'invalid-export'", "'n'"],
    ]);
    expect(located(source, result.diagnostics)).toEqual([
      {
        code: 'invalid-export',
        at: 'n',
      },
    ]);
  });

  test('R5: an import that does not resolve stops the program before its first statement', () => {
    const statements: number[] = [];
    const result = runIn(cell(), 'import nope\nlet z = 1\nz', {
      onStatement: ({ index }) => statements.push(index),
    });
    expect(statements).toEqual([]);
    expect(result.value.json).toEqual([
      'Error',
      ['ErrorCode', "'unresolved-import'", "'nope'"],
    ]);
  });

  test('T2: a cell imports a type of another cell, with its constructor', () => {
    const cellT = cell();
    const sourceT = [
      'export type Point = tuple<x: real, y: real>',
      'export function origin() -> Point { Point(0, 0) }',
    ].join('\n');
    expect(runIn(cellT, sourceT).diagnostics).toEqual([]);
    const cellB = cell();
    const result = runIn(
      cellB,
      [
        'import Point as P, origin',
        'function norm1(q: P) -> real { q.x + q.y }',
        '[norm1(P(1, 2)), norm1(origin()), origin() is P]',
      ].join('\n'),
      { resolveImport: resolverOf(sourceT, cellT) }
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual(['List', 3, 0, 'True']);
    // One record: a value of the exporter has the type of the importer.
    const viewed = ce._inScope(cellB, () => ce.box(['origin']).evaluate().type);
    const own = ce._inScope(cellT, () => ce.box(['origin']).evaluate().type);
    expect(viewed.toString()).toBe('Point');
    expect(viewed.matches(own)).toBe(true);
    // A later program of the cell reads the view without an import.
    expect(
      runIn(cellB, 'function m(q: P) -> real { q.y }\nm(P(3, 4))').value.json
    ).toEqual(4);
  });

  test('T2: a later program of the cell replaces an imported type', () => {
    const cellT = cell();
    const sourceT = 'export type Point = tuple<x: real, y: real>';
    runIn(cellT, sourceT);
    const cellB = cell();
    runIn(cellB, 'import Point\nPoint(1, 2)', {
      resolveImport: resolverOf(sourceT, cellT),
    });
    const result = runIn(
      cellB,
      'type Point = tuple<a: real>\nfunction f(p: Point) { p.a }\nf(Point(7))'
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual(7);
  });

  test('a later program that declares an imported type uses it in its signatures', () => {
    const cellT = cell();
    const sourceT = 'export type Point = tuple<x: real, y: real>';
    runIn(cellT, sourceT);
    const cellB = cell();
    runIn(cellB, 'import Point\nPoint(1, 2)', {
      resolveImport: resolverOf(sourceT, cellT),
    });
    const source = [
      'type Point = tuple<a: string>',
      'function f(p: Point) -> string { p.a }',
      'f(Point("q"))',
    ].join('\n');
    // The static pre-pass reads the declaration of the program, not the
    // import that it replaces.
    expect(
      ce._inScope(cellB, () => checkEpsil(ce, source)).diagnostics
    ).toEqual([]);
    const result = runIn(cellB, source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual("'q'");
  });

  test('a later program that declares an imported protocol conforms to its own', () => {
    const cellS = cell();
    const sourceS = 'export protocol Shape { function area(self) -> real }';
    runIn(cellS, sourceS);
    const cellB = cell();
    runIn(cellB, 'import Shape\n1', {
      resolveImport: resolverOf(sourceS, cellS),
    });
    const source = [
      'protocol Shape { function perimeter(self) -> real }',
      'type Sq = tuple<s: real>',
      'type Sq is Shape { function perimeter(self: Sq) -> real { 4 * self.s } }',
      'perimeter(Sq(2))',
    ].join('\n');
    expect(
      ce._inScope(cellB, () => checkEpsil(ce, source)).diagnostics
    ).toEqual([]);
    const result = runIn(cellB, source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual(8);
  });

  test('an import of a name that an earlier program declared as a type or a protocol is a conflict', () => {
    const cellT = cell();
    const sourceT =
      'export type alias Tag = string\nexport protocol Shape { function area(self) -> real }';
    runIn(cellT, sourceT);
    const cellB = cell();
    runIn(
      cellB,
      'type alias Tag = integer\nprotocol Shape { function side(self) -> real }'
    );
    for (const name of ['Tag', 'Shape'])
      expect(
        runIn(cellB, `import ${name}\n1`, {
          resolveImport: resolverOf(sourceT, cellT),
        }).value.json
      ).toEqual(['Error', ['ErrorCode', "'import-conflict'", `'${name}'`]]);
  });

  test('a constant of a later program takes the place of an imported type, in every namespace', () => {
    const cellT = cell();
    const sourceT = 'export type Point = tuple<x: real, y: real>';
    runIn(cellT, sourceT);
    const cellB = cell();
    runIn(cellB, 'import Point\nPoint(1, 2)', {
      resolveImport: resolverOf(sourceT, cellT),
    });
    expect(runIn(cellB, 'const Point = 5\nPoint').value.json).toEqual(5);
    expect(
      ce._inScope(cellB, () => ce._typeResolver.resolve('Point'))
    ).toBeUndefined();
  });

  test('a constant of a later program takes the place of an imported protocol', () => {
    const cellS = cell();
    const sourceS = [
      'export protocol Shape { function area(self) -> real }',
      'export type alias Tag = string',
    ].join('\n');
    runIn(cellS, sourceS);
    const cellB = cell();
    runIn(cellB, 'import Shape, Tag\n1', {
      resolveImport: resolverOf(sourceS, cellS),
    });
    // A declaration that fails declares nothing: the imports stay.
    runIn(cellB, 'const Shape: integer = "a"\nconst Tag: integer = "a"');
    ce._inScope(cellB, () => {
      expect(ce._typeResolver.protocolKey?.('Shape')).toBe('Shape');
      expect(ce._typeResolver.resolve('Tag')).toBeDefined();
    });
    expect(
      runIn(cellB, 'const Shape = 5\nconst Tag = 6\nShape + Tag').value.json
    ).toEqual(11);
    ce._inScope(cellB, () => {
      expect(ce._typeResolver.protocolKey?.('Shape')).toBeUndefined();
      expect(ce._typeResolver.resolve('Tag')).toBeUndefined();
    });
  });

  test('a host can bind a protocol member under a new name (CE-2702)', () => {
    const shapes = cell();
    runIn(
      shapes,
      [
        'protocol Shape { function area(self) -> real }',
        'type Sq = tuple<s: real>',
        'type Sq is Shape { function area(self: Sq) -> real { self.s } }',
        'function mk() { Sq(4) }',
      ].join('\n')
    );
    const target = cell();
    ce.bindImport('measure', { scope: shapes, name: 'area' }, target);
    ce.bindImport('mk', { scope: shapes }, target);
    ce._inScope(target, () => {
      const call = ce.box(['measure', ['mk']]);
      expect(call.operator).toBe('measure');
      expect(call.evaluate().json).toBe(4);
    });
    // The compiler also needs to resolve the implementation's Sq annotation.
    ce.bindImport('Sq', { scope: shapes }, target);
    ce._inScope(target, () => {
      const result = compile(ce.box(['measure', ['mk']]));
      expect(result.success).toBe(true);
      expect(result.run?.()).toBe(4);
    });
  });

  test('a method call names a protocol of the same name as another by its identity', () => {
    const source = (factor: number) =>
      [
        'export protocol P { function area(self) -> real }',
        'type T = tuple<s: real>',
        `type T is P { function area(self: T) -> real { ${factor} * self.s } }`,
        'export function mk() { T(1) }',
      ].join('\n');
    const cellA = cell();
    runIn(cellA, source(2));
    const cellC = cell();
    runIn(cellC, source(3));
    const cellB = cell();
    ce.bindImport('PA', { scope: cellA, name: 'P' }, cellB);
    ce.bindImport('ma', { scope: cellA, name: 'mk' }, cellB);
    ce.bindImport('P', { scope: cellC }, cellB);
    ce.bindImport('mc', { scope: cellC, name: 'mk' }, cellB);
    const [program] = parseEpsil('[ma().area(), mc().area()]');
    const expr = ce._inScope(cellB, () =>
      ce.box((program as { fn: unknown[] }).fn[1] as never)
    );
    // The scope reads `P` as the protocol of `cellC`: the protocol of
    // `cellA` is written `P#1`.
    expect(expr.json).toEqual([
      'List',
      ['ProtocolMember', "'P#1'", "'area'", ['ma']],
      ['ProtocolMember', "'P'", "'area'", ['mc']],
    ]);
    expect(ce._inScope(cellB, () => expr.evaluate().json)).toEqual([
      'List',
      2,
      3,
    ]);
    // Epsil writes the key as a quoted name, which parses back to it.
    const text = serializeEpsil(expr.json as never);
    expect(text).toBe('[ma().(`P#1`.area)(), mc().(P.area)()]');
    const [reparsed, diagnostics] = parseEpsil(text);
    expect(diagnostics).toEqual([]);
    expect(JSON.stringify(reparsed)).toContain('"P#1"');
  });

  test('a program that imports a type and declares it is a conflict', () => {
    const cellT = cell();
    const sourceT = 'export type Point = tuple<x: real, y: real>';
    runIn(cellT, sourceT);
    const result = runIn(cell(), 'import Point\ntype Point = tuple<a: real>', {
      resolveImport: resolverOf(sourceT, cellT),
    });
    expect(result.value.json).toEqual([
      'Error',
      ['ErrorCode', "'import-conflict'", "'Point'"],
    ]);
  });
});

describe('the option resolveImport', () => {
  const outer: ImportResolver = () => undefined;

  test('is set for the run and put back after it', () => {
    ce.importResolver = outer;
    let during: unknown;
    const resolveImport: ImportResolver = (request) => {
      during = ce.importResolver;
      return resolverOf(CELL_A, cellA)(request);
    };
    const result = runIn(cell(), 'import scale\nscale(1)', { resolveImport });
    expect(result.value.json).toEqual(2);
    expect(during).toBe(resolveImport);
    expect(ce.importResolver).toBe(outer);
  });

  test('is put back after a run that throws', () => {
    ce.importResolver = outer;
    expect(() =>
      runIn(cell(), 'import scale\nscale(1)\n2', {
        resolveImport: resolverOf(CELL_A, cellA),
        onStatement: () => {
          throw new Error('host failure');
        },
      })
    ).toThrow('host failure');
    expect(ce.importResolver).toBe(outer);
  });

  test('without the option, the resolver of the engine is used', () => {
    ce.importResolver = resolverOf(CELL_A, cellA);
    expect(runIn(cell(), 'import scale\nscale(4)').value.json).toEqual(8);
  });

  test('executeEpsilAsync', async () => {
    ce.importResolver = outer;
    const cellB = cell();
    const pending = ce._inScope(cellB, () =>
      executeEpsilAsync(ce, 'import scale\nlet k = 100\n[scale(3), k]', {
        resolveImport: resolverOf(CELL_A, cellA),
      })
    );
    const result = await pending;
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual(['List', 6, 100]);
    expect(ce.importResolver).toBe(outer);
  });

  test('a debug run of executeEpsilAsync keeps the resolver in the context of a paused statement', async () => {
    ce.importResolver = outer;
    const resolveImport = resolverOf(CELL_A, cellA);
    const seen: unknown[] = [];
    const outside: unknown[] = [];
    const result = await ce._inScope(cell(), () =>
      executeEpsilAsync(ce, 'import scale\nlet y = scale(2)\ny + 1', {
        resolveImport,
        debug: {
          beforeStatement: async (at) => {
            await Promise.resolve();
            // During the pause, the engine holds the resolver outside the
            // run; the context of the statement has the run's resolver.
            outside.push(ce.importResolver);
            seen.push(at.inScope(() => ce.importResolver));
          },
        },
      })
    );
    expect(result.value.json).toEqual(5);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((r) => r === resolveImport)).toBe(true);
    expect(outside.every((r) => r === outer)).toBe(true);
    expect(ce.importResolver).toBe(outer);
  });

  test('executeEpsilAsync puts the resolver back after a run that throws', async () => {
    ce.importResolver = outer;
    await expect(
      ce._inScope(cell(), () =>
        executeEpsilAsync(ce, 'import scale\nscale(1)\n2', {
          resolveImport: resolverOf(CELL_A, cellA),
          onStatement: () => {
            throw new Error('host failure');
          },
        })
      )
    ).rejects.toThrow('host failure');
    expect(ce.importResolver).toBe(outer);
  });
});

describe('checkEpsil', () => {
  const SOURCE = 'import scale, threshold as t\nscale(t) + 1';

  test('with a resolver: no diagnostic, and nothing is declared', () => {
    const cellB = cell();
    const result = ce._inScope(cellB, () =>
      checkEpsil(ce, SOURCE, { resolveImport: resolverOf(CELL_A, cellA) })
    );
    expect(result.diagnostics).toEqual([]);
    expect(cellB.bindings.has('scale')).toBe(false);
    expect(cellB.bindings.has('t')).toBe(false);
    expect(ce.importResolver).toBeUndefined();
  });

  test('without a resolver: each import is unresolved, at its item', () => {
    const result = checkEpsil(ce, SOURCE);
    expect(located(SOURCE, result.diagnostics)).toEqual([
      {
        code: 'unresolved-import',
        at: 'scale',
      },
    ]);
  });

  test('an unresolved import with a specifier names it', () => {
    const source = 'from "./shapes.epsil" import area\narea';
    expect(
      located(
        source,
        checkEpsil(ce, source, { resolveImport: () => undefined }).diagnostics
      )
    ).toEqual([
      {
        code: 'unresolved-import',
        at: 'area',
      },
    ]);
  });

  test('a specifier with no resolver is not supported', () => {
    const source = 'from "./shapes.epsil" import area\narea';
    expect(located(source, checkEpsil(ce, source).diagnostics)).toEqual([
      {
        code: 'unsupported-specifier',
        at: '"./shapes.epsil"',
      },
    ]);
  });

  test('the export diagnostics, at their item', () => {
    const source = [
      'export threshold2 as size, k as size',
      'const threshold2 = 1',
      'const k = 2',
      'export nothere',
    ].join('\n');
    expect(
      located(source, checkEpsil(ce, source).diagnostics).map((d) => [
        d.code,
        d.at,
      ])
    ).toEqual([
      ['duplicate-export', 'k as size'],
      ['invalid-export', 'nothere'],
    ]);
  });
});

describe('the static diagnostic read-only-import', () => {
  /** The `read-only-import` diagnostics of `source`, checked with the
   * exports of cell A: the text at the range of each, and the text of its
   * note. */
  function writes(source: string) {
    return withoutUnreadLocals(
      checkEpsil(ce, source, {
        resolveImport: resolverOf(CELL_A, cellA),
      }).diagnostics
    ).map((d) => ({
      code: d.code,
      args: d.args,
      at: source.slice(d.range[0], d.range[1]),
      notes: (d.notes ?? []).map(
        (n) => `${n.message} @ ${source.slice(n.range![0], n.range![1])}`
      ),
    }));
  }

  test.each([
    ['import threshold\nthreshold = 1', 'threshold = 1'],
    ['import threshold\nthreshold := 1', 'threshold := 1'],
    ['import threshold\nthreshold += 1', 'threshold += 1'],
    [
      // With no `scope` effect, the definition is also `scope-not-declared`.
      'import threshold\nfunction f() scope { threshold = 2 }',
      'threshold = 2',
    ],
    ['import threshold\nif true { threshold += 1 }', 'threshold += 1'],
  ])('%j', (source, at) => {
    expect(writes(source)).toEqual([
      {
        code: 'read-only-import',
        args: [source.split('\n')[0].slice(7)],
        at,
        notes: [
          `\`${source.split('\n')[0].slice(7)}\` is imported here @ ${source.split('\n')[0].slice(7)}`,
        ],
      },
    ]);
  });

  test('a renamed import: the note is on the item', () => {
    expect(writes('import threshold as t\nt = 1')).toEqual([
      {
        code: 'read-only-import',
        args: ['t'],
        at: 't = 1',
        notes: ['`t` is imported here @ threshold as t'],
      },
    ]);
  });

  test('a write of a shadowing local is not reported', () => {
    expect(
      writes('import threshold\nfor threshold in 1..2 { threshold = 3 }')
    ).toEqual([]);
    expect(
      writes('import threshold\ndo { let threshold = 1; threshold = 2 }')
    ).toEqual([]);
  });

  test('a write before a local of the same name in a block writes the local', () => {
    // As for a constant: the write is `read-before-declaration` of the
    // local, not a write of the import.
    const source =
      'import threshold\ndo { threshold = 5; let threshold = 2; threshold }';
    expect(writes(source).map((d) => [d.code, d.at])).toEqual([
      ['read-before-declaration', 'threshold'],
    ]);
    // The initializer of the local reads, and writes, the outer name.
    expect(
      writes(
        'import threshold\ndo { let threshold = do { threshold = 3; 1 }; threshold }'
      ).map((d) => [d.code, d.at])
    ).toEqual([['read-only-import', 'threshold = 3']]);
  });

  test('a write in the collection of a for loop writes the import', () => {
    // The collection is read outside the scope of the loop variable.
    expect(
      writes(
        'import threshold\nfor threshold in (do { threshold = 3; [1] }) { threshold }'
      ).map((d) => [d.code, d.at])
    ).toEqual([['read-only-import', 'threshold = 3']]);
  });
});

describe('the static diagnostic import-conflict', () => {
  const SOURCE = [
    'export function scale(x) { 2x }',
    'export const threshold = 5',
    'export type Point = tuple<x: real, y: real>',
    'export protocol Shape { function area(self) -> real }',
    'export function Mean(x) { x }',
  ].join('\n');

  /** The diagnostics of `source`, checked with the exports of `SOURCE`: the
   * text before the range on its line and the text at the range, joined by
   * `|`, and the text of each note. */
  function conflicts(source: string) {
    const exporter = cell();
    runIn(exporter, SOURCE);
    const one = resolverOf(SOURCE, exporter);
    const names = programInterface(SOURCE).exports.map((e) => e.name);
    const { diagnostics } = checkEpsil(ce, source, {
      resolveImport: (request) => (request.all ? { names } : one(request)),
    });
    return diagnostics.map((d) => {
      const lineStart = source.lastIndexOf('\n', d.range[0] - 1) + 1;
      return [
        d.code,
        `${source.slice(lineStart, d.range[0])}|${source.slice(d.range[0], d.range[1])}`,
        ...(d.notes ?? []).map(
          (n) => `${n.message} @ ${source.slice(n.range![0], n.range![1])}`
        ),
      ];
    });
  }

  test.each([
    ['function scale(x) { x }', 'scale', 'function |scale'],
    ['scale(x) = 3x', 'scale', '|scale'],
    ['export function scale(x) { x }', 'scale', 'export function |scale'],
    ['let threshold = 1', 'threshold', 'let |threshold'],
    ['const threshold = 1', 'threshold', 'const |threshold'],
    ['let (a, threshold) = (1, 2)', 'threshold', 'let (a, |threshold'],
    ['type Point = tuple<a: real>', 'Point', 'type |Point'],
    // Library operators have these names too.
    [
      'protocol Shape { function side(self) -> real }',
      'Shape',
      'protocol |Shape',
    ],
    ['function Mean(x) { 1 }', 'Mean', 'function |Mean'],
  ])('%j is reported at the name', (declaration, name, at) => {
    const note = `\`${name}\` is imported here @ `;
    expect(conflicts(`from "m" import ${name}\n${declaration}`)).toEqual([
      ['import-conflict', at, note + name],
    ]);
    expect(conflicts(`from "m" import all\n${declaration}`)).toEqual([
      ['import-conflict', at, `${note}all`],
    ]);
  });

  test('each imported name is reported once, at its first declaration', () => {
    expect(
      conflicts(
        [
          'from "m" import scale, threshold as t',
          'function scale(x) { x }',
          'function scale(x, y) { x + y }',
          'const t = 1',
        ].join('\n')
      )
    ).toEqual([
      [
        'import-conflict',
        'function |scale',
        '`scale` is imported here @ scale',
      ],
      ['import-conflict', 'const |t', '`t` is imported here @ threshold as t'],
    ]);
  });

  test('each name of `import all` that the program declares is reported', () => {
    expect(
      conflicts(
        'from "m" import all\nfunction scale(x) { x }\nconst threshold = 1'
      )
    ).toEqual([
      ['import-conflict', 'function |scale', '`scale` is imported here @ all'],
      [
        'import-conflict',
        'const |threshold',
        '`threshold` is imported here @ all',
      ],
    ]);
  });

  test('a variant of a sum type is reported at the statement', () => {
    expect(
      conflicts('from "m" import scale as A\ntype E = A(r: real) | B')
    ).toEqual([
      [
        'import-conflict',
        '|type E = A(r: real) | B',
        '`A` is imported here @ scale as A',
      ],
    ]);
  });

  test('the wildcard of a pattern is not a declaration', () => {
    expect(
      conflicts('from "m" import missing as _\nlet (_, x) = (1, 2)\nx').map(
        ([code]) => code
      )
    ).toEqual(['unresolved-import']);
  });

  test('a conflict of two imports is reported at the second import', () => {
    expect(conflicts('from "m" import scale, threshold as scale\n1')).toEqual([
      ['import-conflict', 'from "m" import scale, |threshold as scale'],
    ]);
  });

  test('the run reports a function statement of an imported name once', () => {
    const source = 'import scale\nfunction scale(x) { x }';
    const result = runIn(cell(), source, {
      resolveImport: resolverOf(CELL_A, cellA),
    });
    expect(result.diagnostics.map((d) => d.code)).toEqual(['import-conflict']);
    expect(result.value.json).toEqual([
      'Error',
      ['ErrorCode', "'import-conflict'", "'scale'"],
    ]);
  });
});

describe('the editor functions', () => {
  const SOURCE =
    'import scale, threshold as t\nscale(t) + t\nexport t as limit';
  const offsetOf = (text: string, n = 0) => {
    let at = -1;
    for (let i = 0; i <= n; i++) at = SOURCE.indexOf(text, at + 1);
    return at;
  };

  test('hover: an imported name has the type and the documentation of its definition', () => {
    const resolveImport = resolverOf(CELL_A, cellA);
    expect(
      epsilHover(ce, SOURCE, offsetOf('scale', 1) + 1, { resolveImport })
    ).toEqual({
      range: [29, 34],
      name: 'scale',
      kind: 'function',
      detail: '(x: real) -> real',
      description: ['Scales a number by the factor of this cell.'],
    });
    expect(
      epsilHover(ce, SOURCE, offsetOf('t)'), { resolveImport })
    ).toMatchObject({ name: 't', kind: 'variable', detail: 'integer' });
  });

  test('hover with no resolver, or a resolver that throws, does not throw', () => {
    expect(epsilHover(ce, SOURCE, offsetOf('scale', 1) + 1)).toEqual({
      range: [29, 34],
      name: 'scale',
      kind: 'variable',
    });
    expect(
      epsilHover(ce, SOURCE, offsetOf('scale', 1) + 1, {
        resolveImport: () => {
          throw new Error('no notebook');
        },
      })
    ).toMatchObject({ name: 'scale', kind: 'variable' });
  });

  test('definition: the item of the import is the definition site', () => {
    expect(epsilDefinition(ce, SOURCE, offsetOf('scale', 1) + 1)).toEqual({
      name: [7, 12],
      header: [7, 12],
    });
    // A renamed import: the local name, and the whole item.
    expect(epsilDefinition(ce, SOURCE, offsetOf('t)'))).toEqual({
      name: [27, 28],
      header: [14, 28],
    });
  });

  test('occurrences: the prefix form of an export records no second occurrence', () => {
    const source = 'export const k = 2\nk + 1';
    const [ast] = parseEpsil(source);
    expect(
      documentBindings(ast, source).map((g) => [
        g.name,
        g.kind,
        g.occurrences.map((o) => [o.role, o.start, o.end]),
      ])
    ).toEqual([
      [
        'k',
        'variable',
        [
          ['definition', 13, 14],
          ['read', 19, 20],
        ],
      ],
    ]);
  });

  test('occurrences: the export item is an occurrence of the local name', () => {
    const [ast] = parseEpsil(SOURCE);
    const t = documentBindings(ast, SOURCE).find((g) => g.name === 't')!;
    expect(t.kind).toBe('import');
    expect(
      t.occurrences.map((o) => [SOURCE.slice(o.start, o.end), o.role, o.start])
    ).toEqual([
      ['t', 'definition', 27],
      ['t', 'read', 35],
      ['t', 'read', 40],
      ['t', 'read', 49],
    ]);
    // The first name of a pair, and the public name of an export, are not
    // names of the document.
    const names = documentBindings(ast, SOURCE).map((g) => g.name);
    expect(names).not.toContain('threshold');
    expect(names).not.toContain('limit');
  });

  test('completion: the item of an imported function', () => {
    const source = 'import scale\nsc';
    const items = (options?: { resolveImport?: ImportResolver }) =>
      epsilCompletions(ce, source, source.length, options).items.filter(
        (i) => i.label === 'scale'
      );
    expect(items({ resolveImport: resolverOf(CELL_A, cellA) })).toEqual([
      expect.objectContaining({
        kind: 'function',
        detail: '(x: real) -> real',
      }),
    ]);
    expect(items()).toEqual([
      expect.not.objectContaining({ detail: expect.anything() }),
    ]);
  });

  test('signature help: the signature of an imported function', () => {
    const source = 'import scale\nscale(';
    expect(
      epsilSignatureHelp(ce, source, source.length, {
        resolveImport: resolverOf(CELL_A, cellA),
      })
    ).toMatchObject({
      callee: 'scale',
      signatures: [{ label: 'scale(x: real) -> real' }],
      activeParameter: 0,
    });
    expect(epsilSignatureHelp(ce, source, source.length)).toBeNull();
  });
});

describe('messages and explanations', () => {
  const PARSER_CASES: [string, string][] = [
    ['if true { import a }', 'misplaced-import'],
    ['if true { export a }', 'misplaced-export'],
    ['let x = 1\nimport a', 'import-not-first'],
    ['import all', 'import-all-without-from'],
    ['from "a{1}" import b', 'invalid-import-specifier'],
    ['import ()', 'empty-import-list'],
    ['export', 'empty-export-list'],
  ];

  test.each(PARSER_CASES)('%j: %s has a sentence', (source, code) => {
    const diagnostic = parseEpsil(source)[1].find(
      (d) => (Array.isArray(d.message) ? d.message[0] : d.message) === code
    );
    expect(diagnostic).toBeDefined();
    const text = epsilDiagnosticMessage(diagnostic!);
    expect(text.startsWith(code.replaceAll('-', ' '))).toBe(false);
    expect(text).toMatch(/^[A-Z`]/);
  });

  test('each code has an explanation', () => {
    for (const code of [
      ...PARSER_CASES.map(([, code]) => code),
      'read-only-import',
      'unresolved-import',
      'import-conflict',
      'unsupported-specifier',
      'unsupported-import-all',
      'invalid-export',
      'duplicate-export',
    ])
      expect(ERROR_EXPLANATIONS[code]).toBeDefined();
  });

  test('a write of an import at run time is reported with a sentence', () => {
    // The static check reports the assignment in the body of `f`; the run
    // reports the call that made it.
    const source =
      'import threshold\nfunction f() scope { threshold = 2 }\nf()\n1';
    const result = runIn(cell(), source, {
      resolveImport: resolverOf(CELL_A, cellA),
    });
    expect(result.value.json).toEqual(1);
    expect(located(source, result.diagnostics)).toEqual([
      expect.objectContaining({
        code: 'read-only-import',
        at: 'threshold = 2',
      }),
      {
        code: 'runtime-error',
        at: 'f()',
      },
    ]);
    // A sentence that names the import, not the code in words.
    const text = epsilDiagnosticMessage(result.diagnostics[1]);
    expect(text).toContain('`threshold` is imported');
    expect(text).not.toContain('read only import');
  });
});
