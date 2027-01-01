import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// User-defined constructor functions (nominal-types design §4.5/§4.5b,
// D12–D15): a function definition sharing a declared NOMINAL type's name, in
// the same scope, after the type declaration, is that type's constructor.
// The body computes the PAYLOAD; the engine checks it against the type's
// definition body and tags it. The minted operator is an overload set: the
// user arm(s) plus the automatic raw-injection arm (D12/D14), and the tagged
// value serializes as the raw-injection spelling so round-trips close.
//

/** The canonical record-body example: `type circle = record{…}` +
 * `function circle(x, y, r) { {x: x, y: y, r: r} }`. */
function circleEngine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declareType('circle', 'record{x: number, y: number, r: number}');
  ce.assign(
    'circle',
    ce.box([
      'Function',
      [
        'Dictionary',
        ['KeyValuePair', { str: 'x' }, 'x'],
        ['KeyValuePair', { str: 'y' }, 'y'],
        ['KeyValuePair', { str: 'r' }, 'r'],
      ],
      'x',
      'y',
      'r',
    ])
  );
  return ce;
}

describe('record-body constructor function (host route)', () => {
  test('constructs a payload-tagged value whose type is the nominal reference', () => {
    const ce = circleEngine();
    const c = ce.box(['circle', 1, 2, 3]).evaluate();
    expect(c.json).toEqual(['circle', { dict: { x: 1, y: 2, r: 3 } }]);
    expect(c.type.toString()).toBe('circle');
  });

  test('route parity: ce.function agrees with ce.box', () => {
    const ce = circleEngine();
    const a = ce
      .function('circle', [ce.number(1), ce.number(2), ce.number(3)])
      .evaluate();
    const b = ce.box(['circle', 1, 2, 3]).evaluate();
    expect(a.isSame(b)).toBe(true);
  });

  test('D12: serialization emits the raw-injection spelling and round-trips', () => {
    const ce = circleEngine();
    const c = ce.box(['circle', 1, 2, 3]).evaluate();
    const rt = ce.box(c.json).evaluate();
    expect(rt.json).toEqual(c.json);
    expect(rt.isEqual(c)).toBe(true);
  });

  test('the raw-injection arm tags a valid payload without running the body', () => {
    const ce = circleEngine();
    const c = ce
      .box([
        'circle',
        [
          'Dictionary',
          ['KeyValuePair', { str: 'x' }, 1],
          ['KeyValuePair', { str: 'y' }, 2],
          ['KeyValuePair', { str: 'r' }, 3],
        ],
      ])
      .evaluate();
    expect(c.json).toEqual(['circle', { dict: { x: 1, y: 2, r: 3 } }]);
    expect(c.type.toString()).toBe('circle');
  });

  test('D14b: a payload with an EXTRA key is rejected (width subtyping must not admit it)', () => {
    const ce = circleEngine();
    const c = ce
      .box([
        'circle',
        [
          'Dictionary',
          ['KeyValuePair', { str: 'x' }, 1],
          ['KeyValuePair', { str: 'y' }, 2],
          ['KeyValuePair', { str: 'r' }, 3],
          ['KeyValuePair', { str: 'z' }, 4],
        ],
      ])
      .evaluate();
    expect(c.operator).toBe('Error');
  });

  test('wrong arity errors through the standard path', () => {
    const ce = circleEngine();
    expect(ce.box(['circle', 1]).evaluate().operator).toBe('Error');
  });

  test('DECLARED symbolic operands construct a symbolic payload', () => {
    // `a` is declared `number`: the payload is well-typed even though it is
    // symbolic, so construction proceeds and the tag wraps the symbolic
    // payload. (A dictionary with an EXPRESSION entry serializes in the
    // `["Dictionary", …]` operator form — the `{dict: …}` shorthand is
    // reserved for plain data, whose re-boxing is scope-independent.)
    const ce = circleEngine();
    ce.declare('a', 'number');
    const c = ce.box(['circle', 'a', 2, 3]).evaluate();
    expect(c.json).toEqual([
      'circle',
      [
        'Dictionary',
        ['KeyValuePair', { str: 'x' }, 'a'],
        ['KeyValuePair', { str: 'y' }, 2],
        ['KeyValuePair', { str: 'r' }, 3],
      ],
    ]);
    expect(c.type.toString()).toBe('circle');
  });

  test('UNDECLARED symbolic operands stay inert (membership undecidable)', () => {
    const ce = circleEngine();
    const c = ce.box(['circle', 'q', 2, 3]).evaluate();
    expect(c.operator).toBe('circle');
    expect(c.ops!.length).toBe(3);
    expect(c.type.toString()).toBe('circle');
  });

  test('opacity (D3): the tagged value is not a collection', () => {
    const ce = circleEngine();
    const c = ce.box(['circle', 1, 2, 3]).evaluate();
    expect(ce.function('First', [c]).evaluate().operator).toBe('Error');
  });

  test('the constructor is pure', () => {
    const ce = circleEngine();
    expect(ce.box(['circle', 1, 2, 3]).isPure).toBe(true);
  });
});

describe('D9 equality over constructed values', () => {
  test('a normalizing constructor produces EQUAL values from equal inputs', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      `type frac = record{n: integer, d: integer}
function frac(n: integer, d: integer) { {n: n / GCD(n, d), d: d / GCD(n, d)} }
frac(2, 4) == frac(1, 2)`
    );
    expect(r.value!.toString()).toBe('True');
  });

  test('a constructed value differs from a plain value in either order (CE-4107)', () => {
    const ce = circleEngine();
    const c = ce.box(['circle', 1, 2, 3]).evaluate();
    for (const other of [ce.Nothing, ce.number(3), ce.True, ce.string('a'), ce.expr({ dict: { x: 1, y: 2, r: 3 } })]) {
      expect(c.isEqual(other)).toBe(false);
      expect(other.isEqual(c)).toBe(false);
    }
    // This call might still need to run the constructor body.
    expect(ce.box(['circle', 'u']).isEqual(ce.Nothing)).toBeUndefined();
  });

  test('nested constructed values and nothing are valid payloads', () => {
    const r = executeEpsil(new ComputeEngine(), `type Cell = tuple<value: number, next: Cell | nothing>
type Point = record{x: number}
function Point(x: number) { {x: x} }
type Segment = tuple<a: Point, b: Point>
(Cell(1, nothing) == nothing, Segment(Point(1), Point(2)) == nothing)`);
    expect(r.value!.json).toEqual(['Tuple', 'False', 'False']);
  });

  test('a sum variant differs from nothing and a plain number (CE-4107)', () => {
    const r = executeEpsil(new ComputeEngine(), `type Shape = Hollow | Circle(r: number)
let p = Circle(2)
(p == nothing, p != nothing, 3 == p, p == Hollow)`);
    expect(r.value!.json).toEqual(['Tuple', 'False', 'True', 'False', 'False']);
  });

  test('same tag, different payloads compare unequal', () => {
    const ce = circleEngine();
    const a = ce.box(['circle', 1, 2, 3]).evaluate();
    const b = ce.box(['circle', 1, 2, 9]).evaluate();
    expect(a.isEqual(b)).toBe(false);
  });
});

describe('D14a — arm overlap is rejected at install', () => {
  test('a same-arity numeric arm over a tuple body overlaps the raw arm', () => {
    const ce = new ComputeEngine();
    ce.declareType('point', 'tuple<x: number, y: number>');
    expect(() =>
      ce.assign(
        'point',
        ce.box([
          'Function',
          ['Tuple', 'r', 'theta'],
          ['Typed', 'r', { str: 'number' }],
          ['Typed', 'theta', { str: 'number' }],
        ])
      )
    ).toThrow(/overlaps the type's raw-injection constructor/);
    // The auto-minted constructor survives the rejected install.
    expect(ce.box(['point', 1, 2]).evaluate().toString()).toBe('point(1, 2)');
  });

  test('an UNANNOTATED unary arm over a scalar body counts as overlap', () => {
    const ce = new ComputeEngine();
    ce.declareType('meters', 'number');
    expect(() =>
      ce.assign('meters', ce.box(['Function', ['Multiply', 'x', 2], 'x']))
    ).toThrow(/overlaps the type's raw-injection constructor/);
  });

  test('a position-disjoint same-arity arm is accepted', () => {
    const ce = new ComputeEngine();
    ce.declareType('meters', 'number');
    // (boolean) -> meters is disjoint from the raw (number) -> meters arm.
    ce.assign(
      'meters',
      ce.box([
        'Function',
        ['If', 'b', 1, 0],
        ['Typed', 'b', { str: 'boolean' }],
      ])
    );
    const m = ce.box(['meters', 'True']).evaluate();
    expect(m.json).toEqual(['meters', 1]);
    expect(m.type.toString()).toBe('meters');
    // The raw arm still injects a number directly.
    const raw = ce.box(['meters', 42]).evaluate();
    expect(raw.json).toEqual(['meters', 42]);
  });
});

describe('runtime arm dispatch — refutations produce clean errors', () => {
  test('a width-subtyped payload with an extra key errors instead of running a refuting user arm', () => {
    // Statically the raw arm admits `{x, z}` (record width subtyping); the
    // runtime exact-key check refutes it; the unary user arm's `boolean`
    // parameter DEFINITELY refutes the record — the result is a clean error
    // value, not a silent body run or an inert Apply wrapper.
    const ce = new ComputeEngine();
    ce.declareType('t', 'record{x: number}');
    ce.assign(
      't',
      ce.box([
        'Function',
        ['Dictionary', ['KeyValuePair', { str: 'x' }, 0]],
        ['Typed', 'b', { str: 'boolean' }],
      ])
    );
    const r = ce
      .box([
        't',
        [
          'Dictionary',
          ['KeyValuePair', { str: 'x' }, 1],
          ['KeyValuePair', { str: 'z' }, 2],
        ],
      ])
      .evaluate();
    expect(r.operator).toBe('Error');
  });

  test('a recursive RECORD constructor works end to end (dictionary json round-trip fix)', () => {
    // This shape used to leak the raw parameter symbol (`{v: x}`): the
    // recursion knot-tying re-box round-tripped the literal through `.json`,
    // and the `{dict: …}` shorthand re-boxed the entries outside the body
    // scope. `BoxedDictionary.json` now serializes expression-valued entries
    // in the `["Dictionary", …]` operator form, which re-binds correctly.
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      `type nat = record{v: integer}
function nat(x: integer) { if (x < 0) { nat(-x) } else { {v: x} } }
(nat(3), nat(-5))`
    );
    expect(r.diagnostics ?? []).toEqual([]);
    expect(r.value!.json).toEqual([
      'Tuple',
      ['nat', { dict: { v: 3 } }],
      ['nat', { dict: { v: 5 } }],
    ]);
  });
});

describe('D15 — self-reference in the constructor body', () => {
  test('a recursive constructor passes its own tagged result through un-nested', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      `type pt = tuple<x: number, y: number>
function pt(k: number, flag: boolean) { if (k < 0) { pt(-k, flag) } else { (k, k + 1) } }
pt(-3, True)`
    );
    expect(r.value!.json).toEqual(['pt', 3, 4]);
    expect(r.value!.type.toString()).toBe('pt');
  });
});

//
// A generic constructor function annotates its result with an application of
// the nominal type (`(v: U) -> tree<U> where U`). When that annotation does
// not parse — a wrong arity, an unknown name — the signature readers used to
// swallow the failure: the E1 sugar (a signature STRING in the parameter slot)
// fell through to `expected-a-symbol`, blaming the operand for not being a
// symbol, and the E2 body-slot marker (what the Epsil `function f<U>(…) -> …`
// head lowers to) dropped the whole contract silently. Both now report the
// type parser's own diagnostic.
//
describe('a signature annotation that does not parse reports WHY', () => {
  /** `tree<T>`, the parameterized nominal type of the design's flagship. */
  function treeEngine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declareType('tree', 'tuple<v: T, cs: list<type tree<T>>>', {
      typeParams: 'T',
    });
    return ce;
  }

  /** The E1 sugar route: the signature as a STRING parameter operand. */
  function sugar(ce: ComputeEngine, signature: string): string {
    return ce.box(['Function', ['Block', 'v'], { str: signature }]).toString();
  }

  test('a wrong-arity result type carries the `generic-alias-arity` code', () => {
    const r = sugar(treeEngine(), '(v: U) -> tree<U, U> where U');
    expect(r).toContain('generic-alias-arity');
    expect(r).toContain('takes 1 type argument, but 2 were given');
    expect(r).not.toContain('expected-a-symbol');
  });

  test('an unknown type name gets its own code, not the arity one', () => {
    const r = sugar(treeEngine(), '(v: U) -> nosuch<U> where U');
    expect(r).toContain('invalid-type-annotation');
    expect(r).toContain('Unknown type');
    expect(r).toContain('nosuch');
    expect(r).not.toContain('generic-alias-arity');
    expect(r).not.toContain('expected-a-symbol');
  });

  test('a string that is not signature-shaped is still `expected-a-symbol`', () => {
    // The parameter slot's other job is reading a parameter NAME, so a string
    // with no arrow is not a signature the author failed to write.
    expect(sugar(treeEngine(), '@@garbage!!')).toContain('expected-a-symbol');
    expect(sugar(treeEngine(), 'x')).toContain('expected-a-symbol');
    // …and a symbol operand is a parameter, untouched by any of this.
    const ce = treeEngine();
    expect(ce.box(['Function', ['Block', 'x'], 'x']).toString()).not.toContain(
      'Error'
    );
  });

  test('a VALID generic constructor signature still desugars', () => {
    const ce = treeEngine();
    const f = ce.box([
      'Function',
      ['Block', 'v'],
      { str: '(v: U) -> tree<U> where U' },
    ]);
    expect(f.toString()).not.toContain('Error');
    expect(f.type.toString()).toBe('(v: U) -> tree<U> where U');
  });

  test('the Epsil route reports the arity problem instead of dropping the annotation', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      `type tr<T> = tuple<v: T, cs: list<type tr<T>>>
function f<U>(x: U) -> tr<U, U> { x }
Type(f)`
    );
    const messages = (r.diagnostics ?? []).map((d) => String(d.message));
    expect(messages.join('\n')).toContain('generic alias arity');
    // Before the fix the annotation was dropped and `f` typed
    // `(unknown) -> unknown` with no diagnostic at all.
    expect(messages.join('\n')).toContain('takes 1 type argument');
  });
});

describe('Epsil route (statement flow)', () => {
  test('the §4.5 flagship example works end to end with zero diagnostics', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      `type circle = record{x: number, y: number, r: number}
function circle(x, y, r) { {x: x, y: y, r: r} }
circle(1, 2, 3)`
    );
    expect(r.diagnostics ?? []).toEqual([]);
    expect(r.value!.json).toEqual(['circle', { dict: { x: 1, y: 2, r: 3 } }]);
    expect(r.value!.type.toString()).toBe('circle');
  });

  test('later statements canonicalize against the constructor signature (pre-pass)', () => {
    // The static pre-pass canonicalizes every statement before evaluation:
    // recognition must run at Assign CANONICALIZATION, or `point(1, 0, True)`
    // would be validated against the auto-minted 2-ary signature.
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      `type point = tuple<x: number, y: number>
function point(r: number, theta: number, polar: boolean) { (r * Cos(theta), r * Sin(theta)) }
point(1, 0, True)`
    );
    expect(r.diagnostics ?? []).toEqual([]);
    expect(r.value!.json).toEqual(['point', 1, 0]);
  });

  test('match destructures a tagged value through the constructor pattern', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      `type pt = tuple<x: number, y: number>
const p = pt(1, 2)
match p { pt(a, b) => a + b }`
    );
    expect(r.value!.toString()).toBe('3');
  });

  test('a constructor function authored before its type uses canonical type-first order', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      `function circle(x, y, r) { {x: x, y: y, r: r} }
type circle = record{x: number, y: number, r: number}
circle(1, 2, 3)`
    );
    expect(r.diagnostics ?? []).toEqual([]);
    expect(r.value!.json).toEqual(['circle', { dict: { x: 1, y: 2, r: 3 } }]);
    expect(r.value!.type.toString()).toBe('circle');
  });

  test('an alias type´s same-name function is an ordinary function (no tagging)', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      `type alias pair = tuple<number, number>
function pair(x) { x + 1 }
pair(3)`
    );
    expect(r.diagnostics ?? []).toEqual([]);
    expect(r.value!.toString()).toBe('4');
  });

  test('re-running the function statement replaces the constructor (notebook re-run)', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `type m = number
function m(b: boolean) { If(b, 1, 0) }`
    );
    const r1 = executeEpsil(ce, `m(True)`);
    expect(r1.value!.json).toEqual(['m', 1]);
    // Edited body, same signature shape: the new body wins.
    executeEpsil(ce, `function m(b: boolean) { If(b, 10, 0) }`);
    const r2 = executeEpsil(ce, `m(True)`);
    expect(r2.value!.json).toEqual(['m', 10]);
  });
});

// CE-2172. A call of a constructor function with the record itself
// (`S({fill: v, size: 1})`) is admitted when a field of the record is
// typed `any` or `unknown`: the constructor checks the value of the field
// when the call runs, as it checks the same value given as an argument
// (`S(v, 1)`).
describe('a payload with a field typed any or unknown', () => {
  const S = `type S = record{fill: string | nothing, size: real}
function S(fill: string | nothing, size: real) -> S { {fill: fill, size: size} }
`;

  /** The value of the program `source` after the declarations of `S`, and
   * the messages of its error diagnostics. */
  function run(
    source: string,
    ce = new ComputeEngine()
  ): { json: unknown; type: string; errors: string[] } {
    const r = executeEpsil(ce, S + source);
    return {
      json: r.value?.json,
      type: String(r.value?.type),
      errors: r.diagnostics
        .filter((d) => d.severity === 'error')
        .map((d) => String(d.message)),
    };
  }

  /** The first line of `source` is refused when it is checked. */
  function expectStaticError(source: string) {
    const { errors } = run(source);
    expect(errors.some((m) => m.startsWith('static-type-error'))).toBe(true);
  }

  test('a parameter typed any is a field of the payload', () => {
    const f = `function f(v: any) -> S { S({fill: v, size: 1}) }\n`;
    const made = run(f + `f("red")`);
    expect(made.errors).toEqual([]);
    expect(made.json).toEqual(['S', { dict: { fill: 'red', size: 1 } }]);
    expect(made.type).toBe('S');
    expect(run(f + `f(nothing).fill`).json).toBe('Nothing');
  });

  test('the value of a field typed any is checked when the call runs', () => {
    const payload = run(
      `function f(v: any) -> S { S({fill: v, size: 1}) }\nf(42)`
    );
    const nAry = run(`function f(v: any) -> S { S(v, 1) }\nf(42)`);
    expect(payload.errors).toEqual([]);
    for (const r of [payload, nAry]) {
      expect((r.json as unknown[])[0]).toBe('Error');
      expect((r.json as unknown[][])[1][1]).toBe("'incompatible-type'");
    }
  });

  test('a parameter typed any narrowed by `is` in a branch', () => {
    const r = run(
      `function f(v: any) -> S { if v is string { S({fill: v, size: 1}) } else { S(nothing, 1) } }
[f("red").fill, f(3).fill]`
    );
    expect(r.errors).toEqual([]);
    expect(r.json).toEqual(['List', "'red'", 'Nothing']);
  });

  test('the result of a function declared below the caller is a field of the payload', () => {
    const r = run(
      `function f() -> S { S({fill: nothing, size: later()}) }
function later() -> real { 16 + 0.5 - 0.5 }
f().size`
    );
    expect(r.errors).toEqual([]);
    expect(Number((r.json as { num: string }).num ?? r.json)).toBe(16);
  });

  test('a function declared below the caller with a result of another type is an error when it is checked', () => {
    // The static check reads the body of `f` again after `later` is
    // declared (CE-2217). The call finds the same error at the same place,
    // the dictionary literal, and is not reported a second time.
    const r = run(
      `function f() -> S { S({fill: nothing, size: later()}) }
function later() -> string { "abc" }
f()`
    );
    expect(r.errors.length).toBe(1);
    expect(r.errors[0]).toMatch(/^static-type-error.*incompatible-type/);
  });

  test('the result of a host function (any) -> any in a member of a protocol', () => {
    const member = `protocol P { function on(self: Self, h: any) -> Self }
type S is P { function on(self: S, h: any) -> S { S({fill: host(h), size: self.size}) } }
`;
    const engine = () => {
      const ce = new ComputeEngine();
      ce.declare('host', {
        signature: '(any) -> any',
        evaluate: (ops) => ops[0],
      });
      return ce;
    };
    const kept = run(member + `S("a", 1).on("x").fill`, engine());
    expect(kept.errors).toEqual([]);
    expect(kept.json).toBe("'x'");
    const refused = run(member + `S("a", 1).on(7)`, engine());
    expect((refused.json as unknown[])[0]).toBe('Error');
  });

  test('an optional field can be left out', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `type T = record{fill: string, size: real?}
function T(fill: string, size: real, k: real) -> T { {fill: fill, size: size * k} }
function f(v: any) -> T { T({fill: v}) }
f("a").fill`
    );
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.value!.json).toBe("'a'");
  });

  test('the keys and the other fields must fit the definition', () => {
    // A key that the type does not have.
    expectStaticError(`function f(v: any) -> S { S({fill: v, sizes: 1}) }`);
    // A key more than the type has, also typed `any`.
    expectStaticError(
      `function f(v: any) -> S { S({fill: v, size: 1, extra: v}) }`
    );
    // A required field left out.
    expectStaticError(`function f(v: any) -> S { S({fill: v}) }`);
    // A field of a known type that the definition refuses.
    expectStaticError(`function f(v: any) -> S { S({fill: v, size: "a"}) }`);
  });

  test('a component typed any deeper in a field stays refused', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `type T = record{pos: tuple<real, real>, size: real}
function T(x: real, y: real, size: real) -> T { {pos: (x, y), size: size} }
function f(v: any) -> T { T({pos: (v, 1), size: 1}) }`
    );
    expect(
      r.diagnostics.some((d) =>
        String(d.message).startsWith('static-type-error')
      )
    ).toBe(true);
  });

  test('a record parameter of another function stays refused', () => {
    expectStaticError(
      `function g(r: record{fill: string, size: real}) -> real { r.size }
function f(v: any) -> real { g({fill: v, size: 1}) }`
    );
    // A record parameter that the constructor function itself declares is
    // not the payload, also when it has the type of the definition.
    for (const [param, argument] of [
      ['record{w: real}', '{w: v}'],
      ['record{fill: string, size: real}', '{fill: v, size: 1}'],
    ]) {
      const r = executeEpsil(
        new ComputeEngine(),
        `type T = record{fill: string, size: real}
function T(o: ${param}, k: real) -> T { {fill: "a", size: k} }
function f(v: any) -> T { T(${argument}, 2) }`
      );
      expect(
        r.diagnostics.some((d) =>
          String(d.message).startsWith('static-type-error')
        )
      ).toBe(true);
    }
  });

  test('the result of a function with no declared result is a field of the payload', () => {
    const f = `function g(x) { x }
function f(v: any) -> S { S({fill: g(v), size: 1}) }\n`;
    const made = run(f + `f("a").fill`);
    expect(made.errors).toEqual([]);
    expect(made.json).toBe("'a'");
    const refused = run(f + `f(3)`);
    expect(refused.errors).toEqual([]);
    expect((refused.json as unknown[])[0]).toBe('Error');
  });

  test('a field typed by an alias that names itself is refused, and the check ends', () => {
    const ce = circleEngine();
    ce.declareType('R', 'broadcastable<R>', { alias: true });
    ce.declare('q', 'R');
    const c = ce.box([
      'circle',
      [
        'Dictionary',
        ['KeyValuePair', { str: 'x' }, 'q'],
        ['KeyValuePair', { str: 'y' }, 2],
        ['KeyValuePair', { str: 'r' }, 3],
      ],
    ]);
    expect(c.isValid).toBe(false);
  });

  test('host route: a symbol declared any in the payload stays inert until it has a value', () => {
    const ce = circleEngine();
    ce.declare('q', 'any');
    const payload = (x: unknown) => [
      'circle',
      [
        'Dictionary',
        ['KeyValuePair', { str: 'x' }, x],
        ['KeyValuePair', { str: 'y' }, 2],
        ['KeyValuePair', { str: 'r' }, 3],
      ],
    ];
    const c = ce.box(payload('q') as never);
    expect(c.isValid).toBe(true);
    expect(c.type.toString()).toBe('circle');
    expect(c.evaluate().operator).toBe('circle');
    ce.assign('q', 1);
    expect(c.evaluate().json).toEqual([
      'circle',
      { dict: { x: 1, y: 2, r: 3 } },
    ]);
    ce.assign('q', ce.string('a'));
    expect(c.evaluate().operator).toBe('Error');
  });
});

describe('a constructed value is not built again at each use (CE-2090)', () => {
  const SHAPE = [
    'type shape = record{kind: string, geom: list, at: tuple<real, real>, label: string | nothing, size: real | nothing}',
    'function shape(kind: string, geom: list, at: tuple<real, real>, label: string | nothing, size: real | nothing) -> shape { {kind: kind, geom: geom, at: at, label: label, size: size} }',
  ].join('\n');
  const NARY = 'shape("segment", [i, 0, i, 1], (1, 0), nothing, 2)';
  const PAYLOAD =
    'shape({kind: "segment", geom: [i, 0, i, 1], at: (1, 0), label: nothing, size: 2})';

  /** The counts of one run of `n` constructor calls: the nodes made through
   * the canonical form (`ce.function`, which resolves the overload and checks
   * the operands against the signature), and the type strings that were
   * parsed. A node that the engine makes directly (`ce._fn`) is not
   * counted. */
  function countsOfCalls(
    call: string,
    n: number
  ): { nodes: number; parses: number } {
    const ce = new ComputeEngine();
    executeEpsil(ce, SHAPE);
    const spy = jest.spyOn(ce, 'function');
    ce._cacheStats.reset();
    ce._cacheStats.enabled = true;
    try {
      const result = executeEpsil(
        ce,
        `length(listFrom(map(i => ${call}, 1..${n})))`
      );
      expect(result.value?.json).toEqual(n);
      const parses = ce._cacheStats.snapshot().caches.typeParse;
      return {
        nodes: spy.mock.calls.length,
        parses: parses.hit + parses.missCold,
      };
    } finally {
      ce._cacheStats.enabled = false;
      spy.mockRestore();
    }
  }

  /** The count that each call adds, from runs of 10 and of 60 calls. */
  function perCall(call: string): { nodes: number; parses: number } {
    const few = countsOfCalls(call, 10);
    const many = countsOfCalls(call, 60);
    return {
      nodes: (many.nodes - few.nodes) / 50,
      parses: (many.parses - few.parses) / 50,
    };
  }

  test('a call with one argument per field does not parse the parameter types again', () => {
    // The function that applies the body is made once for the constructor.
    // When each call made it again, each call parsed the annotation of each
    // of the 5 parameters several times: 23 parses per call.
    expect(perCall(NARY).parses).toBeLessThanOrEqual(5);
  });

  test('a call with one argument per field does not make its payload again through the canonical form', () => {
    // The body gives a dictionary of values. When the constructor built the
    // dictionary again from its entries, each call made 8 nodes through the
    // canonical form: one per entry, one dictionary, and the list and tuple
    // arguments. The two that remain are those arguments.
    expect(perCall(NARY).nodes).toBeLessThanOrEqual(2);
  });

  test('a call with a payload does not make the tagged value through the canonical form', () => {
    // A payload that inhabits the definition is tagged as it is, with no
    // second check against the signature. The node that remains is the list
    // of the `geom` entry.
    expect(perCall(PAYLOAD).nodes).toBeLessThanOrEqual(1);
  });

  test('a constructed value evaluates to itself', () => {
    const ce = circleEngine();
    const c = ce.box(['circle', 1, 2, 3]).evaluate();
    expect(c.evaluate()).toBe(c);
    const fromPayload = ce.box(c.json).evaluate();
    expect(fromPayload.isSame(c)).toBe(true);
    expect(fromPayload.evaluate()).toBe(fromPayload);
  });

  test('a variable that holds a constructed value gives the same object at each read', () => {
    const ce = circleEngine();
    ce.declare('z', 'real');
    ce.assign('s', ce.box(['circle', 1, 2, 3]).evaluate());
    const first = ce.box('s').evaluate();
    expect(first.json).toEqual(['circle', { dict: { x: 1, y: 2, r: 3 } }]);
    expect(ce.box('s').evaluate()).toBe(first);
    ce.assign('z', 1);
    expect(ce.box('s').evaluate()).toBe(first);
  });

  test('a constructed value with a symbolic field follows the value of the symbol', () => {
    const ce = circleEngine();
    ce.declare('q', 'real');
    const c = ce.box(['circle', 1, 2, 'q']).evaluate();
    expect(c.toString()).toBe('circle({"x" -> 1, "y" -> 2, "r" -> q})');
    ce.assign('s', c);
    expect(ce.box('s').evaluate().toString()).toBe(c.toString());
    ce.assign('q', 5);
    const five = ['circle', { dict: { x: 1, y: 2, r: 5 } }];
    expect(c.evaluate().json).toEqual(five);
    expect(ce.box('s').evaluate().json).toEqual(five);
    ce.assign('q', 7);
    expect(ce.box('s').evaluate().json).toEqual([
      'circle',
      { dict: { x: 1, y: 2, r: 7 } },
    ]);
  });

  test('a stored call of a constructor function follows a variable that its body reads', () => {
    // The stored value is the call, not its result. The body of the
    // constructor reads `q`, so `q` is a dependency of the remembered value,
    // in a list and in a dictionary in a list.
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      [
        'let q = 2',
        'type scaled = record{x: real}',
        'function scaled(n: real) -> scaled { {x: n * q} }',
      ].join('\n')
    );
    ce.assign('L', ce.box(['List', ['scaled', 3]]));
    ce.assign(
      'M',
      ce.box([
        'List',
        ['Dictionary', ['KeyValuePair', { str: 'k' }, ['scaled', 3]]],
      ])
    );
    const inList = () => ce.box(['At', 'L', 1]).evaluate().json;
    const inDictionary = () =>
      ce.box(['At', ['At', 'M', 1], { str: 'k' }]).evaluate().json;
    const six = ['scaled', { dict: { x: 6 } }];
    expect(inList()).toEqual(six);
    expect(inDictionary()).toEqual(six);
    expect(inList()).toEqual(six);
    ce.assign('q', 5);
    const fifteen = ['scaled', { dict: { x: 15 } }];
    expect(inList()).toEqual(fifteen);
    expect(inDictionary()).toEqual(fifteen);
  });

  test('a lazy collection that calls a record constructor keeps one set of elements', () => {
    // The dependencies of the collection include the body of the
    // constructor, which is a dictionary. The collection stays eligible for
    // the element memo: two walks of one instance give the same draws.
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      [
        'type dot = record{x: real}',
        'function dot(x: real) -> dot { {x: x} }',
      ].join('\n')
    );
    const m = ce
      .box(['Map', ['Function', ['dot', ['Random']], 'n'], ['Range', 1, 4]])
      .evaluate();
    const walk = () => [...m.each()].map((el) => el.toString());
    const first = walk();
    expect(first).toHaveLength(4);
    expect(first[0]).toMatch(/^dot\(/);
    expect(walk()).toEqual(first);
  });

  test('a payload of a parameterized type is still checked by the canonical form', () => {
    // The constructor checks a payload of a parameterized type against the
    // definition with `any` for each type parameter, so it leaves the tagged
    // value to the canonical form, which solves the parameters.
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      [
        'type pair<T> = record{a: T, b: T}',
        'function pair(x: real, n: integer) -> pair<real> { {a: x, b: x * n} }',
        '[pair(2, 3), pair({a: 1, b: 2})]',
      ].join('\n')
    );
    expect(r.value?.json).toEqual([
      'List',
      ['pair', { dict: { a: 2, b: 6 } }],
      ['pair', { dict: { a: 1, b: 2 } }],
    ]);
  });
});
