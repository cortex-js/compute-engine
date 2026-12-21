/**
 * CE-3086: a copy of a record with one field changed, `{...a, y: 5}`, has
 * the record type of `a` when `a` has a record type (a transparent alias
 * or a `record{…}` type), so a function with a parameter of that type
 * accepts the copy. Before, only a declared (nominal) record type gave the
 * copy a record type, and every other copy was a `dictionary<V>`.
 *
 * A dictionary has a finite number of entries, so `ListFrom` of a
 * dictionary-typed application keeps its element type: the computed entry
 * `{[k]: 1}` is a `dictionary<integer>`, not a `dictionary<any>`.
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

const PT =
  'type alias pt = record{x: real, y: real}\n' +
  'f(p: pt) = p.x + p.y\n' +
  'let a: pt = {x: 1, y: 2}\n';

describe('A COPY OF A RECORD WITH ONE FIELD CHANGED', () => {
  test('the witness: a copy of a value of an alias of a record type', () => {
    expect(run(PT + 'f({...a, y: 5})')).toBe('6');
  });

  test('a parameter of a record type', () => {
    expect(
      run(
        'f(p: record{x: real, y: real}) = p.x + p.y\n' +
          'g(q: record{x: real, y: real}) = f({...q, y: 5})\n' +
          'g({x: 1, y: 2})'
      )
    ).toBe('6');
  });

  test('a copy assigned to the variable it copies', () => {
    expect(run(PT + 'a = {...a, y: 7}\nf(a)')).toBe('8');
  });

  test('an optional field given a value', () => {
    expect(
      run(
        'type alias q = record{x: real, y: real?}\n' +
          'g(p: q) = p.x\nlet b: q = {x: 1}\ng({...b, y: 3})'
      )
    ).toBe('1');
  });

  test('a local made with a spread can be given a copy with more keys', () => {
    expect(run(PT + 'let o = {...a, y: 5}\no = {...o, z: 1}\no')).toBe(
      '{"x" -> 1, "y" -> 5, "z" -> 1}'
    );
  });

  test('a copy with a field of another type is refused', () => {
    expect(run(PT + 'f({...a, y: "s"})')).toMatch(/incompatible-type/);
  });

  test('a copy with one more field is refused', () => {
    expect(run(PT + 'f({...a, z: 5})')).toMatch(/incompatible-type/);
  });

  test('a computed key keeps the value type of the entry', () => {
    expect(
      run(
        'f(d: dictionary<integer>) = length(keys(d))\n' +
          'let k = "H"\nf({[k]: 1})'
      )
    ).toBe('1');
  });
});

// The type of a `let` variable with no declared type is a dictionary of its
// widened values, which does not state its keys. A copy of such a variable is
// admitted when its entries can fit, and the call checks the value when it
// runs (CE-3358).
const BOND =
  'type alias bond = record{face: number, coupon: number}\n' +
  'price(b: bond) = b.face * b.coupon\n';

describe('A COPY OF A VARIABLE WITH NO DECLARED TYPE', () => {
  test('the witness: the variable and its copy are accepted', () => {
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      'type alias bond = record{face: number, coupon: number}\n' +
        'price(b: bond) = b.face * b.coupon\n' +
        'let b5 = {face: 100, coupon: 0.05}\n' +
        '(price(b5), price({...b5, coupon: 2}))'
    );
    expect(value.toString()).toBe('(5, 200)');
    expect(diagnostics ?? []).toEqual([]);
  });

  test.each([
    ['a field that the variable does not have', '{...a, coupon: 2}', '200'],
    ['a spread after a written field', '{coupon: 3, face: 1, ...a}', '300'],
    ['a copy of a copy', '{...{...a, face: 5}, coupon: 2}', '10'],
    ['a computed key', '{...a, [k]: 2}', '200'],
    ['a spread of a record after the variable', '{...a, ...r}', '700'],
    ['a value typed wider than its literal', '{...a, coupon: n}', '400'],
    ['a field given NaN', '{...a, coupon: NaN}', 'NaN'],
  ])('%s', (_, copy, expected) => {
    const source =
      'let a = {face: 100}\nlet k = "coupon"\nlet n = 4\n' +
      'let r: record{coupon: number} = {coupon: 7}\n';
    expect(run(BOND + source + `price(${copy})`)).toBe(expected);
  });

  test('a local of a function', () => {
    expect(
      run(
        BOND +
          'function f(x: real) { let a = {face: x, coupon: 1}; price({...a, coupon: 2}) }\n' +
          'f(3)'
      )
    ).toBe('6');
  });

  test('a parameter next to one with no declared type', () => {
    expect(
      run(
        BOND +
          'g(k, b: bond) = k * b.coupon\nlet a = {face: 3, coupon: 1}\n' +
          'g(5, {...a, coupon: 2})'
      )
    ).toBe('10');
  });

  test('a parameter with no declared type', () => {
    expect(
      run(
        BOND + 'bump(b) = price({...b, coupon: 2})\nbump({face: 3, coupon: 1})'
      )
    ).toBe('6');
  });

  test('a dictionary parameter', () => {
    expect(
      run('f(d: dictionary<integer>) = d.x\nlet d = {x: 1}\nf({...d, x: 2})')
    ).toBe('2');
  });

  // Refused before the program runs: the written entry cannot fit.
  test.each([
    ['a written key that the record does not have', '{...a, z: 5}'],
    ['a written value of another type', '{...a, coupon: "s"}'],
  ])('%s is refused by the static check', (_, copy) => {
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      BOND + `let a = {face: 100, coupon: 1}\nprice(${copy})`
    );
    expect(value.toString()).toMatch(/incompatible-type/);
    expect((diagnostics ?? []).map((d) => d.code)).toContain(
      'incompatible-type'
    );
  });

  // Refused when the call runs: only the value tells.
  test.each([
    ['a missing field', 'let a = {face: 100}\nprice({...a, face: 2})'],
    [
      'a key added by an assignment',
      'let a = {face: 1, coupon: 1}\na = {...a, z: 2}\nprice({...a, face: 2})',
    ],
  ])('%s is refused when the call runs', (_, source) => {
    expect(run(BOND + source)).toMatch(/incompatible-type/);
  });

  test('a value that is not in the type of its field is refused', () => {
    const source =
      'g(b: record{x: integer, y: integer}) = b.x\nlet a = {x: 1.5, y: 1}\n';
    expect(run(source + 'g({...a, y: 2})')).toMatch(/incompatible-type/);
    expect(run(source + 'g({...a, x: 2})')).toBe('2');
  });

  test('a function of several clauses', () => {
    expect(
      run(
        BOND +
          'price(b: string) = b\nlet a = {face: 100, coupon: 5}\n' +
          '(price(a), price({...a, coupon: 2}), price("s"))'
      )
    ).toBe('(500, 200, "s")');
  });

  test('a constructor, which checks its payload when it runs', () => {
    const circle =
      'type circle = record{x: number, r: number}\n' +
      'function circle(x, r) { {x: x, r: r} }\n';
    expect(run(circle + 'let a = {x: 1, r: 3}\ncircle({...a, r: 2}).r')).toBe(
      '2'
    );
    expect(run(circle + 'let a = {x: 1, q: 3}\ncircle({...a, r: 2})')).toMatch(
      /incompatible-type/
    );
  });

  // The types are in the signature only, and the application of the literal
  // does not check them.
  test('a host operator whose handler is a function literal', () => {
    const ce = new ComputeEngine();
    ce.declare('H', {
      signature: '(integer, record{face: integer, c: integer}) -> integer',
      evaluate: ce.box([
        'Function',
        ['Field', 'x', "'face'"],
        ['Typed', 'k', "'integer'"],
        'x',
      ]),
    });
    const { value } = executeEpsil(
      ce,
      'let a = {face: 1, z: 3}\nH(1, {...a, face: 2})'
    );
    expect(value.toString()).toMatch(/incompatible-type/);
  });

  // Nothing checks the entries before the handler of a host operator runs.
  test('a parameter of a host operator', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('HostPrice', {
      signature: '(record{face: integer, coupon: integer}) -> string',
      evaluate: () => {
        calls += 1;
        return ce.string('called');
      },
    });
    const { value } = executeEpsil(
      ce,
      'let a = {face: 1, z: 3}\nHostPrice({...a, face: 2})'
    );
    expect(value.toString()).toMatch(/incompatible-type/);
    expect(calls).toBe(0);
  });

  test('a copy of a variable declared as a dictionary is refused', () => {
    expect(
      run(
        BOND +
          'let a: dictionary<number> = {face: 1, coupon: 1}\nprice({...a, coupon: 2})'
      )
    ).toMatch(/incompatible-type/);
  });
});

// A constant whose initializer is such a variable, or a copy of one, is read
// as its initializer (CE-3473).
describe('A CONSTANT MADE FROM A VARIABLE WITH NO DECLARED TYPE', () => {
  test('the witness: a constant copy of the variable', () => {
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      'type alias bond = record{face: number, coupon: number}\n' +
        'price(b: bond) = b.face * b.coupon\n' +
        'let b5 = {face: 100, coupon: 0.05}\n' +
        'const c = {...b5, coupon: 2}\n' +
        'price(c)'
    );
    expect(value.toString()).toBe('200');
    expect(diagnostics ?? []).toEqual([]);
  });

  test.each([
    ['the variable itself', 'const c = a\nprice(c)', '5'],
    ['a constant of a constant', 'const c = a\nconst d = c\nprice(d)', '5'],
    [
      'a copy of a constant',
      'const c = a\nconst d = {...c, coupon: 2}\n(price(d), price({...c, face: 1}))',
      '(200, 0.05)',
    ],
    [
      'a constant read after the variable is given a key',
      'const c = a\na = {...a, z: 3}\nprice(c)',
      '5',
    ],
    [
      'a dictionary parameter',
      'f(d: dictionary<number>) = d.face\nconst c = a\nf(c)',
      '100',
    ],
  ])('%s', (_, source, expected) => {
    expect(run(BOND + 'let a = {face: 100, coupon: 0.05}\n' + source)).toBe(
      expected
    );
  });

  test('a constant of a function', () => {
    expect(
      run(
        BOND +
          'function f(x: real) { let a = {face: x, coupon: 1}; const c = {...a, coupon: 2}; price(c) }\n' +
          'f(3)'
      )
    ).toBe('6');
  });

  test('a destructured constant', () => {
    expect(
      run(
        BOND +
          'let a = {face: 100, coupon: 1}\n' +
          'const (x, y) = (a, {...a, coupon: 2})\n(price(x), price(y))'
      )
    ).toBe('(100, 200)');
    expect(
      run(
        BOND +
          'let a = {face: 100, coupon: 1}\n' +
          'const ((x, y), _) = ((a, {...a, coupon: 2}), 0)\n(price(x), price(y))'
      )
    ).toBe('(100, 200)');
  });

  // The written keys of the initializer are known: the static check refuses
  // the constant, as it refuses the merge.
  test.each([
    [
      'a written key that the record does not have',
      'const c = {...a, z: 2}\nprice(c)',
    ],
    [
      'a written value of another type',
      'const c = {...a, coupon: "s"}\nprice(c)',
    ],
    [
      'a constant of a constant with such a key',
      'const c = {...a, z: 2}\nconst d = c\nprice(d)',
    ],
    [
      'a destructured constant with such a key',
      'const (x, y) = (a, {...a, z: 2})\nprice(y)',
    ],
    [
      'a variable declared as a dictionary',
      'let b: dictionary<number> = {face: 1, coupon: 1}\nconst c = b\nprice(c)',
    ],
  ])('%s is refused by the static check', (_, source) => {
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      BOND + 'let a = {face: 100, coupon: 1}\n' + source
    );
    expect(value.toString()).toMatch(/incompatible-type/);
    expect((diagnostics ?? []).map((d) => d.code)).toContain(
      'incompatible-type'
    );
  });

  // Only the value tells: it is checked when the call runs.
  test.each([
    ['a missing field', 'let b = {face: 1}\nconst c = b'],
    ['a key added before the copy', 'a = {...a, z: 3}\nconst c = a'],
  ])('%s is refused when the call runs', (_, source) => {
    expect(
      run(BOND + 'let a = {face: 100, coupon: 1}\n' + source + '\nprice(c)')
    ).toMatch(/incompatible-type/);
  });
});

describe('THE TYPE OF A MERGE', () => {
  const ce = new ComputeEngine();
  ce.declare('r', 'record{x: real, y: real}');
  ce.declare('d', 'dictionary<integer>');
  ce.declare('k', 'string');

  test.each([
    [
      [
        'DictionaryFrom',
        ['Join', ['ListFrom', 'r'], ['List', ['Tuple', "'y'", 5]]],
      ],
      'record{x: real, y: integer}',
    ],
    [
      [
        'DictionaryFrom',
        ['Join', ['ListFrom', 'd'], ['List', ['Tuple', "'y'", 5]]],
      ],
      'dictionary<integer>',
    ],
    [
      ['ListFrom', ['DictionaryFrom', ['List', ['Tuple', 'k', 1]]]],
      'list<tuple<string, integer>>',
    ],
    [
      [
        'DictionaryFrom',
        ['Join', ['ListFrom', ['DictionaryFrom', ['List', ['Tuple', 'k', 1]]]]],
      ],
      'dictionary<integer>',
    ],
  ])('%j', (json, type) => {
    expect(ce.box(json as any).type.toString()).toBe(type);
  });
});
