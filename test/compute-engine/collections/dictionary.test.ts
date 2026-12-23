import { ComputeEngine } from '../../../src/compute-engine';
import { Expression } from '../../../src/math-json/types.ts';
import { engine, exprToString } from '../../utils';
import { isDictionary } from '../../../src/compute-engine/boxed-expression/utils';
import { dictionaryFromExpression } from '../../../src/math-json/utils';

function evaluate(expr: Expression) {
  return exprToString(
    engine.expr(expr)?.evaluate().toMathJson({ shorthands: [] })
  );
}

function box(expr: Expression) {
  return engine.expr(expr);
}

describe('Dictionary', () => {
  describe('Dictionary expressions', () => {
    test('empty dictionary', () => {
      expect(evaluate(['Dictionary'])).toMatchInlineSnapshot(`{dict: {}}`);
    });

    test('simple dictionary with string keys', () => {
      expect(
        evaluate([
          'Dictionary',
          ['Tuple', { str: 'x' }, 120],
          ['Tuple', { str: 'y' }, 36],
        ])
      ).toMatchInlineSnapshot(`{dict: {x: {num: "120"}; y: {num: "36"}}}`);
    });

    test('dictionary with symbol keys', () => {
      expect(
        evaluate([
          'Dictionary',
          ['Tuple', { sym: 'alpha' }, 1],
          ['Tuple', { sym: 'beta' }, 2],
        ])
      ).toMatchInlineSnapshot(`{dict: {alpha: {num: "1"}; beta: {num: "2"}}}`);
    });

    test('dictionary with mixed value types', () => {
      expect(
        evaluate([
          'Dictionary',
          ['Tuple', { str: 'number' }, 42],
          ['Tuple', { str: 'string' }, { str: 'hello' }],
          ['Tuple', { str: 'boolean' }, { sym: 'True' }],
          ['Tuple', { str: 'expression' }, { fn: ['Add', 'x', 1] }],
        ])
      ).toMatchInlineSnapshot(`
        {
          dict: {
            number: {num: "42"};
              string: {str: "hello"};
              boolean: {sym: "True"};
              expression: {fn: ["Add", {sym: "x"}, {num: "1"}]}
          }
        }
      `);
    });

    test('dictionary with list values', () => {
      expect(
        evaluate([
          'Dictionary',
          ['Tuple', { str: 'list1' }, ['List', 1, 2, 3]],
          ['Tuple', { str: 'list2' }, ['List', 'a', 'b', 'c']],
        ])
      ).toMatchInlineSnapshot(`
        {
          dict: {
            list1: {fn: ["List", {num: "1"}, {num: "2"}, {num: "3"}]};
              list2: {fn: ["List", {sym: "a"}, {sym: "b"}, {sym: "c"}]}
          }
        }
      `);
    });

    test('nested dictionaries', () => {
      expect(
        evaluate([
          'Dictionary',
          [
            'Tuple',
            { str: 'outer' },
            ['Dictionary', ['Tuple', { str: 'inner' }, 'nested']],
          ],
        ])
      ).toMatchInlineSnapshot(
        `{dict: {outer: {dict: {inner: {sym: "nested"}}}}}`
      );
    });
  });

  describe('Dictionary shorthand', () => {
    test('empty dictionary shorthand', () => {
      expect(evaluate({ dict: {} })).toMatchInlineSnapshot(`{dict: {}}`);
    });

    test('simple dictionary shorthand', () => {
      expect(evaluate({ dict: { x: 1, y: 2, z: 3 } })).toMatchInlineSnapshot(
        `{dict: {x: {num: "1"}; y: {num: "2"}; z: {num: "3"}}}`
      );
    });

    test('dictionary shorthand with string values', () => {
      expect(
        evaluate({
          dict: { title: 'My Dictionary', description: 'A test dictionary' },
        })
      ).toMatchInlineSnapshot(`
        {
          dict: {
            title: {str: "My Dictionary"};
              description: {str: "A test dictionary"}
          }
        }
      `);
    });

    test('dictionary shorthand with boolean values', () => {
      expect(
        evaluate({ dict: { enabled: true, visible: false } })
      ).toMatchInlineSnapshot(
        `{dict: {enabled: {sym: "True"}; visible: {sym: "False"}}}`
      );
    });

    test('dictionary shorthand with array values', () => {
      expect(evaluate({ dict: { list: [1, 2, 3], items: ['a', 'b', 'c'] } }))
        .toMatchInlineSnapshot(`
        {
          dict: {
            list: {fn: ["List", {num: "1"}, {num: "2"}, {num: "3"}]};
              items: {fn: ["List", {str: "a"}, {str: "b"}, {str: "c"}]}
          }
        }
      `);
    });

    test('dictionary shorthand with mixed types', () => {
      expect(
        evaluate({
          dict: {
            number: 42,
            string: 'hello',
            boolean: true,
            list: [1, 2, 3],
          },
        })
      ).toMatchInlineSnapshot(`
        {
          dict: {
            number: {num: "42"};
              string: {str: "hello"};
              boolean: {sym: "True"};
              list: {fn: ["List", {num: "1"}, {num: "2"}, {num: "3"}]}
          }
        }
      `);
    });

    test('dictionary shorthand with sym values', () => {
      expect(
        evaluate({ dict: { x: { sym: 'alpha' }, y: { sym: 'beta' } } })
      ).toMatchInlineSnapshot(`{dict: {x: {sym: "alpha"}; y: {sym: "beta"}}}`);
    });

    test('dictionary shorthand with fn values', () => {
      expect(
        evaluate({
          dict: {
            add: { fn: ['Add', 'x', 1] },
            multiply: { fn: ['Multiply', 'x', 2] },
          },
        })
      ).toMatchInlineSnapshot(`
        {
          dict: {
            add: {fn: ["Add", {sym: "x"}, {num: "1"}]};
              multiply: {fn: ["Multiply", {num: "2"}, {sym: "x"}]}
          }
        }
      `);
    });
  });

  describe('Key-value pair handling', () => {
    test('single key-value pair as tuple', () => {
      expect(
        evaluate(['Tuple', { str: 'key' }, 'value'])
      ).toMatchInlineSnapshot(`{fn: ["Pair", {str: "key"}, {sym: "value"}]}`);
    });

    test('accessing dictionary values', () => {
      const dict = box([
        'Dictionary',
        ['Tuple', { str: 'x' }, 120],
        ['Tuple', { str: 'y' }, 36],
      ]);

      if (isDictionary(dict)) {
        expect(dict.get('x')).toMatchInlineSnapshot(`120`);
        expect(dict.get('y')).toMatchInlineSnapshot(`36`);
        expect(dict.get('z')).toMatchInlineSnapshot(`undefined`);
      }
    });

    test('dictionary hasKey method', () => {
      const dict = box([
        'Dictionary',
        ['Tuple', { str: 'x' }, 120],
        ['Tuple', { str: 'y' }, 36],
      ]);

      expect(isDictionary(dict)).toBe(true);
      if (isDictionary(dict)) {
        expect(dict.hasKey('x')).toBe(true);
        expect(dict.hasKey('y')).toBe(true);
        expect(dict.hasKey('z')).toBe(false);
        // `has()` is the symbol test: no value mentions the symbol `x`.
        expect(dict.has('x')).toBe(false);
      }
    });

    test('dictionary keys', () => {
      const dict = box([
        'Dictionary',
        ['Tuple', { str: 'x' }, 120],
        ['Tuple', { str: 'y' }, 36],
      ]);

      if (isDictionary(dict)) {
        expect(dict.keys).toEqual(['x', 'y']);
      }
    });

    test('dictionary values', () => {
      const dict = box([
        'Dictionary',
        ['Tuple', { str: 'x' }, 120],
        ['Tuple', { str: 'y' }, 36],
      ]);

      if (isDictionary(dict)) {
        const values = dict.values.map((v: any) => v.json);
        expect(values).toEqual([120, 36]);
      }
    });

    test('dictionary entries', () => {
      const dict = box([
        'Dictionary',
        ['Tuple', { str: 'x' }, 120],
        ['Tuple', { str: 'y' }, 36],
      ]);

      if (isDictionary(dict)) {
        const entries = dict.entries.map(([k, v]: [string, any]) => [
          k,
          v.json,
        ]);
        expect(entries).toEqual([
          ['x', 120],
          ['y', 36],
        ]);
      }
    });

    test('dictionary count', () => {
      const dict = box([
        'Dictionary',
        ['Tuple', { str: 'x' }, 120],
        ['Tuple', { str: 'y' }, 36],
      ]);

      if (isDictionary(dict)) {
        expect(dict.count).toBe(2);
      }
    });

    test('empty dictionary count', () => {
      const dict = box(['Dictionary']);
      if (isDictionary(dict)) {
        expect(dict.count).toBe(0);
      }
    });
  });

  describe('Unicode key normalization', () => {
    test('unicode keys are normalized', () => {
      // Test with different Unicode representations of the same character
      const dict1 = box([
        'Dictionary',
        ['Tuple', { str: 'é' }, 1], // U+00E9 (composed)
      ]);

      const dict2 = box([
        'Dictionary',
        ['Tuple', { str: 'é' }, 2], // U+0065 U+0301 (decomposed)
      ]);

      // Both should have the same normalized key
      if (isDictionary(dict1) && isDictionary(dict2)) {
        expect(dict1.keys).toEqual(['é']);
        expect(dict2.keys).toEqual(['é']);
      }
    });

    test('unicode keys in shorthand', () => {
      const dict = box({ dict: { naïve: 'value', café: 'coffee' } });

      if (isDictionary(dict)) {
        expect(dict.keys.sort()).toEqual(['café', 'naïve']);
        expect(dict.get('naïve')).toMatchInlineSnapshot(`'value'`);
        expect(dict.get('café')).toMatchInlineSnapshot(`'coffee'`);
      }
    });

    // @todo: should add non-NFC forms to the test suite i.e. café vs. café
    test('complex unicode keys', () => {
      const dict = box([
        'Dictionary',
        ['Tuple', { str: '🔑' }, 'key'],
        ['Tuple', { str: '🎯' }, 'target'],
        ['Tuple', { str: '中文' }, 'chinese'],
      ]);

      if (isDictionary(dict)) {
        expect(dict.get('🔑')).toMatchInlineSnapshot(`key`);
        expect(dict.get('🎯')).toMatchInlineSnapshot(`target`);
        expect(dict.get('中文')).toMatchInlineSnapshot(`chinese`);
      }
    });
  });

  describe('Dictionary operations and properties', () => {
    test('dictionary is collection', () => {
      const dict = box(['Dictionary', ['Tuple', { str: 'x' }, 120]]);

      if (isDictionary(dict)) {
        expect(dict.isCollection).toBe(true);
        expect(dict.isIndexedCollection).toBe(false);
        expect(dict.isLazyCollection).toBe(false);
        expect(dict.isFiniteCollection).toBe(true);
      }
    });

    test('empty dictionary properties', () => {
      const dict = box(['Dictionary']);

      if (isDictionary(dict)) {
        expect(dict.isEmptyCollection).toBe(true);
        expect(dict.count).toBe(0);
      }
    });

    test('non-empty dictionary properties', () => {
      const dict = box(['Dictionary', ['Tuple', { str: 'x' }, 120]]);

      if (isDictionary(dict)) {
        expect(dict.isEmptyCollection).toBe(false);
        expect(dict.count).toBe(1);
      }
    });

    test('dictionary iteration', () => {
      const dict = box([
        'Dictionary',
        ['Tuple', { str: 'x' }, 120],
        ['Tuple', { str: 'y' }, 36],
      ]);

      if (isDictionary(dict)) {
        const items = Array.from(dict.each()).map((item: any) => item.json);
        // Keys are string literals (`{ str: 'x' }`), so they serialize as the
        // quoted MathJSON string form `'x'` (not the bare `x`, which would
        // re-box as a symbol — see REVIEW.md G6).
        expect(items).toEqual([
          ['Tuple', "'x'", 120],
          ['Tuple', "'y'", 36],
        ]);
      }
    });

    test('dictionary complexity', () => {
      const dict = box(['Dictionary', ['Tuple', { str: 'x' }, 120]]);

      if (isDictionary(dict)) {
        expect(dict.complexity).toBe(1000);
      }
    });

    test('dictionary is pure', () => {
      const dict = box(['Dictionary', ['Tuple', { str: 'x' }, 120]]);

      if (isDictionary(dict)) {
        expect(dict.isPure).toBe(true);
      }
    });

    test('dictionary is canonical', () => {
      const dict = box(['Dictionary', ['Tuple', { str: 'x' }, 120]]);

      if (isDictionary(dict)) {
        expect(dict.isCanonical).toBe(true);
      }
    });

    test('dictionary value property', () => {
      const dict = box(['Dictionary', ['Tuple', { str: 'x' }, 120]]);

      if (isDictionary(dict)) {
        expect(dict.value).toBeUndefined();
      }
    });
  });

  describe('Error handling', () => {
    // Malformed input is reported as a BOXED ERROR, never a raw JS throw:
    // `box.ts` states that contract for every other malformed MathJSON shape
    // ("Return an Error expression rather than throwing so callers boxing
    // untrusted input never have to special-case a JS exception"), and the
    // sibling `DictionaryFrom`/`RecordFrom` evaluate handlers already report
    // this way. Two of these cases previously produced something worse than a
    // throw — an EMPTY dictionary that reported itself as valid.
    const malformed = (expr: Expression) => {
      const boxed = engine.box(expr as never);
      expect(boxed.isValid).toBe(false);
      return boxed.toString();
    };

    test('invalid key type in tuple', () => {
      // A numeric key silently yielded `{->}` — a valid, empty dictionary.
      expect(malformed(['Dictionary', ['Tuple', 123, 'value']])).toContain(
        'incompatible-type'
      );
    });

    test('empty string key', () => {
      // Rejected on BOTH construction routes. They used to disagree — the
      // operator form accepted an empty key while the plain-data `{dict: …}`
      // form refused it — and that broke a round trip: the accepted
      // dictionary serialized to `{dict: {"": …}}`, which then failed to box
      // back.
      expect(
        malformed(['Dictionary', ['Tuple', { str: '' }, 'value']])
      ).toContain('incompatible-type');
      expect(malformed({ dict: { '': 1 } } as never)).toContain(
        'incompatible-type'
      );
    });

    test('a malformed NESTED dictionary is reported, not swallowed', () => {
      // The diagnostic used to be checked only at the two top-level boxing
      // sites, so a bad inner dictionary became a silently EMPTY one inside an
      // outer dictionary that reported itself as valid.
      expect(
        malformed({ dict: { outer: { dict: { '': 1 } } } } as never)
      ).toContain('incompatible-type');
    });

    test('malformed tuple', () => {
      // A one-element tuple: a key with no value.
      expect(malformed(['Dictionary', ['Tuple', { str: 'key' }]])).toContain(
        'incompatible-type'
      );
    });

    test('too many elements in tuple', () => {
      // A three-element tuple also silently yielded an empty dictionary: the
      // tail was ignored, and the resulting non-string key took a path that
      // returned early instead of reporting.
      expect(
        malformed(['Dictionary', ['Tuple', { str: 'key' }, 'value', 'extra']])
      ).toContain('incompatible-type');
    });

    test('invalid tuple element', () => {
      expect(
        malformed(['Dictionary', ['NotATuple', { str: 'key' }, 'value']])
      ).toContain('incompatible-type');
    });

    test('a `Nothing` key is rejected', () => {
      expect(
        malformed(['Dictionary', ['Tuple', 'Nothing', 'value']])
      ).toContain('incompatible-type');
    });

    test('a dictionary that holds an Error value is invalid (CE-99.1)', () => {
      const d = engine.box([
        'Dictionary',
        ['Tuple', { str: 'a' }, ['Error', { str: 'oops' }]],
      ]);
      expect(d.isValid).toBe(false);
      expect(d.errors.length).toBe(1);
      // The error stays the value of its key.
      expect(d.toString()).toBe('{"a" -> Error("oops")}');
      // Same as a list.
      expect(engine.box(['List', 1, ['Error', { str: 'oops' }]]).isValid).toBe(
        false
      );
    });

    test('an inner dictionary that holds an error keeps its key and siblings', () => {
      // The inner dictionary was built, so it is a value of the outer one,
      // not a malformed entry: the outer dictionary keeps both entries and is
      // invalid through the inner error.
      const d = engine.box({
        dict: {
          a: {
            fn: [
              'Dictionary',
              ['KeyValuePair', { str: 'b' }, ['Error', { str: 'missing' }]],
            ],
          },
          c: 1,
        },
      } as any);
      expect(d.operator).toBe('Dictionary');
      expect(d.toString()).toBe('{"a" -> {"b" -> Error("missing")}, "c" -> 1}');
      expect(d.isValid).toBe(false);
      // An inner dictionary that cannot be built is still a construction
      // error of the outer one.
      expect(
        engine.box({ dict: { a: { dict: { '': 1 } }, c: 1 } } as any).operator
      ).toBe('Error');
    });

    test('a well-formed dictionary is unaffected', () => {
      const d = engine.box(['Dictionary', ['Tuple', { str: 'a' }, 1]]);
      expect(d.isValid).toBe(true);
      expect(d.toString()).toBe('{"a" -> 1}');
      // …including one whose keys collide with `Object.prototype` members:
      // the backing map is prototype-free, so the entry is stored and listed
      // (a `__proto__` key used to vanish while `At` still answered from the
      // prototype), and a missing key of such a name reads as missing.
      const proto = engine.box([
        'Dictionary',
        ['Tuple', { str: '__proto__' }, 1],
        ['Tuple', { str: 'toString' }, 2],
      ]);
      expect(proto.isValid).toBe(true);
      expect((proto as unknown as { keys: string[] }).keys).toEqual([
        '__proto__',
        'toString',
      ]);
      // The synthesized `record{…}` type survives its own spelling: the type
      // parser's element map is prototype-free too, so `__proto__` is not
      // dropped on the way back in. The spelling is read as the OPEN record
      // with the same fields; the type of the literal is the closed record,
      // which is a subtype of it (CE-4).
      const spelled = proto.type.toString();
      expect(spelled).toContain('__proto__');
      const parsed = engine.type(spelled);
      expect(proto.type.matches(parsed)).toBe(true);
      expect(
        Object.keys((parsed.type as { elements: object }).elements)
      ).toEqual(['__proto__', 'toString']);
    });
  });
});

// REVIEW.md C8: dictionaryFromExpression looped from index 1 over the 0-based,
// head-stripped operands (dropping the first entry) and returned an unwrapped
// shape for the KeyValuePair branch.
describe('dictionaryFromExpression (REVIEW.md C8)', () => {
  it('keeps the first entry of a Dictionary expression', () => {
    const d = dictionaryFromExpression([
      'Dictionary',
      ['Tuple', { str: 'a' }, 1],
      ['Tuple', { str: 'b' }, 2],
    ] as any);
    expect(d).toEqual({ dict: { a: 1, b: 2 } });
  });
  it('wraps the KeyValuePair branch in a { dict } object', () => {
    const d = dictionaryFromExpression(['Tuple', { str: 'k' }, 9] as any);
    expect(d).toEqual({ dict: { k: 9 } });
  });
  it('preserves __proto__ as an own data property', () => {
    const result = dictionaryFromExpression([
      'Dictionary',
      ['Tuple', { str: '__proto__' }, 9],
    ] as any)!;
    expect(Object.getPrototypeOf(result.dict)).toBe(Object.prototype);
    expect(Object.hasOwn(result.dict, '__proto__')).toBe(true);
    expect(result.dict.__proto__).toBe(9);
  });
});

describe('Dictionary key access via At', () => {
  const dict: Expression = { dict: { height: 42, width: 7 } } as any;

  it('reads a value by string key', () => {
    expect(
      box(['At', dict, { str: 'height' }] as any)
        .evaluate()
        .valueOf()
    ).toBe(42);
  });

  it('returns the absence marker for a missing key', () => {
    // BREAKING (2026-07-22): out-of-band access is POSITION-PRESERVING and
    // yields the domain-normalized marker (`NaN` for a numeric value domain,
    // `Missing` otherwise), never `Nothing` (which would erase).
    const r = box(['At', dict, { str: 'depth' }] as any).evaluate();
    expect(r.isNaN === true || r.symbol === 'Missing').toBe(true);
  });

  it('leaves a non-string index unevaluated (string keys only)', () => {
    expect(box(['At', dict, 2] as any).evaluate().operator).toBe('At');
  });

  it('parses bracket key-access LaTeX to At', () => {
    // CE strings are `\text{…}`; the postfix `[` accepts a string key.
    const ce = new ComputeEngine();
    const data = ce.box(dict);
    ce.declare('data', data.type);
    ce.assign('data', data);
    expect(
      ce.parse('\\mathrm{data}[\\text{height}]', { form: 'raw' }).json
    ).toEqual(['At', 'data', "'height'"]);
    expect(ce.parse('\\mathrm{data}[\\text{width}]').evaluate().valueOf()).toBe(
      7
    );
  });

  it('still indexes an indexed collection positionally', () => {
    expect(
      box(['At', ['List', 7, 13, 5], 1] as any)
        .evaluate()
        .valueOf()
    ).toBe(7);
  });
});

describe('Dictionary structural equality (RT-P1-2)', () => {
  const d = (...pairs: [string, Expression][]) =>
    box(['Dictionary', ...pairs.map(([k, v]) => ['Tuple', { str: k }, v])]);

  test('equal dictionaries are isSame (same order)', () => {
    expect(d(['a', 1], ['b', 2]).isSame(d(['a', 1], ['b', 2]))).toBe(true);
  });

  test('equal dictionaries are isSame regardless of key order', () => {
    // A dictionary is a keyed collection; entry order is not significant.
    expect(d(['a', 1], ['b', 2]).isSame(d(['b', 2], ['a', 1]))).toBe(true);
  });

  test('dictionaries that are isSame have the same hash', () => {
    // Hash consumers put expressions in buckets by hash and compare with
    // `isSame` only inside a bucket, so `isSame` must imply an equal hash.
    const a = d(['a', 1], ['b', 2]);
    const b = d(['b', 2], ['a', 1]);
    expect(a.isSame(b)).toBe(true);
    expect(a.hash).toBe(b.hash);
    const half = d(['a', ['Rational', 1, 2]]);
    const float = d(['a', 0.5]);
    expect(half.isSame(float)).toBe(true);
    expect(half.hash).toBe(float.hash);
  });

  test('like terms that hold reordered dictionaries combine in a sum', () => {
    const f = (dict: ReturnType<typeof d>) => engine.function('f', [dict]);
    const sum = engine.function('Add', [
      f(d(['a', 1], ['b', 2])),
      f(d(['b', 2], ['a', 1])),
    ]);
    expect(sum.evaluate().toString()).toBe('2f({"a" -> 1, "b" -> 2})');
  });

  test('a differing value makes them not isSame', () => {
    expect(d(['a', 1], ['b', 2]).isSame(d(['a', 1], ['b', 99]))).toBe(false);
  });

  test('a differing key makes them not isSame', () => {
    expect(d(['a', 1], ['b', 2]).isSame(d(['a', 1], ['c', 2]))).toBe(false);
  });

  test('a differing key count makes them not isSame', () => {
    expect(d(['a', 1], ['b', 2]).isSame(d(['a', 1]))).toBe(false);
  });

  test('a dictionary is not isSame as a non-dictionary (both directions)', () => {
    const dict = d(['a', 1]);
    expect(dict.isSame(box(1))).toBe(false);
    expect(box(1).isSame(dict)).toBe(false);
  });

  test('nested dictionaries compare by structure', () => {
    const nested = (leaf: Expression) =>
      d(['x', box(['Dictionary', ['Tuple', { str: 'y' }, leaf]])]);
    expect(nested(5).isSame(nested(5))).toBe(true);
    expect(nested(5).isSame(nested(6))).toBe(false);
  });

  test('isEqual agrees with isSame for dictionaries', () => {
    expect(d(['a', 1], ['b', 2]).isEqual(d(['a', 1], ['b', 2]))).toBe(true);
    expect(d(['a', 1], ['b', 2]).isEqual(d(['a', 1], ['b', 99]))).toBe(false);
  });

  test('.json round-trips for a dictionary', () => {
    const dict = d(['a', 1], ['b', 2]);
    expect(engine.expr(dict.json).isSame(dict)).toBe(true);
  });

  // CE-2298: a machine number with an integer value reads back as an exact
  // integer, so an inexact `2.0` keeps its `{num}` form.
  test('.json keeps an inexact value with an integer value inexact', () => {
    const dict = engine.box({
      dict: { a: { num: '2.0' }, b: { num: '0.0' }, c: 0.5, d: 3 },
    });
    expect(dict.json).toEqual({
      dict: { a: { num: '2.0' }, b: { num: '0.0' }, c: 0.5, d: 3 },
    });
    const back = engine.box(dict.json) as any;
    expect(back.get('a').isExact).toBe(false);
    expect(back.get('b').isExact).toBe(false);
    expect(back.get('c').isExact).toBe(false);
    expect(back.get('d').isExact).toBe(true);
  });
});

// Serialization must never re-enter the public `toMathJson()` boundary from
// inside the serializer: `serializeJson()` used to route every
// dictionary-*typed* expression (including symbols merely typed or valued
// `dictionary`) back through `expr.toMathJson()`, which recursed forever and
// re-tripped a number-option deprecation warning (since removed) on each pass
// (Tycho 0.72.0 report: warning flood + stack overflow).
describe('Dictionary serialization boundary (Tycho 0.72.0 report)', () => {
  let ce: ComputeEngine;
  beforeAll(() => {
    ce = new ComputeEngine();
  });

  test('toMathJson() with no options resolves defaults', () => {
    const dict = box(['Dictionary', ['Tuple', { str: 'a' }, 1]]);
    expect(dict.toMathJson()).toEqual({ dict: { a: 1 } });
  });

  test('entry values serialize through the internal serializer, without deprecation warnings', () => {
    const spy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const dict = box([
        'Dictionary',
        ['Tuple', { str: 'a' }, 1],
        ['Tuple', { str: 'b' }, ['Add', 'x', 1]],
      ]);
      expect(dict.toMathJson({ shorthands: [] })).toEqual({
        dict: {
          a: { num: '1' },
          b: { fn: ['Add', { sym: 'x' }, { num: '1' }] },
        },
      });
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  test('toMathJson preserves a __proto__ entry as data', () => {
    const dict = box(['Dictionary', ['Tuple', { str: '__proto__' }, 1]]);
    const json = dict.toMathJson({ shorthands: [] }) as {
      dict: Record<string, unknown>;
    };
    expect(Object.getPrototypeOf(json.dict)).toBe(Object.prototype);
    expect(Object.hasOwn(json.dict, '__proto__')).toBe(true);
    expect(json.dict.__proto__).toEqual({ num: '1' });
  });

  test('a symbol bound to a dictionary value serializes as a symbol', () => {
    const spy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      ce.assign(
        'dictValProbe',
        ce.box(['Dictionary', ['Tuple', { str: 'a' }, 1]])
      );
      // Previously: infinite recursion + a deprecation warning per pass.
      expect(ce.box('dictValProbe').toMathJson()).toEqual('dictValProbe');
      expect(ce.box('dictValProbe').latex).toEqual('\\mathrm{dictValProbe}');
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  test('a dictionary-typed symbol with no value serializes as a symbol', () => {
    ce.declare('dictTypeProbe', 'dictionary');
    expect(ce.box('dictTypeProbe').toMathJson()).toEqual('dictTypeProbe');
    expect(ce.box('dictTypeProbe').latex).toEqual('\\mathrm{dictTypeProbe}');
  });
});

describe('Dictionary `.json` serialization and scope round-trip', () => {
  test('all-plain-data entries keep the `{dict: …}` shorthand', () => {
    const ce = new ComputeEngine();
    const d = ce.box([
      'Dictionary',
      ['KeyValuePair', { str: 'a' }, 1],
      ['KeyValuePair', { str: 's' }, { str: 'hi' }],
      ['KeyValuePair', { str: 'b' }, 'True'],
      ['KeyValuePair', { str: 'l' }, ['List', 1, 2]],
    ]);
    expect(d.json).toEqual({
      dict: { a: 1, s: 'hi', b: true, l: [1, 2] },
    });
  });

  test('an expression-valued entry serializes in the operator form', () => {
    // The `{dict: …}` shorthand re-boxes EAGERLY in the ambient scope, and a
    // BoxedDictionary is always-canonical, so an expression entry would lose
    // its lexical binding on any json round-trip. The operator form re-boxes
    // lazily and canonicalizes — binding its entries — in the enclosing
    // scope.
    const ce = new ComputeEngine();
    const d = ce.box([
      'Dictionary',
      ['KeyValuePair', { str: 'v' }, 'someSymbol'],
    ]);
    expect(d.json).toEqual([
      'Dictionary',
      ['KeyValuePair', { str: 'v' }, 'someSymbol'],
    ]);
  });

  test('a function literal with a dictionary body survives a json round-trip', () => {
    // Regression: `ce.box(literal.json)` used to produce a literal whose
    // dictionary entries no longer bound to the parameter — applying the
    // round-tripped literal returned `{v -> x}` instead of `{v -> 3}`. The
    // recursion knot-tying in `assignFn` performs exactly this round-trip,
    // which broke every recursive function returning a dictionary from an
    // `if` branch.
    const ce = new ComputeEngine();
    const lit = ce.box([
      'Function',
      [
        'If',
        ['Less', 'x', 0],
        ['Dictionary', ['KeyValuePair', { str: 'v' }, 0]],
        ['Dictionary', ['KeyValuePair', { str: 'v' }, 'x']],
      ],
      'x',
    ]);
    const rt = ce.box(lit.json);
    const applied = ce.function('Apply', [rt, ce.number(3)]).evaluate();
    expect(applied.json).toEqual({ dict: { v: 3 } });
  });
});

describe('Dictionary match()', () => {
  const ce = new ComputeEngine();
  const match = (subject: Expression, pattern: Expression) => {
    const captures = ce.box(subject).match(ce.box(pattern));
    if (captures === null) return null;
    return Object.fromEntries(
      Object.entries(captures).map(([k, v]) => [k, v.toString()])
    );
  };

  test('CE-4172: a repeated wildcard has one value', () => {
    const pattern = { dict: { x: { sym: '_a' }, y: { sym: '_a' } } };
    expect(match({ dict: { x: 1, y: 2 } }, pattern)).toBeNull();
    expect(match({ dict: { x: 's', y: 't' } }, pattern)).toBeNull();
    expect(match({ dict: { x: 1, y: 1 } }, pattern)).toEqual({ _a: '1' });
    // Exact numbers whose structural form is a call.
    for (const z of [
      { fn: ['Sqrt', 2] },
      { fn: ['Rational', 1, 2] },
      { fn: ['Complex', 1, 2] },
    ] as Expression[]) {
      const subject = ce.box({ dict: { x: z, y: z } } as Expression);
      const captures = subject.match(ce.box(pattern));
      expect(captures?._a).toBe(subject.get('y'));
    }
  });

  test('CE-4172: a wildcard repeated in a nested dictionary', () => {
    const a = { sym: '_a' };
    const root = (n: number) => ({ fn: ['Sqrt', n] });
    const cases = (inner: unknown, outer: unknown) =>
      [
        { dict: { x: { dict: { z: inner } }, y: outer } },
        { dict: { y: outer, x: { dict: { z: inner } } } },
        { dict: { x: { dict: { z: inner } }, y: { dict: { z: outer } } } },
      ] as Expression[];
    const patterns = cases(a, a);
    for (const [i, subject] of cases(root(2), root(2)).entries())
      expect(match(subject, patterns[i])).toEqual({ _a: 'sqrt(2)' });
    for (const [i, subject] of cases(root(2), root(3)).entries())
      expect(match(subject, patterns[i])).toBeNull();
  });

  test('CE-4217: a match with no capture gives {}', () => {
    expect(match({ dict: { x: 1 } }, { dict: { x: 1 } })).toEqual({});
    expect(match({ dict: { x: 1, y: 2 } }, { dict: { x: 1 } })).toEqual({});
    expect(match({ dict: { x: 1 } }, { dict: { x: 2 } })).toBeNull();
    expect(match({ dict: { x: 1 } }, { dict: { x: 1, y: 2 } })).toBeNull();
  });

  test('CE-4217: a dictionary operand of a pattern is compared whole', () => {
    const pattern: Expression = ['List', { dict: { x: 1 } }, '_a'];
    expect(match(['List', { dict: { x: 1 } }, 2], pattern)).toEqual({
      _a: '2',
    });
    expect(match(['List', { dict: { x: 1, y: 2 } }, 2], pattern)).toBeNull();
  });

  test('CE-4217: a wildcard symbol in a pinned dictionary equals only itself', () => {
    const run = (subject: Expression, pin: Expression) =>
      ce
        .box([
          'Match',
          subject,
          ['MatchCase', ['Pin', pin], 1],
          ['MatchCase', '_', 0],
        ] as Expression)
        .evaluate()
        .toString();
    for (const value of [
      { sym: '_' },
      { fn: ['Add', 'q', { sym: '_' }] },
    ] as Expression[]) {
      const pin = { dict: { x: value } } as Expression;
      expect(run(pin, pin)).toBe('1');
      expect(run({ dict: { x: 1 } }, pin)).toBe('0');
      expect(run({ dict: { x: { fn: ['Add', 'q', 1] } } }, pin)).toBe('0');
    }
  });

  test('CE-4172: two anonymous wildcards match two different values', () => {
    const pattern = { dict: { x: { sym: '_' }, y: { sym: '_' } } };
    expect(match({ dict: { x: 1, y: 2 } }, pattern)).not.toBeNull();
  });

  test('CE-4172: a wildcard inside a value is captured and compared', () => {
    const pattern: Expression = {
      dict: { x: { sym: '_a' }, y: { fn: ['Add', 'q', '_a'] } },
    };
    const subject = (x: number): Expression => ({
      dict: { x, y: { fn: ['Add', 'q', 1] } },
    });
    expect(match(subject(2), pattern)).toBeNull();
    expect(match(subject(1), pattern)).toEqual({ _a: '1' });
  });
});

describe('Dictionary subs()', () => {
  // `BoxedDictionary` inherited the base `subs()`, which returns the
  // receiver: `{"a" -> n + 1}.subs({n: 3})` was `{"a" -> n + 1}` while the
  // list form `[n + 1].subs({n: 3})` is `[4]`.
  test('substitutes in every value', () => {
    const ce = new ComputeEngine();
    const d = ce.box([
      'Dictionary',
      ['KeyValuePair', { str: 'a' }, ['Add', 'n', 1]],
      ['KeyValuePair', { str: 'b' }, ['Multiply', 2, 'n']],
      ['KeyValuePair', { str: 'c' }, 'x'],
    ]);
    const r = d.subs({ n: 3 });
    expect(r.json).toEqual([
      'Dictionary',
      ['KeyValuePair', { str: 'a' }, 4],
      ['KeyValuePair', { str: 'b' }, 6],
      ['KeyValuePair', { str: 'c' }, 'x'],
    ]);
    expect(isDictionary(r)).toBe(true);
  });

  test('returns the receiver when no value changes', () => {
    const ce = new ComputeEngine();
    const d = ce.box([
      'Dictionary',
      ['KeyValuePair', { str: 'a' }, ['Add', 'n', 1]],
    ]);
    expect(d.subs({ z: 3 })).toBe(d);
  });

  test('reaches a dictionary nested in a list', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'List',
        ['Dictionary', ['KeyValuePair', { str: 'a' }, ['Add', 'n', 1]]],
      ])
      .subs({ n: 3 });
    expect(r.json).toEqual(['List', { dict: { a: 4 } }]);
  });
});

describe('Dictionary evaluation keeps a dictionary of values (CE-2090)', () => {
  const ce = new ComputeEngine();

  test('a dictionary whose values evaluate to themselves is its own value', () => {
    const d = ce.box([
      'Dictionary',
      ['KeyValuePair', { str: 'geom' }, ['List', 1, 2]],
      ['KeyValuePair', { str: 'at' }, ['Tuple', 1, 0]],
      ['KeyValuePair', { str: 'label' }, 'Nothing'],
      ['KeyValuePair', { str: 'name' }, { str: 's' }],
    ]);
    expect(d.evaluate()).toBe(d);
  });

  test('a dictionary with a value that changes gives a new dictionary', () => {
    ce.assign('w', 2);
    const d = ce.box([
      'Dictionary',
      ['KeyValuePair', { str: 'geom' }, ['List', 1, 2]],
      ['KeyValuePair', { str: 'sum' }, ['Add', 'w', 1]],
    ]);
    const value = d.evaluate();
    expect(value).not.toBe(d);
    expect(value.json).toEqual({ dict: { geom: [1, 2], sum: 3 } });
    // An exact number is its own value, and its approximation is not.
    const exact = ce.box([
      'Dictionary',
      ['KeyValuePair', { str: 'third' }, ['Rational', 1, 3]],
    ]);
    expect(exact.evaluate()).toBe(exact);
    const numeric = exact.N();
    expect(numeric).not.toBe(exact);
    expect(numeric.get('third')!.re).toBeCloseTo(1 / 3, 12);
  });
});
