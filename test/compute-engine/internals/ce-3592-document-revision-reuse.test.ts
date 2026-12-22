import {
  ComputeEngine,
  createDocumentEnvironment,
  type DocumentImports,
  type DocumentSourceRow,
  type DocumentSyntax,
  type DocumentTypePolicy,
  type PreparedDocumentRevision,
} from '../../../src/compute-engine';

// CE-3592: `DocumentImports.prepare()` with `previous` reuses the checked
// rows of an earlier revision whose source and parse are unchanged, and that
// read the bindings they read then. Each revision must give what a revision
// prepared without `previous` gives.

const ce = new ComputeEngine();

const latexSyntax = (extra: Partial<DocumentSyntax> = {}): DocumentSyntax => ({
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
  ...extra,
});

const environment = createDocumentEnvironment(ce, () => {});
const imports = environment.createImports((input) => input('t', 'real'));
afterAll(() => {
  imports.dispose();
  environment.dispose();
});

const syntax = latexSyntax({ fieldAxes: new Set(['t']) });

/** What a host reads of `revision`, with the generated name of each field
 * helper replaced by the name of its row. */
function observed(revision: PreparedDocumentRevision) {
  const helpers = new Map(
    revision.definitions.flatMap((d) =>
      d.fieldHelper === undefined ? [] : [[d.fieldHelper, d.name] as const]
    )
  );
  const json = (x: unknown) =>
    (JSON.stringify(x) ?? 'undefined').replace(
      /cePreparedField_tmp\d+/g,
      (helper) => 'field:' + helpers.get(helper)
    );
  const typeOf = (name: string) => {
    const binding = revision.scope.bindings.get(name);
    if (binding === undefined) return 'none';
    return 'value' in binding
      ? String(binding.value.type)
      : String(binding.operator.signature);
  };
  const sorted = <T>(map: ReadonlyMap<string, T>, f: (x: T) => unknown) =>
    [...map].map(([id, x]) => id + ' ' + json(f(x))).sort();
  return {
    rawRows: sorted(revision.rawRows, (x) => x),
    rowReferences: sorted(revision.rowReferences, (x) => x),
    rowErrors: sorted(revision.rowErrors, (x) => x.json),
    promotedContracts: json([...(revision.promotedContracts ?? [])]),
    definitions: revision.definitions.map((d) =>
      json([
        d.id,
        d.name,
        d.role,
        d.params,
        d.rawBody,
        d.body.json,
        d.references,
        d.callSiteTypes,
        d.refusedCallSiteTypes,
        d.fieldParameters,
        typeOf(d.name),
      ])
    ),
  };
}

const evaluate = (revision: PreparedDocumentRevision, latex: string) =>
  JSON.stringify(ce.parse(latex, { scope: revision.scope }).evaluate().json);

/** The names of the definitions of `next` whose binding is the binding that
 * `previous` prepared. A body can be shared without reuse (the numeral of
 * `a=2`), a binding cannot. */
const reusedNames = (
  previous: PreparedDocumentRevision,
  next: PreparedDocumentRevision
) =>
  next.definitions
    .filter(
      (d) =>
        next.scope.bindings.get(d.name) === previous.scope.bindings.get(d.name)
    )
    .map((d) => d.name)
    .sort();

const base: DocumentSourceRow[] = [
  { id: 'a', latex: 'a=2' },
  { id: 'f', latex: 'f(x)=x^2+a' },
  { id: 'g', latex: 'g(x)=f(x)+1' },
  {
    id: 'r',
    latex:
      'r(n)=\\begin{cases}1&n\\le0\\\\n r(n-1)&\\text{otherwise}\\end{cases}',
  },
  { id: 'k', latex: 'k(n)=r(n)+g(n)' },
  // A field over the axis `t`.
  { id: 'w', latex: 'w=t+a' },
  // A recursion with no base case, and a reader of it: two row errors.
  { id: 'e', latex: 'e(x)=e(x-1)+1' },
  { id: 'q', latex: 'q=e(1)' },
  // A formula row, which gives call-site types.
  { id: 'formula', latex: 'g(3)+r(2)' },
];

const edit = (
  rows: DocumentSourceRow[],
  id: string,
  change: Partial<DocumentSourceRow>
) => rows.map((row) => (row.id === id ? { ...row, ...change } : row));

const ALL = ['a', 'e', 'f', 'g', 'k', 'q', 'r', 'w'];

describe('CE-3592: a revision prepared with a previous revision', () => {
  test.each([
    ['the same rows', base, ALL],
    [
      'a stated parameter type: the row and its readers are prepared again',
      edit(base, 'f', { formalTypes: { x: 'real' } }),
      ['a', 'e', 'q', 'r', 'w'],
    ],
    [
      'an edited body',
      edit(base, 'r', { latex: 'r(n)=n+1' }),
      ['a', 'e', 'f', 'g', 'q', 'w'],
    ],
    [
      'a stated value type of a row that every function reads',
      edit(base, 'a', { valueType: 'integer' }),
      ['e', 'q', 'r'],
    ],
    ['a new row', [...base, { id: 'z', latex: 'z=1' }], ALL],
    [
      'a removed row: the rows that read it are checked again',
      base.filter((row) => row.id !== 'e'),
      ['a', 'f', 'g', 'k', 'r', 'w'],
    ],
    [
      'a new formula row',
      [...base, { id: 'formula2', latex: 'g((1,2))' }],
      ALL,
    ],
  ])('%s', (_, rows, expected) => {
    const previous = imports.prepare(base, syntax);
    const next = imports.prepare(rows, syntax, undefined, { previous });
    const fresh = imports.prepare(rows, syntax);
    try {
      expect(reusedNames(previous, next)).toEqual(expected);
      expect(observed(next)).toEqual(observed(fresh));
      for (const latex of ['k(3)', 'g(2)', 'r(3)'])
        expect(evaluate(next, latex)).toBe(evaluate(fresh, latex));
    } finally {
      previous.dispose();
      next.dispose();
      fresh.dispose();
    }
  });

  test('a chain of revisions agrees with a fresh revision at each step', () => {
    const steps = [
      edit(base, 'f', { formalTypes: { x: 'real' } }),
      edit(base, 'f', { formalTypes: { x: 'real' }, resultType: 'real' }),
      base,
      edit(base, 'k', { latex: 'k(n)=r(n)-g(n)' }),
      base,
    ];
    let previous = imports.prepare(base, syntax);
    try {
      for (const rows of steps) {
        const next = imports.prepare(rows, syntax, undefined, { previous });
        // The previous revision is disposed after the new one is prepared,
        // as a host that redraws from the new one does.
        previous.dispose();
        previous = next;
        const fresh = imports.prepare(rows, syntax);
        try {
          expect(observed(next)).toEqual(observed(fresh));
          expect(evaluate(next, 'k(3)')).toBe(evaluate(fresh, 'k(3)'));
        } finally {
          fresh.dispose();
        }
      }
    } finally {
      previous.dispose();
    }
  });

  test('each revision stays usable when the other is disposed', () => {
    const first = imports.prepare(base, syntax);
    const second = imports.prepare(
      edit(base, 'r', { latex: 'r(n)=n' }),
      syntax,
      undefined,
      {
        previous: first,
      }
    );
    expect(reusedNames(first, second)).toContain('g');
    second.dispose();
    expect(evaluate(first, 'g(2)')).toBe('7');
    expect(evaluate(first, 'k(3)')).toBe('18');
    const third = imports.prepare(base, syntax, undefined, { previous: first });
    first.dispose();
    expect(evaluate(third, 'g(2)')).toBe('7');
    expect(evaluate(third, 'k(3)')).toBe('18');
    third.dispose();
  });

  test('a writable row and its readers are prepared again', () => {
    const writable = new Set(['a']);
    const previous = imports.prepare(base, syntax, writable);
    ce.pushScope(previous.scope);
    try {
      ce.assign('a', 10);
    } finally {
      ce.popScope();
    }
    expect(evaluate(previous, 'g(1)')).toBe('12');
    const next = imports.prepare(base, syntax, writable, { previous });
    try {
      expect(reusedNames(previous, next)).toEqual(['e', 'q', 'r']);
      // The write to the previous revision does not reach the new one.
      expect(evaluate(next, 'g(1)')).toBe('4');
      // A row that is writable in neither revision can be reused.
      const other = imports.prepare(base, syntax, new Set(['a', 'w']), {
        previous,
      });
      expect(reusedNames(previous, other)).toEqual(['e', 'q', 'r']);
      other.dispose();
    } finally {
      previous.dispose();
      next.dispose();
    }
  });

  test('a row whose parse depends on the order of the settles is checked again', () => {
    // `f_3` reads `f(3)` when `f` is settled before `g` is parsed (`h`
    // settles it), and the name `f_3` otherwise.
    const rows: DocumentSourceRow[] = [
      { id: 'h', latex: 'h(x)=f(x)' },
      { id: 'g', latex: 'g=f_3' },
      { id: 'f', latex: 'f(x)=x+1' },
    ];
    const changed = edit(rows, 'h', { latex: 'h(x)=x' });
    const previous = imports.prepare(rows, syntax);
    const next = imports.prepare(changed, syntax, undefined, { previous });
    const fresh = imports.prepare(changed, syntax);
    try {
      expect(observed(next)).toEqual(observed(fresh));
      expect(reusedNames(previous, next)).toContain('f');
    } finally {
      previous.dispose();
      next.dispose();
      fresh.dispose();
    }
  });

  test('a call of a value row that becomes a function is checked again', () => {
    // A call of a settled value row that holds no function calls the library
    // operator of that name: `D` is the derivative.
    type Json = Parameters<DocumentSyntax['normalize']>[0];
    // Each row by its source: a name, its parameters and its body.
    const table: Record<string, [string, string[], Json]> = {
      'D=5': ['D', [], 5],
      'D=h': ['D', [], 'h'],
      'h': ['h', ['u', 'v'], ['Add', 'u', 'v']],
      'f': ['f', ['x'], ['D', ['Power', 'x', 2], 'x']],
    };
    const jsonSyntax: DocumentSyntax = {
      split: (source) =>
        source in table ? { head: table[source][0], body: '' } : undefined,
      recognize: (row) => {
        const [name, params, body] = table[row.latex];
        return {
          role: params.length === 0 ? 'value' : 'function',
          head: { name, params },
          bodyJson: body,
        };
      },
      normalize: (raw) => raw,
    };
    const rows = (latexOfD: string): DocumentSourceRow[] => [
      { id: 'D', latex: latexOfD },
      { id: 'h', latex: 'h' },
      { id: 'f', latex: 'f' },
    ];
    const previous = imports.prepare(rows('D=5'), jsonSyntax);
    expect(evaluate(previous, 'f(3)')).toBe('6');
    const next = imports.prepare(rows('D=h'), jsonSyntax, undefined, {
      previous,
    });
    const fresh = imports.prepare(rows('D=h'), jsonSyntax);
    expect(evaluate(fresh, 'f(3)')).toBe('12');
    try {
      expect(reusedNames(previous, next)).toEqual(['h']);
      expect(evaluate(next, 'f(3)')).toBe(evaluate(fresh, 'f(3)'));
      expect(observed(next)).toEqual(observed(fresh));
    } finally {
      previous.dispose();
      next.dispose();
      fresh.dispose();
    }
  });

  test('the same field axes in another order: no field is reused', () => {
    const rows: DocumentSourceRow[] = [
      { id: 'w', latex: 'w=u+2v' },
      { id: 'c', latex: 'c=3' },
    ];
    const axes = (order: string[]) =>
      latexSyntax({ fieldAxes: new Set(order) });
    const previous = imports.prepare(rows, axes(['u', 'v']));
    const next = imports.prepare(rows, axes(['v', 'u']), undefined, {
      previous,
    });
    const fresh = imports.prepare(rows, axes(['v', 'u']));
    try {
      expect(reusedNames(previous, next)).toEqual([]);
      expect(observed(next)).toEqual(observed(fresh));
      expect(
        next.definitions.find((d) => d.name === 'w')?.fieldParameters
      ).toEqual(['v', 'u']);
    } finally {
      previous.dispose();
      next.dispose();
      fresh.dispose();
    }
  });

  test('a row that was writable is checked again, also with an error', () => {
    // Writable, `w` is a slot whose initializer does not match `real`. Not
    // writable, it is a field over the axis `u`.
    const axisSyntax = latexSyntax({ fieldAxes: new Set(['u']) });
    const rows: DocumentSourceRow[] = [
      { id: 'w', latex: 'w=u', valueType: 'real' },
    ];
    const previous = imports.prepare(rows, axisSyntax, new Set(['w']));
    const next = imports.prepare(rows, axisSyntax, undefined, { previous });
    const fresh = imports.prepare(rows, axisSyntax);
    try {
      expect(previous.rowErrors.has('w')).toBe(true);
      expect(
        next.definitions.find((d) => d.name === 'w')?.fieldHelper
      ).toBeDefined();
      expect(reusedNames(previous, next)).toEqual([]);
      expect(observed(next)).toEqual(observed(fresh));
    } finally {
      previous.dispose();
      next.dispose();
      fresh.dispose();
    }
  });

  test('other syntax data: no row is reused', () => {
    const previous = imports.prepare(base, syntax);
    const next = imports.prepare(base, latexSyntax(), undefined, { previous });
    const fresh = imports.prepare(base, latexSyntax());
    try {
      expect(reusedNames(previous, next)).toEqual([]);
      expect(observed(next)).toEqual(observed(fresh));
    } finally {
      previous.dispose();
      next.dispose();
      fresh.dispose();
    }
  });

  test('the slots of the subscripts of a value row are shared with it', () => {
    const subscripts = latexSyntax({ ownValueSubscripts: 'real' });
    const rows: DocumentSourceRow[] = [
      { id: 'E', latex: 'E=E_1+2' },
      { id: 'F', latex: 'F=E+1' },
    ];
    const changed = edit(rows, 'F', { latex: 'F=E+3' });
    const previous = imports.prepare(rows, subscripts);
    const next = imports.prepare(changed, subscripts, undefined, { previous });
    const fresh = imports.prepare(changed, subscripts);
    try {
      expect(previous.scope.bindings.has('E_1')).toBe(true);
      expect(reusedNames(previous, next)).toEqual(['E']);
      expect(next.scope.bindings.get('E_1')).toBe(
        previous.scope.bindings.get('E_1')
      );
      expect(observed(next)).toEqual(observed(fresh));
    } finally {
      previous.dispose();
      next.dispose();
      fresh.dispose();
    }
  });

  test('with a type policy, the revision agrees with a fresh one', () => {
    const fromCallSites: DocumentTypePolicy = ({ definitions }) =>
      new Map(
        definitions.flatMap((row) => {
          const type = row.callSiteTypes?.[0];
          return type === undefined
            ? []
            : [[row.id, { formalTypes: { [row.params[0]]: type } }]];
        })
      );
    const rows: DocumentSourceRow[] = [
      { id: 'd', latex: 'd(p)=\\sqrt{p.x^2+p.y^2}' },
      { id: 'g', latex: 'g(q)=d(q)' },
      { id: 'v', latex: 'v=g((3,4))' },
      { id: 'u', latex: 'u=2' },
      { id: 'h', latex: 'h(x)=x+u' },
    ];
    const changed = edit(rows, 'u', { latex: 'u=3' });
    const options = { typePolicy: fromCallSites };
    const previous = imports.prepare(rows, syntax, undefined, options);
    const next = imports.prepare(changed, syntax, undefined, {
      ...options,
      previous,
    });
    const fresh = imports.prepare(changed, syntax, undefined, options);
    try {
      expect(observed(next)).toEqual(observed(fresh));
      expect(evaluate(next, 'v')).toBe('5');
      expect(evaluate(next, 'h(1)')).toBe('4');
    } finally {
      previous.dispose();
      next.dispose();
      fresh.dispose();
    }
  });

  test('a disposed revision or one of other imports is refused', () => {
    const previous = imports.prepare(base, syntax);
    const others: DocumentImports = environment.createImports(() => {});
    try {
      expect(() =>
        others.prepare(base, syntax, undefined, { previous })
      ).toThrow('other imports');
    } finally {
      others.dispose();
    }
    previous.dispose();
    expect(() =>
      imports.prepare(base, syntax, undefined, { previous })
    ).toThrow('disposed');
  });
});
