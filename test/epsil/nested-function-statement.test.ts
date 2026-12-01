import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { checkSource } from '../../src/cli/check';

//
// A `function` statement inside a function body binds its name in the call
// frame of that body: the binding is local, it shadows a same-named outer
// definition, and each call makes it again.
//
// When the name was also a constant of the library (`i`, `e`, `Pi`), the
// definition went through the scope chain to that constant and was refused:
// `function o() { function i() { 2 }; i() }` then `o()` gave
// `Error(ErrorCode("constant-assignment", "i"))`. At the top level the same
// definition worked, because the canonical handler of `DefineFunction` gives
// the name a binding in the current scope first. The runtime now does the
// same in the call frame (`declareLocalClauseTarget()`,
// `src/compute-engine/multi-clause.ts`).
//

function run(source: string) {
  const ce = new ComputeEngine();
  const result = executeEpsil(ce, source);
  return {
    json: result.value.json,
    text: result.value.toString(),
    diagnostics: result.diagnostics.map((d) => d.message),
  };
}

function check(source: string) {
  return checkSource(source).diagnostics.map((d) => d.message);
}

describe('A NESTED FUNCTION STATEMENT WITH THE NAME OF A LIBRARY CONSTANT', () => {
  test('the first call returns the value of the nested function', () => {
    const r = run(
      'function o() -> integer { function i() -> integer { 2 }; i() }\no()'
    );
    expect(r.text).toBe('2');
    expect(r.diagnostics).toEqual([]);
  });

  test('a later call works too, with no diagnostic', () => {
    const r = run('function o() { function i() { 2 }\n i() }\no()\no()');
    expect(r.text).toBe('2');
    expect(r.diagnostics).toEqual([]);
  });

  test('many calls in one expression', () => {
    const r = run('function o() { function i() { 2 }; i() }\n[o(), o(), o()]');
    expect(r.json).toEqual(['List', 2, 2, 2]);
    expect(r.diagnostics).toEqual([]);
  });

  test('the library constant keeps its value outside the body', () => {
    const r = run(
      'function o() { function i() { 2 }; i() }\n' +
        'function p() { function e() { 3 }; e() }\n' +
        '[o(), p(), i, e]'
    );
    expect(r.json).toEqual(['List', 2, 3, ['Complex', 0, 1], 'ExponentialE']);
    expect(r.diagnostics).toEqual([]);
  });

  test('`Pi` as the name of a nested function', () => {
    const r = run('function o() { function Pi() { 2 }; Pi() }\n[o(), o(), Pi]');
    expect(r.json).toEqual(['List', 2, 2, 'Pi']);
    expect(r.diagnostics).toEqual([]);
  });

  test('the static check reports nothing', () => {
    expect(
      check(
        'function o() -> integer { function i() -> integer { 2 }; i() }\no()'
      )
    ).toEqual([]);
    expect(check('function o() { function e() { 3 }; e() }\no()\no()')).toEqual(
      []
    );
  });
});

describe('RECURSION IN A NESTED FUNCTION', () => {
  test('an ordinary name', () => {
    const r = run(
      'function o(n) { function f(k) { if k <= 1 { 1 } else { k * f(k - 1) } }; f(n) }\n' +
        '[o(5), o(6)]'
    );
    expect(r.json).toEqual(['List', 120, 720]);
    expect(r.diagnostics).toEqual([]);
  });

  test('the name of a library constant', () => {
    const r = run(
      'function o(n) { function e(k) { if k <= 1 { 1 } else { k * e(k - 1) } }; e(n) }\n' +
        'o(5)\no(6)'
    );
    expect(r.text).toBe('720');
    expect(r.diagnostics).toEqual([]);
  });

  test('the static check reports nothing', () => {
    expect(
      check(
        'function o(n) { function e(k) { if k <= 1 { 1 } else { k * e(k - 1) } }; e(n) }\no(5)'
      )
    ).toEqual([]);
  });
});

describe('TWO CLAUSES OF A NESTED FUNCTION', () => {
  // In a body, a function statement declares a local: a second clause is a
  // second declaration of the name.
  test('an ordinary name', () => {
    const r = run(
      'function o(n) { function g(0) { 1 }\n function g(m) { m * 10 }\n g(n) }\n' +
        '[o(3), o(0), o(4)]'
    );
    expect(JSON.stringify(r.diagnostics)).toContain('variable-redeclaration');
  });

  test('the name of a library constant', () => {
    const r = run(
      'function o(n) { function i(0) { 1 }\n function i(m) { m * 10 }\n i(n) }\n' +
        '[o(3), o(0), o(4), i]'
    );
    expect(JSON.stringify(r.diagnostics)).toContain('variable-redeclaration');
  });

  test('the same two clauses at the top level', () => {
    const r = run(
      'function i(0) { 1 }\nfunction i(m) { m * 10 }\n[i(3), i(0)]'
    );
    expect(r.json).toEqual(['List', 30, 1]);
    expect(r.diagnostics).toEqual([]);
  });
});

describe('A NESTED FUNCTION THAT USES A PARAMETER OF THE OUTER FUNCTION', () => {
  test('each call sees the argument of that call', () => {
    const r = run(
      'function o(a) { function g() { a + 1 }; g() }\n[o(1), o(10)]'
    );
    expect(r.json).toEqual(['List', 2, 11]);
    expect(r.diagnostics).toEqual([]);
  });

  test('as separate statements', () => {
    const first = run('function o(a) { function g() { a + 1 }; g() }\no(1)');
    expect(first.text).toBe('2');
    const second = run(
      'function o(a) { function g() { a + 1 }; g() }\no(1)\no(10)'
    );
    expect(second.text).toBe('11');
    expect(second.diagnostics).toEqual([]);
  });

  test('the name of a library constant', () => {
    const r = run(
      'function o(a) { function e() { a + 1 }; e() }\n[o(1), o(10)]'
    );
    expect(r.json).toEqual(['List', 2, 11]);
    expect(r.diagnostics).toEqual([]);
  });
});

describe('A CONSTANT OF THE PROGRAM', () => {
  test('a first-authored const refuses a conflicting function declaration', () => {
    const r = run('const k = 5\nfunction k(n) { n }\nk');
    expect(r.text).toBe('5');
    expect(r.diagnostics.map((d) => d[3])).toEqual(['variable-redeclaration']);
  });

  test('a nested function with the name of a `const` shadows it in the body', () => {
    const r = run(
      'const k = 5\nfunction o() { function k() { 2 }; k() }\n[o(), o(), k]'
    );
    expect(r.json).toEqual(['List', 2, 2, 5]);
    expect(r.diagnostics).toEqual([]);
    expect(
      check('const k = 5\nfunction o() { function k() { 2 }; k() }\no()')
    ).toEqual([]);
  });
});

describe('A FUNCTION STATEMENT OF A PROGRAM THAT RUNS IN A CHILD SCOPE', () => {
  // A notebook: the scope of a section defines `scale`, and each cell runs
  // in a child scope of it. A function statement of a cell defines a
  // function of the cell, and the function of the section keeps its
  // definition (CE-2180).
  type Scope = ReturnType<ComputeEngine['createScope']>;
  let ce: ComputeEngine;
  let group: Scope;

  const codes = (diagnostics: ReturnType<typeof checkEpsil>['diagnostics']) =>
    diagnostics.map((d) => d.code ?? d.message);

  function runIn(scope: Scope, source: string) {
    const result = ce._inScope(scope, () => executeEpsil(ce, source));
    return { json: result.value.json, codes: codes(result.diagnostics) };
  }

  beforeEach(() => {
    ce = new ComputeEngine();
    group = ce.createScope({}, ce.context.lexicalScope);
    expect(runIn(group, 'function scale(x) { 2 * x }').codes).toEqual([]);
  });

  test('the function of the enclosing scope keeps its definition', () => {
    const child = ce.createScope({}, group);
    expect(runIn(child, 'function scale(x) { 5 * x }\nscale(3)')).toEqual({
      json: 15,
      codes: [],
    });
    expect(runIn(group, 'scale(3)').json).toEqual(6);
    expect(runIn(ce.createScope({}, group), 'scale(3)').json).toEqual(6);
    expect(runIn(child, 'scale(3)').json).toEqual(15);
  });

  test('a call before the statement calls the new function', () => {
    const child = ce.createScope({}, group);
    expect(
      runIn(child, 'let a = scale(3)\nfunction scale(x) { 5 * x }\na')
    ).toEqual({ json: 15, codes: [] });
    expect(runIn(group, 'scale(3)').json).toEqual(6);
  });

  test('a function with the scope effect', () => {
    runIn(group, 'let calls = 0');
    runIn(group, 'function scale(x) scope { calls = calls + 1; 2 * x }');
    const child = ce.createScope({}, group);
    expect(
      runIn(
        child,
        'function scale(x) scope { calls = calls + 1; 5 * x }\nscale(3)'
      )
    ).toEqual({ json: 15, codes: [] });
    expect(runIn(group, '[scale(3), calls]').json).toEqual(['List', 6, 2]);
  });

  test('a function of the enclosing scope that calls the name calls the function of its scope', () => {
    runIn(group, 'function twice(x) { scale(scale(x)) }');
    const child = ce.createScope({}, group);
    expect(
      runIn(child, 'function scale(x) { 5 * x }\n[twice(1), scale(1)]').json
    ).toEqual(['List', 4, 5]);
    expect(runIn(group, 'twice(1)').json).toEqual(4);
  });

  test('the program of the child runs again with another body', () => {
    const child = ce.createScope({}, group);
    expect(runIn(child, 'function scale(x) { 5 * x }\nscale(3)').json).toEqual(
      15
    );
    expect(runIn(child, 'function scale(x) { 7 * x }\nscale(3)')).toEqual({
      json: 21,
      codes: [],
    });
    expect(runIn(group, 'scale(3)').json).toEqual(6);
  });

  test('a scope below the child, and a redefinition in the enclosing scope afterwards', () => {
    const child = ce.createScope({}, group);
    const below = ce.createScope({}, child);
    expect(runIn(below, 'function scale(x) { 5 * x }\nscale(3)').json).toEqual(
      15
    );
    expect(child.bindings.has('scale')).toBe(false);
    expect(runIn(child, 'scale(3)').json).toEqual(6);
    expect(runIn(group, 'function scale(x) { 3 * x }\nscale(3)').json).toEqual(
      9
    );
    expect(runIn(child, 'scale(3)').json).toEqual(9);
    expect(runIn(below, 'scale(3)').json).toEqual(15);
  });

  test('the new function has only its own clauses, in the static check too', () => {
    const child = ce.createScope({}, group);
    const source = 'function scale(x: string) { x }\nscale(3)';
    expect(
      codes(ce._inScope(child, () => checkEpsil(ce, source)).diagnostics)
    ).toEqual(['incompatible-type']);
    // The check declares nothing in the scope of the program.
    expect(child.bindings.has('scale')).toBe(false);
    expect(runIn(group, 'scale(3)').json).toEqual(6);
  });

  test('a value of the enclosing scope is shadowed as a function is', () => {
    runIn(group, 'let rate = 2');
    const child = ce.createScope({}, group);
    expect(runIn(child, 'function rate(x) { 5 * x }\nrate(3)')).toEqual({
      json: 15,
      codes: [],
    });
    expect(runIn(group, 'rate').json).toEqual(2);
  });

  test('the function of an alias type is shadowed as any function is', () => {
    runIn(group, 'type alias meters = real');
    runIn(group, 'function meters(x) { 2 * x }');
    const child = ce.createScope({}, group);
    expect(runIn(child, 'function meters(x) { 5 * x }\nmeters(3)')).toEqual({
      json: 15,
      codes: [],
    });
    expect(runIn(group, 'meters(3)').json).toEqual(6);
  });

  test('an alias type with no function: the enclosing scope keeps the identity', () => {
    runIn(group, 'type alias meters = real');
    const child = ce.createScope({}, group);
    expect(
      runIn(child, 'function meters(x) { 5 * x }\nmeters(3)').json
    ).toEqual(15);
    expect(runIn(group, 'meters(3)').json).toEqual(3);
  });

  test('the constructor function of a nominal type is a function of the child scope', () => {
    runIn(group, 'type scaled = record{x: real}');
    runIn(group, 'function scaled(n: real) -> scaled { {x -> 2 * n} }');
    const child = ce.createScope({}, group);
    expect(
      runIn(
        child,
        'function scaled(n: real) -> scaled { {x -> 5 * n} }\nscaled(3).x'
      )
    ).toEqual({ json: 15, codes: [] });
    expect(runIn(group, 'scaled(3).x').json).toEqual(6);
  });

  test('a statement that the host boxes and does not evaluate', () => {
    const child = ce.createScope({}, group);
    ce._inScope(child, () =>
      ce.box([
        'DefineFunction',
        'scale',
        ['Function', ['Multiply', 5, 'x'], 'x'],
      ])
    );
    expect(runIn(group, 'scale(3)').json).toEqual(6);
  });

  test('a later program of the same scope still adds a clause', () => {
    // The scope of the static check stands for the scope of the program: a
    // name that the scope of the program binds is not shadowed there, so
    // the check reads both clauses.
    runIn(group, 'function show(x: string) { x }');
    const source = 'function show(x: integer) { x + 1 }\n[show("a"), show(1)]';
    expect(
      codes(ce._inScope(group, () => checkEpsil(ce, source)).diagnostics)
    ).toEqual([]);
    expect(runIn(group, source)).toEqual({
      json: ['List', "'a'", 2],
      codes: [],
    });
  });
});
