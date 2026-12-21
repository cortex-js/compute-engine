import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import {
  executeEpsil,
  parseEpsil,
  resolveLibraryNames,
} from '../../../../src/epsil.js';
import {
  isDictionary,
  isFunction,
} from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';

function application(name: string, start: string, end: string) {
  const src = readFileSync(
    'test/epsil/applications/' + name + '.epsil',
    'utf8'
  );
  const i = src.indexOf(start);
  return src.slice(i, src.indexOf(end, i));
}
function engine(src: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const result = executeEpsil(ce, src);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return ce;
}
function plain(x: Expression): unknown {
  if (isDictionary(x))
    return Object.fromEntries(x.keys.map((k) => [k, plain(x.get(k)!)]));
  if (isFunction(x, 'List') || isFunction(x, 'Tuple')) return x.ops.map(plain);
  return x.re;
}

const puzzles = application(
  'search-and-puzzles',
  'function pigeons(',
  '// Count the models'
);
const forms = application(
  'number-theory',
  'function quo(n:',
  '/// Reduce a positive definite form'
);

test.each([false, true])(
  'integer products keep row order and record fields, fold=%s',
  (constantFold) => {
    const ce = engine(puzzles + '\n' + forms);
    const options = { constantFold, fallback: false };
    for (const [name, inputs] of [
      ['pigeons', [3, 0, 1, 4]],
      ['reducedForms', [-3, -23, -4, -84]],
    ] as const) {
      const f = compile(
        ce.box(['Function', [name, 'arg_1'], ['Typed', 'arg_1', "'integer'"]]),
        options
      );
      expect(f.freeSymbols).toEqual([]);
      for (const n of inputs) {
        const call = ce.expr([name, n]);
        const expected = plain(call.evaluate({ materialization: true }));
        expect(f.run!(n)).toEqual(expected);
        expect(compile(call, options).run!()).toEqual(expected);
      }
    }
    // As in the census, interpret before compiling. The local q helper
    // needs evidence of integer operands to establish the result type.
    const queens = ce.expr(['queensCNF', 3]);
    const expected = plain(queens.evaluate({ materialization: true }));
    expect(compile(queens, options).run!()).toEqual(expected);
    const fn = compile(
      ce.box([
        'Function',
        ['queensCNF', 'arg_1'],
        ['Typed', 'arg_1', "'integer'"],
      ]),
      options
    );
    expect(fn.freeSymbols).toEqual([]);
    for (const n of [3, 1, 4, 0]) {
      expect(fn.run!(n)).toEqual(
        plain(ce.expr(['queensCNF', n]).evaluate({ materialization: true }))
      );
    }
  }
);

test('sparse row pointers skip empty rows and keep the order of triples', () => {
  const part = (from: string, to: string) =>
    application('sparse-matrices', from, to);
  const ce = engine(
    [
      part('type alias Triple', 'function cooFromDense'),
      part('protocol LinearOperator {', 'nnz(A: CSR)'),
      part('function toCOO(', 'toDense(A: CSR)'),
    ].join('\n')
  );
  const matrix = ce
    .expr([
      'CSR',
      3,
      3,
      ['List', 0, 1, 1, 3],
      ['List', 2, 1, 3],
      ['List', 5, 6, 7],
    ])
    .evaluate();
  const call = ce.function('toCOO', [matrix]);
  const expected = {
    m: 3,
    n: 3,
    entries: [
      [1, 2, 5],
      [3, 1, 6],
      [3, 3, 7],
    ],
  };
  expect(plain(call.evaluate())).toEqual(expected);
  for (const constantFold of [true, false])
    expect(compile(call, { fallback: false, constantFold }).run!()).toEqual(
      expected
    );
});

test('the row of the current vertex can be empty', () => {
  const ce = engine(
    application(
      'graph-algorithms',
      'function isProperColouring(',
      '/// The chromatic number'
    )
  );
  for (const c of [1, 2]) {
    const call = ce.expr([
      'isProperColouring',
      ['List', ['List', ['Tuple', 2, 1]], ['List', ['Tuple', 1, 1]], ['List']],
      ['List', 1, c, 1],
    ]);
    expect(call.evaluate().symbol).toBe(c === 1 ? 'False' : 'True');
    expect(compile(call, { fallback: false }).run!()).toBe(c !== 1);
  }
});

test('dependent ranges concatenate lists of tuples without losing the tuple mark', () => {
  const ce = engine(`function pairs(n: integer) {
  let ps = [(i, j) for i in 1..n, j in 1..i]
  [10a+b for (a,b) in ps]
}`);
  const f = compile(
    ce.box(['Function', ['pairs', 'n'], ['Typed', 'n', "'integer'"]]),
    { fallback: false }
  );
  expect(f.run!(3)).toEqual([11, 21, 22, 31, 32, 33]);
  expect(f.run!(0)).toEqual([]);
});

test('effects, absent rows, and mismatched pair layouts still decline', () => {
  const ce = new ComputeEngine();
  ce.declare('xs', 'list<list<integer>>');
  const outer = ['Element', 'i', ['Range', 1, 3]];
  const pair = ['Tuple', 'a', 'b'];
  const options = { fallback: false, constantFold: false };
  for (const [body, inner] of [
    [['Random'], ['Element', 'j', ['Range', 1, 'i']]],
    ['j', ['Element', 'j', ['At', 'xs', 'i']]],
    ['a', ['Element', pair, ['List', ['List', 1, 2]]]],
    ['a', ['Element', pair, ['List', ['Tuple', 1, 2, 3]]]],
    ['a', ['Element', ['Tuple', 'a', 'a'], ['List', ['Tuple', 1, 2]]]],
  ]) {
    expect(() =>
      compile(ce.box(['Comprehension', body, outer, inner] as never), options)
    ).toThrow(
      /with an effect|unsupported dependent source|requires a pair of integers|static type error/
    );
  }
});

test('a dependent comprehension still declines nested record lists', () => {
  const ce = new ComputeEngine();
  const src = '[[{i, j}] for i in 1..3, j in 1..i]';
  const x = ce.box(resolveLibraryNames(parseEpsil(src)[0], src, ce));
  expect(() => compile(x, { fallback: false })).toThrow(
    /a list of lists of records/
  );
});
