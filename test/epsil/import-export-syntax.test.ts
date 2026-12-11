import { parseEpsil } from '../../src/epsil/parse-epsil';
import { documentBindings } from '../../src/epsil/occurrences';
import { unusedBindingDiagnostics } from '../../src/epsil/unused-bindings';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';
import { formatEpsil, programInterface } from '../../src/epsil';
import { isWholeSourceItem } from '../../src/epsil/program-interface';
import { epsilHighlightTokens } from '../../src/epsil-highlight';

// The syntax of `import` and `export`
// (`docs/EPSIL-LANGUAGE-MODEL.md`, "Imports and exports"): the parser, its
// diagnostics, the serializer, the formatter, the highlighter and
// `programInterface()`. The engine operators are not exercised here.

/** A MathJSON node as plain JSON: no source offsets, a function as its
 * array, a symbol as its name, a number as a number. A string stays
 * `{str: …}`. */
function plain(x: unknown): unknown {
  return JSON.parse(
    JSON.stringify(x, (key, v) => (key === 'sourceOffsets' ? undefined : v)),
    (_key, v) =>
      v !== null && typeof v === 'object' && !Array.isArray(v)
        ? 'fn' in v
          ? v.fn
          : 'sym' in v
            ? v.sym
            : 'num' in v
              ? Number(v.num)
              : v
        : v
  );
}

/** The statements of the program `source`, as plain JSON. */
function statements(source: string): unknown[] {
  const [value, diagnostics] = parseEpsil(source);
  expect(diagnostics).toEqual([]);
  return (plain(value) as unknown[]).slice(1);
}

/** The diagnostic codes of `source`, with their range. */
function codes(source: string): [unknown, [number, number]][] {
  return parseEpsil(source)[1].map((d) => [
    Array.isArray(d.message) ? d.message[0] : d.message,
    [d.range[0], d.range[1]],
  ]);
}

/** The source of the program `source` after a parse and `serializeEpsil()`. */
function reserialized(source: string): string {
  const [value, diagnostics] = parseEpsil(source);
  expect(diagnostics).toEqual([]);
  return serializeEpsil(value);
}

/** The formatted text of `source`; fails when it is not formatted. */
function format(source: string, margin?: number): string {
  const result = formatEpsil(source, { margin });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.text;
}

describe('IMPORT: the forms', () => {
  test.each<[string, string, unknown]>([
    ['a bare import', 'import samples', ['Import', 'Nothing', 'samples']],
    [
      'a list',
      'import samples, gain as g',
      ['Import', 'Nothing', 'samples', ['Tuple', 'gain', 'g']],
    ],
    [
      'a list over two lines after a comma',
      'import a,\n  b',
      ['Import', 'Nothing', 'a', 'b'],
    ],
    [
      'a parenthesized list with a trailing comma',
      'import (\n  a,\n  b as c,\n)',
      ['Import', 'Nothing', 'a', ['Tuple', 'b', 'c']],
    ],
    [
      'from a specifier',
      'from "./geometry.epsil" import area',
      ['Import', { str: './geometry.epsil' }, 'area'],
    ],
    [
      'a raw string specifier',
      'from #"./a\\b"# import x',
      ['Import', { str: './a\\b' }, 'x'],
    ],
    [
      'all',
      'from "./geometry.epsil" import all',
      ['Import', { str: './geometry.epsil' }, 'All'],
    ],
    [
      'a name `all` in the verbatim form',
      'import `all`',
      ['Import', 'Nothing', 'all'],
    ],
    [
      'a name `all` in a list',
      'import x, all',
      ['Import', 'Nothing', 'x', 'all'],
    ],
    [
      'a name `All`, which is not the `All` of `import all`',
      'import All',
      ['Import', 'Nothing', ['Tuple', 'All', 'All']],
    ],
    [
      'verbatim names, `as` and `from` as names',
      'import `while` as `as`, from, as as b',
      [
        'Import',
        'Nothing',
        ['Tuple', 'while', 'as'],
        'from',
        ['Tuple', 'as', 'b'],
      ],
    ],
    [
      'the verbatim form of an active word',
      'import `import` as i',
      ['Import', 'Nothing', ['Tuple', 'import', 'i']],
    ],
    [
      'a whole source',
      'import "logo" as logo',
      ['Import', { str: 'logo' }, ['Tuple', 'default', 'logo', 'Whole']],
    ],
    [
      'a whole source with a raw string and a verbatim name',
      'import #"Sales "2026""# as `as`',
      ['Import', { str: 'Sales "2026"' }, ['Tuple', 'default', 'as', 'Whole']],
    ],
  ])('%s: `%s`', (_what, source, expected) => {
    expect(statements(source)).toEqual([expected]);
  });

  test('an `as` on the next line starts the next statement', () => {
    expect(statements('import a\nas = 2')).toEqual([
      ['Import', 'Nothing', 'a'],
      ['Assign', 'as', 2],
    ]);
  });

  test('the imports come before the other statements', () => {
    expect(statements('// header\nimport a\nimport b\nlet x = a + b')).toEqual([
      ['Import', 'Nothing', 'a'],
      ['Import', 'Nothing', 'b'],
      [
        'Declare',
        'x',
        ['Dictionary', ['KeyValuePair', 'value', ['Add', 'a', 'b']]],
      ],
    ]);
  });

  test('the range of an import statement and of its items', () => {
    const [value] = parseEpsil('from "./g" import a as b, c');
    const statement = (value as { fn: any[] }).fn[1];
    expect(statement.sourceOffsets).toEqual([0, 27]);
    expect(statement.fn[2].sourceOffsets).toEqual([18, 24]);
    expect(statement.fn[3].sourceOffsets).toEqual([26, 27]);
  });

  test('the range of a whole-source import: the item runs from the string', () => {
    const [value] = parseEpsil('import "logo" as logo');
    const statement = (value as { fn: any[] }).fn[1];
    expect(statement.sourceOffsets).toEqual([0, 21]);
    expect(statement.fn[1].sourceOffsets).toEqual([7, 13]);
    expect(statement.fn[2].sourceOffsets).toEqual([7, 21]);
  });

  test('a whole-source import and a list import of one program', () => {
    expect(
      statements('import "Sales 2026" as sales\nfrom "primes" import sieve')
    ).toEqual([
      ['Import', { str: 'Sales 2026' }, ['Tuple', 'default', 'sales', 'Whole']],
      ['Import', { str: 'primes' }, 'sieve'],
    ]);
  });
});

describe('EXPORT: the forms', () => {
  test.each<[string, string, unknown[]]>([
    ['a list', 'export a, b', [['Export', 'a', 'b']]],
    [
      'an alias',
      'export scaled as result',
      [['Export', ['Tuple', 'scaled', 'result']]],
    ],
    [
      'a verbatim name',
      'export `import` as i',
      [['Export', ['Tuple', 'import', 'i']]],
    ],
    [
      'export const',
      'export const k = 5',
      [
        [
          'Declare',
          'k',
          [
            'Dictionary',
            ['KeyValuePair', 'value', 5],
            ['KeyValuePair', 'constant', 'True'],
          ],
        ],
        ['Export', 'k'],
      ],
    ],
    [
      'export const with a type',
      'export const k: integer = 5',
      [
        [
          'Declare',
          'k',
          { str: 'integer' },
          [
            'Dictionary',
            ['KeyValuePair', 'value', 5],
            ['KeyValuePair', 'constant', 'True'],
          ],
        ],
        ['Export', 'k'],
      ],
    ],
    [
      'export const with a destructuring pattern',
      'export const (a, _, b) = (1, 2, 3)',
      [
        [
          'Declare',
          ['Tuple', 'a', '_', 'b'],
          [
            'Dictionary',
            ['KeyValuePair', 'value', ['Tuple', 1, 2, 3]],
            ['KeyValuePair', 'constant', 'True'],
          ],
        ],
        ['Export', 'a', 'b'],
      ],
    ],
  ])('%s: `%s`', (_what, source, expected) => {
    expect(statements(source)).toEqual(expected);
  });

  // Each spelling of a function definition: the definition, then an
  // `Export` of its name.
  test.each([
    'export function f(x) { 2x }',
    'export function f(x: real) -> real { 2x }',
    'export function f<T>(x: T) -> T { x }',
    'export f(x) = 2x',
    'export f(x) := 2x',
    'export f(0) = 1',
    'export hold function f(e) { e }',
    'export hold f(e) = e',
  ])('`%s`', (source) => {
    const [definition, exported] = statements(source);
    expect((definition as unknown[])[0]).toBe('DefineFunction');
    expect((definition as unknown[])[1]).toBe('f');
    expect(exported).toEqual(['Export', 'f']);
    // The same definition as without the prefix.
    expect(definition).toEqual(statements(source.slice('export '.length))[0]);
  });

  test('the declaration and its `Export` cover the statement from `export`', () => {
    const [value] = parseEpsil('let a = 1\nexport const k = 5');
    const [, , declaration, exported] = (value as { fn: any[] }).fn;
    expect(declaration.sourceOffsets).toEqual([10, 28]);
    expect(exported.sourceOffsets).toEqual([10, 28]);
    // The item is the name of the declaration.
    expect(exported.fn[1].sourceOffsets).toEqual([23, 24]);
  });

  test('a doc comment before `export` documents the function', () => {
    expect(
      plain(parseEpsil('/// Doubles.\nexport function f(x) { 2x }')[0])
    ).toEqual(
      plain(parseEpsil('/// Doubles.\nfunction f(x) { 2x }\nexport f')[0])
    );
  });

  test('an export list can come before the declaration', () => {
    expect(statements('import a\nexport k\nconst k = a')[1]).toEqual([
      'Export',
      'k',
    ]);
  });
});

describe('IMPORT and EXPORT: diagnostics', () => {
  test.each<[string, string, [unknown, [number, number]][]]>([
    [
      'an import in a block',
      'do { import a }',
      [['misplaced-import', [5, 13]]],
    ],
    [
      'an import in a function body',
      'function f() { import a\n a }',
      [['misplaced-import', [15, 23]]],
    ],
    [
      'an import in an interpolation',
      '"\\(import a)"',
      [['misplaced-import', [3, 11]]],
    ],
    [
      'an export in a block',
      'do { export a }',
      [['misplaced-export', [5, 11]]],
    ],
    [
      'export const in a block',
      'if true { export const k = 1 }',
      [['misplaced-export', [10, 16]]],
    ],
    [
      'an import after another statement',
      'let x = 1\nimport a',
      [['import-not-first', [10, 18]]],
    ],
    [
      'an import after an export',
      'export a\nimport a',
      [['import-not-first', [9, 17]]],
    ],
    [
      'import all without from',
      'import all',
      [['import-all-without-from', [0, 10]]],
    ],
    [
      'an interpolated specifier',
      'from "./\\(x).epsil" import a',
      [['invalid-import-specifier', [5, 19]]],
    ],
    [
      'a multi-line specifier',
      'from """\n  ./a.epsil\n  """ import a',
      [['invalid-import-specifier', [5, 26]]],
    ],
    ['an empty import list', 'import', [['empty-import-list', [0, 6]]]],
    ['empty parentheses', 'import ()', [['empty-import-list', [0, 9]]]],
    ['an empty export list', 'export', [['empty-export-list', [0, 6]]]],
    [
      'from without import',
      'from "./a.epsil" export a',
      [['literal-expected', [17, 23]]],
    ],
    [
      'a missing name after `as`',
      'import a as',
      [['symbol-expected', [11, 11]]],
    ],
    [
      'an unclosed list',
      'import (a, b',
      [['closing-bracket-expected', [7, 8]]],
    ],
    ['an active word as a name', 'import if', [['reserved-word', [7, 9]]]],
    [
      'a whole source without `as`',
      'import "logo"\nlogo',
      [['literal-expected', [7, 13]]],
    ],
    [
      'a whole source with a name instead of `as`',
      'import "logo" logo',
      [['literal-expected', [14, 18]]],
    ],
    [
      'a whole source with no name after `as`',
      'import "logo" as',
      [['symbol-expected', [16, 16]]],
    ],
    [
      'a whole source with an interpolated specifier',
      'import "\\(x)" as y',
      [['invalid-import-specifier', [7, 13]]],
    ],
    [
      'a whole source in a block',
      'do { import "a" as b }',
      [['misplaced-import', [5, 20]]],
    ],
    [
      'a whole source after another statement',
      'x = 1\nimport "a" as b',
      [['import-not-first', [6, 21]]],
    ],
    ['`import` in an expression', 'y = import', [['reserved-word', [4, 10]]]],
    ['`export` in an expression', 'f(export)', [['reserved-word', [2, 8]]]],
  ])('%s: `%s`', (_what, source, expected) => {
    expect(codes(source)).toEqual(expected);
  });

  test('a shebang, a comment and a pragma before the imports', () => {
    expect(codes('#!/usr/bin/env epsil\n// note\nimport a')).toEqual([]);
    expect(codes('#line\nimport a')).toEqual([]);
  });

  // A line break ends a list with no parentheses, so a new line cannot
  // complete `import`: the diagnostic is not `incomplete`.
  test('an empty list at the end of the input is not incomplete', () => {
    const incomplete = (source: string) =>
      parseEpsil(source)[1].map((d) => d.incomplete);
    expect(incomplete('import')).toEqual([undefined]);
    expect(incomplete('export')).toEqual([undefined]);
    expect(incomplete('import (a,')).toEqual([true]);
    expect(incomplete('import ()')).toEqual([undefined]);
    expect(incomplete('import\nlet x = 1')).toEqual([undefined]);
  });

  test('the statement after an error is parsed', () => {
    const [value, diagnostics] = parseEpsil('import\nlet x = 1');
    expect(diagnostics.map((d) => d.message)).toEqual([['empty-import-list']]);
    expect(plain(value)).toEqual([
      'Program',
      ['Declare', 'x', ['Dictionary', ['KeyValuePair', 'value', 1]]],
    ]);
  });

  test('`export type` declares the type and exports it', () => {
    const [program, diagnostics] = parseEpsil('export type T = integer');
    expect(diagnostics).toEqual([]);
    expect(plain(program)).toEqual([
      'Program',
      ['DeclareType', 'T', { str: 'integer' }],
      ['Export', 'T'],
    ]);
  });

  test('`export protocol` declares the protocol and exports it', () => {
    const [program, diagnostics] = parseEpsil(
      'export protocol P { function f(self: Self) -> real }'
    );
    expect(diagnostics).toEqual([]);
    expect(plain(program)).toEqual([
      'Program',
      expect.arrayContaining(['DeclareProtocol', 'P']),
      ['Export', 'P'],
    ]);
  });

  test('the combined form exports the type after its conformance', () => {
    const [program, diagnostics] = parseEpsil(
      'protocol P { function f(self: Self) -> real }\nexport type T = tuple<a: real> is P'
    );
    expect(diagnostics).toEqual([]);
    expect(
      (plain(program) as unknown[]).slice(2).map((s) => (s as unknown[])[0])
    ).toEqual(['DeclareType', 'DeclareConformance', 'Export']);
  });

  test('an export of a conformance is reported, and the conformance is kept', () => {
    const source =
      'protocol P { function f(self: Self) -> real }\ntype T = tuple<a: real>\nexport type T is P { function f(self: T) -> real { self.a } }';
    const at = source.indexOf('export');
    expect(codes(source)).toEqual([['invalid-export', [at, at + 6]]]);
    const [program] = parseEpsil(source);
    expect(
      (plain(program) as unknown[]).slice(1).map((s) => (s as unknown[])[0])
    ).toEqual(['DeclareProtocol', 'DeclareType', 'DeclareConformance']);
  });

  test('after `import all`, a type of unknown names is a sum type', () => {
    const [program, diagnostics] = parseEpsil(
      'from "./utils.epsil" import all\ntype Color = Red | Blue'
    );
    expect(diagnostics).toEqual([]);
    expect((plain(program) as unknown[])[2]).toEqual(
      expect.arrayContaining(['DeclareSumType'])
    );
  });

  test('a sum type exports its name, not its variants', () => {
    expect(
      (
        plain(
          parseEpsil('export type S = A(x: real) | B(y: real)')[0]
        ) as unknown[]
      )[2]
    ).toEqual(['Export', 'S']);
  });
});

describe('`from`, `as` and `all` are names outside these statements', () => {
  test.each([
    'from = 2',
    'let from = 2\nfrom + 1',
    'as = 3',
    'let as = 3\nas * 2',
    'all = 4',
    'let all = [1, 2]\nall[1]',
    'f(from, as, all)',
    'from("x")',
  ])('`%s`', (source) => {
    expect(codes(source)).toEqual([]);
  });

  test('`from` before a string on the next line is a name', () => {
    expect(statements('from\n"x"')).toEqual(['from', { str: 'x' }]);
  });
});

describe('IMPORT and EXPORT: serializeEpsil()', () => {
  test.each<[string, string]>([
    ['import samples', 'import samples'],
    ['import samples, gain as g', 'import samples, gain as g'],
    ['import (\n  a,\n  b as c,\n)', 'import a, b as c'],
    [
      'from "./geometry.epsil" import area',
      'from "./geometry.epsil" import area',
    ],
    ['from "./a\\"b" import all', 'from "./a\\"b" import all'],
    ['import `all`, x', 'import `all`, x'],
    ['import All', 'import All'],
    ['import x, all, `as` as `from`', 'import x, `all`, `as` as from'],
    ['import `import`, `while` as n', 'import `import`, `while` as n'],
    ['import "logo" as logo', 'import "logo" as logo'],
    ['import #"a"b"# as `all`', 'import "a\\"b" as `all`'],
    ['export a, b as c', 'export a, b as c'],
    ['export const k = 5', 'export const k = 5'],
    ['const k = 5\nexport k', 'export const k = 5'],
    ['export let v = 5', 'export let v = 5'],
    [
      'export const (a, _, b) = (1, 2, 3)',
      'export const (a, _, b) = (1, 2, 3)',
    ],
    ['export f(x) = 2x', 'export f(x) = 2x'],
    ['export function f(x) { 2x }', 'export function f(x) {2x}'],
    ['export hold function f(e) { e }', 'export hold function f(e) {e}'],
    [
      '/// Doubles.\nexport function f(x) { 2x }',
      '/// Doubles.\nexport function f(x) {2x}',
    ],
    // An export that does not follow the declaration of its names keeps the
    // list form.
    ['export k\nconst k = 5', 'export k\nconst k = 5'],
    ['const k = 5\nexport k as K', 'const k = 5\nexport k as K'],
    [
      'const k = 5\nconst j = 6\nexport k',
      'const k = 5\nconst j = 6\nexport k',
    ],
  ])('`%s`', (source, expected) => {
    const text = reserialized(source);
    expect(text).toBe(expected);
    // The text parses back to the same program.
    expect(plain(parseEpsil(text)[0])).toEqual(plain(parseEpsil(source)[0]));
  });
});

describe('IMPORT and EXPORT: the formatter', () => {
  test.each<[string, string]>([
    ['import samples,gain   as g', 'import samples, gain as g\n'],
    ['from   "./g.epsil"  import area', 'from "./g.epsil" import area\n'],
    ['from "./g.epsil" import all', 'from "./g.epsil" import all\n'],
    ['import   "logo"   as   logo', 'import "logo" as logo\n'],
    ['import (a,\n  b as c,\n)', 'import (a, b as c)\n'],
    ['import(a, b)', 'import (a, b)\n'],
    ['import `all`,`as` as `from`', 'import `all`, `as` as `from`\n'],
    ['export scaled as result,  b', 'export scaled as result, b\n'],
    ['export const threshold=0.5', 'export const threshold = 0.5\n'],
    [
      'export   function scale(xs) {   xs }',
      'export function scale(xs) { xs }\n',
    ],
    ['export f(x)=2x', 'export f(x) = 2x\n'],
    ['export hold f(e)=e', 'export hold f(e) = e\n'],
    [
      '/// Doubles.\nexport function f(x) { 2x }',
      '/// Doubles.\nexport function f(x) { 2x }\n',
    ],
    ['import a, // the first\n  b', 'import a, // the first\n  b\n'],
  ])('`%s`', (source, expected) => {
    expect(format(source)).toBe(expected);
  });

  test('a long list breaks after the commas', () => {
    const source =
      'import aaaaaaaaaa, bbbbbbbbbbbbbbbb as c, dddddddddddddd, eeeeeeeeeeeee';
    expect(format(source, 30)).toBe(
      'import aaaaaaaaaa,\n  bbbbbbbbbbbbbbbb as c,\n  dddddddddddddd,\n  eeeeeeeeeeeee\n'
    );
    expect(format(source.replace('import', 'export'), 30)).toBe(
      'export aaaaaaaaaa,\n  bbbbbbbbbbbbbbbb as c,\n  dddddddddddddd,\n  eeeeeeeeeeeee\n'
    );
  });

  test('a long parenthesized list has one item per line', () => {
    expect(
      format(
        'import (aaaaaaaaaa, bbbbbbbbbbbbbbbb as c, dddddddddddddd, eeeeeeeeeeeee)',
        30
      )
    ).toBe(
      'import (\n  aaaaaaaaaa,\n  bbbbbbbbbbbbbbbb as c,\n  dddddddddddddd,\n  eeeeeeeeeeeee,\n)\n'
    );
  });
});

describe('IMPORT and EXPORT: the highlighter', () => {
  /** The styled words of `source`, `text:style`. */
  function words(source: string): string[] {
    return epsilHighlightTokens(source)
      .filter(
        (t) =>
          t.style !== 'number' && /^[\w`]/.test(source.slice(t.start, t.end))
      )
      .map((t) => `${source.slice(t.start, t.end)}:${t.style}`);
  }

  test('the keywords of the statements', () => {
    expect(words('import a, b as c')).toEqual([
      'import:moduleKeyword',
      'a:variableName',
      'b:variableName',
      'as:moduleKeyword',
      'c:variableName',
    ]);
    expect(words('from "./g.epsil" import all')).toEqual([
      'from:moduleKeyword',
      'import:moduleKeyword',
      'all:moduleKeyword',
    ]);
    expect(words('export const k = 1')).toEqual([
      'export:moduleKeyword',
      'const:definitionKeyword',
      'k:variableName',
    ]);
    expect(words('export k as K')).toEqual([
      'export:moduleKeyword',
      'k:variableName',
      'as:moduleKeyword',
      'K:variableName',
    ]);
  });

  test('the `as` of a whole-source import', () => {
    expect(words('import "logo" as logo\nx as y')).toEqual([
      'import:moduleKeyword',
      'as:moduleKeyword',
      'logo:variableName',
      'x:variableName',
      'as:variableName',
      'y:variableName',
    ]);
  });

  test('`as` in a parenthesized list over several lines', () => {
    expect(words('import (\n  a as b,\n)\nx as y')).toEqual([
      'import:moduleKeyword',
      'a:variableName',
      'as:moduleKeyword',
      'b:variableName',
      'x:variableName',
      'as:variableName',
      'y:variableName',
    ]);
  });

  test('`from`, `as` and `all` elsewhere are names', () => {
    expect(words('from = 2; as = 3; all = 4')).toEqual([
      'from:variableName',
      'as:variableName',
      'all:variableName',
    ]);
  });
});

describe('programInterface()', () => {
  test('imports, exports, a re-export and the prefix form', () => {
    const source = [
      'import samples, gain as g', // 0..25
      'from "./geometry.epsil" import area', // 26..61
      'export const threshold = 0.5', // 62..90
      'export function scale(xs) { xs |> map(x => g * x) }',
      'const scaled = scale(samples)',
      'export scaled as result, area',
    ].join('\n');
    const result = programInterface(source);
    expect(result.diagnostics).toEqual([]);
    const at = (s: string, from = 0): [number, number] => {
      const i = source.indexOf(s, from);
      return [i, i + s.length];
    };
    expect(result.imports).toEqual([
      { name: 'samples', local: 'samples', range: at('samples') },
      { name: 'gain', local: 'g', range: at('gain as g') },
      {
        specifier: './geometry.epsil',
        specifierRange: at('"./geometry.epsil"'),
        name: 'area',
        local: 'area',
        range: at('area'),
      },
    ]);
    expect(result.exports).toEqual([
      {
        local: 'threshold',
        name: 'threshold',
        kind: 'value',
        range: at('threshold'),
      },
      { local: 'scale', name: 'scale', kind: 'value', range: at('scale') },
      {
        local: 'scaled',
        name: 'result',
        kind: 'value',
        range: at('scaled as result'),
      },
      {
        local: 'area',
        name: 'area',
        kind: 'value',
        range: at('area', source.lastIndexOf('area')),
      },
    ]);
  });

  test('the example of the documentation comment', () => {
    expect(
      programInterface('import gain as g\nexport const k = 2 * g')
    ).toEqual({
      imports: [{ name: 'gain', local: 'g', range: [7, 16] }],
      exports: [{ local: 'k', name: 'k', kind: 'value', range: [30, 31] }],
      diagnostics: [],
    });
  });

  test('the kind of each export: a type, a variant, a protocol, a value', () => {
    const source = [
      'export type Point = tuple<x: real, y: real>',
      'type Fig = Circle(r: real) | Rect(w: real)',
      'export protocol Shape { function area(self) -> real }',
      'export Fig, Circle as Round, area',
      'export const k = 1',
    ].join('\n');
    const result = programInterface(source);
    expect(result.diagnostics).toEqual([]);
    expect(result.exports.map((e) => [e.name, e.kind])).toEqual([
      ['Point', 'type'],
      ['Shape', 'protocol'],
      ['Fig', 'type'],
      ['Round', 'type'],
      ['area', 'value'],
      ['k', 'value'],
    ]);
  });

  test('import all, and a name All', () => {
    expect(
      programInterface('from "./g.epsil" import all\nimport All').imports
    ).toEqual([
      {
        specifier: './g.epsil',
        specifierRange: [5, 16],
        name: '*',
        local: '*',
        range: [24, 27],
      },
      { name: 'All', local: 'All', range: [35, 38] },
    ]);
  });

  test('a whole-source import', () => {
    const source = 'import "Sales 2026" as sales\nfrom "primes" import sieve';
    expect(programInterface(source)).toEqual({
      imports: [
        {
          specifier: 'Sales 2026',
          specifierRange: [7, 19],
          name: 'default',
          local: 'sales',
          whole: true,
          range: [7, 28],
        },
        {
          specifier: 'primes',
          specifierRange: [34, 42],
          name: 'sieve',
          local: 'sieve',
          range: [50, 55],
        },
      ],
      exports: [],
      diagnostics: [],
    });
  });

  test('a three-name item whose first name is not `default` is not whole', () => {
    // Hand-written MathJSON: the parser makes no such item.
    expect(isWholeSourceItem(['Tuple', 'default', 'logo', 'Whole'])).toBe(true);
    expect(isWholeSourceItem(['Tuple', 'other', 'logo', 'Whole'])).toBe(false);
    expect(isWholeSourceItem(['Tuple', 'default', 'logo'])).toBe(false);
  });

  test('a misplaced statement is not part of the interface', () => {
    const result = programInterface(
      'do { import a }\nfunction f() { export f }'
    );
    expect(result.imports).toEqual([]);
    expect(result.exports).toEqual([]);
    expect(result.diagnostics.map((d) => d.message)).toEqual([
      ['misplaced-import'],
      ['misplaced-export'],
    ]);
  });

  test('an `#error` pragma is a diagnostic', () => {
    const result = programInterface('import a\n#error "stop"');
    expect(result.imports).toEqual([]);
    expect(result.diagnostics.map((d) => d.message[0])).toEqual([
      'error-directive',
    ]);
  });
});

describe('NAMESPACE: `g::name`', () => {
  const head = 'import "./g.epsil" as g\n';

  test('a member of a namespace is `["Module", name, g]`', () => {
    expect(statements(`${head}g::k`)[1]).toEqual(['Module', 'k', 'g']);
    expect(statements(`${head}g::area(2)`)[1]).toEqual([
      'Apply',
      ['Module', 'area', 'g'],
      2,
    ]);
    // `std` is still the library.
    expect(statements(`${head}std::pi`)[1]).toEqual(['Module', 'pi']);
  });

  test('a type of a namespace', () => {
    expect(statements(`${head}function f(p: g::Point) { p }`)[1]).toEqual([
      'DefineFunction',
      'f',
      ['Function', ['Block', 'p'], ['Typed', 'p', { str: 'g::Point' }]],
    ]);
    expect(statements(`${head}1 is g::Shape`)[1]).toEqual([
      'MatchesType',
      1,
      ['TypeFrom', { str: 'g::Shape' }],
    ]);
    expect(
      (
        statements(
          `${head}let q: list<g::Point | integer> = []`
        )[1] as unknown[]
      )[2]
    ).toEqual({ str: 'list<g::Point | integer>' });
  });

  test('a module name that the program does not import', () => {
    expect(codes(`${head}h::k`)).toEqual([['unknown-module', [24, 25]]]);
    // A name imported from a source is not a namespace.
    expect(codes('from "./g.epsil" import g\ng::k')[0][0]).toBe(
      'unknown-module'
    );
  });

  test('the serializer and the formatter write `g::name`', () => {
    const source = `${head}g::area(2) + g::k\nfunction f(p: g::Point) -> real { p.x }\n`;
    expect(reserialized(source)).toContain('g::area(2) + g::k');
    expect(format(source)).toBe(source);
  });

  test('`g::` is a read of the namespace `g`', () => {
    // Highlight, references and rename read these occurrences. A local `g`
    // does not hide the namespace.
    const source = `${head}g::area(2)\nfunction f(p: g::Point, g) { g::k + g }`;
    const [ast] = parseEpsil(source);
    const groups = documentBindings(ast, source).filter((b) => b.name === 'g');
    expect(
      groups.map((b) => [b.kind, b.occurrences.map((o) => [o.role, o.start])])
    ).toEqual([
      [
        'import',
        [
          ['definition', 22],
          ['read', 24],
          ['read', 49],
          ['read', 64],
        ],
      ],
      [
        'parameter',
        [
          ['definition', 59],
          ['read', 71],
        ],
      ],
    ]);
  });

  test('the unused pass and a local `g` beside `g::`', () => {
    // The read of the namespace `g` in the scope of the local `g` makes the
    // pass give no warning, as for every name that two bindings share in
    // one scope.
    const unused = (body: string) => {
      const source = `${head}${body}`;
      const [ast] = parseEpsil(source);
      return unusedBindingDiagnostics(
        ast,
        source,
        documentBindings(ast, source)
      ).map((d) => d.message);
    };
    expect(unused('function f() {\n  let g = 1\n  g::k\n}')).toEqual([]);
    expect(unused('function f() {\n  let g = 1\n  g::k + g\n}')).toEqual([]);
  });
});
