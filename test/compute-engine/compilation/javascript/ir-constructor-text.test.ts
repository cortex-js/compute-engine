import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function application(name: string, ...sections: [string, string][]) {
  const text = readFileSync('test/epsil/applications/' + name + '.epsil', 'utf8');
  const source = sections.map(([a, b]) => {
    const start = text.indexOf(a);
    const end = text.indexOf(b, start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    return text.slice(start, end);
  }).join('\n');
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const result = executeEpsil(ce, source);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return ce;
}

describe.each([false, true])('text of constructors, folding %s', (constantFold) => {
  const options = { fallback: false, constantFold };
  const printer = (ce: ComputeEngine, name: string, type: string) => {
    const f = compile(ce.box([
      'Function', [name, 'x'], ['Typed', 'x', `'${type}'`],
    ]), options);
    expect(f.freeSymbols).toEqual([]);
    return f.run!;
  };

  test('a route and its mapped path need separate integer proofs', () => {
    const ce = application('graph-algorithms',
      ['type Route =', '/// Dijkstra from'],
      ['function describe(', '/// Bellman-Ford']
    );
    const path = ['List', 1, 13, 24, 40];
    const call = ce.expr(['describe', ['route', 17, path]]);
    expect(call.evaluate().string).toBe('17: 1 → 13 → 24 → 40');
    expect(compile(call, options).run!()).toBe(call.evaluate().string);
    const third = ce.expr(['describe', ['route', ['Divide', 1, 3], path]]);
    expect(third.evaluate().string).toBe('1/3: 1 → 13 → 24 → 40');
    // A later constructor can reach the same already lowered body.
    for (const args of [[call, third], [third, call]])
      expect(() => compile(ce.function('String', args), options)).toThrow(
        /integer proof/
      );
    expect(() => printer(ce, 'describe', 'Route')).toThrow(/settled type/);
  });

  test('recursive map of a declared list of terms', () => {
    const ce = application('search-and-puzzles', ['type term =', 'type unifier']);
    const run = printer(ce, 'show', 'term');
    const x = ce.expr(['show', ['tfn', { str: 'f' }, ['List',
      ['tvar', { str: 'X' }], ['tfn', { str: 'a' }, ['List']],
    ]]]);
    expect(x.evaluate().string).toBe('f(X, a)');
    expect(run({ _tag: 'tfn', f: 'f', args: [
      { _tag: 'tvar', name: 'X' }, { _tag: 'tfn', f: 'a', args: [] },
    ] })).toBe(x.evaluate().string);
  });

  test('raw list results and general sum equality still decline', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `
      type item = names(parts: list<string>) | group(kids: list<item>) | digit(n: integer)
      function expose(s: item) { match s { names(xs) => xs; _ => ["x"] } }
      function other(s: item) { s == group([digit(1)]) }
      function nonempty(s: item) { group([]) != s }
    `);
    expect(() => printer(ce, 'expose', 'item')).toThrow(/list of strings/);
    expect(() => printer(ce, 'other', 'item')).toThrow(/Equal/);
    const nonempty = printer(ce, 'nonempty', 'item');
    expect(nonempty({ _tag: 'group', kids: [] })).toBe(false);
    expect(nonempty({ _tag: 'names', parts: [] })).toBe(true);
  });

  test('a different tag with an empty list is not an empty block', () => {
    const ce = application('monkey-interpreter',
      ['type node =', '// The Pratt parser'],
      ['type Env =', 'isErr(o: obj)']
    );
    const show = printer(ce, 'show', 'node');
    const one = { _tag: 'intLit', v: 1 };
    const conditional = (alt: object) =>
      show({ _tag: 'ifExpr', cond: one, cons: one, alt });
    expect(conditional({ _tag: 'block', stmts: [] })).toBe('if1 1');
    expect(conditional({ _tag: 'block', stmts: [one] })).toBe('if1 1else 1');
    expect(conditional({ _tag: 'program', stmts: [] })).toBe('if1 1else ');
    expect(conditional(one)).toBe('if1 1else 1');
    expect(show({ _tag: 'fnLit', params: ['e\u0301', 'y'], body: one, name: '' }))
      .toBe('fn(é, y) 1');
    const fn = ce.expr(['show', ['fnLit', ['List', { str: 'x' }],
      ['intLit', 1], { str: '' }]]);
    expect(compile(fn, options).run!()).toBe(fn.evaluate().string);
    const inspect = printer(ce, 'inspect', 'obj');
    expect(inspect({ _tag: 'arrV', items: [2, 4, 6, 8].map(
      (v) => ({ _tag: 'intV', v })
    ) })).toBe('[2, 4, 6, 8]');
  });
});
