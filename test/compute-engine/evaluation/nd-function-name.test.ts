import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

// `ND(f, x)` where `f` is the NAME of a function: the function is applied to
// the point, as `NIntegrate(Sin, 0, 1)` does (CE-1376).

describe('ND of a function given by its name', () => {
  test('a library function gives the value of the call form', () => {
    const ce = new ComputeEngine();
    const named = ce.box(['ND', 'Sin', 1]).N().re;
    const call = ce.box(['ND', ['Sin', 'x'], 'x', 1]).N().re;
    expect(named).toBeCloseTo(Math.cos(1), 9);
    expect(named).toBe(call);
    expect(ce.box(['ND', 'Sin', 1]).evaluate().re).toBe(named);
  });

  test('other library functions', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['ND', 'Exp', 0]).N().re).toBeCloseTo(1, 9);
    expect(ce.box(['ND', 'Ln', 2]).N().re).toBeCloseTo(0.5, 7);
    expect(ce.parse('\\mathrm{ND}(\\cos, \\pi)').N().re).toBeCloseTo(0, 9);
  });

  test('a declared operator with an evaluate handler', () => {
    const ce = new ComputeEngine();
    ce.declare('F', {
      signature: '(real) -> real',
      evaluate: ([x]) => ce.number(x.re ** 3),
    });
    expect(ce.box(['ND', 'F', 2]).N().re).toBeCloseTo(12, 7);
  });

  test('a symbol that holds a number is not the name of a function', () => {
    const ce = new ComputeEngine();
    ce.assign('y', 5);
    expect(ce.box(['ND', 'y', 1]).N().toString()).toContain(
      '"incompatible-type", "function"'
    );
  });

  test('a symbol declared `function` with no value stays unevaluated', () => {
    const ce = new ComputeEngine();
    ce.declare('q', 'function');
    expect(ce.box(['ND', 'q', 1]).N().json).toEqual(['ND', 'q', 1]);
  });

  test('an operator that is not pure stays unevaluated', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['ND', 'Random', 1]).N().json).toEqual(['ND', 'Random', 1]);
  });

  test('an operator that takes no number stays unevaluated', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['ND', 'Length', 1]).N().json).toEqual(['ND', 'Length', 1]);
  });

  test('Epsil nd(sin, 1)', () => {
    const r = executeEpsil(new ComputeEngine(), 'nd(sin, 1)');
    expect(r.diagnostics).toEqual([]);
    expect(r.value.re).toBeCloseTo(Math.cos(1), 9);
  });

  // The effects of a function of several clauses are those of all its clauses.
  test('a function with a clause that writes state (CE-3894)', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `type Log = object{n: integer}
let log = Log(n: 0)
function sq(x: number) -> number { x * x }
function sq(x: Log) -> number { x.n = x.n + 1; 0 }
(nd(sq, 3), nd(x => sq(x), 3))`
    );
    expect(r.diagnostics).toEqual([]);
    const [named, literal] = r.value.ops!;
    expect(named.re).toBeCloseTo(6, 9);
    expect(named.re).toBe(literal.re);
  });

  test('a function of the program that has an effect is applied', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `let count = 0
function one(x: number) scope -> number { count = count + 1; x * x }
function two(x: number) scope -> number { count = count + 1; x * x }
function two(x: string) scope -> number { 0 }
hold function held(x) scope { count = count + 1; x * x }
let a = nd(one, 3)
let countOne = count
let b = nd(two, 3)
let countTwo = count - countOne
(a, b, nd(held, 3), countOne > 0, countOne == countTwo)`
    );
    expect(r.diagnostics).toEqual([]);
    const [one, two, held, ran, sameCount] = r.value.ops!;
    expect(one.re).toBeCloseTo(6, 9);
    expect(two.re).toBe(one.re);
    expect(held.re).toBeCloseTo(6, 9);
    expect(ran.json).toBe('True');
    expect(sameCount.json).toBe('True');
  });

  test('a function of several clauses that gives a point', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `function c(t: number) -> tuple<number, number> { (t, t^2) }
function c(t: string) -> tuple<number, number> { (0, 0) }
function p(t: number) { (t, t^2) }
function p(t: string) { 0 }
(nd(c, 3), nd(x => c(x), 3), nd(p, 3), nd(x => p(x), 3))`
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.nops).toBe(4);
    for (const point of r.value.ops!) {
      expect(point.operator).toBe('Tuple');
      expect(point.ops!.map((x) => x.re)).toEqual([
        expect.closeTo(1, 9),
        expect.closeTo(6, 9),
      ]);
    }
  });

  test('a point when the declared result is a number or a point (CE-4113)', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `function u3(t: number) -> number | tuple<number, number> { (t, t^2) }
(nd(u3, 3), u3(3))`
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.json).toEqual([
      'Tuple',
      ['Tuple', expect.closeTo(1, 9), expect.closeTo(6, 9)],
      ['Tuple', 3, 9],
    ]);
  });

  test.each(['auto', 'off'] as const)(
    'the kind of the value when the declared result does not give it, jit %s',
    (jit) => {
      const ce = new ComputeEngine();
      if (jit === 'off') ce.jit = 'off';
      const r = executeEpsil(
        ce,
        `function point(t: number) -> any { (t, t^2) }
function list(t: number) -> any { [t, t^2] }
function either(t: number) -> list<number> | tuple<number, number> {
  if t > 0 { (t, t^2) } else { [t, t^2] }
}
function scalar(t: number) -> number | tuple<number, number> { t^2 }
[nd(point, 3), nd(list, 3), nd(either, 3), nd(either, -3),
  nd(either, 0.05), nd(either, -0.05), nd(scalar, 3)]`
      );
      expect(r.diagnostics).toEqual([]);
      // Near 0, the samples of `either` have both kinds: the value at the
      // point where the derivative is taken gives the kind.
      expect(r.value.ops!.map((x) => x.operator)).toEqual([
        'Tuple',
        'List',
        'Tuple',
        'List',
        'Tuple',
        'List',
        'Real',
      ]);
    }
  );

  test('a higher derivative with no closed form is a point (CE-4113)', () => {
    const ce = new ComputeEngine();
    const type = 'number | tuple<number, number>';
    const body = ['Tuple', ['Gamma', ['Gamma', 't']], ['Zeta', 't']];
    const f = ['Function', ['Typed', body, { str: type }], 't'];
    const at3 = ce.box(['Apply', ['Derivative', f, 2], 3] as any).N();
    expect(at3.operator).toBe('Tuple');
    expect(at3.nops).toBe(2);
  });

  // The derivative of a value of a declared point type is a plain point, with
  // and without compilation.
  describe.each(['auto', 'off'] as const)(
    'a function that returns a value of a declared point type (CE-4333), jit %s',
    (jit) => {
      const run = (source: string) => {
        const ce = new ComputeEngine();
        if (jit === 'off') ce.jit = 'off';
        const r = executeEpsil(ce, source);
        expect(r.diagnostics).toEqual([]);
        return r.value;
      };
      const derivative = ['Tuple', expect.closeTo(1, 9), expect.closeTo(6, 9)];

      test('the derivative is a point, and the value keeps its type', () => {
        const value = run(`type P = tuple<number, number>
function f(t: number) -> P { P(t, t^2) }
(nd(f, 3), f(3))`);
        expect(value.json).toEqual(['Tuple', derivative, ['P', 3, 9]]);
      });

      test.each([
        [
          'named fields',
          `type P = tuple<x: number, y: number>
function f(t: number) -> P { P(t, t^2) }`,
        ],
        [
          'fields with the names of the parts of a complex number',
          `type P = tuple<re: number, im: number>
function f(t: number) -> P { P(t, t^2) }`,
        ],
        [
          'a result declared any',
          `type P = tuple<x: number, y: number>
function f(t: number) -> any { P(t, t^2) }`,
        ],
        [
          'no declared result',
          `type P = tuple<number, number>
function f(t: number) { P(t, t^2) }`,
        ],
        [
          'a type defined by another type',
          `type P = tuple<number, number>
type Q = P
function f(t: number) -> Q { Q(P(t, t^2)) }`,
        ],
        [
          'a type defined by an alias',
          `type alias A = tuple<number, number>
type P = A
function f(t: number) -> P { P((t, t^2)) }`,
        ],
        [
          'a type with a parameter',
          `type P<T> = tuple<T, T>
function f(t: number) -> P<number> { P(t, t^2) }`,
        ],
      ])('%s', (_, source) => {
        expect(run(source + '\nnd(f, 3)').json).toEqual(derivative);
      });

      test('a function that returns a record stays unevaluated', () => {
        const value = run(`function f(t: number) -> any { {x: t, y: t^2} }
nd(f, 3)`);
        expect(value.json).toEqual(['ND', 'f', 3]);
      });

      test('the derivative of a literal is an operand of a sum of points', () => {
        const value = run(`type P = tuple<number, number>
nd(t => P(t, t^2), 3) + (1, 1)`);
        expect(value.operator).toBe('Tuple');
        expect(value.ops!.map((x) => x.re)).toEqual([
          expect.closeTo(2, 9),
          expect.closeTo(7, 9),
        ]);
      });
    }
  );

  test('a function with no clause for a number stays unevaluated', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `type Log = object{n: integer}
function f(x: string) -> number { 0 }
function f(x: Log) -> number { x.n = 1; 0 }
nd(f, 3)`
    );
    expect(r.value.json).toEqual(['ND', 'f', 3]);
  });
});
