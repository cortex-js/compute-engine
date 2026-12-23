import {
  ComputeEngine,
  createDocumentEnvironment,
  isFunction,
  LATEX_DICTIONARY,
  LatexSyntax,
  type DocumentSyntax,
  type Expression,
} from '../../../src/compute-engine';
import {
  NUMBER_LIST_MIN_LENGTH,
  numberListData,
  numberListExpression,
} from '../../../src/math-json/number-list';
import { operands, operator } from '../../../src/math-json/utils';

// CE-4306: a list of plain numbers is read by a scan of its own, and a long
// one is one array shared by the MathJSON and the boxed list.

const ce = new ComputeEngine();

/** The list read element by element: `preserveLatex` needs the LaTeX of each
 * element, so it does not use the scan. */
const slow = (latex: string) => ce.parse(latex, { preserveLatex: true });
const raw = (latex: string) => ce.parse(latex, { form: 'raw' });
const fill = (n: number, f: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => f(i)).join(',');

const store = (x: Expression) => (isFunction(x) ? x._numericStore : undefined);

function facts(x: Expression) {
  return {
    json: JSON.stringify(x.json),
    type: x.type.toString(),
    third: JSON.stringify(ce.function('Divide', [x, 3]).evaluate().json),
    approx: JSON.stringify(ce.function('Sin', [x]).N().json),
  };
}

describe('the scan gives the list that the element parse gives', () => {
  const ELEMENTS = [
    ['0', '1', '-2', '37', '-120', '123456789012345'],
    ['0.0', '1.0', '-2.0', '37.00', '-120.0'],
    ['0.5', '-0.25', '.5', '-.5', '1.50', '-0.0', '12.3456', '007.5'],
    ['1e3', '-1e3', '1.5e3', '1.5e-7', '-2E-3', '2\\times10^{3}'],
    ['0e-5', '-0e-3', '0e3', '0.0e2'],
    ['2\\cdot10^{-3}', '1\\,000', '1{,}000.5', '20e-1', '5.', '+4'],
    ['2 3', ' 4 ', '- 5', '6\\,', '3\\%', '\\,7', '{}8'],
    ['1234567890123456', '0.12345678901234567', '1e400', '1e-400'],
    ['0.\\overline{3}', '1.(3)', '1e22', '1e300', '1.5e300'],
    ['--2', '-+2', '+-2', '3!', 'x', '\\pi', '[1,2]', '2x', '-x', '1/2'],
  ];

  // A fixed generator, so that a failure can be run again.
  let seed = 12345;
  const random = (n: number) => {
    seed = (seed * 16807) % 2147483647;
    return seed % n;
  };

  test.each([1, 2, 5, NUMBER_LIST_MIN_LENGTH - 1, NUMBER_LIST_MIN_LENGTH, 90])(
    'random lists of %i elements',
    (length) => {
      for (let k = 0; k < (length < 10 ? 150 : 40); k++) {
        // Most lists draw from few classes, so that many take the scan.
        const classes = Array.from(
          { length: 1 + random(3) },
          () => ELEMENTS[random(k % 3 === 0 ? ELEMENTS.length : 5)]
        );
        const text = fill(length, () => {
          const from = classes[random(classes.length)];
          return from[random(from.length)];
        });
        for (const latex of [`[${text}]`, `\\left[${text}\\right]`])
          expect([latex, facts(ce.parse(latex))]).toEqual([
            latex,
            facts(slow(latex)),
          ]);
      }
    }
  );

  test.each([
    '[1,2,]',
    '[,1]',
    '[1;2]',
    '[1,2;3,4]',
    '[1,2)',
    '[[1,-2],[3,4.0]]',
    '\\lbrack 1,-2\\rbrack',
    '\\left\\lbrack 1,-2\\right\\rbrack',
    '2[1,-2]',
    '[1,-2]+[3,4]',
    '[1,-2][1]',
    '[1,2...10]',
    '[1...10]',
    '\\max([1,-2])',
    'x\\in[-1,1]',
    ']-1,1[',
    '[1,2',
  ])('%s', (latex) => {
    expect(JSON.stringify(ce.parse(latex).json)).toBe(
      JSON.stringify(slow(latex).json)
    );
  });
});

test('the sign is part of the number in the raw form, at every length', () => {
  expect(raw('[-2, 0.5, -0.5, 0]').json).toEqual(['List', -2, 0.5, -0.5, 0]);
  const n = 100;
  expect(raw(`[${fill(n, (i) => `-${i + 1}`)}]`).json).toEqual([
    'List',
    ...Array.from({ length: n }, (_, i) => -(i + 1)),
  ]);
  // A sign that is not part of a number is still an operator.
  expect(raw('[-2, x]').json).toEqual(['List', ['Negate', 2], 'x']);
  expect(raw('-2').json).toEqual(['Negate', 2]);
});

test('other number formats do not use the scan, or give its value', () => {
  const rational = ce.parse('[0.5, 0.25]', { parseNumbers: 'rational' });
  expect(rational.json).toEqual(['List', ['Rational', 1, 2], ['Rational', 1, 4]]);
  const european = ce.parse('[1{,}5; 2{,}5]', { decimalSeparator: '{,}' });
  expect(european.json).toEqual(['List', ['List', 1.5], ['List', 2.5]]);
});

test.each([
  [{ decimalSeparator: '{,}', digitGroupSeparator: '.' }, '[1.234, 5]', 1234],
  [{ digitGroupSeparator: '.' }, '[-1.5]', -15],
  [{ digitGroupSeparator: ',' }, '[1,234,567]', 1234567],
  [{ digitGroupSeparator: ['.', ' '] }, '[1.000, 2]', 1000],
] as const)('a digit group separator %j is not a point or a comma', (o, s, n) => {
  const options = { ...o } as Parameters<typeof ce.parse>[1];
  const list = ce.parse(s, options);
  expect(operands(list.json)[0]).toBe(n);
  expect(list.json).toEqual(
    ce.parse(s, { ...options, preserveLatex: true }).json
  );
});

describe('the definitions of the host are used', () => {
  const long = `[${fill(70, () => '-1')}]`;
  const parse = (entry: object, latex: string) =>
    new LatexSyntax({
      dictionary: [...LATEX_DICTIONARY, entry] as any,
    }).parse(latex);

  test.each(['[1,-2]', '\\left[1,-2\\right]', long])(
    'an entry of the dictionary, %.12s',
    (latex) => {
      const brackets = {
        kind: 'matchfix',
        openTrigger: '[',
        closeTrigger: ']',
        parse: (_: unknown, body: any) => ['Mine', body],
      };
      expect(operator(parse(brackets, latex))).toBe('Mine');
      const minus = {
        kind: 'prefix',
        latexTrigger: '-',
        precedence: 900,
        parse: (p: any) => ['MyNeg', p.parseExpression({ minPrec: 900 })],
      };
      expect(JSON.stringify(parse(minus, latex))).toContain('MyNeg');
    }
  );

  test('a definition of `List`, at every length', () => {
    const own = new ComputeEngine();
    own.declare('List', {
      signature: '(any*) -> number',
      evaluate: (_, { engine }) => engine.number(42),
    });
    for (const n of [3, 63, 64, 70]) {
      expect(own.parse(`[${fill(n, () => '1')}]`).evaluate().json).toBe(42);
      const json = ['List', ...Array.from({ length: n }, () => 1)] as any;
      expect(own.box(json).evaluate().json).toBe(42);
    }
  });
});

test('digits joined by white space are still reported', () => {
  const codes = (options: object) =>
    ce
      .parse('[2 3, 4]', { strict: false, diagnostics: true, ...options })
      .parseDiagnostics?.map((d) => d.code);
  expect(codes({})).toEqual(codes({ preserveLatex: true }));
  expect(codes({})).toContain('ambiguous-digit-groups');
});

describe('a long list is one array', () => {
  const text = `[${fill(1000, (i) => ((i - 500) / 8).toFixed(4))}]`;

  test('the parse, the raw form and the canonical form have a store', () => {
    for (const x of [raw(text), ce.parse(text)]) {
      expect(store(x)).toHaveLength(1000);
      // `0.0000` and `1.0000` are floats.
      expect(x.array).toBe(store(x));
      expect(isFunction(x) && x._numericStoreFloats).toBe(true);
    }
  });

  test('a list that mixes 2 and 2.0 keeps both kinds, without a store', () => {
    const mixed = ce.parse(`[2,2.0,${fill(100, () => '-0.5')}]`);
    expect(store(mixed)).toBeUndefined();
    expect(operands(mixed.json).slice(0, 3)).toEqual([2, { num: '2.0' }, -0.5]);
  });

  test('boxing the node shares its numbers', () => {
    const values = Array.from({ length: 100 }, (_, i) => i / 4);
    const node = numberListExpression({ values, floats: false });
    expect(store(ce.box(node))).toBe(values);
    expect(store(ce.box(node, { form: 'raw' }))).toBe(values);
    expect(store(ce.box(['Max', node]).op1)).toBe(values);
  });

  test('the node reads as MathJSON', () => {
    const values = [0, 1, -0.5, NaN, Infinity, -Infinity];
    const node = numberListExpression({ values, floats: true });
    expect(operator(node)).toBe('List');
    const json = [
      'List',
      { num: '0.0' },
      { num: '1.0' },
      -0.5,
      { num: 'NaN' },
      { num: '+Infinity' },
      { num: '-Infinity' },
    ];
    expect(JSON.parse(JSON.stringify(node))).toEqual({ fn: json });
    expect(structuredClone(node)).toEqual({ fn: json });
    expect(numberListData({ ...node })).toBeUndefined();
    expect(Object.isFrozen(node.fn)).toBe(true);
    expect(ce.box(node).isSame(ce.box({ ...node }))).toBe(true);
  });

  test('a long MathJSON list of numbers has a store in every form', () => {
    const list = ['List', ...Array.from({ length: 100 }, (_, i) => -i / 2)];
    for (const x of [ce.box(list as any), ce.box(list as any, { form: 'raw' })])
      expect(store(x)).toHaveLength(100);
    expect(store(ce.box([...list, 'x'] as any))).toBeUndefined();
    expect(store(ce.box([...list, { num: '2.0' }] as any))).toBeUndefined();
  });

  test('the public array is the store, with no copy', () => {
    const x = ce.list([1, 2.5, 3]);
    expect(x.array).toBe(store(x));
  });

  test('the JSON of a store is the JSON of its boxed elements', () => {
    const values = [0, 1, -7, 0.1, 2 ** 60, 1e300, 1e-300, NaN, -Infinity];
    for (const floats of [false, true]) {
      const x = ce._list(values, floats);
      expect(x.json).toEqual([
        'List',
        ...(isFunction(x) ? x.ops.map((op) => op.json) : []),
      ]);
    }
  });
});

describe('a list of numbers in a document', () => {
  const syntax = (extra: Partial<DocumentSyntax> = {}): DocumentSyntax => ({
    split: (source) => {
      const i = source.indexOf('=');
      return i < 0
        ? undefined
        : { head: source.slice(0, i), body: source.slice(i + 1) };
    },
    recognize: (row) => ({
      role: 'value',
      head: { name: row.latex.slice(0, 1), params: [] },
    }),
    normalize: (raw) => raw,
    ...extra,
  });
  const prepare = (
    f: (imports: ReturnType<typeof make>['imports']) => void
  ) => {
    const { environment, imports } = make();
    f(imports);
    imports.dispose();
    environment.dispose();
  };
  const make = () => {
    const environment = createDocumentEnvironment(new ComputeEngine(), () => {});
    return { environment, imports: environment.createImports(() => {}) };
  };
  const latex = (last: string) =>
    `X=[${fill(200, (i) => `-${i}.5`)},${last}]`;

  test('a row keeps one array, and is reused only when it is the same', () => {
    prepare((imports) => {
      const row = (last: string) => [{ id: '1', latex: latex(last) }];
      const first = imports.prepare(row('1.5'), syntax());
      const [definition] = first.definitions;
      expect(store(definition.body)).toHaveLength(201);
      expect(numberListData(definition.rawBody)?.values).toBe(
        store(definition.body)
      );
      const same = imports.prepare(row('1.5'), syntax(), undefined, { previous: first });
      expect(same.definitions[0].body).toBe(definition.body);
      const other = imports.prepare(row('2.5'), syntax(), undefined, { previous: first });
      expect(store(other.definitions[0].body)?.at(-1)).toBe(2.5);
      for (const x of [first, same, other]) x.dispose();
    });
  });

  test('`bodyNumbers` defines the row, on both definition paths', () => {
    const data = new Float64Array([1, -0, NaN, -2.5, Infinity]);
    const recognize: DocumentSyntax['recognize'] = (row) => ({
      role: 'value',
      head: { name: 'X', params: [] },
      bodyNumbers: data,
      rawEntry: row.latex.endsWith('=') ? ['Equal', 'X', 'Nothing'] : undefined,
    });
    // The text of the body is not read: `(` alone is a syntax error.
    for (const text of ['X=', 'X=(']) {
      prepare((imports) => {
        const rows = [{ id: '1', latex: text }];
        const first = imports.prepare(rows, syntax({ recognize }));
        const { body } = first.definitions[0];
        expect(first.rowErrors.size).toBe(0);
        expect(body.isSame(ce.list([1, 0, NaN, -2.5, Infinity]))).toBe(true);
        // `NaN` and `Infinity` are told apart, and the host's array is copied.
        data[2] = Infinity;
        expect(store(body)?.[2]).toBeNaN();
        const next = imports.prepare(rows, syntax({ recognize }), undefined, {
          previous: first,
        });
        expect(store(next.definitions[0].body)?.[2]).toBe(Infinity);
        data[2] = NaN;
        first.dispose();
        next.dispose();
      });
    }
  });

  test('`bodyNumbers` refuses an element that is not a number', () => {
    const recognize: DocumentSyntax['recognize'] = () => ({
      role: 'value',
      head: { name: 'X', params: [] },
      bodyNumbers: [1, '2'] as any,
    });
    prepare((imports) =>
      expect(() =>
        imports.prepare([{ id: '1', latex: 'X=' }], syntax({ recognize }))
      ).toThrow('bodyNumbers: element 1 is string, not a number')
    );
  });
});
