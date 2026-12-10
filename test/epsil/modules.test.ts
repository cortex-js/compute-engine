/**
 * The loader of Epsil file modules (`src/epsil/modules.ts`,
 * `docs/plans/2026-12-10-ce2178-1-epsil-file-modules.md`), with a host
 * that serves files from memory.
 */
import { posix } from 'node:path';
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { epsilDiagnosticMessage } from '../../src/epsil/diagnostic-message';
import {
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

  test('`import all` and a declaration of an exported name conflict', () => {
    const { value } = runProgram(
      { '/g.epsil': 'export const two = 2' },
      `from "./g.epsil" import all
const two = 3
two`
    );
    expect(value).toContain('import-conflict');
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

  test('a module imported as a whole', () => {
    const { problems } = runProgram(
      { '/g.epsil': 'export const two = 2' },
      'import "./g.epsil" as g\n1'
    );
    expect(problems.map((p) => p.code)).toEqual([
      'unsupported-namespace-import',
    ]);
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

  test('M2: a type, a protocol or a conformance is refused', () => {
    for (const declaration of [
      'type point = tuple<real, real>',
      'protocol Area { function area(self: Self) -> number }',
    ]) {
      const { problems } = runProgram(
        { '/t.epsil': `${declaration}\nexport const k = 1` },
        'from "./t.epsil" import k\nk'
      );
      expect(problems.map((p) => p.code)).toEqual([
        'unsupported-module-declaration',
      ]);
    }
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

  test('M1: a typed constant is allowed', () => {
    const { problems, value } = runProgram(
      { '/c.epsil': 'export const k: real = 2' },
      'from "./c.epsil" import k\nk'
    );
    expect(problems).toEqual([]);
    expect(value).toBe('2');
  });

  test('M2: the target of a conformance is named', () => {
    const { problems } = runProgram(
      { '/t.epsil': 'type string is Hashable\nexport const k = 1' },
      'from "./t.epsil" import k\nk'
    );
    expect(problems.map((p) => p.code)).toEqual([
      'unsupported-module-declaration',
    ]);
    expect(problems[0].text).toContain('`string`');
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
    // The check resolves the specifier of a namespace import, which the
    // discovery skips: the first resolution throws.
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
    ).toEqual(['unsupported-namespace-import']);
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
