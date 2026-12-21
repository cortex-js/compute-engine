import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function program(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const result = executeEpsil(ce, source);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return ce;
}

const codecs = readFileSync(
  'test/epsil/applications/compression-codecs.epsil',
  'utf8'
);
const encoder = codecs.slice(
  codecs.indexOf('type lzToken'),
  codecs.indexOf('/// A back reference')
);

describe.each([false, true])('declared list locals, folding %s', (constantFold) => {
  const options = { fallback: false, constantFold };

  test('the application encoder emits both constructors in order', () => {
    const ce = program(encoder);
    const f = compile(
      ce.box([
        'Function',
        ['lzssEncode', 'xs'],
        ['Typed', 'xs', "'list<integer>'"],
      ]),
      options
    );
    expect(f.freeSymbols).toEqual([]);
    const cases = [
      { text: '', literals: '', tail: [] },
      { text: 'abracadabra', literals: 'abracad', tail: [7, 4] },
      { text: 'aaaaaaa', literals: 'a', tail: [1, 6] },
    ];
    for (const { text, literals, tail } of cases) {
      const xs = [...text].map((c) => c.charCodeAt(0));
      const bytes = [...literals].map((c) => c.charCodeAt(0));
      const call = ce.expr(['lzssEncode', ['List', ...xs]]);
      expect(call.evaluate().json).toEqual([
        'List',
        ...bytes.map((b) => ['lit', b]),
        ...(tail.length ? [['backref', ...tail]] : []),
      ]);
      const expected = [
        ...bytes.map((b) => ({ _tag: 'lit', b })),
        ...(tail.length
          ? [{ _tag: 'backref', offset: tail[0], size: tail[1] }]
          : []),
      ];
      expect(f.run!(xs)).toEqual(expected);
      if (xs.length) expect(compile(call, options).run!()).toEqual(expected);
    }
  });

  test('a list of named tuples retains field names across iterations', () => {
    const ce = program(`
      type token = tuple<kind: string, text: string>
      function lex(xs: list<string>) -> list<token> {
        let out: list<token> = []
        for x in xs { out = [...out, token("ID", x)] }
        out
      }
    `);
    const call = ce.expr(['lex', ['List', "'a'", "'b'"]]);
    expect(call.evaluate().json).toEqual([
      'List',
      ['token', "'ID'", "'a'"],
      ['token', "'ID'", "'b'"],
    ]);
    expect(compile(call, options).run!()).toEqual([
      { kind: 'ID', text: 'a' },
      { kind: 'ID', text: 'b' },
    ]);
  });

  test('a first write can narrow the tags before the loop widens them', () => {
    const ce = program(`
      type node = numberNode(n: integer) | textNode(s: string)
      function collect(n: integer) -> list<node> {
        let out: list<node> = []
        out = [textNode("start")]
        for i in 1..n { out = [...out, numberNode(i)] }
        out
      }
    `);
    const call = ce.expr(['collect', 2]);
    expect(call.evaluate().json).toEqual([
      'List',
      ['textNode', "'start'"],
      ['numberNode', 1],
      ['numberNode', 2],
    ]);
    expect(compile(call, options).run!()).toEqual([
      { _tag: 'textNode', s: 'start' },
      { _tag: 'numberNode', n: 1 },
      { _tag: 'numberNode', n: 2 },
    ]);
  });

  test('an unrelated sum with the same fields cannot replace the list', () => {
    const ce = program(`
      type choice = first(n: integer) | second(s: string)
      type other = left(n: integer) | right(s: string)
      function collect(x) {
        let out: list<choice> = []
        out = [x]
        out
      }
    `);
    const call = ce.expr(['collect', ['left', 2]]);
    expect(() => compile(call, options)).toThrow(/variants with a different layout/);
  });

  test('a replacement must have the declared nominal type', () => {
    const ce = program(`
      type token = tuple<kind: string, text: string>
      type other = tuple<kind: string, text: string>
      function collect(x) {
        let out: list<token> = []
        out = [x]
        out
      }
    `);
    const call = ce.expr(['collect', ['other', "'ID'", "'a'"]]);
    expect(() => compile(call, options)).toThrow(/records with a different layout/);
  });

  test('a potentially absent variant declines before verification', () => {
    const ce = program(`
      type choice = first(n: integer) | second(s: string)
      function collect(n: integer) {
        let ys = [first(2)]
        let out: list<choice> = []
        for i in 1..n { out = [...out, ys[i]] }
        out
      }
    `);
    expect(() => compile(ce.expr(['collect', 2]), options)).toThrow(
      /possibly missing variants/
    );
  });
});
