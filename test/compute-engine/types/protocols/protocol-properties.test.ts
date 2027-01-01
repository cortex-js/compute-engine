import { operand } from '../../../../src/math-json/utils';
import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import { parseEpsil } from '../../../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../../../src/epsil/serialize-epsil';
import { protocolEdges } from '../../../../src/compute-engine/conformance-store';

//
// Protocol PROPERTIES — phase 4 of `docs/TYPE-SYSTEM.md`
// (rulings P18, P2, P6) and `docs/TYPE_SYSTEM_ROADMAP.md` Appendix A,
// "Properties".
//
// A property rides the `Field` operator: `person.name` resolves through the
// conformance registry when the ordinary field routes (a record body, a
// named-tuple body, a dictionary) have nothing to say. Selection is P1's — the
// most specific non-pending conformance whose implementation carries
// `__get__<name>`, inheritance included — and several applicable protocols are
// `protocol-property-ambiguous`.
//
// Assignment is a STORE (`docs/TYPE_SYSTEM_ROADMAP.md` Appendix B, "Assigning
// to a property"): `p.name = v` runs the property's `set` accessor against the
// object `p` refers to, and evaluates to `v`. It is legal on objects and on
// nothing else. A qualified read (`p.(Nameable.name)`, P6) lowers to the
// `ProtocolProperty` operator, the field-grammar amendment to D16; a qualified
// WRITE adds the value as a fourth operand.
//
// Protocols are engine-global, so every block uses a fresh engine.
//

/**
 * A `Person` nominal conforming to a `readwrite name` protocol.
 *
 * `Person` is an OBJECT type because the B1 mutability gate
 * (`docs/TYPE_SYSTEM_ROADMAP.md` Appendix B, "Which types can conform") admits
 * only object types to a protocol with a `readwrite` property: a writable
 * property is meaningful only on a mutable object. `name` is a COMPUTED
 * property over the stored field `n` — the field is deliberately named
 * differently, because a stored field of the property's own name would satisfy
 * the requirement by itself (Appendix B's field backing) and the hand-written
 * accessors under test here would never be reached.
 */
const PERSON = `protocol Nameable {
  readwrite name: string
}
type Person = object{n: string, age: integer}
type Person is Nameable {
  get name(self: Self) -> string { self.n }
  set name(self: Self, v: string) -> Person {
    self.n = v
    self
  }
}`;

/**
 * A `readwrite tag` protocol with an OBJECT conformer — the smallest fixture
 * the B1 mutability gate admits. Like {@link PERSON}, the stored field (`t`)
 * is named differently from the property (`tag`) so that the hand-written
 * accessors are the ones exercised rather than Appendix B's field backing.
 */
const TAGGED_BOX = `protocol Tagged { readwrite tag: string }
type Box = object{t: string}
type Box is Tagged {
  get tag(self: Self) -> string { self.t }
  set tag(self: Self, v: string) -> Self {
    self.t = v
    self
  }
}`;

/** Run an Epsil program on `ce`, returning the diagnostic codes. */
function run(ce: ComputeEngine, source: string): string[] {
  return executeEpsil(ce, source).diagnostics.map((d) =>
    Array.isArray(d.message) ? String(d.message[0]) : String(d.message)
  );
}

/** The value of the last statement, as a string. */
function value(ce: ComputeEngine, source: string): string {
  return String(executeEpsil(ce, source).value);
}

/** A fresh engine with `source` executed on it (no diagnostics expected). */
function engineFor(source: string): ComputeEngine {
  const ce = new ComputeEngine();
  expect(run(ce, source)).toEqual([]);
  return ce;
}

/** A structural copy with the parser's `sourceOffsets` stripped, so two
 * spellings of the same expression compare equal. */
function operandsOf(expr: unknown): unknown {
  if (Array.isArray(expr)) return expr.map(operandsOf);
  if (expr !== null && typeof expr === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(expr))
      if (k !== 'sourceOffsets') out[k] = operandsOf(v);
    return out;
  }
  return expr;
}

/** The `ErrorCode` of an error value, or `undefined`. */
function errorCode(s: string): string | undefined {
  return /ErrorCode\("([^"]+)"/.exec(s)?.[1];
}

describe('P18: reading a property', () => {
  test('a NOMINAL target: `type:` and `evaluate:` both answer', () => {
    const ce = engineFor(`${PERSON}\nlet p = Person(n: "Bob", age: 42)`);
    const field = ce.box(['Field', 'p', { str: 'name' }] as any);
    expect(field.type.toString()).toBe('string');
    expect(field.evaluate().toString()).toBe('"Bob"');
  });

  test('a BUILTIN target conforms just as well', () => {
    const ce = engineFor(`protocol Tagged { readonly tag: string }
type string is Tagged {
  get tag(self: Self) -> string { "s" }
}`);
    expect(value(ce, '"hi".tag')).toBe('"s"');
    expect(
      ce.box(['Field', { str: 'hi' }, { str: 'tag' }] as any).type.toString()
    ).toBe('string');
  });

  test('an INHERITED getter: the supertype implementation applies', () => {
    // `integer` has no implementation of its own; `number`'s applies through
    // subtyping, exactly as it does for a dispatched function member.
    const ce = engineFor(`protocol Sized { readonly size: integer }
type number is Sized {
  get size(self: Self) -> integer { 1 }
}
type integer is Sized
let n = 3`);
    expect(value(ce, 'n.size')).toBe('1');
  });

  test('the MOST SPECIFIC conformance wins', () => {
    const ce = engineFor(`protocol Sized { readonly size: integer }
type number is Sized {
  get size(self: Self) -> integer { 1 }
}
type integer is Sized {
  get size(self: Self) -> integer { 2 }
}
let n = 3
let x = 3.5`);
    expect(value(ce, 'n.size')).toBe('2');
    expect(value(ce, 'x.size')).toBe('1');
  });

  test('an ORDINARY field is untouched by the protocol branch', () => {
    // The nominal's own named-tuple field still resolves through the type
    // definition — the property branch only runs when that comes up empty.
    const ce = engineFor(`${PERSON}\nlet p = Person(n: "Bob", age: 42)`);
    expect(value(ce, 'p.age')).toBe('42');
    expect(value(ce, 'p.n')).toBe('"Bob"');
  });

  test('a name NO protocol declares keeps `unknown-field`', () => {
    const ce = engineFor(`${PERSON}\nlet p = Person(n: "Bob", age: 42)`);
    expect(errorCode(value(ce, 'p.zz'))).toBe('unknown-field');
  });

  test('SEVERAL applicable protocols are `protocol-property-ambiguous`', () => {
    const ce = engineFor(`protocol Nameable { readonly name: string }
protocol Titled { readonly name: string }
type string is Nameable { get name(self: Self) -> string { "a" } }
type string is Titled { get name(self: Self) -> string { "b" } }`);
    const r = value(ce, '"x".name');
    expect(errorCode(r)).toBe('protocol-property-ambiguous');
    expect(r).toContain('Nameable');
    expect(r).toContain('Titled');
  });

  test('a PENDING conformance is not a candidate', () => {
    const ce = new ComputeEngine();
    run(
      ce,
      `protocol Tagged { readonly tag: string }
type string is Tagged`
    );
    // The edge exists but carries no implementation, so the read falls back
    // to the ordinary non-field-bearing verdict.
    expect(errorCode(value(ce, '"x".tag'))).toBe('incompatible-type');
  });

  test('an UNKNOWN-typed receiver stays symbolic', () => {
    const ce = engineFor(`protocol Tagged { readonly tag: string }
type string is Tagged { get tag(self: Self) -> string { "s" } }`);
    ce.declare('opaque', { type: 'unknown' });
    expect(
      ce.box(['Field', 'opaque', { str: 'tag' }] as any).evaluate().operator
    ).toBe('Field');
  });
});

describe('P18: HOST-declared getters and setters', () => {
  // The target is an OBJECT type: the B1 mutability gate admits only object
  // types to a protocol with a `readwrite` property, on the host channel
  // exactly as on the statement one. A host setter therefore stores into the
  // receiver (`_store`) and hands it back, rather than building a new value.
  function hostEngine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declareProtocol('Nameable', { readwrite: { name: 'string' } });
    ce.declareType('Person', 'object{n: string, age: integer}');
    ce.declareProtocolImplementation('Person', 'Nameable', {
      getters: { name: (self: any) => self._field('n') },
      setters: {
        name: (self: any, v: any) => {
          self._store('n', v);
          return self;
        },
      },
    });
    expect(run(ce, 'let p = Person(n: "Bob", age: 42)')).toEqual([]);
    return ce;
  }

  test('a host getter answers `person.name`', () => {
    const ce = hostEngine();
    expect(value(ce, 'p.name')).toBe('"Bob"');
    expect(ce.box(['Field', 'p', { str: 'name' }] as any).type.toString()).toBe(
      'string'
    );
  });

  test('a host setter performs the store', () => {
    const ce = hostEngine();
    expect(value(ce, 'p.name = "Steve"\np.name')).toBe('"Steve"');
  });
});

describe('assignment to a property is a STORE', () => {
  test('`p.name = v` reaches the setter — the SAME object, field changed', () => {
    const ce = engineFor(`${PERSON}\nlet p = Person(n: "Bob", age: 42)`);
    expect(run(ce, 'p.name = "Steve"')).toEqual([]);
    expect(value(ce, 'p')).toBe('Person(n: "Steve", age: 42)');
    expect(value(ce, 'p.name')).toBe('"Steve"');
    expect(value(ce, 'p.age')).toBe('42');
  });

  test('a Program assignment is valueless; its store returns the assigned value', () => {
    // The setter below returns the receiver, and the assignment still answers
    // the value written — the same answer a stored field gives (Appendix B,
    // "A store writes the evaluated value"). A `set` handler's result is
    // discarded. A Program assignment statement itself returns Nothing.
    const ce = engineFor(`${PERSON}\nlet p = Person(n: "Bob", age: 42)`);
    expect(value(ce, 'p.name = "Steve"')).toBe('"Nothing"');
    expect(ce.box(parseEpsil('p.name = "Ada"')[0]).op1.evaluate().json).toBe("'Ada'");
    expect(value(ce, 'p.name')).toBe('"Ada"');
  });

  test('the write is a MODIFICATION: every alias of `p` sees it', () => {
    // `Person` is an object type (the B1 gate), and its setter stores into the
    // receiver. Nothing is rebound, so an alias taken beforehand observes the
    // change — which is the whole point of the gate: a settable property means
    // a modification, not a quiet rebuild-and-rebind.
    const ce = engineFor(`${PERSON}\nlet p = Person(n: "Bob", age: 42)`);
    expect(run(ce, 'let q = p')).toEqual([]);
    expect(run(ce, 'p.name = "Steve"')).toEqual([]);
    expect(value(ce, 'q')).toBe('Person(n: "Steve", age: 42)');
  });

  test('…in ONE batch too (the pre-pass defers the untyped target)', () => {
    // The Epsil static pre-pass canonicalizes the whole batch before anything
    // runs, so `p` is still untyped at `p.name = …`: the `Field` target is
    // kept raw and resolved again from `evaluate`. No spurious diagnostic.
    const ce = new ComputeEngine();
    const source = `${PERSON}
let p = Person(n: "Bob", age: 42)
p.name = "Steve"
p.name`;
    expect(run(ce, source)).toEqual([]);
    expect(value(new ComputeEngine(), source)).toBe('"Steve"');
  });

  test('`:=` takes the same route', () => {
    const ce = engineFor(`${PERSON}\nlet p = Person(n: "Bob", age: 42)`);
    expect(run(ce, 'p.name := "Ada"')).toEqual([]);
    expect(value(ce, 'p')).toBe('Person(n: "Ada", age: 42)');
  });

  test('a READONLY computed property is `protocol-property-readonly-set`', () => {
    // The receiver is an OBJECT with no `tag` slot, so the write reaches the
    // protocol view and is refused there. (A readonly property BACKED by a
    // stored field of the same name is a different case — the layout owns the
    // name and the store goes through, pinned in `protocol-field-backed.test.ts`
    // and open as a design question in the `readonly` entry of `ROADMAP.md`.)
    const ce = engineFor(`protocol Tagged { readonly tag: string }
type Box = object{t: string}
type Box is Tagged { get tag(self: Self) -> string { self.t } }
let x = Box(t: "hi")`);
    expect(errorCode(value(ce, 'x.tag = "z"'))).toBe(
      'protocol-property-readonly-set'
    );
  });

  test('a value receiver is `immutable-value-assignment`', () => {
    // A string cannot hold a store, and after the B1 mutability gate it cannot
    // carry a settable property either — so the target's TYPE is what is
    // reported, whichever kind of property the protocol declares.
    const ce = engineFor(`protocol Tagged { readonly tag: string }
type string is Tagged { get tag(self: Self) -> string { "s" } }
let x = "hi"`);
    expect(errorCode(value(ce, 'x.tag = "z"'))).toBe(
      'immutable-value-assignment'
    );
  });

  test('a NON-variable root STORES: `xs[1].tag = v` reaches the element', () => {
    // The target no longer has to be a variable. `xs[1]` evaluates to the very
    // object `a` names, so the computed setter writes through to it and the
    // alias sees the change.
    const ce = engineFor(`${TAGGED_BOX}
let a = Box(t: "a")
let xs = [a, Box(t: "b")]`);
    expect(value(ce, 'xs[1].tag = "z"')).toBe('"Nothing"');
    expect(value(ce, 'xs[1].tag')).toBe('"z"');
    expect(value(ce, 'a')).toBe('Box(t: "z")');
  });

  test('a NON-protocol field assignment is `immutable-value-assignment`', () => {
    // `Field`/`At` assignment is otherwise rejected (the immutable value
    // model); only the protocol-property case is claimed here.
    //
    // The CODE changed with the property store (`docs/TYPE_SYSTEM_ROADMAP.md`
    // Appendix B, "Assigning to a property" and its "Changes to Appendix A"
    // item 1): a field assignment is now a store, so the refusal names what is
    // actually wrong — the target is immutable — instead of reporting that a
    // `Field` is not a `symbol`, which described the old rebinding lowering
    // rather than anything the author wrote.
    const ce = new ComputeEngine();
    expect(errorCode(value(ce, 'let d = {"a": 1}\nd.a = 2'))).toBe(
      'immutable-value-assignment'
    );
    expect(
      errorCode(
        value(ce, 'type Pt = tuple<x: integer>\nlet q = Pt(1)\nq.x = 2')
      )
    ).toBe('immutable-value-assignment');
  });

  test('the box route stores the same way', () => {
    const ce = engineFor(`${PERSON}\nlet p = Person(n: "Bob", age: 42)`);
    expect(
      ce
        .box(['Assign', ['Field', 'p', { str: 'name' }], { str: 'Zed' }] as any)
        .evaluate()
        .toString()
    ).toBe('"Zed"');
    expect(ce.box('p').evaluate().toString()).toBe('Person(n: "Zed", age: 42)');
  });
});

describe('P6: the qualified property form `p.(P.name)`', () => {
  test('it parses to `ProtocolProperty`', () => {
    const [expr, diags] = parseEpsil('p.(Nameable.name)');
    expect(diags ?? []).toEqual([]);
    expect(JSON.stringify(expr)).toContain('ProtocolProperty');
  });

  test('it round-trips through the serializer', () => {
    const [expr] = parseEpsil('p.(Nameable.name)');
    expect(serializeEpsil(expr as any)).toBe('p.(Nameable.name)');
    const [again] = parseEpsil(serializeEpsil(expr as any));
    expect(JSON.stringify(again)).toBe(JSON.stringify(expr));
  });

  test('a chained base is parenthesized on the way back out', () => {
    const [expr] = parseEpsil('xs[1].(P.n)');
    expect(serializeEpsil(expr as any)).toBe('xs[1].(P.n)');
  });

  test('it DISAMBIGUATES two protocols sharing a property name', () => {
    const ce = engineFor(`protocol Nameable { readonly name: string }
protocol Titled { readonly name: string }
type string is Nameable { get name(self: Self) -> string { "plain" } }
type string is Titled { get name(self: Self) -> string { "titled" } }
let x = "z"`);
    expect(errorCode(value(ce, 'x.name'))).toBe('protocol-property-ambiguous');
    expect(value(ce, 'x.(Nameable.name)')).toBe('"plain"');
    expect(value(ce, 'x.(Titled.name)')).toBe('"titled"');
  });

  test('the box route reaches the same dispatch', () => {
    const ce = engineFor(`${PERSON}\nlet p = Person(n: "Bob", age: 42)`);
    const expr = ce.box([
      'ProtocolProperty',
      { str: 'Nameable' },
      { str: 'name' },
      'p',
    ] as any);
    expect(expr.type.toString()).toBe('string');
    expect(expr.evaluate().toString()).toBe('"Bob"');
  });

  test('an unknown protocol is `protocol-unknown`', () => {
    const ce = engineFor(`${PERSON}\nlet p = Person(n: "Bob", age: 42)`);
    expect(errorCode(value(ce, 'p.(Nowhere.name)'))).toBe('protocol-unknown');
  });

  test('a member of the wrong KIND is `unknown-field`', () => {
    const ce = engineFor(`protocol Comparable {
  function compare(self: Self, other: Self) -> string
}
type string is Comparable {
  function compare(self: Self, other: Self) -> string { "=" }
}
let x = "z"`);
    expect(errorCode(value(ce, 'x.(Comparable.compare)'))).toBe(
      'unknown-field'
    );
  });

  test('qualified ASSIGNMENT stores through the named protocol', () => {
    // `p.(Nameable.name) = v` adds the value as a fourth operand of the same
    // `ProtocolProperty` node the read builds, so it means exactly what the
    // unqualified `p.name = v` means — restricted to the protocol named.
    const ce = engineFor(`${PERSON}\nlet p = Person(n: "Bob", age: 42)`);
    expect(value(ce, 'p.(Nameable.name) = "x"')).toBe('"Nothing"');
    expect(value(ce, 'p')).toBe('Person(n: "x", age: 42)');
    expect(value(ce, 'p.(Nameable.name) := "y"')).toBe('"Nothing"');
    expect(value(ce, 'p.name')).toBe('"y"');
  });

  test('the qualified WRITE round-trips through the serializer', () => {
    // The write is an `Assign` over a three-operand read, and it keeps that
    // shape through canonicalization, so the precedence-aware `Assign`
    // serializer is what prints it.
    const [expr, diags] = parseEpsil('p.(Nameable.name) = "Ada"');
    expect(diags ?? []).toEqual([]);
    expect(serializeEpsil(expr as any)).toBe('p.(Nameable.name) := "Ada"');
    const [again] = parseEpsil(serializeEpsil(expr as any));
    expect(JSON.stringify(operandsOf(again))).toBe(
      JSON.stringify(operandsOf(expr))
    );
  });

  test('a BARE four-operand node keeps the generic call form', () => {
    // The four-operand node is what the evaluator folds the `Assign` into, and
    // it can appear anywhere — including positions a store can never occupy,
    // since assignment is statement-only in Epsil. Printing it as
    // `p.(P.name) = v` would render `1 + «store»` as `1 + p.(P.n) = 3`, which
    // re-parses as a COMPARISON; parenthesizing does not help, because
    // `(x = 3)` is a comparison too. The generic call form is faithful in every
    // position, so that is what it keeps.
    const store = [
      'ProtocolProperty',
      { str: 'Nameable' },
      { str: 'name' },
      'p',
      { str: 'Ada' },
    ];
    const out = serializeEpsil(store as any);
    expect(out).toContain('ProtocolProperty');
    // Re-parses to the same operator, operands and arity (the parser's own
    // symbol/string encodings differ from the hand-written literal above).
    const [again] = parseEpsil(out);
    expect(JSON.stringify(operandsOf(operand(again, 1)))).toBe(
      JSON.stringify({
        fn: [
          'ProtocolProperty',
          { str: 'Nameable' },
          { str: 'name' },
          { sym: 'p' },
          { str: 'Ada' },
        ],
      })
    );

    // …and nested, the same: never a comparison.
    const nested = serializeEpsil(['Add', 1, store] as any);
    const [reparsed] = parseEpsil(nested);
    expect(JSON.stringify(reparsed)).not.toContain('Equal');
  });

  test('a qualified write to a READONLY property is refused', () => {
    const ce = engineFor(`protocol Named { readonly name: string }
type Box = object{v: string}
type Box is Named { get name(self: Self) -> string { self.v } }
let b = Box(v: "a")`);
    expect(errorCode(value(ce, 'b.(Named.name) = "z"'))).toBe(
      'protocol-property-readonly-set'
    );
  });

  test('a qualified write to a VALUE receiver is `immutable-value-assignment`', () => {
    const ce = engineFor(`protocol Named { readonly name: string }
type string is Named { get name(self: Self) -> string { "s" } }
let x = "hi"`);
    expect(errorCode(value(ce, 'x.(Named.name) = "z"'))).toBe(
      'immutable-value-assignment'
    );
  });

  test('anything but SYMBOL `.` SYMBOL ) names the token that is missing', () => {
    for (const [source, message, at] of [
      ['p.()', ['symbol-expected'], ')'],
      ['p.(1.2)', ['symbol-expected'], '1.2'],
      ['p.(P.)', ['symbol-expected'], ')'],
      ['p.(P)', ['literal-expected', '.'], ')'],
      ['p.(P q)', ['literal-expected', '.'], 'q'],
      ['p.(P.q r)', ['closing-bracket-expected', ')'], 'r'],
      ['f(p.(P q))', ['literal-expected', '.'], 'q'],
      ['f(p.(P.q r), 2)', ['closing-bracket-expected', ')'], 'r'],
    ] as const) {
      const [, diags] = parseEpsil(source);
      // One diagnostic: the parser skips the rest of the parentheses, so
      // that the statement or the argument list does not report the same
      // tokens again.
      expect(
        (diags ?? []).map((d) => [
          d.message,
          source.slice(d.range[0], d.range[1]),
        ])
      ).toEqual([[message, at]]);
    }
  });

  test('the recovery of a bad qualified field stops at a `;` and a line break', () => {
    for (const source of ['p.(P q; let kept = 1', 'p.(P q\nlet kept = 1']) {
      const [expr, diags] = parseEpsil(source);
      expect((diags ?? []).map((d) => d.message)).toEqual([
        ['literal-expected', '.'],
      ]);
      expect(JSON.stringify(expr)).toContain('"kept"');
    }
  });

  test('the recovery leaves the closer of an enclosing block to the block', () => {
    const [expr, diags] = parseEpsil('do { p.(P [ }; let kept = 1');
    expect((diags ?? []).map((d) => d.message)).toEqual([
      ['literal-expected', '.'],
    ]);
    // `kept` is the second statement of the program, not a statement of the
    // block.
    expect(JSON.stringify(operand(expr as any, 2))).toContain('"kept"');
  });

  test('the UNQUALIFIED field grammar is unchanged', () => {
    const [expr, diags] = parseEpsil('a.b.c');
    expect(diags ?? []).toEqual([]);
    expect(serializeEpsil(expr as any)).toBe('a.b.c');
  });
});

describe('an unqualified write resolves against the RECEIVER, every time', () => {
  // The unqualified `x.name = v` names no protocol at all: the canonical form
  // keeps its `Field` target, and the winning protocol is selected from the
  // receiver's runtime type at every evaluation. Re-running the same canonical
  // `Assign` after its root was reassigned to a type conforming through a
  // DIFFERENT protocol must therefore dispatch to that one instead of reporting
  // a missing implementation.
  //
  // The QUALIFIED spelling is the opposite case and is pinned at the end of
  // this block: it names a protocol, and that name is honoured.
  //
  // Two OBJECT types, one per protocol (the B1 mutability gate: a `readwrite`
  // property is object-only), so that reassigning `x` from one to the other
  // changes which protocol answers.
  const TWO_PROTOCOLS = `protocol Plain { readwrite name: string }
protocol Fancy { readwrite name: string }
type Plainly = object{v: string}
type Fancily = object{v: string}
type Plainly is Plain {
  get name(self: Self) -> string { "s" }
  set name(self: Self, v: string) -> Self {
    self.v = v
    self
  }
}
type Fancily is Fancy {
  get name(self: Self) -> string { "i" }
  set name(self: Self, v: string) -> Self {
    self.v = "99"
    self
  }
}
// This routing fixture intentionally stores different receiver types.
let x: any = Plainly(v: "a")`;

  test('the write follows the receiver, not any earlier resolution', () => {
    const ce = engineFor(TWO_PROTOCOLS);
    const assign = ce.box([
      'Assign',
      ['Field', 'x', { str: 'name' }],
      { str: 'z' },
    ] as any);
    expect(assign.toString()).toBe('Assign(Field(x, "name"), "z")');
    expect(assign.evaluate().toString()).toBe('"z"');
    expect(ce.box('x').evaluate().toString()).toBe('Plainly(v: "z")');

    // …now `x` holds a `Fancily`, which conforms through `Fancy` — whose setter
    // writes "99" whatever it is handed.
    ce.assign('x', executeEpsil(ce, 'Fancily(v: "b")').value as any);
    expect(assign.evaluate().toString()).toBe('"z"');
    expect(ce.box('x').evaluate().toString()).toBe('Fancily(v: "99")');
  });

  test('a receiver no protocol answers for is refused', () => {
    const ce = engineFor(TWO_PROTOCOLS);
    const assign = ce.box([
      'Assign',
      ['Field', 'x', { str: 'name' }],
      { str: 'z' },
    ] as any);
    expect(assign.evaluate().toString()).toBe('"z"');
    // A list is not an object, so no route can store into it.
    ce.assign('x', ce.box(['List', 1, 2] as any));
    expect(errorCode(assign.evaluate().toString())).toBe(
      'immutable-value-assignment'
    );
  });

  test('a QUALIFIED write resolves ONLY through the protocol named', () => {
    // `x` is a `Plainly`, which conforms through `Plain`. Naming `Fancy` — a
    // protocol that declares the same property but that `Plainly` does not
    // conform to — is a missing implementation of `Fancy`, not a silent
    // redirection to `Plain`.
    //
    // The write used to fall back across every protocol declaring the property
    // (ruling P41): the retired rebinding sugar resolved a winner at
    // canonicalization and baked its name into this node, while the receiver
    // was re-read at evaluation, so a stale baked name had to be recoverable.
    // Nothing bakes a name any more, so the only name here is one an author
    // wrote. Removed 2026-08-16 with the sugar.
    const ce = engineFor(TWO_PROTOCOLS);
    const qualified = (value?: unknown) =>
      errorCode(
        ce
          .box([
            'ProtocolProperty',
            { str: 'Fancy' },
            { str: 'name' },
            'x',
            ...(value === undefined ? [] : [value]),
          ] as any)
          .evaluate()
          .toString()
      );

    // READ and WRITE now answer the same for a non-conforming qualification…
    expect(qualified()).toBe('protocol-implementation-missing');
    expect(qualified({ str: 'z' })).toBe('protocol-implementation-missing');
    // …and the refused write changed nothing.
    expect(ce.box('x').evaluate().toString()).toBe('Plainly(v: "a")');

    // The protocol `x` DOES conform to still answers, on both halves.
    const plain = ce
      .box([
        'ProtocolProperty',
        { str: 'Plain' },
        { str: 'name' },
        'x',
        { str: 'z' },
      ] as any)
      .evaluate();
    expect(plain.toString()).toBe('"z"');
    expect(ce.box('x').evaluate().toString()).toBe('Plainly(v: "z")');
  });

  test('…and the Epsil spelling of that qualified write agrees', () => {
    // The example from the ruling: `p.(Nameable.name) = v` where `Person`
    // conforms through `Renameable` instead.
    const ce = engineFor(`protocol Nameable { readwrite name: string }
protocol Renameable { readwrite name: string }
type Person = object{n: string}
type Person is Renameable {
  get name(self: Self) -> string { self.n }
  set name(self: Self, v: string) -> Self {
    self.n = v
    self
  }
}
let p = Person(n: "Bob")`);
    expect(errorCode(value(ce, 'p.(Nameable.name) = "Ada"'))).toBe(
      'protocol-implementation-missing'
    );
    expect(errorCode(value(ce, 'p.(Nameable.name)'))).toBe(
      'protocol-implementation-missing'
    );
    expect(value(ce, 'p')).toBe('Person(n: "Bob")');
    // The protocol it does conform to writes, and the unqualified spelling —
    // which names no protocol — finds it too.
    expect(value(ce, 'p.(Renameable.name) = "Ada"')).toBe('"Nothing"');
    expect(value(ce, 'p.name = "Grace"')).toBe('"Nothing"');
    expect(value(ce, 'p')).toBe('Person(n: "Grace")');
  });
});

describe('a `set` handler’s result is DISCARDED', () => {
  const person = (setter: string) => `protocol Nameable {
  readwrite name: string
}
type Person = object{n: string, age: integer}
type Person is Nameable {
  get name(self: Self) -> string { self.n }
  ${setter}
}
let p = Person(n: "Bob", age: 42)`;

  test('an ANNOTATED result of an unrelated type registers fine', () => {
    // The store discards the handler's result, so nothing constrains it. This
    // used to be `protocol-signature-mismatch`: the assignment rebound the
    // target to whatever the handler returned, so the result had to fit the
    // receiver. That lowering retired with the rebinding sugar.
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        `protocol Nameable {
  readwrite name: string
}
type Person = object{n: string, age: integer}`
      )
    ).toEqual([]);
    const result = executeEpsil(
      ce,
      `type Person is Nameable {
  get name(self: Self) -> string { self.n }
  set name(self: Self, v: string) -> string { self.n = v
    v }
}`
    );
    expect(result.value.operator).not.toBe('Error');
    expect(protocolEdges(ce._protocolRegistry.Nameable)).toHaveLength(1);
    expect(run(ce, 'let p = Person(n: "Bob", age: 42)')).toEqual([]);
    expect(value(ce, 'p.name = "Ada"')).toBe('"Nothing"');
    expect(value(ce, 'p')).toBe('Person(n: "Ada", age: 42)');
  });

  test('a handler that returns the receiver reads the same way', () => {
    const ce = engineFor(
      person(
        'set name(self: Self, v: string) -> Person {\n    self.n = v\n    self\n  }'
      )
    );
    expect(value(ce, 'p.name = "Ada"')).toBe('"Nothing"');
    expect(value(ce, 'p')).toBe('Person(n: "Ada", age: 42)');
  });

  test('an UNANNOTATED handler stays trusted at registration (P28)', () => {
    // …and its result is not checked at the write either, because nothing
    // consumes it. The handler below stores nothing, so the object is
    // unchanged. The Program assignment statement returns Nothing.
    const ce = engineFor(person('set name(self: Self, v: string) { v }'));
    expect(value(ce, 'p.name = "Ada"')).toBe('"Nothing"');
    expect(value(ce, 'p')).toBe('Person(n: "Bob", age: 42)');
  });
});

describe('a WRITE checks the value against the property’s type', () => {
  // The setter used to be invoked with whatever the assignment carried. An
  // Epsil handler catches a mistyped value on its own parameter, but a HOST
  // callback is trusted with whatever it is handed (P10), so the check belongs
  // to the write — on BOTH routes to it.
  /** A `Person` whose accessors are host callbacks that record their calls.
   * An OBJECT type, as the B1 mutability gate requires of a `readwrite`
   * property's conformer. */
  function hostEngine(): [ComputeEngine, unknown[][]] {
    const ce = new ComputeEngine();
    const invoked: unknown[][] = [];
    ce.declareProtocol('Nameable', { readwrite: { name: 'string' } });
    ce.declareType('Person', 'object{n: string, age: integer}');
    ce.declareProtocolImplementation('Person', 'Nameable', {
      getters: { name: (self: any) => self._field('n') },
      setters: {
        name: (...args: any[]) => {
          invoked.push(args);
          args[0]._store('n', args[1]);
          return args[0];
        },
      },
    });
    expect(run(ce, 'let p = Person(n: "Bob", age: 42)')).toEqual([]);
    return [ce, invoked];
  }

  test.each(['p.items', 'p.(Basket.items)'])(
    '%s passes a partial value to the setter only when its successful parts fit',
    (target) => {
      const ce = new ComputeEngine();
      const values: string[] = [];
      ce.declareProtocol('Basket', { readwrite: { items: 'list<number>' } });
      ce.declareType('Box', 'object{n: integer}');
      ce.declareProtocolImplementation('Box', 'Basket', {
        getters: { items: () => ce.box(['List']) },
        setters: {
          items: (self: any, v: any) => {
            values.push(v.toString());
            return self;
          },
        },
      });
      expect(run(ce, 'let p = Box(n: 1)')).toEqual([]);
      value(ce, target + ' = [1, numberFrom("bad")]');
      expect(values).toHaveLength(1);
      expect(values[0]).toContain('invalid-number');
      value(ce, target + ' = ["s", numberFrom("bad")]');
      value(ce, target + ' = numberFrom("bad")');
      expect(values).toHaveLength(1);
    }
  );

  test('the store refuses it, and the handler is not invoked', () => {
    const [ce, invoked] = hostEngine();
    expect(errorCode(value(ce, 'p.name = 42'))).toBe('incompatible-type');
    expect(invoked).toHaveLength(0);
    // The refused write left the object alone…
    expect(value(ce, 'p')).toBe('Person(n: "Bob", age: 42)');
    // …and a well-typed one still reaches the handler.
    expect(value(ce, 'p.name = "Ada"')).toBe('"Nothing"');
    expect(value(ce, 'p')).toBe('Person(n: "Ada", age: 42)');
    expect(invoked).toHaveLength(1);
  });

  test('the `ProtocolProperty` write operator checks it too', () => {
    // The unqualified store is not the only route to the setter: the operator's
    // own evaluate half is reached by the box route and by the qualified
    // spelling `p.(Nameable.name) = v`.
    const [ce, invoked] = hostEngine();
    const write = (v: unknown) =>
      ce
        .box([
          'ProtocolProperty',
          { str: 'Nameable' },
          { str: 'name' },
          'p',
          v,
        ] as any)
        .evaluate()
        .toString();
    expect(errorCode(write(42))).toBe('incompatible-type');
    expect(invoked).toHaveLength(0);
    expect(write({ str: 'Zed' })).toBe('"Zed"');
    expect(String(ce.box('p').evaluate())).toBe('Person(n: "Zed", age: 42)');
    expect(invoked).toHaveLength(1);
  });

  test('an EPSIL setter refuses it as well', () => {
    const ce = engineFor(`${PERSON}\nlet p = Person(n: "Bob", age: 42)`);
    expect(errorCode(value(ce, 'p.name = 42'))).toBe('incompatible-type');
    expect(value(ce, 'p')).toBe('Person(n: "Bob", age: 42)');
    expect(value(ce, 'p.name = "Steve"')).toBe('"Nothing"');
    expect(value(ce, 'p')).toBe('Person(n: "Steve", age: 42)');
  });
});

describe('a DEFERRED write checks the EVALUATED value, not the raw RHS', () => {
  const SCORED = `protocol Scored {
  readwrite score: integer
}
type Person = object{n: string, age: integer}
type Person is Scored {
  get score(self: Self) -> integer { self.age }
  set score(self: Self, v: integer) -> Self {
    self.age = v
    self
  }
}`;

  test('a loop-body SET whose value reads the loop index takes effect', () => {
    // Regression: the deferred `Assign(Field(…))` route ran the value-fit
    // check on the RAW RHS, and `10 * i` statically types `number` —
    // wider than the `integer` property — so the write was refused, and the
    // refusal error was discarded in statement position: a silent no-op
    // (each iteration read back the ORIGINAL `age`, answering 3), while the
    // compiled tier performed the write and answered 60.
    const ce = engineFor(`${SCORED}
function f() -> integer {
  let acc = 0
  for i in 1..3 {
    let q: Person = Person(n: "bob", age: 1)
    q.score = 10 * i
    acc = acc + q.score
  }
  acc
}`);
    expect(value(ce, 'f()')).toBe('60');
  });

  test('a genuinely mistyped value is still refused on the deferred route', () => {
    // The check now sees the CONCRETE value, so a real mismatch is still an
    // `incompatible-type` refusal that leaves the binding alone. Boxed
    // BEFORE `d` exists, so the `Field` LHS survives canonicalization (the
    // deferral) and the check runs at evaluation.
    const ce = engineFor(SCORED);
    const assign = ce.box([
      'Assign',
      ['Field', 'd', { str: 'score' }],
      { str: 'nope' },
    ] as any);
    expect(assign.toString()).toBe('Assign(Field(d, "score"), "nope")');
    expect(run(ce, 'let d = Person(n: "bob", age: 1)')).toEqual([]);
    expect(errorCode(assign.evaluate().toString())).toBe('incompatible-type');
    expect(value(ce, 'd')).toBe('Person(n: "bob", age: 1)');
  });
});

describe('P38: a DEFERRED target that is not a protocol property after all', () => {
  test('it produces the field-assignment refusal, not silence', () => {
    // `d` is undeclared when the assignment canonicalizes, so the `Field` LHS
    // survives (the deferral) — by the time it evaluates, `d` is an ordinary
    // record that conforms to nothing.
    //
    // What matters here is that the refusal is REPORTED rather than swallowed
    // by evaluating the `Field` and returning nothing. Its code became
    // `immutable-value-assignment` with the property store: every route has
    // declined, so the target is an immutable value being stored into
    // (Appendix B, "Assigning to a property").
    const ce = engineFor(TAGGED_BOX);
    const assign = ce.box(['Assign', ['Field', 'd', { str: 'tag' }], 5] as any);
    expect(assign.toString()).toBe('Assign(Field(d, "tag"), 5)');

    expect(run(ce, 'let d = {"tag": 1}')).toEqual([]);
    const result = assign.evaluate();
    expect(result.operator).toBe('Error');
    expect(errorCode(result.toString())).toBe('immutable-value-assignment');
  });
});
