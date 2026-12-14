import { operand } from '../../../../src/math-json/utils';
import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import { parseEpsil } from '../../../../src/epsil/parse-epsil';
import { staticDiagnostics } from '../../../../src/epsil/static-diagnostics';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';

//
// Protocol DISPATCH — phase 3 of `docs/TYPE-SYSTEM.md`
// (rulings P1, P13, P14, P16, P20, P29) and `docs/TYPE_SYSTEM_ROADMAP.md`
// Appendix A, "Dispatching".
//
// A protocol's FUNCTION members become callable by their bare name: each name
// gets ONE global operator definition — the dispatcher — whose `evaluate`
// selects the most specific conformance implementation for the RUNTIME type of
// the first argument, and whose `canonical`/`type` handlers bind `Self` to the
// CONFORMANCE TARGET dispatch would select for its STATIC type — not to that
// static type itself (#362). The qualified form `Comparable.compare(x, y)`
// parses as `Apply(Field(Comparable, "compare"), x, y)` and reaches the same
// dispatch restricted to one protocol.
//
// Protocols are engine-global, so every block below uses a fresh engine.
//

const COMPARABLE = `protocol Comparable {
  function compare(self: Self, other: Self) -> string
}`;

/** Run an Epsil program on `ce`, returning the diagnostic codes. */
function run(ce: ComputeEngine, source: string): string[] {
  return executeEpsil(ce, source).diagnostics.map((d) =>
    Array.isArray(d.message) ? String(d.message[0]) : String(d.message)
  );
}

/** A fresh engine with `source` executed on it. */
function engineFor(source: string): ComputeEngine {
  const ce = new ComputeEngine();
  run(ce, source);
  return ce;
}

/** The evaluated bare call `member(args…)`, as a string. */
function call(ce: ComputeEngine, member: string, ...args: unknown[]): string {
  return ce
    .box([member, ...args] as any)
    .evaluate()
    .toString();
}

/** The evaluated QUALIFIED call `Protocol.member(args…)` — the shape the Epsil
 * parser produces, pinned by the Field matrix below. */
function qualified(
  ce: ComputeEngine,
  protocol: string,
  member: string,
  ...args: unknown[]
): string {
  return ce
    .box(['Apply', ['Field', protocol, { str: member }], ...args] as any)
    .evaluate()
    .toString();
}

/** The `ErrorCode` of an error value, or `undefined`. */
function errorCode(s: string): string | undefined {
  return /ErrorCode\("([^"]+)"/.exec(s)?.[1];
}

describe('P13: dispatcher installation', () => {
  test('a function member becomes callable by its bare name', () => {
    const ce = engineFor(COMPARABLE);
    expect(ce.lookupDefinition('compare')).toBeDefined();
    expect(ce.operatorInfo('compare')).toBeDefined();
  });

  test('a PROPERTY member installs no dispatcher (properties are phase 4)', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Named', { readonly: { label: 'string' } });
    expect(ce.lookupDefinition('label')).toBeUndefined();
  });

  test('the host route installs the dispatcher too', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', {
      functions: { compare: '(self: Self, other: Self) -> string' },
    });
    expect(ce.lookupDefinition('compare')).toBeDefined();
  });

  test('a name that is already a BUILTIN is left alone', () => {
    // `Length` keeps meaning the builtin; only the qualified form reaches the
    // protocol (Appendix A pipeline step 1 — the established meaning wins).
    const ce = new ComputeEngine();
    ce.declareProtocol('Sized', {
      functions: { Length: '(self: Self) -> integer' },
    });
    expect(call(ce, 'Length', ['List', 1, 2, 3])).toBe('3');
  });

  test('a refused protocol RE-DECLARATION keeps its dispatchers', () => {
    const ce = engineFor(COMPARABLE);
    expect(ce.lookupDefinition('compare')).toBeDefined();
    expect(
      String(
        executeEpsil(
          ce,
          `protocol Comparable {
  function ranked(self: Self, other: Self) -> string
}`
        ).value
      )
    ).toContain('protocol-redefinition');
    expect(ce.lookupDefinition('compare')).toBeDefined();
    expect(ce.lookupDefinition('ranked')).toBeUndefined();
  });

  test('the Epsil static pre-pass installs no dispatcher on the engine', () => {
    // The pre-pass runs in a surrogate frame that is popped afterwards — the
    // same isolation a pre-pass MINTED CONSTRUCTOR gets. That, plus the
    // protocol-registry rollback, is what makes the pre-pass a transaction.
    const ce = new ComputeEngine();
    const source = `${COMPARABLE}\nlet z = compare("a", "b")`;
    const [ast] = parseEpsil(source);
    expect(staticDiagnostics(ce, ast, source)).toEqual([]);
    expect(ce._protocolRegistry.Comparable).toBeUndefined();
    expect(ce.lookupDefinition('compare')).toBeUndefined();
  });

  test('the pre-pass never mutates a dispatcher the program installed', () => {
    const ce = engineFor(COMPARABLE);
    const source = `protocol Comparable {
  function ranked(self: Self, other: Self) -> string
}`;
    const [ast] = parseEpsil(source);
    staticDiagnostics(ce, ast, source);
    expect(ce.lookupDefinition('compare')).toBeDefined();
    expect(ce.lookupDefinition('ranked')).toBeUndefined();
    expect(Object.keys(ce._protocolRegistry.Comparable.members)).toEqual([
      'compare',
    ]);
  });
});

describe('P1: dynamic dispatch on the first argument', () => {
  const NUMBER_AND_INTEGER = `protocol Describable {
  function describe(self: Self) -> string
}
type number is Describable {
  function describe(self: Self) -> string { "number" }
}
type integer is Describable {
  function describe(self: Self) -> string { "integer" }
}`;

  test('the MOST SPECIFIC conformance wins', () => {
    const ce = engineFor(NUMBER_AND_INTEGER);
    expect(call(ce, 'describe', 3)).toBe('"integer"');
    expect(call(ce, 'describe', 3.5)).toBe('"number"');
  });

  test('the bare call dispatches through the Epsil parse route too', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        `${NUMBER_AND_INTEGER}\nlet a = describe(3)\nlet b = describe(3.5)`
      )
    ).toEqual([]);
    expect(ce.box('a').evaluate().toString()).toBe('"integer"');
    expect(ce.box('b').evaluate().toString()).toBe('"number"');
  });

  test('INHERITED dispatch: an implementation on `number` serves an `integer` value', () => {
    // The `integer` edge carries no implementation of its own — it is complete
    // by inheritance (phase 2). Selection considers impl-carrying edges only,
    // and inheritance falls out of subtyping.
    const ce = engineFor(`protocol Describable {
  function describe(self: Self) -> string
}
type number is Describable {
  function describe(self: Self) -> string { "number" }
}
type integer is Describable`);
    expect(call(ce, 'describe', 3)).toBe('"number"');
  });

  test('no implementation applies: a runtime error VALUE', () => {
    const ce = engineFor(`protocol Describable {
  function describe(self: Self) -> string
}
type string is Describable {
  function describe(self: Self) -> string { "string" }
}`);
    expect(errorCode(call(ce, 'describe', 3))).toBe(
      'protocol-implementation-missing'
    );
  });

  test('dispatch through a PENDING conformance is the same runtime error', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', {
      functions: { compare: '(self: Self, other: Self) -> string' },
    });
    ce.box([
      'DeclareConformance',
      { str: 'string' },
      ['List', 'Comparable'],
    ] as any).evaluate();
    expect(errorCode(call(ce, 'compare', { str: 'a' }, { str: 'b' }))).toBe(
      'protocol-implementation-missing'
    );
  });

  test('a SYMBOLIC receiver leaves the application symbolic', () => {
    const ce = engineFor(`protocol Describable {
  function describe(self: Self) -> string
}
type string is Describable {
  function describe(self: Self) -> string { "string" }
}`);
    expect(call(ce, 'describe', 'x')).toBe('describe(x)');
  });
});

describe('P29: ambiguity is decided per call site', () => {
  const TWO_PROTOCOLS = `protocol Comparable {
  function compare(self: Self, other: Self) -> string
}
protocol Comparator {
  function compare(self: Self, other: Self) -> string
}
type string is Comparable {
  function compare(self: Self, other: Self) -> string { "able" }
}
type string is Comparator {
  function compare(self: Self, other: Self) -> string { "ator" }
}`;

  test('two protocols sharing a member name: ONE dispatcher, ambiguous bare call', () => {
    const ce = engineFor(TWO_PROTOCOLS);
    const bare = call(ce, 'compare', { str: 'a' }, { str: 'b' });
    expect(errorCode(bare)).toBe('protocol-call-ambiguous');
    expect(bare).toContain('Comparable(string)');
    expect(bare).toContain('Comparator(string)');
  });

  test('…and the qualified call resolves it, either way', () => {
    const ce = engineFor(TWO_PROTOCOLS);
    expect(
      qualified(ce, 'Comparable', 'compare', { str: 'a' }, { str: 'b' })
    ).toBe('"able"');
    expect(
      qualified(ce, 'Comparator', 'compare', { str: 'a' }, { str: 'b' })
    ).toBe('"ator"');
  });

  test('an EMPTY collection ties two incomparable targets (P29)', () => {
    // `list<string>` and `list<integer>` are accepted at conformance time
    // (their only shared value is the empty collection, P29) and the tie is
    // resolved HERE, at dispatch.
    const ce = engineFor(`protocol Sizer {
  function sizeOf(self: Self) -> string
}
type list<string> is Sizer {
  function sizeOf(self: Self) -> string { "strings" }
}
type list<integer> is Sizer {
  function sizeOf(self: Self) -> string { "integers" }
}`);
    expect(errorCode(call(ce, 'sizeOf', ['List']))).toBe(
      'protocol-call-ambiguous'
    );
    // A non-empty list decides.
    expect(call(ce, 'sizeOf', ['List', { str: 'a' }])).toBe('"strings"');
    expect(call(ce, 'sizeOf', ['List', 1])).toBe('"integers"');
  });

  test('a value whose only shared elements are EMPTY lists ties too (CE-306)', () => {
    // `list<list<string>>` and `list<list<integer>>` share `[[]]` and
    // `[[], []]`, which hold no element that could select an implementation:
    // both conformances are accepted, and those values tie at dispatch.
    const ce = new ComputeEngine();
    const declared = executeEpsil(
      ce,
      `protocol Sizer {
  function sizeOf(self: Self) -> string
}
type list<list<string>> is Sizer {
  function sizeOf(self: Self) -> string { "strings" }
}
type list<list<integer>> is Sizer {
  function sizeOf(self: Self) -> string { "integers" }
}`
    );
    expect(declared.value.toString()).toBe('"Nothing"');
    expect(errorCode(call(ce, 'sizeOf', ['List', ['List']]))).toBe(
      'protocol-call-ambiguous'
    );
    expect(errorCode(call(ce, 'sizeOf', ['List', ['List'], ['List']]))).toBe(
      'protocol-call-ambiguous'
    );
    expect(call(ce, 'sizeOf', ['List', ['List', { str: 'a' }]])).toBe(
      '"strings"'
    );
    expect(call(ce, 'sizeOf', ['List', ['List'], ['List', 1]])).toBe(
      '"integers"'
    );
  });
});

describe('P1: the static half', () => {
  const STRING_ONLY = `${COMPARABLE}
type string is Comparable {
  function compare(self: Self, other: Self) -> string { "proto" }
}`;

  test('`Self` binds to the conformance target and argument 2 is checked against it', () => {
    // Appendix A's example: `compare("a", 3)` is an `incompatible-type` on
    // ARGUMENT 2 — not a join of `Self` across the arguments. `string`'s own
    // conformance is the target here (an exact match with ops[0]'s type), so
    // this case does not exercise the target/receiver distinction #362 fixed
    // — see the dedicated describe block below for that.
    const ce = engineFor(STRING_ONLY);
    const expr = ce.box(['compare', { str: 'a' }, 3] as any);
    expect(expr.toString()).toBe(
      'compare("a", Error(ErrorCode("incompatible-type", "string", "3"), 3))'
    );
    expect(expr.type.toString()).toBe('error');
  });

  test('a well-typed call carries the requirement RESULT at `Self` = ops[0]', () => {
    const ce = engineFor(STRING_ONLY);
    expect(
      ce.box(['compare', { str: 'a' }, { str: 'b' }] as any).type.toString()
    ).toBe('string');
  });

  test('an INDETERMINATE receiver checks nothing statically', () => {
    const ce = engineFor(STRING_ONLY);
    const expr = ce.box(['compare', 'x', 3] as any);
    expect(expr.toString()).toBe('compare(x, 3)');
    expect(expr.isValid).toBe(true);
  });

  test('arity is checked', () => {
    const ce = engineFor(STRING_ONLY);
    expect(ce.box(['compare', { str: 'a' }] as any).isValid).toBe(false);
  });

  test('a receiver that conforms to NOTHING is the STATIC missing diagnostic', () => {
    // Appendix A "Dispatching": "if the first argument's static type neither
    // conforms nor has any conforming subtype, the call is a static
    // diagnostic". Reported through the same convention the `Self` mismatch
    // uses — the offending argument (here the RECEIVER) carries the error.
    const ce = engineFor(STRING_ONLY);
    const expr = ce.box(['compare', 3, 4] as any);
    expect(errorCode(expr.toString())).toBe('protocol-implementation-missing');
    expect(expr.type.toString()).toBe('error');
  });

  test('a supertype receiver with a conforming SUBTYPE is NOT refuted', () => {
    // `number` does not conform, but `integer` — one of its subtypes — does,
    // so the call is left to the runtime.
    const ce = engineFor(`protocol Describable {
  function describe(self: Self) -> string
}
type integer is Describable {
  function describe(self: Self) -> string { "int" }
}`);
    ce.declare('n', 'number');
    const expr = ce.box(['describe', 'n'] as any);
    expect(expr.isValid).toBe(true);
    expect(expr.toString()).toBe('describe(n)');
  });

  test('an INAPPLICABLE protocol does not widen the result type', () => {
    // Two protocols share the member name; only one has a conformance the
    // receiver could satisfy, so the result is ITS result, not the join.
    const ce = engineFor(`protocol Alpha {
  function tag(self: Self) -> string
}
protocol Beta {
  function tag(self: Self) -> integer
}
type string is Alpha {
  function tag(self: Self) -> string { "s" }
}
type integer is Beta {
  function tag(self: Self) -> integer { 1 }
}`);
    expect(ce.box(['tag', { str: 'a' }] as any).type.toString()).toBe('string');
    expect(ce.box(['tag', 3] as any).type.toString()).toBe('integer');
  });

  test('…and an INAPPLICABLE protocol no longer suppresses the `Self` check', () => {
    // `Beta.pair`'s second parameter is not `Self`, so before applicability
    // filtering the two requirements "disagreed" on position 2 and the check
    // was skipped — even though only `Alpha` can apply to a `string`.
    const ce = engineFor(`protocol Alpha {
  function pair(self: Self, other: Self) -> string
}
protocol Beta {
  function pair(self: Self, other: integer) -> string
}
type string is Alpha {
  function pair(self: Self, other: Self) -> string { "s" }
}
type integer is Beta {
  function pair(self: Self, other: integer) -> string { "b" }
}`);
    expect(ce.box(['pair', { str: 'a' }, 3] as any).toString()).toBe(
      'pair("a", Error(ErrorCode("incompatible-type", "string", "3"), 3))'
    );
  });

  test('a member NO protocol has conformed to yet stays quiet', () => {
    // An entirely unconformed member refutes nothing: conformance is monotone
    // and arrives in a later batch (Appendix A's notebook posture). This is
    // what keeps `Quartile([…])` free of a static diagnostic in the P20 block.
    const ce = engineFor(COMPARABLE);
    const expr = ce.box(['compare', 3, 4] as any);
    expect(expr.isValid).toBe(true);
    expect(expr.toString()).toBe('compare(3, 4)');
  });

  test('a UNION receiver is decided dynamically, not refuted', () => {
    // Appendix A: "a union only some arms of which conform" → checked
    // dynamically. `isSubtype(string | integer, string)` is false for EVERY
    // candidate target, so a settled-type gate that admitted unions reported a
    // spurious `protocol-implementation-missing`.
    const ce = engineFor(STRING_ONLY);
    ce.declare('u', 'string|integer');
    const expr = ce.box(['compare', 'u', { str: 'b' }] as any);
    expect(expr.isValid).toBe(true);
    expect(expr.toString()).toBe('compare(u, "b")');
    // …and the DYNAMIC half stays symbolic too, rather than erroring.
    expect(expr.evaluate().toString()).toBe('compare(u, "b")');
  });

  test('…and dispatch resolves once the union receiver takes a value', () => {
    const ce = engineFor(STRING_ONLY);
    ce.declare('u', 'string|integer');
    ce.assign('u', ce.string('a'));
    expect(
      ce
        .box(['compare', 'u', { str: 'b' }] as any)
        .evaluate()
        .toString()
    ).toBe('"proto"');
  });

  test('a `Self`-returning requirement resolves the result at the call site', () => {
    const ce = engineFor(`protocol Copyable {
  function copy(self: Self) -> Self
}
type string is Copyable {
  function copy(self: Self) -> Self { self }
}`);
    expect(ce.box(['copy', { str: 'a' }] as any).type.toString()).toBe(
      'string'
    );
    expect(call(ce, 'copy', { str: 'a' })).toBe('"a"');
  });
});

describe('#362: `Self` binds to the conformance target, not the receiver', () => {
  // The issue's repro: `PartialOrder.compare` declared once, on `real` — every
  // real-conforming receiver should accept every real-conforming argument,
  // in either order.
  const REAL_PARTIAL_ORDER = () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('PartialOrder', {
      functions: { compare: '(self: Self, other: Self) -> integer' },
    });
    ce.declareProtocolImplementation('real', 'PartialOrder', {
      functions: { compare: (a: any, b: any) => Math.sign(a.re - b.re) },
    });
    return ce;
  };

  // [receiver, other, expected sign], mixing integer, rational and real —
  // every one of `real`'s subtypes — in both argument orders.
  const MIXED_ARGUMENT_ORDERS: [unknown, unknown, number][] = [
    [5, ['Rational', 1, 2], 1],
    [['Rational', 1, 2], 5, -1],
    [3, 2.5, 1],
    [2.5, 3, -1],
    [['Rational', 1, 2], ['Rational', 1, 2], 0],
  ];

  for (const [self, other, sign] of MIXED_ARGUMENT_ORDERS) {
    const label = `compare(${JSON.stringify(self)}, ${JSON.stringify(other)})`;

    test(`${label} canonicalizes with no incompatible-type error`, () => {
      const ce = REAL_PARTIAL_ORDER();
      const expr = ce.box(['compare', self, other] as any);
      expect(expr.isValid).toBe(true);
      expect(expr.toString()).not.toContain('incompatible-type');
    });

    test(`${label} evaluates to ${sign}`, () => {
      const ce = REAL_PARTIAL_ORDER();
      expect(
        ce
          .box(['compare', self, other] as any)
          .evaluate()
          .toString()
      ).toBe(String(sign));
    });
  }

  test('a NOMINAL type that does not conform is still rejected, regardless of position', () => {
    const ce = REAL_PARTIAL_ORDER();
    run(
      ce,
      `type Thing = tuple<n: integer>
let t = Thing(1)`
    );
    // The receiver is nominal and conforms to nothing: the static missing
    // diagnostic, exactly as before this fix — binding `Self` to the
    // conformance target never widens who is admitted as a RECEIVER, only
    // what the OTHER `Self` positions are checked against once one applies.
    const receiverIsThing = ce.box(['compare', 't', 3] as any);
    expect(errorCode(receiverIsThing.toString())).toBe(
      'protocol-implementation-missing'
    );
    // `Thing` in the second position is a decided argument that fails the
    // `real` check: `incompatible-type`, named at argument 2.
    const argIsThing = ce.box(['compare', 3, 't'] as any);
    expect(errorCode(argIsThing.toString())).toBe('incompatible-type');
  });

  test('the `-> Self` result binds to the conformance target too', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Clamped', {
      functions: { clampToSelf: '(self: Self, bound: Self) -> Self' },
    });
    ce.declareProtocolImplementation('real', 'Clamped', {
      functions: { clampToSelf: (a: any, b: any) => (a.re < b.re ? b : a) },
    });
    // The receiver is `integer`, but the result type is the CONFORMANCE
    // TARGET (`real`), not the receiver's own narrower type — the target is
    // a supertype of every value the implementation can actually return.
    expect(
      ce.box(['clampToSelf', 3, ['Rational', 1, 2]] as any).type.toString()
    ).toBe('real');
  });

  test('runtime dispatch (`dispatchMember`) binds `Self` to the target on its own', () => {
    // `.evaluate()` canonicalizes a raw expression first, so a
    // `{ canonical: false }` box does NOT bypass `checkMemberArguments`. A
    // receiver whose static type is a UNION is undecided for the static half
    // (`isDecidedReceiverType`), which leaves every position unchecked at
    // canonical time: the run-time check in `dispatchMember` is then the only
    // one that runs. Before the fix it bound `Self` to the receiver's runtime
    // type (`integer`) and rejected `2.5`.
    const ce = REAL_PARTIAL_ORDER();
    ce.declare('u', 'integer | string');
    ce.assign('u', 3);
    const expr = ce.box(['compare', 'u', 2.5] as any);
    expect(expr.isValid).toBe(true);
    expect(expr.evaluate().toString()).toBe('1');
    // …and the same check still refuses an argument outside the target.
    const bad = ce.box(['compare', 'u', { str: 'a' }] as any);
    expect(errorCode(bad.evaluate().toString())).toBe('incompatible-type');
  });

  test('a block-less inheriting edge does not narrow `Self` below the edge that serves the call', () => {
    // `type integer is PartialOrder` with no block is complete on the spot:
    // it inherits `real`'s implementation and is non-pending, but carries no
    // implementation of its own, so dispatch selects the `real` edge and
    // binds `Self` to `real`. The static check must read the same edge:
    // binding `Self` to the more specific but implementation-less `integer`
    // edge rejected `compare(5, 1/2)` statically while the run time accepted
    // it.
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        `protocol PartialOrder {
  function compare(self: Self, other: Self) -> integer
}
type real is PartialOrder {
  function compare(self: Self, other: Self) -> integer { 1 }
}
type integer is PartialOrder`
      )
    ).toEqual([]);
    // The `real` edge serves an integer receiver: no `protocol-implementation-
    // pending` diagnostic above, and `real`'s body answers.
    expect(
      ce
        .box(['compare', 5, 7] as any)
        .evaluate()
        .toString()
    ).toBe('1');
    for (const [self, other] of [
      [5, ['Rational', 1, 2]],
      [['Rational', 1, 2], 5],
      [5, 2.5],
    ]) {
      const expr = ce.box(['compare', self, other] as any);
      expect(expr.isValid).toBe(true);
      expect(expr.evaluate().toString()).toBe('1');
    }
    // An `integer` edge that carries its OWN implementation is the one
    // dispatch selects for an integer receiver, so `Self` narrows to it and
    // a rational second argument is refused, in both halves.
    expect(
      run(
        ce,
        `type integer is PartialOrder {
  function compare(self: Self, other: Self) -> integer { 2 }
}`
      )
    ).toEqual([]);
    const narrowed = ce.box(['compare', 5, ['Rational', 1, 2]] as any);
    expect(errorCode(narrowed.toString())).toBe('incompatible-type');
    expect(
      ce
        .box(['compare', 5, 7] as any)
        .evaluate()
        .toString()
    ).toBe('2');
    expect(
      ce
        .box(['compare', ['Rational', 1, 2], 5] as any)
        .evaluate()
        .toString()
    ).toBe('1');
  });

  test('a `-> Self` result reads the serving edge too, past a block-less inheriting edge', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        `protocol Clamped {
  function clampToSelf(self: Self, bound: Self) -> Self
}
type real is Clamped {
  function clampToSelf(self: Self, bound: Self) -> Self { self }
}
type integer is Clamped`
      )
    ).toEqual([]);
    // The `integer` edge applies but carries no implementation; the call is
    // served by `real`, so the result is `real`, not `integer`.
    expect(
      ce.box(['clampToSelf', 3, ['Rational', 1, 2]] as any).type.toString()
    ).toBe('real');
  });

  test('when only a PENDING edge applies, `Self` binds to its target (declared conformance)', () => {
    // `type real is PartialOrder` with no block and no supertype
    // implementation is pending: dispatch can select nothing, so the static
    // binding falls back to the declared edge. Its target is a known contract
    // — a string argument is refused at canonical time — while a fitting call
    // canonicalizes and fails at run time for the missing implementation.
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        `protocol PartialOrder {
  function compare(self: Self, other: Self) -> integer
}
type real is PartialOrder`
      )
    ).toEqual(['protocol-implementation-pending']);
    const refused = ce.box(['compare', 5, { str: 'a' }] as any);
    expect(errorCode(refused.toString())).toBe('incompatible-type');
    expect(refused.toString()).toContain('"real"');
    const fitting = ce.box(['compare', 5, ['Rational', 1, 2]] as any);
    expect(fitting.isValid).toBe(true);
    expect(errorCode(fitting.evaluate().toString())).toBe(
      'protocol-implementation-missing'
    );
  });
});

describe('Appendix A "Effects": the dispatcher carries the REQUIREMENT effect', () => {
  test('a single protocol contributes its own effect', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Logger', {
      functions: { log: '(self: Self) console -> nothing' },
    });
    // The parameter TYPE is erased to `any` (it depends on `Self`); the
    // parameter NAME survives, so a named call can be permuted into
    // declaration order (`sharedParameterName`, named-arguments design §5).
    expect(ce.symbol('log').type.toString()).toBe(
      '(self: any) console -> unknown'
    );
  });

  test('protocols sharing a name contribute the JOIN of their effects', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Logger', {
      functions: { emit: '(self: Self) console -> nothing' },
    });
    ce.declareProtocol('Tracer', {
      functions: { emit: '(self: Self) time -> nothing' },
    });
    // Both requirements name the position `self`, so the shared name survives
    // the merge; a position the protocols disagreed on would print as `any`.
    expect(ce.symbol('emit').type.toString()).toBe(
      '(self: any) console time -> unknown'
    );
  });

  test('protocols that DISAGREE on a parameter name leave it unnamed', () => {
    // One dispatcher serves every protocol declaring the name, so it can only
    // carry a parameter name the requirements agree on. Here they do not, and
    // the position stays positional-only.
    const ce = new ComputeEngine();
    ce.declareProtocol('Left', {
      functions: { pick: '(self: Self, a: number) -> number' },
    });
    ce.declareProtocol('Right', {
      functions: { pick: '(self: Self, b: number) -> number' },
    });
    expect(ce.symbol('pick').type.toString()).toBe(
      '(self: any, any) -> unknown'
    );
  });

  test('a pure requirement leaves the dispatcher pure', () => {
    const ce = engineFor(COMPARABLE);
    expect(ce.symbol('compare').type.toString()).toBe(
      '(self: any, other: any) -> unknown'
    );
  });
});

describe('Appendix A pipeline step 1: a user definition shadows the member', () => {
  const SHADOWED = `${COMPARABLE}
type string is Comparable {
  function compare(self: Self, other: Self) -> string { "proto" }
}
function compare(a, b) { "user" }`;

  test('the user function wins the BARE call', () => {
    const ce = engineFor(SHADOWED);
    expect(call(ce, 'compare', { str: 'a' }, { str: 'b' })).toBe('"user"');
  });

  test('…and the QUALIFIED call still reaches the protocol', () => {
    const ce = engineFor(SHADOWED);
    expect(
      qualified(ce, 'Comparable', 'compare', { str: 'a' }, { str: 'b' })
    ).toBe('"proto"');
  });

  test('the definition is accepted, not rejected as an opaque operator', () => {
    const ce = new ComputeEngine();
    expect(run(ce, SHADOWED)).toEqual([]);
  });

  test('a member name declared BEFORE the protocol is not taken over', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        `function compare(a, b) { "user" }\n${COMPARABLE}\ntype string is Comparable {
  function compare(self: Self, other: Self) -> string { "proto" }
}`
      )
    ).toEqual([]);
    expect(call(ce, 'compare', { str: 'a' }, { str: 'b' })).toBe('"user"');
    expect(
      qualified(ce, 'Comparable', 'compare', { str: 'a' }, { str: 'b' })
    ).toBe('"proto"');
  });

  test('an INNER-scope definition shadows the dispatcher, and only inside', () => {
    // A dispatcher lives in the GLOBAL scope, and `ce.assign` — which the
    // single-clause install delegates to — resolves through the whole scope
    // chain and mutates in place. Without the same-scope/inherited split a
    // `function compare(…)` inside a block replaced the global dispatcher
    // PERMANENTLY: the block's own call and every later top-level call both
    // saw the user function.
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        `${COMPARABLE}
type string is Comparable {
  function compare(self: Self, other: Self) -> string { "proto" }
}
let inner = do { function compare(a, b) { "user" }; compare("a", "b") }
let outer = compare("a", "b")`
      )
    ).toEqual([]);
    expect(ce.box('inner').evaluate().toString()).toBe('"user"');
    expect(ce.box('outer').evaluate().toString()).toBe('"proto"');
    // The GLOBAL binding is still the dispatcher, so a call made AFTER the
    // block reaches the protocol implementation.
    expect(call(ce, 'compare', { str: 'a' }, { str: 'b' })).toBe('"proto"');
  });
});

describe('P14: qualified calls through `Field`', () => {
  const ce = () =>
    engineFor(`${COMPARABLE}
type string is Comparable {
  function compare(self: Self, other: Self) -> string { "proto" }
}`);

  test('`Comparable.compare(x, y)` parses as a member call and canonicalizes to ProtocolMember(…)', () => {
    // The parse is the generic member-call node (`c.area(2)` parses the same
    // way); its canonical handler recognizes a receiver that names a
    // protocol, and the call of the member is the qualified member call, the
    // canonical form of `x.(Comparable.compare)(y)` too (CE-2932).
    const [ast] = parseEpsil('Comparable.compare(x, y)');
    expect(JSON.parse(JSON.stringify(operand(ast, 1)))).toMatchObject({
      fn: [
        'MemberCall',
        { sym: 'Comparable' },
        { str: 'compare' },
        { sym: 'x' },
        { sym: 'y' },
      ],
    });
    expect(ce().box(ast!).op1.toString()).toBe(
      'ProtocolMember("Comparable", "compare", x, y)'
    );
  });

  test('`Field` on a protocol symbol is a FUNCTION VALUE', () => {
    const v = ce()
      .box(['Field', 'Comparable', { str: 'compare' }] as any)
      .evaluate();
    expect(v.toString()).toBe(
      '("self", "other") => ProtocolMember("Comparable", "compare", "self", "other")'
    );
  });

  test('its static type is the requirement signature', () => {
    expect(
      ce()
        .box(['Field', 'Comparable', { str: 'compare' }] as any)
        .type.toString()
    ).toBe('(self: Self, other: Self) -> string');
  });

  test('an UNKNOWN member takes the existing `unknown-field` path', () => {
    const e = ce();
    expect(
      errorCode(
        e
          .box(['Field', 'Comparable', { str: 'nope' }] as any)
          .evaluate()
          .toString()
      )
    ).toBe('unknown-field');
    expect(
      e.box(['Field', 'Comparable', { str: 'nope' }] as any).type.toString()
    ).toBe('error');
  });

  test('a PROPERTY member is not callable yet (phase 4)', () => {
    const e = new ComputeEngine();
    e.declareProtocol('Named', { readonly: { label: 'string' } });
    expect(
      errorCode(
        e
          .box(['Field', 'Named', { str: 'label' }] as any)
          .evaluate()
          .toString()
      )
    ).toBe('unknown-field');
  });

  test('the qualified call evaluates through the Epsil parse route', () => {
    const e = new ComputeEngine();
    expect(
      run(
        e,
        `${COMPARABLE}
type string is Comparable {
  function compare(self: Self, other: Self) -> string { "proto" }
}
let q = Comparable.compare("a", "b")`
      )
    ).toEqual([]);
    expect(e.box('q').evaluate().toString()).toBe('"proto"');
  });

  test('a bare protocol symbol stays an ordinary undeclared symbol', () => {
    // `DeclareProtocol` declares NO value: the `Field` branch is keyed off the
    // registry, not off a binding.
    const e = ce();
    const bare = e.box('Comparable');
    expect(bare.symbol).toBe('Comparable');
    expect(bare.type.toString()).toBe('unknown');
    expect(bare.evaluate().symbol).toBe('Comparable');
  });

  test('a dispatcher call works inside a SHORTHAND lambda body', () => {
    // `Self` at an indeterminate receiver substitutes as an alias
    // `TypeReference` whose def is `unknown` — a wrapper that PRINTS like the
    // primitive but defeated every primitive-keyed acceptance gate: the
    // shorthand `negated(_) * 10` typed its dispatcher call as that
    // reference, `checkNumericArgs`' "primitive unknown → infer later" gate
    // missed it, and the multiplication rejected the operand with
    // `incompatible-type number/unknown` while the identical shape through a
    // plain declared function worked. `unwrapNaNSelf`
    // (engine-protocols.ts) reduces the top-level wrapper to the primitive.
    const e = new ComputeEngine();
    run(
      e,
      `protocol Negatable { function negated(self: Self) -> Self }
type number is Negatable { function negated(self) -> number { -self } }
const r = Map(negated(_) * 10, [1, 2, 3])`
    );
    expect(e.box('r').evaluate().toString()).toBe('[-10,-20,-30]');
    // An undecided receiver still DEFERS — symbolic, not an error.
    const e2 = new ComputeEngine();
    e2.declare('u', 'unknown');
    run(
      e2,
      `protocol Negatable { function negated(self: Self) -> Self }
type number is Negatable { function negated(self) -> number { -self } }
const s = negated(u) * 10`
    );
    expect(e2.box('s').evaluate().toString()).toBe('10negated(u)');
  });

  test('a qualified member works as a CALLBACK (`Map(P.m, xs)`)', () => {
    // `Map` holds its callback raw, and `canonicalFunctionLiteral`'s
    // shorthand path used to read the `Field(Comparable, "compare")`
    // expression as a lambda BODY — turning its free symbol into the
    // parameter, so every element was bound to the protocol-name slot and
    // mapped through `Field(element, "m")`, an absence marker per element.
    // The qualified member is a function VALUE (`isQualifiedProtocolMember`,
    // function-utils.ts): the callback stays intact and applies through
    // `Apply`, which evaluates the `Field` to the dispatching literal.
    const e = new ComputeEngine();
    run(
      e,
      `protocol Negatable { function negated(self: Self) -> Self }
type number is Negatable { function negated(self) -> number { -self } }
const r = Map(Negatable.negated, [1, 2, 3])`
    );
    expect(e.box('r').evaluate().toString()).toBe('[-1,-2,-3]');
    // A base symbol SHADOWED by a valued binding is not a protocol
    // reference: the callback is an ordinary (non-function) field read and
    // reports incompatible-type rather than silently dispatching.
    const shadowed = new ComputeEngine();
    run(
      shadowed,
      `protocol Negatable { function negated(self: Self) -> Self }
type number is Negatable { function negated(self) -> number { -self } }
const Negatable = 5
const r = Map(Negatable.negated, [1, 2])`
    );
    expect(shadowed.box('r').evaluate().toString()).toContain(
      'incompatible-type'
    );
  });

  test('a QUALIFIED call is validated statically too', () => {
    // `ProtocolMember` had no `canonical` handler, so a qualified call reached
    // the implementation with neither an arity nor a `Self`-position check.
    // The checks are the dispatcher's, restricted to the named protocol.
    const e = ce();
    const member = (...args: any[]) =>
      e.box([
        'ProtocolMember',
        { str: 'Comparable' },
        { str: 'compare' },
        ...args,
      ] as any);

    // Arity: a missing argument is padded with the `missing` marker…
    const short = member({ str: 'a' });
    expect(short.isValid).toBe(false);
    expect(short.toString()).toContain('Error("missing")');
    // …and a surplus one is `unexpected-argument`.
    const long = member({ str: 'a' }, { str: 'b' }, { str: 'c' });
    expect(long.isValid).toBe(false);
    expect(long.toString()).toContain('unexpected-argument');

    // `Self` binds to `string`'s own conformance (an exact match with
    // argument 1's type) and argument 2 is checked against it — the
    // qualified spelling of Appendix A's `compare("a", 3)`.
    const mismatch = member({ str: 'a' }, 3);
    expect(mismatch.toString()).toBe(
      'ProtocolMember("Comparable", "compare", "a", Error(ErrorCode("incompatible-type", "string", "3"), 3))'
    );
    expect(mismatch.type.toString()).toBe('error');

    // A well-typed qualified call is untouched and still dispatches.
    expect(member({ str: 'a' }, { str: 'b' }).evaluate().toString()).toBe(
      '"proto"'
    );
  });

  test('the `Field` function VALUE survives the canonical check', () => {
    // The wrapper literal's body is `ProtocolMember(P, m, self, other)` over
    // the PARAMETER symbols: their types are `unknown`, so the receiver is
    // undecided and nothing is checked.
    expect(
      ce()
        .box(['Field', 'Comparable', { str: 'compare' }] as any)
        .evaluate()
        .toString()
    ).toBe(
      '("self", "other") => ProtocolMember("Comparable", "compare", "self", "other")'
    );
  });

  test('`ProtocolMember` names an unknown protocol → an error value', () => {
    const e = ce();
    expect(
      errorCode(
        e
          .box([
            'ProtocolMember',
            { str: 'Nope' },
            { str: 'compare' },
            1,
          ] as any)
          .evaluate()
          .toString()
      )
    ).toBe('protocol-unknown');
  });

  test('a pre-boxed protocol symbol in an unboxed `Field`: both spellings agree', () => {
    // `outer` is the symbol `Comparable` boxed at the top level, where it
    // names the protocol and has no value. An inner scope declares a
    // constant `Comparable` that holds a dictionary. `outer`, bound again in
    // that scope (`ce.rebind()`), reads the inner binding, so the call
    // reaches the inner `compare`. The raw `Field` that holds it and the
    // pre-boxed `Field` give the same call.
    const e = ce();
    const named = (n: string, v: unknown) => ['NamedArgument', { str: n }, v];
    const outer = e.symbol('Comparable');
    e.pushScope();
    try {
      e.declare('Comparable', {
        isConstant: true,
        value: [
          'Dictionary',
          ['Tuple', "'compare'", ['Function', { str: 'inner' }, 'x', 'y']],
        ],
      } as any);
      const inner = e.rebind(outer);
      const both = (args: unknown[]) => {
        const mixed = e.box([
          'Apply',
          ['Field', inner, { str: 'compare' }],
          ...args,
        ] as any);
        const boxed = e.box([
          'Apply',
          e.function('Field', [inner, e.string('compare')]),
          ...args,
        ] as any);
        expect(mixed.toString()).toBe(boxed.toString());
        const value = mixed.evaluate().toString();
        expect(boxed.evaluate().toString()).toBe(value);
        return value;
      };
      expect(both([{ str: 'a' }, { str: 'b' }])).toBe('"inner"');
      expect(both([named('y', { str: 'b' }), named('x', { str: 'a' })])).toBe(
        '"inner"'
      );
      expect(
        errorCode(
          both([named('other', { str: 'b' }), named('self', { str: 'a' })])
        )
      ).toBe('argument-name-unknown');
    } finally {
      e.popScope();
    }
    // Without the inner declaration, the same symbol names the protocol.
    const top = e.box([
      'Apply',
      ['Field', outer, { str: 'compare' }],
      named('other', { str: 'b' }),
      named('self', { str: 'a' }),
    ] as any);
    expect(top.evaluate().toString()).toBe('"proto"');
  });

  test('a pre-boxed symbol bound to a constant is not read as the protocol', () => {
    // `outer` is bound to a CONSTANT `Comparable` that holds a dictionary,
    // and an inner scope declares `Comparable` again with no value. A
    // symbol bound to a constant reads that binding when it is evaluated,
    // so the call runs the field of the dictionary, `g`. The names of a
    // named call are not matched against the protocol requirement: `g`
    // gives no names, so they are unavailable.
    const e = ce();
    const named = (n: string, v: unknown) => ['NamedArgument', { str: n }, v];
    e.declare('g', {
      type: 'function',
      value: ['Function', ['Tuple', { str: 'g' }, 'p', 'q'], 'p', 'q'],
    } as any);
    e.pushScope();
    try {
      e.declare('Comparable', {
        isConstant: true,
        value: ['Dictionary', ['Tuple', "'compare'", 'g']],
      } as any);
      const outer = e.symbol('Comparable');
      e.pushScope();
      try {
        e.declare('Comparable', 'unknown');
        const callee = ['Field', outer, { str: 'compare' }];
        expect(
          e
            .box(['Apply', callee, { str: 'a' }, { str: 'b' }] as any)
            .evaluate()
            .toString()
        ).toBe('("g", "a", "b")');
        const viaNames = e.box([
          'Apply',
          callee,
          named('other', { str: 'b' }),
          named('self', { str: 'a' }),
        ] as any);
        expect(errorCode(viaNames.evaluate().toString())).toBe(
          'argument-names-unavailable'
        );
      } finally {
        e.popScope();
      }
    } finally {
      e.popScope();
    }
  });
});

describe('host implementations dispatch too', () => {
  test('a JS callback is invoked with the boxed operands and its result boxed', () => {
    const ce = new ComputeEngine();
    const seen: string[] = [];
    ce.declareProtocol('Hashable', {
      functions: { hash: '(self: Self) -> string' },
    });
    ce.declareProtocolImplementation('string', 'Hashable', {
      functions: {
        hash: (self) => {
          seen.push(self.toString());
          return `H:${(self as { string?: string }).string}`;
        },
      },
    });
    const r = ce.box(['hash', { str: 'abc' }] as any).evaluate();
    expect(r.toString()).toBe('"H:abc"');
    expect(r.type.toString()).toBe('string');
    expect(seen).toEqual(['"abc"']);
  });

  test('…and through the qualified form', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Hashable', {
      functions: { hash: '(self: Self) -> string' },
    });
    ce.declareProtocolImplementation('string', 'Hashable', {
      functions: { hash: () => 'H' },
    });
    expect(qualified(ce, 'Hashable', 'hash', { str: 'q' })).toBe('"H"');
  });
});

describe('P20: a protocol call raises no `unknown-function` warning', () => {
  const PROGRAM = `${COMPARABLE}
type string is Comparable {
  function compare(self: Self, other: Self) -> string { "proto" }
}`;

  test('the bare form', () => {
    const ce = new ComputeEngine();
    expect(run(ce, `${PROGRAM}\nlet z = compare("a", "b")`)).toEqual([]);
  });

  test('the qualified form', () => {
    const ce = new ComputeEngine();
    expect(run(ce, `${PROGRAM}\nlet z = Comparable.compare("a", "b")`)).toEqual(
      []
    );
  });

  test('the dispatcher SILENCES a did-you-mean the same name would draw', () => {
    // `Quartile` is a near-miss of the built-in `Quartiles` and normally
    // draws an `unknown-function` warning. Declaring a protocol member of
    // that name makes it a real definition, so `ce.operatorInfo()` finds it
    // and the advisory pass needs no change of its own (P20).
    expect(run(new ComputeEngine(), 'Quartile([1, 2, 3, 4, 5])')).toEqual([
      'unknown-function',
    ]);
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        `protocol Quartiled {
  function Quartile(self: Self) -> integer
}
Quartile([1, 2, 3, 4, 5])`
      )
    ).toEqual([]);
  });
});

describe('compilation', () => {
  // A protocol with NO conformance at all has nothing to dispatch to: the
  // compiler still declines (fail closed, D6) — deliberately re-pinned.
  test('a qualified dispatch with no conformance declines', () => {
    const ce = engineFor(COMPARABLE);
    const result = compile(
      ce.box([
        'ProtocolMember',
        { str: 'Comparable' },
        { str: 'compare' },
        'x',
        'y',
      ] as any)
    );
    expect(result.success).toBe(false);
    expect(result.code).toBe('');
    expect(result.unsupported).toContain('ProtocolMember');
  });
});

describe('P16: dispatcher lifecycle events', () => {
  const advanced = (ce: ComputeEngine, f: () => void) => {
    const a0 = ce._anyVersion;
    const s0 = ce._semanticVersion;
    const w0 = ce._worldVersion;
    f();
    return {
      any: ce._anyVersion > a0,
      semantic: ce._semanticVersion > s0,
      world: ce._worldVersion > w0,
    };
  };

  test('installing a dispatcher advances all three axes', () => {
    const ce = new ComputeEngine();
    expect(
      advanced(ce, () =>
        ce.declareProtocol('Comparable', {
          functions: { compare: '(self: Self, other: Self) -> string' },
        })
      )
    ).toEqual({ any: true, semantic: true, world: true });
  });

  test('a refused protocol re-declaration advances none of them', () => {
    const ce = engineFor(COMPARABLE);
    expect(
      advanced(ce, () =>
        run(
          ce,
          `protocol Comparable {
  function ranked(self: Self, other: Self) -> string
}`
        )
      )
    ).toEqual({ any: false, semantic: false, world: false });
  });
});

describe('P1: the SELECTED requirement’s arity is enforced at dispatch', () => {
  // `checkMemberArguments` can only check arity when every CANDIDATE agrees on
  // one — with two protocols sharing a member name at different arities, and a
  // receiver whose static type does not decide which applies, it lets the call
  // through to run time. Dispatch then names one requirement, so its arity is
  // exact; without the check a short call came back a PARTIAL APPLICATION and a
  // long one hit `apply`'s generic "Too many arguments".
  const TWO_ARITIES = `protocol Pairwise {
  function tally(self: Self, other: Self) -> string
}
protocol Triple {
  function tally(self: Self, x: Self, y: Self) -> string
}
type string is Pairwise {
  function tally(self: Self, other: Self) -> string { "pair" }
}
type integer is Triple {
  function tally(self: Self, x: Self, y: Self) -> string { "triple" }
}
let u: any = "a"`;

  /** The value of the last statement of an Epsil program, as a string. */
  const value = (ce: ComputeEngine, source: string): string =>
    String(executeEpsil(ce, source).value);

  test('an UNDECIDED receiver still dispatches at the right arity', () => {
    const ce = engineFor(TWO_ARITIES);
    expect(value(ce, 'tally(u, "b")')).toBe('"pair"');
  });

  test('too FEW arguments is an error, not a partial application', () => {
    const ce = engineFor(TWO_ARITIES);
    const result = value(ce, 'tally(u)');
    expect(errorCode(result)).toBe('protocol-signature-mismatch');
    expect(result).toContain('takes 2 arguments; it was called with 1');
  });

  test('too MANY arguments names the protocol requirement', () => {
    const ce = engineFor(TWO_ARITIES);
    const result = value(ce, 'tally(u, "b", "c")');
    expect(errorCode(result)).toBe('protocol-signature-mismatch');
    expect(result).toContain('`Pairwise.tally`');
  });
});

describe('P1: an ORDINARY parameter is checked too, not only `Self`', () => {
  // The static half used to check the positions spelled `Self` and nothing
  // else, so `(self: Self, count: integer)` accepted a string `count` — and the
  // implementation (a trusted host callback, in particular) was called with it.
  const COUNTER = `protocol Counter {
  function step(self: Self, count: integer) -> string
}
type string is Counter {
  function step(self: Self, count: integer) -> string { self }
}`;

  test('the BARE call names the offending argument', () => {
    const ce = engineFor(COUNTER);
    const expr = ce.box(['step', { str: 'a' }, { str: 'b' }] as any);
    expect(expr.toString()).toBe(
      'step("a", Error(ErrorCode("incompatible-type", "integer", "string"), "b"))'
    );
    expect(expr.type.toString()).toBe('error');
    // …and a well-typed one is untouched.
    expect(call(ce, 'step', { str: 'a' }, 2)).toBe('"a"');
  });

  test('the QUALIFIED call checks it the same way', () => {
    const ce = engineFor(COUNTER);
    expect(
      ce
        .box([
          'ProtocolMember',
          { str: 'Counter' },
          { str: 'step' },
          { str: 'a' },
          { str: 'b' },
        ] as any)
        .toString()
    ).toBe(
      'ProtocolMember("Counter", "step", "a", Error(ErrorCode("incompatible-type", "integer", "string"), "b"))'
    );
  });

  test('a position the CANDIDATES disagree on is checked against their JOIN', () => {
    // Two protocols share the member name and both could apply to a `string`
    // receiver, so a value fitting EITHER declaration must be admitted — the
    // same widening the result type uses.
    const ce = engineFor(`protocol Alpha {
  function tag(self: Self, k: integer) -> string
}
protocol Beta {
  function tag(self: Self, k: string) -> string
}
type string is Alpha {
  function tag(self: Self, k: integer) -> string { "a" }
}
type string is Beta {
  function tag(self: Self, k: string) -> string { "b" }
}`);
    expect(ce.box(['tag', { str: 'x' }, 1] as any).isValid).toBe(true);
    expect(ce.box(['tag', { str: 'x' }, { str: 'k' }] as any).isValid).toBe(
      true
    );
    // …and something in NEITHER declaration is still refused.
    expect(
      errorCode(ce.box(['tag', { str: 'x' }, true] as any).toString())
    ).toBe('incompatible-type');
  });

  test('a RUNTIME-resolved receiver checks the arguments before invoking', () => {
    // The receiver is undecided at canonicalization, so the static half checked
    // nothing: the SELECTED requirement is the only contract left, and a host
    // implementation must not be handed an argument outside it.
    const ce = new ComputeEngine();
    const invoked: unknown[][] = [];
    ce.declareProtocol('Counter', {
      functions: { step: '(self: Self, count: integer) -> string' },
    });
    ce.declareProtocolImplementation('string', 'Counter', {
      functions: {
        step: (...args: unknown[]) => {
          invoked.push(args);
          return 'called';
        },
      },
    });
    ce.declare('u', 'string|integer');
    ce.assign('u', ce.string('a'));

    const bad = ce.box(['step', 'u', { str: 'b' }] as any);
    expect(bad.toString()).toBe('step(u, "b")'); // nothing static to say
    expect(errorCode(bad.evaluate().toString())).toBe('incompatible-type');
    expect(invoked).toHaveLength(0);

    // …and the well-typed call still reaches the host handler.
    expect(
      ce
        .box(['step', 'u', 2] as any)
        .evaluate()
        .toString()
    ).toBe('"called"');
    expect(invoked).toHaveLength(1);
  });
});

describe('P1: an argument of type `unknown` is checked when the call is evaluated', () => {
  // A parameter with no type of the enclosing function has the type
  // `unknown`. The static half accepts it at every parameter type of the
  // member, as a function call does, and the dispatch checks the value.
  const MOVABLE = `protocol Movable {
  function move(self: Self, v: tuple<real, real>) -> Self
  function along(self: Self, path: set<real>) -> Self
  function styled(self: Self, style: dictionary<real>) -> Self
  function eased(self: Self, ease: (real) -> real) -> Self
  function through(self: Self, steps: list<real>) -> Self
}
type U = tuple<kind: string, n: real> is Movable {
  function move(self: U, v: tuple<real, real>) -> U { U(self.kind, self.n + v[1]) }
  function along(self: U, path: set<real>) -> U { U(self.kind, self.n + 1) }
  function styled(self: U, style: dictionary<real>) -> U { U(self.kind, self.n + 1) }
  function eased(self: U, ease: (real) -> real) -> U { U(self.kind, self.n + ease(0)) }
  function through(self: U, steps: list<real>) -> U { U(self.kind, self.n + steps[1]) }
}`;

  /** The error diagnostics and the value of the last statement of `source`,
   * run after the protocol and the type. */
  function outcome(source: string): { errors: string[]; value: string } {
    const ce = engineFor(MOVABLE);
    const result = executeEpsil(ce, source);
    return {
      errors: result.diagnostics
        .filter((d) => d.severity === 'error')
        .map((d) => String(d.message)),
      value: result.value.toString(),
    };
  }

  test.each([
    ['the member call', 'function f(c) { U("a", 1).move(c) }\nf((1, 2))'],
    ['the bare call', 'function f(c) { move(U("a", 1), c) }\nf((1, 2))'],
    [
      'the qualified call',
      'function f(c) { Movable.move(U("a", 1), c) }\nf((1, 2))',
    ],
    ['a function literal', 'let f = (c) => U("a", 1).move(c)\nf((1, 2))'],
    [
      'a parameter declared `any`',
      'function f(c: any) { U("a", 1).move(c) }\nf((1, 2))',
    ],
    [
      'a typed receiver',
      'function f(s: U, c) { s.move(c) }\nf(U("a", 1), (1, 2))',
    ],
    ['a set parameter', 'function f(c) { U("a", 1).along(c) }\nf(Set(1, 2))'],
    [
      'a dictionary parameter',
      'function f(c) { U("a", 1).styled(c) }\nf({a -> 1})',
    ],
    [
      'a function parameter',
      'function f(c) { U("a", 1).eased(c) }\nf((t: real) => t + 1)',
    ],
    // A parameter with no type maps the function over a list argument, so
    // the list is passed whole only through a parameter declared `any`.
    [
      'a list parameter, from a parameter declared `any`',
      'function f(c: any) { U("a", 1).through(c) }\nf([1, 2])',
    ],
  ])('%s accepts an argument with no type', (_, source) => {
    expect(outcome(source)).toEqual({ errors: [], value: 'U("a", 2)' });
  });

  test('a value outside the parameter type is an error of the call', () => {
    const { errors, value } = outcome(
      'function f(c) { U("a", 1).move(c) }\nf("zz")'
    );
    expect(errors).toEqual([]);
    expect(value).toBe(
      'Error(ErrorCode("incompatible-type", "tuple<real, real>", "string"), "zz")'
    );
  });

  test('a member call stays by name for a symbol with no value, as a function call does', () => {
    // A symbol with no declared type does not fit `tuple<real, real>`, so
    // both calls stay, by name, until `q` has a value (CE-2119).
    const viaFunction = outcome(
      'function plain(u: U, v: tuple<real, real>) -> U { U(u.kind, u.n + v[1]) }\nplain(U("a", 1), q)'
    );
    expect(viaFunction).toEqual({
      errors: [],
      value: 'plain(U("a", 1), q)',
    });
    expect(outcome('U("a", 1).move(q)')).toEqual({
      errors: [],
      value: 'move(U("a", 1), q)',
    });
  });

  test('a member call that stays for a symbol with no value checks the value when it is evaluated again', () => {
    for (const source of [
      'U("a", 1).move(q)',
      'move(U("a", 1), q)',
      'Movable.move(U("a", 1), q)',
    ]) {
      const ce = engineFor(MOVABLE);
      const held = executeEpsil(ce, source).value;
      ce.declare('q', 'tuple');
      ce.assign('q', ce.expr(['Tuple', 2, 3]));
      expect(held.evaluate().toString()).toBe('U("a", 3)');
      ce.assign('q', ce.expr(['Tuple', { str: 'a' }, { str: 'b' }]));
      expect(errorCode(held.evaluate().toString())).toBe('incompatible-type');
    }
  });

  test('an argument with a known type is still refused when the call is boxed', () => {
    const ce = engineFor(MOVABLE);
    const expr = ce.box(['move', ['U', { str: 'a' }, 1], { str: 'zz' }] as any);
    expect(expr.type.toString()).toBe('error');
    expect(errorCode(expr.toString())).toBe('incompatible-type');
  });
});
