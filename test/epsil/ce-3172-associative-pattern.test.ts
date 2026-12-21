import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';

//
// CE-3172: a chain of an associative operator (`+`, `*`, `and`, `or`) in a
// pattern is one call with one operand for each term, as the canonical
// subject is (`combineInfix`, `src/epsil/parser.ts`).
//

function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

/** The MathJSON of the pattern of the first case, without source offsets. */
function pattern(source: string): unknown {
  const [json] = parseEpsil(source);
  const strip = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(strip);
    if (typeof x !== 'object' || x === null) return x;
    const o = x as Record<string, unknown>;
    if ('fn' in o) return strip(o.fn);
    if ('sym' in o) return o.sym;
    if ('num' in o) return o.num;
    return x;
  };
  const program = strip(json) as unknown[];
  const match = program[1] as unknown[];
  return (match[2] as unknown[])[1];
}

describe('CE-3172 A PATTERN WITH A CHAIN OF AN ASSOCIATIVE OPERATOR', () => {
  test('the witness', () => {
    expect(
      run(
        '(match x + y + z { a + b + c => "matched"; _ => "no" }, ' +
          'match x + y { a + b => "matched"; _ => "no" })'
      )
    ).toBe('("matched", "matched")');
  });

  test('the pattern is one sum, with or without parentheses', () => {
    expect(pattern('match s { a + b + c => 1 }')).toEqual([
      'Add',
      '_a',
      '_b',
      '_c',
    ]);
    expect(pattern('match s { (a + b) + c => 1 }')).toEqual([
      'Add',
      '_a',
      '_b',
      '_c',
    ]);
    expect(pattern('match s { a + (b + c) => 1 }')).toEqual([
      'Add',
      '_a',
      '_b',
      '_c',
    ]);
    expect(pattern('match s { a * b + c => 1 }')).toEqual([
      'Add',
      ['Multiply', '_a', '_b'],
      '_c',
    ]);
  });

  test('a sum, a product and the connectives', () => {
    expect(run('match x + y + z { a + b + c => [a, b, c]; _ => [] }')).toBe(
      '[x,y,z]'
    );
    expect(
      run('match x + y + z + w { a + b + c + d => [a, b, c, d]; _ => [] }')
    ).toBe('[w,x,y,z]');
    expect(run('match x * y * z { a * b * c => [a, b, c]; _ => [] }')).toBe(
      '[x,y,z]'
    );
    expect(
      run('match x and y and z { a and b and c => [a, b, c]; _ => [] }')
    ).toBe('[x,y,z]');
    expect(run('match x or y or z { a or b or c => [a, b, c]; _ => [] }')).toBe(
      '[x,y,z]'
    );
    expect(run('match x * y + z { a * b + c => [a, b, c]; _ => [] }')).toBe(
      '[x,y,z]'
    );
  });

  test('a pattern of two terms does not match a sum of three terms', () => {
    expect(run('match x + y + z { a + b => [a, b]; _ => [] }')).toBe('[]');
    expect(run('match x + y { a + b + c => [a, b, c]; _ => [] }')).toBe('[]');
  });

  test('a rest binding still takes the other terms', () => {
    expect(run('match x + y + z { a + ...w => w; _ => 0 }')).toBe('y + z');
  });

  // The witnesses of CE-3227
  test('a difference is one sum of signed terms', () => {
    expect(run('match x - y { a - b => [a, b]; _ => "no" }')).toBe('[x,y]');
    expect(run('match x - y { a + b => [a, b]; _ => "no" }')).toBe('[x,-y]');
    expect(run('match x + y - z { a + b - c => [a, b, c]; _ => [] }')).toBe(
      '[x,y,z]'
    );
    expect(run('match x - y + z { a - b + c => [a, b, c]; _ => [] }')).toBe(
      '[x,y,z]'
    );
    expect(run('match x + y - z { a - b => [a, b]; _ => [] }')).toBe('[]');
    expect(run('match x + y { a - b => [a, b]; _ => [] }')).toBe('[]');
    expect(run('match x - 2y { a - b => [a, b]; _ => [] }')).toBe('[x,2y]');
    expect(run('let k = 3; match x - 3 { a - ==k => a; _ => 0 }')).toBe('x');
    expect(run('match sin(x - y) { sin(a - b) => [a, b]; _ => [] }')).toBe(
      '[x,y]'
    );
  });

  test('if let', () => {
    expect(run('if let a + b + c = x + y + z { [a, b, c] } else { [] }')).toBe(
      '[x,y,z]'
    );
  });
});
