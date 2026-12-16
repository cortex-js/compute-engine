import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { parseSource } from '../../../../src/cli/check';
import { resolveLibraryNames } from '../../../../src/epsil/resolve-library-names';

// CE-233: the integer and string operators that the Epsil corpus uses and
// that the JavaScript target did not lower. Each expected value is the
// interpreter's at that point, stored; an operand that the interpreter
// answers with an error or leaves unevaluated gives NaN or throws, and a
// literal one declines.

const ce = new ComputeEngine();
ce.declare('n', 'integer');
ce.declare('b', 'integer');
ce.declare('m', 'integer');
ce.declare('x', 'real');
ce.declare('s', 'string');
ce.declare('t', 'string');

type Point = Record<string, number | string>;

const run = (json: unknown, p: Point): unknown =>
  compile<'javascript'>(ce.box(json as any), {
    to: 'javascript',
    fallback: false,
  }).run(p as any);

// prettier-ignore
const VALUES: [json: unknown, point: Point, expected: unknown][] = [
  [['IntegerDigits', 'n'], { n: -907 }, [9, 0, 7]],
  [['IntegerDigits', 'n'], { n: 0 }, [0]],
  [['IntegerDigits', 'n', 'b'], { n: 255, b: 16 }, [15, 15]],
  // Byte packing in mdPad and make (CE-3258).
  [['IntegerDigits', 'n', 256, 'm'], { n: -259, m: 4 }, [0, 0, 1, 3]],
  [['IntegerDigits', 'n', 256, 1], { n: 259 }, [3]],
  [['IntegerDigits', 'n', 2, 0], { n: 0 }, []],
  [['Divisors', 'n'], { n: -36 }, [1, 2, 3, 4, 6, 9, 12, 18, 36]],
  [['PrimeFactors', 'n'], { n: -600851475143 }, [71, 839, 1471, 6857]],
  [['PrimeFactors', 'n'], { n: 1 }, []],
  [['DigitSum', 'n'], { n: -99 }, 18],
  [['DigitSum', 'n', 'b'], { n: 255, b: 16 }, 30],
  [['Sigma0', 'n'], { n: 36 }, 9],
  [['Sigma0', 'n'], { n: -6 }, 4],
  [['Sigma0', 'n'], { n: -1 }, 1],
  [['IsOdd', 'x'], { x: -3 }, true],
  [['IsOdd', 'x'], { x: 2.5 }, false],
  [['IsEven', 'x'], { x: -4 }, true],
  [['IsEven', 'x'], { x: 2.5 }, false],
  [['PowerMod', 'n', 'b', 'm'], { n: 3, b: -1, m: 7 }, 5],
  [['PowerMod', 'n', 'b', 'm'], { n: -2, b: 3, m: 5 }, 2],
  // The intermediate products pass 2^53: computed on `bigint` values.
  [['PowerMod', 'n', 'b', 'm'], { n: 2, b: 7830457, m: 1e10 }, 9700303872],
  [['IntegerString', 'n'], { n: -42 }, '-42'],
  [['IntegerString', 'n', 'b'], { n: -5, b: 2 }, '-101'],
  [['NumberFrom', 's'], { s: ' -.5e3 ' }, -500],
  [['NumberFrom', 's', 'b'], { s: '-ff', b: 16 }, -255],
  [['UnicodeScalars', 's'], { s: 'A😀b' }, [65, 128512, 98]],
  [['StringSplit', 's'], { s: '  one two\u3000three ' }, ['one', 'two', 'three']],
  [['StringSplit', 's', 't'], { s: 'a,b,,c', t: ',' }, ['a', 'b', '', 'c']],
  [['StringSplit', 's', 't'], { s: 'ab😀', t: '' }, ['a', 'b', '😀']],
  [['FromDigits', ['IntegerDigits', 'n', 'b'], 'b'], { n: 98765, b: 7 }, 98765],
  [['FromDigits', ['List', 1, 1, 0], 'x'], { x: -2 }, 2],
  [['StringJoin', ['StringSplit', 's', 't'], { str: '.' }], { s: 'a,b', t: ',' }, 'a.b'],
];

describe('CE-233: compiled integer and string operators', () => {
  test.each(VALUES)('%j at %j is %j', (json, p, expected) =>
    expect(run(json, p)).toEqual(expected)
  );
});

describe('CE-233: operands out of the domain', () => {
  test('NaN where the interpreter leaves the call unevaluated', () => {
    expect(run(['PowerMod', 'n', 'b', 'm'], { n: 2, b: -1, m: 4 })).toBeNaN();
    expect(run(['PowerMod', 'n', 'b', 'm'], { n: 2, b: 3, m: 0 })).toBeNaN();
    expect(run(['DigitSum', 'n', 'b'], { n: 5, b: 1 })).toBeNaN();
    expect(run(['Sigma0', 'n'], { n: 0 })).toBeNaN();
  });

  test('a throw where the interpreter gives an error or a list value is undefined', () => {
    expect(() => run(['Divisors', 'n'], { n: 0 })).toThrow(RangeError);
    expect(() => run(['IntegerDigits', 'n', 'b'], { n: 10, b: 1 })).toThrow(
      RangeError
    );
    expect(() => run(['IntegerString', 'n', 'b'], { n: 5, b: 37 })).toThrow(
      RangeError
    );
    expect(() => run(['NumberFrom', 's'], { s: '5.' })).toThrow(RangeError);
    expect(() => run(['NumberFrom', 's', 'b'], { s: '0x1f', b: 16 })).toThrow(
      RangeError
    );
  });

  test('a computed digit width is bounded even for zero', () => {
    for (const m of [-1, 1_000_001])
      expect(() => run(['IntegerDigits', 'n', 256, 'm'], { n: 0, m })).toThrow(RangeError);
    expect(() => run(['IntegerDigits', 'n', 2, 1], { n: 2 ** 60 })).toThrow(RangeError);
  });

  test('an operand beyond the safe integer range throws', () => {
    // The double 2^60 + 1 is 2^60: its digits are those of another number.
    expect(() => run(['IntegerDigits', 'n'], { n: 2 ** 60 })).toThrow(
      /safe integer range/
    );
    expect(() => run(['IsOdd', 'x'], { x: 2 ** 60 })).toThrow(
      /safe integer range/
    );
  });

  test('a literal operand out of the domain declines', () => {
    for (const json of [
      ['IntegerString', 5, 37],
      ['Divisors', 0],
      ['IntegerDigits', 'n', 1],
      ['IntegerDigits', 'n', 2, -1],
      ['IntegerDigits', 'n', 2, 1_000_001],
      ['PowerMod', 2, -1, 4],
      ['NumberFrom', { str: 'abc' }],
      ['NumberFrom', 's', 40],
    ])
      expect(() =>
        compile(ce.box(json as any), { to: 'javascript', fallback: false })
      ).toThrow(/out of its domain/);
  });

  test('a RegExp separator declines', () => {
    expect(() =>
      compile(ce.box(['StringSplit', 's', ['RegExp', { str: ',' }]]), {
        to: 'javascript',
        fallback: false,
      })
    ).toThrow(/not a string/);
  });

  test('GLSL, the interval target and the bigint mode decline', () => {
    for (const json of [
      ['IsOdd', 'n'],
      ['PowerMod', 'n', 3, 7],
      ['Length', ['IntegerDigits', 'n']],
      ['FromDigits', ['List', 1, 'n']],
    ])
      for (const opts of [
        { to: 'glsl' },
        { to: 'interval-js' },
        { to: 'javascript', mode: 'bigint' },
      ])
        expect(() =>
          compile(ce.box(json as any), { ...opts, fallback: false } as any)
        ).toThrow(/Could not compile/);
  });
});

describe('CE-233: Epsil programs of the corpus', () => {
  // The programs of `test/epsil/corpus/` that these lowerings let compile.
  const compiled = (source: string): string => {
    const engine = new ComputeEngine();
    const { ast } = parseSource(source, 'test.epsil', engine);
    resolveLibraryNames(ast!, source, engine);
    const f = compile<'javascript'>(engine.box(ast!), {
      to: 'javascript',
      fallback: false,
    });
    return JSON.stringify(f.run({}));
  };

  test('Armstrong numbers', () => {
    const value = compiled(
      [
        'isArmstrong(n) = do {',
        '  let ds = integerDigits(n)',
        '  let k = length(ds)',
        '  sum(map(d => d^k, ds)) == n',
        '}',
        'filter(1..500, isArmstrong)',
      ].join('\n')
    );
    expect(value).toEqual('[1,2,3,4,5,6,7,8,9,153,370,371,407]');
  });

  test('tokenize a string', () => {
    const value = compiled(
      [
        'let parts = stringSplit("Hello,How,Are,You,Today", ",")',
        '(parts, stringJoin(parts, "."), length(parts))',
      ].join('\n')
    );
    expect(value).toEqual(
      '[["Hello","How","Are","You","Today"],"Hello.How.Are.You.Today",5]'
    );
  });
});
