import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil, executeEpsilAsync } from '../../../src/epsil.js';

// The names of an argument that is a formula, in the body of the function that gets
// it (`docs/SCOPING-MODEL.md`, "Operators that expect a function"):
//
// - the variable that an operator names is that name in the argument too;
// - the parameter of a function, an index and a local are names of their own.

function run(source: string): string {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value!.toString();
}

/** Check the value of `body` in a function `g(p)` that is called with `argument`:
 * during the call, by the asynchronous route, and in a list and a function that the
 * call returns. */
async function check(body: string, argument: string, expected: string) {
  const source = `function g(p) { ${body} }\ng(${argument})`;
  expect(run(source)).toBe(expected);
  const { value } = await executeEpsilAsync(new ComputeEngine(), source);
  expect(value!.toString()).toBe(expected);
  expect(
    run(`function g(p) { [${body} for i_2 in 1..1] }\ng(${argument})`)
  ).toBe(`[${expected}]`);
  expect(run(`function g(p) { z_2 => ${body} }\ng(${argument})(1)`)).toBe(
    expected
  );
}

type Case = [body: string, argument: string, expected: string];

describe('an index does not capture a name of the argument', () => {
  test.each<Case>([
    ['[p for x in 1..3]', 'x^2', '[x^2,x^2,x^2]'],
    ['[p for x in 1..3 if x > 1]', 'x^2', '[x^2,x^2]'],
    ['[[p for x in 1..2] for y in 1..1]', 'x*y', '[[x * y,x * y]]'],
    ['take([p for x in 1..3], 2)', 'x', '[x,x]'],
    // In the formula of an operator that names a variable.
    ['D(sum(t*p, (x, 1, 2)), t)', 't*x', '4t * x'],
    ['D(product(t*p, (x, 1, 2)), t)', 't*x', '4t^3 * x^2'],
    ['integrate(sum(t*p, (x, 1, 2)), t)', 't*x', '2/3 * x * t^3'],
    ['jacobianMatrix([sum(j*p, (x, 1, 2))], [j])', 'x*j', '[[4j * x]]'],
    ['solve(sum(j*p, (x, 1, 2)) == 4, j)', 'x', '[2 / x]'],
    ['D(sum(x*t*p, (x, 1, 2), (y, 1, x)), t)', 't*x*y', '10t * x * y'],
    ['D(sum(sum(t*p, (x, 1, 2)), (x, 1, 3)), t)', 't*x', '12t * x'],
    ['limit(sum(table(k*p, (k, 1, 3))), t, 2)', 'k*t', '12k'],
    ['limit(sum(map(j => j*t*p, [1, 2])), t, 2)', 't*j', '12j'],
    // An operator below the index names the same variable.
    ['D(sum(t*D(x^2*p, x), (x, 1, 2)), t)', 't*x', '30t'],
    ['D(sum(p*D(x^2*p, x), (x, 1, 2)), t)', 't*x', '30t * x'],
    // An argument without the name of the index.
    ['D(sum(t*p, (x, 1, 2)), t)', 't*y', '4t * y'],
    ['D(sum(t*p*x, (x, 1, 2)), t)', '5', '15'],
  ])('%s with %s', check);

  // The bounds of an index are outside its scope: `p` is the parameter there.
  test.each<Case>([
    ['D(sum(t, (p, 1, p)), t)', '3', '3'],
    ['integrate(sum(t, (p, 1, p)), (t, 0, 1))', '3', '3/2'],
    ['D(sum(t*p, (p, 1, 2)), t)', 't*x', '3'],
    ['limit(t*sum(table(p, (p, 1, p))), t, 2)', '3', '12'],
  ])('an index with the name of the parameter: %s with %s', check);

  test('a deep formula', () => {
    let body: any = ['Sum', ['Multiply', 't', 'p'], ['Limits', 'x', 1, 2]];
    for (let i = 0; i < 2000; i++) body = ['Negate', body];
    const g = ['Function', ['D', body, 't'], 'p'];
    const value = new ComputeEngine().expr(['Apply', g, 'y'] as any).evaluate();
    expect(value.toString()).toBe('2y');
  });
});

describe('a named variable is that name in the argument', () => {
  test.each<Case>([
    ['limit(p*j, j, 2)', 'j', '4'],
    ['limit(p*j, j, 2)', 'm', '2m'],
    ['limit(p/j, j, 0)', 'sin(j)', '1'],
    ['integrate(p*j, (j, 0, 1))', 'j', '1/3'],
    ['integrate(p*j, j)', 'j', '1/3 * j^3'],
    ['D(p*j, j, j)', 'j^2', '6j'],
    ['solve(p == 4, j)', 'j - 1', '[5]'],
    // The variables of an operator inside another one.
    ['limit(D(u*t*p, u), t, 2)', 't*u', '8u'],
    ['D(limit(t*j*p, j, 2), t)', 't*j', '8t'],
    ['D(integrate(t*u*p, (u, 0, 1)), t)', 't*u', '2/3 * t'],
    ['limit(limit(u*t*p, u, 3), t, 2)', 't*u', '36'],
    // A block, a branch and a record.
    ['limit(do { let u = p; u*j }, j, 2)', 'u*j', '4u'],
    [
      'limit(do { let s = 0; for i in 1..3 { s += p*i }; s*j }, j, 2)',
      'j',
      '24',
    ],
    ['limit(if j > 0 { p*j } else { 0 }, j, 2)', 'j', '4'],
    ['limit(do { let u = {a: p}; u.a*j }, j, 2)', 'u*j', '4u'],
    // A function that is applied has a parameter of its own.
    ['D((j => j*t*p)(3), t)', 't*j', '6j * t'],
    ['limit(3 |> (j => j*t*p), t, 2)', 't*j', '12j'],
    ['limit(((j => (i => i*j*t*p))(3))(2), t, 2)', 't', '24'],
    // A piped value is an ordinary argument.
    ['limit((p |> limit(_*t, t, 3))*t, t, 2)', 't', '18'],
  ])('%s with %s', check);

  test('a condition that waits for the variable', () => {
    // The program has a warning, as with the formula written in the call.
    const { value } = executeEpsil(
      new ComputeEngine(),
      'function g(p) { limit(sum(filter([1, 2, 30], j => j < 2*p))*t, t, 2) }\ng(t)'
    );
    expect(value!.toString()).toBe('6');
  });

  test('the list of points reads each element of a list of coefficients', () => {
    expect(
      run('function f(t, k, p) { D(k*p*t^2, t) }\nf([1, 2], [3, 4], k*s)')
    ).toBe('[6k * s,16k * s]');
  });
});

describe('the parameter of a function is not a name of the argument', () => {
  test.each<Case>([
    ['limit(j => p*j, 2)', 'j', '2j'],
    ['limit(j => p, 2)', 'j^2', 'j^2'],
    ['limit(j => [p, j], 2)', 'j^2', '[j^2,2]'],
    ['integrate(j => p*j, 0, 1)', 'j', '1/2 * j'],
    ['limit(u => limit(j => u*j*p, 2), 3)', 'u*j', '6j * u'],
    ['D(limit(j => t*j*p, 2), t)', 't*j', '4j * t'],
    ['limit(t => sum(t*p, (x, 1, 2)), 2)', 't*x', '4t * x'],
    ['limit(j => { let u = p; u = u + p; u*j }, 2)', 'j', '4j'],
    ['limit(j => p*j, 2)', '[j, 2]', '[2j,4]'],
  ])('%s with %s', check);

  test.each([
    ['D(t => p*t, j)', '2j'],
    ['integrate(t => p*t, (j, 0, 1))', '1/3'],
    ['solve(t => p*t == 4, j)', '[2,-2]'],
  ])('the named variable also occurs in the value of p in %s', (body, expected) => {
    expect(
      executeEpsil(new ComputeEngine(), `function g(p) { ${body} }\ng(j)`)
        .value!.toString()
    ).toBe(expected);
  });
});

describe('a function that the formula calls', () => {
  // The body has the names of the caller with their values, and a name that is left
  // in the result is the variable.
  test.each([
    ['D(f(x) + c, x)', '3'],
    ['D(c*f(x), x)', '4x'],
    ['integrate(f(x) + c, (x, 0, 1))', '3/2'],
    ['limit(f(x) + c, x, 2)', '6'],
    ['D(D(f(x)*c, x)*f(x), x)', '16x'],
    ['solve(f(x) + c == 4, x)', '[4/3]'],
    ['solve([f(x) + y == 4, c + y == 1], [x, y])', '[(3, -2)]'],
    // The index is not the `x` of the value of `c`.
    ['D(sum(f(x), (x, 1, 3)) + f(x), x)', '5'],
  ])('a program variable that holds x: %s', (body, expected) => {
    expect(run(`let c = x\nf(z) = z + c\n${body}`)).toBe(expected);
    expect(run(`const c = x\nf(z) = z + c\n${body}`)).toBe(expected);
    expect(
      run(`function g(a) { let c = a; let f = z => z + c; ${body} }\ng(x)`)
    ).toBe(expected);
    expect(
      run(
        `function g(a) { let c = a; let f = z => { let w = z; w + c }; ${body} }\ng(x)`
      )
    ).toBe(expected);
  });

  test('a program variable that does not hold x has its value', () => {
    expect(run('let c = 3\nf(z) = z + c\nintegrate(f(x) + c, (x, 0, 1))')).toBe(
      '13/2'
    );
    expect(
      run('let c = 3\nf(z) = D(c^2*z, c)*x\nsolve(f(2) + c == 4, x)')
    ).toBe('[1/12]');
  });

  // The function is an argument: `z => u*z` reads the `u` of the caller, which the
  // operator names.
  test.each<Case>([
    ['limit(p(t), t, 2)', 'z => t*z', '4'],
    ['D(p(t), t)', 'z => t*z', '2t'],
    ['integrate(p(t), (t, 0, 1))', 'z => t*z', '1/3'],
    ['limit(D(u*p(3), u), t, 2)', 'z => u*z', '6u'],
    ['limit(t*sum(map(j => p(j), [1, 2])), t, 2)', 'x => x*t', '12'],
    ['limit(p.f(3)*j, j, 2)', '{f: z => z*j}', '12'],
    ['limit(p[1](3)*j, j, 2)', '[z => z*j]', '12'],
  ])('a function argument: %s with %s', check);

  test('a function argument and a formula argument', () => {
    const list = '[limit(f(k*t*p), t, 2) for k in 1..2]';
    expect(run(`function g(p, f) { ${list} }\ng(t, z => t*z)`)).toBe('[8,16]');
    expect(run(`function g(p) { (f => ${list})(z => t*z) }\ng(t)`)).toBe(
      '[8,16]'
    );
  });

  test('an operator in the function has a variable of its own', () => {
    expect(
      run(
        'function g(c) { let f = z => { let w = z^2; integrate(t*w, (t, 0, 1)) + c }; D(f(x), x) }\ng(x)'
      )
    ).toBe('x + 1');
  });

  test('a recursive call in the argument keeps the chain rule', () => {
    const program = [
      'function r(t, n) { if n < 1 { 1 } else { t*r(t, n - 1) } }',
      'function g(c) { let f = z => { let w = z; w + c }; D(f(r(x, 2)), x) }',
      'g(x)',
    ].join('\n');
    expect(run(program)).toBe('2x + 1');
  });

  test.each([
    [{}, '2'],
    // Also a constant that `evaluate()` keeps as a symbol.
    [{ holdUntil: 'N' as const }, '2'],
  ])('a constant of a host, with %j', (options, expected) => {
    const ce = new ComputeEngine();
    const value = ce.symbol('x');
    ce.declare('k', { isConstant: true, type: 'number', value, ...options });
    ce.assign('h', ce.expr(['Function', ['Add', 'z', 'k'], 'z']));
    const formula = ce.expr(['D', ['h', 'x'], 'x']);
    expect(formula.evaluate().toString()).toBe(expected);
  });
});

describe('a branch with a local variable', () => {
  const IF = 'if x > 0 { let w = x*p; w } else { p }';
  test.each<Case>([
    [`D(${IF}, x)`, 'x', 'If(0 < x, 2x, 1)'],
    [`D(${IF}, x)`, 'w*x', 'If(0 < x, 2w * x, w)'],
    [`D(${IF}, x)`, 'w + x', 'If(0 < x, w + 2x, 1)'],
    [`limit(${IF}, x, 2)`, 'x', '4'],
    [`integrate(${IF}, (x, 1, 2))`, 'x', '7/3'],
    [`integrate(${IF}, (x, 1, 2))`, 'w*x', '7/3 * w'],
    [`integrate(${IF}, (x, 1, 2))`, '[x, 1]', '[7/3,3/2]'],
  ])('%s with %s', check);

  test('a program variable that holds x', () => {
    expect(run(`let p = x\nD(${IF}, x)`)).toBe('If(0 < x, 2x, 1)');
  });

  test('a function in the value of a local reads the local, not the outer name', () => {
    expect(run('D(do { let f = n => f(n)*x; f(x) }, x)')).toBe(
      'D(Apply((n) => x * f(n), x), x)'
    );
  });
});

describe('a list argument', () => {
  // The value is the one of the list written in place of the parameter.
  test.each<Case>([
    ['D(p*j^2, j)', '[1, 2]', '[2j,4j]'],
    ['D((p, j), j)', '[1, 2]', '([0,0], 1)'],
    ['D([p, j^2], j)', '[1, 2]', '[[0,0],2j]'],
    ['integrate(D(p + t, t)*j, (j, 0, 2))', '[1, 2]', '[2,2]'],
    ['D(sum(p)*j, j)', '[j, 2]', '2j + 2'],
    ['limit(product(p)*j, j, 2)', '[j, 2]', '8'],
    ['limit(reduce(p, (a, b) => a + b*p[1])*j, j, 2)', '[j, 2]', '12'],
    ['limit(norm(D(p + t, t), 1)*j, j, 2)', '[1, 2]', '4'],
    ['integrate(p[5]*j, (j, 0, 1))', '[1, 2]', 'NaN'],
    ['D(sum(p), j)', '[[1, 2], [3, 4]]', '[0,0]'],
    ['D(sum(p), j)', '[(1, 2), (3, 4)]', '(0, 0)'],
  ])('%s with %s', async (body, argument, expected) => {
    expect(run(body.replace(/\bp\b/g, argument))).toBe(expected);
    await check(body, argument, expected);
  });

  // With a list for the variable, a bound or a point, element `i` of the value
  // reads element `i` of each list.
  test.each([
    ['D(p*x^2, x)', '[6,16]'],
    ['D([p, p*x^2, x], x)', '[[0,0],[6,16],1]'],
    ['do { let y = x; D(p*y^2, y) }', '[6,16]'],
    ['integrate(p*x, x)', '[9/2,16]'],
    ['integrate(p*j, (j, 0, x))', '[9/2,16]'],
    ['limit(p*j, j, x)', '[3,8]'],
    ['D(D(p*x^2*j, x), j)', '[6,16]'],
  ])('%s with a list for x', (body, expected) => {
    expect(run(`function g(p, x) { ${body} }\ng([1, 2], [3, 4])`)).toBe(
      expected
    );
  });

  test('a list of the program', () => {
    expect(run('let zs = [j, 2]\nD(sum(zs), j)')).toBe('1');
    expect(run('let xs = map(i => 1/i, 1..500)\nD(sum(xs), j)')).toBe('0');
    expect(run('D(sum(1..j), j)')).toBe('D(sum(1..j), j)');
  });

  const effect = 't => do { print("effect"); t^2 }';
  test.each([
    ['limit([p*j, f(j)], j, 2)', effect],
    ['limit([p*j, j], j, f(2))', effect],
    ['let g = t => f(t); integrate([p*j, j], (j, 0, g(2)))', effect],
    ['D(limit(p + t, t, f(1)) + j, j)', effect],
    ['limit([p*j, j], j, f.r(2))', `{r: ${effect}}`],
  ])('an effect runs once: %s with %s', (body, argument) => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const source = `function g(p, f) { ${body} }\ng([1, 2], ${argument})`;
    expect(executeEpsil(ce, source).diagnostics).toEqual([]);
    expect(lines).toEqual(['effect']);
  });
});

describe('evaluate(...) in the formula of a named variable is an ordinary call', () => {
  test.each<Case>([
    ['D(sum(t*evaluate(p), (x, 1, 2)), t)', 't*x', '4t * x'],
    ['D(sum(t*evaluate(p + x), (x, 1, 2)), t)', 'x', '2x + 3'],
    ['limit((j => j*t*evaluate(p + j))(3), t, 2)', 't', '30'],
    ['limit(limit(u*t*evaluate(p), u, 3), t, 2)', 't*u', '36'],
    ['limit(3 |> (j => { let p = evaluate(p); j*t*p }), t, 2)', 't', '12'],
    ['D(sum(t*evaluate(limit(x^2, x, 3)), (x, 1, 2)), t)', '1', '18'],
  ])('%s with %s', check);

  test('the variable has no value in it', () => {
    expect(
      run('let u = 9\nlimit(limit(limit(v*u*t*evaluate(u), v, 4), u, 3), t, 2)')
    ).toBe('72');
  });

  test('it runs each time that the formula reads it', () => {
    const count = (body: string) =>
      run(
        `let n = 0\nfunction h(z) scope { n = n + 1; z }\nlet r = ${body}\n[r, n]`
      );
    expect(count('D(sum(t*evaluate(h(x)), (x, 1, 2)), t)')).toBe('[3,2]');
    expect(count('limit((j => j*t*evaluate(h(t)))(3), t, 2)')).toBe('[12,1]');
  });
});

describe('a table with an iterator', () => {
  test.each<Case>([
    ['limit(sum(table(k*p, k in 1..3)), t, 2)', 't', '12'],
    ['limit(sum(table(k*p, (k, 3))), t, 2)', 't', '12'],
    ['limit(sum(std::table(k*p, (k, 1, 5, 2))), t, 2)', 't', '18'],
    [
      'limit(sum(flatten(table(k*j*p, k in 1..2, j in 1..k))), t, 2)',
      'k*t',
      '14k',
    ],
    ['limit(sum(p |> table(k*_, (k, 1, 3))), t, 2)', 'k*t', '12k'],
    // The index hides a parameter of the function.
    ['limit(sum(table(p*t, (p, 1, 3))), t, 2)', '7', '12'],
  ])('%s with %s', check);

  test.each(['function g(p: integer) { OP }\ng(4)', 'let p = 1 + 3\nOP'])(
    'a table with no body in a pipe: %s',
    (program) => {
      const pipe = 'length(p |> table((k, 1, 3)))';
      expect(run(program.replace('OP', `limit(t*${pipe}, t, 2)`))).toBe(
        run(program.replace('OP', `2*${pipe}`))
      );
    }
  );

  test('a table that an operator inspects as written is kept', () => {
    const same = 'IsSame(table(k, (k, 3)), table(k, (k, 1, 3)))';
    expect(run(`limit(If(${same}, 1, 2)*t, t, 2)`)).toBe(
      run(`If(${same}, 1, 2)*2`)
    );
  });

  test('a table in the argument of a function with a hold parameter', () => {
    expect(
      run(
        [
          'function h(e, hold v) { sum(e) }',
          'function g(p) { limit(h(table(k*p, (k, 3)), x), t, 2) }',
          'g(t)',
        ].join('\n')
      )
    ).toBe('12');
  });

  test('a table in the argument of a lazy operator of the host is kept', () => {
    const ce = new ComputeEngine();
    const heads: string[] = [];
    ce.declare('Inspect', {
      lazy: true,
      signature: '(any) -> number',
      operands: () => [],
      canonical: (ops) => {
        heads.push(ops[0].operator);
        return ce.One;
      },
    });
    const table = ['Table', ['Multiply', 'k', 't'], ['Tuple', 'k', 1, 3]];
    ce.expr(['D', ['Multiply', 't', ['Inspect', table]], 't'] as any);
    expect(new Set(heads)).toEqual(new Set(['Table']));
  });

  test('a table in a quotation, or of another definition, is kept', () => {
    const ce = new ComputeEngine();
    const table = ['Table', ['Multiply', 'k', 't'], ['Tuple', 'k', 1, 3]];
    expect(ce.expr(['D', ['Hold', table], 't'] as any).json).toEqual([
      'D',
      ['Hold', table],
      't',
    ]);
    expect(
      run('function Table(a, b) { 5t }\nD(Table(k*t, (k, 1, 3)), t)')
    ).toBe('5');
  });
});

describe('a literal whose parameter gets another name, around a formula', () => {
  test.each([
    ['map(j => D((i => i*t*p)(3)*j, t), [1, 2])', 't*j', '[6j * t,12j * t]'],
    [
      'map(j => D(sum(t*p*i, (i, 1, 2))*j, t), [1, 2])',
      't*i*j',
      '[6i * j * t,12i * j * t]',
    ],
    [
      'map(j => map(k => D((i => i*t*p)(k)*j, t), [1, 2]), [1, 2])',
      't*j*k',
      '[[2j * k * t,4j * k * t],[4j * k * t,8j * k * t]]',
    ],
    // An element of the list has the variable.
    ['map(j => D((i => i*t*p)(3)*j, t), [t, 2])', 't*j', '[9j * t^2,12j * t]'],
    // The variable of the operator is the parameter of the literal around the list.
    ['(u => [D(u^2*k*p, u) for k in 1..2])(5)', 'u', '[75,150]'],
    [
      '(u => [limit(D(u^2*k*t*p, u), t, 2) for k in 1..2])(5)',
      't*u',
      '[300,600]',
    ],
    ['(u => k => limit(D(u^2*k*t*p, u), t, 2))(5)(2)', 't*u', '600'],
    [
      '((f, u) => [limit(D(f(u)*k*t*p, u), t, 2) for k in 1..2])(z => z^2*u, 5)',
      't*u',
      '[2000,4000]',
    ],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
  });

  test('the antiderivative of a derivative at a point reads the variable of the program', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, 'integrate((u => D(u^2*t^2, u))(5), t)');
    expect(value!.toString()).toBe('10/3 * t^3');
    ce.assign('t', 3);
    expect(value!.evaluate().toString()).toBe('90');
  });
});

describe('CE-4419: an element of a later clause has the values of the earlier indexes', () => {
  test('the witness', () => {
    const printed: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: { log: (line) => void printed.push(line), readLine: () => '' },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'print([m for k in 1..2, m in [D(k*z^2, z)]])',
        'print([m for k in 1..2, m in [integrate(k*z, (z, 0, 1))]])',
        'print([m for k in 1..2, m in [limit(k*z, z, 2)]])',
        'print([m for k in 1..2, m in [solve(z == k, z)]])',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(printed).toEqual(['[2z,4z]', '[1/2,1]', '[2,4]', '[[1],[2]]']);
  });

  const lists: [list: string, expected: string][] = [
    ['[m for k in 1..2, m in [D(k*z^2, z)]]', '[2z,4z]'],
    ['[m + k for k in 1..2, m in [D(k*z^2, z)]]', '[2z + 1,4z + 2]'],
    [
      '[(a, b) for k in 1..2, (a, b) in [(D(k*z^2, z), k)]]',
      '[(2z, 1),(4z, 2)]',
    ],
    ['[m for (k, j) in [(1, 2), (3, 4)], m in [D(k*z^j, z)]]', '[2z,12z^3]'],
    ['[m for k in 1..2, m in {a: D(k*z^2, z)}]', '[("a", 2z),("a", 4z)]'],
    [
      '[m for k in 1..2, m in map(t => D(k*t*z^2, z), [1, 2])]',
      '[2z,4z,4z,8z]',
    ],
    // The guard and a third clause read the element.
    ['[m for k in 1..2, m in [limit(k*z, z, 2)] if m > 2]', '[4]'],
    ['[n for k in 1..2, m in [D(k*z^2, z)], n in [m, m*k]]', '[2z,2z,4z,8z]'],
    // The later clause binds the name of the earlier index again.
    ['[k for k in 1..2, k in [D(k*z^2, z), D(k*z^3, z)]]', '[2z,3z^2,4z,6z^2]'],
    // The index holds the variable of the operator.
    ['[m for k in [z, 2z], m in [D(k*z^2, z)]]', '[3z^2,6z^2]'],
    // A function keeps the value of the index.
    ['[m(3) for k in 1..2, m in [x => D(k*t^2, t) + x]]', '[2t + 3,4t + 3]'],
  ];
  test.each(lists)('%s', (list, expected) => {
    expect(run(list)).toBe(expected);
    expect(run(`let k = 11\n${list}`)).toBe(expected);
  });

  test('the asynchronous route', async () => {
    const { value } = await executeEpsilAsync(new ComputeEngine(), lists[0][0]);
    expect(value!.toString()).toBe(lists[0][1]);
  });

  test('a `k` of the caller is not the index', () => {
    expect(run('function g(p) { [m for k in 1..2, m in [p]] }\ng(k)')).toBe(
      '[k,k]'
    );
    expect(
      run('function g(p) { [m for k in 1..2, m in [D(k*p, z)]] }\ng(k*z)')
    ).toBe('[k,2k]');
  });

  // A function of a later clause shares the index with the body, and can
  // assign it.
  test.each([
    ['[m(5) for s in [0, 100], m in [x => { s += x; s }]]', '[5,105]'],
    [
      '[(m(), m(), k) for k in 1..2, m in [() => { k = k + 1; k }]]',
      '[(2, 3, 1),(3, 4, 2)]',
    ],
    ['[m[1](5) for s in [0, 100], m in [[x => { s += x; s }]]]', '[5,105]'],
    [
      '[(m[1](0), m[2](0)) for k in 1..2, m in [(x => { k = k + 1; k }, x => k)]]',
      '[(2, 2),(3, 3)]',
    ],
    [
      '[(m[1](0), m[2]) for k in 1..2, m in [(x => { k = k + 1; k }, D(k*z^2, z))]]',
      '[(2, 2z),(3, 4z)]',
    ],
  ])('%s', (list, expected) => {
    expect(run(`listFrom(${list})`)).toBe(expected);
  });

  test('a loop and a parallel comprehension', () => {
    const ce = new ComputeEngine();
    const clauses = [
      ['Element', 'k', ['Range', 1, 2]],
      [
        'Element',
        'm',
        ['List', ['D', ['Multiply', 'k', ['Square', 'z']], 'z']],
      ],
    ];
    expect(
      ce
        .expr(['ParallelComprehension', 'm', ...clauses] as any)
        .evaluate()
        .toString()
    ).toBe('[2z,4z]');
    const isLast = ['Equal', 'm', ['Multiply', 4, 'z']];
    expect(
      ce
        .expr([
          'Loop',
          ['If', isLast, ['Break', 'm'], 'Nothing'],
          ...clauses,
        ] as any)
        .evaluate()
        .toString()
    ).toBe('4z');
  });
});

describe('CE-4244: a call of a function with a bind parameter in a value that leaves a call', () => {
  const HOLD = [
    'hold dd(e, bind v) = D(e, v)',
    'hold same(e, bind v) = e',
    'hold twice(e, bind v) = D(e, v) + D(e*v, v)',
    'hold total(e, bind i, n) = sum(e, (i, 1, n))',
    'hold lim(e, bind v, a) = limit(e, v, a)',
    'hold integ(e, bind v) = integrate(e, v)',
    'hold both(e, bind u, bind v) = D(e, u) + D(e, v)',
    'times(hold e, bind v, n) = n*D(e, v)',
  ].join('\n');

  test('the witness', () => {
    const program = (body: string) =>
      `hold dd(e, bind v) = D(e, v)\nfunction g(p) { ${body} }\ng(k*t)`;
    expect(run(program('[dd(k*p, k) + p for k in 1..2]'))).toBe(
      '[k * t + 2t,k * t + 4t]'
    );
    expect(run(program('[dd(k*k*p, k) + p for k in 1..2]'))).toBe(
      '[k * t + 3t,k * t + 12t]'
    );
    expect(run(program('sum(dd(k*p, k) + p, (k, 1, 2))'))).toBe('2k * t + 6t');
  });

  // The value of a list that the call returns, and the one of a list that the
  // body computes during the call.
  test.each([
    ['dd(k*p, k)', 'k*t', '[2t,4t]'],
    ['dd(k*p, k)', '[k, t]', '[[2,t],[4,t]]'],
    ['dd(k*u*p, u) + p', 'u*t', '[3t * u,5t * u]'],
    ['dd(k*u*p, u) + p', 'k*u', '[3k * u,5k * u]'],
    ['do { let j = 3; dd(k*j*p, k) + p }', 'k*j', '[j * k + 6j,j * k + 12j]'],
    // The parameter outside a calculus operator is a name of the caller.
    ['same(k*p, k)', 'k*t', '[k * t,2k * t]'],
    ['same(k, k) + p', 'k*t', '[k * t + 1,k * t + 2]'],
    ['twice(k*p, k)', 'k*t', '[5t,16t]'],
    ['total(k*p, k, 3)', 'k*t', '[14t,14t]'],
    ['lim(k*p, k, 5)', 'k*t', '[25t,25t]'],
    ['integ(k*p, k)', 'k*t', '[1/3 * t,8/3 * t]'],
    ['both(k*j*p, k, j) + p', 'k*t', '[2j * t + 2k * t,4j * t + 3k * t]'],
    // An operand that the function does not hold is evaluated in the caller.
    ['times(k*p, k, k)', 'k*t', '[2t,8t]'],
    ['times(k*p, k, p)', 'k*t', '[2k * t^2,4k * t^2]'],
    ['times(k*j, k, k) + p', 'k*t', '[k * t + j,k * t + 2j]'],
    // Without a binding around the call, `i` is the imaginary unit.
    ['total(i*p, i, k) + total(j, j, k)', 'j', '[j + 1,3j + 3]'],
    ['total(i*p, i, 3) + dd(k*p, k)', 'k*t', '[6k * t + 2t,6k * t + 4t]'],
    // A call in the argument of another one.
    ['same(dd(k*k*p, k), k)', 'k*t', '[3t,12t]'],
    ['dd(D(k*k*p, k), k)', 'k*t', '[6t,12t]'],
  ])('%s with %s', (element, argument, expected) => {
    const list = `[${element} for k in 1..2]`;
    const call = `g(${argument})`;
    expect(run(`${HOLD}\nfunction g(p) { ${list} }\n${call}`)).toBe(expected);
    expect(run(`${HOLD}\nfunction g(p) { let r = ${list}; r }\n${call}`)).toBe(
      expected
    );
  });

  test.each([
    [
      'g(p) { map(k => dd(k*p, k) + p, [1, 2]) }',
      'g(k*t)',
      '[k * t + 2t,k * t + 4t]',
    ],
    ['g(p) { k => dd(k*p, k) + p }', 'g(k*t)(3)', 'k * t + 6t'],
    ['g(p) { take([dd(k*p, k) for k in 1..oo], 2) }', 'g(k*t)', '[2t,4t]'],
    [
      'g(p) { q => [dd(k*p*q, k) for k in 1..2] }',
      'g(k*t)(k*s)',
      '[3s * t,12s * t]',
    ],
    ['g(f) { [dd(k*f(k), k) for k in 1..2] }', 'g(z => k*z)', '[3,12]'],
    // The variable of the call is a parameter of the function around it.
    ['g(k, p) { [dd(j*k^2*p, k) for j in 1..2] }', 'g(5, k*z)', '[75z,150z]'],
    ['g(p) { same(dd(k*k*p, k), k) }', 'g(k*t)', '3t * k^2'],
  ])('%s, %s', (definition, call, expected) => {
    expect(run(`${HOLD}\nfunction ${definition}\n${call}`)).toBe(expected);
  });

  test('the variable of another call does not change a call', () => {
    const source = `${HOLD}
      function g(p) { [dd(expand((k + p)^2), k) + total(j, j, 2) for k in 1..2] }`;
    expect(run(`${source}\ng(j)`)).toBe('[2j + 5,2j + 7]');
  });

  test('the operands that the function does not hold are evaluated in order', () => {
    const body = 'k => h(k*p, k, tick(), tick() + k)';
    const source = `let n = 0
      function tick() scope { n = n + 1; n }
      h(hold e, bind v, a, b) = D(e, v) + 10*a + b
      function g(p) { ${body} }`;
    // `2*3*t + 10*1 + (2 + 3)`
    expect(run(`${source}\ng(k*t)(3)`)).toBe('6t + 15');
  });

  test('an operand that the function does not hold assigns the variable', () => {
    const source = `h(hold e, bind v, a) = D(e, v) + a
      function g(p) { k => h(k*p, k, do { k = 5; 0 }) }`;
    expect(run(`${source}\ng(k*t)(3)`)).toBe('10t');
  });

  test('a limit does not give its variable a value in the argument', () => {
    const source = `${HOLD}
      function g(p) { [limit(dd(x*p, x)/x, x, 2) for k in 1..2] }`;
    // `dd(x^3, x)/x` is `3x`.
    expect(run(`${source}\ng(x^2)`)).toBe('[6,6]');
  });

  test('an operand that a library operator keeps as written', () => {
    const source = `hold same(e, bind v) = e
      function g(p) { [same(expand(p*(z+1)), k) for k in 1..2] }`;
    expect(run(`${source}\ng(k + 1)`)).toBe(
      '[k * z + k + z + 1,k * z + k + z + 1]'
    );
  });

  test('an operand kept as written that the function does not hold', () => {
    const source = `times(hold e, bind v, n) = n*D(e, v)
      function g(p) { [times(k*p, k, simplify(p + p)) for k in 1..2] }`;
    expect(run(`${source}\ng(k)`)).toBe('[4k,8k]');
    const latex = `h(hold e, bind v, a) = D(e, v)
      function g(p) { [h(k*p, k, Latex(p)) + p for k in 1..2] }`;
    expect(run(`${latex}\ng(k*t)`)).toBe('[k * t + 2t,k * t + 4t]');
  });

  test('an argument with a function that has no definition', () => {
    const source = `${HOLD}\nfunction g(p) { [dd(k*p, k) for k in 1..2] }`;
    expect(run(`${source}\ng(k*f(t))`)).toBe('[2f(t),4f(t)]');
  });

  test('a held argument with an effect is evaluated at each read', () => {
    const source = `let n = 0
      function tick() scope { n = n + 1; n }
      hold same(e, bind v) = e
      hold g(p) = [same(p + p, k) for k in 1..2]`;
    expect(run(`${source}\ng(k*tick())`)).toBe('[3k,7k]');
  });

  test('a held argument is shown as written by Latex', () => {
    const source = `hold same(e, bind v) = e
      hold g(p) = [same(Latex(p), k) for k in 1..2]`;
    expect(run(`${source}\ng(k + k)`)).toBe('["k+k","k+k"]');
  });

  test('a call that waits for a condition', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `${HOLD}
      function g(p) { if c > 0 { [dd(k*k*p, k) for k in 1..2] } else { p } }
      g(k*t)`
    );
    ce.assign('c', 1);
    expect(value!.evaluate().toString()).toBe('[3t,12t]');
    // The expression written as MathJSON has the same value.
    expect(ce.expr(value!.json).evaluate().toString()).toBe('[3t,12t]');
  });

  test('with evaluateAsync()', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      `${HOLD}\nfunction g(p) { [dd(k*p, k) + p for k in 1..2] }\ng(k*t)`
    );
    expect(value!.toString()).toBe('[k * t + 2t,k * t + 4t]');
  });
});
