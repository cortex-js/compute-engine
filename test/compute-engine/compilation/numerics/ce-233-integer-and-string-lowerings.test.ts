import { readFileSync } from 'node:fs';
import { executeEpsil } from '../../../../src/epsil.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression.js';
import { parseSource } from '../../../../src/cli/check.js';
import { resolveLibraryNames } from '../../../../src/epsil/resolve-library-names.js';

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
  [['ModularInverse', 'x', 'm'], { x: 3, m: -7 }, -2],
  [['ModularInverse', 'n', 'm'], { n: -3, m: 7 }, 2],
  [['ModularInverse', 'n', 'm'], { n: -3, m: -7 }, -5],
  [['ModularInverse', 'n', 'm'], { n: 0, m: -1 }, 0],
  [['ModularInverse', 'n', 'm'], { n: 0, m: 1 }, 0],
  [['ModularInverse', 'n', 'm'], { n: 2, m: 9007199254740991 }, 4503599627370496],
  [['ModularInverse', ['List', 'n', 5], 7], { n: 3 }, [5, 3]],
  [['PowerMod', 'n', 'b', 'm'], { n: 3, b: -1, m: 7 }, 5],
  [['PowerMod', 'n', 'b', 'm'], { n: -2, b: 3, m: 5 }, 2],
  // The intermediate products pass 2^53: computed on `bigint` values.
  [['PowerMod', 'n', 'b', 'm'], { n: 2, b: 7830457, m: 1e10 }, 9700303872],
  [['IntegerString', 'n'], { n: -42 }, '-42'],
  [['IntegerString', 'n', 'b'], { n: -5, b: 2 }, '-101'],
  // With a width, the last digits are kept (CE-3398), after the sign of a
  // negative integer (CE-3864).
  [['IntegerString', 'n', 'b', 'm'], { n: 5, b: 2, m: 4 }, '0101'],
  [['IntegerString', 'n', 2, 4], { n: -21 }, '-0101'],
  [['IntegerString', 'n', 10, 2], { n: -5 }, '-05'],
  [['IntegerString', 'n', 16, 8], { n: 0xdeadbeef }, 'deadbeef'],
  [['IntegerString', 'n', 2, 3], { n: 0 }, '000'],
  [['IntegerString', 'n', 2, 'm'], { n: 5, m: 0 }, ''],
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
    expect(run(['PowerMod', 'n', 'b', 'm'], { n: 3, b: -1, m: -7 })).toBeNaN();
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

  test('an invalid modular inverse throws only when evaluated', () => {
    for (const [x, m] of [[2, 4], [3, 0], [1.5, 7], [2 ** 60, 7], [3, 2 ** 60]])
      expect(() => run(['ModularInverse', 'x', 'm'], { x, m })).toThrow(RangeError);
    const branch = ['If', ['Equal', 'n', 2], 42, ['ModularInverse', 'n', 6]];
    expect(run(branch, { n: 2 })).toBe(42);
    expect(run(branch, { n: 5 })).toBe(5);
  });

  test('a computed digit width is bounded even for zero', () => {
    for (const m of [-1, 1_000_001])
      expect(() => run(['IntegerDigits', 'n', 256, 'm'], { n: 0, m })).toThrow(RangeError);
    expect(() => run(['IntegerDigits', 'n', 2, 1], { n: 2 ** 60 })).toThrow(RangeError);
    for (const m of [-1, 1_000_001])
      expect(() => run(['IntegerString', 'n', 2, 'm'], { n: 0, m })).toThrow(RangeError);
    expect(() => run(['IntegerString', 'n', 2, 1], { n: 2 ** 60 })).toThrow(RangeError);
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
      ['IntegerString', 'n', 2, -1],
      ['IntegerString', 'n', 2, 1_000_001],
      ['Divisors', 0],
      ['IntegerDigits', 'n', 1],
      ['IntegerDigits', 'n', 2, -1],
      ['IntegerDigits', 'n', 2, 1_000_001],
      ['ModularInverse', 2, 4],
      ['ModularInverse', 'n', 0],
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

  test('GLSL and the interval target decline', () => {
    for (const json of [
      ['IsOdd', 'n'],
      ['ModularInverse', 'n', 7],
      ['PowerMod', 'n', 3, 7],
      ['Length', ['IntegerDigits', 'n']],
      ['FromDigits', ['List', 1, 'n']],
    ])
      for (const to of ['glsl', 'interval-js'])
        expect(() =>
          compile(ce.box(json as any), { to, fallback: false } as any)
        ).toThrow(/Could not compile/);
  });
});

test('CE-3398: IntegerString with a width compiles in a function literal', () => {
  const engine = new ComputeEngine();
  const f = (...operands: (string | number)[]) =>
    compile<'javascript'>(
      engine.expr([
        'Function',
        ['IntegerString', 'm', ...operands],
        ['Typed', 'm', "'integer'"],
      ]),
      { fallback: false }
    );
  expect(f(2).run(5)).toBe('101');
  expect(f(2, 4).run(5)).toBe('0101');
  expect(engine.expr(['IntegerString', 5, 2, 4]).evaluate().string).toBe(
    '0101'
  );
});

test('CE-3398: a function that reads the padded binary digits compiles', () => {
  const engine = new ComputeEngine();
  engine.jit = 'off';
  const { diagnostics } = executeEpsil(
    engine,
    `function covers(imp: string, m: integer) -> boolean {
  let bits = integerString(m, 2, length(imp))
  all(1..length(imp), k => imp[k] == "-" or imp[k] == bits[k])
}`
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const covers = compile<'javascript'>(
    engine.expr([
      'Function',
      ['covers', 'p', 'k'],
      ['Typed', 'p', "'string'"],
      ['Typed', 'k', "'integer'"],
    ]),
    { fallback: false }
  );
  expect(covers.run('01-1', 5)).toBe(true);
  expect(covers.run('01-1', 7)).toBe(true);
  expect(covers.run('01-1', 13)).toBe(false);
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

test('polynomial division and powering in the field of order 11', () => {
  const source = readFileSync(
    'test/epsil/applications/polynomial-algebra.epsil',
    'utf8'
  );
  const part = (from: string, to: string) =>
    source.slice(source.indexOf(from), source.indexOf(to));
  const engine = new ComputeEngine();
  engine.jit = 'off';
  const { diagnostics } = executeEpsil(
    engine,
    part('type alias poly =', '// Horner') +
      part('type alias field =', '// Distinct-degree')
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);

  // This divisor has leading coefficient 3, whose inverse modulo 11 is 4.
  const field = executeEpsil(engine, '{p: 11}').value;
  const a = ['List', 9, 4, 3, 8, 0, 3, 3, 9, 8, 1, 6, 2, 3] as const;
  const b = ['List', 5, 8, 5, 2, 8, 6] as const;
  const d = ['List', 2, 5, 3] as const;
  const div = engine.expr(['fdivmod', field, a, d]);
  const pow = engine.expr(['fpowmod', field, b, 11, d]);
  const js = { to: 'javascript', fallback: false } as const;
  expect(compile(div, js).run({})).toEqual(
    div.evaluate().ops!.map((p) => [...p.each()].map((x) => x.re))
  );
  expect(compile(pow, js).run({})).toEqual(
    [...pow.evaluate().each()].map((x) => x.re)
  );
});
