import { ComputeEngine } from '../../src/compute-engine.js';
import { compile } from '../../src/compile.js';
import { checkEpsil, executeEpsil } from '../../src/epsil.js';

const f = 'function f(x: real) { x + 1 }';
const g = 'function g(u: real) { f(u) }';
const edit = 'let f = (x: real) => x + 100';

function notebook() {
  const ce = new ComputeEngine();
  const cell = (source: string) => {
    const result = executeEpsil(ce, source);
    expect(result.diagnostics).toEqual([]);
    return result.value.toString();
  };
  return { ce, cell };
}

describe('Program declarations introduce bindings', () => {
  test.each([
    ['function f(x: real) { x + Random() }', 'function f(x: real) { g(x) }'],
    ['let f = (x: real) => x + Random()', 'let f = (x: real) => g(x)'],
  ])('a captured call to %s is not recursion', (first, second) => {
    const { ce, cell } = notebook();
    cell(first + '\nlet g = (x: real) => f(x)');
    cell(second);
    cell('function caller(x: real) { f(x) }');
    expect(ce.box(['f', 1]).isPure).toBe(false);
    expect(ce.box(['caller', 1]).isPure).toBe(false);
  });

  test.each([f, 'let f = (x: real) => x + 1', 'const f = (x: real) => x + 1'])(
    'existing callers keep %s',
    async (first) => {
      for (const next of [edit, 'function f(x: real) { x + 100 }']) {
        const { ce, cell } = notebook();
        ce.declare('t', 'real');
        cell(first + '\n' + g);
        const before = ce.box(['f', 1]);
        const old = compile(ce.box(['g', 't']), { fallback: false });
        cell(next);
        expect(cell('[g(1), f(1)]')).toBe('[2,101]');
        expect(before.evaluate().json).toBe(2);
        expect((await ce.box(['g', 1]).evaluateAsync()).json).toBe(2);
        expect(old.run!({ t: 1 })).toBe(2);
        const mixed = ce.box(['Add', ['g', 't'], ['f', 't']]);
        expect(compile(mixed, { fallback: false }).run!({ t: 1 })).toBe(103);
      }
    }
  );

  test('a new result type leaves the original function and locals intact', () => {
    const { ce, cell } = notebook();
    cell('let x = 3\nfunction g() { let a = x; a }\nlet h = () => x');
    const type = ce.box('g').type.toString();
    cell('let x = [1,2]');
    expect(cell('[x,g(),h()]')).toBe('[[1,2],3,3]');
    expect(ce.box('g').type.toString()).toBe(type);
  });

  test('a local initializer sees the outer binding it was written with', () => {
    const { cell } = notebook();
    cell('let x = 3\nfunction g() { let x = x + 1; x }');
    expect(cell('x = 5\ng()')).toBe('6');
    expect(cell('let x = 20\ng()')).toBe('6');
  });

  test('an initializer and an earlier caller read the previous binding', () => {
    const { cell } = notebook();
    cell(f + '\n' + g);
    expect(cell('let f = g(1)\n[f,g(1)]')).toBe('[2,2]');
    expect(cell('let f = f + 1\n[f,g(1)]')).toBe('[3,2]');
  });

  test('a saved recursive function keeps self calls in its own family', () => {
    const { cell } = notebook();
    cell('function fact(n: integer) { if n <= 1 { 1 } else { n * fact(n-1) } }\nlet h = fact');
    cell('function fact(n: integer) { 10 }');
    expect(cell('[h(3),fact(3)]')).toBe('[6,10]');
  });

  test('overloads form one family per program', () => {
    const { ce, cell } = notebook();
    cell(f + '\nfunction f(x: string) { x }\n' + g);
    expect(cell('[g(1), f("a")]')).toBe('[2,"a"]');
    cell('function f(x: string) { "new" }');
    expect(cell('[g(1),f("a")]')).toBe('[2,"new"]');
    expect(ce.box(['f', 1]).evaluate().operator).toBe('Error');
  });

  test('a new family takes no clauses from an alias', () => {
    for (const [alias, value] of [['let f = k', 2], ['f = k', 7]]) {
      const { cell } = notebook();
      cell(f + '\n' + g + '\nfunction k(x: real) { x * 7 }');
      cell(String(alias));
      cell('function f(x: real) { x + 100 }');
      expect(cell('[f(1),g(1),k(1)]')).toBe(`[101,${value},7]`);
    }
  });

  test.each(['g(1)', 'f(1)'])('reading %s after assignment keeps the alias', (read) => {
    const { cell } = notebook();
    cell(f + '\n' + g + '\nfunction k(x: real) { x * 7 }');
    cell('f = k');
    expect(cell(read)).toBe('7');
    expect(cell('function f(x: real) { x + 100 }\n[f(1),g(1)]')).toBe('[101,7]');
  });

  test.each(['x', 'let a = x; a'])('overload dispatch preserves the binding in %s', (body) => {
    const { ce, cell } = notebook();
    cell(`let x = 3\nfunction g(n) { ${body} }\nfunction g(0) { 42 }`);
    executeEpsil(ce, 'let x = [1,2]\nlet z = [1]\nz = g(2)\nz');
    expect(cell('[g(2),g(0)]')).toBe('[3,42]');
  });

  test.each([
    'function f(x: real) { x + random() }',
    'let f = (x: real) => x + random()',
  ])('delayed callers keep their bindings after %s', (change) => {
    const { ce, cell } = notebook();
    const log: string[] = [];
    ce.effects = { console: { log: (x) => log.push(x), readLine: () => undefined } };
    cell(f + '\n' + g + '\nlet a = map(f, 1..oo)\nlet b = map(x => f(x), 1..oo)\nprint(g(1))');
    cell(change);
    expect(ce.box(['g', 1]).isPure).toBe(true);
    expect(cell('[g(1),first(a),first(b)]')).toBe('[2,2,2]');
    expect(log).toEqual(['2']);
  });

  test('checking and a refused declaration leave the earlier binding', () => {
    const { ce, cell } = notebook();
    cell(f + '\n' + g);
    checkEpsil(ce, edit);
    executeEpsil(ce, 'let f: string = (x: real) => x + 100');
    expect(cell('[f(1),g(1)]')).toBe('[2,2]');
  });

  test('a refused function leaves the original family and its contract', () => {
    const { ce, cell } = notebook();
    cell('function h(x: integer) pure -> integer { x }');
    const before = ce.lookupDefinition('h');
    const rejected = 'function h(x: integer) pure -> integer { x + Random() }';
    expect(executeEpsil(ce, rejected).value.operator).toBe('Error');
    expect(ce.lookupDefinition('h') === before).toBe(true);
    expect(cell('h(3)')).toBe('3');
    expect(cell('Type(h)')).toBe('TypeFrom("(x: integer) pure -> integer")');
  });

  test('a new family owns its result and effect contract', () => {
    const { cell } = notebook();
    cell('function g(x: integer) pure -> integer { x }');
    cell('function k(x: integer) -> integer { g(x) + 1 }');
    cell('function g(x: integer) -> string { "a" }');
    expect(cell('Type(g)')).toBe('TypeFrom("(x: integer) -> string")');
    expect(cell('[g(3),k(3)]')).toBe('["a",4]');
  });

  test('a refused clause does not import old clauses into a new family', () => {
    const { ce, cell } = notebook();
    cell('function h(x: integer) { x + 1 }\nfunction old() { h(1) }');
    const bad = 'function h(x: integer) pure -> integer { x + Random() }';
    const good = 'function h(x: string) { x }';
    executeEpsil(ce, bad + '\n' + good);
    expect(cell('old()')).toBe('2');
    expect(cell('h("abc")')).toBe('"abc"');
    expect(ce.box(['h', 1]).evaluate().operator).toBe('Error');
  });

  test('assignment updates the captured binding under its contract', () => {
    const { ce, cell } = notebook();
    cell('let f: (real) pure -> real = x => x + 1\n' + g);
    cell('f = (x: real) => x + 100');
    expect(cell('g(1)')).toBe('101');
    expect(executeEpsil(ce, 'f = (x: real) => x + random()').value.operator).toBe('Error');
    expect(cell('g(1)')).toBe('101');
  });

  test.each([f, 'let f = (x: real) => x + 1'])(
    'inferred effects follow assignments to %s and stop at new declarations',
    (declaration) => {
      const { ce, cell } = notebook();
      cell(declaration + '\n' + g + '\nfunction h(u: real) { g(u) }');
      const call = ce.box(['h', 1]);
      expect(call.isPure).toBe(true);
      cell('f = (x: real) => x + random()');
      expect(ce.box(['g', 1]).isPure).toBe(false);
      expect(call.isPure).toBe(false);
      expect(ce.box('g').type.toString()).toContain('random');
      cell('function f(x: real) { x + 100 }');
      expect(ce.box(['f', 1]).isPure).toBe(true);
      expect(ce.box(['g', 1]).isPure).toBe(false);
      expect(call.isPure).toBe(false);
    }
  );

  test('a new clause replaces an entire family, including literal cases', () => {
    const { cell } = notebook();
    cell('p(0) = 1\np(n) = n + 1\nfunction old() { p(0) }');
    expect(cell('p(n) = n + 100\n[p(0),old()]')).toBe('[100,1]');
  });

  test('an assignment changes named argument matching on the captured slot', () => {
    const { cell } = notebook();
    cell('let f = (a: real, b: real) => a - b\nfunction g(u: real) { f(b: u, a: 10) }');
    cell('f = (b: real, a: real) => a - 2b');
    expect(cell('g(1)')).toBe('8');
    cell('let f = (a: real, b: real) => 0');
    expect(cell('g(1)')).toBe('8');
  });

  test.each(['(a: real, b: real)', '(b: real, a: real)'])(
    'named arguments use their captured parameter order after %s',
    (parameters) => {
      for (const together of [true, false]) {
        const { cell } = notebook();
        cell('let f = (a: real, b: real) => a - b\nfunction g(u: real) { f(b: u, a: 10) }');
        const change = `let f = ${parameters} => a - 2b`;
        if (!together) cell(change);
        expect(cell(together ? change + '\ng(1)' : 'g(1)')).toBe('9');
      }
    }
  );

  test('replacement and use in the same cell keep the earlier result type', () => {
    const { cell } = notebook();
    cell('let x = (n) => n + 1\nlet g = (n: integer) => x(n)');
    expect(cell('let x = (n) => "a"\nlet s = 0\ns = g(1)\ns')).toBe('2');
  });

  test('a hoisted family owns assignments even before the first clause', () => {
    const { ce, cell } = notebook();
    cell('function h(x: integer) { x }\nfunction old() { h(1) }');
    const before = ce.lookupDefinition('h');
    const change =
      'h := (u: string) => u\nfunction h(a: string) { a }\nh(u: "s")';
    checkEpsil(ce, change);
    expect(ce.lookupDefinition('h')).toBe(before);
    expect(before?.operator?.signature.toString()).toBe('(x: integer) -> integer');
    expect(cell(change)).toBe('"s"');
    expect(cell('old()')).toBe('1');
  });

  test('unresolved and host names still follow their original scope', () => {
    for (const host of [false, true]) {
      const { ce, cell } = notebook();
      if (host) ce.assign('c', 5);
      cell('function g() { c + 1 }');
      expect(cell('const c = 10\ng()')).toBe('11');
      expect(cell('const c = 20\ng()')).toBe('21');
    }
  });

  test('held expressions keep references across assignment and declaration', () => {
    const { ce, cell } = notebook();
    cell('let c = 1\nfunction h() { 2 }\nfunction g() { Simplify(x + c + h()) }');
    const raw = ce.box(['Add', 'x', 'c'], { canonical: false });
    const a = ce.function('Simplify', [raw]);
    cell('c = 5');
    cell('const c = 20\nfunction h() { 30 }');
    const b = ce.function('Simplify', [raw]);
    cell('let c = 100');
    expect(cell('g()')).toBe('x + 7');
    expect(a.evaluate().toString()).toBe('x + 5');
    expect(b.evaluate().toString()).toBe('x + 20');
    expect(ce.function('Simplify', [a]).evaluate().toString()).toBe('x + 5');
  });

  test('a literal applied to rows reads the declaration it captured', () => {
    const { ce, cell } = notebook();
    cell('let c = 1');
    const fn = ce.box(['Function', ['Add', 'a', 'c'], 'a']);
    cell('const c = 10');
    const rows = ce.box(['List', ['List', 1, 2], ['List', 3, 4]]);
    expect(ce.function('Map', [fn, rows]).evaluate().toString()).toBe('[[2,3],[4,5]]');
  });
});
