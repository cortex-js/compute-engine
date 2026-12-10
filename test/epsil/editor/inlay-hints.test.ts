import { ComputeEngine } from '../../../src/compute-engine';
import { epsilInlayHints } from '../../../src/epsil/inlay-hints';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();

/** Each hint as `name: type`. */
function hints(source: string): string[] {
  return epsilInlayHints(ce, source).map((h) => `${h.name}: ${h.type}`);
}

describe('EPSIL INLAY HINTS (CE-1664.10)', () => {
  test('a literal value gives its widened type', () => {
    expect(
      hints('const another = 5\nlet s = "ab"\nlet t = true\nlet L = [1, 2, 3]')
    ).toEqual([
      'another: integer',
      's: string',
      't: boolean',
      'L: list<number>',
    ]);
  });

  test('a variable widens a number literal as the engine does', () => {
    expect(hints('let a = 5')).toEqual(['a: number']);
  });

  test('the offsets: after the name, and the end of the statement', () => {
    const source = 'let total = 5 // the count\nlet b = 1';
    const [hint] = epsilInlayHints(ce, source);
    expect(source.slice(0, hint.offset)).toBe('let total');
    expect(source.slice(0, hint.end)).toBe('let total = 5');
  });

  test('a call of a library function gives its declared result type', () => {
    // Its Epsil spelling and its MathJSON name.
    expect(hints('let r = sin(1)\nlet q = Sin(1)')).toEqual([
      'r: number',
      'q: number',
    ]);
  });

  test('in a body, the result type of a call is widened for a let, not for a const', () => {
    expect(
      hints('function g() {\n  let n = length([1, 2])\n  const m = length([1, 2])\n  0\n}')
    ).toEqual(['n: number', 'm: infinity | integer']);
  });

  test('in a body, a result with type variables has no hint, and leaves the others', () => {
    expect(
      hints('function g() {\n  let p = Pair(1, 2)\n  let r = Remainder(7, 3)\n  let a = 5\n  0\n}')
    ).toEqual(['a: number']);
  });

  test('in a body, a call that may map over a list has no hint', () => {
    expect(hints('function g() {\n  let w = sin([1, 2])\n  0\n}')).toEqual([]);
  });

  test('a top-level declaration has the type that the static check infers (CE-2656)', () => {
    // Widened for a `let`, the tier of the value for a `const`.
    expect(
      hints('const t = 54\nlet q = t + 1\nconst c = t + 1\nlet v = t')
    ).toEqual(['t: integer', 'q: number', 'c: integer', 'v: number']);
    expect(
      hints('let n = length([1, 2])\nconst m = length([1, 2])')
    ).toEqual(['n: number', 'm: integer']);
    expect(hints('let p = Pair(1, 2)\nconst q = Pair(1, 2)')).toEqual([
      'p: tuple<number, number>',
      'q: tuple<integer, integer>',
    ]);
    expect(hints('let w = sin([1, 2])')).toEqual(['w: list<number>']);
  });

  test('a top-level declaration reads a name of an earlier program (CE-2656)', () => {
    const engine = new ComputeEngine();
    executeEpsil(engine, 'const t = 54');
    expect(
      epsilInlayHints(engine, 'let q = t + 1').map((h) => `${h.name}: ${h.type}`)
    ).toEqual(['q: number']);
    expect(engine.lookupDefinition('q')).toBeUndefined();
  });

  test('a value made by the constructor of a nominal type has that type', () => {
    expect(
      hints('type Circle = object{ r: real }\nlet c = Circle(1)')
    ).toEqual(['c: Circle']);
  });

  test('a declared type and a function have no hint', () => {
    expect(hints('let k: real = 4\nfunction f(x) { x }\nlet u')).toEqual([]);
  });

  test('a call of a function of the source has a hint at the top level only', () => {
    expect(hints('function f(x) { x }\nlet z = f(2)')).toEqual(['z: number']);
    expect(
      hints('function f(x) { x }\nfunction g() {\n  let z = f(2)\n  z\n}')
    ).toEqual([]);
  });

  test('a callee declared later in an enclosing scope shadows the library', () => {
    // The body reads the `length` declared after it, not the library's.
    expect(
      hints(
        'function g() { const n = length([1, 2]); n }\nlet length = (xs) => "two"\ng()'
      )
    ).toEqual(['length: function']);
  });

  test('a parenthesized callee keeps the binding visible at the statement', () => {
    // The call starts at `(`: the parameter `length` is the callee.
    expect(
      hints('function g(length) { const n = (length)([1, 2]); n }')
    ).toEqual([]);
  });

  test('a declaration that shadows its callee does not take its type', () => {
    // The inner `f` is the string that the outer `f` returns.
    expect(
      hints(
        'let f: (integer) -> string = (x) => "a"\nfunction g() { const f = f(1); f }'
      )
    ).toEqual([]);
  });

  test('a local of a function body has a hint', () => {
    expect(hints('function f(x) {\n  let inner = "a"\n  inner\n}')).toEqual([
      'inner: string',
    ]);
  });

  test('a source that does not parse gives the hints of what parses', () => {
    expect(hints('let a = "x"\nlet b = ')).toEqual(['a: string']);
  });
});
