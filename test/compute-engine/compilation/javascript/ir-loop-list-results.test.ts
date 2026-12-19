import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';
import { isFunction } from '../../../../src/compute-engine/boxed-expression/type-guards.js';

function engine(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const setup = executeEpsil(ce, source);
  expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return ce;
}

test.each([false, true])(
  'wrap carries completed lines, fold=%s',
  (constantFold) => {
    const source = readFileSync(
      'test/epsil/applications/text-and-data.epsil',
      'utf8'
    );
    const start = source.indexOf('function wrap(');
    const ce = engine(
      source.slice(start, source.indexOf('// Python: textwrap.wrap', start))
    );
    const options = { fallback: false, constantFold };
    const f = compile(
      ce.box([
        'Function',
        ['wrap', 'arg_1', 'arg_2'],
        ['Typed', 'arg_1', "'string'"],
        ['Typed', 'arg_2', "'integer'"],
      ]),
      options
    );
    expect(f.freeSymbols).toEqual([]);
    const pangrams = ce.expr('pangrams').evaluate().string!;
    const lines = [
      'The quick brown fox jumps',
      'over the lazy dog. Pack my',
      'box with five dozen liquor',
      'jugs! Sphinx of black',
      'quartz, judge my vow.',
    ];
    for (const [s, width, expected] of [
      [pangrams, 28, lines],
      ['', 10, []],
      ['  a\nb   c', 3, ['a b', 'c']],
      ['word', 1, ['word']],
      ['é b', 3, ['é b']],
      ['   ', 1, []],
    ] as const) {
      const call = ce.function('wrap', [ce.string(s), ce.number(width)]);
      const interpreted = call.evaluate();
      if (!isFunction(interpreted, 'List')) throw Error('Expected lines');
      expect(interpreted.ops.map((x) => x.string)).toEqual(expected);
      expect(f.run!(s, width)).toEqual(expected);
      expect(compile(call, options).run!()).toEqual(expected);
    }
  }
);

test('a later character write cannot use string ordering', () => {
  const ce = engine(`function collect(n: integer) -> list<string> {
  let rows = []
  for k in 1..n {
    rows = [...rows, "line"]
    rows = [...rows, "abc"[k]]
  }
  rows
}`);
  expect(() =>
    compile(ce.expr(['collect', 2]), { fallback: false, constantFold: false })
  ).toThrow(/replacement of a string list/);
});

test('a branch cannot forward unconditioned input text', () => {
  const ce = new ComputeEngine();
  ce.declare('words', 'list<string>');
  ce.declare('flag', 'boolean');
  const branch = ce.expr(['If', 'flag', 'words', ['List', "'x'"]]);
  expect(() =>
    compile(branch, { fallback: false, constantFold: false })
  ).toThrow(/a list of strings/);
});
