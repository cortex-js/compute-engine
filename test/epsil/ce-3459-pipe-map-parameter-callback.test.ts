import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

//
// CE-3459: the elements of `xs |> map(f)` are not typed as the elements of
// `xs` when `f` is a function parameter. The pipe binds the names in the
// arguments of a call stage, so the type of `Map` reads `f` as a parameter
// whose result is not known, as it does for the call `map(f, xs)`. Before,
// the unbound `f` was read as an undeclared symbol, the map had the type of
// `xs`, and `sort` refused a comparator of two of its elements.
//

function run(source: string): { value: string; errors: string[] } {
  const result = executeEpsil(new ComputeEngine(), source);
  return {
    value: result.value.toString(),
    errors: (result.diagnostics ?? [])
      .filter((d) => d.severity === 'error')
      .map((d) => d.code ?? ''),
  };
}

describe('CE-3459: a pipe into a map by a function parameter', () => {
  test('the witness gives [2,1]', () => {
    expect(
      run(`function order(f, xs: list<list<number>>) {
  let values = xs |> map(f)
  sort(1..2, (i, j) => values[i] < values[j])
}
order(p => p[1], [[3, 1], [1, 2]])`)
    ).toEqual({ value: '[2,1]', errors: [] });
  });

  test.each([
    [
      'the stage with a placeholder',
      'f, xs: list<list<number>>',
      'xs |> map(f, _)',
    ],
    [
      'a parameter declared `function`',
      'f: function, xs: list<list<number>>',
      'xs |> map(f)',
    ],
    ['the call', 'f, xs: list<list<number>>', 'map(f, xs)'],
    ['a chain', 'f, xs: list<list<number>>', 'xs |> map(f) |> map(v => v)'],
  ])('%s gives [2,1]', (_, parameters, values) => {
    expect(
      run(`function order(${parameters}) {
  let values = ${values}
  sort(1..2, (i, j) => values[i] < values[j])
}
order(p => p[1], [[3, 1], [1, 2]])`)
    ).toEqual({ value: '[2,1]', errors: [] });
  });

  test('the elements of the map are not typed as the elements of the source', () => {
    const ce = new ComputeEngine();
    const fn = ce.box([
      'Function',
      ['Pipe', 'xs', ['Map', 'f']],
      'f',
      ['Typed', 'xs', 'list<list<number>>'],
    ]);
    expect(fn.type.toString()).toBe(
      '(f: unknown, xs: list<list<number>>) -> list<unknown>'
    );
  });

  test('a parameter with a declared result keeps that result', () => {
    const ce = new ComputeEngine();
    for (const stage of [
      ['Map', 'f'],
      ['Map', 'f', '_'],
    ]) {
      const fn = ce.box([
        'Function',
        ['Pipe', 'xs', stage],
        ['Typed', 'f', '(list<number>) -> string'],
        ['Typed', 'xs', 'list<list<number>>'],
      ]);
      expect(fn.type.toString()).toBe(
        '(f: (list<number>) -> string, xs: list<list<number>>) -> list<string>'
      );
    }
  });

  test('a local and a user function as the callback', () => {
    for (const [definition, callback] of [
      ['', 'let f = p => p[1]\n'],
      ['function h(p) { p[1] }\n', 'let f = h\n'],
    ])
      expect(
        run(`${definition}function order(xs: list<list<number>>) {
  ${callback}  let values = xs |> map(f)
  sort(1..2, (i, j) => values[i] < values[j])
}
order([[3, 1], [1, 2]])`)
      ).toEqual({ value: '[2,1]', errors: [] });
  });

  test('a user function as the callback of an untyped source', () => {
    expect(
      run(`function h(p) { p * 2 }
function g(xs) { xs |> map(h) }
g([1, 2])`)
    ).toEqual({ value: '[2,4]', errors: [] });
  });

  test('a placeholder of the stage is not a global of the same name', () => {
    expect(run('let _ = 7\n[1, 2, 3] |> map(k => k^2, _)').value).toBe(
      '[1,4,9]'
    );
    expect(run('let _1 = 7\n[1, 2, 3] |> take(_1, 2)').value).toBe('[1,2]');
    const ce = new ComputeEngine();
    ce.declare('_', 'integer');
    ce.assign('_', 8);
    const pipe = ce.box([
      'Pipe',
      ['List', 1, 2, 3],
      ['Take', ['Reverse', '_'], 1],
    ]);
    expect(pipe.evaluate().toString()).toBe('[3]');
  });
});
