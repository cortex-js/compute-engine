import { ComputeEngine } from '../../../src/compute-engine';
import { epsilInlayHints } from '../../../src/epsil/inlay-hints';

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

  test('the result type of a call is widened for a let, not for a const', () => {
    expect(
      hints('let n = length([1, 2])\nconst m = length([1, 2])')
    ).toEqual(['n: number', 'm: infinity | integer']);
  });

  test('a result with type variables has no hint, and leaves the others', () => {
    expect(
      hints('let p = Pair(1, 2)\nconst q = Pair(1, 2)\nlet r = Remainder(7, 3)\nlet a = 5')
    ).toEqual(['a: number']);
  });

  test('a call that may map over a list has no hint', () => {
    expect(hints('let w = sin([1, 2])')).toEqual([]);
  });

  test('a value made by the constructor of a nominal type has that type', () => {
    expect(
      hints('type Circle = object{ r: real }\nlet c = Circle(1)')
    ).toEqual(['c: Circle']);
  });

  test('a declared type, a function and a call of a function of the source have no hint', () => {
    expect(
      hints('let k: real = 4\nfunction f(x) { x }\nlet z = f(2)\nlet u')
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
