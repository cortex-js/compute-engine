import { operand, operator } from '../../src/math-json/utils';
import {
  ComputeEngine,
  binderSitesOf,
  executeEpsil,
  parseEpsil,
  type BinderSite,
} from '../../src/epsil';
import { documentBindings } from '../../src/epsil/occurrences';

// `binderSitesOf` is exported from the Epsil entry so that a host can tell
// which names of a library call are the call's own variables and which ones
// the call reads from outside, with the engine's rules instead of a copy.

const ce = new ComputeEngine();

/** The sites of the call that the one-statement program `source` is. */
function sitesOf(source: string): readonly BinderSite[] | undefined {
  const [program] = parseEpsil(source);
  expect(operator(program)).toBe('Program');
  return binderSitesOf(ce, operand(program, 1)!, source);
}

describe('binderSitesOf from the Epsil entry', () => {
  test('a sum binds its index in the body and the bounds', () => {
    expect(sitesOf('sum(k^2, k, 1, n)')).toEqual([
      { name: 'k', operands: [0, 1, 2, 3] },
    ]);
  });

  test('a sum whose upper bound is a name it does not bind reads that name', () => {
    // `n1` occurs once, as the upper bound, so the call reads it from outside.
    const sites = sitesOf('sum(k, k, 1, n1)') ?? [];
    expect(sites.map((site) => site.name)).toEqual(['k']);
  });

  test('an earlier clause of a sum reads the index of a later clause', () => {
    // The clauses of `Sum` are unordered (CE-1762): the upper bound `i` of
    // the clause of `j` is the index of the second clause.
    expect(sitesOf('sum(i*j, j, 1, i, i, 1, 3)')).toEqual([
      { name: 'j', operands: [0, 1, 2, 3, 4, 5, 6] },
      { name: 'i', operands: [0, 1, 2, 3, 4, 5, 6] },
    ]);
  });

  test('a limit that writes its variable binds it in the whole call', () => {
    expect(sitesOf('limit(sin(h)/h, h, 0)')).toEqual([
      { name: 'h', operands: 'all' },
    ]);
  });

  // An expression with no named variable is read as a function of the names in it
  // (`implicitFunction()`). The parameter is visible in the first operand only, so a
  // point with the same name reads it from outside.
  test.each([
    ['limit(sin(h)/h, 0)', 'h'],
    ['limit(sin(h)/h, 0, 1)', 'h'],
    ['nLimit(sin(h)/h, 0)', 'h'],
    ['nd(h^3, 1)', 'h'],
    ['nIntegrate(sqrt(h), 0, 1)', 'h'],
    ['limit(sin(h)/h, h)', 'h'],
    // `pi` is the constant `Pi`, never a variable.
    ['limit(x*pi, 0)', 'x'],
    // The index of the sum is bound inside the operand.
    ['limit(sum(k*h, k, 1, 3), 0)', 'h'],
    // A variable can have the name of an operator.
    ['limit((1 + 1/N)^N, infinity)', 'N'],
    // The verbatim `pi` is the raw symbol `pi`, not the constant `Pi`.
    ['limit(`pi`^2, 0)', 'pi'],
    // The pipe binds the `_`, so the operand has no free slot.
    ['limit(h + (1 |> _^2), 0)', 'h'],
  ])(
    '%s binds its implicit variable %s in its first operand',
    (source, name) => {
      expect(sitesOf(source)).toEqual([{ name, operands: [0] }]);
    }
  );

  test.each([
    // A bare symbol names a function.
    'limit(h, 0)',
    // A function literal names its own parameter.
    'limit((x) => sin(x)/x, 0)',
    // An anonymous slot names the parameter.
    'limit(_ + 1, 0)',
    // No name is read from outside.
    'limit(2*pi, 0)',
    // Two names are an error: the engine chooses none of them.
    'limit(y*z, 0)',
    'limit(N + h, 1)',
    // The engine binds the verbatim `pi` only. A site would bind the plain
    // `pi` too, which must stay free to become `Pi`.
    'limit(pi + `pi`*x, 0)',
  ])('%s binds no implicit variable', (source) => {
    expect(sitesOf(source)).toEqual([]);
  });

  test('the implicit variable of a limit is not the outer name in a rename', () => {
    // The program gives 1: the limit binds `h`, and `let h = 5` does not
    // reach `sin(h)/h`. A rename of the `let h` changes only its own name.
    // Whether a name has a value does not matter.
    const source = 'let h = 5\nlimit(sin(h)/h, 0)';
    const [ast] = parseEpsil(source);
    const groups = documentBindings(ast, source, {
      binderSites: (node, isBound) =>
        binderSitesOf(ce, node, source, undefined, isBound),
    });
    const starts = groups
      .filter((group) => group.name === 'h')
      .map((group) => group.occurrences.map((occurrence) => occurrence.start));
    expect(starts).toEqual([[4], [20, 23]]);
  });

  /** The sites of the last `limit` call of `source`, with the bindings and
   * the declarations of the program, as the language server reads them. */
  function limitSitesOf(source: string): readonly BinderSite[] | undefined {
    const [ast] = parseEpsil(source);
    let result: readonly BinderSite[] | undefined;
    documentBindings(ast, source, {
      binderSites: (node, isBound, declarationOf) => {
        const sites = binderSitesOf(
          ce,
          node,
          source,
          undefined,
          isBound,
          declarationOf
        );
        if ((node as { fn?: unknown[] }).fn?.[0] === 'limit') result = sites;
        return sites;
      },
    });
    return result;
  }

  /** Evaluate the symbolic result separately so an outer binding is
   * observable even when the limit leaves its name in the formula. */
  function evaluatedValueOf(source: string): string {
    return executeEpsil(new ComputeEngine(), source)
      .value.evaluate()
      .toString();
  }

  test('a delayed limit displays the formula, variable and point before binding', () => {
    const source =
      'let g = (t, p) => if u > 0 { limit(evaluate(p)*x, x, t) } else { 0 }; g(2, 3)';
    const engine = new ComputeEngine();
    const { value } = executeEpsil(engine, source);
    expect(value.toString()).toBe(
      'If(0 < u, {lim_(x -> 2) {x * Evaluate(3)}}, {0})'
    );
    engine.assign('u', 1);
    expect(value.evaluate().json).toBe(6);
  });

  // The parameters are the names in the expression that are not constants. The value of
  // a name does not matter, so a list is a parameter too.
  test.each([
    ['let h = 5\nlimit(sin(h)/h, 0)', 'h', '1'],
    ['let L = [1, 2]\nlimit(sum(L), 1)', 'L', '1'],
    ['const a = 5\nlimit(a + h, 1)', 'h', '6'],
    // Constant identity is known before a Program declaration runs.
    ['const a = 5\nfunction g() { limit(a + h, 1) }\ng()', 'h', '6'],
    // `g` is called above its `function` statement.
    [
      'const L = [1, 2]\nlet r = g()\nfunction g() { limit(total(L)*t, 1) }\nr',
      't',
      'total([1,2])',
    ],
    [
      'const a = 5\nlet r = g()\nfunction g() { f() }\nfunction f() { limit(a + h, 1) }\nr',
      'h',
      '6',
    ],
    // A declaration in a function body, or below the function.
    ['function f() {\n const a = 5\n limit(a + h, 1) }\nf()', 'h', '6'],
    ['function f() { let L = [1, 2]; limit(sum(L), 1) }\nf()', 'L', '1'],
    ['function g() { limit(sum(L), 1) }\nlet L = [1, 2]\ng()', 'L', '1'],
  ])('in %j the limit binds %s', (source, name, value) => {
    expect(limitSitesOf(source)).toEqual([{ name, operands: [0] }]);
    expect(evaluatedValueOf(source)).toBe(value);
  });

  // The engine does not choose one of two names.
  test.each([
    'let a = 5\nlimit(a + h, 1)',
    'let L = [1, 2]\nlimit(total(L)*t, 1)',
    'let s = "ab"\nlimit(length(s)*t, 1)',
    'let e = 5\nlimit(e + t, 1)',
    'let a: any = 5\nlimit(a + h, 1)',
  ])('in %j the limit binds no name, and is an error', (source) => {
    expect(limitSitesOf(source)).toEqual([]);
    expect(evaluatedValueOf(source)).toContain('callback-arity');
  });

  test.each([
    'function f() {\n let L = [1, 2]\n limit(total(L)*t, 1) }',
    'function g() { limit(a + h, 1) }\nlet a = 5',
    'function f(a) { limit(a + h, 1) }',
  ])('in %j the limit binds no name', (source) => {
    expect(limitSitesOf(source)).toEqual([]);
  });

  // A constant is not a parameter, so there is none.
  test.each([
    'const h = 5\nlimit(sin(h)/h, 0)',
    'const h = 5\nlet r = g()\nfunction g() { limit(sin(h)/h, 0) }\nr',
    'function f() {\n const L = [1, 2]\n limit(total(L), 1) }\nf()',
  ])('in %j the limit binds no constant', (source) => {
    expect(limitSitesOf(source)).toEqual([]);
  });

  test('the parameter is not in the group of the `let` with its name', () => {
    const source = 'function f() { let L = [1, 2]; limit(sum(L), 1) }\nf()';
    const [ast] = parseEpsil(source);
    const groups = documentBindings(ast, source, {
      binderSites: (node, isBound, declarationOf) =>
        binderSitesOf(ce, node, source, undefined, isBound, declarationOf),
    });
    const starts = groups
      .filter((group) => group.name === 'L')
      .map((group) => group.occurrences.map((occurrence) => occurrence.start));
    expect(starts).toEqual([[19], [41]]);
  });

  /** The sites of the last call of `source`, with the bindings of the
   * program, as the language server reads them. */
  function programSitesOf(
    source: string,
    head: string
  ): readonly BinderSite[] | undefined {
    const [ast] = parseEpsil(source);
    let result: readonly BinderSite[] | undefined;
    documentBindings(ast, source, {
      binderSites: (node, isBound) => {
        const sites = binderSitesOf(ce, node, source, undefined, isBound);
        if ((node as { fn?: unknown[] }).fn?.[0] === head) result = sites;
        return sites;
      },
    });
    return result;
  }

  test('a name the program binds is not a spelling of the library', () => {
    // With `let pi = 5`, `pi` is a parameter as `z` is, not the constant `Pi`.
    expect(programSitesOf('let pi = 5\nlimit(pi*z, 0)', 'limit')).toEqual([]);
  });

  test('a call whose callee the program binds binds no index', () => {
    // The `sum` in the limit is the user's function, so `k` is a parameter.
    const source =
      'function sum(a, b, c, d) { a }\nlimit(sum(k^2, k, 1, 3), 0)';
    expect(programSitesOf(source, 'limit')).toEqual([
      { name: 'k', operands: [0] },
    ]);
  });

  test('nested calls with an implicit variable are walked once each', () => {
    // A walk for each enclosing call doubled the work at each level, and
    // 40 levels did not end. The outer call binds no name: the inner call
    // binds `h`, so the outer operand reads no name from outside.
    let source = 'h^3';
    for (let i = 0; i < 40; i++) source = `nd(${source}, 1)`;
    expect(sitesOf(source)).toEqual([]);
  });

  test('an integral binds its variable', () => {
    expect(sitesOf('integrate(x^2, x)')).toEqual([
      { name: 'x', operands: [0, 1] },
    ]);
  });

  test('a library operator that takes no variable binds nothing', () => {
    expect(sitesOf('max(pi, pi)')).toEqual([]);
  });

  test('a call of a name that is not a library operator gives undefined', () => {
    expect(sitesOf('foo(k, k)')).toBeUndefined();
  });
});
