import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3160: a held operand of `replaceAll` that reads a part of a collection
// or of a record, or that calls a function of the program, reads as its
// value (`heldPartValue()`, `src/compute-engine/library/core.ts`), as a
// variable that holds the same value does.
//

function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

describe('CE-3160 REPLACEALL OF A PART OR A CALL', () => {
  test('the witness: an element of a list', () => {
    expect(
      run(
        'let k = [h^2, 3h]\nlet e = k[2]\n' +
          '(replaceAll(k[2], Rule(h, 2)), replaceAll(e, Rule(h, 2)))'
      )
    ).toBe('(6, 6)');
  });

  test('an element of a matrix, in a comprehension', () => {
    expect(
      run(
        'let M = [[h, 1], [2, h^2]]\n' +
          '[[replaceAll(M[r][c], Rule(h, 3)) for c in 1..2] for r in 1..2]'
      )
    ).toBe('[[3,1],[2,9]]');
  });

  test('a field of a record, first and last', () => {
    expect(run('let r = {a: h^2}\nreplaceAll(r.a, Rule(h, 2))')).toBe('4');
    expect(run('let k = [h, 2h]\nreplaceAll(first(k), Rule(h, 2))')).toBe('2');
    expect(run('let k = [h, 2h]\nreplaceAll(last(k), Rule(h, 2))')).toBe('4');
  });

  test('a call of a function of the program', () => {
    expect(run('function f(u) { u^2 + h }\nreplaceAll(f(3), Rule(h, 2))')).toBe(
      '11'
    );
    expect(run('let g = (u) => u^2 + h\nreplaceAll(g(3), Rule(h, 2))')).toBe(
      '11'
    );
  });

  // A name of a rule with no value in the arguments: the call is evaluated,
  // and the rule replaces also the `h` that the body gives.
  test('a call whose argument is a name of a rule with no value', () => {
    expect(run('function f(u) { u^2 + h }\nreplaceAll(f(h), Rule(h, 2))')).toBe(
      '6'
    );
    expect(run('let g = (u) => u^2 + h\nreplaceAll(g(h), Rule(h, 2))')).toBe(
      '6'
    );
  });

  // A name of a rule with a value in the arguments of a call, and any name
  // of a rule in the arguments of an access, keep the operand as written: the
  // rule applies before the call or the access reads its value, as it does
  // for the same expression written out (`x^2` with `x → 5` is `25`).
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
      run('let names = [x, y]\nreplaceAll(x * y, [Rule(names[1], 5)])')
    ).toBe('5y');
    expect(
      run(
        'function evalAt(e, vars: list, p: list) {\n' +
          '  replaceAll(e, [Rule(vars[i], p[i]) for i in 1..length(vars)])\n' +
          '}\nevalAt(x^2 + y, [x, y], [3, 4])'
      )
    ).toBe('13');
    expect(
      run('let rs = [Rule(x, 2), Rule(y, 3)]\nreplaceAll(x + y, rs[1])')
    ).toBe('y + 2');
    // The access as written also matches the same access in the target.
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
      run('function First(u) { u + h }\nreplaceAll(First(3), Rule(h, 2))')
    ).toBe('5');
  });

  test('an element as the target and as the left side of a rule', () => {
    expect(
      run(
        'let names = [x, y]\nlet k = [x^2, 3x]\n' +
          'replaceAll(k[1], Rule(names[1], 5))'
      )
    ).toBe('25');
    expect(
      run('let names = [x, y]\nreplaceAll(names[1], Rule(names[1], 5))')
    ).toBe('5');
  });

  test('a pattern for the element', () => {
    expect(run('let k = [h^2, 3h]\nreplaceAll(k[1], Rule(h^2, y))')).toBe('y');
  });

  test('the MathJSON route', () => {
    const ce = new ComputeEngine();
    ce.assign('k', ce.box(['List', ['Power', 'h', 2], ['Multiply', 3, 'h']]));
    expect(
      ce
        .box(['ReplaceAll', ['At', 'k', 2], ['Rule', 'h', 2]])
        .evaluate()
        .toString()
    ).toBe('6');
  });
});
