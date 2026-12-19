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
    expect(ce.expr(['Symbol', 'n']).evaluate().json).toBe('n');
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
