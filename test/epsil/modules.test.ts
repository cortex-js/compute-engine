/**
 * The loader of Epsil file modules (`src/epsil/modules.ts`,
 * `docs/plans/2026-12-10-ce2178-1-epsil-file-modules.md`), with a host
 * that serves files from memory.
 */
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { checkSource } from '../../src/cli/check';
import { nodeModuleHost } from '../../src/cli/module-host';
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import {
  epsilCompletions,
  epsilHover,
  epsilInlayHints,
  epsilSignatureHelp,
} from '../../src/epsil';
import { epsilDiagnosticMessage } from '../../src/epsil/diagnostic-message';
import type { MathJsonExpression } from '../../src/math-json/types';
import type { Expression } from '../../src/compute-engine/global-types';
import {
  typeValueBindings,
  typeValueReadsHere,
} from '../../src/compute-engine/library/type-value-utils';
import { typeTextBindingsKey } from '../../src/compute-engine/boxed-expression/type-value-bindings';
import { isSameValue } from '../../src/compute-engine/boxed-expression/same-value';
import { recordKey } from '../../src/compute-engine/scoped-registry';
import {
  createEpsilModuleChecker,
  createEpsilModuleSession,
  type EpsilModuleHost,
  type EpsilModuleResolution,
} from '../../src/epsil/modules';

/** A host that serves `files` (absolute paths), with the file profile:
 * `./` or `../`, `.epsil`, relative to the referrer. `reads` counts the
 * reads of each file. */
function memoryHost(files: Record<string, string>) {
  const reads = new Map<string, number>();
  const host: EpsilModuleHost = {
    resolve(specifier, referrer): EpsilModuleResolution {
      if (
        !(specifier.startsWith('./') || specifier.startsWith('../')) ||
        !specifier.endsWith('.epsil')
      )
        return { error: 'unsupported-specifier' };
      if (referrer === undefined) return { error: 'missing-import-base' };
      return {
        id: posix.normalize(posix.join(posix.dirname(referrer), specifier)),
      };
    },
    read(id) {
      reads.set(id, (reads.get(id) ?? 0) + 1);
      return files[id];
    },
  };
  return { host, reads };
}

let ce: ComputeEngine;

beforeEach(() => {
  ce = new ComputeEngine();
});

/** Prepare and run `main` (at `/main.epsil`) with the modules `files`: the
 * diagnostics of the preparation as text, and the value of the run when the
 * preparation has none. */
function runProgram(
  files: Record<string, string>,
  main: string,
  session = createEpsilModuleSession(ce, memoryHost(files).host)
) {
  const url = '/main.epsil';
  const prep = session.prepare(main, { url });
  const problems = prep.diagnostics.map((d) => ({
    code: Array.isArray(d.message) ? d.message[0] : d.message,
    text: epsilDiagnosticMessage(d),
    range: d.range,
    notes: (d.notes ?? []).map((n) => n.message),
  }));
  if (problems.length > 0) return { problems, value: undefined };
  const result = executeEpsil(ce, main, {
    url,
    resolveImport: prep.resolveImport,
  });
  return {
    problems,
    value: result.value.toString(),
    diagnostics: result.diagnostics.map((d) => epsilDiagnosticMessage(d)),
  };
}

const GEOMETRY = `const tau = 2 * pi
export function circleArea(r) { pi * r^2 }
export function circumference(r) { tau * r }
export const unitArea = circleArea(1)`;

describe('importing from a file', () => {
  test('a named import, with an alias, runs in the scope of its module', () => {
    const { problems, value } = runProgram(
      { '/geometry.epsil': GEOMETRY },
      `from "./geometry.epsil" import circleArea as area, circumference, unitArea
const tau = 99
[area(3), circumference(1), unitArea]`
    );
    expect(problems).toEqual([]);
    // `circumference` reads the private `tau` of its module, not the
    // program's `tau`.
    expect(value).toBe('[9pi,2pi,pi]');
  });

  test('a free name of a module is not the name of the importer', () => {
    const { value } = runProgram(
      { '/poly.epsil': 'export const p = x + 1' },
      `from "./poly.epsil" import p
let x = 10
p`
    );
    expect(value).toBe('x + 1');
  });

  test('a module imports a module by a path relative to its own file', () => {
    const { problems, value } = runProgram(
      {
        '/lib/a.epsil': `from "../shared/b.epsil" import two
export const four = 2 * two`,
        '/shared/b.epsil': 'export const two = 2',
      },
      `from "./lib/a.epsil" import four
four`
    );
    expect(problems).toEqual([]);
    expect(value).toBe('4');
  });

  test('a module re-exports an imported name, under another name', () => {
    const { value } = runProgram(
      {
        '/a.epsil': `from "./b.epsil" import two
export two as deux`,
        '/b.epsil': 'export const two = 2',
      },
      `from "./a.epsil" import deux
deux + 1`
    );
    expect(value).toBe('3');
  });

  // CE-3736: the symbol that a derivative makes in a call of a function of a
  // module is the free symbol of the module, not one of the program.
  test('a derivative in a module cancels with a free symbol of the module', () => {
    const files = {
      '/sym.epsil': `export function f() { cos(q) - D(sin(q), q) }
export function g() { D(q^2, q) - 2q }
`,
    };
    const { problems, value } = runProgram(
      files,
      `from "./sym.epsil" import f, g
function f2() { cos(q) - D(sin(q), q) }
function g2() { D(q^2, q) - 2q }
[f(), f2(), g(), g2()]
`
    );
    expect(problems).toEqual([]);
    expect(value).toBe('[0,0,0,0]');
  });

  test('a result of a module keeps the free symbol of the module', () => {
    // The `q` of the program has a value: the result does not read it.
    const { value } = runProgram(
      {
        '/sym.epsil': `export function d(a) { D(a * q^2, q) }
export function p(a) { 2a * q }
export function h() { integrate(2q, q) - q^2 }
export function k() { expand((q + 1)^2) - (q^2 + 2q + 1) }
export function m() { D(q^2, q) == 2q }`,
      },
      `from "./sym.epsil" import d, p, h, k, m
let q = 3
[d(5) - p(5), h(), k(), m(), d(5)]`
    );
    expect(value).toBe('[0,0,0,True,10q]');
  });

  test('the derivatives of two modules have two symbols', () => {
    const { value } = runProgram(
      {
        '/b.epsil': 'export function db() { D(q^2, q) }',
        '/a.epsil': `from "./b.epsil" import db
export function da() { db() - D(q^2, q) }
export function own() { D(q^2, q) - 2q }`,
      },
      `from "./a.epsil" import da, own
[da(), own() + q]`
    );
    expect(value).toBe('[-2q + 2q,q]');
  });

  test('`import all` binds each exported name, and no private name', () => {
    const { problems, value } = runProgram(
      {
        '/g.epsil': `const hidden = 5
const a = 1
export a as one
export const two = 2`,
      },
      `from "./g.epsil" import all
let hidden = 0
[one, two, hidden]`
    );
    expect(problems).toEqual([]);
    expect(value).toBe('[1,2,0]');
  });

  test('a name of `import all` hides the library function (CE-3914)', () => {
    const files = {
      '/w1/lib.epsil':
        'export function haversine(a: real, b: real) -> real { a + b }\n',
    };
    const main = `from "./w1/lib.epsil" import all
haversine(1, 2)
`;
    expect(runProgram(files, main)).toEqual({
      problems: [],
      value: '3',
      diagnostics: [],
    });
    const { resolveImport } = createEpsilModuleChecker(
      ce,
      memoryHost(files).host
    ).check(main, { url: '/main.epsil' });
    expect(checkEpsil(ce, main, { resolveImport }).diagnostics).toEqual([]);
  });

  // The library `Solve`, `Sum` and `Limit` bind a variable of the call, and
  // `solve(x)` after a pipe has a lint: an imported function has neither.
  test.each([
    ['let x = 3\nsolve(x + 1, x)', '[4,3]'],
    ['let k = 3\nsum(k^2, k)', '27'],
    ['let h = 3\nlimit(h + 1, 1)', '5'],
    ['let x = 2\nx + 1 |> solve(x)', '[2,3]'],
    ['let x = 2\nisSame(x, 3)', '7'],
    ['quantity(2, 3)', '6'],
    ['map(haversine, [1, 2], [3, 4])', '[4,6]'],
    ['do { let mean = mean([1]); mean }', '42'],
    ['function f(y) { haversine(y, 1) }\nf(4)', '5'],
    ['[haversine(1, 2), Haversine(0)]', '[3,0]'],
    ['[Sin(1), sin(0)]', '[99,0]'],
  ])('`import all` reads %j as a named import does', (program, expected) => {
    const files = {
      '/m.epsil': `export function haversine(a: real, b: real) -> real { a + b }
export function solve(a, b) { [a, b] }
export function sum(a, b) { a * b }
export function limit(a, b) { a + b }
export function isSame(a, b) { 7 }
export function quantity(a, b) { a * b }
export function mean(xs) { 42 }
export function Sin(x) { 99 }`,
    };
    const names = 'haversine, solve, sum, limit, isSame, quantity, mean, Sin';
    for (const items of ['all', names]) {
      ce = new ComputeEngine();
      expect(
        runProgram(files, `from "./m.epsil" import ${items}\n${program}`)
      ).toEqual({ problems: [], value: expected, diagnostics: [] });
    }
  });

  test.each([
    ['k = 9', ['k = 9']],
    ['k += 1\nk', ['k += 1']],
    ['max = 3', ['max = 3']],
    ['function f() scope { k = 2 }\nf()', ['k = 2']],
    ['function area(x) { x }\narea(1)', ['area'], 'import-conflict'],
    ['do { let k = 1; k = 2; k }', []],
    ['function f(k) { k = 2; k }\nf(1)', []],
    ['k + max(1, 2)', []],
  ])(
    'the check of a write %j after `import all`',
    (program, expected, code = 'read-only-import') => {
      const { host } = memoryHost({
        '/m.epsil': `export const k = 3
export function max(a, b) { a + b }
export function area(x) { 2 * x }`,
      });
      for (const items of ['all', 'k, max, area']) {
        ce = new ComputeEngine();
        const source = `from "./m.epsil" import ${items}\n${program}`;
        const { resolveImport } = createEpsilModuleChecker(ce, host).check(
          source,
          { url: '/main.epsil' }
        );
        const { diagnostics } = checkEpsil(ce, source, { resolveImport });
        expect(
          diagnostics
            .filter((d) => d.severity === 'error')
            .map((d) => [d.code, source.slice(d.range[0], d.range[1])])
        ).toEqual(expected.map((text) => [code, text]));
        for (const { notes } of diagnostics.filter(
          (d) => d.severity === 'error'
        ))
          expect(items).toContain(
            source.slice(...notes![0].range!.slice(0, 2))
          );
      }
    }
  );

  test('`import all` and a declaration of an exported name conflict', () => {
    const { value } = runProgram(
      { '/g.epsil': 'export const two = 2' },
      `from "./g.epsil" import all
const two = 3
two`
    );
    expect(value).toContain('import-conflict');
  });

  test('a declaration of an imported function is a conflict, at the declaration (CE-3744)', () => {
    const files = {
      '/vec.epsil': 'export function angle(a, b, c) { a + b + c }',
    };
    for (const declaration of [
      'function angle(a, b, c) { 0 }',
      'const angle = 1',
    ]) {
      const main = `from "./vec.epsil" import angle\n${declaration}\n`;
      const { resolveImport } = createEpsilModuleSession(
        ce,
        memoryHost(files).host
      ).prepare(main, { url: '/main.epsil' });
      const { value, diagnostics } = executeEpsil(ce, main, {
        url: '/main.epsil',
        resolveImport,
      });
      expect(value.toString()).toBe(
        'Error(ErrorCode("import-conflict", "angle"))'
      );
      const at = main.lastIndexOf('angle');
      expect(diagnostics.map((d) => [d.code, d.range])).toEqual([
        ['import-conflict', [at, at + 'angle'.length, at]],
      ]);
    }
  });

  test('the names that the host supplies go to its resolver', () => {
    const files = { '/g.epsil': 'export const two = 2' };
    const session = createEpsilModuleSession(ce, memoryHost(files).host);
    const owner = ce.createScope({});
    ce.pushScope(owner);
    executeEpsil(ce, 'const gain = 10', {});
    ce.popScope();
    const main = `import gain
from "./g.epsil" import two
gain * two`;
    const prep = session.prepare(main, {
      url: '/main.epsil',
      resolveImport: ({ name }) =>
        name === 'gain' ? { scope: owner } : undefined,
    });
    expect(prep.diagnostics).toEqual([]);
    expect(
      executeEpsil(ce, main, { resolveImport: prep.resolveImport }).value.json
    ).toBe(20);
  });
});

describe('one instance of a module per session', () => {
  test('a module that two modules import is read and run once', () => {
    const { host, reads } = memoryHost({
      '/a.epsil': `from "./shared.epsil" import k
export const a = k + 1`,
      '/sub/b.epsil': `from "../shared.epsil" import k
export const b = k + 2`,
      '/shared.epsil': 'export const k = 10',
    });
    const session = createEpsilModuleSession(ce, host);
    const { value } = runProgram(
      {},
      `from "./a.epsil" import a
from "./sub/b.epsil" import b
from "./shared.epsil" import k
[a, b, k]`,
      session
    );
    expect(value).toBe('[11,12,10]');
    expect(reads.get('/shared.epsil')).toBe(1);
    // Two spellings of one file give the same scope.
    const prep = session.prepare(
      'from "./shared.epsil" import k\nfrom "./sub/../shared.epsil" import k as k2',
      { url: '/main.epsil' }
    );
    const first = prep.resolveImport({
      specifier: './shared.epsil',
      name: 'k',
    });
    const second = prep.resolveImport({
      specifier: './sub/../shared.epsil',
      name: 'k',
    });
    expect(first && 'scope' in first && first.scope).toBe(
      second && 'scope' in second && second.scope
    );
  });

  test('a second program of the session reuses the modules', () => {
    const { host, reads } = memoryHost({ '/g.epsil': GEOMETRY });
    const session = createEpsilModuleSession(ce, host);
    runProgram({}, 'from "./g.epsil" import unitArea\nunitArea', session);
    const { value } = runProgram(
      {},
      'from "./g.epsil" import circleArea\ncircleArea(2)',
      session
    );
    expect(value).toBe('4pi');
    expect(reads.get('/g.epsil')).toBe(1);
  });

  test('a failed module stays failed, and is not read or run again', () => {
    const { host, reads } = memoryHost({
      '/bad.epsil': 'export const k = 1\nprint("loaded")\n2',
    });
    const session = createEpsilModuleSession(ce, host);
    const first = runProgram({}, 'from "./bad.epsil" import k\nk', session);
    const second = runProgram({}, 'from "./bad.epsil" import k\nk', session);
    expect(first.problems.map((p) => p.code)).toEqual(['module-failed']);
    expect(second.problems).toEqual(first.problems);
    expect(reads.get('/bad.epsil')).toBe(1);
  });
});

describe('checks before any module runs', () => {
  test('a name that the module does not export', () => {
    const { problems } = runProgram(
      { '/g.epsil': GEOMETRY },
      'from "./g.epsil" import tau\ntau'
    );
    expect(problems).toEqual([
      {
        code: 'import-not-exported',
        text: '`./g.epsil` does not export `tau`. A module exports a name with `export`',
        range: [24, 27],
        notes: [],
      },
    ]);
  });

  test('a link failure stops the preparation before any module runs', () => {
    // `run.epsil` would fail when it runs (`print` is denied), so its
    // failure would be `module-failed`: the check reports only the name
    // that `g.epsil` does not export.
    const { problems } = runProgram(
      {
        '/run.epsil': 'print("x")\nexport const k = 1',
        '/g.epsil': 'export const two = 2',
      },
      'from "./run.epsil" import k\nfrom "./g.epsil" import three\nk'
    );
    expect(problems.map((p) => p.code)).toEqual(['import-not-exported']);
  });

  test('a cycle', () => {
    const { problems } = runProgram(
      {
        '/a.epsil': 'from "./b.epsil" import b\nexport const a = 1',
        '/b.epsil': 'from "./a.epsil" import a\nexport const b = 2',
      },
      'from "./a.epsil" import a\na'
    );
    expect(problems.map((p) => [p.code, p.text])).toEqual([
      [
        'import-cycle',
        'These modules import each other: /a.epsil → /b.epsil → /a.epsil. Move what they share to a module that none of them imports',
      ],
    ]);
  });

  test('a module that imports itself', () => {
    const { problems } = runProgram(
      { '/a.epsil': 'from "./a.epsil" import a\nexport const a = 1' },
      'from "./a.epsil" import a\na'
    );
    expect(problems.map((p) => p.code)).toEqual(['import-cycle']);
  });

  test('a file that does not exist', () => {
    const { problems } = runProgram({}, 'from "./nope.epsil" import a\na');
    expect(problems.map((p) => [p.code, p.text])).toEqual([
      ['module-not-found', 'There is no file `/nope.epsil`'],
    ]);
  });

  test('a specifier that the host refuses, and a program with no location', () => {
    const files = { '/g.epsil': 'export const two = 2' };
    expect(
      runProgram(files, 'from "g" import two\ntwo').problems.map((p) => p.code)
    ).toEqual(['unsupported-specifier']);
    const session = createEpsilModuleSession(ce, memoryHost(files).host);
    const prep = session.prepare('from "./g.epsil" import two\ntwo');
    expect(prep.diagnostics.map((d) => d.message)).toEqual([
      ['missing-import-base', './g.epsil'],
    ]);
  });

  test('a module imported as a whole is a namespace', () => {
    const { problems, value } = runProgram(
      { '/g.epsil': 'export const two = 2' },
      'import "./g.epsil" as g\ng::two'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('2');
  });

  test('a module that does not parse', () => {
    const { problems } = runProgram(
      { '/g.epsil': 'export const two = (2' },
      'from "./g.epsil" import two\ntwo'
    );
    expect(problems.map((p) => p.code)).toEqual(['module-failed']);
    expect(problems[0].notes).toEqual(['in `/g.epsil`, line 1, column 20']);
  });

  test('the notes follow the chain of modules', () => {
    const { problems } = runProgram(
      {
        '/a.epsil': 'from "./b.epsil" import missing\nexport const a = 1',
        '/b.epsil': 'export const b = 2',
      },
      'from "./a.epsil" import a\na'
    );
    expect(problems).toEqual([
      {
        code: 'import-not-exported',
        text: '`./b.epsil` does not export `missing`. A module exports a name with `export`',
        range: [24, 25],
        notes: ['in `/a.epsil`, line 1, column 25'],
      },
    ]);
  });
});

describe('a problem of a module is reported once (CE-3746)', () => {
  const ARM = `let table = [[0, 1], [2, 3]]
export function rows() { table }
export function cols() { 2 }
`;

  /** The code and the imported text of each problem, from a run and from the
   * check of an editor, which must agree, and the text of each item that a
   * problem prevents. */
  function problemsOf(files: Record<string, string>, main: string) {
    const url = '/main.epsil';
    const { host } = memoryHost(files);
    const [run, check] = [
      createEpsilModuleSession(ce, host).prepare(main, { url }),
      createEpsilModuleChecker(ce, host).check(main, { url }),
    ].map(({ diagnostics, failedImports }) => ({
      problems: diagnostics.map((d) => [
        d.message[0],
        main.slice(d.range[0], d.range[1]),
      ]),
      failed: failedImports.map(([start, end]) => main.slice(start, end)),
    }));
    expect(check).toEqual(run);
    return run;
  }

  test('two names of one module', () => {
    expect(
      problemsOf(
        { '/arm.epsil': ARM },
        'from "./arm.epsil" import rows, cols\nrows()\n'
      )
    ).toEqual({
      problems: [['module-mutable-state', 'rows']],
      failed: ['rows', 'cols'],
    });
  });

  test('two statements, and a namespace', () => {
    expect(
      problemsOf(
        { '/arm.epsil': ARM },
        'from "./arm.epsil" import rows\nfrom "./arm.epsil" import all\nimport "./arm.epsil" as arm\n1'
      )
    ).toEqual({
      problems: [['module-mutable-state', 'rows']],
      failed: ['rows', 'all', '"./arm.epsil" as arm'],
    });
  });

  test('two modules that import the module with the problem', () => {
    expect(
      problemsOf(
        {
          '/arm.epsil': ARM,
          '/a.epsil': 'from "./arm.epsil" import rows\nexport const a = 1',
          '/b.epsil': 'from "./arm.epsil" import cols\nexport const b = 1',
        },
        'from "./a.epsil" import a\nfrom "./b.epsil" import b\na + b'
      )
    ).toEqual({
      problems: [['module-mutable-state', 'a']],
      failed: ['a', 'b'],
    });
  });

  // The problem of these modules has no place in a source: its notes hold only
  // the way that leads to it.
  test.each([
    ['a `#error` pragma', { '/bad.epsil': '#error "no"' }, 'module-failed'],
    ['no source', {}, 'module-not-found'],
  ])(
    'a module with %s, imported by two modules and directly',
    (_, bad: Record<string, string>, code) => {
      const files = {
        ...bad,
        '/a.epsil': 'from "./bad.epsil" import x\nexport const a = 1',
        '/b.epsil': 'from "./bad.epsil" import y\nexport const b = 1',
      };
      const imports = [
        'from "./a.epsil" import a',
        'from "./b.epsil" import b',
        'from "./bad.epsil" import x',
      ];
      expect(problemsOf(files, imports.join('\n'))).toEqual({
        problems: [[code, 'a']],
        failed: ['a', 'b', 'x'],
      });
      expect(problemsOf(files, imports.reverse().join('\n'))).toEqual({
        problems: [[code, 'x']],
        failed: ['x', 'b', 'a'],
      });
    }
  );

  test('the modules of a cycle, each imported by the program', () => {
    expect(
      problemsOf(
        {
          '/a.epsil': 'from "./b.epsil" import b\nexport const a = 1',
          '/b.epsil': 'from "./a.epsil" import a\nexport const b = 1',
        },
        'from "./a.epsil" import a\nfrom "./b.epsil" import b'
      )
    ).toEqual({ problems: [['import-cycle', 'a']], failed: ['a', 'b'] });
  });

  test('a second preparation of the session, and prepareAsync()', async () => {
    const main = 'from "./arm.epsil" import rows, cols\nrows()\n';
    const { host } = memoryHost({ '/arm.epsil': ARM });
    const session = createEpsilModuleSession(ce, host);
    const url = '/main.epsil';
    const first = session.prepare(main, { url });
    expect(first.diagnostics).toHaveLength(1);
    expect(session.prepare(main, { url }).diagnostics).toEqual(
      first.diagnostics
    );
    expect((await session.prepareAsync(main, { url })).diagnostics).toEqual(
      first.diagnostics
    );
  });

  test('two names of a file that does not exist', () => {
    expect(problemsOf({}, 'from "./nope.epsil" import a, b\na')).toEqual({
      problems: [['module-not-found', 'a']],
      failed: ['a', 'b'],
    });
  });

  test('two names of a module that fails when it runs', () => {
    const { problems } = runProgram(
      { '/g.epsil': 'export const a = 1\nexport const b = "a" + 1' },
      'from "./g.epsil" import a, b\na'
    );
    expect(problems.map((p) => [p.code, p.range])).toEqual([
      ['module-failed', [24, 25]],
    ]);
  });

  test('two problems are two errors', () => {
    expect(
      problemsOf(
        { '/arm.epsil': ARM, '/leg.epsil': ARM },
        'from "./arm.epsil" import rows\nfrom "./leg.epsil" import cols\n1'
      ).problems
    ).toEqual([
      ['module-mutable-state', 'rows'],
      ['module-mutable-state', 'cols'],
    ]);
    // A host that returns one object for every specifier that it refuses.
    const refused = { error: 'module-not-found' } as const;
    const main = 'from "./x.epsil" import a, b\nfrom "./y.epsil" import c\n1';
    expect(
      createEpsilModuleSession(ce, {
        resolve: () => refused,
        read: () => undefined,
      })
        .prepare(main)
        .diagnostics.map((d) => d.message)
    ).toEqual([
      ['module-not-found', './x.epsil'],
      ['module-not-found', './y.epsil'],
    ]);
    // Each item that requests a name that is not exported must change.
    expect(
      problemsOf(
        { '/g.epsil': 'export const a = 1' },
        'from "./g.epsil" import x, y, x as z\n1'
      ).problems
    ).toEqual([
      ['import-not-exported', 'x'],
      ['import-not-exported', 'y'],
      ['import-not-exported', 'x as z'],
    ]);
  });
});

describe('the restrictions of a module', () => {
  test('M1: a variable at the top level is refused', () => {
    const { problems } = runProgram(
      { '/c.epsil': 'let n = 0\nexport function next() { n }' },
      'from "./c.epsil" import next\nnext()'
    );
    expect(problems.map((p) => [p.code, p.text, p.notes])).toEqual([
      [
        'module-mutable-state',
        '`n` of the module `/c.epsil` keeps a value that can change, or a function that is not written as a function literal at the top level: a variable, an array, an object, a closure, a list of functions, a lazy collection such as `map(…)`. A module keeps only constants, functions, and lists of values',
        ['in `/c.epsil`, line 1, column 1'],
      ],
    ]);
  });

  test('M1: a variable of a `do` block is allowed', () => {
    const { value } = runProgram(
      {
        '/s.epsil': `export const total = do {
  let s = 0
  for k in 1..4 { s = s + k }
  s
}`,
      },
      'from "./s.epsil" import total\ntotal'
    );
    expect(value).toBe('10');
  });

  test('a module declares a private type, a protocol and a conformance', () => {
    const { problems, value } = runProgram(
      {
        '/shapes.epsil': [
          'protocol Shape { function area(self: Self) -> real }',
          'type Square = tuple<side: real>',
          'type Square is Shape { function area(self: Square) -> real { self.side^2 } }',
          'export function unitArea() -> real { area(Square(3)) }',
        ].join('\n'),
      },
      'from "./shapes.epsil" import unitArea\nunitArea()'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('9');
  });

  test('the types of a module are its own', () => {
    // Two modules declare `Point`; the program declares a third.
    const { problems, value } = runProgram(
      {
        '/a.epsil':
          'type Point = tuple<x: real>\nexport function a() -> real { Point(1).x }',
        '/b.epsil':
          'type Point = tuple<x: real, y: real>\nexport function b() -> real { Point(2, 3).y }',
      },
      'from "./a.epsil" import a\nfrom "./b.epsil" import b\ntype Point = tuple<z: real>\n[a(), b(), Point(4).z]'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('[1,3,4]');
  });

  test('a module that fails takes back its declarations', () => {
    const files = {
      '/bad.epsil':
        'type Gone = tuple<x: real>\nprotocol GoneP { function g(self: Self) -> real }\nconst k = "a" + 1\nexport k',
    };
    const { problems } = runProgram(files, 'from "./bad.epsil" import k\nk');
    expect(problems.map((p) => p.code)).toEqual(['module-failed']);
    expect(ce._typeRegistry['Gone']).toBeUndefined();
    expect(ce._protocolRegistry['GoneP']).toBeUndefined();
  });

  test('M4: the console and an unseeded random number are denied', () => {
    for (const statement of ['print("loaded")', 'const r = random()']) {
      const { problems } = runProgram(
        { '/e.epsil': `${statement}\nexport const k = 1` },
        'from "./e.epsil" import k\nk'
      );
      expect(problems.map((p) => p.code)).toEqual(['module-failed']);
      expect(problems[0].text).toMatch(/capability denied/i);
    }
  });

  test('M4: the denial ends with the module', () => {
    const { value, diagnostics } = runProgram(
      { '/g.epsil': 'export const two = 2' },
      'from "./g.epsil" import two\nprint(two)\ntwo'
    );
    expect(value).toBe('2');
    expect(diagnostics).toEqual([]);
  });

  test('M6: a statement whose value is an error fails the module', () => {
    const { problems } = runProgram(
      { '/e.epsil': 'export const k = 1\nconst bad = "a" + 1' },
      'from "./e.epsil" import k\nk'
    );
    expect(problems.map((p) => p.code)).toEqual(['module-failed']);
  });

  describe('M6: the error of the static check of the module (CE-4106)', () => {
    /** The text and the notes of the problem of `/m.epsil`, in a run and in
     * the check of an editor. */
    const problemsOfModule = (source: string) => {
      const main = 'from "./m.epsil" import z';
      const files = { '/m.epsil': source };
      const checker = createEpsilModuleChecker(ce, memoryHost(files).host);
      return {
        run: runProgram(files, main).problems.map((p) => [p.text, p.notes]),
        check: checker
          .check(main, { url: '/main.epsil' })
          .diagnostics.map((d) => [
            epsilDiagnosticMessage(d),
            d.notes!.map((n) => n.message),
          ]),
      };
    };
    const WRITE =
      'The module `/m.epsil` cannot be loaded: cannot assign a value to the constant `k`';

    test('the witness: the error names the write, and its place', () => {
      const { run } = problemsOfModule(
        'const k = [1, 2]\nfunction w() { k[1] = 5; 1.0 }\nexport const z = 1\n'
      );
      expect(run).toEqual([[WRITE, ['in `/m.epsil`, line 2, column 16']]]);
    });

    test.each([
      [
        'a write in a local function',
        'const k = [1, 2]\nfunction o() { function w() { k[1] = 5; 1.0 }; w() }\nexport const z = o()',
        WRITE,
        'line 2, column 31',
      ],
      [
        'a write in a function that no statement refuses',
        'const k = 1\nfunction w() scope { k = 2 }\nexport const z = 1',
        WRITE,
        'line 2, column 22',
      ],
      [
        'an error of the check before the statement that fails first',
        'const a = ln("a")\nconst k = 1\nfunction w() { k = 3; 1.0 }\nexport const z = 1',
        'The module `/m.epsil` cannot be loaded: expected `number`, got `string` at `a`',
        'line 1, column 14',
      ],
      [
        'a write in a function after the statement that fails first',
        'const k = 1\nconst a = ln("a")\nfunction w() scope { k = 2 }\nexport const z = 1',
        WRITE,
        'line 3, column 22',
      ],
    ])('the run gives the error of the check: %s', (_, source, text, place) => {
      const expected = [[text, [`in \`/m.epsil\`, ${place}`]]];
      expect(problemsOfModule(source)).toEqual({
        run: expected,
        check: expected,
      });
    });

    test('an error of the run before an error of the check comes first', () => {
      const { run } = problemsOfModule(
        'const a = RuntimeError("boom")\nconst k = 1\nk = 2\nexport const z = 1'
      );
      expect(run).toEqual([
        [
          'The module `/m.epsil` cannot be loaded: boom',
          ['in `/m.epsil`, line 1, column 1'],
        ],
      ]);
    });
  });

  test('M1: a typed constant is allowed', () => {
    const { problems, value } = runProgram(
      { '/c.epsil': 'export const k: real = 2' },
      'from "./c.epsil" import k\nk'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('2');
  });

  test('a call of a function named as a member of `Object` is allowed', () => {
    const { problems, value } = runProgram(
      {
        '/o.epsil':
          'function toString(x) { x }\ntoString(1)\nexport const k = toString(2)',
      },
      'from "./o.epsil" import k\nk'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('2');
  });

  test('M5: an array is refused', () => {
    const { problems } = runProgram(
      { '/a.epsil': 'export const t = arrayFrom([1, 2])' },
      'from "./a.epsil" import t\nt'
    );
    expect(problems.map((p) => [p.code, p.notes])).toEqual([
      ['module-mutable-state', ['in `/a.epsil`, line 1, column 1']],
    ]);
    expect(problems[0].text).toContain('`t`');
  });

  test('M5: an array in a list is refused', () => {
    const { problems } = runProgram(
      { '/a.epsil': 'export const t = [1, arrayFrom([1, 2])]' },
      'from "./a.epsil" import t\nt'
    );
    expect(problems.map((p) => p.code)).toEqual(['module-mutable-state']);
  });

  test('M5: a closure made by a call is refused', () => {
    const { problems } = runProgram(
      {
        '/c.epsil': `function makeCounter() { let n = 0; function next() { n = n + 1; n }; next }
export const counter = makeCounter()`,
      },
      'from "./c.epsil" import counter\ncounter()'
    );
    expect(problems.map((p) => [p.code, p.notes])).toEqual([
      ['module-mutable-state', ['in `/c.epsil`, line 2, column 1']],
    ]);
  });

  test('M5: a function defined at the top level is allowed', () => {
    const { problems, value } = runProgram(
      {
        '/c.epsil': `export function makeCounter() { let n = 0; function next() { n = n + 1; n }; next }
export const area = (r) => pi * r^2
export const table = [1, 2, 3]`,
      },
      `from "./c.epsil" import makeCounter, area, table
const c = makeCounter()
[c(), c(), area(1), table]`
    );
    expect(problems).toEqual([]);
    expect(value).toBe('[1,2,pi,[1,2,3]]');
  });

  // The simple rule refuses every function value that is not written as a
  // function literal at the top level: each case below either keeps state
  // that changes or would need an analysis of what the function keeps.
  test.each([
    [
      'a list of functions',
      'export const area = (r) => pi * r^2\nexport const fs = [area, (x) => 2 * x]',
    ],
    [
      'a partial application that holds an array',
      'function bump(a, x) { a[1] = a[1] + x; a[1] }\nexport const p = bump(arrayFrom([0]))',
    ],
    [
      'a partial application that holds a closure',
      'function makeCounter() { let n = 0; function next() { n = n + 1; n }; next }\nfunction call(f, x) { f() }\nexport const p = call(makeCounter())',
    ],
    [
      'a lazy collection that calls a closure',
      'export const xs = do { let n = 0; const step = (x) => do { n = n + 1; n }; map(step, 1..oo) }',
    ],
    [
      'a function made in a block',
      'export const f = do { const k = 3; (x) => k * x }',
    ],
  ])('M5: %s is refused', (_, module) => {
    const { problems } = runProgram(
      { '/m.epsil': module },
      'from "./m.epsil" import all\n1'
    );
    expect(problems.map((p) => p.code)).toEqual(['module-mutable-state']);
  });

  test('M5: a table built as a list passes, and a finite map does not', () => {
    const { problems, value } = runProgram(
      {
        '/t.epsil': `function f(k) { k^2 }
export const squares = [k^2 for k in 1..5]
export const spread = [...map(f, 1..3)]`,
      },
      'from "./t.epsil" import squares, spread\n[squares, spread]'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('[[1,4,9,16,25],[1,4,9]]');
    expect(
      runProgram(
        { '/m.epsil': 'export const sq = map((k) => k^2, 1..5)' },
        'from "./m.epsil" import sq\n1'
      ).problems.map((p) => p.code)
    ).toEqual(['module-mutable-state']);
  });

  test('M5: a function of another module is exported by name', () => {
    const { problems, value } = runProgram(
      {
        '/a.epsil': 'export const double = (x) => 2 * x',
        '/b.epsil': `from "./a.epsil" import double
export double as twice`,
      },
      'from "./b.epsil" import twice\ntwice(4)'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('8');
  });

  test('M6: the run stops at the first statement whose value is an error', () => {
    // The second statement has a static error too: the failure is the
    // first statement that ran, not the first diagnostic of the run.
    const scope = ce.context.lexicalScope;
    const { problems } = runProgram(
      {
        '/e.epsil': 'print("x")\nconst bad = "a" + 1\nexport const k = 1',
      },
      'from "./e.epsil" import k\nk'
    );
    expect(problems.map((p) => [p.code, p.text, p.notes])).toEqual([
      [
        'module-failed',
        'The module `/e.epsil` cannot be loaded: capability denied: console',
        ['in `/e.epsil`, line 1, column 1'],
      ],
    ]);
    // The run put the state of the engine back.
    expect(ce.context.lexicalScope).toBe(scope);
    expect(ce.importResolver).toBeUndefined();
    const { value, diagnostics } = runProgram(
      { '/g.epsil': 'export const two = 2' },
      'from "./g.epsil" import two\nprint(two)\ntwo'
    );
    expect(value).toBe('2');
    expect(diagnostics).toEqual([]);
  });

  test('a LaTeX island in a module', () => {
    const { problems, value } = runProgram(
      { '/l.epsil': 'export const k = $2$' },
      'from "./l.epsil" import k\nk + 1'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('3');
  });

  test('a module imports no name of the host', () => {
    const { problems } = runProgram(
      { '/h.epsil': 'import gain\nexport const k = gain' },
      'from "./h.epsil" import k\nk'
    );
    expect(problems.map((p) => p.code)).toEqual(['module-failed']);
  });
});

describe('TYPES AND PROTOCOLS ACROSS MODULES', () => {
  // The example of `docs/plans/2026-12-10-ce2178-2-epsil-module-types.md`,
  // section 1. `unitSquare()` declares no result type: a protocol is not a
  // type (`protocol-in-type-position`).
  const SHAPES = [
    'export type Point = tuple<x: real, y: real>',
    'export protocol Shape {',
    '  function area(self) -> real',
    '}',
    'type Square = tuple<side: real>',
    'type Square is Shape {',
    '  function area(self: Square) -> real { self.side^2 }',
    '}',
    'export function unitSquare() { Square(1) }',
    'export area',
  ].join('\n');

  test('an imported type, its constructor, a protocol and its member', () => {
    const { problems, value, diagnostics } = runProgram(
      { '/shapes.epsil': SHAPES },
      [
        'from "./shapes.epsil" import Point, Shape, area, unitSquare',
        'const p = Point(3, 4)',
        'function norm(q: Point) -> real { sqrt(q.x^2 + q.y^2) }',
        'type Circle = tuple<r: real>',
        'type Circle is Shape {',
        '  function area(self: Circle) -> real { pi * self.r^2 }',
        '}',
        '[norm(p), area(unitSquare()), area(Circle(1)), Circle(2).area(), Shape.area(Circle(1)), Circle(1) is Shape]',
      ].join('\n')
    );
    expect(problems).toEqual([]);
    expect(diagnostics).toEqual([]);
    expect(value).toBe('[5,1,pi,4pi,pi,True]');
  });

  test('an imported member dispatches with no import of its protocol', () => {
    const { problems, value } = runProgram(
      { '/shapes.epsil': SHAPES },
      'from "./shapes.epsil" import area, unitSquare\narea(unitSquare())'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('1');
  });

  test.each([
    'from "./shapes.epsil" import area as measure, unitSquare\nmeasure(unitSquare())',
    'from "./shapes.epsil" import area as measure, unitSquare\nmeasure(self: unitSquare())',
    'from "./shapes.epsil" import area as measure, unitSquare\nfunction area(x) { 42 }\nmeasure(unitSquare())',
    'import "./shapes.epsil" as g\ng::area(g::unitSquare())',
  ])('a renamed member keeps its dispatcher (CE-2702): %s', (source) => {
    const { problems, value, diagnostics } = runProgram(
      { '/shapes.epsil': SHAPES },
      source
    );
    expect(problems).toEqual([]);
    expect(diagnostics).toEqual([]);
    expect(value).toBe('1');
  });

  test('a value of a private type named like a library operator displays as a call', () => {
    // `Square` is also the library operator x², whose notation is `2^2`
    // (CE-2714). The value is displayed outside the scope of its module.
    const main = 'from "./shapes.epsil" import unitSquare\nunitSquare()';
    const session = createEpsilModuleSession(
      ce,
      memoryHost({ '/shapes.epsil': SHAPES }).host
    );
    const prep = session.prepare(main, { url: '/main.epsil' });
    expect(prep.diagnostics).toEqual([]);
    const result = executeEpsil(ce, main, {
      url: '/main.epsil',
      resolveImport: prep.resolveImport,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe('Square(1)');
    expect(result.value.latex).toBe('\\operatorname{Square}(1)');
  });

  test('a type that the program cannot name is written with its module (CE-2818)', () => {
    const files = { '/shapes.epsil': SHAPES };
    // A private type: the program reads no `Square`.
    expect(
      runProgram(
        files,
        [
          'from "./shapes.epsil" import Point, unitSquare',
          'function norm(q: Point) -> real { q.x }',
          'norm(unitSquare())',
        ].join('\n')
      ).diagnostics
    ).toEqual(['Expected `Point`, got `Square (/shapes.epsil)`']);
    // A type imported under an alias: the program reads no `Point`.
    expect(
      runProgram(
        files,
        [
          'from "./shapes.epsil" import Point as A',
          'function size(q: A) -> real { q.x }',
          'size(7)',
        ].join('\n')
      ).diagnostics
    ).toEqual(['Expected `Point (/shapes.epsil)`, got `7`']);
    // A type that the program does not import.
    const main = [
      'from "./shapes.epsil" import unitSquare',
      'let p: real = unitSquare()',
      'p',
    ].join('\n');
    expect(runProgram(files, main).diagnostics).toEqual([
      'The value `unitSquare()` of type `Square (/shapes.epsil)` is not compatible with the declared type `real`',
    ]);
    // The static check of an editor writes the same text, and keeps the name
    // of a type that the program imports by its name.
    const statics = (source: string) => {
      ce = new ComputeEngine();
      const checker = createEpsilModuleChecker(ce, memoryHost(files).host);
      const { resolveImport } = checker.check(source, { url: '/main.epsil' });
      return checkEpsil(ce, source, {
        url: '/main.epsil',
        resolveImport,
      }).diagnostics.map((d) => epsilDiagnosticMessage(d));
    };
    expect(statics(main)).toEqual([
      'The value `unitSquare()` of type `Square (/shapes.epsil)` is not compatible with the declared type `real`',
    ]);
    expect(
      statics('from "./shapes.epsil" import Point\nlet p: Point = 7\np')
    ).toEqual([
      expect.stringContaining(
        'is not compatible with the declared type `Point`'
      ),
    ]);
  });

  test('an error made in the code of a module names its types as the module reads them', () => {
    // The name is read where the error is made: in the scope of the module,
    // `Square` reads its private type.
    const files = {
      '/m.epsil': [
        'type Square = tuple<side: real>',
        'export function sq(s: Square) -> real { s.side }',
        'export function wrap(v) { sq(v) }',
      ].join('\n'),
    };
    expect(
      runProgram(files, 'from "./m.epsil" import sq\nsq(7)').diagnostics
    ).toEqual(['Expected `Square (/m.epsil)`, got `7`']);
    expect(
      runProgram(files, 'from "./m.epsil" import wrap\nwrap(7)').value
    ).toBe('Error(ErrorCode("incompatible-type", "Square", "7"), 7)');
  });

  test('a type and a protocol imported under other names', () => {
    const { problems, value, diagnostics } = runProgram(
      { '/shapes.epsil': SHAPES },
      [
        'from "./shapes.epsil" import Point as P, Shape as Figure, area',
        'function first(q: P) -> real { q.x }',
        'type Disk = tuple<r: real>',
        'type Disk is Figure {',
        '  function area(self: Disk) -> real { self.r }',
        '}',
        '[first(P(3, 4)), area(Disk(5)), Disk(1) is Figure, P(1, 2) is P]',
      ].join('\n')
    );
    expect(problems).toEqual([]);
    expect(diagnostics).toEqual([]);
    expect(value).toBe('[3,5,True,True]');
  });

  test('the type of a value of a private type, and of a type imported under an alias (CE-2698)', () => {
    const { problems, value, diagnostics } = runProgram(
      { '/shapes.epsil': SHAPES },
      [
        'from "./shapes.epsil" import Point as P, Shape, unitSquare',
        'const s = type(unitSquare())',
        'const p = type(P(1, 2))',
        '[unitSquare() is Shape, s, p, MatchesType(unitSquare(), s), MatchesType(P(3, 4), p), MatchesType(unitSquare(), p), p == type(P(0, 0)), s == p, Subtype(p, "P"), Conforms(s, "Shape"), "{s} and {p}"]',
      ].join('\n')
    );
    expect(problems).toEqual([]);
    expect(diagnostics).toEqual([]);
    expect(value).toBe(
      '[True,TypeFrom("Square"),TypeFrom("P"),True,True,False,True,False,True,True,"Square and P"]'
    );
  });

  test('the type of a value of a private type adds no name to the scope (CE-2698)', () => {
    // The text of the type value names the private type; the text alone,
    // read again, does not.
    const { value } = runProgram(
      { '/shapes.epsil': SHAPES },
      [
        'from "./shapes.epsil" import unitSquare',
        'const s = type(unitSquare())',
        '[s, TypeFrom(StringFrom(s))]',
      ].join('\n')
    );
    expect(value).toBe(
      '[TypeFrom("Square"),Error(ErrorCode("invalid-value", "Unknown type `Square`"), "\\"Square\\"")]'
    );
    const { problems } = runProgram(
      { '/shapes.epsil': SHAPES },
      'from "./shapes.epsil" import Square'
    );
    expect(problems.map((p) => p.code)).toEqual(['import-not-exported']);
  });

  test('the types of two types of one name from two modules and the program (CE-2698)', () => {
    const files = {
      '/a.epsil': [
        'export type Point = tuple<x: real, y: real>',
        'export function a() { Point(1, 2) }',
        'export function ta() { type(Point(1, 2)) }',
      ].join('\n'),
      '/b.epsil': [
        'type Point = tuple<u: string>',
        'export function b() { Point("s") }',
        'export function tb() { type(Point("s")) }',
      ].join('\n'),
    };
    const { problems, value, diagnostics } = runProgram(
      files,
      [
        'from "./a.epsil" import a, ta',
        'from "./b.epsil" import b, tb',
        'type Point = tuple<z: integer>',
        'const pa = type(a())',
        'const pb = type(b())',
        'const pc = type(Point(1))',
        'const all = type((a(), b(), Point(2)))',
        'function f(u) { MatchesType(a(), u) }',
        '[pa, all, pa == pb, pa == pc, MatchesType(a(), pa), MatchesType(b(), pa), MatchesType(b(), pb), MatchesType(Point(1), pa), MatchesType(Point(1), pc), MatchesType((a(), b(), Point(3)), all), MatchesType((b(), a(), Point(3)), all), ta() == pa, tb() == pb, ta() == tb(), f(pa), f(pb), map((u) => MatchesType(b(), u), [pa, pb])]',
      ].join('\n')
    );
    expect(problems).toEqual([]);
    expect(diagnostics).toEqual([]);
    expect(value).toBe(
      '[TypeFrom("Point"),TypeFrom("tuple<Point_2, Point_3, Point>"),False,False,True,False,True,False,True,True,False,True,True,False,True,False,[False,True]]'
    );
  });

  test('a collection of type values of one text and other types is not equal (CE-2698)', () => {
    const files = {
      '/a.epsil':
        'export type Point = tuple<x: real>\nexport function a() { Point(1) }',
      '/b.epsil':
        'type Point = tuple<u: string>\nexport function b() { Point("s") }',
    };
    const { problems, value } = runProgram(
      files,
      [
        'from "./a.epsil" import a',
        'from "./b.epsil" import b',
        'const pa = type(a())',
        'const pb = type(b())',
        '[[pa] == [pb], (pa, 1) == (pb, 1), {k: pa} == {k: pb}, [pa] == [type(a())], {k: pa} == {k: type(a())}]',
      ].join('\n')
    );
    expect(problems).toEqual([]);
    expect(value).toBe('[False,False,False,True,True]');
  });

  test('a set keeps two type values of one text that name other types (CE-2916)', () => {
    const files = {
      '/a.epsil':
        'export type Point = tuple<x: real, y: real>\nexport function a() { Point(1, 2) }',
      '/b.epsil':
        'type Point = tuple<u: string>\nexport function b() { Point("s") }',
    };
    const { problems, value } = runProgram(
      files,
      [
        'from "./a.epsil" import a',
        'from "./b.epsil" import b',
        'const pa = type(a())',
        'const pb = type(b())',
        'const isB = (s) => map((u) => MatchesType(b(), u), ListFrom(s))',
        '[Set(pa) == Set(pb), Count(Set(pa, pb)), Count(SetFrom([pa, pb])), Count(Union(Set(pa), Set(pb))), Set(pa, 1) == Set(pb, 1), Set(pa, pb) == Set(pb, pa), Set(Set(pa, pb)) == Set(Set(pb, pa)), Set(pa, pb) == Set(pa, pa), Set(pa, type(a())) == Set(pa), pa in Set(pb), pa in Set(pb, pa), Intersection(Set(pa), Set(pb)), isB(Intersection(Set(pa, pb), Set(pb))), isB(SetMinus(Set(pa, pb), pb)), isB(SetMinus(Set(pa, pb), Set(pa)))]',
      ].join('\n')
    );
    expect(problems).toEqual([]);
    expect(value).toBe(
      '[False,2,2,2,False,True,True,False,True,False,True,"EmptySet",[True],[False],[True]]'
    );
    // A tree that holds the same pair of type values at two places
    expect(
      runProgram(
        files,
        [
          'from "./a.epsil" import a',
          'from "./b.epsil" import b',
          'const pa = type(a())',
          'const pb = type(b())',
          '[Set([Set(pa, pb), pa]) == Set([Set(pb, pa), pb]), Count(Set([Set(pa, pb), pa], [Set(pb, pa), pb]))]',
        ].join('\n')
      ).value
    ).toBe('[False,2]');
  });

  test('two sets of type values in another order are compared element by element (CE-2916)', () => {
    const files = {
      '/a.epsil':
        'export type Point = tuple<x: real>\nexport function a() { Point(1) }',
      '/b.epsil':
        'type Point = tuple<u: string>\nexport function b() { Point("s") }',
    };
    const main =
      'from "./a.epsil" import a\nfrom "./b.epsil" import b\n[type(a()), type(b())]';
    const session = createEpsilModuleSession(ce, memoryHost(files).host);
    const prep = session.prepare(main, { url: '/main.epsil' });
    const [pa, pb] = executeEpsil(ce, main, {
      url: '/main.epsil',
      resolveImport: prep.resolveImport,
    }).value.ops!;
    // Built without the canonical order of the elements
    const one = ce.number(1);
    const s1 = ce._fn('Set', [pa, one]);
    expect(s1.isSame(ce._fn('Set', [one, pb]))).toBe(true);
    expect(isSameValue(s1, ce._fn('Set', [one, pb]))).toBe(false);
    expect(isSameValue(s1, ce._fn('Set', [one, pa]))).toBe(true);
    // Two copies of a function literal whose set reads its parameter
    const f1 = ce.box(['Function', ['Set', 'x', 1], 'x']);
    const f2 = ce.box(['Function', ['Set', 'x', 1], 'x']);
    expect(f1.isSame(f2)).toBe(true);
    expect(isSameValue(f1, f2)).toBe(true);
  });

  test('a set reads a type value with bindings and one that the scope reads as the same type as one element (CE-2916)', () => {
    const files = {
      '/a.epsil':
        'export type Point = tuple<x: real, y: real>\nexport function a() { Point(1, 2) }',
    };
    const { problems, value } = runProgram(
      files,
      [
        'from "./a.epsil" import a, Point',
        'const pa = type(a())',
        'const pc = TypeFrom("Point")',
        '[pa == pc, Set(pa) == Set(pc), Count(Set(pa, pc)), Count(Set(pa, type(Point(3, 4)))), pa in Set(pc), Count(Union(Set(pa), Set(pc)))]',
      ].join('\n')
    );
    expect(problems).toEqual([]);
    expect(value).toBe('[True,True,1,1,True,1]');
  });

  test('a list operator reads two type values of one text that name other types as two values (CE-2920)', () => {
    const files = {
      '/a.epsil':
        'export type Point = tuple<x: real, y: real>\nexport function a() { Point(1, 2) }',
      '/b.epsil':
        'type Point = tuple<u: string>\nexport function b() { Point("s") }',
    };
    const run = (last: string) =>
      runProgram(
        files,
        [
          'from "./a.epsil" import a',
          'from "./b.epsil" import b',
          'const pa = type(a())',
          'const pb = type(b())',
          last,
        ].join('\n')
      );
    expect(
      run(
        '[Unique([pa, pb]), pa in [pb], IndexOf([pb], pa), Count([pa, pb], pa), Contains([pb], pa)]'
      )
    ).toMatchObject({
      problems: [],
      value: '[[TypeFrom("Point"),TypeFrom("Point")],False,0,1,False]',
    });
    // Dedup, Tally, ChunkBy, a lazy union, a lazy view, and the facets of
    // Permutations and Repeat
    expect(
      run(
        '[Dedup([pa, pb]), Tally([pa, pb]), ChunkBy([1, 2], (i) => If(i == 1, pa, pb)), Count(Join(Set(pa), Set(pb))), pa in Reverse([pb]), Count(Permutations([pa, pb]), [pa, pa]), IndexOf(Permutations([pa, pb]), [pb, pa]), Contains(Repeat(pb, 3), pa)]'
      ).value
    ).toBe(
      '[[TypeFrom("Point"),TypeFrom("Point")],([TypeFrom("Point"),TypeFrom("Point")], [1,1]),[[1],[2]],2,False,0,2,False]'
    );
    // Two values of one type are still one value
    expect(
      run(
        '[Unique([pa, type(a())]), pa in [pa], IndexOf([pb, pa], pa), Count([pa, pb, pa], pa)]'
      ).value
    ).toBe('[[TypeFrom("Point")],True,2,2]');
  });

  test('a list operator reads a type value with bindings and one that the scope reads as the same type as one value (CE-2920)', () => {
    const files = {
      '/a.epsil':
        'export type Point = tuple<x: real, y: real>\nexport function a() { Point(1, 2) }',
    };
    const { problems, value } = runProgram(
      files,
      [
        'from "./a.epsil" import a, Point',
        'const pa = type(a())',
        'const pc = TypeFrom("Point")',
        '[Unique([pa, pc]), pa in [pc], IndexOf([pc], pa), Count([pa, pc], pa), Dedup([pa, pc])]',
      ].join('\n')
    );
    expect(problems).toEqual([]);
    expect(value).toBe('[[TypeFrom("Point")],True,1,2,[TypeFrom("Point")]]');
  });

  test('a copy of a type value keeps the records of its names (CE-2698)', () => {
    const files = {
      '/a.epsil':
        'export type Point = tuple<x: real>\nexport function a() { Point(1) }',
      '/b.epsil':
        'type Point = tuple<u: string>\nexport function b() { Point("s") }',
    };
    const main =
      'from "./a.epsil" import a\nfrom "./b.epsil" import b\n[type(a()), type(b()), type(1)]';
    const session = createEpsilModuleSession(ce, memoryHost(files).host);
    const prep = session.prepare(main, { url: '/main.epsil' });
    const v = executeEpsil(ce, main, {
      url: '/main.epsil',
      resolveImport: prep.resolveImport,
    }).value;
    const keys = (x: Expression) =>
      [...(typeValueBindings(x) ?? [])].map(
        ([name, r]) => `${name}:${recordKey(r)}`
      );
    const [pa, pb, n] = v.ops!;
    // The text and the hash are the text and the hash of the type value
    // with no bindings.
    expect(pa.isSame(pb)).toBe(true);
    expect(pa.hash).toBe(pb.hash);
    expect(pa.json).toEqual(['TypeFrom', "'Point'"]);
    expect(keys(pa)).toEqual(['Point:Point']);
    expect(keys(pb)).toEqual(['Point:Point#2']);
    expect(keys(n)).toEqual([]);
    for (const copy of [
      v.subs({ q: 1 }),
      v.structural,
      ce.function('List', v.ops!),
      ce.function('List', [pa.evaluate(), pb.evaluate()]),
    ])
      expect(copy.ops!.slice(0, 2).map(keys)).toEqual([
        ['Point:Point'],
        ['Point:Point#2'],
      ]);
    // A MathJSON round trip keeps the text only.
    expect(keys(ce.box(pb.json))).toEqual([]);
    // The keys of a compilation and the memo of shared evaluations tell the
    // two texts apart, and read a copy as the same text.
    expect(typeTextBindingsKey(pa.op1)).not.toBe(typeTextBindingsKey(pb.op1));
    expect(typeTextBindingsKey(pa.evaluate().op1)).toBe(
      typeTextBindingsKey(pa.op1)
    );
    expect(typeTextBindingsKey(n.op1)).toBe('');
    // The text alone is a string like any other.
    expect(pb.op1.isEqual(ce.string('Point'))).toBe(true);
    expect(pa.op1.isEqual(pb.op1)).toBe(true);
    // The scope of the host reads no `Point`: the text of a bound type value
    // does not declare its type here.
    expect(typeValueReadsHere(ce, pb)).toBe(false);
    expect(typeValueReadsHere(ce, n)).toBe(true);
  });

  test('a module uses an imported type, and conforms its own type to an imported protocol', () => {
    const files = {
      '/shapes.epsil': SHAPES,
      '/more.epsil': [
        'from "./shapes.epsil" import Point, Shape',
        'export function origin() -> Point { Point(0, 0) }',
        'export function px(q: Point) -> real { q.x }',
        'type Tri = tuple<b: real, h: real>',
        'type Tri is Shape {',
        '  function area(self: Tri) -> real { self.b * self.h / 2 }',
        '}',
        'export Tri',
      ].join('\n'),
    };
    const { problems, value } = runProgram(
      files,
      [
        'from "./more.epsil" import origin, px, Tri',
        'from "./shapes.epsil" import area, Point',
        '[px(origin()), area(Tri(2, 3)), origin() is Point]',
      ].join('\n')
    );
    expect(problems).toEqual([]);
    expect(value).toBe('[0,3,True]');
  });

  test('SR4: a conformance of an imported type to an imported protocol is refused', () => {
    const { diagnostics } = runProgram(
      { '/shapes.epsil': SHAPES },
      [
        'from "./shapes.epsil" import Point, Shape',
        'type Point is Shape {',
        '  function area(self: Point) -> real { 0 }',
        '}',
        '1',
      ].join('\n')
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics![0]).toMatch(/^Protocol conformance not owned/);
  });

  test('a declaration of an imported name conflicts', () => {
    const { value } = runProgram(
      { '/shapes.epsil': SHAPES },
      'from "./shapes.epsil" import Point\ntype Point = tuple<a: real>\n1'
    );
    expect(value).toBe('Error(ErrorCode("import-conflict", "Point"))');
  });

  test('two modules export one name: one local name conflicts, two aliases are two types', () => {
    const files = {
      '/a.epsil':
        'export type Point = tuple<x: real>\nexport function mk() { Point(1) }',
      '/b.epsil': 'export type Point = tuple<y: real>',
    };
    expect(
      runProgram(
        files,
        'from "./a.epsil" import Point\nfrom "./b.epsil" import Point\n1'
      ).value
    ).toBe('Error(ErrorCode("import-conflict", "Point"))');
    const { problems, value, diagnostics } = runProgram(
      files,
      [
        'from "./a.epsil" import Point as A, mk',
        'from "./b.epsil" import Point as B',
        'function f(q: B) -> real { q.y }',
        '[A(1).x, f(B(7)), A(1) is B, mk() is A, B(2) is B]',
      ].join('\n')
    );
    expect(problems).toEqual([]);
    expect(diagnostics).toEqual([]);
    expect(value).toBe('[1,7,False,True,True]');
  });

  test('a message about two types of one name names the module of each', () => {
    const files = {
      '/a.epsil': 'export type Point = tuple<x: real>',
      '/b.epsil': 'export type Point = tuple<y: real>',
    };
    const imports = [
      'from "./a.epsil" import Point as A',
      'from "./b.epsil" import Point as B',
    ];
    expect(
      runProgram(
        files,
        [...imports, 'function f(q: B) { q.y }', 'f(A(7))'].join('\n')
      ).diagnostics
    ).toEqual(['Expected `Point (/b.epsil)`, got `Point (/a.epsil)`']);
    // In a type that holds the record.
    expect(
      runProgram(
        files,
        [...imports, 'function g(q: list<B>) { 1 }', 'g([A(7)])'].join('\n')
      ).diagnostics
    ).toEqual([
      'Expected `list<Point (/b.epsil)>`, got `list<Point (/a.epsil)^1>`',
    ]);
    // A record of the program, which is of no module, keeps its name.
    expect(
      runProgram(
        files,
        [
          imports[0],
          'type Point = tuple<y: real>',
          'function h(q: Point) { q.y }',
          'h(A(7))',
        ].join('\n')
      ).diagnostics
    ).toEqual(['Expected `Point`, got `Point (/a.epsil)`']);
    // A message about one record of the name writes its module only when
    // the program does not read the record as `Point` (CE-2818). A new
    // engine: the program above declared a `Point` of its own.
    ce = new ComputeEngine();
    expect(
      runProgram(
        files,
        [
          'from "./b.epsil" import Point',
          'function k(q: Point) { q.y }',
          'k(7)',
        ].join('\n')
      ).diagnostics
    ).toEqual(['Expected `Point`, got `7`']);
    expect(
      runProgram(
        files,
        [...imports, 'function k2(q: B) { q.y }', 'k2(7)'].join('\n')
      ).diagnostics
    ).toEqual(['Expected `Point (/b.epsil)`, got `7`']);
  });

  test('a variable of one of two types of one name, at the run and in the static check', () => {
    const files = {
      '/a.epsil': 'export type Point = tuple<x: real>',
      '/b.epsil': 'export type Point = tuple<y: real>',
    };
    // The static check that reads the expected type of the message does not
    // fail on the text with the module.
    const byName = [
      'from "./a.epsil" import Point as A',
      'from "./b.epsil" import Point',
      'function m(q: Point) { q.y }',
      'let p: A = A(7)',
      'm(p)',
    ].join('\n');
    expect(runProgram(files, byName).diagnostics).toEqual([
      'Expected `Point (/b.epsil)`, got `Point (/a.epsil)`',
    ]);
    // The static check of an editor names the modules too, on an engine
    // that did not run the program.
    ce = new ComputeEngine();
    const checker = createEpsilModuleChecker(ce, memoryHost(files).host);
    const { resolveImport } = checker.check(byName, { url: '/main.epsil' });
    const statics = checkEpsil(ce, byName, {
      url: '/main.epsil',
      resolveImport,
    }).diagnostics;
    expect(statics.map((d) => [epsilDiagnosticMessage(d), d.args])).toEqual([
      [
        'Expected `Point (/b.epsil)`, got `Point (/a.epsil)`',
        ['Point (/b.epsil)', 'Point (/a.epsil)'],
      ],
    ]);
    // A function literal in a variable: the flow of the static check compares
    // the expected type, not its text, which does not parse. The check threw
    // "Failed to parse type `Point`". Both checks distinguish the records
    // even though their displayed names coincide (CE-2816).
    const statics2 = (main: string) => {
      ce = new ComputeEngine();
      const c = createEpsilModuleChecker(ce, memoryHost(files).host);
      return checkEpsil(ce, main, {
        url: '/main.epsil',
        resolveImport: c.check(main, { url: '/main.epsil' }).resolveImport,
      }).diagnostics.map((d) => epsilDiagnosticMessage(d));
    };
    const imports = [
      'from "./a.epsil" import Point as A',
      'from "./b.epsil" import Point as B',
    ];
    expect(statics2([...imports, 'let p: B = A(7)', 'p'].join('\n'))).toEqual([
      expect.stringContaining(
        'of type `Point (/a.epsil)` is not compatible with the declared type `Point (/b.epsil)`'
      ),
    ]);
    expect(
      statics2(
        [...imports, 'let k = (q: B) => q.y', 'let p: A = A(7)', 'k(p)'].join(
          '\n'
        )
      )
    ).toEqual(['Expected `Point (/b.epsil)`, got `Point (/a.epsil)`']);
    // An empty list fits both types: no error.
    expect(
      statics2(
        [
          'from "./a.epsil" import Point as A',
          'from "./b.epsil" import Point',
          'function empty() -> list<A> { [] }',
          'let p: list<A> = empty()',
          'let k = (q: list<Point>) => 1',
          'k(p)',
        ].join('\n')
      )
    ).toEqual([]);
  });

  test('a message about two generic types of one name writes the module after the arguments', () => {
    const { diagnostics } = runProgram(
      {
        '/a.epsil': 'export type Box<T> = tuple<v: T>',
        '/b.epsil': 'export type Box<T> = tuple<w: T>',
      },
      [
        'from "./a.epsil" import Box as A',
        'from "./b.epsil" import Box as B',
        'function f(q: B<real>) { q.w }',
        'f(A(7))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([
      'Expected `Box<real> (/b.epsil)`, got `Box<integer> (/a.epsil)`',
    ]);
  });

  test('a sum type exports its variants only when they are listed', () => {
    const files = {
      '/fig.epsil': [
        'export type Fig = Circle(r: real) | Rect(w: real, h: real)',
        'export Circle',
        'export function make() { Rect(2, 3) }',
      ].join('\n'),
    };
    expect(
      runProgram(files, 'from "./fig.epsil" import Rect\n1').problems.map(
        (p) => p.code
      )
    ).toEqual(['import-not-exported']);
    const { problems, value, diagnostics } = runProgram(
      files,
      [
        'from "./fig.epsil" import Fig, Circle, make',
        'function g(f: Fig) -> real { match f { Circle(r) => r; _ => 0 } }',
        '[g(Circle(2)), g(make()), make() is Fig]',
      ].join('\n')
    );
    expect(problems).toEqual([]);
    expect(diagnostics).toEqual([]);
    expect(value).toBe('[2,0,True]');
  });

  test('the reach of an imported member serves that member only', () => {
    const files = {
      '/shapes.epsil': [
        'export protocol Shape {',
        '  function area(self) -> real',
        '  readonly side: real',
        '}',
        'type Square = tuple<s: real>',
        'type Square is Shape {',
        '  function area(self: Square) -> real { self.s^2 }',
        '  get side(self) -> real { self.s }',
        '}',
        'export function sq() { Square(3) }',
        'export area',
      ].join('\n'),
    };
    const { problems, value } = runProgram(
      files,
      'from "./shapes.epsil" import area, sq\n[area(sq()), sq().area()]'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('[9,9]');
    // The property `side` of `Shape` is not reached through `area`.
    expect(
      runProgram(files, 'from "./shapes.epsil" import area, sq\nsq().side')
        .value
    ).not.toBe('3');
  });

  test('an imported protocol dispatches the members of its private ancestors', () => {
    const files = {
      '/shapes.epsil': [
        'protocol Base { function area(self) -> real }',
        'export protocol Derived extends Base { function side(self) -> real }',
        'type Sq = tuple<s: real>',
        'type Sq is Derived {',
        '  function area(self: Sq) -> real { self.s^2 }',
        '  function side(self: Sq) -> real { self.s }',
        '}',
        'export function make() { Sq(3) }',
      ].join('\n'),
    };
    const { problems, value } = runProgram(
      files,
      'from "./shapes.epsil" import Derived, make\n[make().area(), make().side()]'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('[9,3]');
    // The name of the ancestor is not imported.
    expect(
      runProgram(
        files,
        'from "./shapes.epsil" import Derived, make\nmake() is Base'
      ).value
    ).toMatch(/unknown-protocol/);
    // A qualified call that the program writes names a protocol it sees.
    expect(
      runProgram(
        files,
        'from "./shapes.epsil" import Derived, make\nmake().(Base.area)()'
      ).value
    ).toMatch(/protocol-unknown/);
  });

  test('two protocols of one name from two modules: each value dispatches to its own', () => {
    const module = (member: string, factor: number) =>
      [
        `export protocol P { function ${member}(self) -> real }`,
        'type T = tuple<s: real>',
        `type T is P { function ${member}(self: T) -> real { ${factor} * self.s } }`,
        'export function mk() { T(1) }',
      ].join('\n');
    // Members of different names, then the same member in both modules.
    for (const [a, b, expected] of [
      ['area', 'perimeter', '[2,3]'],
      ['area', 'area', '[2,3]'],
    ] as const) {
      const files = { '/a.epsil': module(a, 2), '/b.epsil': module(b, 3) };
      const { problems, value } = runProgram(
        files,
        [
          'from "./a.epsil" import P as PA, mk as ma',
          'from "./b.epsil" import P as PB, mk as mb',
          `[ma().${a}(), mb().${b}()]`,
        ].join('\n')
      );
      expect(problems).toEqual([]);
      expect(value).toBe(expected);
    }
  });

  test('a protocol imported under its name and one of the same name under an alias: each value dispatches to its own', () => {
    const module = (factor: number) =>
      [
        'export protocol P { function area(self) -> real }',
        'type T = tuple<s: real>',
        `type T is P { function area(self: T) -> real { ${factor} * self.s } }`,
        'export function mk() { T(1) }',
      ].join('\n');
    const files = { '/a.epsil': module(2), '/b.epsil': module(3) };
    const { problems, value } = runProgram(
      files,
      [
        'from "./a.epsil" import P as PA, mk as ma',
        'from "./b.epsil" import P, mk as mb',
        '[ma().area(), mb().area()]',
      ].join('\n')
    );
    expect(problems).toEqual([]);
    expect(value).toBe('[2,3]');
  });

  test('a qualified read names a protocol that the program imports, not one that a member reaches', () => {
    const files = {
      '/shapes.epsil': [
        'export protocol Shape {',
        '  function area(self) -> real',
        '  readonly side: real',
        '}',
        'type Sq = tuple<s: real>',
        'type Sq is Shape {',
        '  function area(self: Sq) -> real { self.s^2 }',
        '  get side(self) -> real { self.s }',
        '}',
        'export function sq() { Sq(3) }',
        'export area',
      ].join('\n'),
    };
    const head = 'from "./shapes.epsil" import area, sq\n';
    expect(runProgram(files, `${head}sq().area()`).value).toBe('9');
    expect(runProgram(files, `${head}sq().(Shape.side)`).value).toMatch(
      /protocol-unknown/
    );
  });

  test('a member of a protocol imported under another name: result and named arguments', () => {
    const files = {
      '/shapes.epsil': [
        'export protocol Shape {',
        '  function area(self) -> real',
        '  function scale(self, by: real) -> real',
        '}',
        'type Sq = tuple<s: real>',
        'type Sq is Shape {',
        '  function area(self: Sq) -> real { self.s^2 }',
        '  function scale(self: Sq, by: real) -> real { by * self.s }',
        '}',
        'export function mk() { Sq(3) }',
      ].join('\n'),
    };
    const { problems, value } = runProgram(
      files,
      'from "./shapes.epsil" import Shape as Figure, mk\n[mk().area(), mk().scale(by: 2)]'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('[9,6]');
  });

  test('a conformance that an imported protocol holds serves the members of its ancestors', () => {
    const files = {
      '/shapes.epsil': [
        'protocol Base { function area(self) -> real }',
        'export protocol Derived extends Base { function side(self) -> real }',
        'type real is Derived {',
        '  function area(self: real) -> real { 2 * self }',
        '  function side(self: real) -> real { self }',
        '}',
      ].join('\n'),
    };
    for (const item of ['Derived', 'Derived as D']) {
      ce = new ComputeEngine();
      const { problems, value } = runProgram(
        files,
        `from "./shapes.epsil" import ${item}\nconst x = 2.5\n[x.area(), x.side()]`
      );
      expect(problems).toEqual([]);
      expect(value).toBe('[5,2.5]');
    }
  });

  test('a re-exported member keeps its reach', () => {
    // `/b.epsil` does not see `Shape`: the importer of its `area` reaches
    // the protocol through the reach of the import of `/b.epsil`.
    const files = {
      '/shapes.epsil': SHAPES,
      '/b.epsil': 'from "./shapes.epsil" import area\nexport area',
    };
    const { problems, value } = runProgram(
      files,
      'from "./b.epsil" import area\nfrom "./shapes.epsil" import unitSquare\narea(unitSquare())'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('1');
  });

  test('a module with `import all` names an imported type in a signature', () => {
    const files = {
      '/shapes.epsil': SHAPES,
      '/b.epsil':
        'from "./shapes.epsil" import all\nexport function px(p: Point) -> real { p.x }',
    };
    const { problems, value } = runProgram(
      files,
      'from "./b.epsil" import px\nfrom "./shapes.epsil" import Point\npx(Point(5, 6))'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('5');
  });

  test('after `import all`, a misspelled type in a parameter is an error', () => {
    const files = { '/shapes.epsil': SHAPES };
    const { problems, diagnostics } = runProgram(
      files,
      'from "./shapes.epsil" import all\nfunction f(p: Nope) { p }\nconst r = f(1)\n2'
    );
    expect(problems).toEqual([]);
    expect(diagnostics).toEqual([
      'Invalid type annotation: Unknown type `Nope` at `"Nope"`',
    ]);
  });

  test('after `import all`, a misspelled return type is an error (CE-2898)', () => {
    const files = { '/shapes.epsil': SHAPES };
    const { problems, diagnostics } = runProgram(
      files,
      'from "./shapes.epsil" import all\nfunction f(p) -> Nope { p }\nconst r = f(1)\n2'
    );
    expect(problems).toEqual([]);
    expect(diagnostics).toEqual([
      'Invalid type annotation: Unknown type `Nope` at `"Nope"`',
    ]);
    // A function with no parameter.
    expect(
      runProgram(
        files,
        'from "./shapes.epsil" import all\nfunction f() -> Nope { 1 }\nconst r = f()\n2'
      ).diagnostics
    ).toEqual(['Invalid type annotation: Unknown type `Nope` at `"Nope"`']);
    // A return type of the module that resolves.
    expect(
      runProgram(
        files,
        'from "./shapes.epsil" import all\nfunction f(p) -> Point { p }\nf(Point(1, 2))'
      ).value
    ).toBe('Point(1, 2)');
  });

  test('a module that fails takes back its records and its imports of types', () => {
    const files = {
      '/shapes.epsil': SHAPES,
      '/bad.epsil': [
        'from "./shapes.epsil" import Point as Pt, Shape as Fig',
        'export type Gone = tuple<p: Pt>',
        'const k = "a" + 1',
        'export k',
      ].join('\n'),
    };
    const { problems } = runProgram(files, 'from "./bad.epsil" import k\nk');
    expect(problems.map((p) => p.code)).toEqual(['module-failed']);
    expect(ce._typeRegistry['Gone']).toBeUndefined();
    expect(ce._typeResolver.names).not.toContain('Pt');
    expect(Object.keys(ce._typeRegistry)).toContain('Point');
    expect(ce._typeResolver.names).not.toContain('Fig');
  });
});

describe('prepareAsync()', () => {
  test('reads the sources with readAsync()', async () => {
    const files: Record<string, string> = {
      '/a.epsil': 'from "./b.epsil" import b\nexport const a = b + 1',
      '/b.epsil': 'export const b = 1',
    };
    const { host } = memoryHost(files);
    const session = createEpsilModuleSession(ce, {
      resolve: host.resolve,
      readAsync: async (id) => files[id],
    });
    const main = 'from "./a.epsil" import a\na';
    const prep = await session.prepareAsync(main, { url: '/main.epsil' });
    expect(prep.diagnostics).toEqual([]);
    expect(
      executeEpsil(ce, main, { resolveImport: prep.resolveImport }).value.json
    ).toBe(2);
  });

  test('calls readAsync() on the host', async () => {
    const files: Record<string, string> = { '/b.epsil': 'export const b = 1' };
    const { host } = memoryHost(files);
    const session = createEpsilModuleSession(ce, {
      resolve: host.resolve,
      files,
      async readAsync(id: string) {
        return this.files[id];
      },
    } as EpsilModuleHost & { files: Record<string, string> });
    const prep = await session.prepareAsync('from "./b.epsil" import b\nb', {
      url: '/main.epsil',
    });
    expect(prep.diagnostics).toEqual([]);
  });

  test('two preparations at once read and run a module once', async () => {
    const files: Record<string, string> = { '/b.epsil': 'export const b = 1' };
    const { host } = memoryHost(files);
    let reads = 0;
    const session = createEpsilModuleSession(ce, {
      resolve: host.resolve,
      readAsync: async (id) => {
        reads += 1;
        await Promise.resolve();
        return files[id];
      },
    });
    const main = 'from "./b.epsil" import b\nb';
    const [first, second] = await Promise.all([
      session.prepareAsync(main, { url: '/main.epsil' }),
      session.prepareAsync(main, { url: '/main.epsil' }),
    ]);
    expect(first.diagnostics).toEqual([]);
    expect(second.diagnostics).toEqual([]);
    const scopeOf = (prep: typeof first) => {
      const answer = prep.resolveImport({ specifier: './b.epsil', name: 'b' });
      return answer && 'scope' in answer ? answer.scope : undefined;
    };
    expect(scopeOf(first)).toBeDefined();
    expect(scopeOf(first)).toBe(scopeOf(second));
    expect(reads).toBe(2);
  });

  test('a preparation that stopped is completed by the next one', async () => {
    const files: Record<string, string> = {
      '/a.epsil': 'from "./b.epsil" import b\nexport const a = b + 1',
      '/b.epsil': 'export const b = 1',
    };
    const { host } = memoryHost(files);
    let fail = true;
    const session = createEpsilModuleSession(ce, {
      resolve: host.resolve,
      readAsync: async (id) => {
        if (id === '/b.epsil' && fail) throw new Error('read failed');
        return files[id];
      },
    });
    const main = 'from "./a.epsil" import a\na';
    await expect(
      session.prepareAsync(main, { url: '/main.epsil' })
    ).rejects.toThrow('read failed');
    fail = false;
    const prep = await session.prepareAsync(main, { url: '/main.epsil' });
    expect(prep.diagnostics).toEqual([]);
    expect(
      executeEpsil(ce, main, { resolveImport: prep.resolveImport }).value.json
    ).toBe(2);
  });

  test('a host whose resolve() throws does not leave a false cycle', () => {
    // The discovery resolves the specifier of a namespace import: the first
    // resolution throws.
    const files = {
      '/a.epsil': 'import "./x.epsil" as x\nexport const a = 1',
      '/x.epsil': 'export const k = 1',
    };
    const { host } = memoryHost(files);
    let fail = true;
    const session = createEpsilModuleSession(ce, {
      ...host,
      resolve: (specifier, referrer) => {
        if (specifier === './x.epsil' && fail) {
          fail = false;
          throw new Error('resolve failed');
        }
        return host.resolve(specifier, referrer);
      },
    });
    const main = 'from "./a.epsil" import a\na';
    expect(() => session.prepare(main, { url: '/main.epsil' })).toThrow(
      'resolve failed'
    );
    expect(
      session
        .prepare(main, { url: '/main.epsil' })
        .diagnostics.map((d) => d.message[0])
    ).toEqual([]);
  });

  test('an import with no specifier is not resolved by the host', () => {
    const files = { '/h.epsil': 'import gain\nexport const k = 1' };
    const { host } = memoryHost(files);
    const specifiers: string[] = [];
    const session = createEpsilModuleSession(ce, {
      ...host,
      resolve: (specifier, referrer) => {
        specifiers.push(specifier);
        return host.resolve(specifier, referrer);
      },
    });
    session.prepare('from "./h.epsil" import k\nk', { url: '/main.epsil' });
    expect(specifiers).toEqual(['./h.epsil']);
  });

  test('stops when the signal is aborted', async () => {
    const { host } = memoryHost({ '/a.epsil': 'export const a = 1' });
    const session = createEpsilModuleSession(ce, host);
    const controller = new AbortController();
    controller.abort();
    await expect(
      session.prepareAsync('from "./a.epsil" import a\na', {
        url: '/main.epsil',
        signal: controller.signal,
      })
    ).rejects.toThrow();
  });
});

test('a module stopped by the time limit of the host is run again later', () => {
  const files = {
    '/slow.epsil':
      'export const n = do {\n  let s = 0\n  for k in 1..200000 { s = s + 1 }\n  s\n}',
  };
  const session = createEpsilModuleSession(ce, memoryHost(files).host);
  const main = 'from "./slow.epsil" import n\nn';
  expect(() =>
    ce.withTimeLimit({ ms: 1, label: 'test' }, () =>
      session.prepare(main, { url: '/main.epsil' })
    )
  ).toThrow(/Timeout exceeded/);
  expect(runProgram(files, main, session)).toMatchObject({
    problems: [],
    value: '200000',
  });
});

describe('THE MATHJSON OF A NAME OF A MODULE', () => {
  const FILES = {
    '/poly.epsil': `export const p = x + 1
const c = 5
export const f = (t) => t + c
function g(t) { t * c }
export g
const fv = (t) => t + c
export const h = (t) => fv(t)
export const q = u(x)
export const w = (t) => u(t) + 1`,
    '/offset.epsil': `export const offset = 5`,
    '/renamed.epsil': `from "./offset.epsil" import offset as c
export const k = (t) => t + c`,
  };

  /** The value of `main`, run at `/main.epsil` in a scope of its own, which
   * is popped after the run. */
  function valueOf(main: string) {
    const session = createEpsilModuleSession(ce, memoryHost(FILES).host);
    const prep = session.prepare(main, { url: '/main.epsil' });
    expect(prep.diagnostics).toEqual([]);
    ce.pushScope();
    try {
      return executeEpsil(ce, main, {
        url: '/main.epsil',
        resolveImport: prep.resolveImport,
      }).value;
    } finally {
      ce.popScope();
    }
  }

  /** Run `read` in a scope that binds `x`, `c`, `fv`, `g` and `u` to values
   * and functions of its own. */
  function inReaderScope<T>(read: () => T): T {
    ce.pushScope();
    try {
      ce.declare('x', 'integer');
      ce.assign('x', 10);
      ce.declare('c', 'integer');
      ce.assign('c', 7);
      for (const name of ['fv', 'g', 'u'])
        ce.parse(`\\operatorname{${name}}(t) \\coloneq 1000`).evaluate();
      return read();
    } finally {
      ce.popScope();
    }
  }

  test('a free name and a constant of the module are written with the module', () => {
    const value = valueOf('from "./poly.epsil" import p, f\n[p, f]');
    expect(JSON.stringify(value.json)).toBe(
      `["List",["Add",["Module","x","'/poly.epsil'"],1],` +
        `["Function",["Block",["Add","t",["Module","c","'/poly.epsil'"]]],"t"]]`
    );
    // The printed forms keep the plain spelling.
    expect(value.toString()).toBe('[x + 1,(t) => t + c]');
    expect(value.ops![0].latex).toBe('x+1');
  });

  test('read back where the names have other bindings, they read the module', () => {
    const json = valueOf('from "./poly.epsil" import p, f, h\n[p, f, h]')
      .json as MathJsonExpression[];
    inReaderScope(() => {
      // `x` stays the free name of the module, not the `x` of the reader.
      expect(ce.box(json[1]).evaluate().toString()).toBe('x + 1');
      // `f` reads the `c` of the module (5), not the `c` of the reader (7).
      expect(ce.box(['Apply', json[2], 1]).evaluate().toString()).toBe('6');
      // `h` calls the constant `fv` of the module, not the reader's `fv`.
      expect(ce.box(['Apply', json[3], 1]).evaluate().toString()).toBe('6');
    });
  });

  test('a call of a function of the module is written with the module', () => {
    const value = valueOf(
      'from "./poly.epsil" import g\nconst h = (t) => g(t) + 1\nh'
    );
    expect(JSON.stringify(value.json)).toBe(
      `["Function",["Block",["Add",["Apply",["Module","g","'/poly.epsil'"],"t"],1]],"t"]`
    );
    inReaderScope(() => {
      expect(ce.box(['Apply', value.json, 2]).evaluate().toString()).toBe('11');
      const call = ce.box(['Apply', ['Module', 'g', "'/poly.epsil'"], 'y']);
      expect(call.subs({ y: 3 }).evaluate().json).toBe(15);
      // The canonical form of its structural form is bound to the module.
      expect(call.structural.canonical.subs({ y: 3 }).evaluate().json).toBe(15);
    });
  });

  test('a call whose head is a free name of the module is written with the module', () => {
    const value = valueOf('from "./poly.epsil" import q\nq');
    expect(JSON.stringify(value.json)).toBe(
      `["Apply",["Module","u","'/poly.epsil'"],["Module","x","'/poly.epsil'"]]`
    );
    inReaderScope(() =>
      expect(ce.box(value.json).evaluate().toString()).toBe('u(x)')
    );
  });

  // CE-2694: the MathJSON of a node writes the structural forms of its
  // operands, and the structural form of the call lost the module.
  test('a call whose head is a free name of the module keeps the module in a list', () => {
    const value = valueOf(
      'from "./poly.epsil" import q, w\nfunction u(t) { t * 1000 }\n[q, q + 0, w(2), w]'
    );
    const call = (arg: MathJsonExpression): MathJsonExpression => [
      'Apply',
      ['Module', 'u', "'/poly.epsil'"],
      arg,
    ];
    const x: MathJsonExpression = ['Module', 'x', "'/poly.epsil'"];
    const expected: MathJsonExpression = [
      'List',
      call(x),
      call(x),
      ['Add', 1, call(2)],
      ['Function', ['Block', ['Add', call('t'), 1]], 't'],
    ];
    expect(value.json).toEqual(expected);
    // The canonical form of the structural form is the call of the module.
    expect(value.structural.canonical.json).toEqual(expected);
    inReaderScope(() => {
      expect(ce.box(value.json).evaluate().toString()).toBe(
        '[u(x),u(x),1 + u(2),(t) => u(t) + 1]'
      );
      expect(ce.box(['Apply', expected[4], 2]).evaluate().toString()).toBe(
        '1 + u(2)'
      );
    });
  });

  test('a call of a free name of the module read from MathJSON keeps the module in a list', () => {
    valueOf('from "./poly.epsil" import p\np');
    inReaderScope(() => {
      const call = ['Apply', ['Module', 'u', "'/poly.epsil'"], 'y'];
      const list = ce.box(['List', call, 1]);
      expect(list.json).toEqual(['List', call, 1]);
      expect(list.structural.canonical.json).toEqual(['List', call, 1]);
    });
  });

  test('a name imported under another name is written with its name in the module', () => {
    const value = valueOf('from "./renamed.epsil" import k\nk');
    expect(JSON.stringify(value.json)).toBe(
      `["Function",["Block",["Add","t",["Module","offset","'/offset.epsil'"]]],"t"]`
    );
    inReaderScope(() =>
      expect(ce.box(['Apply', value.json, 1]).evaluate().json).toBe(6)
    );
  });

  test('an engine with no such module reads the error module-not-loaded', () => {
    valueOf('from "./poly.epsil" import p\np');
    const other = new ComputeEngine();
    expect(other.box(['Module', 'x', "'/poly.epsil'"]).json).toEqual([
      'Error',
      "'module-not-loaded'",
      "'/poly.epsil'",
    ]);
    expect(ce.box(['Module', 'x', "'/other.epsil'"]).json).toEqual([
      'Error',
      "'module-not-loaded'",
      "'/other.epsil'",
    ]);
  });

  test('a second operand that is not a string is still an error', () => {
    expect(ce.box(['Module', 'x', 3]).json).toEqual([
      'Module',
      'x',
      ['Error', "'unexpected-argument'", "'3'"],
    ]);
  });

  test('a substitution and an assumption read a free name by its name', () => {
    const p = valueOf('from "./poly.epsil" import p\np');
    expect(p.subs({ x: 3 }).evaluate().toString()).toBe('4');
    ce.pushScope();
    try {
      ce.assume(ce.parse('x > 0'));
      expect(p.isPositive).toBe(true);
    } finally {
      ce.popScope();
    }
  });

  test('a qualified callee boxed before the call keeps the module', () => {
    valueOf('from "./poly.epsil" import p\np');
    const name = (n: string) => ce.box(['Module', n, "'/poly.epsil'"]);
    inReaderScope(() => {
      // An operator of the module.
      expect(ce.box(['Apply', name('g'), 2]).evaluate().json).toBe(10);
      // A constant of the module that holds a function.
      expect(ce.box(['Apply', name('fv'), 1]).evaluate().json).toBe(6);
      // A free name of the module, not the reader's `u`.
      expect(
        ce
          .box(['Apply', name('u'), 2])
          .evaluate()
          .toString()
      ).toBe('u(2)');
    });
  });

  test('the structural form of a call of a module constant keeps the module', () => {
    valueOf('from "./poly.epsil" import p\np');
    inReaderScope(() => {
      const call = ce.box(['Apply', ['Module', 'fv', "'/poly.epsil'"], 'y']);
      expect(call.structural.canonical.subs({ y: 1 }).evaluate().json).toBe(6);
    });
  });

  test('a boxed callee keeps its module when another session loads the file again', () => {
    const run = (source: string) => {
      const session = createEpsilModuleSession(
        ce,
        memoryHost({ '/m.epsil': source }).host
      );
      const main = 'from "./m.epsil" import 函数\n函数(2)';
      const prep = session.prepare(main, { url: '/main.epsil' });
      ce.pushScope();
      try {
        return executeEpsil(ce, main, {
          url: '/main.epsil',
          resolveImport: prep.resolveImport,
        }).value.json;
      } finally {
        ce.popScope();
      }
    };
    const qualified: MathJsonExpression = [
      'Module',
      { sym: '函数' },
      "'/m.epsil'",
    ];
    expect(run('function 函数(t) { t * 5 }\nexport 函数')).toBe(10);
    const callee = ce.box(qualified);
    expect(ce.box(['Apply', callee, 2]).evaluate().json).toBe(10);
    // A second session registers its own scope under the same identity.
    expect(run('function 函数(t) { t * 7 }\nexport 函数')).toBe(14);
    expect(ce.box(['Apply', callee, 2]).evaluate().json).toBe(10);
    // MathJSON read now binds the later registration.
    expect(ce.box(['Apply', qualified, 2]).evaluate().json).toBe(14);
  });

  test('an imported name is written bare where its import is in scope', () => {
    const session = createEpsilModuleSession(ce, memoryHost(FILES).host);
    const main = 'from "./poly.epsil" import f\nf';
    const prep = session.prepare(main, { url: '/main.epsil' });
    ce.pushScope();
    try {
      executeEpsil(ce, main, {
        url: '/main.epsil',
        resolveImport: prep.resolveImport,
      });
      // The import view of `f` holds the definition of the module.
      expect(ce.symbol('f').json).toBe('f');
    } finally {
      ce.popScope();
    }
  });
});

describe('THE CHECK OF AN EDITOR', () => {
  const files: Record<string, string> = {
    '/geometry.epsil': [
      'from "./base.epsil" import unit',
      'export function area(r: real) -> real { unit * Pi * r^2 }',
      'export const k = 3',
    ].join('\n'),
    '/base.epsil': 'export const unit = 1',
    '/state.epsil': 'let n = 0\nexport n',
    '/noisy.epsil': 'print("hello")\nexport const m = random()',
    '/shapes.epsil': [
      'export type Point = tuple<x: real, y: real>',
      'export protocol Shape { function area(self) -> real }',
      'type Square = tuple<side: real>',
      'type Square is Shape {',
      '  function area(self: Square) -> real { self.side^2 }',
      '}',
      'export function unitSquare() -> Square { Square(1) }',
      'export area',
    ].join('\n'),
    '/relay.epsil':
      'from "./shapes.epsil" import Point as P, Shape\nexport P, Shape',
  };

  /** The problems of the checker and of the static check of `main`. */
  function check(
    main: string,
    checker = createEpsilModuleChecker(ce, memoryHost(files).host)
  ) {
    const { diagnostics, resolveImport } = checker.check(main, {
      url: '/main.epsil',
    });
    const statics = checkEpsil(ce, main, {
      url: '/main.epsil',
      resolveImport,
    }).diagnostics;
    return {
      modules: diagnostics.map((d) => epsilDiagnosticMessage(d)),
      statics: statics.map((d) => epsilDiagnosticMessage(d)),
    };
  }

  test('an imported name has the type that the module gives it', () => {
    expect(
      check('from "./geometry.epsil" import area, k\narea(2) + k')
    ).toEqual({ modules: [], statics: [] });
    expect(check('from "./geometry.epsil" import area\narea("x")').statics)
      .toMatchInlineSnapshot(`
      [
        "Expected \`real\`, got \`string\`",
      ]
    `);
    expect(check('from "./geometry.epsil" import all\nk + "a"').statics)
      .toMatchInlineSnapshot(`
      [
        "Expected \`number\`, got \`string\`",
      ]
    `);
  });

  test('a problem of a module is reported at the import', () => {
    expect(check('from "./state.epsil" import n\nn').modules)
      .toMatchInlineSnapshot(`
      [
        "\`n\` of the module \`/state.epsil\` keeps a value that can change, or a function that is not written as a function literal at the top level: a variable, an array, an object, a closure, a list of functions, a lazy collection such as \`map(…)\`. A module keeps only constants, functions, and lists of values",
      ]
    `);
  });

  test('no module runs: rules M3 to M6 are not checked', () => {
    const before = ce.context.lexicalScope;
    expect(check('from "./noisy.epsil" import m\nm')).toEqual({
      modules: [],
      statics: [],
    });
    expect(ce.context.lexicalScope).toBe(before);
  });

  test('an imported type and protocol are checked as a run checks them', () => {
    for (const source of ['./shapes.epsil', './relay.epsil']) {
      const point = source === './shapes.epsil' ? 'Point' : 'P';
      expect(
        check(
          [
            `from "${source}" import ${point}, Shape`,
            'from "./shapes.epsil" import area, unitSquare',
            `const p = ${point}(1, 2)`,
            `function norm(q: ${point}) -> real { q.x + q.y }`,
            'type Circle = tuple<r: real>',
            'type Circle is Shape { function area(self: Circle) -> real { self.r } }',
            '[norm(p), area(unitSquare()), area(Circle(2)), unitSquare().area()]',
          ].join('\n')
        )
      ).toEqual({ modules: [], statics: [] });
    }
    // The check gives the diagnostics of the check of a program whose
    // modules ran: a wrong use of an imported type is reported, and a
    // conformance of an imported type (SR4) is refused when it runs.
    for (const main of [
      'from "./shapes.epsil" import Point\nfunction f(q: Point) -> real { q.x }\nf(1)',
      'from "./shapes.epsil" import Point, Shape\ntype Point is Shape { function area(self: Point) -> real { 1 } }',
    ]) {
      const engine = new ComputeEngine();
      const prepared = createEpsilModuleSession(
        engine,
        memoryHost(files).host
      ).prepare(main, { url: '/main.epsil' });
      const expected = checkEpsil(engine, main, {
        url: '/main.epsil',
        resolveImport: prepared.resolveImport,
      }).diagnostics.map((d) => epsilDiagnosticMessage(d));
      expect(check(main)).toEqual({ modules: [], statics: expected });
    }
    expect(
      check(
        'from "./shapes.epsil" import Point\nfunction f(q: Point) -> real { q.x }\nf(1)'
      ).statics
    ).toHaveLength(1);
  });

  test('completion of an imported type, hover of an imported protocol', () => {
    const checker = createEpsilModuleChecker(ce, memoryHost(files).host);
    const head = 'from "./shapes.epsil" import Point as Pt\n';
    const { resolveImport } = checker.check(`${head}1`, { url: '/main.epsil' });
    const options = { url: '/main.epsil', resolveImport };
    const source = `${head}function f(q: P`;
    const labels = epsilCompletions(
      ce,
      source,
      source.length,
      options
    ).items.map((i) => i.label);
    expect(labels).toContain('Pt');
    // The item of a protocol is a type.
    const protocol = 'from "./shapes.epsil" import Shape\n1';
    const { resolveImport: shapes } = checker.check(protocol, {
      url: '/main.epsil',
    });
    expect(
      epsilHover(ce, protocol, protocol.indexOf('Shape') + 1, {
        url: '/main.epsil',
        resolveImport: shapes,
      })
    ).toEqual(
      expect.objectContaining({ kind: 'type', detail: 'protocol Shape' })
    );
  });

  describe('a generic function that a module exports (CE-3748)', () => {
    const GEN = 'export function id(x: T) -> T where T { x }\n';

    /** The checker and the run on `main`, with the module `/gen.epsil`. */
    function checkAndRun(main: string, gen = GEN) {
      const modules = { '/gen.epsil': gen };
      const checked = check(
        main,
        createEpsilModuleChecker(ce, memoryHost(modules).host)
      );
      return { checked, ran: runProgram(modules, main) };
    }

    test('the witness: `epsil check` gives no error, and the run gives 3', () => {
      const main = 'from "./gen.epsil" import id\nid(3)\n';
      const { diagnostics } = checkSource(main, '/main.epsil', {
        moduleHost: memoryHost({ '/gen.epsil': GEN }).host,
      });
      expect(diagnostics).toEqual([]);
      const { checked, ran } = checkAndRun(main);
      expect(checked).toEqual({ modules: [], statics: [] });
      expect(ran.problems).toEqual([]);
      expect(ran.value).toBe('3');
    });

    test('the application program `robot-kinematics` has no error', () => {
      const path = join(__dirname, 'applications/robot-kinematics/main.epsil');
      const { diagnostics } = checkSource(readFileSync(path, 'utf8'), path, {
        moduleHost: nodeModuleHost(process.cwd()),
      });
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    });

    test.each([
      ['an alias', 'from "./gen.epsil" import id as same\nsame(3)', GEN],
      ['`import all`', 'from "./gen.epsil" import all\nid(3)', GEN],
      ['a namespace', 'import "./gen.epsil" as g\ng::id(3)', GEN],
      [
        'an export list',
        'from "./gen.epsil" import same\nsame(3)',
        'function id(x: T) -> T where T { x }\nexport id as same',
      ],
      [
        'the name of a library function',
        'from "./gen.epsil" import solve\nsolve(3)',
        'export function solve(x: T) -> T where T { x }',
      ],
    ])('%s', (_, main, gen) => {
      const { checked, ran } = checkAndRun(main, gen);
      expect(checked).toEqual({ modules: [], statics: [] });
      expect(ran.value).toBe('3');
    });

    test('a call has the type that the arguments give it', () => {
      expect(
        checkAndRun('from "./gen.epsil" import id\nid("a") + 1').checked.statics
      ).toEqual(['Expected `number`, got `string`']);
      expect(
        checkAndRun('from "./gen.epsil" import id\nid(3, 4)').checked.statics
      ).toEqual(['Unexpected argument']);
      // A bound of the type variable.
      expect(
        checkAndRun(
          'from "./gen.epsil" import id\nid("a")',
          'export function id<T: number>(x: T) -> T { x }'
        ).checked.statics
      ).toEqual(['Expected `number`, got `string`']);
    });

    test('a definition that the run refuses is not importable', () => {
      const { checked, ran } = checkAndRun(
        'from "./gen.epsil" import r\nr(1)',
        'export function r(x: T) pure -> T where T { random(); x }'
      );
      expect(checked.statics).toEqual([
        '`r` cannot be imported from `./gen.epsil`',
      ]);
      expect(ran.problems).toHaveLength(1);
    });
  });

  describe('an error of the static check of a module (CE-4082)', () => {
    const TWO =
      'function id(x: T) -> T where T { x }\nfunction id(x: integer) { 3 }\n';
    const REFUSED =
      'generic clause unsupported — `id` is defined by a generic function; it cannot be extended with clauses';

    test('the witness: the check gives the error of the run', () => {
      const modules = { '/two.epsil': `${TWO}export id` };
      const main = 'from "./two.epsil" import id\nid(4)\n';
      const { diagnostics } = checkSource(main, '/main.epsil', {
        moduleHost: memoryHost(modules).host,
      });
      const text = `The module \`/two.epsil\` cannot be loaded: ${REFUSED}`;
      expect(diagnostics.map((d) => epsilDiagnosticMessage(d))).toEqual([text]);
      expect(diagnostics[0].notes!.map((n) => n.message)).toEqual([
        'in `/two.epsil`, line 2, column 1',
      ]);
      expect(runProgram(modules, main).problems.map((p) => p.text)).toEqual([
        text,
      ]);
    });

    test('one report for two imports, and through another module', () => {
      const modules = {
        '/two.epsil': `${TWO}export const k = 1\nexport id`,
        '/via.epsil': 'from "./two.epsil" import k\nexport k as m',
      };
      const main =
        'from "./via.epsil" import m\nfrom "./two.epsil" import k, id\nm + k';
      const checker = createEpsilModuleChecker(ce, memoryHost(modules).host);
      // The second check reads the interfaces that the first one kept.
      for (const _ of [1, 2]) {
        const { diagnostics, failedImports } = checker.check(main, {
          url: '/main.epsil',
        });
        expect(diagnostics.map((d) => epsilDiagnosticMessage(d))).toEqual([
          `The module \`/two.epsil\` cannot be loaded: ${REFUSED}`,
        ]);
        expect(diagnostics[0].notes!.map((n) => n.message)).toEqual([
          'in `/two.epsil`, line 2, column 1',
          'in `/via.epsil`, line 1, column 27',
        ]);
        expect(failedImports).toHaveLength(3);
      }
      expect(runProgram(modules, main).problems.map((p) => p.text)).toEqual([
        `The module \`/two.epsil\` cannot be loaded: ${REFUSED}`,
      ]);
    });

    test('another static error, and the names keep their types', () => {
      const modules = {
        '/bad.epsil':
          'export function f(x: real) -> real { x }\nexport const k = f("a")',
      };
      const main = 'from "./bad.epsil" import f\nf("b")';
      const checked = check(
        main,
        createEpsilModuleChecker(ce, memoryHost(modules).host)
      );
      const text =
        'The module `/bad.epsil` cannot be loaded: expected `real`, got `string` at `a`';
      expect(checked).toEqual({
        modules: [text],
        statics: ['Expected `real`, got `string`'],
      });
      expect(runProgram(modules, main).problems.map((p) => p.text)).toEqual([
        text,
      ]);
    });

    test('a corrected module has no error at the next check', () => {
      const edited = { '/two.epsil': `${TWO}export id` };
      const checker = createEpsilModuleChecker(ce, memoryHost(edited).host);
      const main = 'from "./two.epsil" import id\nid(4)';
      expect(check(main, checker).modules).toHaveLength(1);
      edited['/two.epsil'] = 'export function id(x: T) -> T where T { x }';
      expect(check(main, checker)).toEqual({ modules: [], statics: [] });
    });
  });

  test('the records of an interface stay out of the engine', () => {
    const names = Object.keys(ce._typeRegistry).length;
    const protocols = Object.keys(ce._protocolRegistry).length;
    check('from "./shapes.epsil" import Point\nPoint(1, 2)');
    expect(Object.keys(ce._typeRegistry).length).toBe(names);
    expect(Object.keys(ce._protocolRegistry).length).toBe(protocols);
    expect(ce._typeResolver.resolve('Point')).toBeUndefined();
  });

  test('an interface is kept while its source and its imports are the same', () => {
    const edited = { ...files };
    const { host, reads } = memoryHost(edited);
    const checker = createEpsilModuleChecker(ce, host);
    const scopeOf = () => {
      const answer = checker
        .check('from "./geometry.epsil" import k\nk', { url: '/main.epsil' })
        .resolveImport({ specifier: './geometry.epsil', name: 'k' });
      return answer !== undefined && 'scope' in answer
        ? answer.scope
        : undefined;
    };
    const first = scopeOf();
    expect(first).toBeDefined();
    expect(scopeOf()).toBe(first);
    // Each check reads the sources again.
    expect(reads.get('/geometry.epsil')).toBe(2);
    // An edit of a module that the module imports builds its interface
    // again.
    edited['/base.epsil'] = 'export const unit = 2';
    const third = scopeOf();
    expect(third).toBeDefined();
    expect(third).not.toBe(first);
  });
});

describe('NAMESPACE IMPORTS', () => {
  const files: Record<string, string> = {
    '/shapes.epsil': [
      'export type Point = tuple<x: real, y: real>',
      'export protocol Shape {',
      '  function area(self) -> real',
      '  readonly label: string',
      '}',
      'type Square = tuple<side: real>',
      'type Square is Shape {',
      '  function area(self: Square) -> real { self.side^2 }',
      '  get label(self: Square) -> string { "square" }',
      '}',
      'export function square(side: real) -> Square { Square(side) }',
      'export area',
      'const tau = 2 * pi',
      'export function circleArea(r) { pi * r^2 }',
    ].join('\n'),
  };
  const head = 'import "./shapes.epsil" as g\n';

  /** The value and the diagnostics of the run of `body` after `head`. */
  function run(body: string) {
    const result = runProgram(files, head + body);
    expect(result.problems).toEqual([]);
    return { value: result.value, diagnostics: result.diagnostics };
  }

  /** The diagnostics of the check of `body` after `head` in an editor. */
  function check(body: string): string[] {
    const checker = createEpsilModuleChecker(ce, memoryHost(files).host);
    const { diagnostics, resolveImport } = checker.check(head + body, {
      url: '/main.epsil',
    });
    expect(diagnostics).toEqual([]);
    return checkEpsil(ce, head + body, {
      url: '/main.epsil',
      resolveImport,
    }).diagnostics.map((d) => epsilDiagnosticMessage(d));
  }

  test('`g::name` reads a value, a type, a constructor and a member', () => {
    expect(run('g::circleArea(2)')).toEqual({
      value: '4pi',
      diagnostics: [],
    });
    expect(
      run('function f(p: g::Point) -> real { p.x + p.y }\nf(g::Point(3, 4))')
    ).toEqual({ value: '7', diagnostics: [] });
    expect(run('const q: g::Point = g::Point(1, 2)\nq.y').value).toBe('2');
    expect(run('g::area(g::square(3))').value).toBe('9');
    expect(run('g::square(3).area()').value).toBe('9');
    // A value of a type of the module needs no import of the type.
    expect(run('g::Point(1, 2)')).toEqual({
      value: 'Point(1, 2)',
      diagnostics: [],
    });
  });

  test('a misspelled type of a namespace in a parameter is an error', () => {
    // The error of the last statement is its value.
    expect(run('function f(p: g::Nope) { p }\nf(1)')).toEqual({
      value:
        'Error(ErrorCode("invalid-type-annotation", "Unknown type `g::Nope`"), "\\"g::Nope\\"")',
      diagnostics: [],
    });
    expect(
      run('const h = (p: list<g::Nope>) => p\nconst r = h([1])\n2').diagnostics
    ).toEqual([
      'Invalid type annotation: Unknown type `g::Nope` at `"list<g::Nope>"`',
    ]);
  });

  test('a misspelled return type of a namespace is an error (CE-2898)', () => {
    expect(run('function f(p) -> g::Nope { p }\nf(1)')).toEqual({
      value:
        'Error(ErrorCode("invalid-type-annotation", "Unknown type `g::Nope`"), "\\"g::Nope\\"")',
      diagnostics: [],
    });
    expect(
      run('function h(p) -> list<g::Nope> { p }\nconst r = h([1])\n2')
        .diagnostics
    ).toEqual([
      'Invalid type annotation: Unknown type `g::Nope` at `"list<g::Nope>"`',
    ]);
    // A return type of the namespace that resolves.
    expect(
      run('function f(p) -> g::Point { p }\nf(g::Point(1, 2))').value
    ).toBe('Point(1, 2)');
  });

  test('a protocol of a namespace in a type test', () => {
    // The parser cannot tell a protocol of a module from a type: the engine
    // reads `MatchesType(x, "g::Shape")` as `Conforms(x, "g::Shape")`.
    const [value] = parseEpsil(`${head}g::square(1) is g::Shape`);
    expect(JSON.stringify(value)).toContain('"MatchesType"');
    expect(
      run(
        '[g::square(1) is g::Shape, g::Point(1, 2) is g::Shape, g::Point(1, 2) is g::Point]'
      ).value
    ).toBe('[True,False,True]');
  });

  test('a value of a type of a module that the program does not name', () => {
    // `Square` is private to the module: the value has its type all the same.
    const { problems, value } = runProgram(
      files,
      'from "./shapes.epsil" import square, Shape\nconst s = square(2)\ns is Shape'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('True');
  });

  test('a type pattern of a `match` reads a type of the module', () => {
    const cases = 'p: g::Point => p.x\n  _ => 0';
    expect(run(`match g::Point(1, 2) {\n  ${cases}\n}`).value).toBe('1');
    // The same with the type imported by its name, and under an alias.
    for (const [head, local] of [
      ['from "./shapes.epsil" import Point', 'Point'],
      ['from "./shapes.epsil" import Point as P', 'P'],
    ]) {
      ce = new ComputeEngine();
      const { problems, value } = runProgram(
        files,
        `${head}\nmatch ${local}(1, 2) {\n  p: ${local} => p.x\n  _ => 0\n}`
      );
      expect(problems).toEqual([]);
      expect(value).toBe('1');
    }
  });

  test('a string interpolation reads a namespace', () => {
    expect(run('"r: {g::circleArea(1)}"')).toEqual({
      value: '"r: pi"',
      diagnostics: [],
    });
  });

  test('the check of an editor reads a protocol of the module', () => {
    // A member and a property of a protocol of the module, through the
    // namespace and through a plain import: the static type of the call is
    // the type of the requirement.
    for (const [h, call] of [
      [head, 'g::square(2)'],
      ['from "./shapes.epsil" import square, Shape\n', 'square(2)'],
    ]) {
      ce = new ComputeEngine();
      const checker = createEpsilModuleChecker(ce, memoryHost(files).host);
      const source = `${h}const t: string = ${call}.area()\nconst u: real = ${call}.label`;
      const { resolveImport } = checker.check(source, { url: '/main.epsil' });
      const messages = checkEpsil(ce, source, {
        url: '/main.epsil',
        resolveImport,
      }).diagnostics.map((d) => epsilDiagnosticMessage(d));
      expect(messages).toEqual([
        expect.stringMatching(
          /of type `real` is not compatible with the declared type `string`/
        ),
        expect.stringMatching(
          /of type `string` is not compatible with the declared type `real`/
        ),
      ]);
    }
  });

  test('a call of a name that a namespace exports, without `g::`', () => {
    const more = { ...files, '/io.epsil': 'export function puts(x) { x }' };
    // The namespace binds `io::puts` and `g::square`, not `puts` and
    // `square`: a call of the bare name is a call of an unknown function.
    expect(
      runProgram(more, 'import "./io.epsil" as io\nputs(1)').diagnostics
    ).toEqual(['There is no function `puts`. Did you mean `print`?']);
    // A call of the module beside a bare call in one statement.
    expect(
      runProgram(more, 'import "./io.epsil" as io\n[io::puts(1), puts(2)]')
        .diagnostics
    ).toEqual(['There is no function `puts`. Did you mean `print`?']);
    expect(runProgram(files, `${head}square(2)`).diagnostics).toEqual([
      'Unknown function `square`. Did you mean `Square`?',
    ]);
  });

  test('a later program that binds `g` again replaces the namespace', () => {
    const more = { ...files, '/other.epsil': 'export const unit = 1' };
    const session = createEpsilModuleSession(ce, memoryHost(more).host);
    expect(runProgram(more, `${head}g::Point(1, 2)`, session).value).toBe(
      'Point(1, 2)'
    );
    const other = 'import "./other.epsil" as g\n';
    // `other.epsil` exports no `Point`: `g::Point` is not the one of the
    // namespace of the first program, as a type or as a value.
    expect(
      runProgram(more, `${other}const q: g::Point = [1, 2]`, session).value
    ).toContain('Unknown type `g::Point`');
    expect(runProgram(more, `${other}g::Point(1, 2)`, session)).toEqual({
      problems: [],
      value: 'Error(ErrorCode("import-not-exported", "Point", "g"))',
      diagnostics: [
        '`g` does not export `Point`. A module exports a name with `export`',
      ],
    });
    expect(runProgram(more, `${other}g::unit`, session).value).toBe('1');
    // A plain import of a value named `g` replaces the namespace and its
    // members.
    runProgram(more, `${head}g::Point(1, 2)`, session);
    expect(
      runProgram(
        more,
        'from "./other.epsil" import unit as g\nconst q: g::Point = [1, 2]\nq',
        session
      ).diagnostics
    ).toEqual([expect.stringContaining('Unknown type `g::Point`')]);
    // A declaration of `g` replaces the namespace and its members.
    runProgram(more, `${head}g::Point(1, 2)`, session);
    expect(
      runProgram(more, 'const g = 5\nconst q: g::Point = [1, 2]\nq', session)
        .diagnostics
    ).toEqual([expect.stringContaining('Unknown type `g::Point`')]);
    runProgram(more, `${head}g::Point(1, 2)`, session);
    expect(
      runProgram(more, 'const g = 5\ng::circleArea(1)', session).diagnostics
    ).toEqual([
      'There is no module `g`. A module is `std`, or a namespace that the program imports: `import "./g.epsil" as g`',
    ]);
    expect(
      runProgram(more, 'const q: g::Point = [1, 2]', session).diagnostics
    ).toEqual(['Unknown type `g::Point`']);
    // Completion lists a member of a namespace after `g::` only.
    const labels = epsilCompletions(ce, 'g', 1).items.map((i) => i.label);
    expect(labels.filter((l) => l.includes('::'))).toEqual([]);
  });

  test('a local `g` does not hide the namespace `g`', () => {
    // The qualifier of `g::` names the namespace that the program imports,
    // as `std::` names the library.
    expect(
      run(
        'function f(g) {\n  const q: g::Point = g::Point(g, 2)\n  g::circleArea(q.x)\n}\nf(1)'
      )
    ).toEqual({ value: 'pi', diagnostics: [] });
  });

  test('a resolver that answers a member with its scope only', () => {
    // The name of the member in its module is the requested name.
    const session = createEpsilModuleSession(ce, memoryHost(files).host);
    const main = `${head}g::circleArea(1) + g::square(2).side`;
    const prep = session.prepare(main, { url: '/main.epsil' });
    expect(prep.diagnostics).toEqual([]);
    const result = executeEpsil(ce, main, {
      url: '/main.epsil',
      resolveImport: (request) => {
        const answer = prep.resolveImport(request);
        return answer !== undefined && 'scope' in answer
          ? { scope: answer.scope }
          : answer;
      },
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe('2 + pi');
  });

  test('a namespace imports no name', () => {
    expect(run('circleArea(2)').value).toBe('circleArea(2)');
  });

  test('a namespace is not a value', () => {
    for (const body of ['g', 'g.circleArea', 'print(g)']) {
      ce = new ComputeEngine();
      expect(run(body).diagnostics).toEqual([
        '`g` is a namespace, not a value. Read a name that its module exports as `g::name`',
      ]);
    }
    // A parameter `g` is a value.
    ce = new ComputeEngine();
    expect(run('function f(g) { g + 1 }\nf(2)')).toEqual({
      value: '3',
      diagnostics: [],
    });
  });

  test('`g::name` reads only an exported name', () => {
    expect(run('g::tau').diagnostics).toEqual([
      '`g` does not export `tau`. A module exports a name with `export`',
    ]);
    // A type that the module does not export is not a type of the program.
    ce = new ComputeEngine();
    expect(run('const q: g::Square = g::square(1)\nq').diagnostics).toEqual([
      expect.stringContaining('Unknown type `g::Square`'),
    ]);
  });

  test('a module name that the program does not import', () => {
    expect(runProgram(files, `${head}h::x`).diagnostics).toEqual([
      'There is no module `h`. A module is `std`, or a namespace that the program imports: `import "./h.epsil" as h`',
    ]);
  });

  test('a namespace and a declaration of the same name conflict', () => {
    expect(runProgram(files, `${head}const g = 1\ng`).diagnostics).toEqual([
      expect.stringContaining('`g` is imported'),
    ]);
  });

  test('the check of an editor reads the namespace as a run does', () => {
    expect(
      check(
        [
          'function f(p: g::Point) -> real { p.x }',
          'f(g::Point(1, 2)) + g::area(g::square(2)) + g::circleArea(1)',
        ].join('\n')
      )
    ).toEqual([]);
    expect(check('function f(p: g::Point) -> real { p.x }\nf(1)')).toEqual([
      expect.stringContaining('Expected `Point (/shapes.epsil)`'),
    ]);
    expect(check('g::tau')).toEqual([
      '`g` does not export `tau`. A module exports a name with `export`',
    ]);
    expect(check('g + 1')).toEqual([
      '`g` is a namespace, not a value. Read a name that its module exports as `g::name`',
    ]);
  });

  test('completion after `g::` lists the exports of the module', () => {
    const checker = createEpsilModuleChecker(ce, memoryHost(files).host);
    const source = `${head}g::`;
    const { resolveImport } = checker.check(source, { url: '/main.epsil' });
    const items = epsilCompletions(ce, source, source.length, {
      resolveImport,
    }).items;
    expect(items.map((i) => i.label).sort()).toEqual([
      'Point',
      'Shape',
      'area',
      'circleArea',
      'square',
    ]);
    expect(items.find((i) => i.label === 'square')).toMatchObject({
      kind: 'function',
      detail: '(side: real) -> Square',
    });
  });

  test('`V::Add(…)` calls the function `Add` of the module (CE-3958)', () => {
    // The module's `Add` shadows the library operator: the qualified call is
    // a call of that function, with its clauses, not of the library `Add`.
    const vec = {
      '/vec.epsil': [
        'export type vec = tuple<x: real, y: real>',
        'function Add(a: vec, b: vec) -> vec { vec(a.x + b.x, a.y + b.y) }',
        'function Add(a: number, b: number) { std::Add(a, b) }',
        'function plus(a: vec, b: vec) -> vec { Add(a, b) }',
        'function Multiply(a: vec, b: vec) -> vec { vec(a.x, b.y) }',
        'export Add, plus, Multiply',
      ].join('\n'),
    };
    const result = runProgram(
      vec,
      'import "./vec.epsil" as V\nlet u = V::vec(1, 2)\n' +
        '[V::plus(u, u), V::Add(u, u), V::Add(1, 2)]'
    );
    expect(result.problems).toEqual([]);
    expect(result.diagnostics).toEqual([]);
    expect(result.value).toBe('[vec(2, 4),vec(2, 4),3]');
    // The operands keep their order: the module's `Multiply` does not
    // commute, and the library ordering of a product does not apply.
    const ordered = runProgram(
      vec,
      'import "./vec.epsil" as V\nlet u = V::vec(1, 2)\nlet w = V::vec(3, 4)\n' +
        '[V::Multiply(w, u), V::Multiply(u, w)]'
    );
    expect(ordered.problems).toEqual([]);
    expect(ordered.value).toBe('[vec(3, 2),vec(1, 4)]');
  });

  test.each([false, true])(
    'a qualified call of a module function with a spread argument (async: %s)',
    async (asynchronous) => {
      // The call `V::Add(...xs)` is an `Apply` of the qualified callee: when
      // the spread is spliced, the callee is boxed again as the module call,
      // with the module's clauses, in the order written. The importing
      // program has no `f`.
      const vec = {
        '/vec.epsil': [
          'export type vec = tuple<x: real, y: real>',
          'function Add(a: vec, b: vec) -> vec { vec(a.x + b.x, a.y + b.y) }',
          'function Add(a, b) { std::Add(a, b) }',
          'function Multiply(a: vec, b: vec) -> vec { vec(a.x, b.y) }',
          'function Multiply(a, b) { std::Multiply(a, b) }',
          'function f(a: vec, b: vec) -> vec { vec(a.x, b.y) }',
          'export Add, Multiply, f',
        ].join('\n'),
      };
      const main = [
        'import "./vec.epsil" as V',
        'let xs = (V::vec(1, 2), V::vec(3, 4))',
        'let ys = (V::vec(3, 4), V::vec(1, 2))',
        'function g(...zs) { [V::Add(...zs), V::Multiply(...zs), V::f(...zs)] }',
        '[V::Add(...xs), V::Multiply(...ys), V::f(...ys), g(...ys)]',
      ].join('\n');
      const session = createEpsilModuleSession(ce, memoryHost(vec).host);
      const prep = session.prepare(main, { url: '/main.epsil' });
      expect(prep.diagnostics).toEqual([]);
      const options = { url: '/main.epsil', resolveImport: prep.resolveImport };
      const result = asynchronous
        ? await executeEpsilAsync(ce, main, options)
        : executeEpsil(ce, main, options);
      expect(result.diagnostics).toEqual([]);
      expect(result.value.toString()).toBe(
        '[vec(4, 6),vec(3, 2),vec(3, 2),[vec(4, 6),vec(3, 2),vec(3, 2)]]'
      );
    }
  );

  test('a spread in a call of a name that the module does not define (CE-3972)', () => {
    const { host } = memoryHost({
      '/m.epsil': 'export function k(...zs) { zork(...zs) }',
    });
    const main = 'import "./m.epsil" as M\nM::k(1, 2)';
    const prep = createEpsilModuleSession(ce, host).prepare(main, {
      url: '/main.epsil',
    });
    const result = executeEpsil(ce, main, {
      url: '/main.epsil',
      resolveImport: prep.resolveImport,
    });
    expect(result.value.json).toEqual([
      'Apply',
      ['Module', 'zork', "'/m.epsil'"],
      1,
      2,
    ]);
  });
});

describe('the editor functions after `import all` (CE-4119)', () => {
  const files = {
    '/lib.epsil': `export function haversine(a: real, b: real) -> real { a + b }
export function area(a: real) -> real { a }`,
    '/m.epsil': `/// The number of steps.
export function length(a: real) -> string { "a" }
export const pi = "three"
export const kk = 5
export type Point = tuple<x: real, y: real>
export protocol Shape { function size(self: Self) -> real }`,
  };
  /** The resolver of the imports of `source`, for an editor. */
  const editor = (source: string) => ({
    resolveImport: createEpsilModuleChecker(ce, memoryHost(files).host).check(
      source,
      { url: '/main.epsil' }
    ).resolveImport,
  });
  const hover = (source: string, name: string) =>
    epsilHover(ce, source, source.lastIndexOf(name) + 1, editor(source));
  const labelled = (source: string, label: string) =>
    epsilCompletions(ce, source, source.length, editor(source)).items.filter(
      (item) => item.label === label
    );

  test('hover describes each name from the module', () => {
    const source = `from "./lib.epsil" import all
haversine(1, 2) + area(3)
`;
    expect(hover(source, 'haversine')).toEqual({
      range: [30, 39],
      name: 'haversine',
      kind: 'function',
      detail: '(a: real, b: real) -> real',
    });
    expect(hover(source, 'area')).toEqual({
      range: [48, 52],
      name: 'area',
      kind: 'function',
      detail: '(a: real) -> real',
    });
  });

  test('completion offers a name that the program does not use yet', () => {
    for (const items of ['all', 'haversine, area'])
      expect(
        labelled(`from "./lib.epsil" import ${items}\nare`, 'area')
      ).toEqual([
        expect.objectContaining({
          kind: 'function',
          detail: '(a: real) -> real',
        }),
      ]);
  });

  test('completion offers one item for a name of the library', () => {
    expect(
      labelled('from "./lib.epsil" import all\nhaver', 'haversine')
    ).toEqual([
      expect.objectContaining({
        kind: 'function',
        detail: '(a: real, b: real) -> real',
      }),
    ]);
  });

  // The hover, the signature help and the completion at each offset of the
  // program, and its inlay hints.
  test.each([
    'length(2) + kk',
    '3 |> length',
    'function f(xs) { const n = length(2); n }\nf(1)',
    'let p: Point = Point(1, 2)\np.x',
    'function g(s: Shape) { s }',
    'do { let kk = "a"; kk }\nkk',
    '"{length(2)}" ++ pi',
    'cos(2)',
  ])('the answers for %j are those of a named import', (program) => {
    const answers = (items: string) => {
      const head = `from "./m.epsil" import ${items}\n`;
      const source = head + program;
      const options = editor(source);
      const result: unknown[] = [];
      for (let i = head.length; i <= source.length; i++) {
        const found = epsilHover(ce, source, i, options);
        const { items } = epsilCompletions(ce, source, i, options);
        result.push(
          found === null ? null : { ...found, range: undefined },
          epsilSignatureHelp(ce, source, i, options),
          items
        );
      }
      result.push(
        epsilInlayHints(ce, source, options).map(({ name, type }) => [
          name,
          type,
        ])
      );
      return result;
    };
    expect(answers('all')).toEqual(answers('length, pi, kk, Point, Shape'));
  });

  test('a type annotation completes an imported type', () => {
    expect(
      labelled('from "./m.epsil" import all\nlet p: Poi', 'Point')
    ).toEqual([expect.objectContaining({ kind: 'type' })]);
  });

  test('the documentation comment of the module is shown', () => {
    expect(
      hover('from "./m.epsil" import all\nlength(2)', 'length')
    ).toMatchObject({ description: ['The number of steps.'] });
  });

  test('a listed item gives the meaning of a name that `import all` has too', () => {
    const source =
      'from "./m.epsil" import kk as area\nfrom "./lib.epsil" import all\narea';
    expect(hover(source, 'area')).toMatchObject({ detail: 'integer' });
    expect(labelled(source, 'area')).toEqual([
      expect.objectContaining({ detail: 'integer' }),
    ]);
  });

  test('a declaration that conflicts with the import does not describe the name', () => {
    const source =
      'from "./lib.epsil" import all\nfunction area(s: string) { s }\narea';
    const detail = '(a: real) -> real';
    expect(hover(source, 'area')).toMatchObject({ kind: 'function', detail });
    expect(labelled(source, 'area')).toEqual([
      expect.objectContaining({ kind: 'function', detail }),
    ]);
  });

  test('a name of a source that does not resolve has no help', () => {
    const source = 'from "./nope.epsil" import all\narea(3)';
    expect(hover(source, 'area')).toBeNull();
  });
});
