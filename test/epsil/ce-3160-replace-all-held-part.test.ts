import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

describe('CE-3160 REPLACEALL OF A PART OR A CALL', () => {
  test('an access stays held, a whole name supplies its value', () => {
    const setup = 'let k = [h^2, 3h]\nlet e = k[2]\n';
    const targets = ['k[2]', 'k[1] + k[2]', 'e', '2 * e'];
    const replace = (x: string) => 'replaceAll(' + x + ', Rule(h, 2))';
    expect(run(setup + '[' + targets.map(replace).join(',') + ']')).toBe(
      '[3h,h^2 + 3h,6,6h]'
    );
    expect(run(setup + '[' + targets.map(x => replace('Evaluate(' + x + ')')).join(',') + ']')).toBe('[6,10,6,12]');
  });

  test('a parameter supplies a whole target and stays literal in a pattern', () => {
    expect(
      run('function f(v) { (replaceAll(v, Rule(x, 3)), replaceAll(evaluate(v), Rule(x, 3)), replaceAll(v, Rule(v, 7)), replaceAll(v+1, Rule(x, 3))) }\nf(x^2)')
    ).toBe('(9, 9, x^2, x^2 + 1)');
    expect(
      run('function f(v) { (replaceAll(x, Rule(v, 3)), replaceAll(x, Rule(evaluate(v), 3))) }\nf(x)')
    ).toBe('(x, 3)');
  });

  test('the predicate is a function value in either scope', () => {
    const body = 'replaceAll(sin(2), Rule(sin(_x), 7, p))';
    expect(run('let p = x => x > 1\n' + body)).toBe('7');
    expect(run('function f(p) { ' + body + ' }\nf(x => x > 1)')).toBe('7');
  });

  test('Hold protects the result while allowing structural replacement', () => {
    const expr = 'replaceAll(Hold(x^2), Rule(x, 3))';
    expect(run(expr)).toBe('Hold(3^2)');
    expect(run('ReleaseHold(' + expr + ')')).toBe('9');
    expect(run('let v = x^2\nreplaceAll(Hold(v), Rule(x, 3))')).toBe('Hold(v)');
  });

  test('direct and nested requests run before matching', () => {
    expect(run('let x = 3; replaceAll(Evaluate(x^2), Rule(x, 5))')).toBe('9');
    expect(run('let x = 3; replaceAll(x^2, Rule(x, 5))')).toBe('25');
    expect(run('let x = 3; replaceAll(1 + Evaluate(x^2), Rule(x, 5))')).toBe('10');
    expect(run('replaceAll(ReleaseHold(Hold(h^2)), Rule(h, 2))')).toBe('4');
  });

  test('a derivative can supply a target value (CE-3231)', () => {
    expect(
      run('let g = c*t^2; replaceAll(Evaluate(D(Evaluate(g),t)), Rule(t,3))')
    ).toBe('6c');
  });

  test('an element of a matrix, in a comprehension', () => {
    expect(
      run(
        'let M = [[h, 1], [2, h^2]]\n' +
          '[[replaceAll(Evaluate(M[r][c]), Rule(h, 3)) for c in 1..2] for r in 1..2]'
      )
    ).toBe('[[3,1],[2,9]]');
  });

  test('a field of a record, first and last', () => {
    expect(run('let r = {a: h^2}\nreplaceAll(Evaluate(r.a), Rule(h, 2))')).toBe('4');
    expect(run('let k = [h, 2h]\nreplaceAll(Evaluate(first(k)), Rule(h, 2))')).toBe('2');
    expect(run('let k = [h, 2h]\nreplaceAll(Evaluate(last(k)), Rule(h, 2))')).toBe('4');
  });

  test('a call of a function of the program', () => {
    expect(run('function f(u) { u^2 + h }\nreplaceAll(Evaluate(f(3)), Rule(h, 2))')).toBe(
      '11'
    );
    expect(run('let g = (u) => u^2 + h\nreplaceAll(Evaluate(g(3)), Rule(h, 2))')).toBe(
      '11'
    );
  });

  test('matching a call and matching its result are distinct', () => {
    for (const f of ['function f(u) { u^2 + h }', 'let f = (u) => u^2 + h']) {
      expect(run(f + '\nreplaceAll(f(h), Rule(h, 2))')).toBe('h + 4');
      expect(run(f + '\nreplaceAll(Evaluate(f(h)), Rule(h, 2))')).toBe('6');
    }
  });

  test('a name of a rule in the arguments', () => {
    expect(
      run('function f(u) { u^2 }\nlet x = 3\nreplaceAll(f(x), Rule(x, 5))')
    ).toBe('25');
    expect(
      run('let k = [10, 20, 30]\nlet j = 1\nreplaceAll(k[j], Rule(j, 2))')
    ).toBe('20');
  });

  // The access is evaluated once: an effect of its index runs once.
  test('an index with an effect', () => {
    expect(
      run(
        'let n = 0\nfunction pos() scope -> integer { n = n + 1; 5 }\n' +
          'let k = [h]\nlet v = replaceAll(k[pos()], Rule(h, 2))\nn'
      )
    ).toBe('1');
  });

  test('the left side of a rule, and a rule, that are elements', () => {
    expect(
      run('let names = [x, y]\nreplaceAll(x * y, [Rule(Evaluate(names[1]), 5)])')
    ).toBe('5y');
    expect(
      run(
        'function evalAt(e, vars: list, p: list) {\n' +
          '  replaceAll(evaluate(e), [Rule(Evaluate(vars[i]), p[i]) for i in 1..length(vars)])\n' +
          '}\nevalAt(x^2 + y, [x, y], [3, 4])'
      )
    ).toBe('13');
    expect(
      run('let rs = [Rule(x, 2), Rule(y, 3)]\nreplaceAll(x + y, rs[1])')
    ).toBe('y + 2');
    // The access as written matches the same access in the target.
    expect(
      run('let names = [x, y]\nreplaceAll(names[1] * y, Rule(names[1], 5))')
    ).toBe('5y');
  });

  test('an index with no value that a rule replaces', () => {
    expect(run('let k = [h^2, 3h]\nreplaceAll(k[j], Rule(j, 2))')).toBe('3h');
  });

  // A call on the left side of a rule is a pattern: it stays as written,
  // and a call of the operator of a pattern stays held, so the pattern
  // replaces it.
  test('a pattern for a call of a function of the program', () => {
    expect(run('function f(u) { u^2 }\nreplaceAll(f(y), Rule(f(_a), 0))')).toBe(
      '0'
    );
    expect(
      run('function f(u) { u^2 }\nreplaceAll(x + f(y), Rule(f(_a), 0))')
    ).toBe('x');
  });

  test('a pattern for a part of the index, and a rule with a condition', () => {
    expect(
      run(
        'function g(u) { u }\nlet k = [10, 20]\n' +
          'replaceAll(k[g(1)], Rule(g(_a), 2))'
      )
    ).toBe('20');
    expect(
      run(
        'let k = [10, 20]\nlet j = 1\nreplaceAll(k[j], Rule(j, 2, () => true))'
      )
    ).toBe('20');
  });

  test('a function of the program with the name of an accessor', () => {
    expect(
      run('function First(u) { u + h }\nreplaceAll(Evaluate(First(3)), Rule(h, 2))')
    ).toBe('5');
  });

  test('an element as the target and as the left side of a rule', () => {
    expect(
      run(
        'let names = [x, y]\nlet k = [x^2, 3x]\n' +
          'replaceAll(Evaluate(k[1]), Rule(Evaluate(names[1]), 5))'
      )
    ).toBe('25');
    expect(
      run('let names = [x, y]\nreplaceAll(names[1], Rule(names[1], 5))')
    ).toBe('5');
  });

  test('a pattern for the element', () => {
    expect(run('let k = [h^2, 3h]\nreplaceAll(Evaluate(k[1]), Rule(h^2, y))')).toBe('y');
  });

  test('an explicit call runs once, a replaced call never runs', () => {
    const setup = 'let n = 0; function f() scope { n = n+1; h }; ';
    expect(run(setup + 'let r = replaceAll(Evaluate(f()), Rule(h,2)); (n,r)')).toBe('(1, 2)');
    expect(run(setup + 'let r = replaceAll(f(), Rule(f(),2)); (n,r)')).toBe('(0, 2)');
  });

  test('a target parsed from LaTeX', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 3);
    expect(ce.parse('\\operatorname{ReplaceAll}(\\operatorname{Evaluate}(x^2),x\\to 5)').evaluate().json).toBe(9);
  });

  test('a request on a pattern survives canonicalization', () => {
    const ce = new ComputeEngine();
    const rule = ['Rule', ['Evaluate', ['N', 3]], 4];
    expect(ce.box(['ReplaceAll', 3, rule]).evaluate().json).toBe(4);
  });

  test('the MathJSON route', async () => {
    const ce = new ComputeEngine();
    ce.assign('k', ce.box(['List', ['Power', 'h', 2], ['Multiply', 3, 'h']]));
    expect(
      ce
        .box(['ReplaceAll', ['At', 'k', 2], ['Rule', 'h', 2]])
        .evaluate()
        .toString()
    ).toBe('3h');
    const expr = ce.box(['ReplaceAll', ['Evaluate', ['At', 'k', 2]], ['Rule', 'h', 2]]);
    expect(expr.evaluate().toString()).toBe('6');
    expect((await expr.evaluateAsync()).toString()).toBe('6');
  });
});
