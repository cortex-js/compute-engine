import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

/** The value of an Epsil program that has no diagnostic. */
function run(source: string): string {
  const result = executeEpsil(new ComputeEngine(), source);
  expect(result.diagnostics).toEqual([]);
  return result.value.toString();
}

const symbolCall = (name: string) => ['Symbol', `'${name}'`];

describe('Symbol with a name written out as text', () => {
  test('CE-3360: `symbol("x") + 1` is `x + 1`', () => {
    expect(run('symbol("x") + 1')).toBe('x + 1');
  });

  test('the call is the symbol, with the type that its use infers', () => {
    const ce = new ComputeEngine();
    const sum = ce.expr(['Add', symbolCall('x'), 1]);
    expect(sum.json).toEqual(['Add', 'x', 1]);
    // Not `integer`: the value of `x` can be any number.
    expect(String(sum.type)).toBe('number');
    expect(ce.parse('\\operatorname{Symbol}(\\text{x})').json).toBe('x');
    expect(ce.function('Symbol', [ce.string('x'), 2]).json).toBe('x2');
  });

  test('the value is the value of the symbol', () => {
    expect(run('let x = 5\nsymbol("x") + 1')).toBe('6');
    const ce = new ComputeEngine();
    const sum = ce.expr(['Add', symbolCall('x'), 1]);
    ce.assign('x', 5.5);
    expect(sum.evaluate().re).toBe(6.5);
  });

  test('a declared type that is not a number is an error, as for `x + 1`', () => {
    const { diagnostics } = executeEpsil(
      new ComputeEngine(),
      'let x: string = "a"\nsymbol("x") + 1'
    );
    expect(diagnostics.length).toBe(1);
    expect(JSON.stringify(diagnostics)).toContain('got `string`');
  });

  // The operators that look for a variable by its name must find it: read as
  // a constant, the derivative would be 0 and the integral 1.
  test.each([
    ['D(symbol("x")^2, x)', '2x'],
    ['D(symbol("y")^2, x)', '0'],
    ['integrate(symbol("x")^2, (x, 0, 1))', '1/3'],
    ['limit(symbol("x") + 1, x, 2)', '3'],
    ['sum(symbol("k")^2, k in 1..3)', '14'],
  ])('%s is %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('the name is resolved in the scope where the call is written', () => {
    expect(
      run('let x: string = "a"\nf(x: number) = symbol("x") + 1\nf(2)')
    ).toBe('3');
    expect(run('f(x) = symbol("x")^2\nintegrate(f(2), (x, 0, 1))')).toBe('4');
  });

  test('an invalid name is an error', () => {
    expect(new ComputeEngine().expr(symbolCall('a b')).isValid).toBe(false);
  });

  test('CE-3980: an integer of any size is a part of a written-out name', () => {
    const ce = new ComputeEngine();
    const name = 'x12345678901234567890';
    const derivative = ce.expr([
      'D',
      ['Power', ['Symbol', { str: 'x' }, { num: '12345678901234567890' }], 2],
      name,
    ]);
    expect(derivative.evaluate().json).toEqual(['Multiply', 2, name]);

    // On each side of the limit of a small integer and of a safe integer.
    for (const digits of ['1000000', '1000001', '9007199254740993'])
      expect(ce.expr(['Symbol', "'x'", { num: digits }]).json).toBe(
        `x${digits}`
      );
    // A number that is not an integer is not a part of a name.
    expect(ce.expr(['Symbol', "'x'", 1.5]).operator).toBe('Symbol');
    expect(run(`integrate(symbol("x", 1000001), (x1000001, 0, 1))`)).toBe(
      '1/2'
    );
  });
});

describe('CE-3501: Symbol with a name that the program computes', () => {
  test('an interpolated string gives its text', () => {
    expect(run('[symbol("x{k}") for k in 1..2]')).toBe('["x1","x2"]');
  });

  test('a call that gives a string gives its text', () => {
    expect(run('f(nm: string) = symbol(String(nm))\nf("x")')).toBe('x');
  });

  test('a symbol whose value is a string gives that text', () => {
    expect(run('let nm = "x"\nsymbol(nm)')).toBe('x');
    expect(run('f(nm: string) = symbol(nm)\nf("y")')).toBe('y');
    // A name of more than one letter prints in quotes.
    expect(run('let nm = "x"\nsymbol(nm, 2)')).toBe('"x2"');
  });

  test('a symbol whose value is an integer gives its digits after the first operand', () => {
    expect(run('[symbol("x", k) for k in 1..2]')).toBe('["x1","x2"]');
    expect(run('let k = 2\nsymbol("x", k)')).toBe('"x2"');
    expect(run('let k = 1000001\nsymbol("x", k)')).toBe('"x1000001"');
    expect(run('[symbol("x", k + 1) for k in 1..2]')).toBe('["x2","x3"]');
  });

  test('an operand whose value is not a part of a name is a type error', () => {
    const { value } = executeEpsil(new ComputeEngine(), 'symbol("x", 1.5)');
    expect(JSON.stringify(value.json)).toContain('incompatible-type');
  });

  test('an error of an operand is the result', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'symbol("x", RuntimeError("oops"))'
    );
    expect(value.operator).toBe('Error');
  });

  test('a symbol whose value is not a string gives its own name', () => {
    const ce = new ComputeEngine();
    ce.declare('n', { type: 'integer', value: 5 });
    // The name is `n`, and the value of the call is the value of `n`
    // (CE-3669).
    expect(ce.expr(['Symbol', 'n']).evaluate().json).toBe(5);
    expect(ce.expr(['Symbol', 'u']).evaluate().json).toBe('u');
    // Reading the value of `u` does not declare it.
    expect(ce.lookupDefinition('u')).toBeUndefined();
  });

  test('the text of a string value is resolved in the current scope', () => {
    const ce = new ComputeEngine();
    ce.declare('nm', { type: 'string', value: ce.string('a') });
    const call = ce.expr(['Symbol', 'nm']);
    expect(call.evaluate().json).toBe('a');
    ce.assign('nm', ce.string('b'));
    expect(call.evaluate().json).toBe('b');
  });

  test('a symbol whose value is a symbol gives the value of that symbol', () => {
    const ce = new ComputeEngine();
    ce.declare('target', 'string');
    ce.declare('nm', 'unknown');
    ce.assign('nm', ce.symbol('target'));
    ce.assign('target', ce.string('x'));
    expect(ce.expr(['Symbol', 'nm']).evaluate().json).toBe('x');
  });
});

describe('CE-3573: a symbol made from a computed name in a formula', () => {
  test('the witnesses: the call is a number in arithmetic', () => {
    expect(run('let nm = "x"\nsymbol(nm) + 1')).toBe('x + 1');
    const { diagnostics, value } = executeEpsil(
      new ComputeEngine(),
      '[symbol("x{k}") + 1 for k in 1..2]'
    );
    expect(diagnostics).toEqual([]);
    expect(value.json).toEqual(['List', ['Add', 'x1', 1], ['Add', 'x2', 1]]);
  });

  // The operators that look for a variable by its name read the computed
  // name as that variable, as for the name written out.
  test.each([
    ['D(symbol(nm)^2, x)', '2x'],
    ['D(symbol(nm)^2 + 3 * symbol(nm), x)', '2x + 3'],
    ['jacobianMatrix([symbol(nm)^2, y], [x, y])', '[[2x,0],[0,1]]'],
    ['integrate(symbol(nm)^2, (x, 0, 1))', '1/3'],
    ['limit(symbol(nm) + 1, x, 2)', '3'],
    ['solve(symbol(nm)^2 = 4, x)', '[2,-2]'],
    ['series(exp(symbol(nm)), x, 0, 2)', '1 + x + 1/2 * x^2 + BigO(x^3)'],
    ['D(sum(symbol(nm)^k, k in 1..2), x)', '2x + 1'],
  ])('with `nm = "x"`, %s is %s', (source, expected) => {
    expect(run(`let nm = "x"\n${source}`)).toBe(expected);
  });

  test('a name that reads the index of a qualified binder is not computed in the caller', () => {
    // The terms are `x1` and `x2`: with `k` read in the caller, the sum
    // would be `2xk`, and its derivative 2. The sum is written out
    // (CE-3667): `x1 + x2` does not hold `xk`.
    expect(run('D(std::sum(symbol("x{k}"), k in 1..2), xk)')).toBe('0');
  });

  test('a qualified call', () => {
    expect(run('let nm = "x"\nD(std::symbol(nm)^2, x)')).toBe('2x');
    expect(run('let nm = "x"\nD(std::symbol(nm)^2, std::symbol(nm))')).toBe(
      '2x'
    );
  });

  test('the name is read in the call of a function', () => {
    expect(run('f(nm: string) = D(symbol(nm)^2, x)\nf("x")')).toBe('2x');
    expect(run('f(nm: string) = D(symbol(nm)^2, x)\nf("y")')).toBe('0');
  });

  test('a name that reads a value of the caller', () => {
    expect(run('let k = 7\nlimit(symbol("x{k}"), x7, 2)')).toBe('2');
    // A bound, a point or an order reads the caller: it is not a variable.
    expect(run('let n = 1\nintegrate(symbol("x{n}")^2, (x1, 0, n))')).toBe(
      '1/3'
    );
    expect(run('let k = 2\nlimit(symbol("x{k}") + 1, x2, k)')).toBe('3');
    expect(run('let n = 2\nD(symbol("x", n)^2, [x2, n])')).toBe('2');
  });

  test('a variable operand that is a computed name', () => {
    expect(run('let nm = "x"\nD(symbol(nm)^2, symbol(nm))')).toBe('2x');
    expect(
      run('let nm = "x"\nintegrate(symbol(nm)^2, (symbol(nm), 0, 1))')
    ).toBe('1/3');
    expect(run('let nm = "x"\nsolve(symbol(nm)^2 = 4, [symbol(nm)])')).toBe(
      '[2,-2]'
    );
    expect(run('let nm = "x"\nlimit(symbol(nm) + 1, symbol(nm), 2)')).toBe('3');
    const ce = new ComputeEngine();
    ce.assign('n', 1);
    const name = ['Symbol', "'x'", 'n'];
    expect(
      ce.expr(['Integrate', ['Power', name, 2], name, 0, 'n']).evaluate().json
    ).toEqual(['Rational', 1, 3]);
  });

  test('an operand that is not a part of a name is the error of the formula', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'D(symbol("x", 1.5)^2, x)'
    );
    expect(JSON.stringify(value.json)).toContain('incompatible-type');
  });
});

// The evaluation of a `Symbol` call that computes its name gives the value of
// the symbol, as the name written out does. A formula operator reads the call
// by its name: the value of the symbol does not apply in the formula.
describe('CE-3669: the value of a symbol whose name the program computes', () => {
  test('CE-3837: a numeric argument that supplies its own name runs once', async () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('tick', {
      signature: '() -> integer',
      pure: false,
      evaluate: () => ce.number(++calls),
    });
    ce.declare('n', {
      type: 'integer',
      value: ce.expr(['tick'], { form: 'raw' }),
    });
    const call = ce.expr(['Symbol', 'n']);
    expect(call.evaluate().json).toBe(1);
    expect((await call.evaluateAsync()).json).toBe(2);
    expect(call.N().re).toBe(3);
    expect(calls).toBe(3);
  });

  test('CE-3839: the entire formula request reads computed names', async () => {
    const ce = new ComputeEngine();
    ce.assign('nm', ce.string('x'));
    ce.assign('x', 5);
    const power = ['Power', ['Symbol', 'nm'], 2];
    const d = ce.expr(['D', ['Evaluate', power], 'x']);
    const pending = d.evaluateAsync();
    expect(ce.expr(power).evaluate().json).toBe(25);
    expect((await ce.expr(power).evaluateAsync()).json).toBe(25);
    expect((await pending).json).toEqual(['Multiply', 2, 'x']);
    expect(d.evaluate().json).toEqual(['Multiply', 2, 'x']);
  });

  test.each([
    ['D(evaluate(symbol(nm)^2), x)', '2x'],
    ['D(evaluate(2 * std::symbol(nm)), x)', '2'],
    ['D(evaluate(x^2), x)', '0'],
    ['integrate(evaluate(symbol(nm)^2), (x, 0, 1))', '1/3'],
    ['solve(evaluate(symbol(nm)^2) = 4, x)', '[2,-2]'],
  ])('CE-3839: %s gives %s', (source, expected) => {
    expect(run(`let x = 5\nlet nm = "x"\n${source}`)).toBe(expected);
  });

  test('the witnesses', () => {
    expect(run('let x = 5\nlet nm = "x"\nsymbol(nm) + 1')).toBe('6');
    const { diagnostics, value } = executeEpsil(
      new ComputeEngine(),
      'let x1 = 3\n[symbol("x{k}") + 1 for k in 1..2]'
    );
    expect(diagnostics).toEqual([]);
    expect(value.json).toEqual(['List', 4, ['Add', 'x2', 1]]);
  });

  test.each([
    ['symbol(nm)', '5'],
    ['symbol(nm)^2', '25'],
    ['std::symbol(nm) + 1', '6'],
    ['f(nm: string) = symbol(nm) * 2\nf("x")', '10'],
  ])('with `x = 5` and `nm = "x"`, %s is %s', (source, expected) => {
    expect(run(`let x = 5\nlet nm = "x"\n${source}`)).toBe(expected);
  });

  test('a numeric approximation of the value', () => {
    const ce = new ComputeEngine();
    ce.assign('nm', ce.string('x'));
    ce.declare('x', { type: 'real', value: ce.expr(['Rational', 1, 3]) });
    expect(ce.expr(['Symbol', 'nm']).evaluate().json).toEqual([
      'Rational',
      1,
      3,
    ]);
    expect(ce.expr(['Symbol', 'nm']).N().re).toBeCloseTo(1 / 3, 15);
  });

  test('the value of a symbol that is assigned later', () => {
    const ce = new ComputeEngine();
    ce.assign('nm', ce.string('x'));
    const sum = ce.expr(['Add', ['Symbol', 'nm'], 1]);
    expect(sum.evaluate().json).toEqual(['Add', 'x', 1]);
    ce.assign('x', 4);
    expect(sum.evaluate().json).toBe(5);
  });

  // The value of `x` does not apply in the formula: the derivative would be
  // 0 and the integral 25.
  test.each([
    ['D(symbol(nm)^2, x)', '2x'],
    ['D(std::symbol(nm)^2, x)', '2x'],
    ['D(symbol(nm)^2, symbol(nm))', '2x'],
    ['D(symbol(nm)^2 + 3 * symbol(nm), x)', '2x + 3'],
    ['jacobianMatrix([symbol(nm)^2, y], [x, y])', '[[2x,0],[0,1]]'],
    ['integrate(symbol(nm)^2, (x, 0, 1))', '1/3'],
    ['integrate(symbol(nm)^2, (symbol(nm), 0, 1))', '1/3'],
    ['limit(symbol(nm) + 1, x, 2)', '3'],
    ['limit(symbol(nm) + 1, symbol(nm), 2)', '3'],
    ['solve(symbol(nm)^2 = 4, x)', '[2,-2]'],
    ['solve(symbol(nm)^2 = 4, [symbol(nm)])', '[2,-2]'],
    ['series(exp(symbol(nm)), x, 0, 2)', '1 + x + 1/2 * x^2 + BigO(x^3)'],
    ['D(sum(symbol(nm)^k, k in 1..2), x)', '2x + 1'],
    ['f(nm: string) = D(symbol(nm)^2, x)\nf("x")', '2x'],
  ])('with `x = 5` and `nm = "x"`, %s is %s', (source, expected) => {
    expect(run(`let x = 5\nlet nm = "x"\n${source}`)).toBe(expected);
  });

  test('the asynchronous evaluation of a formula reads the name', async () => {
    const ce = new ComputeEngine();
    ce.assign('nm', ce.string('x'));
    ce.assign('x', 5);
    const derivative = ce.expr(['D', ['Power', ['Symbol', 'nm'], 2], 'x']);
    expect(derivative.evaluate().json).toEqual(['Multiply', 2, 'x']);
    expect((await derivative.evaluateAsync()).json).toEqual([
      'Multiply',
      2,
      'x',
    ]);
  });

  // The request has the form `Evaluate(Symbol(nm))`, which a copy keeps: an
  // escape that the program writes is the same request.
  test('an `evaluate` written in the formula gives the name', () => {
    expect(run('let x = 5\nlet nm = "x"\nD(evaluate(symbol(nm))^2, x)')).toBe(
      '2x'
    );
    expect(
      run('let x = 5\nlet nm = "x"\nD(symbol(nm)^2, evaluate(symbol(nm)))')
    ).toBe('2x');
  });

  test('a copy of the formula reads the name', () => {
    const ce = new ComputeEngine();
    ce.assign('nm', ce.string('x'));
    ce.assign('x', 5);
    const derivative = ce.expr([
      'D',
      ['Multiply', 'a', ['Power', ['Symbol', 'nm'], 2]],
      'x',
    ]);
    const expected = ['Multiply', 2, 'a', 'x'];
    expect(derivative.evaluate().json).toEqual(expected);
    expect(derivative.structural.evaluate().json).toEqual(expected);
    expect(ce.box(derivative.json).evaluate().json).toEqual(expected);
    expect(derivative.subs({ a: 3 }).evaluate().json).toEqual([
      'Multiply',
      6,
      'x',
    ]);
    const solve = ce.expr([
      'Solve',
      ['Equal', ['Multiply', 'a', ['Power', ['Symbol', 'nm'], 2]], 4],
      'x',
    ]);
    expect(solve.subs({ a: 1 }).evaluate().json).toEqual(['List', 2, -2]);
  });

  test('a call that was the formula of a derivative gives its value in a quotation', () => {
    const ce = new ComputeEngine();
    ce.assign('nm', ce.string('x'));
    ce.assign('x', 5);
    const call = ce.expr(['Symbol', 'nm']);
    expect(ce.expr(['D', ['Power', call, 2], 'x']).evaluate().json).toEqual([
      'Multiply',
      2,
      'x',
    ]);
    expect(ce.expr(['Hold', ['Evaluate', call]]).evaluate().json).toEqual([
      'Hold',
      5,
    ]);
  });

  test('a coefficient of the formula stays a symbol', () => {
    expect(
      run('let a = 3\nlet nm = "a"\nD(evaluate(symbol(nm)) * x^2, x)')
    ).toBe('2a * x');
  });

  test.each([
    ['let x = 5\nlet nm = "x"\nsolve(x^2 = 4, ...[symbol(nm)])', '[2,-2]'],
    ['let x = 5\nlet nm = "x"\nsolve(x^2 = 4, [...[symbol(nm)]])', '[2,-2]'],
    [
      'let x = 5\nlet nm = "x"\njacobianMatrix([x^2], ...[symbol(nm)])',
      '[[2x]]',
    ],
  ])(
    'a spread list of variables holds the symbols: %s is %s',
    (source, expected) => {
      expect(run(source)).toBe(expected);
    }
  );

  test('a spread list of variables computed by a comprehension', () => {
    // The value 3 of `x1` does not apply: `x1` is an unknown.
    expect(
      run(
        'let x1 = 3\nsolve([x1 + x2 = 7, x1 - x2 = 1], ...[symbol("x{k}") for k in 1..2])'
      )
    ).toBe('[(4, 3)]');
  });

  test('the asynchronous evaluation of the call gives the value', async () => {
    const ce = new ComputeEngine();
    ce.assign('nm', ce.string('x'));
    ce.assign('x', 5);
    const sum = ce.expr(['Add', ['Symbol', 'nm'], 1]);
    expect((await sum.evaluateAsync()).json).toBe(6);
  });

  test('a list that holds the call reads the value at each evaluation', () => {
    const ce = new ComputeEngine();
    ce.assign('nm', ce.string('r'));
    ce.declare('r', {
      type: 'real',
      value: ce.expr(['Random'], { form: 'raw' }),
    });
    const list = ce.expr(['List', ['Symbol', 'nm']]);
    const draws = new Set(
      [1, 2, 3, 4].map((_) => JSON.stringify(list.evaluate().json))
    );
    expect(draws.size).toBeGreaterThan(1);
  });

  test('a name that reads an index of a sum that is written out', () => {
    expect(run('let x1 = 5\nD(sum(symbol("x{k}")^2, k in 1..3), x1)')).toBe(
      '2 * "x1"'
    );
  });
});

// A formula operator stays unevaluated while its formula holds a `Symbol`
// call that computes its name: its rules would read the call as a constant.
describe('CE-3671: a formula that gets a variable from a computed name', () => {
  /** The operator of the value of `source`, which has no diagnostic. */
  const operatorOf = (source: string): string => {
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.diagnostics).toEqual([]);
    return result.value.operator;
  };

  test.each([
    // The name comes through a function of the program.
    ['v(k) = symbol("x{k}")\nD(v(1)^2 + v(2), x1)', 'D'],
    ['v(k) = symbol("x{k}")\nintegrate(v(1)^2, (x1, 0, 1))', 'Integrate'],
    ['v(k) = symbol("x{k}")\nlimit(v(1) + 1, x1, 2)', 'Limit'],
    ['v(k) = symbol("x{k}")\nsolve(v(1)^2 = 4, x1)', 'Solve'],
    // The call is in a block of several statements.
    ['let nm = "x"\nD(do { let w = 2; symbol(nm)^w }, x)', 'D'],
    [
      'let nm = "x"\nintegrate(do { let w = 2; symbol(nm)^w }, (x, 0, 1))',
      'Integrate',
    ],
    // An operator that binds an index by name, and `Residue`.
    ['let k = 1\nlimit(table(symbol("x{k}") + 1, (k, 1, 2)), x1, 3)', 'Limit'],
    ['let nm = "z"\nresidue(1 / symbol(nm), z, 0)', 'Residue'],
    // A name that reads the index of a sum whose bounds are not integer
    // literals, or that has more terms than are written out (CE-3667).
    ['let n = 3\nD(sum(symbol("x{k}")^2, k in 1..n), x1)', 'D'],
    ['D(sum(symbol("x{k}")^2, k in 1..1001), x1)', 'D'],
    // Nested sums share the limit of 1000 terms.
    ['D(sum(sum(symbol("x{k}{j}"), k in 1..200), j in 1..200), x11)', 'D'],
    // The index is the first part of the name, which gives its own name.
    ['D(sum(symbol(k, "x")^2, k in 1..2), kx)', 'D'],
    // The operator form of the derivative, and the numeric operators.
    ['v(k) = symbol("x{k}")\ng(x1) = v(1)^2\nDerivative(g)(3)', 'Apply'],
    ['let nm = "x"\nDerivative((x) => symbol(nm)^2)(3)', 'Apply'],
    ['v(k) = symbol("x{k}")\nNIntegrate((x1) => v(1)^2, 0, 1)', 'NIntegrate'],
    ['v(k) = symbol("x{k}")\nNLimit((x1) => v(1) + 1, 2)', 'NLimit'],
  ])('%s stays unevaluated', (source, operator) => {
    expect(operatorOf(source)).toBe(operator);
  });

  // A block of one statement is that statement, so the name is known before the
  // operator binds its variable (CE-4535).
  test.each([
    [
      'D(if a > 0 { symbol(nm)^2 } else { symbol(nm)^3 }, x)',
      'If(0 < a, 2x, 3x^2)',
    ],
    ['D(do { symbol(nm)^2 }, x)', '2x'],
    ['integrate(do { symbol(nm)^2 }, (x, 0, 1))', '1/3'],
    [
      'series(do { exp(symbol(nm)) }, x, 0, 2)',
      '1 + x + 1/2 * x^2 + BigO(x^3)',
    ],
    ['jacobianMatrix([do { symbol(nm)^2 }], [x])', '[[2x]]'],
    // The name reads the index of a sum that is written out.
    ['D(sum(do { symbol("x{k}")^2 }, k in 1..2), x1)', '2 * "x1"'],
  ])('in a block of one statement, %s is %s', (source, expected) => {
    expect(run(`let nm = "x"\n${source}`)).toBe(expected);
    expect(run(`let x = 5\nlet nm = "x"\n${source}`)).toBe(expected);
  });

  test('the asynchronous evaluation stays unevaluated too', async () => {
    const ce = new ComputeEngine();
    ce.assign('nm', ce.string('x'));
    const derivative = ce.expr([
      'D',
      [
        'Block',
        ['Declare', 'w', "'unknown'", 2],
        ['Power', ['Symbol', 'nm'], 'w'],
      ],
      'x',
    ]);
    expect(derivative.evaluate().operator).toBe('D');
    expect((await derivative.evaluateAsync()).operator).toBe('D');
  });

  test('a derivative of order 0 is the function', () => {
    expect(run('v(k) = symbol("x{k}")\nDerivative(v, 0)(1)')).toBe('"x1"');
  });

  test('the value of an unknown is not read', () => {
    // `x` holds a formula with a computed name, but the unknown `x` of the
    // equation is not that value.
    const ce = new ComputeEngine();
    ce.assign('nm', ce.string('x'));
    ce.assign('x', ce.expr(['Hold', ['Symbol', 'nm']]).op1);
    expect(
      ce.expr(['Solve', ['Equal', ['Subtract', 'x', 2], 0], 'x']).evaluate()
        .json
    ).toEqual(['List', 2]);
  });

  test('the workaround: compute the formula first', () => {
    expect(run('v(k) = symbol("x{k}")\nD(evaluate(v(1)^2 + v(2)), x1)')).toBe(
      '2 * "x1"'
    );
  });
});

// A sum or a product with integer literal bounds whose body computes a name
// is written out before the formula operator binds its variable: each name
// is then known, and the formula reads it as a variable.
describe('CE-3667: a sum of variables whose names the program computes', () => {
  test('the witnesses', () => {
    expect(run('D(sum(symbol("x{k}")^2, k in 1..3), x1)')).toBe('2 * "x1"');
    expect(run('let nm = "x"\nD(std::sum(symbol(nm)^k, k in 1..2), x)')).toBe(
      '2x + 1'
    );
  });

  test.each([
    ['integrate(sum(symbol("x{k}"), k in 1..2), (x1, 0, 1))', '"x2" + 1/2'],
    ['limit(sum(symbol("x{k}"), k in 1..2), x1, 3)', '"x2" + 3'],
    ['solve(sum(symbol("x{k}"), k in 1..2) = 3, x1)', '[3 - "x2"]'],
    ['D(product(symbol("x{k}"), k in 1..2), x1)', '"x2"'],
    ['D(std::sum(symbol("x{k}")^2, k in 1..3), x2)', '2 * "x2"'],
    ['D(sum(symbol("x{k}") * k, k in 1..3), x3)', '3'],
    ['D(sum(std::symbol("x{k}")^2, k in 1..3), x1)', '2 * "x1"'],
    ['D(sum(sum(symbol("x{k}{j}"), k in 1..2), j in 1..3), x11)', '1'],
    // Two indices, and an inner sum that binds the index of the outer one.
    ['D(sum(symbol("x{k}")^2, k in 1..2, j in 1..3), x1)', '6 * "x1"'],
    ['D(sum(sum(symbol("x{k}"), k in 1..2), k in 1..2), x1)', '2'],
    // The variable of the derivative is not the value of the caller.
    ['let x1 = 5\nD(sum(symbol("x{k}")^2, k in 1..3), x1)', '2 * "x1"'],
  ])('%s is %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a sum written in MathJSON with `Limits`', () => {
    const ce = new ComputeEngine();
    const derivative = ce.expr([
      'D',
      [
        'Sum',
        ['Power', ['Symbol', ['String', "'x'", 'k']], 2],
        ['Limits', 'k', 1, 3],
      ],
      'x1',
    ]);
    expect(derivative.evaluate().json).toEqual(['Multiply', 2, 'x1']);
  });
});
