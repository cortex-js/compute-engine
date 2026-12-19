import { typeToString } from '../../../../src/common/type/serialize';
import { ComputeEngine } from '../../../../src/compute-engine';
import { deriveApplicationType } from '../../../../src/compute-engine/boxed-expression/derive-application-type';
import { describeType } from '../../../../src/compute-engine/boxed-expression/operand-descriptor';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

//
// The `is` slot of a `where` clause (`docs/TYPE-SYSTEM.md`), whose surface is
// `docs/TYPE_SYSTEM_ROADMAP.md` Appendix A, "Protocol Constraints".
//
// `where T is Comparable` DECLARES freely (conformance is monotone — the
// protocol and its conformances may arrive in a later cell) and is checked
// where a §5 bound is checked: after S1–S3 have solved every variable, the
// solved binding is substituted and the conformance registry is consulted.
// A failure is `protocol-constraint-unsatisfied` at the CALL SITE.
//
// The type layer has no registry of its own, so the conformance oracle
// reaches it through the `TypeResolver` seam (`conformsTo`). A route with no
// oracle — a bare `parseType()` — keeps refusing the slot rather than
// silently dropping the constraint.
//

const COMPARABLE = `protocol Comparable {
  function compare(self: Self, other: Self) -> string
}`;

/** Run an Epsil program, returning its diagnostic codes. */
function run(ce: ComputeEngine, source: string): string[] {
  return executeEpsil(ce, source).diagnostics.map((d) =>
    Array.isArray(d.message) ? String(d.message[0]) : String(d.message)
  );
}

/** The value of the last statement of an Epsil program, as a string. */
function value(ce: ComputeEngine, source: string): string {
  return String(executeEpsil(ce, source).value);
}

/** The `ErrorCode` of an error value, or `undefined`. */
function errorCode(s: string): string | undefined {
  return /ErrorCode\("([^"]+)"/.exec(s)?.[1];
}

/** `type <target> is P₁ & P₂ …`, box route. */
function conform(ce: ComputeEngine, target: string, protocols: string[]): void {
  ce.box([
    'Program',
    ['DeclareConformance', { str: target }, ['List', ...protocols]] as any,
  ]).evaluate();
}

describe('P19: the `is` slot declares', () => {
  test('a bare `is` clause parses and round-trips through the engine', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Hashable', {});
    expect(ce.type('(T) -> T where T is Hashable').toString()).toBe(
      '(T) -> T where T is Hashable'
    );
  });

  test('an UNDECLARED protocol still declares (open world)', () => {
    // Conformance — and the protocol itself — may arrive in a later batch, so
    // the DECLARATION never refuses a name it has not seen.
    expect(ce.type('(T) -> T where T is NotYetDeclared').toString()).toBe(
      '(T) -> T where T is NotYetDeclared'
    );
  });

  test('the bound and the conformance list attach to the VARIABLE', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Hashable', {});
    expect(ce.type('(T) -> T where T: collection is Hashable').toString()).toBe(
      '(T) -> T where T: collection is Hashable'
    );
  });
});

describe('P19: the constraint is checked at the call site', () => {
  /** An engine with `Comparable` implemented for `string` and a generic
   * `sortOf` constrained by it. */
  function engine(): ComputeEngine {
    const ce = new ComputeEngine();
    run(
      ce,
      `${COMPARABLE}
type string is Comparable {
  function compare(self: Self, other: Self) -> string { "=" }
}
function sortOf(xs: list<T>) -> list<T> where T is Comparable { xs }`
    );
    return ce;
  }

  test('a CONFORMING solved type passes', () => {
    const ce = engine();
    expect(run(ce, 'sortOf(["b", "a"])')).toEqual([]);
    expect(value(ce, 'sortOf(["b", "a"])')).toBe('["b","a"]');
  });

  test('a NON-conforming one is `protocol-constraint-unsatisfied`', () => {
    const ce = engine();
    const result = value(ce, 'sortOf([1, 2])');
    expect(errorCode(result)).toBe('protocol-constraint-unsatisfied');
    // The message names both the protocol and the type the variable solved to.
    expect(result).toContain('Comparable');
    expect(result).toContain('integer');
  });

  test('conformance registered for a SUPERTYPE answers for its subtypes', () => {
    const ce = new ComputeEngine();
    run(
      ce,
      `${COMPARABLE}
type number is Comparable {
  function compare(self: Self, other: Self) -> string { "=" }
}
function sortOf(xs: list<T>) -> list<T> where T is Comparable { xs }`
    );
    expect(errorCode(value(ce, 'sortOf([1, 2])'))).toBeUndefined();
  });

  test('a constraint added LATER makes the same call succeed', () => {
    // Conformance is monotone: a call rejected in one batch must be accepted
    // in the next once the conforming type is declared.
    const ce = engine();
    expect(errorCode(value(ce, 'sortOf([true, false])'))).toBe(
      'protocol-constraint-unsatisfied'
    );
    conform(ce, 'boolean', ['Comparable']);
    expect(errorCode(value(ce, 'sortOf([true, false])'))).toBeUndefined();
  });
});

describe('P19: `&` is a conjunction of protocols', () => {
  function engine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declareProtocol('Hashable', {});
    ce.declareProtocol('Countable', {});
    conform(ce, 'string', ['Hashable']);
    ce.declare('bothOf', {
      signature: '(T) -> T where T is Hashable & Countable',
    });
    return ce;
  }

  test('ONE of two protocols is not enough', () => {
    const ce = engine();
    const r = ce.box(['bothOf', { str: 'a' }]).toString();
    expect(r).toContain('protocol-constraint-unsatisfied');
    // The FIRST unmet protocol is the one named — `Hashable` is satisfied.
    expect(r).toContain('Countable');
  });

  test('both conformances admit the call', () => {
    const ce = engine();
    conform(ce, 'string', ['Countable']);
    expect(ce.box(['bothOf', { str: 'a' }]).isValid).toBe(true);
  });
});

describe('P19: an UNDECIDABLE solution passes (open world, P35)', () => {
  function engine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declareProtocol('Hashable', {});
    conform(ce, 'string', ['Hashable']);
    ce.declare('idOf', { signature: '(T) -> T where T is Hashable' });
    return ce;
  }

  test('a top-typed operand is admitted', () => {
    const ce = engine();
    ce.declare('opaque', { type: 'unknown' });
    expect(ce.box(['idOf', 'opaque']).isValid).toBe(true);
  });

  test('a UNION solution is admitted — some arm may conform', () => {
    const ce = engine();
    ce.declare('mixed', { type: 'string | integer' });
    expect(ce.box(['idOf', 'mixed']).isValid).toBe(true);
  });

  test('…while a settled non-conforming one is refuted', () => {
    const ce = engine();
    ce.declare('n', { type: 'integer' });
    expect(ce.box(['idOf', 'n']).toString()).toContain(
      'protocol-constraint-unsatisfied'
    );
  });

  test('an unknown protocol can never be satisfied by a settled type', () => {
    ce.declare('mystery', { signature: '(T) -> T where T is NotDeclared' });
    expect(ce.box(['mystery', { str: 'a' }]).toString()).toContain(
      'protocol-constraint-unsatisfied'
    );
  });
});

describe('a solution with a conforming SUBTYPE passes (CE-3142)', () => {
  // The type of an unannotated `let` is widened (`let x = 7` is a `number`).
  // The constraint then admits the call, and the dispatch on the values
  // decides, as `g(x)` does at a parameter declared `integer`.
  const ORDERED = `protocol Ordered { function compare(self: Self, other: Self) -> integer }
type integer is Ordered { function compare(self, other: integer) -> integer { self - other } }
function smaller(a: T, b: T) -> T where T is Ordered { a if compare(a, b) < 0 else b }
`;
  const LISTS = `type list<T> is Ordered where T is Ordered {
  function compare(self, other: Self) -> integer { compare(self[1], other[1]) }
}
`;
  const ordered = (source: string) =>
    value(new ComputeEngine(), ORDERED + source);

  test('the witness, as written', () => {
    expect(
      value(
        new ComputeEngine(),
        `protocol Ordered { function compare(self: Self, other: Self) -> integer }
type integer is Ordered { function compare(self, other: integer) -> integer { self - other } }
function smaller(a: T, b: T) -> T where T is Ordered { a if compare(a, b) < 0 else b }
let xs = [7, 12] % 5
smaller(xs[1], xs[2])`
      )
    ).toBe('2');
  });

  test.each([
    ['let x = 7\nsmaller(x, 3)', '3'],
    ['let xs = [7, 12]\nsmaller(xs[1], xs[2])', '7'],
    ['const xs = [7, 12] % 5\nsmaller(xs[1], xs[2])', '2'],
    ['let xs: list<integer> = [7, 12] % 5\nsmaller(xs[1], xs[2])', '2'],
    ['let x = 7\nx = 2\nsmaller(x, 3)', '2'],
    // `abs(x)` is a `real<0..>`, which `integer` is not a subtype of.
    ['let x = -7\nsmaller(abs(x), 3)', '3'],
    ['let x: real<0..> = 7\ncompare(x, 3)', '4'],
    ['let xs = [7, 12]\nmap(v => smaller(v, 8), xs)', '[7,8]'],
  ])('%s', (source, expected) => {
    expect(ordered(source)).toBe(expected);
  });

  test('a value with no implementation is an error of the dispatch', () => {
    for (const source of [
      'let x = 7.5\nsmaller(x, 3)',
      'let x = 7\nx = 7.5\nsmaller(x, 3)',
    ])
      expect(errorCode(ordered(source))).toBe(
        'protocol-implementation-missing'
      );
  });

  test('a type with no conforming subtype is still refused', () => {
    for (const source of [
      'let s = "a"\nsmaller(s, "b")',
      'smaller(True, False)',
      'let s = ["a"]\nsmaller(s[1], s[1])',
    ])
      expect(errorCode(ordered(source))).toBe(
        'protocol-constraint-unsatisfied'
      );
  });

  test('every protocol of the slot needs a conforming subtype', () => {
    const r = ordered(
      'protocol Q { }\nfunction h(y: T) -> T where T is Ordered & Q { y }\nlet x = 7\nh(x)'
    );
    expect(errorCode(r)).toBe('protocol-constraint-unsatisfied');
    expect(r).toContain('`Q`');
  });

  test('a conditional conformance is read the same way', () => {
    const lists = (source: string) => ordered(LISTS + source);
    expect(lists('let xs = [7, 12]\nlet ys = [3, 4]\nsmaller(xs, ys)')).toBe(
      '[3,4]'
    );
    // The static check of a bare call of the member asks the same question.
    expect(lists('let xs = [7, 12]\nlet ys = [3, 4]\ncompare(xs, ys)')).toBe(
      '4'
    );
    expect(errorCode(lists('let xs = ["a"]\nsmaller(xs, xs)'))).toBe(
      'protocol-constraint-unsatisfied'
    );
    expect(errorCode(lists('let xs = [7.5]\nsmaller(xs, xs)'))).toBe(
      'protocol-implementation-missing'
    );
  });

  test('a declared bound of a conditional conformance is read the same way', () => {
    expect(
      value(
        new ComputeEngine(),
        `protocol Sized { function size(self: Self) -> integer }
type list<T> is Sized where T: integer { function size(self) -> integer { length(self) } }
function k(a: T) -> integer where T is Sized { size(a) }
let xs = [1, 2]
k(xs)`
      )
    ).toBe('2');
  });

  test('an argument at an invariant position has no conforming subtype', () => {
    const ce = new ComputeEngine();
    run(
      ce,
      `${ORDERED}type array<T> is Ordered where T is Ordered {
  function compare(self, other: Self) -> integer { compare(self[1], other[1]) }
}
${LISTS}`
    );
    const mayConform = (t: string) =>
      ce._typeResolver.mayConform!(ce.type(t).type, 'Ordered');
    expect(mayConform('array<integer>')).toBe(true);
    expect(mayConform('array<number>')).toBe(false);
    expect(mayConform('list<number>')).toBe(true);
    expect(mayConform('list<list<number>>')).toBe(true);
    expect(mayConform('list<string>')).toBe(false);
    // A wider collection family holds the lists that conform.
    expect(mayConform('collection<number>')).toBe(true);
    expect(mayConform('collection<string>')).toBe(false);
    // A range holds the integers that are in it.
    expect(mayConform('real<0..>')).toBe(true);
    expect(mayConform('list<real<0..>>')).toBe(true);
    // An alias is read as its definition.
    ce.declareType('atLeastZero', 'real<0..>', { alias: true });
    ce.declareType('manyNumbers', 'collection<number>', { alias: true });
    expect(mayConform('atLeastZero')).toBe(true);
    expect(mayConform('manyNumbers')).toBe(true);
    // `conformsTo` keeps its answer: a `number` does not conform.
    expect(ce.conformsTo('number', 'Ordered')).toBe(false);
    expect(ce.conformsTo('list<number>', 'Ordered')).toBe(false);
  });

  test('an overload arm that takes every value is preferred', () => {
    for (const signature of [
      '((T) -> string where T is Hashable) & ((number) -> boolean)',
      '((number) -> boolean) & ((T) -> string where T is Hashable)',
    ]) {
      const ce = new ComputeEngine();
      ce.declareProtocol('Hashable', {});
      conform(ce, 'integer', ['Hashable']);
      ce.declare('pick', { signature });
      ce.declare('n', 'number');
      ce.declare('i', 'integer');
      expect(ce.box(['pick', 'n']).type.toString()).toBe('boolean');
      expect(ce.box(['pick', 'i']).type.toString()).toBe('string');
    }
  });

  test('the result type keeps an arm that another operand leaves open', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Hashable', {});
    conform(ce, 'integer', ['Hashable']);
    ce.declare('pick', {
      signature:
        '((T, boolean) -> string where T is Hashable) & ((number, string) -> boolean)',
    });
    ce.declare('wide', {
      signature:
        '((T, boolean) -> string where T is Hashable) & ((number, boolean | string) -> boolean)',
    });
    ce.declare('n', 'number');
    ce.declare('u', 'any');
    ce.declare('b', 'boolean | string');
    // The route of the expression, and the route that reads only types.
    for (const [op, second] of [
      ['pick', 'u'],
      ['wide', 'b'],
    ]) {
      expect(ce.box([op, 'n', second]).type.toString()).toBe(
        'boolean | string'
      );
      const derived = deriveApplicationType(
        ce,
        op,
        ['n', second].map((s) => describeType(ce.box(s).type.type))
      );
      expect(typeToString(derived!)).toBe('boolean | string');
    }
  });

  test('an overload set with no such arm admits the call', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Hashable', {});
    conform(ce, 'integer', ['Hashable']);
    ce.declare('pick', {
      signature: '((T) -> string where T is Hashable) & ((boolean) -> boolean)',
    });
    ce.declare('n', 'number');
    const call = ce.box(['pick', 'n']);
    expect(call.isValid).toBe(true);
    expect(call.type.toString()).toBe('string');
  });
});

describe('P19: the oracle is PER-ENGINE', () => {
  test('one engine’s conformances do not answer for another’s', () => {
    const a = new ComputeEngine();
    a.declareProtocol('Hashable', {});
    conform(a, 'string', ['Hashable']);
    a.declare('idOf', { signature: '(T) -> T where T is Hashable' });

    const b = new ComputeEngine();
    b.declareProtocol('Hashable', {});
    b.declare('idOf', { signature: '(T) -> T where T is Hashable' });

    expect(a.box(['idOf', { str: 'x' }]).isValid).toBe(true);
    expect(b.box(['idOf', { str: 'x' }]).toString()).toContain(
      'protocol-constraint-unsatisfied'
    );
  });
});

describe('P19: the flipped pins, as working behavior', () => {
  // The three rejections `where-clause.test.ts`, `generic-function-sugar.
  // test.ts` and `type-variables-epsil.test.ts` pinned while the slot was
  // inert, now exercised end to end on the Epsil declaration surface.
  test('`function f(x: T) -> T where T is Hashable` declares and checks', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Hashable', {});
    conform(ce, 'string', ['Hashable']);
    expect(run(ce, 'function f(x: T) -> T where T is Hashable { x }')).toEqual(
      []
    );
    expect(value(ce, 'f("a")')).toBe('"a"');
    expect(errorCode(value(ce, 'f(1)'))).toBe(
      'protocol-constraint-unsatisfied'
    );
  });

  test('`let f: (T) -> T where T: collection is Hashable` declares', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Hashable', {});
    // A `let` without a value declares a function signature only with a
    // `function` statement of the same name in the same block.
    expect(
      run(
        ce,
        'let f: (T) -> T where T: collection is Hashable\nfunction f(x) { x }'
      )
    ).toEqual([]);
  });

  test('the `is`-with-no-protocol-name parse diagnostic STAYS', () => {
    expect(run(ce, 'function f(x: T) -> T where T is { x }')).toEqual([
      'symbol-expected',
    ]);
  });
});

describe('P19: the oracle is the CALLING engine’s', () => {
  // The conformance oracle used to be scavenged off the first operand
  // (`ops.find(…)?.engine`), so an expression boxed under a DIFFERENT engine
  // answered from ITS registry. Every call chain has the calling engine in
  // hand, so the resolver is threaded explicitly.
  test('an operand boxed by another engine is still checked against ours', () => {
    const a = new ComputeEngine();
    a.declareProtocol('Hashable', {});
    conform(a, 'string', ['Hashable']);
    a.declare('idOf', { signature: '(T) -> T where T is Hashable' });

    // `b` knows nothing of `Hashable` — but the call is made on `a`.
    const b = new ComputeEngine();
    const foreign = b.string('x');
    expect(foreign.engine).toBe(b);

    // `idOf` has no body, so the application stays symbolic — what matters is
    // that the constraint was checked against `a`'s registry, not `b`'s.
    const call = a.function('idOf', [foreign]);
    expect(call.toString()).toBe('idOf("x")');
    expect(call.isValid).toBe(true);
  });
});

describe('P40: bottom conforms VACUOUSLY', () => {
  // `never` is a subtype of every conformance target, so scanning the edges
  // made the verdict depend on whether the protocol happened to carry ANY
  // conformance — an order-dependent answer for a variable Rule U grounds at
  // `never` (`T | missing` applied to `missing`). It is now unconditionally
  // true, the vacuity subtyping already grants the bottom type.
  test('the oracle answers `true` with or without conformances', () => {
    const bare = new ComputeEngine();
    bare.declareProtocol('Comparable', {});
    expect(bare._typeResolver.conformsTo!('never', 'Comparable')).toBe(true);

    const conformed = new ComputeEngine();
    conformed.declareProtocol('Comparable', {});
    conform(conformed, 'string', ['Comparable']);
    expect(conformed._typeResolver.conformsTo!('never', 'Comparable')).toBe(
      true
    );
  });

  // A parameter annotation cannot name `missing` (`docs/ERROR-MODEL.md`,
  // "`Missing` is a result only"), so the ground-arm solve of `T | missing`
  // at `missing` is no longer reached.
  test('a parameter annotated `T | missing` is a type annotation error', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', {});
    expect(
      run(ce, 'function f(x: T | missing) -> T where T is Comparable { 1 }')
    ).toContain('type-annotation-error');
  });

  test('an unrelated solution still fails the constraint', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', {});
    conform(ce, 'string', ['Comparable']);
    expect(
      run(ce, 'function g(x: T) -> T where T is Comparable { x }')
    ).toEqual([]);
    expect(errorCode(value(ce, 'g(1)'))).toBe(
      'protocol-constraint-unsatisfied'
    );
  });
});
