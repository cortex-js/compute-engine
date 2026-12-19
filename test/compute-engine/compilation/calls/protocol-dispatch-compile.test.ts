import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil/execute-epsil.js';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression.js';

//
// Compiling protocol dispatch to JavaScript —
// `docs/COMPILATION-MODEL.md`; the governing ruling is
// `docs/TYPE_SYSTEM_ROADMAP.md` Appendix A, "Static resolution and compiled
// code".
//
// Only a statically resolved call compiles. No run-time dispatch is emitted.
// Protocols are engine-global, so every block uses a fresh engine.
//

/** Run an Epsil program on a fresh engine. A diagnostic whose message
 * matches `expected` is allowed: a static diagnostic does not stop the run. */
function engineFor(source: string, expected?: RegExp): ComputeEngine {
  const ce = new ComputeEngine();
  const diags = executeEpsil(ce, source).diagnostics.filter(
    (d) => !expected?.test(JSON.stringify(d.message))
  );
  if (diags.length > 0)
    throw new Error(`fixture failed: ${JSON.stringify(diags[0].message)}`);
  return ce;
}

const DESCRIBABLE = `protocol Describable {
  function describe(self: Self) -> string
}`;

describe('C043: static dispatch on JavaScript primitives', () => {
  const ordered = `
    protocol Ordered { function compare(self: Self, other: Self) -> integer }
    type number is Ordered {
      function compare(self, other: number) -> integer { sign(self - other) }
    }
    type string is Ordered {
      function compare(self, other: string) -> integer { stringCompare(self, other) }
    }
    type list<T> is Ordered where T is Ordered {
      function compare(self: list<T>, other: list<T>) -> integer { compare(self[1], other[1]) }
    }
  `;
  const js = (ce: ComputeEngine, source: string, symbolDeps = new Set<string>()) =>
    compile(executeEpsil(ce, source).value!, {
      to: 'javascript', fallback: false, symbolDeps,
    }).run!;

  test('one helper selects different implementations for numbers and strings', () => {
    const ce = engineFor(ordered + `
      function order(a, b) { compare(a, b) }
    `);
    const f = js(ce, '(x: real, s: string) => order(x, 2) + 10 * order(s, "b")');
    expect(f(1.5, 'c')).toBe(9);
    expect(f(3, 'a')).toBe(-9);
    expect(f(2, 'b')).toBe(0);
    expect(() => js(ce, '() => compare([1], [2])')).toThrow(/Could not compile/);
  });

  test('the list element and the loop result of lowerBound', () => {
    const ce = engineFor(ordered + `
      function lowerBound(keys: list, x) -> integer {
        let (lo, hi) = (1, length(keys) + 1)
        while lo < hi {
          let mid = floor((lo + hi) / 2)
          if compare(keys[mid], x) < 0 { lo = mid + 1 } else { hi = mid }
        }
        lo
      }
    `);
    const f = js(ce, '(x: real) => lowerBound([1, 3, 3, 7], x)');
    for (const x of [0, 3, 4.5, 9])
      expect(f(x)).toBe(ce.box(['lowerBound', ['List', 1, 3, 3, 7], x]).evaluate().re);
  });

  test('a real input can select the more specific integer implementation', () => {
    const ce = engineFor(`${DESCRIBABLE}
      type number is Describable { function describe(self: Self) -> string { "number" } }
      type integer is Describable { function describe(self: Self) -> string { "integer" } }
    `);
    expect(ce.box(['describe', 1]).evaluate().string).toBe('integer');
    expect(ce.box(['describe', 1.5]).evaluate().string).toBe('number');
    expect(() => js(ce, '(x: real) => describe(x)')).toThrow(/2 implementations/);
  });

  test('a partial conformance cannot cover the real input or an integer lane alone', () => {
    const ce = engineFor(`${DESCRIBABLE}
      type integer is Describable { function describe(self: Self) -> string { "integer" } }
    `);
    expect(js(ce, '(x: integer) => describe(x)')(1)).toBe('integer');
    expect(() => js(ce, '(x: real) => describe(x)')).toThrow(/some values only/);
    expect(() => js(ce, '(x: real) => describe(floor(ln(x)))')).toThrow(/Could not compile/);
  });

  test('implementation results and requirement arguments still need proof', () => {
    // The static check reports the body `n + 1` (CE-3527); the program
    // still runs, and the compilation declines the call.
    const ce = engineFor(
      `
      protocol Checked { function accepts(self: Self, n: integer) -> boolean }
      type string is Checked {
        function accepts(self: Self, n: integer) -> boolean { n + 1 }
      }
    `,
      /static-type-error.*`n \+ 1`.*declared result type `boolean`/
    );
    expect(() => js(ce, '(x: real) => accepts("a", x)')).toThrow(/integer/);
    expect(() => js(ce, '() => accepts("a", 1)')).toThrow(/body of .accepts.*boolean/);
  });

  test('evaluates the receiver once before the other arguments', () => {
    const ce = engineFor(`
      protocol Pairing { function pairWith(self: Self, n: Self) -> number }
      type number is Pairing {
        function pairWith(self: Self, n: number) -> number { 10*self + n }
      }
      function go(x: number) -> number {
        let a = x
        pairWith(do { a = a + 1; a }, do { a = a + 1; a })
      }
    `);
    const f = js(ce, '(x: number) => go(x)');
    expect(ce.box(['go', 1]).evaluate().re).toBe(23);
    expect(f(1)).toBe(23);
  });

  test('a default reads the protocol scope and remains a dependency', () => {
    const ce = engineFor(`
      const base = 7
      protocol Score { function score(self: Self, n: integer = base) -> integer }
      type boolean is Score {
        function score(self: Self, n: integer) -> integer { if self { n } else { -n } }
      }
    `);
    const deps = new Set<string>();
    const f = js(ce, '(base: boolean) => score(base)', deps);
    expect(deps.has('base')).toBe(true);
    expect(f(false)).toBe(-7);
    expect(f(true)).toBe(7);
  });

  test('a sum with a string payload keeps its nominal identity', () => {
    const ce = engineFor(`${DESCRIBABLE}
      type wrapper = boxed(string) | empty
      type boxed is Describable { function describe(self: Self) -> string { "boxed" } }
      type string is Describable { function describe(self: Self) -> string { "plain" } }
    `);
    expect(js(ce, '(s: string) => describe(s)')('a')).toBe('plain');
    expect(() => js(ce, '(s: string) => describe(boxed(s))')).toThrow(/Could not compile/);
  });

  test('a protocol bound fixes the key and recursive sum result together', () => {
    const ce = engineFor(ordered + `
      type tree<T> = leaf | node(key: T, left: tree<T>, right: tree<T>)
      function insert(t: tree<T>, x: T) -> tree<T> where T is Ordered {
        match t {
          leaf() => node(x, leaf(), leaf())
          node(k, l, r) => node(k, insert(l, x), r) if compare(x, k) < 0 else t
        }
      }
      function contains(t: tree<T>, x: T) -> boolean where T is Ordered {
        match t {
          leaf() => false
          node(k, l, r) => compare(x, k) == 0 or contains(l, x)
        }
      }
    `);
    const f = js(ce, '(x: integer) => insert(node(3, leaf(), leaf()), x)');
    expect(f(1)).toEqual([3, [1, null, null], null]);
    expect(f(4)).toEqual([3, null, null]);
    const g = js(ce, '(s: string) => contains(node("a", leaf(), leaf()), s)');
    expect(g('a')).toBe(true);
    expect(g('b')).toBe(false);
    // The first instantiation cannot be reused for a different key type.
    expect(() => js(ce,
      '() => contains(leaf(), 1) or contains(leaf(), "a")'
    )).toThrow(/Could not compile/);
  });
});

describe('static resolution', () => {

  test('a host (JS-callback) implementation declines', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Hashable', {
      functions: { hash: '(self: Self) -> string' },
    });
    ce.declareProtocolImplementation('string', 'Hashable', {
      functions: { hash: () => 'H' },
    });
    // The host callback consumes BOXED expressions — it cannot run inside
    // compiled code. (The interpreter dispatches it fine.)
    const result = compile(ce.box(['hash', { str: 'q' }] as any));
    expect(result.success).toBe(false);
    expect(
      ce
        .box(['hash', { str: 'q' }] as any)
        .evaluate()
        .toString()
    ).toBe('"H"');
  });
});

describe('unresolved dispatch', () => {

  test('an erased sum variant colliding with a primitive target declines', () => {
    // Without a receiver type the compiler cannot distinguish a nominal
    // wrapper from its payload by the JavaScript representation.
    const ce = engineFor(`${DESCRIBABLE}
type wrapper = boxed(string) | empty
type boxed is Describable {
  function describe(self: Self) -> string { "boxed" }
}
type string is Describable {
  function describe(self: Self) -> string { "plain" }
}`);
    const result = compile(ce.box(['describe', 'x'] as any));
    expect(result.success).toBe(false);
  });

  test('incomparable overlapping collection targets decline (P29 parity)', () => {
    const ce = engineFor(`${DESCRIBABLE}
type list<integer> is Describable {
  function describe(self: Self) -> string { "ints" }
}
type list<string> is Describable {
  function describe(self: Self) -> string { "strings" }
}`);
    // Both admit `list<never>` (the empty list) — the interpreter's runtime
    // answer there is `protocol-call-ambiguous`, and `Array.isArray` cannot
    // tell the two apart anyway. Decline.
    const result = compile(ce.box(['describe', 'x'] as any));
    expect(result.success).toBe(false);
  });

  test('a pending conformance is not a candidate', () => {
    // A conformance DECLARED with no implementation: `conformsTo` counts it,
    // dispatch does not. With no other edge there is nothing to compile.
    // (The P3 end-of-batch `protocol-implementation-pending` WARNING is the
    // expected diagnostic here, so this fixture skips `engineFor`'s
    // zero-diagnostics check.)
    const ce = new ComputeEngine();
    const diags = executeEpsil(
      ce,
      `${DESCRIBABLE}
type string is Describable`
    ).diagnostics.map((d) => String(d.message[0]));
    expect(diags).toEqual(['protocol-implementation-pending']);
    const result = compile(ce.box(['describe', { str: 'a' }] as any));
    expect(result.success).toBe(false);
  });
});

describe('properties', () => {

  // A computed property on an object with a string field is outside the
  // local JavaScript object profile. The interpreter behaviour is pinned
  // in `protocol-properties.test.ts`.
  const CELL = `protocol Renameable {
  readwrite name: string
}
type Cell = object{n: string, age: integer}
type Cell is Renameable {
  get name(self: Self) -> string { self.n }
  set name(self: Self, v: string) -> Self {
    self.n = v
    self
  }
}`;

  test('a computed property SET on Cell declines', () => {
    // The interpreter performs the write (`protocol-properties.test.ts`); the
    // compiled tier fails closed, which is the D6 posture for a receiver whose
    // representation it cannot emit.
    const ce = engineFor(`${CELL}
function rename(p: Cell, v: string) -> Cell {
  p.name = v
  p
}`);
    expect(compile(ce.box('rename')).success).toBe(false);
    expect(
      String(executeEpsil(ce, 'rename(Cell(n: "alice", age: 30), "bob")').value)
    ).toBe('Cell(n: "bob", age: 30)');
  });

  test('a SET on a TYPED BLOCK LOCAL declines for the same reason', () => {
    const ce = engineFor(`${CELL}
function relabel(v: string) -> Cell {
  let q: Cell = Cell(n: "seed", age: 1)
  q.name = v
  q
}`);
    expect(compile(ce.box('relabel')).success).toBe(false);
    expect(
      ce
        .box(['relabel', { str: 'bob' }] as any)
        .evaluate()
        .toString()
    ).toBe('Cell(n: "bob", age: 1)');
  });

  test('a property SET fails closed, not silently', () => {
    // Only a direct store to a supported field compiles. Previously the
    // compiler emitted the silent no-op `_ = v`, leaving the target at its old
    // value behind `success: true`.
    //
    // The receiver is an OBJECT with no `age` slot, so the assignment survives
    // canonicalization as `Assign(Field(p, "age"), 1)` — the shape the lowering
    // has to refuse — and reaches the compiler.
    const ce = engineFor(`protocol Aged {
  readwrite age: integer
}
type P = object{n: integer}
type P is Aged {
  get age(self: Self) -> integer { self.n }
  set age(self: Self, v: integer) -> Self { self.n = v
    self }
}
function bump(p: P) -> integer {
  p.age = 1
  p.age
}`);
    const result = compile(ce.box('bump'));
    expect(result.success).toBe(false);
    expect(String(result.error)).toContain('Could not compile');
    // The pipeline refuses the function value as an input of a type outside
    // its profile.
    expect(String(result.error)).toContain('the input `bump` of type');
  });

  test('the QUALIFIED spelling of the same store fails closed too', () => {
    // `p.(Aged.age) = v` canonicalizes to a four-operand `ProtocolProperty`,
    // which is a store and not a call. Lowering it as a call — the dispatch
    // planner's default for that head — would both bypass the refusal above and
    // evaluate to the SETTER's result where the interpreter evaluates to the
    // value assigned: a silent divergence behind `success: true`.
    const ce = engineFor(`protocol Aged {
  readwrite age: integer
}
type P = object{n: integer}
type P is Aged {
  get age(self: Self) -> integer { self.n }
  set age(self: Self, v: integer) -> Self { self.n = v
    self }
}
function bumpQualified(p: P) -> integer {
  p.(Aged.age) = 1
  p.age
}`);
    const result = compile(ce.box('bumpQualified'));
    expect(result.success).toBe(false);
    expect(String(result.error)).toContain('Could not compile');
    // The pipeline refuses the function value as an input of a type outside
    // its profile.
    expect(String(result.error)).toContain('the input `bumpQualified` of type');
  });

  test('a SET on a value receiver never reaches the compiler at all', () => {
    // It is refused where it is written: assignment through a `Field` target is
    // a store, a store needs a mutable object, and a tuple is not one — so the
    // function declaration is refused and no definition is installed.
    // Program evaluates its type/conformance statements before the function. (A `readonly` property is the only kind a value type can carry
    // at all, after the B1 mutability gate.)
    const ce = new ComputeEngine();
    const result = executeEpsil(
      ce,
      `protocol Tagged {
  readonly tag: string
}
type Person = tuple<n: string, age: integer>
type Person is Tagged {
  get tag(self: Self) -> string { self.n }
}
function retag(p: Person, v: string) -> Person {
  p.tag = v
  p
}`
    );
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ message: expect.arrayContaining(['immutable-value-assignment']) }),
    ]));
    expect(ce.lookupDefinition('retag')?.operator?.evaluate).toBeUndefined();
  });

  test('an ordinary record field does not go through the protocol tier', () => {
    const ce = engineFor(`protocol Nameable {
  readwrite name: string
}`);
    // A record with a `name` key: dictionary keys beat protocol properties
    // (P46). The ordinary Field lowering compiles it; no protocol helper is
    // emitted.
    const expr = ce.box([
      'Field',
      ['Tuple', { str: 'x' }],
      { str: 'name' },
    ] as any);
    const result = compile(expr);
    // Whatever the ordinary route decides, the protocol tier must not have
    // emitted a getter helper.
    expect(result.code ?? '').not.toContain('__get__');
  });
});

describe('CE-3054: a recursive implementation of a list of a constant length', () => {
  const program = (result: string) => `
    protocol Sw { function sw(self: Self) -> ${result} }
    type number is Sw {
      function sw(self: Self) -> ${result} {
        if self <= 0 { [1, 2] } else { [sw(self - 1)[2], sw(self - 1)[1]] }
      }
    }
  `;

  test.each(['list<number>', 'list<number^2>'])('the result %s', (result) => {
    const ce = engineFor(program(result));
    const f = compile(executeEpsil(ce, '(x: real) => sw(x)').value!, {
      to: 'javascript',
      fallback: false,
    }).run!;
    expect(f(3)).toEqual([2, 1]);
    expect(f(4)).toEqual([1, 2]);
    expect(ce.box(['sw', 3]).evaluate().toString()).toBe('[2,1]');
  });
});
