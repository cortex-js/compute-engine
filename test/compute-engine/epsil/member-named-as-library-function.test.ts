import { ComputeEngine } from '../../../src/compute-engine';
import {
  executeEpsil,
  epsilCompletions,
  epsilHover,
  epsilSignatureHelp,
} from '../../../src/epsil';

// A protocol can declare a function member with the name of a library
// function (`fill`, `map`). The program then calls the member for a first
// argument of a conforming type, and the library function otherwise. The
// editor services describe the call the same way.

const PROTOCOLS = `
protocol GridOps {
  /// Paint every cell.
  function fill(self: Self, c: any) -> integer
  function map(self: Self, f: any) -> integer
  function tint(self: Self, c: any) -> integer
  function get(self: Self, x: integer) -> integer
}
protocol BoardOps {
  function get(self: Self, x: integer, y: integer) -> string
}
type Grid = tuple<width: integer, cells: list> is GridOps {
  function fill(self: Grid, c: any) -> integer { 0 }
  function map(self: Grid, f: any) -> integer { 0 }
  function tint(self: Grid, c: any) -> integer { 0 }
  function get(self: Grid, x: integer) -> integer { 0 }
}
type Board = tuple<n: integer> is BoardOps {
  function get(self: Board, x: integer, y: integer) -> string { "a" }
}
`;
const OPTIONS = {
  typeNames: ['Grid', 'Board'],
  protocolNames: ['GridOps', 'BoardOps'],
};

const LIBRARY_FILL = 'fill(value: any, integer+) -> list';
const LIBRARY_MAP =
  'map(mapping: (T) any -> U, collection<T>+) -> indexed_collection where T, U';

/** Two hosts: one ran the protocols as a prelude on its engine, the other
 * has them at the top of the source. */
const hosts: [string, ComputeEngine, string, typeof OPTIONS | undefined][] = [
  [
    'a prelude on the engine',
    (() => {
      const ce = new ComputeEngine();
      executeEpsil(ce, PROTOCOLS);
      return ce;
    })(),
    '',
    OPTIONS,
  ],
  ['protocols of the source', new ComputeEngine(), PROTOCOLS, undefined],
];

describe.each(hosts)(
  'A MEMBER NAMED AS A LIBRARY FUNCTION: %s',
  (_, ce, prefix, options) => {
    const at = (source: string): [string, number] => {
      const text = prefix + source;
      return [text.replace('▮', ''), text.indexOf('▮')];
    };
    /** The labels of the signatures, the active one first in brackets. */
    const labels = (source: string): string[] => {
      const help = epsilSignatureHelp(ce, ...at(source), options);
      return (help?.signatures ?? []).map((s, i) =>
        i === help?.activeSignature ? `[${s.label}]` : s.label
      );
    };
    const hover = (source: string) => epsilHover(ce, ...at(source), options);

    test('the program calls the member or the library function', () => {
      const engine = new ComputeEngine();
      executeEpsil(engine, PROTOCOLS);
      const value = (source: string) =>
        executeEpsil(engine, source).value?.toString();
      expect(value('fill(7, 3)')).toBe('[7,7,7]');
      expect(value('fill(Grid(1, []), 1)')).toBe('0');
      expect(value('Grid(1, []).fill(1)')).toBe('0');
      expect(value('map(k => k * 2, [1, 2, 3])')).toBe('[2,4,6]');
    });

    test('no first argument: the library function, then the member', () => {
      expect(labels('fill(▮')).toEqual([
        `[${LIBRARY_FILL}]`,
        'fill(self: any, c: any) -> integer',
      ]);
      expect(labels('map(▮')).toEqual([
        `[${LIBRARY_MAP}]`,
        'map(self: any, f: any) -> integer',
      ]);
    });

    test('a first argument of another type: the library function', () => {
      expect(labels('fill(7, ▮')).toEqual([`[${LIBRARY_FILL}]`]);
      expect(labels('map(k => k * 2, ▮')).toEqual([`[${LIBRARY_MAP}]`]);
    });

    test('a first argument of a conforming type: the member', () => {
      const member = ['[fill(self: Grid, c: any) -> integer]'];
      expect(labels('let g = Grid(1, [])\nfill(g, ▮')).toEqual(member);
      expect(labels('let g = Grid(1, [])\ng.fill(▮')).toEqual(member);
      const [text, offset] = at('let g = Grid(1, [])\nfill(g, ▮');
      expect(
        epsilSignatureHelp(ce, text, offset, options)?.signatures[0]
          .documentation
      ).toBe('Paint every cell.');
    });

    test('a first argument that does not tell: both', () => {
      const both = [`[${LIBRARY_FILL}]`, 'fill(self: any, c: any) -> integer'];
      // A loop variable has no type for the editor.
      expect(labels('for g in [Grid(1, [])] { fill(g, ▮ }').length).toBe(2);
      // An arm of a union can conform.
      expect(
        labels('function h(x: Grid | integer) { fill(x, ▮ }').map((l) =>
          l.replace('Grid | integer', 'any')
        )
      ).toEqual(both);
    });

    test('a value made in place by the constructor of the type: the member', () => {
      expect(labels('fill(Grid(1, []), ▮')).toEqual([
        '[fill(self: Grid, c: any) -> integer]',
      ]);
      expect(hover('fi▮ll(Grid(1, []), 1)')).toMatchObject({
        kind: 'function',
      });
    });

    test('`std::` and a function of the source are not the member', () => {
      expect(labels('std::fill(▮')).toEqual([`[${LIBRARY_FILL}]`]);
      expect(labels('function fill(a, b) { a }\nfill(▮')).toEqual([
        '[fill(a, b)]',
      ]);
    });

    test('after `|>` the piped value fills a parameter of the library function', () => {
      const [text, offset] = at('[1, 2] |> map(▮');
      const help = epsilSignatureHelp(ce, text, offset, options);
      expect(help?.signatures.map((s) => s.label)).toEqual([
        LIBRARY_MAP,
        'map(self: any, f: any) -> integer',
      ]);
      expect(help?.signatures[0].parameters.map((p) => p.implicit)).toEqual([
        undefined,
        'pipe',
      ]);
    });

    /** The labels of the signatures after `|>`, each with the mark of its
     * parameters (`pipe` for the one that the piped value fills), and the
     * active parameter. */
    const piped = (source: string) => {
      const help = epsilSignatureHelp(ce, ...at(source), options);
      return {
        signatures: (help?.signatures ?? []).map(
          (s) =>
            `${s.label} {${s.parameters.map((p) => p.implicit ?? '-').join(',')}}`
        ),
        active: help?.activeParameter,
      };
    };

    test('after `|>` a piped value of a conforming type is the receiver of the member', () => {
      // The program calls the member, with the piped value first.
      const engine = new ComputeEngine();
      executeEpsil(engine, PROTOCOLS);
      const value = (source: string) =>
        executeEpsil(engine, source).value?.toString();
      expect(value('Grid(1, []) |> fill(1)')).toBe('0');
      expect(value('Grid(1, []) |> tint(1)')).toBe('0');
      expect(value('[1, 2, 3] |> map(k => k * 2)')).toBe('[2,4,6]');

      // A member named as a library function, and one that is not.
      expect(piped('let g = Grid(1, [])\ng |> fill(▮')).toEqual({
        signatures: ['fill(self: Grid, c: any) -> integer {pipe,-}'],
        active: 1,
      });
      expect(piped('let g = Grid(1, [])\ng |> tint(▮')).toEqual({
        signatures: ['tint(self: Grid, c: any) -> integer {pipe,-}'],
        active: 1,
      });
      // The member of the protocol that the type conforms to.
      expect(piped('let g = Grid(1, [])\ng |> get(▮')).toEqual({
        signatures: ['get(self: Grid, x: integer) -> integer {pipe,-}'],
        active: 1,
      });
      expect(hover('let g = Grid(1, [])\ng |> fi▮ll(3)')).toMatchObject({
        kind: 'function',
        detail: '(self: Self, c: any) -> integer',
      });
    });

    test('after `|>` a `_` places the piped value: it is not an implicit receiver', () => {
      expect(
        piped('let g = Grid(1, [])\ng |> tint(_, ▮').signatures
      ).toEqual(['tint(self: any, c: any) -> integer {-,-}']);
    });

    test('after `|>` a piped value of unknown type is the receiver of a member with no library function of its name', () => {
      expect(piped('function h(x) { x |> tint(▮ }')).toEqual({
        signatures: ['tint(self: any, c: any) -> integer {pipe,-}'],
        active: 1,
      });
      // `fill` is also a library function, which places the piped value.
      expect(
        piped('function h(x) { x |> fill(▮ }').signatures.map((s) =>
          s.replace(/ \{.*$/, '')
        )
      ).toEqual([LIBRARY_FILL, 'fill(self: any, c: any) -> integer']);
    });

    test('after `|>` a piped value that is not a name of unknown type gets no receiver mark', () => {
      // The program knows the type of these values (an integer, which does
      // not conform) and puts them last. The editor does not compute the
      // type of the expression or of the `let` variable: no parameter is
      // marked.
      const unmarked = ['tint(self: any, c: any) -> integer {-,-}'];
      expect(piped('(1 + 1) |> tint(▮').signatures).toEqual(unmarked);
      expect(piped('let n = 1 + 1\nn |> tint(▮').signatures).toEqual(unmarked);
    });

    test('after `|>` no receiver is marked in a call that is complete for a member of another protocol', () => {
      // `get(1, y)` has every required argument of `GridOps.get` but not of
      // `BoardOps.get`. The program tests the protocols that the piped
      // value conforms to; the editor tests every protocol, and then reads
      // the call as written, with `1` as its first argument.
      expect(piped('let b = Board(1)\nb |> get(1, ▮').signatures).toEqual([
        'get(self: integer, x: integer) -> integer {-,-}',
        'get(self: integer, x: integer, y: integer) -> string {-,-,-}',
      ]);
      expect(piped('let b = Board(1)\nb |> get(▮')).toEqual({
        signatures: [
          'get(self: Board, x: integer, y: integer) -> string {pipe,-,-}',
        ],
        active: 1,
      });
    });

    test('a member with no library function of its name is the member', () => {
      expect(labels('tint(▮')).toEqual(['[tint(self: any, c: any) -> integer]']);
    });

    test('two protocols declare the member: the one of the first argument, or both', () => {
      expect(labels('get(▮')).toEqual([
        '[get(self: any, x: integer) -> integer]',
        'get(self: any, x: integer, y: integer) -> string',
      ]);
      expect(labels('let b = Board(1)\nget(b, ▮')).toEqual([
        '[get(self: Board, x: integer, y: integer) -> string]',
      ]);
      expect(labels('let g = Grid(1, [])\nget(g, ▮')).toEqual([
        '[get(self: Grid, x: integer) -> integer]',
      ]);
    });

    test('the hover is the library function, or the member of the first argument', () => {
      expect(hover('fi▮ll(7, 3)')).toMatchObject({
        kind: 'library-function',
        detail: '(value: any, integer+) -> list',
      });
      expect(hover('map(fi▮ll, [1])')).toMatchObject({
        kind: 'library-function',
      });
      expect(hover('let g = Grid(1, [])\nfi▮ll(g, 3)')).toMatchObject({
        kind: 'function',
        detail: '(self: Self, c: any) -> integer',
        description: ['Paint every cell.'],
      });
      expect(hover('ti▮nt(7, 3)')).toMatchObject({
        kind: 'function',
        detail: '(self: Self, c: any) -> integer',
      });
    });

    test('the completion list keeps the library function', () => {
      const [text, offset] = at('ma▮');
      const items = epsilCompletions(ce, text, offset, options).items;
      expect(items.filter((i) => i.label === 'map')).toMatchObject([
        { kind: 'library-function', detail: LIBRARY_MAP.slice('map'.length) },
      ]);
    });

    test('an argument expects the type of the parameter of the function called', () => {
      const expected = (source: string) =>
        epsilCompletions(ce, ...at(source), options).expectedType;
      // The library function: `fill(value: any, integer+)`.
      expect(expected('fill(7, ▮')).toBe('integer');
      // The member: `fill(self: Self, c: any)`.
      expect(expected('let g = Grid(1, [])\nfill(g, ▮')).toBeUndefined();
    });

    test('the member is listed after `.` on a conforming receiver', () => {
      const [text, offset] = at('let g = Grid(1, [])\ng.▮');
      const items = epsilCompletions(ce, text, offset, options).items;
      expect(items.map((i) => i.label)).toEqual(
        expect.arrayContaining(['fill', 'map', 'tint'])
      );
    });
  }
);

test('the completion of a member with no library function of its name is the member', () => {
  const ce = new ComputeEngine();
  executeEpsil(ce, PROTOCOLS);
  const items = epsilCompletions(ce, 'ti', 2, OPTIONS).items;
  expect(items.filter((i) => i.label === 'tint')).toMatchObject([
    { kind: 'function', detail: '(self: Self, c: any) -> integer' },
  ]);
});

test('a named argument is completed with the names that the engine accepts', () => {
  // The engine matches the names of a call of `fill` against the function
  // that the protocol installed, whose parameters are those of the member.
  const ce = new ComputeEngine();
  executeEpsil(ce, PROTOCOLS);
  const source = 'let g = Grid(1, [])\nfill(g, ';
  const items = epsilCompletions(ce, source, source.length, OPTIONS).items;
  expect(items.filter((i) => i.insertText === 'c: ')).toHaveLength(1);
  expect(executeEpsil(ce, 'fill(Grid(1, []), c: 1)').value?.toString()).toBe(
    '0'
  );
});
