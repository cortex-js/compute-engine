import {
  ComputeEngine,
  isFunction,
  isNumber,
  isString,
  isSymbol,
  type Expression,
} from '../../src/compute-engine.js';
import { formatEpsil } from '../../src/epsil';
import { epsilHighlightTokens } from '../../src/epsil-highlight';
import { compileHostProgram } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';

// `~=` and `!~=`: docs/plans/2026-12-23-epsil-approximate-equality.md.

const FUNCTIONS = 'let k = 0\nfunction f(v) scope { k = 10*k + v; v }\n';

function interpret(source: string, tolerance?: number): Expression {
  const ce = new ComputeEngine({ precision: 'machine' });
  if (tolerance !== undefined) ce.tolerance = tolerance;
  const result = executeEpsil(ce, source, { mode: 'interpret' });
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return result.value!;
}

/** The value as plain data; a comparison left unevaluated is its text. */
function plain(x: Expression): unknown {
  if (isFunction(x, 'List') || isFunction(x, 'Tuple')) return x.ops.map(plain);
  if (isSymbol(x, 'True') || isSymbol(x, 'False')) return x.symbol === 'True';
  if (isNumber(x) && x.im === 0) return x.re;
  if (isString(x)) return x.string;
  return x.toString();
}

function machine(source: string): unknown {
  const compiled = compileEpsil(source, { structured: true });
  if (compiled.kind !== 'compiled') throw Error(compiled.message);
  const value = compiled.program.link({ log: () => undefined }).run();
  return JSON.parse(JSON.stringify(value));
}

describe('syntax', () => {
  const ast = (source: string) => {
    const [json, diagnostics] = parseEpsil(source) as unknown as [unknown, unknown[]];
    expect(diagnostics ?? []).toEqual([]);
    return JSON.parse(
      JSON.stringify(json, (key, v) => (key === 'sourceOffsets' ? undefined : v))
    );
  };

  test('the ASCII and the Unicode spellings are the same operators', () => {
    expect(ast('a ≈ b')).toEqual(ast('a ~= b'));
    expect(ast('a ≉ b')).toEqual(ast('a !~= b'));
    expect(JSON.stringify(ast('a ~= b'))).toContain('ApproxEqual');
    expect(JSON.stringify(ast('a !~= b'))).toContain('NotApproxEqual');
  });

  test('a sign, a negation or no space next to the operator', () => {
    expect(ast('x~=-1')).toEqual(ast('x ~= -1'));
    expect(ast('n!~=3')).toEqual(ast('n !~= 3'));
    expect(ast('a + b ~= c * d')).toEqual(ast('(a + b) ~= (c * d)'));
    expect(ast('a ~= b and c')).toEqual(ast('(a ~= b) and c'));
  });

  test('the pipe `~>` and the factorial are unchanged', () => {
    expect(JSON.stringify(ast('n! == 6'))).toContain('Factorial');
    expect(JSON.stringify(ast('xs ~> f'))).not.toContain('ApproxEqual');
  });

  test('formatting keeps the spelling', () => {
    // As for `≤` and `≠`, the space around a Unicode operator stays as written.
    for (const [source, text] of [
      ['a~=b', 'a ~= b\n'],
      ['a!~=b', 'a !~= b\n'],
      ['a ≈ b', 'a ≈ b\n'],
      ['a ≉ b', 'a ≉ b\n'],
    ]) {
      const result = formatEpsil(source);
      expect(result.ok && result.text).toBe(text);
    }
  });

  test('serialization round-trips', () => {
    expect(serializeEpsil(['ApproxEqual', 'a', 'b'])).toBe('a ~= b');
    expect(serializeEpsil(['NotApproxEqual', 'a', 'b'])).toBe('a !~= b');
    expect(serializeEpsil(['ApproxEqual', 'a', 'b', 'c'])).toBe('a ~= b ~= c');
    for (const source of ['a ~= b', 'a !~= b', 'a ~= b ~= c', '(a ~= b) == c'])
      expect(ast(serializeEpsil(ast(source)))).toEqual(ast(source));
  });

  test.each(['~=', '!~=', '≈', '≉'])('`%s` is highlighted as `==` is', (op) => {
    const tokens = (s: string) =>
      epsilHighlightTokens(s).map((t) => ({ ...t, from: 0, to: 0, start: 0, end: 0 }));
    expect(tokens(`a ${op} b`)).toEqual(tokens('a == b'));
  });
});

// Each program has one value, that both the interpreter and the standalone
// compiler must give.
describe('the interpreter and the standalone compiler agree', () => {
  test.each<[string, unknown]>([
    ['0.1 + 0.2 ~= 0.3', true],
    ['0.1 + 0.2 == 0.3', false],
    ['0.1 + 0.2 !~= 0.3', false],
    ['let x = 0.1\nlet y = 0.2\n(x + y ~= 0.3, x + y == 0.3, x ~= -0.1, -x ~= -0.1)', [true, false, false, true]],
    // The tolerance is absolute, and the boundary is included.
    ['let x = 1e-10\nlet y = 1.0000000001e-10\n(x ~= 0, y ~= 0)', [true, false]],
    ['let x = 1e20\n(x ~= x + 1e5, 1e-20 ~= 2e-20)', [false, true]],
    // Not a number, infinities and absent values.
    ['(NaN ~= NaN, NaN !~= NaN, infinity ~= infinity, infinity !~= -infinity)', [false, true, false, true]],
    ['(missing ~= 1, missing !~= 1, nothing ~= 1)', [false, true, false]],
    ['function near(a: real, b: real) -> boolean { a !~= b }\n(near(NaN, 1.0), near(1, 1))', [true, false]],
    // Complex numbers: each part.
    ['let z = 1.0 + 2.0i\n(z ~= z + 1e-12, z ~= 1.0, z !~= 1.0, z ~= z + 1e-9i)', [true, false, true, false]],
    // Collections.
    ['let a = [1.0, 2.0]\nlet b = [1.0, 2.0 + 1e-12]\n(a ~= b, a !~= b, a == b, a ~= [1.0])', [true, false, false, false]],
    ['let a = [1.0, 2.0]\n(a ~= 1, 1 ~= a, a !~= 1)', [[true, false], [true, false], [false, true]]],
    ['let m = [[1.0, 2.0], [3.0, 4.0]]\n(m ~= m, m ~= [[1, 2], [3, 5]], m ~= [1, 3], m ~= 1)', [true, false, false, [[true, false], [false, false]]]],
    ['((1.0, 2.0) ~= (1.0, 2.0 + 1e-12), (1.0, 2.0) ~= (1.0, 2.0, 3.0), (1.0, 2.0) ~= [1.0, 2.0], (1.0, 2.0) ~= 1)', [true, false, false, false]],
    ['([] ~= [], [1, 2] ~= [], (1..3) ~= [1, 2, 3], [NaN] ~= [NaN])', [true, false, true, false]],
    ['([missing, 1.0] ~= 1, [missing, 1.0] ~= [missing, 1.0])', [[false, true], false]],
    // A list and `nothing` are compared as a whole.
    ['([1, 2] ~= nothing, nothing ~= [1, 2], [1, 2] !~= nothing, [] ~= nothing)', [false, false, true, false]],
    ['([1, 2] == nothing, [1, 2] != nothing)', [false, true]],
    // Another pair decides beside a pair with no verdict.
    ['(("a", 1) ~= ("a", 2), (1, "a") ~= (2, "a"), ("a", 1) !~= ("a", 2))', [false, false, true]],
    // Chains.
    ['let a = 1.0\nlet b = 1.0\nlet c = 2.0\n(a ~= b ~= c, a ~= b ~= 1, a !~= b !~= c, a !~= c !~= b, a < c ~= 2.0)', [false, true, false, true, true]],
    // Untyped parameters and conditions.
    ['function near(a, b) { a ~= b }\n(near(1, 1), near([1, 2], [1, 2]), near(1, 2))', [true, true, false]],
    ['if 0.1 + 0.2 ~= 0.3 { "near" } else { "far" }', 'near'],
    ['match 0.1 + 0.2 { x if x ~= 0.3 => "near"; _ => "far" }', 'near'],
    ['let xs = [0.1 + 0.2, 0.3, 0.5]\nxs |> filter(x => x ~= 0.3) |> length', 2],
  ])('%s', (source, value) => {
    expect(plain(interpret(source))).toEqual(value);
    expect(machine(source)).toEqual(value);
  });

  // `k` holds the digits of the arguments in the order of the calls.
  test.each<[string, unknown]>([
    ['f(2) ~= f(1)', [false, 21]],
    ['f(2) !~= f(1)', [true, 21]],
    ['f(1) ~= f(1) ~= f(2) ~= f(3)', [false, 112]],
    ['f(1) !~= f(2) !~= f(2) !~= f(3)', [false, 122]],
    ['f(1) !~= f(2) !~= f(3)', [true, 123]],
    // A chain of two operators is a conjunction that writes the shared
    // operand twice, for `~=` as for `==`.
    ['f(1) < f(2) ~= f(2)', [true, 1222]],
    ['f(1) < f(2) == f(2)', [true, 1222]],
  ])('evaluation order: %s', (chain, value) => {
    const source = `${FUNCTIONS}let r = ${chain}\n(r, k)`;
    expect(plain(interpret(source))).toEqual(value);
    expect(machine(source)).toEqual(value);
  });

  test('the host profile, and `print` of a list of booleans', () => {
    const unit = compileHostProgram('0.1 + 0.2 ~= 0.3');
    if (unit.kind !== 'compiled') throw Error(unit.message);
    const link = unit.program.link();
    if (link.kind !== 'linked') throw Error(link.kind);
    expect(link.run()).toEqual({ kind: 'completed', value: true });
    const lines: string[] = [];
    const compiled = compileEpsil('let xs = [1.0, 2.0]\nprint(xs ~= 1)\n0', { structured: true });
    if (compiled.kind !== 'compiled') throw Error(compiled.message);
    compiled.program.link({ log: (line) => void lines.push(line) }).run();
    expect(lines).toEqual(['[true,false]']);
  });

  // The interpreter does not decide these. The compiled program stops.
  test.each([
    '"a" ~= "a"',
    'set([1, 2]) ~= set([1, 2])',
    '{a: 1} ~= {a: 1}',
    'type point = tuple<x: number, y: number>\npoint(1.0, 2.0) ~= point(1.0, 2.0)',
  ])('no value: %s', (source) => {
    expect(interpret(source).operator).toBe('ApproxEqual');
    expect(() => machine(source)).toThrow('Expected numbers to compare');
  });

  test('an unknown leaves the comparison unevaluated', () => {
    expect(interpret('x ~= y').json).toEqual(['ApproxEqual', 'x', 'y']);
    expect(plain(interpret('[x, 1] ~= [y, 2]'))).toBe(false);
  });

  test('the tolerance of the engine applies to the interpreter', () => {
    expect(plain(interpret('1 ~= 1.005', 0.01))).toBe(true);
    expect(plain(interpret('1 == 1.005', 0.01))).toBe(false);
  });
});

test('machine reals compile to a native comparison', () => {
  const compiled = compileEpsil(
    'function near(a: real, b: real) -> boolean { a ~= b }\nnear(1, 2)',
    { structured: true }
  );
  if (compiled.kind !== 'compiled') throw Error(compiled.message);
  expect(compiled.program.code).toMatch(/Math\.abs\(\(s\d+\)-\(s\d+\)\)<=1e-10/);
});

test('`==` and `!=` compile as before', () => {
  const compiled = compileEpsil(
    'function same(a: real, b: real) -> boolean { a == b }\nsame(1, 2)',
    { structured: true }
  );
  if (compiled.kind !== 'compiled') throw Error(compiled.message);
  expect(compiled.program.code).toMatch(/\(s\d+===s\d+\)/);
  expect(compiled.program.code).not.toContain('1e-10');
});

// Computations of the kinds in `test/epsil/applications/`, whose float
// results differ from the exact value in the last digits.
describe('comparisons from the application corpus', () => {
  test.each([
    // robot-kinematics: a rotation times its transpose.
    'let t = 0.7\nlet r = [[cos(t), -sin(t)], [sin(t), cos(t)]]\nmatrixMultiply(r, transpose(r)) ~= [[1, 0], [0, 1]]',
    // quantum-computing: the norm of a state after a Hadamard gate.
    'let h = 1.0 / sqrt(2.0)\nlet state = [h * (1.0 + 0.0), h * (1.0 - 0.0)]\nsum([a * a for a in state]) ~= 1',
    // pde-and-structures: the radii of a tangent circle.
    'let radii = [0.1, 0.2, 0.3]\nradii[1] + radii[2] ~= radii[3]',
    // optimization and ode-solvers: the end of an iteration.
    'let x = 1.0\nlet last = 0.0\nwhile x !~= last { last = x; x = (x + 2 / x) / 2 }\nx * x ~= 2',
    // engineering-units: a relative tolerance, by a division.
    'let a = 6.02e23\nlet b = 6.02e23 * (1 + 1e-12)\na / b ~= 1 and a !~= b',
  ])('%s', (source) => {
    expect(plain(interpret(source))).toBe(true);
    expect(machine(source)).toBe(true);
  });
});
