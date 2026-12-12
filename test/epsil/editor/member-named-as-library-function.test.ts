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

describe('A NAMED ARGUMENT OF A MEMBER NAMED AS A LIBRARY FUNCTION', () => {
  // The engine matches the names of a call against the function that the
  // call reaches (CE-1961): the member for a first argument of a conforming
  // type, the library function for a first argument of another type, and
  // the member when the type of the first argument is not known.
  const STACK = `
protocol StackOps {
  function take(self: Self, n: integer) -> integer
}
type Stack = tuple<items: list> is StackOps {
  function take(self: Stack, n: integer) -> integer { n }
}
`;
  const prelude = new ComputeEngine();
  executeEpsil(prelude, STACK);
  const stackHosts: [string, ComputeEngine, string, object | undefined][] = [
    [
      'a prelude on the engine',
      prelude,
      '',
      { typeNames: ['Stack'], protocolNames: ['StackOps'] },
    ],
    ['protocols of the source', new ComputeEngine(), STACK, undefined],
  ];

  test.each(stackHosts)(
    'the names offered are those that the engine accepts: %s',
    (_, ce, prefix, options) => {
      /** The names offered at the end of `source`. */
      const names = (source: string): string[] => {
        const text = prefix + source;
        return epsilCompletions(ce, text, text.length, options)
          .items.filter((i) => i.insertText?.endsWith(': '))
          .map((i) => i.label);
      };
      expect(names('take([1, 2, 3], ')).toEqual(['count']);
      expect(names('let s = Stack([1])\ntake(s, ')).toEqual(['n']);
      expect(names('take(Stack([1]), ')).toEqual(['n']);
      // The receiver given by the name of the first parameter.
      expect(names('take(xs: [1, 2, 3], ')).toEqual(['count']);
      expect(names('take(self: Stack([1]), ')).toEqual(['n']);
      // The type of the value of a named argument.
      const expected = (source: string) => {
        const text = prefix + source;
        return epsilCompletions(ce, text, text.length, options).expectedType;
      };
      expect(expected('take([1, 2, 3], count: ')).toBe('number');
      expect(expected('take(Stack([1]), n: ')).toBe('integer');
    }
  );

  test('a receiver of a type with a conforming subtype is offered the names of the member', () => {
    // `list` is a supertype of the conforming `list<integer>`.
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'protocol P { function take(self: Self, n: integer) -> integer }\n' +
        'type list<integer> is P { function take(self: list<integer>, n: integer) -> integer { 99 } }'
    );
    const names = (source: string): string[] =>
      epsilCompletions(ce, source, source.length)
        .items.filter((i) => i.insertText?.endsWith(': '))
        .map((i) => i.label);
    expect(names('function f(s: list) { take(s, ')).toEqual(['n']);
    expect(names('take(["a"], ')).toEqual(['count']);
  });

  test('a name that two protocols of the member do not agree on is not offered', () => {
    // The engine matches the names against the function that the protocols
    // install, which leaves out such a name.
    const declarations = [
      'protocol P { function take(self: Self, n: integer) -> integer }',
      'protocol Q { function take(self: Self, limit: integer) -> integer }',
      'type A = tuple<a: integer> is P { function take(self: A, n: integer) -> integer { n } }',
      'type B = tuple<b: integer> is Q { function take(self: B, limit: integer) -> integer { limit } }',
      '',
    ].join('\n');
    const prelude = new ComputeEngine();
    executeEpsil(prelude, declarations);
    for (const [ce, source] of [
      [prelude, 'take(A(1), '],
      [new ComputeEngine(), `${declarations}take(A(1), `],
    ] as const)
      expect(
        epsilCompletions(ce, source, source.length)
          .items.filter((i) => i.insertText?.endsWith(': '))
          .map((i) => i.label)
      ).toEqual([]);
  });

  test('a receiver given by name is the argument named as the first parameter of the member', () => {
    // The first parameter of the library `map` is `mapping`.
    const declarations = [
      'protocol P { function map(self: Self, mapping: any, limit: integer) -> integer }',
      'type Stack = tuple<items: list> is P {',
      '  function map(self: Stack, mapping: any, limit: integer) -> integer { limit }',
      '}',
      '',
    ].join('\n');
    const prelude = new ComputeEngine();
    executeEpsil(prelude, declarations);
    for (const [ce, source] of [
      [prelude, 'map(mapping: 1, self: Stack([1]), '],
      [new ComputeEngine(), `${declarations}map(mapping: 1, self: Stack([1]), `],
    ] as const)
      expect(
        epsilCompletions(ce, source, source.length)
          .items.filter((i) => i.insertText?.endsWith(': '))
          .map((i) => i.label)
      ).toEqual(['limit']);
  });

  test('the program accepts the names offered', () => {
    const value = (source: string) =>
      executeEpsil(new ComputeEngine(), STACK + source).value?.toString();
    expect(value('take([1, 2, 3], count: 2)')).toBe('[1,2]');
    expect(value('take(Stack([1]), n: 5)')).toBe('5');
  });

  test('the names of a member are offered for a conforming first argument', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, PROTOCOLS);
    const source = 'let g = Grid(1, [])\nfill(g, ';
    const items = epsilCompletions(ce, source, source.length, OPTIONS).items;
    expect(items.filter((i) => i.insertText === 'c: ')).toHaveLength(1);
    expect(executeEpsil(ce, 'fill(Grid(1, []), c: 1)').value?.toString()).toBe(
      '0'
    );
  });
});
